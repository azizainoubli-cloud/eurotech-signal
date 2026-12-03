// TechCap AI — request checks shared by the API routes: allowed websites (CORS), input validation
// and a simple per-visitor rate limit. Kept free of any hosting-specific code so it can be tested.

const DEFAULT_ORIGINS = 'https://www.techcapintelligence.com,https://techcapintelligence.com,https://azizainoubli-cloud.github.io';
const MAX_TURNS = 8;          // previous messages kept for context
const MAX_CHARS = 1500;       // per user message
const PER_HOUR = Number(process.env.RATE_LIMIT_PER_HOUR || 20);

export function allowedOrigins() {
  const list = (process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map((s) => s.trim()).filter(Boolean);
  if (process.env.ALLOW_LOCALHOST === '1') list.push('http://localhost:8080', 'http://127.0.0.1:8080');
  return list;
}

export function corsHeaders(origin, sameSite = false) {
  const ok = origin && (sameSite || allowedOrigins().includes(origin));
  return {
    ...(ok ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}),
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
  };
}

// Returns { history } or { error }.
export function validateBody(body) {
  if (!body || typeof body !== 'object') return { error: 'Send JSON: { "messages": [{ "role": "user", "content": "..." }] }' };
  const msgs = Array.isArray(body.messages) ? body.messages : typeof body.question === 'string' ? [{ role: 'user', content: body.question }] : null;
  if (!msgs || !msgs.length) return { error: 'No question received.' };
  const history = msgs.slice(-MAX_TURNS).map((m) => ({ role: m && m.role === 'assistant' ? 'assistant' : 'user', content: String((m && m.content) || '').slice(0, m && m.role === 'assistant' ? 4000 : MAX_CHARS + 1) }));
  while (history.length && history[0].role !== 'user') history.shift();
  const q = history.at(-1);
  if (!q || q.role !== 'user' || !q.content.trim()) return { error: 'The last message must be a question.' };
  if (q.content.length > MAX_CHARS) return { error: `Please keep questions under ${MAX_CHARS} characters.` };
  // the API needs alternating roles: merge consecutive messages from the same side
  const merged = [];
  for (const m of history) { if (!m.content.trim()) continue; const p = merged.at(-1); if (p && p.role === m.role) p.content += '\n\n' + m.content; else merged.push({ ...m }); }
  return { history: merged };
}

// In-memory limiter: per server instance, so it is a speed bump, not a hard cap.
// The hard cap on spending is the monthly limit set in the Anthropic Console (see AI_SETUP.md).
const hits = new Map();
export function rateLimit(key, now = Date.now()) {
  const hour = 3600_000;
  const list = (hits.get(key) || []).filter((t) => now - t < hour);
  if (list.length >= PER_HOUR) { hits.set(key, list); return { ok: false, retryAfter: Math.ceil((hour - (now - list[0])) / 1000) }; }
  list.push(now); hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v.at(-1) > hour) hits.delete(k);
  return { ok: true, remaining: PER_HOUR - list.length };
}
