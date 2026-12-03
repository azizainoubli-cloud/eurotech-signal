// TechCap AI — offline tests. No API key, no network: Claude is replaced by a scripted fake.
//   node scripts/ai/test.mjs
// 1. The query engine's figures are re-computed independently from the raw JSON files.
// 2. Bad inputs are rejected with useful suggestions.
// 3. The full question → tools → answer loop runs with a fake Claude, including the real HTTP request format.
// 4. Security checks: allowed websites, input limits, rate limit, invented links removed.

import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { loadData, SCOPE } from '../../api/_lib/data.mjs';
import { fundingStats, listRounds, investorProfile, findNames, resolveFilters } from '../../api/_lib/query.mjs';
import { answer } from '../../api/_lib/agent.mjs';
import { validateBody, corsHeaders, rateLimit } from '../../api/_lib/http.mjs';
import handler from '../../api/ask.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

// ---- independent reference implementation, straight from the files ----
const meta = JSON.parse(readFileSync('site/data/meta.json', 'utf8'));
const raw = [];
for (const y of Object.keys(meta.years)) {
  const f = JSON.parse(readFileSync(`site/data/rounds-${y}.json`, 'utf8'));
  const c = f.columns;
  for (const r of f.rows) raw.push(Object.fromEntries(c.map((k, i) => [k, r[i]])));
}
const ref = (pred) => {
  const rs = raw.filter(pred);
  const amts = rs.map((r) => r.amount_eur).filter((a) => a > 0).sort((a, b) => a - b);
  const total = amts.reduce((a, b) => a + b, 0);
  const debt = rs.filter((r) => r.stage === 'Debt').reduce((a, r) => a + (r.amount_eur > 0 ? r.amount_eur : 0), 0);
  const grant = rs.filter((r) => r.stage === 'Grant').reduce((a, r) => a + (r.amount_eur > 0 ? r.amount_eur : 0), 0);
  const m = amts.length ? (amts.length % 2 ? amts[(amts.length - 1) / 2] : (amts[amts.length / 2 - 1] + amts[amts.length / 2]) / 2) : null;
  return { rounds: rs.length, total, equity: total - debt - grant, median: m === null ? null : Math.round(m), disclosed: amts.length };
};
const inEU = (r) => SCOPE.includes(r.country);

const data = await loadData();
const asOf = meta.updated.slice(0, 10);

console.log('Query engine vs independent calculation');
await test('all rounds loaded', () => assert.equal(data.rounds.length, raw.length));
await test('Europe 2025 totals', () => {
  const t = fundingStats(data, { years: [2025] }).result.totals;
  const e = ref((r) => r.date >= '2025-01-01' && r.date <= '2025-12-31' && inEU(r));
  assert.deepEqual([t.rounds, t.total_eur, t.equity_eur, t.median_eur, t.rounds_with_disclosed_amount], [e.rounds, e.total, e.equity, e.median, e.disclosed]);
});
await test('France AI, equity, 2024–2026 YTD', () => {
  const t = fundingStats(data, { countries: ['France'], sectors: ['AI'], instrument: 'equity', date_from: '2024-01-01' }).result.totals;
  const e = ref((r) => r.date >= '2024-01-01' && r.date <= asOf && r.country === 'France' && String(r.sectors).split('|').includes('AI') && r.stage !== 'Debt' && r.stage !== 'Grant');
  assert.deepEqual([t.rounds, t.total_eur], [e.rounds, e.total]);
});
await test('Series B by year adds up to the overall Series B total', () => {
  const r = fundingStats(data, { stages: ['Series B'], group_by: 'year' }).result;
  assert.equal(r.groups.reduce((a, g) => a + g.total_eur, 0), r.totals.total_eur);
  for (const g of r.groups) {
    const e = ref((x) => x.stage === 'Series B' && inEU(x) && x.date.startsWith(g.key));
    assert.equal(g.total_eur, e.total, `year ${g.key}`);
  }
  assert.ok(r.groups.at(-1).incomplete_period, 'latest year flagged as incomplete');
});
await test('Nordics by country equals each country computed separately', () => {
  const r = fundingStats(data, { regions: ['Nordics'], years: [2026], group_by: 'country' }).result;
  assert.deepEqual(r.groups.map((g) => g.key).sort(), ['Denmark', 'Finland', 'Iceland', 'Norway', 'Sweden'].filter((c) => raw.some((x) => x.country === c && x.date.startsWith('2026'))).sort());
  for (const g of r.groups) assert.equal(g.total_eur, ref((x) => x.country === g.key && x.date.startsWith('2026')).total);
});
await test('investor filter counts rounds where the investor participated', () => {
  const t = fundingStats(data, { investors: ['Seedcamp'], scope: 'all' }).result.totals;
  const e = ref((r) => String(r.investors || '').split('|').some((n) => n.trim() === 'Seedcamp'));
  assert.equal(t.rounds, e.rounds);
});
await test('largest rounds really are the largest', () => {
  const r = listRounds(data, { years: [2026], limit: 5 }).result;
  const top = raw.filter((x) => x.date.startsWith('2026') && inEU(x) && x.amount_eur > 0).sort((a, b) => b.amount_eur - a.amount_eur).slice(0, 5).map((x) => x.amount_eur);
  assert.deepEqual(r.rounds.map((x) => x.amount_eur), top);
  assert.ok(r.rounds.every((x) => x.company_page && x.company_page.startsWith('https://www.techcapintelligence.com/dashboard.html#company=')));
});
await test('investor profile totals match its own filter', () => {
  const p = investorProfile(data, { investor: 'Bpifrance', years: [2025] }).result;
  const s = fundingStats(data, { investors: ['Bpifrance'], years: [2025] }).result.totals;
  assert.equal(p.totals.rounds, s.rounds);
  assert.ok(p.notes.some((n) => n.includes('not an investment mandate')));
});

console.log('Validation');
await test('unknown country rejected with suggestions', () => assert.throws(() => resolveFilters(data, { countries: ['Atlantis'] }), (e) => e.suggestions.includes('France')));
await test('aliases: United Kingdom → UK, Czechia → Czech Republic', () => assert.deepEqual(resolveFilters(data, { countries: ['United Kingdom', 'Czechia'] }).applied.countries, ['UK', 'Czech Republic']));
await test('"climate tech" basket disclosed', () => { const q = resolveFilters(data, { sectors: ['climate tech'] }); assert.deepEqual(q.applied.sectors, ['Cleantech', 'Energy']); assert.ok(q.notes.some((n) => n.includes('Cleantech + Energy'))); });
await test('misspelt investor returns candidates', () => assert.throws(() => resolveFilters(data, { investors: ['Index'] }), (e) => e.suggestions.some((s) => s.startsWith('Index Ventures'))));
await test('future dates clamp to the data date; impossible ranges are refused', () => {
  assert.equal(resolveFilters(data, { date_to: '2030-01-01' }).to, asOf);
  assert.throws(() => resolveFilters(data, { date_from: '2031-01-01' }));
  assert.throws(() => resolveFilters(data, { years: [2015] }));
});
await test('find_names finds HTGF', () => assert.ok(findNames(data, { query: 'htgf', kind: 'investor' }).result.investors.length));
await test('small samples are flagged', () => assert.ok(fundingStats(data, { countries: ['Malta'], years: [2026] }).result.notes.some((n) => n.includes('too few'))));

console.log('Question → tools → answer (fake Claude)');
await test('answer uses tool results, keeps real links, removes invented ones', async () => {
  const script = [
    { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Checking.' }, { type: 'tool_use', id: 't1', name: 'funding_stats', input: { years: [2026], group_by: 'country', instrument: 'equity' } }] },
    null, // filled below from the tool result
  ];
  const fake = async ({ messages, tools }) => {
    assert.ok(tools && tools.length === 5);
    if (messages.length === 1) return script[0];
    const result = JSON.parse(messages.at(-1).content[0].content);
    const top = result.groups[0];
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: `**${top.key}** leads. [real](${result.largest_rounds[0].company_page}) [fake](https://evil.example/x)` }] };
  };
  const out = await answer({ data, history: [{ role: 'user', content: 'Which countries raised most VC in 2026?' }], apiKey: 'x', model: 'm', llm: fake });
  assert.ok(out.answer.includes('**UK** leads'));
  assert.ok(out.answer.includes('[real](https://www.techcapintelligence.com/dashboard.html#company='));
  assert.ok(!out.answer.includes('evil.example'));
  assert.equal(out.grounded, true);
  assert.equal(out.evidence.queries[0].records_analysed, fundingStats(data, { years: [2026], instrument: 'equity' }).result.totals.rounds);
  assert.equal(out.evidence.chart.points[0].label, 'UK');
  assert.ok(out.evidence.rounds.length >= 5);
});
await test('tool errors go back to Claude, which can correct itself', async () => {
  let saw = null;
  const fake = async ({ messages }) => {
    if (messages.length === 1) return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'a', name: 'funding_stats', input: { investors: ['Index'] } }] };
    if (messages.length === 3) { saw = messages.at(-1).content[0]; return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'b', name: 'funding_stats', input: { investors: ['Index Ventures'] } }] }; }
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] };
  };
  const out = await answer({ data, history: [{ role: 'user', content: 'Index?' }], apiKey: 'x', model: 'm', llm: fake });
  assert.equal(saw.is_error, true);
  assert.ok(JSON.parse(saw.content).suggestions.length);
  assert.equal(out.evidence.queries.length, 1);
  assert.deepEqual(out.evidence.investors.map((i) => i.name), ['Index Ventures']);
});
await test('loop stops after 6 steps and forces a written answer', async () => {
  let n = 0, lastChoice;
  const fake = async ({ toolChoice }) => { n++; lastChoice = toolChoice; return toolChoice ? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Final.' }] } : { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'x' + n, name: 'dataset_info', input: {} }] }; };
  const out = await answer({ data, history: [{ role: 'user', content: 'loop' }], apiKey: 'x', model: 'm', llm: fake });
  assert.equal(n, 6); assert.deepEqual(lastChoice, { type: 'none' }); assert.equal(out.answer, 'Final.'); assert.equal(out.grounded, false);
});

console.log('HTTP endpoint (real request format, Claude API replaced by a stub)');
const mockRes = () => { const r = { headers: {}, code: 0, body: null, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } }; return r; };
await test('missing API key → 503, no AI call', async () => {
  delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY; delete process.env.MISTRAL_API_KEY;
  const res = mockRes();
  await handler({ method: 'POST', headers: { origin: 'https://www.techcapintelligence.com' }, body: { question: 'hi' } }, res);
  assert.equal(res.code, 503);
});
await test('other websites are refused (403); allowed site gets CORS header', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const bad = mockRes();
  await handler({ method: 'POST', headers: { origin: 'https://copycat.example' }, body: { question: 'hi' } }, bad);
  assert.equal(bad.code, 403);
  assert.equal(corsHeaders('https://www.techcapintelligence.com')['access-control-allow-origin'], 'https://www.techcapintelligence.com');
  assert.equal(corsHeaders('https://techcap-ai.vercel.app', true)['access-control-allow-origin'], 'https://techcap-ai.vercel.app');
  assert.equal(corsHeaders('https://techcap-ai.vercel.app')['access-control-allow-origin'], undefined);
});
await test('full request: sends key in header only, returns answer + evidence', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const realFetch = globalThis.fetch; const sent = [];
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body); sent.push({ url, headers: opts.headers, body });
    const reply = sent.length === 1
      ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'list_rounds', input: { countries: ['France'], sectors: ['AI'], limit: 3 } }], usage: { input_tokens: 10, output_tokens: 5 } }
      : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Largest French AI rounds listed.' }], usage: { input_tokens: 10, output_tokens: 5 } };
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const res = mockRes();
    await handler({ method: 'POST', headers: { origin: 'https://www.techcapintelligence.com', 'x-forwarded-for': '1.2.3.4' }, body: { messages: [{ role: 'user', content: 'Biggest rounds in French AI?' }] } }, res);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.equal(sent[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(sent[0].headers['x-api-key'], 'test-key');
    assert.equal(sent[0].body.model, 'claude-sonnet-5-5');
    assert.ok(!JSON.stringify(res.body).includes('test-key'), 'key never returned');
    assert.equal(res.body.evidence.rounds.length, 3);
    assert.ok(res.body.evidence.rounds.every((r) => r.country === 'France' && r.sectors.includes('AI')));
  } finally { globalThis.fetch = realFetch; }
});
await test('input limits', () => {
  assert.ok(validateBody({}).error);
  assert.ok(validateBody({ messages: [{ role: 'user', content: 'x'.repeat(2000) }] }).error);
  assert.deepEqual(validateBody({ messages: [{ role: 'assistant', content: 'hello' }, { role: 'user', content: 'q' }] }).history, [{ role: 'user', content: 'q' }]);
});
await test('rate limit kicks in', () => {
  const t = Date.now(); let r;
  for (let i = 0; i < 25; i++) r = rateLimit('9.9.9.9', t);
  assert.equal(r.ok, false);
  assert.equal(rateLimit('9.9.9.9', t + 3600_001).ok, true);
});

console.log('Free option: Google Gemini (API replaced by a stub)');
await test('Gemini: request format, tool call round-trip, thought signature replayed, key in header only', async () => {
  delete process.env.ANTHROPIC_API_KEY; process.env.GEMINI_API_KEY = 'g-key';
  const realFetch = globalThis.fetch; const sent = [];
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body); sent.push({ url: String(url), headers: opts.headers, body });
    const reply = sent.length === 1
      ? { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'funding_stats', args: { years: [2026], countries: ['France'] } }, thoughtSignature: 'SIG123' }] } }], usageMetadata: { promptTokenCount: 5 } }
      : { candidates: [{ content: { role: 'model', parts: [{ text: 'France total computed.' }] }, finishReason: 'STOP' }] };
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const res = mockRes();
    await handler({ method: 'POST', headers: { origin: 'https://www.techcapintelligence.com', 'x-forwarded-for': '5.5.5.5' }, body: { question: 'France 2026?' } }, res);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.ok(sent[0].url.includes('/models/gemini-flash-latest:generateContent'));
    assert.ok(!sent[0].url.includes('g-key'), 'key not in URL');
    assert.equal(sent[0].headers['x-goog-api-key'], 'g-key');
    assert.equal(sent[0].body.tools[0].functionDeclarations.length, 5);
    assert.ok(!sent[0].body.tools[0].functionDeclarations.find((d) => d.name === 'dataset_info').parameters, 'empty schema omitted');
    const turn2 = sent[1].body.contents;
    assert.equal(turn2[1].role, 'model'); assert.equal(turn2[1].parts[0].thoughtSignature, 'SIG123');
    const fr = turn2[2].parts[0].functionResponse;
    assert.equal(fr.name, 'funding_stats');
    assert.equal(fr.response.result.totals.rounds, fundingStats(data, { years: [2026], countries: ['France'] }).result.totals.rounds);
    assert.equal(res.body.answer, 'France total computed.');
    assert.equal(res.body.grounded, true);
  } finally { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; }
});
await test('Gemini: free-quota error gives a clear message', async () => {
  process.env.GEMINI_API_KEY = 'g-key';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota' } }), { status: 429 });
  try {
    const res = mockRes();
    await handler({ method: 'POST', headers: { origin: 'https://www.techcapintelligence.com', 'x-forwarded-for': '6.6.6.6' }, body: { question: 'x' } }, res);
    assert.equal(res.code, 503); assert.ok(res.body.error.includes('free usage limit'));
  } finally { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; }
});

await test('Gemini: a model with no free quota is skipped automatically', async () => {
  process.env.GEMINI_API_KEY = 'g-key';
  const realFetch = globalThis.fetch; const tried = [];
  globalThis.fetch = async (url) => {
    const m = String(url).match(/models\/([^:]+):/)[1]; tried.push(m);
    if (m === 'gemini-flash-latest') return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-x' } }), { status: 429 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Answer from ' + m }] } }] }), { status: 200 });
  };
  try {
    const res = mockRes();
    await handler({ method: 'POST', headers: { origin: 'https://www.techcapintelligence.com', 'x-forwarded-for': '7.7.7.7' }, body: { question: 'x' } }, res);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.deepEqual(tried, ['gemini-flash-latest', 'gemini-2.5-flash']);
    assert.equal(res.body.answer, 'Answer from gemini-2.5-flash');
  } finally { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; }
});

console.log('Free option: Mistral (API replaced by a stub)');
await test('Mistral: OpenAI-style request, tool call round-trip, key in header, retries once on 429', async () => {
  delete process.env.ANTHROPIC_API_KEY; process.env.MISTRAL_API_KEY = 'm-key'; process.env.GEMINI_API_KEY = 'ignored';
  const realFetch = globalThis.fetch; const sent = []; let first429 = true;
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body); sent.push({ url: String(url), headers: opts.headers, body });
    if (first429) { first429 = false; return new Response(JSON.stringify({ message: 'Requests rate limit exceeded' }), { status: 429 }); }
    const toolTurn = !body.messages.some((m) => m.role === 'tool');
    const reply = toolTurn
      ? { choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'abc123XYZ', type: 'function', function: { name: 'list_rounds', arguments: '{"countries":["France"],"sectors":["AI"],"limit":3}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 9, completion_tokens: 3 } }
      : { choices: [{ message: { role: 'assistant', content: 'Here are the largest French AI rounds.' }, finish_reason: 'stop' }] };
    return new Response(JSON.stringify(reply), { status: 200 });
  };
  try {
    const res = mockRes();
    await handler({ method: 'POST', headers: { origin: 'https://www.techcapintelligence.com', 'x-forwarded-for': '8.8.8.8' }, body: { question: 'Biggest French AI rounds?' } }, res);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.equal(sent[0].url, 'https://api.mistral.ai/v1/chat/completions');
    assert.equal(sent[0].headers.authorization, 'Bearer m-key');
    assert.equal(sent[0].body.model, 'mistral-small-latest');
    assert.equal(sent[0].body.messages[0].role, 'system');
    assert.equal(sent[0].body.tools.length, 5);
    const last = sent.at(-1).body.messages;
    assert.equal(last.at(-2).tool_calls[0].id, 'abc123XYZ');
    assert.equal(last.at(-1).role, 'tool'); assert.equal(last.at(-1).tool_call_id, 'abc123XYZ'); assert.equal(last.at(-1).name, 'list_rounds');
    assert.equal(JSON.parse(last.at(-1).content).rounds.length, 3);
    assert.equal(res.body.answer, 'Here are the largest French AI rounds.');
    assert.equal(res.body.evidence.rounds.length, 3);
  } finally { globalThis.fetch = realFetch; delete process.env.MISTRAL_API_KEY; delete process.env.GEMINI_API_KEY; }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
