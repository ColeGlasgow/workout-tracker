import { test, expect } from '@playwright/test';
import { BlobsServer } from '@netlify/blobs/server';

// Home list order. Fri (3) and Mon (7) are rest days and don't open.
const DAY = { tue: 0, wed: 1, thu: 2, sat: 4, sun: 5, fullBody: 6 };
const WED = '2026-10-14T06:10:00', SAT = '2026-10-17T09:00:00';
const at = d => Date.parse(d + 'T12:00');

// Opens the app on a fresh phone at a fixed time. `store` seeds localStorage once, so it survives reloads.
// `install` gives the page a controllable clock (for the rest timer and the backup delay).
async function open(page, { time = WED, store = {}, install = false } = {}) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());  // same fallback font on every run
  if (install) await page.clock.install({ time: new Date(time) });
  else await page.clock.setFixedTime(new Date(time));
  await page.addInitScript(s => {
    if (sessionStorage.seeded) return;
    sessionStorage.seeded = 1; localStorage.clear();
    for (const k in s) localStorage.setItem(k, typeof s[k] === 'string' ? s[k] : JSON.stringify(s[k]));
  }, store);
  await page.goto('/');
  await expect(page.locator('.dy').first()).toBeVisible();
  if (install) await page.clock.pauseAt(new Date(Date.parse(time) + 5000));
  return errors;
}
const day = (page, n) => page.locator('.dy').nth(n).click();
const back = page => page.locator('.wb').click();
const TAB = ['Train', 'Dashboard', 'Profile', 'Calendar'];
const tab = (page, n) => page.locator('.ni', { hasText: TAB[n] }).click();
const row = (page, lift, set) => page.locator(`#r_${lift.replace(/\W/g, '')}_${set}`);
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('rf5') || '{}'));
async function log(page, lift, set, lb, reps) {
  const r = row(page, lift, set);
  await r.locator('input').nth(0).fill(String(lb));
  await r.locator('input').nth(1).fill(String(reps));
  await r.locator('.sc').click();
}

// Last week (W1) every incline set hit the top of the 6-10 range; this week is W2.
const lastWeek = { rf5w: '1', rf5: Object.fromEntries([10, 10, 11, 10].map((r, i) =>
  [`0.push.Incline DB Press.${i}`, { w: '60', r: String(r), d: true }])) };
// Six bench sessions; Oct 4 was the deload (week 8 of cycle 1), and today is cycle 2.
const bench = { rf5c: '1', rf5: Object.fromEntries([[0, 205, '09-06'], [1, 210, '09-13'], [2, 215, '09-20'], [3, 220, '09-27'], [7, 185, '10-04'], [8, 230, '10-11']]
  .map(([w, lb, d]) => [`${w}.push.Barbell Bench Press.0`, { w: String(lb), r: '5', d: true, t: at('2026-' + d) }])) };

// A Wednesday in cycle 2, and one in cycle 3 (its lifts start 2027-01-19)
for (const time of [WED, '2027-01-20T06:10:00'])
test(`every screen loads without errors, sideways scrolling or clipped cards · ${time.slice(0, 10)}`, async ({ page }) => {
  const errors = await open(page, { time, store: lastWeek });  // saved sets, so the add-weight cue shows too
  // nothing may be wider than the screen, and nothing inside a lift's card may overflow it
  const fits = async () => expect(await page.evaluate(() =>
    [document.documentElement, document.querySelector('.v.on'), ...document.querySelectorAll('.v.on .ex, .v.on .exh, .v.on .exa')]
      .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.id || e.className))).toEqual([]);
  await fits();
  for (const n of Object.values(DAY)) {
    await day(page, n);
    await expect(page.locator('.ex').first()).toBeVisible();
    await fits();
    await back(page);
  }
  for (const n of [1, 2, 3]) { await tab(page, n); await fits() }
  expect(errors).toEqual([]);
});

test('the week starts Tuesday and marks today', async ({ page }) => {
  await open(page);
  await expect(page.locator('.dy-nm')).toHaveText([/^Tue · Upper A/, /^Wed · Legs/, /^Thu · /, /^Fri · /,
    /^Sat · Heavy Legs/, /^Sun · Heavy Upper/, /^Sat or Sun · Full Body/, /^Mon · /]);
  await expect(page.locator('.dy.today .dy-nm')).toHaveText([/^Wed/]);
});

test('Saturday offers both weekend options', async ({ page }) => {
  await open(page, { time: SAT });
  await expect(page.locator('.dy.today .dy-nm')).toHaveText([/^Sat · Heavy Legs/, /^Sat or Sun · Full Body/]);
});

test('typing alone never logs a set; tapping the circle logs the target', async ({ page }) => {
  await open(page, { store: lastWeek });
  await day(page, DAY.tue);
  const r = row(page, 'Incline DB Press', 0), [lb, reps] = [r.locator('input').nth(0), r.locator('input').nth(1)];
  await reps.pressSequentially('1');
  await expect(r).not.toHaveClass(/\bdn\b/);
  await reps.fill('');
  await r.locator('.sc').click();
  await expect(r).toHaveClass(/\bdn\b/);
  await expect(lb).toHaveValue('65');  // last week's best 60×11 is past the top of 6-10, so up a step
  await expect(reps).toHaveValue('8');  // the bottom of 8-10
  expect((await saved(page))['1.push.Incline DB Press.0']).toMatchObject({ w: '65', r: '8', d: true });
});

test('a filled-in row logs itself once you leave the box', async ({ page }) => {
  await open(page, { install: true });
  await day(page, DAY.tue);
  const r = row(page, 'Incline DB Press', 0), [lb, reps] = [r.locator('input').nth(0), r.locator('input').nth(1)];
  await lb.fill('60');
  await lb.blur();
  await expect(r).not.toHaveClass(/\bdn\b/);  // reps still empty
  await reps.pressSequentially('1');
  await expect(r).not.toHaveClass(/\bdn\b/);  // still typing: the 1 of 10
  await reps.pressSequentially('0');
  await r.locator('.sc').click();  // out of habit: leaving the box logs it, and this tap must not undo it
  await expect(r).toHaveClass(/\bdn\b/);
  await expect(page.locator('#tN')).toHaveText('Next: Weighted Pull-Ups · set 1');
  expect((await saved(page))['0.push.Incline DB Press.0']).toMatchObject({ w: '60', r: '10', d: true });
});

// Cole trains at ~1 RIR every week (1.5 on STR lifts). Worked by hand: Epley max from last time's best set
// = lb × (1 + (reps + 1 to beat it + RIR left) / 30), then the reps that leaves at this week's RIR.
test('targets come from last time’s best set, one rep better', async ({ page }) => {
  const set = (lift, i, w, r) => [`0.${lift}.${i}`, { w, r, d: true }];
  await open(page, { store: { rf5w: '1', rf5: Object.fromEntries([
    set('push.Incline DB Press', 0, '60', '10'),   // best: 60 would be 11, past the top → 65 × 8
    set('push.Incline DB Press', 1, '60', '8'),    // two reps down on set 2 last time → set 2 on aim two lower, but a step up starts at the bottom of 8-10: 65 × 8
    set('push.Incline DB Press', 2, '60', '135'),  // a weight typed into the reps box: ignored
    set('push.Seated Cable Row', 0, '100', '9'),   // in range → same weight, one more rep
    set('push.Face Pulls', 0, '20', '20'),         // top of 12-20 → 25; Epley says 11 but a step up starts at 12
    set('push.Cable Flyes (Low→High)', 0, '20', '30'),  // far past the top of 12-15: still only one step, 25
    set('pull.Weighted Pull-Ups', 0, '25', '10'),  // 197 lb bodyweight + 25 → +30 × 10
    set('legs.Smith Squat', 0, '235', '12'),       // the work-gym Smith loads in 10s → 245, not 240
    set('pull.Dips', 0, '', '12'),                 // the top of 8-12 at bodyweight → 5 lb on the belt
    set('pull.Dips', 1, '', '10')]) } });
  const want = async (lift, i, lb, reps) => {
    const [w, r] = [0, 1].map(n => row(page, lift, i).locator('input').nth(n));
    await expect(w).toHaveAttribute('placeholder', lb);
    await expect(r).toHaveAttribute('placeholder', reps);
  };
  await day(page, DAY.tue);
  for (const [i, reps] of [[0, '8'], [1, '8'], [2, '8'], [3, '8']]) await want('Incline DB Press', i, '65', reps);
  await expect(page.locator('#p_InclineDBPress_0')).toHaveText('prev 60 × 10 · target 65 × 8 (+5 lb)');
  await expect(page.locator('#p_InclineDBPress_2')).toHaveText('target 65 × 8 (+5 lb)');
  await want('Seated Cable Row', 0, '100', '10');
  await want('Face Pulls', 0, '25', '12');
  await want('Cable Flyes (Low→High)', 0, '25', '15');
  await want('Weighted Pull-Ups', 0, '30', '10');
  await back(page);
  await day(page, DAY.thu);
  await want('Dips', 0, '5', '12');
  await want('Dips', 1, '5', '10');
  await back(page);
  await day(page, DAY.wed);
  await want('Smith Squat', 0, '245', '11');
});

test('targets follow the sets you just did', async ({ page }) => {
  await open(page, { store: lastWeek });  // W1 best 60 × 11 → W2 top target 65 × 9
  await day(page, DAY.tue);
  const want = async (i, lb, reps) => {
    await expect(row(page, 'Incline DB Press', i).locator('input').nth(0)).toHaveAttribute('placeholder', lb);
    await expect(row(page, 'Incline DB Press', i).locator('input').nth(1)).toHaveAttribute('placeholder', reps);
  };
  await log(page, 'Incline DB Press', 0, 70, 8);  // went heavier than 65 and still got 8: stronger than last week
  await want(1, '70', '8');
  await expect(page.locator('#p_InclineDBPress_1')).toHaveText('prev 60 × 10 · target 70 × 8 (+10 lb)');
  await log(page, 'Incline DB Press', 1, 70, 4);  // too heavy: 4 reps
  await want(2, '60', '10');
});

test('warm-ups ramp up to set 1 with the plates for each side', async ({ page }) => {
  await open(page, { time: SAT, store: lastWeek });
  await day(page, DAY.sat);
  const wu = page.locator('#w_BarbellBackSquat');
  await expect(wu).toHaveText('Warm-up · type set 1’s weight');  // never squatted here: no target yet
  await row(page, 'Barbell Back Squat', 0).locator('input').nth(0).fill('225');
  await expect(wu.locator('.wul')).toHaveText('Warm-up · bar × 10 first · plates a side');
  await expect(wu.locator('.wuc b')).toHaveText(['115 × 5', '155 × 3', '195 × 1', '225']);
  await expect(wu.locator('.wuc i')).toHaveText(['35', '45+10', '45+25+5', '45+45']);
  await back(page);
  await day(page, DAY.tue);
  await expect(page.locator('#w_InclineDBPress .wuc b')).toHaveText(['35 × 8', '50 × 4', '65']);  // from the 65 target
  await expect(page.locator('#w_WeightedPullUps .wuc b')).toHaveText(['BW × 5']);
});

test('a new week starts on its own once the last one has sets', async ({ page, context }) => {
  const one = (w, d) => ({ [`${w}.push.Incline DB Press.0`]: { w: '60', r: '10', d: true, t: at(d) } });
  await open(page, { store: { rf5w: '0', rf5: one(0, '2026-10-11') } });  // Sunday, before this Tuesday
  await expect(page.locator('.si.on')).toHaveText('W2');
  await expect(page.locator('#toast')).toHaveText('Week 2 started');
  const same = await context.newPage();
  await open(same, { store: { rf5w: '0', rf5: one(0, '2026-10-13') } });  // this Tuesday: still this week
  await expect(same.locator('.si.on')).toHaveText('W1');
  const dl = await context.newPage();
  await open(dl, { store: { rf5w: '7', rf5: one(7, '2026-10-11') } });  // deload done → next cycle
  await expect(dl.locator('.si.on')).toHaveText('W1');
  await expect(dl.locator('#v_home .hd-s')).toHaveText("Cole's Training · Cycle 2");
});

test('weekly weigh-ins give a trend, not one noisy week against another', async ({ page }) => {
  const rf5h = { '2026-09-22': { weight: 196.0 }, '2026-09-29': { weight: 196.6 }, '2026-10-06': { weight: 196.2 } };
  await open(page, { store: { rf5h } });
  await tab(page, 1);
  const card = page.locator('.gc', { hasText: 'Body' });
  await expect(card).toContainText('1 more weekly weigh-in unlocks your gain rate');
  await tab(page, 0);
  await page.evaluate(() => { const h = JSON.parse(localStorage.rf5h); h['2026-10-13'] = { weight: 197.1 }; localStorage.rf5h = JSON.stringify(h) });
  await page.reload();
  await tab(page, 1);
  await expect(card).toContainText('197.1');  // last weigh-in, Oct 13
  await expect(card).toContainText('+1.2');   // line fit by hand: 0.041 lb a day
  await expect(card).toContainText('On track');
});

test('the add-weight cue shows only when a target goes up', async ({ page }) => {
  await open(page, { store: lastWeek });
  await day(page, DAY.tue);
  await expect(page.locator('#e_InclineDBPress .exp.up')).toHaveText('↑ ADD 5 LB');
  await expect(page.locator('#e_WeightedPullUps .exp.up')).toHaveCount(0);
});

test('hang cleans build up to last time’s top sets, and a light first set doesn’t pull the rest down', async ({ page }) => {
  const set = (i, w) => [`0.heavy.Hang Clean (Technique).${i}`, { w, r: '3', d: true }];
  await open(page, { time: SAT, store: { rf5w: '1', rf5: Object.fromEntries([155, 175, 185, 205, 210].map((w, i) => set(i, String(w)))) } });
  await day(page, DAY.sat);
  const want = async ws => { for (const [i, w] of ws) await expect(row(page, 'Hang Clean (Technique)', i).locator('input').first()).toHaveAttribute('placeholder', w) };
  await want([[0, '155'], [1, '175'], [2, '190'], [3, '205'], [4, '210']]);
  await expect(page.locator('#e_HangCleanTechnique .exp.up')).toHaveCount(0);
  await log(page, 'Hang Clean (Technique)', 0, 135, 3);
  await want([[1, '175'], [2, '190'], [3, '205'], [4, '210']]);
  await log(page, 'Hang Clean (Technique)', 2, 190, 3);
  await expect(page.locator('#tT')).toHaveText('2:00');  // longer rest before the top sets
});

test('Hold keeps the weight; a pain note holds it by itself; tapping it off lets it go up', async ({ page }) => {
  const s = (k, w, r) => [k, { w, r, d: true, t: at('2026-10-07') }];
  await open(page, { store: { rf5w: '1', rf5n: { '0.push.Seated Cable Row': { d: '2026-10-07', r: 'Elbow pain', n: '', u: 1 } }, rf5: Object.fromEntries([
    s('0.push.Seated Cable Row.0', '100', '12'), s('0.push.Face Pulls.0', '50', '20'), s('0.push.Face Pulls.1', '45', '15'),
    s('0.push.Cable Lateral Raise.0', '15', '20')]) } });
  await day(page, DAY.tue);
  const ex = id => page.locator('#e_' + id), ph = async (lift, i, w, r) => {
    const x = row(page, lift, i).locator('input');
    await expect(x.nth(0)).toHaveAttribute('placeholder', w); await expect(x.nth(1)).toHaveAttribute('placeholder', r);
  };
  await ph('Seated Cable Row', 0, '100', '12');
  await ex('SeatedCableRow').getByText('Holding · pain').click();
  await ph('Seated Cable Row', 0, '105', '11');
  await ph('Face Pulls', 0, '55', '16');
  await ph('Face Pulls', 1, '45', '16');                      // a lighter second set builds on itself
  await ex('FacePulls').getByText('Hold', { exact: true }).click();
  await ph('Face Pulls', 0, '50', '20');
  await ph('Cable Lateral Raise', 0, '15', '20');             // held by the program
  await page.reload();
  await day(page, DAY.tue);
  await expect(ex('FacePulls').locator('.hdo')).toHaveText('Holding');
  await ex('CableLateralRaise').locator('.hdo').click();
  await ph('Cable Lateral Raise', 0, '17.5', '14');           // cables step 2.5 lb
});

test('reps alone log a set at the target weight, and the weight can still be corrected', async ({ page }) => {
  await open(page, { store: lastWeek });
  await day(page, DAY.tue);
  const r = row(page, 'Incline DB Press', 0), [lb, reps] = [r.locator('input').nth(0), r.locator('input').nth(1)];
  await reps.fill('9'); await reps.blur();
  await expect(r).toHaveClass(/\bdn\b/);
  await expect(lb).toHaveValue('65');
  await lb.fill('70'); await lb.blur();
  expect((await saved(page))['1.push.Incline DB Press.0']).toMatchObject({ w: '70', r: '9', d: true });
});

test('dips keep their bodyweight sessions in History once the belt goes on', async ({ page }) => {
  await open(page, { store: { rf5w: '2', rf5: { '0.pull.Dips.0': { w: '', r: '15', d: true, t: at('2026-10-01') }, '1.pull.Dips.0': { w: '10', r: '10', d: true, t: at('2026-10-08') } } } });
  await day(page, DAY.thu);
  await page.locator('#e_Dips .swb', { hasText: 'History' }).click();
  await expect(page.locator('#e_Dips .hsr')).toHaveText([/10×10/, /BW×15/]);
  await log(page, 'Dips', 0, 10, 11);
  await expect(row(page, 'Dips', 1).locator('input').first()).toHaveAttribute('placeholder', '10');
});

test('week 7 rolls straight into the next cycle, and a tapped deload still waits for its own sets', async ({ page }) => {
  await open(page, { store: { rf5w: '6', rf5: { '6.push.Face Pulls.0': { w: '50', r: '15', d: true, t: at('2026-10-11') } } } });
  await expect(page.locator('.si.on')).toHaveText('W1');
  await expect(page.locator('#v_home .hd-s')).toHaveText("Cole's Training · Cycle 2");
  await day(page, DAY.tue);
  await expect(row(page, 'Face Pulls', 0).locator('input').first()).toHaveAttribute('placeholder', '50');  // reaches past the empty deload week
});

test('lifts logged under the wrong name move to the right one, only where they belong', async ({ page }) => {
  const s = w => ({ w, r: '15', d: true, t: at('2026-12-29') });
  await open(page, { time: '2026-12-30T12:00:00', store: { rf5c: '1', rf5w: '4', rf5: { '5.full.Lateral Raises.0': s('30'), '10.full.Lateral Raises.0': s('10'),
    '8.push.Lateral Raises.0': s('30'), '12.push.Lateral Raises.0': s('30'), '10.heavy.Lateral Raises.0': s('30'), '12.pull.Hanging Leg Raises.0': s('10'),
    '1.pull.Hanging Leg Raises.0': s('0'), '12.push.Machine Chest Press.0': s('145') } } });
  expect(Object.keys(await saved(page)).sort()).toEqual(['1.pull.Hanging Leg Raises.0', '10.full.Cable Lateral Raise.0', '10.heavy.Lateral Raises.0', '12.pull.Decline Sit-Up.0',
    '12.push.Cable Lateral Raise.0', '12.push.Machine Chest Press.0', '5.full.Lateral Raises.0', '8.push.Lateral Raises.0']);
  await day(page, DAY.tue);
  await expect(row(page, 'Machine Chest Press', 0)).toHaveClass(/\bdn\b/);  // this week was done on the machine
  await back(page);
  await page.locator('.si').nth(5).click();
  await day(page, DAY.tue);
  await expect(page.locator('#e_CableFlyesLowHigh')).toBeVisible();
});

test('body fat logs with the weight, and its first reading restarts the weight trend', async ({ page }) => {
  const posts = [];
  await page.route('**/api/health', r => { if (r.request().method() === 'POST') posts.push(r.request().postDataJSON()); r.fulfill({ json: {} }) });
  await page.route('**/api/log', r => r.fulfill({ json: {} }));
  const rf5h = Object.fromEntries(['09-15', '09-22', '09-29', '10-06'].map((d, i) => ['2026-' + d, { weight: 196 + i }]));
  await open(page, { store: { rf5h, rf5k: 'test-key-0123456789abcdef' } });
  await tab(page, 1);
  const card = page.locator('.gc', { hasText: 'Body ·' });
  await expect(card).toContainText('+4.3');
  await page.locator('#wIn').fill('203.4');
  await page.locator('#bIn').fill('14.2');
  await card.getByRole('button', { name: 'Log' }).click();
  await expect(card).toContainText('14.2%');
  await expect(card).toContainText('3 more weekly weigh-ins');
  expect(posts.at(-1)).toEqual({ date: '2026-10-14', weight: 203.4, bodyFat: 14.2 });
});

test('the run season drops the winter work and cuts leg sets, and race week’s Sunday has no legs', async ({ page }) => {
  await open(page, { time: '2027-03-17T12:00:00' });
  const P = await page.evaluate(() => ({ names: PG.filter(d => d.sc).flatMap(d => d.sc.flatMap(s => s.ex)).map(e => e.nm), legs: PG.find(d => d.id === 'legs').sc.flatMap(s => s.ex).map(e => e.s), last: plan('2027-05-30').lift.id }));
  for (const nm of ['Jump Rope', 'SkiErg Intervals', '4×4 Intervals', 'Sled Push', 'Farmer’s Carry']) expect(P.names).not.toContain(nm);
  expect(P.legs).toEqual([2, 2, 2, 2, 3]);
  expect(P.last).toBe('full');
  await tab(page, 1);
  await expect(page.locator('.rbl')).toHaveText('0 / 69 sets');  // only the days this week holds
});


test('the rest timer alternates superset partners and keeps real time', async ({ page }) => {
  await open(page, { install: true });
  await day(page, DAY.tue);
  await log(page, 'Incline DB Press', 0, 60, 8);
  await expect(page.locator('#tN')).toHaveText('Next: Weighted Pull-Ups · set 1');
  await expect(page.locator('#tT')).toHaveText('1:15');
  await log(page, 'Weighted Pull-Ups', 0, 25, 8);
  await expect(page.locator('#tN')).toHaveText('Next: Incline DB Press · set 2');
  await page.clock.runFor(60_000);
  await expect(page.locator('#tT')).toHaveText('0:15');
  await page.clock.runFor(20_000);
  await expect(page.locator('#tmr')).not.toHaveClass(/\bon\b/);
});

test('a swap lasts one week and logs under its own name', async ({ page }) => {
  await open(page, { time: SAT, store: { rf5w: '1' } });
  await day(page, DAY.sat);
  const ex = page.locator('#e_SeatedLegCurl');
  await ex.locator('.swb', { hasText: 'Swap' }).click();
  await ex.locator('.swl button', { hasText: 'Lying Leg Curl' }).click();
  await expect(page.locator('#e_LyingLegCurl .exn')).toHaveText('Lying Leg Curl');
  await log(page, 'Lying Leg Curl', 0, 110, 10);
  await expect(page.locator('#tN')).toHaveText('Next: Reclined Leg Extension · set 1');
  expect(Object.keys(await saved(page))).toContain('1.heavy.Lying Leg Curl.0');
  await back(page);
  await page.locator('.si').nth(2).click();
  await day(page, DAY.sat);
  await expect(page.locator('#e_SeatedLegCurl')).toBeVisible();
});

test('Thursday’s triceps lift is the overhead cable extension; the week logged as pushdowns keeps them', async ({ page }) => {
  await open(page, { store: { rf5c: '1', rf5w: '1' } });  // week 9
  await day(page, DAY.thu);
  await expect(page.locator('#e_TricepsPushdown .exn')).toHaveText('Triceps Pushdown');
  await back(page);
  await page.locator('.si').nth(2).click();
  await day(page, DAY.thu);
  await expect(page.locator('#e_OverheadCableExtension .exn')).toHaveText('Overhead Cable Extension');
  await expect(page.locator('#e_OverheadCableExtension .swl button').nth(1)).toHaveText('Triceps Pushdown');
});

test('Full Body shares history with the weekend days', async ({ page }) => {
  await open(page, { time: SAT });
  await day(page, DAY.fullBody);
  await log(page, 'Barbell Back Squat', 0, 235, 5);
  await back(page);
  await day(page, DAY.sat);
  await expect(row(page, 'Barbell Back Squat', 0)).toHaveClass(/\bdn\b/);
});

test('the chosen week is remembered and the deload starts the next cycle', async ({ page }) => {
  await open(page);
  await page.locator('.si').nth(2).click();
  await page.reload();
  await expect(page.locator('.si.on')).toHaveText('W3');
  await page.locator('.si').last().click();
  await page.locator('.nc').click();
  await expect(page.locator('#v_home .hd-s')).toHaveText("Cole's Training · Cycle 2");
  await expect(page.locator('.si.on')).toHaveText('W1');
});

test('progress history scores each session and leaves deloads out of the trend', async ({ page }) => {
  await open(page, { store: bench });
  await tab(page, 1);
  const lift = page.locator('.lp').first();
  await expect(lift).toContainText('Barbell Bench Press');
  await expect(lift).toContainText('5 sessions · +29 lb');  // 205×5 → 230×5, Epley estimated max
  await expect(lift.locator('.lpv')).toHaveText(/^268/);
  await tab(page, 0);
  await day(page, DAY.sun);
  await page.locator('#e_BarbellBenchPress .swb', { hasText: 'History' }).click();
  const rows = page.locator('#e_BarbellBenchPress .hsr');
  await expect(rows).toHaveCount(6);
  await expect(rows.nth(1)).toContainText('Oct 4 · DL');
});

test('the estimated max holds through a lighter day and scores pull-ups on added weight alone', async ({ page }) => {
  const s = (w, lift, lb, r, d) => [`${w}.${lift}.0`, { w: String(lb), r: String(r), d: true, t: at('2026-' + d) }];
  await open(page, { store: { rf5w: '3', rf5h: { '2026-09-01': { weight: 200 } }, rf5: Object.fromEntries([
    s(0, 'push.Barbell Bench Press', 225, 6, '09-06'),   // 270
    s(1, 'push.Barbell Bench Press', 230, 5, '09-13'),   // 268: more weight, one rep fewer
    s(2, 'push.Barbell Bench Press', 205, 5, '09-20'),   // 239: a bad day
    s(0, 'pull.Weighted Pull-Ups', 40, 10, '09-08')]) } });  // +40 × 10 → 53, bodyweight left out
  await tab(page, 1);
  const lift = nm => page.locator('.lp', { hasText: nm });
  await expect(lift('Barbell Bench Press').locator('.lpv')).toHaveText(/^270/);
  await expect(lift('Barbell Bench Press')).not.toContainText('−');
  await expect(lift('Weighted Pull-Ups').locator('.lpv')).toHaveText(/^53/);
});

test('restoring a backup lets only clean numbers in', async ({ page }) => {
  await open(page);
  await tab(page, 2);
  const file = '{"data":{"0.push.Dips.0":{"w":"\\"><img src=x onerror=alert(1)>","r":"9","d":true},'
    + '"0.push.Incline DB Press.0":{"w":"60","r":"10","d":true},"__proto__":{"w":1},"not a key":{"w":1}}}';
  await page.locator('input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await expect(page.locator('#toast')).toHaveText('Restored 2 sets');
  const s = await saved(page);
  expect(s['0.push.Dips.0']).toEqual({ w: '', r: '9', d: true });
  expect(Object.keys(s)).toHaveLength(2);
});

test('the log repairs: three typed-wrong sets and the chest press machine’s old name, and a restore can’t undo them', async ({ page }) => {
  const s = (w, r) => ({ w, r, d: true, t: at('2026-12-08') });
  const old = { '0.legs.Smith RDL.2': s('135', '135'), '4.heavy.Standing Calf Raises.2': s('185', '185'), '9.legs.Leg Extension.2': s('15', '150'),
    '9.push.Incline DB Fly.0': s('140', '15'), '9.push.Incline DB Fly.1': s('140', '13'), '9.legs.Leg Extension.0': s('150', '15') };
  await open(page, { time: '2026-12-11T09:00:00', store: { rf5c: '1', rf5w: '1', rf5: old } });
  const fixed = { '0.legs.Smith RDL.2': s('135', '12'), '4.heavy.Standing Calf Raises.2': s('185', '15'), '9.legs.Leg Extension.2': s('150', '15'),
    '9.push.Machine Chest Press.0': s('140', '15'), '9.push.Machine Chest Press.1': s('140', '13'), '9.legs.Leg Extension.0': s('150', '15') };
  expect(await saved(page)).toEqual(fixed);
  await day(page, DAY.tue);
  await expect(row(page, 'Machine Chest Press', 1).locator('input').nth(1)).toHaveValue('13');
  await back(page);
  await tab(page, 2);
  await page.locator('input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ data: old })) });
  await expect(page.locator('#toast')).toContainText('Restored');
  expect(await saved(page)).toEqual(fixed);
});

test('drop box: shows Garmin numbers, flags a short night and backs up each set', async ({ page }) => {
  const puts = [], keys = new Set();
  await page.route('**/api/health', r => { keys.add(r.request().headers()['x-lift-key']); r.fulfill({ json: { '2026-10-14': { sleep: 5.2, weight: 197.4, rhr: 52 } } }) });
  await page.route('**/api/log', r => {
    const put = r.request().method() === 'PUT';
    if (put) puts.push(r.request().postDataJSON());
    r.fulfill({ json: put ? { saved: true } : {} });
  });
  await open(page, { install: true, store: { rf5k: 'test-key-0123456789abcdef' } });
  await tab(page, 1);
  await expect(page.locator('.gc', { hasText: 'Body' })).toContainText('5.2');
  await tab(page, 0);
  await day(page, DAY.wed);
  await expect(page.locator('.bn.sn')).toContainText('Short night · 5.2 h');
  await log(page, 'Smith Squat', 0, 185, 10);
  await page.clock.runFor(2500);
  await expect.poll(() => puts.length).toBeGreaterThan(0);
  expect(Object.keys(puts.at(-1).data)).toContain('0.legs.Smith Squat.0');
  expect([...keys]).toEqual(['test-key-0123456789abcdef']);
});

test('the calendar shows the phases, what was done, what is planned and opt-in, and logs runs and cardio', async ({ page }) => {
  // Tuesday's session was logged on Mar 16; today is Monday Mar 22, the first week of running
  const t = Date.parse('2027-03-16T06:10:00');
  const store = { rf5c: '1', rf5: Object.fromEntries(['Incline DB Press', 'Seated Cable Row', 'Face Pulls']
    .map(nm => [`8.push.${nm}.0`, { w: '80', r: '7', d: true, t }])) };
  const errors = await open(page, { time: '2027-03-22T12:00:00', store });
  await expect(page.locator('.dy.today .dy-nm')).toContainText('Mon · Easy run · 3 mi');
  await expect(page.locator('.dy', { hasText: 'Upper A' }).locator('.dy-sb')).toContainText('after work: easy run 2 mi');
  await tab(page, 3);
  const cal = page.locator('#calB'), cell = d => cal.locator('.cd').nth(d - 1), detail = cal.locator('.cdd');
  const run = detail.locator('.sr'), log = async (mi, time) => {
    if (mi) await run.locator('input').nth(0).fill(mi);
    await run.locator('input').nth(1).fill(time);
    await run.locator('.sc').click();
  };
  await expect(cal.locator('.gct').first()).toHaveText('Road to DAM to DSM · 11 weeks');
  await expect(cal.locator('.phn').first()).toContainText('Run base');
  await expect(cal.locator('.phr', { hasText: 'Run base' }).locator('.phs')).toContainText('4 lifts · 4 runs · 1 opt-in a week');
  await expect(cal.locator('.cmt')).toHaveText('March 2027');
  await expect(cell(16)).toContainText('Up+ ✓');          // lift logged, with a run after work
  await expect(cell(17)).toHaveClass(/\bms\b/);            // planned, not logged, date passed
  await expect(cell(19)).toHaveText('19');                 // Friday is rest
  await expect(cell(20)).toContainText('Long+');           // long run, with the opt-in fifth lift
  await expect(cell(23)).toContainText('Up+');             // planned
  await expect(cell(23)).not.toHaveClass(/\bms\b/);
  await cell(16).click();
  await expect(detail).toContainText('Upper A ✓');
  await expect(detail).toContainText('80×7');
  await expect(detail).toContainText('After work · Easy run · 2 mi');
  await cell(20).click();
  await expect(detail).toContainText('Long run · 3 mi');
  await expect(detail).toContainText('Optional · Heavy Upper');
  await cell(23).click();
  await expect(detail).toContainText('Incline DB Press');
  await expect(detail.locator('input')).toHaveCount(0);    // nothing can be logged ahead of time
  await cell(22).click();
  await expect(detail).toContainText('Easy run · 3 mi');
  await expect(run.locator('input').first()).toHaveAttribute('placeholder', '3');  // the plan's miles, like a set's target
  await log('2', '1900');
  await expect(run).toHaveClass(/\bdn\b/);
  await expect(run.locator('input').nth(1)).toHaveValue('19:00');
  await expect(detail).toContainText('9:30 a mile');
  await expect(cell(22)).toContainText('Run ✓');
  await cal.getByRole('button', { name: 'Next month' }).click();
  await expect(cal.locator('.cmt')).toHaveText('April 2027');
  await cell(13).click();                                  // the first fast run
  await expect(detail).toContainText('Half build');
  await expect(detail).toContainText('After work · Fast run · 4 mi');
  await cal.locator('.phr', { hasText: 'cycle 2' }).click();
  await expect(cal.locator('.cmt')).toHaveText('December 2026');
  await expect(cell(7)).toHaveText('7');                   // winter: no running
  await cell(7).click();
  await expect(detail).toContainText('Easy Cardio');
  await log('', '3500');                                   // time alone is cardio
  await expect(run.locator('input').nth(1)).toHaveValue('35:00');
  await expect(cell(7)).toContainText('Cardio ✓');
  await cal.locator('.phr', { hasText: 'Race week' }).click();
  await expect(cal.locator('.cmt')).toHaveText('June 2027');
  await expect(cell(5)).toContainText('★');
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('.v.on')].filter(e => e.scrollWidth > e.clientWidth + 1).length)).toBe(0);
  expect(errors).toEqual([]);
});

test('a run is logged like a set: the plan’s miles, what was run, the time, and the circle', async ({ page }) => {
  const posts = [], H = () => page.evaluate(() => JSON.parse(localStorage.getItem('rf5h') || '{}'));
  await page.route('**/api/health', r => { if (r.request().method() === 'POST') posts.push(r.request().postDataJSON()); r.fulfill({ json: {} }) });
  await page.route('**/api/log', r => r.fulfill({ json: r.request().method() === 'PUT' ? { saved: true } : {} }));
  // Monday Mar 22 2027, the last day of the first week of running
  const errors = await open(page, { time: '2027-03-22T12:00:00', store: { rf5c: '1', rf5k: 'test-key-0123456789abcdef' } });
  // The week on the Train tab is the calendar's week: Saturday is the long run, with Heavy Upper as the opt-in lift
  await expect(page.locator('.dy .dy-nm')).toContainText(['Tue · Upper A', 'Wed · Legs', 'Thu · Shoulders, Arms + Lats', 'Fri · Active Recovery',
    'Sat · Long run · 3 mi', 'Sat · Optional · Heavy Upper', 'Sun · Full Body', 'Mon · Easy run · 3 mi']);
  await expect(page.locator('#dyL')).not.toContainText('one-day weekend');
  const card = page.locator('#woB .ex').last(), run = card.locator('.sr'), mi = run.locator('input').nth(0), time = run.locator('input').nth(1);
  await page.locator('.dy.today').click();                 // a run day opens like a lifting day, with the one card
  await expect(page.locator('#woT')).toHaveText('Easy run');
  await expect(card.locator('.exnt')).toBeVisible();       // how to run it shows without a tap
  await expect(mi).toHaveAttribute('placeholder', '3');
  await run.locator('.sc').click();                        // the circle with nothing typed takes the plan's miles
  await expect(run).toHaveClass(/\bdn\b/);
  await expect(mi).toHaveValue('3');
  expect((await H())['2027-03-22']).toEqual({ runMi: 3 });
  await time.pressSequentially('2545');                    // digits fill from the right
  await expect(time).toHaveValue('25:45');
  await time.blur();
  await expect(card.locator('.spv')).toHaveText('8:35 a mile');
  expect((await H())['2027-03-22']).toEqual({ runMi: 3, runMin: 25.75 });
  expect(posts.at(-1)).toEqual({ date: '2027-03-22', runMi: 3, runMin: 25.75 });
  await back(page);
  await expect(page.locator('.dy.today')).toHaveClass(/complete/);
  await page.locator('.dy.today').click();
  await expect(time).toHaveValue('25:45');
  await run.locator('.sc').click();                        // the circle again takes the run back off, here and in the drop box
  await expect(run).not.toHaveClass(/\bdn\b/);
  await expect(mi).toHaveValue('');
  expect((await H())['2027-03-22']).toEqual({});
  expect(posts.at(-1)).toEqual({ date: '2027-03-22', runMi: 0, runMin: 0 });
  await back(page);
  await day(page, DAY.tue);                                // a run after work is the last card of that day's lifting
  await expect(page.locator('#woB .sl').last()).toHaveText('After work');
  await expect(card.locator('.exn')).toHaveText('Easy run');
  await expect(card.locator('.exr')).toHaveText('2 mi · after work');
  await mi.fill('2.1');
  await time.fill('1730');
  await time.blur();                                       // both boxes filled: it logs itself, like a set
  await expect(run).toHaveClass(/\bdn\b/);
  expect((await H())['2027-03-16']).toEqual({ runMi: 2.1, runMin: 17.5 });
  await back(page);
  await page.locator('.dy', { hasText: 'Long run' }).click();
  await expect(page.locator('#woS')).toHaveText('Saturday, Mar 20 · 3 mi');
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('.v.on')].filter(e => e.scrollWidth > e.clientWidth + 1).length)).toBe(0);
  await back(page);
  await tab(page, 3);                                      // the Calendar shows the same row
  await page.locator('#calB .cd').nth(15).click();
  await expect(page.locator('#calB .cdd .sr input').nth(1)).toHaveValue('17:30');
  await expect(page.locator('#calB .cdd .spv')).toHaveText('8:20 a mile');
  expect(await page.evaluate(() => [tF('5'), tF('530'), tF('14105'), mmss(tM('1:41:05')), tM('24:30')])).toEqual(['0:05', '5:30', '1:41:05', '1:41:05', 24.5]);
  // Tuesday Mar 23: Thursday's run can be read but not logged yet
  await page.clock.setFixedTime(new Date('2027-03-23T06:00:00'));
  await page.reload();
  await day(page, DAY.thu);
  await expect(card.locator('.exr')).toHaveText('3 mi · after work');
  await expect(card.locator('input')).toHaveCount(0);
  // Race day is logged the same way
  await page.clock.setFixedTime(new Date('2027-06-05T06:00:00'));
  await page.reload();
  await expect(page.locator('.dy.today .dy-nm')).toContainText('Sat · DAM to DSM · 13.1 mi');
  await expect(page.locator('.dy .dy-nm')).toHaveCount(7);  // one lift, two runs, the race and three rest days: no weekend lifts
  await page.locator('.dy.today').click();
  await expect(mi).toHaveAttribute('placeholder', '13.1');
  expect(errors).toEqual([]);
});

test('cycle 3’s lifts start on January 19, and the calendar shows them before that', async ({ page }) => {
  // Monday Jan 18 2027, the last day of cycle 2. A sled push from last week is saved for when the sled shows up.
  const store = { rf5w: '1', rf5: { '0.heavy.Sled Push.0': { w: '180', r: '2', d: true } } };
  const errors = await open(page, { time: '2027-01-18T12:00:00', store });
  const lifts = page.locator('#woB .exn');
  await day(page, DAY.wed);
  await expect(lifts.first()).toHaveText('Smith Squat');
  await back(page);
  await tab(page, 3);
  const cal = page.locator('#calB'), detail = cal.locator('.cdd');
  await cal.locator('.cd').nth(12).click();                // Wed Jan 13, in cycle 2
  await expect(detail).toContainText('Smith Squat');
  await cal.locator('.cd').nth(19).click();                // Wed Jan 20, in cycle 3
  await expect(detail).toContainText('Bulgarian Split Squat');
  await expect(detail).not.toContainText('Smith Squat');
  await page.clock.setFixedTime(new Date('2027-01-19T06:00:00'));
  await page.reload();
  await day(page, DAY.wed);
  await expect(lifts).toHaveText(['Jump Rope', 'Bulgarian Split Squat', 'Single-Leg DB RDL', 'Single-Leg DB Calf Raise', 'Leg Curl', 'Leg Extension', 'Decline Sit-Up']);
  await expect(page.locator('#woB')).not.toContainText('Nordic');
  await back(page);
  await day(page, DAY.thu);
  await expect(lifts.nth(1)).toHaveText('Dips');           // bodyweight, as in cycle 2
  await back(page);
  await day(page, DAY.sat);
  // a carry or a sled holds last time's weight: 180 × 2 would otherwise read as "add 5 lb"
  await expect(row(page, 'Sled Push', 3).locator('input').first()).toHaveAttribute('placeholder', '180');
  await back(page);
  await day(page, DAY.sun);
  await expect(lifts.last()).toHaveText('4×4 Intervals');
  await expect(page.locator('#e_44Intervals input')).toHaveCount(0);  // instructions only, nothing to log
  // A lift's name is its row id and its saved key: none may repeat on a day, or match a swap offered that day
  expect(await page.evaluate(() => PG.filter(d => d.sc).flatMap(d => {
    const ex = d.sc.flatMap(s => s.ex), nm = ex.map(e => e.nm);
    return [...nm.filter((x, i) => !x || nm.indexOf(x) !== i), ...ex.flatMap(e => e.alt || []).filter(a => nm.includes(a))].map(x => d.id + ': ' + x);
  }))).toEqual([]);
  expect(errors).toEqual([]);
});

// Notes: rf5n, apart from the sets in rf5
const notes = page => page.evaluate(() => JSON.parse(localStorage.getItem('rf5n') || '{}'));
const DEC30 = '2026-12-30T12:00:00', wk13 = { rf5c: '1', rf5w: '4' };  // a Wednesday in week 5 of cycle 2 (absolute week 12)
const note = (d, r, n, u = at(d)) => ({ d, r, n, u });

test('a note on a lift: one tap for why a set was skipped, and it shows next time with its date', async ({ page }) => {
  const errors = await open(page, { store: { rf5w: '0', rf5: { '0.push.Face Pulls.0': { w: '40', r: '15', d: true, t: at('2026-10-13') } } } });
  await day(page, DAY.tue);
  const ex = page.locator('#e_FacePulls'), chip = ex.getByRole('button', { name: 'Machine taken' });
  await expect(chip).toBeHidden();
  await ex.locator('.ntp').click();
  expect((await chip.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await chip.click();
  await expect(chip).toHaveClass('on');
  await ex.locator('textarea').fill('Use the <b>long</b> rope & "sit"');
  // Wednesday's note about Tuesday's sets carries Tuesday's date
  expect((await notes(page))['0.push.Face Pulls']).toMatchObject({ d: '2026-10-13', r: 'Machine taken', n: 'Use the <b>long</b> rope & "sit"' });
  expect(Object.keys(await saved(page))).toEqual(['0.push.Face Pulls.0']);
  await back(page);
  await day(page, DAY.tue);
  await expect(ex.locator('textarea')).toHaveValue('Use the <b>long</b> rope & "sit"');  // this week's note opens with the card
  await expect(ex.locator('.ntl')).toHaveCount(0);
  await back(page);
  await day(page, DAY.thu);                                // Thursday's face pulls keep their own history
  await expect(ex.locator('.ntl')).toHaveCount(0);
  await back(page);
  await page.locator('.si').nth(2).click();                // two weeks on: the last note, however many weeks back
  await day(page, DAY.tue);
  await expect(ex.locator('.ntl')).toHaveText('Last note · Oct 13Skipped a set: Machine taken\nUse the <b>long</b> rope & "sit"');
  await expect(ex.locator('.ntl b')).toHaveCount(1);       // the text is escaped, not rendered
  await expect(ex.locator('textarea')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a swapped-in lift shows its own last note, not the planned lift’s', async ({ page }) => {
  await open(page, { time: SAT, store: { rf5w: '1', rf5n: { '0.heavy.Seated Leg Curl': note('2026-10-10', '', 'Planned one'), '0.heavy.Lying Leg Curl': note('2026-10-10', '', 'Stand-in one'),
    '0.legs.Barbell Back Squat': note('2026-10-10', '', 'Rack 2') } } });
  await day(page, DAY.sat);
  await expect(page.locator('#e_BarbellBackSquat .ntl')).toContainText('Rack 2');  // stored under another day, like its sets
  await expect(page.locator('#e_SeatedLegCurl .ntl')).toContainText('Planned one');
  await page.locator('#e_SeatedLegCurl .swb', { hasText: 'Swap' }).click();
  await page.locator('#e_SeatedLegCurl .swl button', { hasText: 'Lying Leg Curl' }).click();
  await expect(page.locator('#e_LyingLegCurl .ntl')).toContainText('Stand-in one');
  await page.locator('#e_LyingLegCurl .ntp').click();
  await page.locator('#e_LyingLegCurl textarea').fill('New');
  expect(Object.keys(await notes(page))).toContain('1.heavy.Lying Leg Curl');
});

test('a missed session takes a reason and what was done instead, and still isn’t done', async ({ page }) => {
  const errors = await open(page, { time: DEC30, store: wk13 });
  await tab(page, 3);
  const cell = d => page.locator('#calB .cd').nth(d - 1), detail = page.locator('.cdd');
  await expect(cell(23)).toHaveClass(/\bms\b/);
  await cell(23).click();
  await expect(detail).toContainText('Missed it? Tap why');
  await detail.getByRole('button', { name: 'Weather / travel' }).click();
  await detail.locator('textarea').fill('Push-ups at home');
  await expect(cell(23)).toHaveText('23Lg ✎');
  await expect(cell(23)).not.toHaveClass(/\bms\b/);
  await expect(cell(16)).toHaveClass(/\bms\b/);            // missed with no reason: as before
  expect(await notes(page)).toEqual({ '2026-12-23': { d: '2026-12-23', r: 'Weather / travel', n: 'Push-ups at home', u: Date.parse(DEC30) + 1 } });
  await page.reload();
  await tab(page, 3);
  await cell(23).click();
  await expect(detail.locator('textarea')).toHaveValue('Push-ups at home');
  await expect(detail).toContainText('nothing logged');
  await cell(25).click();                                  // a rest day and a day to come have nothing to explain
  await expect(detail.locator('textarea')).toHaveCount(0);
  await cell(31).click();
  await expect(detail.locator('textarea')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('notes never count as sets or move the week on', async ({ page }) => {
  const rf5n = { '1.push.Incline DB Press': note('2026-10-06', 'Too tired', 'x'), '2026-10-07': note('2026-10-07', 'Sick', '') };
  const look = async () => {
    const out = [await page.locator('.si.on').textContent(), await page.locator('#dyL').textContent()];
    await tab(page, 1);
    out.push(await page.locator('#dshB').textContent());
    return [...out, await page.evaluate(() => JSON.stringify([tgt('push', PG[0].sc[0].ex[0], 0), hist('push', 'Incline DB Press'), logBy()]))];
  };
  await open(page, { store: lastWeek });
  const without = await look();
  await page.evaluate(n => localStorage.setItem('rf5n', JSON.stringify(n)), rf5n);
  await page.reload();
  expect(await look()).toEqual(without);
});

test('all notes in one place, newest first, with edit and delete', async ({ page }) => {
  await open(page, { time: DEC30, store: { ...wk13, rf5n: { '11.push.Face Pulls': note('2026-12-22', '', 'Older'), '2026-12-23': note('2026-12-23', 'Busy', ''),
    '12.push.Seated Cable Row': note('2026-12-29', 'Out of time', 'Newest'), '10.push.Dips': { d: '2026-12-15', x: 1, u: 5 } } } });
  await day(page, DAY.tue);
  await page.evaluate(() => { document.querySelector('#v_wo').scrollTop = 600 });
  await back(page);
  await page.getByRole('button', { name: 'Notes · 3' }).click();
  expect(await page.evaluate(() => document.querySelector('#v_wo').scrollTop)).toBe(0);  // not where the workout was left
  const card = page.locator('#woB .ex');
  await expect(card.locator('.exn')).toHaveText(['Seated Cable Row', 'Missed · Legs', 'Face Pulls']);
  await expect(card.nth(0)).toContainText('Tue, Dec 29');
  await card.nth(2).getByRole('button', { name: 'Edit' }).click();
  await card.nth(2).locator('textarea').fill('Edited');
  await expect(card.nth(2).locator('.ntl')).toHaveText('Edited');
  page.once('dialog', d => d.dismiss());
  await card.nth(0).getByRole('button', { name: 'Delete' }).click();
  await expect(card).toHaveCount(3);
  page.once('dialog', d => d.accept());
  await card.nth(0).getByRole('button', { name: 'Delete' }).click();
  await expect(card.locator('.exn')).toHaveText(['Missed · Legs', 'Face Pulls']);
  const n = await notes(page);
  expect(n['12.push.Seated Cable Row']).toEqual({ d: '2026-12-29', x: 1, u: expect.any(Number) });  // no text left behind
  expect(n['11.push.Face Pulls']).toMatchObject({ d: '2026-12-22', n: 'Edited' });
  await back(page);
  await expect(page.locator('#ntH')).toHaveText('Notes · 2');
});

test('notes sync with the drop box: the newest edit wins, a deleted note stays deleted, and sets are untouched', async ({ page }) => {
  const puts = [], set = { w: '60', r: '10', d: true, t: at('2026-10-13') };
  const cloud = { data: { '0.push.Incline DB Press.0': set }, cw: 0, cyc: 0, notes: {
    '0.push.Dips': note('2026-10-13', '', 'back again', 100), '0.push.Face Pulls': note('2026-10-13', '', 'newer', 300),
    '2026-10-07': note('2026-10-07', 'Sick', '', 100), '0.push.Lateral Raises': { d: '2026-10-13', x: 1, u: 300 },
    'bad key': note('2026-10-13', '', 'no', 1), '0.push.Row': { d: '<img>', n: 'no', u: 1 }, '0.push.Fly': { d: '2026-10-13', r: { a: 1 }, n: '<img src=x onerror=alert(1)>', u: 1 } } };
  await page.route('**/api/health', r => r.fulfill({ json: {} }));
  await page.route('**/api/log', r => { const put = r.request().method() === 'PUT'; if (put) puts.push(r.request().postDataJSON()); r.fulfill({ json: put ? { saved: true } : cloud }) });
  await open(page, { install: true, store: { rf5k: 'test-key-0123456789abcdef', rf5: { '0.push.Incline DB Press.1': set }, rf5n: {
    '0.push.Dips': { d: '2026-10-13', x: 1, u: 200 }, '0.push.Face Pulls': note('2026-10-13', '', 'older', 200),
    '0.push.Lateral Raises': note('2026-10-13', '', 'deleted elsewhere', 200), '0.push.Seated Cable Row': note('2026-10-13', '', 'phone only', 200) } } });
  await expect.poll(async () => Object.keys(await saved(page)).length).toBe(2);
  const want = { '0.push.Dips': { d: '2026-10-13', x: 1, u: 200 }, '0.push.Face Pulls': note('2026-10-13', '', 'newer', 300),
    '2026-10-07': note('2026-10-07', 'Sick', '', 100), '0.push.Lateral Raises': { d: '2026-10-13', x: 1, u: 300 },
    '0.push.Seated Cable Row': note('2026-10-13', '', 'phone only', 200), '0.push.Fly': note('2026-10-13', '', '<img src=x onerror=alert(1)>', 1) };
  await expect.poll(() => notes(page)).toEqual(want);
  await page.clock.runFor(2500);
  await expect.poll(() => puts.length).toBeGreaterThan(0);
  expect(puts.at(-1).notes).toEqual(want);
  expect(Object.keys(puts.at(-1).data)).toHaveLength(2);
  await page.locator('#ntH button').click();
  await expect(page.locator('#woB img')).toHaveCount(0);
});

test('the backup file carries notes, an old one without them still restores, and reset clears both', async ({ page }) => {
  await open(page, { store: { ...lastWeek, rf5n: { '0.push.Dips': note('2026-10-06', '', 'Kept') } } });
  await tab(page, 2);
  const file = await page.evaluate(async () => { let f; navigator.canShare = () => true; navigator.share = async x => { f = x.files[0] }; await bkS(); return f.text() });
  const restore = text => page.locator('input[type=file]').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  page.on('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Reset All Data' }).click();
  expect([await saved(page), await notes(page)]).toEqual([{}, {}]);
  await restore(file);
  await expect(page.locator('#toast')).toHaveText('Restored 4 sets and 1 note');
  expect([await saved(page), await notes(page)]).toEqual([lastWeek.rf5, { '0.push.Dips': note('2026-10-06', '', 'Kept') }]);
  await restore(JSON.stringify({ data: { '0.pull.Dips.0': { w: '', r: '9', d: true } } }));
  await expect(page.locator('#toast')).toHaveText('Restored 1 sets');
  expect(Object.keys(await notes(page))).toHaveLength(1);
});

test('the api keeps saved notes when an older page backs up without them', async ({}, info) => {
  // the real function against Netlify's local blob store
  const srv = new BlobsServer({ directory: info.outputPath('blobs'), token: 't' }), { port } = await srv.start();
  globalThis.netlifyBlobsContext = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');
  const KEY = 'test-key-0123456789abcdef';
  globalThis.Netlify = { env: { get: () => KEY } };
  try {
    const api = (await import('../netlify/functions/api.mjs')).default;
    const call = async (method, body) => (await api(new Request('http://x/api/log', { method, headers: { 'x-lift-key': KEY }, body: body && JSON.stringify(body) }))).json();
    const data = { '0.push.Dips.0': { w: '', r: '9', d: true } }, n = { '0.push.Dips': note('2026-10-06', '', 'Kept') };
    await call('PUT', { data, cw: 0, cyc: 0 });            // the old page, before any notes
    expect(await call('GET')).toEqual({ saved: expect.any(String), data, cw: 0, cyc: 0 });
    await call('PUT', { data, cw: 0, cyc: 0, notes: n });
    await call('PUT', { data, cw: 1, cyc: 0 });            // the old page again
    expect(await call('GET')).toMatchObject({ data, cw: 1, notes: n });
    await call('PUT', { data, cw: 1, cyc: 0, notes: {} });
    expect((await call('GET')).notes).toEqual({});
  } finally { await srv.stop(); delete globalThis.netlifyBlobsContext }
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });
  test('opens with no signal after one visit', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'offline mode is checked in Chromium');
    await open(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#v_home .hd-l')).toHaveText('Reforged');
  });
});

// Screenshot comparisons catch layout breaks the other tests can't see. Fonts differ between machines,
// so these run on the iPhone project locally only. After an intended UI change: npm run test:update
test.describe('looks', () => {
  test.skip(({ browserName }) => browserName !== 'webkit' || !!process.env.CI, 'compared on the local iPhone run');
  test('home, a workout and the dashboard match the approved screenshots', async ({ page }) => {
    await open(page, { store: lastWeek });
    const look = { animations: 'disabled', maxDiffPixelRatio: 0.001, threshold: 0.05 };
    await expect(page).toHaveScreenshot('home.png', look);
    await day(page, DAY.tue);
    await expect(page).toHaveScreenshot('workout.png', look);
    await back(page);
    await tab(page, 1);
    await expect(page).toHaveScreenshot('dashboard.png', look);
  });
});
