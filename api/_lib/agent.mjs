// TechCap AI — runs one question: the AI chooses tool calls, the server executes them on the
// database, Claude writes the answer from the results. The API key never leaves the server.

import { TOOLS, runTool, buildEvidence, collectUrls, stripUnknownLinks } from './tools.mjs';
import { systemPrompt } from './prompt.mjs';
import { callGemini } from './gemini.mjs';
import { callMistral } from './mistral.mjs';

// Which AI answers: Claude (paid) if its key is set, then Mistral (free Experiment plan), then Gemini.
export function provider(env = process.env) {
  if (env.ANTHROPIC_API_KEY) return { name: 'claude', apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', llm: callClaude };
  if (env.MISTRAL_API_KEY) return { name: 'mistral', apiKey: env.MISTRAL_API_KEY, model: env.MISTRAL_MODEL || 'mistral-small-latest', llm: callMistral };
  if (env.GEMINI_API_KEY) return { name: 'gemini', apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || 'gemini-flash-latest', llm: callGemini };
  return null;
}

const API_URL = 'https://api.anthropic.com/v1/messages';
const MAX_STEPS = 6;

// Calls the Anthropic Messages API with plain fetch (no SDK, no dependencies).
export async function callClaude({ apiKey, model, system, messages, tools, toolChoice, maxTokens = 1800 }) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model, max_tokens: maxTokens,
      // cache the long, unchanging part (instructions + tool schemas) to cut cost on repeat calls
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      tools, messages: messages.map((m) => ({ role: m.role, content: m.content })),
      ...(toolChoice ? { tool_choice: toolChoice } : {}),
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body?.error?.message || `Claude API error ${res.status}`);
    err.status = res.status; err.type = body?.error?.type;
    throw err;
  }
  return body;
}

export async function answer({ data, history, apiKey, model, llm = callClaude }) {
  const system = systemPrompt({ asOf: String(data.meta.updated).slice(0, 10), years: data.years });
  const messages = history.map((m) => ({ role: m.role, content: m.content }));
  const calls = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 };
  let text = '';

  for (let step = 0; step < MAX_STEPS; step++) {
    const last = step === MAX_STEPS - 1;
    // last step: tools stay defined (the history contains tool calls) but Claude must now write the answer
    const res = await llm({ apiKey, model, system, messages, tools: TOOLS, toolChoice: last ? { type: 'none' } : undefined });
    for (const k of Object.keys(usage)) usage[k] += res.usage?.[k] || 0;
    const uses = (res.content || []).filter((b) => b.type === 'tool_use');
    text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (!uses.length || res.stop_reason !== 'tool_use') break;
    messages.push({ role: 'assistant', content: res.content, ...(res._raw ? { _raw: res._raw } : {}) });
    const results = uses.map((u) => {
      const r = runTool(data, u.name, u.input);
      calls.push({ name: u.name, input: u.input || {}, ok: r.ok, content: r.content, rows: r.rows });
      return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(r.content), ...(r.ok ? {} : { is_error: true }) };
    });
    messages.push({ role: 'user', content: results });
  }
  if (!text) text = 'Sorry, I could not complete this analysis. Please try rephrasing the question or narrowing it (for example a single year or country).';

  const clean = stripUnknownLinks(text, collectUrls(calls));
  return {
    answer: clean,
    evidence: buildEvidence(calls, data),
    grounded: calls.some((c) => c.ok && !['find_names', 'dataset_info'].includes(c.name)),
    usage,
  };
}
