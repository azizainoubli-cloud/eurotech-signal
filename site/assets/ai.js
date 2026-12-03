/* TechCap AI — chat interface. Talks to the TechCap AI server (/api/ask), which holds the API key and the
   database queries. This file holds no secrets. Conversations are stored in this browser only (localStorage). */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const meta = document.querySelector('meta[name="techcap-ai-endpoint"]');
  const ENDPOINT = (meta && meta.content.trim()) || '/api/ask';
  const STORE = 'techcap-ai-chats-v1';
  const MAX_CHATS = 30;

  const SUGGESTIONS = [
    ['Geography', 'Which European countries attracted the most VC funding in 2026?'],
    ['Deals', 'What are the biggest funding rounds in French AI startups?'],
    ['Investors', 'Which investors are most active in European deeptech?'],
    ['Stages', 'How has Series B funding evolved over the last three years?'],
    ['Investors', 'Which investors are particularly active in the Nordics?'],
    ['Sectors', 'Which climate tech investors have recently invested in Europe?'],
  ];

  const els = {
    thread: $('#ai-thread'), hero: $('#ai-hero'), sugg: $('#ai-sugg'), form: $('#ai-form'), q: $('#ai-q'), send: $('#ai-send'),
    side: $('#ai-side'), menu: $('#ai-menu'), hist: $('#ai-hist-list'), histEmpty: $('#ai-hist-empty'), data: $('#ai-data'),
  };

  // ---------- storage (best effort: private browsing can block it) ----------
  const load = () => { try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch { return []; } };
  const save = (chats) => { try { localStorage.setItem(STORE, JSON.stringify(chats.slice(0, MAX_CHATS))); } catch { /* ignore */ } };
  let chats = load();
  let current = null; // { id, title, messages: [{ role, content, evidence?, grounded? }] }
  let busy = false;

  // ---------- safe Markdown (escape first, then a small subset) ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => /^https:\/\/[^\s"'<>]+$/.test(u) ? u : null;
  function inline(s) {
    let t = esc(s);
    t = t.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, (m, label, url) => { const u = safeUrl(url.replace(/&amp;/g, '&')); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${label}</a>` : label; });
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>');
    return t;
  }
  const isNum = (s) => /^[\s€$£+\-−~≈]*[\d.,]+\s*(%|bn|m|k|M|B|K|x)?\s*$/.test(s.replace(/<[^>]+>/g, ''));
  function md(src) {
    const lines = String(src || '').replace(/\r/g, '').split('\n');
    const out = []; let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) { i++; continue; }
      let m;
      if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { const lvl = Math.min(4, Math.max(3, m[1].length)); out.push(`<h${lvl}>${inline(m[2])}</h${lvl}>`); i++; continue; }
      if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
        const head = cells(l); i += 2; const body = [];
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) body.push(cells(lines[i++]));
        const numCol = head.map((_, k) => body.length && body.every((r) => !r[k] || isNum(r[k])));
        out.push(`<div class="tbl"><table><thead><tr>${head.map((h, k) => `<th${numCol[k] ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${head.map((_, k) => `<td${numCol[k] ? ' class="n"' : ''}>${r[k] || ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }
      if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
        const ordered = /^\s*\d+[.)]/.test(l); const items = [];
        while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(inline(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, '')));
        out.push(`<${ordered ? 'ol' : 'ul'}>${items.map((x) => `<li>${x}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
        continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*([-*•]|\d+[.)])\s+|\s*\|)/.test(lines[i])) para.push(lines[i++]);
      if (!para.length) para.push(lines[i++]);
      out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    }
    return out.join('');
  }

  // ---------- formatting ----------
  const eur = (v) => v == null ? 'undisclosed' : v >= 1e9 ? `€${(v / 1e9).toFixed(v >= 1e11 ? 0 : 1)}bn` : v >= 1e6 ? `€${(v / 1e6).toFixed(v >= 1e8 ? 0 : 1)}M` : v >= 1e3 ? `€${Math.round(v / 1e3)}k` : `€${Math.round(v)}`;
  const int = (v) => Number(v || 0).toLocaleString('en-GB');
  const fmtDate = (d) => { try { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); } catch { return d; } };
  function describeFilters(f) {
    if (!f) return '';
    const p = [];
    if (f.period) p.push(`${fmtDate(f.period.from)} – ${fmtDate(f.period.to)}`);
    if (f.countries) p.push(f.countries.join(', '));
    else if (f.regions) p.push(f.regions.map((r) => r.split(' = ')[0]).join(', '));
    else if (f.scope) p.push(f.scope.startsWith('Europe') ? 'Europe (EU27 + UK, CH, NO, IS)' : 'All countries');
    if (f.sectors) p.push(f.sectors.join(' + '));
    if (f.stages) p.push(f.stages.join(', '));
    if (f.instrument) p.push(f.instrument.split(' (')[0]);
    if (f.investors) p.push('Investor: ' + f.investors.join(', '));
    if (f.companies) p.push('Company: ' + f.companies.join(', '));
    if (f.min_amount_eur) p.push('≥ ' + eur(f.min_amount_eur));
    if (f.max_amount_eur) p.push('≤ ' + eur(f.max_amount_eur));
    return p.join(' · ');
  }

  // ---------- chart (HTML bars: stay readable on phones) ----------
  function chart(c) {
    if (!c || !c.points || c.points.length < 2) return '';
    const pts = c.points; const max = Math.max(...pts.map((p) => p.value || 0)) || 1;
    const fmt = c.metric === 'rounds' ? int : eur;
    const pct = (v) => Math.max(0.5, ((v || 0) / max) * 100).toFixed(2);
    if (c.kind === 'column') {
      const many = pts.length > 12;
      const cols = pts.map((p) => `<div class="col${p.note ? ' part' : ''}" title="${esc(p.label)}: ${esc(fmt(p.value))}${p.note ? ' (' + esc(p.note) + ')' : ''}">${many ? '' : `<span class="v">${esc(fmt(p.value))}</span>`}<i style="height:${pct(p.value)}%"></i><span class="l">${esc(p.label)}</span></div>`).join('');
      const part = pts.some((p) => p.note) ? '<p class="chart-note">Lighter bar: period still in progress (year to date).</p>' : '';
      return `<figure class="chart"><h4>${esc(c.title)}</h4><div class="cols${many ? ' many' : ''}" role="img" aria-label="${esc(c.title)}">${cols}</div>${part}</figure>`;
    }
    const rows = pts.map((p) => `<div class="row"><span class="l" title="${esc(p.label)}">${esc(p.label)}</span><span class="track"><i style="width:${pct(p.value)}%"></i></span><span class="v">${esc(fmt(p.value))}</span></div>`).join('');
    return `<figure class="chart"><h4>${esc(c.title)}</h4><div class="bars" role="img" aria-label="${esc(c.title)}">${rows}</div></figure>`;
  }

  // ---------- evidence panel ----------
  function evidence(ev) {
    if (!ev || !ev.queries || !ev.queries.length) return '';
    const recs = ev.queries.reduce((a, q) => a + (q.records_analysed || 0), 0);
    const qs = ev.queries.map((q) => `<li><b>${int(q.records_analysed)} rounds</b>${q.records_with_disclosed_amount != null ? ` (${int(q.records_with_disclosed_amount)} with a disclosed amount)` : ''}${q.group_by ? `, by ${esc(q.group_by)}` : ''} <span class="q">· ${esc(describeFilters(q.filters))}</span></li>`).join('');
    const lim = (ev.limitations || []).map((l) => `<li>${esc(l)}</li>`).join('');
    const rounds = (ev.rounds || []).map((r) => `<tr><td>${esc(fmtDate(r.date))}</td><td>${r.company_page ? `<a href="${esc(r.company_page)}">${esc(r.company)}</a>` : esc(r.company)}</td><td>${esc(r.country)}</td><td>${esc(r.stage)}</td><td class="n">${eur(r.amount_eur)}</td><td>${r.source_url && safeUrl(r.source_url) ? `<a href="${esc(r.source_url)}" target="_blank" rel="noopener">${esc(r.origin)}</a>` : esc(r.origin)}</td></tr>`).join('');
    const inv = (ev.investors || []).map((i) => `<a href="${esc(i.url)}">${esc(i.name)}</a>`).join('');
    return `<details class="ev"><summary>Evidence and sources <span class="chips"><span class="chip">${int(recs)} records analysed</span><span class="chip">Data as of ${esc(fmtDate(ev.data_as_of))}</span><span class="chip">${ev.queries.length} database quer${ev.queries.length > 1 ? 'ies' : 'y'}</span></span></summary>
      <div class="ev-body">
        <div><h5>Source</h5>${esc(ev.source)}. <a href="https://funding.tech.eu" target="_blank" rel="noopener">Tech.eu Funding Explorer</a> · <a href="dashboard.html">TechCap dashboard</a></div>
        <div><h5>Queries run</h5><ul>${qs}</ul></div>
        ${lim ? `<div><h5>Data limitations</h5><ul>${lim}</ul></div>` : ''}
        ${rounds ? `<div><h5>Underlying rounds</h5><div class="tbl"><table><thead><tr><th>Date</th><th>Company</th><th>Country</th><th>Stage</th><th class="n">Amount</th><th>Source</th></tr></thead><tbody>${rounds}</tbody></table></div></div>` : ''}
        ${inv ? `<div><h5>Investors</h5><div class="ev-inv">${inv}</div></div>` : ''}
      </div></details>`;
  }

  // ---------- rendering ----------
  function renderMessage(m) {
    const div = document.createElement('div');
    if (m.role === 'user') { div.className = 'msg-user'; div.textContent = m.content; return div; }
    div.className = 'msg-ai' + (m.error ? ' msg-err' : '');
    div.innerHTML = `<div class="body">${m.error ? `<p>${esc(m.content)}</p>` : md(m.content)}</div>`
      + (m.grounded === false && !m.error ? '<p class="ungrounded">This answer did not use the funding database (no figures were queried).</p>' : '')
      + (m.evidence ? chart(m.evidence.chart) + evidence(m.evidence) : '')
      + (m.error ? '' : '<div class="msg-tools"><button class="ai-btn" data-copy>Copy answer</button></div>');
    const copy = div.querySelector('[data-copy]');
    if (copy) copy.onclick = async () => {
      const ev = m.evidence ? `\n\nSource: ${m.evidence.source}. Data as of ${m.evidence.data_as_of}. TechCap AI, ${location.origin}${location.pathname}` : '';
      try { await navigator.clipboard.writeText(m.content + ev); copy.textContent = 'Copied'; } catch { copy.textContent = 'Copy failed'; }
      setTimeout(() => { copy.textContent = 'Copy answer'; }, 1600);
    };
    return div;
  }
  function renderThread() {
    els.thread.querySelectorAll('.msg-user, .msg-ai').forEach((n) => n.remove());
    els.hero.hidden = !!(current && current.messages.length);
    if (current) current.messages.forEach((m) => els.thread.append(renderMessage(m)));
  }
  function renderHistory() {
    els.hist.innerHTML = '';
    els.histEmpty.hidden = chats.length > 0;
    for (const c of chats) {
      const li = document.createElement('li');
      if (current && c.id === current.id) li.className = 'on';
      const open = document.createElement('button'); open.type = 'button'; open.textContent = c.title; open.title = c.title;
      open.onclick = () => { current = chats.find((x) => x.id === c.id); renderThread(); renderHistory(); closeMenu(); window.scrollTo(0, document.body.scrollHeight); };
      const del = document.createElement('button'); del.type = 'button'; del.className = 'del'; del.textContent = '×'; del.setAttribute('aria-label', `Delete "${c.title}"`);
      del.onclick = () => { chats = chats.filter((x) => x.id !== c.id); save(chats); if (current && current.id === c.id) current = null; renderThread(); renderHistory(); };
      li.append(open, del); els.hist.append(li);
    }
  }
  function newChat() { current = null; renderThread(); renderHistory(); els.q.focus(); closeMenu(); }

  // ---------- asking ----------
  async function ask(question) {
    question = question.trim();
    if (!question || busy) return;
    busy = true; els.send.disabled = true;
    if (!current) { current = { id: Date.now().toString(36), title: question.slice(0, 80), messages: [] }; chats.unshift(current); }
    else { chats = [current, ...chats.filter((c) => c.id !== current.id)]; }
    current.messages.push({ role: 'user', content: question });
    renderThread(); renderHistory();
    const wait = document.createElement('div'); wait.className = 'msg-ai';
    wait.innerHTML = '<div class="thinking"><span class="dots"><i></i><i></i><i></i></span><span>Querying the funding database…</span></div>';
    els.thread.append(wait); wait.scrollIntoView({ behavior: 'smooth', block: 'end' });
    const slow = setTimeout(() => { const s = wait.querySelector('.thinking span:last-child'); if (s) s.textContent = 'Running the calculations and writing the answer…'; }, 6000);
    try {
      const payload = { messages: current.messages.filter((m) => !m.error).slice(-8).map((m) => ({ role: m.role, content: m.content })) };
      const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || (res.status === 404 ? 'TechCap AI is not online yet.' : `The server answered with an error (${res.status}).`));
      current.messages.push({ role: 'assistant', content: data.answer, evidence: data.evidence, grounded: data.grounded });
    } catch (e) {
      const offline = e instanceof TypeError;
      current.messages.push({ role: 'assistant', error: true, content: offline ? 'Could not reach TechCap AI. Check your connection, or try again in a moment.' : e.message });
    } finally {
      clearTimeout(slow); wait.remove(); busy = false; els.send.disabled = false;
      save(chats); renderThread(); renderHistory();
      const last = els.thread.lastElementChild; if (last) last.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  // ---------- wiring ----------
  els.sugg.innerHTML = SUGGESTIONS.map(([k, q]) => `<button type="button"><small>${esc(k)}</small><span>${esc(q)}</span></button>`).join('');
  els.sugg.querySelectorAll('button').forEach((b, k) => { b.onclick = () => ask(SUGGESTIONS[k][1]); });
  els.form.addEventListener('submit', (e) => { e.preventDefault(); const q = els.q.value; els.q.value = ''; autosize(); ask(q); });
  els.q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); els.form.requestSubmit(); } });
  const autosize = () => { els.q.style.height = 'auto'; els.q.style.height = Math.min(els.q.scrollHeight + 2, 180) + 'px'; };
  els.q.addEventListener('input', autosize);
  $('#ai-new').onclick = newChat;
  const closeMenu = () => { els.side.classList.remove('open'); els.menu.setAttribute('aria-expanded', 'false'); };
  els.menu.onclick = () => { const o = !els.side.classList.contains('open'); els.side.classList.toggle('open', o); els.menu.setAttribute('aria-expanded', String(o)); };
  const about = $('#about');
  $('#ai-about-link').onclick = (e) => { e.preventDefault(); closeMenu(); if (about.showModal) about.showModal(); };

  fetch('data/meta.json', { cache: 'no-cache' }).then((r) => r.json()).then((m) => {
    const n = Object.values(m.years || {}).reduce((a, b) => a + b, 0);
    els.data.innerHTML = `Funding database: <b>${int(n)} rounds</b>, ${Object.keys(m.years)[0]}–today. Updated <b>${esc(fmtDate(String(m.updated).slice(0, 10)))}</b>.`;
  }).catch(() => {});

  if (window.matchMedia('(max-width: 600px)').matches) els.q.placeholder = 'Ask about European VC funding…';
  const q0 = new URLSearchParams(location.search).get('q');
  renderHistory();
  if (q0) ask(q0);
})();
