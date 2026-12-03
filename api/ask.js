// TechCap AI — POST /api/ask  { messages: [{ role: "user" | "assistant", content: "..." }] }
// Returns { answer (Markdown), evidence, grounded }. Runs on Vercel (Node.js). Secrets come from
// Vercel environment variables, never from the browser.

import { loadData } from './_lib/data.mjs';
import { answer, provider } from './_lib/agent.mjs';
import { corsHeaders, validateBody, rateLimit } from './_lib/http.mjs';

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  // the page served by this same deployment (e.g. https://techcap-ai.vercel.app/ai.html) is always allowed
  const sameSite = origin && req.headers.host && origin === `https://${req.headers.host}`;
  for (const [k, v] of Object.entries(corsHeaders(origin, sameSite))) res.setHeader(k, v);
  res.setHeader('cache-control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  if (origin && !res.getHeader('access-control-allow-origin')) return res.status(403).json({ error: 'This website is not allowed to use TechCap AI.' });

  const ai = provider();
  if (!ai) return res.status(503).json({ error: 'TechCap AI is not configured yet (missing API key on the server).' });

  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const rl = rateLimit(ip);
  if (!rl.ok) { res.setHeader('retry-after', String(rl.retryAfter)); return res.status(429).json({ error: 'You have reached the hourly limit of free questions. Please try again later.' }); }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const v = validateBody(body);
  if (v.error) return res.status(400).json({ error: v.error });

  try {
    const data = await loadData();
    const out = await answer({ data, history: v.history, apiKey: ai.apiKey, model: ai.model, llm: ai.llm });
    console.log(JSON.stringify({ event: 'ask', provider: ai.name, chars: v.history.at(-1).content.length, grounded: out.grounded, usage: out.usage }));
    return res.status(200).json({ answer: out.answer, evidence: out.evidence, grounded: out.grounded });
  } catch (e) {
    console.error('ask failed', e.status || '', e.type || '', e.message);
    const busy = e.status === 429 || e.status === 503 || e.status === 529 || e.type === 'overloaded_error' || e.type === 'RESOURCE_EXHAUSTED';
    return res.status(busy ? 503 : 500).json({ error: busy ? 'TechCap AI has reached its free usage limit for now. Please try again in a minute (or tomorrow if the daily limit is reached).' : 'Something went wrong while answering. Please try again.' });
  }
}
