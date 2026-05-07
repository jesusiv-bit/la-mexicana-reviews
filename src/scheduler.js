import cron from 'node-cron';
import { runScraper } from './scraper.js';
import { logger, randomDelay } from './utils.js';
import { botState } from './server.js';

// ─── Interval randomization ───────────────────────────────────────────────────
//
// We don't use a fixed cron like "every 2 hours at :00". Instead we pick a
// random offset within the 2–3 hour window on each cycle so UberEats never
// sees a bot-like perfectly-periodic pattern.
//
// Strategy: run once on startup (with a small random delay), then after each
// run schedule the next one 2h + random(0–60min) later.

const MIN_INTERVAL_MS = 2 * 60 * 60 * 1000;       // 2 hours
const JITTER_MS       = 60 * 60 * 1000;            // up to +1 hour jitter

function nextIntervalMs() {
  return MIN_INTERVAL_MS + Math.floor(Math.random() * JITTER_MS);
}

// ─── Run loop ─────────────────────────────────────────────────────────────────

async function runCycle() {
  logger.info('Starting review-response cycle…');
  botState.isRunning = true;

  try {
    const stats = await runScraper();
    botState.lastRunStats = stats;
    botState.totalCycles++;
    botState.lastRunAt = new Date().toISOString();
  } catch (err) {
    logger.error(`Scraper cycle failed: ${err.message}`);
  } finally {
    botState.isRunning = false;
  }

  const nextMs = nextIntervalMs();
  const nextMin = Math.round(nextMs / 60000);
  botState.nextRunAt = new Date(Date.now() + nextMs).toISOString();
  logger.info(`Next cycle in ${nextMin} minutes (~${(nextMs / 3600000).toFixed(1)}h)`);

  setTimeout(runCycle, nextMs);
}

// ─── Startup ──────────────────────────────────────────────────────────────────

export async function startScheduler() {
  // If a manual cron override is set, use node-cron instead of the dynamic loop
  if (process.env.CRON_SCHEDULE) {
    logger.info(`Using fixed cron schedule: ${process.env.CRON_SCHEDULE}`);
    cron.schedule(process.env.CRON_SCHEDULE, async () => {
      // Random startup jitter even inside the cron window (up to 15 min)
      const jitter = Math.floor(Math.random() * 15 * 60 * 1000);
      logger.info(`Cron fired — waiting ${Math.round(jitter / 60000)} min jitter before starting`);
      await randomDelay(jitter, jitter + 1000);
      await runScraper().catch((err) => logger.error(`Scraper error: ${err.message}`));
    });
    return;
  }

  // Default: dynamic self-scheduling loop
  // Small random delay on first boot so Render deploys don't all fire at once
  const bootDelay = Math.floor(Math.random() * 3 * 60 * 1000); // 0–3 min
  logger.info(`Scheduler starting — first run in ${Math.round(bootDelay / 1000)}s`);
  setTimeout(runCycle, bootDelay);
}
