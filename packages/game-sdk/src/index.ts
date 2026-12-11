import type { ZodType } from 'zod';

/** A player as the engine knows them. Games never see sockets or tokens. */
export interface PlayerInfo {
  id: string;
  nickname: string;
  connected: boolean;
}

/** Services the engine gives a game while it handles an event. */
export interface GameContext {
  /** Server time in ms. Always use this, never Date.now(), so tests stay deterministic. */
  now(): number;
  /** Start (or restart) a named timer. When it fires, the engine calls onTimer with its id. */
  setTimer(id: string, ms: number): void;
  clearTimer(id: string): void;
  /** Players currently in the room (kicked players are removed). */
  players(): PlayerInfo[];
  /** Deterministic random in [0, 1) seeded per session. */
  random(): number;
}

/** One row per player for the final report. */
export interface PlayerResult {
  playerId: string;
  score: number;
  correctCount: number;
  incorrectCount: number;
}

/** One stored answer, kept generic so any game can write them. */
export interface ResponseRecord {
  playerId: string;
  roundIndex: number;
  answer: unknown;
  isCorrect: boolean;
  responseMs: number | null;
  points: number;
  receivedAt: number;
}

export type SessionStatus = 'lobby' | 'running' | 'finished';

/**
 * The contract every game type implements. All handlers are synchronous and
 * return the next state; side effects go through GameContext (timers).
 */
export interface GameDefinition<Config, State, PlayerAction, HostCommand> {
  id: string;
  /** Validates what the editor saves. */
  configSchema: ZodType<Config>;
  playerActionSchema: ZodType<PlayerAction>;
  hostCommandSchema: ZodType<HostCommand>;

  init(config: Config, ctx: GameContext): State;
  onHostCommand(state: State, cmd: HostCommand, ctx: GameContext): State;
  onPlayerAction(state: State, playerId: string, action: PlayerAction, ctx: GameContext): State;
  onTimer(state: State, timerId: string, ctx: GameContext): State;
  /** Called when players join, leave or are kicked, so a game can react (e.g. close a round early). */
  onPlayersChanged?(state: State, ctx: GameContext): State;
  /** Called after a server restart: re-arm timers or move to a safe phase. */
  onRestore?(state: State, ctx: GameContext): State;

  status(state: State): SessionStatus;
  /** What the shared host screen shows. Must never leak secrets before their time. */
  hostView(state: State, ctx: GameContext): unknown;
  /** What one player sees. Must never include other players' private data or unrevealed answers. */
  playerView(state: State, playerId: string, ctx: GameContext): unknown;
  results(state: State, ctx: GameContext): PlayerResult[];
  responses(state: State): ResponseRecord[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyGameDefinition = GameDefinition<any, any, any, any>;

export class GameRegistry {
  private readonly games = new Map<string, AnyGameDefinition>();

  register(def: AnyGameDefinition): this {
    if (this.games.has(def.id)) throw new Error(`Game type already registered: ${def.id}`);
    this.games.set(def.id, def);
    return this;
  }

  get(id: string): AnyGameDefinition {
    const def = this.games.get(id);
    if (!def) throw new Error(`Unknown game type: ${id}`);
    return def;
  }

  has(id: string): boolean {
    return this.games.has(id);
  }

  ids(): string[] {
    return [...this.games.keys()];
  }
}

/** Ranks results by score (desc); ties share a rank. */
export function rankResults<T extends { score: number }>(rows: T[]): (T & { rank: number })[] {
  const sorted = [...rows].sort((a, b) => b.score - a.score);
  let lastScore = Number.NaN;
  let lastRank = 0;
  return sorted.map((row, i) => {
    const rank = row.score === lastScore ? lastRank : i + 1;
    lastScore = row.score;
    lastRank = rank;
    return { ...row, rank };
  });
}
