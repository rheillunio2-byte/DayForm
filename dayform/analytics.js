'use strict';
/* ==========================================================================
   Analytics + DayForm Insights pages. All numbers come from logic.js (DF);
   this file only draws them. Charts are plain HTML/CSS — no library.
   ========================================================================== */
(function () {
  const ana = { view: 'week', offset: 0 };

  function period(offset = ana.offset, view = ana.view) {
    const base = new Date(today);
    if (view === 'week') {
      const s = addDays(startOfWeek(base), 7 * offset), e = addDays(s, 6);
      return { from: toISO(s), to: toISO(e), label: `${fmt(s)} – ${fmt(e, { month: 'short', day: 'numeric', year: 'numeric' })}`, phrase: offset === 0 ? 'this week' : offset === -1 ? 'last week' : `in the week of ${fmt(s)}`, noun: 'week' };
    }
    const s = new Date(base.getFullYear(), base.getMonth() + offset, 1), e = new Date(s.getFullYear(), s.getMonth() + 1, 0);
    return { from: toISO(s), to: toISO(e), label: fmt(s, { month: 'long', year: 'numeric' }), phrase: offset === 0 ? 'this month' : offset === -1 ? 'last month' : `in ${fmt(s, { month: 'long' })}`, noun: 'month' };
  }
  const tile = (label, value, sub, extra = '') => `<div class="stat static"><span class="stat-label">${label}</span><strong>${value}</strong><small>${sub}${extra}</small></div>`;
  const delta = (cur, prev, unit = 'pts') => cur === null || prev === null ? '' : cur === prev ? ' · same as before' : ` · <span class="${cur > prev ? 'up' : 'down'}">${cur > prev ? '▲' : '▼'} ${Math.abs(cur - prev)} ${unit}</span>`;
  const pctOr = v => v === null ? 'not enough data' : v + '%';

  function dailyChart(S) {
    const days = S.byDay, max = Math.max(1, ...days.map(d => d.total)), long = days.length > 8, t = toISO(today);
    const bars = days.map((d, i) => {
      const dt = parseDate(d.date), name = fmt(dt, { weekday: 'long', month: 'short', day: 'numeric' }), desc = `${name}: ${d.done} of ${d.total} done${d.minutes ? `, ${fmtDur(d.minutes)} scheduled` : ''}`;
      const lab = long ? ((i % 5 === 0 || i === days.length - 1) ? dt.getDate() : '') : fmt(dt, { weekday: 'short' });
      return `<button type="button" class="bar ${d.date === t ? 'is-today' : ''}" data-day="${d.date}" aria-label="${attr(desc)}. Open day." title="${attr(desc)}"><span class="bar-col"><span class="bar-total grow" style="height:${d.total / max * 100}%"><span class="bar-done" style="height:${d.total ? d.done / d.total * 100 : 0}%"></span></span></span><span class="bar-label">${lab}</span></button>`;
    }).join('');
    const rows = days.map(d => `<tr><td>${fmt(parseDate(d.date), { weekday: 'short', month: 'short', day: 'numeric' })}</td><td>${d.total}</td><td>${d.done}</td><td>${fmtDur(d.minutes)}</td></tr>`).join('');
    return `<div class="ana-card"><div class="card-head"><h2>Activities per day</h2><span class="legend"><i class="sw done"></i>Done<i class="sw rest"></i>Not done / upcoming</span></div>
      <div class="bars ${long ? 'long' : ''}" role="group" aria-label="Activities per day">${bars}</div>
      <details class="tbl"><summary>View as table</summary><table><thead><tr><th>Day</th><th>Planned</th><th>Done</th><th>Scheduled time</th></tr></thead><tbody>${rows}</tbody></table></details></div>`;
  }
  function categoryChart(S) {
    const cats = S.byCategory, max = Math.max(1, ...cats.map(c => c.minutes)), totalMin = cats.reduce((s, c) => s + c.minutes, 0) || 1;
    if (!cats.length) return `<div class="ana-card"><div class="card-head"><h2>Time by category</h2></div><div class="empty-state">No activities in this period.</div></div>`;
    const rows = cats.map(c => {
      const done = c.minutes ? c.minutesDone / c.minutes * 100 : 0, share = Math.round(c.minutes / totalMin * 100);
      return `<div class="cat-row cat-${catKey(c.category)}"><span class="cat-name"><i></i>${esc(c.category)}</span><span class="cat-bar" role="img" aria-label="${attr(`${c.category}: ${fmtDur(c.minutes)} scheduled, ${fmtDur(c.minutesDone)} done`)}"><span class="cat-fill" style="width:${c.minutes / max * 100}%"><span class="cat-done" style="width:${done}%"></span></span></span><span class="cat-val"><b>${fmtDur(c.minutes)}</b><small>${share}% · ${c.due ? Math.round(c.done / c.due * 100) + '% done' : 'none due yet'}</small></span></div>`;
    }).join('');
    return `<div class="ana-card"><div class="card-head"><h2>Time by category</h2><span class="legend"><i class="sw done dark"></i>Done<i class="sw rest"></i>Planned</span></div>${rows}</div>`;
  }
  function patternChart(title, items, labelOf) {
    const bars = items.map(x => {
      const ok = x.n >= 3, h = ok ? x.rate : 0, d = `${labelOf(x)}: ${ok ? x.rate + '% of ' + x.n + ' due activities done' : 'not enough data yet'}`;
      return `<span class="pbar ${ok ? '' : 'empty'}" role="img" aria-label="${attr(d)}" title="${attr(d)}"><span class="pbar-col"><span class="pbar-fill grow" style="height:${h}%"></span></span><span class="pbar-val">${ok ? x.rate + '%' : '–'}</span><span class="pbar-label">${labelOf(x).slice(0, 3)}</span></span>`;
    }).join('');
    return `<div class="ana-card"><div class="card-head"><h2>${title}</h2><span class="muted sm">last 4 weeks</span></div><div class="pbars n${items.length}">${bars}</div></div>`;
  }
  function heatmap() {
    const to = toISO(today), start = toISO(addDays(startOfWeek(today), -7 * 11)), end = toISO(addDays(startOfWeek(today), 6));
    const S = DF.statsFor(state.activities, start, end, new Date()), cells = S.byDay.map(d => {
      const future = d.date > to, lvl = future ? 'f' : !d.total ? '0' : d.done === 0 ? '1' : d.done < d.total ? (d.done / d.total < .5 ? '2' : '3') : '4';
      const desc = `${fmt(parseDate(d.date), { weekday: 'short', month: 'short', day: 'numeric' })}: ${d.total ? `${d.done} of ${d.total} done` : future ? 'upcoming' : 'nothing planned'}`;
      return `<button type="button" class="hm l${lvl} ${d.date === to ? 'is-today' : ''}" data-day="${d.date}" aria-label="${attr(desc)}" title="${attr(desc)}"></button>`;
    }).join('');
    return `<div class="ana-card"><div class="card-head"><h2>Consistency</h2><span class="muted sm">last 12 weeks</span></div><div class="heat">${cells}</div><div class="legend heat-legend"><span>Less done</span><i class="hm l1"></i><i class="hm l2"></i><i class="hm l3"></i><i class="hm l4"></i><span>All done</span></div></div>`;
  }

  function renderAnalytics() {
    const p = period(), prev = period(ana.offset - 1), now = new Date();
    const S = DF.statsFor(state.activities, p.from, p.to, now), P = DF.statsFor(state.activities, prev.from, prev.to, now), K = DF.streaks(state.activities, now);
    $('anaLabel').textContent = p.label;
    $('anaSub').textContent = ana.view === 'week' ? 'Your week in numbers.' : 'Your month in numbers.';
    ['Week', 'Month'].forEach(n => { const b = $('ana' + n), on = ana.view === n.toLowerCase(); b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    const T = DF.patterns(state.activities, now, 28);
    const cmp = prev.noun === 'week' ? 'last week' : 'last month';
    $('analyticsBody').innerHTML = !state.activities.length
      ? `<div class="empty-state"><strong>No data to analyse yet</strong>Add activities and mark them done — charts and patterns appear here.<div class="empty-actions"><button class="btn primary sm" data-add-category="Academic">${icon('plus')}Add activity</button><button class="btn secondary sm" data-goto="templates">Browse templates</button></div></div>`
      : `<p class="ana-summary">${esc(DF.summarySentence(S, p.phrase))}</p>
      <div class="stats-grid">
        ${tile('Completion', S.rate === null ? '—' : S.rate + '%', S.due ? `${S.done} of ${S.due} due` : 'Nothing due yet', delta(S.rate, P.rate).replace('before', cmp))}
        ${tile('Finished time', fmtDur(S.minutesDone), `of ${fmtDur(S.minutes)} planned`)}
        ${tile('Active days', S.activeDays, `of ${S.byDay.length} days`)}
        ${tile('Missed', S.missed, S.missed ? 'due but not marked done' : 'Nothing slipped')}
        ${tile('Streak', `${K.current} ${K.current === 1 ? 'day' : 'days'}`, K.best ? `Best: ${K.best}` : 'Finish a full day to start')}
      </div>
      <div class="ana-grid">${dailyChart(S)}${categoryChart(S)}</div>
      <div class="ana-grid three">${patternChart('Completion by weekday', T.weekday, x => DAYFULL[x.day])}${patternChart('Completion by time of day', T.timeOfDay, x => x.name)}${heatmap()}</div>`;
  }
  $('anaWeek').addEventListener('click', () => { ana.view = 'week'; ana.offset = 0; renderAnalytics(); });
  $('anaMonth').addEventListener('click', () => { ana.view = 'month'; ana.offset = 0; renderAnalytics(); });
  $('anaPrev').addEventListener('click', () => { ana.offset--; renderAnalytics(); });
  $('anaNext').addEventListener('click', () => { ana.offset++; renderAnalytics(); });
  $('anaToday').addEventListener('click', () => { ana.offset = 0; renderAnalytics(); });
  pageRenderers.analytics = renderAnalytics;

  /* ---------- DayForm Insights ---------- */
  const LEVELS = { alert: ['Needs attention', 'alert'], warn: ['Heads up', 'alert'], tip: ['Suggestions', 'sparkles'], good: ['Going well', 'flame'], info: ['Patterns & notes', 'sparkles'] };
  function weekLoadHTML() {
    const win = planWindow(), t = toISO(today);
    const rows = Array.from({ length: 7 }, (_, i) => {
      const iso = DF.addDaysISO(t, i), acts = DF.occurrencesOn(state.activities, iso), L = DF.dayLoad(acts, win[0], win[1]), over = L.scheduled >= 480 || L.count >= 7;
      return `<button type="button" class="load-row ${over ? 'over' : ''}" data-day="${iso}" aria-label="${attr(`${DF.dayName(iso)}: ${L.count} activities, ${fmtDur(L.scheduled)} scheduled, ${L.utilization}% of your day booked`)}"><span class="load-day">${i === 0 ? 'Today' : fmt(parseDate(iso), { weekday: 'short', day: 'numeric' })}</span><span class="load-track"><span class="load-fill" style="width:${Math.min(100, L.utilization)}%"></span></span><span class="load-val">${L.count ? `${fmtDur(L.scheduled)}` : 'Free'}<small>${L.count ? L.utilization + '%' : ''}</small></span></button>`;
    }).join('');
    return `<div class="ana-card"><div class="card-head"><h2>Next 7 days</h2><span class="muted sm">share of your ${DF.minsToTime(win[0])}–${DF.minsToTime(win[1])} day that is booked</span></div><div class="load-list">${rows}</div></div>`;
  }
  function renderInsights() {
    const ins = getInsights(), body = $('insightsBody');
    const groups = Object.keys(LEVELS).map(l => [l, ins.filter(i => i.level === l)]).filter(([, a]) => a.length);
    body.innerHTML = weekLoadHTML() + (ins.length ? groups.map(([l, items]) => `<section class="ins-group"><h2>${LEVELS[l][0]} <span>${items.length}</span></h2>${items.map(i => `<article class="ins-card lvl-${i.level}"><span class="ins-icon">${icon(LEVELS[l][1])}</span><div><h3>${esc(i.title)}</h3><p>${esc(i.body)}</p>${i.action ? `<button type="button" class="btn secondary sm" data-ins-type="${i.action.type}" data-ins-value="${attr(i.action.value)}">${esc(i.action.label)}${icon('arrow-right', 'xs')}</button>` : ''}</div></article>`).join('')}</section>`).join('')
      : `<div class="empty-state"><strong>Nothing to flag</strong>Your schedule looks balanced for the next two weeks.</div>`);
    updateInsightBadge();
  }
  $('insightsBody').addEventListener('click', e => {
    const b = e.target.closest('[data-ins-type]'); if (!b) return;
    if (b.dataset.insType === 'day') { state.cursor = parseDate(b.dataset.insValue); state.view = 'day'; setPage('schedule'); } else setPage(b.dataset.insValue);
  });
  pageRenderers.insights = renderInsights;
})();
