const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/study');

const DB = 'studydb000000000000000000000000a';
const ENV = { NOTION_TOKEN: 'tok', WIDGET_KEY: 'secret', STUDY_DB_ID: DB };
const ID = (c) => c.repeat(32);
const item = (id, name, o = {}) => ({ id, parent: { database_id: DB }, properties: {
  '과제': { title: [{ plain_text: name }] }, '분야': { select: o.field ? { name: o.field } : null },
  '단계': { select: o.stage ? { name: o.stage } : null }, '완료': { checkbox: !!o.done },
  '튜토리얼': { url: o.tut || null }, '날짜': { date: { start: '2026-12-10' } },
} });
function fake(seed) {
  const pages = [...seed], calls = [];
  const ok = (d) => ({ ok: true, status: 200, json: async () => d });
  const fetch = async (url, opt) => {
    const path = url.replace('https://api.notion.com/v1', '');
    const body = opt.body ? JSON.parse(opt.body) : undefined;
    calls.push({ method: opt.method, path, body });
    let m;
    if (path === `/databases/${DB}/query`) return ok({ results: pages.filter((p) => p.parent.database_id === DB), has_more: false });
    if (opt.method === 'GET' && (m = path.match(/^\/pages\/(\w+)$/))) return ok(pages.find((x) => x.id === m[1]));
    if (opt.method === 'PATCH' && (m = path.match(/^\/pages\/(\w+)$/))) { const p = pages.find((x) => x.id === m[1]); Object.assign(p.properties, body.properties); return ok(p); }
    throw new Error('unexpected ' + path);
  };
  return { fetch, calls };
}
const run = (req, n) => new Promise((resolve) => {
  const res = { statusCode: 200, setHeader() {}, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
  handler({ headers: { 'x-widget-key': 'secret' }, ...req }, res, { env: ENV, fetch: n.fetch });
});

test('rejects a wrong key', async () => {
  const n = fake([]);
  const r = await run({ method: 'GET', url: '/api/study?date=2026-12-10', headers: { 'x-widget-key': 'no' } }, n);
  assert.equal(r.status, 401);
  assert.equal(n.calls.length, 0);
});

test('GET lists that day\'s study items', async () => {
  const n = fake([item(ID('a'), '노드 기초', { field: 'Blender', stage: '1단계', tut: 'https://yt/x' })]);
  const r = await run({ method: 'GET', url: '/api/study?date=2026-12-10' }, n);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.items, [{ id: ID('a'), name: '노드 기초', field: 'Blender', stage: '1단계', done: false, tutorial: 'https://yt/x' }]);
  assert.deepEqual(n.calls[0].body.filter, { property: '날짜', date: { equals: '2026-12-10' } });
  assert.equal((await run({ method: 'GET', url: '/api/study?date=x' }, n)).status, 400);
});

test('POST toggles done only on pages of the study DB', async () => {
  const other = { id: ID('b'), parent: { database_id: 'zz' }, properties: {} };
  const n = fake([item(ID('a'), 'x'), other]);
  let r = await run({ method: 'POST', url: '/api/study', body: { id: ID('a'), done: true } }, n);
  assert.equal(r.status, 200);
  assert.equal(r.body.done, true);
  assert.equal((await run({ method: 'POST', url: '/api/study', body: { id: ID('b'), done: true } }, n)).status, 403);
  assert.equal((await run({ method: 'POST', url: '/api/study', body: { id: ID('a'), done: 'y' } }, n)).status, 400);
});
