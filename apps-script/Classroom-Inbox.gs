/**
 * Classroom Inbox (version 7)
 * Receives work that students send from PagePal, Word Helper and other
 * Classroom Inbox tools. Everything lives in one folder in your Google Drive:
 *
 *   Classroom Inbox/
 *     PagePal submissions/        ← "PagePal submissions" spreadsheet,
 *       Class/Worksheet/…pdf        and PDFs by class, then worksheet
 *     Word Helper submissions/    ← "Word Helper submissions" spreadsheet,
 *       Class/…pdf                  and PDFs by class
 *
 * This Google Sheet (the one the script is attached to) is the control panel:
 *   Start here   how to set up, and where things are
 *   Tools        links to each tool's spreadsheet and folder, with counts
 *   Settings     Inbox On/Paused, and the daily limits. Change them any time;
 *                the inbox picks up a change within about a minute.
 *   Class codes  every class QR code that still works: class, expiry, how
 *                many iPads have joined. Tick Cancel to stop one.
 * The "Classroom Inbox" menu (next to Help) does set-up and the switches.
 *
 * Set-up: the Classroom Inbox teacher page walks you through it
 * (https://evandevon.github.io/classroom_inbox/). From the template sheet it's:
 * Make a copy › Classroom Inbox › Set up › Deploy as a web app.
 * By hand: paste this file into Extensions › Apps Script, replace
 * appsscript.json, add the "Google Sheets API" and "Drive API" services, run setup, deploy
 * (Deploy › New deployment › Web app — Execute as: Me, Who has access: Anyone).
 * Updating: paste the new file, run setup, then Deploy › Manage deployments ›
 * pencil › Version: New version › Deploy. The address and QR codes stay the same.
 *
 * Two keys:
 *   - The TEACHER KEY runs the inbox (class QR codes, pause, limits). Only the
 *     teacher has it: Classroom Inbox › Show status and teacher key.
 *   - The SENDING KEY lets an iPad send work, and nothing else. An iPad gets it
 *     by joining with a class QR code; it is never in the QR code itself.
 *
 * Security, in brief:
 *   - Class QR codes carry a JOIN code. Each code can expire, and can be
 *     limited to a number of iPads. Cancelling stops it at once.
 *   - Limits: sends per day (the whole inbox), sends per iPad per day, joins
 *     per day, and a per-minute limit. The per-iPad limit uses a random ID
 *     the iPad's browser makes; clearing website data resets it, so it is a
 *     fair-use limit, and the daily total is the backstop.
 *   - Files must really be JPEG, PNG, PDF, or (for a tool that records)
 *     MP3, M4A or WAV, checked by their contents; 5 MB at most each.
 *   - The spreadsheets hold no formulas: students' text is stored as text,
 *     and links are plain links, only to files this script made.
 *   - Nothing can be read back through the web address without the teacher key.
 *   - The script can only open this sheet and files it made itself.
 *
 * Turning it off: Classroom Inbox menu (or the teacher page):
 *   - Pause / Resume: stop receiving anything for now (Settings › Inbox).
 *   - Cancel all class codes: new iPads can't join; joined iPads still send.
 *   - Disconnect every iPad: a new sending key; every iPad must join again.
 *   - For good: Deploy › Manage deployments › Archive. The web address stops
 *     working. Your sheets and PDFs stay in your Drive until you delete them.
 *
 * Adding a tool: add one entry to TOOLS below, run setup, deploy a new version.
 */

const VERSION = 7;
const TOP_FOLDER_NAME = 'Classroom Inbox';
const HOME_TAB_NAME = 'Tools';
const OLD_TAB_NAME = 'Submissions';              // PagePal's tab in this sheet, versions 1–4
const OLD_TAB_RENAME = 'PagePal (before v5)';
const MAX_FILE_BYTES = 5 * 1024 * 1024;          // a page picture is usually 0.2–0.5 MB
const MAX_BODY_CHARS = 16 * 1024 * 1024;         // whole request, as text
const MAX_PER_MINUTE = 60;                       // a class of 30 sending at once is fine
const MAX_FOREVER_CODES = 20;                    // never-expiring class codes kept at once
const MAX_JOIN_DAYS = 80;                        // about one school term
const MAX_CODE_IPADS = 500;                      // most iPads one class code can be limited to
const SETTINGS_TAB_NAME = 'Settings';
const CODES_TAB_NAME = 'Class codes';
const START_TAB_NAME = 'Start here';
const TEACHER_PAGE = 'https://evandevon.github.io/classroom_inbox/';
// Daily limits: defaults, and the most a teacher can set. Changed in the Settings tab.
const LIMITS = {
  sendsPerDay:    { label: 'Sends per day (whole inbox)', def: 400, max: 5000,
    about: 'All sends from every class together. Once reached, students are told to try again tomorrow.' },
  sendsPerDevice: { label: 'Sends per iPad per day', def: 30, max: 500,
    about: 'Stops one iPad using up the day. Fair use, not a lock: clearing website data resets it.' },
  joinsPerDay:    { label: 'Joins per day', def: 100, max: 2000,
    about: 'iPads joining with a class QR code or link.' },
};

// ── The tools ──────────────────────────────────────────
// One entry per tool. Each says where its work goes and how a submission
// becomes a row. The property names (…Prop) are where the script remembers
// the IDs of what it made; don't change them once a tool is in use.
//
//   name        shown in the Tools tab and the set-up summary
//   folder      its folder (inside Classroom Inbox); also its spreadsheet's name
//   headers     the spreadsheet's column headings
//   files       which uploads a submission may carry (each becomes a link column)
//   subFolders  folder path for a submission's files, e.g. ['3/4K', 'Fractions']
//   fileName    file name for its uploads (without .pdf / .jpg)
//   row         the row: text, numbers, or {file: 'pdf', label: 'View PDF'} for a link

const TOOLS = {
  pagepal: {
    name: 'PagePal',
    folder: 'PagePal submissions',
    where: 'PagePal submissions › Class › Worksheet',
    folderProp: 'FOLDER_ID', subsProp: 'SUBFOLDERS', sheetProp: 'PP_SHEET_ID', tabProp: 'PP_SHEET_TAB',
    headers: [
      'Received', 'Student', 'Worksheet', 'Class',
      'Time working (min)', 'Total time (min)', 'Words written',
      'Typed', 'Spoken', 'Suggestions', 'Spell corrections', 'Assistance %',
      'Times listened', 'Words listened to', 'Answer', 'Page', 'PDF', 'Notes',
    ],
    files: ['image', 'pdf'],
    subFolders: function (d, c) { return [c.classFolder, safeName_(worksheetOf_(d))]; },
    fileName: function (d, c) { return [c.label, worksheetOf_(d), c.stamp]; },
    row: function (d, c) {
      const st = c.stats;
      return [
        c.received, c.label, worksheetOf_(d), c.className,
        mins_(st.workingSecs), mins_(st.totalSecs), num_(st.wordsWritten),
        num_(st.typed), num_(st.dictated), num_(st.suggestion), num_(st.corrected), num_(st.assistanceRate),
        num_(st.listens), words_(st.wordsListened),
        text_(d.answer, 40000),
        { file: 'image', label: 'View page' }, { file: 'pdf', label: 'View PDF' },
        c.notes,
      ];
    },
  },
  'word-helper': {
    name: 'Word Helper',
    folder: 'Word Helper submissions',
    where: 'Word Helper submissions › Class',
    folderProp: 'WH_FOLDER_ID', subsProp: 'WH_SUBFOLDERS', sheetProp: 'WH_SHEET_ID', tabProp: 'WH_SHEET_TAB',
    headers: [
      'Received', 'Student', 'Class',
      'Time working (min)', 'Total time (min)', 'Words written',
      'Typed', 'Spoken', 'Suggestions', 'Spell corrections', 'Assistance %',
      'Times listened', 'Words listened to', 'Words defined', 'Writing', 'PDF', 'Notes',
    ],
    files: ['pdf'],
    subFolders: function (d, c) { return [c.classFolder]; },
    fileName: function (d, c) { return [c.label, 'Word Helper', c.stamp]; },
    row: function (d, c) {
      const st = c.stats;
      return [
        c.received, c.label, c.className,
        mins_(st.workingSecs), mins_(st.totalSecs), num_(st.wordsWritten),
        num_(st.typed), num_(st.dictated), num_(st.suggestion), num_(st.corrected), num_(st.assistanceRate),
        num_(st.listens), words_(st.wordsListened), words_(st.wordsDefined),
        text_(d.answer, 40000), { file: 'pdf', label: 'View PDF' }, c.notes,
      ];
    },
  },
};

function worksheetOf_(d) { return text_(d.worksheet, 100) || 'Worksheet'; }

function toolOf_(name) {
  return Object.prototype.hasOwnProperty.call(TOOLS, name) ? TOOLS[name] : null;
}

// ── Files ──────────────────────────────────────────────
// A submission carries files in named slots: image, pdf, audio. A tool lists
// the slots it uses in TOOLS (files: [...]); each slot only takes its own
// kind of file. A file is saved only if its contents really are that type
// (checked by its first bytes, whatever the sender claims) and it is 5 MB
// or less. No tool sends audio yet: a recording tool would list 'audio'.

const SLOTS = {
  image: 'a JPEG or PNG picture',
  pdf: 'a PDF',
  audio: 'an MP3, M4A or WAV recording',
};

const FILE_TYPES = {
  'image/jpeg': { slot: 'image', ext: '.jpg', match: function (b) { return startsWith_(b, 0, [0xFF, 0xD8, 0xFF]); } },
  'image/png': { slot: 'image', ext: '.png', match: function (b) { return startsWith_(b, 0, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]); } },
  'application/pdf': { slot: 'pdf', ext: '.pdf', match: function (b) { return startsWith_(b, 0, [0x25, 0x50, 0x44, 0x46, 0x2D]); } }, // %PDF-
  // MP3: an "ID3" tag, or straight into an MPEG audio frame (11 sync bits).
  'audio/mpeg': { slot: 'audio', ext: '.mp3', match: function (b) {
    return startsWith_(b, 0, [0x49, 0x44, 0x33]) || (b.length > 1 && (b[0] & 0xFF) === 0xFF && (b[1] & 0xE0) === 0xE0);
  } },
  // M4A (what an iPad records): "ftyp" at byte 4.
  'audio/mp4': { slot: 'audio', ext: '.m4a', match: function (b) { return startsWith_(b, 4, [0x66, 0x74, 0x79, 0x70]); } },
  // WAV: "RIFF" … "WAVE".
  'audio/wav': { slot: 'audio', ext: '.wav', match: function (b) {
    return startsWith_(b, 0, [0x52, 0x49, 0x46, 0x46]) && startsWith_(b, 8, [0x57, 0x41, 0x56, 0x45]);
  } },
};

// Other names browsers use for the same types.
const TYPE_ALIASES = {
  'image/jpg': 'image/jpeg',
  'audio/mp3': 'audio/mpeg', 'audio/mpeg3': 'audio/mpeg',
  'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4',
  'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/vnd.wave': 'audio/wav',
};

/** 'audio/mp4;codecs=mp4a.40.2' → the FILE_TYPES entry, or null. */
function fileType_(type) {
  let t = String(type || '').split(';')[0].trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(TYPE_ALIASES, t)) t = TYPE_ALIASES[t];
  return Object.prototype.hasOwnProperty.call(FILE_TYPES, t) ? { mime: t, info: FILE_TYPES[t] } : null;
}

// ── Things you run from the editor ─────────────────────

/**
 * Makes (or checks) everything: the two keys, the Classroom Inbox folder,
 * each tool's folder and spreadsheet, and the Start here, Tools, Settings and
 * Class codes tabs. Moves PagePal's old rows across once. Safe to run again.
 */
function setup() {
  const props = PropertiesService.getScriptProperties();
  forgetIfCopied_(props);
  if (!props.getProperty('KEY')) props.setProperty('KEY', newCode_(24));
  // Version 7 splits the keys. An older inbox's secret stays as the sending
  // key (joined iPads keep working); the teacher gets a new teacher key.
  if (!props.getProperty('TEACHER_KEY')) props.setProperty('TEACHER_KEY', newCode_(24));
  props.setProperty('SHEET_ID', SpreadsheetApp.getActiveSpreadsheet().getId());
  const notes = [];
  try {
    topFolderId_();
    Object.keys(TOOLS).forEach(function (tool) {
      getFolderId_(tool);
      moveIntoTop_(tool, notes);
      withLock_(function () { return toolSheet_(tool); });
    });
    moveOldRows_(notes);
    Object.keys(TOOLS).forEach(recount_);
    writeHome_();
    writeSettings_();
    withLock_(syncCodes_);
    writeStart_();
  } catch (err) {
    const api = /Sheets API/.test(err.message) ? 'Google Sheets API' : /Drive API/.test(err.message) ? 'Drive API' : '';
    if (api) {
      say_('One more switch to turn on: in the Apps Script editor (Extensions › Apps Script), click the + next to "Services" ' +
        '(left-hand side), choose "' + api + '", click Add, then run Set up again.\n' +
        '(It lets this script fill in the spreadsheets it makes; it still can\'t open your other files.)');
    } else {
      say_('Set-up stopped part-way: ' + err.message +
        '\nCheck that appsscript.json was replaced as the guide shows, then run Set up again. ' +
        'Running it again is safe: it carries on from where it stopped.');
    }
    throw err;
  }
  logStatus_(notes);
  say_('Classroom Inbox is set up.\n\nYour teacher key: ' + props.getProperty('TEACHER_KEY') +
    '\n\nNext: Extensions › Apps Script › Deploy (see the "' + START_TAB_NAME + '" tab). ' +
    'Keep the teacher key private: it runs your inbox. See it again any time with Classroom Inbox › Show status and teacher key.', true);
}

/**
 * A copied sheet brings the script's settings with it, keys included. If this
 * isn't the sheet the inbox was set up in, start fresh so the copy gets its
 * own keys and folders (the original inbox is untouched).
 */
function forgetIfCopied_(props) {
  const was = props.getProperty('SHEET_ID');
  if (was && was !== SpreadsheetApp.getActiveSpreadsheet().getId()) props.deleteAllProperties();
}

/** Show the set-up summary again (where work goes, and the teacher key). */
function showStatus() {
  logStatus_([]);
  const props = PropertiesService.getScriptProperties();
  say_('Classroom Inbox (version ' + VERSION + ')\n\n' +
    'Inbox: ' + (settings_().paused ? 'PAUSED' : 'On') + '\n' +
    'Class codes working now: ' + Object.keys(liveJoins_()).length + '\n\n' +
    'Your teacher key: ' + (props.getProperty('TEACHER_KEY') || '(run Set up first)') + '\n' +
    'Web address: ' + (webAppUrl_() || '(not deployed yet)') + '\n\n' +
    'Use both on the Classroom Inbox teacher page: ' + TEACHER_PAGE, true);
}

/**
 * Cancel every class QR code and link (including ones that never expire).
 * iPads that already joined keep sending; new iPads need a new QR code.
 */
function cancelClassCodes() {
  withLock_(function () {
    PropertiesService.getScriptProperties().deleteProperty('JOINS');
    writeCodes_({});
  });
  say_('All class QR codes and links are cancelled. iPads that already joined still send work.\n' +
    'Make a new class QR code on the Classroom Inbox teacher page when you need one.');
}

/** Turn the inbox off for now. Nothing is received until resumeInbox is run. */
function pauseInbox() {
  setPaused_(true);
  say_('The inbox is paused. Students who send work are told your inbox is turned off, and nothing is saved.\n' +
    'Resume it from the Classroom Inbox menu, the teacher page, or the Settings tab. Your web address, keys and class QR codes stay the same.');
}

/** Turn the inbox back on after pauseInbox. */
function resumeInbox() {
  setPaused_(false);
  say_('The inbox is on again.');
}

/**
 * Disconnect every iPad: a new sending key, and every class code cancelled.
 * Every iPad must join again with a new class QR code. The teacher key stays.
 */
function resetCode() {
  withLock_(resetSendingKey_);
  say_('Every iPad is disconnected: there is a new sending key, and all class codes are cancelled.\n' +
    'Make a new class QR code on the teacher page; students join again with it. Your teacher key hasn\'t changed.');
}

function resetSendingKey_() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('KEY', newCode_(24));
  props.deleteProperty('JOINS');
  writeCodes_({});
}

/** For whoever keeps the template sheet: add the Start here tab, and nothing else. */
function prepareTemplate() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('KEY')) {
    say_('This sheet is already a working inbox, so it can\'t be the template. ' +
      'Make the template in a new sheet: paste the script, add the Google Sheets API and Drive API services, then run prepareTemplate.');
    return;
  }
  writeStart_();
  say_('The template is ready. Share it (Viewer) with the teachers who need it; they use File › Make a copy. ' +
    'Don\'t run Set up in the template itself.');
}

/** Tell the teacher: a pop-up when run from the sheet's menu, and the Execution log either way. */
function say_(message, quietLog) {
  if (!quietLog) Logger.log(message);
  try {
    const ui = SpreadsheetApp.getUi();
    ui.alert('Classroom Inbox', message, ui.ButtonSet.OK);
  } catch (err) { /* run from the editor: no pop-up */ }
}

/** The Classroom Inbox menu in the sheet. */
function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('Classroom Inbox')
      .addItem('Set up or update', 'setup')
      .addItem('Show status and teacher key', 'showStatus')
      .addSeparator()
      .addItem('Pause inbox', 'pauseInbox')
      .addItem('Resume inbox', 'resumeInbox')
      .addItem('Cancel all class codes', 'cancelClassCodes')
      .addItem('Disconnect every iPad (new sending key)', 'confirmResetCode')
      .addToUi();
  } catch (err) { /* not opened in the sheet */ }
}

function confirmResetCode() {
  try {
    const ui = SpreadsheetApp.getUi();
    const answer = ui.alert('Disconnect every iPad?',
      'Every iPad will need to join again with a new class QR code. Work already received is kept.', ui.ButtonSet.YES_NO);
    if (answer !== ui.Button.YES) return;
  } catch (err) { /* from the editor: go ahead */ }
  resetCode();
}

/** The web app's address, once deployed. */
function webAppUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (err) { return ''; }
}

// ── The web app ────────────────────────────────────────

/** Visiting the address in a browser: a quick "is it working?" check. Reveals nothing. */
function doGet() {
  // app stays 'PagePal Inbox': Word Helper and older PagePal pages look for it.
  return json_({ ok: true, app: 'PagePal Inbox', name: 'Classroom Inbox', version: VERSION, tools: Object.keys(TOOLS), paused: settings_().paused });
}

function doPost(e) {
  const body = (e && e.postData && e.postData.contents) || '';
  if (body.length > MAX_BODY_CHARS) return json_({ ok: false, error: 'too-big' });
  let data;
  try { data = JSON.parse(body || '{}'); } catch (err) { return json_({ ok: false, error: 'bad-request' }); }
  if (!data || typeof data !== 'object') return json_({ ok: false, error: 'bad-request' });
  try {
    if (!withLock_(underRateLimit_)) return json_({ ok: false, error: 'busy' });
    // The teacher page works even while paused (it's how you resume).
    if (data.action === 'admin') return json_(withLock_(function () { return admin_(data); }));
    if (settings_().paused) return json_({ ok: false, error: 'paused' });
    if (data.action === 'join') return json_(withLock_(function () { return join_(data); }));
    if (data.action === 'newJoin') return json_(withLock_(function () { return newJoin_(data); }));
    return json_(submit_(data));
  } catch (err) {
    if (err && err.message === 'busy') return json_({ ok: false, error: 'busy' });
    return json_({ ok: false, error: 'server', detail: String(err && err.message || err).slice(0, 200) });
  }
}

/**
 * Run fn while holding the script lock. Only short bookkeeping happens
 * inside it; slow uploads happen outside, so a whole class can send at once.
 */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('busy');
  try { return fn(); } finally { lock.releaseLock(); }
}

// ── Joining (class QR codes) ───────────────────────────

/** The teacher key? (Never the sending key: iPads have that.) */
function isTeacher_(data) {
  return sameCode_(data && data.teacherKey, PropertiesService.getScriptProperties().getProperty('TEACHER_KEY'));
}

/**
 * The teacher page asks for a class code. days: 1–80, or 'forever' (lasts
 * until cancelled; expires is then 0). ipads: how many iPads may join with it
 * (0 or missing = no limit).
 */
function newJoin_(data) {
  if (!isTeacher_(data)) return { ok: false, error: 'wrong-code' };
  const props = PropertiesService.getScriptProperties();
  const forever = data.days === 'forever';
  const days = Math.max(1, Math.min(MAX_JOIN_DAYS, Number(data.days) || 7));
  const ipads = Math.max(0, Math.min(MAX_CODE_IPADS, Math.floor(Number(data.ipads) || 0)));
  const joins = syncCodes_();
  if (forever) {
    const kept = Object.keys(joins).filter(function (k) { return joins[k].forever; });
    if (kept.length >= MAX_FOREVER_CODES) return { ok: false, error: 'too-many-codes' };
  }
  const join = newCode_(16);
  const expires = forever ? 0 : Date.now() + days * 86400000;
  joins[join] = { id: publicId_(joins), exp: expires, forever: forever, label: text_(data.label, 80), made: Date.now(), max: ipads, used: 0 };
  props.setProperty('JOINS', JSON.stringify(joins));
  writeCodes_(joins);
  return { ok: true, join: join, expires: expires, id: joins[join].id, ipads: ipads };
}

/** An iPad scanned a class QR code: swap the join code for the sending key. */
function join_(data) {
  const props = PropertiesService.getScriptProperties();
  const joins = syncCodes_(); // picks up Cancel ticks in the Class codes tab
  const code = String(data.join || '');
  const entry = Object.prototype.hasOwnProperty.call(joins, code) ? joins[code] : null;
  if (!entry) return { ok: false, error: 'expired-join' };
  if (entry.max && (entry.used || 0) >= entry.max) return { ok: false, error: 'code-full' };
  if (!countToday_('joins', '', settings_().joinsPerDay)) { noteLimit_('joinsPerDay'); return { ok: false, error: 'limit' }; }
  entry.used = (entry.used || 0) + 1;
  props.setProperty('JOINS', JSON.stringify(joins));
  writeCodes_(joins);
  return { ok: true, key: props.getProperty('KEY'), name: entry.label };
}

/** Join codes that haven't expired (expired ones are tidied away). */
function liveJoins_() {
  const props = PropertiesService.getScriptProperties();
  let joins = {};
  try { joins = JSON.parse(props.getProperty('JOINS') || '{}'); } catch (err) { joins = {}; }
  const now = Date.now();
  Object.keys(joins).forEach(function (k) { if (!joins[k].forever && !(joins[k].exp > now)) delete joins[k]; });
  return joins;
}

/** A short, shareable name for a code (shown in the Class codes tab; it can't be used to join). */
function publicId_(joins) {
  const taken = {};
  Object.keys(joins).forEach(function (k) { taken[joins[k].id] = true; });
  let id;
  do { id = newCode_(8).slice(0, 6).toUpperCase(); } while (taken[id]);
  return id;
}

// ── The teacher page (needs the teacher key) ───────────

function admin_(data) {
  if (!isTeacher_(data)) return { ok: false, error: 'wrong-code' };
  const op = String(data.op || 'status');
  if (op === 'setPaused') setPaused_(!!data.paused);
  else if (op === 'setLimits') {
    const now = settings_(true);
    const expect = data.expect || {};
    const changed = Object.keys(LIMITS).filter(function (k) { return expect[k] !== undefined && Number(expect[k]) !== now[k]; });
    if (changed.length && !data.force) return { ok: false, error: 'changed', limits: limitsOf_(now) };
    writeLimits_(data.limits || {});
  } else if (op === 'cancelCode') {
    const joins = syncCodes_();
    Object.keys(joins).forEach(function (k) { if (joins[k].id === String(data.id || '')) delete joins[k]; });
    PropertiesService.getScriptProperties().setProperty('JOINS', JSON.stringify(joins));
    writeCodes_(joins);
  } else if (op === 'cancelAllCodes') {
    PropertiesService.getScriptProperties().deleteProperty('JOINS');
    writeCodes_({});
  } else if (op === 'resetSendingKey') {
    resetSendingKey_();
  } else if (op !== 'status') {
    return { ok: false, error: 'bad-request' };
  }
  return adminStatus_();
}

function adminStatus_() {
  const s = settings_(true);
  const joins = syncCodes_();
  const day = dayCounts_();
  const url = webAppUrl_();
  if (url) writeTeacherLink_(url);
  return {
    ok: true,
    version: VERSION,
    paused: s.paused,
    limits: limitsOf_(s),
    problems: s.problems,
    today: { sends: day.sends || 0, joins: day.joins || 0 },
    codes: Object.keys(joins).map(function (k) {
      const j = joins[k];
      return { id: j.id, label: j.label, made: j.made || 0, expires: j.exp || 0, used: j.used || 0, ipads: j.max || 0 };
    }).sort(function (a, b) { return b.made - a.made; }),
  };
}

function limitsOf_(s) {
  const out = {};
  Object.keys(LIMITS).forEach(function (k) { out[k] = s[k]; });
  return out;
}

// ── Receiving work ─────────────────────────────────────

function submit_(data) {
  if (!sameCode_(data.secret, PropertiesService.getScriptProperties().getProperty('KEY'))) {
    return { ok: false, error: 'wrong-code' };
  }
  const toolName = data.tool === undefined ? 'pagepal' : String(data.tool);
  const t = toolOf_(toolName);
  if (!t) return { ok: false, error: 'bad-request' };
  const limited = withLock_(function () { return sendLimit_(data.device); });
  if (limited) { noteLimit_(limited); return { ok: false, error: 'limit' }; }

  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const student = text_(data.student, 80) || 'Unknown';
  const className = text_(data.className, 80);
  const notes = [];
  const c = {
    label: (data.test ? 'TEST ' : '') + student,
    className: className,
    classFolder: safeName_(className) || 'My class',
    received: Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm'),
    stamp: Utilities.formatDate(now, tz, 'yyyy-MM-dd HHmm'),
    stats: data.stats && typeof data.stats === 'object' ? data.stats : {},
    notes: '',
  };

  // Uploads go in the tool's folder, e.g. PagePal submissions › 3/4K › Fractions,
  // named "Student – Worksheet – date time.pdf" so they sort by student.
  const links = {};
  const uploads = t.files.filter(function (k) { return data[k] && data[k].base64; });
  if (uploads.length) {
    const folderId = withLock_(function () { return subFolderId_(toolName, t.subFolders(data, c)); });
    const fileName = t.fileName(data, c).map(safeName_).join(' – ');
    uploads.forEach(function (k) { links[k] = saveFile_(folderId, data[k], fileName, notes, k); });
  }
  c.notes = notes.join(' ');

  const row = t.row(data, c).map(function (v) {
    return v && typeof v === 'object' ? { link: links[v.file] || '', label: v.label } : v;
  });
  addRow_(toolName, row);
  try { withLock_(function () { recordArrival_(toolName, c.received); }); } catch (err) { /* the row is safe; the count can wait */ }
  return { ok: true, warnings: notes };
}

/** Add a row to a tool's spreadsheet, making the spreadsheet again if it was deleted. */
function addRow_(tool, row) {
  let target = withLock_(function () { return toolSheet_(tool); });
  try {
    appendCells_(target, [row]);
  } catch (err) {
    if (!/Google error (404|403|400)/.test(err.message)) throw err;
    // Deleted in the last few minutes (the "it exists" check is remembered for 10).
    CacheService.getScriptCache().remove('exists-' + target.id);
    target = withLock_(function () { return toolSheet_(tool); });
    appendCells_(target, [row]);
  }
}

/**
 * file = {type: 'image/jpeg', base64: '...'} in slot 'image', 'pdf' or
 * 'audio'. Saved only if it's the slot's kind of file, its contents really
 * are that type, and it's 5 MB or less. Returns a Drive link or ''.
 */
function saveFile_(folderId, file, baseName, notes, slot) {
  if (!file || !file.base64) return '';
  const ft = fileType_(file.type);
  if (!ft || ft.info.slot !== slot) { notes.push('File refused: not ' + (SLOTS[slot] || 'an accepted file') + '.'); return ''; }
  if (String(file.base64).length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 4) { notes.push('File refused: over 5 MB.'); return ''; }
  let bytes;
  try { bytes = Utilities.base64Decode(String(file.base64)); } catch (err) { notes.push('File refused: damaged.'); return ''; }
  if (bytes.length > MAX_FILE_BYTES) { notes.push('File refused: over 5 MB.'); return ''; }
  if (!ft.info.match(bytes)) { notes.push('File refused: contents don’t match a ' + ft.info.ext + ' file.'); return ''; }
  const blob = Utilities.newBlob(bytes, ft.mime, baseName + ft.info.ext);
  return driveUpload_(blob, folderId);
}

function startsWith_(bytes, at, sig) {
  if (bytes.length < at + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if ((bytes[at + i] & 0xFF) !== sig[i]) return false;
  return true;
}

// ── Google Drive and Sheets, limited to files this script creates ───
// (Apps Script's built-in DriveApp and SpreadsheetApp.openById ask for your
//  whole Drive or every spreadsheet, so the Drive and Sheets APIs are used
//  directly with the narrower "drive.file" permission.)

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';

function driveCall_(method, url, payload, contentType) {
  const options = {
    method: method,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  };
  if (payload !== undefined) { options.payload = payload; options.contentType = contentType; }
  const res = UrlFetchApp.fetch(url, options);
  const code = res.getResponseCode();
  if (code >= 300) throw new Error('Google error ' + code + ': ' + res.getContentText().slice(0, 300));
  const text = res.getContentText();
  return text ? JSON.parse(text) : {};
}

function createFile_(name, mimeType, parentId) {
  const meta = { name: name, mimeType: mimeType };
  if (parentId) meta.parents = [parentId];
  return driveCall_('post', DRIVE + '?fields=id', JSON.stringify(meta), 'application/json').id;
}

/** Is this file or folder still there (and not in the bin)? */
function fileExists_(id) {
  const cache = CacheService.getScriptCache();
  if (cache.get('exists-' + id)) return true; // checked in the last 10 minutes
  try {
    const f = driveCall_('get', DRIVE + '/' + encodeURIComponent(id) + '?fields=id,trashed');
    if (f.trashed) return false;
    cache.put('exists-' + id, '1', 600);
    return true;
  } catch (err) {
    return false;
  }
}

/** The Classroom Inbox folder, made if it's missing or was deleted. */
function topFolderId_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('TOP_FOLDER_ID');
  if (id && fileExists_(id)) return id;
  const created = createFile_(TOP_FOLDER_NAME, FOLDER_MIME);
  props.setProperty('TOP_FOLDER_ID', created);
  return created;
}

/** A tool's folder, made inside Classroom Inbox if it's missing or was deleted. */
function getFolderId_(tool) {
  const t = TOOLS[tool];
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(t.folderProp);
  if (id && fileExists_(id)) return id;
  const created = createFile_(t.folder, FOLDER_MIME, topFolderId_());
  props.setProperty(t.folderProp, created);
  props.deleteProperty(t.subsProp);
  setMoved_(tool, created); // made in the right place already
  return created;
}

function movedMap_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('MOVED') || '{}'); } catch (err) { return {}; }
}

function setMoved_(tool, folderId) {
  const moved = movedMap_();
  moved[tool] = folderId;
  PropertiesService.getScriptProperties().setProperty('MOVED', JSON.stringify(moved));
}

/**
 * Folders made by earlier versions sit at the top of My Drive: move each
 * into Classroom Inbox, once. After that, the teacher may move them anywhere.
 */
function moveIntoTop_(tool, notes) {
  const t = TOOLS[tool];
  const folderId = PropertiesService.getScriptProperties().getProperty(t.folderProp);
  if (!folderId || movedMap_()[tool] === folderId) return;
  const top = topFolderId_();
  try {
    const f = driveCall_('get', DRIVE + '/' + encodeURIComponent(folderId) + '?fields=parents');
    const parents = f.parents || [];
    if (parents.indexOf(top) < 0) {
      let url = DRIVE + '/' + encodeURIComponent(folderId) + '?fields=id,parents&addParents=' + encodeURIComponent(top);
      if (parents.length) url += '&removeParents=' + encodeURIComponent(parents.join(','));
      driveCall_('patch', url, '{}', 'application/json');
    }
    setMoved_(tool, folderId);
  } catch (err) {
    if (!/Google error (403|404)/.test(err.message)) throw err; // a hiccup: try again next run
    notes.push('Couldn’t move the "' + t.folder + '" folder into ' + TOP_FOLDER_NAME +
      ' (perhaps you put it in a folder of your own). Drag it there yourself if you want it there: ' +
      folderLink_(folderId));
    setMoved_(tool, folderId); // don't keep trying; the teacher decides where it lives
  }
}

/**
 * Nested sub-folders, e.g. ['3/4K', 'Fractions page 12'], each made once and
 * remembered by its path. Names that differ only in capitals share a folder.
 */
function subFolderId_(tool, names) {
  const props = PropertiesService.getScriptProperties();
  const subsProp = TOOLS[tool].subsProp;
  let map = {};
  try { map = JSON.parse(props.getProperty(subsProp) || '{}'); } catch (err) { map = {}; }
  let parent = getFolderId_(tool), path = '', changed = false;
  names.forEach(function (name) {
    path += '/' + name.toLowerCase();
    if (!(map[path] && fileExists_(map[path]))) { map[path] = createFile_(name, FOLDER_MIME, parent); changed = true; }
    parent = map[path];
  });
  if (changed) props.setProperty(subsProp, JSON.stringify(map));
  return parent;
}

/**
 * A tool's spreadsheet: {id, tab}. Made by this script inside the tool's
 * folder (so "drive.file" covers it), and made again if deleted. Each step is
 * saved as soon as it's done, so a set-up that stops part-way carries on.
 */
function toolSheet_(tool) {
  const t = TOOLS[tool];
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty(t.sheetProp);
  if (id && fileExists_(id)) {
    const ready = props.getProperty(t.tabProp);
    if (ready !== null) return { id: id, tab: Number(ready) };
    // made on an earlier run that stopped part-way: finish preparing it below
  } else {
    id = createFile_(t.folder, SHEET_MIME, getFolderId_(tool));
    props.setProperty(t.sheetProp, id);
    props.deleteProperty(t.tabProp);
    setCount_(tool, 0, '');
  }
  const info = driveCall_('get', SHEETS + '/' + encodeURIComponent(id) + '?fields=sheets.properties.sheetId');
  const tab = info.sheets[0].properties.sheetId;
  driveCall_('post', SHEETS + '/' + encodeURIComponent(id) + ':batchUpdate', JSON.stringify({ requests: [
    { updateSheetProperties: { properties: { sheetId: tab, title: 'Submissions', gridProperties: { frozenRowCount: 1 } },
      fields: 'title,gridProperties.frozenRowCount' } },
  ] }), 'application/json');
  appendCells_({ id: id, tab: tab }, [t.headers], true);
  props.setProperty(t.tabProp, String(tab)); // marks it ready
  try { writeHomeRow_(tool); } catch (err) { /* setup writes the Tools tab anyway */ }
  return { id: id, tab: tab };
}

/**
 * Add rows to a sheet through the Sheets API. Text goes in as plain text
 * (stringValue: never a formula, whatever it starts with); {link, label}
 * becomes a plain link, only to Drive files this script made.
 */
function appendCells_(target, rows, bold) {
  const cellOf = function (v) {
    if (v && typeof v === 'object') {
      if (!isOwnLink_(v.link)) return {};
      return { userEnteredValue: { stringValue: String(v.label) }, textFormatRuns: [{ startIndex: 0, format: { link: { uri: v.link } } }] };
    }
    if (typeof v === 'number' && isFinite(v)) return { userEnteredValue: { numberValue: v } };
    if (v === '' || v === null || v === undefined) return {};
    const c = { userEnteredValue: { stringValue: csvSafe_(String(v)) } };
    if (bold) c.userEnteredFormat = { textFormat: { bold: true } };
    return c;
  };
  for (let i = 0; i < rows.length; i += 500) {
    const body = { requests: [{ appendCells: {
      sheetId: target.tab,
      rows: rows.slice(i, i + 500).map(function (r) { return { values: r.map(cellOf) }; }),
      fields: '*',
    } }] };
    driveCall_('post', SHEETS + '/' + encodeURIComponent(target.id) + ':batchUpdate', JSON.stringify(body), 'application/json');
  }
}

/**
 * Text that starts like a formula (= + - @, or a tab or return) gets an
 * invisible word joiner in front. In Sheets it's plain text either way; this
 * keeps it text if the sheet is downloaded as CSV and opened in Excel.
 * Teachers' own formulas are untouched: this only applies to what the
 * script writes.
 */
function csvSafe_(s) {
  return /^[=+\-@\t\r]/.test(s) ? '\u2060' + s : s;
}

/** Links in the spreadsheets may only point to Drive files. */
function isOwnLink_(url) {
  return /^https:\/\/drive\.google\.com\/[\w\/?=&.-]+$/.test(url || '') ||
    /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+$/.test(url || '');
}

function folderLink_(id) { return 'https://drive.google.com/drive/folders/' + id; }
function sheetLink_(id) { return 'https://docs.google.com/spreadsheets/d/' + id; }

/** A name that's safe and tidy as a Drive file or folder name. */
function safeName_(s) {
  return String(s || '').replace(/[\/\\:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100);
}

function driveUpload_(blob, folderId) {
  const boundary = 'inbox' + newCode_(12);
  const meta = JSON.stringify({ name: blob.getName(), parents: [folderId] });
  const head = Utilities.newBlob('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
    '\r\n--' + boundary + '\r\nContent-Type: ' + blob.getContentType() + '\r\n\r\n').getBytes();
  const tail = Utilities.newBlob('\r\n--' + boundary + '--').getBytes();
  const body = head.concat(blob.getBytes(), tail);
  const file = driveCall_('post',
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink',
    body, 'multipart/related; boundary=' + boundary);
  return file.webViewLink || ('https://drive.google.com/file/d/' + file.id + '/view');
}

// ── Moving PagePal's old rows (one time) ───────────────
// Versions 1–4 put PagePal work in a "Submissions" tab of this sheet (and
// Word Helper test rows, Worksheet = "Word Helper", sometimes landed there
// too). Copy them into the tools' own spreadsheets, then rename the tab.
// Progress is saved after every step, so a set-up that stops part-way
// carries on without copying anything twice.

function moveOldRows_(notes) {
  const props = PropertiesService.getScriptProperties();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const old = ss.getSheetByName(OLD_TAB_NAME);
  if (!old) return;
  const tabId = String(old.getSheetId());
  let done = {};
  try { done = JSON.parse(props.getProperty('OLD_ROWS') || '{}'); } catch (err) { done = {}; }
  const state = done[tabId] || { pagepal: 0, 'word-helper': 0, renamed: false };
  if (state.renamed) return;

  const lastRow = old.getLastRow();
  if (lastRow < 2) return; // no rows to move: leave it alone (checked again next time)
  {
    const width = Math.max(old.getLastColumn(), 1);
    const head = old.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
    const range = old.getRange(2, 1, lastRow - 1, width);
    const values = range.getValues();
    const rich = range.getRichTextValues();
    const col = function (name) { return head.indexOf(name); };
    const tz = Session.getScriptTimeZone();
    const get = function (r, name) {
      const i = col(name);
      if (i < 0) return '';
      const v = values[r][i];
      if (v instanceof Date || (v && typeof v.getTime === 'function' && typeof v.getFullYear === 'function')) {
        return Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm');
      }
      return v === null || v === undefined ? '' : v;
    };
    const link = function (r, name, label) {
      const i = col(name);
      if (i < 0 || !rich[r][i]) return '';
      const url = rich[r][i].getLinkUrl();
      return url ? { link: url, label: label } : '';
    };
    const byTool = { pagepal: [], 'word-helper': [] };
    for (let r = 0; r < values.length; r++) {
      if (values[r].every(function (v) { return v === '' || v === null; })) continue;
      const fromWordHelper = String(get(r, 'Worksheet')).trim() === 'Word Helper';
      if (fromWordHelper) {
        byTool['word-helper'].push(TOOLS['word-helper'].headers.map(function (h) {
          if (h === 'Writing') return get(r, 'Answer');
          if (h === 'PDF') return link(r, 'PDF', 'View PDF');
          return get(r, h);
        }));
      } else {
        byTool.pagepal.push(TOOLS.pagepal.headers.map(function (h) {
          if (h === 'Page') return link(r, 'Page', 'View page');
          if (h === 'PDF') return link(r, 'PDF', 'View PDF');
          return get(r, h);
        }));
      }
    }
    ['pagepal', 'word-helper'].forEach(function (tool) {
      const rows = byTool[tool];
      while (state[tool] < rows.length) {
        const chunk = rows.slice(state[tool], state[tool] + 500);
        appendCells_(withLock_(function () { return toolSheet_(tool); }), chunk);
        state[tool] += chunk.length;
        done[tabId] = state;
        props.setProperty('OLD_ROWS', JSON.stringify(done)); // saved after every chunk
      }
      if (rows.length) notes.push('Moved ' + rows.length + ' earlier ' + TOOLS[tool].name + ' row' +
        (rows.length === 1 ? '' : 's') + ' into its spreadsheet.');
    });
  }

  let name = OLD_TAB_RENAME, n = 2;
  while (ss.getSheetByName(name)) name = OLD_TAB_RENAME + ' ' + n++;
  old.setName(name);
  state.renamed = true;
  done[tabId] = state;
  props.setProperty('OLD_ROWS', JSON.stringify(done));
  notes.push('The old "' + OLD_TAB_NAME + '" tab is now called "' + name + '". It has not been deleted.');
}

// ── The Tools tab (home page) ──────────────────────────

const HOME_HEADERS = ['Tool', 'Spreadsheet', 'Folder', 'Rows received', 'Last received'];

function homeTab_(create) {
  const props = PropertiesService.getScriptProperties();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const id = props.getProperty('HOME_TAB');
  if (id !== null) {
    const sheets = ss.getSheets();
    for (let i = 0; i < sheets.length; i++) if (String(sheets[i].getSheetId()) === id) return sheets[i];
  }
  if (!create) return null;
  let sheet = ss.getSheetByName(HOME_TAB_NAME);
  if (!sheet) sheet = ss.insertSheet(HOME_TAB_NAME, 0);
  props.setProperty('HOME_TAB', String(sheet.getSheetId()));
  return sheet;
}

/** Rewrite the whole Tools tab (set-up only). */
function writeHome_() {
  const sheet = homeTab_(true);
  sheet.clear();
  sheet.getRange(1, 1, 1, HOME_HEADERS.length).setValues([HOME_HEADERS]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  Object.keys(TOOLS).forEach(writeHomeRow_);
  const note = Object.keys(TOOLS).length + 3;
  sheet.getRange(note, 1).setValue('Each tool keeps its own spreadsheet and folder inside the ' + TOP_FOLDER_NAME +
    ' folder. You can rename that folder or move it anywhere in your Drive.');
}

function homeRow_(tool) { return Object.keys(TOOLS).indexOf(tool) + 2; }

/** One tool's line in the Tools tab: name, links, count, last arrival. */
function writeHomeRow_(tool) {
  const sheet = homeTab_(false);
  if (!sheet) return;
  const t = TOOLS[tool];
  const props = PropertiesService.getScriptProperties();
  const r = homeRow_(tool);
  const count = counts_()[tool] || { n: 0, last: '' };
  sheet.getRange(r, 1).setValue(t.name);
  setLink_(sheet.getRange(r, 2), props.getProperty(t.sheetProp) && sheetLink_(props.getProperty(t.sheetProp)), t.folder);
  setLink_(sheet.getRange(r, 3), props.getProperty(t.folderProp) && folderLink_(props.getProperty(t.folderProp)), t.where);
  sheet.getRange(r, 4, 1, 2).setValues([[count.n, count.last]]);
}

function counts_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('COUNTS') || '{}'); } catch (err) { return {}; }
}

function setCount_(tool, n, last) {
  const all = counts_();
  all[tool] = { n: n, last: last };
  PropertiesService.getScriptProperties().setProperty('COUNTS', JSON.stringify(all));
}

/** After each submission: two cells in the Tools tab. Cheap, and never stops a send. */
function recordArrival_(tool, when) {
  const c = counts_()[tool] || { n: 0, last: '' };
  setCount_(tool, c.n + 1, when);
  const sheet = homeTab_(false);
  if (sheet) sheet.getRange(homeRow_(tool), 4, 1, 2).setValues([[c.n + 1, when]]);
}

/** Set-up: count the rows already in a tool's spreadsheet. */
function recount_(tool) {
  const target = withLock_(function () { return toolSheet_(tool); });
  const info = driveCall_('get', SHEETS + '/' + encodeURIComponent(target.id) + '?fields=sheets.properties(sheetId,title)');
  const tab = (info.sheets || []).filter(function (s) { return s.properties.sheetId === target.tab; })[0];
  if (!tab) return;
  const range = "'" + tab.properties.title.replace(/'/g, "''") + "'!A2:A";
  const got = driveCall_('get', SHEETS + '/' + encodeURIComponent(target.id) + '/values/' + encodeURIComponent(range));
  const rows = (got.values || []).filter(function (r) { return r && r[0] !== undefined && r[0] !== ''; });
  setCount_(tool, rows.length, rows.length ? String(rows[rows.length - 1][0]) : '');
}

// ── The set-up summary ─────────────────────────────────

function logStatus_(notes) {
  const props = PropertiesService.getScriptProperties();
  const lines = ['Classroom Inbox (version ' + VERSION + ') is set up.', ''];
  const top = props.getProperty('TOP_FOLDER_ID');
  if (top) lines.push('Everything is in the "' + TOP_FOLDER_NAME + '" folder: ' + folderLink_(top), '');
  const counts = counts_();
  Object.keys(TOOLS).forEach(function (tool) {
    const t = TOOLS[tool];
    const n = (counts[tool] || {}).n || 0;
    lines.push(t.name + ' (' + n + ' row' + (n === 1 ? '' : 's') + ' so far)');
    if (props.getProperty(t.sheetProp)) lines.push('  Spreadsheet: ' + sheetLink_(props.getProperty(t.sheetProp)));
    if (props.getProperty(t.folderProp)) lines.push('  Files: ' + t.where + '  ' + folderLink_(props.getProperty(t.folderProp)));
  });
  lines.push('', 'This sheet’s "' + HOME_TAB_NAME + '" tab has the same links, with counts.');
  const live = liveJoins_();
  const forever = Object.keys(live).filter(function (k) { return live[k].forever; }).length;
  lines.push('Class QR codes working now: ' + Object.keys(live).length +
    (forever ? ' (' + forever + ' never expire; cancel them in the "' + CODES_TAB_NAME + '" tab)' : ''));
  if (settings_().paused) lines.push('The inbox is PAUSED: nothing is being received. Resume it from the Classroom Inbox menu or the Settings tab.');
  if (notes.length) {
    lines.push('', 'Also:');
    notes.forEach(function (n) { lines.push('  - ' + n); });
  }
  lines.push('',
    'Your teacher key is: ' + props.getProperty('TEACHER_KEY'),
    'Use it on the Classroom Inbox teacher page (' + TEACHER_PAGE + ') to make class QR codes and run the inbox. Keep it private.',
    '(iPads get a separate sending key when they join. It can only send work.)',
    '',
    'Next: deploy. First time: Deploy › New deployment › Web app (Execute as: Me, Who has access: Anyone).',
    'Updating: Deploy › Manage deployments › pencil › Version: New version › Deploy.');
  Logger.log(lines.join('\n'));
}

// ── The Settings tab ───────────────────────────────────
// Setting | Value | About | Last reached. The script reads it (at most once a
// minute, cached), so a teacher can change it any time. A blank or silly
// value falls back to the default, with a note beside it.

const SETTINGS_ROWS = ['inbox', 'sendsPerDay', 'sendsPerDevice', 'joinsPerDay'];

function settingsTab_(create) {
  return tabById_('SETTINGS_TAB', SETTINGS_TAB_NAME, create);
}

function tabById_(prop, name, create, index) {
  const props = PropertiesService.getScriptProperties();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const id = props.getProperty(prop);
  if (id !== null) {
    const sheets = ss.getSheets();
    for (let i = 0; i < sheets.length; i++) if (String(sheets[i].getSheetId()) === id) return sheets[i];
  }
  if (!create) return null;
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = index === undefined ? ss.insertSheet(name) : ss.insertSheet(name, index);
  props.setProperty(prop, String(sheet.getSheetId()));
  return sheet;
}

/** Set-up: lay out the Settings tab, keeping any values already there. */
function writeSettings_() {
  const had = settings_(true);
  const props = PropertiesService.getScriptProperties();
  const oldPaused = props.getProperty('PAUSED') === '1'; // version 6 kept it here
  props.deleteProperty('PAUSED');
  const sheet = settingsTab_(true);
  sheet.clear();
  sheet.getRange(1, 1, 1, 4).setValues([['Setting', 'Value', 'About', 'Last reached']]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  sheet.getRange(2, 1, 1, 3).setValues([['Inbox', had.paused || oldPaused ? 'Paused' : 'On',
    'On: receiving work. Paused: nothing is received or joined, and students are told your inbox is turned off.']]);
  sheet.getRange(2, 2).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['On', 'Paused'], true).build());
  Object.keys(LIMITS).forEach(function (k, i) {
    const L = LIMITS[k];
    sheet.getRange(3 + i, 1, 1, 3).setValues([[L.label, had[k], L.about + ' Default ' + L.def + '.']]);
  });
  sheet.getRange(8, 1).setValue('Changes take effect within about a minute. The Classroom Inbox teacher page shows and changes the same values.');
  writeTeacherLink_(webAppUrl_());
  forgetSettings_();
}

/** Row 9: a link to the teacher page, with this inbox's address filled in. */
function writeTeacherLink_(url) {
  const sheet = settingsTab_(false);
  if (!sheet) return;
  sheet.getRange(9, 1).setValue('Teacher page');
  const link = TEACHER_PAGE + (url ? '?inbox=' + encodeURIComponent(url) : '');
  sheet.getRange(9, 2).setRichTextValue(SpreadsheetApp.newRichTextValue().setText('Open the Classroom Inbox teacher page').setLinkUrl(link).build());
}

/**
 * The current settings: {paused, sendsPerDay, sendsPerDevice, joinsPerDay, problems}.
 * Cached for a minute (fresh = read the tab now).
 */
function settings_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) {
    const hit = cache.get('settings');
    if (hit) { try { return JSON.parse(hit); } catch (err) { /* read again */ } }
  }
  const out = { paused: PropertiesService.getScriptProperties().getProperty('PAUSED') === '1', problems: [] };
  Object.keys(LIMITS).forEach(function (k) { out[k] = LIMITS[k].def; });
  const sheet = settingsTab_(false);
  if (sheet) {
    const vals = sheet.getRange(2, 2, 4, 1).getValues().map(function (r) { return r[0]; });
    out.paused = String(vals[0]).trim().toLowerCase() === 'paused';
    const notes = [['']];
    Object.keys(LIMITS).forEach(function (k, i) {
      const raw = vals[i + 1];
      const n = Number(raw);
      if (raw !== '' && raw !== null && isFinite(n) && n >= 0 && Math.floor(n) === n && n <= LIMITS[k].max) out[k] = n;
      else out.problems.push(LIMITS[k].label + ': "' + raw + '" isn\'t a whole number from 0 to ' + LIMITS[k].max + ', so ' + LIMITS[k].def + ' is used.');
    });
    // Note a bad value beside its cell (column E), clear the note when fixed.
    Object.keys(LIMITS).forEach(function (k, i) {
      const raw = vals[i + 1];
      const bad = out[k] === LIMITS[k].def && String(raw) !== String(LIMITS[k].def);
      sheet.getRange(3 + i, 5).setValue(bad ? 'Not a whole number from 0 to ' + LIMITS[k].max + ': using ' + LIMITS[k].def : '');
    });
  }
  cache.put('settings', JSON.stringify(out), 60);
  return out;
}

function forgetSettings_() { CacheService.getScriptCache().remove('settings'); }

function setPaused_(paused) {
  const sheet = settingsTab_(false);
  if (sheet) sheet.getRange(2, 2).setValue(paused ? 'Paused' : 'On');
  else if (paused) PropertiesService.getScriptProperties().setProperty('PAUSED', '1');
  else PropertiesService.getScriptProperties().deleteProperty('PAUSED');
  forgetSettings_();
}

function writeLimits_(limits) {
  const sheet = settingsTab_(true);
  if (sheet.getRange(1, 1).getValue() !== 'Setting') writeSettings_();
  Object.keys(LIMITS).forEach(function (k, i) {
    if (limits[k] === undefined) return;
    const n = Math.floor(Number(limits[k]));
    if (isFinite(n) && n >= 0 && n <= LIMITS[k].max) sheet.getRange(3 + i, 2).setValue(n);
  });
  forgetSettings_();
}

/** A limit was reached: note when, beside it in the Settings tab. */
function noteLimit_(which) {
  try {
    const sheet = settingsTab_(false);
    if (!sheet) return;
    const row = 3 + Object.keys(LIMITS).indexOf(which);
    sheet.getRange(row, 4).setValue(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'));
  } catch (err) { /* never stop a reply over a note */ }
}

// ── The Class codes tab ────────────────────────────────
// One row per class code that still works. The script rewrites it whenever
// codes change; the teacher only ticks Cancel.

const CODES_HEADERS = ['Code', 'Class', 'Made', 'Expires', 'iPads joined', 'iPad limit', 'Cancel'];

function codesTab_(create) {
  return tabById_('CODES_TAB', CODES_TAB_NAME, create);
}

/** Read Cancel ticks from the tab, drop those codes (and expired ones), and return what's left. */
function syncCodes_() {
  const props = PropertiesService.getScriptProperties();
  const joins = liveJoins_();
  let changed = false;
  Object.keys(joins).forEach(function (k) { if (!joins[k].id) { joins[k].id = publicId_(joins); changed = true; } });
  const sheet = codesTab_(false);
  if (sheet && sheet.getLastRow() > 1) {
    const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, CODES_HEADERS.length).getValues();
    const cancel = {};
    rows.forEach(function (r) { if (r[6] === true || String(r[6]).toLowerCase() === 'true') cancel[String(r[0])] = true; });
    Object.keys(joins).forEach(function (k) { if (cancel[joins[k].id]) { delete joins[k]; changed = true; } });
  }
  const stored = props.getProperty('JOINS') || '{}';
  if (changed || JSON.stringify(joins) !== stored) {
    props.setProperty('JOINS', JSON.stringify(joins));
    changed = true;
  }
  if (changed || (sheet && sheet.getLastRow() - 1 !== Object.keys(joins).length)) writeCodes_(joins);
  return joins;
}

function writeCodes_(joins) {
  const sheet = codesTab_(true);
  const tz = Session.getScriptTimeZone();
  const when = function (ms) { return ms ? Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd HH:mm') : ''; };
  sheet.clear();
  sheet.getRange(1, 1, 1, CODES_HEADERS.length).setValues([CODES_HEADERS]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  const list = Object.keys(joins).map(function (k) { return joins[k]; })
    .sort(function (a, b) { return (b.made || 0) - (a.made || 0); });
  if (list.length) {
    sheet.getRange(2, 1, list.length, CODES_HEADERS.length).setValues(list.map(function (j) {
      return [j.id, csvSafe_(String(j.label || '')), when(j.made), j.forever || !j.exp ? 'Never (until cancelled)' : when(j.exp),
        j.used || 0, j.max ? j.max : 'No limit', false];
    }));
    sheet.getRange(2, 7, list.length, 1).insertCheckboxes();
  }
  sheet.getRange(list.length + 3, 1).setValue(list.length
    ? 'Tick Cancel to stop a code: no more iPads can join with it (within a minute). iPads that already joined keep sending.'
    : 'No class codes are working. Make one on the Classroom Inbox teacher page.');
}

// ── The Start here tab ─────────────────────────────────

function writeStart_() {
  const sheet = tabById_('START_TAB', START_TAB_NAME, true, 0);
  const props = PropertiesService.getScriptProperties();
  const ready = !!props.getProperty('KEY');
  const url = webAppUrl_();
  const lines = [
    ['Classroom Inbox: receives students\' work from PagePal and Word Helper, into your own Google Drive.'],
    [''],
    ['Setting up (once)'],
    ['1. ' + (ready ? 'Done: set up.' : 'Menu: Classroom Inbox › Set up or update. Allow access when Google asks (Advanced › Go to… if it warns you: it\'s your own copy).')],
    ['2. ' + (url ? 'Done: deployed.' : 'Extensions › Apps Script › Deploy › New deployment › type: Web app. Execute as: Me. Who has access: Anyone. Deploy, then copy the web app URL (ends in /exec).')],
    ['3. Classroom Inbox › Show status and teacher key. Keep the teacher key private.'],
    ['4. Open ' + TEACHER_PAGE + ', paste the web app URL and teacher key, and make a class QR code.'],
    [''],
    ['Every day'],
    ['Tools tab: links to each tool\'s spreadsheet and folder. Settings tab: pause the inbox, change daily limits. Class codes tab: see and cancel class QR codes.'],
    [''],
    ['Updating the script later: paste the new script into Apps Script, run Set up or update, then Deploy › Manage deployments › pencil › Version: New version › Deploy. Nothing else changes.'],
  ];
  sheet.clear();
  sheet.getRange(1, 1, lines.length, 1).setValues(lines);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheets()[0].getSheetId() !== sheet.getSheetId()) { ss.setActiveSheet(sheet); ss.moveActiveSheet(1); }
  [1, 3, 9].forEach(function (r) { sheet.getRange(r, 1).setFontWeight('bold'); });
}

// ── Helpers ────────────────────────────────────────────

/** Every request: at most MAX_PER_MINUTE a minute, whatever it is. */
function underRateLimit_() {
  const cache = CacheService.getScriptCache();
  const minuteKey = 'm' + Math.floor(Date.now() / 60000);
  const perMinute = Number(cache.get(minuteKey) || 0) + 1;
  cache.put(minuteKey, String(perMinute), 120);
  return perMinute <= MAX_PER_MINUTE;
}

/** Today's counts: { key: date, sends, joins, devices: {id: n} }. Cleared each day. */
function dayCounts_() {
  const dayKey = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd');
  let day = null;
  try { day = JSON.parse(PropertiesService.getScriptProperties().getProperty('DAYCOUNTS') || 'null'); } catch (err) { day = null; }
  if (!day || day.key !== dayKey) day = { key: dayKey, sends: 0, joins: 0, devices: {} };
  return day;
}

function saveDayCounts_(day) {
  PropertiesService.getScriptProperties().setProperty('DAYCOUNTS', JSON.stringify(day));
}

/** Count one more join (if under the limit). */
function countToday_(what, unused, limit) {
  const day = dayCounts_();
  if ((day[what] || 0) >= limit) return false;
  day[what] = (day[what] || 0) + 1;
  saveDayCounts_(day);
  return true;
}

/**
 * Count one more send, or say which limit stops it ('sendsPerDay' or
 * 'sendsPerDevice'). device is the random ID the iPad's browser made; it is
 * kept only as a count for today, never written to a spreadsheet. Older
 * tools send no ID, so only the daily total applies to them.
 */
function sendLimit_(device) {
  const s = settings_();
  const day = dayCounts_();
  const id = typeof device === 'string' && /^[\w-]{8,64}$/.test(device) ? device : '';
  if ((day.sends || 0) >= s.sendsPerDay) return 'sendsPerDay';
  if (id && (day.devices[id] || 0) >= s.sendsPerDevice) return 'sendsPerDevice';
  day.sends = (day.sends || 0) + 1;
  if (id) day.devices[id] = (day.devices[id] || 0) + 1;
  saveDayCounts_(day);
  return '';
}

function newCode_(length) {
  let s = '';
  while (s.length < length) s += Utilities.getUuid().replace(/-/g, '');
  return s.slice(0, length);
}

/** Compare codes without leaking how much matched through timing. */
function sameCode_(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function text_(value, max) {
  return value === undefined || value === null ? '' : String(value).slice(0, max).trim();
}

function words_(list) {
  return text_((Array.isArray(list) ? list : []).join(', '), 2000);
}

function num_(n) {
  return typeof n === 'number' && isFinite(n) ? n : '';
}

function mins_(secs) {
  return typeof secs === 'number' && isFinite(secs) ? Math.round(secs / 6) / 10 : '';
}

/** A plain clickable link (no formula), only to Drive files this script made. */
function setLink_(range, url, label) {
  if (!isOwnLink_(url)) { range.setValue(''); return; }
  range.setRichTextValue(SpreadsheetApp.newRichTextValue().setText(label).setLinkUrl(url).build());
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
