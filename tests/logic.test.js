'use strict';
// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert/strict');
const DF = require('../dayform/logic.js');
const act = (o) => ({ id: 'a' + Math.random().toString(36).slice(2, 7), title: 'T', category: 'Task', date: '2026-12-07', start: '09:00', end: '10:00', location: '', notes: '', completed: false, ...o });
const NOW = new Date(2026, 11, 9, 12, 0); // Wed 9 Dec 2026 12:00

test('date helpers', () => {
  assert.equal(DF.toISO(new Date(2026, 0, 5)), '2026-01-05');
  assert.equal(DF.isISODate('2026-02-30'), false);
  assert.equal(DF.isISODate('2026-02-28'), true);
  assert.equal(DF.weekdayNum('2026-12-07'), 1); // Monday
  assert.equal(DF.weekdayNum('2026-12-13'), 7);
  assert.equal(DF.daysBetween('2026-03-01', '2026-03-31'), 30);
  assert.equal(DF.daysBetween('2026-03-28', '2026-03-30'), 2); // DST-safe
  assert.equal(DF.addDaysISO('2026-12-31', 1), '2027-01-01');
  assert.equal(DF.fmtDur(90), '1h 30m');
});

test('recurrence: weekly, weekdays, monthly clamp, until, skip', () => {
  const w = act({ date: '2026-12-07', repeat: 'weekly', skip: ['2026-12-21'], doneDates: ['2026-12-14'] });
  assert.deepEqual(DF.expand([w], '2026-12-07', '2026-12-28').map(o => o.date), ['2026-12-07', '2026-12-14', '2026-12-28']);
  const o = DF.expand([w], '2026-12-14', '2026-12-14')[0];
  assert.equal(o.completed, true); assert.equal(o.sid, w.id); assert.equal(o.id, w.id + '@2026-12-14');
  const wd = act({ date: '2026-12-07', repeat: 'weekdays', until: '2026-12-13' });
  assert.equal(DF.expand([wd], '2026-12-01', '2026-12-31').length, 5);
  const m = act({ date: '2026-01-31', repeat: 'monthly' });
  assert.deepEqual(DF.expand([m], '2026-02-01', '2026-04-30').map(x => x.date), ['2026-02-28', '2026-03-31', '2026-04-30']);
  const bi = act({ date: '2026-12-07', repeat: 'biweekly' });
  assert.deepEqual(DF.expand([bi], '2026-12-07', '2027-01-10').map(x => x.date), ['2026-12-07', '2026-12-21', '2027-01-04']);
  assert.equal(DF.findOccurrence([w], w.id + '@2026-12-28').date, '2026-12-28');
  assert.equal(DF.findOccurrence([w], 'nope'), null);
});

test('conflict detection incl. repeating candidates', () => {
  const a = act({ date: '2026-12-08', start: '09:00', end: '10:00', title: 'A' });
  const b = act({ date: '2026-12-08', start: '09:30', end: '10:30', title: 'B' });
  const c = act({ date: '2026-12-08', start: '10:00', end: '11:00', title: 'C' }); // touches A: no overlap
  assert.equal(DF.overlaps(a, c), false);
  assert.equal(DF.conflictPairs([a, b, c]).length, 2); // A-B, B-C
  assert.deepEqual([...DF.conflictIds([a, c])], []);
  const cand = act({ id: 'new', date: '2026-12-01', repeat: 'weekly', start: '09:15', end: '09:45' });
  const hits = DF.conflictsFor([a, b], cand);
  assert.equal(hits.length, 2); assert.equal(hits[0].date, '2026-12-08');
  // editing an existing item must not conflict with itself
  assert.equal(DF.conflictsFor([a], { ...a }).length, 0);
});

test('dayLoad: union of overlaps, free gaps, window clipping', () => {
  const L = DF.dayLoad([act({ start: '08:00', end: '10:00' }), act({ start: '09:00', end: '11:00' }), act({ start: '05:00', end: '07:00' })], 360, 1320);
  assert.equal(L.scheduled, 300);      // 05-07 (2h) + 08-11 merged (3h)
  assert.equal(L.busyInWindow, 240);   // 05-06 is outside the 06:00 window
  assert.equal(L.free, 960 - 240);
  assert.deepEqual(L.longest, [660, 1320]); // 11:00-22:00
  assert.equal(DF.dayLoad([]).utilization, 0);
});

test('validation: activities', () => {
  assert.ok(DF.normalizeActivity(act()).value);
  for (const bad of [null, [], {}, act({ title: '  ' }), act({ date: '2026-13-01' }), act({ start: '9:00' }), act({ end: '08:00' }), act({ end: '09:00' })])
    assert.ok(DF.normalizeActivity(bad).error, JSON.stringify(bad));
  const v = DF.normalizeActivity(act({ id: '"><img src=x onerror=alert(1)>', category: undefined, completed: 'yes' })).value;
  assert.match(v.id, /^[A-Za-z0-9_-]+$/);   // hostile ids are regenerated (XSS guard)
  assert.equal(v.category, 'Custom'); assert.equal(v.completed, false);
  const r = DF.normalizeActivity(act({ repeat: 'weekly', until: '2020-01-01', skip: ['x', '2026-12-14'], completed: true })).value;
  assert.equal(r.until, undefined); assert.deepEqual(r.skip, ['2026-12-14']); assert.equal(r.completed, false);
  assert.equal(DF.normalizeActivity(act({ repeat: 'hourly' })).value.repeat, undefined);
});

test('legacy DayForm data (no schema, no repeat) loads unchanged', () => {
  const legacy = { activities: [{ id: 'id-abc12345', title: 'Push day', category: 'Workout', date: '2026-12-07', start: '17:00', end: '18:00', location: 'Gym', notes: 'x', completed: true }],
    templates: [{ id: 'id-t1', name: 'PPL', category: 'Workout', description: 'd', favorite: true, updated: 1700000000000, items: [{ day: 1, title: 'Push', category: 'Workout', start: '17:00', end: '18:00', location: 'Gym' }] }] };
  const r = DF.normalizeData(JSON.parse(JSON.stringify(legacy)));
  assert.ok(r.ok); assert.equal(r.dropped.length, 0);
  assert.deepEqual(r.activities[0], legacy.activities[0]);
  assert.equal(r.templates[0].items[0].title, 'Push'); assert.equal(r.templates[0].favorite, true);
  assert.equal(r.changed, true); // schema upgrade flagged so caller can persist once
});

test('validation: workspace & import never throw, quarantine bad rows', () => {
  for (const bad of [null, 5, 'x', [], {}, { activities: 'no' }, { templates: {} }]) assert.equal(DF.normalizeData(bad).ok, false);
  const r = DF.normalizeData({ activities: [act({ id: 'dup' }), act({ id: 'dup' }), { junk: 1 }, act({ date: 'nope' })], templates: [{ name: '' }, { name: 'Ok', items: [{ day: 9, title: 'x', start: '09:00', end: '10:00' }, { day: 2, title: 'y', start: '09:00', end: '10:00' }] }] });
  assert.ok(r.ok); assert.equal(r.activities.length, 2);
  assert.notEqual(r.activities[0].id, r.activities[1].id);   // duplicate ids repaired
  assert.equal(r.templates.length, 1); assert.equal(r.templates[0].items.length, 1);
  assert.equal(r.dropped.filter(d => d.kind === 'activity').length, 2);
  assert.equal(DF.parseImport('{not json').ok, false);
  assert.equal(DF.parseImport('').ok, false);
  assert.equal(DF.parseImport('{"activities":[]}').ok, true);
  assert.equal(DF.parseImport('[1,2]').ok, false);
});

test('mergeData skips existing ids and exact duplicates', () => {
  const a = act({ id: 'x1' }), cur = { activities: [a], templates: [] };
  const inc = { activities: [{ ...a }, act({ id: 'x2', title: 'Other' }), act({ id: 'x3', title: a.title })], templates: [] };
  const m = DF.mergeData(cur, inc);
  assert.equal(m.addedA, 1); assert.equal(m.skipped, 2); assert.equal(m.activities.length, 2);
});

test('stats: only due items count against completion', () => {
  const list = [act({ date: '2026-12-07', completed: true }), act({ date: '2026-12-08' }), act({ date: '2026-12-09', start: '09:00', end: '10:00', completed: true, category: 'Workout' }), act({ date: '2026-12-09', start: '15:00', end: '16:00' }) /* later today: not due */];
  const s = DF.statsFor(list, '2026-12-07', '2026-12-13', NOW);
  assert.equal(s.total, 4); assert.equal(s.due, 3); assert.equal(s.done, 2); assert.equal(s.missed, 1); assert.equal(s.rate, 67);
  assert.equal(s.minutesDone, 120); assert.equal(s.activeDays, 2); assert.equal(s.byDay.length, 7);
  assert.equal(DF.statsFor([], '2026-12-07', '2026-12-13', NOW).rate, null);
});

test('overdue + streaks', () => {
  const l = [act({ date: '2026-12-08' }), act({ date: '2026-12-09', start: '15:00', end: '16:00' }), act({ date: '2026-12-09', start: '08:00', end: '09:00' })];
  assert.equal(DF.overdue(l, NOW).length, 2); // 12-08 and today 08:00; not today 15:00
  const done = d => act({ date: d, completed: true });
  const s = DF.streaks([done('2026-12-05'), done('2026-12-06'), done('2026-12-07'), act({ date: '2026-12-08' }), done('2026-12-09')], NOW);
  assert.equal(s.current, 1); assert.equal(s.best, 3);
  // empty days neutral; today in progress doesn't break
  const s2 = DF.streaks([done('2026-12-07'), done('2026-12-08'), act({ date: '2026-12-09', start: '15:00', end: '16:00' })], NOW);
  assert.equal(s2.current, 2);
});

test('insights: overload, conflict, free time, unfinished, empty', () => {
  assert.equal(DF.generateInsights([], NOW)[0].kind, 'empty');
  const heavy = [], day = '2026-12-10';
  for (let h = 7; h < 17; h++) heavy.push(act({ date: day, start: `${String(h).padStart(2, '0')}:00`, end: `${String(h + 1).padStart(2, '0')}:00`, title: 'Block' + h, category: h === 16 ? 'Task' : 'Academic' }));
  heavy.push(act({ date: '2026-12-11', start: '09:00', end: '10:00' }));
  const ins = DF.generateInsights(heavy, NOW);
  assert.ok(ins.some(i => i.id === 'overload-' + day));
  assert.ok(ins.some(i => i.id === 'stretch-' + day));
  assert.ok(ins.some(i => i.kind === 'free'));
  const c = DF.generateInsights([act({ date: '2026-12-10', start: '09:00', end: '10:00' }), act({ date: '2026-12-10', start: '09:30', end: '10:30' })], NOW);
  assert.equal(c[0].kind, 'conflict'); assert.equal(c[0].level, 'alert');
  const u = DF.generateInsights([act({ date: '2026-12-08', title: 'Report' })], NOW);
  assert.ok(u.some(i => i.kind === 'unfinished' && i.body.includes('Report')));
  // sorted by severity
  const order = { alert: 0, warn: 1, tip: 2, good: 3, info: 4 };
  for (let i = 1; i < ins.length; i++) assert.ok(order[ins[i - 1].level] <= order[ins[i].level]);
});

test('insights: patterns need enough data and detect time-of-day gap', () => {
  const l = [];
  for (let i = 1; i <= 8; i++) { l.push(act({ date: DF.addDaysISO('2026-12-09', -i), start: '08:00', end: '09:00', completed: true })); l.push(act({ date: DF.addDaysISO('2026-12-09', -i), start: '19:00', end: '20:00', completed: i % 4 === 0 })); }
  const ins = DF.generateInsights(l, NOW);
  const p = ins.find(i => i.id === 'pattern-time');
  assert.ok(p); assert.match(p.title, /morning/);
  assert.equal(DF.generateInsights([act({ date: '2026-12-08', completed: true })], NOW).some(i => i.kind === 'pattern'), false);
});

test('summarySentence', () => {
  const s = DF.statsFor([act({ date: '2026-12-07', completed: true })], '2026-12-07', '2026-12-13', NOW);
  assert.match(DF.summarySentence(s, 'this week'), /1 of 1 due activities \(100%\)/);
  assert.match(DF.summarySentence(DF.statsFor([], '2026-12-07', '2026-12-13', NOW), 'this week'), /Nothing was scheduled/);
});

test('insight wording: no "on Tomorrow"', () => {
  const l = [act({ date: '2026-12-10', start: '09:00', end: '10:00' })];
  for (const i of DF.generateInsights(l, NOW)) assert.doesNotMatch(i.title + i.body, /on (Today|Tomorrow)/);
});
