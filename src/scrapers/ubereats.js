import { logger, randomDelay, shortDelay, mediumDelay, longDelay, withRetry, truncate } from '../utils.js';
import { readFile, writeFile } from 'fs/promises';
import { existsSync } from 'fs';

const MANAGER_URL = 'https://merchants.ubereats.com';
const COOKIES_FILE = './session_ubereats.json';
const ALL_STORES_UUID = '79387100-772c-4c47-9450-e02b5305f8f1';
const REVIEWS_URL = `${MANAGER_URL}/manager/home/${ALL_STORES_UUID}/feedback/reviews`;

// ─── Login ────────────────────────────────────────────────────────────────────

export async function login(page) {
  logger.info('[UberEats] Attempting session restore…');

  if (existsSync(COOKIES_FILE)) {
    try {
      const cookies = JSON.parse(await readFile(COOKIES_FILE, 'utf8'));
      await page.setCookie(...cookies);
      await page.goto(MANAGER_URL, { waitUntil: 'networkidle2', timeout: 45000 });
      await longDelay();

      const url = page.url();
      if (!url.includes('auth.uber') && !url.includes('/login')) {
        logger.info('[UberEats] Session restored from cookies ✅');
        return;
      }
      logger.info('[UberEats] Saved cookies expired — doing fresh login…');
    } catch (e) {
      logger.warn('[UberEats] Could not load cookies: ' + e.message);
    }
  }

  await page.goto(MANAGER_URL, { waitUntil: 'networkidle2', timeout: 45000 });
  await longDelay();

  const signInBtn = await page.$('a[href*="login"], a[href*="sign-in"], button[data-testid="sign-in"]');
  if (signInBtn) { await signInBtn.click(); await longDelay(); }

  const emailSel = 'input[type="email"], input[name="email"], input[autocomplete="email"]';
  await page.waitForSelector(emailSel, { timeout: 25000 });
  logger.info('[UberEats] Entering email…');
  await humanType(page, emailSel, process.env.UBEREATS_EMAIL);
  await shortDelay();
  await page.keyboard.press('Enter');
  await longDelay();

  const nextSel = [
    'input[type="password"]',
    'input[name="password"]',
    'input[name="verificationCode"]',
    'input[autocomplete="one-time-code"]',
    'input[inputmode="numeric"]',
  ].join(', ');

  await page.waitForSelector(nextSel, { timeout: 30000 });
  await shortDelay();

  const otpField = await page.$('input[name="verificationCode"], input[autocomplete="one-time-code"], input[inputmode="numeric"]');
  if (otpField) {
    const code = process.env.UBEREATS_OTP;
    if (!code) throw new Error('OTP required — add UBEREATS_OTP to .env');
    logger.info('[UberEats] Entering OTP code…');
    await otpField.click();
    await shortDelay();
    await page.keyboard.type(code, { delay: 150 });
    await shortDelay();
    const verifyBtn = await page.$('button[type="submit"], button[data-testid*="verify"], button[data-testid*="continue"]');
    if (verifyBtn) await verifyBtn.click();
    else await page.keyboard.press('Enter');
    await longDelay();
    await longDelay();
    const passField = await page.$('input[type="password"], input[name="password"]');
    if (passField) {
      await passField.click();
      await shortDelay();
      await page.keyboard.type(process.env.UBEREATS_PASSWORD, { delay: 80 });
      await shortDelay();
      await page.keyboard.press('Enter');
      await longDelay();
    }
  } else {
    await page.keyboard.type(process.env.UBEREATS_PASSWORD, { delay: 80 });
    await shortDelay();
    await page.keyboard.press('Enter');
    await longDelay();
  }

  try {
    await page.waitForFunction(
      () => !window.location.href.includes('auth.uber') && !window.location.href.includes('/login'),
      { timeout: 30000 }
    );
    logger.info('[UberEats] Login successful ✅');
    const cookies = await page.cookies();
    await writeFile(COOKIES_FILE, JSON.stringify(cookies, null, 2));
    logger.info('[UberEats] Session cookies saved');
  } catch {
    throw new Error(`[UberEats] Login failed — still at: ${page.url()}`);
  }
}

// ─── Discover locations ───────────────────────────────────────────────────────
// We use the all-stores view so no per-location switching is needed.

export async function discoverLocations(page) {
  logger.info('[UberEats] Using all-stores view');
  return [{ id: ALL_STORES_UUID, name: 'La Mexicana (All Stores)' }];
}

// ─── Switch location — no-op (all-stores UUID handles everything) ─────────────

export async function switchToLocation(page, location) {
  // No-op
}

// ─── Navigate to reviews ──────────────────────────────────────────────────────

export async function navigateToReviews(page) {
  logger.info('[UberEats] Navigating to reviews list…');
  await page.goto(REVIEWS_URL, { waitUntil: 'load', timeout: 45000 });
  await longDelay();
  await longDelay();
  await longDelay(); // extra wait for React to hydrate and load review data

  const url = page.url();
  logger.info(`[UberEats] Current URL: ${url}`);

  const btnCount = await page.evaluate(() =>
    document.querySelectorAll('button[data-tracking-name="review-reply"]').length
  );
  logger.info(`[UberEats] Reply buttons visible after initial wait: ${btnCount}`);

  if (btnCount === 0) {
    await page.evaluate(() => window.scrollBy(0, 200));
    await longDelay();
    await longDelay();
    const btnCount2 = await page.evaluate(() =>
      document.querySelectorAll('button[data-tracking-name="review-reply"]').length
    );
    logger.info(`[UberEats] Reply buttons after scroll: ${btnCount2}`);
  }
}

// ─── Extract reviews ──────────────────────────────────────────────────────────

export async function extractReviews(page) {
  logger.info('[UberEats] Scrolling to load all reviews…');
  await autoScroll(page);
  await longDelay();

  logger.info('[UberEats] Extracting review data…');
  const reviews = await page.evaluate(() => {
    const replyBtns = Array.from(
      document.querySelectorAll('button[data-tracking-name="review-reply"]')
    );

    return replyBtns.map((btn) => {
      let uuid = '';
      try {
        uuid = JSON.parse(btn.dataset.trackingPayload || '{}').orderUuid || '';
      } catch {}

      // Walk up far enough to find the full review row (contains store name and reviewer info)
      // The button sits inside a small _ai div — we need to go higher to get the full row
      let row = btn.parentElement;
      for (let i = 0; i < 20 && row; i++) {
        const text = row.innerText || '';
        // Full row has store name, reviewer, and days left together
        if (
          (text.toLowerCase().includes('mexicana') || text.toLowerCase().includes('taqueri')) &&
          text.includes('days left')
        ) break;
        row = row.parentElement;
      }

      const rowText = row?.innerText || '';
      const lines = rowText.split('\n').map((l) => l.trim()).filter(Boolean);

      // Reviewer name: line after 2-letter initials (e.g. "AC" → "Anaid C")
      let reviewerName = '';
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^[A-ZÀ-ž]{2}$/.test(lines[i]) && lines[i + 1] && lines[i + 1].includes(' ')) {
          reviewerName = lines[i + 1];
          break;
        }
      }
      // Fallback: first line with a space (likely "First Last")
      if (!reviewerName) {
        reviewerName = lines.find((l) => l.includes(' ') && !l.includes('days') && !l.includes('Total') && !l.includes('Reviewed')) || 'Cliente';
      }

      // Store name: contains "Mexicana" or "Taqueri"
      let storeName = '';
      let tags = [];
      const storeIdx = lines.findIndex((l) => l.toLowerCase().includes('mexicana') || l.toLowerCase().includes('taqueri'));
      if (storeIdx >= 0) {
        storeName = lines[storeIdx];
        const dateIdx = lines.findIndex((l) => l.startsWith('Reviewed') || l.startsWith('Total') || l.includes('days left'));
        if (dateIdx > storeIdx + 1) {
          for (let i = storeIdx + 1; i < dateIdx; i++) {
            const line = lines[i];
            if (!line.match(/^\d+ order/) && !line.match(/^\d+ item/) && line !== 'New customer') {
              tags.push(line);
            }
          }
        }
      }

      const negTags = ['poorly packed', 'small tacos', 'poor quality', 'missing item', 'cold', 'wrong order'];
      const allTags = tags.join(' ').toLowerCase();
      const hasNegative = negTags.some((t) => allTags.includes(t));

      return {
        id: uuid,
        reviewerName: reviewerName || 'Cliente',
        storeName,
        reviewText: tags.join(' • '),
        rating: hasNegative ? 2 : 5,
        hasReplyButton: true,
        hasResponse: false,
      };
    });
  });

  // Filter: must have a UUID to post
  const withUuid = reviews.filter((r) => r.id);
  logger.info(`[UberEats] Found ${withUuid.length} unanswered review(s)`);
  return withUuid;
}

// ─── Post response ────────────────────────────────────────────────────────────

export async function postResponse(page, review, responseText, dryRun = false) {
  if (dryRun) {
    logger.info(`[UberEats][DRY RUN] Would reply to ${review.reviewerName}: "${truncate(responseText)}"`);
    return true;
  }

  try {
    const detailUrl = `${REVIEWS_URL}/${review.id}`;
    logger.info(`[UberEats] Opening review detail: ${detailUrl}`);

    // 'load' is more stable than 'networkidle2' for React SPAs — avoids detached frame
    await page.goto(detailUrl, { waitUntil: 'load', timeout: 45000 });
    await longDelay();
    await longDelay();
    await longDelay(); // wait for React to finish rendering the detail view

    // Wait for a textarea to exist in DOM
    await page.waitForSelector('textarea', { timeout: 20000 });
    await shortDelay();

    // Use page.evaluate() for ALL DOM interactions — never store ElementHandles,
    // which get bound to a specific frame and break when React re-renders.
    const focused = await page.evaluate(() => {
      const ta = document.querySelector('textarea');
      if (!ta) return false;
      ta.focus();
      ta.click();
      return true;
    });
    if (!focused) throw new Error('Reply textarea not found');

    await shortDelay();

    // Keyboard type avoids ElementHandle binding issues entirely
    await page.keyboard.type(responseText, { delay: 35 });
    await shortDelay();

    // Find and click Send/Enviar via evaluate (no ElementHandle stored)
    const sent = await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button'))
        .find((b) => {
          const t = b.innerText?.trim();
          return t === 'Send' || t === 'Enviar';
        });
      if (!btn) return false;
      btn.click();
      return true;
    });
    if (!sent) throw new Error('Send button not found');

    await longDelay();
    await longDelay();

    logger.info(`[UberEats] Reply sent to ${review.reviewerName} ✅`);
    return true;
  } catch (err) {
    logger.error(`[UberEats] Post failed for ${review.reviewerName}: ${err.message}`);
    return false;
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function autoScroll(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      let lastHeight = 0;
      let attempts = 0;
      const timer = setInterval(() => {
        window.scrollBy(0, 800);
        const newHeight = document.body.scrollHeight;
        if (newHeight === lastHeight || attempts > 30) {
          clearInterval(timer);
          resolve();
        }
        lastHeight = newHeight;
        attempts++;
      }, 600);
    });
  });
  await shortDelay();
}

async function humanType(page, selector, text) {
  await page.focus(selector);
  await shortDelay();
  for (const char of text) {
    await page.type(selector, char, { delay: Math.floor(Math.random() * 120) + 40 });
  }
}
