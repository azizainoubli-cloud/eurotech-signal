// TechCap AI — local preview: serves site/ and the /api routes on http://localhost:8080
//   ANTHROPIC_API_KEY=sk-ant-... node scripts/ai/dev-server.mjs   real answers (uses your API credit)
//   MOCK=1 node scripts/ai/dev-server.mjs                          no key: a scripted stand-in for Claude
//                                                                  (real database queries, canned wording)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import ask from '../../api/ask.js';
import health from '../../api/health.js';

const PORT = Number(process.env.PORT || 8080);
const ROOT = path.resolve('site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.xml': 'application/xml', '.txt': 'text/plain' };
process.env.ALLOW_LOCALHOST = '1';

if (process.env.MOCK === '1') {
  process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'mock';
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://api.anthropic.com/')) return real(url, opts);
    const body = JSON.parse(opts.body);
    const lastMsg = body.messages.at(-1);
    const reply = (o) => new Response(JSON.stringify({ usage: {}, ...o }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (typeof lastMsg.content === 'string') {
      const yearly = /evolv|trend|years/i.test(lastMsg.content);
      return reply({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'm1', name: 'funding_stats', input: yearly ? { stages: ['Series B'], group_by: 'year' } : { years: [2026], instrument: 'equity', group_by: 'country', top_n: 8 } }] });
    }
    const r = JSON.parse(lastMsg.content[0].content);
    const e = (v) => (v >= 1e9 ? `€${(v / 1e9).toFixed(1)}bn` : `€${(v / 1e6).toFixed(0)}M`);
    const g = r.groups;
    if (r.group_by === 'year') return reply({ stop_reason: 'end_turn', content: [{ type: 'text', text: `[MOCK ANSWER: wording is scripted, figures are real]\n\nSeries B funding in Europe peaked at **${e(g[0].total_eur)}** in ${g[0].key}.\n\n### Key figures\n${g.map((x) => `- ${x.key}: **${e(x.total_eur)}** across ${x.rounds} rounds${x.incomplete_period ? ' (year to date)' : ''}`).join('\n')}` }] });
    const text = `[MOCK ANSWER: wording is scripted, figures are real]\n\nThe **${g[0].key}** attracted the most venture capital in Europe in 2026 so far, with **${e(g[0].equity_eur)}** of equity funding, ahead of ${g[1].key} (**${e(g[1].equity_eur)}**) and ${g[2].key} (**${e(g[2].equity_eur)}**).\n\n### Key figures\n| Country | Equity raised | Rounds | Share |\n|---|---|---|---|\n${g.slice(0, 6).map((x) => `| ${x.key} | ${e(x.equity_eur)} | ${x.rounds} | ${(x.share_of_total * 100).toFixed(1)}% |`).join('\n')}\n\n### What the data shows\n- Europe total: **${e(r.totals.equity_eur)}** across **${r.totals.rounds.toLocaleString('en-GB')}** equity rounds (median ${e(r.totals.median_eur)}).\n- Largest round: [${r.largest_rounds[0].company}](${r.largest_rounds[0].company_page}) (${e(r.largest_rounds[0].amount_eur)}).\n\n### Interpretation\nOur reading: a handful of very large rounds weigh heavily on country rankings, so medians are a useful cross-check.\n\nScope: Europe (EU27 + UK, CH, NO, IS), 1 Jan–${r.data_as_of}, equity rounds.`;
    return reply({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
  };
}

// Vercel-style req/res helpers on top of Node's http module
function wrap(res) {
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); return res; };
  return res;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/api/ask' || url.pathname === '/api/health') {
    let raw = ''; for await (const ch of req) raw += ch;
    try { req.body = raw ? JSON.parse(raw) : null; } catch { req.body = raw; }
    return (url.pathname === '/api/ask' ? ask : health)(req, wrap(res));
  }
  const file = path.join(ROOT, path.normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
  if (!file.startsWith(ROOT)) { res.statusCode = 403; return res.end(); }
  try { const buf = await readFile(file); res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream'); res.end(buf); }
  catch { res.statusCode = 404; res.end('Not found'); }
}).listen(PORT, () => console.log(`TechCap AI preview on http://localhost:${PORT}/ai.html${process.env.MOCK === '1' ? ' (MOCK Claude)' : ''}`));
