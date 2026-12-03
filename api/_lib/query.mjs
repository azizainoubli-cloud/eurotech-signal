// TechCap AI — the query engine. Every figure the assistant reports is computed here, in code,
// from the funding snapshot. The language model only chooses the filters and explains the results.
// Definitions match the dashboard (site/assets/app.js): equity = all rounds except Debt and Grant;
// medians and averages use rounds with a disclosed amount only.

import { SCOPE, norm } from './data.mjs';

export const SITE = 'https://www.techcapintelligence.com/';
export const STAGES = ['Pre-Seed', 'Seed', 'Early VC', 'Series A', 'Series B', 'Series C', 'Series D+', 'Growth/Late', 'Debt', 'Grant', 'Crowdfunding', 'ICO', 'Other'];
export const SECTORS = ['Software', 'Fintech', 'Healthtech', 'Cleantech', 'Energy', 'Transportation', 'AI', 'E-commerce', 'Foodtech', 'Deeptech', 'Cybersecurity', 'Edtech', 'Proptech', 'Agritech', 'HRtech', 'Gaming', 'Marketing', 'Robotics', 'Media', 'Hardware', 'Travel', 'Consumer', 'Sports', 'Space', 'Legaltech', 'Semiconductors', 'Wellness & Beauty', 'Fashion', 'Cloud', 'Telecom', 'Defence', 'Blockchain'];

// Regions: fixed, published definitions (shown with every answer that uses them).
export const REGIONS = {
  'Nordics': ['Denmark', 'Finland', 'Iceland', 'Norway', 'Sweden'],
  'Baltics': ['Estonia', 'Latvia', 'Lithuania'],
  'DACH': ['Germany', 'Austria', 'Switzerland'],
  'Benelux': ['Belgium', 'Netherlands', 'Luxembourg'],
  'Southern Europe': ['Spain', 'Portugal', 'Italy', 'Greece', 'Cyprus', 'Malta'],
  'CEE': ['Poland', 'Czech Republic', 'Slovakia', 'Hungary', 'Romania', 'Bulgaria', 'Croatia', 'Slovenia', 'Estonia', 'Latvia', 'Lithuania'],
  'EU27': SCOPE.filter((c) => !['UK', 'Switzerland', 'Norway', 'Iceland'].includes(c)),
  'Europe': SCOPE,
};
const REGION_ALIASES = { 'nordic': 'Nordics', 'nordics': 'Nordics', 'scandinavia': 'Nordics', 'baltic': 'Baltics', 'baltics': 'Baltics', 'dach': 'DACH', 'benelux': 'Benelux', 'southern europe': 'Southern Europe', 'south europe': 'Southern Europe', 'cee': 'CEE', 'central and eastern europe': 'CEE', 'eastern europe': 'CEE', 'eu': 'EU27', 'eu27': 'EU27', 'european union': 'EU27', 'europe': 'Europe' };
const COUNTRY_ALIASES = { 'united kingdom': 'UK', 'great britain': 'UK', 'britain': 'UK', 'england': 'UK', 'uk': 'UK', 'gb': 'UK', 'czechia': 'Czech Republic', 'turkey': 'Türkiye', 'turkiye': 'Türkiye', 'holland': 'Netherlands', 'the netherlands': 'Netherlands', 'swiss': 'Switzerland', 'french': 'France', 'german': 'Germany', 'spanish': 'Spain', 'italian': 'Italy', 'dutch': 'Netherlands', 'swedish': 'Sweden', 'danish': 'Denmark', 'finnish': 'Finland', 'norwegian': 'Norway', 'polish': 'Poland', 'irish': 'Ireland', 'portuguese': 'Portugal', 'belgian': 'Belgium', 'austrian': 'Austria', 'estonian': 'Estonia' };
// Sector words that map to one or more Tech.eu tags. Baskets are always disclosed in the answer.
const SECTOR_ALIASES = {
  'artificial intelligence': ['AI'], 'ai': ['AI'], 'genai': ['AI'], 'machine learning': ['AI'],
  'climate': ['Cleantech', 'Energy'], 'climate tech': ['Cleantech', 'Energy'], 'climatetech': ['Cleantech', 'Energy'], 'greentech': ['Cleantech', 'Energy'],
  'deep tech': ['Deeptech'], 'deeptech': ['Deeptech'],
  'health': ['Healthtech'], 'health tech': ['Healthtech'], 'medtech': ['Healthtech'], 'biotech': ['Healthtech'], 'life sciences': ['Healthtech'],
  'defense': ['Defence'], 'defence tech': ['Defence'], 'defense tech': ['Defence'],
  'mobility': ['Transportation'], 'transport': ['Transportation'], 'saas': ['Software'], 'quantum': ['Deeptech'],
  'food': ['Foodtech'], 'agtech': ['Agritech'], 'agri tech': ['Agritech'], 'ed tech': ['Edtech'], 'education': ['Edtech'],
  'prop tech': ['Proptech'], 'real estate': ['Proptech'], 'cyber': ['Cybersecurity'], 'security': ['Cybersecurity'],
  'crypto': ['Blockchain'], 'web3': ['Blockchain'], 'chips': ['Semiconductors'], 'semiconductor': ['Semiconductors'],
  'ecommerce': ['E-commerce'], 'retail': ['E-commerce'], 'hr tech': ['HRtech'], 'legal tech': ['Legaltech'], 'spacetech': ['Space'],
};
const STAGE_ALIASES = {
  'preseed': ['Pre-Seed'], 'pre seed': ['Pre-Seed'], 'seed': ['Seed'], 'series a': ['Series A'], 'series b': ['Series B'], 'series c': ['Series C'],
  'series d': ['Series D+'], 'series e': ['Series D+'], 'series f': ['Series D+'], 'series d+': ['Series D+'], 'growth': ['Growth/Late'], 'late': ['Growth/Late'],
  'late stage': ['Series C', 'Series D+', 'Growth/Late'], 'early stage': ['Pre-Seed', 'Seed', 'Early VC', 'Series A'], 'venture debt': ['Debt'], 'debt': ['Debt'], 'grant': ['Grant'], 'grants': ['Grant'],
};

const NOT_EQUITY = new Set(['Debt', 'Grant']);
const MAX_LIST = 25;

export class QueryError extends Error {
  constructor(message, suggestions = []) { super(message); this.suggestions = suggestions; }
}

// ---------- name indexes (built once per data load) ----------
const idx = new WeakMap();
function indexes(data) {
  if (idx.has(data)) return idx.get(data);
  const inv = new Map(), comp = new Map(), countries = new Map();
  for (const r of data.rounds) {
    for (const name of r.investors) {
      const k = norm(name); if (!k) continue;
      const o = inv.get(k) || { name, rounds: 0, forms: new Map() };
      o.rounds++; o.forms.set(name, (o.forms.get(name) || 0) + 1); inv.set(k, o);
    }
    const ck = norm(r.company);
    if (ck) { const o = comp.get(ck) || { name: r.company, ids: new Map(), rounds: 0 }; o.rounds++; o.ids.set(r.company_id, (o.ids.get(r.company_id) || 0) + 1); comp.set(ck, o); }
    if (r.country) countries.set(r.country, (countries.get(r.country) || 0) + 1);
  }
  for (const o of inv.values()) o.name = [...o.forms].sort((a, b) => b[1] - a[1])[0][0];
  const out = { inv, comp, countries };
  idx.set(data, out);
  return out;
}

function closest(q, entries, n = 8) {
  const k = norm(q);
  return entries
    .map(([key, o]) => ({ o, s: key === k ? 100 : key.startsWith(k) ? 80 : key.includes(k) ? 60 : k.includes(key) && key.length > 3 ? 40 : 0 }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (b.o.rounds || 0) - (a.o.rounds || 0))
    .slice(0, n).map((x) => x.o);
}

// ---------- filter validation ----------
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]).map((s) => String(s).trim()).filter(Boolean);

export function resolveFilters(data, f = {}) {
  const ix = indexes(data);
  const applied = {}, notes = [];
  const asOf = String(data.meta.updated || '').slice(0, 10);

  // period
  let from = f.date_from, to = f.date_to;
  const years = arr(f.years).map(Number);
  if (years.length) {
    if (years.some((y) => !Number.isInteger(y) || !data.years.includes(y))) throw new QueryError(`Years must be between ${data.years[0]} and ${data.years.at(-1)}.`);
    from = `${Math.min(...years)}-01-01`; to = `${Math.max(...years)}-12-31`;
  }
  if (from && !ISO.test(from)) throw new QueryError('date_from must be YYYY-MM-DD.');
  if (to && !ISO.test(to)) throw new QueryError('date_to must be YYYY-MM-DD.');
  from = from || `${data.years[0]}-01-01`; to = to || asOf;
  if (to > asOf) to = asOf;
  if (from > to) throw new QueryError(`No data for that period: the dataset runs from ${data.years[0]}-01-01 to ${asOf}.`);
  applied.period = { from, to };
  if (to === asOf && Number(to.slice(0, 4)) === new Date(asOf).getUTCFullYear()) notes.push(`The period runs to ${asOf}, the date of the latest data update, so ${to.slice(0, 4)} is year-to-date, not a full year.`);

  // geography
  let countries = new Set();
  for (const g of arr(f.regions)) {
    const name = REGIONS[g] ? g : REGION_ALIASES[norm(g)];
    if (!name) throw new QueryError(`Unknown region "${g}".`, Object.keys(REGIONS));
    REGIONS[name].forEach((c) => countries.add(c));
    applied.regions = [...(applied.regions || []), `${name} = ${REGIONS[name].join(', ')}`];
  }
  for (const c of arr(f.countries)) {
    const k = norm(c);
    const hit = [...ix.countries.keys()].find((x) => norm(x) === k) || COUNTRY_ALIASES[k];
    if (!hit) throw new QueryError(`Unknown country "${c}".`, [...ix.countries.keys()].sort());
    countries.add(hit);
  }
  if (countries.size) applied.countries = [...countries];
  else if (f.scope === 'all') applied.scope = 'All countries in the dataset, including non-European ones such as Türkiye, Ukraine and Russia';
  else { countries = new Set(SCOPE); applied.scope = 'Europe as on the dashboard: EU27 + UK, Switzerland, Norway, Iceland'; }

  // sectors
  let sectors = new Set();
  for (const s of arr(f.sectors)) {
    const exact = SECTORS.find((x) => norm(x) === norm(s));
    const tags = exact ? [exact] : SECTOR_ALIASES[norm(s)];
    if (!tags) throw new QueryError(`Unknown sector "${s}". Use one of the Tech.eu sector tags.`, SECTORS);
    tags.forEach((t) => sectors.add(t));
    if (!exact) notes.push(`"${s}" is mapped to the Tech.eu tag${tags.length > 1 ? 's' : ''} ${tags.join(' + ')}${norm(s) === 'biotech' || norm(s) === 'life sciences' ? ' (Tech.eu has no separate biotech tag)' : ''}.`);
  }
  if (sectors.size) applied.sectors = [...sectors];

  // stages and instrument
  let stages = new Set();
  for (const s of arr(f.stages)) {
    const exact = STAGES.find((x) => norm(x) === norm(s));
    const st = exact ? [exact] : STAGE_ALIASES[norm(s)];
    if (!st) throw new QueryError(`Unknown stage "${s}".`, STAGES);
    st.forEach((t) => stages.add(t));
    if (!exact && st.length > 1) notes.push(`"${s}" is taken as ${st.join(' + ')}.`);
  }
  if (stages.size) applied.stages = [...stages];
  const instrument = ['equity', 'debt', 'grant'].includes(f.instrument) ? f.instrument : 'all';
  if (instrument !== 'all') applied.instrument = instrument === 'equity' ? 'Equity only (Debt and Grant rounds excluded)' : instrument === 'debt' ? 'Debt rounds only' : 'Grant rounds only';

  // investors and companies: exact names only; otherwise return candidates so the caller can pick
  const investors = new Set();
  for (const q of arr(f.investors)) {
    const k = norm(q);
    if (ix.inv.has(k)) { investors.add(k); continue; }
    const c = closest(q, [...ix.inv]);
    throw new QueryError(`No investor named exactly "${q}". Pick one of the listed names (call again with the exact name), or say it is not in the dataset.`, c.map((o) => `${o.name} (${o.rounds} rounds)`));
  }
  if (investors.size) applied.investors = [...investors].map((k) => ix.inv.get(k).name);
  const companies = new Set();
  for (const q of arr(f.companies)) {
    const k = norm(q);
    if (ix.comp.has(k)) { companies.add(k); continue; }
    const c = closest(q, [...ix.comp]);
    throw new QueryError(`No company named exactly "${q}".`, c.map((o) => `${o.name} (${o.rounds} rounds)`));
  }
  if (companies.size) applied.companies = [...companies].map((k) => ix.comp.get(k).name);

  const minA = Number(f.min_amount_eur) > 0 ? Number(f.min_amount_eur) : null;
  const maxA = Number(f.max_amount_eur) > 0 ? Number(f.max_amount_eur) : null;
  if (minA) applied.min_amount_eur = minA;
  if (maxA) applied.max_amount_eur = maxA;

  const test = (r) => r.date >= from && r.date <= to
    && (!countries.size || countries.has(r.country))
    && (!sectors.size || r.sectors.some((s) => sectors.has(s)))
    && (!stages.size || stages.has(r.stage))
    && (instrument === 'all' || (instrument === 'equity' ? !NOT_EQUITY.has(r.stage) : instrument === 'debt' ? r.stage === 'Debt' : r.stage === 'Grant'))
    && (!investors.size || r.investors.some((n) => investors.has(norm(n))))
    && (!companies.size || companies.has(norm(r.company)))
    && (!minA || (r.amount && r.amount >= minA))
    && (!maxA || (r.amount && r.amount <= maxA));
  return { test, applied, notes, asOf, from, to };
}

// ---------- maths ----------
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function summarize(rows) {
  const priced = rows.filter((r) => r.amount > 0).map((r) => r.amount);
  const sum = (rs) => rs.reduce((a, r) => a + (r.amount || 0), 0);
  const total = sum(rows), debt = sum(rows.filter((r) => r.stage === 'Debt')), grant = sum(rows.filter((r) => r.stage === 'Grant'));
  return {
    rounds: rows.length,
    companies: new Set(rows.map((r) => r.company_id || r.company)).size,
    rounds_with_disclosed_amount: priced.length,
    total_eur: total, equity_eur: total - debt - grant, debt_eur: debt, grant_eur: grant,
    average_eur: priced.length ? Math.round(total / priced.length) : null,
    median_eur: priced.length ? Math.round(median(priced)) : null,
  };
}

export const companyLink = (r) => (r.company_id ? `${SITE}dashboard.html#company=${encodeURIComponent(r.company_id)}` : null);
export const investorLink = (name) => `${SITE}dashboard.html#investor=${encodeURIComponent(name)}`;
export const roundOut = (r) => ({
  date: r.date, company: r.company, country: r.country, sectors: r.sectors, stage: r.stage,
  amount_eur: r.amount, investors: r.investors.slice(0, 8), more_investors: Math.max(0, r.investors.length - 8),
  source_url: r.url || null, company_page: companyLink(r),
  origin: r.origin === 'scan' ? 'TechCap multi-source scan' : 'Tech.eu',
});

function keyFns(group) {
  switch (group) {
    case 'year': return (r) => [r.date.slice(0, 4)];
    case 'quarter': return (r) => [`${r.date.slice(0, 4)}-Q${Math.floor((Number(r.date.slice(5, 7)) - 1) / 3) + 1}`];
    case 'month': return (r) => [r.date.slice(0, 7)];
    case 'country': return (r) => [r.country || 'Unknown'];
    case 'sector': return (r) => (r.sectors.length ? r.sectors : ['Untagged']);
    case 'stage': return (r) => [r.stage];
    case 'investor': return (r) => r.investors;
    default: throw new QueryError(`group_by must be one of year, quarter, month, country, sector, stage, investor.`);
  }
}

function dataNotes(rows, group) {
  const n = [];
  const s = summarize(rows);
  if (!rows.length) return ['No rounds match these filters in the dataset.'];
  const undisclosed = s.rounds - s.rounds_with_disclosed_amount;
  if (undisclosed) n.push(`${undisclosed} of ${s.rounds} rounds (${Math.round(100 * undisclosed / s.rounds)}%) have no disclosed amount: they count as rounds but add nothing to the euro totals, and averages/medians use disclosed rounds only.`);
  const other = rows.filter((r) => r.stage === 'Other').length;
  if (other / rows.length > 0.2 && (group === 'stage' || group === 'investor' || group === undefined)) n.push(`${Math.round(100 * other / rows.length)}% of these rounds have the stage "Other" (not classified by the source), so stage breakdowns are partial.`);
  if (rows.length < 10) n.push(`Only ${rows.length} rounds match: too few for reliable trends or averages.`);
  if (group === 'sector') n.push('A company can carry several sector tags, so sector totals can add up to more than the overall total.');
  if (group === 'investor') n.push('Each investor is credited with the full round amount (amounts are not split between co-investors); investor counts depend on how sources list participants.');
  const scan = rows.filter((r) => r.origin === 'scan').length;
  if (scan) n.push(`${scan} rounds come from the TechCap multi-source scan (confirmed by 2+ independent sources), the rest from Tech.eu.`);
  return n;
}

// ---------- tools ----------
export function fundingStats(data, args = {}) {
  const q = resolveFilters(data, args);
  const rows = data.rounds.filter(q.test);
  const out = { filters_applied: q.applied, data_as_of: q.asOf, totals: summarize(rows) };
  if (args.group_by && args.group_by !== 'none') {
    const fn = keyFns(args.group_by);
    const by = new Map();
    for (const r of rows) for (const k of fn(r)) { if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    const total = out.totals.total_eur || 0;
    const time = ['year', 'quarter', 'month'].includes(args.group_by);
    let groups = [...by].map(([key, rs]) => {
      const s = summarize(rs);
      const g = { key, rounds: s.rounds, rounds_with_disclosed_amount: s.rounds_with_disclosed_amount, total_eur: s.total_eur, equity_eur: s.equity_eur, median_eur: s.median_eur };
      if (args.group_by !== 'sector' && args.group_by !== 'investor' && total) g.share_of_total = Number((s.total_eur / total).toFixed(4));
      if (args.group_by === 'investor') { g.investor_type = data.investorTypes.get(norm(key)) || null; g.investor_page = investorLink(key); }
      return g;
    });
    const sortBy = args.sort_groups_by === 'rounds' ? 'rounds' : 'total_eur';
    groups.sort(time ? (a, b) => (a.key < b.key ? -1 : 1) : (a, b) => b[sortBy] - a[sortBy] || b.rounds - a.rounds);
    const limit = Math.min(Math.max(Number(args.top_n) || 15, 1), 40);
    out.group_by = args.group_by;
    out.groups_total = groups.length;
    out.groups = time ? groups : groups.slice(0, limit);
    if (time && groups.length) {
      // year-on-year change for yearly groups
      if (args.group_by === 'year') groups.forEach((g, i) => { const p = groups[i - 1]; if (p && Number(p.key) === Number(g.key) - 1 && p.total_eur) g.change_vs_previous_year = Number(((g.total_eur - p.total_eur) / p.total_eur).toFixed(4)); });
      const last = groups.at(-1);
      if (q.to === q.asOf && q.asOf.slice(0, 4) === String(last.key).slice(0, 4)) { last.incomplete_period = `runs only to ${q.asOf}`; if (last.change_vs_previous_year != null) last.change_note = 'year-to-date compared with a full previous year'; }
    }
  }
  out.largest_rounds = rows.filter((r) => r.amount).sort((a, b) => b.amount - a.amount).slice(0, 5).map(roundOut);
  out.notes = [...q.notes, ...dataNotes(rows, args.group_by)];
  return { result: out, rows };
}

export function listRounds(data, args = {}) {
  const q = resolveFilters(data, args);
  const rows = data.rounds.filter(q.test);
  const sort = args.sort === 'date' ? 'date' : 'amount';
  const sorted = sort === 'date' ? [...rows].sort((a, b) => (a.date < b.date ? 1 : -1)) : rows.filter((r) => r.amount).sort((a, b) => b.amount - a.amount);
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), MAX_LIST);
  const out = {
    filters_applied: q.applied, data_as_of: q.asOf, sort, rounds_matched: rows.length,
    rounds: sorted.slice(0, limit).map(roundOut),
    notes: [...q.notes, ...(sort === 'amount' && rows.length > sorted.length ? [`${rows.length - sorted.length} matching rounds have no disclosed amount and cannot be ranked by size.`] : [])],
  };
  return { result: out, rows };
}

export function investorProfile(data, args = {}) {
  if (!args.investor) throw new QueryError('investor is required.');
  const q = resolveFilters(data, { ...args, investors: [args.investor] });
  const rows = data.rounds.filter(q.test);
  const name = q.applied.investors[0];
  const top = (fn, n = 6) => {
    const m = new Map(); rows.forEach((r) => fn(r).forEach((k) => m.set(k, (m.get(k) || 0) + 1)));
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, count]) => ({ key, rounds: count, share: Number((count / rows.length).toFixed(3)) }));
  };
  const co = new Map();
  rows.forEach((r) => r.investors.filter((x) => norm(x) !== norm(name)).forEach((x) => co.set(x, (co.get(x) || 0) + 1)));
  const out = {
    investor: name, investor_type: data.investorTypes.get(norm(name)) || 'Not classified', investor_page: investorLink(name),
    filters_applied: q.applied, data_as_of: q.asOf, totals: summarize(rows),
    rounds_by_year: top((r) => [r.date.slice(0, 4)], 10).sort((a, b) => (a.key < b.key ? -1 : 1)),
    top_countries: top((r) => [r.country]), top_sectors: top((r) => r.sectors), top_stages: top((r) => [r.stage]),
    frequent_co_investors: [...co].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => ({ name: n, shared_rounds: c })),
    recent_rounds: [...rows].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 8).map(roundOut),
    notes: [...q.notes, ...dataNotes(rows, 'investor').filter((x) => !x.startsWith('Each investor')),
      ...(rows.length < 5 ? [`Only ${rows.length} rounds: do not describe a sector or geographic focus from this.`] : []),
      'Profiles describe observed participation in disclosed rounds, not an investment mandate.'],
  };
  return { result: out, rows };
}

export function findNames(data, args = {}) {
  const ix = indexes(data);
  const kind = args.kind || 'any', query = String(args.query || '').trim();
  if (!query) throw new QueryError('query is required.');
  const out = { query };
  if (kind === 'any' || kind === 'investor') out.investors = closest(query, [...ix.inv]).map((o) => ({ name: o.name, rounds: o.rounds, type: data.investorTypes.get(norm(o.name)) || null }));
  if (kind === 'any' || kind === 'company') out.companies = closest(query, [...ix.comp]).map((o) => ({ name: o.name, rounds: o.rounds }));
  if (kind === 'any' || kind === 'sector') out.sector_tags = SECTORS.filter((s) => norm(s).includes(norm(query)) || norm(query).includes(norm(s))).concat(SECTOR_ALIASES[norm(query)] || []);
  if (kind === 'any' || kind === 'country') out.countries = [...ix.countries.keys()].filter((c) => norm(c).includes(norm(query))).concat(COUNTRY_ALIASES[norm(query)] || []);
  return { result: out, rows: [] };
}

export function datasetInfo(data) {
  const s = summarize(data.rounds.filter((r) => SCOPE.includes(r.country)));
  return {
    result: {
      name: 'TechCap Intelligence European funding dataset',
      sources: ['Tech.eu Funding Explorer API (CC BY 4.0), https://funding.tech.eu', 'TechCap multi-source scan: rounds confirmed by 2+ independent sources and absent from Tech.eu'],
      coverage: `Disclosed startup funding rounds from ${data.years[0]}-01-01 to ${String(data.meta.updated).slice(0, 10)}; Israel excluded; refreshed twice a day.`,
      rounds_by_year: data.meta.years, europe_scope_totals: s,
      sector_tags: SECTORS, stages: STAGES, regions: REGIONS,
      not_in_dataset: ['valuations', 'investor fund sizes or AUM', 'LP data', 'company revenues', 'ownership stakes', 'investment mandates'],
    },
    rows: [],
  };
}
