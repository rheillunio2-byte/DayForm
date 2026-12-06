'use strict';
/* ==========================================================================
   DayForm logic — pure functions, no DOM access. Loaded in the browser as
   window.DF and in Node (tests) via require(). Everything that decides
   *what is true about the data* lives here so it can be unit tested.
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DF = api;
})(typeof self !== 'undefined' ? self : this, function () {

  /* ---------- dates & times ---------- */
  const pad = n => String(n).padStart(2, '0');
  const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const ISO_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const isTime = s => typeof s === 'string' && TIME_RE.test(s);
  function isISODate(s) {
    if (typeof s !== 'string' || !ISO_RE.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number), x = new Date(y, m - 1, d);
    return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d;
  }
  const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const addDaysISO = (iso, n) => toISO(addDays(parseDate(iso), n));
  const startOfWeek = d => addDays(d, -((d.getDay() + 6) % 7)); // Monday
  const weekdayNum = iso => ((parseDate(iso).getDay() + 6) % 7) + 1; // Mon=1 … Sun=7
  const timeMins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const minsToTime = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const daysBetween = (a, b) => { const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number); return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 864e5); };
  const fmtDur = m => { m = Math.round(m); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}`; };
  const duration = a => Math.max(0, timeMins(a.end) - timeMins(a.start));
  const nowMins = d => d.getHours() * 60 + d.getMinutes();

  /* ---------- recurrence ---------- */
  const REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly'];
  const REPEAT_LABEL = { none: 'Does not repeat', daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month' };
  const isRecurring = a => !!a.repeat && a.repeat !== 'none';

  function occursOn(a, iso) {
    if (!isRecurring(a)) return a.date === iso;
    if (iso < a.date) return false;
    if (a.until && iso > a.until) return false;
    if (a.skip && a.skip.includes(iso)) return false;
    const diff = daysBetween(a.date, iso);
    switch (a.repeat) {
      case 'daily': return true;
      case 'weekdays': return weekdayNum(iso) <= 5;
      case 'weekly': return diff % 7 === 0;
      case 'biweekly': return diff % 14 === 0;
      case 'monthly': {
        const d0 = Number(a.date.slice(8)), [y, m, d] = iso.split('-').map(Number);
        return d === Math.min(d0, new Date(y, m, 0).getDate());
      }
      default: return false;
    }
  }
  const occId = (sid, iso) => `${sid}@${iso}`;
  const splitId = id => { const i = String(id).indexOf('@'); return i < 0 ? { sid: id, date: null } : { sid: id.slice(0, i), date: id.slice(i + 1) }; };
  function occurrence(a, iso) {
    if (!isRecurring(a)) return a;
    return { ...a, id: occId(a.id, iso), sid: a.id, date: iso, recurring: true, completed: !!(a.doneDates && a.doneDates.includes(iso)) };
  }
  const byTime = (x, y) => x.date.localeCompare(y.date) || x.start.localeCompare(y.start) || x.end.localeCompare(y.end);
  /** All occurrences (one-off + expanded repeats) in [from, to] inclusive, sorted. */
  function expand(activities, from, to) {
    const out = [];
    if (from > to) return out;
    const maxTo = addDaysISO(from, 800); if (to > maxTo) to = maxTo;
    for (const a of activities) {
      if (!isRecurring(a)) { if (a.date >= from && a.date <= to) out.push(a); continue; }
      let s = a.date > from ? a.date : from, e = a.until && a.until < to ? a.until : to;
      for (let d = s; d <= e; d = addDaysISO(d, 1)) if (occursOn(a, d)) out.push(occurrence(a, d));
    }
    return out.sort(byTime);
  }
  const occurrencesOn = (activities, iso) => expand(activities, iso, iso);
  /** Resolve an id that may be a plain id or "seriesId@date". */
  function findOccurrence(activities, id) {
    const { sid, date } = splitId(id), a = activities.find(x => x.id === sid);
    if (!a) return null;
    if (!isRecurring(a)) return a;
    return occurrence(a, date && occursOn(a, date) ? date : a.date);
  }

  /* ---------- overlap / load ---------- */
  const overlaps = (a, b) => a.date === b.date && timeMins(a.start) < timeMins(b.end) && timeMins(a.end) > timeMins(b.start);
  /** Ids (occurrence ids) that overlap another item in the same list (single or multi-day). */
  function conflictIds(list) {
    const ids = new Set(), s = list.slice().sort(byTime);
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length && s[j].date === s[i].date; j++) {
      if (overlaps(s[i], s[j])) { ids.add(s[i].id); ids.add(s[j].id); }
    }
    return ids;
  }
  function conflictPairs(list) {
    const out = [], s = list.slice().sort(byTime);
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length && s[j].date === s[i].date; j++) if (overlaps(s[i], s[j])) out.push([s[i], s[j]]);
    return out;
  }
  /** Conflicts a candidate (possibly repeating) activity would create. */
  function conflictsFor(activities, cand, horizonDays = 120) {
    const excl = splitId(cand.id || '').sid;
    const others = activities.filter(x => x.id !== excl);
    const to = isRecurring(cand) ? (cand.until && cand.until < addDaysISO(cand.date, horizonDays) ? cand.until : addDaysISO(cand.date, horizonDays)) : cand.date;
    const mine = expand([{ ...cand, id: '__cand__' }], cand.date, to), out = [];
    for (const m of mine) for (const o of expand(others, m.date, m.date)) if (overlaps(m, o)) out.push({ date: m.date, other: o });
    return out;
  }
  function mergeIntervals(iv) {
    const s = iv.filter(x => x[1] > x[0]).sort((a, b) => a[0] - b[0]), out = [];
    for (const x of s) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([x[0], x[1]]); }
    return out;
  }
  /** Busy/free numbers for one day's occurrences inside the planning window [ws, we] (minutes). */
  function dayLoad(acts, ws = 360, we = 1320) {
    const merged = mergeIntervals(acts.map(a => [timeMins(a.start), timeMins(a.end)]));
    const scheduled = merged.reduce((s, x) => s + x[1] - x[0], 0);
    const clipped = merged.map(x => [Math.max(ws, x[0]), Math.min(we, x[1])]).filter(x => x[1] > x[0]);
    const busyInWindow = clipped.reduce((s, x) => s + x[1] - x[0], 0), win = Math.max(1, we - ws);
    const gaps = []; let cur = ws;
    for (const [s, e] of clipped) { if (s > cur) gaps.push([cur, s]); cur = Math.max(cur, e); }
    if (cur < we) gaps.push([cur, we]);
    const longest = gaps.reduce((b, g) => (!b || g[1] - g[0] > b[1] - b[0] ? g : b), null);
    return { scheduled, busyInWindow, window: win, free: win - busyInWindow, utilization: Math.round(busyInWindow / win * 100), gaps, longest, count: acts.length };
  }

  /* ---------- validation & normalisation ---------- */
  const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const newId = () => 'id-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);
  const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, max);

  /** Returns { value } or { error }. Lenient with legacy data, strict about things that would crash the UI. */
  function normalizeActivity(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'not an object' };
    const title = str(raw.title, 120);
    if (!title) return { error: 'missing title' };
    if (!isISODate(raw.date)) return { error: 'invalid date' };
    if (!isTime(raw.start) || !isTime(raw.end)) return { error: 'invalid time' };
    if (timeMins(raw.end) <= timeMins(raw.start)) return { error: 'end is not after start' };
    const v = {
      id: ID_RE.test(String(raw.id)) ? String(raw.id) : newId(), title, category: str(raw.category, 30) || 'Custom',
      date: raw.date, start: raw.start, end: raw.end, location: str(raw.location, 120), notes: str(raw.notes, 1000), completed: raw.completed === true
    };
    const rep = REPEATS.includes(raw.repeat) ? raw.repeat : 'none';
    if (rep !== 'none') {
      v.repeat = rep;
      if (isISODate(raw.until) && raw.until >= raw.date) v.until = raw.until;
      v.skip = Array.isArray(raw.skip) ? [...new Set(raw.skip.filter(isISODate))].slice(0, 2000) : [];
      v.doneDates = Array.isArray(raw.doneDates) ? [...new Set(raw.doneDates.filter(isISODate))].slice(0, 5000) : [];
      v.completed = false;
    }
    return { value: v };
  }
  function normalizeTemplate(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'not an object' };
    const name = str(raw.name, 60);
    if (!name) return { error: 'missing name' };
    const category = str(raw.category, 30) || 'Custom', items = [];
    let badItems = 0;
    for (const it of Array.isArray(raw.items) ? raw.items : []) {
      const day = Number(it && it.day), title = str(it && it.title, 120);
      if (!it || !title || !(day >= 1 && day <= 7) || !isTime(it.start) || !isTime(it.end) || timeMins(it.end) <= timeMins(it.start)) { badItems++; continue; }
      items.push({ day: Math.round(day), title, category: str(it.category, 30) || category, start: it.start, end: it.end, location: str(it.location, 120), notes: str(it.notes, 1000) });
    }
    return {
      value: { id: ID_RE.test(String(raw.id)) ? String(raw.id) : newId(), name, category, description: str(raw.description, 140), favorite: raw.favorite === true, updated: Number.isFinite(raw.updated) ? raw.updated : Date.now(), items },
      badItems
    };
  }
  const canon = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, key) => (o[key] = x[key], o), {}) : x));
  /**
   * Validate a whole workspace. Never throws. `dropped` lists everything that was rejected so
   * callers can quarantine it instead of silently losing it.
   */
  function normalizeData(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Data is not a DayForm workspace.' };
    if (raw.activities !== undefined && !Array.isArray(raw.activities)) return { ok: false, error: 'The "activities" field must be a list.' };
    if (raw.templates !== undefined && !Array.isArray(raw.templates)) return { ok: false, error: 'The "templates" field must be a list.' };
    if (raw.activities === undefined && raw.templates === undefined) return { ok: false, error: 'No activities or templates found in this file.' };
    const acts = raw.activities || [], tpls = raw.templates || [];
    if (acts.length > 20000 || tpls.length > 2000) return { ok: false, error: 'File is too large to import safely.' };
    const activities = [], templates = [], dropped = [], seen = new Set();
    let changed = false;
    acts.forEach((r, i) => {
      const res = normalizeActivity(r);
      if (res.error) { dropped.push({ kind: 'activity', index: i, reason: res.error, raw: r }); return; }
      let v = res.value;
      if (seen.has(v.id)) { v = { ...v, id: newId() }; changed = true; }
      seen.add(v.id); activities.push(v);
      if (canon(v) !== canon(r)) changed = true;
    });
    const seenT = new Set();
    tpls.forEach((r, i) => {
      const res = normalizeTemplate(r);
      if (res.error) { dropped.push({ kind: 'template', index: i, reason: res.error, raw: r }); return; }
      let v = res.value; if (seenT.has(v.id)) v = { ...v, id: newId() };
      seenT.add(v.id); templates.push(v);
      if (res.badItems) dropped.push({ kind: 'template-item', index: i, reason: `${res.badItems} invalid item(s) in "${v.name}"`, raw: null });
    });
    return { ok: true, activities, templates, dropped, changed: changed || raw.schema !== 2 };
  }
  /** Parse + validate a JSON backup string. */
  function parseImport(text) {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'The file is empty.' };
    if (text.length > 8e6) return { ok: false, error: 'The file is larger than 8 MB.' };
    let raw; try { raw = JSON.parse(text); } catch (e) { return { ok: false, error: 'This is not valid JSON.' }; }
    return normalizeData(raw);
  }
  /** Merge imported data into existing: skips ids that already exist and exact duplicates. */
  function mergeData(cur, inc) {
    const ids = new Set(cur.activities.map(a => a.id)), sig = a => [a.title, a.date, a.start, a.end, a.repeat || ''].join('|');
    const sigs = new Set(cur.activities.map(sig)), tids = new Set(cur.templates.map(t => t.id)), tnames = new Set(cur.templates.map(t => t.name.toLowerCase()));
    let addedA = 0, addedT = 0, skipped = 0;
    const activities = cur.activities.slice(), templates = cur.templates.slice();
    for (const a of inc.activities) { if (ids.has(a.id) || sigs.has(sig(a))) { skipped++; continue; } activities.push(a); ids.add(a.id); sigs.add(sig(a)); addedA++; }
    for (const t of inc.templates) { if (tids.has(t.id) || tnames.has(t.name.toLowerCase())) { skipped++; continue; } templates.push(t); tids.add(t.id); tnames.add(t.name.toLowerCase()); addedT++; }
    return { activities, templates, addedA, addedT, skipped };
  }

  /* ---------- analytics ---------- */
  const endsBefore = (a, now) => { const [y, m, d] = a.date.split('-').map(Number); return new Date(y, m - 1, d, 0, timeMins(a.end)) <= now; };
  const isDue = (a, now) => a.completed || endsBefore(a, now);
  function overdue(activities, now, lookbackDays = 14) {
    const to = toISO(now), from = addDaysISO(to, -lookbackDays);
    return expand(activities, from, to).filter(a => !a.completed && endsBefore(a, now));
  }
  function statsFor(activities, from, to, now = new Date()) {
    const occ = expand(activities, from, to), byCategory = {}, byDay = {};
    let done = 0, due = 0, minutes = 0, minutesDone = 0;
    for (let d = from; d <= to; d = addDaysISO(d, 1)) byDay[d] = { date: d, total: 0, done: 0, due: 0, minutes: 0 };
    for (const a of occ) {
      const m = duration(a), dueNow = isDue(a, now);
      const c = byCategory[a.category] || (byCategory[a.category] = { category: a.category, total: 0, done: 0, due: 0, minutes: 0, minutesDone: 0 });
      c.total++; c.minutes += m; minutes += m;
      const dd = byDay[a.date]; dd.total++; dd.minutes += m;
      if (dueNow) { c.due++; dd.due++; due++; }
      if (a.completed) { c.done++; c.minutesDone += m; dd.done++; done++; minutesDone += m; }
    }
    return { from, to, total: occ.length, done, due, missed: due - done, rate: due ? Math.round(done / due * 100) : null, minutes, minutesDone, activeDays: Object.values(byDay).filter(d => d.done > 0).length, byCategory: Object.values(byCategory).sort((a, b) => b.minutes - a.minutes), byDay: Object.values(byDay) };
  }
  /** A day "counts" when it has activities and all of them are done. Empty days are neutral. */
  function streaks(activities, now = new Date(), lookback = 180) {
    const today = toISO(now), from = addDaysISO(today, -lookback), map = {};
    for (const a of expand(activities, from, today)) { const m = map[a.date] || (map[a.date] = { n: 0, d: 0, due: 0 }); m.n++; if (a.completed) m.d++; if (isDue(a, now)) m.due++; }
    let current = 0, best = 0, run = 0;
    for (let d = from; d <= today; d = addDaysISO(d, 1)) {
      const m = map[d];
      if (!m) continue;
      if (m.d === m.n) { run++; best = Math.max(best, run); }
      else if (d === today && m.due < m.n) { /* today still in progress: do not break the run */ }
      else run = 0;
    }
    current = run;
    return { current, best };
  }
  const BUCKETS = [['Morning', 0, 720], ['Afternoon', 720, 1020], ['Evening', 1020, 1440]];
  function patterns(activities, now = new Date(), days = 28) {
    const to = toISO(now), occ = expand(activities, addDaysISO(to, -days + 1), to).filter(a => isDue(a, now));
    const wd = Array.from({ length: 7 }, (_, i) => ({ day: i + 1, n: 0, done: 0 })), tb = BUCKETS.map(([name]) => ({ name, n: 0, done: 0 })), cat = {};
    for (const a of occ) {
      const w = wd[weekdayNum(a.date) - 1]; w.n++; if (a.completed) w.done++;
      const s = timeMins(a.start), b = tb[BUCKETS.findIndex(x => s >= x[1] && s < x[2])]; b.n++; if (a.completed) b.done++;
      const c = cat[a.category] || (cat[a.category] = { category: a.category, n: 0, done: 0 }); c.n++; if (a.completed) c.done++;
    }
    const rate = x => (x.n ? Math.round(x.done / x.n * 100) : null);
    const f = x => ({ ...x, rate: rate(x) });
    return { total: occ.length, weekday: wd.map(f), timeOfDay: tb.map(f), category: Object.values(cat).map(f) };
  }

  /* ---------- DayForm Insights ---------- */
  const LEVEL_ORDER = { alert: 0, warn: 1, tip: 2, good: 3, info: 4 };
  const DAYNAME = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const dayName = iso => DAYNAME[weekdayNum(iso)];
  const niceDate = (iso, today) => iso === today ? 'Today' : iso === addDaysISO(today, 1) ? 'Tomorrow' : `${dayName(iso)} ${Number(iso.slice(8))}`;
  /**
   * Local rule-based planner. `win` = [startMin, endMin] planning window.
   * Returns [{id, kind, level, title, body, action?:{type:'day'|'page', value, label}}]
   */
  function generateInsights(activities, now = new Date(), win = [360, 1320]) {
    const out = [], today = toISO(now), horizon = addDaysISO(today, 13), nextWeekEnd = addDaysISO(today, 6);
    const fix = t => t.replace(/\bon (Today|Tomorrow)\b/g, (m, w) => w.toLowerCase());
    const push = i => out.push({ ...i, title: fix(i.title), body: fix(i.body) });
    const upcoming = expand(activities, today, horizon);
    const days = []; for (let d = today; d <= horizon; d = addDaysISO(d, 1)) days.push(d);
    const perDay = Object.fromEntries(days.map(d => [d, upcoming.filter(a => a.date === d)]));
    const loads = Object.fromEntries(days.map(d => [d, dayLoad(perDay[d], win[0], win[1])]));
    const hasAny = activities.length > 0;

    if (!hasAny) {
      push({ id: 'empty', kind: 'empty', level: 'info', title: 'Add a few activities to unlock insights', body: 'DayForm looks at your schedule to spot overloaded days, free time and patterns. Add activities or apply a template to begin.', action: { type: 'page', value: 'templates', label: 'Browse templates' } });
      return out;
    }

    // 1 · Conflicts
    const pairs = conflictPairs(upcoming);
    if (pairs.length) {
      const [a, b] = pairs[0], n = new Set(pairs.map(p => p[0].date)).size;
      push({ id: 'conflicts', kind: 'conflict', level: 'alert', title: `${pairs.length} schedule conflict${pairs.length > 1 ? 's' : ''} in the next two weeks`, body: `“${a.title}” overlaps “${b.title}” on ${niceDate(a.date, today)} (${a.start}–${a.end} / ${b.start}–${b.end})${n > 1 ? `, plus ${n - 1} more day${n > 2 ? 's' : ''} affected` : ''}. Move one of them or shorten it.`, action: { type: 'day', value: a.date, label: `Open ${niceDate(a.date, today)}` } });
    }

    // 2 · Overloaded days
    const heavy = days.filter(d => loads[d].scheduled >= 480 || loads[d].count >= 7).sort((x, y) => loads[y].scheduled - loads[x].scheduled);
    const light = days.slice(0, 7).filter(d => loads[d].scheduled < 300 && loads[d].longest && loads[d].longest[1] - loads[d].longest[0] >= 60);
    heavy.slice(0, 2).forEach((d, i) => {
      const L = loads[d], movers = perDay[d].filter(a => ['Task', 'Personal', 'Routine', 'Work'].includes(a.category) && !a.completed).sort((a, b) => duration(b) - duration(a));
      let tip = '';
      const target = light.filter(x => x !== d).sort((x, y) => loads[x].scheduled - loads[y].scheduled)[0];
      if (movers[0] && target) { const g = loads[target].longest; tip = ` Consider moving “${movers[0].title}” (${fmtDur(duration(movers[0]))}) to ${niceDate(target, today)}, which has a free block ${minsToTime(g[0])}–${minsToTime(g[1])}.`; }
      push({ id: 'overload-' + d, kind: 'overload', level: 'warn', title: `${niceDate(d, today)} looks overloaded`, body: `${L.count} activities and ${fmtDur(L.scheduled)} scheduled${L.longest ? `; your longest free gap is only ${fmtDur(L.longest[1] - L.longest[0])}` : ' with no free gap in your day'}.${tip}`, action: { type: 'day', value: d, label: `Open ${niceDate(d, today)}` } });
    });

    // 3 · Back-to-back stretches without a break
    for (const d of days.slice(0, 7)) {
      const iv = mergeIntervals(perDay[d].map(a => [timeMins(a.start), timeMins(a.end)]));
      let s = null, e = null, best = null;
      for (const [x, y] of iv) { if (s !== null && x - e <= 10) e = y; else { if (s !== null && (!best || e - s > best[1] - best[0])) best = [s, e]; s = x; e = y; } }
      if (s !== null && (!best || e - s > best[1] - best[0])) best = [s, e];
      if (best && best[1] - best[0] >= 240) { push({ id: 'stretch-' + d, kind: 'break', level: 'tip', title: `Long stretch without a break on ${niceDate(d, today)}`, body: `${minsToTime(best[0])}–${minsToTime(best[1])} is ${fmtDur(best[1] - best[0])} back-to-back. A 10–15 minute gap helps you stay sharp.`, action: { type: 'day', value: d, label: `Open ${niceDate(d, today)}` } }); break; }
    }

    // 4 · Unfinished
    const late = overdue(activities, now, 14);
    if (late.length) {
      const names = late.slice(-3).reverse().map(a => `“${a.title}”`).join(', ');
      push({ id: 'unfinished', kind: 'unfinished', level: late.length >= 5 ? 'warn' : 'tip', title: `${late.length} unfinished ${late.length === 1 ? 'activity' : 'activities'} from the last two weeks`, body: `Most recent: ${names}. Mark them done if you completed them, or reschedule them.`, action: { type: 'page', value: 'dashboard', label: 'Review on dashboard' } });
    }

    // 5 · Free time (next 7 days, today only if there is still time left)
    let best = null;
    for (const d of days.slice(0, 7)) {
      const L = dayLoad(perDay[d].filter(a => d !== today || timeMins(a.end) > nowMins(now)), d === today ? Math.max(win[0], Math.ceil(nowMins(now) / 15) * 15) : win[0], win[1]);
      if (L.longest && L.longest[1] - L.longest[0] >= 90 && (!best || L.longest[1] - L.longest[0] > best.len)) best = { d, g: L.longest, len: L.longest[1] - L.longest[0] };
    }
    if (best) push({ id: 'free', kind: 'free', level: 'tip', title: `${fmtDur(best.len)} free on ${niceDate(best.d, today)}`, body: `${minsToTime(best.g[0])}–${minsToTime(best.g[1])} is your biggest open block this week.${late.length ? ` A good slot to catch up on “${late[late.length - 1].title}”.` : ' Good for focused study, a longer workout, or deliberate rest.'}`, action: { type: 'day', value: best.d, label: `Open ${niceDate(best.d, today)}` } });

    // 6 · Balance (this week window: next 7 days)
    const week = upcoming.filter(a => a.date <= nextWeekEnd), cats = {};
    week.forEach(a => { cats[a.category] = (cats[a.category] || 0) + duration(a); });
    const past = expand(activities, addDaysISO(today, -28), addDaysISO(today, -1));
    if (!cats.Workout && past.filter(a => a.category === 'Workout').length >= 2) push({ id: 'no-workout', kind: 'balance', level: 'tip', title: 'No workouts planned this week', body: 'You trained regularly over the last month, but nothing is scheduled in the next 7 days. Even one short session keeps the habit alive.', action: { type: 'page', value: 'workout', label: 'Open workout planner' } });
    const wk = days.slice(0, 7).map(d => perDay[d].some(a => a.category === 'Workout'));
    for (let i = 0; i + 2 < wk.length; i++) if (wk[i] && wk[i + 1] && wk[i + 2]) { push({ id: 'rest', kind: 'balance', level: 'tip', title: 'Three workout days in a row', body: `Workouts are scheduled on ${niceDate(days[i], today)}, ${niceDate(days[i + 1], today)} and ${niceDate(days[i + 2], today)}. Consider a rest or mobility day between them.`, action: { type: 'day', value: days[i + 1], label: 'Open the middle day' } }); break; }
    const mealDays = days.slice(0, 7).filter(d => perDay[d].some(a => a.category === 'Meal'));
    if (mealDays.length >= 2 && mealDays.length < 7) { const miss = days.slice(0, 7).filter(d => !mealDays.includes(d)); push({ id: 'meals', kind: 'balance', level: 'info', title: `No meals planned on ${miss.length} of the next 7 days`, body: `You plan meals on some days, but ${miss.slice(0, 3).map(d => niceDate(d, today)).join(', ')}${miss.length > 3 ? '…' : ''} ${miss.length === 1 ? 'has' : 'have'} none. Planned meals make time for breaks too.`, action: { type: 'page', value: 'meals', label: 'Open meal planner' } }); }
    const late22 = week.filter(a => timeMins(a.start) >= 1320 || timeMins(a.end) > 1380);
    if (late22.length >= 3) push({ id: 'late', kind: 'balance', level: 'tip', title: `${late22.length} late-night activities this week`, body: 'Several activities run past 22:00. If sleep matters, try moving a few earlier in the day.', action: { type: 'page', value: 'schedule', label: 'Open schedule' } });
    if (!week.length) push({ id: 'open-week', kind: 'free', level: 'info', title: 'Your next 7 days are empty', body: 'Apply a template to start from a good rhythm, or add the first activity.', action: { type: 'page', value: 'templates', label: 'Browse templates' } });

    // 7 · Patterns from history
    const P = patterns(activities, now, 28);
    if (P.total >= 10) {
      const overall = Math.round(P.timeOfDay.reduce((s, x) => s + x.done, 0) / P.total * 100);
      const tb = P.timeOfDay.filter(x => x.n >= 5).sort((a, b) => b.rate - a.rate);
      if (tb.length >= 2 && tb[0].rate - tb[tb.length - 1].rate >= 25) push({ id: 'pattern-time', kind: 'pattern', level: 'info', title: `You finish more in the ${tb[0].name.toLowerCase()}`, body: `${tb[0].rate}% of your ${tb[0].name.toLowerCase()} activities get done, versus ${tb[tb.length - 1].rate}% in the ${tb[tb.length - 1].name.toLowerCase()}. Put the important things in the ${tb[0].name.toLowerCase()} when you can.` });
      const wd = P.weekday.filter(x => x.n >= 4).sort((a, b) => a.rate - b.rate);
      if (wd.length >= 3 && wd[0].rate <= overall - 20) push({ id: 'pattern-day', kind: 'pattern', level: 'info', title: `${DAYNAME[wd[0].day]}s are your hardest day`, body: `Only ${wd[0].rate}% of ${DAYNAME[wd[0].day]} activities get done (overall: ${overall}%). Consider a lighter ${DAYNAME[wd[0].day]}.` });
      const cw = P.category.filter(x => x.n >= 5).sort((a, b) => a.rate - b.rate)[0];
      if (cw && cw.rate <= 50) push({ id: 'pattern-cat', kind: 'pattern', level: 'tip', title: `${cw.category} sessions often slip`, body: `You complete ${cw.rate}% of ${cw.category.toLowerCase()} activities (${cw.done} of ${cw.n} in the last 4 weeks). Shorter sessions or a more reliable time slot may help.` });
    }

    // 8 · Positive reinforcement
    const sk = streaks(activities, now);
    if (sk.current >= 3) push({ id: 'streak', kind: 'streak', level: 'good', title: `${sk.current}-day streak`, body: `You completed everything planned for ${sk.current} days in a row${sk.best > sk.current ? ` (best: ${sk.best})` : ' — your best so far'}. Keep it going.` });
    const wkStart = toISO(startOfWeek(now)), thisW = statsFor(activities, wkStart, today, now), lastW = statsFor(activities, addDaysISO(wkStart, -7), addDaysISO(wkStart, -1), now);
    if (thisW.due >= 3 && lastW.due >= 3 && thisW.rate - lastW.rate >= 10) push({ id: 'trend-up', kind: 'streak', level: 'good', title: 'Completion is up this week', body: `${thisW.rate}% of due activities done so far this week, compared with ${lastW.rate}% last week.` });

    return out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  }

  /** One-paragraph weekly/monthly recap used by the Analytics page. */
  function summarySentence(s, label) {
    if (!s.total) return `Nothing was scheduled ${label}.`;
    if (!s.due) return `${s.total} ${s.total === 1 ? 'activity is' : 'activities are'} scheduled ${label}; none are due yet.`;
    const top = s.byCategory[0];
    return `${label[0].toUpperCase() + label.slice(1)} you completed ${s.done} of ${s.due} due activities (${s.rate}%), spending ${fmtDur(s.minutesDone)} on finished work${top ? `. ${top.category} took the most scheduled time (${fmtDur(top.minutes)})` : ''}${s.missed ? `. ${s.missed} ${s.missed === 1 ? 'activity was' : 'activities were'} not marked done` : ''}.`;
  }

  return { pad, toISO, isISODate, isTime, parseDate, addDays, addDaysISO, startOfWeek, weekdayNum, timeMins, minsToTime, daysBetween, fmtDur, duration, nowMins,
    REPEATS, REPEAT_LABEL, isRecurring, occursOn, occurrence, occId, splitId, expand, occurrencesOn, findOccurrence,
    overlaps, conflictIds, conflictPairs, conflictsFor, mergeIntervals, dayLoad,
    newId, normalizeActivity, normalizeTemplate, normalizeData, parseImport, mergeData,
    overdue, isDue, statsFor, streaks, patterns, generateInsights, summarySentence, dayName };
});
