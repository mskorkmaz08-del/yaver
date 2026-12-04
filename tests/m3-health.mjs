// Yaver M III health tracker end to end: setting up a plan from goals, logging every kind
// of metric, the weekly adapting (targets step toward the goal or back, calories follow the
// weight trend, unused metrics offered for removal), patterns, doctor flags, Body following
// the person's goal instead of an athletic one, the AI health tools, and CVT (the computer
// vision trainer): its page opens, and its saved workouts reach Health, Body and the AI.
// Run with the site served on port 8765: node tests/m3-health.mjs  (SHOTS=1 saves screenshots)
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = 'http://localhost:8765/m3/';
const shots = process.env.SHOTS ? 'tests/shots/m3' : null;
if (shots) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) failed++; };
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/${name}.png` }); } };

const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/localhost:8787|127\.0\.0\.1:8787|ERR_CONNECTION_REFUSED|Failed to load resource|mediapipe|jsdelivr/.test(m.text() + m.location().url)) errors.push('console: ' + m.text()); });

await page.goto(base);
await page.waitForSelector('.sheet h2');
await page.fill('input[name=userName]', 'Ada');
await page.click('.sheet button[type=submit]');
await page.waitForSelector('.preset-grid');

// ---------- Setting up: goals → what to track → adapt ----------
await page.evaluate(() => { location.hash = 'health'; });
await page.waitForSelector('.hm-goals [data-goal="lose"]');
ok(await page.locator('.htabs [data-htab]').count() === 4, 'Health has Today, Food, Body and CVT tabs');
await shot(page, 'health-intro');
await page.click('.hm-goals [data-goal="lose"]');
await page.waitForSelector('.hm-sets');
ok(await page.locator('[name="on-weight"]').isChecked() && await page.locator('[name="on-steps"]').isChecked() && !(await page.locator('[name="on-bp"]').isChecked()), 'the lose-weight goal switches on weight, steps and the rest, not blood pressure');
await page.click('[data-jump="0"]');
await page.click('[data-goal="sleep"]');
await page.click('[data-goal="condition"]');
await page.click('[data-next]');
await page.waitForSelector('.hm-sets');
ok(await page.locator('[name="on-mood"]').isChecked() && await page.locator('[name="on-meds"]').isChecked(), 'adding goals switches on their metrics (mood, medicines)');
await page.fill('[name="weightGoal"]', '72');
await page.fill('[name="target-steps"]', '6000');
await page.fill('[name="goal-steps"]', '9000');
await page.fill('textarea[name="meds"]', 'Vitamin D | 1000 IU | 9:00\nMetformin | 500 mg | 08:00 20:00');
await page.fill('textarea[name="custom"]', 'Coffee | cups | 3 | 1 | down');
await page.locator('[name="on-glucose"]').uncheck({ force: true });
await shot(page, 'health-setup-track');
await page.click('[data-next]');
await page.waitForSelector('[name="adapt"]');
await page.click('[data-save]');
await page.waitForFunction(() => location.hash === '#health');
await page.waitForSelector('.hm-list');
const plan = await page.evaluate(async () => { const H = await import('./js/health.js'); const h = H.get(); return { goals: h.goals, steps: h.metrics.steps, meds: h.meds.map(m => `${m.name}@${m.times.join(',')}`), custom: h.custom.map(c => `${c.name}:${c.dir}:${c.target}->${c.goal}`), glucose: h.metrics.glucose.on, wg: h.weightGoal, rows: H.active(h).map(m => m.id) }; });
ok(plan.goals.join() === 'lose,sleep,condition', 'the plan keeps the three goals');
ok(plan.steps.target === 6000 && plan.steps.goal === 9000 && plan.wg === 72, 'targets, goals and the goal weight are saved');
ok(plan.meds.join(' ') === 'Vitamin D@09:00 Metformin@08:00,20:00', 'medicines and their dose times are read (9:00 becomes 09:00)');
ok(plan.custom[0] === 'Coffee:down:3->1' && !plan.glucose, 'an own metric is added and an unwanted one stays off');
ok(await page.locator('.hm').count() === plan.rows.length, `Today lists every tracked metric (${plan.rows.length})`);

// ---------- Logging ----------
await page.click('[data-inc="water"]'); await page.waitForTimeout(80);
await page.click('[data-inc="water"]'); await page.waitForTimeout(80);
await page.click('[data-scale="mood"][data-n="4"]'); await page.waitForTimeout(80);
await page.click('.hm-doses [data-t="08:00"]'); await page.waitForTimeout(80);
await page.click('[data-log="sleep"]');
await page.waitForSelector('.sheet [name=value]');
await page.fill('.sheet [name=value]', '7.5');
await page.click('.sheet button[type=submit]');
await page.waitForTimeout(300);
const logged = await page.evaluate(async () => { const H = await import('./js/health.js'); return { water: H.valueOn('water'), mood: H.valueOn('mood'), sleep: H.valueOn('sleep'), meds: H.valueOn('meds') }; });
ok(logged.water === 2 && logged.mood === 4 && logged.sleep === 7.5, 'water, mood and sleep are logged with one tap or a short sheet');
ok(Math.abs(logged.meds - 1 / 3) < 0.01, 'a dose ticks off (1 of 3 today)');
await shot(page, 'health-today');
const bad = await page.evaluate(async () => { const H = await import('./js/health.js'); try { await H.log('bp', 400, { value2: 80 }); return false; } catch { return true; } });
ok(bad, 'an impossible blood pressure is refused');

// ---------- Adapting ----------
const adapt = await page.evaluate(async () => {
  const H = await import('./js/health.js'), db = await import('./js/db.js'), U = await import('./js/util.js'), D = await import('./js/data.js');
  const mon = H.week0(), last = U.addDays(mon, -7);
  // last week: steps met 6 of 7 days, sleep met on 1 of 6, coffee never logged; weigh-ins flat at 80 kg for 3 weeks
  for (let i = 0; i < 7; i++) await H.log('steps', i === 3 ? 4000 : 6500, { date: U.addDays(last, i) });
  for (let i = 0; i < 6; i++) await H.log('sleep', i === 0 ? 8.2 : 6, { date: U.addDays(last, i) });
  for (let i = 0; i < 6; i++) await H.log('mood', i === 0 ? 5 : 2, { date: U.addDays(last, i) });
  for (const d of [-20, -13, -6, -1]) await db.put('weighins', { date: U.addDays(mon, d), kg: 80 });
  await db.setSetting('bodyHeight', 175);
  const h = H.get();
  h.metrics.calories.target = 2000; h.startedAt = U.addDays(mon, -21); h.week = last;
  await db.setSetting('health', h);
  const r = await H.adaptWeek();
  const after = H.get();
  return { applied: r.applied.map(c => `${c.metric}:${c.from}->${c.to}`), all: r.changes.map(c => `${c.metric}:${c.kind}`), steps: after.metrics.steps.target, sleep: after.metrics.sleep.target, kcal: after.metrics.calories.target, dailyCalories: db.setting('dailyCalories'), pending: H.pending().map(c => c.metric), again: await H.adaptWeek(), trend: H.weightTrend()?.perWeek };
});
ok(adapt.steps === 7000, `steps met on 6 of 7 days step up toward the goal (6000 → ${adapt.steps})`);
ok(adapt.sleep < 7, `sleep met on 1 of 6 days steps back to something reachable (${adapt.sleep} h)`);
ok(adapt.trend === 0 && adapt.kcal === 1850 && adapt.dailyCalories === 1850, `a flat weight while losing takes 150 kcal off (2000 → ${adapt.kcal}), and Food uses it`);
ok(adapt.pending.includes(adapt.all.find(x => x.endsWith(':off'))?.split(':')[0]) && adapt.all.some(x => /^c\w+:off$/.test(x)), 'a metric never logged for two weeks is offered for removal, not removed');
ok(adapt.again === null, 'a week is only reviewed once');
await page.evaluate(() => { location.hash = 'home'; });
await page.evaluate(() => { location.hash = 'health'; });
await page.waitForSelector('.hm-pending [data-yes]');
await shot(page, 'health-adapted');
const coffee = await page.evaluate(async () => (await import('./js/health.js')).pending().find(c => c.name === 'Coffee').id);
await page.click(`.hm-pending [data-yes="${coffee}"]`);
await page.waitForTimeout(300);
ok(await page.evaluate(async () => !(await import('./js/health.js')).active().some(m => m.custom)), 'accepting the suggestion stops tracking the unused metric');

// adapt off: the same change is only suggested
const off = await page.evaluate(async () => {
  const H = await import('./js/health.js'), db = await import('./js/db.js'), U = await import('./js/util.js');
  const h = H.get(); h.adapt = false; h.week = U.addDays(H.week0(), -7); h.dismissed = []; h.metrics.steps.target = 6000;
  await db.setSetting('health', h);
  const r = await H.adaptWeek();
  return { applied: r.applied.length, steps: H.get().metrics.steps.target, waiting: H.pending().some(c => c.metric === 'steps') };
});
ok(off.applied === 0 && off.steps === 6000 && off.waiting, 'with adapting off, target changes wait for a yes');

// patterns and flags
const pf = await page.evaluate(async () => {
  const H = await import('./js/health.js'), U = await import('./js/util.js'), db = await import('./js/db.js');
  const h = H.get(); h.metrics.bp.on = true; h.metrics.hr.on = true; await db.setSetting('health', h);
  for (let i = 1; i <= 3; i++) await H.log('bp', 150, { value2: 95, date: U.addDays(U.today(), -i) });
  for (let i = 20; i <= 22; i++) { await H.log('sleep', 8, { date: U.addDays(U.today(), -i) }); await H.log('mood', 5, { date: U.addDays(U.today(), -i) }); }
  return { patterns: H.patterns().map(p => p.text), flags: H.flags().map(f => f.text) };
});
ok(pf.patterns.some(t => /Mood averages 4.8 on days after 7 hours of sleep or more and 2 on the others/.test(t)), `sleep vs mood shows up as a pattern (${pf.patterns.join('; ')})`);
ok(pf.flags.some(t => /140\/90 or higher on 3/.test(t)), 'three high blood pressure readings are flagged for a doctor');

// ---------- Body follows the goal ----------
const body = await page.evaluate(async () => {
  const B = await import('./js/body.js'), H = await import('./js/health.js'), db = await import('./js/db.js');
  const lose = B.target();
  const h = H.get(); h.goals = [...h.goals, 'athletic']; await db.setSetting('health', h);
  const ath = B.target();
  h.goals = h.goals.filter(g => g !== 'athletic'); await db.setSetting('health', h);
  return { lose: { athletic: lose.athletic, kg: lose.kg, mode: lose.mode, kcal: lose.calories, tdee: B.profile().tdee }, ath: ath.athletic, goal: B.forAI().goal };
});
ok(!body.lose.athletic && body.lose.kg === 72 && body.lose.mode === 'cut' && body.lose.kcal < body.lose.tdee, `Body aims at the goal weight (72 kg, ${body.lose.kcal} kcal under a ${body.lose.tdee} burn), not an athletic target`);
ok(body.ath === true, 'the athletic target is still there for the "Athletic body" goal');
ok(/Lose weight to 72 kg/.test(body.goal), 'the assistant sees the person\'s own goal');
await page.evaluate(() => { location.hash = 'body'; });
await page.waitForSelector('.goal');
const bodyText = await page.textContent('#view');
ok(/weight goal/i.test(bodyText) && !/athletic/i.test(bodyText) && !(await page.locator('.card.train').count()), 'the Body screen shows a weight goal, no athletic goal or training plan');
await shot(page, 'health-body');
await page.evaluate(() => { location.hash = 'diet'; });
await page.waitForSelector('.food-add');
ok(await page.locator('.htabs [data-htab="diet"].on').count() === 1 && await page.locator('.food-add button').count() === 3, 'Food sits in Health with M1\'s photo, library and type tiles');
await shot(page, 'health-food');

// ---------- AI tools ----------
const ai = await page.evaluate(async () => {
  const T = await import('./js/ai/tools.js');
  const names = T.toolDefinitions.map(t => t.name);
  const a = await T.runTool('log_health', { metric: 'stress', value: 2 });
  const b = await T.runTool('log_health', { medicine: 'vitamin', time: '09:00' });
  const c = await T.runTool('set_health_plan', { metrics: [{ id: 'water', target: 7, goal: 10 }], custom: [{ name: 'Stretching', unit: 'min', target: 5, goal: 15 }] });
  const d = await T.runTool('get_health', {});
  const e = await T.runTool('log_health', { metric: 'stretching', value: 6 });
  return { names, a, b, c: c.metrics?.find(m => m.id === 'water') || c, d: { goals: d.goals, flags: d.flags.length, meds: d.medicines.length }, e };
});
ok(['get_health', 'log_health', 'set_health_plan', 'get_cvt'].every(n => ai.names.includes(n)), 'the assistant has the health and CVT tools');
ok(ai.a.ok && ai.b.taken === true && ai.b.time === '09:00', 'log_health logs a scale and ticks a dose');
ok(ai.c.target === 7 && ai.c.goal === 10 && ai.e.ok, 'set_health_plan changes a target and adds an own metric the AI can log');
ok(ai.d.goals.includes('Lose weight') && ai.d.flags > 0 && ai.d.meds === 2, 'get_health gives goals, flags and medicines');

// ---------- CVT ----------
const cvt = await page.evaluate(async () => {
  // a workout as CVT saves it, in CVT's own database
  const start = Date.now() - 30 * 60000;
  await new Promise((res, rej) => {
    const r = indexedDB.open('yaver-m3-cvt', 2);
    r.onupgradeneeded = () => { for (const s of ['sessions', 'examples', 'clips', 'captures']) r.result.createObjectStore(s, { keyPath: 'id', autoIncrement: s !== 'sessions' && s !== 'captures' }); r.result.createObjectStore('references', { keyPath: 'exercise' }); };
    r.onsuccess = () => { const tx = r.result.transaction('sessions', 'readwrite'); tx.objectStore('sessions').put({ id: 'w1', start, end: start + 25 * 60000, source: 'camera', sets: [
      { exercise: 'push_up', reps: 12, clean: 9, score: 78, faults: { hip_sag: 3 }, repList: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, score: 78, clean: i < 9, bottom: 85, top: 170, ecc: 1.4, con: 0.9, faults: i >= 9 ? [{ key: 'hip_sag' }] : [] })) },
      { exercise: 'pull_up', reps: 5, clean: 5, score: 88, faults: {}, repList: [] },
      { exercise: 'squat', reps: 20, clean: 18, score: 85, faults: {}, repList: [] },
    ] }); tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = () => rej(tx.error); };
    r.onerror = () => rej(r.error);
  });
  const CV = await import('./js/cvt.js'), H = await import('./js/health.js'), T = await import('./js/ai/tools.js');
  const n = await CV.refresh();
  const again = await CV.refresh();
  const g = await T.runTool('get_cvt', {});
  return { n, again, rows: CV.workouts().length, active: H.valueOn('active'), push: CV.exercise('push_up'), chest: CV.setsThisWeek().chest, ai: g.workouts };
});
ok(cvt.n === 1 && cvt.again === 0 && cvt.rows === 1, 'a CVT workout is copied into M III once (synced store)');
ok(cvt.active === 25, `CVT's 25 minutes count as today's active minutes (${cvt.active})`);
ok(cvt.push.lastBestSet === 9 && cvt.push.sessions === 1 && cvt.chest === 1 && cvt.ai === 1, 'CVT progress, muscle sets and get_cvt work');
await page.evaluate(() => { location.hash = 'cvt'; });
await page.waitForSelector('.cvt-ex');
ok(await page.locator('.cvt-ex').count() === 3 && /Computer vision trainer/.test(await page.textContent('h1')), 'the CVT tab lists each exercise with its next step');
await shot(page, 'health-cvt');
await page.evaluate(() => { location.hash = 'body'; });
await page.waitForSelector('.goal');
ok(await page.locator('.card.muscles').count() === 1, 'CVT sets light the muscle map in Body even without a training goal');
ok(!errors.length, `no console errors${errors.length ? `\n  ${errors.join('\n  ')}` : ''}`);

// the CVT app itself
const cv = await ctx.newPage();
const cvErr = [];
cv.on('pageerror', e => cvErr.push(e.message));
await cv.goto(base + 'cvt/');
await cv.waitForTimeout(1200);
const title = await cv.title();
const text = await cv.textContent('body');
ok(title === 'CVT' && /Computer vision trainer/.test(text) && !/CaliCoach/.test(text), 'CVT opens under its new name');
ok(await cv.getAttribute('.back-home', 'href') === '../#cvt', 'CVT\'s back button returns to Health → CVT');
ok(!cvErr.length, `CVT page: no script errors${cvErr.length ? `\n  ${cvErr.join('\n  ')}` : ''}`);
await shot(cv, 'cvt-app');

await browser.close();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
