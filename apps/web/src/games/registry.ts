import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { Clock } from '../lib/socket';

export interface RoomMeta {
  sessionId: string;
  pin: string;
  title: string;
  gameType: string;
  status: string;
  serverNow: number;
}

export interface HostScreenProps<V = unknown> {
  view: V;
  meta: RoomMeta;
  clock: Clock;
  joinUrl: string;
  command(cmd: unknown): void;
  kick(playerId: string): void;
}

export interface PlayerScreenProps<V = unknown> {
  view: V;
  meta: RoomMeta;
  me: { id: string; nickname: string };
  clock: Clock;
  act(action: unknown): void;
  onExit(): void;
}

export interface EditorProps<C = unknown> {
  value: C;
  onChange(value: C): void;
  mediaEnabled: boolean;
}

export interface GameUi {
  HostScreen: LazyExoticComponent<ComponentType<HostScreenProps>>;
  PlayerScreen: LazyExoticComponent<ComponentType<PlayerScreenProps>>;
  Editor: LazyExoticComponent<ComponentType<EditorProps>>;
  /** Returns human-readable problems that block saving (empty = valid). */
  validate: () => Promise<(config: unknown) => string[][]>;
}

/**
 * Each game type registers its screens here. Screens are lazy so a phone
 * only downloads the game it is playing, and never the editor.
 */
export const games: Record<string, GameUi> = {
  quiz: {
    HostScreen: lazy(() => import('./quiz/QuizHost')) as GameUi['HostScreen'],
    PlayerScreen: lazy(() => import('./quiz/QuizPlayer')) as GameUi['PlayerScreen'],
    Editor: lazy(() => import('./quiz/QuizEditor')) as GameUi['Editor'],
    validate: () => import('./quiz/validate').then((m) => m.validateQuizDraft as (c: unknown) => string[][]),
  },
};
