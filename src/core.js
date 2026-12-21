(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.KilnWatchCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RESULT_LABELS = Object.freeze({ success: '完成', aborted: '中止', unknown: '未知' });
  const CSV_HEADERS = ['id', 'kiln', 'profile', 'startedAt', 'endedAt', 'result', 'loadNote', 'note'];

  function durationMinutes(startedAt, endedAt) {
    const start = Date.parse(startedAt);
    const end = Date.parse(endedAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
    return Math.round((end - start) / 60000);
  }

  function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function normalizedKey(value) {
    return String(value ?? '').trim().toLocaleLowerCase();
  }

  function profileKey(record) {
    return `${normalizedKey(record.kiln)}\u0000${normalizedKey(record.profile)}`;
  }

  function validateRecord(record) {
    const errors = [];
    if (!String(record.kiln ?? '').trim()) errors.push('窑炉名称不能为空');
    if (!String(record.profile ?? '').trim()) errors.push('程序标识不能为空');
    const minutes = durationMinutes(record.startedAt, record.endedAt);
    if (minutes === null) errors.push('结束时间必须晚于有效的开始时间');
    else if (minutes < 1) errors.push('烧成时长至少需要 1 分钟');
    if (!Object.hasOwn(RESULT_LABELS, record.result)) errors.push('结果状态无效');
    return errors;
  }

  // A record is compared only with earlier successful firings of the same kiln/profile.
  // This is descriptive, not a diagnosis. Three historical observations are required.
  function analyze(records, threshold = 0.15, minHistory = 3) {
    const sorted = [...records].sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt));
    const history = new Map();
    const results = new Map();
    for (const record of sorted) {
      const minutes = durationMinutes(record.startedAt, record.endedAt);
      const key = profileKey(record);
      const previous = history.get(key) || [];
      const baseline = previous.length >= minHistory ? median(previous) : null;
      const deltaRatio = baseline && minutes !== null ? (minutes - baseline) / baseline : null;
      results.set(record.id, {
        baselineMinutes: baseline,
        historyCount: previous.length,
        deltaRatio,
        slow: record.result === 'success' && baseline !== null && deltaRatio >= threshold
      });
      if (record.result === 'success' && minutes !== null) {
        if (!history.has(key)) history.set(key, []);
        history.get(key).push(minutes);
      }
    }
    return results;
  }

  function formatDuration(minutes) {
    if (!Number.isFinite(minutes)) return '—';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours ? `${hours} 小时 ${String(rest).padStart(2, '0')} 分` : `${rest} 分`;
  }

  function quoteCsv(value) {
    let text = String(value ?? '');
    // Keep CSV values from being interpreted as spreadsheet formulas on open.
    if (/^[\t\r\n ]*[=+\-@]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  function toCsv(records) {
    return [CSV_HEADERS.join(','), ...records.map(record => CSV_HEADERS.map(key => quoteCsv(record[key])).join(','))].join('\r\n');
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let justClosedQuote = false;
    const input = String(text).replace(/^\uFEFF/, '');
    for (let i = 0; i < input.length; i++) {
      const char = input[i];
      if (quoted) {
        if (char === '"' && input[i + 1] === '"') { field += '"'; i++; }
        else if (char === '"') { quoted = false; justClosedQuote = true; }
        else field += char;
      } else if (justClosedQuote) {
        if (char === ',') { row.push(field); field = ''; justClosedQuote = false; }
        else if (char === '\n' || char === '\r') {
          if (char === '\r' && input[i + 1] === '\n') i++;
          row.push(field); rows.push(row); row = []; field = ''; justClosedQuote = false;
        } else throw new Error('CSV 引号后只能接逗号或换行');
      } else if (char === '"') {
        if (field !== '') throw new Error('CSV 未加引号的字段中含有引号');
        quoted = true;
      } else if (char === ',') { row.push(field); field = ''; }
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && input[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += char;
    }
    if (quoted) throw new Error('CSV 引号没有闭合');
    if (field !== '' || row.length || justClosedQuote) { row.push(field); rows.push(row); }
    if (!rows.length) return [];
    const headers = rows.shift().map(value => value.trim());
    if (new Set(headers).size !== headers.length) throw new Error('CSV 含有重复列名');
    const required = ['kiln', 'profile', 'startedAt', 'endedAt', 'result'];
    for (const name of required) if (!headers.includes(name)) throw new Error(`CSV 缺少列：${name}`);
    const records = [];
    for (let index = 0; index < rows.length; index++) {
      if (rows[index].every(value => value === '')) continue;
      if (rows[index].length !== headers.length) throw new Error(`CSV 第 ${index + 2} 行列数与表头不一致`);
      const record = Object.fromEntries(headers.map((header, column) => [header, rows[index][column] ?? '']));
      for (const key of Object.keys(record)) {
        const value = record[key];
        if (value.startsWith("'") && /^[\t\r\n ]*[=+\-@]/.test(value.slice(1))) record[key] = value.slice(1);
      }
      record.id = record.id || `import-${index}-${record.endedAt}`;
      record.result = record.result || 'unknown';
      record.loadNote = record.loadNote || '';
      record.note = record.note || '';
      const errors = validateRecord(record);
      if (errors.length) throw new Error(`CSV 第 ${index + 2} 行：${errors.join('；')}`);
      records.push(record);
    }
    return records;
  }

  return Object.freeze({ RESULT_LABELS, CSV_HEADERS, durationMinutes, median, validateRecord, analyze, formatDuration, toCsv, parseCsv });
});
