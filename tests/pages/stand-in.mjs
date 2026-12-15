// A stand-in for a teacher's inbox (version 8): intercepts script.google.com
// (and the googleusercontent redirect host) and answers like the Apps Script would.

export const INBOX_URL = 'https://script.google.com/macros/s/AKfyTEST123/exec';
export const KEY = 'abcdef0123456789abcdef01';      // the sending key (iPads get it by joining)
export const SECRET = KEY;

export const CLASSES = [
  { id: 'c00000001', name: 'Mr Evans 3/4B', group: '' },
  { id: 'c00000002', name: 'Ms K 5/6', group: '2027' },
  { id: 'c00000003', name: 'Art', group: '2027' },
];

export async function standInInbox(page, opts = {}) {
  const state = {
    version: opts.version ?? 8,
    paused: Boolean(opts.paused),
    tools: opts.tools === undefined ? ['pagepal', 'word-helper'] : opts.tools,
    classes: (opts.classes || CLASSES).map(c => ({ ...c })),
    // join code → {scope, label, expires, used, ipads}
    joins: { join0xxxxxxxxxxx: { scope: 'class:c00000001', label: 'Mr Evans 3/4B', expires: Date.now() + 86400000, used: 0, ipads: 0 }, ...(opts.joins || {}) },
    requests: [],
    drops: [],      // File drop sends that arrived
    refuse: '',     // File drop: refuse every file with this reason
    dropKinds: opts.dropKinds || {
      picture: { mb: 10, types: ['jpg', 'jpeg', 'gif'] },
      document: { mb: 10, types: ['pdf', 'docx', 'xlsx', 'pptx', 'pages', 'key', 'numbers', 'rtf', 'txt', 'csv'] },
      audio: { mb: 10, types: ['mp3', 'm4a', 'wav'] },
      video: { mb: 25, types: ['mp4', 'm4v', 'mov', 'webm'] },
      project: { mb: 10, types: ['sb3', 'mblock', 'cutz', 'sjr', 'procreate', 'llsp3', 'llsp', 'mcworld', 'usdz', 'hex', 'smz', 'zip', 'stl', '3mf', 'obj'] },
    },
    down: false,
    key: KEY,
  };
  const pick = scope => {
    const list = scope === 'all' ? state.classes
      : scope.startsWith('group:') ? state.classes.filter(c => c.group.toLowerCase() === scope.slice(6))
        : state.classes.filter(c => 'class:' + c.id === scope);
    return list.map(c => ({ id: c.id, name: c.name }));
  };
  const handler = async route => {
    const req = route.request();
    const body = req.postData();
    state.requests.push({ method: req.method(), url: req.url(), body, contentType: req.headers()['content-type'] });
    const reply = obj => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(obj) });
    if (state.down) return route.abort('internetdisconnected');
    if (req.method() === 'GET') {
      return reply({ ok: true, app: 'PagePal Inbox', name: 'Classroom Inbox', version: state.version, tools: state.tools, paused: state.paused });
    }
    const data = JSON.parse(body || '{}');
    if (state.paused) return reply({ ok: false, error: 'paused' });
    if (data.action === 'join') {
      const j = state.joins[data.join];
      if (!j || (j.expires && j.expires < Date.now())) return reply({ ok: false, error: 'expired-join' });
      if (j.ipads && j.used >= j.ipads) return reply({ ok: false, error: 'code-full' });
      j.used++;
      return reply({ ok: true, key: state.key, scope: j.scope, label: j.label, classes: pick(j.scope) });
    }
    if (data.action === 'classes') {
      if (data.secret !== state.key) return reply({ ok: false, error: 'wrong-code' });
      return reply({ ok: true, scope: data.scope, label: data.scope === 'all' ? 'All classes' : data.scope, classes: pick(data.scope) });
    }
    // File drop (update 5): an inbox without it answers bad-request, like the real one.
    if (data.action === 'drop-info' && state.tools.includes('file-drop')) {
      if (data.secret !== state.key) return reply({ ok: false, error: 'wrong-code' });
      return reply({ ok: true, maxMb: 25, kinds: state.dropKinds });
    }
    if (data.action === 'submit' && data.tool === 'file-drop' && state.tools.includes('file-drop')) {
      if (data.secret !== state.key) return reply({ ok: false, error: 'wrong-code' });
      state.drops.push(data);
      if (state.refuse) return reply({ ok: false, error: 'refused', reason: state.refuse });
      return reply({ ok: true, kind: 'document' });
    }
    return reply({ ok: false, error: 'bad-request' });
  };
  await page.route('https://script.google.com/**', handler);
  await page.route('https://script.googleusercontent.com/**', handler);
  return state;
}

export function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64url(s) {
  return JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}
