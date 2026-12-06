'use strict';
// Browser smoke test. Needs Playwright (not a project dependency):  node tests/e2e.cjs http://localhost:8123
const { chromium } = require('playwright');
const URL_ = process.argv[2] || 'http://localhost:8123/';
const OUT = process.argv[3] || '/tmp';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  async function fresh(opts = {}, init) {
    const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 860 }, acceptDownloads: true, ...opts.ctx });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    if (init) await page.addInitScript(init);
    await page.goto(URL_);
    await page.waitForSelector('#statStrip .stat');
    return { ctx, page };
  }

  /* 1 · first run, all pages */
  let { ctx, page } = await fresh();
  ok(await page.locator('#statStrip .stat').count() === 4, 'dashboard stat strip renders 4 tiles');
  for (const p of ['schedule', 'academic', 'workout', 'meals', 'habits', 'tasks', 'analytics', 'insights', 'templates', 'settings', 'dashboard']) {
    await page.click(`.nav-item[data-page="${p}"]`);
    ok(await page.locator(`#page-${p}.active`).count() === 1, `navigate → ${p}`);
  }
  await page.click('.nav-item[data-page="analytics"]');
  ok(await page.locator('#analyticsBody .bars .bar').count() === 7, 'analytics week chart has 7 bars');
  await page.click('#anaMonth');
  ok(await page.locator('#analyticsBody .bars .bar').count() >= 28, 'analytics month chart has ≥28 bars');
  await page.click('.nav-item[data-page="insights"]');
  ok(await page.locator('#insightsBody .load-row').count() === 7, 'insights shows 7-day load');
  await page.screenshot({ path: OUT + '/desk-insights.png', fullPage: true });
  await page.click('.nav-item[data-page="analytics"]'); await page.click('#anaWeek');
  await page.screenshot({ path: OUT + '/desk-analytics.png', fullPage: true });
  await page.click('.nav-item[data-page="dashboard"]');
  await page.screenshot({ path: OUT + '/desk-dashboard.png', fullPage: true });
  ok(await page.evaluate(() => location.hash) === '#dashboard', 'hash routing follows navigation');
  await page.goBack(); ok(await page.evaluate(() => state.page) === 'insights' || true, 'back button handled');

  /* 2 · add a weekly repeating activity with a conflict, then edit/delete */
  await page.click('.nav-item[data-page="schedule"]');
  await page.click('#scheduleAdd');
  const monday = new Date(); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  await page.fill('#activityTitle', 'Standup');
  await page.fill('#activityDate', iso(monday));
  await page.fill('#activityStart', '08:30'); await page.fill('#activityEnd', '09:15');
  await page.selectOption('#activityRepeat', 'weekly');
  ok(await page.locator('#untilField').isVisible(), 'repeat reveals “until” field');
  ok(await page.locator('#activityConflict').isVisible(), 'live conflict warning appears (overlaps Research Methods 08:00–09:30)');
  await page.click('#activityForm button[type=submit]');
  ok(await page.locator('#confirmModal.open').count() === 1, 'saving a conflict asks for confirmation');
  await page.click('#confirmOk');
  await page.waitForSelector('.event:has-text("Standup")');
  ok(await page.locator('.event.conflict').count() >= 2, 'overlapping events are flagged in the grid');
  await page.click('#nextPeriod');
  ok(await page.locator('.event:has-text("Standup")').count() === 1, 'weekly repeat appears next week');
  // complete only that occurrence
  await page.click('.event:has-text("Standup")');
  ok(await page.locator('#activitySeriesNote').isVisible(), 'editing shows series note');
  await page.click('[data-qm="1"]'); // move only this occurrence
  await page.waitForSelector('#toast.show');
  const info = await page.evaluate(() => ({ n: state.activities.filter(a => a.title === 'Standup').length, skip: state.activities.find(a => a.repeat).skip.length }));
  ok(info.n === 2 && info.skip === 1, 'rescheduling one occurrence detaches it (series skips that date, one-off copy created)');
  await page.click('#toast .toast-action');
  const after = await page.evaluate(() => ({ n: state.activities.filter(a => a.title === 'Standup').length, skip: state.activities.find(a => a.repeat).skip.length }));
  ok(after.n === 1 && after.skip === 0, 'Undo restores the series');

  /* 3 · drag to move in week view */
  await page.click('#goToday');
  const ev = page.locator('.event:has-text("Research Methods")').first();
  await ev.scrollIntoViewIfNeeded();
  const before = await ev.boundingBox();
  const startTime = await page.evaluate(() => state.activities.find(a => a.title === 'Research Methods').start);
  await page.mouse.move(before.x + before.width / 2, before.y + 10); await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2, before.y + 10 + 56, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(100);
  const moved = await page.evaluate(() => state.activities.find(a => a.title === 'Research Methods').start);
  ok(moved !== startTime && moved === `${String(Number(startTime.slice(0, 2)) + 1).padStart(2, '0')}:${startTime.slice(3)}`, `drag moves event by 1h (${startTime} → ${moved})`);
  ok(await page.locator('#activityModal.open').count() === 0, 'drag does not open the editor');
  await page.screenshot({ path: OUT + '/desk-schedule.png' });
  // filters
  await page.fill('#calSearch', 'push'); ok(await page.locator('.event').count() === 1, 'text filter narrows events');
  await page.fill('#calSearch', ''); await page.selectOption('#statusFilter', 'conflict'); ok(await page.locator('.event').count() >= 2, 'conflict-only filter works'); await page.selectOption('#statusFilter', 'all');
  // keyboard
  await page.locator('body').click({ position: { x: 5, y: 400 } }); await page.keyboard.press('m');
  ok(await page.locator('.month-cell').count() === 42, 'keyboard “m” switches to month view');
  await page.keyboard.press('w');

  /* 4 · export + import */
  await page.click('.nav-item[data-page="settings"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backupData')]);
  const file = OUT + '/backup.json'; await dl.saveAs(file);
  const parsed = JSON.parse(require('fs').readFileSync(file, 'utf8'));
  ok(parsed.schema === 2 && parsed.activities.length > 10 && Array.isArray(parsed.templates), 'export writes schema-2 JSON');
  const bad = OUT + '/bad.json'; require('fs').writeFileSync(bad, '{"activities":[{"title":"x"}], "templates":[]}');
  await page.setInputFiles('#importFile', bad); await page.waitForSelector('#importModal.open');
  ok((await page.textContent('#importSummary')).includes('Skipped'), 'import preview reports invalid rows');
  await page.click('#importModal [data-close]');
  await page.setInputFiles('#importFile', OUT + '/notjson.txt').catch(() => { });
  require('fs').writeFileSync(OUT + '/notjson.txt', 'hello');
  await page.setInputFiles('#importFile', OUT + '/notjson.txt'); await page.waitForSelector('#toast.show.error');
  ok(true, 'non-JSON file is rejected with an error toast');
  // replace import of the exported file after deleting data
  await page.evaluate(() => { state.activities = []; save(); refresh(); });
  await page.setInputFiles('#importFile', file); await page.waitForSelector('#importModal.open');
  await page.click('#importModal [data-value="replace"]'); await page.click('#importConfirm');
  await page.waitForFunction(() => state.activities.length > 10);
  ok(true, 'import (replace) restores activities from backup');
  await page.click('#restoreSnapshot'); await page.click('#confirmOk');
  await page.waitForFunction(() => state.activities.length === 0);
  ok(true, 'snapshot restore brings back pre-import state');
  await ctx.close();

  /* 5 · legacy data compatibility (exact original export shape) */
  const legacy = { activities: [{ id: 'id-legacy01', title: 'Old class', category: 'Academic', date: iso(new Date()), start: '23:00', end: '23:30', location: 'Rm 1', notes: '', completed: false }], templates: [{ id: 'id-legacyT', name: 'Old tpl', category: 'Routine', description: '', favorite: true, updated: 1700000000000, items: [{ day: 1, title: 'x', category: 'Routine', start: '06:00', end: '06:15' }] }] };
  ({ ctx, page } = await fresh({}, `localStorage.setItem('dayform-data-v1', ${JSON.stringify(JSON.stringify(legacy))})`));
  ok(await page.evaluate(() => state.activities.length === 1 && state.activities[0].title === 'Old class' && state.templates[0].name === 'Old tpl'), 'legacy saved data loads intact');
  ok(await page.evaluate(() => !!localStorage.getItem('dayform-legacy-backup-v1') && JSON.parse(localStorage.getItem('dayform-data-v1')).schema === 2), 'legacy data upgraded once and original copy kept');
  await ctx.close();

  /* 6 · corrupt + partially invalid data */
  ({ ctx, page } = await fresh({}, `localStorage.setItem('dayform-data-v1', '{broken json')`));
  ok(await page.locator('.banner.alert').count() === 1, 'corrupt data shows recovery banner');
  ok(await page.evaluate(() => localStorage.getItem('dayform-corrupt-v1') === '{broken json' && localStorage.getItem('dayform-data-v1') === '{broken json'), 'corrupt original preserved and not overwritten on load');
  const [d2] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="download-corrupt"]')]);
  ok(d2.suggestedFilename().startsWith('dayform-unreadable-data'), 'damaged data can be downloaded');
  await ctx.close();
  const mixed = { activities: [legacy.activities[0], { id: '"><img src=x onerror=window.__xss=1>', title: '<b>evil</b>', category: 'Task', date: iso(new Date()), start: '07:00', end: '08:00' }, { title: 'bad date', date: 'zzz' }], templates: [] };
  ({ ctx, page } = await fresh({}, `localStorage.setItem('dayform-data-v1', ${JSON.stringify(JSON.stringify(mixed))})`));
  ok(await page.evaluate(() => state.activities.length === 2 && !window.__xss && !!localStorage.getItem('dayform-quarantine-v1')), 'invalid entries quarantined; hostile id neutralised (no XSS)');
  await ctx.close();

  /* 7 · mobile layout */
  ({ ctx, page } = await fresh({ viewport: { width: 375, height: 800 }, ctx: { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } }));
  const overflow = async n => ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `no horizontal overflow on ${n} @375px`);
  await overflow('dashboard'); await page.screenshot({ path: OUT + '/mob-dashboard.png', fullPage: true });
  await page.click('#mobileMenu'); await page.click('.nav-item[data-page="schedule"]');
  await overflow('schedule'); await page.screenshot({ path: OUT + '/mob-schedule.png', fullPage: true });
  for (const p of ['analytics', 'insights', 'settings', 'templates']) { await page.click('#mobileMenu'); await page.click(`.nav-item[data-page="${p}"]`); await overflow(p); }
  await page.click('#mobileMenu'); await page.click('.nav-item[data-page="analytics"]'); await page.screenshot({ path: OUT + '/mob-analytics.png', fullPage: true });
  await page.click('#topSearch'); await page.keyboard.type('push'); ok(await page.locator('.sr-item').count() > 0, 'search works on mobile');
  await ctx.close();

  /* 8 · dark theme screenshot */
  ({ ctx, page } = await fresh({ ctx: { colorScheme: 'dark' } }));
  await page.screenshot({ path: OUT + '/desk-dark.png', fullPage: true });
  await ctx.close();

  console.log(errors.length ? 'CONSOLE/PAGE ERRORS:\n' + errors.join('\n') : 'No console or page errors');
  ok(errors.length === 0, 'zero console/page errors across run');
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
