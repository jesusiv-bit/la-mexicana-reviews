import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import { hasBeenResponded, markAsResponded } from './database.js';
import { generateResponse } from './generator.js';
import { logger, randomDelay, withRetry, truncate } from './utils.js';
import * as UberEats from './scrapers/ubereats.js';
import * as DiDi from './scrapers/didi.js';
import { botState } from './server.js';

puppeteer.use(StealthPlugin());

// Read DRY_RUN lazily (inside functions) — never at module load time

// ─── Browser factory ──────────────────────────────────────────────────────────

async function launchBrowser() {
  // UberEats detects headless mode and blocks review rendering.
  // On Render/Linux, DISPLAY is set by start.sh via Xvfb.
  // Locally on Mac, headless:false opens a visible window.
  const opts = {
    headless: false,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-dev-shm-usage',
      '--window-size=1366,768',
      '--lang=es-MX,es,en',
    ],
    defaultViewport: { width: 1366, height: 768 },
  };
  // On Linux (Render), use the system Chromium installed by the Dockerfile
  if (process.platform === 'linux') {
    opts.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium';
  }
  return puppeteer.launch(opts);
}

// ─── Platform runner ──────────────────────────────────────────────────────────

/**
 * Runs the full review-response loop for one platform.
 * @param {'ubereats'|'didi'} platform
 * @param {object} adapter - { login, discoverLocations, switchToLocation, navigateToReviews, extractReviews, postResponse }
 * @param {string} userAgent
 */
async function runPlatform(platform, adapter, userAgent) {
  const results = { platform, processed: 0, responded: 0, errors: 0 };

  // Skip if credentials are missing for this platform
  const emailKey = platform === 'didi' ? ['DIDI_PHONE', 'DIDI_EMAIL'] : ['UBEREATS_EMAIL'];
  const passKey  = platform === 'didi' ? 'DIDI_PASSWORD' : 'UBEREATS_PASSWORD';
  const hasLogin = emailKey.some((k) => process.env[k]);
  if (!hasLogin || !process.env[passKey]) {
    logger.warn(`[${platform}] Credentials not set — skipping`);
    return results;
  }

  let browser;
  try {
    browser = await launchBrowser();
    const page = await browser.newPage();

    await page.setUserAgent(userAgent);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'es-MX,es;q=0.9,en;q=0.8' });

    // Login — only 1 attempt when OTP is involved (OTP codes are single-use)
    const loginAttempts = process.env.UBEREATS_OTP ? 1 : 3;
    await withRetry(() => adapter.login(page), loginAttempts, `${platform} login`);

    // Locations
    let locations = await adapter.discoverLocations(page);
    const configuredIds = process.env.LOCATION_IDS?.split(',').map((s) => s.trim()).filter(Boolean);
    if (configuredIds?.length) {
      locations = locations.filter((l) => configuredIds.includes(l.id));
    }

    // Process each location
    for (const location of locations) {
      logger.info(`\n[${platform}] ━━━ ${location.name} ━━━`);

      try {
        await adapter.switchToLocation(page, location);
        await adapter.navigateToReviews(page);

        const unanswered = await adapter.extractReviews(page);
        logger.info(`[${platform}] ${unanswered.length} unanswered review(s) at ${location.name}`);

        for (let i = 0; i < unanswered.length; i++) {
          if (botState?.stopRequested) {
            logger.info(`[${platform}] Detención solicitada — parando ciclo`);
            botState.stopRequested = false;
            return results;
          }

          const review = { ...unanswered[i], _index: i };
          results.processed++;

          const reviewId = `${platform}_${review.id ?? `${location.id}_${Date.now()}_${i}`}`;

          if (await hasBeenResponded(reviewId)) {
            logger.info(`[${platform}] Review ${reviewId} already responded — skipping`);
            continue;
          }

          logger.info(
            `[${platform}] Review ${i + 1}/${unanswered.length}: ` +
            `${review.reviewerName ?? 'Anonymous'} (${review.rating}★) — "${truncate(review.reviewText || '(no text)', 80)}"`
          );

          const { responseText, language } = await withRetry(
            () => generateResponse({ ...review, locationName: location.name, platform }),
            3,
            `${platform} generate`
          );

          const posted = await adapter.postResponse(page, review, responseText, process.env.DRY_RUN === 'true');

          if (posted) {
            results.responded++;
            await markAsResponded({
              reviewId,
              platform,
              locationId: location.id,
              locationName: location.name,
              reviewerName: review.reviewerName,
              rating: review.rating,
              reviewText: review.reviewText,
              responseText,
              language,
            });
          } else {
            results.errors++;
          }

          await randomDelay(2500, 5000);
        }
      } catch (locErr) {
        logger.error(`[${platform}] Error at ${location.name}: ${locErr.message}`);
        results.errors++;
      }

      if (locations.indexOf(location) < locations.length - 1) {
        await randomDelay(4000, 8000);
      }
    }
  } finally {
    await browser?.close();
  }

  return results;
}

// ─── Main orchestrator ────────────────────────────────────────────────────────

export async function runScraper() {
  logger.info('\n🌮 Starting review cycle — UberEats + DiDi Food');

  const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

  const emptyResults = (platform) => ({ platform, processed: 0, responded: 0, errors: 0 });

  // Run platforms sequentially to avoid IP flags from parallel headless browsers
  const ueResults = await runPlatform('ubereats', UberEats, ua)
    .catch((e) => { logger.error(`[ubereats] Fatal: ${e.message}`); return emptyResults('ubereats'); });

  await randomDelay(5000, 12000);

  const didiResults = await runPlatform('didi', DiDi, ua)
    .catch((e) => { logger.error(`[didi] Fatal: ${e.message}`); return emptyResults('didi'); });

  const totals = {
    processed: ueResults.processed + didiResults.processed,
    responded: ueResults.responded + didiResults.responded,
    errors:    ueResults.errors    + didiResults.errors,
    byPlatform: { ubereats: ueResults, didi: didiResults },
  };

  logger.info(
    `\nCycle done — total processed: ${totals.processed}, ` +
    `responded: ${totals.responded}, errors: ${totals.errors}`
  );
  logger.info(`  UberEats → responded: ${ueResults.responded}, errors: ${ueResults.errors}`);
  logger.info(`  DiDi     → responded: ${didiResults.responded}, errors: ${didiResults.errors}`);

  return totals;
}
