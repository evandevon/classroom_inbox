# Classroom Inbox

## Version numbers

Three separate numbers, each bumped with every change published to `main` that touches it:

- **File drop** (the student app in `drop/`): in three places that must match (`npm test` checks): the label beside its title (`<span class="app-version">` in `drop/index.html`), `data-version` on its `<html>` tag, and `"drop"` in `version.json`.
    - **Patch** (1.0.0 → 1.0.1): fixes and small wording changes.
    - **Minor** (1.0.0 → 1.1.0): new features or behaviour students will notice.
    - **Major** (1.0.0 → 2.0.0): needs a new inbox script before it works.
- **Join page** (`join/`, where class QR codes lead: "Connect to my teacher"): the same three places in `join/index.html` and `"join"` in `version.json`. Same patch / minor / major rules as File drop.
- **Inbox script** (`apps-script/Classroom-Inbox.gs`): `UPDATE` for changes within a version (shown by Show status, and in the header comment); `VERSION` only when iPads must join again.

Mention the new version in the commit message.

## Fresh pages after an update

GitHub Pages lets browsers keep pages and files for up to 10 minutes. `js/fresh.js` (loaded first by the join page and File drop) compares the page's `data-version` with `version.json`; if `version.json` is newer, it re-fetches the page and every file in `version.json`'s `"files"` list, then reloads once. So:

- Bump the version in `version.json` along with the page, or iPads keep the old copy for up to 10 minutes.
- When you add or remove a file in `js/` or `css/`, update `"files"` in `version.json` (`npm test` fails until you do).
