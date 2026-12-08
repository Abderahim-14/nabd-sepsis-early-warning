// Nabd live demo: synthetic night shift scored by the real model through the FastAPI backend.
{
const HOURS = ['22:00', '23:00', '00:00', '01:00', '02:00', '03:00', '04:00'];
// [rr, hr, sbp, temp, spo2, avpu, lactate?] ; null = no check that hour
const BASE = [
  {id: 'P-0141', bed: 'B1', sex: 'F', age: 67, note: 'Diabetic · urinary symptoms', v: [[18,88,132,37.6,97,'A'],[20,94,126,37.9,97,'A'],[21,99,120,38.0,96,'A'],[22,104,112,38.1,96,'A',2.4],[24,110,104,38.3,95,'A'],[25,116,96,38.4,94,'A',3.1],[27,122,88,38.5,93,'V']]},
  {id: 'P-0152', bed: 'B2', sex: 'M', age: 45, note: 'Fever, source unclear', v: [[17,86,124,37.4,98,'A'],null,[21,102,118,38.2,96,'A'],[19,92,122,37.8,97,'A'],[18,88,124,37.5,98,'A'],[17,84,126,37.3,98,'A'],[17,82,126,37.2,98,'A']]},
  {id: 'P-0163', bed: 'B3', sex: 'M', age: 72, note: 'Known COPD · baseline SpO₂ 88–90%', v: [[23,94,138,36.9,89,'A'],[22,92,136,36.8,89,'A'],[23,95,140,36.9,88,'A'],[23,93,137,36.9,89,'A'],[22,94,139,37.0,89,'A'],[23,92,138,36.9,88,'A'],[22,93,137,36.8,89,'A']]},
  {id: 'P-0170', bed: 'B4', sex: 'F', age: 58, note: 'Abdominal pain, waiting for bed', v: [[16,80,128,37.2,98,'A'],[16,82,126,37.3,98,'A'],[17,84,124,37.4,97,'A'],null,[18,90,118,37.6,97,'A'],[28,132,84,38.9,92,'V',4.2],[30,138,80,39.0,91,'V']]},
  {id: 'P-0178', bed: 'B5', sex: 'M', age: 39, note: 'Cough, suspected pneumonia', v: [[19,92,126,37.9,96,'A'],[20,96,122,38.1,96,'A'],[21,100,118,38.3,95,'A'],[22,104,114,38.4,95,'A'],[22,104,114,38.4,95,'A'],[21,100,118,38.2,96,'A'],[20,96,120,38.0,96,'A']]}
];
const STEPS = [
  {t: 0, p: 0, txt: '22:00 — Five synthetic patients in ED zone B, one doctor on duty: the alert budget is 1. Every score on this screen comes from the trained model.'},
  {t: 2, p: 1, txt: '00:00 — B2 missed the 23:00 check and now has a fever and a faster pulse. Look at what the model answers when it is not sure.'},
  {t: 3, p: 0, txt: '01:00 — B1 (67, diabetic) is drifting: breathing faster, blood pressure falling, NEWS2 still 4. Compare the model with NEWS2, and see who the budget puts first.'},
  {t: 4, p: 2, txt: '02:00 — B3 has had NEWS2 6 all night from known COPD. Does the model share NEWS2\'s alarm?'},
  {t: 5, p: 3, txt: '03:00 — B4 deteriorates suddenly on a busy ward. The safety floor decides whether she alerts, whatever the budget.'},
  {t: 5, p: 3, txt: 'Your turn — confirm or dismiss on the alert card (a reason is required), then open the Decision log.'}
];
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
let st, INFO = null, BOARD = null, req = 0;
const reset = () => { st = {t: 0, sel: 0, step: 0, over: BASE.map(() => ({})), dec: BASE.map(() => null), log: []}; };
reset();
const val = (i, h) => st.over[i][h] !== undefined ? st.over[i][h] : BASE[i].v[h];

function news2(v) {
  const [rr, hr, sbp, t, s, av] = v; let n = 0;
  n += rr <= 8 ? 3 : rr <= 11 ? 1 : rr <= 20 ? 0 : rr <= 24 ? 2 : 3; n += s <= 91 ? 3 : s <= 93 ? 2 : s <= 95 ? 1 : 0;
  n += sbp <= 90 ? 3 : sbp <= 100 ? 2 : sbp <= 110 ? 1 : sbp <= 219 ? 0 : 3; n += hr <= 40 ? 3 : hr <= 50 ? 1 : hr <= 90 ? 0 : hr <= 110 ? 1 : hr <= 130 ? 2 : 3;
  n += av === 'A' ? 0 : 3; n += t <= 35 ? 3 : t <= 36 ? 1 : t <= 38 ? 0 : t <= 39 ? 1 : 2; return n;
}
const toCheck = (v, h) => ({hour: h, rr: v[0], hr: v[1], sbp: v[2], temp: v[3], spo2: v[4], lactate: v[6] ?? null});
const patientPayload = (i, upto, extra) => {
  const checks = [];
  for (let h = 0; h <= upto; h++) { const v = (extra && h === upto) ? extra : val(i, h); if (v) checks.push(toCheck(v, h)); }
  return {id: BASE[i].id, age: BASE[i].age, checks};
};
const lastVitals = (i, h) => { for (let k = h; k >= 0; k--) { const v = val(i, k); if (v) return {v, k}; } return null; };

async function api(path, body) {
  const r = await fetch(path, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
  if (!r.ok) throw new Error(path + ' ' + r.status);
  return r.json();
}

async function render() {
  const h = st.t, id = ++req;
  $('time').textContent = HOURS[h]; $('prev').disabled = h === 0; $('next').disabled = h === HOURS.length - 1;
  $('narr').textContent = STEPS[st.step] ? STEPS[st.step].txt : '';
  $('steps').innerHTML = STEPS.map((s, k) => `<button class="${k === st.step ? 'on' : ''}" data-k="${k}">${k === STEPS.length - 1 ? 'Try it' : HOURS[s.t]}</button>`).join('');
  try {
    const b = await api('/api/board', {hour: h, budget: +$('budget').value, patients: BASE.map((_, i) => patientPayload(i, h))});
    if (id !== req) return;
    BOARD = b;
  } catch (e) { $('rows').innerHTML = `<p class="empty">Cannot reach the Nabd API. Start it with <code>uvicorn src.api:app</code>.</p>`; return; }
  drawBoard(); renderLog();
}

const STATUS = {alert: ['b-alert', 'Alert'], queued: ['b-queue', 'High risk · queued'], uncertain: ['b-unc', 'Uncertain · re-check'], low: ['b-low', 'Low risk'], done: ['b-done', 'Protocol started'], dis: ['b-dis', 'Dismissed · monitoring']};
function statusOf(i, p) {
  const d = st.dec[i];
  if (d && d.h <= st.t) {
    if (d.kind !== 'dismiss') return 'done';
    if (!p.floor && p.risk < d.risk + 0.1) return 'dis';
  }
  return p.status;
}
function rowsData() {
  return BOARD.patients.map(p => { const i = BASE.findIndex(b => b.id === p.id); const lv = lastVitals(i, st.t); return {i, p, s: statusOf(i, p), n2: lv ? news2(lv.v) : null, lv}; })
    .sort((a, b) => ({alert: 0, queued: 1, uncertain: 2, done: 3, dis: 4, low: 5}[a.s] - {alert: 0, queued: 1, uncertain: 2, done: 3, dis: 4, low: 5}[b.s]) || b.p.risk - a.p.risk);
}
function drawBoard() {
  const rows = rowsData(), na = rows.filter(r => r.s === 'alert').length, bud = +$('budget').value;
  $('boardmeta').textContent = `${HOURS[st.t]} · ${na} alert${na === 1 ? '' : 's'} · budget ${bud}${na > bud ? ' (exceeded by safety floor)' : ''}`;
  $('rows').innerHTML = rows.map(({i, p, s, n2, lv}) => {
    const b = BASE[i], [c, l] = STATUS[s], v = lv && lv.v;
    return `<button class="row s-${s === 'queued' ? 'queue' : s === 'uncertain' ? 'unc' : s}${i === st.sel ? ' sel' : ''}" data-i="${i}">
     <span class="who"><b>${b.bed} · ${b.sex}, ${b.age}</b><small>${esc(b.id)}</small></span>
     <span><span class="badge ${c}">${l}${p.floor ? ' · floor' : ''}</span><br><span class="vit">${v ? `RR ${v[0]} · HR ${v[1]} · BP ${v[2]} · ${v[3].toFixed(1)}° · SpO₂ ${v[4]}` : 'No vitals yet'}${p.stale_h ? ` · last check ${p.stale_h} h ago` : ''}</span></span>
     <span class="num"><b>${fmt(p.risk)}</b><small>Nabd</small></span>
     <span class="num"><b style="color:${n2 >= 5 ? 'var(--red)' : 'inherit'}">${n2 ?? '–'}</b><small>NEWS2</small></span></button>`;
  }).join('');
  const r = rows.find(x => x.i === st.sel) || rows[0];
  drawCard(r);
}
const fmt = r => r < 0.01 ? '<1%' : Math.round(r * 100) + '%';
const SET = {low: '{no sepsis}', high: '{sepsis}', uncertain: '{no sepsis, sepsis}'};

function drawCard({i, p, s, n2}) {
  const b = BASE[i], [c, l] = STATUS[s], d = st.dec[i];
  let body = '';
  if (!p.history.length) body = '<p class="note">No vitals recorded yet.</p>';
  else {
    const why = p.level === 'low' && n2 >= 5 ? `<p class="note"><b>NEWS2 is ${n2}</b> but the model's risk is low: it weighs this patient's stable trend, not single values.</p>` : '';
    const unc = s === 'uncertain' ? `<p class="note"><b>Why uncertain:</b> ${p.stale_h >= 4 ? `last check was ${p.stale_h} h ago. ` : ''}the conformal prediction set contains both outcomes. Re-check vitals within 1 hour.</p>` : '';
    const q = s === 'queued' ? `<p class="note"><b>Queued by the alert budget:</b> higher-risk patients hold the alert slots. Stays at the top of the board and re-ranks at every check.</p>` : '';
    const fl = p.floor ? `<p class="note"><b>Safety floor:</b> risk is above ${fmt(INFO.floor)}, the top 0.5% on calibration data, so this alert fires whatever the budget.</p>` : '';
    body = `<div class="duo">
      <div class="box"><h4>Nabd risk of sepsis within 6 h (live model)</h4><div class="big">${fmt(p.risk)}</div>
        <p class="note" style="margin-top:8px">Conformal prediction set: <b>${SET[p.level]}</b></p>
        <p class="note" style="margin:2px 0 0">Model ${esc(BOARD.version)} · last check ${HOURS[p.last_check]}</p></div>
      <div class="box"><h4>NEWS2 now (real rules)</h4><div class="big" style="color:${n2 >= 5 ? 'var(--red)' : 'inherit'}">${n2 ?? '–'}</div><p class="note">${n2 >= 5 ? 'At or above the escalation threshold of 5' : 'Below the escalation threshold of 5'}</p></div>
    </div>
    <div class="box"><h4>Top reasons (SHAP)</h4>${p.reasons.length ? `<ol class="reasons">${p.reasons.map(x => `<li>${esc(x.text)}</li>`).join('')}</ol>` : '<p class="note" style="margin:0">No feature pushes the risk up at this check.</p>'}</div>
    ${why}${unc}${q}${fl}
    <div class="box" style="margin-top:12px"><h4>Model risk over the shift · NEWS2 per hour below</h4><div class="fig" id="fig"></div></div>`;
    if (d && d.h <= st.t) body += `<div class="proto"><b>${d.kind === 'dismiss' ? 'Dismissed' : 'Confirmed'} at ${HOURS[d.h]}</b> by the ED doctor${d.reason ? `: ${esc(d.reason)}` : ''}.${d.kind !== 'dismiss' ? '<ul><li>Take blood cultures before antibiotics where possible</li><li>Measure lactate; start fluids if hypotensive</li><li>Start antibiotics per local protocol</li><li>Re-assess within 1 hour</li></ul>' : ''}</div>`;
    else if (['alert', 'queued', 'uncertain'].includes(s)) body += `<div class="acts"><button class="ok" data-act="confirm">Confirm · start sepsis protocol</button><button data-act="cannot">Confirmed, but no bed / antibiotics</button></div>
      <div class="acts"><select id="dr" aria-label="Dismiss reason"><option value="">Dismiss: choose a reason…</option><option>Known chronic condition, stable baseline</option><option>Other diagnosis explains the signs</option><option>Measurement error, re-checked</option><option>Already treated for sepsis</option></select><button data-act="dismiss">Dismiss</button></div>
      <p class="note" id="dmsg" aria-live="polite">Nabd informs; the decision and its reason are yours and go into the shared log.</p>`;
  }
  $('card').innerHTML = `<div class="cardin"><div class="ctop"><div><h3>${b.bed} · ${b.sex}, ${b.age}</h3><p>${esc(b.id)} · ${esc(b.note)}</p></div><span class="badge ${c}">${l}</span></div>${body}</div>`;
  chart(i, p);
}

function chart(i, p) {
  const s = $('fig'); if (!s || !p) return;
  const W = s.clientWidth, H = s.clientHeight, l = 30, r = 10, tp = 8, bt = 34;
  const X = k => l + k * (W - l - r) / (HOURS.length - 1), Y = v => tp + (1 - v) * (H - tp - bt);
  const pts = p.history;
  const line = pts.length ? 'M' + pts.map(q => `${X(q.hour)},${Y(q.risk)}`).join('L') : '';
  const col = {high: 'var(--red)', uncertain: 'var(--amb)', low: 'var(--brand)'};
  const dots = pts.map(q => `<circle cx="${X(q.hour)}" cy="${Y(q.risk)}" r="4" fill="${col[q.level]}"/>`).join('');
  const nw = HOURS.map((hh, k) => { const v = k <= st.t ? val(i, k) : null; const n = v ? news2(v) : null;
    return `<text x="${X(k)}" y="${H - 18}" text-anchor="middle" font-size="11" fill="${n >= 5 ? 'var(--red)' : 'var(--mute)'}" font-weight="${n >= 5 ? 600 : 400}">${n ?? ''}</text><text x="${X(k)}" y="${H - 4}" text-anchor="middle" font-size="10.5" fill="var(--mute)">${W < 380 && k % 2 ? '' : hh.slice(0, 2)}</text>`; }).join('');
  s.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Model risk over the shift with NEWS2 below">
    <line x1="${l}" x2="${W - r}" y1="${Y(INFO.floor)}" y2="${Y(INFO.floor)}" stroke="var(--red)" stroke-dasharray="4 4"/>
    <text x="2" y="${Y(INFO.floor) + 4}" font-size="10.5" fill="var(--mute)">floor</text><text x="2" y="${Y(0) + 4}" font-size="10.5" fill="var(--mute)">0</text>
    <path d="${line}" fill="none" stroke="var(--brand)" stroke-width="2"/>${dots}
    <text x="2" y="${H - 18}" font-size="10.5" fill="var(--mute)">N2</text>${nw}</svg>`;
}

function decide(kind) {
  const i = st.sel, p = BOARD.patients.find(x => x.id === BASE[i].id); let reason = '';
  if (kind === 'dismiss') { reason = $('dr').value; if (!reason) { $('dmsg').textContent = 'A reason is required to dismiss.'; $('dr').focus(); return; } }
  if (kind === 'cannot') reason = 'Confirmed, but no ICU bed or antibiotics available now';
  st.dec[i] = {kind, h: st.t, risk: p.risk, reason};
  const lv = lastVitals(i, st.t);
  st.log.unshift({time: HOURS[st.t], id: BASE[i].id, ver: BOARD.version, inputs: `Vitals ${p.stale_h ? p.stale_h + ' h' : '<1 h'} old; ${lv && lv.v[6] ? 'lactate available' : 'no labs'}`,
    out: `${fmt(p.risk)} · set ${SET[p.level]}${p.floor ? ' · floor' : ''}`, news: lv ? news2(lv.v) : '–', why: p.reasons.map(x => x.text).join('; ') || '—',
    dec: kind === 'dismiss' ? 'Dismissed' : 'Confirmed', reason: reason || 'Sepsis protocol started', act: kind === 'cannot' ? 'No bed / antibiotics' : 'Yes', outcome: 'Pending (48 h review)'});
  drawBoard(); renderLog();
}
function renderLog() {
  $('logn').textContent = st.log.length ? `(${st.log.length})` : '';
  const cols = [['Time', 'time'], ['Patient', 'id'], ['Model', 'ver'], ['Inputs', 'inputs'], ['Nabd output', 'out'], ['NEWS2', 'news'], ['Reasons shown', 'why'], ['Decision', 'dec'], ['Reason', 'reason'], ['Action possible', 'act'], ['Outcome', 'outcome']];
  $('logt').innerHTML = st.log.length ? `<table class="stack"><thead><tr>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>${st.log.map(r => `<tr>${cols.map(c => `<td>${esc(r[c[1]])}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<p class="empty">No decisions yet. Confirm or dismiss an alert on the ward board.</p>';
}

// --- Nurse entry ---
let fav = 'A', t0 = Date.now(), ereq = 0;
function readForm() {
  const n = ['f-rr', 'f-hr', 'f-sbp', 'f-t', 'f-s'].map(x => parseFloat($(x).value));
  if (n.some(isNaN)) return null;
  const lac = parseFloat($('f-lac').value);
  return [...n, fav, isNaN(lac) ? undefined : lac];
}
async function renderEntry(fill) {
  $('savet').textContent = HOURS[st.t];
  if (!$('fp').options.length) $('fp').innerHTML = BASE.map((p, i) => `<option value="${i}">${p.bed} · ${p.sex}, ${p.age} · ${esc(p.id)}</option>`).join('');
  const i = +$('fp').value;
  if (fill) { const lv = lastVitals(i, st.t); const v = lv ? lv.v : [16, 80, 120, 37, 97, 'A'];
    [['f-rr', 0], ['f-hr', 1], ['f-sbp', 2], ['f-t', 3], ['f-s', 4]].forEach(([x, k]) => $(x).value = v[k]); $('f-lac').value = ''; fav = v[5]; }
  document.querySelectorAll('#f-av button').forEach(b => b.classList.toggle('on', b.dataset.a === fav));
  const cand = readForm(); if (!cand) return;
  $('lnews').textContent = news2(cand); $('lnews').style.color = news2(cand) >= 5 ? 'var(--red)' : 'inherit';
  const id = ++ereq;
  try {
    const r = await api('/api/predict', patientPayload(i, st.t, cand)); if (id !== ereq) return;
    const last = r.predictions.at(-1);
    $('lrisk').textContent = fmt(last.risk);
    $('lout').textContent = last.above_floor ? 'Above safety floor: alert' : last.level === 'high' ? 'High risk: alert or queue by budget' : last.level === 'uncertain' ? 'Uncertain: re-check within 1 h' : 'Low risk';
  } catch (e) { $('lout').textContent = 'API not reachable'; }
}

async function renderModel() {
  const e = INFO && INFO.evaluation; if (!e) { $('kpis').innerHTML = '<p class="note">Run <code>python -m src.evaluate</code> to produce results.</p>'; return; }
  const pct = x => x == null ? '–' : (x * 100).toFixed(1) + '%';
  $('kpis').innerHTML = [
    ['Hospital B patients', e.hospital_B_patients.toLocaleString()], ['Septic patients', e.septic_patients.toLocaleString()],
    ['AUROC · Nabd vs NEWS2', `${e.auroc.Nabd.toFixed(3)} vs ${e.auroc.NEWS2.toFixed(3)}`], ['AUPRC · Nabd vs NEWS2', `${e.auprc.Nabd.toFixed(3)} vs ${e.auprc.NEWS2.toFixed(3)}`],
    ['Uncertain answers', pct(e.uncertain_rate)]
  ].map(([k, v]) => `<div class="box"><h4>${k}</h4><div style="font-size:22px;font-weight:700">${v}</div></div>`).join('');
  const rows = Object.entries(e.rules);
  $('rulest').innerHTML = `<table class="stack"><thead><tr><th>Alert rule</th><th>Septic patients alerted in time</th><th>Median lead time</th><th>Non-septic patients alarmed</th><th>PPV of alerts</th><th>Alerts / 100 patient-h</th></tr></thead><tbody>${rows.map(([k, r]) => `<tr><td>${esc(k)}</td><td class="n">${pct(r.sensitivity_patients)}</td><td class="n">${r.median_lead_time_h == null ? '–' : r.median_lead_time_h + ' h'}</td><td class="n">${pct(r.false_alarm_patients)}</td><td class="n">${pct(r.ppv_checks)}</td><td class="n">${r.alerts_per_100_patient_hours.toFixed(2)}</td></tr>`).join('')}</tbody></table>
  <p class="note">Alert-budget replay (simulated wards of 20): ${e.budget_replay.map(b => `budget ${b.budget}: ${b.alerts_per_100_patient_hours.toFixed(2)} alerts/100 patient-h, ${pct(b.sensitivity_patients)} septic patients alerted`).join(' · ')}.</p>`;
}

document.addEventListener('click', e => {
  const r = e.target.closest('.row'); if (r) { st.sel = +r.dataset.i; drawBoard(); return; }
  const a = e.target.closest('[data-act]'); if (a) { decide(a.dataset.act); return; }
  const sb = e.target.closest('.steps button'); if (sb) { const s = STEPS[+sb.dataset.k]; st.step = +sb.dataset.k; st.t = s.t; st.sel = s.p; render(); return; }
  const tb = e.target.closest('.tabs button'); if (tb) {
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b === tb));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + tb.dataset.v));
    if (tb.dataset.v === 'entry') { renderEntry(true); t0 = Date.now(); }
    if (tb.dataset.v === 'board') render();
    if (tb.dataset.v === 'model') renderModel();
    return;
  }
  const av = e.target.closest('#f-av button'); if (av) { e.preventDefault(); fav = av.dataset.a; renderEntry(false); }
});
['f-rr', 'f-hr', 'f-sbp', 'f-t', 'f-s', 'f-lac'].forEach(x => $(x).addEventListener('input', () => renderEntry(false)));
$('fp').addEventListener('change', () => { renderEntry(true); t0 = Date.now(); });
$('save').addEventListener('click', () => { const c = readForm(); if (!c) { $('saved').textContent = 'Fill in all five measured vitals.'; return; }
  const i = +$('fp').value; st.over[i][st.t] = c;
  $('saved').textContent = `Saved for ${BASE[i].bed} at ${HOURS[st.t]} · entry took ${Math.max(1, Math.round((Date.now() - t0) / 1000))} s`; t0 = Date.now(); renderEntry(false); });
$('prev').addEventListener('click', () => { st.t = Math.max(0, st.t - 1); render(); });
$('next').addEventListener('click', () => { st.t = Math.min(HOURS.length - 1, st.t + 1); render(); });
$('budget').addEventListener('change', render);
$('floor').closest('label').style.display = 'none';
$('reset').addEventListener('click', () => { reset(); render(); });
let timer = null;
$('play').addEventListener('click', () => { if (timer) { clearInterval(timer); timer = null; $('play').textContent = 'Play shift'; return; }
  if (st.t === HOURS.length - 1) st.t = 0; $('play').textContent = 'Pause'; render();
  timer = setInterval(() => { if (st.t >= HOURS.length - 1) { clearInterval(timer); timer = null; $('play').textContent = 'Play shift'; return; } st.t++; render(); }, 2200); });
const ro = new ResizeObserver(() => { if (BOARD) { const r = rowsData().find(x => x.i === st.sel); if (r) chart(r.i, r.p); } }); ro.observe(document.body);
api('/api/info').then(i => { INFO = i; $('ver').textContent = i.version; render(); }).catch(() => { $('rows').innerHTML = '<p class="empty">Cannot reach the Nabd API. Start it with <code>uvicorn src.api:app</code>.</p>'; });
}
