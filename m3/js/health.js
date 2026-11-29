// The health tracker (Yaver M III). Each person picks their own goals (lose weight, sleep
// better, less stress, heart health, medicines and vitals…) and what to track; the tracker
// is built from that choice, the way the study program is built from subjects.
//
// It adapts once a week, like the study program:
// - A target with room to grow (steps, water, sleep, active minutes…) moves one step
//   toward the person's goal after a week where it was met on most logged days, and one
//   step back after a week where it was rarely met: small wins, never a wall.
// - Weight: the trend of the weigh-ins (a straight line through the last three weeks) is
//   compared with the planned rate; too slow or too fast moves the daily calories by 150.
// - A metric that was not logged for two weeks is offered for removal (it adapts to what
//   the person actually uses).
// - Patterns: sleep, steps or activity against the next day's mood, energy and stress.
// - Vitals outside the usual ranges are flagged with "talk to a doctor", never diagnosed.
// With "adapt" off the same changes are only suggested, each with an Apply button.
//
// The plan is one synced setting ('health'); daily values live in the synced 'health'
// store as { id: 'YYYY-MM-DD|metric', date, metric, value, value2? }. Water stays in
// M1's per-device counters (D.waterOn), weight in the weighins store and calories and
// protein are read from the logged meals, so Food and Body feed the tracker directly.
import * as db from './db.js';
import * as D from './data.js';
import * as B from './body.js';
import * as CV from './cvt.js';
import { today, addDays, parseDay } from './util.js';

// ---------- What can be tracked ----------
// kind: number (one value a day), counter (+/-), scale (1-5), bp (two numbers), meds,
// weight (weighins store), diet (from meals). dir: up = more is better, down = less is
// better, range = stay inside. step: how far one adaptation moves the target.
export const METRICS = {
  weight: { name: 'Weight', unit: 'kg', icon: 'body', kind: 'weight', dir: 'goal' },
  calories: { name: 'Calories', unit: 'kcal', icon: 'flame', kind: 'diet', dir: 'near', def: 2000 },
  protein: { name: 'Protein', unit: 'g', icon: 'leaf', kind: 'diet', dir: 'up', def: 100 },
  water: { name: 'Water', unit: 'glasses', icon: 'droplet', kind: 'counter', dir: 'up', def: 6, goal: 8, step: 1, min: 3, max: 14 },
  sleep: { name: 'Sleep', unit: 'h', icon: 'moon', kind: 'number', dir: 'up', def: 7, goal: 8, step: 0.25, min: 5, max: 9.5, inc: 0.25, quick: [6, 6.5, 7, 7.5, 8, 8.5] },
  steps: { name: 'Steps', unit: 'steps', icon: 'route', kind: 'number', dir: 'up', def: 6000, goal: 10000, step: 1000, min: 2000, max: 20000, inc: 100, quick: [3000, 5000, 7500, 10000, 12000] },
  active: { name: 'Active minutes', unit: 'min', icon: 'bolt', kind: 'number', dir: 'up', def: 20, goal: 30, step: 5, min: 10, max: 120, inc: 5, quick: [10, 20, 30, 45, 60] },
  mood: { name: 'Mood', unit: '', icon: 'sun', kind: 'scale', dir: 'up', labels: ['Awful', 'Low', 'OK', 'Good', 'Great'] },
  energy: { name: 'Energy', unit: '', icon: 'bolt', kind: 'scale', dir: 'up', labels: ['Drained', 'Tired', 'OK', 'Good', 'Full'] },
  stress: { name: 'Stress', unit: '', icon: 'wave', kind: 'scale', dir: 'down', labels: ['Calm', 'Mild', 'Some', 'High', 'Very high'] },
  bp: { name: 'Blood pressure', unit: 'mmHg', icon: 'heart', kind: 'bp', dir: 'range' },
  hr: { name: 'Resting heart rate', unit: 'bpm', icon: 'heart', kind: 'number', dir: 'down', inc: 1, quick: [55, 60, 65, 70, 75, 80] },
  glucose: { name: 'Blood sugar', unit: 'mmol/L', icon: 'droplet', kind: 'number', dir: 'range', inc: 0.1 },
  meds: { name: 'Medicines', unit: '', icon: 'check', kind: 'meds', dir: 'up' },
};
export const ORDER = ['weight', 'calories', 'protein', 'water', 'sleep', 'steps', 'active', 'mood', 'energy', 'stress', 'bp', 'hr', 'glucose', 'meds'];

// ---------- Goals: each one switches on the metrics that matter for it ----------
export const GOALS = [
  { id: 'lose', name: 'Lose weight', icon: 'flame', metrics: ['weight', 'calories', 'protein', 'water', 'steps', 'sleep'], note: 'A steady loss of about half a kilo a week, calories that adjust to your real trend, protein to keep muscle.' },
  { id: 'muscle', name: 'Build muscle or gain weight', icon: 'trophy', metrics: ['weight', 'calories', 'protein', 'active', 'sleep'], note: 'A small surplus, plenty of protein, training logged by CVT or by hand.' },
  { id: 'eat', name: 'Eat better', icon: 'leaf', metrics: ['calories', 'protein', 'water'], note: 'Food photos or a typed line, with nutrients and what is running low.' },
  { id: 'sleep', name: 'Sleep better', icon: 'moon', metrics: ['sleep', 'energy', 'mood'], note: 'Hours a night creeping up toward your goal, and how sleep changes your days.' },
  { id: 'mood', name: 'More energy, better mood', icon: 'sun', metrics: ['sleep', 'mood', 'energy', 'water', 'steps'], note: 'A daily check-in and what moves it: sleep, steps, water.' },
  { id: 'stress', name: 'Less stress', icon: 'wave', metrics: ['stress', 'sleep', 'mood', 'active'], note: 'Stress against sleep and movement, so you see what helps you.' },
  { id: 'heart', name: 'Heart health', icon: 'heart', metrics: ['bp', 'hr', 'steps', 'weight'], note: 'Blood pressure and resting pulse with the usual ranges, and daily steps.' },
  { id: 'condition', name: 'Medicines and vitals', icon: 'check', metrics: ['meds', 'bp', 'glucose'], note: 'Doses ticked off on time, readings to show your doctor.' },
  { id: 'fit', name: 'Get fitter', icon: 'bolt', metrics: ['steps', 'active', 'hr', 'sleep'], note: 'More movement each week; a falling resting pulse shows the fitness coming.' },
  { id: 'athletic', name: 'Athletic body', icon: 'body', metrics: ['weight', 'calories', 'protein', 'active', 'sleep'], note: 'Strong, fast and flexible: the Body plan with a muscle map and CVT training.' },
];

const r1 = n => Math.round(n * 10) / 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mondayOf = (key = today()) => addDays(key, -((parseDay(key).getDay() + 6) % 7));
export const week0 = mondayOf;

// ---------- The plan ----------
export function get() {
  const h = db.setting('health', null);
  return h && h.v ? normalize(h) : null;
}
export const exists = () => !!get();

/** Fill in defaults. metrics: { id: { on, target, goal } }, custom: [{ id, name, unit, dir, target, goal, step }]. */
export function normalize(h = {}) {
  const metrics = {};
  for (const id of ORDER) {
    const m = METRICS[id], cur = h.metrics?.[id] || {};
    metrics[id] = { on: !!cur.on, target: num(cur.target, m.def ?? null), goal: num(cur.goal, m.goal ?? null) };
  }
  const custom = (h.custom || []).filter(c => c && String(c.name || '').trim()).map(c => ({
    id: c.id || `c${Math.random().toString(36).slice(2, 7)}`, name: String(c.name).trim().slice(0, 40), unit: String(c.unit || '').trim().slice(0, 16),
    dir: ['up', 'down'].includes(c.dir) ? c.dir : 'up', target: num(c.target, null), goal: num(c.goal, null), step: num(c.step, null), on: c.on !== false,
  }));
  const meds = (h.meds || []).filter(x => x && String(x.name || '').trim()).map(x => ({
    id: x.id || `m${Math.random().toString(36).slice(2, 7)}`, name: String(x.name).trim().slice(0, 60), dose: String(x.dose || '').trim().slice(0, 40),
    times: (x.times || []).map(t => String(t).trim()).filter(t => /^\d\d:\d\d$/.test(t)).sort(),
  })).map(x => ({ ...x, times: x.times.length ? x.times : ['08:00'] }));
  return {
    v: 1,
    goals: (h.goals || []).filter(g => GOALS.some(x => x.id === g)),
    metrics, custom, meds,
    weightGoal: num(h.weightGoal, null), rate: clamp(num(h.rate, 0.5), 0.1, 1),
    adapt: h.adapt !== false,
    week: h.week || mondayOf(), history: (h.history || []).slice(-26), dismissed: h.dismissed || [],
    startedAt: h.startedAt || today(),
  };
}
function num(v, fallback) { const n = Number(v); return v === '' || v == null || !Number.isFinite(n) ? fallback : n; }

/** A fresh plan from a set of goals: their metrics on, sensible starting targets. */
export function fromGoals(goals, base = null) {
  const h = normalize(base || {});
  h.goals = goals.filter(g => GOALS.some(x => x.id === g));
  const want = new Set(h.goals.flatMap(g => GOALS.find(x => x.id === g).metrics));
  for (const id of ORDER) if (!base || want.has(id)) h.metrics[id].on = want.has(id) || (base && h.metrics[id].on);
  // Starting calories and protein from Body (if height and weight are in) or the diet goals.
  h.metrics.calories.target = Number(db.setting('dailyCalories', 0)) || h.metrics.calories.target;
  h.metrics.protein.target = Number(db.setting('dailyProtein', 0)) || h.metrics.protein.target;
  if (h.goals.includes('sleep')) h.metrics.sleep.goal = 8;
  if (h.goals.includes('fit')) h.metrics.steps.goal = 10000;
  return h;
}

export async function save(h) {
  const n = normalize(h);
  await db.setSetting('health', n);
  // calories and protein targets are the diet goals Food shows
  if (n.metrics.calories.on && n.metrics.calories.target) await db.setSetting('dailyCalories', Math.round(n.metrics.calories.target));
  if (n.metrics.protein.on && n.metrics.protein.target) await db.setSetting('dailyProtein', Math.round(n.metrics.protein.target));
  return n;
}

/** Every metric that is on, built-in first, then the person's own. */
export function active(h = get()) {
  if (!h) return [];
  const list = ORDER.filter(id => h.metrics[id].on).map(id => ({ id, ...METRICS[id], ...h.metrics[id] }));
  for (const c of h.custom) if (c.on) list.push({ ...c, kind: 'number', icon: 'target', custom: true, inc: c.step ? Math.max(0.1, c.step / 5) : 1 });
  return list;
}
export function metricOf(id, h = get()) {
  const on = active(h).find(m => m.id === id);
  if (on) return on;
  if (METRICS[id]) return { id, ...METRICS[id], ...(h?.metrics?.[id] || {}) };
  const c = h?.custom.find(x => x.id === id || x.name.toLowerCase() === String(id).toLowerCase());
  return c ? { ...c, kind: 'number', icon: 'target', custom: true } : null;
}

// ---------- Logging ----------
const rowId = (date, metric) => `${date}|${metric}`;
export async function log(metric, value, { date = today(), value2 = null } = {}) {
  const m = metricOf(metric);
  if (!m) throw new Error(`Unknown metric ${metric}.`);
  if (m.kind === 'counter') return D.setWater(Math.max(0, Math.round(Number(value) || 0)), date);
  if (m.kind === 'weight') return B.logWeight({ kg: value, date });
  if (m.kind === 'diet') throw new Error(`${m.name} comes from the meals you log in Food.`);
  if (value === null || value === '') return db.remove('health', rowId(date, metric));
  let v = Number(value);
  if (!Number.isFinite(v)) throw new Error(`${m.name} needs a number.`);
  if (m.kind === 'scale') v = clamp(Math.round(v), 1, 5);
  if (m.kind === 'bp') {
    const d = Number(value2);
    if (!(v > 60 && v < 260 && d > 30 && d < 160)) throw new Error('Blood pressure as two numbers, like 120 over 80.');
    return db.put('health', { id: rowId(date, metric), date, metric, value: Math.round(v), value2: Math.round(d) });
  }
  if (metric === 'sleep' && !(v >= 0 && v <= 16)) throw new Error('Sleep in hours, like 7.5.');
  if (metric === 'hr' && !(v > 25 && v < 220)) throw new Error('Resting heart rate in beats a minute, like 64.');
  if (metric === 'glucose' && v > 35) v = r1(v / 18); // typed in mg/dL: keep mmol/L
  return db.put('health', { id: rowId(date, metric), date, metric, value: r1(v) });
}

export async function toggleDose(medId, time, date = today()) {
  const id = rowId(date, `med:${medId}:${time}`);
  if (db.get('health', id)) return db.remove('health', id);
  return db.put('health', { id, date, metric: `med:${medId}:${time}`, value: 1 });
}
export const doseTaken = (medId, time, date = today()) => !!db.get('health', rowId(date, `med:${medId}:${time}`));

/** The value of a metric on a day, or null when nothing was logged. */
export function valueOn(m, date = today()) {
  const id = typeof m === 'string' ? m : m.id;
  const meta = typeof m === 'string' ? metricOf(m) : m;
  if (!meta) return null;
  if (meta.kind === 'counter') { const w = D.waterOn(date); return w > 0 ? w : null; }
  if (meta.kind === 'weight') return db.all('weighins').find(w => w.date === date)?.kg ?? null;
  if (meta.kind === 'diet') { const d = D.dietDay(date); return d.meals.length ? Math.round(id === 'calories' ? d.calories : d.protein) : null; }
  if (meta.kind === 'meds') {
    const h = get(); const doses = (h?.meds || []).flatMap(x => x.times.map(t => [x.id, t]));
    if (!doses.length) return null;
    const taken = doses.filter(([mid, t]) => doseTaken(mid, t, date)).length;
    return taken || date === today() ? taken / doses.length : 0;
  }
  const row = db.get('health', rowId(date, id));
  // Active minutes: what was typed in, otherwise the CVT workouts of the day.
  if (id === 'active' && !row) { const cv = CV.minutesOn(date); return cv || null; }
  return row ? (meta.kind === 'bp' ? [row.value, row.value2] : row.value) : null;
}

/** Was the day's value on target? null when there is no target to meet. */
export function met(m, v) {
  if (v == null) return null;
  if (m.kind === 'meds') return v >= 1;
  if (m.kind === 'bp') return v[0] < 130 && v[1] < 85 && v[0] >= 90;
  if (m.id === 'glucose') return v >= 3.9 && v <= 7.8;
  if (m.kind === 'scale') return m.dir === 'down' ? v <= 2 : v >= 4;
  if (m.target == null) return null;
  if (m.dir === 'near') return Math.abs(v - m.target) <= Math.max(100, m.target * 0.1);
  if (m.dir === 'down') return v <= m.target;
  return v >= m.target * 0.98;
}

/** Day by day for the last n days ending on `end`. */
export function series(m, n = 14, end = today()) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) { const date = addDays(end, -i); const v = valueOn(m, date); out.push({ date, v, met: met(m, v) }); }
  return out;
}

/** Today at a glance: each metric with its value, target and whether it is done. */
export function todayList(h = get()) {
  return active(h).map(m => {
    const v = valueOn(m);
    return { ...m, v, met: met(m, v), logged: v != null && !(m.kind === 'meds' && v === 0) };
  });
}

// ---------- Weight trend ----------
/** kg a week from a straight line through the weigh-ins of the last `days` days. */
export function weightTrend(days = 21, end = today()) {
  const from = addDays(end, -days + 1);
  const pts = db.all('weighins').filter(w => w.date >= from && w.date <= end).map(w => [(parseDay(w.date) - parseDay(from)) / 86400000, w.kg]);
  if (pts.length < 3) return null;
  const span = Math.max(...pts.map(p => p[0])) - Math.min(...pts.map(p => p[0]));
  if (span < 10) return null;
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const slope = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
  return { perWeek: Math.round(slope * 700) / 100, points: pts.length, days: Math.round(span) };
}

/** Where the weight goal stands: direction, planned rate a week and the trend. */
export function weightPlan(h = get()) {
  if (!h?.metrics.weight.on) return null;
  const last = db.all('weighins').sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  if (!last) return { kg: null, goal: h.weightGoal };
  const goal = h.weightGoal ?? last.kg;
  const diff = goal - last.kg;
  const mode = diff < -0.5 ? 'lose' : diff > 0.5 ? 'gain' : 'keep';
  const rate = mode === 'lose' ? Math.min(h.rate, r1(last.kg * 0.01)) : mode === 'gain' ? Math.min(h.rate, 0.5) : 0;
  return { kg: last.kg, goal, diff: r1(diff), mode, rate, weeks: rate ? Math.ceil(Math.abs(diff) / rate) : 0, trend: weightTrend() };
}

// ---------- Adapting ----------
/** What last week says about each target. Returns [{ id, metric, from, to, why, kind }]. */
export function review(h = get(), weekStart = addDays(mondayOf(), -7)) {
  if (!h) return [];
  const out = [];
  const end = addDays(weekStart, 6);
  for (const m of active(h)) {
    const days = series(m, 7, end);
    const logged = days.filter(d => d.v != null && !(m.kind === 'meds' && d.v === 0 && d.date !== today()));
    const hits = logged.filter(d => d.met).length;
    // Ramp a target toward the goal (or back) when there is room to.
    if (m.step && m.target != null && ['up', 'down'].includes(m.dir) && logged.length >= 4) {
      const toward = m.goal == null ? null : Math.sign(m.goal - m.target);
      const rate = hits / logged.length;
      let to = null, why = '';
      if (rate >= 0.7 && toward) { to = toward > 0 ? Math.min(m.goal, m.target + m.step) : Math.max(m.goal, m.target - m.step); why = `met on ${hits} of ${logged.length} logged days`; }
      else if (rate <= 0.3) {
        const floor = m.min ?? 0;
        const back = m.dir === 'up' ? Math.max(floor, m.target - m.step) : m.target + m.step;
        if (back !== m.target) { to = back; why = `met on ${hits} of ${logged.length} days: a step you can hit`; }
      }
      if (to != null && to !== m.target) out.push({ id: `${weekStart}:${m.id}`, metric: m.id, name: m.name, from: m.target, to: r1(to * 100) / 100, unit: m.unit, why, kind: 'target' });
    }
    // Two weeks without a single entry: offer to stop tracking it.
    if (m.kind !== 'diet' && m.kind !== 'weight' && h.startedAt <= addDays(weekStart, -7)) {
      const two = series(m, 14, end).filter(d => d.v != null && !(m.kind === 'meds' && d.v === 0));
      if (!two.length) out.push({ id: `${weekStart}:${m.id}:off`, metric: m.id, name: m.name, kind: 'off', why: 'not logged for two weeks' });
    }
  }
  // Weight: calories follow the real trend.
  const wp = weightPlan(h);
  if (wp?.trend && wp.mode !== 'keep' && h.metrics.calories.on && h.metrics.calories.target) {
    const want = wp.mode === 'lose' ? -wp.rate : wp.rate, got = wp.trend.perWeek;
    const kcal = h.metrics.calories.target;
    const floor = db.setting('bodySex', 'm') === 'f' ? 1200 : 1500;
    let to = null, why = '';
    if (wp.mode === 'lose' && got > want / 2) { to = Math.max(floor, kcal - 150); why = `losing ${Math.abs(Math.min(0, got))} kg a week, the plan is ${wp.rate}`; }
    else if (wp.mode === 'lose' && got < want * 1.6) { to = kcal + 150; why = `losing ${Math.abs(got)} kg a week, faster than the ${wp.rate} planned: muscle goes too`; }
    else if (wp.mode === 'gain' && got < want / 2) { to = kcal + 150; why = `gaining ${Math.max(0, got)} kg a week, the plan is ${wp.rate}`; }
    else if (wp.mode === 'gain' && got > want * 1.8) { to = Math.max(floor, kcal - 150); why = `gaining ${got} kg a week: more of it is fat than muscle`; }
    if (to != null && to !== kcal) out.push({ id: `${weekStart}:calories`, metric: 'calories', name: 'Calories', from: kcal, to, unit: 'kcal', why, kind: 'target' });
  }
  return out.filter(c => !h.dismissed.includes(c.id));
}

/** Called when the Health screen or Home draws: once a new week starts, last week is reviewed. */
export async function adaptWeek() {
  const h = get();
  if (!h) return null;
  const now = mondayOf();
  if (h.week >= now) return null;
  const changes = review(h, addDays(now, -7));
  const applied = h.adapt ? changes.filter(c => c.kind === 'target') : [];
  for (const c of applied) setTarget(h, c.metric, c.to);
  h.history = [...h.history, { week: now, changes, applied: applied.map(c => c.id) }].slice(-26);
  h.week = now;
  await save(h);
  return { changes, applied };
}

function setTarget(h, id, to) {
  if (h.metrics[id]) h.metrics[id].target = to;
  else { const c = h.custom.find(x => x.id === id); if (c) c.target = to; }
}

/** Apply or dismiss one suggestion (adapt off, or the "stop tracking" ones). */
export async function decide(changeId, apply) {
  const h = get();
  if (!h) return;
  const c = h.history.flatMap(x => x.changes).find(x => x.id === changeId) || review(h).find(x => x.id === changeId);
  if (c && apply) {
    if (c.kind === 'target') setTarget(h, c.metric, c.to);
    if (c.kind === 'off') { if (h.metrics[c.metric]) h.metrics[c.metric].on = false; else { const x = h.custom.find(y => y.id === c.metric); if (x) x.on = false; } }
    const wk = h.history.find(x => x.changes.some(y => y.id === changeId));
    if (wk) wk.applied = [...new Set([...(wk.applied || []), changeId])];
  }
  h.dismissed = [...new Set([...h.dismissed, changeId])].slice(-80);
  return save(h);
}

/** Suggestions waiting for a yes or no: the latest week's unapplied ones. */
export function pending(h = get()) {
  if (!h) return [];
  const last = h.history.at(-1);
  if (!last) return [];
  return last.changes.filter(c => !(last.applied || []).includes(c.id) && !h.dismissed.includes(c.id));
}

// ---------- Patterns ----------
// The day after a good night, a walk or a workout, against mood, energy and stress.
export function patterns(h = get(), n = 28) {
  if (!h) return [];
  const on = new Set(active(h).map(m => m.id));
  const out = [];
  // Sleep is logged on the morning it ends, so a night and the day after share a date.
  const causes = [['sleep', 'days after 7 hours of sleep or more', v => v >= 7], ['steps', 'days of 7,000 steps or more', v => v >= 7000], ['active', 'days with 30 active minutes or more', v => v >= 30], ['water', 'days with 6 glasses of water or more', v => v >= 6]];
  for (const [c, label, good] of causes) {
    if (!on.has(c)) continue;
    for (const e of ['mood', 'energy', 'stress']) {
      if (!on.has(e)) continue;
      const a = [], b = [];
      for (let i = n - 1; i >= 0; i--) {
        const d = addDays(today(), -i), cv = valueOn(c, d), ev = valueOn(e, d);
        if (cv == null || ev == null) continue;
        (good(cv) ? a : b).push(ev);
      }
      if (a.length < 3 || b.length < 3) continue;
      const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length;
      const better = e === 'stress' ? mb - ma : ma - mb;
      if (Math.abs(ma - mb) < 0.5) continue;
      out.push({ cause: c, effect: e, text: `${METRICS[e].name} averages ${r1(ma)} on ${label} and ${r1(mb)} on the others`, helps: better > 0, strength: Math.abs(ma - mb) });
    }
  }
  return out.sort((x, y) => y.strength - x.strength).slice(0, 4);
}

// ---------- Readings worth a doctor's look (not a diagnosis) ----------
export function flags(h = get()) {
  if (!h) return [];
  const out = [];
  const last = (id, n = 14) => series(id, n).filter(d => d.v != null);
  if (h.metrics.bp.on) {
    const bp = last('bp');
    const high = bp.filter(d => d.v[0] >= 140 || d.v[1] >= 90).length;
    const low = bp.filter(d => d.v[0] < 90 || d.v[1] < 60).length;
    if (bp.some(d => d.v[0] >= 180 || d.v[1] >= 120)) out.push({ level: 3, text: 'A blood pressure of 180/120 or higher was logged. If it is still that high, or with chest pain, shortness of breath or weakness, get medical help now.' });
    else if (high >= 3) out.push({ level: 2, text: `Blood pressure was 140/90 or higher on ${high} of ${bp.length} readings in two weeks. Worth showing these to a doctor.` });
    if (low >= 3) out.push({ level: 1, text: `Blood pressure was under 90/60 on ${low} readings. Mention it to a doctor, especially with dizziness.` });
  }
  if (h.metrics.hr.on) {
    const hr = last('hr');
    if (hr.filter(d => d.v > 100).length >= 3) out.push({ level: 2, text: 'Resting heart rate was over 100 on several days. Worth a check with a doctor.' });
    const base = series('hr', 28).slice(0, 21).filter(d => d.v != null), recent = hr.slice(-3);
    if (base.length >= 5 && recent.length === 3) {
      const avg = base.reduce((a, d) => a + d.v, 0) / base.length;
      if (recent.every(d => d.v >= avg + 7)) out.push({ level: 1, text: `Resting pulse is ${Math.round(recent.at(-1).v - avg)} above your usual ${Math.round(avg)} three days running: often poor sleep, stress or a cold coming. An easier day may help.` });
    }
  }
  if (h.metrics.glucose.on) {
    const g = last('glucose');
    if (g.some(d => d.v < 3.9)) out.push({ level: 2, text: 'A blood sugar under 3.9 mmol/L (70 mg/dL) was logged. Follow your hypo plan, and tell your doctor if it keeps happening.' });
    if (g.filter(d => d.v > 10).length >= 2) out.push({ level: 2, text: 'Blood sugar over 10 mmol/L (180 mg/dL) on several days. Worth discussing with your doctor.' });
  }
  if (h.metrics.meds.on && h.meds.length) {
    const wk = series('meds', 7).filter(d => d.date < today() && d.v != null);
    const missed = wk.filter(d => d.v < 1).length;
    if (missed >= 2) out.push({ level: 1, text: `Some doses were missed on ${missed} of the last ${wk.length} days. A reminder at the dose time can help.` });
  }
  return out.sort((a, b) => b.level - a.level);
}

// ---------- Summary for Home, the sidebar and the assistant ----------
export function summary(h = get()) {
  const list = todayList(h);
  const goalOnes = list.filter(m => m.met !== null || m.kind === 'scale' || m.kind === 'meds');
  return { total: list.length, logged: list.filter(m => m.logged).length, done: list.filter(m => m.met).length, open: goalOnes.filter(m => !m.logged).map(m => m.name) };
}

const show = (m, v) => (v == null ? null : m.kind === 'bp' ? `${v[0]}/${v[1]}` : m.kind === 'meds' ? `${Math.round(v * 100)}% of doses` : m.kind === 'scale' ? `${v}/5 (${m.labels[v - 1]})` : `${v}${m.unit ? ` ${m.unit}` : ''}`);
export const fmt = show;

export function forAI() {
  const h = get();
  if (!h) return { missing: 'No health plan yet. Ask what the user wants for their health (goals) and what they want to track, then call set_health_plan, or point them to Health → Set up.' };
  return {
    goals: h.goals.map(g => GOALS.find(x => x.id === g)?.name),
    adapt: h.adapt,
    metrics: active(h).map(m => ({ id: m.id, name: m.name, unit: m.unit || undefined, target: m.target ?? undefined, goal: m.goal ?? undefined, today: show(m, valueOn(m)) ?? 'not logged', last7: series(m, 7).map(d => show(m, d.v) ?? '-').join(', ') })),
    weight: weightPlan(h),
    medicines: h.meds.map(x => ({ name: x.name, dose: x.dose, times: x.times, takenToday: x.times.filter(t => doseTaken(x.id, t)) })),
    thisWeekChanges: h.history.at(-1)?.changes || [],
    waitingForAnswer: pending(h),
    patterns: patterns(h).map(p => p.text),
    flags: flags(h).map(f => f.text),
    note: 'Targets adapt weekly. Not medical advice; flags only say when a doctor is worth seeing.',
  };
}
