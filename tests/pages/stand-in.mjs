// A stand-in for a teacher's inbox: intercepts script.google.com (and the
// googleusercontent redirect host) and answers like the Apps Script would.

export const INBOX_URL = 'https://script.google.com/macros/s/AKfyTEST123/exec';
export const SECRET = 'abcdef0123456789abcdef01';
export const KEY = SECRET;                              // the sending key (iPads get it by joining)
export const TEACHER = 'teach0123456789abcdefxyz';     // version 7's teacher key

export async function standInInbox(page, opts = {}) {
  const state = {
    version: opts.version ?? 7,
    paused: Boolean(opts.paused),
    tools: opts.tools === undefined ? ['pagepal', 'word-helper'] : opts.tools,
    joins: {},
    requests: [],
    down: false,
    joinReply: opts.joinReply || null,
    key: KEY,
    limits: { sendsPerDay: 400, sendsPerDevice: 30, joinsPerDay: 100 },
    today: { sends: 3, joins: 1 },
  };
  let n = 0;
  const status = () => ({
    ok: true, version: state.version, paused: state.paused, limits: { ...state.limits }, problems: [], today: { ...state.today },
    codes: Object.values(state.joins).map(j => ({ id: j.id, label: j.label, made: j.made, expires: j.expires, used: j.used, ipads: j.ipads })),
  });
  const handler = async route => {
    const req = route.request();
    const body = req.postData();
    state.requests.push({ method: req.method(), url: req.url(), body, contentType: req.headers()['content-type'] });
    const reply = obj => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(obj) });
    if (state.down) return route.abort('internetdisconnected');
    if (req.method() === 'GET') {
      const info = { ok: true, app: 'PagePal Inbox', version: state.version };
      if (state.tools) info.tools = state.tools;
      if (state.version >= 5) info.name = 'Classroom Inbox';
      if (state.version >= 6) info.paused = state.paused;
      return reply(info);
    }
    const data = JSON.parse(body || '{}');
    const v7 = state.version >= 7;
    if (v7 && data.action === 'admin') {
      if (data.teacherKey !== TEACHER) return reply({ ok: false, error: 'wrong-code' });
      if (data.op === 'setPaused') state.paused = !!data.paused;
      if (data.op === 'setLimits') {
        const changed = Object.keys(state.limits).some(k => data.expect && data.expect[k] !== undefined && data.expect[k] !== state.limits[k]);
        if (changed && !data.force) return reply({ ok: false, error: 'changed', limits: { ...state.limits } });
        Object.assign(state.limits, data.limits);
      }
      if (data.op === 'cancelCode') for (const k of Object.keys(state.joins)) if (state.joins[k].id === data.id) delete state.joins[k];
      if (data.op === 'cancelAllCodes') state.joins = {};
      if (data.op === 'resetSendingKey') { state.key = 'newkey' + 'x'.repeat(18); state.joins = {}; }
      return reply(status());
    }
    if (state.paused) return reply({ ok: false, error: 'paused' });
    if (data.action === 'newJoin') {
      if (v7 ? data.teacherKey !== TEACHER : data.secret !== SECRET) return reply({ ok: false, error: 'wrong-code' });
      const forever = data.days === 'forever' && state.version >= 6;
      const days = Math.max(1, Math.min(80, Number(data.days) || 7));
      const join = 'join' + n + 'xxxxxxxxxxx';
      const expires = forever ? 0 : Date.now() + days * 86400000;
      const ipads = v7 ? Number(data.ipads) || 0 : 0;
      state.joins[join] = { id: 'C0DE' + String(n).padStart(2, '0'), expires, label: data.label, made: Date.now() + n, used: 0, ipads };
      n++;
      return reply(v7 ? { ok: true, join, expires, id: state.joins[join].id, ipads } : { ok: true, join, expires });
    }
    if (data.action === 'join') {
      if (state.joinReply) return reply(state.joinReply);
      const j = state.joins[data.join];
      if (!j || (j.expires && j.expires < Date.now())) return reply({ ok: false, error: 'expired-join' });
      if (j.ipads && j.used >= j.ipads) return reply({ ok: false, error: 'code-full' });
      j.used++;
      return reply({ ok: true, key: state.key, name: j.label });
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
