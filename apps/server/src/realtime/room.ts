import {
  rankResults,
  type AnyGameDefinition,
  type GameContext,
  type PlayerInfo,
  type PlayerResult,
  type ResponseRecord,
  type SessionStatus,
} from '@mg/game-sdk';
import { seededRandom } from '../util';

export type DbStatus = SessionStatus | 'aborted';

/** Persistence the room needs. Implemented over the database; faked in tests. */
export interface RoomStore {
  addParticipant(sessionId: string, p: { id: string; nickname: string; tokenHash: string }): Promise<void>;
  markKicked(sessionId: string, playerId: string): Promise<void>;
  saveSnapshot(sessionId: string, status: DbStatus, state: unknown, startedAt?: Date): Promise<void>;
  saveFinal(sessionId: string, results: (PlayerResult & { rank: number })[], responses: ResponseRecord[]): Promise<void>;
}

/** How the room talks to sockets, so it stays testable without Socket.IO. */
export interface RoomEmitter {
  emit(socketId: string, event: string, payload: unknown): void;
  disconnect(socketId: string): void;
}

export interface Logger {
  info(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export interface RoomPlayer {
  id: string;
  nickname: string;
  tokenHash: string;
  sockets: Set<string>;
}

export interface RoomInit {
  id: string;
  organizationId: string;
  pin: string;
  title: string;
  def: AnyGameDefinition;
  config: unknown;
  seed: number;
  state?: unknown;
  status?: DbStatus;
  players?: { id: string; nickname: string; tokenHash: string }[];
  store: RoomStore;
  emitter: RoomEmitter;
  log: Logger;
  /** Multiplies every timer (tests use a small value). */
  timerScale?: number;
  onFinished?: (room: Room) => void;
}

const SNAPSHOT_DEBOUNCE_MS = 1000;

export class Room {
  readonly id: string;
  readonly organizationId: string;
  readonly pin: string;
  readonly title: string;
  readonly def: AnyGameDefinition;
  readonly players = new Map<string, RoomPlayer>();
  readonly kicked = new Set<string>();
  readonly hostSockets = new Set<string>();
  state: unknown;
  status: DbStatus;
  lastActivity = Date.now();

  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly ctx: GameContext;
  private readonly store: RoomStore;
  private readonly emitter: RoomEmitter;
  private readonly log: Logger;
  private readonly timerScale: number;
  private readonly onFinished?: (room: Room) => void;
  private saveChain: Promise<unknown> = Promise.resolve();
  private snapshotTimer: NodeJS.Timeout | null = null;
  private finalized = false;
  private disposed = false;

  constructor(init: RoomInit) {
    this.id = init.id;
    this.organizationId = init.organizationId;
    this.pin = init.pin;
    this.title = init.title;
    this.def = init.def;
    this.store = init.store;
    this.emitter = init.emitter;
    this.log = init.log;
    this.timerScale = init.timerScale ?? 1;
    this.onFinished = init.onFinished;
    for (const p of init.players ?? []) this.players.set(p.id, { ...p, sockets: new Set() });

    const random = seededRandom(init.seed);
    this.ctx = {
      now: () => Date.now(),
      setTimer: (id, ms) => this.setTimer(id, ms),
      clearTimer: (id) => this.clearTimer(id),
      players: () => this.playerInfos(),
      random,
    };
    this.state = init.state ?? this.def.init(init.config, this.ctx);
    this.status = init.status ?? this.def.status(this.state);
  }

  // ---------- queries ----------

  playerInfos(): PlayerInfo[] {
    return [...this.players.values()].map((p) => ({ id: p.id, nickname: p.nickname, connected: p.sockets.size > 0 }));
  }

  isOpen(): boolean {
    return !this.disposed && this.status !== 'finished' && this.status !== 'aborted';
  }

  nicknameTaken(nickname: string): boolean {
    const n = nickname.toLocaleLowerCase();
    return [...this.players.values()].some((p) => p.nickname.toLocaleLowerCase() === n);
  }

  // ---------- players ----------

  async addPlayer(p: { id: string; nickname: string; tokenHash: string }): Promise<void> {
    await this.store.addParticipant(this.id, p);
    this.players.set(p.id, { ...p, sockets: new Set() });
    this.apply((s, ctx) => this.def.onPlayersChanged?.(s, ctx) ?? s, { snapshot: false });
  }

  attachPlayerSocket(playerId: string, socketId: string): void {
    const p = this.players.get(playerId);
    if (!p) return;
    const wasConnected = p.sockets.size > 0;
    p.sockets.add(socketId);
    if (!wasConnected) this.apply((s, ctx) => this.def.onPlayersChanged?.(s, ctx) ?? s, { snapshot: false });
    else this.sendToPlayer(p);
  }

  detachSocket(socketId: string): void {
    if (this.hostSockets.delete(socketId)) return;
    for (const p of this.players.values()) {
      if (p.sockets.delete(socketId) && p.sockets.size === 0) {
        this.apply((s, ctx) => this.def.onPlayersChanged?.(s, ctx) ?? s, { snapshot: false });
      }
    }
  }

  async kick(playerId: string): Promise<void> {
    const p = this.players.get(playerId);
    if (!p) return;
    this.players.delete(playerId);
    this.kicked.add(playerId);
    for (const sid of p.sockets) {
      this.emitter.emit(sid, 'player:kicked', {});
      this.emitter.disconnect(sid);
    }
    await this.store.markKicked(this.id, playerId).catch((err) => this.log.error({ err, room: this.id }, 'markKicked failed'));
    this.apply((s, ctx) => this.def.onPlayersChanged?.(s, ctx) ?? s, { snapshot: true });
  }

  attachHost(socketId: string): void {
    this.hostSockets.add(socketId);
    this.sendToHost(socketId);
  }

  // ---------- game events ----------

  playerAction(playerId: string, raw: unknown): boolean {
    if (!this.players.has(playerId)) return false;
    const parsed = this.def.playerActionSchema.safeParse(raw);
    if (!parsed.success) return false;
    this.apply((s, ctx) => this.def.onPlayerAction(s, playerId, parsed.data, ctx), { snapshot: true });
    return true;
  }

  hostCommand(raw: unknown): boolean {
    const parsed = this.def.hostCommandSchema.safeParse(raw);
    if (!parsed.success) return false;
    this.apply((s, ctx) => this.def.onHostCommand(s, parsed.data, ctx), { snapshot: true, immediate: true });
    return true;
  }

  restore(): void {
    this.apply((s, ctx) => this.def.onRestore?.(s, ctx) ?? s, { snapshot: false });
  }

  /** Ends the room without results (abandoned or shut down by an admin). */
  abort(): void {
    if (!this.isOpen()) return;
    this.status = 'aborted';
    this.queueSave(() => this.store.saveSnapshot(this.id, 'aborted', this.state));
    for (const sid of this.allSockets()) this.emitter.emit(sid, 'room:closed', {});
    this.dispose();
  }

  dispose(): void {
    this.disposed = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
  }

  /** Resolves when every queued write has finished (used by graceful shutdown and tests). */
  flush(): Promise<unknown> {
    if (this.snapshotTimer) {
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
      this.queueSave(() => this.store.saveSnapshot(this.id, this.status, this.state));
    }
    return this.saveChain;
  }

  // ---------- internals ----------

  private apply(
    fn: (state: unknown, ctx: GameContext) => unknown,
    opts: { snapshot: boolean; immediate?: boolean },
  ): void {
    if (this.disposed) return;
    this.lastActivity = Date.now();
    try {
      this.state = fn(this.state, this.ctx);
    } catch (err) {
      this.log.error({ err, room: this.id }, 'game handler failed');
      return;
    }
    const prev = this.status;
    const next = this.def.status(this.state);
    if (next !== prev && prev !== 'aborted') {
      this.status = next;
      const startedAt = prev === 'lobby' && next === 'running' ? new Date() : undefined;
      this.queueSave(() => this.store.saveSnapshot(this.id, next, this.state, startedAt));
      if (next === 'finished') this.finalize();
    } else if (opts.snapshot) {
      this.scheduleSnapshot(opts.immediate ?? false);
    }
    this.broadcast();
  }

  private finalize(): void {
    if (this.finalized) return;
    this.finalized = true;
    const results = rankResults(this.def.results(this.state, this.ctx));
    const known = new Set([...this.players.keys(), ...this.kicked]);
    const responses = this.def.responses(this.state).filter((r) => known.has(r.playerId));
    this.queueSave(() => this.store.saveFinal(this.id, results, responses));
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.onFinished?.(this);
  }

  private scheduleSnapshot(immediate: boolean): void {
    if (immediate) {
      if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
      this.queueSave(() => this.store.saveSnapshot(this.id, this.status, this.state));
      return;
    }
    if (this.snapshotTimer) return;
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null;
      this.queueSave(() => this.store.saveSnapshot(this.id, this.status, this.state));
    }, SNAPSHOT_DEBOUNCE_MS);
  }

  private queueSave(write: () => Promise<void>): void {
    this.saveChain = this.saveChain.then(write).catch((err) => this.log.error({ err, room: this.id }, 'room save failed'));
  }

  private setTimer(id: string, ms: number): void {
    this.clearTimer(id);
    const t = setTimeout(() => {
      this.timers.delete(id);
      this.apply((s, ctx) => this.def.onTimer(s, id, ctx), { snapshot: true, immediate: true });
    }, Math.max(0, ms * this.timerScale));
    this.timers.set(id, t);
  }

  private clearTimer(id: string): void {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
  }

  private allSockets(): string[] {
    return [...this.hostSockets, ...[...this.players.values()].flatMap((p) => [...p.sockets])];
  }

  private meta() {
    return { sessionId: this.id, pin: this.pin, title: this.title, gameType: this.def.id, status: this.status, serverNow: Date.now() };
  }

  broadcast(): void {
    if (this.hostSockets.size > 0) {
      const payload = { ...this.meta(), view: this.def.hostView(this.state, this.ctx) };
      for (const sid of this.hostSockets) this.emitter.emit(sid, 'host:state', payload);
    }
    for (const p of this.players.values()) this.sendToPlayer(p);
  }

  private sendToHost(socketId: string): void {
    this.emitter.emit(socketId, 'host:state', { ...this.meta(), view: this.def.hostView(this.state, this.ctx) });
  }

  private sendToPlayer(p: RoomPlayer): void {
    if (p.sockets.size === 0) return;
    const payload = {
      ...this.meta(),
      me: { id: p.id, nickname: p.nickname },
      view: this.def.playerView(this.state, p.id, this.ctx),
    };
    for (const sid of p.sockets) this.emitter.emit(sid, 'player:state', payload);
  }
}
