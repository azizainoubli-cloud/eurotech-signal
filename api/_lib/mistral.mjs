// TechCap AI — Mistral adapter (La Plateforme). The free "Experiment" plan needs no card, only a
// verified phone number. Same message format in and out as the Claude adapter.

const URL_CHAT = 'https://api.mistral.ai/v1/chat/completions';

function toMistral(system, messages) {
  const out = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'assistant') {
      if (typeof m.content === 'string') { out.push({ role: 'assistant', content: m.content }); continue; }
      const text = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const calls = m.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
      out.push({ role: 'assistant', content: text || '', ...(calls.length ? { tool_calls: calls } : {}) });
    } else if (typeof m.content === 'string') {
      out.push({ role: 'user', content: m.content });
    } else {
      const names = new Map();
      for (const prev of messages) if (prev.role === 'assistant' && Array.isArray(prev.content)) prev.content.forEach((b) => b.type === 'tool_use' && names.set(b.id, b.name));
      for (const b of m.content) if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, name: names.get(b.tool_use_id) || 'tool', content: String(b.content) });
    }
  }
  return out;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function callMistral({ apiKey, model, system, messages, tools, toolChoice, maxTokens = 1800 }, attempt = 0) {
  const res = await fetch(URL_CHAT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model, max_tokens: maxTokens, temperature: 0.2,
      messages: toMistral(system, messages),
      ...(tools && tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })), tool_choice: toolChoice && toolChoice.type === 'none' ? 'none' : 'auto' } : {}),
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 429 && attempt < 2) { await wait(1500 * (attempt + 1)); return callMistral({ apiKey, model, system, messages, tools, toolChoice, maxTokens }, attempt + 1); } // free plan: ~1 request per second
  if (!res.ok) {
    const msg = body?.message || body?.error?.message || (typeof body?.detail === 'string' ? body.detail : JSON.stringify(body?.detail || body)).slice(0, 300);
    const err = new Error(msg || `Mistral API error ${res.status}`);
    err.status = res.status; err.type = res.status === 429 ? 'RESOURCE_EXHAUSTED' : body?.type;
    throw err;
  }
  const msg = (body.choices && body.choices[0] && body.choices[0].message) || {};
  const content = [];
  const text = Array.isArray(msg.content) ? msg.content.filter((c) => c.type === 'text').map((c) => c.text).join('') : msg.content;
  if (text) content.push({ type: 'text', text });
  for (const c of msg.tool_calls || []) {
    let input = {}; try { input = typeof c.function.arguments === 'string' ? JSON.parse(c.function.arguments || '{}') : c.function.arguments || {}; } catch { input = {}; }
    content.push({ type: 'tool_use', id: c.id, name: c.function.name, input });
  }
  return {
    content,
    stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    usage: { input_tokens: body.usage?.prompt_tokens || 0, output_tokens: body.usage?.completion_tokens || 0, cache_read_input_tokens: 0 },
  };
}

// Free check for /api/health: is the key valid and is the model listed?
export async function checkMistral(apiKey, model) {
  const res = await fetch('https://api.mistral.ai/v1/models', { headers: { authorization: `Bearer ${apiKey}` } });
  if (!res.ok) return { ok: false, status: res.status, error: res.status === 401 ? 'The key is not valid.' : `HTTP ${res.status}` };
  const list = await res.json().catch(() => ({}));
  const ids = (list.data || []).map((m) => m.id);
  return { ok: ids.includes(model), model_listed: ids.includes(model), small_models: ids.filter((i) => /small|medium/.test(i)).slice(0, 10) };
}
