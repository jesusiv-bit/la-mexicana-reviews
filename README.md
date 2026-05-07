# 🌮 La Mexicana — UberEats Review Responder

Automated system that monitors UberEats reviews across all La Mexicana locations, generates warm and authentic responses via Claude AI, and posts them automatically — without ever sounding like a bot.

---

## How it works

```
Cron (every 2–3 hrs, randomized)
  → Puppeteer logs into UberEats Manager
  → Switches through each restaurant location
  → Finds reviews without a response
  → Checks Supabase (no duplicates)
  → Claude generates a warm, on-brand reply
  → Posts the response through the UI
  → Saves review ID to Supabase
```

---

## Project structure

```
ubereats-review-responder/
├── index.js              # Entry point + env validation
├── src/
│   ├── scraper.js        # Puppeteer automation (login, navigation, posting)
│   ├── generator.js      # Claude API response generation
│   ├── database.js       # Supabase integration
│   ├── scheduler.js      # Randomized cron loop
│   └── utils.js          # Logger, delays, helpers
├── logs/                 # Auto-created on first run
├── .env.example
└── package.json
```

---

## Local setup

### 1. Clone & install

```bash
git clone <your-repo>
cd ubereats-review-responder
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env with your credentials
```

### 3. Create the Supabase table

Open the **SQL Editor** in your Supabase project and run:

```sql
CREATE TABLE IF NOT EXISTS responded_reviews (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  review_id       TEXT NOT NULL UNIQUE,
  location_id     TEXT NOT NULL,
  location_name   TEXT,
  reviewer_name   TEXT,
  rating          INTEGER,
  review_text     TEXT,
  response_text   TEXT,
  language        TEXT DEFAULT 'es',
  responded_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_review_id ON responded_reviews(review_id);
```

### 4. Test individual modules

```bash
# Test Claude response generation (no browser needed)
node src/generator.js

# Test DB connection
node src/database.js

# Dry run full scraper (no responses posted)
DRY_RUN=true node index.js
```

### 5. Run

```bash
npm start
```

---

## Deploy to Render

### Prerequisites
- A [Render](https://render.com) account
- Your code pushed to a GitHub/GitLab repo

### Steps

1. **Create a new Web Service** on Render
   - Runtime: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Plan: **Starter** ($7/mo) or higher — free tier sleeps after inactivity

2. **Add environment variables** under *Environment → Environment Variables*:
   ```
   UBEREATS_EMAIL       = your UberEats Manager email
   UBEREATS_PASSWORD    = your password
   ANTHROPIC_API_KEY    = sk-ant-...
   SUPABASE_URL         = https://xxxx.supabase.co
   SUPABASE_KEY         = eyJ...
   DRY_RUN              = false
   LOCATION_IDS         = (leave empty to auto-detect all)
   ```

3. **Add Puppeteer buildpack** — Render's default Node image lacks Chromium deps.
   In your Render service settings, set:
   - **Environment** → add env var: `PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=false`
   - Or add a `render.yaml` (see below)

4. **Deploy** — Render auto-deploys on push to `main`.

### render.yaml (optional Infrastructure-as-Code)

```yaml
services:
  - type: web
    name: lamexicana-review-bot
    runtime: node
    buildCommand: npm install
    startCommand: npm start
    envVars:
      - key: UBEREATS_EMAIL
        sync: false
      - key: UBEREATS_PASSWORD
        sync: false
      - key: ANTHROPIC_API_KEY
        sync: false
      - key: SUPABASE_URL
        sync: false
      - key: SUPABASE_KEY
        sync: false
      - key: DRY_RUN
        value: false
      - key: NODE_ENV
        value: production
```

---

## Selector maintenance

UberEats Manager is a React app and **their CSS class names change occasionally**. If the scraper stops working:

1. Open `https://restaurant.uber.com` in Chrome DevTools
2. Inspect the reviews section to find updated class names or `data-testid` attributes
3. Update the relevant selectors in `src/scraper.js`

The scraper uses `data-testid` attributes first (more stable) and falls back to class-name patterns.

---

## Environment variables reference

| Variable | Required | Description |
|---|---|---|
| `UBEREATS_EMAIL` | ✅ | UberEats Manager login email |
| `UBEREATS_PASSWORD` | ✅ | UberEats Manager password |
| `ANTHROPIC_API_KEY` | ✅ | Anthropic API key |
| `SUPABASE_URL` | ✅ | Your Supabase project URL |
| `SUPABASE_KEY` | ✅ | Supabase anon/service key |
| `DRY_RUN` | ❌ | Set `true` to log without posting |
| `LOCATION_IDS` | ❌ | Comma-separated IDs to filter locations |
| `CRON_SCHEDULE` | ❌ | Override default schedule (e.g. `0 */2 * * *`) |

---

## Bot-detection mitigations

- **puppeteer-extra-plugin-stealth** removes Puppeteer fingerprints
- Random 1.5–4s delays between every UI interaction
- Human-like character-by-character typing with variable speed
- Random 0–3 min boot delay so deploys don't fire at exact same time
- Dynamic scheduling: next cycle = 2h + random(0–60min) — no fixed cron pattern
- Realistic `User-Agent` and `Accept-Language` headers (es-MX)

---

## Multi-location flow

The scraper auto-discovers all locations linked to the UberEats Manager account via the store switcher. To limit to specific branches, set `LOCATION_IDS` to a comma-separated list of the IDs visible in the UberEats URL or store switcher's `data-store-id` attributes.
