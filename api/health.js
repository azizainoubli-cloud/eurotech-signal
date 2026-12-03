// TechCap AI — GET /api/health: checks the setup without spending any AI credit.
// Shows whether the data loads and whether a key is configured (never the key itself).

import { loadData } from './_lib/data.mjs';

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  const out = { api_key_configured: Boolean(process.env.ANTHROPIC_API_KEY), model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5' };
  try {
    const d = await loadData();
    Object.assign(out, { data_loaded: true, rounds: d.rounds.length, data_as_of: String(d.meta.updated).slice(0, 10) });
  } catch (e) {
    Object.assign(out, { data_loaded: false, data_error: e.message });
  }
  res.status(out.data_loaded ? 200 : 500).json(out);
}
