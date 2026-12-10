const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/folders');

const FOLD = 'folddb0000000000000000000000000a';
const PROJ = 'projdb0000000000000000000000000a';
const ENV = { NOTION_TOKEN: 'tok', WIDGET_KEY: 'secret', FOLDER_DB_ID: FOLD, PROJECT_DB_ID: PROJ };

const folder = (id, name, color, projects, icon) => ({
  id, url: 'https://www.notion.so/' + id, icon: icon || null,
  properties: {
    '이름': { type: 'title', title: [{ plain_text: name }] },
    '색': { type: 'select', select: color ? { name: color } : null },
    '프로젝트': { type: 'relation', relation: projects.map((id) => ({ id })) },
  },
});
const project = (id, name, stage, opts = {}) => ({
  id, url: 'https://www.notion.so/' + id,
  properties: {
    '이름': { type: 'title', title: [{ plain_text: name }] },
    '단계': { type: 'status', status: { name: stage } },
    '마감일': { type: 'date', date: opts.deadline ? { start: opts.deadline } : null },
    '할 일': { type: 'relation', relation: (opts.tasks || []).map((id) => ({ id })) },
    '진행률': { type: 'rollup', rollup: { type: 'number', number: opts.rollup ?? null } },
  },
});

function run(folders, projects, headers = { 'x-widget-key': 'secret' }) {
  const calls = [];
  const fetch = async (url, opt) => {
    calls.push({ url, method: opt.method });
    const results = url.includes(FOLD) ? folders : projects;
    return { ok: true, status: 200, json: async () => ({ results, has_more: false }) };
  };
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
  return handler({ method: 'GET', url: '/api/folders', headers }, res, { env: ENV, fetch }).then(() => ({ res, calls }));
}

test('rejects a wrong key', async () => {
  const { res, calls } = await run([], [], { 'x-widget-key': 'nope' });
  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('folders carry their projects (done ones too) and an average percent', async () => {
  const { res } = await run(
    [folder('f1', '3D · 블렌더', '3D', ['p1', 'p2'], { type: 'emoji', emoji: '🧊' }), folder('f2', '기획', '기획', [])],
    [project('p1', '한옥 방', '제작', { tasks: ['t1', 't2'], rollup: 0.5, deadline: '2027-01-05' }),
     project('p2', '네온 방', '완료'), project('p3', '다른 것', '기획')],
  );
  assert.equal(res.statusCode, 200);
  const [a, b] = res.body.folders;
  assert.deepEqual([a.name, a.color, a.icon, a.url], ['3D · 블렌더', '3D', '🧊', 'https://www.notion.so/f1']);
  assert.deepEqual(a.projects.map((p) => [p.name, p.percent, p.done, p.url]), [
    ['한옥 방', 50, false, 'https://www.notion.so/p1'],
    ['네온 방', 100, true, 'https://www.notion.so/p2'],
  ]);
  assert.equal(a.projects[0].deadline, '2027-01-05');
  assert.equal(a.percent, 75);
  assert.equal(a.active, 1);
  assert.deepEqual([b.name, b.percent, b.projects.length, b.icon], ['기획', 0, 0, null]);
});

test('external icon becomes its url', async () => {
  const { res } = await run([folder('f1', 'x', null, [], { type: 'external', external: { url: 'https://img/x.png' } })], []);
  assert.equal(res.body.folders[0].icon, 'https://img/x.png');
});

// 쓰기용 가짜 노션
function fakeWrite(seed) {
  const pages = [...seed], calls = [];
  const ok = (d) => ({ ok: true, status: 200, json: async () => d });
  const fetch = async (url, opt) => {
    const path = url.replace('https://api.notion.com/v1', '');
    const body = opt.body ? JSON.parse(opt.body) : undefined;
    calls.push({ method: opt.method, path, body });
    let m;
    if (opt.method === 'GET' && (m = path.match(/^\/pages\/(\w+)$/))) {
      const p = pages.find((x) => x.id === m[1]);
      return p ? ok(p) : { ok: false, status: 404, json: async () => ({ message: 'nf' }) };
    }
    if (opt.method === 'POST' && path === '/pages') { const p = { id: 'n'.repeat(32), url: 'https://www.notion.so/new', parent: body.parent, properties: body.properties }; pages.push(p); return ok(p); }
    throw new Error('unexpected ' + opt.method + ' ' + path);
  };
  return { fetch, calls };
}
function post(body, n) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, setHeader() {}, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
    handler({ method: 'POST', url: '/api/folders', headers: { 'x-widget-key': 'secret' }, body }, res, { env: ENV, fetch: n.fetch });
  });
}
const FID = 'f'.repeat(32);
const fpage = { id: FID, parent: { database_id: FOLD }, properties: {} };

test('addProject creates a 기획 project inside the folder', async () => {
  const n = fakeWrite([fpage]);
  const r = await post({ action: 'addProject', folder: FID, name: '  새 릴스 ', deadline: '2027-01-03' }, n);
  assert.equal(r.status, 200);
  const c = n.calls.find((x) => x.method === 'POST');
  assert.equal(c.body.parent.database_id, PROJ);
  assert.equal(c.body.properties['이름'].title[0].text.content, '새 릴스');
  assert.deepEqual(c.body.properties['단계'], { status: { name: '기획' } });
  assert.deepEqual(c.body.properties['폴더'], { relation: [{ id: FID }] });
  assert.deepEqual(c.body.properties['마감일'], { date: { start: '2027-01-03' } });
  assert.deepEqual([r.body.name, r.body.stage, r.body.percent, r.body.done, r.body.url], ['새 릴스', '기획', 10, false, 'https://www.notion.so/new']);
});

test('addProject refuses empty names, bad dates and pages outside the folder DB', async () => {
  const other = { id: 'e'.repeat(32), parent: { database_id: PROJ }, properties: {} };
  const n = fakeWrite([fpage, other]);
  assert.equal((await post({ action: 'addProject', folder: FID, name: ' ' }, n)).status, 400);
  assert.equal((await post({ action: 'addProject', folder: FID, name: 'a', deadline: '내일' }, n)).status, 400);
  assert.equal((await post({ action: 'addProject', folder: 'e'.repeat(32), name: 'a' }, n)).status, 403);
  assert.equal((await post({ action: 'addProject', folder: '../x', name: 'a' }, n)).status, 400);
  assert.equal(n.calls.filter((x) => x.method === 'POST').length, 0);
});
