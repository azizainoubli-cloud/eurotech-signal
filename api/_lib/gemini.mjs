// TechCap AI — Google Gemini adapter (free tier: an API key from Google AI Studio, no card needed).
// It takes and returns the same message format as the Claude adapter, so the rest of the code
// does not care which model answers.

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

// Tool schemas → Gemini function declarations (empty parameter objects are left out).
function declarations(tools) {
  return (tools || []).map((t) => {
    const d = { name: t.name, description: t.description };
    if (t.input_schema && Object.keys(t.input_schema.properties || {}).length) d.parameters = t.input_schema;
    return d;
  });
}

// Claude-style history → Gemini contents. Gemini's own parts are replayed as-is (they can carry
// "thought signatures" that Gemini requires back on the next call).
function contents(messages) {
  const names = new Map(); // tool_use id → function name (and Gemini's own id, if any)
  const out = [];
  for (const m of messages) {
    if (m.role === 'assistant') {
      if (Array.isArray(m.content)) m.content.filter((b) => b.type === 'tool_use').forEach((b) => names.set(b.id, { name: b.name, gid: b.gemini_id }));
      const parts = m._raw || (typeof m.content === 'string' ? [{ text: m.content }] : m.content.map((b) => (b.type === 'text' ? { text: b.text } : { functionCall: { name: b.name, args: b.input || {} } })));
      out.push({ role: 'model', parts });
    } else if (typeof m.content === 'string') {
      out.push({ role: 'user', parts: [{ text: m.content }] });
    } else {
      out.push({
        role: 'user',
        parts: m.content.filter((b) => b.type === 'tool_result').map((b) => {
          const n = names.get(b.tool_use_id) || { name: 'unknown' };
          let response; try { response = JSON.parse(b.content); } catch { response = { text: String(b.content) }; }
          return { functionResponse: { ...(n.gid ? { id: n.gid } : {}), name: n.name, response: { result: response } } };
        }),
      });
    }
  }
  return out;
}

// Models tried in order when one has no free quota (Google's free tier changes over time).
export const FREE_MODELS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
let working = null; // the model that last answered, per server instance

const noQuota = (e) => e.status === 404 || (e.status === 429 && /limit:\s*0\b|free.?tier|not available|quota/i.test(e.message || ''));

export async function callGemini(args) {
  const order = [...new Set([working, args.model, ...FREE_MODELS].filter(Boolean))];
  let last;
  for (const model of order) {
    try {
      const out = await geminiOnce({ ...args, model });
      if (working !== model) { working = model; console.log(JSON.stringify({ event: 'gemini_model', model })); }
      return out;
    } catch (e) {
      last = e;
      console.error('gemini', model, e.status, e.type, String(e.message).slice(0, 300));
      if (!noQuota(e)) throw e; // a real error (or per-minute limit): stop here
    }
  }
  throw last;
}

async function geminiOnce({ apiKey, model, system, messages, tools, toolChoice, maxTokens = 2048 }) {
  const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: contents(messages),
      ...(tools && tools.length ? { tools: [{ functionDeclarations: declarations(tools) }], toolConfig: { functionCallingConfig: { mode: toolChoice && toolChoice.type === 'none' ? 'NONE' : 'AUTO' } } } : {}),
      generationConfig: { maxOutputTokens: maxTokens, temperature: 0.2 },
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body?.error?.message || `Gemini API error ${res.status}`);
    err.status = res.status; err.type = body?.error?.status;
    throw err;
  }
  const cand = (body.candidates || [])[0] || {};
  const parts = (cand.content && cand.content.parts) || [];
  let n = 0;
  const content = [];
  for (const p of parts) {
    if (p.functionCall) content.push({ type: 'tool_use', id: `g${Date.now().toString(36)}_${n++}`, gemini_id: p.functionCall.id, name: p.functionCall.name, input: p.functionCall.args || {} });
    else if (typeof p.text === 'string' && !p.thought) content.push({ type: 'text', text: p.text });
  }
  const u = body.usageMetadata || {};
  return {
    content, _raw: parts,
    stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    usage: { input_tokens: u.promptTokenCount || 0, output_tokens: u.candidatesTokenCount || 0, cache_read_input_tokens: u.cachedContentTokenCount || 0 },
  };
}

// Free check used by /api/health: is the key valid and does the model exist?
export async function checkGemini(apiKey, model) {
  const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}`, { headers: { 'x-goog-api-key': apiKey } });
  if (res.ok) return { ok: true };
  const body = await res.json().catch(() => ({}));
  let available = [];
  if (res.status === 404) {
    const list = await fetch(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': apiKey } }).then((r) => r.json()).catch(() => ({}));
    available = (list.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', '')).filter((x) => /flash/.test(x));
  }
  return { ok: false, status: res.status, error: body?.error?.message || `HTTP ${res.status}`, flash_models_available: available };
}

// Tiny real request per model ("Reply OK"), to see which models answer on this key. Used by /api/health?probe=1.
export async function probeGemini(apiKey, models) {
  const out = [];
  for (const model of models) {
    try {
      const r = await geminiOnce({ apiKey, model, system: 'Reply with OK.', messages: [{ role: 'user', content: 'OK?' }], tools: [], maxTokens: 5 });
      out.push({ model, ok: true, reply: (r.content[0] && r.content[0].text || '').slice(0, 20) });
    } catch (e) { out.push({ model, ok: false, status: e.status, error: String(e.message).slice(0, 240) }); }
  }
  return out;
}
