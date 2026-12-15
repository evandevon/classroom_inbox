# Classroom Inbox

The “send work to the teacher” system the student tools share. Each teacher's inbox is a Google Sheet in their own Google account, with a script attached: they run everything from that sheet (classes, class QR codes, pausing, limits), and students' work lands in their own Google Drive.

**Teacher page (set-up guide):** https://evandevon.github.io/classroom_inbox/ (GitHub Pages: Settings › Pages › Deploy from branch › `main` / root)
**Class links:** https://evandevon.github.io/classroom_inbox/join/?teacher=CODE
**QR pictures:** https://evandevon.github.io/classroom_inbox/qr/#&lt;class link&gt; (the sheet's “Show QR code” links)
**File drop (students):** https://evandevon.github.io/classroom_inbox/drop/

Plain HTML, CSS and JS modules. No build step. IT admins: start with the [security overview](#security-overview-for-it-admins).

## Tools

| Tool | Sends | Spreadsheet and files |
| --- | --- | --- |
| [PagePal](https://github.com/evandevon/PagePal) | `tool: 'pagepal'` (or no tool, from older PagePal) | `Classroom Inbox › PagePal submissions` (spreadsheet), PDFs in `› Class › Worksheet` |
| [Word Helper](https://github.com/evandevon/Word_Helper) | `tool: 'word-helper'` | `Classroom Inbox › Word Helper submissions` (spreadsheet), PDFs in `› Class` |
| [File drop](https://evandevon.github.io/classroom_inbox/drop/) (in this repo, `drop/`) | `tool: 'file-drop'` | `Classroom Inbox › File drops` (spreadsheet), files in `› Class › Date` |

**File drop.** A small web app for sending any allowed file to the teacher with no sign-in: the student types their name (each time), chooses their class (kept for the next person while the app is open; already chosen when the iPad's code covers one class), chooses files, and taps Send. Every photo or picture (except GIFs, which are often animations) is turned into a JPEG on the iPad (which also drops hidden details such as where a photo was taken), a video over the teacher's limit is shrunk on the iPad to an H.264 MP4 that fits (WebCodecs, through [Mediabunny](https://mediabunny.dev); iPadOS 17 or later), and everything else is sent as it is. The inbox checks each file again and replies with a reason the student sees if it's refused. The teacher sets the biggest file of each kind (pictures, documents, audio, videos, projects; 0 = not taken) in the sheet's **Settings** tab, up to 25 MB a file. An iPad connects with **any existing class QR code**: in Safari it's already connected if it joined for PagePal or Word Helper; added to the Home Screen it keeps its own storage, so it's connected once there with **Scan class QR code** (a photo of the code) or by pasting the class link.

**Classes and groups.** The teacher lists classes in the sheet's **Classes** tab, each with an optional **group**. Each group gets its own spreadsheets and folder inside Classroom Inbox (classes with no group use the main ones), so work can be kept apart, for example by year or for a colleague's classes. Groups are invisible to students: they only ever see class names.

**Shared iPads.** A class code can cover **all classes**, **one group**, or **one class**. Joining adds a *membership* to the device instead of replacing what it had, so one iPad set can serve many classes; students choose their class when they send. Before sending, the tools ask the inbox for the membership's current class list, so classes the teacher adds, renames or removes in the sheet appear or go by themselves. It all lives in `localStorage['pagepal.settings']`, shared by the join page, PagePal and Word Helper (same website): `memberships` is `[{url, secret, scope, label, classes: [{id, name}], checked}, …]` (`secret` is the sending key; `scope` is `all`, `group:<name>` or `class:<id>`), `lastClass` is the class used last, and `deviceId` is the browser's random ID. The same `js/classes.js` is used in each tool (Word Helper has a copy of its logic in `wh.js`). Memberships are removed in PagePal or Word Helper Settings. File drop uses the same memberships and classes.

**Adding a tool:** add one entry to `TOOLS` in `apps-script/Classroom-Inbox.gs` (folder, headings, how a submission becomes a row) and one to `KNOWN_TOOLS` in `js/tools.js` (name, address, icon). The tool sends `{action: 'submit', tool: '<key>', secret, classId, student, device, …}` and reads its classes from `localStorage['pagepal.settings']`.

---

## Security overview for IT admins

A plain account of what Classroom Inbox and its student tools (PagePal, Word Helper) do with student information, the controls in place, and the risks that remain. Everything here can be checked in the source code in these three public repositories.

### What it is

- **Three static websites** on GitHub Pages, all at `https://evandevon.github.io`: PagePal (worksheets), Word Helper (writing), and Classroom Inbox (the set-up guide, the join page students open from a class QR code, the page that draws class QR codes, and File drop, for sending files). They're plain HTML and JavaScript files with no server code, no build step, no accounts, no advertising, no analytics or tracking, no cookies, and no AI services. Third-party libraries are copied into the repositories, not loaded from other sites ([PagePal's list, with versions and licences](https://github.com/evandevon/PagePal/blob/main/lib/README.md)).
- **One inbox per teacher:** a Google Apps Script (`apps-script/Classroom-Inbox.gs`) attached to a Google Sheet in the teacher's own Google account, deployed as a web app that runs as the teacher. In a Department school that is the teacher's `@education.nsw.gov.au` Google Workspace account. There is no central server, and the developer never receives student data.

### What information is involved, and where it goes

| Information | Where it's kept | Where it goes |
| --- | --- | --- |
| Worksheets, answers, drawings, writing, the student's name (first name and initial is asked for), the worksheet name, usage stats | In the browser on the iPad (IndexedDB / localStorage) | Nowhere, until a student presses **Send to teacher** |
| The list of classes this iPad has joined, with the sending key | The iPad's browser | Used only to send to that inbox |
| A random ID for the iPad's browser (e.g. `ipad-3f2a…`) | The iPad's browser | Sent with each submission, used only to count sends per iPad per day; the inbox keeps it in a daily counter that resets each day, and never writes it to a spreadsheet |
| A submission: name, class, worksheet, answers or writing, stats (time working, words typed/spoken/suggested, words listened to or looked up), and a PDF of the page | The teacher's Google Drive: one spreadsheet per tool, PDFs in folders by class | Only the teacher's own inbox (their Apps Script) |
| A File drop: the name typed, the class, the file and its original name and size | The teacher's Google Drive: the File drops spreadsheet, files in folders by class, then day | Only the teacher's own inbox. Nothing is kept on the iPad after sending |

Speech, reading, display, turning photos into JPEGs and shrinking videos happen **on the iPad**: reading words aloud (speech synthesis), reading text from photos (Tesseract, on-device), showing PDFs and Word documents, and reading QR codes.

### Outside services the tools contact

| Service | When | What it receives |
| --- | --- | --- |
| GitHub Pages (US) | Loading the sites | Ordinary web requests for the code files (IP address, browser). No student data. |
| Google: the teacher's Apps Script, Sheets and Drive | Joining, checking the class list, sending work | The submission, sent only to the teacher's own inbox in their Google account |
| Apple (Safari) or Google (Chrome) speech recognition | Only when a student uses **Talk** (dictation) | The student's voice, processed by the browser maker's speech service, as with any dictation on the device |
| Datamuse and the Free Dictionary API (US) | Word Helper word suggestions and definitions for unusual words | Single words only, never names or sentences. Can be switched off in Word Helper Settings (“Look up unusual words online”) |
| Google Drive API, or the web address of a PDF | Only if a teacher gives students a worksheet link (QR code) to a file online | A request for that file. (The Drive route needs a Google API key, which isn't configured at present.) |

### Controls in place

- **Run only from the teacher's own sheet.** Since version 8 there is no teacher password and no way to manage the inbox through its web address. Classes, class codes, pausing, limits and disconnecting are all done in the teacher's Google Sheet, so they're protected by the teacher's Google sign-in (and the Department's sign-in rules). Anyone the teacher shares the sheet with as an editor can do the same, so it should be shared with care.
- **One sending key for devices.** The **sending key** lets a device send work and fetch the current list of class names, nothing else. Devices get it by joining. It is never in a QR code or link.
- **Class codes, not keys, on display.** A class QR code or link holds a join code that the teacher makes in the sheet. Each code covers all classes, a group, or one class; can expire (1 day to 10 weeks, or never until cancelled); and can be limited to a number of iPads (e.g. 1 per code, or 30). Ticking Cancel, or deleting its row, stops it within a minute. At most 30 codes work at once (20 that never expire).
- **Limits**, all changeable by the teacher in the sheet's **Settings** tab:
  - sends per day for the whole inbox (default 400): a hard ceiling, the backstop;
  - sends per iPad per day (default 30): a fair-use limit using the iPad's random ID. Clearing website data makes a new ID, so a technically capable person can reset it, but not the daily total;
  - joins per day (default 100);
  - 60 joins and sends a minute, and 240 class-list checks a minute (fixed).
  When a limit is reached the time is noted in the Settings tab.
- **Narrow Google permissions** (`appsscript.json`): `spreadsheets.currentonly` (its own sheet only), `drive.file` (only files and folders it creates), and `script.container.ui` (its menu and messages in its own sheet). It has no permission to connect to anything outside Google (no `script.external_request`): it reaches Drive and Sheets through Apps Script's built-in Drive and Sheets API services. It cannot open the teacher's other files, email, or calendar.
- **Nothing can be read back** through the web address. It answers “am I working, which version”, and devices with the sending key can get the names of the classes their code covers. Students can send, never read work.
- **Incoming files are checked by their contents**, not their names: JPEG, PNG or PDF only (MP3/M4A/WAV for a future recording tool), 5 MB at most. Anything else is refused and noted.
- **File drop takes only a fixed list of file types**, each checked by its contents: JPEG and GIF pictures; PDF, Word, Excel, PowerPoint (not the macro versions), Pages, Keynote, Numbers, RTF, text and CSV; MP3, M4A and WAV; MP4, MOV and WebM; and projects from Scratch, ScratchJr, mBlock, Cutout Animator (`.cutz`), Frame by Frame (`.smz`), Procreate, LEGO SPIKE, Minecraft Education, micro:bit (`.hex`), STL, 3MF, OBJ and USDZ. Programs, scripts, web pages, SVG files and older Office formats are refused, and zip files are refused unless they hold only pictures (an image sequence). Zip-based files (Word, Scratch, Pages…) are opened far enough to list what's inside, and refused if anything inside is a program, script, web page, archive or macro (`vbaProject.bin`), or has a path that climbs out of its folder. `.cutz` and `.smz` files may hold only the parts Cutout Animator and Frame by Frame write. Sizes per kind are set in the Settings tab, never more than 25 MB a file; refused files leave no file and no row.
- **No formulas in the spreadsheets.** All text is written as text through the Sheets API, and text that starts like a formula gets an invisible character so it stays text if downloaded as CSV. Links in the sheets point only to Drive files the script made, or to the Classroom Inbox join and QR pages.
- **Content Security Policy** on every page: only each site's own scripts can run (no inline scripts or handlers), and each site can only connect where listed above. PagePal allows WebAssembly (for on-device text reading) and connections to any `https:` address (so worksheets can be opened from any web link). Inline styles are allowed (layout only). Pages send no referrer information.
- **Shared iPads:** worksheets stay on the device until deleted. Students can delete one (trash can), and **Settings › Clear old worksheets** removes them all, naming any not yet sent first.
- **Copies of the sheet start fresh:** a copied sheet (for example from a template) gets a new sending key and its own folders. Nothing of the original's access is carried over.
- **The QR page never sees the inbox.** The sheet's “Show QR code” link puts the class link after `#` in the address, which browsers never send to a server; the page only draws it, and its security policy allows it no connections at all.

### Switches for the teacher

From the **Classroom Inbox** menu in the sheet, or the sheet's tabs:

| Switch | Effect |
| --- | --- |
| Cancel one class code (tick Cancel, or delete its row), or all | No more iPads can join with it; joined iPads keep sending |
| Remove a class from the Classes tab | Joined iPads stop offering it within a minute or so; work for it is refused |
| Pause / Resume (Settings › Inbox) | Nothing is received or joined; students are told the inbox is turned off |
| Disconnect every iPad | A new sending key; every class code cancelled; every iPad must join again |
| Turn off for good | Apps Script › Deploy › Manage deployments › Archive. The web address stops working. Optionally remove the script's access at myaccount.google.com/connections. The sheets and PDFs stay until deleted |

### If something goes wrong

- **A class QR code or link is shared beyond the class:** cancel that code. Joined iPads are unaffected.
- **A device is lost, or a sending key may have been copied:** Disconnect every iPad, then make a new class code.
- **Unwanted submissions are arriving:** Pause, look at the spreadsheet, then Disconnect every iPad if needed. Lower the limits.
- **A suspicious file arrives:** open it in Google Drive's viewer rather than downloading it.
- **Someone who shouldn't have it can edit the sheet:** remove them in the sheet's Share settings, then Disconnect every iPad if needed.

### Known limitations and remaining risks

- **The inbox web address accepts requests from anyone on the internet.** That's what lets iPads send without students signing in. Protection comes from the keys, join codes and limits above, not from network restrictions. Apps Script doesn't reveal the caller's IP address, so requests can't be limited to the school network.
- **Devices are not individually identified.** The sending key is shared by every device that joined; a technically capable person could copy it from a device's browser storage and send work to any of the teacher's classes, or list their class names (but not read work). The class a code covers decides what a device is offered, not what it is allowed. Disconnect every iPad replaces the key.
- **Students are not authenticated.** The name on a submission is whatever the student typed.
- **File drop accepts real documents, and documents can carry risks of their own** (for example a link inside a PDF, or an object embedded in a Word file). The checks keep out programs, scripts, macros and archives; they aren't a virus scanner. Open files in Google Drive's viewer, which also scans files for known malware, rather than downloading them.
- **Big files depend on Google's limits.** One request to an Apps Script carries about 50 MB at most, so File drop stops at 25 MB a file. Test the biggest size you plan to allow on your own inbox; if big files fail, lower the limit in the Settings tab (or `MAX_DROP_MB` in the script).
- **It depends on the Department's Google settings.** If Apps Script, or web apps that allow anonymous access, are switched off for the teacher's account, the inbox stops receiving work. No data is lost.
- **Setup shows Google's “unverified app” warning,** because each teacher's script is their own copy and isn't published through Google's verification. Admins can mark the script as trusted in the Google Admin console (API controls) instead.
- **The code is hosted on the maintainer's GitHub account.** Whoever controls those repositories controls what runs on student devices. Every change is public in the repository history. The account should use two-factor sign-in, and `main` can be protected so changes go through a review. Moving the repositories to a school- or Department-controlled organisation would remove this dependency.
- **Some services are overseas:** GitHub Pages, the browser makers' speech recognition, and Word Helper's word lookups. None receive names or submissions, but dictated audio contains whatever the student says.
- **Browser-delivered security headers are limited on GitHub Pages:** the security policy is set in the page itself, so it can't stop other sites from framing these pages (`frame-ancestors` needs a server header).
- **No automatic deletion.** Submissions stay in the teacher's Drive, and worksheets on an iPad, until someone deletes them. Clearing them at the end of each term is recommended.

### Checking it yourself

- The inbox script, with a plain-English summary at the top: [`apps-script/Classroom-Inbox.gs`](apps-script/Classroom-Inbox.gs), and its permissions in [`apps-script/appsscript.json`](apps-script/appsscript.json).
- Each page's security policy is the `Content-Security-Policy` tag at the top of its HTML.
- Automated tests run the script against stand-in Google services (keys, limits, cancelling, copies, no formulas) and the pages in a browser with a policy-violation recorder: see [Tests](#tests).
- Parents: a draft collection notice and consent wording is in [`docs/parent-notice.md`](docs/parent-notice.md), for the school to adapt.

---

## How the inbox works

- **Set-up:** from a template sheet (**Make a copy**, then **Classroom Inbox › Set up or update**), or by hand: paste `apps-script/Classroom-Inbox.gs` into Extensions › Apps Script, replace `appsscript.json`, add the Google Sheets API and Drive API services, run `setup`. Then deploy a web app (Execute as: Me, Access: Anyone). Updating is Manage deployments › pencil › New version, so the address and QR codes stay the same. The template link goes in `js/config.js` (`TEMPLATE_COPY_URL`); make the template in a fresh sheet with `prepareTemplate` (never run Set up in it).
- **The sheet** (the one the script is attached to). Every tab starts with a title and instructions (rows 1–6), headings in row 7.
  - **Start here**: what everything is, the set-up steps, what to do if something goes wrong.
  - **Classes**: Class, Group, Class ID (made by the script; kept when a class is renamed), Notes (e.g. two classes with the same name in a group).
  - **Class codes**: the teacher types Joins to (a drop-down of All classes, each group, each class), Joins for (1 day to 1 term, or Forever) and iPad limit, then **Classroom Inbox › Make class codes** fills in Status, Code, a **Show QR code** link, the class link, Made, Expires and iPads joined. Tick Cancel, or delete the row, to stop a code.
  - **Settings**: Inbox On/Paused, the three daily limits (read at most once a minute), the web app address (filled in on deploying; the script also asks for it if Google gives it the test address), then File drop's size for each kind in MB (pictures, documents, audio, videos, projects; 0 = not taken; at most `MAX_DROP_MB`, 25). The File drop rows come after the address so a sheet set up before update 5 keeps every row in place; until Set up or update runs, the default sizes apply.
  - **Tools**: a row per group and tool, with links and counts.
  - The **Classroom Inbox** menu: Make class codes, Show status, Pause inbox, Resume inbox, Cancel all class codes, Disconnect every iPad, Set up or update.
- **Permissions:** `spreadsheets.currentonly`, `drive.file`, `script.container.ui`. Other spreadsheets and folders are handled through the Drive (v3) and Sheets (v4) advanced services, which `drive.file` allows for files the script created; no `UrlFetchApp`, so no external-request permission. Name the Apps Script project "Classroom Inbox" so Google's consent screen shows that name. Folders are remembered by ID, so the teacher can rename or move the Classroom Inbox folder.
- **Requests:** all are POSTs with a JSON body and no Content-Type header, which avoids a CORS pre-flight. There are no management requests: the sheet does all of that.
  - `{action:'join', join}` → `{ok, key, scope, label, classes: [{id, name}]}`
  - `{action:'classes', secret, scope}` → `{ok, scope, label, classes}`
  - `{action:'submit', tool, secret, classId, student, device, …}` → `{ok, warnings}`. The class name and group come from the Classes tab, by ID.
  - `{action:'drop-info', secret}` → `{ok, maxMb, kinds: {picture: {mb, types}, document, audio, video, project}}`: what File drop may send. An inbox before update 5 answers `bad-request`, and File drop says the inbox needs updating.
  - `{action:'submit', tool:'file-drop', secret, classId, student, file: {name, base64}, device, shrunkFrom?, convertedFrom?}` → `{ok, kind}`, or `{ok:false, error:'refused', reason}` with a sentence for the student. Like the other tools, a class in a group goes to that group's File drops.
  - `GET` → `{ok, app:'PagePal Inbox', name:'Classroom Inbox', version, tools, paused}`. `app` stays `PagePal Inbox` because Word Helper checks it.
- **Errors:** `refused` (File drop, with a `reason`), `wrong-code`, `expired-join`, `code-full`, `no-class`, `limit`, `paused`, `busy`, `too-big`, `bad-request`, `bad-reply`, `server`, `network`.
- **Class link:** `?teacher=CODE`, where CODE is base64url JSON `{n, u, j, x}`: what it joins to, the inbox address, the join code, and the expiry (0 = until cancelled). Older links with a key in them (`{n, u, k}`) are treated as expired.
- **Files:** each tool lists the slots it uses (`files` in `TOOLS`), and each slot takes one kind of file, checked by its first bytes, 5 MB at most: `image` (JPEG or PNG), `pdf`, `audio` (MP3, M4A or WAV; ready for a recording tool).
- **Update 7** gives File drop classes: the student chooses one, and files go to `File drops › Class › Date`, with a Class column in the spreadsheet (and to the class's group's File drops). The spreadsheet from updates 5–6, which has no Class column, is renamed “File drops (before classes)” and kept; a new “File drops” spreadsheet is made. Update the same way.
- **Update 6** adds project files from more apps (Cutout Animator, Frame by Frame, ScratchJr, Procreate, LEGO SPIKE, Minecraft Education, micro:bit, USDZ), GIFs (sent as they are, as they're often animations), WebM video and zips of pictures. It also lets SVG pictures inside projects through (Scratch costumes are SVG). Update the same way as update 5.
- **Upgrading to update 5 (File drop):** paste the new script, run **Set up or update** (it adds the File drop spreadsheet, folder and Settings rows, and keeps the sending key, so joined iPads and existing class codes keep working), then Manage deployments › pencil › New version, so the web address stays the same.
- **Upgrading:** to version 8, setup makes a new sending key, deletes the teacher key and every old class code (so every iPad joins again), lists the classes from the old codes in the new Classes tab, and keeps the Settings values and the folders and spreadsheets where they were (they become the “no group” ones). From version 4, setup also moves the old tool folders into Classroom Inbox once, copies the old `Submissions` tab rows into the PagePal spreadsheet and renames the tab `PagePal (before v5)`. Progress is saved after every step, so a setup that stops part-way is safe to run again.

## Files

```
index.html               Teacher page: set-up guide, checking an inbox, turning off
join/index.html          Where class QR codes lead: joins this browser to the code's classes
qr/index.html            Draws a class link from the sheet as a printable QR code
drop/index.html          File drop: students send files (own Home Screen app: manifest.webmanifest)
css/site.css
js/boot.js               "The page didn't start" message
js/fresh.js              Reloads the join page or File drop once if version.json names a newer version (GitHub Pages lets browsers keep old copies for 10 minutes)
version.json             The join page's and File drop's current versions, and the files to fetch afresh
js/config.js             The template sheet's Make-a-copy link
js/teacher.js            Teacher page logic
js/join.js               Join page logic
js/qr-page.js            QR page logic
js/qr-draw.js            QR code as SVG and PNG
js/links.js              Class link encoding/decoding (pure, unit-tested)
js/inbox.js              Talking to the inbox; reading/saving pagepal.settings
js/classes.js            The device's memberships and classes (same file in PagePal; logic copied in Word Helper)
js/tools.js              Known tools (name, address, icon, where work goes)
js/drop.js               File drop page logic
js/drop-files.js         File drop's decisions: what each file needs, video sizes (pure, unit-tested)
js/photo.js              Pictures → JPEG, made smaller to fit
js/video-shrink.js       Videos → smaller MP4 (WebCodecs, through Mediabunny)
js/qr-photo.js           Reading a class QR code from a photo
lib/qrcode.js            qrcode-generator 2.0.4, MIT, © Kazuhiko Arase
lib/jsQR.js              jsQR 1.4.0, Apache-2.0 (lib/jsQR.LICENSE); same copy as PagePal
lib/mediabunny.min.mjs   Mediabunny 1.66.5, MPL-2.0 (lib/mediabunny.LICENSE), with lib/mediabunny.worker.js
icons/
apps-script/             Classroom-Inbox.gs (version 8) and appsscript.json
docs/parent-notice.md    Draft collection notice and consent wording for parents
tests/                   node --test: the script against stand-in Google services; links; classes
tests/pages/             Playwright: teacher, join, QR and File drop pages against a stand-in inbox
tests/fixtures/          A short video, a picture, and Cutout Animator and Frame by Frame files for the File drop tests
```

## Tests

```
npm install
npm test                       # script + links + classes + File drop decisions (Node 20+)
npx playwright install chromium   # once
npm run test:pages             # or: CHROME_PATH=/usr/bin/google-chrome npm run test:pages
```

The video-shrinking test needs a browser that can make H.264 (Google Chrome. Where the browser can't, the test checks the "can't make videos smaller" message instead).
