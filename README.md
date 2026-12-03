# TechCap Intelligence

Public website tracking European startup funding: every disclosed round since 2021 by country, sector, stage and investor, with an interactive map, trends, key signals and a searchable rounds table.

- **Data:** [Tech.eu Funding Explorer](https://funding.tech.eu) API (CC BY 4.0). Israel excluded; country views cover the EU27, UK, Switzerland, Norway and Iceland.
- **Updates:** `.github/workflows/update.yml` runs `scripts/build-data.mjs` at 05:00 and 19:00 UTC (and on every push to main), saves the snapshot in `site/data/` and republishes the site on GitHub Pages. Run it by hand from the Actions tab ("Update data and publish" → Run workflow; set *full* to 1 to re-fetch every year).
- **Funds currently investing:** computed in the page from the last 12 months of rounds (refreshed with every run), with investor types from Tech.eu's investor directory (`site/data/investors.json`, also refreshed every run).
- **Latest announcements:** `site/data/announcements.json`, written by the TechCap Intelligence monthly news scan (1st of each month).
- **Early-access signup:** the Beehiiv form embedded in the "Join early access" section of `site/index.html` (form ID `e144240e-0ef7-48e0-849a-57f2a25f4973`).

## Website

The site has six pages plus the dashboard, all static files in `site/`:

| Page | File |
| --- | --- |
| Home | `index.html` |
| European Tech Intelligence Platform | `platform.html` |
| Research & Insights | `research.html` |
| Ecosystem Engagement | `engagement.html` |
| About | `about.html` |
| Contact | `contact.html` |
| Funding dashboard (live data) | `dashboard.html` |

- **Copy and settings:** `content/site.mjs`. Edit text, the contact email, LinkedIn links and the founder name there.
- **Components:** `scripts/site/components.mjs` (header, footer, cards, charts).
- **Styles and behaviour:** `site/assets/site.css` and `site/assets/site.js` (including the home page search). The dashboard and Policy & Capital use `style.css`; the dashboard logic is `app.js`.
- **Shared header:** `site/assets/shell.css` and `shell.js`, on every page. The six built pages get it from `scripts/site/components.mjs`; the build also writes it into `dashboard.html` and `policy.html` between the `<!-- shared-header -->` markers, so the menu is edited in one place (`nav` in `content/site.mjs`).
- **Dashboard sections:** four tabs (Overview, Markets, Investors, Deals). The tab, the filters and any open company or investor profile are kept in the address, e.g. `dashboard.html#tab=investors`, `dashboard.html#company=<id>` or `dashboard.html#investor=Seedcamp`, so every view can be bookmarked or shared.
- **Charts library:** d3 7.8.5 is served from `site/assets/vendor/` (no third-party CDN).
- **Visitor counts (optional):** cookieless GoatCounter. Off until `config.analytics.goatcounter` is set in `content/site.mjs`.
- **Build:** `node scripts/build-site.mjs` regenerates the six pages, `sitemap.xml` and `robots.txt`. No dependencies. The workflow runs it after every data update, so the figures on the home and platform pages stay current.
- **Before launch:** set `contact.email` (and `emailIsPlaceholder: false`), the LinkedIn URLs and, with a custom domain, `baseUrl`.

To add a platform module, a service or an audience, add an entry to the matching list in `content/site.mjs` and rebuild.

## Setup

1. Settings → Pages → Build and deployment → Source: **GitHub Actions**.
2. Actions → "Update data and publish" → **Run workflow** with *full* = 1 for the first build (takes about 5 minutes).
3. Optional custom domain: Settings → Pages → Custom domain, plus a CNAME record at your registrar pointing `www` to `<username>.github.io`.

## Policy & Capital Intelligence (add-on)

`site/policy.html` connects EU policy and public funding to the startup funding data. It is self-contained, so removing it means deleting `site/policy.html`, `site/assets/policy*`, `site/data/policy/` and `scripts/policy/`, then reverting the header link in `site/index.html` and the "Policy & Capital pipeline" step in the workflow.

- **Data** (`site/data/policy/`): curated frameworks, programmes and public-capital indicators. Every record carries its source URL, institution, publication date, retrieval date and last-verified date, plus the source's level in the hierarchy (1 = EU legislation and institutions … 5 = news). The folder also holds:
  - `developments.json`: the developments feed;
  - `calls.json`: open and forthcoming EU Funding & Tenders calls;
  - `changes.json`: append-only history of every changed field;
  - `ingest-log.json`: one entry per run, with per-source status;
  - `discrepancies.json`: places where sources disagree;
  - `insights.json`: insights that separate facts, calculations, interpretation and hypotheses;
  - `analytics.json`: the Europe-wide snapshot.
  - `scorecard.json`: settings and indicators for the policy scorecard (comparison countries, periods, thresholds, one indicator per scored policy). The page's Methodology section reads its values.
- **Pipeline** (`scripts/policy/run.mjs`): runs after the funding build as a separate workflow step that is allowed to fail. Sources and their check frequency are listed in `scripts/policy/sources.json`; ingestion is incremental, with retries, deduplication and update detection. Run `node scripts/policy/test.mjs` for the offline tests.
- **Analytics**: computed from the existing `rounds-YYYY.json` files by `site/assets/policy-analytics.js`. The page and the build share this module, so they produce the same numbers. Results are labelled with evidence levels: direct attribution, documented participation, statistical association or potential influence.
- **Policy scorecard** (the page's first section): for each scored policy, compares the change in its indicator in the EU with the change in the UK and Switzerland over the same 24-month periods before and after the policy's key date (difference-in-differences on round-count shares, € shares as a cross-check). Verdicts, confidence rules and a placebo calibration are documented on the page (`policy.html#method`); results are stored under `scorecard` in `analytics.json`.
- **Analyst layer**: a scheduled Claude task reviews newly captured items and writes cited summaries and insights. Its instructions are in `scripts/policy/ANALYST_TASK.md`.

## TechCap AI (research assistant, beta)

`site/ai.html` lets visitors ask questions about European funding in plain language. A small server function on Vercel (`api/`) runs every calculation in code on `site/data/*.json` and uses an AI model (Google Gemini free tier, or Claude) only to choose queries and explain the results; each answer shows its source, data date, records analysed, limitations and links. Nothing changes on the public site until `config.ai` in `content/site.mjs` is set. Setup, costs and file list: [AI_SETUP.md](AI_SETUP.md). Tests: `node scripts/ai/test.mjs`.
