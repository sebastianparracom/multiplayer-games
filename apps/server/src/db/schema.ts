import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: text('role', { enum: ['owner', 'admin'] }).notNull().default('owner'),
  isSuperadmin: boolean('is_superadmin').notNull().default(false),
  locale: text('locale', { enum: ['en', 'es'] }).notNull().default('en'),
  createdAt: createdAt(),
});

export const authSessions = pgTable(
  'auth_sessions',
  {
    /** sha256 of the cookie token; the token itself is never stored. */
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('auth_sessions_user_idx').on(t.userId)],
);

export const activities = pgTable(
  'activities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    gameType: text('game_type').notNull(),
    title: text('title').notNull(),
    config: jsonb('config').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [index('activities_org_idx').on(t.organizationId, t.updatedAt)],
);

export const media = pgTable('media', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  r2Key: text('r2_key').notNull(),
  mime: text('mime').notNull(),
  bytes: integer('bytes').notNull(),
  createdAt: createdAt(),
});

export const gameSessions = pgTable(
  'game_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    activityId: uuid('activity_id').references(() => activities.id, { onDelete: 'set null' }),
    hostUserId: uuid('host_user_id').references(() => users.id, { onDelete: 'set null' }),
    gameType: text('game_type').notNull(),
    title: text('title').notNull(),
    pin: text('pin').notNull(),
    status: text('status', { enum: ['lobby', 'running', 'finished', 'aborted'] }).notNull().default('lobby'),
    seed: integer('seed').notNull(),
    configSnapshot: jsonb('config_snapshot').notNull(),
    stateSnapshot: jsonb('state_snapshot'),
    createdAt: createdAt(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('game_sessions_org_idx').on(t.organizationId, t.createdAt),
    index('game_sessions_active_idx').on(t.status).where(sql`status in ('lobby','running')`),
  ],
);

export const participants = pgTable(
  'participants',
  {
    id: uuid('id').primaryKey(),
    gameSessionId: uuid('game_session_id')
      .notNull()
      .references(() => gameSessions.id, { onDelete: 'cascade' }),
    nickname: text('nickname').notNull(),
    reconnectTokenHash: text('reconnect_token_hash').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    kickedAt: timestamp('kicked_at', { withTimezone: true }),
  },
  (t) => [index('participants_session_idx').on(t.gameSessionId)],
);

export const responses = pgTable(
  'responses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameSessionId: uuid('game_session_id')
      .notNull()
      .references(() => gameSessions.id, { onDelete: 'cascade' }),
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participants.id, { onDelete: 'cascade' }),
    roundIndex: integer('round_index').notNull(),
    answer: jsonb('answer'),
    isCorrect: boolean('is_correct').notNull(),
    responseMs: integer('response_ms'),
    points: integer('points').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('responses_session_idx').on(t.gameSessionId)],
);

export const results = pgTable(
  'results',
  {
    gameSessionId: uuid('game_session_id')
      .notNull()
      .references(() => gameSessions.id, { onDelete: 'cascade' }),
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participants.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
    totalPoints: integer('total_points').notNull(),
    correctCount: integer('correct_count').notNull(),
    incorrectCount: integer('incorrect_count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.gameSessionId, t.participantId] })],
);
