// TechCap AI — GET /api/health: checks the setup without asking the AI any question.
// Shows whether the data loads, which AI is configured and (Gemini) whether the key and model work.
// Never shows the key itself.

import { loadData } from './_lib/data.mjs';
import { provider } from './_lib/agent.mjs';
import { checkGemini, probeGemini, FREE_MODELS } from './_lib/gemini.mjs';
import { checkMistral } from './_lib/mistral.mjs';

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  const ai = provider();
  const out = { ai_configured: Boolean(ai), provider: ai ? ai.name : null, model: ai ? ai.model : null };
  if (ai && ai.name === 'mistral') {
    try { out.ai_check = await checkMistral(ai.apiKey, ai.model); } catch (e) { out.ai_check = { ok: false, error: e.message }; }
  }
  if (ai && ai.name === 'gemini') {
    try { out.ai_check = await checkGemini(ai.apiKey, ai.model); } catch (e) { out.ai_check = { ok: false, error: e.message }; }
    // ?probe=1 sends one tiny request per free model (a few tokens each) to show which ones answer
    const probe = req.query ? req.query.probe : new URL(req.url, 'http://x').searchParams.get('probe');
    if (probe === '1') out.probe = await probeGemini(ai.apiKey, [...new Set([ai.model, ...FREE_MODELS])]);
  }
  try {
    const d = await loadData();
    Object.assign(out, { data_loaded: true, rounds: d.rounds.length, data_as_of: String(d.meta.updated).slice(0, 10) });
  } catch (e) {
    Object.assign(out, { data_loaded: false, data_error: e.message });
  }
  res.status(out.data_loaded ? 200 : 500).json(out);
}
