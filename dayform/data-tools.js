'use strict';
/* ==========================================================================
   Data tools: JSON backup, validated restore, safety snapshots, reset,
   planning-window setting and the Settings page status. Uses app.js globals.
   ========================================================================== */
(function () {
  const stamp = () => toISO(new Date());
  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportBackup() {
    const body = { ...payload(), exportedAt: new Date().toISOString() };
    downloadBlob(new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' }), `dayform-backup-${stamp()}.json`);
    prefs.lastBackup = Date.now(); savePrefs(); toast('Backup downloaded.');
    if (state.page === 'dashboard') renderBanners(); if (state.page === 'settings') renderSettings();
  }
  actions.export = exportBackup;
  actions.import = () => $('importFile').click();
  actions['dismiss-nudge'] = () => { prefs.nudgeDismissed = Date.now(); savePrefs(); renderBanners(); };
  actions['download-corrupt'] = () => {
    const raw = lsGet(KEYS.corrupt); if (!raw) { toast('The original data is no longer available.', 'error'); return; }
    downloadBlob(new Blob([raw], { type: 'text/plain' }), `dayform-unreadable-data-${stamp()}.txt`);
  };
  actions['load-sample'] = async () => {
    if ((state.activities.length || state.templates.length) && !(await confirmDialog({ title: 'Replace with sample data?', message: 'Your current activities and templates will be replaced. A snapshot is saved first so you can undo.', confirm: 'Load sample data', danger: true }))) return;
    takeSnapshot('load sample'); state.recovery = null; sampleData(); refresh(); toast('Sample workspace loaded.', 'ok', { action: undoAction() });
  };

  /* ----- import ----- */
  let pending = null;
  $('importData').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    if (file.size > 8e6) { toast('That file is larger than 8 MB — it doesn’t look like a DayForm backup.', 'error'); return; }
    let text; try { text = await file.text(); } catch (err) { toast('Couldn’t read that file.', 'error'); return; }
    const r = DF.parseImport(text);
    if (!r.ok) { toast(r.error, 'error'); return; }
    pending = r; renderImportPreview(r); openModal('importModal');
  });
  function renderImportPreview(r) {
    const bad = r.dropped.filter(d => d.kind !== 'template-item');
    $('importSummary').innerHTML = `<div><span>Activities in file</span><b>${r.activities.length}</b></div><div><span>Templates in file</span><b>${r.templates.length}</b></div><div><span>Currently in DayForm</span><b>${state.activities.length} activities · ${state.templates.length} templates</b></div>${r.dropped.length ? `<div><span>Skipped (invalid)</span><b>${r.dropped.length}</b></div>` : ''}`;
    $('importProblems').innerHTML = r.dropped.length ? `<ul class="cp-list" style="margin-top:12px">${r.dropped.slice(0, 5).map(d => `<li><b>${esc(d.kind)}${d.index !== undefined && d.kind !== 'template-item' ? ' #' + (d.index + 1) : ''}</b> — ${esc(d.reason)}</li>`).join('')}${r.dropped.length > 5 ? `<li>…and ${r.dropped.length - 5} more</li>` : ''}</ul><p class="cp-note">Invalid entries are not imported. Everything else is.</p>` : '';
    setSeg('importMode', 'merge');
    $('importConfirm').disabled = !r.activities.length && !r.templates.length;
  }
  $('importConfirm').addEventListener('click', () => {
    if (!pending) return;
    takeSnapshot('import');
    let msg;
    if ($('importMode').value === 'replace') {
      state.activities = pending.activities; state.templates = pending.templates;
      msg = `Imported ${pending.activities.length} activities and ${pending.templates.length} templates.`;
    } else {
      const m = DF.mergeData({ activities: state.activities, templates: state.templates }, pending);
      state.activities = m.activities; state.templates = m.templates;
      msg = `Added ${m.addedA} activities and ${m.addedT} templates${m.skipped ? ` (${m.skipped} already present)` : ''}.`;
    }
    state.recovery = null; pending = null; save(); closeModal('importModal'); refresh(); renderDashboardIfHidden(); toast(msg, 'ok', { action: undoAction() });
  });
  const renderDashboardIfHidden = () => { if (state.page !== 'dashboard') renderDashboard(); };

  /* ----- settings page ----- */
  $('backupData').addEventListener('click', exportBackup);
  $('resetData').addEventListener('click', async () => {
    if (await confirmDialog({ title: 'Reset this workspace?', message: 'Your current activities and templates will be replaced with the original sample data. A snapshot is saved first so you can undo.', confirm: 'Reset workspace', danger: true })) {
      takeSnapshot('reset'); state.recovery = null; sampleData(); refresh(); renderSettings(); toast('Sample workspace restored.', 'ok', { action: undoAction() });
    }
  });
  $('restoreSnapshot').addEventListener('click', async () => {
    const s = readSnapshot(); if (!s) return;
    if (await confirmDialog({ title: 'Restore the safety snapshot?', message: `This brings back ${s.activities.length} activities and ${s.templates.length} templates saved before “${s.reason}”. Your current data will be replaced.`, confirm: 'Restore' })) {
      state.recovery = null; restoreSnapshot(); renderSettings(); toast('Snapshot restored.');
    }
  });
  function renderSettings() {
    const bytes = (lsGet(STORAGE_KEY) || '').length, kb = Math.max(1, Math.round(bytes / 1024));
    $('storageStatus').textContent = store.ok ? `Saved in this browser · ${state.activities.length} activities, ${state.templates.length} templates (${kb} KB)` : 'Not saving — storage is blocked or full. Export a backup to keep your data.';
    const lb = prefs.lastBackup ? `Last export: ${fmt(new Date(prefs.lastBackup), { month: 'short', day: 'numeric', year: 'numeric' })}.` : 'You haven’t exported a backup yet.';
    $('backupInfo').textContent = `Download a backup of your activities and templates. ${lb}`;
    const s = readSnapshot();
    $('snapshotInfo').textContent = s ? `Saved ${fmt(new Date(s.ts), { month: 'short', day: 'numeric' })} ${new Date(s.ts).toTimeString().slice(0, 5)} before “${s.reason}” · ${s.activities.length} activities.` : 'No safety snapshot yet. One is saved before deletes, imports, resets and template applies.';
    $('restoreSnapshot').disabled = !s;
    $('dayStart').value = prefs.dayStart; $('dayEnd').value = prefs.dayEnd;
  }
  pageRenderers.settings = renderSettings;
  function setWindow() {
    const s = $('dayStart').value, e = $('dayEnd').value;
    if (!DF.isTime(s) || !DF.isTime(e) || timeMins(e) - timeMins(s) < 120) { toast('Your day needs to be at least 2 hours long.', 'error'); renderSettings(); return; }
    prefs.dayStart = s; prefs.dayEnd = e; savePrefs(); toast('Planning window updated.');
  }
  $('dayStart').addEventListener('change', setWindow); $('dayEnd').addEventListener('change', setWindow);
  document.addEventListener('dayform:ready', renderSettings);
})();
