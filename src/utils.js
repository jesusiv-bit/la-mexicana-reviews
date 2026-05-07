import winston from 'winston';

// ─── Logger ──────────────────────────────────────────────────────────────────

export const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.colorize(),
    winston.format.printf(({ timestamp, level, message }) => {
      return `[${timestamp}] ${level}: ${message}`;
    })
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' }),
  ],
});

// ─── Delay helpers ────────────────────────────────────────────────────────────

/**
 * Wait a random amount of milliseconds between min and max.
 * Used throughout puppeteer actions to mimic human timing.
 */
export function randomDelay(minMs = 1500, maxMs = 4000) {
  const ms = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Short pause between micro-interactions (typing, hovering) */
export function shortDelay() {
  return randomDelay(300, 900);
}

/** Medium pause between page actions */
export function mediumDelay() {
  return randomDelay(1500, 3500);
}

/** Longer pause after navigation or form submission */
export function longDelay() {
  return randomDelay(3000, 6000);
}

// ─── Retry helper ─────────────────────────────────────────────────────────────

/**
 * Retry an async function up to `attempts` times with exponential backoff.
 */
export async function withRetry(fn, attempts = 3, label = 'operation') {
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      logger.warn(`${label} failed (attempt ${i}/${attempts}): ${err.message}`);
      if (i === attempts) throw err;
      await randomDelay(2000 * i, 5000 * i);
    }
  }
}

// ─── Language detection ───────────────────────────────────────────────────────

/** Rough heuristic: is the text mostly Spanish or English? */
export function detectLanguage(text = '') {
  const spanishMarkers = /\b(el|la|los|las|gracias|muy|bueno|malo|rico|bien|comida|servicio|excelente|pesimo|horrible|delicioso)\b/i;
  return spanishMarkers.test(text) ? 'es' : 'en';
}

// ─── Misc ─────────────────────────────────────────────────────────────────────

export function truncate(str, maxLen = 120) {
  if (!str || str.length <= maxLen) return str;
  return str.slice(0, maxLen - 1) + '…';
}
