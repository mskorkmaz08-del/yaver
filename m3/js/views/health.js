// Health (Yaver M III): the tracker each person sets up for their own goals (js/health.js).
// Today: every tracked metric with a one-tap way to log it. Below: what the plan changed
// this week and why, suggestions waiting for a yes, readings worth a doctor's look, the
// patterns in the person's own data and a 14-day chart per metric.
// health/setup is the three-step builder: goals, what to track, how it adapts.
// Food (diet), Body and CVT sit beside it as tabs, so the whole of health is one section.
import * as db from '../db.js';
import * as H from '../health.js';
import * as CV from '../cvt.js';
import { html, raw, toast, haptic, sheet, fmtDay, today, confirmSheet } from '../util.js';
import { icon } from '../icons.js';
import { columns } from '../ui.js';
import { openAssistant } from '../ai/assistant.js';
import { weighForm } from './body.js';

// ---------- The tabs shared by Health, Food, Body and CVT ----------
export const HEALTH_TABS = [['health', 'Today'], ['diet', 'Food'], ['body', 'Body'], ['cvt', 'CVT']];
export function healthTabs(activeTab) {
  return html`<nav class="htabs seg" aria-label="Health sections">${raw(HEALTH_TABS.map(([k, l]) => html`<button data-htab="${k}" class="${raw(k === activeTab ? 'on' : '')}" ${raw(k === activeTab ? 'aria-current="page"' : '')}>${l}</button>`).join(''))}</nav>`;
}
export function wireHealthTabs(root, go) {
  root.querySelectorAll('[data-htab]').forEach(b => (b.onclick = () => { if (!b.classList.contains('on')) { haptic(); go(b.dataset.htab); } }));
}

let chart = '';
let draft = null, step = 0, editing = false, seed = null;
export function cleanup() { draft = null; }

const n0 = v => Number(v).toLocaleString('en', { maximumFractionDigits: 2 });

export function render(root, go, arg) {
  if (arg === 'setup' || arg === 'new') return setupView(root, go, arg);
  draft = null;
  const h = H.get();
  if (!h) return intro(root, go);
  // A new week: review the last one (applies or suggests target changes).
  H.adaptWeek().then(r => { if (r?.applied?.length) toast(`Health plan adapted: ${r.applied.map(c => `${c.name} ${n0(c.from)} → ${n0(c.to)}`).join(', ')}`, 5000); }).catch(() => {});
  CV.refresh().catch(() => {});
  const list = H.todayList(h);
  const s = H.summary(h);
  const pend = H.pending(h);
  const flags = H.flags(h);
  const pats = H.patterns(h);
  const last = h.history.at(-1);
  const targets = list.filter(m => m.target != null && m.kind !== 'diet' && m.kind !== 'weight');
  const wp = H.weightPlan(h);
  if (!chart || !list.some(m => m.id === chart)) chart = list.find(m => !['meds'].includes(m.kind))?.id || '';

  root.innerHTML = html`
    <header class="page-head">
      <div><p class="path">Yaver <b>·</b> health</p><h1><span class="num">${s.logged}</span> of ${s.total} logged</h1></div>
      <div class="head-btns"><button class="icon-btn" data-edit aria-label="Change health plan">${raw(icon('sliders'))}</button></div>
    </header>
    ${raw(healthTabs('health'))}

    <section class="card hm-card">
      <div class="card-head"><p class="label">log today</p><span class="small muted">${s.done} on target</span></div>
      <div class="hm-list">${raw(list.map(row).join(''))}</div>
    </section>

    ${raw(pend.length ? html`<section class="card hm-pending">
      <div class="card-head"><p class="label">${h.adapt ? 'suggested' : 'suggested this week'}</p></div>
      ${raw(pend.map(c => html`<div class="hm-sug"><p class="small"><b>${c.name}</b> ${raw(c.kind === 'off' ? html`was ${c.why}. Stop tracking it?` : html`<span class="mono">${n0(c.from)} → ${n0(c.to)} ${c.unit}</span>: ${c.why}.`)}</p>
        <div class="btn-row"><button class="btn primary small" data-yes="${c.id}">${c.kind === 'off' ? 'Stop tracking' : 'Apply'}</button><button class="btn ghost small" data-no="${c.id}">Not now</button></div></div>`).join(''))}
    </section>` : '')}

    ${raw(flags.length ? html`<section class="card hm-flags">
      <div class="card-head"><p class="label">worth a doctor's look</p></div>
      ${raw(flags.map(f => html`<p class="small hm-flag l${f.level}">${f.text}</p>`).join(''))}
      <p class="small muted">Yaver doesn't diagnose; these only say when readings are outside the usual ranges.</p>
    </section>` : '')}

    <section class="card hm-plan">
      <div class="card-head"><p class="label">your plan ${h.adapt ? '· adapts weekly' : ''}</p><button class="link-btn" data-edit>Change</button></div>
      ${raw(h.goals.length ? html`<div class="summary-subjects">${raw(h.goals.map(g => html`<span class="chip-tag">${H.GOALS.find(x => x.id === g).name}</span>`).join(''))}</div>` : '')}
      ${raw(wp?.kg ? html`<p class="small">Weight <b class="mono">${wp.kg}</b> → <b class="mono">${wp.goal} kg</b>${raw(wp.mode === 'keep' ? ' · keeping steady' : html` · about ${wp.rate} kg a week, ${wp.weeks} week${wp.weeks === 1 ? '' : 's'}`)}${raw(wp.trend ? html` · trend <b class="mono">${wp.trend.perWeek > 0 ? '+' : ''}${wp.trend.perWeek} kg/wk</b>` : '')}</p>` : '')}
      ${raw(targets.length ? html`<ul class="hm-targets">${raw(targets.map(m => {
        const wk = H.series(m, 7);
        return html`<li><span>${m.name}</span><b class="mono">${n0(m.target)}${m.goal != null && m.goal !== m.target ? html` <small class="muted">→ ${n0(m.goal)}</small>` : ''} <small>${m.unit}</small></b><span class="hm-dots" aria-label="Last 7 days">${raw(wk.map(d => `<i class="${d.v == null ? '' : d.met ? 'on' : 'off'}"></i>`).join(''))}</span></li>`;
      }).join(''))}</ul>` : '')}
      ${raw(last?.changes.length ? html`<p class="small muted">Week of ${fmtDay(last.week)}: ${last.changes.filter(c => c.kind === 'target').map(c => `${c.name} ${n0(c.from)} → ${n0(c.to)} (${c.why})${(last.applied || []).includes(c.id) ? '' : ', suggested'}`).join('; ') || 'nothing to change'}.</p>`
        : html`<p class="small muted">Each Monday the plan looks at last week: a target met on most logged days moves a step toward your goal, one rarely met steps back, and calories follow your weight trend.</p>`)}
    </section>

    ${raw(pats.length ? html`<section class="card hm-patterns">
      <div class="card-head"><p class="label">your patterns · last 4 weeks</p></div>
      ${raw(pats.map(p => html`<p class="small">${raw(icon(p.helps ? 'check' : 'wave'))} ${p.text}.</p>`).join(''))}
    </section>` : '')}

    ${raw(chart ? trendCard(h, list) : '')}

    <div class="btn-row">
      <button class="btn ghost" data-ai>${raw(icon('sparkle'))} Review my week with Yaver</button>
    </div>
    <p class="small muted body-note">Estimates and your own logs, not a medical measurement or advice.</p>`;

  wireHealthTabs(root, go);
  root.querySelectorAll('[data-edit]').forEach(b => (b.onclick = () => go('health/setup')));
  root.querySelectorAll('[data-yes]').forEach(b => (b.onclick = async () => { await H.decide(b.dataset.yes, true); haptic(); toast('Plan updated'); }));
  root.querySelectorAll('[data-no]').forEach(b => (b.onclick = async () => { await H.decide(b.dataset.no, false); }));
  root.querySelectorAll('[data-chart]').forEach(b => (b.onclick = () => { chart = b.dataset.chart; render(root, go, arg); }));
  root.querySelector('[data-ai]').onclick = () => openAssistant('Review my health week (get_health, and diet_history or get_cvt if I track those). What went well, what to focus on next week, and one small change that would help most. Keep it short and say what is an estimate.');
  bindRows(root, go);
}

// One metric: icon, name, today's value against the target, and the quickest way to log it.
function row(m) {
  const v = m.v;
  const right = (() => {
    switch (m.kind) {
      case 'counter': return html`<span class="hm-step"><button class="icon-btn" data-dec="${m.id}" aria-label="One less">−</button><b class="mono">${v ?? 0}</b><button class="icon-btn" data-inc="${m.id}" aria-label="One more">${raw(icon('plus'))}</button></span>`;
      case 'scale': return html`<span class="hm-scale" role="radiogroup" aria-label="${m.name}">${raw([1, 2, 3, 4, 5].map(n => html`<button role="radio" aria-checked="${v === n ? 'true' : 'false'}" aria-label="${n}: ${m.labels[n - 1]}" class="${raw(v === n ? 'on' : '')}" data-scale="${m.id}" data-n="${n}">${n}</button>`).join(''))}</span>`;
      case 'meds': {
        const h = H.get();
        return h.meds.length ? html`<span class="hm-doses">${raw(h.meds.flatMap(x => x.times.map(t => html`<button class="chip ${raw(H.doseTaken(x.id, t) ? 'on' : '')}" data-dose="${x.id}" data-t="${t}" aria-pressed="${H.doseTaken(x.id, t) ? 'true' : 'false'}">${x.name} ${t}</button>`)).join(''))}</span>` : html`<button class="link-btn" data-edit>Add medicines</button>`;
      }
      case 'diet': return html`<button class="hm-val" data-food>${v == null ? '—' : n0(v)}<small> / ${n0(m.target)} ${m.unit}</small></button>`;
      case 'weight': return html`<button class="hm-val" data-weigh>${raw(v == null ? 'Log' : html`${v}<small> kg</small>`)}</button>`;
      case 'bp': return html`<button class="hm-val" data-log="${m.id}">${v ? `${v[0]}/${v[1]}` : 'Log'}${raw(v ? '<small> mmHg</small>' : '')}</button>`;
      default: return html`<button class="hm-val" data-log="${m.id}">${v == null ? 'Log' : n0(v)}${raw(v != null && m.unit ? html`<small> ${m.unit}</small>` : '')}${raw(m.target != null ? html`<small> / ${n0(m.target)}</small>` : '')}</button>`;
    }
  })();
  const wp = m.kind === 'weight' ? H.weightPlan() : null;
  const sub = wp ? (v == null && wp.kg ? `last ${wp.kg} kg · goal ${wp.goal}` : `goal ${wp.goal ?? '—'} kg`) : m.kind === 'scale' ? (v ? m.labels[v - 1] : m.dir === 'down' ? '1 calm · 5 very high' : '1 low · 5 great') : m.id === 'active' && v && !db.get('health', `${today()}|active`) ? 'from CVT' : m.kind === 'counter' ? `target ${n0(m.target)}${m.goal != null && m.goal !== m.target ? ` → ${n0(m.goal)}` : ''} ${m.unit}` : m.target != null && m.goal != null && m.goal !== m.target ? `goal ${n0(m.goal)}` : '';
  return html`<div class="hm ${raw(m.met ? 'met' : m.logged ? 'logged' : '')}" data-m="${m.id}">
    <span class="hm-ic">${raw(icon(m.icon || 'target'))}</span>
    <span class="hm-name"><b>${m.name}</b>${raw(sub ? html`<small>${sub}</small>` : '')}</span>
    ${raw(right)}
  </div>`;
}

function bindRows(root, go) {
  root.querySelectorAll('[data-inc], [data-dec]').forEach(b => (b.onclick = async () => {
    const id = b.dataset.inc || b.dataset.dec;
    const cur = H.valueOn(id) || 0;
    await H.log(id, Math.max(0, cur + (b.dataset.inc ? 1 : -1)));
    haptic();
  }));
  root.querySelectorAll('[data-scale]').forEach(b => (b.onclick = async () => {
    const id = b.dataset.scale, n = Number(b.dataset.n);
    await H.log(id, H.valueOn(id) === n ? null : n);
    haptic();
  }));
  root.querySelectorAll('[data-dose]').forEach(b => (b.onclick = async () => { await H.toggleDose(b.dataset.dose, b.dataset.t); haptic(); }));
  root.querySelectorAll('[data-food]').forEach(b => (b.onclick = () => go('diet')));
  root.querySelectorAll('[data-weigh]').forEach(b => (b.onclick = () => weighForm()));
  root.querySelectorAll('[data-log]').forEach(b => (b.onclick = () => logForm(b.dataset.log)));
}

export async function logForm(id, date = today()) {
  const m = H.metricOf(id);
  const cur = H.valueOn(m, date);
  const fields = m.kind === 'bp'
    ? [{ name: 'value', label: 'Upper (systolic)', type: 'number', value: cur?.[0] ?? '', placeholder: '120', required: true }, { name: 'value2', label: 'Lower (diastolic)', type: 'number', value: cur?.[1] ?? '', placeholder: '80', required: true }]
    : [{ name: 'value', label: `${m.name}${m.unit ? ` (${m.unit})` : ''}`, type: 'number', step: String(m.inc || 'any'), value: cur ?? '', placeholder: m.quick ? String(m.quick[Math.floor(m.quick.length / 2)]) : m.target != null ? String(m.target) : '', required: true }];
  fields.push({ name: 'date', label: 'Day', type: 'date', value: date });
  const v = await sheet({
    title: m.name,
    body: m.id === 'sleep' ? '<p class="small muted">Last night, in hours. Log it in the morning.</p>' : m.id === 'glucose' ? '<p class="small muted">mmol/L. A number over 35 is read as mg/dL and converted.</p>' : m.id === 'hr' ? '<p class="small muted">Beats a minute, best taken in bed after waking.</p>' : '',
    fields, danger: cur != null ? 'Clear' : null,
  });
  if (!v) return;
  try {
    if (v.__danger) { await H.log(id, null, { date }); toast(`${m.name} cleared`); return; }
    await H.log(id, v.value, { date: v.date || date, value2: v.value2 });
    haptic(); toast(`${m.name} logged`);
  } catch (e) { toast(e.message, 3500); }
}

function trendCard(h, list) {
  const m = list.find(x => x.id === chart);
  const days = H.series(m, 14);
  const val = d => (d.v == null ? 0 : m.kind === 'bp' ? d.v[0] : m.kind === 'meds' ? Math.round(d.v * 100) : d.v);
  return html`<section class="card hm-trend">
    <div class="card-head"><p class="label">last 14 days</p></div>
    <div class="chips">${raw(list.filter(x => x.kind !== 'meds' || h.meds.length).map(x => html`<button class="chip ${raw(x.id === chart ? 'on' : '')}" data-chart="${x.id}">${x.name}</button>`).join(''))}</div>
    ${raw(columns(days.map(d => ({ label: String(Number(d.date.slice(8))), value: val(d), highlight: d.met })), { fmt: v => (m.kind === 'meds' ? `${v}%` : n0(v)) }))}
    <p class="small muted">${m.kind === 'bp' ? 'Upper number shown. ' : ''}${m.target != null ? `Highlighted: on target (${n0(m.target)} ${m.unit}).` : m.kind === 'scale' ? 'Highlighted: a good day.' : ''}</p>
  </section>`;
}

// ---------- No plan yet ----------
function intro(root, go) {
  root.innerHTML = html`
    <header class="page-head"><div><p class="path">Yaver <b>·</b> health</p><h1>Your health</h1></div></header>
    ${raw(healthTabs('health'))}
    <section class="card">
      <p>Track what matters for <b>your</b> health, nothing else. Pick one or more goals: Yaver switches on the right things to log, sets starting targets, and adjusts them every week from what you actually do.</p>
    </section>
    <div class="preset-grid hm-goals">${raw(H.GOALS.map(g => html`<button class="preset" data-goal="${g.id}"><span class="preset-ic">${raw(icon(g.icon))}</span><b>${g.name}</b><small>${g.note}</small></button>`).join(''))}</div>
    <p class="small muted">Food logging, Body and CVT (the camera trainer) work without a plan too: use the tabs above.</p>`;
  wireHealthTabs(root, go);
  root.querySelectorAll('[data-goal]').forEach(b => (b.onclick = () => { seed = H.fromGoals([b.dataset.goal]); go('health/new'); }));
}

// ---------- The builder: goals, what to track, how it adapts ----------
const STEPS = ['Goals', 'Track', 'Adapt'];
const seg = (name, opts, val) => `<div class="seg" role="radiogroup">${opts.map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}" ${String(v) === String(val) ? 'checked' : ''}><span>${label}</span></label>`).join('')}</div>`;

function setupView(root, go, arg) {
  if (!draft && seed) { draft = seed; seed = null; step = 1; editing = false; }
  if (!draft) {
    const cur = H.get();
    editing = !!cur && arg !== 'new';
    draft = structuredClone(cur || H.normalize({}));
    step = editing ? 1 : 0;
  }
  const body = [goalsStep, trackStep, adaptStep][step]();
  root.innerHTML = html`
    <header class="page-head wiz-head">
      <div><p class="path">Health <b>·</b> ${editing ? 'change plan' : 'new plan'}</p><h1>${['What are your health goals?', 'What do you want to track?', 'How should it adapt?'][step]}</h1></div>
      <button class="icon-btn" data-close aria-label="Close">${raw(icon('close'))}</button>
    </header>
    <ol class="wiz-steps" aria-label="Steps">${raw(STEPS.map((s, i) => `<li class="${i === step ? 'on' : i < step ? 'done' : ''}"><button data-jump="${i}"><i>${i < step ? '✓' : i + 1}</i><span>${s}</span></button></li>`).join(''))}</ol>
    ${raw(body)}
    <div class="wiz-bar">
      ${raw(step ? html`<button class="btn ghost" data-prev>${raw(icon('chevronLeft'))} Back</button>` : '<span></span>')}
      ${raw(step < 2 ? html`<button class="btn primary" data-next>Next ${raw(icon('chevronRight'))}</button>` : html`<button class="btn primary" data-save>${raw(icon('check'))} ${editing ? 'Save changes' : 'Start tracking'}</button>`)}
    </div>`;
  const keep = () => collect(root);
  root.querySelector('[data-close]').onclick = () => { draft = null; go('health'); };
  root.querySelectorAll('[data-jump]').forEach(b => (b.onclick = () => { keep(); step = Number(b.dataset.jump); setupView(root, go, arg); }));
  root.querySelector('[data-prev]')?.addEventListener('click', () => { keep(); step--; setupView(root, go, arg); scrollTo(0, 0); });
  root.querySelector('[data-next]')?.addEventListener('click', () => { keep(); if (!valid()) return; step++; haptic(); setupView(root, go, arg); scrollTo(0, 0); });
  root.querySelector('[data-save]')?.addEventListener('click', async () => {
    keep();
    if (!valid()) return;
    if (!editing) { draft.startedAt = today(); draft.week = H.week0(); }
    await H.save(draft);
    haptic('success');
    toast(editing ? 'Health plan updated' : 'Your health plan is ready', 2600);
    draft = null;
    go('health');
  });
  root.querySelectorAll('[data-goal]').forEach(b => (b.onclick = () => {
    keep();
    const id = b.dataset.goal, on = draft.goals.includes(id);
    const goals = on ? draft.goals.filter(g => g !== id) : [...draft.goals, id];
    // Switching a goal on turns its metrics on; switching one off leaves the choices alone.
    draft = on ? { ...draft, goals } : H.fromGoals(goals, draft);
    haptic();
    setupView(root, go, arg);
  }));
  root.querySelector('[data-remove]')?.addEventListener('click', async () => {
    if (!(await confirmSheet('Stop health tracking?', 'The plan and its targets go. Everything you logged stays, and comes back if you set up a plan again.', 'Stop'))) return;
    await db.setSetting('health', null);
    draft = null;
    go('health');
  });
  root.querySelectorAll('[data-mon]').forEach(x => (x.onchange = () => { keep(); x.closest('.hm-set').classList.toggle('off', !x.checked); }));
}

function valid() {
  if (step >= 1 && !H.active(H.normalize(draft)).length) { toast('Pick a goal, or switch on at least one thing to track.', 3000); return false; }
  return true;
}

function goalsStep() {
  return html`
    <p class="lead">Pick as many as you like. Each one switches on the things worth tracking for it; you choose the details next.</p>
    <div class="preset-grid hm-goals" role="list">${raw(H.GOALS.map(g => html`<button class="preset ${raw(draft.goals.includes(g.id) ? 'on' : '')}" data-goal="${g.id}" role="listitem" aria-pressed="${raw(String(draft.goals.includes(g.id)))}"><span class="preset-ic">${raw(icon(g.icon))}</span><b>${g.name}</b><small>${g.note}</small></button>`).join(''))}</div>`;
}

function trackStep() {
  const box = (id, m) => {
    const c = draft.metrics[id];
    const ramp = m.step != null || id === 'calories' || id === 'protein';
    return html`<section class="card hm-set ${raw(c.on ? '' : 'off')}">
      <label class="field check"><span><b>${raw(icon(m.icon))} ${m.name}</b>${raw(m.unit ? html`<small>${m.unit}</small>` : '')}</span><input type="checkbox" data-mon name="on-${id}" ${raw(c.on ? 'checked' : '')}></label>
      ${raw(id === 'weight' ? html`<div class="field-row"><label class="field"><span>Goal weight (kg)</span><input type="number" step="0.1" name="weightGoal" value="${draft.weightGoal ?? ''}" placeholder="${db.all('weighins').at(-1)?.kg ?? '70'}"></label></div>
        <div class="seg-row"><span class="seg-k">Pace</span>${raw(seg('rate', [[0.25, '0.25 kg/wk'], [0.5, '0.5'], [0.75, '0.75']], draft.rate))}</div>` : '')}
      ${raw(ramp && id !== 'weight' ? html`<div class="field-row"><label class="field"><span>${m.step != null ? 'Start at' : 'Daily target'}</span><input type="number" step="any" name="target-${id}" value="${c.target ?? ''}"></label>${raw(m.step != null ? html`<label class="field"><span>Your goal</span><input type="number" step="any" name="goal-${id}" value="${c.goal ?? ''}"></label>` : '')}</div>` : '')}
      ${raw(id === 'meds' ? html`<label class="field"><span>One per line: name | dose | times</span><textarea name="meds" rows="3" placeholder="Metformin | 500 mg | 08:00 20:00&#10;Vitamin D | 1000 IU | 09:00">${draft.meds.map(x => `${x.name} | ${x.dose} | ${x.times.join(' ')}`).join('\n')}</textarea></label>` : '')}
    </section>`;
  };
  return html`
    <p class="lead">Switched on for your goals; change anything. Where there is a start and a goal, the target starts easy and moves toward the goal as you hit it.</p>
    <div class="hm-sets">${raw(H.ORDER.map(id => box(id, H.METRICS[id])).join(''))}</div>
    <section class="card">
      <label class="field"><span>Your own things to track · one per line: name | unit | target | goal | up or down</span><textarea name="custom" rows="3" placeholder="Coffee | cups | 3 | 1 | down&#10;Reading | pages | 10 | 30 | up">${draft.custom.map(c => [c.name, c.unit, c.target ?? '', c.goal ?? '', c.dir].join(' | ')).join('\n')}</textarea></label>
      <p class="small muted">Calories and protein are counted from the meals you log in Food; water, weight and the rest are one tap on the Today screen.</p>
    </section>`;
}

function adaptStep() {
  const n = H.normalize(draft);
  const act = H.active(n);
  return html`
    <section class="card">
      <label class="field check"><span><b>Adapt my targets every week</b><small>A target met on most logged days moves a step toward your goal; one you rarely meet steps back so it stays reachable; calories follow your real weight trend. Off: the same changes are suggested for you to accept.</small></span><input type="checkbox" name="adapt" ${raw(n.adapt ? 'checked' : '')}></label>
    </section>
    <section class="card summary-card">
      <p class="label">Your health plan</p>
      <div class="summary-subjects">${raw(n.goals.map(g => html`<span class="chip-tag">${H.GOALS.find(x => x.id === g).name}</span>`).join('') || '<span class="small muted">No goals picked: just tracking.</span>')}</div>
      <p class="small">Tracking ${act.map(m => m.name.toLowerCase()).join(', ') || 'nothing yet'}.</p>
      ${raw(n.meds.length ? html`<p class="small muted">${n.meds.length} medicine${n.meds.length === 1 ? '' : 's'}, ${n.meds.reduce((a, x) => a + x.times.length, 0)} doses a day.</p>` : '')}
    </section>
    ${raw(editing ? html`<button class="btn danger" data-remove>${raw(icon('trash'))} Stop health tracking</button>` : '')}`;
}

function collect(root) {
  const val = n => root.querySelector(`[name="${n}"]`);
  if (step === 1) {
    for (const id of H.ORDER) {
      const c = draft.metrics[id];
      if (val(`on-${id}`)) c.on = val(`on-${id}`).checked;
      if (val(`target-${id}`)) c.target = val(`target-${id}`).value === '' ? null : Number(val(`target-${id}`).value);
      if (val(`goal-${id}`)) c.goal = val(`goal-${id}`).value === '' ? null : Number(val(`goal-${id}`).value);
    }
    if (val('weightGoal')) draft.weightGoal = val('weightGoal').value === '' ? null : Number(val('weightGoal').value);
    const r = root.querySelector('[name="rate"]:checked'); if (r) draft.rate = Number(r.value);
    if (val('meds')) draft.meds = val('meds').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const [name, dose = '', times = ''] = l.split('|').map(x => x.trim());
      const old = draft.meds.find(x => x.name.toLowerCase() === name.toLowerCase());
      return { id: old?.id, name, dose, times: times.split(/[\s,]+/).map(t => t.replace(/^(\d):/, '0$1:')).filter(t => /^\d\d:\d\d$/.test(t)) };
    });
    if (val('custom')) draft.custom = val('custom').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const [name, unit = '', target = '', goal = '', dir = 'up'] = l.split('|').map(x => x.trim());
      const old = draft.custom.find(x => x.name.toLowerCase() === name.toLowerCase());
      const t = target === '' ? null : Number(target), g = goal === '' ? null : Number(goal);
      return { id: old?.id, name, unit, target: t, goal: g, dir: /down|less|lower/i.test(dir) ? 'down' : 'up', step: t != null && g != null ? Math.max(Math.abs(g - t) / 6, 0.1) : null, on: true };
    });
    if (draft.meds.length && !draft.metrics.meds.on) draft.metrics.meds.on = true;
    draft = H.normalize(draft);
  }
  if (step === 2 && val('adapt')) draft.adapt = val('adapt').checked;
}
