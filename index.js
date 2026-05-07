import './src/env.js'; // must be first — forces .env values even when system env has empty strings
import { mkdir } from 'fs/promises';
import { testConnection } from './src/database.js';
import { startScheduler } from './src/scheduler.js';
import { startServer } from './src/server.js';
import { logger } from './src/utils.js';

// ─── Validate environment ──────────────────────────────────────────────────────

const REQUIRED_ENV = ['UBEREATS_EMAIL', 'UBEREATS_PASSWORD', 'ANTHROPIC_API_KEY', 'SUPABASE_URL', 'SUPABASE_KEY'];

function validateEnv() {
  const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
  if (missing.length) {
    logger.error(`Missing required env vars: ${missing.join(', ')}`);
    process.exit(1);
  }
}

// ─── Bootstrap ────────────────────────────────────────────────────────────────

async function main() {
  logger.info('🌮 La Mexicana — UberEats Review Responder starting up…');

  validateEnv();

  // Ensure logs directory exists
  await mkdir('logs', { recursive: true });

  // Verify DB connectivity before starting the loop
  await testConnection();

  if (process.env.DRY_RUN === 'true') {
    logger.info('⚠️  DRY RUN mode enabled — responses will be generated but NOT posted');
  }

  startServer();
  await startScheduler();

  logger.info('Scheduler running. Press Ctrl+C to stop.');
}

main().catch((err) => {
  logger.error(`Fatal startup error: ${err.message}`);
  process.exit(1);
});
