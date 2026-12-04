// CVT, the computer vision trainer (Yaver M III). CVT is CaliCoach from Yaver Mark II,
// renamed and built in at m3/cvt/: it recognises the exercise from the camera, counts
// reps and scores every rep's form. It keeps its full data (every rep, 3D captures) in
// its own IndexedDB, 'yaver-m3-cvt', on the same address as M III.
//
// This module reads those workouts (and any from the old CaliCoach, database 'calicoach',
// in the same browser) into M III's synced 'cvtSessions' store as compact rows, so other
// devices see them through M III's sync, and so Health, Body and the assistant can use
// them: active minutes, hard sets per muscle on the muscle map, progress and the next
// step per exercise. Nothing is written back to CVT.
import * as db from './db.js';
import { today, addDays } from './util.js';

export const APP_PATH = 'cvt/';
export const SOURCES = [['yaver-m3-cvt', 'cvt'], ['calicoach', 'calicoach']];

// CVT exercise → name, muscles [primary], [secondary] (names match the
// muscle map in training.js), the clean-rep goal per set before moving on, and
// the easier / harder variation (the same ladder CVT uses).
export const EX = {
  push_up: ['Push-ups', ['chest', 'triceps'], ['deltoids', 'abs'], 20, 'incline push-ups', 'diamond, decline or archer push-ups', 'push'],
  pike_push_up: ['Pike push-ups', ['deltoids', 'triceps'], ['chest', 'trapezius'], 12, 'regular push-ups and pike holds', 'feet-elevated pike push-ups, then wall handstand push-ups', 'push'],
  dip: ['Dips', ['chest', 'triceps'], ['deltoids'], 15, 'bench dips or dip negatives', 'ring dips or weighted dips', 'push'],
  pull_up: ['Pull-ups', ['upper-back', 'biceps'], ['forearm', 'trapezius'], 10, 'negatives, band-assisted pull-ups or inverted rows', 'L-sit, archer or weighted pull-ups', 'pull'],
  inverted_row: ['Inverted rows', ['upper-back', 'trapezius'], ['biceps', 'lower-back'], 15, 'a higher bar or bent knees', 'feet-elevated or archer rows', 'pull'],
  squat: ['Squats', ['quadriceps', 'gluteal'], ['adductors', 'calves'], 30, 'box squats to a bench', 'Bulgarian split squats, then pistol progressions', 'legs'],
  lunge: ['Lunges', ['quadriceps', 'gluteal'], ['adductors', 'hamstring', 'calves'], 20, 'supported split squats', 'Bulgarian split squats or jumping lunges', 'legs'],
  hanging_leg_raise: ['Hanging leg raises', ['abs'], ['obliques', 'forearm'], 12, 'hanging knee raises', 'toes-to-bar', 'core'],
  plank: ['Plank', ['abs'], ['obliques'], 60, 'knee plank', 'RKC plank or long-lever plank', 'core'],
};
export const FAULTS = {
  partial_depth: ['Partial range', 'Slow 3-second lowering to a target and a 1 s pause at the bottom; an easier variation if needed to reach full range.'],
  no_lockout: ['No lockout', 'Pause for a second fully straight at the start of every rep.'],
  hip_sag: ['Hips sagging', 'Hollow-body holds and planks with a hard glute squeeze.'],
  hip_pike: ['Hips too high', 'Planks side-on to a mirror; push-ups with a stick along the back.'],
  elbow_flare: ['Elbows flared', 'Hands just outside the shoulders, elbows back at about 45 degrees.'],
  rushed: ['Too fast', 'Count a 2-3 second lowering on every rep.'],
  hips_low: ['Hips too low', 'Walk the feet closer so the hips stack high.'],
  chin_below_bar: ['Chin below the bar', 'Negatives from the top, flexed-arm hangs, band-assisted full reps.'],
  kipping: ['Kipping', 'Hollow-body hang and slow strict reps.'],
  excess_lean: ['Too much lean', 'Keep the chest up; for squats, ankle mobility and heels slightly raised.'],
  swinging: ['Swinging', 'Start from a still hang or support and pause at the bottom.'],
  knee_valgus: ['Knees caving in', 'Knees out over the toes; glute bridges and band walks.'],
  bent_knees: ['Bent knees', 'Fine as a progression; straighten the legs as you get stronger.'],
};
export const exName = k => EX[k]?.[0] || k;

export function toRow(x, origin) {
  const sets = (x.sets || []).map(st => ({
    exercise: st.exercise, kind: st.kind || (st.exercise === 'plank' ? 'hold' : 'reps'),
    reps: st.reps || 0, clean: st.clean || 0, score: st.score ?? null, tempo: st.tempo ?? null,
    hold: st.hold ?? null, best: st.best ?? null, faults: st.faults || {},
    repList: (st.repList || []).map(r => ({ n: r.n, score: r.score, clean: r.clean, bottom: r.bottom, top: r.top, ecc: r.ecc, con: r.con, side: r.side || null, faults: (r.faults || []).map(f => f.key || f) })),
  })).filter(st => EX[st.exercise]);
  const start = new Date(x.start || x.started_at).toISOString();
  return { id: `${origin}:${x.id}`, source: origin, start, end: x.end ? new Date(x.end).toISOString() : null, date: start.slice(0, 10), origin: x.source || '', sets };
}


async function readDB(name, origin) {
  if (indexedDB.databases) {
    const list = await indexedDB.databases().catch(() => null);
    if (list && !list.some(d => d.name === name)) return [];
  }
  const idb = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onupgradeneeded = () => r.transaction.abort(); }).catch(() => null);
  if (!idb) return [];
  try {
    if (!idb.objectStoreNames.contains('sessions')) return [];
    const all = await new Promise((res, rej) => { const r = idb.transaction('sessions').objectStore('sessions').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return all.filter(x => x.source !== 'demo' && x.start).map(x => toRow(x, origin)).filter(r => r.sets.length);
  } finally { idb.close(); }
}

let running = null;
/** Copy new or changed workouts from CVT's database into the synced store. Returns how many changed. */
export function refresh() {
  return (running ||= (async () => {
    let changed = 0;
    for (const [name, origin] of SOURCES) {
      let rows = [];
      try { rows = await readDB(name, origin); } catch (e) { console.warn('cvt read', e); }
      for (const r of rows) {
        const mine = db.get('cvtSessions', r.id);
        const sig = JSON.stringify(r.sets);
        if (mine && JSON.stringify(mine.sets) === sig && mine.end === r.end) continue;
        await db.put('cvtSessions', r);
        changed++;
      }
    }
    return changed;
  })().finally(() => { running = null; }));
}

/** Minutes of CVT training on a day (from start to end of each workout, at least a minute a set). */
export function minutesOn(date) {
  return Math.round(onDay(date).reduce((a, w) => a + Math.max(w.sets.length, w.end ? (new Date(w.end) - new Date(w.start)) / 60000 : w.sets.length * 3), 0));
}

// ------------------------------------------------------------ analysis
export const workouts = () => db.all('cvtSessions').sort((a, b) => a.start.localeCompare(b.start));
export const has = () => db.all('cvtSessions').length > 0;
export const onDay = date => db.all('cvtSessions').filter(w => w.date === date);
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
const avg = a => (a.length ? a.reduce((t, x) => t + x, 0) / a.length : null);

/** One row per workout that has the exercise (oldest first). */
export function history(ex) {
  return workouts().map(w => {
    const sets = w.sets.filter(st => st.exercise === ex);
    if (!sets.length) return null;
    const reps = sum(sets, st => st.reps), clean = sum(sets, st => st.clean);
    const faults = {};
    for (const st of sets) for (const [k, v] of Object.entries(st.faults || {})) faults[k] = (faults[k] || 0) + v;
    const isHold = ex === 'plank';
    const score = isHold ? Math.round(sum(sets, st => (st.score || 0) * (st.hold || 0)) / Math.max(1, sum(sets, st => st.hold || 0)))
      : Math.round(sum(sets, st => (st.score || 0) * st.reps) / Math.max(1, reps));
    const reps2 = sets.flatMap(st => st.repList || []);
    return { date: w.date, sets: sets.length, reps, clean, score, bestSet: Math.max(...sets.map(st => isHold ? (st.best || st.hold || 0) : st.clean)),
      hold: sum(sets, st => st.hold || 0), faults, ecc: avg(reps2.map(r => r.ecc).filter(v => v != null)), bottom: avg(reps2.map(r => r.bottom).filter(v => v != null)) };
  }).filter(Boolean);
}

/** Everything about one exercise: progress, trend, faults, the next step. */
export function exercise(ex) {
  const rows = history(ex);
  if (!rows.length) return null;
  const [name, , , target, easier, harder] = EX[ex];
  const isHold = ex === 'plank';
  const last = rows[rows.length - 1], recent = rows.slice(-3), before = rows.slice(-6, -3);
  const faults = {};
  let n = 0;
  for (const r of recent) { n += isHold ? r.hold : r.reps; for (const [k, v] of Object.entries(r.faults)) faults[k] = (faults[k] || 0) + v; }
  const top = Object.entries(faults).filter(([k]) => FAULTS[k]).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, label: FAULTS[k][0], share: isHold ? null : Math.round((100 * v) / Math.max(1, n)), seconds: isHold ? v : null, fix: FAULTS[k][1] }));
  const trend = before.length ? Math.round(avg(recent.map(r => r.score)) - avg(before.map(r => r.score))) : null;
  const best = Math.max(...rows.map(r => r.bestSet));
  const hits = recent.filter(r => r.bestSet >= target).length;
  let next;
  if (top[0] && (isHold || top[0].share >= 30)) next = { kind: 'form', text: `Fix ${top[0].label.toLowerCase()} first (${isHold ? `${top[0].seconds} s of recent holds` : `${top[0].share}% of recent reps`}). ${top[0].fix}` };
  else if (hits >= 2 && last.score >= 80) next = { kind: 'progress', text: `Ready to progress: ${target}+ clean ${isHold ? 'seconds' : 'reps'} in a set with good form. Move on to ${harder}, working in the 5-12 rep range.` };
  else if (!isHold && (last.bestSet < Math.max(3, Math.round(target * 0.2)) || last.score < 60)) next = { kind: 'regress', text: `Use ${easier} to train full-range reps with good form; come back at 8-12 clean reps.` };
  else next = { kind: 'build', text: isHold ? `Add 5-10 s to the best hold (${last.bestSet} s), 3 holds.` : `Beat the best clean set (${last.bestSet}) by 1-2 reps over 3-4 sets. At ${target} move to ${harder.split(',')[0]}.` };
  return { exercise: ex, name, sessions: rows.length, last: last.date, lastScore: last.score, lastBestSet: last.bestSet, bestEver: best, target, unit: isHold ? 's' : 'reps', trend,
    totalReps: sum(rows, r => r.reps), faults: top.slice(0, 3), lowering: last.ecc != null ? +last.ecc.toFixed(1) : null, next, history: rows.slice(-8) };
}

export function all() {
  return Object.keys(EX).map(exercise).filter(Boolean).sort((a, b) => b.last.localeCompare(a.last) || b.sessions - a.sessions);
}

/** Reps by movement pattern over the last `days` days. */
export function balance(days = 14, end = today()) {
  const from = addDays(end, -days + 1), out = { push: 0, pull: 0, legs: 0, core: 0 };
  for (const w of workouts().filter(w => w.date >= from && w.date <= end)) for (const st of w.sets) out[EX[st.exercise][6]] += st.reps || 0;
  return out;
}

/** Hard sets per muscle from CVT workouts in the last 7 days (a set of 3+ reps or a 20 s hold; secondary muscles count half). */
export function setsThisWeek(end = today()) {
  const from = addDays(end, -6), sets = {};
  for (const w of workouts().filter(w => w.date >= from && w.date <= end)) for (const st of w.sets) {
    if ((st.kind === 'hold' ? (st.hold || 0) < 20 : st.reps < 3)) continue;
    const [, main, side] = EX[st.exercise];
    for (const m of main) sets[m] = (sets[m] || 0) + 1;
    for (const m of side) sets[m] = (sets[m] || 0) + 0.5;
  }
  return sets;
}
/** CVT exercises from the last 7 days that work a muscle. */
export function exercisesFor(muscle, end = today()) {
  const from = addDays(end, -6), seen = new Set();
  for (const w of workouts().filter(w => w.date >= from && w.date <= end)) for (const st of w.sets) if (EX[st.exercise][1].includes(muscle) || EX[st.exercise][2].includes(muscle)) seen.add(EX[st.exercise][0]);
  return [...seen];
}

// ------------------------------------------------------------ for the assistant
export function forAI() {
  if (!has()) return { workouts: 0, note: 'No CVT workouts yet. CVT, the computer vision trainer, opens from Health → CVT: it counts reps from the camera and scores each rep\'s form.' };
  const ws = workouts();
  const last = ws[ws.length - 1];
  return {
    workouts: ws.length, firstWorkout: ws[0].date, lastWorkout: last.date,
    workoutsLast28Days: ws.filter(w => w.date > addDays(today(), -28)).length,
    lastWorkoutSets: last.sets.map(x => ({ exercise: exName(x.exercise), reps: x.reps, clean: x.clean, formScore: x.score, hold_s: x.hold, faults: Object.fromEntries(Object.entries(x.faults || {}).map(([k, v]) => [FAULTS[k]?.[0] || k, v])) })),
    exercises: all().map(e => ({ ...e, history: e.history.map(h => ({ date: h.date, sets: h.sets, reps: h.reps, clean: h.clean, bestSet: h.bestSet, formScore: h.score })) })),
    repsByPattern14Days: balance(14),
    hardSetsPerMuscleThisWeek: setsThisWeek(),
    note: 'From CVT, the computer vision trainer: reps are counted from the camera and each rep is scored 0-100 against coaching standards (depth, lockout, body line, tempo...). A clean rep has no major fault. Use it to explain progress, name the one fault to fix first, and plan the next sessions with sets, reps and the variation; keep the health goals (get_health) and recovery in mind.',
  };
}
