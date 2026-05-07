import { logger, shortDelay, mediumDelay, longDelay, truncate } from '../utils.js';

// DiDi Food merchant portal (Mexico / LATAM)
const DIDI_URL = 'https://merchant.didiglobal.com';

// ─── Login ────────────────────────────────────────────────────────────────────

export async function login(page) {
  logger.info('[DiDi] Navigating to DiDi Food Merchant…');
  await page.goto(`${DIDI_URL}/login`, { waitUntil: 'networkidle2', timeout: 45000 });
  await mediumDelay();

  // Phone/email field — DiDi MX uses phone number
  const emailSel = 'input[name="account"], input[placeholder*="teléfono"], input[placeholder*="phone"], input[placeholder*="correo"], input[placeholder*="email"], input[type="tel"], input[type="text"]:first-of-type';
  await page.waitForSelector(emailSel, { timeout: 20000 });
  await humanType(page, emailSel, process.env.DIDI_PHONE ?? process.env.DIDI_EMAIL);
  await shortDelay();

  // Some flows ask for password on same page, others paginate
  const passSel = 'input[name="password"], input[type="password"]';
  const passExists = await page.$(passSel);

  if (!passExists) {
    // Click Next
    const nextBtn = await page.$('button[type="submit"], button[class*="next"], button[class*="Next"]');
    if (nextBtn) { await nextBtn.click(); await mediumDelay(); }
    await page.waitForSelector(passSel, { timeout: 20000 });
  }

  await humanType(page, passSel, process.env.DIDI_PASSWORD);
  await shortDelay();

  // Submit
  const loginBtn = await page.$('button[type="submit"], button[class*="login"], button[class*="Login"], button[class*="submit"]');
  if (loginBtn) { await loginBtn.click(); } else { await page.keyboard.press('Enter'); }
  await longDelay();

  // Confirm dashboard loaded
  try {
    await page.waitForSelector('[class*="sidebar"], [class*="Sidebar"], nav, [class*="dashboard"], [class*="Dashboard"], [class*="merchant"]', { timeout: 30000 });
    logger.info('[DiDi] Login successful');
  } catch {
    throw new Error(`[DiDi] Login may have failed — URL: ${page.url()}`);
  }
}

// ─── Discover locations ───────────────────────────────────────────────────────

export async function discoverLocations(page) {
  logger.info('[DiDi] Discovering locations…');

  // DiDi uses a store/branch switcher in the top nav or sidebar
  const switcherSel = '[class*="StoreSwitcher"], [class*="store-switcher"], [class*="branchSelect"], [class*="shopSelect"], [data-testid="store-switcher"]';
  const switcher = await page.$(switcherSel);
  if (switcher) { await switcher.click(); await mediumDelay(); }

  const locations = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('[class*="storeItem"], [class*="store-item"], [class*="branch-item"], [class*="shopItem"], [role="option"]'));
    return items.map((el, idx) => ({
      id: el.dataset.shopId || el.dataset.storeId || el.dataset.id || String(idx),
      name: el.innerText.trim().split('\n')[0] || `Sucursal DiDi ${idx + 1}`,
    }));
  });

  if (locations.length === 0) {
    const name = await page.evaluate(() =>
      document.querySelector('[class*="shopName"], [class*="storeName"], [class*="brandName"], h1')?.innerText?.trim() ?? 'La Mexicana'
    );
    logger.info(`[DiDi] Single location: ${name}`);
    return [{ id: 'default', name }];
  }

  await page.keyboard.press('Escape');
  await shortDelay();
  logger.info(`[DiDi] Found ${locations.length} location(s)`);
  return locations;
}

// ─── Switch location ──────────────────────────────────────────────────────────

export async function switchToLocation(page, location) {
  if (location.id === 'default') return;
  logger.info(`[DiDi] Switching to: ${location.name}`);

  const switcherSel = '[class*="StoreSwitcher"], [class*="store-switcher"], [class*="branchSelect"], [class*="shopSelect"]';
  const switcher = await page.$(switcherSel);
  if (!switcher) return;

  await switcher.click();
  await mediumDelay();

  const options = await page.$$('[class*="storeItem"], [class*="store-item"], [class*="branch-item"], [role="option"]');
  for (const opt of options) {
    const text = await page.evaluate((el) => el.innerText.trim(), opt);
    if (text.toLowerCase().includes(location.name.toLowerCase()) || opt.dataset?.shopId === location.id) {
      await opt.click();
      await longDelay();
      return;
    }
  }

  await page.keyboard.press('Escape');
  logger.warn(`[DiDi] Could not find option for ${location.name}`);
}

// ─── Navigate to reviews ──────────────────────────────────────────────────────

export async function navigateToReviews(page) {
  logger.info('[DiDi] Opening reviews section…');

  // Try sidebar navigation
  const reviewLink = await page.$(
    'a[href*="review"], a[href*="comment"], a[href*="rating"], a[href*="feedback"], ' +
    '[class*="reviewMenu"], [class*="commentMenu"], ' +
    '[data-testid*="review"], [data-menu*="review"]'
  );

  if (reviewLink) {
    await reviewLink.click();
  } else {
    // Direct URL fallback — DiDi merchant paths vary by region
    await page.goto(`${DIDI_URL}/v2/review`, { waitUntil: 'networkidle2', timeout: 30000 })
      .catch(() => page.goto(`${DIDI_URL}/comment`, { waitUntil: 'networkidle2', timeout: 30000 }));
  }

  await longDelay();

  await page.waitForSelector(
    '[class*="reviewCard"], [class*="review-card"], [class*="commentCard"], [class*="comment-item"], [class*="ratingItem"]',
    { timeout: 25000 }
  ).catch(() => logger.warn('[DiDi] Review cards not found — may be empty or selector needs update'));
}

// ─── Extract reviews ──────────────────────────────────────────────────────────

export async function extractReviews(page) {
  const reviews = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll(
      '[class*="reviewCard"], [class*="review-card"], [class*="commentCard"], [class*="comment-item"], [class*="ratingItem"]'
    ));

    return cards.map((card) => {
      // Review ID
      const id = card.dataset.reviewId || card.dataset.commentId || card.dataset.id || card.getAttribute('id');

      // Rating: DiDi uses star icons or a number
      let rating = 0;
      const ratingNumEl = card.querySelector('[class*="ratingNum"], [class*="score"], [class*="starScore"]');
      if (ratingNumEl) {
        rating = Math.round(parseFloat(ratingNumEl.innerText.trim()) || 0);
      } else {
        rating = card.querySelectorAll('[class*="starFill"], [class*="star-fill"], [class*="activeStar"]').length;
      }

      // Reviewer name
      const nameEl = card.querySelector('[class*="userName"], [class*="user-name"], [class*="nickname"], [class*="reviewer"]');
      const reviewerName = nameEl?.innerText?.trim() ?? null;

      // Review text
      const textEl = card.querySelector('[class*="reviewText"], [class*="review-text"], [class*="commentText"], [class*="content"], p');
      const reviewText = textEl?.innerText?.trim() ?? '';

      // Already responded?
      const responseEl = card.querySelector('[class*="replyContent"], [class*="reply-content"], [class*="merchantReply"], [class*="ownerReply"]');
      const hasResponse = responseEl !== null && responseEl.innerText.trim().length > 0;

      // Reply button
      const replyBtn = card.querySelector(
        'button[class*="reply"], button[class*="Reply"], button[class*="respond"], ' +
        '[data-testid*="reply"], [aria-label*="Responder"], [aria-label*="Reply"]'
      );

      return { id, rating, reviewerName, reviewText, hasResponse, hasReplyButton: replyBtn !== null };
    });
  });

  return reviews.filter((r) => r.reviewText && !r.hasResponse);
}

// ─── Post response ────────────────────────────────────────────────────────────

export async function postResponse(page, review, responseText, dryRun = false) {
  const reviewIndex = review._index ?? 0;
  if (dryRun) {
    logger.info(`[DiDi][DRY RUN] Would post: "${truncate(responseText)}"`);
    return true;
  }

  try {
    const cards = await page.$$(
      '[class*="reviewCard"], [class*="review-card"], [class*="commentCard"], [class*="comment-item"], [class*="ratingItem"]'
    );
    const card = cards[reviewIndex];
    if (!card) throw new Error(`Card at index ${reviewIndex} not found`);

    const replyBtn = await card.$(
      'button[class*="reply"], button[class*="Reply"], button[class*="respond"], [data-testid*="reply"], [aria-label*="Responder"]'
    );
    if (!replyBtn) throw new Error('Reply button not found');

    await replyBtn.click();
    await mediumDelay();

    const textareaSel = 'textarea[class*="reply"], textarea[class*="Reply"], textarea[placeholder*="respuesta"], textarea[placeholder*="reply"], textarea[class*="input"]';
    const textarea = await page.waitForSelector(textareaSel, { timeout: 10000 });
    if (!textarea) throw new Error('Reply textarea not found');

    await textarea.click();
    await shortDelay();

    for (const char of responseText) {
      await page.type(textareaSel, char, { delay: Math.floor(Math.random() * 80) + 30 });
    }

    await shortDelay();

    const submitBtn = await page.$('button[type="submit"][class*="reply"], button[class*="send"], button[class*="Send"], button[class*="submit"], button[aria-label*="Enviar"]');
    if (!submitBtn) throw new Error('Submit button not found');

    await submitBtn.click();
    await longDelay();

    logger.info('[DiDi] Response posted');
    return true;
  } catch (err) {
    logger.error(`[DiDi] Post failed: ${err.message}`);
    return false;
  }
}

// ─── Shared helper ────────────────────────────────────────────────────────────

async function humanType(page, selector, text) {
  await page.focus(selector);
  await shortDelay();
  for (const char of text) {
    await page.type(selector, char, { delay: Math.floor(Math.random() * 120) + 40 });
  }
}
