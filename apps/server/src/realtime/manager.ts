import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { GameRegistry } from '@mg/game-sdk';
import type { Db } from '../db/client';
import { gameSessions, participants, responses, results } from '../db/schema';
import { generatePin } from '../util';
import { Room, type Logger, type RoomEmitter, type RoomStore } from './room';

/** Keep finished rooms around so phones can still see their final result. */
const FINISHED_TTL_MS = 15 * 60 * 1000;
/** Lobby or running rooms with no activity for this long are aborted. */
const IDLE_TTL_MS = 6 * 60 * 60 * 1000;

export function dbRoomStore(db: Db): RoomStore {
  return {
    async addParticipant(sessionId, p) {
      await db.insert(participants).values({ id: p.id, gameSessionId: sessionId, nickname: p.nickname, reconnectTokenHash: p.tokenHash });
    },
    async markKicked(sessionId, playerId) {
      await db
        .update(participants)
        .set({ kickedAt: new Date() })
        .where(and(eq(participants.id, playerId), eq(participants.gameSessionId, sessionId)));
    },
    async saveSnapshot(sessionId, status, state, startedAt) {
      await db
        .update(gameSessions)
        .set({
          status,
          stateSnapshot: state,
          ...(startedAt ? { startedAt } : {}),
          ...(status === 'finished' || status === 'aborted' ? { finishedAt: new Date() } : {}),
        })
        .where(eq(gameSessions.id, sessionId));
    },
    async saveFinal(sessionId, rows, answers) {
      await db.transaction(async (tx) => {
        await tx.delete(results).where(eq(results.gameSessionId, sessionId));
        await tx.delete(responses).where(eq(responses.gameSessionId, sessionId));
        if (rows.length > 0) {
          await tx.insert(results).values(
            rows.map((r) => ({
              gameSessionId: sessionId,
              participantId: r.playerId,
              rank: r.rank,
              totalPoints: r.score,
              correctCount: r.correctCount,
              incorrectCount: r.incorrectCount,
            })),
          );
        }
        if (answers.length > 0) {
          await tx.insert(responses).values(
            answers.map((a) => ({
              gameSessionId: sessionId,
              participantId: a.playerId,
              roundIndex: a.roundIndex,
              answer: a.answer,
              isCorrect: a.isCorrect,
              responseMs: a.responseMs,
              points: a.points,
              receivedAt: new Date(a.receivedAt),
            })),
          );
        }
      });
    },
  };
}

export interface ManagerOptions {
  db: Db;
  registry: GameRegistry;
  emitter: RoomEmitter;
  log: Logger;
  store?: RoomStore;
  timerScale?: number;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly byPin = new Map<string, Room>();
  private readonly store: RoomStore;
  private sweeper: NodeJS.Timeout | null = null;

  constructor(private readonly opts: ManagerOptions) {
    this.store = opts.store ?? dbRoomStore(opts.db);
  }

  get(id: string): Room | undefined {
    return this.rooms.get(id);
  }

  getByPin(pin: string): Room | undefined {
    return this.byPin.get(pin);
  }

  allocatePin(): string {
    return generatePin((pin) => this.byPin.has(pin));
  }

  activeRooms(): Room[] {
    return [...this.rooms.values()];
  }

  open(init: {
    id: string;
    organizationId: string;
    pin: string;
    title: string;
    gameType: string;
    config: unknown;
    seed: number;
    state?: unknown;
    status?: 'lobby' | 'running';
    players?: { id: string; nickname: string; tokenHash: string }[];
  }): Room {
    const room = new Room({
      ...init,
      def: this.opts.registry.get(init.gameType),
      store: this.store,
      emitter: this.opts.emitter,
      log: this.opts.log,
      timerScale: this.opts.timerScale,
      onFinished: (r) => setTimeout(() => this.close(r), FINISHED_TTL_MS).unref(),
    });
    this.rooms.set(room.id, room);
    this.byPin.set(room.pin, room);
    return room;
  }

  close(room: Room): void {
    room.dispose();
    this.rooms.delete(room.id);
    if (this.byPin.get(room.pin) === room) this.byPin.delete(room.pin);
  }

  /** Reopens lobby and running sessions after a restart. */
  async restore(): Promise<number> {
    const { db } = this.opts;
    const live = await db.select().from(gameSessions).where(inArray(gameSessions.status, ['lobby', 'running']));
    for (const s of live) {
      if (!this.opts.registry.has(s.gameType) || this.byPin.has(s.pin)) {
        await this.store.saveSnapshot(s.id, 'aborted', s.stateSnapshot);
        continue;
      }
      const players = await db
        .select({ id: participants.id, nickname: participants.nickname, tokenHash: participants.reconnectTokenHash })
        .from(participants)
        .where(and(eq(participants.gameSessionId, s.id), isNull(participants.kickedAt)));
      const room = this.open({
        id: s.id,
        organizationId: s.organizationId,
        pin: s.pin,
        title: s.title,
        gameType: s.gameType,
        config: s.configSnapshot,
        seed: s.seed,
        state: s.stateSnapshot ?? undefined,
        status: s.status as 'lobby' | 'running',
        players,
      });
      room.restore();
    }
    return live.length;
  }

  startSweeper(): void {
    this.sweeper = setInterval(() => {
      const cutoff = Date.now() - IDLE_TTL_MS;
      for (const room of this.rooms.values()) {
        if (room.isOpen() && room.lastActivity < cutoff) {
          room.abort();
          this.close(room);
        }
      }
    }, 5 * 60 * 1000);
    this.sweeper.unref();
  }

  async shutdown(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    await Promise.all([...this.rooms.values()].map((r) => r.flush()));
    for (const r of this.rooms.values()) r.dispose();
  }
}
