import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { logger } from './utils.js';
import { runScraper } from './scraper.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

export const botState = {
  isRunning: false,
  lastRunAt: null,
  nextRunAt: null,
  lastRunStats: null,
  totalCycles: 0,
  stopRequested: false,
};

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

app.use(express.json());
app.use(express.static(join(__dirname, '..', 'public')));

function auth(req, res, next) {
  const pass = process.env.DASHBOARD_PASSWORD;
  if (!pass) return next();
  const provided = req.headers['x-dashboard-password'] || req.query.password;
  if (provided !== pass) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

// ─── /api/stats ───────────────────────────────────────────────────────────────

app.get('/api/stats', auth, async (req, res) => {
  try {
    const platform = req.query.platform || 'all'; // 'all' | 'ubereats' | 'didi'

    const base = () => {
      const q = supabase.from('responded_reviews').select('*', { count: 'exact', head: true });
      return platform !== 'all' ? q.eq('platform', platform) : q;
    };

    const { count: total }  = await base();
    const { count: today }  = await base().gte('responded_at', new Date(Date.now() - 86400000).toISOString());
    const { count: ueTotal} = await supabase.from('responded_reviews').select('*', { count: 'exact', head: true }).eq('platform', 'ubereats');
    const { count: ddTotal} = await supabase.from('responded_reviews').select('*', { count: 'exact', head: true }).eq('platform', 'didi');

    // Rating distribution
    const ratingQ = supabase.from('responded_reviews').select('rating');
    const { data: byRating } = platform !== 'all' ? await ratingQ.eq('platform', platform) : await ratingQ;

    const ratingCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    (byRating || []).forEach((r) => { if (r.rating >= 1 && r.rating <= 5) ratingCounts[r.rating]++; });

    // Location distribution
    const locQ = supabase.from('responded_reviews').select('location_name, platform');
    const { data: byLocation } = platform !== 'all' ? await locQ.eq('platform', platform) : await locQ;

    const locationCounts = {};
    (byLocation || []).forEach((r) => {
      const key = r.location_name || 'Desconocida';
      if (!locationCounts[key]) locationCounts[key] = { total: 0, ubereats: 0, didi: 0 };
      locationCounts[key].total++;
      locationCounts[key][r.platform] = (locationCounts[key][r.platform] || 0) + 1;
    });

    res.json({
      total: total ?? 0,
      today: today ?? 0,
      byPlatform: { ubereats: ueTotal ?? 0, didi: ddTotal ?? 0 },
      ratingCounts,
      locationCounts,
      bot: botState,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── /api/responses ───────────────────────────────────────────────────────────

app.get('/api/responses', auth, async (req, res) => {
  const page     = parseInt(req.query.page)  || 1;
  const limit    = parseInt(req.query.limit) || 20;
  const platform = req.query.platform || 'all';
  const offset   = (page - 1) * limit;

  try {
    let q = supabase.from('responded_reviews').select('*', { count: 'exact' }).order('responded_at', { ascending: false }).range(offset, offset + limit - 1);
    if (platform !== 'all') q = q.eq('platform', platform);

    const { data, error, count } = await q;
    if (error) throw error;
    res.json({ data, total: count, page, limit });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── /api/run-now ─────────────────────────────────────────────────────────────

app.post('/api/run-now', auth, async (req, res) => {
  if (botState.isRunning) return res.status(409).json({ error: 'Ya hay un ciclo en progreso' });
  res.json({ message: 'Ciclo iniciado' });

  botState.isRunning = true;
  runScraper()
    .then((stats) => {
      botState.lastRunAt   = new Date().toISOString();
      botState.lastRunStats = stats;
      botState.totalCycles++;
    })
    .catch((err) => logger.error(`Manual run error: ${err.message}`))
    .finally(() => { botState.isRunning = false; });
});

// ─── /api/stop ────────────────────────────────────────────────────────────────

app.post('/api/stop', auth, (req, res) => {
  if (!botState.isRunning) return res.status(409).json({ error: 'No hay nada corriendo' });
  botState.stopRequested = true;
  res.json({ message: 'Detención solicitada' });
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));
app.get('*', (req, res) => res.sendFile(join(__dirname, '..', 'public', 'index.html')));

export function startServer() {
  app.listen(PORT, () => logger.info(`Dashboard at http://localhost:${PORT}`));
}
