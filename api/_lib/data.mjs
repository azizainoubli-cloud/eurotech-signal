// TechCap AI — loads the existing funding snapshot (site/data/*.json) once per server instance.
// No database: the same files the dashboard reads are the single source of truth.
//
// Where the files come from, in order:
//   1. the deployed copy bundled with the function (vercel.json → includeFiles: site/data/**)
//   2. the public site (DATA_BASE_URL, default https://www.techcapintelligence.com/data/), if 1 is missing

import { readFile } from 'node:fs/promises';
import path from 'node:path';

const LOCAL_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'site', 'data');
const BASE_URL = (process.env.DATA_BASE_URL || 'https://www.techcapintelligence.com/data/').replace(/\/?$/, '/');
const MAX_AGE_MS = 30 * 60 * 1000; // reload at most every 30 minutes on a warm instance

async function readJSON(name) {
  try {
    return JSON.parse(await readFile(path.join(LOCAL_DIR, name), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const res = await fetch(BASE_URL + name, { headers: { 'user-agent': 'TechCap-AI' } });
    if (!res.ok) throw new Error(`Could not load ${name} (${res.status})`);
    return res.json();
  }
}

// The countries the dashboard calls "Europe" (EU27 + UK, Switzerland, Norway, Iceland). Same list as site/assets/app.js.
export const SCOPE = ['Austria', 'Belgium', 'Bulgaria', 'Croatia', 'Cyprus', 'Czech Republic', 'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Ireland', 'Italy', 'Latvia', 'Lithuania', 'Luxembourg', 'Malta', 'Netherlands', 'Norway', 'Poland', 'Portugal', 'Romania', 'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'UK'];

let cache = null, loadedAt = 0, loading = null;

export async function loadData({ force = false } = {}) {
  if (cache && !force && Date.now() - loadedAt < MAX_AGE_MS) return cache;
  if (loading) return loading;
  loading = (async () => {
    const meta = await readJSON('meta.json');
    const years = Object.keys(meta.years || {}).map(Number).sort();
    const files = await Promise.all(years.map((y) => readJSON(`rounds-${y}.json`)));
    const rounds = [];
    for (const f of files) {
      const i = Object.fromEntries(f.columns.map((c, k) => [c, k]));
      for (const r of f.rows) {
        rounds.push({
          id: r[i.id], date: r[i.date] || '', company: r[i.company] || '', company_id: r[i.company_id] || '',
          country: r[i.country] || '', city: r[i.city] || '',
          sectors: r[i.sectors] ? String(r[i.sectors]).split('|').filter(Boolean) : [],
          stage: r[i.stage] || 'Other',
          amount: Number(r[i.amount_eur]) > 0 ? Number(r[i.amount_eur]) : null,
          investors: r[i.investors] ? String(r[i.investors]).split('|').map((s) => s.trim()).filter(Boolean) : [],
          url: r[i.url] || '', source: r[i.source] || '', origin: r[i.origin] || 'techeu',
        });
      }
    }
    let investorTypes = new Map();
    try {
      const inv = await readJSON('investors.json');
      const j = Object.fromEntries(inv.columns.map((c, k) => [c, k]));
      investorTypes = new Map(inv.rows.map((r) => [norm(r[j.name]), r[j.type]]));
    } catch { /* optional */ }
    cache = { meta, rounds, investorTypes, years };
    loadedAt = Date.now();
    return cache;
  })();
  try { return await loading; } finally { loading = null; }
}

// Lower-case, no accents, punctuation to spaces. Used for every name comparison.
export function norm(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}
