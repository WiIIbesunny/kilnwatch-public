(function () {
  'use strict';
  const Core = window.KilnWatchCore;
  const STORAGE_KEY = 'kilnwatch.records.v1';
  const ACTIVE_STORAGE_KEY = `${STORAGE_KEY}.active`;
  const form = document.getElementById('firing-form');
  const historyBody = document.getElementById('history-body');
  const toastNode = document.getElementById('toast');
  let records = readRecords();
  let activeFirings = readActiveFirings();
  let toastTimer;

  function readRecords() {
    try {
      const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(value) ? value.filter(item => !Core.validateRecord(item).length) : [];
    } catch { showToast('无法读取浏览器本地存储；当前浏览器可能限制 file:// 页面。'); return []; }
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(records)); render(); return true; }
    catch { render(); showToast('浏览器没有保存数据；请检查本地存储权限并先导出 CSV。'); return false; }
  }
  function readActiveFirings() {
    try {
      const value = JSON.parse(localStorage.getItem(ACTIVE_STORAGE_KEY) || '[]');
      return Array.isArray(value) ? value.filter(item => item.id && item.kiln && item.profile && Number.isFinite(Date.parse(item.startedAt))) : [];
    } catch { return []; }
  }
  function saveActiveFirings() {
    try { localStorage.setItem(ACTIVE_STORAGE_KEY, JSON.stringify(activeFirings)); renderActiveFirings(); return true; }
    catch { renderActiveFirings(); showToast('计时状态没有写入浏览器；请避免关闭页面并检查本地存储权限。'); return false; }
  }
  function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]); }
  function shortDate(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' }).format(date); }
  function fullDate(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date); }
  function newId() { return globalThis.crypto?.randomUUID?.() || `kw-${Date.now()}-${Math.random().toString(16).slice(2)}`; }
  function showToast(message) { toastNode.textContent = message; toastNode.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toastNode.classList.remove('show'), 2400); }
  function analysis() { return Core.analyze(records); }

  function renderChart(analyses) {
    const chart = document.getElementById('trend-chart');
    const recent = [...records].filter(record => record.result === 'success').sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt)).slice(-10);
    if (!recent.length) { chart.innerHTML = '<div class="chart-empty">添加记录后，这里会显示最近 10 次烧成用时</div>'; return; }
    const minutes = recent.map(record => Core.durationMinutes(record.startedAt, record.endedAt) || 0);
    const max = Math.max(...minutes, 1);
    chart.innerHTML = recent.map(record => {
      const value = Core.durationMinutes(record.startedAt, record.endedAt) || 0;
      const item = analyses.get(record.id);
      const height = Math.max(4, Math.round(value / max * 125));
      const isAlert = item?.slow;
      return `<div class="chart-column" title="${escapeHtml(record.kiln)} · ${escapeHtml(record.profile)} · ${Core.formatDuration(value)}"><div class="chart-bar-wrap"><div class="chart-bar${isAlert ? ' alert' : ''}" style="height:${height}px"><span class="chart-value">${Math.round(value / 60)}h${String(value % 60).padStart(2, '0')}</span></div></div><span class="chart-date">${shortDate(record.endedAt)}</span></div>`;
    }).join('');
  }

  function renderAlerts(analyses) {
    const alertList = document.getElementById('alert-list');
    const flagged = records.filter(record => analyses.get(record.id)?.slow).sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt)).slice(0, 4);
    if (!flagged.length) {
      alertList.innerHTML = '<div class="alert-empty"><strong>目前没有达到提示阈值的记录</strong>达到最低历史样本数后才比较；没提示不代表设备状态良好，也不构成安全判断。</div>';
      return;
    }
    alertList.innerHTML = flagged.map(record => {
      const item = analyses.get(record.id);
      const minutes = Core.durationMinutes(record.startedAt, record.endedAt);
      const percent = Math.round(item.deltaRatio * 100);
      return `<article class="alert-item"><strong>${escapeHtml(record.kiln)} · ${escapeHtml(record.profile)}</strong><p>${fullDate(record.endedAt)} 用时 ${Core.formatDuration(minutes)}，比此前 ${item.historyCount} 次成功记录的中位数 ${Core.formatDuration(item.baselineMinutes)} 高 ${percent}%。这是时长对比，不是原因诊断。</p></article>`;
    }).join('');
  }

  function renderTable(analyses) {
    const sorted = [...records].sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
    document.getElementById('empty-state').classList.toggle('hidden', sorted.length > 0);
    historyBody.innerHTML = sorted.map(record => {
      const item = analyses.get(record.id);
      const minutes = Core.durationMinutes(record.startedAt, record.endedAt);
      let insight = item?.slow ? `<span class="row-alert">比基线高 ${Math.round(item.deltaRatio * 100)}%</span>` : item?.baselineMinutes ? `<span>基线 ${Core.formatDuration(item.baselineMinutes)}</span>` : '<span>基线样本不足</span>';
      return `<tr><td>${fullDate(record.endedAt)}</td><td><strong>${escapeHtml(record.kiln)}</strong></td><td>${escapeHtml(record.profile)}</td><td class="duration-cell">${Core.formatDuration(minutes)}</td><td><span class="status ${escapeHtml(record.result)}">${Core.RESULT_LABELS[record.result]}</span></td><td>${insight}${record.loadNote ? `<br><small>${escapeHtml(record.loadNote)}</small>` : ''}</td><td><button class="row-delete" type="button" data-delete="${escapeHtml(record.id)}" aria-label="删除这条记录">×</button></td></tr>`;
    }).join('');
  }

  function renderActiveFirings() {
    const container = document.getElementById('active-timers');
    container.innerHTML = activeFirings.map(item => {
      const elapsed = Math.max(0, Math.round((Date.now() - Date.parse(item.startedAt)) / 60000));
      return `<div class="timer-card"><div><strong>${escapeHtml(item.kiln)} · ${escapeHtml(item.profile)}</strong><small>已计时 ${Core.formatDuration(elapsed)} · 开始 ${new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(item.startedAt))}</small></div><div class="timer-actions"><button type="button" data-finish="${escapeHtml(item.id)}" data-result="success">结束并记录</button><button type="button" data-abort="${escapeHtml(item.id)}">中止并记录</button></div></div>`;
    }).join('');
  }

  function render() {
    const result = analysis();
    document.getElementById('stat-total').textContent = String(records.length);
    const groups = new Map();
    for (const record of records) if (record.result === 'success') groups.set(`${record.kiln}\0${record.profile}`, (groups.get(`${record.kiln}\0${record.profile}`) || 0) + 1);
    document.getElementById('stat-baselines').textContent = String([...groups.values()].filter(count => count >= 4).length);
    document.getElementById('stat-alerts').textContent = String([...result.values()].filter(item => item.slow).length);
    renderChart(result); renderAlerts(result); renderTable(result); renderActiveFirings();
  }

  form.addEventListener('input', () => {
    const data = new FormData(form);
    const minutes = Core.durationMinutes(data.get('startedAt'), data.get('endedAt'));
    document.getElementById('duration-preview').textContent = minutes === null ? '填写时间后自动计算时长' : `预计记录时长：${Core.formatDuration(minutes)}`;
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const record = { id: newId(), ...data };
    const errors = Core.validateRecord(record);
    if (errors.length) return showToast(errors[0]);
    records.push(record); const persisted = save(); form.reset(); document.getElementById('duration-preview').textContent = '填写时间后自动计算时长'; if (persisted) showToast('记录已保存在本机');
  });
  historyBody.addEventListener('click', event => {
    const button = event.target.closest('[data-delete]');
    if (!button) return;
    records = records.filter(record => record.id !== button.dataset.delete); save(); showToast('记录已删除');
  });
  document.getElementById('export-csv').addEventListener('click', () => {
    const blob = new Blob(['\ufeff', Core.toCsv(records)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `kilnwatch-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); URL.revokeObjectURL(url); showToast('CSV 已导出');
  });
  document.getElementById('import-csv').addEventListener('change', async event => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      const imported = Core.parseCsv(await file.text());
      const ids = new Set(records.map(record => record.id));
      const fresh = imported.map(record => {
        const item = ids.has(record.id) ? { ...record, id: newId() } : record;
        ids.add(item.id);
        return item;
      });
      records = records.concat(fresh); const persisted = save(); if (persisted) showToast(`已导入 ${fresh.length} 条记录`);
    } catch (error) { showToast(error.message || 'CSV 导入失败'); }
    event.target.value = '';
  });
  document.getElementById('clear-data').addEventListener('click', () => {
    if (!records.length && !activeFirings.length) return showToast('当前没有记录');
    if (!window.confirm('清空已保存记录并停止所有当前计时？建议先导出 CSV 备份。')) return;
    records = []; activeFirings = [];
    try { localStorage.removeItem(ACTIVE_STORAGE_KEY); } catch { showToast('无法清除浏览器中的计时状态；请检查本地存储权限。'); }
    if (save()) showToast('本机记录和计时已清空');
  });
  document.getElementById('start-timer').addEventListener('click', () => {
    const kiln = document.getElementById('timer-kiln').value.trim();
    const profile = document.getElementById('timer-profile').value.trim();
    if (!kiln || !profile) return showToast('请填写窑炉名称和程序标识');
    activeFirings.push({ id: newId(), kiln, profile, startedAt: new Date().toISOString() });
    document.getElementById('timer-kiln').value = '';
    document.getElementById('timer-profile').value = '';
    if (saveActiveFirings()) showToast('已开始计时；计时状态保存在本机');
  });
  document.getElementById('active-timers').addEventListener('click', event => {
    const finishButton = event.target.closest('[data-finish]');
    const abortButton = event.target.closest('[data-abort]');
    const button = finishButton || abortButton;
    if (!button) return;
    const current = activeFirings.find(item => item.id === (finishButton?.dataset.finish || abortButton?.dataset.abort));
    if (!current) return;
    if (abortButton && !window.confirm('将这次烧成保存为“中止”。中止记录不会进入成功时长基线。继续？')) return;
    const record = { ...current, endedAt: new Date().toISOString(), result: abortButton ? 'aborted' : 'success', loadNote: '', note: '' };
    if (Core.validateRecord(record).length) return showToast('时间记录无效，请检查系统时间');
    records.push(record);
    activeFirings = activeFirings.filter(item => item.id !== current.id);
    const activeSaved = saveActiveFirings();
    const recordSaved = save();
    if (activeSaved && recordSaved) showToast(abortButton ? '中止记录已保存' : '烧成完成记录已保存');
  });
  document.getElementById('load-demo').addEventListener('click', () => {
    const base = new Date(); base.setDate(base.getDate() - 25);
    const offsets = [0, 5, 10, 15, 20, 25]; const hours = [8.3, 8.5, 8.2, 8.4, 8.6, 10.7];
    const demo = offsets.map((days, i) => {
      const end = new Date(base.getTime() + days * 86400000); end.setHours(18, 0, 0, 0);
      const start = new Date(end.getTime() - hours[i] * 3600000);
      return { id: `demo-${i}-${newId()}`, kiln: '演示电窑 A', profile: 'Cone 6 Slow', startedAt: start.toISOString(), endedAt: end.toISOString(), result: 'success', loadNote: i === 5 ? '演示数据：装窑条件未知' : '演示装窑', note: '合成演示记录；并非真实设备数据。' };
    });
    records = records.concat(demo); save(); showToast('已载入 6 条合成演示记录');
  });
  render();
  window.setInterval(renderActiveFirings, 60000);
})();
