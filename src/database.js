import { createClient } from '@supabase/supabase-js';
import { logger } from './utils.js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
const TABLE = 'responded_reviews';

// ─── Schema (run once in Supabase SQL editor) ─────────────────────────────────
//
// CREATE TABLE IF NOT EXISTS responded_reviews (
//   id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
//   review_id       TEXT NOT NULL UNIQUE,
//   platform        TEXT NOT NULL DEFAULT 'ubereats',  -- 'ubereats' | 'didi'
//   location_id     TEXT NOT NULL,
//   location_name   TEXT,
//   reviewer_name   TEXT,
//   rating          INTEGER,
//   review_text     TEXT,
//   response_text   TEXT,
//   language        TEXT DEFAULT 'es',
//   responded_at    TIMESTAMPTZ DEFAULT NOW()
// );
//
// CREATE INDEX IF NOT EXISTS idx_review_id  ON responded_reviews(review_id);
// CREATE INDEX IF NOT EXISTS idx_platform   ON responded_reviews(platform);
// ─────────────────────────────────────────────────────────────────────────────

export async function hasBeenResponded(reviewId) {
  const { data, error } = await supabase
    .from(TABLE)
    .select('id')
    .eq('review_id', reviewId)
    .maybeSingle();

  if (error) {
    logger.warn(`DB check error for ${reviewId}: ${error.message}`);
    return false; // si DB falla, procede (está bien repetir)
  }
  return data !== null;
}

export async function markAsResponded({
  reviewId, platform, locationId, locationName,
  reviewerName, rating, reviewText, responseText, language,
}) {
  const { error } = await supabase.from(TABLE).upsert(
    {
      review_id: reviewId,
      platform: platform ?? 'ubereats',
      location_id: locationId,
      location_name: locationName,
      reviewer_name: reviewerName,
      rating,
      review_text: reviewText,
      response_text: responseText,
      language,
      responded_at: new Date().toISOString(),
    },
    { onConflict: 'review_id' }
  );

  if (error) {
    logger.warn(`DB insert error for ${reviewId}: ${error.message} — continuing anyway`);
    return; // don't crash the bot if DB write fails
  }
  logger.info(`Saved [${platform}] response for ${reviewId} (${locationName})`);
}

export async function testConnection() {
  const { error } = await supabase.from(TABLE).select('id').limit(1);
  if (error) throw new Error(`Supabase connection failed: ${error.message}`);
  logger.info('Supabase connection OK');
}
