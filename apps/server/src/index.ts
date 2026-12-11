import { buildApp } from './app';
import { loadConfig } from './config';

const config = loadConfig();
const handle = await buildApp(config);
await handle.app.listen({ port: config.PORT, host: config.HOST });

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  handle.app.log.info({ signal }, 'shutting down; saving live sessions');
  const force = setTimeout(() => process.exit(1), 15_000);
  force.unref();
  try {
    await handle.close();
    process.exit(0);
  } catch (err) {
    handle.app.log.error({ err }, 'shutdown failed');
    process.exit(1);
  }
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
