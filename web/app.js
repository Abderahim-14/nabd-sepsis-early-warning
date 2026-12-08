// Nabd live demo: a synthetic night shift scored by the real model, with the hospital workflow around each alert.
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const ic = (n, cls = 'm', style = '') => `<svg class="i ${cls}" ${style ? `style="${style}"` : ''}><use href="#i-${n}"/></svg>`;
let HOURS = [], BASE = [], INFO = null, BOARD = null, req = 0, VIEW = 'overview', FILTER = 'all', INSIGHT = 0, SRCH = '';

const STEPS = [
  {t: 0, p: 0, v: 'overview', txt: '22:00 — Five synthetic patients in Zone B, one doctor on duty (alert budget 1). Every score on screen comes from the trained model. The clock runs at 1 second = 1 minute.'},
  {t: 3, p: 0, v: 'nurse', txt: '01:00 — B1 (67, diabetic) is drifting. The model is not sure, so it answers "uncertain" and books a re-check within 1 hour instead of raising an alarm. Record her vitals here: type them, import from the DME, or read a monitor photo.'},
  {t: 4, p: 0, v: 'board', txt: '02:00 — The re-check confirms the trend: B1 alerts. Watch the escalation timer, acknowledge, then Confirm sepsis and run the hour-1 bundle (cultures before antibiotics).'},
  {t: 4, p: 2, v: 'board', txt: '02:00 — Same NEWS2 (6) as B1, different answer: B3 has known COPD and a stable trend, so the model stays low. NEWS2 alone would have escalated him.'},
  {t: 5, p: 3, v: 'board', txt: '03:00 — B4 deteriorates suddenly and takes the alert slot. No ICU bed upstairs? Log it from the bundle or in Capacity.'},
  {t: 6, p: 3, v: 'cap', txt: '04:00 — With budget 1, the highest risk goes first; try budget 2. The safety floor was set on ICU data and never fires here: thresholds must be set with ED clinicians. Then open Handover.'}
];
const TITLES = {overview: 'Overview', board: 'Ward board', nurse: 'Nurse station', handover: 'Handover', log: 'Decision log', model: 'Model results', fair: 'Fairness', cap: 'Capacity', about: 'What is real'};
const SOURCES = ['Urinary', 'Lungs', 'Abdomen', 'Skin / soft tissue', 'Line / device', 'Unknown'];
const DECISIONS = [['start', 'Sepsis — start bundle'], ['watch', 'Re-check in 1 h'], ['not', 'Not sepsis']];
const ESC = ['Doctor on duty paged', 'Nurse in charge', 'Senior physician'];
const DISMISS = ['Known chronic condition, stable baseline', 'Other diagnosis explains the signs', 'Known cause of fever (post-op, flu)', 'Measurement error, re-checked', 'Already treated for sepsis'];
const GAPS = ['No ICU bed', 'No blood culture bottles', 'Antibiotics unavailable', 'Lactate analyser down', 'No IV fluids', 'Not enough doctors for the alerts', 'No DME record'];

let st;
const newCare = () => ({alertAt: null, ackAt: null, stage: 'none', confirm: null, bundle: {}, cultFirst: null, escMax: 0, dismiss: null, pendingAbx: false});
function reset() { st = {t: 0, step: 0, sel: 0, hourAt: Date.now(), over: BASE.map(() => ({})), src: BASE.map(() => ({})), care: BASE.map(newCare), log: [], cap: [], entries: [], signed: null, owners: false}; }

// ---------- clock (1 s = 1 min) ----------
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
const prev = () => (INFO && INFO.evaluation && INFO.evaluation.auprc.prevalence) || 0.0106;
const mult = r => r / prev();
const fx = r => mult(r).toFixed(1) + '×';
const pct = (r, d = 1) => (r * 100).toFixed(d) + '%';
const alertMult = () => INFO ? INFO.q_neg / prev() : 3;
const who = i => `${BASE[i].bed} · ${BASE[i].sex}, ${BASE[i].age}`;
const idxOf = id => BASE.findIndex(b => b.id === id);
const pOf = i => BOARD && BOARD.patients.find(x => x.id === BASE[i].id);

function log(i, action, detail, by) {
  const p = pOf(i), lv = lastVitals(i, st.t);
  st.log.unshift({at: nowAbs(), time: clock(nowAbs()), i, level: p ? p.level : null, status: p ? statusOf(i, p) : null, risk: p ? p.risk : null,
    news: lv ? news2(lv.v) : null, why: p ? p.reasons.map(x => x.text).join('; ') : '', action, detail: detail || '', by: by || 'Dr. on duty', ver: BOARD ? BOARD.version : ''});
}

// ---------- board data ----------
function statusOf(i, p) {
  const c = st.care[i];
  if (c.stage === 'protocol' || c.stage === 'complete') return 'prot';
  if (c.stage === 'dismissed' && !(p.floor && !c.dismiss.floor) && p.risk < c.dismiss.risk + 0.1) return 'dis';
  return p.status;
}
const escLevel = c => c.alertAt === null || c.ackAt !== null ? -1 : (e => e >= 30 ? 2 : e >= 15 ? 1 : 0)(nowAbs() - c.alertAt);
const STATUS = {alert: ['b-alert', 'Alert'], queued: ['b-queue', 'High risk · queued'], uncertain: ['b-unc', 'Uncertain · re-check'], low: ['b-low', 'Low risk'], prot: ['b-prot', 'Sepsis protocol'], dis: ['b-dis', 'Dismissed · watching']};
const ORDER = {alert: 0, queued: 1, uncertain: 2, prot: 3, dis: 4, low: 5};
function rowsData() {
  return BOARD.patients.map(p => { const i = idxOf(p.id), lv = lastVitals(i, st.t); return {i, p, s: statusOf(i, p), n2: lv ? news2(lv.v) : null, lv}; })
    .sort((a, b) => ORDER[a.s] - ORDER[b.s] || b.p.risk - a.p.risk);
}
const bundleDone = c => ['lactate', 'cultures', 'abx', 'fluids'].filter(k => c.bundle[k] !== undefined).length;
const DUE = {alert: 60, queued: 60, uncertain: 60, prot: 60, dis: 120, low: 240};
function schedule() {
  if (!BOARD) return [];
  return rowsData().map(r => { const last = r.p.last_check === null ? -1 : r.p.last_check; const due = last < 0 ? 0 : last * 60 + DUE[r.s];
    return {...r, due, over: nowAbs() - due}; }).sort((a, b) => b.over - a.over || ORDER[a.s] - ORDER[b.s]);
}

async function render() {
  const id = ++req;
  $('prev').disabled = st.t === 0; $('next').disabled = st.t === HOURS.length - 1;
  $('narr').textContent = STEPS[st.step] ? STEPS[st.step].txt : '';
  $('steps').innerHTML = STEPS.map((s, k) => `<button class="${k === st.step ? 'on' : ''}" data-k="${k}">${HOURS[s.t]}${k ? ' · ' + BASE[s.p].bed : ''}</button>`).join('');
  try {
    const b = await api('/api/board', {hour: st.t, budget: +$('budget').value, patients: BASE.map((_, i) => payload(i, st.t))});
    if (id !== req) return; BOARD = b; $('err').classList.add('hide');
  } catch (e) { showErr(e); return; }
  syncCare(); drawAll();
}
function showErr(e) { $('err').innerHTML = `${ic('warn')} <span>Cannot reach the Nabd API (${esc(e.message)}). Start it with <code>uvicorn src.api:app</code> and reload.</span>`; $('err').classList.remove('hide'); }
function syncCare() {
  BOARD.patients.forEach(p => { const i = idxOf(p.id), c = st.care[i];
    if (p.status === 'alert' && c.stage === 'none' && c.alertAt === null) { c.alertAt = st.t * 60; log(i, 'Alert raised', ESC[0], 'Nabd · auto'); }
    if (p.status === 'uncertain' && !st.log.some(l => l.i === i && l.action === 'Re-check booked' && Math.floor(l.at / 60) === st.t)) log(i, 'Re-check booked', 'Model uncertain: vitals within 1 h', 'Nabd · auto');
    if (p.status !== 'alert' && c.stage === 'none' && c.ackAt === null) c.alertAt = null; });
}

// ---------- shared pieces ----------
const statusBadge = (s, floor) => { const [cl, l] = STATUS[s]; return `<span class="badge ${cl}">${l}${floor ? ' · floor' : ''}</span>`; };
const hatchCls = level => level === 'high' ? 'hatch pink' : level === 'uncertain' ? 'hatch' : 'hatch grey';
function spark(p) {
  const h = p.history.slice(-5), mx = Math.max(alertMult() * 1.2, ...h.map(x => mult(x.risk)));
  const col = {high: 'var(--pink)', uncertain: 'var(--amber)', low: '#8A8A85'};
  return `<div class="spark" aria-hidden="true">${h.map((x, k) => `<i style="height:${Math.max(3, mult(x.risk) / mx * 26)}px;background:${col[x.level]};opacity:${k === h.length - 1 ? 1 : .35}"></i>`).join('')}</div>`;
}
const vitals2 = v => v ? `RR ${v[0]} · HR ${v[1]} · BP ${v[2]}<br>${v[3].toFixed(1)}° · SpO₂ ${v[4]}${v[6] != null ? ` · Lac ${v[6]}` : ''}` : 'No vitals yet';
function waterfall(p) {
  const L = x => Math.log(x / (1 - x)), S = z => 1 / (1 + Math.exp(-z));
  let z = L(prev()), cum = prev(); const steps = [];
  p.reasons.forEach(r => { z += r.contribution; const nv = S(z); steps.push({label: r.text, from: cum, to: nv}); cum = nv; });
  steps.push({label: 'Other signs and calibration', from: cum, to: Math.max(1e-4, p.risk), other: true});
  return steps;
}
const pts = d => (d >= 0 ? '+' : '−') + Math.abs(d * 100).toFixed(1) + ' pts';
function subNote(r) {
  const {i, p, s, n2} = r, c = st.care[i];
  if (s === 'alert' && c.ackAt === null && c.alertAt !== null) return `<small class="p">Unacknowledged · <span data-since="${c.alertAt}">${nowAbs() - c.alertAt}</span> min</small>`;
  if (s === 'alert') return '<small>Acknowledged</small>';
  if (s === 'prot') return `<small>Bundle ${bundleDone(c)}/4</small>`;
  if (s === 'uncertain') return '<small>Re-check due</small>';
  if (s === 'queued') return '<small>Behind a higher risk</small>';
  if (s === 'dis') return '<small>Reason logged</small>';
  if (n2 >= 5) return `<small>NEWS2 ${n2} · ${esc(BASE[i].note.split('·')[0].trim().toLowerCase())}</small>`;
  return `<small>Last check ${p.last_check === null ? '—' : HOURS[p.last_check]}</small>`;
}

// ---------- Overview ----------
function drawOverview() {
  const rows = rowsData(), top = rows[0], {i, p, s, n2} = top, b = BASE[i], c = st.care[i];
  const h = p.history, pv = h.length > 1 ? h[h.length - 2] : null, up = pv && p.risk >= pv.risk;
  const na = rows.filter(r => r.s === 'alert').length, nu = rows.filter(r => r.s === 'uncertain').length, nn = rows.filter(r => r.n2 >= 5).length, nlow = rows.filter(r => r.n2 >= 5 && ['low', 'dis'].includes(r.s)).length;
  const desc = p.history.length ? `Model risk of sepsis within 6 h is ${pct(p.risk)}, ${fx(p.risk).replace('×', '')} times the average ED patient (${pct(prev())}). NEWS2 is ${n2 ?? '–'}. ${
    s === 'alert' ? (c.ackAt === null ? `Alert raised ${nowAbs() - c.alertAt} min ago, not yet acknowledged.` : 'Alert acknowledged.') : s === 'prot' ? `On sepsis protocol, bundle ${bundleDone(c)}/4.` : s === 'uncertain' ? 'The model is not sure: re-check booked.' : ''}` : 'No vitals recorded yet.';
  $('ov-top').innerHTML = `<div class="ch"><div><h2>Highest risk now</h2><p>${who(i)} · ${esc(b.note.toLowerCase())}</p></div><button class="dots" data-open="${i}" aria-label="Open patient">···</button></div>
    <div class="big">${fx(p.risk)}</div>
    <div class="delta">${pv ? `<span class="chip ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} from ${fx(pv.risk)} at ${HOURS[pv.hour]}</span>` : ''}<span>vs average patient</span>${statusBadge(s, p.floor)}</div>
    <p style="margin:0;color:var(--ink3);font-size:13px">${desc}</p>
    <div><div class="meter"><i class="${p.floor ? 'hatch pink' : 'hatch'}" style="width:${Math.min(100, p.risk / INFO.floor * 100)}%"></i></div><div class="scale" style="margin-top:6px"><span>0%</span><span>Safety floor ${pct(INFO.floor)}</span></div></div>
    <div><div class="kv"><span>Patients on the ward</span><b>${rows.length}</b></div>
    <div class="kv"><span>Alerts · budget ${$('budget').value}</span><b>${na}</b></div>
    <div class="kv"><span>Uncertain · re-check due</span><b>${nu}</b></div>
    <div class="kv"><span>NEWS2 would escalate</span><b>${nn}</b>${nlow ? `<span class="chip">${nlow} the model rates low</span>` : ''}</div></div>`;
  // risk over shift
  const am = alertMult(), byH = Object.fromEntries(h.map(x => [x.hour, x])), mx = Math.max(am * 1.3, ...h.map(x => mult(x.risk) * 1.15)), H = 170;
  const W = 336, step = W / HOURS.length;
  $('ov-chart').innerHTML = `<div class="ch"><div><h2>${b.bed} over the shift</h2><p>Model risk vs the average patient</p></div><span class="small mute">Risk by hour</span></div>
    <div class="rchart" style="width:100%">${HOURS.map((hh, k) => { const x = byH[k], left = `calc(${(k + .5) / HOURS.length * 100}% - 15px)`;
      if (k > st.t) return `<i class="bar fut" style="left:${left}"></i><span class="lbl" style="left:${left}">${hh}</span>`;
      if (!x) return `<span class="lbl" style="left:${left}">${hh}</span><span class="lbl" style="left:${left};bottom:26px">–</span>`;
      const ht = mult(x.risk) / mx * H, cur = k === h[h.length - 1].hour;
      return `<i class="bar ${cur ? (x.level === 'high' ? 'now alert' : 'now') : hatchCls(x.level)}" style="left:${left};height:${ht}px"></i>${cur ? `<span class="val" style="left:calc(${(k + .5) / HOURS.length * 100}% - 20px);bottom:${ht + 28}px">${fx(x.risk)}</span>` : ''}<span class="lbl" style="left:${left}">${hh}</span>`; }).join('')}
      <div class="lvl" style="bottom:${22 + am / mx * H}px"><span>Alert level ${am.toFixed(1)}×</span></div></div>
    <p class="note">Hatched: earlier checks · solid: latest check · dashed: hours still to come. Above the line the model says "sepsis".</p>`;
  // why
  drawWhy(top);
  drawInsight();
  drawNeeds(rows);
}
function drawWhy(r) {
  const {i, p, s} = r, b = BASE[i];
  if (!p.history.length) { $('ov-why').innerHTML = `<div class="ch"><div><h2>Why ${b.bed}</h2></div></div><p class="empty">No vitals yet.</p>`; return; }
  const steps = waterfall(p), all = [prev(), ...steps.map(x => x.to), ...steps.map(x => x.from)], mx = Math.max(...all) * 1.12, X = v => v / mx * 100;
  const verb = s === 'alert' || s === 'queued' || s === 'prot' ? 'is flagged' : s === 'uncertain' ? 'is uncertain' : 'is low risk';
  const top = p.reasons[0];
  const tick = mx > 0.08 ? (mx > 0.2 ? 0.05 : 0.02) : 0.01, ticks = []; for (let v = 0; v <= mx; v += tick) ticks.push(v);
  $('ov-why').innerHTML = `<div class="ch"><div><h2>Why ${b.bed} ${verb}</h2><p>Risk ${pct(p.risk)} is ${fx(p.risk)} the average ED patient (${pct(prev())})</p></div><button class="pill" style="background:none;height:auto;padding:0" data-open="${i}">Open card ${ic('chev', 's')}</button></div>
    <div class="wf">
      <div class="row"><div class="top"><span>Average ED patient</span><b style="font-weight:500">${pct(prev())}</b></div><div class="lane"><i class="hatch grey" style="left:0;width:${X(prev())}%"></i><b style="left:${X(prev())}%"></b></div></div>
      ${steps.map(x => { const d = x.to - x.from, lo = Math.min(x.from, x.to), w = Math.max(.8, X(Math.abs(d)));
        return `<div class="row"><div class="top"><span>${esc(x.label)}</span><b class="${d >= 0 ? 'pos' : 'negt'}" style="font-weight:500">${pts(d)}</b></div><div class="lane"><i class="${d >= 0 ? 'hatch pink' : 'neg'}" style="left:${X(lo)}%;width:${w}%"></i><b style="left:${X(x.to)}%"></b></div></div>`; }).join('')}
      <div class="row"><div class="top"><span>${b.bed} now</span><b style="font-weight:500">${pct(p.risk)}</b></div><div class="lane"><i class="cur" style="left:calc(${X(p.risk)}% - 13px);width:26px"></i></div></div>
      <div class="axis">${ticks.map(v => `<span>${Math.round(v * 100)}%</span>`).join('')}</div>
    </div>
    <div class="spacer" style="flex:1"></div>
    <div class="box" style="border-radius:16px"><b style="font-weight:500">${top ? `Biggest push: ${esc(top.text.charAt(0).toLowerCase() + top.text.slice(1))}.` : 'No sign pushes the risk up at this check.'}</b><p class="note" style="margin-top:4px">Reasons from the model (SHAP), turned into risk points. "Other" also holds the calibration step.</p></div>`;
}
function drawInsight() {
  const e = INFO && INFO.evaluation; if (!e) { $('ov-insight').innerHTML = '<p>Run the evaluation to see results.</p>'; return; }
  const R = e.rules, nw = R['NEWS2 >= 5'], m = R['Nabd, same alert rate as NEWS2'], hf = R['Nabd, conformal high or floor'];
  const S = [
    [pct(m.sensitivity_patients, 0), `vs ${pct(nw.sensitivity_patients, 0)} for NEWS2 at the same alarm load`, 'Nabd catches more septic patients, earlier', `On a hospital it never trained on (${e.hospital_B_patients.toLocaleString('en')} patients), warning came a median ${m.median_lead_time_h} h before onset, vs ${nw.median_lead_time_h} h for NEWS2.`],
    [pct(hf.false_alarm_patients, 0), `of non-septic patients alarmed, vs ${pct(nw.false_alarm_patients, 0)} with NEWS2`, 'When it is sure, it rarely cries wolf', `Alerting only on a confident "sepsis" answer cuts false alarms by two thirds, with a ${hf.median_lead_time_h} h median warning.`],
    [pct(e.uncertain_rate, 1), 'of checks answered "uncertain"', 'Not sure means re-check, never silence', 'Conformal prediction says when the model cannot tell. Those patients get a re-check within 1 hour instead of a guess.']];
  const [n, vs, h, p] = S[INSIGHT];
  $('ov-insight').innerHTML = `<div style="display:flex;align-items:center;position:relative;z-index:1"><span class="tag">${ic('spark', 's', 'stroke:#fff')}Model result</span><span style="flex:1"></span><button style="color:#fff;font-size:12px;opacity:.85" id="insnext" aria-label="Next result">${INSIGHT + 1} of 3 ›</button></div>
    <div style="display:flex;align-items:flex-end;gap:12px;position:relative;z-index:1"><span class="n">${n}</span><span style="font-size:12px;opacity:.9;max-width:150px;padding-bottom:6px">${vs}</span></div>
    <h3 style="position:relative;z-index:1">${h}</h3><p style="position:relative;z-index:1">${p}</p>
    <button class="go" data-view="model">See model results ${ic('chev', 's')}</button>`;
}
function needsList(rows) {
  const L = [];
  rows.forEach(({i, s, n2}) => { const c = st.care[i];
    if (s === 'alert' && c.ackAt === null && c.alertAt !== null) { const e = escLevel(c); L.push({i, v: 'board', k: 'pink', icon: 'warn', t: `${BASE[i].bed} alert not acknowledged`, d: `<span data-since="${c.alertAt}">${nowAbs() - c.alertAt}</span> min · ${e < 1 ? 'escalates to nurse in charge at 15' : e < 2 ? 'escalated · senior physician at 30' : 'escalated to senior physician'}`}); }
    if (s === 'queued') L.push({i, v: 'board', k: 'pink', icon: 'warn', t: `${BASE[i].bed} high risk, queued`, d: 'Alert budget full · consider a second doctor'});
    if (s === 'prot' && c.stage !== 'complete') L.push({i, v: 'board', k: 'blue', icon: 'clock', t: `${BASE[i].bed} bundle ${bundleDone(c)}/4`, d: `<span data-since="${c.confirm.at}">${nowAbs() - c.confirm.at}</span> min since confirmation`}); });
  schedule().filter(x => x.over >= 0).forEach(x => L.push({i: x.i, v: 'nurse', k: 'amber', icon: 'clock', t: `${BASE[x.i].bed} re-check due ${x.over ? x.over + ' min ago' : 'now'}`, d: `${STATUS[x.s][1]} · last check ${x.p.last_check === null ? '—' : HOURS[x.p.last_check]}`}));
  rows.filter(r => r.n2 >= 5 && r.s === 'low').forEach(r => L.push({i: r.i, v: 'board', k: 'blue', icon: 'pulse', t: `${BASE[r.i].bed}: NEWS2 ${r.n2}, model low risk`, d: esc(BASE[r.i].note)}));
  st.cap.filter(g => !g.closed).slice(0, 3).forEach(g => L.push({i: g.i, v: 'cap', k: 'grey', icon: 'box', t: g.issue, d: `${BASE[g.i].bed} · logged in the capacity register`}));
  return L;
}
function drawNeeds(rows) {
  const L = needsList(rows), C = {pink: ['var(--pinkbg)', 'var(--pink)'], amber: ['var(--amberbg)', 'var(--amber)'], blue: ['var(--bluebg)', 'var(--blue)'], grey: ['var(--grey)', 'var(--ink3)']};
  $('ov-needs').innerHTML = `<div class="ch" id="needs"><div><h2>Needs you</h2><p>${L.length} thing${L.length === 1 ? '' : 's'} this hour</p></div></div>
    <div>${L.length ? L.map(x => `<button class="need" data-open="${x.i}" data-to="${x.v}"><span class="ic" style="background:${C[x.k][0]};color:${C[x.k][1]}">${ic(x.icon)}</span><div><b>${x.t}</b><small>${x.d}</small></div>${ic('chev', 'm', 'color:var(--mute)')}</button>`).join('') : '<p class="empty">Nothing waiting. Quiet hour.</p>'}</div>`;
  const n = L.length; $('n-notif').textContent = n; $('n-notif').classList.toggle('hide', !n);
}

// ---------- Ward board ----------
const FILTERS = [['all', 'All', () => true], ['alert', 'Alerts', r => r.s === 'alert'], ['queued', 'Queued', r => r.s === 'queued'], ['uncertain', 'Uncertain', r => r.s === 'uncertain'], ['prot', 'On protocol', r => r.s === 'prot'], ['low', 'Low risk', r => r.s === 'low' || r.s === 'dis']];
function drawBoard() {
  const rows = rowsData(), bud = +$('budget').value, na = rows.filter(r => r.s === 'alert').length;
  const f = FILTERS.find(x => x[0] === FILTER), q = SRCH.toLowerCase();
  const shown = rows.filter(f[2]).filter(r => !q || `${BASE[r.i].bed} ${BASE[r.i].id} ${BASE[r.i].note}`.toLowerCase().includes(q));
  $('wb-list').innerHTML = `<div class="ch"><div><h2>Patients in Zone B</h2><p>${clock(nowAbs())} · ranked by priority, then risk · ${na} alert${na === 1 ? '' : 's'} of budget ${bud}${na > bud ? ' (safety floor)' : ''}</p></div><span class="badge b-low">Budget ${bud} · ${bud} doctor${bud > 1 ? 's' : ''}</span></div>
    <div class="filters">${FILTERS.map(([k, l, fn]) => `<button class="${k === FILTER ? 'on' : ''}" data-filter="${k}">${l} <i>${rows.filter(fn).length}</i></button>`).join('')}</div>
    <div class="tbl"><div class="tr th"><span>Patient</span><span>Status</span><span>Latest vitals</span><span>Nabd</span><span>NEWS2</span><span>Trend</span></div>
    ${shown.length ? shown.map(r => { const {i, p, s, n2, lv} = r;
      return `<button class="tr${i === st.sel ? ' sel' : ''}${s === 'alert' ? ' a' : ''}" data-i="${i}">
        <span class="who"><b>${who(i)}</b><small>${esc(BASE[i].id)}</small></span>
        <span class="st">${statusBadge(s, p.floor)}${subNote(r)}</span>
        <span class="vit">${vitals2(lv && lv.v)}${p.stale_h ? `<br><span style="color:var(--amber)">last check ${p.stale_h} h ago</span>` : ''}</span>
        <span class="num">${p.history.length ? fx(p.risk) : '–'}</span>
        <span class="num" style="color:${n2 >= 5 ? 'var(--pink)' : 'var(--ink3)'}">${n2 ?? '–'}</span>
        <span>${spark(p)}</span></button>`; }).join('') : '<p class="empty">No patient matches.</p>'}</div>
    <div class="spacer" style="flex:1"></div>
    <div class="legend"><span><b>×</b>times the average patient's risk (${pct(prev())})</span><span><b>NEWS2 ≥ 5</b>would escalate under the current protocol</span></div>`;
  drawCard(rows.find(x => x.i === st.sel) || rows[0]);
}
function journey(c, s) {
  const k = c.stage === 'complete' ? 3 : c.stage === 'protocol' ? 2 : c.ackAt !== null ? 1 : s === 'alert' ? 0 : -1;
  if (k < 0) return '';
  return `<div class="journey">${['Flagged', 'Evaluating', 'On protocol', 'Bundle done'].map((t, j) => `<div class="${j === k ? 'on' : j < k ? 'past' : ''}">${t}</div>`).join('')}</div>`;
}
function drawCard(r) {
  const {i, p, s, n2, lv} = r, b = BASE[i], c = st.care[i];
  let body = '';
  if (!p.history.length) body = '<p class="empty">No vitals recorded yet.</p>';
  else {
    const steps = waterfall(p);
    const info = [
      p.level === 'low' && n2 >= 5 ? `<b>NEWS2 is ${n2}</b> but the model's risk is low: it weighs this patient's trend, not single values.` : '',
      s === 'uncertain' ? `<b>Why uncertain:</b> ${p.stale_h >= 4 ? `last check was ${p.stale_h} h ago. ` : ''}the model's answer contains both outcomes. Re-check within 1 hour (Nurse station).` : '',
      s === 'queued' ? '<b>Queued by the alert budget:</b> higher-risk patients hold the alert slots. Re-ranked at every check.' : '',
      p.floor ? `<b>Safety floor:</b> risk is above ${pct(INFO.floor)}, so this alert fires whatever the budget.` : ''
    ].filter(Boolean).map(x => `<div class="callout amb">${x}</div>`).join('');
    const ev = st.log.filter(l => l.i === i).slice(0, 5);
    const evCol = a => /Alert|Escalation/.test(a) ? 'var(--pink)' : /Re-check|Vitals/.test(a) ? 'var(--amber)' : /confirmed|Bundle|Antibiotics/.test(a) ? 'var(--blue)' : '#8A8A85';
    body = `${journey(c, s)}<div class="duo">
      <div class="box"><h4>Nabd · sepsis within 6 h</h4><div style="display:flex;align-items:baseline;gap:8px"><span class="n">${fx(p.risk)}</span><span class="small mute" style="font-weight:500">risk ${pct(p.risk)}</span></div><p class="note">Answer: ${{low: 'no sepsis', high: 'sepsis', uncertain: 'not sure (both)'}[p.level]} · model ${esc(BOARD.version.split('-')[0])}</p></div>
      <div class="box"><h4>NEWS2 now</h4><div class="n" style="color:${n2 >= 5 ? 'var(--pink)' : 'inherit'}">${n2 ?? '–'}</div><p class="note">${n2 >= 5 ? '≥ 5: escalate' : 'below 5'}</p></div></div>
      <div class="box"><h4>Top reasons (SHAP)</h4><div class="reasons">${p.reasons.length ? steps.filter(x => !x.other).map(x => `<div><i class="dot" style="background:var(--pink);width:6px;height:6px"></i><span>${esc(x.label)}</span><b>${pts(x.to - x.from)}</b></div>`).join('') : '<p class="note">No sign pushes the risk up at this check.</p>'}</div></div>
      ${info}${actions(i, p, s, c, lv)}
      ${ev.length ? `<div><p class="note" style="margin-bottom:8px">Tonight</p><div class="events">${ev.map(l => `<div><i class="dot" style="background:${evCol(l.action)};width:7px;height:7px"></i><b>${l.time}</b><span>${esc(l.action)}${l.detail ? ' · ' + esc(l.detail) : ''}</span></div>`).join('')}</div></div>` : ''}`;
  }
  const showBtns = p.history.length && ['alert', 'queued', 'uncertain'].includes(s) && !['protocol', 'complete'].includes(c.stage);
  $('wb-card').innerHTML = `<div class="ch"><div><h2>${who(i)}</h2><p>${esc(b.id)} · ${esc(b.note)}</p></div>${statusBadge(s, p.floor)}</div>${body}
    <div class="spacer" style="flex:1"></div>
    ${showBtns ? `<div class="acts"><button class="btn dark" data-act="confirm">Confirm sepsis…</button>
      <span class="btn sel-btn">Dismiss with reason ${ic('down', 's')}<select id="dr" aria-label="Dismiss with reason"><option value="">Choose a reason…</option>${DISMISS.map(d => `<option>${d}</option>`).join('')}</select></span></div>` : ''}
    <p class="note">Nabd informs; the decision and its reason are yours and go into the shared decision log.</p>`;
}
function actions(i, p, s, c, lv) {
  if (c.stage === 'protocol' || c.stage === 'complete') return bundleView(i, c, lv);
  if (c.stage === 'dismissed' && s === 'dis') return `<div class="callout amb"><span><b>Dismissed at ${clock(c.dismiss.at)}</b>: ${esc(c.dismiss.reason)}. Re-alerts if risk rises by 10 points or crosses the safety floor.</span></div>`;
  if (s !== 'alert') return '';
  const e = escLevel(c);
  if (e >= 0) {
    const left = [15, 30, 0][e] - (nowAbs() - c.alertAt);
    return `<div class="esc"><div class="t">${ic('clock')}<span>Unacknowledged for <span data-since="${c.alertAt}">${nowAbs() - c.alertAt}</span> min</span><small>${e < 2 ? `${left} min to escalation` : 'fully escalated'}</small></div>
      <div class="chain">${ESC.map((t, j) => `<span class="${j === e ? 'on' : j < e ? 'done' : ''}"><b>${['Now', '15 min', '30 min'][j]}</b>${t}</span>`).join('')}</div>
      <button class="btn pink" data-act="ack">I'm on it — acknowledge</button></div>`;
  }
  return c.ackAt !== null ? `<div class="callout blue">${ic('check')}<span>Acknowledged at ${clock(c.ackAt)}, ${c.ackAt - c.alertAt} min after the alert${c.escMax ? ` (reached ${ESC[c.escMax].toLowerCase()})` : ''}.</span></div>` : '';
}
function bundleView(i, c, lv) {
  const since = nowAbs() - c.confirm.at, hypo = lv && (lv.v[2] < 90 || (lv.v[6] ?? 0) >= 4);
  const B = [['lactate', 'Measure lactate', 'Re-measure if above 2 mmol/L'], ['cultures', 'Blood cultures, 2 sets', 'Before antibiotics'],
    ['abx', 'Broad-spectrum antibiotics', c.bundle.cultures === undefined ? 'Locked until cultures are taken' : 'Per local protocol'],
    ['fluids', 'Fluids 30 mL/kg', hypo ? 'Low BP or lactate ≥ 4: required' : 'Not required now (no low BP)']];
  const nextK = B.find(([k]) => c.bundle[k] === undefined && !(k === 'abx' && c.bundle.cultures === undefined));
  const items = B.map(([k, t, h]) => { const d = c.bundle[k], locked = k === 'abx' && d === undefined && c.bundle.cultures === undefined, na = k === 'fluids' && !hypo;
    const cls = d !== undefined ? 'y' : locked ? 'lk' : nextK && nextK[0] === k ? 'nx' : '';
    return `<div class="bi"><span class="d ${cls}">${d !== undefined ? ic('check', 's') : locked ? ic('lock', 's') : ''}</span><div><b style="${locked ? 'color:var(--mute)' : ''}">${t}</b><small class="${locked ? 'lk' : ''}">${d !== undefined ? 'Done at ' + clock(d) + (k === 'abx' && c.cultFirst === false ? ' · before cultures' : '') : h}</small>
      ${locked ? '<br><button class="note" style="text-decoration:underline" data-act="abxnow">Cultures not possible — start now</button>' : ''}</div>
      ${d === undefined && !locked ? `<button class="btn sm" data-b="${k}">${na ? 'Not needed' : 'Done'}</button>` : ''}</div>`; }).join('');
  const left = 60 - since;
  return `<div class="box" style="display:flex;flex-direction:column;gap:4px;border-radius:20px">
    <div style="display:flex;align-items:center;gap:8px"><b style="font-weight:500;font-size:16px;flex:1">Hour-1 bundle</b>${c.stage === 'complete' ? '<span class="badge b-ok">Complete</span>' : `<span class="badge ${left > 0 ? 'b-alert-soft' : 'b-alert'}">${left > 0 ? `<span data-left="${c.confirm.at}">${left}</span> min left` : `${-left} min over`}</span>`}</div>
    <p class="note">Started ${clock(c.confirm.at)} · source ${esc(c.confirm.source)} · qSOFA ${c.confirm.q}/3</p>
    <div class="bundle">${items}</div>
    ${c.bundle.abx !== undefined ? `<div class="callout amb">${ic('warn', 'm', 'color:var(--amber)')}<span><b>Antibiotic review booked in 48 h</b> (day 3, ${clock(c.bundle.abx)}): check cultures, narrow or stop.</span></div>` : `<div class="callout amb">${ic('warn', 'm', 'color:var(--amber)')}<span>Stewardship: cultures first, and an antibiotic review is booked at 48 h.</span></div>`}
    <div class="selbox" style="margin-top:6px"><select id="capsel" aria-label="Report a shortage"><option value="">Report a shortage…</option>${GAPS.slice(0, 5).map(g => `<option>${g}</option>`).join('')}</select></div></div>`;
}

// ---------- actions ----------
function act(kind) {
  const i = st.sel, c = st.care[i];
  if (kind === 'ack') { c.ackAt = nowAbs(); log(i, 'Acknowledged', `${c.ackAt - c.alertAt} min after the alert${c.escMax ? ' · ' + ESC[c.escMax] : ''}`); }
  if (kind === 'confirm') return openConfirm(i);
  if (kind === 'abxnow') { c.bundle.abx = nowAbs(); c.cultFirst = false; log(i, 'Antibiotics started', 'Before cultures (cultures not possible)', 'Nurse'); checkComplete(i); }
  drawAll();
}
function dismiss(i, reason) {
  const c = st.care[i], p = pOf(i);
  if (c.ackAt === null && c.alertAt !== null) c.ackAt = nowAbs();
  c.stage = 'dismissed'; c.dismiss = {reason, at: nowAbs(), risk: p.risk, floor: p.floor}; log(i, 'Dismissed', reason); drawAll();
}
function bundleStep(k) {
  const i = st.sel, c = st.care[i];
  c.bundle[k] = nowAbs(); if (k === 'abx') c.cultFirst = true;
  log(i, 'Bundle', {cultures: 'Blood cultures taken', lactate: 'Lactate measured', abx: 'Antibiotics started after cultures', fluids: 'Fluids given / not needed'}[k], 'Nurse');
  checkComplete(i); drawAll();
}
function checkComplete(i) { const c = st.care[i]; if (c.stage === 'protocol' && ['lactate', 'abx', 'fluids'].every(k => c.bundle[k] !== undefined) && (c.bundle.cultures !== undefined || c.cultFirst === false)) { c.stage = 'complete'; log(i, 'Bundle complete', `${nowAbs() - c.confirm.at} min after confirmation`, 'Nurse'); } }
function addCap(i, issue, by) { st.cap.unshift({at: nowAbs(), time: clock(nowAbs()), i, issue, closed: false}); log(i, 'Capacity gap', issue, by); }

function openConfirm(i) {
  const lv = lastVitals(i, st.t), q = qsofa(lv.v), v = lv.v, src = /urinar/i.test(BASE[i].note) ? 'Urinary' : /abdom/i.test(BASE[i].note) ? 'Abdomen' : /cough|lung|pneum/i.test(BASE[i].note) ? 'Lungs' : '';
  const c = st.care[i];
  $('ctitle').textContent = `Confirm sepsis · ${who(i)}`;
  $('cwho').textContent = `${c.alertAt !== null ? `Alert at ${clock(c.alertAt)}` : 'No alert'}${c.ackAt !== null ? ` · acknowledged ${clock(c.ackAt)}` : ''} · risk ${fx(pOf(i).risk)} · NEWS2 ${news2(v)}`;
  $('srcopts').innerHTML = SOURCES.map(s => `<label><input type="radio" name="src" value="${s}" ${s === src ? 'checked' : ''}><span>${s}</span></label>`).join('');
  $('qopts').innerHTML = [['rr', 'Breathing rate ≥ 22 /min', `RR ${v[0]} now`], ['sbp', 'Systolic BP ≤ 100 mmHg', `BP ${v[2]} now`], ['mental', 'Altered mental state', v[5] === 'A' ? 'alert now' : 'not alert now']]
    .map(([k, t, n]) => `<label><input type="checkbox" name="q" value="${k}" ${q[k] ? 'checked' : ''}><span>${t}</span><small>${n}</small></label>`).join('');
  $('dopts').innerHTML = DECISIONS.map(([k, t], j) => `<label><input type="radio" name="dec" value="${k}" ${j ? '' : 'checked'}><span>${t}</span></label>`).join('');
  const upd = () => { const n = document.querySelectorAll('#qopts input:checked').length; $('qbadge').textContent = `qSOFA ${n} of 3`; $('qbadge').className = 'badge ' + (n >= 2 ? 'b-alert' : 'b-low');
    $('qtext').textContent = n >= 2 ? 'High risk of poor outcome — supports the alert.' : 'Below 2 does not rule sepsis out. Pre-filled from vitals; check at the bedside.';
    const d = document.querySelector('#dopts input:checked').value; $('cok').textContent = {start: 'Confirm and start bundle', watch: 'Save and book re-check', not: 'Save: not sepsis'}[d]; };
  $('qopts').oninput = upd; $('dopts').oninput = upd; upd(); $('cmsg').textContent = 'Saved to the decision log with your name and time.';
  $('cdlg').showModal();
}
$('cform').addEventListener('submit', e => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const i = st.sel, c = st.care[i], dec = document.querySelector('#dopts input:checked').value, q = document.querySelectorAll('#qopts input:checked').length;
  const src = document.querySelector('#srcopts input:checked');
  if (dec === 'start' && !src) { e.preventDefault(); $('cmsg').textContent = 'Choose the likely source (or Unknown).'; return; }
  if (c.ackAt === null && c.alertAt !== null) c.ackAt = nowAbs();
  if (dec === 'start') { c.stage = 'protocol'; c.confirm = {source: src.value, q, at: nowAbs()}; log(i, 'Sepsis confirmed', `Source ${src.value.toLowerCase()} · qSOFA ${q}/3 · hour-1 bundle started`); }
  if (dec === 'watch') log(i, 'Watch', `Not convinced yet (qSOFA ${q}/3) · re-check in 1 h`);
  if (dec === 'not') { drawAll(); return dismiss(i, `Not sepsis after bedside assessment (qSOFA ${q}/3)`); }
  drawAll();
});

// ---------- Nurse station ----------
let entry = {src: {}, t0: Date.now(), dme: null}, ereq = 0;
const FIELDS = [['f-rr', 0, 'rr'], ['f-hr', 1, 'hr'], ['f-sbp', 2, 'sbp'], ['f-t', 3, 'temp'], ['f-s', 4, 'spo2']];
function drawSched() {
  const s = schedule(), n = s.filter(x => x.over >= 0).length, done = st.entries.slice(0, 3);
  $('n-nurse').textContent = n; $('n-nurse').classList.toggle('hide', !n);
  const rel = x => x.over >= 0 ? ['Due now', 'b-amb'] : [`in ${(m => m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : m + ' min')(-x.over)}`, 'b-low'];
  const why = x => x.s === 'uncertain' ? 'Model uncertain · full vitals + lactate' : x.s === 'alert' ? 'Alert · repeat vitals and lactate' : x.s === 'prot' ? 'On protocol · hourly vitals' : x.s === 'queued' ? 'High risk · hourly vitals' : `Routine · every ${DUE[x.s] / 60} h`;
  $('ns-sched').innerHTML = `<div class="ch"><div><h2>Re-checks tonight</h2><p>Booked by Nabd when it is unsure, or by protocol</p></div>${n ? `<span class="badge" style="background:var(--amber);color:#fff">${n} due</span>` : ''}</div>
    <div>${s.map(x => { const [l, cl] = rel(x); return `<button class="slot${x.i === +$('fp').value ? ' sel' : ''}" data-rec="${x.i}"><span class="tm">${clock(Math.max(0, x.due))}</span><div><b>${who(x.i)}</b><small>${why(x)}</small></div><span class="badge ${x.s === 'alert' && x.over >= 0 ? 'b-alert-soft' : cl}">${l}</span></button>`; }).join('')}
    ${done.map(e => `<div class="slot done"><span class="tm">${e.time}</span><div><b>${who(e.i)}</b><small>Done by ${esc(e.by)} · ${e.src} · ${e.secs} s</small></div><span class="badge b-ok">Done</span></div>`).join('')}</div>
    <div class="spacer" style="flex:1"></div>
    <p class="note">An "uncertain" answer never stays silent: it books the next check instead of an alert.</p>`;
}
function setSrc(kind, keys) {
  FIELDS.forEach(([id, , k]) => { const w = $('w-' + k), on = keys.includes(k);
    w.classList.remove('photo', 'dme', 'miss'); w.querySelector('.sdot').className = 'sdot'; w.querySelector('.ftag').textContent = '';
    if (!kind) return;
    if (on) { w.classList.add(kind); w.querySelector('.sdot').classList.add(kind); }
    else if (kind === 'photo') { w.classList.add('miss'); w.querySelector('.ftag').textContent = 'type it'; w.querySelector('.ftag').className = 'ftag miss'; } });
}
function readForm() { const n = FIELDS.map(([id]) => parseFloat($(id).value)); if (n.some(isNaN)) return null; const lac = parseFloat($('f-lac').value); return [...n, $('f-av').value, isNaN(lac) ? undefined : lac]; }
async function preview() {
  const i = +$('fp').value, p = BOARD && pOf(i); $('pv-who').textContent = BASE[i].bed;
  $('pv-a').textContent = p && p.history.length ? fx(p.risk) : '–';
  const cand = readForm(); if (!cand) { $('pv-b').textContent = '–'; $('pv-badge').innerHTML = ''; $('pv-note').textContent = 'Fill in the five vital signs.'; return; }
  const id = ++ereq;
  try { const r = await api('/api/predict', payload(i, st.t, cand)); if (id !== ereq) return; const last = r.predictions.at(-1);
    const nl = last.above_floor ? 'alert' : last.level === 'high' ? 'high' : last.level, s0 = p ? {high: 'High', low: 'Low', uncertain: 'Uncertain'}[p.level] : '';
    $('pv-b').textContent = fx(last.risk);
    $('pv-badge').innerHTML = `<span class="badge ${nl === 'low' ? 'b-low' : nl === 'uncertain' ? 'b-unc' : 'b-alert'}">${s0 ? s0 + ' → ' : ''}${{alert: 'Above floor', high: 'High', low: 'Low', uncertain: 'Uncertain'}[nl]}</span>`;
    $('pv-note').textContent = `NEWS2 ${news2(cand)}. ${last.above_floor ? 'Above the safety floor: alerts whatever the budget.' : last.level === 'high' ? 'Would alert, or queue behind a higher risk if the budget is full.' : last.level === 'uncertain' ? 'Still not sure: another re-check within 1 h.' : 'Back to routine checks.'}`;
  } catch (e) { $('pv-note').textContent = 'API not reachable.'; }
}
async function openEntry(i) {
  $('fp').value = i; FIELDS.forEach(([id]) => $(id).value = ''); $('f-lac').value = ''; $('f-av').value = 'A'; setSrc('', []); $('saved').textContent = '';
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.src === 'type'));
  $('srcmsg').textContent = 'Type the values, import them from the hospital record (DME), or read them from a photo of the monitor.';
  entry = {src: {}, t0: Date.now(), dme: null};
  const p = BOARD && pOf(i), r = BOARD && rowsData().find(x => x.i === i);
  $('ns-title').textContent = `Enter vitals · ${who(i)}`;
  $('ns-sub').textContent = `${BASE[i].id} · ${BASE[i].note} · last vitals ${p && p.last_check !== null ? HOURS[p.last_check] : '—'}`;
  $('ns-badge').innerHTML = r ? statusBadge(r.s) : '';
  drawSched(); preview();
  try { entry.dme = await api(`/api/dme/${BASE[i].id}?hour=${st.t}`); } catch (e) { entry.dme = {available: false, message: 'DME unreachable.'}; }
  drawDme(i);
}
function drawDme(i) {
  const d = entry.dme;
  $('ns-dme').innerHTML = `<div class="ch"><div><h2>Hospital record (DME)</h2><p>Simulated link · read only</p></div><span class="badge ${d && d.available ? 'b-ok' : 'b-low'}">${d && d.available ? 'Linked' : 'Not linked'}</span></div>
    ${d && d.available ? `<div class="drow"><small>Last charted</small>${d.charted_at} · ${d.source}</div>
      <div class="drow"><small>Vitals</small>RR ${d.vitals.rr} · HR ${d.vitals.hr} · BP ${d.vitals.sbp} · ${d.vitals.temp}° · SpO₂ ${d.vitals.spo2}</div>
      <div class="drow"><small>Lactate</small>${d.vitals.lactate != null ? d.vitals.lactate + ' mmol/L' : 'Not measured'}</div>
      <div class="drow"><small>Notes</small>${esc(BASE[i].note)}</div>` : `<div class="drow">${esc(d ? d.message : '…')}</div>`}
    <div class="spacer" style="flex:1"></div>
    <p class="note">Where no DME record exists (B2), the nurse types or photographs the vitals — Nabd works either way.</p>`;
}
async function importDme() {
  const i = +$('fp').value;
  try { const r = await api(`/api/dme/${BASE[i].id}?hour=${st.t}`);
    if (!r.available) { $('srcmsg').textContent = r.message; return; }
    const v = r.vitals; FIELDS.forEach(([id, , k]) => $(id).value = v[k]); $('f-av').value = v.avpu || 'A'; $('f-lac').value = v.lactate ?? '';
    setSrc('dme', ['rr', 'hr', 'sbp', 'temp', 'spo2']); entry.kind = 'DME';
    $('srcmsg').textContent = `Imported from the ${r.source}, charted at ${r.charted_at}. Confirm or correct before saving.`; preview();
  } catch (e) { $('srcmsg').textContent = 'DME unreachable: ' + e.message; }
}
async function ocrImage(dataUrl) {
  $('photoprev').src = dataUrl; $('photoprev').classList.remove('hide'); $('photoph').classList.add('hide');
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.src === 'photo'));
  $('srcmsg').textContent = 'Reading the monitor…';
  try { const r = await api('/api/ocr', {image_base64: dataUrl}); const v = r.vitals;
    FIELDS.forEach(([id, , k]) => { if (v[k] !== undefined) $(id).value = v[k]; }); setSrc('photo', Object.keys(v)); entry.kind = 'photo';
    $('srcmsg').textContent = `Read ${Object.keys(v).length} of 5 values from the photo (blue dots)${r.missing.length ? `; type the amber ones by hand` : ''}. Check each value against the monitor. Mental state is assessed at the bedside.`;
    preview();
  } catch (e) { $('srcmsg').textContent = 'Could not read the photo: ' + e.message; }
}
$('photo').addEventListener('change', e => { const f = e.target.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => ocrImage(rd.result); rd.readAsDataURL(f); e.target.value = ''; });
$('sample').addEventListener('change', async e => { const f = e.target.value; if (!f) return; const b = await (await fetch('/web/samples/' + f)).blob(); const rd = new FileReader(); rd.onload = () => ocrImage(rd.result); rd.readAsDataURL(b); e.target.value = ''; });
$('save').addEventListener('click', () => {
  const c = readForm(); if (!c) { $('saved').textContent = 'Fill in all five vital signs.'; return; }
  const i = +$('fp').value, secs = Math.max(1, Math.round((Date.now() - entry.t0) / 1000));
  const src = document.querySelector('.fld.photo') ? 'photo' : document.querySelector('.fld.dme') ? 'DME' : 'typed';
  st.over[i][st.t] = c; st.entries.unshift({i, time: clock(nowAbs()), secs, src, by: $('f-by').value || 'Nurse'});
  log(i, 'Vitals recorded', `${src} · ${secs} s`, $('f-by').value || 'Nurse');
  $('saved').textContent = `Saved for ${BASE[i].bed} at ${clock(nowAbs())} (${src}, ${secs} s). The board is re-scoring.`; entry.t0 = Date.now(); render();
});
$('clear').addEventListener('click', () => openEntry(+$('fp').value));

// ---------- Handover ----------
function handoverData() {
  const rows = rowsData(), alerts = st.care.filter(c => c.alertAt !== null || c.confirm), acks = st.care.filter(c => c.ackAt !== null && c.alertAt !== null);
  const open = [];
  rows.forEach(({i, s}) => { const c = st.care[i];
    if (s === 'alert' && c.ackAt === null) open.push([i, `${BASE[i].bed} · alert not acknowledged`, 'Hand over in person', 'var(--pink)']);
    if (s === 'queued') open.push([i, `${BASE[i].bed} · high risk, queued`, 'Needs a doctor at the start of the shift', 'var(--pink)']);
    if (c.stage === 'protocol') { const todo = ['lactate', 'cultures', 'abx', 'fluids'].filter(k => c.bundle[k] === undefined && !(k === 'cultures' && c.cultFirst === false)); open.push([i, `${BASE[i].bed} · bundle pending: ${todo.join(', ')}`, `Started ${clock(c.confirm.at)}`, 'var(--pink)']); }
    if (c.bundle.abx !== undefined) open.push([i, `${BASE[i].bed} · antibiotic review at 48 h`, `Due day 3, ${clock(c.bundle.abx)} · cultures pending`, 'var(--amber)']); });
  schedule().filter(x => x.over >= 0).forEach(x => open.push([x.i, `${BASE[x.i].bed} · re-check due`, `${STATUS[x.s][1]}`, 'var(--amber)']));
  st.cap.filter(g => !g.closed).forEach(g => open.push([g.i, `${BASE[g.i].bed} · ${g.issue}`, `Logged in capacity register ${g.time}`, 'var(--amber)']));
  return {rows, alerts, acks, open};
}
function narrative(i) {
  const ev = st.log.filter(l => l.i === i && !['Re-check booked'].includes(l.action)).slice().reverse();
  return ev.length ? ev.slice(-4).map(l => `${l.action} ${l.time}${l.detail ? ` (${l.detail})` : ''}`).join('. ') + '.' : 'No events this shift.';
}
function watchLine(r) {
  const {s, p, n2} = r, c = st.care[r.i];
  if (s === 'prot') return c.stage === 'complete' ? 'Watch: blood pressure, urine output, repeat lactate.' : 'Finish the bundle first.';
  if (s === 'alert') return c.ackAt === null ? 'Alert not acknowledged — hand over in person.' : 'Decide: confirm or dismiss.';
  if (s === 'uncertain') return 'Re-check due: full vitals and lactate.';
  if (s === 'queued') return 'High risk, waiting for a doctor.';
  if (s === 'dis') return `Dismissed: ${c.dismiss.reason}.`;
  return n2 >= 5 ? `NEWS2 ${n2} but stable trend · routine checks.` : 'Routine checks.';
}
function hoText() {
  const {rows, open} = handoverData();
  return `Handover ED Zone B — ${clock(nowAbs())} — Nabd ${BOARD.version} (decision support only)\n\n` +
    rows.map(r => `${who(r.i)} — ${STATUS[r.s][1]} · Nabd ${fx(r.p.risk)} · NEWS2 ${r.n2 ?? '–'}\n  ${narrative(r.i)}\n  ${watchLine(r)}`).join('\n\n') +
    `\n\nOpen for the day team:\n${open.length ? open.map(o => `- ${o[1]} (${o[2]})`).join('\n') : '- none'}`;
}
function drawHandover() {
  const {rows, alerts, acks, open} = handoverData(), conf = st.care.filter(c => c.confirm), dis = st.care.filter(c => c.stage === 'dismissed' || c.dismiss);
  const fast = acks.filter(c => c.ackAt - c.alertAt < 15).length;
  $('ho-num').innerHTML = `<div class="ch"><div><h2>Night shift in numbers</h2><p>22:00 – ${clock(nowAbs())} · Zone B · ${rows.length} patients</p></div></div>
    <div style="display:flex;align-items:baseline;gap:10px"><span class="big" style="font-size:64px">${alerts.length}</span><span class="mute small">alert${alerts.length === 1 ? '' : 's'} raised${alerts.length ? ` · ${fast} acknowledged in < 15 min` : ''}</span></div>
    <div><div class="kv"><span>Vitals recorded</span><b>${st.entries.length}</b></div><div class="kv"><span>Uncertain now</span><b>${rows.filter(r => r.s === 'uncertain').length}</b></div>
    <div class="kv"><span>Sepsis confirmed</span><b>${conf.length ? conf.length + ' · ' + st.care.map((c, i) => c.confirm ? BASE[i].bed : null).filter(Boolean).join(', ') : 0}</b></div>
    <div class="kv"><span>Alerts dismissed</span><b>${dis.length}</b></div><div class="kv"><span>NEWS2 would escalate now</span><b>${rows.filter(r => r.n2 >= 5).length}</b></div></div>`;
  $('ho-open').innerHTML = `<div class="ch"><div><h2>Open for the day team</h2><p>${open.length} item${open.length === 1 ? '' : 's'} carry over</p></div>${open.length ? `<span class="cnt" style="height:22px;min-width:22px;font-size:12px">${open.length}</span>` : ''}</div>
    <div>${open.length ? open.map(o => `<div class="kv" style="align-items:flex-start"><i class="dot" style="background:${o[3]};margin-top:6px"></i><span><b style="font-size:14px;display:block">${esc(o[1])}</b><small class="mute">${esc(o[2])}</small></span></div>`).join('') : '<p class="empty">Nothing carries over.</p>'}</div>`;
  $('ho-pts').innerHTML = `<div class="ch"><div><h2>Patient by patient</h2><p>Written by Nabd from the shift log · read it before you sign</p></div></div>
    ${rows.map(r => `<div class="hrow${['alert', 'prot', 'queued'].includes(r.s) ? ' a' : ''}"><div><b>${who(r.i)}</b>${statusBadge(r.s)}<p class="note" style="margin-top:6px">Nabd ${fx(r.p.risk)}<br>NEWS2 ${r.n2 ?? '–'}</p></div>
      <div><p>${esc(narrative(r.i))}</p><p class="w">${esc(watchLine(r))}</p></div></div>`).join('')}`;
  const unacked = rows.some(r => r.s === 'alert' && st.care[r.i].ackAt === null);
  $('ho-sign').innerHTML = `<div class="ch"><div><h2>Hand over to the day team</h2><p>08:00 · Zone B</p></div></div>
    <div><div class="flab">From</div><div class="selbox"><select><option>Dr. on duty · night</option></select></div></div>
    <div><div class="flab">To</div><div class="selbox"><select><option>Day doctor · Zone B</option></select></div></div>
    <div><div class="flab">Nurse in charge</div><div class="selbox"><input value="Amina B. → Karim T." aria-label="Nurse in charge"></div></div>
    <div style="display:flex;flex-direction:column;gap:10px;padding-top:4px">
      <label class="check"><input type="checkbox" disabled ${unacked ? '' : 'checked'}> Every alert acknowledged</label>
      <label class="check"><input type="checkbox" disabled checked> Every dismissal has a reason</label>
      <label class="check"><input type="checkbox" id="owners" ${st.owners ? 'checked' : ''}> Open actions have an owner</label></div>
    <div class="spacer" style="flex:1"></div>
    ${st.signed ? `<div class="callout blue">${ic('check')}<span>Signed and handed over at ${st.signed}.</span></div>` : ''}
    <p class="note" id="copymsg" aria-live="polite"></p>
    <div class="acts"><button class="btn" id="copyho">Copy text</button><button class="btn" onclick="window.print()">Print</button></div>
    <button class="btn dark" id="sign" ${unacked || !st.owners ? 'disabled' : ''}>Sign and hand over</button>`;
}

// ---------- Decision log ----------
let LOGQ = '';
function drawLog() {
  const q = LOGQ.toLowerCase(), L = st.log.filter(l => !q || `${BASE[l.i].bed} ${BASE[l.i].id} ${l.by} ${l.action} ${l.detail}`.toLowerCase().includes(q));
  const SH = {alert: 'Alert', queued: 'Queued', uncertain: 'Uncertain', low: 'Low', prot: 'Protocol', dis: 'Dismissed'};
  const said = l => l.status ? `<span class="badge ${STATUS[l.status][0]}">${SH[l.status]}${l.risk != null ? ' · ' + fx(l.risk) : ''}</span>` : '';
  $('lg-tbl').innerHTML = `<div class="ch"><div><h2>Every alert, and what a person decided</h2><p>Tonight · shared by doctors and nurses · newest first</p></div>
      <label class="search" style="margin:0;width:260px">${ic('search')}<input id="logq" placeholder="Filter by patient or person" value="${esc(LOGQ)}"></label></div>
    <div class="tbl ltbl"><div class="tr th"><span>Time</span><span>Patient</span><span>Nabd said</span><span>Decision and reason</span><span>By</span></div>
    ${L.length ? L.map(l => `<div class="tr"><span style="font-weight:500">${l.time}</span><b>${who(l.i)}</b><span>${said(l)}</span><span style="font-size:13px;color:var(--ink2)"><b style="font-weight:500">${esc(l.action)}</b>${l.detail ? ' · ' + esc(l.detail) : ''}</span><span class="who2"><i class="${l.by.startsWith('Nabd') ? 'n' : ''}"></i>${esc(l.by)}</span></div>`).join('') : '<p class="empty">No events yet. Move the clock forward.</p>'}</div>
    <div class="spacer" style="flex:1"></div>
    <div style="display:flex;gap:8px;align-items:center">${ic('lock', 's', 'color:var(--mute)')}<p class="note">In a real ward entries lock after 1 hour; corrections are added as new lines, never overwritten.</p></div>`;
  const alerted = st.care.filter(c => c.alertAt !== null || c.confirm), conf = st.care.filter(c => c.confirm).length, dis = st.care.filter(c => c.dismiss).length, late = st.care.filter(c => c.escMax >= 2).length, tot = Math.max(1, conf + dis + late);
  $('lg-agree').innerHTML = `<div class="ch"><div><h2>People vs the model</h2><p>This shift · Zone B</p></div></div>
    <div style="display:flex;align-items:baseline;gap:10px"><span class="big" style="font-size:56px">${conf + dis ? Math.round(conf / (conf + dis) * 100) + '%' : '–'}</span><span class="mute small">of decided alerts confirmed</span></div>
    <div class="stack">${[[conf, 'var(--blue)'], [dis, 'var(--blue2)'], [late, 'var(--amber)']].map(([n, c]) => n ? `<i style="flex:${n};background:${c}"></i>` : '').join('') || '<i style="flex:1;background:var(--grey)"></i>'}</div>
    ${[['Confirmed', conf, 'var(--blue)'], ['Dismissed with reason', dis, 'var(--blue2)'], ['Not acknowledged in 30 min', late, 'var(--amber)']].map(([a, n, c]) => `<div style="display:flex;gap:10px;align-items:center;font-size:13px"><i class="dot" style="background:${c}"></i><span style="flex:1">${a}</span><b style="font-weight:500">${n}</b></div>`).join('')}
    <p class="note">${alerted.length} alert${alerted.length === 1 ? '' : 's'} raised this shift.</p>`;
  const R = {}; st.care.forEach(c => { if (c.dismiss) R[c.dismiss.reason] = (R[c.dismiss.reason] || 0) + 1; });
  $('lg-why').innerHTML = `<div class="ch"><div><h2>Reasons to dismiss</h2><p>Fed back into the model review</p></div></div>
    <div>${Object.keys(R).length ? Object.entries(R).sort((a, b) => b[1] - a[1]).map(([r, n]) => `<div class="kv"><span>${esc(r)}</span><b>${n}</b></div>`).join('') : '<p class="empty">No dismissal yet.</p>'}</div>
    <div class="spacer" style="flex:1"></div>
    <button class="btn" id="csv">${ic('dl')}Export for the quality committee (CSV)</button>`;
}

// ---------- Capacity ----------
function drawCap() {
  const noIcu = st.cap.some(g => g.issue === 'No ICU bed' && !g.closed), cultures = st.care.filter(c => c.bundle.cultures !== undefined).length;
  const lacDown = st.cap.some(g => g.issue === 'Lactate analyser down' && !g.closed), bud = +$('budget').value;
  const R = [['ED beds', '18 / 20', 'in use', .9, 'var(--ink)'], ['ICU beds free', noIcu ? '0' : '1', noIcu ? 'requested' : 'on the unit', noIcu ? 0 : .5, noIcu ? 'var(--pink)' : 'var(--green)'],
    ['Doctors on duty', String(bud), `alert budget ${bud}`], ['Nurses', '3', '1 per 6 patients'], ['Blood culture bottles', String(12 - 2 * cultures), `enough for ${6 - cultures} bundles`, (12 - 2 * cultures) / 20, 'var(--green)'], ['Lactate on the analyser', lacDown ? 'No' : 'Yes', lacDown ? 'sent to central lab' : 'results in ~25 min']];
  $('cp-res').innerHTML = `<div class="ch"><div><h2>Resources tonight</h2><p>Zone B · updated by the nurse in charge</p></div><span class="badge b-low">${clock(nowAbs())}</span></div>
    <div>${R.map(([a, b, s, f, c]) => `<div class="kv" style="flex-direction:column;align-items:stretch;gap:8px"><div style="display:flex;align-items:baseline;gap:8px"><span style="flex:1"><span style="display:block;color:var(--ink2)">${a}</span><small class="mute">${s}</small></span><b style="font-size:22px;color:${c === 'var(--pink)' ? 'var(--pink)' : 'inherit'}">${b}</b></div>${f != null ? `<div style="height:6px;border-radius:3px;background:var(--grey)"><i style="display:block;height:6px;border-radius:3px;width:${Math.max(2, f * 100)}%;background:${c}"></i></div>` : ''}</div>`).join('')}</div>
    <p class="note">Static demo values, except ICU beds, doctors and culture bottles, which follow what happens on the board.</p>`;
  $('cp-reg').innerHTML = `<div class="ch"><div><h2>Capacity register</h2><p>When the protocol could not be followed, and why. Evidence for the hospital, not a blame list.</p></div></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><div class="selbox" style="flex:1 1 120px"><select id="gp" aria-label="Patient">${BASE.map((b, i) => `<option value="${i}" ${i === st.sel ? 'selected' : ''}>${who(i)}</option>`).join('')}</select></div>
      <div class="selbox" style="flex:2 1 200px"><select id="gi" aria-label="What was missing">${GAPS.map(g => `<option>${g}</option>`).join('')}</select></div><button class="btn dark sm" id="addgap">${ic('plus', 's', 'stroke:#fff')}Log a gap</button></div>
    <div class="tbl ctbl"><div class="tr th"><span>Time</span><span>Patient</span><span>What was missing</span><span>Status</span></div>
    ${st.cap.length ? st.cap.map((g, k) => `<div class="tr"><span style="font-weight:500">${g.time}</span><b>${BASE[g.i].bed}</b><span style="font-size:13px">${esc(g.issue)}</span><span>${g.closed ? `<span class="badge b-ok">Solved ${g.closed}</span>` : `<button class="badge b-alert-soft" data-close="${k}" title="Mark solved">Still open</button>`}</span></div>`).join('') : '<p class="empty">No gap logged this shift. Doctors log them here, from the confirmation or from the bundle.</p>'}</div>
    <div class="spacer" style="flex:1"></div><p class="note">Exported every month to the head of department.</p>`;
  const C = {}; st.cap.forEach(g => C[g.issue] = (C[g.issue] || 0) + 1); const mx = Math.max(1, ...Object.values(C));
  $('cp-gaps').innerHTML = `<div class="ch"><div><h2>Gaps this shift</h2><p>By type · from the register</p></div></div>
    <div>${Object.keys(C).length ? Object.entries(C).sort((a, b) => b[1] - a[1]).map(([g, n]) => `<div style="padding:8px 0"><div style="display:flex;font-size:13px;margin-bottom:6px"><span style="flex:1">${esc(g)}</span><b style="font-weight:500">${n}</b></div><div class="hatch" style="height:14px;border-radius:5px;width:${n / mx * 100}%"></div></div>`).join('') : '<p class="empty">Nothing logged yet.</p>'}</div>`;
  $('bv').textContent = bud; $('floornote').textContent = `Safety-floor alerts (risk ≥ ${pct(INFO.floor)}) always go out, even over budget. Set with the ED team, not alone.`;
  const n = st.cap.filter(g => !g.closed).length; $('n-cap').textContent = n; $('n-cap').classList.toggle('hide', !n);
}

// ---------- Model results & fairness (from reports/metrics.json) ----------
function drawModel() {
  const e = INFO && INFO.evaluation; if (!e) { $('md-grid').innerHTML = '<div class="card">Run <code>python -m src.evaluate</code> to produce results.</div>'; return; }
  const R = e.rules, nw = R['NEWS2 >= 5'], m = R['Nabd, same alert rate as NEWS2'], hf = R['Nabd, conformal high or floor'], tr = INFO.training || {};
  const bar = (f, nabd) => `<div class="hb"><div class="tr2"><i class="${nabd ? '' : 'hatch grey'}" style="width:${Math.max(2, f * 100)}%;${nabd ? 'background:var(--blue)' : ''}"></i></div>`;
  const M = [['Septic patients warned in time', m.sensitivity_patients, nw.sensitivity_patients, pct, 1, 'higher is better'], ['Median warning before onset', m.median_lead_time_h, nw.median_lead_time_h, x => x + ' h', 24, 'higher is better'],
    ['Patients with a false alarm', m.false_alarm_patients, nw.false_alarm_patients, x => pct(x, 0), 1, 'lower is better'], ['Alerts per 100 patient-hours', m.alerts_per_100_patient_hours, nw.alerts_per_100_patient_hours, x => x.toFixed(1), 6, 'matched on purpose']];
  const rules = [['NEWS2 ≥ 5', 'Current protocol', nw], ['Nabd, matched load', 'Same number of alerts', m], ['Nabd, high or floor', 'Confident "sepsis" + safety floor', hf]];
  const L = e.levels;
  $('md-grid').innerHTML = `<div class="col"><div class="card"><div class="ch"><div><h2>Nabd vs NEWS2</h2><p>Hospital B · ${e.hospital_B_patients.toLocaleString('en')} patients it never saw · ${e.septic_patients.toLocaleString('en')} septic · same alarm load</p></div></div>
      <div class="legend"><span><i class="dot" style="background:var(--blue);border-radius:3px"></i> Nabd</span><span><i class="dot hatch grey" style="border-radius:3px;width:10px;height:10px"></i> NEWS2 ≥ 5</span></div>
      ${M.map(([l, a, b, f, mx, h]) => `<div style="border-top:1px solid var(--line);padding-top:12px;display:flex;flex-direction:column;gap:6px"><div style="display:flex"><span style="flex:1">${l}</span><span class="xs mute">${h}</span></div>
        ${bar(a / mx, true)}<b style="width:44px;text-align:right">${f(a)}</b></div>${bar(b / mx, false)}<span class="mute" style="width:44px;text-align:right">${f(b)}</span></div></div>`).join('')}</div>
    <div class="card grow"><h2 style="font-size:17px;font-weight:500;margin:0">How it was tested</h2>
      ${[['1', 'Hospital A', `train ${(tr.train_patients || 0).toLocaleString('en')} patients · calibrate · check`], ['2', 'ED simulation', 'checks every 2–4 h, 70 % of labs removed'], ['3', 'Hospital B', `held out completely · ${e.hospital_B_checks.toLocaleString('en')} checks`]].map(([n, a, b]) => `<div style="display:flex;gap:12px;align-items:center"><span class="badge ${n === '3' ? 'b-dark' : 'b-low'}" style="${n === '3' ? 'background:var(--blue)' : ''}">${n}</span><div><b style="font-weight:500;display:block">${a}</b><small class="mute">${b}</small></div></div>`).join('')}</div></div>
    <div class="col"><div class="card"><div class="ch"><div><h2>Three ways to raise an alert</h2><p>Same test set. The demo uses the third row.</p></div></div>
      <div class="tbl rtbl"><div class="tr th"><span>Rule</span><span>Warned</span><span>Lead</span><span>False alarm</span><span>PPV</span></div>
      ${rules.map(([a, s, r], k) => `<div class="tr${k === 2 ? ' hl' : ''}"><span><b style="display:block;font-weight:600">${a}</b><small class="mute">${s}</small></span><span style="${k ? '' : 'color:var(--mute)'}">${pct(r.sensitivity_patients, 0)}</span><span style="${k ? '' : 'color:var(--mute)'}">${r.median_lead_time_h} h</span><span style="${k ? '' : 'color:var(--mute)'}">${pct(r.false_alarm_patients, 0)}</span><span style="${k ? '' : 'color:var(--mute)'}">${pct(r.ppv_checks)}</span></div>`).join('')}</div>
      <b style="font-weight:500">The third rule warns fewer patients but cuts false alarms by about two thirds, so each alert is worth acting on.</b></div>
      <div class="card grow"><div class="ch"><div><h2>How well it ranks patients</h2><p>Area under the curve on hospital B</p></div></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">${[['AUROC', e.auroc.Nabd.toFixed(2), `${e.auroc.NEWS2.toFixed(2)} for NEWS2`, '1 = perfect · 0.5 = chance'], ['AUPRC', e.auprc.Nabd.toFixed(3), `${e.auprc.NEWS2.toFixed(3)} for NEWS2 · base rate ${e.auprc.prevalence.toFixed(3)}`, `about ${(e.auprc.Nabd / e.auprc.prevalence).toFixed(0)}× the base rate`]].map(([a, b, c, d]) => `<div class="box"><h4>${a}</h4><div style="font-size:40px;letter-spacing:-.03em">${b}</div><p style="margin:4px 0 2px;font-size:12px;font-weight:500;color:var(--ink3)">${c}</p><p class="note">${d}</p></div>`).join('')}</div>
      <p class="note">Sepsis is rare in the ED (about 1 in ${Math.round(1 / e.auprc.prevalence)} patients), so even a good model has a low precision. That is why the alert budget and the re-check exist.</p></div></div>
    <div class="col"><div class="card"><div class="ch"><div><h2>How sure the model is</h2><p>Share of checks on hospital B</p></div></div>
      <div class="stack" style="height:22px"><i style="flex:${L.low};background:#D9D9D5"></i><i style="flex:${L.high};background:var(--pink)"></i><i style="flex:${L.uncertain};background:var(--amber)"></i></div>
      ${[['Low', L.low, 'No action, routine checks', '#B5B5B0'], ['High', L.high, 'Alert, within the budget', 'var(--pink)'], ['Uncertain', L.uncertain, 'Re-check booked, never silent', 'var(--amber)']].map(([a, v, d, c]) => `<div style="display:flex;gap:10px;align-items:center"><i class="dot" style="background:${c}"></i><div style="flex:1"><b style="font-weight:500;display:block">${a}</b><small class="mute">${d}</small></div><b style="font-weight:500">${pct(v)}</b></div>`).join('')}</div>
      <div class="card grow"><div class="ch"><div><h2>What this does not show</h2></div><span class="badge b-amb">Read first</span></div>
      ${['Trained on US ICU records (PhysioNet 2019), not Algerian ED patients.', 'The ED was simulated: checks every 2–4 h, 70 % of lab results removed.', `The safety floor (${pct(INFO.floor)}) never fired on the demo patients — thresholds must be set with ED clinicians.`, 'No prospective test yet. Not for clinical use.'].map(s => `<div style="display:flex;gap:10px;font-size:13px;color:var(--ink2)"><i class="dot" style="background:var(--ink);width:6px;height:6px;margin-top:7px"></i><span>${s}</span></div>`).join('')}</div></div>`;
}
function drawFair() {
  const e = INFO && INFO.evaluation; if (!e) { $('fr-grid').innerHTML = '<div class="card">No results yet.</div>'; return; }
  const G = Object.entries(e.subgroups), lo = 0.5, hi = 0.85, Y = v => (v - lo) / (hi - lo) * 440;
  const worst = G.slice().sort((a, b) => a[1].Nabd - b[1].Nabd)[0], best = G.slice().sort((a, b) => b[1].Nabd - a[1].Nabd)[0], B = e.budget_replay, none = B.find(b => b.budget === 'none') || B[B.length - 1];
  $('fr-grid').innerHTML = `<div class="card"><div class="ch"><div><h2>Does it work as well for everyone?</h2><p>AUROC by group on hospital B · 0.5 = chance, 1 = perfect</p></div>
      <div class="legend"><span><i class="dot" style="background:var(--blue);border-radius:3px"></i> Nabd</span><span><i class="dot hatch grey" style="border-radius:3px;width:10px;height:10px"></i> NEWS2</span></div></div>
    <div class="fchart">${[0.5, 0.6, 0.7, 0.8].map(v => `<div class="gl" style="bottom:${60 + Y(v)}px"><span>${v.toFixed(1)}</span></div>`).join('')}
      ${G.map(([n, g], k) => { const x = `calc(34px + (100% - 34px) * ${(k + .5) / G.length} - 54px)`, x2 = `calc(34px + (100% - 34px) * ${(k + .5) / G.length} + 4px)`;
        return `<i class="b" style="left:${x};height:${Y(g.Nabd)}px;background:var(--blue)"></i><span class="v" style="left:${x};bottom:${66 + Y(g.Nabd)}px;font-weight:600">${g.Nabd.toFixed(2)}</span>
          <i class="b hatch grey" style="left:${x2};height:${Y(g.NEWS2)}px"></i><span class="v mute" style="left:${x2};bottom:${66 + Y(g.NEWS2)}px">${g.NEWS2.toFixed(2)}</span>
          <span class="n" style="left:${x}">${esc(n)}<small>${g.checks.toLocaleString('en')} checks</small></span>`; }).join('')}</div>
    <div class="callout amb" style="padding:14px 16px"><span><b style="font-size:14px;font-weight:500;display:block;margin-bottom:3px">The gap that matters: ${esc(worst[0].toLowerCase())} (${worst[1].Nabd.toFixed(2)} vs ${best[1].Nabd.toFixed(2)}).</b>In Algerian EDs labs are often late or missing, so this is the common case, not the edge case. Nabd still beats NEWS2 here, but by less.</span></div></div>
    <div class="col"><div class="card"><div class="ch"><div><h2>What the alert budget costs</h2><p>Replay of hospital B patients through simulated wards</p></div></div>
      ${B.map((b, k) => `<div style="border-top:1px solid var(--line);padding-top:12px;display:flex;flex-direction:column;gap:6px"><div style="display:flex;align-items:baseline"><span style="flex:1"><b style="font-weight:500;display:block">${b.budget === 'none' ? 'No budget' : 'Budget ' + b.budget}</b><small class="mute">${b.alerts_per_100_patient_hours.toFixed(1)} alerts / 100 h</small></span><b style="font-size:18px;font-weight:500">${pct(b.sensitivity_patients, 0)}</b></div>
        <div style="height:8px;border-radius:4px;background:var(--grey)"><i style="display:block;height:8px;border-radius:4px;width:${b.sensitivity_patients * 100}%;background:${k ? 'var(--blue2)' : 'var(--blue)'}"></i></div></div>`).join('')}
      <b style="font-weight:500">Capping alerts at 1 per doctor kept ${pct(B[0].sensitivity_patients, 0)} of septic patients warned (vs ${pct(none.sensitivity_patients, 0)}) and removed ${Math.round((1 - B[0].alerts_per_100_patient_hours / none.alerts_per_100_patient_hours) * 100)}% of alerts.</b></div>
    <div class="card grow"><div class="ch"><div><h2>Still to check</h2><p>Before any use in Algeria</p></div><span class="badge b-amb">Open</span></div>
      ${['Sex: recorded in the data but not evaluated yet.', 'Language and region: notes are not used, vital signs only.', 'Calibration on Algerian patients: risk percentages may shift.', 'Who overrides alerts, and for whom — from the decision log.'].map(s => `<label class="check" style="font-size:13px;align-items:flex-start"><input type="checkbox"><span>${s}</span></label>`).join('')}</div></div>`;
}
function drawAbout() {
  const C = [
    ['Real', 'Runs today, with real data or code', 'var(--green)', 'b-ok', [['The model', 'LightGBM trained on PhysioNet 2019, hospital A'], ['The test', `Hospital B, never seen in training: ${INFO && INFO.evaluation ? INFO.evaluation.hospital_B_patients.toLocaleString('en') : '19,851'} patients`], ['Uncertainty', 'Conformal prediction: sepsis, no sepsis, or not sure'], ['Reasons', 'SHAP values for each patient at each check'], ['Monitor photo reading', 'Tesseract OCR on this server, works offline'], ['Every number on Model results and Fairness', 'Read live from reports/metrics.json']]],
    ['Simulated', 'Built to show the workflow, not measured', 'var(--amber)', 'b-amb', [['Patients B1–B5', 'Synthetic vital signs; the model scores them for real'], ['The ED', 'Checks every 2–4 h, 70 % of labs removed, breathing-rate noise'], ['Hospital record (DME)', 'A fake link with fixed answers'], ['Shift clock', '1 second = 1 minute'], ['Resources and staff names', 'Invented for the demo'], ['Decisions and the log', 'Whatever you click during the demo']]],
    ['Not done yet', 'Needed before any clinical use', 'var(--pink)', 'b-alert-soft', [['Algerian data', 'No local patients used for training or testing'], ['Clinical thresholds', 'Alert level and safety floor must be set with ED doctors'], ['Prospective study', 'Silent run on a ward before showing alerts'], ['Regulatory approval', 'Medical-device rules for decision support'], ['Data protection', 'Consent, hosting and access rules (Law 18-07)'], ['Sex subgroup', 'Recorded but not evaluated']]]];
  $('ab-grid').innerHTML = C.map(([t, s, c, b, items], k) => `<div class="card real"><div style="display:flex;align-items:center"><h3>${t}</h3><span class="badge ${b}">${items.length}</span></div><p class="note" style="margin-top:-8px">${s}</p>
    <div>${items.map(([a, d]) => `<div class="rl"><i class="dot" style="background:${c}"></i><div><b>${a}</b><span>${d}</span></div></div>`).join('')}</div>
    <div class="spacer" style="flex:1"></div>${k === 2 ? '<div class="callout pink"><b>Nabd is a student prototype. Not for clinical use.</b></div>' : ''}</div>`).join('');
}

function drawAll() {
  if (!BOARD) return;
  const rows = rowsData(), na = rows.filter(r => r.s === 'alert').length;
  $('n-board').textContent = na; $('n-board').classList.toggle('hide', !na);
  drawOverview(); drawBoard(); drawSched(); drawHandover(); drawLog(); drawCap();
  if (document.activeElement && document.activeElement.id === 'logq') { const q = $('logq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}

// ---------- clock tick ----------
function tick() {
  if (!st || !BOARD) return;
  const t = clock(nowAbs()); $('now').textContent = t;
  document.querySelectorAll('[data-since]').forEach(el => el.textContent = nowAbs() - +el.dataset.since);
  document.querySelectorAll('[data-left]').forEach(el => el.textContent = Math.max(0, 60 - (nowAbs() - +el.dataset.left)));
  let redraw = false;
  st.care.forEach((c, i) => { const e = escLevel(c); if (e > c.escMax) { c.escMax = e; log(i, 'Escalation', ESC[e], 'Nabd · auto'); redraw = true; } });
  if (mins() % 5 === 0 && Date.now() - (tick.last || 0) > 1500) { tick.last = Date.now(); redraw = true; }
  const busy = $('cdlg').open || (document.activeElement && ['SELECT', 'INPUT'].includes(document.activeElement.tagName) && !document.activeElement.closest('#v-nurse'));
  if (redraw && !busy) drawAll();
}
setInterval(tick, 1000);

// ---------- navigation & events ----------
function go(v, anchor) {
  VIEW = v; $('title').textContent = TITLES[v];
  document.querySelectorAll('.view').forEach(x => x.classList.toggle('on', x.id === 'v-' + v));
  document.querySelectorAll('.side .nav').forEach(x => x.classList.toggle('on', x.dataset.view === v && !x.dataset.go));
  if (v === 'model') drawModel(); if (v === 'fair') drawFair(); if (v === 'about') drawAbout();
  if (v === 'nurse' && BOARD) openEntry(st.sel);
  if (anchor && $(anchor)) $(anchor).scrollIntoView({behavior: 'smooth', block: 'center'}); else window.scrollTo({top: 0});
}
function setHour(h) { st.t = Math.max(0, Math.min(HOURS.length - 1, h)); st.hourAt = Date.now(); render(); }
document.addEventListener('click', e => {
  const t = e.target;
  const nv = t.closest('[data-view]'); if (nv) { go(nv.dataset.view, nv.dataset.go); return; }
  const op = t.closest('[data-open]'); if (op) { st.sel = +op.dataset.open; drawAll(); go(op.dataset.to || 'board'); return; }
  const r = t.closest('button.tr[data-i]'); if (r) { st.sel = +r.dataset.i; drawBoard(); return; }
  const fl = t.closest('[data-filter]'); if (fl) { FILTER = fl.dataset.filter; drawBoard(); return; }
  const a = t.closest('[data-act]'); if (a) { act(a.dataset.act); return; }
  const b = t.closest('[data-b]'); if (b) { bundleStep(b.dataset.b); return; }
  const rec = t.closest('[data-rec]'); if (rec) { st.sel = +rec.dataset.rec; openEntry(+rec.dataset.rec); return; }
  const cl = t.closest('[data-close]'); if (cl) { st.cap[+cl.dataset.close].closed = clock(nowAbs()); log(st.cap[+cl.dataset.close].i, 'Gap solved', st.cap[+cl.dataset.close].issue); drawAll(); return; }
  const sb = t.closest('#steps button'); if (sb) { const s = STEPS[+sb.dataset.k]; st.step = +sb.dataset.k; st.sel = s.p; setHour(s.t); go(s.v); return; }
  const tb = t.closest('.tabs button'); if (tb) { document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === tb));
    if (tb.dataset.src === 'dme') importDme(); else if (tb.dataset.src === 'photo') { $('srcmsg').textContent = 'Upload a photo of the bedside monitor, or pick a demo photo on the right.'; $('photocard').scrollIntoView({behavior: 'smooth', block: 'nearest'}); } else { setSrc('', []); $('f-hr').focus(); } return; }
  if (t.closest('#insnext')) { INSIGHT = (INSIGHT + 1) % 3; drawInsight(); return; }
  if (t.closest('#copyho')) { navigator.clipboard.writeText(hoText()).then(() => $('copymsg').textContent = 'Copied.', () => $('copymsg').textContent = 'Copy not allowed here.'); return; }
  if (t.closest('#sign')) { st.signed = clock(nowAbs()); BASE.forEach((_, i) => i === 0 && log(i, 'Handover signed', 'Night → day team')); drawAll(); return; }
  if (t.closest('#addgap')) { addCap(+$('gp').value, $('gi').value); drawAll(); return; }
  if (t.closest('#csv')) { const rows = [['time', 'bed', 'patient', 'nabd_status', 'risk', 'news2', 'action', 'detail', 'by', 'model'], ...st.log.map(l => [l.time, BASE[l.i].bed, BASE[l.i].id, l.status, l.risk != null ? l.risk.toFixed(4) : '', l.news ?? '', l.action, l.detail, l.by, l.ver])];
    const a2 = document.createElement('a'); a2.href = URL.createObjectURL(new Blob([rows.map(r2 => r2.map(x => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], {type: 'text/csv'})); a2.download = 'nabd_decision_log.csv'; a2.click(); return; }
  if (t.closest('#collapse')) { $('app').classList.toggle('mini'); return; }
  if (t.closest('#guidebtn') || t.closest('#ghide')) { const h = $('guide').classList.toggle('hide'); $('guidebtn').setAttribute('aria-pressed', String(!h)); return; }
});
document.addEventListener('change', e => {
  if (e.target.id === 'dr' && e.target.value) dismiss(st.sel, e.target.value);
  if (e.target.id === 'capsel' && e.target.value) { addCap(st.sel, e.target.value); drawAll(); }
  if (e.target.id === 'owners') { st.owners = e.target.checked; drawHandover(); }
});
document.addEventListener('input', e => { if (e.target.id === 'logq') { LOGQ = e.target.value; drawLog(); const q = $('logq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); } });
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('search').focus(); } });
$('search').addEventListener('input', e => { SRCH = e.target.value; if (VIEW !== 'board' && SRCH) go('board'); drawBoard(); });
$('search').addEventListener('keydown', e => { if (e.key === 'Enter') { const r = rowsData().find(x => `${BASE[x.i].bed} ${BASE[x.i].id} ${BASE[x.i].note}`.toLowerCase().includes(SRCH.toLowerCase())); if (r) { st.sel = r.i; drawBoard(); } } });
['f-rr', 'f-hr', 'f-sbp', 'f-t', 'f-s', 'f-lac', 'f-av'].forEach(x => $(x).addEventListener('input', () => { const k = FIELDS.find(f => f[0] === x); if (k) { const w = $('w-' + k[2]); w.classList.remove('photo', 'dme', 'miss'); w.querySelector('.sdot').className = 'sdot'; w.querySelector('.ftag').textContent = ''; } preview(); }));
$('fp').addEventListener('change', () => { st.sel = +$('fp').value; openEntry(st.sel); });
$('prev').addEventListener('click', () => setHour(st.t - 1));
$('next').addEventListener('click', () => setHour(st.t + 1));
$('budget').addEventListener('input', () => { $('bv').textContent = $('budget').value; render(); });
$('reset').addEventListener('click', () => { reset(); FILTER = 'all'; render(); go('overview'); });
let timer = null;
$('play').addEventListener('click', () => {
  if (timer) { clearInterval(timer); timer = null; $('play').textContent = '▶'; $('play').classList.remove('on'); return; }
  if (st.t === HOURS.length - 1) setHour(0); $('play').textContent = '❚❚'; $('play').classList.add('on');
  timer = setInterval(() => { if (st.t >= HOURS.length - 1) { clearInterval(timer); timer = null; $('play').textContent = '▶'; $('play').classList.remove('on'); return; } setHour(st.t + 1); }, 6000);
});

(async () => {
  try {
    const sc = await (await fetch('/web/scenarios.json')).json(); HOURS = sc.hours; BASE = sc.patients;
    $('fp').innerHTML = BASE.map((p, i) => `<option value="${i}">${p.bed} · ${p.sex}, ${p.age} · ${esc(p.id)}${p.dme ? '' : ' · not in DME'}</option>`).join('');
    $('sample').innerHTML = '<option value="">Demo photo…</option>' + BASE.flatMap(p => [3, 5].filter(h => p.v[h]).map(h => `<option value="monitor_${p.bed}_${HOURS[h].replace(':', '')}.png">${p.bed} monitor at ${HOURS[h]}</option>`)).join('');
    INFO = await api('/api/info');
    reset(); await render();
  } catch (e) { showErr(e); }
})();
}
