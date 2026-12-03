// TechCap AI — the tools Claude may call, their JSON schemas, and the evidence trail.
// Tools only read the snapshot; nothing here can write data or call other services.

import { fundingStats, listRounds, investorProfile, findNames, datasetInfo, QueryError, STAGES, SECTORS, REGIONS } from './query.mjs';

const FILTERS = {
  years: { type: 'array', items: { type: 'integer' }, description: 'Calendar years, e.g. [2025] or [2024, 2025]. Use instead of dates for whole years.' },
  date_from: { type: 'string', description: 'Start date YYYY-MM-DD (inclusive).' },
  date_to: { type: 'string', description: 'End date YYYY-MM-DD (inclusive).' },
  countries: { type: 'array', items: { type: 'string' }, description: 'Country names, e.g. ["France", "UK"].' },
  regions: { type: 'array', items: { type: 'string', enum: Object.keys(REGIONS) }, description: 'Predefined regions. "Europe" is the default scope anyway.' },
  scope: { type: 'string', enum: ['europe', 'all'], description: 'Default "europe" (EU27 + UK, CH, NO, IS, as on the dashboard). "all" adds non-European countries in the data such as Türkiye and Ukraine.' },
  sectors: { type: 'array', items: { type: 'string' }, description: `Tech.eu sector tags: ${SECTORS.join(', ')}. Common words like "climate tech" or "biotech" are mapped and disclosed.` },
  stages: { type: 'array', items: { type: 'string' }, description: `Stages: ${STAGES.join(', ')}. "late stage" and "early stage" are accepted.` },
  instrument: { type: 'string', enum: ['all', 'equity', 'debt', 'grant'], description: 'Default "all". Use "equity" for venture capital / VC funding questions.' },
  investors: { type: 'array', items: { type: 'string' }, description: 'Exact investor names. If unsure, call find_names first.' },
  companies: { type: 'array', items: { type: 'string' }, description: 'Exact company names. If unsure, call find_names first.' },
  min_amount_eur: { type: 'number', description: 'Only rounds of at least this many euros.' },
  max_amount_eur: { type: 'number', description: 'Only rounds of at most this many euros.' },
};

export const TOOLS = [
  {
    name: 'funding_stats',
    description: 'Compute funding statistics from the TechCap database: total euros, number of rounds, companies, average and median round size, equity/debt/grant split, optionally broken down by year, quarter, month, country, sector, stage or investor, plus the five largest matching rounds. Use for any quantitative question.',
    input_schema: { type: 'object', properties: { ...FILTERS,
      group_by: { type: 'string', enum: ['none', 'year', 'quarter', 'month', 'country', 'sector', 'stage', 'investor'] },
      sort_groups_by: { type: 'string', enum: ['total_eur', 'rounds'], description: 'For non-time breakdowns. Use "rounds" for "most active" questions.' },
      top_n: { type: 'integer', description: 'Groups to return for non-time breakdowns (default 15, max 40).' } } },
  },
  {
    name: 'list_rounds',
    description: 'List individual funding rounds matching filters, sorted by amount (largest first) or by date (latest first), with links to the source and to the company page. Max 25.',
    input_schema: { type: 'object', properties: { ...FILTERS, sort: { type: 'string', enum: ['amount', 'date'] }, limit: { type: 'integer' } } },
  },
  {
    name: 'investor_profile',
    description: 'Observed activity of one investor: rounds and euros, rounds per year, top countries, sectors and stages, frequent co-investors, recent rounds. Accepts the same filters to narrow the period or geography.',
    input_schema: { type: 'object', properties: { investor: { type: 'string', description: 'Exact investor name (use find_names if unsure).' }, ...FILTERS }, required: ['investor'] },
  },
  {
    name: 'find_names',
    description: 'Look up the exact spelling of investors, companies, sector tags or countries in the database. Use before filtering by a name you are not sure of.',
    input_schema: { type: 'object', properties: { query: { type: 'string' }, kind: { type: 'string', enum: ['any', 'investor', 'company', 'sector', 'country'] } }, required: ['query'] },
  },
  {
    name: 'dataset_info',
    description: 'What the database covers: sources, period, rounds per year, sector tags, stages, region definitions and what is NOT in it.',
    input_schema: { type: 'object', properties: {} },
  },
];

const RUN = { funding_stats: fundingStats, list_rounds: listRounds, investor_profile: investorProfile, find_names: findNames, dataset_info: (d) => datasetInfo(d) };

// Runs one tool call. Never throws: errors go back to the model as data so it can correct itself.
export function runTool(data, name, input) {
  const fn = RUN[name];
  if (!fn) return { ok: false, content: { error: `Unknown tool ${name}` }, rows: [] };
  try {
    const { result, rows } = fn(data, input || {});
    return { ok: true, content: result, rows };
  } catch (e) {
    if (e instanceof QueryError) return { ok: false, content: { error: e.message, suggestions: e.suggestions }, rows: [] };
    console.error('tool error', name, e);
    return { ok: false, content: { error: 'Internal error while computing this query.' }, rows: [] };
  }
}

// Builds the evidence block shown under each answer, from what the tools actually returned.
export function buildEvidence(calls, data) {
  const ok = calls.filter((c) => c.ok && c.name !== 'find_names' && c.name !== 'dataset_info');
  const links = new Map();
  const add = (r) => { if (r && r.company && !links.has(r.company + r.date)) links.set(r.company + r.date, r); };
  for (const c of ok) {
    (c.content.largest_rounds || []).forEach(add);
    (c.content.rounds || []).forEach(add);
    (c.content.recent_rounds || []).forEach(add);
  }
  const investors = new Map();
  for (const c of ok) {
    if (c.content.investor_page) investors.set(c.content.investor, c.content.investor_page);
    (c.content.groups || []).forEach((g) => { if (g.investor_page) investors.set(g.key, g.investor_page); });
    (c.content.filters_applied?.investors || []).forEach((n) => investors.set(n, `https://www.techcapintelligence.com/dashboard.html#investor=${encodeURIComponent(n)}`));
  }
  // chart: the last breakdown with at least two groups
  let chart = null;
  for (const c of ok) {
    if (c.content.groups && c.content.groups.length >= 2) {
      const time = ['year', 'quarter', 'month'].includes(c.content.group_by);
      const metric = c.input.sort_groups_by === 'rounds' ? 'rounds' : 'total_eur';
      chart = {
        title: `${metric === 'rounds' ? 'Number of rounds' : 'Funding (€)'} by ${c.content.group_by}`,
        kind: time ? 'column' : 'bar', metric,
        points: c.content.groups.slice(0, time ? 40 : 12).map((g) => ({ label: String(g.key), value: g[metric], note: g.incomplete_period || null })),
      };
    }
  }
  return {
    source: 'TechCap Intelligence funding database: Tech.eu Funding Explorer (CC BY 4.0) plus rounds confirmed by the TechCap multi-source scan',
    data_as_of: String(data.meta.updated || '').slice(0, 10),
    queries: ok.map((c) => ({
      tool: c.name, filters: c.content.filters_applied || null, group_by: c.content.group_by || null,
      records_analysed: c.name === 'list_rounds' ? c.content.rounds_matched : c.content.totals ? c.content.totals.rounds : c.rows.length,
      records_with_disclosed_amount: c.content.totals ? c.content.totals.rounds_with_disclosed_amount : null,
    })),
    limitations: [...new Set(ok.flatMap((c) => c.content.notes || []))],
    rounds: [...links.values()].slice(0, 15),
    investors: [...investors].slice(0, 15).map(([name, url]) => ({ name, url })),
    chart,
  };
}

// Every URL that appeared in a tool result. Links in the answer that are not in this set are removed.
export function collectUrls(calls) {
  const set = new Set();
  const walk = (v) => {
    if (typeof v === 'string') { if (/^https:\/\//.test(v)) set.add(v); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  calls.forEach((c) => walk(c.content));
  set.add('https://www.techcapintelligence.com/dashboard.html');
  set.add('https://funding.tech.eu');
  return set;
}

export function stripUnknownLinks(text, allowed) {
  return String(text || '').replace(/\[([^\]]+)\]\((\S+?)\)/g, (m, label, url) => (allowed.has(url) ? m : label));
}
