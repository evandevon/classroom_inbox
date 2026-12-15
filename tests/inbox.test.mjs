// The Classroom Inbox Apps Script (version 8), run against stand-in Google services.
// Run: node --test tests/inbox.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, FakeGoogle, FakeSpreadsheet, PDF, JPEG } from './gs-mock.mjs';

const SHEET = 'application/vnd.google-apps.spreadsheet';
const FOLDER = 'application/vnd.google-apps.folder';
const HEAD = 7;   // column headings
const FIRST = 8;  // first row under them

const key = env => env.store.get('KEY');
const sheetFile = (env, prop) => env.google.files.get(env.store.get(prop));
const rowsOf = (env, prop) => sheetFile(env, prop).sheets[0].rows.map(r => r.values.map(cellText));
function cellText(c) {
  const v = c && c.userEnteredValue;
  if (!v) return '';
  return 'stringValue' in v ? v.stringValue : v.numberValue;
}
const linkOf = c => (c && c.textFormatRuns ? c.textFormatRuns[0].format.link.uri : null);
const tabOf = (env, prop) => env.ss.sheets.find(s => String(s.id) === env.store.get(prop));
const toolsTab = env => tabOf(env, 'HOME_TAB');
const classesTab = env => tabOf(env, 'CLASSES_TAB');
const codesTab = env => tabOf(env, 'CODES_TAB');
const settingsTab = env => tabOf(env, 'SETTINGS_TAB');
const fresh = env => env.cache.clear(); // as if a minute has passed

/** Type classes into the Classes tab: [['3/4K'], ['5/6L', '2027'], …]. */
function addClasses(env, rows) {
  const tab = classesTab(env);
  let r = FIRST;
  while (tab.get(r, 1).v !== '' || tab.get(r, 3).v !== '') r++;
  rows.forEach(([name, group = '']) => { tab.put(r, 1, name); tab.put(r, 2, group); r++; });
  fresh(env);
  env.run('withLock_(syncClasses_)');
}

/** {name: id} from the Classes tab. */
function ids(env) {
  const tab = classesTab(env);
  const out = {};
  for (let r = FIRST; r <= tab.getLastRow(); r++) if (tab.get(r, 1).v) out[tab.get(r, 1).v] = tab.get(r, 3).v;
  return out;
}

/** The teacher pastes the web app URL into the Settings tab. */
function pasteUrl(env, url = 'https://script.google.com/macros/s/TEST/exec') {
  const tab = settingsTab(env);
  tab.put(tab.rowOf('Web app address'), 2, url);
}

/** A ready inbox with 3/4K (no group). */
function ready(classes = [['3/4K']]) {
  const env = load();
  env.setup();
  pasteUrl(env);
  addClasses(env, classes);
  return env;
}

const decode = link => JSON.parse(Buffer.from(new URL(link).searchParams.get('teacher'), 'base64url').toString('utf8'));

/** Type a row in the Class codes tab, then Make class codes. → {row, id, join, link, status} */
function makeCode(env, to, length = '', ipads = '') {
  const tab = codesTab(env);
  let r = FIRST;
  while (tab.get(r, 1).v !== '') r++;
  tab.put(r, 1, to); tab.put(r, 2, length); tab.put(r, 3, ipads);
  env.run('makeClassCodes()');
  const link = tab.get(r, 7).link;
  return { row: r, id: tab.get(r, 5).v, link, join: link ? decode(link).j : null, status: tab.get(r, 4).v };
}

/** Join, as the join page does. */
const join = (env, code) => env.post({ action: 'join', join: code });

/** Send, as Word Helper does. */
const send = (env, extra = {}) => env.post({ tool: 'word-helper', secret: key(env), student: 'Ava', answer: 'hi', classId: ids(env)['3/4K'], ...extra });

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
    const folders = g.byName(name).filter(f => f.mimeType === FOLDER && f.parents[0] === top.id);
    const sheets = g.byName(name).filter(f => f.mimeType === SHEET);
    assert.equal(folders.length, 1, 'one ' + name + ' folder');
    assert.equal(sheets.length, 1, 'one ' + name + ' spreadsheet');
    assert.deepEqual(sheets[0].parents, [folders[0].id], name + ' spreadsheet is inside its folder');
    assert.equal(env.store.get(folderProp), folders[0].id);
    assert.equal(env.store.get(sheetProp), sheets[0].id);
    const tab = sheets[0].sheets[0];
    assert.equal(tab.properties.title, 'Submissions');
    assert.equal(tab.rows[0].values.length, headers, 'header row');
    assert.equal(tab.rows.filter(r => cellText(r.values[0]) === 'Received').length, 1, 'headers written once');
  }
  assert.deepEqual(env.ss.sheets.map(s => s.name).slice(0, 5), ['Start here', 'Classes', 'Class codes', 'Settings', 'Tools'], 'tabs in order, first');
  const home = toolsTab(env);
  assert.deepEqual(home.text()[HEAD - 1], ['Group', 'Tool', 'Spreadsheet', 'Folder', 'Work received', 'Last received']);
  assert.deepEqual([home.get(FIRST, 1).v, home.get(FIRST, 2).v], ['(no group)', 'PagePal']);
  assert.equal(home.get(FIRST, 3).link, 'https://docs.google.com/spreadsheets/d/' + env.store.get('PP_SHEET_ID'));
  assert.equal(home.get(FIRST, 4).link, 'https://drive.google.com/drive/folders/' + env.store.get('FOLDER_ID'));
  assert.equal(home.get(FIRST + 1, 2).v, 'Word Helper');
  assert.deepEqual(classesTab(env).text()[HEAD - 1], ['Class', 'Group (optional)', 'Class ID (filled in by the script)', 'Notes (filled in by the script)']);
  assert.equal(codesTab(env).get(HEAD, 1).v, 'Joins to');
  assert.match(key(env), /^[0-9a-fk]{24}$/);
  assert.equal(env.store.get('TEACHER_KEY'), undefined, 'no teacher key');
}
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


// ── Set-up ─────────────────────────────────────────────

test('setup makes the folders, spreadsheets and tabs, each with instructions', () => {
  const env = load();
  env.setup();
  assertSetUp(env);
  const log = env.lastLog();
  assert.ok(!log.includes(key(env)), 'the sending key is never shown');
  assert.doesNotMatch(log + env.logs.join('\n'), /teacher key/i);
  assert.match(log, /PagePal \(0 so far\)/);
  assert.match(log, /Manage deployments › pencil › Version: New version/);
  for (const tab of [classesTab(env), codesTab(env), settingsTab(env), toolsTab(env)]) {
    assert.ok(String(tab.get(1, 1).v).length > 5, tab.name + ' has a title');
    assert.ok(String(tab.get(2, 1).v).length > 20, tab.name + ' has instructions');
  }
  const start = env.tab('Start here').text().map(r => r[0]).join('\n');
  assert.match(start, /Classes tab: one row per class/);
  assert.match(start, /Make class codes/);
  assert.match(start, /Disconnect every iPad/);
  assert.match(start, /editor can run your inbox/);
});

test('running setup again changes nothing and keeps the sending key', () => {
  const env = ready([['3/4K'], ['5/6L', '2027']]);
  env.setup();
  const before = { files: env.google.files.size, key: key(env), props: Object.fromEntries(env.store), ids: ids(env) };
  fresh(env);
  env.setup();
  assertSetUp(env);
  assert.equal(env.google.files.size, before.files, 'no new files');
  assert.equal(key(env), before.key);
  assert.deepEqual(ids(env), before.ids, 'class IDs kept');
  for (const p of ['TOP_FOLDER_ID', 'FOLDER_ID', 'WH_FOLDER_ID', 'PP_SHEET_ID', 'WH_SHEET_ID', 'HOME_TAB', 'GF:2027']) {
    assert.equal(env.store.get(p), before.props[p], p);
  }
});

test('a setup that stops part-way (at any point) finishes cleanly when run again', () => {
  const probe = load();
  probe.setup();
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

test('GET reply still says PagePal Inbox and lists the tools', () => {
  const env = ready();
  assert.deepEqual(env.get(), { ok: true, app: 'PagePal Inbox', name: 'Classroom Inbox', version: 8, tools: ['pagepal', 'word-helper', 'file-drop'], paused: false });
});

test('the web app address is the one the teacher pastes into Settings, made plain; Google’s test address is never used', () => {
  const env = load({ webUrl: 'https://script.google.com/a/education.nsw.gov.au/macros/s/HEADTEST/exec' });
  env.setup();
  addClasses(env, [['3/4K']]);
  const tab = settingsTab(env);
  const urlRow = tab.rowOf('Web app address');
  assert.equal(tab.get(urlRow, 2).v, '', 'not filled in from Google');
  const code = makeCode(env, 'All classes');
  assert.equal(code.id, '', 'nothing made');
  assert.match(env.logs.at(-1), /paste it into the Settings tab/);
  tab.put(urlRow, 2, 'https://script.google.com/macros/s/PASTED/exec');
  assert.equal(decode(makeCode(env, 'All classes').link).u, 'https://script.google.com/macros/s/PASTED/exec');
  // A school account's address forms are made plain, so iPads aren't asked to sign in.
  tab.put(urlRow, 2, 'https://script.google.com/a/macros/education.nsw.gov.au/s/SCHOOL/exec');
  assert.equal(decode(makeCode(env, 'All classes').link).u, 'https://script.google.com/macros/s/SCHOOL/exec');
  tab.put(urlRow, 2, 'https://script.google.com/a/education.nsw.gov.au/macros/s/OTHER/exec');
  assert.equal(decode(makeCode(env, 'All classes').link).u, 'https://script.google.com/macros/s/OTHER/exec');
  assert.equal(tab.get(urlRow, 2).v, 'https://script.google.com/macros/s/OTHER/exec', 'the sheet shows the address codes use');
  env.setup();
  assert.equal(tab.get(urlRow, 2).v, 'https://script.google.com/macros/s/OTHER/exec', 'setup keeps it');
});

test('an address filled in by updates 1–3 (Google’s test address) is cleared once, with a note', () => {
  const env = load({ webUrl: 'https://script.google.com/a/education.nsw.gov.au/macros/s/HEADTEST/exec' });
  env.setup();
  env.store.delete('URL_CHECKED');
  const tab = settingsTab(env);
  const urlRow = tab.rowOf('Web app address');
  tab.put(urlRow, 2, 'https://script.google.com/macros/s/HEADTEST/exec');
  env.setup();
  assert.equal(tab.get(urlRow, 2).v, '');
  assert.match(env.lastLog(), /Paste the Web app URL from Deploy › Manage deployments/);
  tab.put(urlRow, 2, 'https://script.google.com/macros/s/HEADTEST/exec');
  env.setup();
  assert.equal(tab.get(urlRow, 2).v, 'https://script.google.com/macros/s/HEADTEST/exec', 'only once: a teacher may paste it on purpose');
});

// ── Classes and groups ─────────────────────────────────

test('classes get IDs, kept when renamed; problems are noted beside them', () => {
  const env = ready([['3/4K'], ['5/6L', '2027'], ['5/6L', '2027'], ['', '2027']]);
  const tab = classesTab(env);
  const k = tab.get(FIRST, 3).v;
  assert.match(k, /^c[0-9a-f]{8}$/);
  assert.match(tab.get(FIRST + 2, 4).v, /same name/);
  assert.equal(tab.get(FIRST + 3, 3).v, '', 'a blank row gets no ID');
  tab.put(FIRST, 1, '3/4K Mr Bonser'); fresh(env);
  env.run('withLock_(syncClasses_)');
  assert.equal(tab.get(FIRST, 3).v, k, 'renaming keeps the ID');
  tab.put(FIRST + 1, 3, k); fresh(env); // a copied ID
  env.run('withLock_(syncClasses_)');
  assert.notEqual(tab.get(FIRST + 1, 3).v, k, 'a copied ID is replaced');
  tab.put(FIRST + 2, 1, '=HYPERLINK("x")'); fresh(env);
  env.run('withLock_(syncClasses_)');
  assert.deepEqual(env.ss.formulaWrites.filter(f => !f.startsWith('=HYPERLINK')), []);
});

test('work goes to the class’s group: its own folder and spreadsheets inside Classroom Inbox', () => {
  const env = ready([['3/4K'], ['5/6L', '2027']]);
  const id = ids(env);
  assert.equal(send(env, { classId: id['5/6L'], pdf: { type: 'application/pdf', base64: PDF } }).ok, true);
  const group = env.google.byName('2027')[0];
  assert.deepEqual(group.parents, [env.store.get('TOP_FOLDER_ID')]);
  const wh = env.google.byName('Word Helper submissions – 2027')[0];
  const rows = wh.sheets[0].rows.map(r => r.values.map(cellText));
  assert.equal(rows[1][2], '5/6L', 'the class name, from the Classes tab');
  const pdf = [...env.google.files.values()].find(f => f.name.endsWith('.pdf'));
  const clsFolder = env.google.files.get(pdf.parents[0]);
  const toolFolder = env.google.files.get(clsFolder.parents[0]);
  assert.equal(toolFolder.name, 'Word Helper submissions');
  assert.deepEqual(toolFolder.parents, [group.id]);
  assert.equal(rowsOf(env, 'WH_SHEET_ID').length, 1, 'nothing in the no-group spreadsheet');
  // The Tools tab lists the group, with its count.
  const home = toolsTab(env).text().slice(FIRST - 1);
  assert.deepEqual(home.map(r => [r[0], r[1], r[4]]), [
    ['(no group)', 'PagePal', 0], ['(no group)', 'Word Helper', 0], ['(no group)', 'File drop', 0],
    ['2027', 'PagePal', 0], ['2027', 'Word Helper', 1], ['2027', 'File drop', 0]]);
  // Moving the class to another group sends new work there; renaming keeps its ID.
  const tab = classesTab(env);
  tab.put(FIRST + 1, 2, '2028'); tab.put(FIRST + 1, 1, '5/6 Lee'); fresh(env);
  assert.equal(send(env, { classId: id['5/6L'] }).ok, true);
  const wh28 = env.google.byName('Word Helper submissions – 2028')[0];
  assert.equal(cellText(wh28.sheets[0].rows[1].values[2]), '5/6 Lee');
  assert.equal(wh.sheets[0].rows.length, 2, 'old work stays put');
});

test('a class deleted from the Classes tab can no longer be sent to', () => {
  const env = ready([['3/4K'], ['5/6L']]);
  const id = ids(env);
  const tab = classesTab(env);
  tab.put(FIRST + 1, 1, ''); tab.put(FIRST + 1, 3, ''); fresh(env);
  assert.deepEqual(send(env, { classId: id['5/6L'] }), { ok: false, error: 'no-class' });
  assert.deepEqual(send(env, { classId: undefined }), { ok: false, error: 'no-class' });
  assert.equal(send(env).ok, true);
});

// ── Class codes ────────────────────────────────────────

test('making class codes: a row becomes a code with a QR link and a class link', () => {
  const env = ready([['3/4K'], ['5/6L', '2027']]);
  const tab = codesTab(env);
  const code = makeCode(env, 'all classes', '2 weeks', '30');
  assert.equal(code.status, 'Working');
  assert.match(code.id, /^[0-9A-F]{6}$/);
  assert.equal(tab.get(code.row, 1).v, 'All classes', 'tidied');
  assert.equal(tab.get(code.row, 3).v, 30);
  assert.equal(tab.get(code.row, 10).v, 0);
  assert.equal(tab.rules[`${code.row},11`], 'checkbox');
  assert.match(code.link, /^https:\/\/evandevon\.github\.io\/classroom_inbox\/join\/\?teacher=[\w-]+$/);
  assert.equal(tab.get(code.row, 6).link, 'https://evandevon.github.io/classroom_inbox/qr/#' + code.link);
  assert.equal(tab.get(code.row, 6).v, 'Show QR code');
  const d = decode(code.link);
  assert.deepEqual([d.n, d.u], ['All classes', 'https://script.google.com/macros/s/TEST/exec']);
  assert.ok(d.x > Date.now() + 13 * 86400000 && d.x <= Date.now() + 14 * 86400000 + 1000);
  assert.ok(!code.link.includes(key(env)), 'the sending key is never in a link');
  assert.match(env.alerts.length ? env.alerts.at(-1) : env.logs.at(-1), /Made 1 class code/);
  // Blank "Joins for" means a week; a bad row says why.
  const week = makeCode(env, 'Group: 2027');
  assert.equal(codesTab(env).get(week.row, 2).v, '1 week');
  const bad = makeCode(env, '6/7Z');
  assert.equal(bad.id, '');
  assert.match(bad.status, /no class or group called “6\/7Z”/);
  const badLimit = makeCode(env, '3/4K', '', 'lots');
  assert.match(badLimit.status, /iPad limit/);
  assert.match(makeCode(env, '3/4K', 'ages').status, /Joins for/);
  // Fixing the row and running it again makes it.
  tab.put(bad.row, 1, '3/4K');
  env.run('makeClassCodes()');
  assert.equal(tab.get(bad.row, 4).v, 'Working');
  assert.deepEqual(env.ss.formulaWrites, []);
});

test('the Joins to list follows the Classes tab as the teacher types', () => {
  const env = ready([['3/4K'], ['5/6L', '2027']]);
  const rule = () => [...codesTab(env).rules[`${FIRST},1`].list];
  assert.deepEqual(rule(), ['All classes', 'Group: 2027', 'Group: (no group)', '3/4K', '5/6L']);
  assert.equal(codesTab(env).rules[`${FIRST},1`].allowInvalid, true, 'typing works too');
  env.edit(classesTab(env), FIRST + 2, 1, '1/2C');
  assert.deepEqual(rule(), ['All classes', 'Group: 2027', 'Group: (no group)', '3/4K', '5/6L', '1/2C']);
  assert.deepEqual([...codesTab(env).rules[`${FIRST},2`].list], ['1 day', '1 week', '2 weeks', '4 weeks', '1 term (10 weeks)', 'Forever']);
});

test('joining: the key and the classes the code covers', () => {
  const env = ready([['3/4K'], ['5/6L', '2027'], ['1/2C', '2027']]);
  const id = ids(env);
  const all = join(env, makeCode(env, 'All classes').join);
  assert.equal(all.ok, true);
  assert.equal(all.key, key(env));
  assert.equal(all.scope, 'all');
  assert.equal(all.label, 'All classes');
  assert.deepEqual(all.classes, [{ id: id['3/4K'], name: '3/4K' }, { id: id['5/6L'], name: '5/6L' }, { id: id['1/2C'], name: '1/2C' }]);
  const g = join(env, makeCode(env, 'Group: 2027').join);
  assert.deepEqual([g.scope, g.label, g.classes.map(c => c.name)], ['group:2027', 'Group: 2027', ['5/6L', '1/2C']]);
  const one = join(env, makeCode(env, '3/4K').join);
  assert.deepEqual([one.scope, one.label, one.classes.map(c => c.name)], ['class:' + id['3/4K'], '3/4K', ['3/4K']]);
  const none = join(env, makeCode(env, 'Group: (no group)').join);
  assert.deepEqual(none.classes.map(c => c.name), ['3/4K']);
  assert.deepEqual(join(env, 'wrong'), { ok: false, error: 'expired-join' });
  assert.deepEqual(join(env, 'constructor'), { ok: false, error: 'expired-join' });
  assert.equal(codesTab(env).get(FIRST, 10).v, 1, 'iPads joined');
});

test('joined iPads ask for their classes, and see changes to the Classes tab', () => {
  const env = ready([['3/4K'], ['5/6L', '2027']]);
  const list = scope => env.post({ action: 'classes', secret: key(env), scope });
  assert.deepEqual(list('all').classes.map(c => c.name), ['3/4K', '5/6L']);
  addClasses(env, [['1/2C', '2027'], ['5/6L']]);
  const now = list('all').classes.map(c => c.name);
  assert.deepEqual(now, ['3/4K', '5/6L (2027)', '1/2C', '5/6L ((no group))'], 'same names told apart by group');
  assert.deepEqual(list('group:2027').classes.map(c => c.name), ['5/6L', '1/2C']);
  assert.deepEqual(list('group:2099').classes, []);
  assert.deepEqual(env.post({ action: 'classes', secret: 'x'.repeat(24), scope: 'all' }), { ok: false, error: 'wrong-code' });
  assert.deepEqual(env.post({ action: 'classes', secret: key(env), scope: 'everything' }), { ok: false, error: 'bad-request' });
});

test('a code limited to a number of iPads, and joins per day', () => {
  const env = ready();
  const code = makeCode(env, 'All classes', '1 week', 2);
  assert.equal(join(env, code.join).ok, true);
  assert.equal(join(env, code.join).ok, true);
  assert.deepEqual(join(env, code.join), { ok: false, error: 'code-full' });
  assert.equal(codesTab(env).get(code.row, 4).v, 'Full: 2 of 2 iPads have joined');
  const tab = settingsTab(env);
  tab.put(tab.rowOf('Joins per day'), 2, 1); fresh(env);
  const open = makeCode(env, '3/4K');
  assert.equal(join(env, open.join).error, 'limit', 'two joins today already, limit now 1');
  assert.match(String(tab.get(tab.rowOf('Joins per day'), 4).v), /^\d{4}-/);
});

test('codes expire; forever codes don’t (at most 20); Cancel, a deleted row, or Cancel all stop them', () => {
  const env = ready();
  const week = makeCode(env, '3/4K', '1 week');
  const forever = makeCode(env, '3/4K', 'Forever');
  assert.equal(codesTab(env).get(forever.row, 9).v, 'Never (until cancelled)');
  const joins = JSON.parse(env.store.get('JOINS'));
  joins[week.join].exp = Date.now() - 1;
  env.store.set('JOINS', JSON.stringify(joins));
  assert.deepEqual(join(env, week.join), { ok: false, error: 'expired-join' });
  assert.equal(codesTab(env).get(week.row, 4).v, 'Expired');
  assert.equal(join(env, forever.join).ok, true);
  for (let i = 0; i < 19; i++) makeCode(env, '3/4K', 'Forever');
  assert.match(makeCode(env, '3/4K', 'Forever').status, /already have 20 codes that never expire/);
  // Cancel by ticking.
  codesTab(env).put(forever.row, 11, true);
  assert.deepEqual(join(env, forever.join), { ok: false, error: 'expired-join' });
  assert.equal(codesTab(env).get(forever.row, 4).v, 'Cancelled');
  // Cancel by deleting the row.
  const a = makeCode(env, '3/4K');
  const tab = codesTab(env);
  for (let c = 1; c <= 11; c++) tab.put(a.row, c, '');
  assert.deepEqual(join(env, a.join), { ok: false, error: 'expired-join' });
  // Cancel all.
  const b = makeCode(env, '3/4K');
  env.run('cancelClassCodes()');
  assert.deepEqual(join(env, b.join), { ok: false, error: 'expired-join' });
  assert.equal(codesTab(env).get(b.row, 4).v, 'Cancelled');
  assert.equal(send(env).ok, true, 'iPads that already joined still send');
  // At most 30 working codes (they're kept in one script property).
  for (let i = 0; i < 30; i++) makeCode(env, 'All classes with a long name'.slice(0, 11), '1 day');
  assert.match(makeCode(env, '3/4K', '1 day').status, /already have 30 working codes/);
  assert.ok(env.store.get('JOINS').length < 9000, 'fits in one script property');
});

test('Disconnect every iPad: a new key, every code cancelled', () => {
  const env = ready();
  const code = makeCode(env, '3/4K');
  const old = key(env);
  env.run('resetCode()');
  assert.notEqual(key(env), old);
  assert.equal(send(env, { secret: old }).error, 'wrong-code');
  assert.equal(env.post({ action: 'classes', secret: old, scope: 'all' }).error, 'wrong-code');
  assert.deepEqual(join(env, code.join), { ok: false, error: 'expired-join' });
  assert.equal(send(env).ok, true);
});

test('pause stops joining, listing and sending; resume turns it back on', () => {
  const env = ready();
  const code = makeCode(env, '3/4K');
  env.run('pauseInbox()');
  assert.equal(env.get().paused, true);
  assert.equal(settingsTab(env).get(FIRST, 2).v, 'Paused');
  assert.deepEqual(join(env, code.join), { ok: false, error: 'paused' });
  assert.deepEqual(env.post({ action: 'classes', secret: key(env), scope: 'all' }), { ok: false, error: 'paused' });
  const before = rowsOf(env, 'WH_SHEET_ID').length;
  assert.deepEqual(send(env), { ok: false, error: 'paused' });
  assert.equal(rowsOf(env, 'WH_SHEET_ID').length, before);
  env.run('showStatus()');
  assert.match(env.logs.join('\n') + (env.alerts.at(-1) || ''), /PAUSED/);
  env.run('resumeInbox()');
  assert.equal(join(env, code.join).ok, true, 'same QR code works again');
});

test('nothing manages the inbox through the web address', () => {
  const env = ready();
  const before = JSON.stringify([...env.store]);
  for (const body of [
    { action: 'admin', op: 'setPaused', paused: true, teacherKey: key(env), secret: key(env) },
    { action: 'admin', op: 'resetSendingKey', secret: key(env) },
    { action: 'newJoin', days: 7, label: 'x', teacherKey: key(env), secret: key(env) },
    { action: 'status', secret: key(env) },
  ]) {
    assert.deepEqual(env.post(body), { ok: false, error: 'bad-request' }, body.action);
  }
  assert.equal(JSON.stringify([...env.store].filter(([k]) => k !== 'DAYCOUNTS')), JSON.stringify(JSON.parse(before).filter(([k]) => k !== 'DAYCOUNTS')));
  assert.equal(env.get().paused, false);
});

// ── Sending ────────────────────────────────────────────

test('sending from PagePal: row, PDF in Class › Worksheet, count in the Tools tab', () => {
  const env = ready();
  const res = env.post({
    action: 'submit', tool: 'pagepal', secret: key(env), student: 'Mia S', worksheet: 'Fractions p12', classId: ids(env)['3/4K'],
    className: 'ignored: the Classes tab says', answer: 'one half', stats: { workingSecs: 270, wordsListened: ['half'] },
    pdf: { type: 'application/pdf', base64: PDF }, image: { type: 'image/jpeg', base64: JPEG },
  });
  assert.deepEqual(res, { ok: true, warnings: [] });
  const rows = sheetFile(env, 'PP_SHEET_ID').sheets[0].rows;
  assert.equal(rows.length, 2);
  const row = rows[1].values;
  assert.equal(cellText(row[1]), 'Mia S');
  assert.equal(cellText(row[2]), 'Fractions p12');
  assert.equal(cellText(row[3]), '3/4K');
  assert.equal(cellText(row[4]), 4.5);
  assert.equal(cellText(row[13]), 'half');
  const pdfFile = [...env.google.files.values()].find(f => f.name.endsWith('.pdf'));
  assert.match(pdfFile.name, /^Mia S – Fractions p12 – \d{4}-\d\d-\d\d \d{4}\.pdf$/);
  const ws = env.google.files.get(pdfFile.parents[0]);
  const cls = env.google.files.get(ws.parents[0]);
  assert.equal(ws.name, 'Fractions p12');
  assert.equal(cls.name, '3-4K');
  assert.deepEqual(cls.parents, [env.store.get('FOLDER_ID')]);
  assert.equal(linkOf(row[16]), 'https://drive.google.com/file/d/' + pdfFile.id + '/view?usp=drivesdk');
  assert.ok(linkOf(row[15]), 'View page link');
  assert.equal(toolsTab(env).get(FIRST, 5).v, 1);
  assert.match(String(toolsTab(env).get(FIRST, 6).v), /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
});

test('sending from Word Helper: row in its spreadsheet, PDF in its Class folder', () => {
  const env = ready();
  const res = send(env, { student: 'Sam', test: true, answer: 'Once upon a time', stats: { wordsDefined: ['upon'] }, pdf: { type: 'application/pdf', base64: PDF } });
  assert.deepEqual(res, { ok: true, warnings: [] });
  const rows = rowsOf(env, 'WH_SHEET_ID');
  assert.equal(rows[1][1], 'TEST Sam');
  assert.equal(rows[1][13], 'upon');
  assert.equal(rows[1][14], 'Once upon a time');
  const pdfFile = [...env.google.files.values()].find(f => f.name.endsWith('.pdf'));
  assert.match(pdfFile.name, /^TEST Sam – Word Helper – /);
  assert.deepEqual(env.google.files.get(pdfFile.parents[0]).parents, [env.store.get('WH_FOLDER_ID')]);
  assert.equal(rowsOf(env, 'PP_SHEET_ID').length, 1, 'nothing in PagePal');
  assert.equal(toolsTab(env).get(FIRST + 1, 5).v, 1);
});

test('a file that is not what it says is refused, and the row still arrives', () => {
  const env = ready();
  const res = send(env, { tool: 'pagepal', pdf: { type: 'application/pdf', base64: JPEG } });
  assert.equal(res.ok, true);
  assert.deepEqual(res.warnings, ['File refused: contents don’t match a .pdf file.']);
  assert.equal(rowsOf(env, 'PP_SHEET_ID')[1][17], 'File refused: contents don’t match a .pdf file.');
});

test('an unknown tool, a wrong key, and broken requests are refused', () => {
  const env = ready();
  for (const tool of ['spellbook', 'constructor', '__proto__', 'toString']) {
    assert.deepEqual(send(env, { tool }), { ok: false, error: 'bad-request' }, tool);
  }
  assert.deepEqual(send(env, { secret: 'x'.repeat(24) }), { ok: false, error: 'wrong-code' });
  assert.deepEqual(send(env, { secret: undefined }), { ok: false, error: 'wrong-code' });
  assert.deepEqual(env.post('{not json'), { ok: false, error: 'bad-request' });
  assert.deepEqual(env.post('null'), { ok: false, error: 'bad-request' });
  assert.equal(rowsOf(env, 'PP_SHEET_ID').length, 1);
});

test('a deleted spreadsheet is made again on the next send', () => {
  const env = ready();
  send(env, { student: 'First' });
  const oldId = env.store.get('WH_SHEET_ID');
  env.google.files.delete(oldId); // deleted for good, while "it exists" is still remembered
  assert.deepEqual(send(env, { student: 'Second' }), { ok: true, warnings: [] });
  const newId = env.store.get('WH_SHEET_ID');
  assert.notEqual(newId, oldId);
  const rows = rowsOf(env, 'WH_SHEET_ID');
  assert.equal(rows[0][0], 'Received', 'headers on the new spreadsheet');
  assert.equal(rows[1][1], 'Second');
  assert.deepEqual(env.google.files.get(newId).parents, [env.store.get('WH_FOLDER_ID')]);
  env.setup();
  assert.equal(toolsTab(env).get(FIRST + 1, 3).link, 'https://docs.google.com/spreadsheets/d/' + newId, 'Tools tab points at the new one');
});

test('a binned folder is made again, inside Classroom Inbox (groups too)', () => {
  const env = ready([['3/4K'], ['5/6L', '2027']]);
  send(env, { classId: ids(env)['5/6L'] });
  env.google.files.get(env.store.get('WH_FOLDER_ID')).trashed = true;
  env.google.files.get(env.store.get('GF:2027')).trashed = true;
  env.google.files.get(JSON.parse(env.store.get('GT:2027:word-helper')).folder).trashed = true; // Drive bins what's inside too
  fresh(env);
  assert.equal(send(env, { pdf: { type: 'application/pdf', base64: PDF } }).ok, true);
  const folder = env.google.files.get(env.store.get('WH_FOLDER_ID'));
  assert.equal(folder.trashed, false);
  assert.deepEqual(folder.parents, [env.store.get('TOP_FOLDER_ID')]);
  assert.equal(send(env, { classId: ids(env)['5/6L'], pdf: { type: 'application/pdf', base64: PDF } }).ok, true);
  assert.equal(env.google.files.get(env.store.get('GF:2027')).trashed, false);
});

// ── Never a formula; links only to Drive and our pages ─

test('no text is ever stored as a formula', () => {
  const env = load(v4World());
  env.setup();
  const nasty = ['=IMPORTXML("http://x","//a")', '+SUM(1)', '-2+3', '@foo', '\t=1', '=HYPERLINK("http://evil","click")'];
  addClasses(env, nasty.map(s => [s, s]));
  const id = ids(env);
  for (const s of nasty) {
    for (const tool of ['pagepal', 'word-helper']) {
      send(env, { tool, student: s, worksheet: s, classId: id[s], answer: s, stats: { wordsListened: [s], wordsDefined: [s] } });
    }
  }
  for (const s of nasty) makeCode(env, GROUP(s));
  const cells = env.google.allCells();
  assert.ok(cells.length > 100);
  for (const c of cells) {
    const v = c.userEnteredValue || {};
    assert.deepEqual(Object.keys(v).filter(k => k !== 'stringValue' && k !== 'numberValue'), []);
    for (const run of c.textFormatRuns || []) assert.match(run.format.link.uri, /^https:\/\/(drive|docs)\.google\.com\//);
  }
  const stored = cells.map(cellText);
  for (const s of nasty) assert.ok(stored.includes('\u2060' + s.trim()), 'kept as text, safe for CSV: ' + s);
  for (const v of stored) if (typeof v === 'string') assert.doesNotMatch(v, /^[=+\-@\t\r]/, 'starts like a formula: ' + v);
  // The teacher typed these into the Classes tab; the script itself never writes one.
  assert.deepEqual(env.ss.formulaWrites.filter(f => !nasty.includes(f) && !nasty.map(n => n.trim()).includes(f)), []);
  const scriptWrote = [codesTab(env), toolsTab(env)].flatMap(t => t.text().flat()).filter(v => typeof v === 'string');
  for (const v of scriptWrote) assert.doesNotMatch(v, /^[=+\-@]/, 'the script wrote ' + v);
});
const GROUP = s => 'Group: ' + s.replace(/\s+/g, ' ').trim();

test('links only ever point at Drive, or the join and QR pages', () => {
  const env = ready();
  env.run(`appendCells_(toolSheet_('', 'pagepal', ''), [[{ link: 'https://evil.example/x', label: 'x' }, { link: 'javascript:alert(1)', label: 'y' }]])`);
  assert.deepEqual(sheetFile(env, 'PP_SHEET_ID').sheets[0].rows.at(-1).values, [{}, {}]);
  for (const [url, ok] of [
    ['https://evandevon.github.io/classroom_inbox/join/?teacher=abc-_1', true],
    ['https://evandevon.github.io/classroom_inbox/qr/#https://evandevon.github.io/classroom_inbox/join/?teacher=abc', true],
    ['https://evandevon.github.io/classroom_inbox/join/?teacher=abc&x=javascript:1', false],
    ['https://evandevon.github.io/classroom_inbox/qr/#https://evil.example/', false],
    ['https://evandevon.github.io.evil.example/classroom_inbox/join/?teacher=abc', false],
  ]) assert.equal(env.run(`isOwnLink_(${JSON.stringify(url)})`), ok, url);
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
  addClasses(env, [['3/4K']]);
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
    const res = send(env, { tool: 'recorder', audio: { type, base64: data } });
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
  const sendTo = (tool, extra) => send(env, { tool, ...extra });
  assert.deepEqual(sendTo('recorder', { audio: { type: 'audio/wav', base64: PDF } }).warnings, ['File refused: contents don’t match a .wav file.']);
  assert.deepEqual(sendTo('recorder', { audio: { type: 'audio/mpeg', base64: JPEG } }).warnings, ['File refused: contents don’t match a .mp3 file.']);
  assert.deepEqual(sendTo('recorder', { audio: { type: 'audio/ogg', base64: WAV } }).warnings, ['File refused: not an MP3, M4A or WAV recording.']);
  assert.deepEqual(sendTo('recorder', { audio: { type: 'application/pdf', base64: PDF } }).warnings, ['File refused: not an MP3, M4A or WAV recording.']);
  const big = Buffer.alloc(5 * 1024 * 1024 + 1);
  Buffer.from([0x49, 0x44, 0x33]).copy(big);
  assert.deepEqual(sendTo('recorder', { audio: { type: 'audio/mpeg', base64: big.toString('base64') } }).warnings, ['File refused: over 5 MB.']);
  const justRight = Buffer.alloc(5 * 1024 * 1024);
  Buffer.from([0x49, 0x44, 0x33]).copy(justRight);
  assert.deepEqual(sendTo('recorder', { audio: { type: 'audio/mpeg', base64: justRight.toString('base64') } }).warnings, [], 'exactly 5 MB is fine');
  assert.deepEqual(sendTo('pagepal', { pdf: { type: 'audio/wav', base64: WAV } }).warnings, ['File refused: not a PDF.']);
  sendTo('pagepal', { audio: { type: 'audio/wav', base64: WAV } });
  assert.equal([...env.google.files.values()].filter(f => f.name.endsWith('.wav')).length, 0, 'no audio saved through PagePal');
});

// ── Settings and limits ────────────────────────────────

test('the Settings tab: defaults, a dropdown for the inbox, and changes picked up within a minute', () => {
  const env = ready();
  const tab = settingsTab(env);
  assert.deepEqual(tab.text().slice(HEAD - 1, HEAD + 5).map(r => r.slice(0, 2)), [
    ['Setting', 'Value'], ['Inbox', 'On'], ['Sends per day (whole inbox)', 400], ['Sends per iPad per day', 30], ['Joins per day', 100],
    ['Web app address', 'https://script.google.com/macros/s/TEST/exec']]);
  assert.deepEqual([...tab.rules[`${FIRST},2`].list], ['On', 'Paused']);
  env.get();
  tab.put(FIRST, 2, 'Paused');
  assert.equal(env.get().paused, false, 'cached for up to a minute');
  fresh(env);
  assert.equal(env.get().paused, true);
  assert.equal(send(env).error, 'paused');
  tab.put(FIRST, 2, 'On'); tab.put(FIRST + 1, 2, 'lots'); fresh(env);
  const s = env.run('settings_(true)');
  assert.equal(s.sendsPerDay, 400, 'a silly value uses the default');
  assert.match(s.problems[0], /"lots" isn't a whole number/);
  assert.match(tab.get(FIRST + 1, 5).v, /using 400/);
  tab.put(FIRST + 1, 2, 250); fresh(env);
  assert.equal(env.run('settings_(true)').sendsPerDay, 250);
  assert.equal(tab.get(FIRST + 1, 5).v, '', 'note cleared once fixed');
  env.setup();
  assert.equal(tab.get(FIRST + 1, 2).v, 250, 'setup keeps the values');
});

test('sends per day and sends per iPad per day', () => {
  const env = ready();
  const tab = settingsTab(env);
  tab.put(FIRST + 1, 2, 5); tab.put(FIRST + 2, 2, 2); fresh(env);
  assert.equal(send(env, { device: 'ipad-aaaaaaaa' }).ok, true);
  assert.equal(send(env, { device: 'ipad-aaaaaaaa', student: 'Someone else' }).ok, true);
  assert.deepEqual(send(env, { device: 'ipad-aaaaaaaa', student: 'A new name' }), { ok: false, error: 'limit' }, 'a new name doesn’t help');
  assert.match(tab.get(FIRST + 2, 4).v, /^\d{4}-\d\d-\d\d \d\d:\d\d$/, 'Last reached noted');
  assert.equal(send(env, { device: 'ipad-bbbbbbbb' }).ok, true, 'another iPad is fine');
  assert.equal(send(env).ok, true, 'no ID: counted in the total only');
  assert.equal(send(env, { device: 'ipad-cccccccc' }).ok, true);
  assert.deepEqual(send(env, { device: 'ipad-dddddddd' }), { ok: false, error: 'limit' }, 'daily total reached');
  const day = JSON.parse(env.store.get('DAYCOUNTS'));
  assert.equal(day.sends, 5);
  const all = JSON.stringify([...env.google.files.values()].map(f => f.sheets || [])) + JSON.stringify(env.ss.sheets.map(s => s.text()));
  assert.ok(!all.includes('ipad-aaaaaaaa'), 'the iPad ID is never written into a spreadsheet');
  env.store.set('DAYCOUNTS', JSON.stringify({ ...day, key: '20000101' }));
  assert.equal(send(env, { device: 'ipad-aaaaaaaa' }).ok, true, 'tomorrow starts again');
});

test('per-minute limits: joins and sends share one, class lists have their own', () => {
  const env = ready();
  for (let i = 0; i < 60; i++) env.post({ action: 'join', join: 'x' + i });
  assert.deepEqual(join(env, 'y'), { ok: false, error: 'busy' });
  assert.equal(env.post({ action: 'classes', secret: key(env), scope: 'all' }).ok, true, 'listing classes still works');
});

// ── Upgrading ──────────────────────────────────────────

test('upgrading from version 7: a new sending key, no teacher key, old codes gone, classes listed', () => {
  const ss = new FakeSpreadsheet();
  const codes = ss.addSheet('Class codes');
  codes.fill([['Code', 'Class', 'Made', 'Expires', 'iPads joined', 'iPad limit', 'Cancel'], ['ABC123', '3/4K', '', '', 3, 'No limit', false]]);
  const settings = ss.addSheet('Settings');
  settings.fill([['Setting', 'Value', 'About', 'Last reached'], ['Inbox', 'Paused'], ['Sends per day (whole inbox)', 250], ['Sends per iPad per day', 20], ['Joins per day', 50]]);
  const old = { KEY: 'k'.repeat(24), TEACHER_KEY: 't'.repeat(24), CODES_TAB: String(codes.id), SETTINGS_TAB: String(settings.id),
    JOINS: JSON.stringify({ j1: { id: 'ABC123', exp: Date.now() + 86400000, label: '3/4K', used: 3 }, j2: { id: 'DEF456', forever: true, label: 'Mr Lee 5/6L' }, j3: { id: 'X', forever: true, label: '3/4K' } }) };
  const env = load({ ss, props: old });
  env.setup();
  assertSetUp(env);
  assert.notEqual(key(env), 'k'.repeat(24), 'every iPad must join again');
  assert.equal(env.get().paused, true, 'still paused');
  env.run('resumeInbox()');
  assert.deepEqual(join(env, 'j1'), { ok: false, error: 'expired-join' });
  assert.deepEqual(send(env, { secret: 'k'.repeat(24) }), { ok: false, error: 'wrong-code' });
  assert.deepEqual(Object.keys(ids(env)), ['3/4K', 'Mr Lee 5/6L'], 'the old codes’ classes, once each');
  assert.equal(codesTab(env).rowOf('ABC123', 5), 0, 'the old list is gone');
  assert.deepEqual(settingsTab(env).text().slice(FIRST - 1, FIRST + 3).map(r => r[1]), ['On', 250, 20, 50], 'settings carried over');
  assert.match(env.alerts.at(-1) || env.logs.join('\n'), /Every iPad needs to join again/);
  const k = key(env);
  env.setup();
  assert.equal(key(env), k, 'only once');
});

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
  const pp = sheetFile(env, 'PP_SHEET_ID').sheets[0].rows;
  assert.equal(pp.length, 2, 'header + one PagePal row');
  const row = pp[1].values;
  assert.equal(cellText(row[0]), '2026-11-20 11:00', 'date kept (Sydney time)');
  assert.equal(cellText(row[14]), '\u2060=1+1 is two', 'kept as text, safe for CSV');
  assert.equal(linkOf(row[16]), w.ids.pdfLink, 'View PDF link kept');
  const wh = rowsOf(env, 'WH_SHEET_ID');
  assert.equal(wh.length, 3, 'header + v4 row + moved test row');
  assert.equal(wh[2][14], 'My holiday story', 'Answer → Writing');
  assert.ok(env.ss.getSheetByName('PagePal (before v5)'), 'old tab renamed');
  assert.match(env.lastLog(), /Moved 1 earlier PagePal row/);
  assert.equal(toolsTab(env).get(FIRST, 5).v, 1, 'PagePal count');
  assert.equal(toolsTab(env).get(FIRST + 1, 5).v, 2, 'Word Helper count');
  assert.deepEqual(Object.keys(ids(env)), ['3/4K'], 'its class code’s class is listed');
  fresh(env);
  env.setup();
  assert.equal(sheetFile(env, 'PP_SHEET_ID').sheets[0].rows.length, 2, 're-run copies nothing again');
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
  }
});

test('a folder the script cannot move is left where the teacher put it, with a note', () => {
  const w = v4World();
  const env = load(w);
  env.google.denyMove = true;
  env.setup();
  assert.match(env.lastLog(), /Couldn’t move the "PagePal submissions" folder/);
  assert.deepEqual(env.google.files.get(w.ids.ppFolder).parents, ['ROOT']);
});

test('a copied sheet (template or a colleague’s copy) gets its own key, never the original’s', () => {
  const store = new Map();
  const first = load({ store, ss: new FakeSpreadsheet('ORIGINAL') });
  first.setup();
  const original = key(first);
  const copy = load({ store: new Map(store), ss: new FakeSpreadsheet('COPY') });
  copy.setup();
  assert.notEqual(key(copy), original);
  assert.equal(copy.store.get('SHEET_ID'), 'COPY');
  first.setup();
  assert.equal(key(first), original, 'the original is untouched');
});

test('the sheet menu, pop-ups, and the template', () => {
  const ui = {};
  const env = load({ ui });
  env.run('onOpen()');
  assert.deepEqual(ui.menu.items.map(i => i[1]), ['makeClassCodes', 'showStatus', 'pauseInbox', 'resumeInbox', 'confirmCancelCodes', 'confirmResetCode', 'setup']);
  env.run('prepareTemplate()');
  assert.ok(env.ss.getSheetByName('Start here'));
  assert.equal(env.store.get('KEY'), undefined, 'the template has no key');
  env.setup();
  assert.match(env.alerts.at(-1), /Classroom Inbox is set up/);
  env.run('prepareTemplate()');
  assert.match(env.alerts.at(-1), /already a working inbox/);
  env.run('makeClassCodes()');
  assert.match(env.alerts.at(-1), /paste it into the Settings tab/);
  pasteUrl(env);
  env.run('makeClassCodes()');
  assert.match(env.alerts.at(-1), /Nothing to make/);
  ui.answer = 'NO';
  const k = key(env);
  env.run('confirmResetCode()');
  assert.equal(key(env), k, 'No keeps the key');
  ui.answer = 'YES';
  env.run('confirmResetCode()');
  assert.notEqual(key(env), k);
  env.run('showStatus()');
  assert.match(env.alerts.at(-1), /Class codes working now: 0/);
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

// ── File drop ──────────────────────────────────────────

/** A zip file holding these names (stored, empty entries: enough for the checks). */
function zip(names) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const name of names) {
    const n = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30 + n.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(n.length, 26); n.copy(local, 30);
    const central = Buffer.alloc(46 + n.length);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(offset, 42); n.copy(central, 46);
    locals.push(local); centrals.push(central);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]).toString('base64');
}
const DOCX = zip(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]).toString('base64');

const drop = (env, name, base64, extra = {}) =>
  env.post({ action: 'submit', tool: 'file-drop', secret: key(env), student: 'Mia S', classId: ids(env)['3/4K'], file: { name, base64 }, device: 'ipad-test-1234', ...extra });
const dropSheet = env => rowsOf(env, 'FD2_SHEET_ID');

test('File drop: files go to the class the student chose: File drops › Class › date, with a row', () => {
  const env = ready([['3/4K'], ['5/6M', '2027']]);
  const res = drop(env, 'My photo.jpg', JPEG, { convertedFrom: 'HEIC' });
  assert.deepEqual(res, { ok: true, kind: 'picture' });
  const file = [...env.google.files.values()].find(f => f.name.endsWith('.jpg'));
  assert.match(file.name, /^Mia S – My photo – \d{4}-\d\d-\d\d \d{4}\.jpg$/);
  const day = env.google.files.get(file.parents[0]);
  assert.match(day.name, /^\d{4}-\d\d-\d\d$/);
  const cls = env.google.files.get(day.parents[0]);
  assert.equal(cls.name, '3-4K', 'a folder for the class (/ can’t be in a folder name)');
  assert.deepEqual(cls.parents, [env.store.get('FD_FOLDER_ID')]);
  const top = env.google.files.get(env.store.get('FD_FOLDER_ID'));
  assert.equal(top.name, 'File drops');
  assert.deepEqual(top.parents, [env.store.get('TOP_FOLDER_ID')]);
  const rows = dropSheet(env);
  assert.deepEqual(rows[0], ['Received', 'Student', 'Class', 'File name', 'Kind', 'Size (MB)', 'File', 'Notes']);
  assert.deepEqual(rows[1].slice(1, 7), ['Mia S', '3/4K', 'My photo.jpg', 'Picture', 0, 'Open file']);
  assert.equal(rows[1][7], 'Changed to JPG on the iPad (was .heic).');
  // Same class and day: same folder.
  assert.equal(drop(env, 'Story.docx', DOCX).ok, true);
  const docx = [...env.google.files.values()].find(f => f.name.endsWith('.docx'));
  assert.equal(docx.parents[0], day.id);
  assert.equal(toolsTab(env).text().slice(FIRST - 1).find(r => r[0] === '(no group)' && r[1] === 'File drop')[4], 2);
  // A class in a group: that group's File drops.
  assert.equal(drop(env, 'Art.pdf', PDF, { classId: ids(env)['5/6M'] }).ok, true);
  const art = [...env.google.files.values()].find(f => f.name.endsWith('Art – ' + f.name.split(' – ')[2]) && f.name.includes('Art'));
  const groupDrops = env.google.files.get(env.google.files.get(env.google.files.get(art.parents[0]).parents[0]).parents[0]);
  assert.equal(groupDrops.name, 'File drops');
  assert.notEqual(groupDrops.id, top.id);
  assert.equal(dropSheet(env).length, 3, 'the group’s row is in its own spreadsheet');
  assert.deepEqual(drop(env, 'x.pdf', PDF, { classId: 'nope' }), { ok: false, error: 'no-class' });
});

test('File drop: the spreadsheet from before classes is renamed and kept; a new one has the Class column', () => {
  const env = ready();
  const oldId = env.run('createFile_("File drops", "application/vnd.google-apps.spreadsheet", PropertiesService.getScriptProperties().getProperty("FD_FOLDER_ID"))');
  env.store.set('FD_SHEET_ID', oldId); env.store.set('FD_SHEET_TAB', '0');
  assert.equal(drop(env, 'a.pdf', PDF).ok, true);
  assert.equal(env.google.files.get(oldId).name, 'File drops (before classes)');
  assert.equal(env.store.get('FD_SHEET_ID'), undefined);
  assert.equal(dropSheet(env)[0][2], 'Class');
  env.store.set('FD_SHEET_ID', oldId);
  env.setup();
  assert.equal(env.store.get('FD_SHEET_ID'), undefined, 'setup does it too');
});

test('File drop: each allowed kind is checked by its contents', () => {
  const env = ready();
  const ok = [
    ['a.pdf', PDF], ['b.docx', DOCX], ['c.xlsx', zip(['[Content_Types].xml', 'xl/workbook.xml'])],
    ['d.pptx', zip(['[Content_Types].xml', 'ppt/presentation.xml'])], ['e.pages', zip(['Index/Document.iwa'])],
    ['f.txt', b64('hello')], ['g.csv', b64('a,b\n1,2')], ['h.rtf', b64('{\\rtf1 hi}')],
    ['i.mp4', MP4], ['j.MOV', MP4], ['k.m4a', MP4], ['l.sb3', zip(['project.json', 'abc.svg'.replace('.svg', '.png')])],
    ['m.stl', b64('solid cube\nendsolid')], ['n.3mf', zip(['[Content_Types].xml', '3D/3dmodel.model'])], ['o.obj', b64('v 0 0 0')],
  ];
  for (const [name, data] of ok) assert.equal(drop(env, name, data).ok, true, name);
  const binStl = Buffer.alloc(84 + 50 * 2); binStl.writeUInt32LE(2, 80);
  assert.equal(drop(env, 'p.stl', binStl.toString('base64')).ok, true, 'binary STL');

  const refused = (name, data) => {
    const r = drop(env, name, data);
    assert.equal(r.ok, false, name);
    assert.equal(r.error, 'refused', name);
    return r.reason;
  };
  assert.equal(refused('photo.jpg', PDF), 'That file isn’t really a .jpg file, so it can’t be sent.');
  assert.match(refused('report.pdf', DOCX), /isn’t really a \.pdf/);
  assert.match(refused('notes.docx', zip(['word/document.xml'])), /isn’t really a \.docx/, 'zip without the Office parts');
  assert.match(refused('notes.docx', b64('plain text')), /isn’t really a \.docx/);
  assert.match(refused('game.sb3', zip(['sprite.png'])), /isn’t really a \.sb3/);
  assert.match(refused('x.txt', Buffer.from([0x4d, 0x5a, 0, 0, 3]).toString('base64')), /isn’t really a \.txt/, 'a program renamed .txt');
  assert.match(refused('x.stl', Buffer.alloc(100).toString('base64')), /isn’t really a \.stl/);
  assert.equal(refused('virus.exe', MP4), 'Files ending in .exe can’t be sent.');
  for (const name of ['page.html', 'logo.svg', 'run.js', 'a.zip', 'macro.docm', 'old.doc', 'app.ipa']) refused(name, DOCX);
  assert.match(refused('README', b64('hi')), /doesn’t end in a type/);
  assert.match(refused('macro.docx', zip(['[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin'])), /has macros/);
  assert.match(refused('sneaky.docx', zip(['[Content_Types].xml', 'word/document.xml', 'word/media/setup.exe'])), /something risky inside/);
  assert.match(refused('sneaky.sb3', zip(['project.json', 'inner.zip'])), /something risky inside/);
  assert.match(refused('mac.key', zip(['Index/Document.iwa', 'Tool.app/Contents/Info.plist'])), /something risky inside/);
  assert.equal(refused('empty.pdf', ''), 'That file is empty.');
  assert.equal(dropSheet(env).length, 1 + ok.length + 1, 'no rows for refused files');
});

test('File drop: size limits per kind come from the Settings tab (0 = not taken), never above the ceiling', () => {
  const env = ready();
  const tab = settingsTab(env);
  const row = label => tab.rowOf(label);
  assert.equal(tab.get(row('Web app address'), 2).v, 'https://script.google.com/macros/s/TEST/exec', 'the address stays put');
  assert.deepEqual(['pictures', 'documents', 'audio', 'videos', 'projects'].map(k => tab.get(row(`File drop: ${k} (MB)`), 2).v), [10, 10, 10, 25, 10]);
  const info = env.post({ action: 'drop-info', secret: key(env) });
  assert.equal(info.ok, true);
  assert.equal(info.maxMb, 25);
  assert.equal(info.kinds.video.mb, 25);
  assert.ok(info.kinds.document.types.includes('docx') && !info.kinds.document.types.includes('exe'));
  assert.deepEqual(env.post({ action: 'drop-info', secret: 'nope' }), { ok: false, error: 'wrong-code' });

  tab.put(row('File drop: pictures (MB)'), 2, 1);
  tab.put(row('File drop: videos (MB)'), 2, 0);
  tab.put(row('File drop: documents (MB)'), 2, 99);
  fresh(env);
  const big = Buffer.alloc(1024 * 1024 + 1); Buffer.from([0xff, 0xd8, 0xff]).copy(big);
  assert.equal(drop(env, 'big.jpg', big.toString('base64')).reason, 'That picture is bigger than 1 MB, the most your teacher takes.');
  assert.equal(drop(env, 'clip.mp4', MP4).reason, 'Your teacher isn’t taking videos right now.');
  const s = env.run('settings_(true)');
  assert.equal(s.drop.document, 10, 'over the ceiling: the default');
  assert.match(tab.get(row('File drop: documents (MB)'), 5).v, /from 0 to 25/);
  tab.put(row('File drop: pictures (MB)'), 2, 2.5); fresh(env);
  assert.equal(drop(env, 'big.jpg', big.toString('base64')).ok, true, 'decimals are fine');
  env.setup();
  assert.equal(tab.get(row('File drop: pictures (MB)'), 2).v, 2.5, 'setup keeps the values');
  assert.equal(tab.get(row('File drop: videos (MB)'), 2).v, 0);
});

test('File drop: a sheet set up before update 5 uses the default sizes until Set up runs', () => {
  const env = ready();
  const tab = settingsTab(env);
  const r = tab.rowOf('File drop: pictures (MB)');
  for (let i = 0; i < 5; i++) { tab.put(r + i, 1, ''); tab.put(r + i, 2, ''); }
  fresh(env);
  assert.deepEqual(JSON.parse(JSON.stringify(env.run('settings_(true)').drop)), { picture: 10, document: 10, audio: 10, video: 25, project: 10 });
  assert.equal(drop(env, 'a.jpg', JPEG).ok, true);
});

test('File drop: existing iPads and class codes keep working; limits, pause and the key still apply', () => {
  const env = ready();
  const k = key(env);
  env.setup();
  assert.equal(key(env), k, 'Set up or update keeps the sending key, so joined iPads keep working');
  assert.deepEqual(drop(env, 'a.pdf', PDF, { secret: 'x'.repeat(24) }), { ok: false, error: 'wrong-code' });
  assert.deepEqual(env.post({ action: 'submit', tool: 'file-drop', secret: k, student: 'A', file: { name: 'a.pdf', base64: PDF } }), { ok: false, error: 'no-class' });
  assert.deepEqual(env.post({ action: 'submit', tool: 'file-drop', secret: k, student: 'A', classId: ids(env)['3/4K'] }), { ok: false, error: 'bad-request' });
  assert.equal(send(env).ok, true, 'Word Helper still needs and uses its class');
  const tab = settingsTab(env);
  tab.put(tab.rowOf('Sends per iPad per day'), 2, 2); fresh(env);
  assert.equal(drop(env, 'a.pdf', PDF).ok, true);
  assert.equal(drop(env, 'b.pdf', PDF).ok, true);
  assert.deepEqual(drop(env, 'c.pdf', PDF), { ok: false, error: 'limit' }, 'two a day for this iPad');
  tab.put(FIRST, 2, 'Paused'); fresh(env);
  assert.equal(drop(env, 'd.pdf', PDF).error, 'paused');
  assert.equal(env.post({ action: 'drop-info', secret: k }).error, 'paused');
});

test('File drop: names and text are stored safely', () => {
  const env = ready();
  assert.equal(drop(env, '=HYPERLINK("x").pdf', PDF, { student: '+Bad/Name' }).ok, true);
  const row = sheetFile(env, 'FD2_SHEET_ID').sheets[0].rows[1].values;
  assert.ok(row.every(c => !c.userEnteredValue || !('formulaValue' in c.userEnteredValue)));
  assert.equal(cellText(row[3]).charAt(0), '⁠');
  const file = [...env.google.files.values()].find(f => f.name.endsWith('.pdf'));
  assert.ok(!file.name.includes('/'), file.name);
});

test('File drop: settings cached by the previous update (no sizes) are read again, not trusted', () => {
  const env = ready();
  env.cache.set('settings', JSON.stringify({ paused: false, problems: [], sendsPerDay: 400, sendsPerDevice: 30, joinsPerDay: 100 }));
  assert.equal(drop(env, 'a.pdf', PDF).ok, true);
});

test('File drop: app project files (update 6), each checked inside', () => {
  const env = ready();
  const CUTZ = readFileSync(new URL('./fixtures/sample.cutz', import.meta.url)).toString('base64');
  const hex = b64(':020000040000FA\n:1000000000400020ED000000DD000000E1000000D7\n:00000001FF\n');
  const ok = [
    ['My story_2026-12-15_1402.cutz', CUTZ],
    ['Cat game.sb3', zip(['project.json', 'b7853f557e4426412e64bb3da6531a99.svg', '83a9787d4cb6f3b7632b4ddfebf74367.wav'])],
    ['Story.sjr', zip(['data.json', 'thumbnails/a.png'])],
    ['Dragon.procreate', zip(['Document.archive', 'QuickLook/Thumbnail.png', 'abc/1~1.chunk'])],
    ['Robot.llsp3', zip(['manifest.json', 'icon.svg', 'scratch.sb3'])],
    ['Town.mcworld', zip(['level.dat', 'levelname.txt', 'db/000005.ldb'])],
    ['Volcano.usdz', zip(['Volcano.usdc', '0/texture.png'])],
    ['Pet.hex', hex],
  ];
  for (const [name, data] of ok) assert.deepEqual(drop(env, name, data), { ok: true, kind: 'project' }, name);

  const reason = (name, data) => drop(env, name, data).reason;
  // .cutz: only Cutout Animator's own parts
  assert.equal(reason('a.cutz', zip(['project.json', 'assets/', 'assets/k3x9a2bq.png', 'notes.txt'])),
    'That file has something inside it that a .cutz file shouldn’t have, so it can’t be sent.');
  assert.match(reason('a.cutz', zip(['project.json', 'assets/run.js'])), /something risky inside/);
  assert.match(reason('a.cutz', zip(['project.json', 'assets/../x.png'])), /something risky inside/, 'no paths that climb out');
  assert.match(reason('a.cutz', zip(['assets/k3x9a2bq.png'])), /isn’t really a \.cutz/, 'no project.json');
  assert.match(reason('a.cutz', PDF), /isn’t really a \.cutz/);
  // the others
  assert.match(reason('world.mcworld', zip(['level.dat', 'behavior_packs/bp/scripts/main.js'])), /something risky inside/);
  assert.match(reason('page.sb3', zip(['project.json', 'index.html'])), /something risky inside/);
  assert.match(reason('x.procreate', zip(['other.bin'])), /isn’t really a \.procreate/);
  assert.match(reason('x.hex', b64('#!/bin/sh\nrm -rf /\n')), /isn’t really a \.hex/);
  assert.match(reason('x.llsp3', zip(['scratch.sb3', 'inner.zip'])), /something risky inside/);
});

test('File drop: Frame by Frame files (projects, image sequences, GIFs, WebM)', () => {
  const env = ready();
  const fx = name => readFileSync(new URL('./fixtures/' + name, import.meta.url)).toString('base64');
  assert.deepEqual(drop(env, 'Claymation.smz', fx('sample.smz')), { ok: true, kind: 'project' });
  assert.deepEqual(drop(env, 'frames.zip', fx('frames.zip')), { ok: true, kind: 'project' });
  assert.deepEqual(drop(env, 'walk cycle.gif', b64('GIF89a\u0001\u0000')), { ok: true, kind: 'picture' });
  assert.deepEqual(drop(env, 'export.webm', Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]).toString('base64')), { ok: true, kind: 'video' });
  assert.ok([...env.google.files.values()].some(f => f.name.endsWith('.gif')), 'kept as a GIF');

  const reason = (name, data) => drop(env, name, data).reason;
  assert.equal(reason('frames.zip', zip(['frames/frame_001.png', 'notes.txt'])),
    'That zip file has something in it besides pictures, so it can’t be sent. Only zips of pictures can be sent.');
  assert.match(reason('frames.zip', zip(['frames/frame_001.png', 'setup.exe'])), /something risky inside/);
  assert.match(reason('frames.zip', zip(['../../frame.png'])), /something risky inside/, 'no paths that climb out');
  assert.match(reason('a.smz', zip(['project.json', 'frames/frame_000.jpg', 'extra/stuff.bin'])), /a \.smz file shouldn’t have/);
  assert.match(reason('a.smz', zip(['project.json', 'tutorial/attachments/run.bat'])), /something risky inside/);
  assert.match(reason('a.smz', zip(['frames/frame_000.jpg'])), /isn’t really a \.smz/);
  assert.match(reason('a.gif', PDF), /isn’t really a \.gif/);
  assert.match(reason('a.webm', MP4), /isn’t really a \.webm/);
});
