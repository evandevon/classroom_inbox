/**
 * Classroom Inbox (version 8, update 7)
 * Receives work that students send from PagePal, Word Helper, File drop and
 * other Classroom Inbox tools, into your own Google Drive:
 *
 *   Classroom Inbox/
 *     PagePal submissions/        ← classes with no group: a spreadsheet,
 *       Class/Worksheet/…pdf        and PDFs by class, then worksheet
 *     Word Helper submissions/
 *     File drops/                 ← File drop: any allowed file, by class
 *       Class/2026-12-03/…          then date
 *     2027/                       ← a group (from the Classes tab): its own
 *       PagePal submissions/        spreadsheets and folders, kept apart
 *       Word Helper submissions/
 *
 * Everything is run from this Google Sheet. There is no other way in: the web
 * address only lets iPads join and send work.
 *   Start here   what everything is, and how to set up
 *   Classes      the classes students send to, each with an optional group
 *   Class codes  QR codes and links that let iPads join. Type a row, then
 *                Classroom Inbox › Make class codes. Tick Cancel to stop one.
 *   Settings     Inbox On/Paused, daily limits, and the web app address
 *   Tools        each group's spreadsheets and folders, with counts
 *
 * Set-up: Classroom Inbox › Set up or update, then Deploy as a web app
 * (Execute as: Me, Who has access: Anyone). By hand: paste this file into
 * Extensions › Apps Script and replace appsscript.json first.
 * Updating: paste the new file, run Set up or update, then Deploy › Manage
 * deployments › pencil › Version: New version › Deploy.
 *
 * Security, in brief:
 *   - Only your Google account (and anyone you share this sheet with as an
 *     editor) can run the inbox. There is no teacher password to leak.
 *   - iPads get a SENDING KEY when they join with a class code. It lets them
 *     send work and see the list of class names, nothing else. It is never in
 *     a QR code. Disconnect every iPad makes a new one.
 *   - Class codes can expire, be limited to a number of iPads, and be
 *     cancelled at once.
 *   - Limits: sends per day (whole inbox), sends per iPad per day (a random
 *     ID the iPad's browser makes: fair use, not a lock), joins per day, and
 *     per-minute limits.
 *   - Files must really be JPEG, PNG, PDF, or (for a tool that records) MP3,
 *     M4A or WAV, checked by their contents; 5 MB at most each.
 *   - File drop takes only the kinds of file listed in DROP_TYPES (no
 *     programs, scripts, web pages or macros; zips only if they hold nothing
 *     but pictures), each checked by its contents (a .cutz or .smz may hold
 *     only Cutout Animator's or Frame by Frame's own parts), up to the size set for its kind in the Settings tab (never
 *     more than MAX_DROP_MB). Zip-based files (Word, Scratch…) are refused if
 *     anything inside them is a program, script or macro.
 *   - The spreadsheets hold no formulas: students' text is stored as text,
 *     and links only point to files this script made, or the Classroom Inbox
 *     website's QR and join pages.
 *   - The script can only open this sheet and the files it made itself.
 *
 * Adding a tool: add one entry to TOOLS below, run setup, deploy a new version.
 */

const VERSION = 8;
const UPDATE = 7; // small fixes within a version; shown by Show status
const TOP_FOLDER_NAME = 'Classroom Inbox';
const OLD_TAB_NAME = 'Submissions';              // PagePal's tab in this sheet, versions 1–4
const OLD_TAB_RENAME = 'PagePal (before v5)';
const MAX_FILE_BYTES = 5 * 1024 * 1024;          // a page picture is usually 0.2–0.5 MB
// File drop's ceiling for one file, whatever the Settings tab says. Google
// takes about 50 MB in one request, and a file grows by a third on the way
// (base64), so 25 MB leaves room. Lower it if big files fail on your inbox.
const MAX_DROP_MB = 25;
const MAX_BODY_CHARS = Math.ceil(MAX_DROP_MB * 1024 * 1024 / 3) * 4 + 64 * 1024; // whole request, as text
const MAX_PER_MINUTE = 60;                       // joins and sends: a class of 30 sending at once is fine
const MAX_LISTS_PER_MINUTE = 240;                // iPads checking their class list (cheap)
const MAX_FOREVER_CODES = 20;                    // never-expiring class codes kept at once
const MAX_CODES = 30;                            // working class codes at once (they're kept in one script property)
const MAX_CODE_IPADS = 500;                      // most iPads one class code can be limited to
const MAX_CLASSES = 200;
const TEACHER_PAGE = 'https://evandevon.github.io/classroom_inbox/';
const JOIN_PAGE = TEACHER_PAGE + 'join/';
const QR_PAGE = TEACHER_PAGE + 'qr/';

const START_TAB_NAME = 'Start here';
const CLASSES_TAB_NAME = 'Classes';
const CODES_TAB_NAME = 'Class codes';
const SETTINGS_TAB_NAME = 'Settings';
const HOME_TAB_NAME = 'Tools';
// Every tab (but Start here): a title and instructions in rows 1–6,
// column headings in row 7, then the rows themselves.
const HEAD_ROW = 7;
const FIRST_ROW = 8;
const INTRO_COLOUR = '#e8f0fe';
const SCRIPT_COLOUR = '#f1f3f4';                 // columns the script fills in

const NO_GROUP = '(no group)';
const ALL_CLASSES = 'All classes';
const GROUP_PREFIX = 'Group: ';
// "Joins for" choices: label and days (0 = until cancelled).
const JOIN_LENGTHS = [['1 day', 1], ['1 week', 7], ['2 weeks', 14], ['4 weeks', 28], ['1 term (10 weeks)', 70], ['Forever', 0]];
const MAX_JOIN_DAYS = 80;

// Daily limits: defaults, and the most a teacher can set. Changed in the Settings tab.
const LIMITS = {
  sendsPerDay:    { label: 'Sends per day (whole inbox)', def: 400, max: 5000,
    about: 'All sends from every class together. Once reached, students are told to try again tomorrow.' },
  sendsPerDevice: { label: 'Sends per iPad per day', def: 30, max: 500,
    about: 'Stops one iPad using up the day. Fair use, not a lock: clearing the iPad’s website data resets it.' },
  joinsPerDay:    { label: 'Joins per day', def: 100, max: 2000,
    about: 'iPads joining with a class code.' },
};

// File drop: the biggest file of each kind, in MB (0 = don't accept that
// kind). Changed in the Settings tab; never more than MAX_DROP_MB.
const DROP_KINDS = {
  picture:  { label: 'File drop: pictures (MB)', def: 10,
    about: 'Photos and pictures. The File drop app turns every photo into a JPEG (and shrinks it if needed) before sending. GIFs (often animations) are sent as they are.' },
  document: { label: 'File drop: documents (MB)', def: 10,
    about: 'PDF, Word, Excel, PowerPoint, Pages, Keynote, Numbers, RTF, text and CSV. No files with macros.' },
  audio:    { label: 'File drop: audio (MB)', def: 10,
    about: 'MP3, M4A and WAV recordings.' },
  video:    { label: 'File drop: videos (MB)', def: MAX_DROP_MB,
    about: 'MP4, MOV and WebM. Videos over this are shrunk on the iPad first, if the iPad can.' },
  project:  { label: 'File drop: projects (MB)', def: 10,
    about: 'Scratch, ScratchJr, mBlock, Cutout Animator (.cutz), Frame by Frame (.smz), Procreate, LEGO SPIKE, Minecraft Education worlds, micro:bit (.hex), 3D and AR models (.stl, .3mf, .obj, .usdz), and zips of pictures only (image sequences).' },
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
  // Any allowed file: File drops › Class › Date. Its own path through
  // dropSubmit_ (it doesn't use slots or subFolders). Update 5 and 6 had no
  // classes and kept their spreadsheet in FD_SHEET_ID; update 7 starts a new
  // one (FD2_…) with a Class column, and renames the old one (oldDropSheet_).
  'file-drop': {
    name: 'File drop',
    folder: 'File drops',
    where: 'File drops › Class › Date',
    folderProp: 'FD_FOLDER_ID', subsProp: 'FD_SUBFOLDERS', sheetProp: 'FD2_SHEET_ID', tabProp: 'FD2_SHEET_TAB',
    headers: ['Received', 'Student', 'Class', 'File name', 'Kind', 'Size (MB)', 'File', 'Notes'],
    files: [],
  },
};

/** The tools a group has: all of them for the main folders, only class-based ones for a group. */
function toolsFor_(gk) {
  return Object.keys(TOOLS).filter(function (tool) { return !gk || !TOOLS[tool].noClass; });
}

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

// ── The Classroom Inbox menu ───────────────────────────

function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('Classroom Inbox')
      .addItem('Make class codes', 'makeClassCodes')
      .addItem('Show status', 'showStatus')
      .addSeparator()
      .addItem('Pause inbox', 'pauseInbox')
      .addItem('Resume inbox', 'resumeInbox')
      .addItem('Cancel all class codes', 'confirmCancelCodes')
      .addItem('Disconnect every iPad', 'confirmResetCode')
      .addSeparator()
      .addItem('Set up or update', 'setup')
      .addToUi();
  } catch (err) { /* not opened in the sheet */ }
}

/**
 * Editing the Classes tab: keep the "Joins to" list in the Class codes tab up
 * to date. (A simple trigger: it only reads and writes this sheet.)
 */
function onEdit(e) {
  try {
    const sheet = e && e.range && e.range.getSheet();
    if (!sheet || sheet.getName() !== CLASSES_TAB_NAME) return;
    const codes = e.source.getSheetByName(CODES_TAB_NAME);
    if (!codes) return;
    const last = sheet.getLastRow();
    const vals = last >= FIRST_ROW ? sheet.getRange(FIRST_ROW, 1, last - FIRST_ROW + 1, 2).getValues() : [];
    setTargetList_(codes, targetsFor_(parseClassRows_(vals)));
  } catch (err) { /* never get in the teacher's way */ }
}

/**
 * Makes (or checks) everything: the sending key, the Classroom Inbox folder,
 * each group's folders and spreadsheets, and every tab. Safe to run again.
 */
function setup() {
  const props = PropertiesService.getScriptProperties();
  forgetIfCopied_(props);
  props.setProperty('SHEET_ID', SpreadsheetApp.getActiveSpreadsheet().getId());
  const notes = [];
  let seed = [];
  if (Number(props.getProperty('SCHEMA') || 0) < 8) {
    // Version 8 joins iPads differently: older keys and codes stop working.
    if (props.getProperty('KEY')) {
      const old = liveJoins_();
      seed = Object.keys(old).map(function (k) { return old[k].label; });
      notes.push('Version 8 changes how iPads join. Every iPad needs to join again with a new class code; older QR codes and links no longer work.');
    }
    props.setProperty('KEY', newCode_(24));
    props.deleteProperty('TEACHER_KEY');
    props.deleteProperty('JOINS');
  }
  if (!props.getProperty('KEY')) props.setProperty('KEY', newCode_(24));
  try {
    topFolderId_();
    Object.keys(TOOLS).forEach(function (tool) {
      toolFolderId_('', tool, '');
      moveIntoTop_(tool, notes);
      withLock_(function () { return toolSheet_('', tool, ''); });
    });
    moveOldRows_(notes);
    withLock_(oldDropSheet_);
    writeClassesTab_(seed);
    const list = withLock_(syncClasses_);
    forgetClasses_();
    groupsOf_(list).forEach(function (g) {
      if (!g.gk) return;
      toolsFor_(g.gk).forEach(function (tool) { withLock_(function () { return toolSheet_(g.gk, tool, g.name); }); });
    });
    writeCodesTab_();
    writeSettings_();
    if (forgetTestUrl_()) notes.push('The web app address in the Settings tab was the wrong one (Google’s test address), so it has been cleared. Paste the Web app URL from Deploy › Manage deployments there, then make new class codes: codes made before now don’t work.');
    withLock_(syncCodes_);
    setTargetList_(codesTab_(false), targetsFor_(list));
    groupsWithFiles_().forEach(function (g) { toolsFor_(g.gk).forEach(function (tool) { recount_(g.gk, tool, g.name); }); });
    writeHome_();
    writeStart_();
    orderTabs_();
    props.setProperty('SCHEMA', String(VERSION));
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
  const url = inboxUrl_();
  say_('Classroom Inbox is set up.\n\n' +
    (notes.length ? notes.join('\n') + '\n\n' : '') +
    (url ? 'Next: add your classes in the Classes tab, then make a class code in the Class codes tab.'
      : 'Next: deploy it (Extensions › Apps Script › Deploy › New deployment › Web app; Execute as: Me; Who has access: Anyone), ' +
        'then copy its Web app URL into the Settings tab (Web app address). The Start here tab has every step.'), true);
}

/**
 * A copied sheet brings the script's settings with it, keys included. If this
 * isn't the sheet the inbox was set up in, start fresh so the copy gets its
 * own key and folders (the original inbox is untouched).
 */
function forgetIfCopied_(props) {
  const was = props.getProperty('SHEET_ID');
  if (was && was !== SpreadsheetApp.getActiveSpreadsheet().getId()) props.deleteAllProperties();
}

/** Fill in the rows typed in the Class codes tab that don't have a code yet. */
function makeClassCodes() {
  const url = inboxUrl_();
  if (!url) {
    say_('Class codes need your inbox’s web address first. In Extensions › Apps Script, choose Deploy › Manage deployments (or New deployment the first time: ' +
      'Web app, Execute as: Me, Who has access: Anyone), copy the Web app URL (it ends in /exec), and paste it into the Settings tab beside “Web app address”.');
    return;
  }
  let made = 0, problems = 0;
  withLock_(function () {
    const list = syncClasses_();
    forgetClasses_();
    const joins = syncCodes_();
    const sheet = codesTab_(true);
    setTargetList_(sheet, targetsFor_(list));
    const last = sheet.getLastRow();
    if (last < FIRST_ROW) return;
    const rows = sheet.getRange(FIRST_ROW, 1, last - FIRST_ROW + 1, CODE_COLS.cancel).getValues();
    let forever = Object.keys(joins).filter(function (k) { return joins[k].forever; }).length;
    const tz = Session.getScriptTimeZone();
    rows.forEach(function (r, i) {
      const row = FIRST_ROW + i;
      if (String(r[CODE_COLS.code - 1]).trim() || !String(r[CODE_COLS.to - 1]).trim()) return;
      const status = function (text) { sheet.getRange(row, CODE_COLS.status).setValue(text); problems++; };
      const target = parseTarget_(r[CODE_COLS.to - 1], list);
      if (!target) return status('Not made: there’s no class or group called “' + text_(r[CODE_COLS.to - 1], 80) + '”. Pick from the list, or add it to the Classes tab first.');
      const length = parseLength_(r[CODE_COLS.length - 1]);
      if (!length) return status('Not made: choose how long it works for from the list in “Joins for”.');
      const max = parseIpads_(r[CODE_COLS.ipads - 1]);
      if (max === null) return status('Not made: “iPad limit” should be a number from 1 to ' + MAX_CODE_IPADS + ', or blank for no limit.');
      if (Object.keys(joins).length >= MAX_CODES) return status('Not made: you already have ' + MAX_CODES + ' working codes. Cancel some you no longer need first.');
      if (!length.days && forever >= MAX_FOREVER_CODES) return status('Not made: you already have ' + MAX_FOREVER_CODES + ' codes that never expire. Cancel some first.');
      const join = newCode_(16);
      const entry = { id: publicId_(joins), scope: target.scope, label: target.label, made: Date.now(),
        exp: length.days ? Date.now() + length.days * 86400000 : 0, forever: !length.days, max: max, used: 0 };
      joins[join] = entry;
      if (entry.forever) forever++;
      const link = joinLink_(url, entry.label, join, entry.exp);
      const when = function (ms) { return ms ? Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd HH:mm') : ''; };
      sheet.getRange(row, 1, 1, CODE_COLS.cancel).setValues([[
        csvSafe_(target.label), length.label, max || 'No limit', 'Working', entry.id, '', '',
        when(entry.made), entry.forever ? 'Never (until cancelled)' : when(entry.exp), 0, false]]);
      setLink_(sheet.getRange(row, CODE_COLS.qr), QR_PAGE + '#' + link, 'Show QR code');
      setLink_(sheet.getRange(row, CODE_COLS.link), link, link);
      sheet.getRange(row, CODE_COLS.cancel).insertCheckboxes();
      made++;
    });
    PropertiesService.getScriptProperties().setProperty('JOINS', JSON.stringify(joins));
  });
  if (!made && !problems) {
    say_('Nothing to make. In the Class codes tab, type a new row: what it joins to, how long it works for, and an iPad limit (or leave it blank). Then choose Classroom Inbox › Make class codes again.');
  } else {
    say_((made ? 'Made ' + made + ' class code' + (made === 1 ? '' : 's') + '. Click “Show QR code” in a row to print it, or copy its class link. ' +
      'Students scan it with the iPad Camera.' : '') +
      (problems ? (made ? '\n\n' : '') + problems + ' row' + (problems === 1 ? '' : 's') + ' couldn’t be made: see the Status column.' : ''));
  }
}

/** The status, as a pop-up: where work goes, what's working. */
function showStatus() {
  logStatus_([]);
  const list = withLock_(syncClasses_);
  const joins = withLock_(syncCodes_);
  const groups = groupsOf_(list).filter(function (g) { return g.gk; }).map(function (g) { return g.name; });
  say_('Classroom Inbox (version ' + VERSION + ', update ' + UPDATE + ')\n\n' +
    'Inbox: ' + (settings_(true).paused ? 'PAUSED (nothing is being received)' : 'On') + '\n' +
    'Web app address: ' + (inboxUrl_() || 'not deployed yet (see the Start here tab)') + '\n' +
    'Classes: ' + list.length + (groups.length ? ' (groups: ' + groups.join(', ') + ')' : '') + '\n' +
    'Class codes working now: ' + Object.keys(joins).length + '\n\n' +
    'Where work goes: the Tools tab.', true);
}

function pauseInbox() {
  setPaused_(true);
  say_('The inbox is paused. Students who send work are told your inbox is turned off, nothing is saved, and no iPad can join.\n' +
    'Resume it from this menu, or set Inbox to On in the Settings tab.');
}

function resumeInbox() {
  setPaused_(false);
  say_('The inbox is on again.');
}

function confirmCancelCodes() {
  if (!confirm_('Cancel all class codes?', 'No more iPads can join with any of them. iPads that already joined keep sending.')) return;
  cancelClassCodes();
}

/** Every class code stops working. iPads that already joined keep sending. */
function cancelClassCodes() {
  withLock_(function () {
    PropertiesService.getScriptProperties().deleteProperty('JOINS');
    syncCodes_();
  });
  say_('All class codes are cancelled. iPads that already joined still send work.\n' +
    'To let more iPads join, type a new row in the Class codes tab and choose Classroom Inbox › Make class codes.');
}

function confirmResetCode() {
  if (!confirm_('Disconnect every iPad?',
    'Every iPad will need to join again with a new class code, and every class code is cancelled. Work already received is kept.')) return;
  resetCode();
}

/** A new sending key, and every class code cancelled: every iPad must join again. */
function resetCode() {
  withLock_(resetSendingKey_);
  say_('Every iPad is disconnected, and all class codes are cancelled.\n' +
    'Make new class codes (Class codes tab, then Classroom Inbox › Make class codes); students join again with them.');
}

function resetSendingKey_() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('KEY', newCode_(24));
  props.deleteProperty('JOINS');
  syncCodes_();
}

/** For whoever keeps the template sheet: add the Start here tab, and nothing else. */
function prepareTemplate() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('KEY')) {
    say_('This sheet is already a working inbox, so it can\'t be the template. ' +
      'Make the template in a new sheet: paste the script and appsscript.json, then run prepareTemplate.');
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

/** Ask Yes or No (from the menu). From the editor there's no one to ask: go ahead. */
function confirm_(title, message) {
  try {
    const ui = SpreadsheetApp.getUi();
    return ui.alert(title, message, ui.ButtonSet.YES_NO) === ui.Button.YES;
  } catch (err) {
    return true;
  }
}

/** The web app's address, once deployed. */
function webAppUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (err) { return ''; }
}

const EXEC_URL = /^https:\/\/script\.google\.com\/[\w\/.-]+\/exec$/;

/**
 * For a school (Google Workspace) account, Google gives the address as
 * …/a/macros/<school domain>/s/<id>/exec (or …/a/<school domain>/macros/s/<id>/exec),
 * which only lets people signed in to
 * that school through: an iPad gets a sign-in page instead of the inbox. The
 * same deployment at …/macros/s/<id>/exec lets anyone through, as the
 * deployment's "Who has access: Anyone" intends.
 */
function plainUrl_(url) {
  return String(url || '')
    .replace(/^https:\/\/script\.google\.com\/a\/macros\/[^\/]+\/s\//, 'https://script.google.com/macros/s/')
    .replace(/^https:\/\/script\.google\.com\/a\/[^\/]+\/macros\/s\//, 'https://script.google.com/macros/s/');
}

/**
 * The address class codes send iPads to: the web app URL the teacher pasted
 * into the Settings tab, from Deploy › Manage deployments. (The script can't
 * work it out: from the sheet, Google gives the address of the test
 * deployment, which only works for the teacher.)
 */
function inboxUrl_() {
  const sheet = settingsTab_(false);
  const typed = sheet ? String(sheet.getRange(SETTINGS_URL_ROW, 2).getValue() || '').trim() : '';
  const url = plainUrl_(typed);
  if (!EXEC_URL.test(url)) return '';
  if (url !== typed) sheet.getRange(SETTINGS_URL_ROW, 2).setValue(url); // show the address codes really use
  return url;
}

/**
 * Updates 1–3 filled the Settings address in from Google, which gave the test
 * deployment's address. Clear it (once) if that's what is there.
 */
function forgetTestUrl_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('URL_CHECKED')) return false;
  props.setProperty('URL_CHECKED', '1');
  const sheet = settingsTab_(false);
  if (!sheet) return false;
  const typed = plainUrl_(String(sheet.getRange(SETTINGS_URL_ROW, 2).getValue() || '').trim());
  const test = plainUrl_(webAppUrl_());
  if (!typed || typed !== test) return false;
  sheet.getRange(SETTINGS_URL_ROW, 2).setValue('');
  return true;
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
    const listing = data.action === 'classes';
    if (!withLock_(function () { return underRateLimit_(listing ? 'l' : 'm', listing ? MAX_LISTS_PER_MINUTE : MAX_PER_MINUTE); })) {
      return json_({ ok: false, error: 'busy' });
    }
    if (settings_().paused) return json_({ ok: false, error: 'paused' });
    if (listing) return json_(classesFor_(data));
    if (data.action === 'join') return json_(withLock_(function () { return join_(data); }));
    if (data.action === 'drop-info') return json_(dropInfo_(data));
    if (data.action === 'submit' || data.action === undefined) return json_(submit_(data));
    return json_({ ok: false, error: 'bad-request' });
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

function isSender_(data) {
  return sameCode_(data && data.secret, PropertiesService.getScriptProperties().getProperty('KEY'));
}

// ── Joining ────────────────────────────────────────────

/**
 * An iPad scanned a class code: swap the join code for the sending key, and
 * say which classes it can send to. The iPad asks for that list again later
 * ({action: 'classes'}), so it follows changes to the Classes tab.
 */
function join_(data) {
  const props = PropertiesService.getScriptProperties();
  const joins = syncCodes_(); // picks up Cancel ticks and deleted rows
  const code = String(data.join || '');
  const entry = Object.prototype.hasOwnProperty.call(joins, code) ? joins[code] : null;
  if (!entry) return { ok: false, error: 'expired-join' };
  if (entry.max && (entry.used || 0) >= entry.max) return { ok: false, error: 'code-full' };
  if (!countToday_('joins', '', settings_().joinsPerDay)) { noteLimit_('joinsPerDay'); return { ok: false, error: 'limit' }; }
  entry.used = (entry.used || 0) + 1;
  props.setProperty('JOINS', JSON.stringify(joins));
  syncCodes_(); // the iPads joined count
  const list = classes_();
  return { ok: true, key: props.getProperty('KEY'), scope: entry.scope, label: scopeLabel_(entry.scope, list, entry.label),
    classes: pickClasses_(entry.scope, list) };
}

/** An iPad that joined asks for its classes now. Needs the sending key. */
function classesFor_(data) {
  if (!isSender_(data)) return { ok: false, error: 'wrong-code' };
  const list = withLock_(classes_);
  const scope = String(data.scope || '');
  if (!/^(all|group:.*|class:c[0-9a-f]{8})$/.test(scope)) return { ok: false, error: 'bad-request' };
  return { ok: true, scope: scope, label: scopeLabel_(scope, list, ''), classes: pickClasses_(scope, list) };
}

/** Join codes that haven't expired. */
function liveJoins_() {
  let joins = {};
  try { joins = JSON.parse(PropertiesService.getScriptProperties().getProperty('JOINS') || '{}'); } catch (err) { joins = {}; }
  const now = Date.now();
  Object.keys(joins).forEach(function (k) { if (!joins[k].forever && !(joins[k].exp > now)) delete joins[k]; });
  return joins;
}

/** A short name for a code (shown in the Class codes tab; it can't be used to join). */
function publicId_(joins) {
  const taken = {};
  Object.keys(joins).forEach(function (k) { taken[joins[k].id] = true; });
  let id;
  do { id = newCode_(8).slice(0, 6).toUpperCase(); } while (taken[id]);
  return id;
}

/** The class link in a QR code: the join page with {n, u, j, x} in base64url. */
function joinLink_(url, label, join, exp) {
  const json = JSON.stringify({ n: label, u: url, j: join, x: exp });
  return JOIN_PAGE + '?teacher=' + Utilities.base64EncodeWebSafe(json, Utilities.Charset.UTF_8).replace(/=+$/, '');
}

// ── Classes and groups ─────────────────────────────────
// The Classes tab lists the classes students send to: Class | Group | Class
// ID | Notes. The script gives each class an ID (kept when the class is
// renamed) and iPads send it with their work; the group decides which
// spreadsheets and folders the work goes to. Groups are just names: a class
// with no group uses the main folders.

const CLASS_HEADERS = ['Class', 'Group (optional)', 'Class ID (filled in by the script)', 'Notes (filled in by the script)'];

function classesTab_(create) {
  return tabById_('CLASSES_TAB', CLASSES_TAB_NAME, create, 1);
}

/** How a group name is matched: capitals and extra spaces don't matter. */
function groupKey_(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Rows (Class, Group) → [{name, group, gk}], skipping blank names. No IDs: for onEdit and lists. */
function parseClassRows_(values) {
  const out = [];
  values.forEach(function (r) {
    const name = text_(r[0], 80);
    if (!name) return;
    const group = text_(r[1], 60).replace(/\s+/g, ' ');
    out.push({ name: name, group: group, gk: groupKey_(group) });
  });
  return out.slice(0, MAX_CLASSES);
}

/**
 * Read the Classes tab: [{id, name, group, gk}]. Gives new rows an ID, and
 * notes problems beside them. Call while holding the lock.
 */
function syncClasses_() {
  const sheet = classesTab_(false);
  if (!sheet) return [];
  const last = sheet.getLastRow();
  if (last < FIRST_ROW) return [];
  const n = last - FIRST_ROW + 1;
  const rows = sheet.getRange(FIRST_ROW, 1, n, CLASS_HEADERS.length).getValues();
  const seenId = {}, seenName = {}, out = [], ids = [], notes = [];
  let idsChanged = false, notesChanged = false;
  rows.forEach(function (r) {
    const name = text_(r[0], 80);
    const had = String(r[2] || '').trim();
    let id = had, note = '';
    if (!name) {
      note = had ? 'No class name, so iPads don’t see this row. Type a name, or delete the row.' : '';
    } else if (out.length >= MAX_CLASSES) {
      note = 'Too many classes (the most is ' + MAX_CLASSES + '), so iPads don’t see this one.';
    } else {
      if (!/^c[0-9a-f]{8}$/.test(id) || seenId[id]) id = 'c' + newCode_(8).toLowerCase();
      seenId[id] = true;
      const group = text_(r[1], 60).replace(/\s+/g, ' ');
      const gk = groupKey_(group);
      const nameKey = gk + '\n' + name.toLowerCase();
      if (seenName[nameKey]) note = 'Another class in this group has the same name, so students can’t tell them apart. Rename one.';
      seenName[nameKey] = true;
      out.push({ id: id, name: name, group: group, gk: gk });
    }
    if (id !== had) idsChanged = true;
    if (note !== String(r[3] || '')) notesChanged = true;
    ids.push([id]);
    notes.push([note]);
  });
  if (idsChanged) sheet.getRange(FIRST_ROW, 3, n, 1).setValues(ids);
  if (notesChanged) sheet.getRange(FIRST_ROW, 4, n, 1).setValues(notes);
  keepTargetList_(out);
  return out;
}

/** Keep the "Joins to" drop-down in line with the classes (in case onEdit didn't run, e.g. a paste from another app). */
function keepTargetList_(list) {
  const props = PropertiesService.getScriptProperties();
  const targets = targetsFor_(list);
  const sig = JSON.stringify(targets);
  if (props.getProperty('TARGETS') === sig) return;
  const tab = codesTab_(false);
  if (!tab) return;
  setTargetList_(tab, targets);
  props.setProperty('TARGETS', sig);
}

/** The classes, read at most once a minute. Call while holding the lock. */
function classes_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('classes');
  if (hit) { try { return JSON.parse(hit); } catch (err) { /* read again */ } }
  const list = syncClasses_();
  cache.put('classes', JSON.stringify(list), 60);
  return list;
}

function forgetClasses_() { CacheService.getScriptCache().remove('classes'); }

/** [{gk, name}]: no group first, then each group in the order it first appears. */
function groupsOf_(list) {
  const seen = { '': true };
  const out = [{ gk: '', name: '' }];
  list.forEach(function (c) { if (!seen[c.gk]) { seen[c.gk] = true; out.push({ gk: c.gk, name: c.group }); } });
  return out;
}

/** Groups that have (or had) folders, with those in the Classes tab: for the Tools tab. */
function groupsWithFiles_() {
  const out = groupsOf_(classesTab_(false) ? syncClassesQuiet_() : []);
  const seen = {};
  out.forEach(function (g) { seen[g.gk] = true; });
  const known = registry_();
  Object.keys(known).forEach(function (gk) { if (!seen[gk]) { seen[gk] = true; out.push({ gk: gk, name: known[gk] }); } });
  return out;
}

function syncClassesQuiet_() {
  try { return classes_(); } catch (err) { return []; }
}

/** A class's name as students see it: with its group added if another class has the same name. */
function shownNames_(picked) {
  const count = {};
  picked.forEach(function (c) { const k = c.name.toLowerCase(); count[k] = (count[k] || 0) + 1; });
  return picked.map(function (c) {
    return count[c.name.toLowerCase()] > 1 ? c.name + ' (' + (c.group || NO_GROUP) + ')' : c.name;
  });
}

/** The classes a code (or an iPad that joined with it) can send to: [{id, name}]. */
function pickClasses_(scope, list) {
  scope = String(scope || '');
  let picked = [];
  if (scope === 'all') picked = list;
  else if (scope.indexOf('group:') === 0) picked = list.filter(function (c) { return c.gk === scope.slice(6); });
  else if (scope.indexOf('class:') === 0) picked = list.filter(function (c) { return c.id === scope.slice(6); });
  const names = shownNames_(picked);
  return picked.map(function (c, i) { return { id: c.id, name: names[i] }; });
}

/** "All classes", "Group: 2027" or the class's name now. */
function scopeLabel_(scope, list, fallback) {
  scope = String(scope || '');
  if (scope === 'all') return ALL_CLASSES;
  if (scope.indexOf('group:') === 0) {
    const g = list.filter(function (c) { return c.gk === scope.slice(6); })[0];
    return g ? GROUP_PREFIX + (g.group || NO_GROUP) : (fallback || GROUP_PREFIX + scope.slice(6));
  }
  const c = list.filter(function (x) { return 'class:' + x.id === scope; })[0];
  return c ? c.name : (fallback || 'Class');
}

/** The "Joins to" choices: All classes, each group, each class. */
function targetsFor_(list) {
  const out = [ALL_CLASSES];
  groupsOf_(list).forEach(function (g) { if (g.gk) out.push(GROUP_PREFIX + g.name); });
  if (list.some(function (c) { return !c.gk; }) && out.length > 1) out.push(GROUP_PREFIX + NO_GROUP);
  return out.concat(shownNames_(list));
}

/** What a "Joins to" cell means: {scope, label}, or null. */
function parseTarget_(text, list) {
  const want = String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!want) return null;
  if (want === ALL_CLASSES.toLowerCase()) return { scope: 'all', label: ALL_CLASSES };
  const groupPart = want.indexOf(GROUP_PREFIX.toLowerCase()) === 0 ? want.slice(GROUP_PREFIX.length).trim() : null;
  if (groupPart !== null) {
    const gk = groupPart === NO_GROUP ? '' : groupKey_(groupPart);
    const g = groupsOf_(list).filter(function (x) { return x.gk === gk; })[0];
    if (g && list.some(function (c) { return c.gk === gk; })) return { scope: 'group:' + gk, label: GROUP_PREFIX + (g.name || NO_GROUP) };
    return null;
  }
  const names = shownNames_(list);
  for (let i = 0; i < list.length; i++) {
    if (names[i].toLowerCase() === want) return { scope: 'class:' + list[i].id, label: names[i] };
  }
  const plain = list.filter(function (c) { return c.name.toLowerCase() === want; });
  if (plain.length === 1) return { scope: 'class:' + plain[0].id, label: plain[0].name };
  // A group typed without "Group: "
  const g = groupsOf_(list).filter(function (x) { return x.gk && x.gk === groupKey_(want); })[0];
  if (g) return { scope: 'group:' + g.gk, label: GROUP_PREFIX + g.name };
  return null;
}

/** Set-up: lay out the Classes tab, keeping the classes already in it. */
function writeClassesTab_(seed) {
  const isNew = !classesTab_(false);
  const sheet = classesTab_(true);
  writeIntro_(sheet, 'Classes: who students can send work to', [
    'One row per class. Type the class name as students know it, e.g. “3/4B Mr Bonser”. Group is optional.',
    'Groups keep work apart: each group gets its own spreadsheets and folder, e.g. a year (“2027”) or a colleague’s classes. Classes with no group use the main ones.',
    'Changes reach the iPads within a minute: a new row appears in their class list, and a deleted row disappears. Renaming a class keeps its work together.',
    'Moving a class to another group sends its new work to that group’s spreadsheets. Work already received stays where it is.',
    'The script fills in Class ID and Notes. Don’t change or copy a Class ID.',
  ], CLASS_HEADERS.length);
  header_(sheet, CLASS_HEADERS, [3, 4]);
  if (isNew && seed && seed.length) {
    const seen = {};
    const rows = [];
    seed.forEach(function (name) {
      const n = text_(name, 80);
      if (n && !seen[n.toLowerCase()]) { seen[n.toLowerCase()] = true; rows.push([csvSafe_(n), '', '', '']); }
    });
    if (rows.length) sheet.getRange(FIRST_ROW, 1, rows.length, 4).setValues(rows);
  }
  sheet.setColumnWidth(1, 220);
  sheet.setColumnWidth(2, 160);
  sheet.setColumnWidth(3, 200);
  sheet.setColumnWidth(4, 360);
}

// ── Where each group's work goes ───────────────────────
// No group: the tool folders and spreadsheets straight inside Classroom Inbox
// (as in version 7, so nothing moves). A group: a folder of its own inside
// Classroom Inbox, with the same tool folders and spreadsheets inside it.

/** Groups that have been given folders: {gk: name}. */
function registry_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('GROUPS') || '{}'); } catch (err) { return {}; }
}

function groupFolderId_(gk, name) {
  if (!gk) return topFolderId_();
  const props = PropertiesService.getScriptProperties();
  const prop = 'GF:' + gk;
  const id = props.getProperty(prop);
  if (id && fileExists_(id)) return id;
  const created = createFile_(safeName_(name) || 'Group', FOLDER_MIME, topFolderId_());
  props.setProperty(prop, created);
  const known = registry_();
  known[gk] = name || gk;
  props.setProperty('GROUPS', JSON.stringify(known));
  return created;
}

/** {folder, sheet, tab} for a group's tool. No group: the version 7 properties. */
function toolState_(gk, tool) {
  const props = PropertiesService.getScriptProperties();
  if (!gk) {
    const t = TOOLS[tool];
    const tab = props.getProperty(t.tabProp);
    return { folder: props.getProperty(t.folderProp), sheet: props.getProperty(t.sheetProp), tab: tab === null ? null : Number(tab) };
  }
  try { return JSON.parse(props.getProperty('GT:' + gk + ':' + tool) || '{}'); } catch (err) { return {}; }
}

function setToolState_(gk, tool, s) {
  const props = PropertiesService.getScriptProperties();
  if (!gk) {
    const t = TOOLS[tool];
    const put = function (k, v) { if (v === null || v === undefined) props.deleteProperty(k); else props.setProperty(k, String(v)); };
    put(t.folderProp, s.folder); put(t.sheetProp, s.sheet); put(t.tabProp, s.tab);
    return;
  }
  props.setProperty('GT:' + gk + ':' + tool, JSON.stringify({ folder: s.folder || null, sheet: s.sheet || null, tab: s.tab === undefined ? null : s.tab }));
}

function subsProp_(gk, tool) { return gk ? 'GS:' + gk + ':' + tool : TOOLS[tool].subsProp; }

/** A group's folder for a tool, made if it's missing or was deleted. */
function toolFolderId_(gk, tool, groupName) {
  const s = toolState_(gk, tool);
  if (s.folder && fileExists_(s.folder)) return s.folder;
  s.folder = createFile_(TOOLS[tool].folder, FOLDER_MIME, groupFolderId_(gk, groupName));
  setToolState_(gk, tool, s);
  PropertiesService.getScriptProperties().deleteProperty(subsProp_(gk, tool));
  if (!gk) setMoved_(tool, s.folder); // made in the right place already
  return s.folder;
}

/**
 * Nested sub-folders, e.g. ['3/4K', 'Fractions page 12'], each made once and
 * remembered by its path. Names that differ only in capitals share a folder.
 */
function subFolderId_(gk, tool, groupName, names) {
  const props = PropertiesService.getScriptProperties();
  const prop = subsProp_(gk, tool);
  let map = {};
  try { map = JSON.parse(props.getProperty(prop) || '{}'); } catch (err) { map = {}; }
  let parent = toolFolderId_(gk, tool, groupName), path = '', changed = false;
  names.forEach(function (name) {
    path += '/' + name.toLowerCase();
    if (!(map[path] && fileExists_(map[path]))) { map[path] = createFile_(name, FOLDER_MIME, parent); changed = true; }
    parent = map[path];
  });
  if (changed) props.setProperty(prop, JSON.stringify(map));
  return parent;
}

/**
 * A group's spreadsheet for a tool: {id, tab}. Made by this script inside the
 * tool's folder (so "drive.file" covers it), and made again if deleted. Each
 * step is saved as soon as it's done, so a set-up that stops part-way carries on.
 */
function toolSheet_(gk, tool, groupName) {
  const t = TOOLS[tool];
  const s = toolState_(gk, tool);
  if (s.sheet && fileExists_(s.sheet)) {
    if (s.tab !== null && s.tab !== undefined) return { id: s.sheet, tab: Number(s.tab) };
    // made on an earlier run that stopped part-way: finish preparing it below
  } else {
    const folder = toolFolderId_(gk, tool, groupName);
    s.folder = toolState_(gk, tool).folder || folder;
    s.sheet = createFile_(gk ? t.folder + ' – ' + (groupName || gk) : t.folder, SHEET_MIME, folder);
    s.tab = null;
    setToolState_(gk, tool, s);
    setCount_(gk, tool, 0, '');
  }
  const id = s.sheet;
  const info = api_(function () { return Sheets.Spreadsheets.get(id, { fields: 'sheets.properties.sheetId' }); });
  const tab = info.sheets[0].properties.sheetId;
  api_(function () {
    return Sheets.Spreadsheets.batchUpdate({ requests: [
      { updateSheetProperties: { properties: { sheetId: tab, title: 'Submissions', gridProperties: { frozenRowCount: 1 } },
        fields: 'title,gridProperties.frozenRowCount' } },
    ] }, id);
  });
  appendCells_({ id: id, tab: tab }, [t.headers], true);
  s.tab = tab;
  setToolState_(gk, tool, s); // marks it ready
  return { id: id, tab: tab };
}

// ── Receiving work ─────────────────────────────────────

function submit_(data) {
  if (!isSender_(data)) return { ok: false, error: 'wrong-code' };
  const toolName = data.tool === undefined ? 'pagepal' : String(data.tool);
  const t = toolOf_(toolName);
  if (!t) return { ok: false, error: 'bad-request' };
  const classId = String(data.classId || '');
  const cls = withLock_(function () { return classes_().filter(function (c) { return c.id === classId; })[0] || null; });
  if (!cls) return { ok: false, error: 'no-class' };
  if (toolName === 'file-drop') return dropSubmit_(data, toolName, cls);
  const limited = withLock_(function () { return sendLimit_(data.device); });
  if (limited) { noteLimit_(limited); return { ok: false, error: 'limit' }; }

  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const student = text_(data.student, 80) || 'Unknown';
  const notes = [];
  const c = {
    label: (data.test ? 'TEST ' : '') + student,
    className: cls.name,
    classFolder: safeName_(cls.name) || 'Class',
    received: Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm'),
    stamp: Utilities.formatDate(now, tz, 'yyyy-MM-dd HHmm'),
    stats: data.stats && typeof data.stats === 'object' ? data.stats : {},
    notes: '',
  };

  // Uploads go in the group's tool folder, e.g. PagePal submissions › 3/4K › Fractions,
  // named "Student – Worksheet – date time.pdf" so they sort by student.
  const links = {};
  const uploads = t.files.filter(function (k) { return data[k] && data[k].base64; });
  if (uploads.length) {
    const folderId = withLock_(function () { return subFolderId_(cls.gk, toolName, cls.group, t.subFolders(data, c)); });
    const fileName = t.fileName(data, c).map(safeName_).join(' – ');
    uploads.forEach(function (k) { links[k] = saveFile_(folderId, data[k], fileName, notes, k); });
  }
  c.notes = notes.join(' ');

  const row = t.row(data, c).map(function (v) {
    return v && typeof v === 'object' ? { link: links[v.file] || '', label: v.label } : v;
  });
  addRow_(cls.gk, toolName, cls.group, row);
  try { withLock_(function () { recordArrival_(cls.gk, toolName, cls.group, c.received); }); } catch (err) { /* the row is safe; the count can wait */ }
  return { ok: true, warnings: notes };
}

/** Add a row to a group's tool spreadsheet, making the spreadsheet again if it was deleted. */
function addRow_(gk, tool, groupName, row) {
  let target = withLock_(function () { return toolSheet_(gk, tool, groupName); });
  try {
    appendCells_(target, [row]);
  } catch (err) {
    if (!/Google error (404|403|400)/.test(err.message)) throw err;
    // Deleted in the last few minutes (the "it exists" check is remembered for 10).
    CacheService.getScriptCache().remove('exists-' + target.id);
    target = withLock_(function () { return toolSheet_(gk, tool, groupName); });
    appendCells_(target, [row]);
  }
}

// ── File drop ──────────────────────────────────────────
// A student types their name, chooses their class and sends one file. Only
// the file endings in DROP_TYPES are taken, each checked by its contents, up
// to the size the Settings tab gives its kind. A refused file gets
// {ok: false, error: 'refused', reason}: the reason is shown to the student.

const MB = 1024 * 1024;
const OOXML = '[Content_Types].xml';
const isAudio_ = function (mime) { return function (b) { return FILE_TYPES[mime].match(b); }; };

const DROP_TYPES = {
  jpg:     { kind: 'picture', mime: 'image/jpeg', check: function (b) { return FILE_TYPES['image/jpeg'].match(b); } },
  jpeg:    { kind: 'picture', mime: 'image/jpeg', check: function (b) { return FILE_TYPES['image/jpeg'].match(b); } },
  // GIFs are sent as they are (they're often animations, e.g. from Frame by Frame).
  gif:     { kind: 'picture', mime: 'image/gif', check: function (b) { return startsWith_(b, 0, [0x47, 0x49, 0x46, 0x38]); } }, // GIF8
  pdf:     { kind: 'document', mime: 'application/pdf', check: function (b) { return FILE_TYPES['application/pdf'].match(b); } },
  docx:    { kind: 'document', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', zip: [OOXML, 'word/'] },
  xlsx:    { kind: 'document', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: [OOXML, 'xl/'] },
  pptx:    { kind: 'document', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', zip: [OOXML, 'ppt/'] },
  pages:   { kind: 'document', mime: 'application/vnd.apple.pages', zip: [] },
  key:     { kind: 'document', mime: 'application/vnd.apple.keynote', zip: [] },
  numbers: { kind: 'document', mime: 'application/vnd.apple.numbers', zip: [] },
  rtf:     { kind: 'document', mime: 'application/rtf', check: function (b) { return startsWith_(b, 0, [0x7B, 0x5C, 0x72, 0x74, 0x66]); } }, // {\rtf
  txt:     { kind: 'document', mime: 'text/plain', check: isText_ },
  csv:     { kind: 'document', mime: 'text/csv', check: isText_ },
  mp3:     { kind: 'audio', mime: 'audio/mpeg', check: isAudio_('audio/mpeg') },
  m4a:     { kind: 'audio', mime: 'audio/mp4', check: isAudio_('audio/mp4') },
  wav:     { kind: 'audio', mime: 'audio/wav', check: isAudio_('audio/wav') },
  mp4:     { kind: 'video', mime: 'video/mp4', check: isIsoMedia_ },
  m4v:     { kind: 'video', mime: 'video/mp4', check: isIsoMedia_ },
  mov:     { kind: 'video', mime: 'video/quicktime', check: isIsoMedia_ },
  webm:    { kind: 'video', mime: 'video/webm', check: function (b) { return startsWith_(b, 0, [0x1A, 0x45, 0xDF, 0xA3]); } },
  sb3:     { kind: 'project', mime: 'application/x.scratch.sb3', zip: ['project.json'] },
  mblock:  { kind: 'project', mime: 'application/octet-stream', zip: [] },
  // Cutout Animator (evandevon/cutout-animator): project.json and its pictures
  // and sounds in assets/, nothing else.
  cutz:    { kind: 'project', mime: 'application/zip', zip: ['project.json'],
             only: /^(project\.json|assets\/|assets\/[A-Za-z0-9_-]{1,64}\.(png|jpg|wav|mp3|m4a|ogg|bin))$/ },
  sjr:     { kind: 'project', mime: 'application/zip', zip: [] },                  // ScratchJr
  procreate: { kind: 'project', mime: 'application/zip', zip: ['Document.archive'] }, // Procreate
  llsp3:   { kind: 'project', mime: 'application/zip', zip: ['manifest.json'] },  // LEGO Education SPIKE 3
  llsp:    { kind: 'project', mime: 'application/zip', zip: ['manifest.json'] },  // LEGO Education SPIKE 2
  mcworld: { kind: 'project', mime: 'application/zip', zip: ['level.dat'] },      // Minecraft Education world
  usdz:    { kind: 'project', mime: 'model/vnd.usdz+zip', zip: [] },              // AR models (Reality Composer, Quick Look)
  hex:     { kind: 'project', mime: 'text/plain', check: isHex_ },                // micro:bit (MakeCode, Python editor)
  // Frame by Frame (evandevon/frame_by_frame): a project, with its frames,
  // sounds, backgrounds, reference layers and an optional tutorial.
  smz:     { kind: 'project', mime: 'application/zip', zip: ['project.json'],
             only: new RegExp('^(project\\.json|diffref\\.jpg' +
               '|(frames|assets|audio|backgrounds|reflayers|tutorial|tutorial/attachments)/' +
               '|frames/frame_\\d+(_base|_ink|_mask|_paint|_thumb)?\\.(png|jpg|webp)' +
               '|assets/[^/]{1,100}\\.png|backgrounds/[^/]{1,100}\\.jpg' +
               '|audio/[^/]{1,100}\\.(m4a|mp3|wav|ogg|webm|aac|mp4|flac)' +
               '|reflayers/[^/]{1,100}\\.(png|webp)' +
               '|tutorial/(tutorial\\.json|preview\\.gif)|tutorial/attachments/[^/]{1,200})$') },
  // A zip of pictures only (e.g. Frame by Frame's image sequence): folders and pictures, nothing else.
  zip:     { kind: 'project', mime: 'application/zip', zip: [], only: /^([^/]+\/)*([^/]+\.(png|jpe?g|gif|webp))?$/i,
             onlyWhy: 'That zip file has something in it besides pictures, so it can’t be sent. Only zips of pictures can be sent.' },
  stl:     { kind: 'project', mime: 'model/stl', check: isStl_ },
  '3mf':   { kind: 'project', mime: 'model/3mf', zip: ['3d/'] },
  obj:     { kind: 'project', mime: 'model/obj', check: isText_ },
};

const KIND_NAMES = { picture: 'Picture', document: 'Document', audio: 'Audio', video: 'Video', project: 'Project' };
const KIND_PLURAL = { picture: 'pictures', document: 'documents', audio: 'recordings', video: 'videos', project: 'project files' };
const KIND_ONE = { picture: 'picture', document: 'document', audio: 'recording', video: 'video', project: 'project file' };

// Inside a zip-based file (Word, Scratch…): never a program, script, web
// page, macro, or another archive. Office files with macros are refused.
// (SVG pictures are allowed inside: Scratch costumes are SVG, and nothing
// opens the pictures inside a project as a web page.)
const ZIP_RISKY = /(\.(exe|dll|com|bat|cmd|scr|cpl|msi|msp|msc|jar|js|jse|mjs|vbs|vbe|wsf|wsh|ps1|psm1|sh|bash|zsh|command|apk|ipa|dmg|pkg|mpkg|deb|rpm|lnk|url|reg|inf|hta|html?|xhtml|php|py|pl|rb|dylib|so|zip|rar|7z|tar|gz)$|\.app\/|vbaproject\.bin$)/i;

/** An iPad with the File drop app asks what it may send. Needs the sending key. */
function dropInfo_(data) {
  if (!isSender_(data)) return { ok: false, error: 'wrong-code' };
  const limits = settings_().drop;
  const kinds = {};
  Object.keys(DROP_KINDS).forEach(function (k) {
    kinds[k] = { mb: limits[k], types: Object.keys(DROP_TYPES).filter(function (ext) { return DROP_TYPES[ext].kind === k; }) };
  });
  return { ok: true, maxMb: MAX_DROP_MB, kinds: kinds };
}

/**
 * A file from the File drop app: {student, classId, file: {name, base64},
 * device, shrunkFrom?, convertedFrom?}. Saved in the class's group's
 * File drops › Class › date, with a row.
 */
function dropSubmit_(data, toolName, cls) {
  const refuse = function (reason) { return { ok: false, error: 'refused', reason: reason }; };
  const f = data.file;
  if (!f || typeof f !== 'object' || typeof f.base64 !== 'string') return { ok: false, error: 'bad-request' };
  const original = text_(f.name, 120).replace(/[\u0000-\u001f]/g, '') || 'file';
  const m = original.match(/\.([A-Za-z0-9]{1,12})$/);
  const ext = m ? m[1].toLowerCase() : '';
  const type = ext && Object.prototype.hasOwnProperty.call(DROP_TYPES, ext) ? DROP_TYPES[ext] : null;
  if (!type) {
    return refuse(ext ? 'Files ending in .' + ext + ' can’t be sent.'
      : 'That file’s name doesn’t end in a type (like .pdf), so it can’t be sent.');
  }
  const limitMb = settings_().drop[type.kind];
  if (!limitMb) return refuse('Your teacher isn’t taking ' + KIND_PLURAL[type.kind] + ' right now.');
  const max = limitMb * MB;
  const tooBig = 'That ' + KIND_ONE[type.kind] + ' is bigger than ' + limitMb + ' MB, the most your teacher takes.';
  if (f.base64.length > Math.ceil(max / 3) * 4 + 4) return refuse(tooBig);
  let bytes;
  try { bytes = Utilities.base64Decode(f.base64); } catch (err) { return refuse('The file was damaged on the way. Try sending it again.'); }
  if (bytes.length > max) return refuse(tooBig);
  if (!bytes.length) return refuse('That file is empty.');
  const problem = dropProblem_(bytes, type, ext);
  if (problem) return refuse(problem);

  const limited = withLock_(function () { return sendLimit_(data.device); });
  if (limited) { noteLimit_(limited); return { ok: false, error: 'limit' }; }

  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const label = (data.test ? 'TEST ' : '') + (text_(data.student, 80) || 'Unknown');
  const received = Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm');
  const day = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const stamp = Utilities.formatDate(now, tz, 'yyyy-MM-dd HHmm');
  withLock_(oldDropSheet_);
  const folderId = withLock_(function () { return subFolderId_(cls.gk, toolName, cls.group, [safeName_(cls.name) || 'Class', day]); });
  const name = [label, original.replace(/\.[^.]*$/, '') || 'file', stamp].map(safeName_).join(' – ') + '.' + ext;
  const link = driveUpload_(Utilities.newBlob(bytes, type.mime, name), folderId);

  const notes = [];
  const was = text_(data.convertedFrom, 12).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (was) notes.push('Changed to ' + ext.toUpperCase() + ' on the iPad (was .' + was + ').');
  const shrunk = Number(data.shrunkFrom);
  if (isFinite(shrunk) && shrunk > bytes.length) notes.push('Shrunk on the iPad from ' + mb_(shrunk) + ' MB.');
  addRow_(cls.gk, toolName, cls.group, [received, label, cls.name, original, KIND_NAMES[type.kind], mb_(bytes.length), { link: link, label: 'Open file' }, notes.join(' ')]);
  try { withLock_(function () { recordArrival_(cls.gk, toolName, cls.group, received); }); } catch (err) { /* the row is safe; the count can wait */ }
  return { ok: true, kind: type.kind };
}

/**
 * Updates 5 and 6 kept File drop's spreadsheet (no Class column) in
 * FD_SHEET_ID. Rename it "File drops (before classes)", where it stays with
 * its rows, and let toolSheet_ make the new one. Run by setup and before a drop.
 */
function oldDropSheet_() {
  const props = PropertiesService.getScriptProperties();
  const old = props.getProperty('FD_SHEET_ID');
  if (!old) return;
  try {
    api_(function () { return Drive.Files.update({ name: 'File drops (before classes)' }, old, null, { fields: 'id' }); });
  } catch (err) {
    if (!/Google error (403|404)/.test(err.message)) throw err; // a hiccup: try again next time
  }
  props.deleteProperty('FD_SHEET_ID');
  props.deleteProperty('FD_SHEET_TAB');
}

/** Why these bytes aren't a real .ext file, or '' if they are. */
function dropProblem_(bytes, type, ext) {
  const fake = 'That file isn’t really a .' + ext + ' file, so it can’t be sent.';
  if (type.check) return type.check(bytes) ? '' : fake;
  const names = zipEntries_(bytes);
  if (!names) return fake;
  if (names.some(function (n) { return ZIP_RISKY.test(n); })) {
    return names.some(function (n) { return /vbaproject\.bin$/i.test(n); })
      ? 'That file has macros in it, so it can’t be sent. Save it without macros and try again.'
      : 'That file has something risky inside it (like a program), so it can’t be sent.';
  }
  if (names.some(function (n) { return n.charAt(0) === '/' || /(^|\/)\.\.(\/|$)/.test(n) || n.indexOf('\\') >= 0; })) {
    return 'That file has something risky inside it (like a program), so it can’t be sent.';
  }
  if (type.only && !names.every(function (n) { return type.only.test(n); })) {
    return type.onlyWhy || 'That file has something inside it that a .' + ext + ' file shouldn’t have, so it can’t be sent.';
  }
  const lower = names.map(function (n) { return n.toLowerCase(); });
  const missing = type.zip.some(function (want) {
    want = want.toLowerCase();
    return !lower.some(function (n) { return n === want || n.indexOf(want) === 0; });
  });
  return missing ? fake : '';
}

/** The names inside a zip file (from its central directory), or null if it isn't a sound zip. */
function zipEntries_(b) {
  if (!startsWith_(b, 0, [0x50, 0x4B, 0x03, 0x04])) return null;
  const u8 = function (i) { return b[i] & 0xFF; };
  const u16 = function (i) { return u8(i) | (u8(i + 1) << 8); };
  const u32 = function (i) { return u8(i) + u8(i + 1) * 256 + u8(i + 2) * 65536 + u8(i + 3) * 16777216; };
  let end = -1;
  for (let i = b.length - 22; i >= 0 && i >= b.length - 22 - 65535; i--) {
    if (u32(i) === 0x06054B50) { end = i; break; }
  }
  if (end < 0) return null;
  const count = u16(end + 10);
  let p = u32(end + 16);
  if (count === 0xFFFF || p === 0xFFFFFFFF || count > 20000) return null; // ZIP64: far bigger than File drop takes
  const names = [];
  for (let k = 0; k < count; k++) {
    if (p + 46 > b.length || u32(p) !== 0x02014B50) return null;
    const n = u16(p + 28);
    if (p + 46 + n > b.length) return null;
    let name = '';
    for (let j = 0; j < n; j++) name += String.fromCharCode(u8(p + 46 + j));
    names.push(name);
    p += 46 + n + u16(p + 30) + u16(p + 32);
  }
  return names;
}

/** Plain text: no zero bytes near the start. */
function isText_(b) {
  for (let i = 0; i < Math.min(b.length, 8192); i++) if ((b[i] & 0xFF) === 0) return false;
  return true;
}

/** Intel HEX (micro:bit): text, every line a record starting ":". */
function isHex_(b) {
  if (!isText_(b)) return false;
  let text = '';
  for (let i = 0; i < Math.min(b.length, 4096); i++) text += String.fromCharCode(b[i] & 0xFF);
  const lines = text.split(/\r?\n/).slice(0, -1).filter(function (l) { return l.length; });
  return lines.length > 0 && lines.every(function (l) { return /^:[0-9A-Fa-f]+$/.test(l); });
}

/** MP4, M4V, MOV: an ISO media box at the start ("ftyp", or an older QuickTime box). */
function isIsoMedia_(b) {
  return [[0x66, 0x74, 0x79, 0x70], [0x6D, 0x6F, 0x6F, 0x76], [0x77, 0x69, 0x64, 0x65], [0x6D, 0x64, 0x61, 0x74], [0x66, 0x72, 0x65, 0x65]]
    .some(function (sig) { return startsWith_(b, 4, sig); });
}

/** STL: text starting "solid", or binary with exactly 50 bytes per triangle. */
function isStl_(b) {
  if (startsWith_(b, 0, [0x73, 0x6F, 0x6C, 0x69, 0x64]) && isText_(b)) return true;
  if (b.length < 84) return false;
  const n = (b[80] & 0xFF) + (b[81] & 0xFF) * 256 + (b[82] & 0xFF) * 65536 + (b[83] & 0xFF) * 16777216;
  return b.length === 84 + 50 * n;
}

function mb_(bytes) { return Math.round(bytes / MB * 100) / 100; }

// ── Laying out a tab ───────────────────────────────────

/** Rows 1–6: a title and up to five lines of instructions, shaded. */
function writeIntro_(sheet, title, lines, width) {
  const rows = [[title]].concat(lines.map(function (l) { return [l]; }));
  while (rows.length < HEAD_ROW - 1) rows.push(['']);
  const block = sheet.getRange(1, 1, HEAD_ROW - 1, Math.max(width, 1));
  block.clearContent();
  block.setBackground(INTRO_COLOUR);
  sheet.getRange(1, 1, HEAD_ROW - 1, 1).setValues(rows.slice(0, HEAD_ROW - 1));
  sheet.getRange(1, 1).setFontWeight('bold').setFontSize(14);
}

/** Row 7: column headings. Columns the script fills in are shaded grey. */
function header_(sheet, headers, scriptCols) {
  sheet.getRange(HEAD_ROW, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#d2e3fc');
  (scriptCols || []).forEach(function (col) {
    sheet.getRange(HEAD_ROW, col).setBackground('#dadce0');
    sheet.getRange(FIRST_ROW, col, 300, 1).setBackground(SCRIPT_COLOUR);
  });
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
  if (!sheet) sheet = index === undefined ? ss.insertSheet(name) : ss.insertSheet(name, Math.min(index, ss.getSheets().length));
  props.setProperty(prop, String(sheet.getSheetId()));
  return sheet;
}

// ── The Class codes tab ────────────────────────────────
// The teacher types Joins to, Joins for and iPad limit; Make class codes fills
// in the rest. The script keeps Status and iPads joined up to date. Ticking
// Cancel (or deleting the row) stops a code.

const CODE_HEADERS = ['Joins to', 'Joins for', 'iPad limit', 'Status', 'Code', 'QR code', 'Class link', 'Made', 'Expires', 'iPads joined', 'Cancel'];
const CODE_COLS = { to: 1, length: 2, ipads: 3, status: 4, code: 5, qr: 6, link: 7, made: 8, expires: 9, joined: 10, cancel: 11 };
const NOT_MADE_YET = 'Not made yet: choose Classroom Inbox › Make class codes.';

function codesTab_(create) {
  return tabById_('CODES_TAB', CODES_TAB_NAME, create, 2);
}

/** Set-up: lay out the Class codes tab, keeping its rows (a version 7 tab is replaced). */
function writeCodesTab_() {
  const sheet = codesTab_(true);
  if (String(sheet.getRange(1, 1).getValue()) === 'Code' || String(sheet.getRange(HEAD_ROW, 1).getValue()) !== CODE_HEADERS[0]) {
    sheet.clear(); // version 7's list (those codes no longer work), or a new tab
  }
  writeIntro_(sheet, 'Class codes: the QR codes and links that let iPads join', [
    'To make one: type a row (Joins to, Joins for, iPad limit), then choose Classroom Inbox › Make class codes. Click “Show QR code” to print it.',
    'Joins to: “All classes” suits shared iPads; a group or one class shows students fewer classes. iPads always see the classes it covers now, as the Classes tab changes.',
    'Joins for: how long new iPads can join with it. iPad limit: how many iPads can join with it (blank = no limit). Neither affects iPads that already joined.',
    'To stop a code: tick Cancel, or delete its row. iPads that already joined keep sending; to stop them too, use Classroom Inbox › Disconnect every iPad.',
    'Keep codes off the internet: anyone with one can join (and send work, never read it) until it expires or is cancelled.',
  ], CODE_HEADERS.length);
  header_(sheet, CODE_HEADERS, [4, 5, 6, 7, 8, 9, 10]);
  sheet.getRange(FIRST_ROW, CODE_COLS.length, 300, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(JOIN_LENGTHS.map(function (l) { return l[0]; }), true).setAllowInvalid(false).build());
  [[1, 220], [2, 130], [3, 90], [4, 260], [5, 80], [6, 120], [7, 220], [8, 130], [9, 170], [10, 90], [11, 70]]
    .forEach(function (w) { sheet.setColumnWidth(w[0], w[1]); });
}

/** The "Joins to" drop-down: every class and group, plus All classes. Typing something else still works. */
function setTargetList_(sheet, targets) {
  if (!sheet) return;
  sheet.getRange(FIRST_ROW, CODE_COLS.to, 300, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(targets.slice(0, 450), true).setAllowInvalid(true)
    .setHelpText('Pick All classes, a group, or one class from the Classes tab.').build());
}

function parseLength_(value) {
  const v = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
  if (!v) return { label: '1 week', days: 7 };
  for (let i = 0; i < JOIN_LENGTHS.length; i++) {
    if (JOIN_LENGTHS[i][0].toLowerCase() === v) return { label: JOIN_LENGTHS[i][0], days: JOIN_LENGTHS[i][1] };
  }
  const n = Number(v.replace(/\s*days?$/, ''));
  if (isFinite(n) && n >= 1 && n <= MAX_JOIN_DAYS && Math.floor(n) === n) return { label: n + (n === 1 ? ' day' : ' days'), days: n };
  return null;
}

/** iPad limit: blank or "No limit" → 0; 1–500 → that; anything else → null. */
function parseIpads_(value) {
  const v = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
  if (!v || v === 'no limit' || v === '0') return 0;
  const n = Number(v);
  return isFinite(n) && n >= 1 && n <= MAX_CODE_IPADS && Math.floor(n) === n ? n : null;
}

/**
 * Bring the codes and the tab into line: a ticked Cancel or a deleted row
 * cancels a code; expired codes go; Status and iPads joined are updated.
 * Returns the codes still working. Call while holding the lock.
 */
function syncCodes_() {
  const props = PropertiesService.getScriptProperties();
  let joins = {};
  try { joins = JSON.parse(props.getProperty('JOINS') || '{}'); } catch (err) { joins = {}; }
  const now = Date.now();
  let changed = false;
  const expired = {};
  Object.keys(joins).forEach(function (k) {
    if (!joins[k].forever && !(joins[k].exp > now)) { expired[joins[k].id] = true; delete joins[k]; changed = true; }
  });
  const sheet = codesTab_(false);
  if (sheet && String(sheet.getRange(HEAD_ROW, 1).getValue()) === CODE_HEADERS[0]) {
    const last = sheet.getLastRow();
    const n = Math.max(0, last - FIRST_ROW + 1);
    const rows = n ? sheet.getRange(FIRST_ROW, 1, n, CODE_HEADERS.length).getValues() : [];
    const byId = {};
    Object.keys(joins).forEach(function (k) { byId[joins[k].id] = k; });
    const inTab = {};
    const status = [], joined = [];
    let tabChanged = false;
    rows.forEach(function (r) {
      const id = String(r[CODE_COLS.code - 1] || '').trim();
      const was = String(r[CODE_COLS.status - 1] || '');
      let st = was, count = r[CODE_COLS.joined - 1];
      if (!id) {
        st = String(r[CODE_COLS.to - 1]).trim() ? (/^Not made/.test(was) ? was : NOT_MADE_YET) : '';
      } else {
        inTab[id] = true;
        const k = byId[id];
        const ticked = r[CODE_COLS.cancel - 1] === true || String(r[CODE_COLS.cancel - 1]).toLowerCase() === 'true';
        if (k && ticked) { delete joins[k]; changed = true; st = 'Cancelled'; }
        else if (!k) st = expired[id] || was === 'Expired' ? 'Expired' : 'Cancelled';
        else {
          const j = joins[k];
          count = j.used || 0;
          st = j.max && count >= j.max ? 'Full: ' + count + ' of ' + j.max + ' iPads have joined' : 'Working';
        }
      }
      if (st !== was || String(count) !== String(r[CODE_COLS.joined - 1])) tabChanged = true;
      status.push([st]);
      joined.push([count]);
    });
    Object.keys(joins).forEach(function (k) { if (!inTab[joins[k].id]) { delete joins[k]; changed = true; } }); // row deleted
    if (tabChanged) {
      sheet.getRange(FIRST_ROW, CODE_COLS.status, n, 1).setValues(status);
      sheet.getRange(FIRST_ROW, CODE_COLS.joined, n, 1).setValues(joined);
    }
  }
  if (changed) props.setProperty('JOINS', JSON.stringify(joins));
  return joins;
}

// ── The Settings tab ───────────────────────────────────
// Setting | Value | About | Last reached. The script reads it (at most once a
// minute, cached), so a teacher can change it any time. A blank or silly
// value falls back to the default, with a note beside it.

const SETTINGS_URL_ROW = FIRST_ROW + 1 + Object.keys(LIMITS).length;
// File drop's size limits come after the address, so sheets set up before
// update 5 keep every row where it was (and use the defaults until Set up).
const SETTINGS_DROP_ROW = SETTINGS_URL_ROW + 1;

function settingsTab_(create) {
  return tabById_('SETTINGS_TAB', SETTINGS_TAB_NAME, create, 3);
}

/** Set-up: lay out the Settings tab, keeping the values already there (version 7's too). */
function writeSettings_() {
  const sheet = settingsTab_(true);
  const props = PropertiesService.getScriptProperties();
  let had = settings_(true), url = '';
  if (String(sheet.getRange(1, 1).getValue()) === 'Setting') {
    // Version 7: Inbox and the limits in rows 2–5.
    const old = sheet.getRange(2, 2, 4, 1).getValues().map(function (r) { return r[0]; });
    had = { paused: String(old[0]).trim().toLowerCase() === 'paused' };
    Object.keys(LIMITS).forEach(function (k, i) { const n = Number(old[i + 1]); had[k] = isFinite(n) && n >= 0 && old[i + 1] !== '' ? n : LIMITS[k].def; });
  } else if (String(sheet.getRange(HEAD_ROW, 1).getValue()) === 'Setting') {
    url = String(sheet.getRange(SETTINGS_URL_ROW, 2).getValue() || '').trim();
  }
  if (props.getProperty('PAUSED') === '1') had.paused = true; // version 6 kept it here
  props.deleteProperty('PAUSED');
  sheet.clear();
  writeIntro_(sheet, 'Settings', [
    'Change a value any time: the inbox uses it within about a minute.',
    'Inbox: On receives work. Paused receives nothing and lets no iPad join; students are told your inbox is turned off.',
    'Limits stop a runaway day. When one is reached, students are told to try again tomorrow, and the time appears under “Last reached”.',
    'Web app address: after deploying, copy the Web app URL from Extensions › Apps Script › Deploy › Manage deployments (it ends in /exec) and paste it here.',
    'File drop: the biggest file of each kind students can send, in MB (at most ' + MAX_DROP_MB + '). 0 means that kind isn’t accepted.',
  ], 5);
  header_(sheet, ['Setting', 'Value', 'About', 'Last reached'], [4]);
  sheet.getRange(FIRST_ROW, 1, 1, 3).setValues([['Inbox', had.paused ? 'Paused' : 'On',
    'On: receiving work. Paused: nothing is received or joined.']]);
  sheet.getRange(FIRST_ROW, 2).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['On', 'Paused'], true).build());
  Object.keys(LIMITS).forEach(function (k, i) {
    const L = LIMITS[k];
    sheet.getRange(FIRST_ROW + 1 + i, 1, 1, 3).setValues([[L.label, had[k] === undefined ? L.def : had[k], L.about + ' Default ' + L.def + '.']]);
  });
  sheet.getRange(SETTINGS_URL_ROW, 1, 1, 3).setValues([['Web app address', url,
    'Where class codes send iPads: paste the Web app URL from Deploy › Manage deployments. Ends in /exec.']]);
  Object.keys(DROP_KINDS).forEach(function (k, i) {
    const K = DROP_KINDS[k];
    const was = had.drop && had.drop[k] !== undefined ? had.drop[k] : K.def;
    sheet.getRange(SETTINGS_DROP_ROW + i, 1, 1, 3).setValues([[K.label, was, K.about + ' Default ' + K.def + '. 0 = not accepted.']]);
  });
  sheet.getRange(FIRST_ROW, 4, SETTINGS_DROP_ROW + Object.keys(DROP_KINDS).length - FIRST_ROW, 1).setBackground(SCRIPT_COLOUR);
  [[1, 200], [2, 140], [3, 520], [4, 130], [5, 300]].forEach(function (w) { sheet.setColumnWidth(w[0], w[1]); });
  forgetSettings_();
}

/**
 * The current settings: {paused, sendsPerDay, sendsPerDevice, joinsPerDay,
 * drop: {picture, document, audio, video, project} (MB), problems}.
 * Cached for a minute (fresh = read the tab now).
 */
function settings_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) {
    const hit = cache.get('settings');
    // (A copy cached by an older update has no File drop sizes: read again.)
    if (hit) { try { const got = JSON.parse(hit); if (got && got.drop) return got; } catch (err) { /* read again */ } }
  }
  const out = { paused: PropertiesService.getScriptProperties().getProperty('PAUSED') === '1', problems: [] };
  Object.keys(LIMITS).forEach(function (k) { out[k] = LIMITS[k].def; });
  out.drop = {};
  Object.keys(DROP_KINDS).forEach(function (k) { out.drop[k] = DROP_KINDS[k].def; });
  const sheet = settingsTab_(false);
  if (sheet && String(sheet.getRange(HEAD_ROW, 1).getValue()) === 'Setting') {
    const vals = sheet.getRange(FIRST_ROW, 2, 4, 1).getValues().map(function (r) { return r[0]; });
    out.paused = String(vals[0]).trim().toLowerCase() === 'paused';
    Object.keys(LIMITS).forEach(function (k, i) {
      const raw = vals[i + 1];
      const n = Number(raw);
      const ok = raw !== '' && raw !== null && isFinite(n) && n >= 0 && Math.floor(n) === n && n <= LIMITS[k].max;
      if (ok) out[k] = n;
      else out.problems.push(LIMITS[k].label + ': "' + raw + '" isn\'t a whole number from 0 to ' + LIMITS[k].max + ', so ' + LIMITS[k].def + ' is used.');
      const note = ok ? '' : 'Not a whole number from 0 to ' + LIMITS[k].max + ': using ' + LIMITS[k].def;
      const cell = sheet.getRange(FIRST_ROW + 1 + i, 5);
      if (String(cell.getValue()) !== note) cell.setValue(note);
    });
    const drop = sheet.getRange(SETTINGS_DROP_ROW, 1, Object.keys(DROP_KINDS).length, 2).getValues();
    Object.keys(DROP_KINDS).forEach(function (k, i) {
      const K = DROP_KINDS[k];
      if (String(drop[i][0]).trim() !== K.label) return; // not set up yet: the default
      const raw = drop[i][1];
      const n = Number(raw);
      const ok = raw !== '' && raw !== null && isFinite(n) && n >= 0 && n <= MAX_DROP_MB;
      if (ok) out.drop[k] = n;
      else out.problems.push(K.label + ': "' + raw + '" isn\'t a number from 0 to ' + MAX_DROP_MB + ', so ' + K.def + ' is used.');
      const note = ok ? '' : 'Not a number from 0 to ' + MAX_DROP_MB + ': using ' + K.def;
      const cell = sheet.getRange(SETTINGS_DROP_ROW + i, 5);
      if (String(cell.getValue()) !== note) cell.setValue(note);
    });
  }
  cache.put('settings', JSON.stringify(out), 60);
  return out;
}

function forgetSettings_() { CacheService.getScriptCache().remove('settings'); }

function setPaused_(paused) {
  const sheet = settingsTab_(false);
  if (sheet && String(sheet.getRange(HEAD_ROW, 1).getValue()) === 'Setting') sheet.getRange(FIRST_ROW, 2).setValue(paused ? 'Paused' : 'On');
  else if (paused) PropertiesService.getScriptProperties().setProperty('PAUSED', '1');
  else PropertiesService.getScriptProperties().deleteProperty('PAUSED');
  forgetSettings_();
}

/** A limit was reached: note when, beside it in the Settings tab. */
function noteLimit_(which) {
  try {
    const sheet = settingsTab_(false);
    if (!sheet) return;
    const row = FIRST_ROW + 1 + Object.keys(LIMITS).indexOf(which);
    sheet.getRange(row, 4).setValue(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'));
  } catch (err) { /* never stop a reply over a note */ }
}

// ── The Tools tab ──────────────────────────────────────

const HOME_HEADERS = ['Group', 'Tool', 'Spreadsheet', 'Folder', 'Work received', 'Last received'];

function homeTab_(create) {
  return tabById_('HOME_TAB', HOME_TAB_NAME, create, 4);
}

/** Rewrite the whole Tools tab: a row for each group and tool. */
function writeHome_() {
  const sheet = homeTab_(true);
  sheet.clear();
  writeIntro_(sheet, 'Tools: where students’ work goes', [
    'Each tool has a spreadsheet (one row per piece of work) and a folder of PDFs, sorted by class. Each group from the Classes tab has its own.',
    'Everything is in the “' + TOP_FOLDER_NAME + '” folder in your Google Drive. You can rename or move it: the script finds it by itself.',
    'A group’s spreadsheets and folder are made by Set up or update, or when its first piece of work arrives.',
    'Open students’ PDFs and pictures in Google Drive’s viewer rather than downloading them, and be wary of web links inside answers.',
  ], HOME_HEADERS.length);
  header_(sheet, HOME_HEADERS, []);
  const counts = counts_();
  let row = FIRST_ROW;
  groupsWithFiles_().forEach(function (g) {
    toolsFor_(g.gk).forEach(function (tool) {
      const t = TOOLS[tool];
      const s = toolState_(g.gk, tool);
      const c = counts[g.gk + '|' + tool] || { n: 0, last: '' };
      sheet.getRange(row, 1, 1, HOME_HEADERS.length).setValues([[csvSafe_(g.gk ? g.name : NO_GROUP), t.name, '', '', c.n, c.last]]);
      if (s.sheet) setLink_(sheet.getRange(row, 3), sheetLink_(s.sheet), t.folder + (g.gk ? ' – ' + g.name : ''));
      else sheet.getRange(row, 3).setValue('(made when its first work arrives)');
      if (s.folder) setLink_(sheet.getRange(row, 4), folderLink_(s.folder), (g.gk ? g.name + ' › ' : '') + t.where);
      row++;
    });
  });
  [[1, 140], [2, 120], [3, 260], [4, 320], [5, 110], [6, 140]].forEach(function (w) { sheet.setColumnWidth(w[0], w[1]); });
}

function counts_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('COUNTS') || '{}'); } catch (err) { return {}; }
}

function setCount_(gk, tool, n, last) {
  const all = counts_();
  all[gk + '|' + tool] = { n: n, last: last };
  PropertiesService.getScriptProperties().setProperty('COUNTS', JSON.stringify(all));
}

/** After each piece of work: the count in the Tools tab. Cheap, and never stops a send. */
function recordArrival_(gk, tool, groupName, when) {
  const c = counts_()[gk + '|' + tool] || { n: 0, last: '' };
  setCount_(gk, tool, c.n + 1, when);
  const sheet = homeTab_(false);
  if (!sheet) return;
  const last = sheet.getLastRow();
  const rows = last >= FIRST_ROW ? sheet.getRange(FIRST_ROW, 1, last - FIRST_ROW + 1, 2).getValues() : [];
  const label = gk ? groupName : NO_GROUP;
  for (let i = 0; i < rows.length; i++) {
    if (groupKey_(rows[i][0]) === groupKey_(label) && rows[i][1] === TOOLS[tool].name) {
      sheet.getRange(FIRST_ROW + i, 5, 1, 2).setValues([[c.n + 1, when]]);
      if (String(sheet.getRange(FIRST_ROW + i, 3).getValue()).charAt(0) === '(') writeHome_(); // its spreadsheet is new: add the link
      return;
    }
  }
  writeHome_(); // a new group: lay the tab out again
}

/** Set-up: count the rows already in a group's tool spreadsheet. */
function recount_(gk, tool, groupName) {
  const s = toolState_(gk, tool);
  if (!s.sheet) return;
  const target = withLock_(function () { return toolSheet_(gk, tool, groupName); });
  const info = api_(function () { return Sheets.Spreadsheets.get(target.id, { fields: 'sheets.properties(sheetId,title)' }); });
  const tab = (info.sheets || []).filter(function (x) { return x.properties.sheetId === target.tab; })[0];
  if (!tab) return;
  const range = "'" + tab.properties.title.replace(/'/g, "''") + "'!A2:A";
  const got = api_(function () { return Sheets.Spreadsheets.Values.get(target.id, range); });
  const rows = (got.values || []).filter(function (r) { return r && r[0] !== undefined && r[0] !== ''; });
  setCount_(gk, tool, rows.length, rows.length ? String(rows[rows.length - 1][0]) : '');
}

// ── The Start here tab ─────────────────────────────────

function writeStart_() {
  const sheet = tabById_('START_TAB', START_TAB_NAME, true, 0);
  const props = PropertiesService.getScriptProperties();
  const ready = !!props.getProperty('KEY');
  const url = ready ? inboxUrl_() : '';
  const done = function (yes) { return yes ? '✓ Done. ' : ''; };
  const lines = [
    ['Classroom Inbox: students’ work from PagePal, Word Helper and File drop, saved in your own Google Drive', 'title'],
    ['Everything is run from this sheet, using the Classroom Inbox menu (next to Help) and the tabs below. Nothing else can change your inbox.', ''],
    ['', ''],
    ['Setting up (once)', 'h'],
    ['1. ' + done(ready) + 'Classroom Inbox › Set up or update. Google shows two warning screens the first time: Advanced › Go to Classroom Inbox, then Select all › Continue.', ''],
    ['2. ' + done(url) + 'Deploy: Extensions › Apps Script › Deploy › New deployment › type: Web app. Execute as: Me. Who has access: Anyone. Deploy. Copy the Web app URL and paste it into the Settings tab (Web app address).', ''],
    ['3. Classes tab: one row per class. Add a group if you want some classes’ work kept apart (e.g. a year, or a colleague’s classes).', ''],
    ['4. Class codes tab: type a row (what it joins to, how long it works for, an iPad limit), then Classroom Inbox › Make class codes.', ''],
    ['5. Click “Show QR code” in that row and print it, or copy the class link. Students scan it with the iPad Camera and tap “Yes, connect”.', ''],
    ['', ''],
    ['Every day', 'h'],
    ['Work arrives in the spreadsheets and folders listed in the Tools tab.', ''],
    ['Add, rename or remove classes in the Classes tab. iPads pick up the change by themselves within a minute.', ''],
    ['Pause the inbox, or change the daily limits, in the Settings tab.', ''],
    ['File drop: files students send from the File drop app arrive in File drops, in a folder for each day. Choose the biggest file of each kind (or 0 for none) in the Settings tab.', ''],
    ['', ''],
    ['If something goes wrong', 'h'],
    ['A QR code or link has spread too far: tick Cancel beside it in the Class codes tab. iPads that already joined keep working.', ''],
    ['An iPad is lost, or you want every iPad to join again: Classroom Inbox › Disconnect every iPad. Then make new class codes.', ''],
    ['Stop everything for now: Classroom Inbox › Pause inbox. For good: Extensions › Apps Script › Deploy › Manage deployments › Archive.', ''],
    ['', ''],
    ['Good to know', 'h'],
    ['Anyone you share this sheet with as an editor can run your inbox. Share it only with people who should.', ''],
    ['Updating the script: paste the new script into Apps Script, run Set up or update, then Deploy › Manage deployments › pencil › Version: New version › Deploy.', ''],
    ['Help and the full guide: ' + TEACHER_PAGE, ''],
  ];
  sheet.clear();
  sheet.getRange(1, 1, lines.length, 1).setValues(lines.map(function (l) { return [l[0]]; }));
  lines.forEach(function (l, i) {
    if (l[1] === 'title') sheet.getRange(i + 1, 1).setFontWeight('bold').setFontSize(14);
    if (l[1] === 'h') sheet.getRange(i + 1, 1).setFontWeight('bold').setBackground(INTRO_COLOUR);
  });
  sheet.setColumnWidth(1, 900);
  sheet.getRange(1, 1, lines.length, 1).setWrap(true);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheets()[0].getSheetId() !== sheet.getSheetId()) { ss.setActiveSheet(sheet); ss.moveActiveSheet(1); }
}

/** Start here, Classes, Class codes, Settings, Tools: first, in that order. The teacher's own tabs follow. */
function orderTabs_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [tabById_('START_TAB', START_TAB_NAME, false), classesTab_(false), codesTab_(false), settingsTab_(false), homeTab_(false)]
    .forEach(function (sheet, i) {
      if (!sheet || ss.getSheets()[i] === sheet) return;
      ss.setActiveSheet(sheet);
      ss.moveActiveSheet(i + 1);
    });
  const start = tabById_('START_TAB', START_TAB_NAME, false);
  if (start) ss.setActiveSheet(start);
}

// ── The set-up summary (Execution log) ─────────────────

function logStatus_(notes) {
  const props = PropertiesService.getScriptProperties();
  const lines = ['Classroom Inbox (version ' + VERSION + ') is set up.', ''];
  const top = props.getProperty('TOP_FOLDER_ID');
  if (top) lines.push('Everything is in the "' + TOP_FOLDER_NAME + '" folder: ' + folderLink_(top), '');
  const counts = counts_();
  groupsWithFiles_().forEach(function (g) {
    lines.push(g.gk ? 'Group: ' + g.name : 'Classes with no group');
    toolsFor_(g.gk).forEach(function (tool) {
      const s = toolState_(g.gk, tool);
      const n = (counts[g.gk + '|' + tool] || {}).n || 0;
      lines.push('  ' + TOOLS[tool].name + ' (' + n + ' so far)' + (s.sheet ? ': ' + sheetLink_(s.sheet) : ''));
    });
  });
  lines.push('', 'The Tools tab has the same links, with counts.');
  if (settings_().paused) lines.push('The inbox is PAUSED: nothing is being received. Resume it from the Classroom Inbox menu or the Settings tab.');
  if (notes.length) {
    lines.push('', 'Also:');
    notes.forEach(function (n) { lines.push('  - ' + n); });
  }
  lines.push('', 'First time: Deploy › New deployment › Web app (Execute as: Me, Who has access: Anyone).',
    'Updating: Deploy › Manage deployments › pencil › Version: New version › Deploy.');
  Logger.log(lines.join('\n'));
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
//  whole Drive or every spreadsheet, so the Drive and Sheets API services are
//  used instead, with the narrower "drive.file" permission. Going through the
//  services rather than web addresses means no "connect to an external
//  service" permission either.)

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';

/**
 * Run a Drive or Sheets API call. Errors come back as "Google error <code>: …"
 * so callers can tell "not found" (404) or "not allowed" (403) from a hiccup.
 */
function api_(call) {
  try {
    return call();
  } catch (err) {
    const msg = String((err && err.message) || err);
    let code = err && err.details && err.details.code;
    if (!code) {
      code = /not found/i.test(msg) ? 404
        : /has not been used|is disabled|permission|forbidden|insufficient/i.test(msg) ? 403
        : /invalid|bad request|unable to parse/i.test(msg) ? 400 : 500;
    }
    throw new Error('Google error ' + code + ': ' + msg.slice(0, 300));
  }
}

function createFile_(name, mimeType, parentId) {
  const meta = { name: name, mimeType: mimeType };
  if (parentId) meta.parents = [parentId];
  return api_(function () { return Drive.Files.create(meta, null, { fields: 'id' }); }).id;
}

/** Is this file or folder still there (and not in the bin)? */
function fileExists_(id) {
  const cache = CacheService.getScriptCache();
  if (cache.get('exists-' + id)) return true; // checked in the last 10 minutes
  try {
    const f = api_(function () { return Drive.Files.get(id, { fields: 'id,trashed' }); });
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
    const f = api_(function () { return Drive.Files.get(folderId, { fields: 'parents' }); });
    const parents = f.parents || [];
    if (parents.indexOf(top) < 0) {
      const how = { fields: 'id,parents', addParents: top };
      if (parents.length) how.removeParents = parents.join(',');
      api_(function () { return Drive.Files.update({}, folderId, null, how); });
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
    api_(function () { return Sheets.Spreadsheets.batchUpdate(body, target.id); });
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

/** Links in the spreadsheets may only point to Drive files, or the Classroom Inbox join and QR pages. */
function isOwnLink_(url) {
  url = String(url || '');
  return /^https:\/\/drive\.google\.com\/[\w\/?=&.-]+$/.test(url) ||
    /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+$/.test(url) ||
    (url.indexOf(JOIN_PAGE + '?teacher=') === 0 && /^[\w-]+$/.test(url.slice((JOIN_PAGE + '?teacher=').length))) ||
    (url.indexOf(QR_PAGE + '#' + JOIN_PAGE + '?teacher=') === 0 && /^[\w-]+$/.test(url.slice((QR_PAGE + '#' + JOIN_PAGE + '?teacher=').length)));
}

function folderLink_(id) { return 'https://drive.google.com/drive/folders/' + id; }
function sheetLink_(id) { return 'https://docs.google.com/spreadsheets/d/' + id; }

/** A name that's safe and tidy as a Drive file or folder name. */
function safeName_(s) {
  return String(s || '').replace(/[\/\\:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100);
}

function driveUpload_(blob, folderId) {
  const file = api_(function () {
    return Drive.Files.create({ name: blob.getName(), parents: [folderId] }, blob, { fields: 'id,webViewLink' });
  });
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
        appendCells_(withLock_(function () { return toolSheet_('', tool, ''); }), chunk);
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

// ── Helpers ────────────────────────────────────────────

/** Requests of one kind: at most max a minute. */
function underRateLimit_(bucket, max) {
  const cache = CacheService.getScriptCache();
  const minuteKey = bucket + Math.floor(Date.now() / 60000);
  const perMinute = Number(cache.get(minuteKey) || 0) + 1;
  cache.put(minuteKey, String(perMinute), 120);
  return perMinute <= max;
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
  range.setRichTextValue(SpreadsheetApp.newRichTextValue().setText(csvSafe_(String(label))).setLinkUrl(url).build());
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
