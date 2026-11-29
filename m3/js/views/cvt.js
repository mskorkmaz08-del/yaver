// CVT, the computer vision trainer, as a Health tab (Yaver M III). The camera app itself
// is m3/cvt/ (CaliCoach from Yaver Mark II, renamed); this screen opens it and shows what
// it recorded: progress per exercise, form score trend, the one fault to fix, the next
// step, and push / pull / legs / core balance (all from js/cvt.js).
import * as CV from '../cvt.js';
import { html, raw, fmtDay, toast } from '../util.js';
import { icon } from '../icons.js';
import { openAssistant } from '../ai/assistant.js';
import { healthTabs, wireHealthTabs } from './health.js';

let loaded = false;

export function render(root, go) {
  if (!loaded) { loaded = true; CV.refresh().then(n => { if (n) toast(`${n} CVT workout${n === 1 ? '' : 's'} added`); }).catch(() => {}); }
  const list = CV.all();
  const ws = CV.workouts();
  const bal = CV.balance(14);
  const totalBal = Object.values(bal).reduce((a, b) => a + b, 0);

  root.innerHTML = html`
    <header class="page-head">
      <div><p class="path">Health <b>·</b> CVT</p><h1>Computer vision trainer</h1></div>
      <div class="head-btns"><button class="icon-btn" data-refresh aria-label="Read new workouts">${raw(icon('refresh'))}</button></div>
    </header>
    ${raw(healthTabs('cvt'))}

    <section class="card cvt-start">
      <p>Put the phone 2 to 3 metres away with your whole body in view. CVT recognises the exercise, counts reps, splits sets and scores every rep's form, with spoken cues.</p>
      <p class="small muted">Push-ups, pike push-ups, dips, pull-ups, inverted rows, squats, lunges, hanging leg raises and planks. Side view for most; the camera picture stays on the device.</p>
      <a class="btn primary wide" href="${CV.APP_PATH}" data-open>${raw(icon('camera2'))} Open CVT</a>
    </section>

    ${raw(list.length ? html`
    <section class="card">
      <div class="card-head"><p class="label">last 14 days</p><span class="small muted">${ws.length} workouts in all</span></div>
      ${raw(totalBal ? html`<div class="cvt-bal">${raw(['push', 'pull', 'legs', 'core'].map(k => html`<div><small>${k}</small><b class="mono">${bal[k]}</b><span class="bar"><i style="width:${raw(((bal[k] / Math.max(1, ...Object.values(bal))) * 100).toFixed(0))}%"></i></span></div>`).join(''))}</div>
        ${raw(bal.push > 2 * Math.max(1, bal.pull) ? '<p class="small">Much more pushing than pulling: add rows or pull-ups to keep the shoulders balanced.</p>' : '')}` : '<p class="small muted">No workouts in the last two weeks.</p>')}
    </section>
    ${raw(list.map(e => html`<section class="card cvt-ex">
      <div class="card-head"><p class="label">${e.name}</p><span class="chip-tag">${e.next.kind === 'progress' ? 'Ready to progress' : e.next.kind === 'form' ? 'Fix form' : e.next.kind === 'regress' ? 'Easier variation' : 'Build'}</span></div>
      <div class="macro-grid"><div><small>Form</small><b class="mono">${e.lastScore}</b></div><div><small>Best set</small><b class="mono">${e.lastBestSet} ${e.unit}</b></div><div><small>Sessions</small><b class="mono">${e.sessions}</b></div><div><small>Trend</small><b class="mono">${e.trend == null ? '—' : `${e.trend > 0 ? '+' : ''}${e.trend}`}</b></div></div>
      <p class="small">${e.next.text}</p>
      ${raw(e.faults.length ? html`<p class="small muted">Faults lately: ${e.faults.map(f => `${f.label}${f.share != null ? ` ${f.share}%` : ''}`).join(' · ')}</p>` : '')}
      <p class="small muted">Last ${fmtDay(e.last)}.</p>
    </section>`).join(''))}
    <div class="btn-row"><button class="btn ghost" data-ai>${raw(icon('sparkle'))} Plan my next two weeks</button></div>`
    : html`<section class="card"><p class="small muted">No CVT workouts yet. Workouts you save in CVT show up here, count as active minutes in Health and light the muscle map in Body. Ones from the old CaliCoach in this browser come in too.</p></section>`)}`;

  wireHealthTabs(root, go);
  root.querySelector('[data-refresh]').onclick = () => CV.refresh().then(n => toast(n ? `${n} workout${n === 1 ? '' : 's'} added` : 'Up to date'));
  root.querySelector('[data-ai]')?.addEventListener('click', () => openAssistant('Look at my CVT training (get_cvt) and my health goals (get_health). Name the one fault to fix first, then plan my next two weeks: days, exercises, sets, reps and the variation for each.'));
}
