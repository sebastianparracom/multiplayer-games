/**
 * Operator commands, run inside the container:
 *   node dist/cli.js reset-password <email> <new-password>
 */
import { eq } from 'drizzle-orm';
import { hashPassword } from './auth/password';
import { loadConfig } from './config';
import { openDb } from './db/client';
import { authSessions, users } from './db/schema';
import { PASSWORD_MIN } from './http/auth-routes';

const [command, ...args] = process.argv.slice(2);
const config = loadConfig();
const { db, close } = await openDb(config.DATABASE_URL);

try {
  if (command === 'reset-password') {
    const [email, password] = args;
    if (!email || !password || password.length < PASSWORD_MIN) {
      console.error(`Usage: reset-password <email> <password (min ${PASSWORD_MIN} chars)>`);
      process.exitCode = 1;
    } else {
      const [user] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase())).limit(1);
      if (!user) {
        console.error('No user with that email');
        process.exitCode = 1;
      } else {
        await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, user.id));
        await db.delete(authSessions).where(eq(authSessions.userId, user.id));
        console.log('Password updated and existing sessions signed out.');
      }
    }
  } else {
    console.error('Commands: reset-password <email> <password>');
    process.exitCode = 1;
  }
} finally {
  await close();
}
