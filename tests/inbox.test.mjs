// The Classroom Inbox Apps Script, run against stand-in Google services.
// Run: node --test tests/inbox.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, FakeGoogle, FakeSpreadsheet, PDF, JPEG } from './gs-mock.mjs';

const SHEET = 'application/vnd.google-apps.spreadsheet';
const FOLDER = 'application/vnd.google-apps.folder';

function ready() {
  const env = load();
  env.setup();
  return env;
}

const key = env => env.store.get('KEY');
const teacher = env => env.store.get('TEACHER_KEY');
const sheetFile = (env, prop) => env.google.files.get(env.store.get(prop));
const rowsOf = (env, prop) => sheetFile(env, prop).sheets[0].rows.map(r => r.values.map(cellText));
function cellText(c) {
  const v = c && c.userEnteredValue;
  if (!v) return '';
  return 'stringValue' in v ? v.stringValue : v.numberValue;
}
const linkOf = c => (c && c.textFormatRuns ? c.textFormatRuns[0].format.link.uri : null);
const toolsTab = env => env.ss.sheets.find(s => String(s.id) === env.store.get('HOME_TAB'));

/** Everything that should be true after a finished setup, however many times it ran. */
function assertSetUp(env) {
  const g = env.google;
  const tops = g.byName('Classroom Inbox');
  assert.equal(tops.length, 1, 'one Classroom Inbox folder');
  const top = tops[0];
  assert.equal(env.store.get('TOP_FOLDER_ID'), top.id);
  for (const [name, folderProp, sheetProp, headers] of [
    ['PagePal submissions', 'FOLDER_ID', 'PP_SHEET_ID', 18],
    ['Word Helper submissions', 'WH_FOLDER_ID', 'WH_SHEET_ID', 17],
  ]) {
    const folders = g.byName(name).filter(f => f.mimeType === FOLDER);
    const sheets = g.byName(name).filter(f => f.mimeType === SHEET);
    assert.equal(folders.length, 1, 'one ' + name + ' folder');
    assert.equal(sheets.length, 1, 'one ' + name + ' spreadsheet');
    assert.deepEqual(folders[0].parents, [top.id], name + ' folder is inside Classroom Inbox');
    assert.deepEqual(sheets[0].parents, [folders[0].id], name + ' spreadsheet is inside its folder');
    assert.equal(env.store.get(folderProp), folders[0].id);
    assert.equal(env.store.get(sheetProp), sheets[0].id);
    const tab = sheets[0].sheets[0];
    assert.equal(tab.properties.title, 'Submissions');
    assert.equal(tab.rows[0].values.length, headers, 'header row');
    assert.equal(tab.rows.filter(r => cellText(r.values[0]) === 'Received').length, 1, 'headers written once');
  }
  const home = toolsTab(env);
  assert.ok(home, 'Tools tab');
  assert.equal(env.ss.sheets.filter(s => s.name === 'Tools').length, 1);
  assert.deepEqual(home.text()[0], ['Tool', 'Spreadsheet', 'Folder', 'Rows received', 'Last received']);
  assert.equal(home.get(2, 1).v, 'PagePal');
  assert.equal(home.get(2, 2).link, 'https://docs.google.com/spreadsheets/d/' + env.store.get('PP_SHEET_ID'));
  assert.equal(home.get(2, 3).link, 'https://drive.google.com/drive/folders/' + env.store.get('FOLDER_ID'));
  assert.equal(home.get(3, 1).v, 'Word Helper');
  assert.match(key(env), /^[0-9a-fk]{24}$/);
}

// ── Set-up ─────────────────────────────────────────────

test('setup makes one top folder, a folder and spreadsheet per tool, and the Tools tab', () => {
  const env = ready();
  assertSetUp(env);
  const log = env.lastLog();
  assert.match(log, /Your teacher key is: [0-9a-f]{24}/);
  assert.notEqual(teacher(env), key(env), 'two different keys');
  assert.ok(!log.includes(key(env)), 'the sending key is never shown');
  assert.match(log, /PagePal \(0 rows so far\)/);
  assert.match(log, /docs\.google\.com\/spreadsheets\/d\//);
  assert.match(log, /Word Helper submissions › Class/);
  assert.match(log, /Manage deployments › pencil › Version: New version/);
});

test('running setup again changes nothing and keeps the secret code', () => {
  const env = ready();
  const before = { files: env.google.files.size, key: key(env), props: Object.fromEntries(env.store) };
  env.cache.clear(); // as if it were days later
  env.setup();
  assertSetUp(env);
  assert.equal(env.google.files.size, before.files, 'no new files');
  assert.equal(key(env), before.key);
  for (const p of ['TOP_FOLDER_ID', 'FOLDER_ID', 'WH_FOLDER_ID', 'PP_SHEET_ID', 'WH_SHEET_ID', 'HOME_TAB']) {
    assert.equal(env.store.get(p), before.props[p], p);
  }
});

test('a setup that stops part-way (at any point) finishes cleanly when run again', () => {
  const probe = ready();
  const total = probe.google.calls;
  assert.ok(total > 10);
  for (let stop = 1; stop <= total; stop++) {
    const env = load();
    env.google.failAt = stop;
    assert.throws(() => env.setup(), /Exceeded maximum execution time/, 'stops at call ' + stop);
    assert.match(env.lastLog(), /run Set up again/);
    env.google.failAt = 0;
    env.setup();
    assertSetUp(env);
  }
});

test('setup says exactly how to switch on the Sheets API', () => {
  const env = load();
  env.google.sheetsApiOn = false;
  assert.throws(() => env.setup());
  assert.match(env.lastLog(), /\+ next to "Services".*"Google Sheets API", click Add/s);
  env.google.sheetsApiOn = true;
  env.setup();
  assertSetUp(env);
});

test('GET reply still says PagePal Inbox (Word Helper checks it) and lists the tools', () => {
  const env = ready();
  assert.deepEqual(env.get(), { ok: true, app: 'PagePal Inbox', name: 'Classroom Inbox', version: 7, tools: ['pagepal', 'word-helper'], paused: false });
});

// ── Upgrading from version 4 ───────────────────────────

const V4_HEADERS = [
  'Received', 'Student', 'Worksheet', 'Class',
  'Time working (min)', 'Total time (min)', 'Words written',
  'Typed', 'Spoken', 'Suggestions', 'Spell corrections', 'Assistance %',
  'Times listened', 'Words listened to', 'Answer', 'Page', 'PDF', 'Notes',
];

/** A teacher's Drive and sheet as version 4 left them. */
function v4World(extraRows = 0) {
  const google = new FakeGoogle();
  const ss = new FakeSpreadsheet();
  ss.addSheet('Sheet1');
  const ppFolder = google.create({ name: 'PagePal submissions', mimeType: FOLDER });
  const classFolder = google.create({ name: '3/4K', mimeType: FOLDER, parents: [ppFolder.id] });
  const pdf = google.create({ name: 'Mia S – Fractions – 2026-11-20 1000.pdf', mimeType: 'application/pdf', parents: [classFolder.id] });
  const whFolder = google.create({ name: 'Word Helper submissions', mimeType: FOLDER });
  const whSheet = google.create({ name: 'Word Helper submissions', mimeType: SHEET, parents: [whFolder.id] });
  whSheet.sheets[0].properties.title = 'Submissions';
  const s = v => ({ userEnteredValue: { stringValue: v } });
  const whHeaders = ['Received', 'Student', 'Class', 'Time working (min)', 'Total time (min)', 'Words written',
    'Typed', 'Spoken', 'Suggestions', 'Spell corrections', 'Assistance %',
    'Times listened', 'Words listened to', 'Words defined', 'Writing', 'PDF', 'Notes'];
  whSheet.sheets[0].rows.push({ values: whHeaders.map(s) }, { values: ['2026-11-19 09:00', 'Sam', '3/4K'].map(s) });
  const old = ss.addSheet('Submissions');
  const pdfLink = 'https://drive.google.com/file/d/' + pdf.id + '/view?usp=drivesdk';
  const rows = [
    V4_HEADERS,
    [new Date('2026-11-20T00:00:00Z'), 'Mia S', 'Fractions', '3/4K', 4.5, 6, 30, 20, 10, 0, 1, 33, 2, 'half, quarter',
      '=1+1 is two', '', { v: 'View PDF', link: pdfLink }, ''],
    [new Date('2026-11-21T00:00:00Z'), 'TEST Ev', 'Word Helper', '3/4K', 1, 2, 12, 12, 0, 0, 0, 0, 0, '',
      'My holiday story', '', '', ''],
  ];
  for (let i = 0; i < extraRows; i++) rows.push([new Date('2026-11-01T00:00:00Z'), 'Kid ' + i, 'Spelling', '3/4K', 1, 1, 1, 1, 0, 0, 0, 0, 0, '', 'ok', '', '', '']);
  old.fill(rows);
  const props = {
    KEY: 'k'.repeat(24), FOLDER_ID: ppFolder.id, SUBFOLDERS: JSON.stringify({ '/3/4k': classFolder.id }),
    WH_FOLDER_ID: whFolder.id, WH_SHEET_ID: whSheet.id, WH_SHEET_TAB: '0',
    JOINS: JSON.stringify({ joinabc: { exp: Date.now() + 86400000, label: '3/4K' } }),
  };
  return { google, ss, props, ids: { ppFolder: ppFolder.id, whFolder: whFolder.id, whSheet: whSheet.id, pdfLink } };
}

test('upgrading from v4: folders move in, old rows move across once, old tab is renamed', () => {
  const w = v4World();
  const env = load(w);
  env.setup();
  assertSetUp(env);
  const top = env.store.get('TOP_FOLDER_ID');
  assert.equal(env.store.get('FOLDER_ID'), w.ids.ppFolder, 'same PagePal folder, by ID');
  assert.deepEqual(env.google.files.get(w.ids.ppFolder).parents, [top]);
  assert.deepEqual(env.google.files.get(w.ids.whFolder).parents, [top]);
  assert.equal(env.store.get('WH_SHEET_ID'), w.ids.whSheet, 'Word Helper keeps its spreadsheet');
  assert.equal(key(env), 'k'.repeat(24), 'secret code unchanged');

  const pp = sheetFile(env, 'PP_SHEET_ID').sheets[0].rows;
  assert.equal(pp.length, 2, 'header + one PagePal row');
  const row = pp[1].values;
  assert.equal(cellText(row[0]), '2026-11-20 11:00', 'date kept (Sydney time)');
  assert.equal(cellText(row[1]), 'Mia S');
  assert.equal(cellText(row[4]), 4.5);
  assert.equal(cellText(row[14]), '\u2060=1+1 is two', 'kept as text, safe for CSV');
  assert.equal(linkOf(row[16]), w.ids.pdfLink, 'View PDF link kept');
  assert.equal(cellText(row[16]), 'View PDF');

  const wh = rowsOf(env, 'WH_SHEET_ID');
  assert.equal(wh.length, 3, 'header + v4 row + moved test row');
  assert.equal(wh[2][1], 'TEST Ev');
  assert.equal(wh[2][14], 'My holiday story', 'Answer → Writing');

  assert.ok(env.ss.getSheetByName('PagePal (before v5)'), 'old tab renamed');
  assert.equal(env.ss.getSheetByName('Submissions'), null);
  assert.equal(env.ss.getSheetByName('PagePal (before v5)').getLastRow(), 3, 'old rows not deleted');
  assert.match(env.lastLog(), /Moved 1 earlier PagePal row/);

  const home = toolsTab(env);
  assert.equal(home.get(2, 4).v, 1, 'PagePal count');
  assert.equal(home.get(3, 4).v, 2, 'Word Helper count');
  assert.equal(home.get(3, 5).v, '2026-11-21 11:00');

  // A connected iPad and an existing class QR code keep working.
  assert.deepEqual(env.post({ action: 'join', join: 'joinabc' }), { ok: true, key: 'k'.repeat(24), name: '3/4K' });

  env.cache.clear();
  env.setup();
  assert.equal(sheetFile(env, 'PP_SHEET_ID').sheets[0].rows.length, 2, 're-run copies nothing again');
  assert.equal(rowsOf(env, 'WH_SHEET_ID').length, 3);
  assert.deepEqual(env.google.files.get(w.ids.ppFolder).parents, [top]);
});

test('moving old rows survives a setup that stops part-way', () => {
  const probe = load(v4World(1200));
  probe.setup();
  const total = probe.google.calls;
  for (let stop = 1; stop <= total; stop++) {
    const env = load(v4World(1200));
    env.google.failAt = stop;
    assert.throws(() => env.setup());
    env.google.failAt = 0;
    env.setup();
    assertSetUp(env);
    assert.equal(sheetFile(env, 'PP_SHEET_ID').sheets[0].rows.length, 1 + 1 + 1200, 'every row exactly once (stop ' + stop + ')');
    assert.equal(rowsOf(env, 'WH_SHEET_ID').length, 3);
  }
});

test('a tab with headers only is left alone', () => {
  const env = load();
  env.ss.addSheet('Submissions').fill([V4_HEADERS]);
  env.setup();
  assert.ok(env.ss.getSheetByName('Submissions'));
  assert.equal(sheetFile(env, 'PP_SHEET_ID').sheets[0].rows.length, 1);
});

test('a folder the script cannot move is left where the teacher put it, with a note', () => {
  const w = v4World();
  const env = load(w);
  env.google.denyMove = true;
  env.setup();
  assert.match(env.lastLog(), /Couldn’t move the "PagePal submissions" folder/);
  assert.deepEqual(env.google.files.get(w.ids.ppFolder).parents, ['ROOT']);
  env.google.denyMove = false;
  env.setup();
  assert.deepEqual(env.google.files.get(w.ids.ppFolder).parents, ['ROOT'], 'not moved later either');
});

// ── Sending ────────────────────────────────────────────

test('sending from PagePal: row, PDF in Class › Worksheet, count in the Tools tab', () => {
  const env = ready();
  const res = env.post({
    action: 'submit', tool: 'pagepal', secret: key(env), student: 'Mia S', worksheet: 'Fractions p12',
    className: '3/4K', answer: 'one half', stats: { workingSecs: 270, wordsListened: ['half'] },
    pdf: { type: 'application/pdf', base64: PDF }, image: { type: 'image/jpeg', base64: JPEG },
  });
  assert.deepEqual(res, { ok: true, warnings: [] });
  const rows = sheetFile(env, 'PP_SHEET_ID').sheets[0].rows;
  assert.equal(rows.length, 2);
  const row = rows[1].values;
  assert.equal(cellText(row[1]), 'Mia S');
  assert.equal(cellText(row[2]), 'Fractions p12');
  assert.equal(cellText(row[4]), 4.5);
  assert.equal(cellText(row[13]), 'half');
  const pdfFile = env.google.byName([...env.google.files.values()].find(f => f.name.endsWith('.pdf')).name)[0];
  assert.match(pdfFile.name, /^Mia S – Fractions p12 – \d{4}-\d\d-\d\d \d{4}\.pdf$/);
  const ws = env.google.files.get(pdfFile.parents[0]);
  const cls = env.google.files.get(ws.parents[0]);
  assert.equal(ws.name, 'Fractions p12');
  assert.equal(cls.name, '3-4K');
  assert.deepEqual(cls.parents, [env.store.get('FOLDER_ID')]);
  assert.equal(linkOf(row[16]), 'https://drive.google.com/file/d/' + pdfFile.id + '/view?usp=drivesdk');
  assert.ok(linkOf(row[15]), 'View page link');
  assert.equal(toolsTab(env).get(2, 4).v, 1);
  assert.match(String(toolsTab(env).get(2, 5).v), /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
});

test('sending without a tool name still means PagePal (older PagePal)', () => {
  const env = ready();
  assert.equal(env.post({ secret: key(env), student: 'Old iPad', worksheet: 'W' }).ok, true);
  assert.equal(rowsOf(env, 'PP_SHEET_ID')[1][1], 'Old iPad');
});

test('sending from Word Helper: row in its spreadsheet, PDF in its Class folder', () => {
  const env = ready();
  const res = env.post({
    action: 'submit', tool: 'word-helper', secret: key(env), student: 'Sam', className: '3/4K', test: true,
    answer: 'Once upon a time', stats: { wordsDefined: ['upon'] }, pdf: { type: 'application/pdf', base64: PDF },
  });
  assert.deepEqual(res, { ok: true, warnings: [] });
  const rows = rowsOf(env, 'WH_SHEET_ID');
  assert.equal(rows[1][1], 'TEST Sam');
  assert.equal(rows[1][13], 'upon');
  assert.equal(rows[1][14], 'Once upon a time');
  const pdfFile = [...env.google.files.values()].find(f => f.name.endsWith('.pdf'));
  assert.match(pdfFile.name, /^TEST Sam – Word Helper – /);
  const cls = env.google.files.get(pdfFile.parents[0]);
  assert.deepEqual(cls.parents, [env.store.get('WH_FOLDER_ID')]);
  assert.equal(rowsOf(env, 'PP_SHEET_ID').length, 1, 'nothing in PagePal');
  assert.equal(toolsTab(env).get(3, 4).v, 1);
});

test('a file that is not what it says is refused, and the row still arrives', () => {
  const env = ready();
  const res = env.post({ tool: 'pagepal', secret: key(env), student: 'A', pdf: { type: 'application/pdf', base64: JPEG } });
  assert.equal(res.ok, true);
  assert.deepEqual(res.warnings, ['File refused: contents don’t match a .pdf file.']);
  assert.equal(rowsOf(env, 'PP_SHEET_ID')[1][17], 'File refused: contents don’t match a .pdf file.');
});

test('an unknown tool is refused', () => {
  const env = ready();
  for (const tool of ['spellbook', 'constructor', '__proto__', 'toString']) {
    assert.deepEqual(env.post({ tool, secret: key(env), student: 'A' }), { ok: false, error: 'bad-request' }, tool);
  }
  assert.equal(rowsOf(env, 'PP_SHEET_ID').length, 1);
});

test('a wrong key is refused', () => {
  const env = ready();
  assert.deepEqual(env.post({ tool: 'pagepal', secret: 'x'.repeat(24), student: 'A' }), { ok: false, error: 'wrong-code' });
  assert.deepEqual(env.post({ tool: 'word-helper', student: 'A' }), { ok: false, error: 'wrong-code' });
  assert.deepEqual(env.post({ action: 'newJoin', teacherKey: 'nope', days: 7 }), { ok: false, error: 'wrong-code' });
});

test('broken requests get bad-request', () => {
  const env = ready();
  assert.deepEqual(env.post('{not json'), { ok: false, error: 'bad-request' });
  assert.deepEqual(env.post('null'), { ok: false, error: 'bad-request' });
});

// ── Joining ────────────────────────────────────────────

test('join codes swap for the key, and stop working when they expire', () => {
  const env = ready();
  const made = env.post({ action: 'newJoin', teacherKey: teacher(env), days: 200, label: 'Mr Evans 3/4B' });
  assert.equal(made.ok, true);
  assert.ok(made.expires <= Date.now() + 80 * 86400000 + 1000, 'at most 80 days');
  assert.ok(made.expires > Date.now() + 79 * 86400000);
  assert.deepEqual(env.post({ action: 'join', join: made.join }), { ok: true, key: key(env), name: 'Mr Evans 3/4B' });
  assert.deepEqual(env.post({ action: 'join', join: 'wrong' }), { ok: false, error: 'expired-join' });
  assert.deepEqual(env.post({ action: 'join', join: 'constructor' }), { ok: false, error: 'expired-join' });

  const joins = JSON.parse(env.store.get('JOINS'));
  joins[made.join].exp = Date.now() - 1;
  env.store.set('JOINS', JSON.stringify(joins));
  assert.deepEqual(env.post({ action: 'join', join: made.join }), { ok: false, error: 'expired-join' });
});

test('a forever code never expires, and cancelClassCodes stops it (joined iPads keep sending)', () => {
  const env = ready();
  const made = env.post({ action: 'newJoin', teacherKey: teacher(env), days: 'forever', label: '3/4K' });
  assert.equal(made.ok, true);
  assert.equal(made.expires, 0, 'no expiry date');
  const week = env.post({ action: 'newJoin', teacherKey: teacher(env), days: 7, label: '3/4K' });
  // Let the week code run out: the forever code still works, the week code doesn't.
  const joins = JSON.parse(env.store.get('JOINS'));
  joins[week.join].exp = Date.now() - 1;
  env.store.set('JOINS', JSON.stringify(joins));
  assert.deepEqual(env.post({ action: 'join', join: made.join }), { ok: true, key: key(env), name: '3/4K' });
  assert.deepEqual(env.post({ action: 'join', join: week.join }), { ok: false, error: 'expired-join' });
  assert.ok(JSON.parse(env.store.get('JOINS'))[made.join], 'the tidy-up keeps forever codes');
  env.run('cancelClassCodes()');
  assert.match(env.lastLog(), /cancelled/);
  assert.deepEqual(env.post({ action: 'join', join: made.join }), { ok: false, error: 'expired-join' });
  const sent = env.post({ action: 'submit', tool: 'word-helper', secret: key(env), student: 'Ava', answer: 'hi' });
  assert.equal(sent.ok, true, 'iPads that already joined still send');
});

test('at most 20 forever codes at once', () => {
  const env = ready();
  for (let i = 0; i < 20; i++) assert.equal(env.post({ action: 'newJoin', teacherKey: teacher(env), days: 'forever', label: 'c' }).ok, true);
  assert.deepEqual(env.post({ action: 'newJoin', teacherKey: teacher(env), days: 'forever', label: 'c' }), { ok: false, error: 'too-many-codes' });
  assert.equal(env.post({ action: 'newJoin', teacherKey: teacher(env), days: 7, label: 'c' }).ok, true, 'dated codes still fine');
});

test('pauseInbox stops joining, making codes and sending; resumeInbox turns it back on', () => {
  const env = ready();
  const made = env.post({ action: 'newJoin', teacherKey: teacher(env), days: 7, label: '3/4K' });
  env.run('pauseInbox()');
  assert.equal(env.get().paused, true);
  assert.deepEqual(env.post({ action: 'join', join: made.join }), { ok: false, error: 'paused' });
  assert.deepEqual(env.post({ action: 'newJoin', teacherKey: teacher(env), days: 7 }), { ok: false, error: 'paused' });
  const before = rowsOf(env, 'WH_SHEET_ID').length;
  assert.deepEqual(env.post({ action: 'submit', tool: 'word-helper', secret: key(env), student: 'Ava', answer: 'hi' }), { ok: false, error: 'paused' });
  assert.equal(rowsOf(env, 'WH_SHEET_ID').length, before, 'nothing saved while paused');
  env.run('showStatus()');
  assert.match(env.lastLog(), /PAUSED/);
  env.run('resumeInbox()');
  assert.equal(env.get().paused, false);
  assert.equal(env.post({ action: 'join', join: made.join }).ok, true, 'same QR code works again');
});

// ── Repairs ────────────────────────────────────────────

test('a deleted spreadsheet is made again on the next send', () => {
  const env = ready();
  env.post({ tool: 'pagepal', secret: key(env), student: 'First' });
  const oldId = env.store.get('PP_SHEET_ID');
  env.google.files.delete(oldId); // deleted for good, while "it exists" is still remembered
  const res = env.post({ tool: 'pagepal', secret: key(env), student: 'Second' });
  assert.deepEqual(res, { ok: true, warnings: [] });
  const newId = env.store.get('PP_SHEET_ID');
  assert.notEqual(newId, oldId);
  const rows = rowsOf(env, 'PP_SHEET_ID');
  assert.equal(rows[0][0], 'Received', 'headers on the new spreadsheet');
  assert.equal(rows[1][1], 'Second');
  assert.deepEqual(env.google.files.get(newId).parents, [env.store.get('FOLDER_ID')]);
  assert.equal(toolsTab(env).get(2, 2).link, 'https://docs.google.com/spreadsheets/d/' + newId, 'Tools tab points at the new one');
  assert.equal(toolsTab(env).get(2, 4).v, 1, 'count starts again with the new spreadsheet');
});

test('a binned folder is made again, inside Classroom Inbox', () => {
  const env = ready();
  env.google.files.get(env.store.get('WH_FOLDER_ID')).trashed = true;
  env.cache.clear();
  const res = env.post({ tool: 'word-helper', secret: key(env), student: 'S', className: 'K', pdf: { type: 'application/pdf', base64: PDF } });
  assert.equal(res.ok, true);
  const folder = env.google.files.get(env.store.get('WH_FOLDER_ID'));
  assert.equal(folder.trashed, false);
  assert.deepEqual(folder.parents, [env.store.get('TOP_FOLDER_ID')]);
});

// ── Never a formula ────────────────────────────────────

test('no text is ever stored as a formula', () => {
  const env = load(v4World());
  env.setup();
  const nasty = ['=IMPORTXML("http://x","//a")', '+SUM(1)', '-2+3', '@foo', '\t=1', '=HYPERLINK("http://evil","click")'];
  for (const s of nasty) {
    for (const tool of ['pagepal', 'word-helper']) {
      env.post({ tool, secret: key(env), student: s, worksheet: s, className: s, answer: s, stats: { wordsListened: [s], wordsDefined: [s] } });
    }
  }
  const cells = env.google.allCells();
  assert.ok(cells.length > 100);
  for (const c of cells) {
    const v = c.userEnteredValue || {};
    assert.equal(v.formulaValue, undefined);
    assert.deepEqual(Object.keys(v).filter(k => k !== 'stringValue' && k !== 'numberValue'), []);
    for (const run of c.textFormatRuns || []) {
      assert.match(run.format.link.uri, /^https:\/\/(drive|docs)\.google\.com\//);
    }
  }
  const stored = cells.map(cellText);
  for (const s of nasty) assert.ok(stored.includes('\u2060' + s.trim()), 'kept as text, safe for CSV: ' + s);
  for (const v of stored) if (typeof v === 'string') assert.doesNotMatch(v, /^[=+\-@\t\r]/, 'starts like a formula: ' + v);
  assert.deepEqual(env.ss.formulaWrites, [], 'nothing formula-like written to the attached sheet');
});

test('links only ever point at Drive', () => {
  const env = ready();
  env.run(`appendCells_(toolSheet_('pagepal'), [[{ link: 'https://evil.example/x', label: 'x' }, { link: 'javascript:alert(1)', label: 'y' }]])`);
  const last = sheetFile(env, 'PP_SHEET_ID').sheets[0].rows.at(-1).values;
  assert.deepEqual(last, [{}, {}]);
});

// ── File types ─────────────────────────────────────────

const b64 = bytes => Buffer.from(bytes).toString('base64');
const MP3_ID3 = b64([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]);
const MP3_FRAME = b64([0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0]);
const M4A = b64([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]);
const WAV = b64([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20]);

/** A ready inbox with a pretend recording tool added to TOOLS. */
function withRecorder() {
  const env = load();
  env.run(`TOOLS.recorder = {
    name: 'Recorder', folder: 'Recorder submissions', where: 'Recorder submissions › Class',
    folderProp: 'REC_FOLDER_ID', subsProp: 'REC_SUBFOLDERS', sheetProp: 'REC_SHEET_ID', tabProp: 'REC_SHEET_TAB',
    headers: ['Received', 'Student', 'Recording', 'Notes'], files: ['audio'],
    subFolders: function (d, c) { return [c.classFolder]; },
    fileName: function (d, c) { return [c.label, 'Reading', c.stamp]; },
    row: function (d, c) { return [c.received, c.label, { file: 'audio', label: 'Play recording' }, c.notes]; },
  };`);
  env.setup();
  return env;
}

test('a recording tool can send MP3, M4A and WAV (any common type name)', () => {
  const env = withRecorder();
  const cases = [
    ['audio/mpeg', MP3_ID3, '.mp3'], ['audio/mp3', MP3_FRAME, '.mp3'],
    ['audio/mp4;codecs=mp4a.40.2', M4A, '.m4a'], ['audio/x-m4a', M4A, '.m4a'],
    ['audio/wav', WAV, '.wav'], ['audio/x-wav', WAV, '.wav'],
  ];
  for (const [type, data, ext] of cases) {
    const res = env.post({ tool: 'recorder', secret: key(env), student: 'Ava', className: '2R', audio: { type, base64: data } });
    assert.deepEqual(res, { ok: true, warnings: [] }, type);
    const row = sheetFile(env, 'REC_SHEET_ID').sheets[0].rows.at(-1).values;
    assert.equal(cellText(row[2]), 'Play recording');
    const file = env.google.files.get(linkOf(row[2]).match(/\/d\/([^/]+)/)[1]);
    assert.ok(file.name.endsWith(ext), type + ' saved as ' + file.name);
  }
  assert.equal(env.get().tools.includes('recorder'), true);
});

test('recordings are refused when they are fakes, too big, or in the wrong slot', () => {
  const env = withRecorder();
  const send = (tool, extra) => env.post({ tool, secret: key(env), student: 'A', className: 'K', ...extra });
  assert.deepEqual(send('recorder', { audio: { type: 'audio/wav', base64: PDF } }).warnings, ['File refused: contents don’t match a .wav file.']);
  assert.deepEqual(send('recorder', { audio: { type: 'audio/mpeg', base64: JPEG } }).warnings, ['File refused: contents don’t match a .mp3 file.']);
  assert.deepEqual(send('recorder', { audio: { type: 'audio/ogg', base64: WAV } }).warnings, ['File refused: not an MP3, M4A or WAV recording.']);
  assert.deepEqual(send('recorder', { audio: { type: 'application/pdf', base64: PDF } }).warnings, ['File refused: not an MP3, M4A or WAV recording.']);
  const big = Buffer.alloc(5 * 1024 * 1024 + 1);
  Buffer.from([0x49, 0x44, 0x33]).copy(big);
  assert.deepEqual(send('recorder', { audio: { type: 'audio/mpeg', base64: big.toString('base64') } }).warnings, ['File refused: over 5 MB.']);
  const justRight = Buffer.alloc(5 * 1024 * 1024);
  Buffer.from([0x49, 0x44, 0x33]).copy(justRight);
  assert.deepEqual(send('recorder', { audio: { type: 'audio/mpeg', base64: justRight.toString('base64') } }).warnings, [], 'exactly 5 MB is fine');
  // PagePal's PDF slot won't take a recording, and PagePal has no audio slot at all.
  assert.deepEqual(send('pagepal', { pdf: { type: 'audio/wav', base64: WAV } }).warnings, ['File refused: not a PDF.']);
  send('pagepal', { audio: { type: 'audio/wav', base64: WAV } });
  assert.equal([...env.google.files.values()].filter(f => f.name.endsWith('.wav')).length, 0, 'no audio saved through PagePal');
  assert.equal(rowsOf(env, 'PP_SHEET_ID')[0].length, 18, 'PagePal columns unchanged');
});

// ── Version 7: two keys, Settings, Class codes, limits ─

const settingsTab = env => env.ss.sheets.find(s => String(s.id) === env.store.get('SETTINGS_TAB'));
const codesTab = env => env.ss.sheets.find(s => String(s.id) === env.store.get('CODES_TAB'));
const fresh = env => env.cache.clear(); // as if a minute has passed
const send = (env, extra = {}) => env.post({ tool: 'word-helper', secret: key(env), student: 'Ava', answer: 'hi', ...extra });
const admin = (env, op, extra = {}) => env.post({ action: 'admin', teacherKey: teacher(env), op, ...extra });

test('the sending key (which every iPad has) cannot make codes or run the inbox', () => {
  const env = ready();
  assert.deepEqual(env.post({ action: 'newJoin', teacherKey: key(env), days: 7 }), { ok: false, error: 'wrong-code' });
  assert.deepEqual(env.post({ action: 'newJoin', secret: key(env), days: 7 }), { ok: false, error: 'wrong-code' }, 'the old way is refused');
  for (const op of ['status', 'setPaused', 'setLimits', 'cancelAllCodes', 'resetSendingKey']) {
    assert.deepEqual(env.post({ action: 'admin', teacherKey: key(env), op, paused: true }), { ok: false, error: 'wrong-code' });
  }
  assert.equal(env.post({ action: 'admin', op: 'status' }).error, 'wrong-code');
  assert.equal(admin(env, 'status').ok, true);
});

test('upgrading a version 6 inbox: iPads keep sending, the pause carries over, the teacher gets a teacher key', () => {
  const env = load({ props: { KEY: 'k'.repeat(24), PAUSED: '1' } });
  env.setup();
  assert.equal(key(env), 'k'.repeat(24), 'sending key unchanged: joined iPads keep working');
  assert.match(teacher(env), /^[0-9a-f]{24}$/);
  assert.equal(env.get().paused, true, 'still paused');
  assert.equal(settingsTab(env).get(2, 2).v, 'Paused');
  assert.equal(env.store.get('PAUSED'), undefined);
  admin(env, 'setPaused', { paused: false });
  assert.equal(send(env).ok, true);
});

test('the Settings tab: defaults, a dropdown for the inbox, and changes picked up within a minute', () => {
  const env = ready();
  const tab = settingsTab(env);
  assert.deepEqual(tab.text().slice(0, 5).map(r => r.slice(0, 2)), [
    ['Setting', 'Value'], ['Inbox', 'On'], ['Sends per day (whole inbox)', 400], ['Sends per iPad per day', 30], ['Joins per day', 100]]);
  assert.deepEqual([...tab.rules['2,2'].list], ['On', 'Paused']);
  assert.match(tab.get(9, 2).link, /^https:\/\/evandevon\.github\.io\/classroom_inbox\/\?inbox=https%3A%2F%2Fscript\.google\.com/);
  tab.put(2, 2, 'Paused');
  assert.equal(env.get().paused, false, 'cached for up to a minute');
  fresh(env);
  assert.equal(env.get().paused, true);
  assert.equal(send(env).error, 'paused');
  tab.put(2, 2, 'On'); tab.put(3, 2, 'lots'); fresh(env);
  const st = admin(env, 'status');
  assert.equal(st.limits.sendsPerDay, 400, 'a silly value uses the default');
  assert.match(st.problems[0], /"lots" isn't a whole number/);
  assert.match(tab.get(3, 5).v, /using 400/);
  tab.put(3, 2, 250); fresh(env);
  assert.equal(admin(env, 'status').limits.sendsPerDay, 250);
  assert.equal(tab.get(3, 5).v, '', 'note cleared once fixed');
  assert.deepEqual(env.ss.formulaWrites, []);
});

test('sends per day and sends per iPad per day; older tools (no iPad ID) only count toward the total', () => {
  const env = ready();
  const tab = settingsTab(env);
  tab.put(3, 2, 5); tab.put(4, 2, 2); fresh(env);
  assert.equal(send(env, { device: 'ipad-aaaaaaaa' }).ok, true);
  assert.equal(send(env, { device: 'ipad-aaaaaaaa', student: 'Someone else' }).ok, true);
  assert.deepEqual(send(env, { device: 'ipad-aaaaaaaa', student: 'A new name' }), { ok: false, error: 'limit' }, 'a new name doesn’t help');
  assert.match(tab.get(4, 4).v, /^\d{4}-\d\d-\d\d \d\d:\d\d$/, 'Last reached noted');
  assert.equal(send(env, { device: 'ipad-bbbbbbbb' }).ok, true, 'another iPad is fine');
  assert.equal(send(env).ok, true, 'no ID: counted in the total only');
  assert.equal(send(env, { device: 'ipad-cccccccc' }).ok, true);
  assert.deepEqual(send(env, { device: 'ipad-dddddddd' }), { ok: false, error: 'limit' }, 'daily total reached');
  assert.match(tab.get(3, 4).v, /^\d{4}/);
  const day = JSON.parse(env.store.get('DAYCOUNTS'));
  assert.equal(day.sends, 5);
  // The iPad ID is never written into a spreadsheet.
  const all = JSON.stringify([...env.google.files.values()].map(f => f.sheets || [])) + JSON.stringify(env.ss.sheets.map(s => s.text()));
  assert.ok(!all.includes('ipad-aaaaaaaa'));
  // Tomorrow starts again.
  env.store.set('DAYCOUNTS', JSON.stringify({ ...day, key: '20000101' }));
  assert.equal(send(env, { device: 'ipad-aaaaaaaa' }).ok, true);
});

test('joins per day, and a class code limited to a number of iPads', () => {
  const env = ready();
  const made = env.post({ action: 'newJoin', teacherKey: teacher(env), days: 7, label: '3/4K', ipads: 2 });
  assert.equal(made.ipads, 2);
  assert.match(made.id, /^[0-9A-F]{6}$/);
  assert.equal(env.post({ action: 'join', join: made.join }).ok, true);
  assert.equal(env.post({ action: 'join', join: made.join }).ok, true);
  assert.deepEqual(env.post({ action: 'join', join: made.join }), { ok: false, error: 'code-full' });
  const row = codesTab(env).text()[1];
  assert.deepEqual(row.slice(0, 2), [made.id, '3/4K']);
  assert.deepEqual(row.slice(4, 7), [2, 2, false]);
  assert.equal(codesTab(env).rules['2,7'], 'checkbox');
  const st = admin(env, 'status');
  assert.deepEqual(st.codes.map(c => [c.id, c.used, c.ipads]), [[made.id, 2, 2]]);

  settingsTab(env).put(5, 2, 1); fresh(env);
  const open = env.post({ action: 'newJoin', teacherKey: teacher(env), days: 7, label: '5/6L' });
  assert.equal(env.post({ action: 'join', join: open.join }).error, 'limit', 'two joins today already, limit now 1');
});

test('ticking Cancel in the Class codes tab stops that code (others keep working)', () => {
  const env = ready();
  const a = env.post({ action: 'newJoin', teacherKey: teacher(env), days: 7, label: '=HYPERLINK("x")' });
  const b = env.post({ action: 'newJoin', teacherKey: teacher(env), days: 'forever', label: '5/6L' });
  const tab = codesTab(env);
  assert.equal(tab.text().length >= 3, true);
  assert.deepEqual(env.ss.formulaWrites, [], 'a class name can’t become a formula');
  const rowA = tab.text().findIndex(r => r[0] === a.id) + 1;
  tab.put(rowA, 7, true);
  assert.deepEqual(env.post({ action: 'join', join: a.join }), { ok: false, error: 'expired-join' });
  assert.equal(env.post({ action: 'join', join: b.join }).ok, true);
  assert.deepEqual(tab.text().filter(r => /^[0-9A-F]{6}$/.test(r[0])).map(r => r[0]), [b.id], 'cancelled row removed');
  assert.equal(tab.text()[1][3], 'Never (until cancelled)');
});

test('teacher page actions: pause and resume (even while paused), limits with a changed-elsewhere check, cancel, disconnect', () => {
  const env = ready();
  let st = admin(env, 'setPaused', { paused: true });
  assert.equal(st.paused, true);
  assert.equal(send(env).error, 'paused');
  st = admin(env, 'setPaused', { paused: false });
  assert.equal(st.paused, false);

  st = admin(env, 'setLimits', { limits: { sendsPerDay: 300, sendsPerDevice: 20, joinsPerDay: 50 }, expect: st.limits });
  assert.deepEqual(st.limits, { sendsPerDay: 300, sendsPerDevice: 20, joinsPerDay: 50 });
  settingsTab(env).put(3, 2, 999); // changed in the sheet meanwhile
  const clash = admin(env, 'setLimits', { limits: { sendsPerDay: 100 }, expect: st.limits });
  assert.deepEqual(clash, { ok: false, error: 'changed', limits: { sendsPerDay: 999, sendsPerDevice: 20, joinsPerDay: 50 } });
  st = admin(env, 'setLimits', { limits: { sendsPerDay: 100 }, expect: st.limits, force: true });
  assert.equal(st.limits.sendsPerDay, 100);
  assert.equal(admin(env, 'setLimits', { limits: { sendsPerDay: -5, joinsPerDay: 1e9 } }).limits.sendsPerDay, 100, 'out of range ignored');

  const a = env.post({ action: 'newJoin', teacherKey: teacher(env), days: 7, label: 'A' });
  env.post({ action: 'newJoin', teacherKey: teacher(env), days: 7, label: 'B' });
  st = admin(env, 'cancelCode', { id: a.id });
  assert.deepEqual(st.codes.map(c => c.label), ['B']);
  st = admin(env, 'cancelAllCodes');
  assert.deepEqual(st.codes, []);

  const oldKey = key(env); const oldTeacher = teacher(env);
  admin(env, 'resetSendingKey');
  assert.notEqual(key(env), oldKey);
  assert.equal(teacher(env), oldTeacher, 'teacher key unchanged');
  assert.equal(env.post({ tool: 'word-helper', secret: oldKey, student: 'A', answer: 'x' }).error, 'wrong-code', 'old iPads disconnected');
  assert.equal(admin(env, 'nonsense').error, 'bad-request');
});

test('a copied sheet (template or a colleague’s copy) gets its own keys, never the original’s', () => {
  const store = new Map();
  const first = load({ store, ss: new FakeSpreadsheet('ORIGINAL') });
  first.setup();
  const original = { key: key(first), teacher: teacher(first) };
  const copy = load({ store: new Map(store), ss: new FakeSpreadsheet('COPY') }); // a copy brings the script's settings with it
  copy.setup();
  assert.notEqual(key(copy), original.key);
  assert.notEqual(teacher(copy), original.teacher);
  assert.equal(copy.store.get('SHEET_ID'), 'COPY');
  first.setup(); // the original is untouched
  assert.equal(key(first), original.key);
});

test('the sheet menu, pop-ups, and the template', () => {
  const ui = {};
  const env = load({ ui });
  env.run('onOpen()');
  assert.deepEqual(ui.menu.items.map(i => i[1]), ['setup', 'showStatus', 'pauseInbox', 'resumeInbox', 'cancelClassCodes', 'confirmResetCode']);
  env.run('prepareTemplate()');
  assert.ok(env.ss.getSheetByName('Start here'));
  assert.equal(env.store.get('KEY'), undefined, 'the template has no keys');
  env.setup();
  assert.match(env.alerts.at(-1), /Your teacher key: [0-9a-f]{24}/);
  env.run('prepareTemplate()');
  assert.match(env.alerts.at(-1), /already a working inbox/);
  ui.answer = 'NO';
  const k = key(env);
  env.run('confirmResetCode()');
  assert.equal(key(env), k, 'No keeps the key');
  ui.answer = 'YES';
  env.run('confirmResetCode()');
  assert.notEqual(key(env), k);
  assert.equal(env.ss.sheets[0].name, 'Start here', 'Start here is the first tab');
});

test('asks Google for only the narrow permissions, and no outside connections', () => {
  const manifest = JSON.parse(readFileSync(new URL('../apps-script/appsscript.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.oauthScopes.sort(), [
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/script.container.ui',
    'https://www.googleapis.com/auth/spreadsheets.currentonly',
  ]);
  assert.deepEqual(manifest.dependencies.enabledAdvancedServices.map(s => s.serviceId).sort(), ['drive', 'sheets']);
  const code = readFileSync(new URL('../apps-script/Classroom-Inbox.gs', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /UrlFetchApp|getOAuthToken|DriveApp\.|SpreadsheetApp\.openBy/);
});
