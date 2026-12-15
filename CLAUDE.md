# Classroom Inbox

## Version numbers

Three separate numbers, each bumped with every change published to `main` that touches it:

- **File drop** (the student app in `drop/`): the label beside its title, `<span class="app-version">` in `drop/index.html`.
    - **Patch** (1.0.0 → 1.0.1): fixes and small wording changes.
    - **Minor** (1.0.0 → 1.1.0): new features or behaviour students will notice.
    - **Major** (1.0.0 → 2.0.0): needs a new inbox script before it works.
- **Join page** (`join/`, where class QR codes lead: "Connect to my teacher"): the label beside its title, `<span class="app-version">` in `join/index.html`. Same patch / minor / major rules as File drop.
- **Inbox script** (`apps-script/Classroom-Inbox.gs`): `UPDATE` for changes within a version (shown by Show status, and in the header comment); `VERSION` only when iPads must join again.

Mention the new version in the commit message.
