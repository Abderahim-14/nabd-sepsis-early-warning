// Nabd live demo: a synthetic night shift scored by the real model, with the hospital workflow around each alert.
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
let HOURS = [], BASE = [], INFO = null, BOARD = null, req = 0;
const STEPS = [
  {t: 0, p: 0, txt: '22:00 — Five synthetic patients, one doctor on duty: alert budget 1. Every score comes from the trained model. The clock runs: 1 second = 1 minute.'},
  {t: 3, p: 0, txt: '01:00 — B1 (67, diabetic) is drifting: breathing faster, BP falling, NEWS2 4. The model is not sure yet, so it answers "uncertain" and asks for a re-check within 1 hour instead of raising an alarm. See the Nurse station schedule.'},
  {t: 4, p: 0, txt: '02:00 — B1\'s re-check confirms the trend: the model now alerts. Watch the escalation timer, acknowledge, confirm with the structured form, then run the hour-1 bundle (cultures before antibiotics).'},
  {t: 4, p: 2, txt: '02:00 — Same NEWS2 (6) as B1, different answer: B3 has known COPD and a stable trend, so the model stays at low risk. One false alarm avoided.'},
  {t: 5, p: 3, txt: '03:00 — B4 deteriorates suddenly and takes the alert slot. If B1 is not yet on protocol, she is queued behind B4. No ICU bed upstairs? Record it in the capacity register.'},
  {t: 6, p: 3, txt: '04:00 — With budget 1, the highest risk goes first. Try budget 2. The safety floor (top 0.5% of risk) was set on ICU data and never fires here: thresholds must be set with ED clinicians. Then open Handover and Management.'}
];
const SOURCES = ['Lungs', 'Urinary', 'Abdominal', 'Skin / soft tissue', 'Line / device', 'Unknown'];
const DECISIONS = [['start', 'Sepsis likely — start protocol'], ['bed', 'Sepsis likely — no ICU bed available'], ['abx', 'Sepsis likely — antibiotics unavailable']];
const ESC = ['Doctor on duty paged', 'Escalated to nurse in charge', 'Escalated to senior physician'];

let st;
const newCare = () => ({alertAt: null, ackAt: null, stage: 'none', confirm: null, bundle: {}, cultFirst: null, escMax: 0, dismiss: null});
function reset() {
  st = {t: 0, step: 0, sel: 0, hourAt: Date.now(), over: BASE.map(() => ({})), src: BASE.map(() => ({})), care: BASE.map(newCare), log: [], cap: [], entries: []};
}
// Demo clock: hour from the shift, minutes from real seconds since that hour started (1 s = 1 min)
const mins = () => Math.min(59, Math.floor((Date.now() - st.hourAt) / 1000));
const nowAbs = () => st.t * 60 + mins();
const clock = abs => { const h = Math.floor(abs / 60), m = abs % 60; return HOURS[Math.min(h, HOURS.length - 1)].slice(0, 3) + String(m).padStart(2, '0'); };
const val = (i, h) => st.over[i][h] !== undefined ? st.over[i][h] : BASE[i].v[h];
const lastVitals = (i, h) => { for (let k = h; k >= 0; k--) { const v = val(i, k); if (v) return {v, k}; } return null; };

function news2(v) {
  const [rr, hr, sbp, t, s, av] = v; let n = 0;
  n += rr <= 8 ? 3 : rr <= 11 ? 1 : rr <= 20 ? 0 : rr <= 24 ? 2 : 3; n += s <= 91 ? 3 : s <= 93 ? 2 : s <= 95 ? 1 : 0;
  n += sbp <= 90 ? 3 : sbp <= 100 ? 2 : sbp <= 110 ? 1 : sbp <= 219 ? 0 : 3; n += hr <= 40 ? 3 : hr <= 50 ? 1 : hr <= 90 ? 0 : hr <= 110 ? 1 : hr <= 130 ? 2 : 3;
  n += av === 'A' ? 0 : 3; n += t <= 35 ? 3 : t <= 36 ? 1 : t <= 38 ? 0 : t <= 39 ? 1 : 2; return n;
}
const qsofa = v => ({rr: v[0] >= 22, sbp: v[2] <= 100, mental: v[5] !== 'A'});
const toCheck = (v, h) => ({hour: h, rr: v[0], hr: v[1], sbp: v[2], temp: v[3], spo2: v[4], lactate: v[6] ?? null});
const payload = (i, upto, extra) => { const checks = []; for (let h = 0; h <= upto; h++) { const v = (extra && h === upto) ? extra : val(i, h); if (v) checks.push(toCheck(v, h)); } return {id: BASE[i].id, age: BASE[i].age, checks}; };
async function api(path, body) {
  const r = await fetch(path, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || path + ' ' + r.status);
  return j;
}
const fmt = r => r < 0.01 ? '<1%' : r < 0.1 ? (r * 100).toFixed(1) + '%' : Math.round(r * 100) + '%';
const rel = r => { const b = INFO && INFO.evaluation && INFO.evaluation.auprc.prevalence; return b ? `<b>${(r / b).toFixed(1)}×</b> the average patient's risk (${(b * 100).toFixed(1)}%). ` : ''; };
const SET = {low: '{no sepsis}', high: '{sepsis}', uncertain: '{no sepsis, sepsis}'};
function log(i, action, detail) {
  const p = BOARD && BOARD.patients.find(x => x.id === BASE[i].id), lv = lastVitals(i, st.t);
  st.log.unshift({time: clock(nowAbs()), id: `${BASE[i].bed} · ${BASE[i].id}`, ver: BOARD ? BOARD.version : '', out: p ? `${fmt(p.risk)} · ${SET[p.level]}${p.floor ? ' · floor' : ''}` : '–',
    news: lv ? news2(lv.v) : '–', why: p ? p.reasons.map(x => x.text).join('; ') : '', action, detail: detail || ''});
}

// ---------- Board ----------
async function render() {
  const id = ++req;
  $('prev').disabled = st.t === 0; $('next').disabled = st.t === HOURS.length - 1;
  $('narr').textContent = STEPS[st.step] ? STEPS[st.step].txt : '';
  $('steps').innerHTML = STEPS.map((s, k) => `<button class="${k === st.step ? 'on' : ''}" data-k="${k}">${HOURS[s.t]}${k ? ' · ' + BASE[s.p].bed : ''}</button>`).join('');
  try {
    const b = await api('/api/board', {hour: st.t, budget: +$('budget').value, patients: BASE.map((_, i) => payload(i, st.t))});
    if (id !== req) return; BOARD = b;
  } catch (e) { $('rows').innerHTML = `<p class="empty">Cannot reach the Nabd API (${esc(e.message)}). Start it with <code>uvicorn src.api:app</code>.</p>`; return; }
  syncCare(); drawAll();
}
function syncCare() { // start escalation timers for new alerts
  BOARD.patients.forEach(p => { const i = BASE.findIndex(b => b.id === p.id), c = st.care[i];
    if (p.status === 'alert' && c.stage === 'none' && c.alertAt === null) { c.alertAt = st.t * 60; log(i, 'Alert raised', ESC[0]); }
    if (p.status !== 'alert' && c.stage === 'none' && c.ackAt === null) c.alertAt = null; });
}
function statusOf(i, p) {
  const c = st.care[i];
  if (c.stage === 'protocol' || c.stage === 'complete') return 'prot';
  if (c.stage === 'dismissed' && !(p.floor && !c.dismiss.floor) && p.risk < c.dismiss.risk + 0.1) return 'dis';
  return p.status;
}
const escLevel = c => c.alertAt === null || c.ackAt !== null ? -1 : (e => e >= 30 ? 2 : e >= 15 ? 1 : 0)(nowAbs() - c.alertAt);
const STATUS = {alert: ['b-alert', 'Alert'], queued: ['b-queue', 'High risk · queued'], uncertain: ['b-unc', 'Uncertain · re-check'], low: ['b-low', 'Low risk'], prot: ['b-prot', 'Sepsis protocol'], dis: ['b-dis', 'Dismissed · monitoring']};
const ORDER = {alert: 0, queued: 1, uncertain: 2, prot: 3, dis: 4, low: 5};
function rowsData() {
  return BOARD.patients.map(p => { const i = BASE.findIndex(b => b.id === p.id), lv = lastVitals(i, st.t); return {i, p, s: statusOf(i, p), n2: lv ? news2(lv.v) : null, lv}; })
    .sort((a, b) => ORDER[a.s] - ORDER[b.s] || b.p.risk - a.p.risk);
}
const bundleDone = c => ['cultures', 'lactate', 'abx', 'fluids'].filter(k => c.bundle[k]).length;
function drawBoard() {
  const rows = rowsData(), na = rows.filter(r => r.s === 'alert').length, bud = +$('budget').value;
  $('boardmeta').textContent = `${clock(nowAbs())} · ${na} alert${na === 1 ? '' : 's'} · budget ${bud}${na > bud ? ' (exceeded by safety floor)' : ''}`;
  $('rows').innerHTML = rows.map(({i, p, s, n2, lv}) => {
    const b = BASE[i], [cl, l] = STATUS[s], v = lv && lv.v, c = st.care[i], e = escLevel(c);
    const extra = s === 'alert' && e >= 0 ? `<span class="badge b-esc" data-esc="${i}">${e ? ESC[e].replace('Escalated to ', '↑ ') : 'Unacknowledged'} · ${nowAbs() - c.alertAt} min</span>`
      : s === 'alert' && c.ackAt !== null ? '<span class="badge b-done">Acknowledged</span>' : s === 'prot' ? `<span class="badge b-done">Bundle ${bundleDone(c)}/4</span>` : '';
    return `<button class="row s-${{queued: 'queue', uncertain: 'unc'}[s] || s}${i === st.sel ? ' sel' : ''}" data-i="${i}">
     <span class="who"><b>${b.bed} · ${b.sex}, ${b.age}</b><small>${esc(b.id)}</small></span>
     <span><span class="badge ${cl}">${l}${p.floor ? ' · floor' : ''}</span>${extra}<br><span class="vit">${v ? `RR ${v[0]} · HR ${v[1]} · BP ${v[2]} · ${v[3].toFixed(1)}° · SpO₂ ${v[4]}` : 'No vitals yet'}${p.stale_h ? ` · last check ${p.stale_h} h ago` : ''}</span></span>
     <span class="num"><b>${fmt(p.risk)}</b><small>Nabd</small></span>
     <span class="num"><b style="color:${n2 >= 5 ? 'var(--red)' : 'inherit'}">${n2 ?? '–'}</b><small>NEWS2</small></span></button>`;
  }).join('');
  drawCard(rows.find(x => x.i === st.sel) || rows[0]);
}

function drawCard(r) {
  const {i, p, s, n2, lv} = r, b = BASE[i], [cl, l] = STATUS[s], c = st.care[i];
  let body = '';
  if (!p.history.length) body = '<p class="note">No vitals recorded yet.</p>';
  else {
    const info = [
      p.level === 'low' && n2 >= 5 ? `<b>NEWS2 is ${n2}</b> but the model's risk is low: it weighs this patient's trend, not single values.` : '',
      s === 'uncertain' ? `<b>Why uncertain:</b> ${p.stale_h >= 4 ? `last check was ${p.stale_h} h ago. ` : ''}the conformal prediction set contains both outcomes. Re-check vitals within 1 hour (see Nurse station).` : '',
      s === 'queued' ? '<b>Queued by the alert budget:</b> higher-risk patients hold the alert slots. Re-ranks at every check.' : '',
      p.floor ? `<b>Safety floor:</b> risk is above ${fmt(INFO.floor)}, so this alert fires whatever the budget.` : ''
    ].filter(Boolean).map(x => `<p class="note">${x}</p>`).join('');
    body = `${journey(c, s)}<div class="duo">
      <div class="box"><h4>Nabd risk of sepsis within 6 h</h4><div class="big">${fmt(p.risk)}</div><p class="note" style="margin-top:8px">${rel(p.risk)}Prediction set: <b>${SET[p.level]}</b> · model ${esc(BOARD.version)}</p></div>
      <div class="box"><h4>NEWS2 now</h4><div class="big" style="color:${n2 >= 5 ? 'var(--red)' : 'inherit'}">${n2 ?? '–'}</div><p class="note">${n2 >= 5 ? 'At or above 5: escalate' : 'Below 5'}</p></div></div>
      <div class="box"><h4>Top reasons (SHAP)</h4>${p.reasons.length ? `<ol class="reasons">${p.reasons.map(x => `<li>${esc(x.text)}</li>`).join('')}</ol>` : '<p class="note" style="margin:0">No feature pushes the risk up at this check.</p>'}</div>
      ${info}${actions(i, p, s, c, lv)}
      <div class="box" style="margin-top:12px"><h4>Model risk over the shift · NEWS2 per hour below</h4><div class="fig" id="fig"></div></div>`;
  }
  $('card').innerHTML = `<div class="cardin"><div class="ctop"><div><h3>${b.bed} · ${b.sex}, ${b.age}</h3><p>${esc(b.id)} · ${esc(b.note)}</p></div><span class="badge ${cl}">${l}</span></div>${body}</div>`;
  chart(i, p);
}
function journey(c, s) {
  const k = c.stage === 'complete' ? 3 : c.stage === 'protocol' ? 2 : c.ackAt !== null ? 1 : s === 'alert' ? 0 : -1;
  if (k < 0) return '';
  return `<div class="journey">${['Flagged', 'Under evaluation', 'Sepsis protocol', 'Bundle complete'].map((t, j) => `<div class="${j === k ? 'on' : j < k ? 'past' : ''}">${t}</div>`).join('')}</div>`;
}
function actions(i, p, s, c, lv) {
  if (c.stage === 'protocol' || c.stage === 'complete') return bundleView(i, c, lv);
  if (c.stage === 'dismissed' && s === 'dis') return `<p class="note"><b>Dismissed at ${clock(c.dismiss.at)}</b>: ${esc(c.dismiss.reason)}. Re-alerts if risk rises by 10 points or crosses the safety floor.</p>`;
  if (!['alert', 'queued', 'uncertain'].includes(s)) return '';
  const e = escLevel(c);
  const escBox = s === 'alert' && e >= 0 ? `<div class="esc"><b>Unacknowledged for <span data-since="${c.alertAt}">${nowAbs() - c.alertAt}</span> min</b>
     <div class="chain">${ESC.map((t, j) => `<span class="${j === e ? 'on' : j < e ? 'done' : ''}">${j === 0 ? 'Now' : j === 1 ? '15 min' : '30 min'}: ${t}</span>`).join('')}</div>
     <div class="acts" style="margin-top:4px"><button class="ok" data-act="ack">I'm on it — acknowledge</button></div></div>` : '';
  const ackd = c.ackAt !== null ? `<p class="note">Acknowledged at ${clock(c.ackAt)} (${c.ackAt - c.alertAt} min after the alert).</p>` : '';
  return `${escBox}${ackd}<div class="acts"><button class="ok" data-act="confirm">Confirm sepsis…</button></div>
    <div class="acts"><select id="dr" aria-label="Dismiss reason"><option value="">Dismiss: choose a reason…</option><option>Known chronic condition, stable baseline</option><option>Other diagnosis explains the signs</option><option>Measurement error, re-checked</option><option>Already treated for sepsis</option></select><button data-act="dismiss">Dismiss</button></div>
    <p class="note" id="dmsg" aria-live="polite">Nabd informs; the decision and its reason are yours and go into the shared log.</p>`;
}
function bundleView(i, c, lv) {
  const since = nowAbs() - c.confirm.at, hypo = lv && (lv.v[2] < 90 || (lv.v[6] ?? 0) >= 4);
  const items = [
    ['cultures', 'Blood cultures taken', 'Before antibiotics where possible'],
    ['lactate', 'Lactate measured', 'Re-measure if above 2 mmol/L'],
    ['abx', 'Broad-spectrum antibiotics started', 'Per local protocol'],
    ['fluids', hypo ? 'IV fluids 30 mL/kg' : 'IV fluids', hypo ? 'Hypotension or lactate ≥ 4: required' : 'Not required now (no hypotension)']
  ];
  const warn = c.pendingAbx ? `<div class="warn"><b>Cultures not recorded yet.</b> Take blood cultures first if it does not delay antibiotics by more than 45 minutes.
     <div class="acts"><button class="ok" data-b="cultures">Take cultures first</button><button data-act="abxnow">Start antibiotics now (cultures not possible)</button></div></div>` : '';
  const review = c.bundle.abx !== undefined ? `<p class="note"><b>Antibiotic review due in 48 h</b> (day 3, ${clock(c.bundle.abx).slice(0, 5)}): review cultures, narrow or stop.</p>` : '';
  return `<div class="box bundle"><h4>Hour-1 bundle · started ${clock(c.confirm.at)} · <span data-since="${c.confirm.at}">${since}</span> min elapsed · source: ${esc(c.confirm.source)} · qSOFA ${c.confirm.q}/3</h4>
    ${items.map(([k, t, h]) => { const d = c.bundle[k]; const na = k === 'fluids' && !hypo;
      return `<div class="item"><span class="tick ${d !== undefined ? 'y' : na ? 'na' : ''}">${d !== undefined ? '✓' : ''}</span><span>${t}<small>${d !== undefined ? 'Done at ' + clock(d) + (k === 'abx' && c.cultFirst === false ? ' · before cultures' : '') : h}</small></span>
      ${d === undefined ? `<button class="btn" data-b="${k}">${na ? 'Not needed' : 'Done'}</button>` : '<span></span>'}</div>`; }).join('')}
    ${warn}${review}
    <div class="acts"><select id="capsel" aria-label="Report a shortage"><option value="">Report a shortage…</option><option>No ICU bed</option><option>Antibiotics unavailable</option><option>No blood culture bottles</option><option>No IV fluids</option></select><button data-act="cap">Report</button></div></div>`;
}

function chart(i, p) {
  const s = $('fig'); if (!s || !p) return;
  const W = s.clientWidth, H = s.clientHeight, l = 30, r = 10, tp = 8, bt = 34;
  const X = k => l + k * (W - l - r) / (HOURS.length - 1), Y = v => tp + (1 - v) * (H - tp - bt);
  const col = {high: 'var(--red)', uncertain: 'var(--amb)', low: 'var(--brand)'};
  const line = p.history.length ? 'M' + p.history.map(q => `${X(q.hour)},${Y(q.risk)}`).join('L') : '';
  const nw = HOURS.map((hh, k) => { const v = k <= st.t ? val(i, k) : null, n = v ? news2(v) : null;
    return `<text x="${X(k)}" y="${H - 18}" text-anchor="middle" font-size="11" fill="${n >= 5 ? 'var(--red)' : 'var(--mute)'}">${n ?? ''}</text><text x="${X(k)}" y="${H - 4}" text-anchor="middle" font-size="10.5" fill="var(--mute)">${W < 380 && k % 2 ? '' : hh.slice(0, 2)}</text>`; }).join('');
  s.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Model risk over the shift"><line x1="${l}" x2="${W - r}" y1="${Y(INFO.floor)}" y2="${Y(INFO.floor)}" stroke="var(--red)" stroke-dasharray="4 4"/>
    <text x="2" y="${Y(INFO.floor) + 4}" font-size="10.5" fill="var(--mute)">floor</text><text x="2" y="${Y(0) + 4}" font-size="10.5" fill="var(--mute)">0</text>
    <path d="${line}" fill="none" stroke="var(--brand)" stroke-width="2"/>${p.history.map(q => `<circle cx="${X(q.hour)}" cy="${Y(q.risk)}" r="4" fill="${col[q.level]}"/>`).join('')}
    <text x="2" y="${H - 18}" font-size="10.5" fill="var(--mute)">N2</text>${nw}</svg>`;
}

// ---------- Actions ----------
function act(kind) {
  const i = st.sel, c = st.care[i], p = BOARD.patients.find(x => x.id === BASE[i].id);
  if (kind === 'ack') { c.ackAt = nowAbs(); log(i, 'Acknowledged', `${c.ackAt - c.alertAt} min after alert${c.escMax ? ' · ' + ESC[c.escMax] : ''}`); }
  if (kind === 'dismiss') { const r = $('dr').value; if (!r) { $('dmsg').textContent = 'A reason is required to dismiss.'; $('dr').focus(); return; }
    if (c.ackAt === null && c.alertAt !== null) c.ackAt = nowAbs();
    c.stage = 'dismissed'; c.dismiss = {reason: r, at: nowAbs(), risk: p.risk, floor: p.floor}; log(i, 'Dismissed', r); }
  if (kind === 'confirm') return openConfirm(i);
  if (kind === 'abxnow') { c.bundle.abx = nowAbs(); c.cultFirst = false; c.pendingAbx = false; log(i, 'Antibiotics started', 'Before cultures (cultures not possible)'); checkComplete(i); }
  if (kind === 'cap') { const v = $('capsel').value; if (!v) return; addCap(i, v); }
  drawAll();
}
function bundleStep(k) {
  const i = st.sel, c = st.care[i];
  if (k === 'abx' && c.bundle.cultures === undefined) { c.pendingAbx = true; drawAll(); return; }
  c.bundle[k] = nowAbs(); if (k === 'cultures') c.pendingAbx = false;
  if (k === 'abx') c.cultFirst = true;
  log(i, 'Bundle', {cultures: 'Blood cultures taken', lactate: 'Lactate measured', abx: 'Antibiotics started after cultures', fluids: 'Fluids given / not needed'}[k]);
  checkComplete(i); drawAll();
}
function checkComplete(i) { const c = st.care[i]; if (['cultures', 'lactate', 'abx', 'fluids'].every(k => c.bundle[k] !== undefined || (k === 'cultures' && c.cultFirst === false))) { c.stage = 'complete'; log(i, 'Bundle complete', `${nowAbs() - c.confirm.at} min after confirmation`); } }
function addCap(i, issue) { st.cap.unshift({time: clock(nowAbs()), bed: BASE[i].bed, id: BASE[i].id, issue, stage: st.care[i].stage}); log(i, 'Capacity problem', issue); }

function openConfirm(i) {
  const lv = lastVitals(i, st.t), q = qsofa(lv.v);
  $('cwho').textContent = `${BASE[i].bed} · ${BASE[i].sex}, ${BASE[i].age} · ${BASE[i].note}`;
  $('srcopts').innerHTML = SOURCES.map(s => `<label><input type="radio" name="src" value="${s}" required> ${s}</label>`).join('');
  $('qopts').innerHTML = [['rr', 'Breathing rate ≥ 22'], ['sbp', 'Systolic BP ≤ 100'], ['mental', 'Altered mentation']].map(([k, t]) => `<label><input type="checkbox" name="q" value="${k}" ${q[k] ? 'checked' : ''}> ${t}</label>`).join('');
  $('dopts').innerHTML = DECISIONS.map(([k, t], j) => `<label><input type="radio" name="dec" value="${k}" ${j ? '' : 'checked'}> ${t}</label>`).join('');
  const upd = () => { $('qs').textContent = `· score ${[...document.querySelectorAll('#qopts input:checked')].length}/3 (pre-filled from vitals; check at the bedside)`; };
  $('qopts').oninput = upd; upd(); $('cmsg').textContent = '';
  $('cdlg').showModal();
}
$('cform').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const src = document.querySelector('#srcopts input:checked');
  if (!src) { e.preventDefault(); $('cmsg').textContent = 'Choose the suspected source (or Unknown).'; return; }
  const i = st.sel, c = st.care[i], dec = document.querySelector('#dopts input:checked').value, q = document.querySelectorAll('#qopts input:checked').length;
  if (c.ackAt === null) c.ackAt = nowAbs();
  c.stage = 'protocol'; c.confirm = {source: src.value, q, dec, at: nowAbs()};
  log(i, 'Sepsis confirmed', `Source: ${src.value} · qSOFA ${q}/3 · ${DECISIONS.find(d => d[0] === dec)[1]}`);
  if (dec === 'bed') addCap(i, 'No ICU bed');
  if (dec === 'abx') addCap(i, 'Antibiotics unavailable');
  drawAll();
});

// ---------- Nurse station ----------
const DUE = {alert: 60, queued: 60, uncertain: 60, prot: 60, dis: 120, low: 240};
function schedule() {
  if (!BOARD) return [];
  return rowsData().map(r => { const last = r.p.last_check === null ? -1 : r.p.last_check; const due = last < 0 ? 0 : last * 60 + DUE[r.s];
    return {...r, due, over: nowAbs() - due}; }).sort((a, b) => b.over - a.over || ORDER[a.s] - ORDER[b.s]);
}
function drawSched() {
  const s = schedule(), n = s.filter(x => x.over >= 0).length;
  $('duen').innerHTML = n ? `<span class="cnt">${n}</span>` : '';
  $('sched').innerHTML = s.map(x => { const b = BASE[x.i], [cl, l] = STATUS[x.s];
    return `<div class="due"><span><b>${b.bed} · ${b.sex}, ${b.age}</b> <span class="badge ${cl}">${l}</span><small>Last check ${x.p.last_check === null ? '—' : HOURS[x.p.last_check]} · ${x.over >= 0 ? `<span class="late">due ${x.over ? x.over + ' min ago' : 'now'}</span>` : `due at ${clock(x.due)}`}</small></span>
      <button class="btn" data-rec="${x.i}">Record</button></div>`; }).join('');
}
let fav = 'A', t0 = Date.now(), ereq = 0;
const FIELDS = [['f-rr', 0, 'rr'], ['f-hr', 1, 'hr'], ['f-sbp', 2, 'sbp'], ['f-t', 3, 'temp'], ['f-s', 4, 'spo2']];
function setSource(kind, keys) {
  FIELDS.forEach(([id, , k]) => { const on = keys.includes(k); $(id).classList.toggle('from-photo', kind === 'photo' && on); $(id).classList.toggle('from-dme', kind === 'dme' && on);
    const t = $('t-' + k); if (on) { t.textContent = kind === 'photo' ? '· from photo, check' : '· from DME'; t.className = 'tag' + (kind === 'dme' ? ' d' : ''); } else if (kind) { t.textContent = ''; } });
}
function readForm() { const n = FIELDS.map(([id]) => parseFloat($(id).value)); if (n.some(isNaN)) return null; const lac = parseFloat($('f-lac').value); return [...n, fav, isNaN(lac) ? undefined : lac]; }
async function preview() {
  $('savet').textContent = clock(nowAbs());
  document.querySelectorAll('#f-av button').forEach(b => b.classList.toggle('on', b.dataset.a === fav));
  const cand = readForm(); if (!cand) { $('lnews').textContent = '–'; $('lrisk').textContent = '–'; $('lout').textContent = 'Fill in the five vitals'; return; }
  $('lnews').textContent = news2(cand); $('lnews').style.color = news2(cand) >= 5 ? 'var(--red)' : 'inherit';
  const id = ++ereq;
  try { const r = await api('/api/predict', payload(+$('fp').value, st.t, cand)); if (id !== ereq) return; const last = r.predictions.at(-1);
    $('lrisk').textContent = fmt(last.risk);
    $('lout').textContent = last.above_floor ? 'Above safety floor: alert' : last.level === 'high' ? 'High risk: alert or queue by budget' : last.level === 'uncertain' ? 'Uncertain: re-check within 1 h' : 'Low risk';
  } catch (e) { $('lout').textContent = 'API not reachable'; }
}
function openEntry(i) {
  $('fp').value = i; FIELDS.forEach(([id]) => $(id).value = ''); $('f-lac').value = ''; fav = 'A'; setSource('', []);
  FIELDS.forEach(([, , k]) => $('t-' + k).textContent = ''); $('photoprev').style.display = 'none';
  $('srcmsg').textContent = 'Import from the DME, read the monitor photo, or type the values.'; t0 = Date.now(); preview();
}
$('dmebtn').addEventListener('click', async () => {
  const i = +$('fp').value;
  try { const r = await api(`/api/dme/${BASE[i].id}?hour=${st.t}`);
    if (!r.available) { $('srcmsg').textContent = r.message; return; }
    const v = r.vitals; FIELDS.forEach(([id, , k]) => $(id).value = v[k]); fav = v.avpu || 'A'; $('f-lac').value = v.lactate ?? '';
    setSource('dme', ['rr', 'hr', 'sbp', 'temp', 'spo2']); $('srcmsg').textContent = `Imported from ${r.source}, charted at ${r.charted_at}. Confirm or correct before saving.`; preview();
  } catch (e) { $('srcmsg').textContent = 'DME unreachable: ' + e.message; }
});
async function ocrImage(dataUrl) {
  $('photoprev').src = dataUrl; $('photoprev').style.display = 'block'; $('srcmsg').textContent = 'Reading the monitor…';
  try { const r = await api('/api/ocr', {image_base64: dataUrl}); const v = r.vitals;
    FIELDS.forEach(([id, , k]) => { if (v[k] !== undefined) $(id).value = v[k]; }); setSource('photo', Object.keys(v));
    $('srcmsg').textContent = `Read ${Object.keys(v).length} of 5 values from the photo${r.missing.length ? ` · not found: ${r.missing.join(', ')} — type them` : ''}. Highlighted values must be checked. Consciousness (AVPU) is assessed at the bedside.`;
    preview();
  } catch (e) { $('srcmsg').textContent = 'Could not read the photo: ' + e.message; }
}
$('photo').addEventListener('change', e => { const f = e.target.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => ocrImage(rd.result); rd.readAsDataURL(f); e.target.value = ''; });
$('sample').addEventListener('change', async e => { const f = e.target.value; if (!f) return; const b = await (await fetch('/web/samples/' + f)).blob(); const rd = new FileReader(); rd.onload = () => ocrImage(rd.result); rd.readAsDataURL(b); e.target.value = ''; });
$('save').addEventListener('click', () => {
  const c = readForm(); if (!c) { $('saved').textContent = 'Fill in all five measured vitals.'; return; }
  const i = +$('fp').value, secs = Math.max(1, Math.round((Date.now() - t0) / 1000));
  const src = $('f-rr').classList.contains('from-photo') || document.querySelector('.from-photo') ? 'photo' : document.querySelector('.from-dme') ? 'DME' : 'manual';
  st.over[i][st.t] = c; st.entries.unshift({i, time: clock(nowAbs()), secs, src});
  log(i, 'Vitals recorded', `Source: ${src} · entry ${secs} s`);
  $('saved').textContent = `Saved for ${BASE[i].bed} at ${clock(nowAbs())} · source ${src} · entry took ${secs} s`; t0 = Date.now(); render();
});

// ---------- Handover, management, log ----------
function handover() {
  if (!BOARD) return {groups: [], text: ''};
  const rows = rowsData(), line = r => `${BASE[r.i].bed} (${BASE[r.i].sex}, ${BASE[r.i].age}) — Nabd ${fmt(r.p.risk)}, NEWS2 ${r.n2 ?? '–'}`;
  const g = [
    ['Needs attention now', rows.filter(r => r.s === 'alert' || r.s === 'queued').map(r => `${line(r)} · ${STATUS[r.s][1]}${st.care[r.i].ackAt === null && r.s === 'alert' ? ' · NOT acknowledged' : ''}`)],
    ['On sepsis protocol', rows.filter(r => r.s === 'prot').map(r => { const c = st.care[r.i]; const todo = ['cultures', 'lactate', 'abx', 'fluids'].filter(k => c.bundle[k] === undefined && !(k === 'cultures' && c.cultFirst === false));
      return `${line(r)} · source ${c.confirm.source} · ${c.stage === 'complete' ? 'bundle complete' : 'pending: ' + todo.join(', ')}${c.bundle.abx !== undefined ? ' · antibiotic review due day 3' : ''}`; })],
    ['Re-check due', schedule().filter(x => x.over >= 0).map(x => `${BASE[x.i].bed} · ${STATUS[x.s][1]} · due ${x.over} min ago`)],
    ['Dismissed alerts (with reason)', rows.filter(r => r.s === 'dis').map(r => `${BASE[r.i].bed} · ${st.care[r.i].dismiss.reason}`)],
    ['Capacity problems this shift', st.cap.map(c => `${c.time} · ${c.bed} · ${c.issue}`)],
    ['Low risk', rows.filter(r => r.s === 'low').map(line)]
  ];
  const text = `Handover ED zone B — ${clock(nowAbs())} — Nabd ${BOARD.version} (decision support only)\n\n` + g.map(([t, xs]) => `${t}:\n${xs.length ? xs.map(x => '- ' + x).join('\n') : '- none'}`).join('\n\n');
  return {groups: g, text};
}
function drawHandover() {
  const h = handover(); $('hometa').textContent = `Generated at ${clock(nowAbs())} from the board, the decision log and the capacity register.`;
  $('ho').innerHTML = h.groups.map(([t, xs]) => `<div class="box"><h4>${t} (${xs.length})</h4>${xs.length ? `<ul>${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="note" style="margin:0">None</p>'}</div>`).join('');
}
function drawMgmt() {
  const alerts = st.care.filter(c => c.alertAt !== null || c.confirm), acks = st.care.filter(c => c.ackAt !== null && c.alertAt !== null).map(c => c.ackAt - c.alertAt).sort((a, b) => a - b);
  const conf = st.care.filter(c => c.confirm), abx = conf.filter(c => c.bundle.abx !== undefined);
  const k = [['Alerts raised', alerts.length], ['Median time to acknowledge', acks.length ? acks[Math.floor(acks.length / 2)] + ' min' : '–'],
    ['Escalated (≥ 15 min)', st.care.filter(c => c.escMax > 0).length], ['Sepsis confirmed', conf.length],
    ['Bundles complete', conf.filter(c => c.stage === 'complete').length], ['Cultures before antibiotics', abx.length ? Math.round(abx.filter(c => c.cultFirst).length / abx.length * 100) + '%' : '–'],
    ['Capacity problems', st.cap.length], ['Vitals entries · median time', st.entries.length ? `${st.entries.length} · ${st.entries.map(e => e.secs).sort((a, b) => a - b)[Math.floor(st.entries.length / 2)]} s` : '–']];
  $('mk').innerHTML = k.map(([a, b]) => `<div class="box"><h4>${a}</h4><div class="kv">${b}</div></div>`).join('');
  $('capn').innerHTML = st.cap.length ? `<span class="cnt">${st.cap.length}</span>` : '';
  $('capt').innerHTML = st.cap.length ? `<table class="stack"><thead><tr><th>Time</th><th>Bed</th><th>Patient</th><th>Problem</th></tr></thead><tbody>${st.cap.map(c => `<tr><td>${c.time}</td><td>${c.bed}</td><td>${esc(c.id)}</td><td>${esc(c.issue)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No capacity problem recorded. Doctors report them from the confirmation form or the bundle tracker.</p>';
}
function drawLog() {
  $('logn').textContent = st.log.length ? `(${st.log.length})` : '';
  const cols = [['Time', 'time'], ['Patient', 'id'], ['Action', 'action'], ['Detail', 'detail'], ['Nabd output', 'out'], ['NEWS2', 'news'], ['Reasons shown', 'why'], ['Model', 'ver']];
  $('logt').innerHTML = st.log.length ? `<table class="stack"><thead><tr>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>${st.log.map(r => `<tr>${cols.map(c => `<td>${esc(r[c[1]])}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<p class="empty">No events yet.</p>';
}
async function drawModel() {
  const e = INFO && INFO.evaluation; if (!e) { $('kpis').innerHTML = '<p class="note">Run <code>python -m src.evaluate</code> to produce results.</p>'; return; }
  const pct = x => x == null ? '–' : (x * 100).toFixed(1) + '%';
  $('kpis').innerHTML = [['Hospital B patients', e.hospital_B_patients.toLocaleString()], ['Septic patients', e.septic_patients.toLocaleString()],
    ['AUROC · Nabd vs NEWS2', `${e.auroc.Nabd.toFixed(3)} vs ${e.auroc.NEWS2.toFixed(3)}`], ['AUPRC · Nabd vs NEWS2', `${e.auprc.Nabd.toFixed(3)} vs ${e.auprc.NEWS2.toFixed(3)}`], ['Uncertain answers', pct(e.uncertain_rate)]]
    .map(([k, v]) => `<div class="box"><h4>${k}</h4><div class="kv" style="font-size:20px">${v}</div></div>`).join('');
  $('rulest').innerHTML = `<table class="stack"><thead><tr><th>Alert rule</th><th>Septic patients alerted in time</th><th>Median lead time</th><th>Non-septic patients alarmed</th><th>PPV of alerts</th><th>Alerts / 100 patient-h</th></tr></thead><tbody>${Object.entries(e.rules).map(([k, r]) => `<tr><td>${esc(k)}</td><td class="n">${pct(r.sensitivity_patients)}</td><td class="n">${r.median_lead_time_h == null ? '–' : r.median_lead_time_h + ' h'}</td><td class="n">${pct(r.false_alarm_patients)}</td><td class="n">${pct(r.ppv_checks)}</td><td class="n">${r.alerts_per_100_patient_hours.toFixed(2)}</td></tr>`).join('')}</tbody></table>
  <p class="note">Alert-budget replay (simulated wards of 20): ${e.budget_replay.map(b => `budget ${b.budget}: ${b.alerts_per_100_patient_hours.toFixed(2)} alerts/100 patient-h, ${pct(b.sensitivity_patients)} septic patients alerted`).join(' · ')}.</p>`;
}
function drawAll() { if (!BOARD) return; drawBoard(); drawSched(); drawHandover(); drawMgmt(); drawLog(); }

// ---------- Clock tick: timers and escalation ----------
function tick() {
  if (!st) return;
  $('time').textContent = clock(nowAbs());
  if ($('savet')) $('savet').textContent = clock(nowAbs());
  if (BOARD && $('boardmeta').textContent) $('boardmeta').textContent = $('boardmeta').textContent.replace(/^\d\d:\d\d/, clock(nowAbs()));
  document.querySelectorAll('[data-since]').forEach(el => el.textContent = nowAbs() - +el.dataset.since);
  let redraw = false;
  st.care.forEach((c, i) => { const e = escLevel(c); if (e > c.escMax) { c.escMax = e; log(i, 'Escalation', ESC[e]); redraw = true; } });
  if (redraw || document.querySelector('[data-esc]')) drawBoardKeepingForm(redraw);
}
function drawBoardKeepingForm(full) {
  if (!BOARD) return;
  const dr = $('dr') && $('dr').value, cap = $('capsel') && $('capsel').value, dlg = $('cdlg').open;
  if (dlg) return;
  if (full) drawAll(); else { document.querySelectorAll('[data-esc]').forEach(el => { const c = st.care[+el.dataset.esc], e = escLevel(c); if (e >= 0) el.textContent = `${e ? ESC[e].replace('Escalated to ', '↑ ') : 'Unacknowledged'} · ${nowAbs() - c.alertAt} min`; }); drawSched(); return; }
  if (dr && $('dr')) $('dr').value = dr; if (cap && $('capsel')) $('capsel').value = cap;
}
setInterval(tick, 1000);

// ---------- Events ----------
function setHour(h) { st.t = Math.max(0, Math.min(HOURS.length - 1, h)); st.hourAt = Date.now(); render(); }
document.addEventListener('click', e => {
  const r = e.target.closest('.row'); if (r) { st.sel = +r.dataset.i; drawBoard(); return; }
  const a = e.target.closest('[data-act]'); if (a) { act(a.dataset.act); return; }
  const b = e.target.closest('[data-b]'); if (b) { bundleStep(b.dataset.b); return; }
  const rec = e.target.closest('[data-rec]'); if (rec) { openEntry(+rec.dataset.rec); $('fp').scrollIntoView({behavior: 'smooth', block: 'center'}); return; }
  const sb = e.target.closest('.steps button'); if (sb) { const s = STEPS[+sb.dataset.k]; st.step = +sb.dataset.k; st.sel = s.p; setHour(s.t); return; }
  const tb = e.target.closest('.tabs button'); if (tb) {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === tb));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + tb.dataset.v));
    if (tb.dataset.v === 'model') drawModel(); else drawAll();
    if (tb.dataset.v === 'nurse') openEntry(+$('fp').value || 0);
    if (tb.dataset.v === 'board') chart(st.sel, BOARD && BOARD.patients.find(x => x.id === BASE[st.sel].id));
    return;
  }
  const av = e.target.closest('#f-av button'); if (av) { e.preventDefault(); fav = av.dataset.a; preview(); }
});
$('copyho').addEventListener('click', async () => { try { await navigator.clipboard.writeText(handover().text); $('copymsg').textContent = 'Copied.'; } catch (err) { $('copymsg').textContent = 'Copy not allowed here; select the text instead.'; } });
['f-rr', 'f-hr', 'f-sbp', 'f-t', 'f-s', 'f-lac'].forEach(x => $(x).addEventListener('input', () => { const k = FIELDS.find(f => f[0] === x); if (k) { $(x).classList.remove('from-photo', 'from-dme'); $('t-' + k[2]).textContent = ''; } preview(); }));
$('fp').addEventListener('change', () => openEntry(+$('fp').value));
$('prev').addEventListener('click', () => setHour(st.t - 1));
$('next').addEventListener('click', () => setHour(st.t + 1));
$('budget').addEventListener('change', render);
$('reset').addEventListener('click', () => { reset(); render(); });
let timer = null;
$('play').addEventListener('click', () => {
  if (timer) { clearInterval(timer); timer = null; $('play').textContent = 'Play shift'; return; }
  if (st.t === HOURS.length - 1) setHour(0); $('play').textContent = 'Pause';
  timer = setInterval(() => { if (st.t >= HOURS.length - 1) { clearInterval(timer); timer = null; $('play').textContent = 'Play shift'; return; } setHour(st.t + 1); }, 6000);
});
const ro = new ResizeObserver(() => { if (BOARD) chart(st.sel, BOARD.patients.find(x => x.id === BASE[st.sel].id)); }); ro.observe(document.body);

(async () => {
  try {
    const sc = await (await fetch('/web/scenarios.json')).json(); HOURS = sc.hours; BASE = sc.patients;
    $('fp').innerHTML = BASE.map((p, i) => `<option value="${i}">${p.bed} · ${p.sex}, ${p.age} · ${esc(p.id)}${p.dme ? '' : ' · not in DME'}</option>`).join('');
    $('sample').innerHTML = '<option value="">Demo photo…</option>' + BASE.flatMap(p => [3, 5].filter(h => p.v[h]).map(h => `<option value="monitor_${p.bed}_${HOURS[h].replace(':', '')}.png">${p.bed} monitor at ${HOURS[h]}</option>`)).join('');
    INFO = await api('/api/info'); $('ver').textContent = INFO.version;
    reset(); render();
  } catch (e) { $('rows').innerHTML = `<p class="empty">Cannot reach the Nabd API (${esc(e.message)}). Start it with <code>uvicorn src.api:app</code>.</p>`; }
})();
}
