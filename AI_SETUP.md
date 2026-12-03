# TechCap AI — setup guide

TechCap AI is the research assistant at `site/ai.html`. It answers questions about European startup funding from the TechCap funding database, and shows the evidence behind each answer.

## How it works

```
Visitor's browser                Small server (Vercel)                      Google Gemini (free)
site/ai.html  ── question ──▶   api/ask.js                                 or Claude API (paid)
(GitHub Pages)                   1. sends the question to Claude  ───────▶  chooses which
                                                                            database queries to run
                                 2. runs those queries in code on   ◀───────
                                    site/data/*.json (same data as
                                    the dashboard)
                                 3. sends the computed results     ───────▶  writes the answer
                                    back to Claude                            from those results
              ◀── answer + ──    4. adds the evidence (source, date, ◀──────
                  evidence          records analysed, links), removes
                                    any link that was not in the data
```

- **No new database.** The server reads the same JSON files as the dashboard. They are bundled with every deployment, so each data update (twice a day) reaches the assistant automatically.
- **Figures are computed in code**, never by the AI. The AI picks the filters and explains the results.
- **The API key lives only on Vercel.** It is never in the website files or the browser.

## Files

| File | What it does |
| --- | --- |
| `site/ai.html`, `site/assets/ai.js`, `site/assets/ai.css` | The TechCap AI page (chat, suggestions, history on the visitor's device, charts, evidence panel) |
| `api/ask.js` | The server route: checks, rate limit, runs the question |
| `api/health.js` | Setup check, costs nothing: `/api/health` |
| `api/_lib/query.mjs` | The query engine: filters, totals, medians, breakdowns, investor profiles |
| `api/_lib/tools.mjs` | The 5 tools Claude may use, and the evidence panel |
| `api/_lib/prompt.mjs` | Claude's instructions (rules against invented figures, answer format) |
| `api/_lib/agent.mjs` | The question → tools → answer loop (max 6 steps) |
| `api/_lib/http.mjs` | Allowed websites, input limits, rate limit |
| `scripts/ai/test.mjs` | Offline tests: `node scripts/ai/test.mjs` |
| `scripts/ai/dev-server.mjs` | Local preview: `MOCK=1 node scripts/ai/dev-server.mjs`, then open http://localhost:8080/ai.html |
| `content/site.mjs` → `config.ai` | Server address and the "show in menu" switch |

## One-time setup (about 20 minutes)

### 1. AI key: free option (Google Gemini) or paid option (Claude)

TechCap AI works with either. If both keys are set, Claude is used.

**Free: Google Gemini** (no card needed)
1. Go to https://aistudio.google.com/apikey and sign in with a Google account (e.g. techcapintelligence@gmail.com).
2. Click **Create API key** and copy it.
3. In Vercel, add the variable `GEMINI_API_KEY` with this key (step 2 below).
- Free-tier limits apply (requests per minute and per day, shown in AI Studio). When they are reached, visitors see "free usage limit reached, try again later". Nothing is ever charged unless you add billing in AI Studio.
- On Google's free tier, prompts may be used by Google to improve its products. The questions concern public funding data, but do not use it for confidential client work.
- Optional: `GEMINI_MODEL` to choose another Gemini model (default `gemini-flash-latest`). `/api/health` checks the key and lists the Flash models available.

**Paid: Claude (Anthropic)**, better answer quality
1. Go to https://console.anthropic.com and sign in.
2. **Billing** → add a payment method and some credit (e.g. $10). **Limits** → set a monthly spend limit (e.g. $20).
3. **API keys** → **Create key** → name it `techcap-ai` → copy it.
4. In Vercel, add `ANTHROPIC_API_KEY` (optional `ANTHROPIC_MODEL`, default `claude-sonnet-5-5`).

Keep keys private: never in the website, GitHub, an email or a chat.

### 2. Vercel (hosts the small server; free plan to start)

1. Go to https://vercel.com/signup → **Continue with GitHub** (the account that owns `eurotech-signal`).
2. **Add New… → Project** → import **azizainoubli-cloud/eurotech-signal**.
3. Project name: `techcap-ai`. Framework preset: **Other**. Leave the build settings as they are (the repository's `vercel.json` sets them).
4. Open **Environment Variables** and add `GEMINI_API_KEY` (free) or `ANTHROPIC_API_KEY` (paid) with the key from step 1.
5. Click **Deploy**. After about a minute you get an address like `https://techcap-ai.vercel.app`.

### 3. Check it

1. Open `https://techcap-ai.vercel.app/api/health`. You should see `"ai_configured": true` (and for Gemini `"ai_check": {"ok": true}`) and `"data_loaded": true` with the number of rounds.
2. Open `https://techcap-ai.vercel.app/ai.html` and ask a suggested question. This version is private in practice (not linked anywhere).

### 4. Put it on techcapintelligence.com

In `content/site.mjs`:

```js
ai: { endpoint: 'https://techcap-ai.vercel.app/api/ask', inMenu: true },
```

Commit to `main`. The site rebuilds, "TechCap AI" appears in the menu, and the page goes into the sitemap. (Claude can do this step for you once you share the Vercel address.)

## Costs

| Item | Cost |
| --- | --- |
| Google Gemini free tier | $0, within Google's daily and per-minute limits |
| Claude Sonnet 5.5 | about $0.03–0.08 per question (2–6 database steps). 1,000 questions ≈ $30–80. |
| Claude Haiku 5.5 (if you switch `ANTHROPIC_MODEL`) | roughly 10–20× cheaper, slightly weaker reasoning |
| Vercel Hobby | free; **personal / non-commercial use only**. Move to Vercel's paid Pro plan before charging for TechCap AI (Phase 3). |
| GitHub Pages, data refresh | unchanged (free) |

## Protection against abuse

- Only techcapintelligence.com, the GitHub Pages address and the Vercel address itself may call the server (`ALLOWED_ORIGINS` to change the list).
- 20 questions per hour per visitor (`RATE_LIMIT_PER_HOUR`). This is per server instance, so treat it as a speed bump; the hard cap is the Gemini free quota (nothing is charged) or, with Claude, the Anthropic monthly spend limit.
- Questions are limited to 1,500 characters and 8 previous messages.

## Known limitations (Phase 1)

- The database has no valuations, fund sizes, LPs, revenues or news; the assistant says so.
- 55% of rounds have the stage "Other" and 12% have no disclosed amount; answers mention it when it matters.
- No web search yet: market developments outside the database are not covered (Phase 2).
- Conversation history is stored in the visitor's browser only (no accounts until Phase 3).
