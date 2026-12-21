const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../src/core.js');

const record = (id, hours, day, result = 'success', kiln = 'A', profile = 'Cone 6') => {
  const end = new Date(`2026-01-${String(day).padStart(2, '0')}T18:00:00Z`).toISOString();
  const start = new Date(Date.parse(end) - hours * 3600000).toISOString();
  return { id, kiln, profile, startedAt: start, endedAt: end, result, loadNote: '', note: '' };
};

test('durationMinutes rejects invalid or reversed times', () => {
  assert.equal(Core.durationMinutes('bad', 'bad'), null);
  assert.equal(Core.durationMinutes('2026-01-01T10:00:00Z', '2026-01-01T09:00:00Z'), null);
  assert.equal(Core.durationMinutes('2026-01-01T09:00:00Z', '2026-01-01T10:30:00Z'), 90);
});

test('median handles odd and even samples', () => {
  assert.equal(Core.median([7, 1, 3]), 3);
  assert.equal(Core.median([1, 8, 4, 5]), 4.5);
  assert.equal(Core.median([]), null);
});

test('slow warning needs three earlier successes and compares only same group', () => {
  const rows = [record('a', 8, 1), record('b', 8.5, 2), record('c', 8.25, 3), record('first', 10, 4, 'success', 'B', 'Cone 6'), record('slow', 10, 5)];
  const results = Core.analyze(rows);
  assert.equal(results.get('a').slow, false);
  assert.equal(results.get('first').baselineMinutes, null);
  assert.equal(results.get('slow').slow, true);
  assert.equal(results.get('slow').historyCount, 3);
});

test('aborted and unknown runs do not affect the baseline', () => {
  const rows = [record('a', 8, 1), record('b', 8, 2), record('c', 8, 3), record('abort', 30, 4, 'aborted'), record('unknown', 30, 5, 'unknown'), record('next', 8.1, 6)];
  const results = Core.analyze(rows);
  assert.equal(results.get('abort').slow, false);
  assert.equal(results.get('next').baselineMinutes, 480);
  assert.equal(results.get('next').slow, false);
});

test('CSV round trip preserves commas, quotes and newlines', () => {
  const source = [{ ...record('id-1', 8.5, 1), loadNote: '半窑, 小件', note: 'line 1, "ok"\nline 2' }];
  const decoded = Core.parseCsv(Core.toCsv(source));
  assert.equal(decoded[0].loadNote, source[0].loadNote);
  assert.equal(decoded[0].note, source[0].note);
  assert.equal(decoded[0].profile, source[0].profile);
});

test('CSV export neutralizes spreadsheet formula prefixes', () => {
  const source = [{ ...record('x', 8, 1), kiln: '=1+1' }];
  const csv = Core.toCsv(source);
  assert.match(csv, /'=/);
  assert.equal(Core.parseCsv(csv)[0].kiln, '=1+1');
});

test('CSV import rejects missing columns and invalid records', () => {
  assert.throws(() => Core.parseCsv('kiln,profile\nA,B'), /CSV 缺少列/);
  assert.throws(() => Core.parseCsv('kiln,profile,startedAt,endedAt,result\nA,B,2026-01-01,2025-01-01,success'), /结束时间必须晚于/);
  assert.match(Core.validateRecord(record('short', 0.008, 1)).join('；'), /至少需要 1 分钟/);
});

test('CSV parser accepts CR-only lines and rejects ambiguous structures', () => {
  const input = 'kiln,profile,startedAt,endedAt,result\rA,B,2026-01-01T09:00:00Z,2026-01-01T10:00:00Z,success';
  assert.equal(Core.parseCsv(input).length, 1);
  assert.throws(() => Core.parseCsv('kiln,kiln,profile,startedAt,endedAt,result\nA,A,B,2026-01-01T09:00:00Z,2026-01-01T10:00:00Z,success'), /重复列名/);
  assert.throws(() => Core.parseCsv('kiln,profile,startedAt,endedAt,result\nA,B,2026-01-01T09:00:00Z,2026-01-01T10:00:00Z,success,extra'), /列数与表头不一致/);
  assert.throws(() => Core.parseCsv('kiln,profile,startedAt,endedAt,result\nA"x,B,2026-01-01T09:00:00Z,2026-01-01T10:00:00Z,success'), /字段中含有引号/);
});

test('records with different case/outer spaces use the same profile group', () => {
  const rows = [record('a', 8, 1), { ...record('b', 8, 2), kiln: ' a ', profile: 'cone 6' }, record('c', 8, 3), { ...record('d', 10, 4), kiln: 'A', profile: 'CONE 6' }];
  assert.equal(Core.analyze(rows).get('d').slow, true);
});

test('the local page contains every DOM id used by the UI script and no remote assets', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'src', 'app.js'), 'utf8');
  const declared = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]));
  const used = [...app.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map(match => match[1]);
  assert.deepEqual(used.filter(id => !declared.has(id)), []);
  assert.doesNotMatch(html, /<(?:script|link)[^>]+(?:src|href)=["']https?:/i);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'styles.css'), 'utf8'), /@import\s+url\(["']?https?:/i);
});
