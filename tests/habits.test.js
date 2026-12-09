const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/habits');
const { weekDates, habitNames, buildWeek } = require('../api/_lib');

const SCHEMA = { properties: {
  '제목': { type: 'title' }, '날짜': { type: 'date' }, '한 줄': { type: 'rich_text' },
  '콩이 산책': { type: 'checkbox' }, '물 500ml': { type: 'checkbox' },
  '일기': { type: 'checkbox' }, '스텝퍼 500개 이상': { type: 'checkbox' },
} };
const page = (id, date, checks = {}) => ({ id, properties: {
  '날짜': { date: { start: date } },
  ...Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, { checkbox: v }])),
} });

// 노션을 흉내 내는 가짜 fetch. 호출 기록을 남긴다.
function fakeNotion(pages = []) {
  const calls = [];
  const fetch = async (url, opt) => {
    const body = opt.body ? JSON.parse(opt.body) : undefined;
    calls.push({ method: opt.method, path: url.replace('https://api.notion.com/v1', ''), body, auth: opt.headers.Authorization });
    const ok = (d) => ({ ok: true, status: 200, json: async () => d });
    if (opt.method === 'GET') return ok(SCHEMA);
    if (url.endsWith('/query')) {
      const [a, b] = body.filter.and.map(f => f.date.on_or_after || f.date.on_or_before);
      return ok({ results: pages.filter(p => { const d = p.properties['날짜'].date.start; return d >= a && d <= b; }), has_more: false });
    }
    if (opt.method === 'POST' && url.endsWith('/pages')) return ok({ id: 'new-page' });
    return ok({});
  };
  return { fetch, calls };
}

function run(req, deps) {
  return new Promise((resolve) => {
    const res = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; },
      end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
    handler(req, res, deps);
  });
}
const ENV = { NOTION_TOKEN: 'tok', WIDGET_KEY: 'secret' };
const H = { 'x-widget-key': 'secret' };

test('weekDates crosses month and year boundaries', () => {
  assert.deepEqual(weekDates('2026-12-28'), ['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03']);
  assert.throws(() => weekDates('12/28'));
});

test('habitNames keeps the four habits first, in order', () => {
  assert.deepEqual(habitNames(SCHEMA), ['물 500ml', '일기', '콩이 산책', '스텝퍼 500개 이상']);
});

test('buildWeek fills days and ignores out-of-week and duplicate pages', () => {
  const w = buildWeek(SCHEMA, [
    page('a', '2026-12-08', { '일기': true }),
    page('dup', '2026-12-08', { '물 500ml': true }),
    page('out', '2026-12-20', { '일기': true }),
  ], '2026-12-07');
  assert.equal(w.days['2026-12-08'].pageId, 'a');
  assert.equal(w.days['2026-12-08'].checks['일기'], true);
  assert.equal(w.days['2026-12-08'].checks['물 500ml'], false);
  assert.equal(w.days['2026-12-07'].pageId, null);
  assert.equal(w.days['2026-12-20'], undefined);
});

test('rejects a missing or wrong key without calling Notion', async () => {
  const n = fakeNotion();
  for (const headers of [{}, { 'x-widget-key': 'nope' }]) {
    const r = await run({ method: 'GET', url: '/api/habits?start=2026-12-07', headers }, { env: ENV, fetch: n.fetch });
    assert.equal(r.status, 401);
  }
  assert.equal(n.calls.length, 0);
});

test('GET returns the week', async () => {
  const n = fakeNotion([page('a', '2026-12-09', { '콩이 산책': true })]);
  const r = await run({ method: 'GET', url: '/api/habits?start=2026-12-07', headers: H }, { env: ENV, fetch: n.fetch });
  assert.equal(r.status, 200);
  assert.equal(r.body.days['2026-12-09'].checks['콩이 산책'], true);
  assert.equal(n.calls[0].auth, 'Bearer tok');
});

test('POST toggles an existing day page', async () => {
  const n = fakeNotion([page('a', '2026-12-09')]);
  const r = await run({ method: 'POST', url: '/api/habits', headers: H, body: { date: '2026-12-09', habit: '일기', value: true } }, { env: ENV, fetch: n.fetch });
  assert.equal(r.status, 200);
  const patch = n.calls.find(c => c.method === 'PATCH');
  assert.equal(patch.path, '/pages/a');
  assert.deepEqual(patch.body.properties, { '일기': { checkbox: true } });
});

test('POST creates the day page when missing', async () => {
  const n = fakeNotion([]);
  const r = await run({ method: 'POST', url: '/api/habits', headers: H, body: { date: '2026-12-10', habit: '물 500ml', value: true } }, { env: ENV, fetch: n.fetch });
  assert.equal(r.body.created, true);
  const create = n.calls.find(c => c.path === '/pages');
  assert.equal(create.body.properties['날짜'].date.start, '2026-12-10');
  assert.equal(create.body.properties['제목'].title[0].text.content, '2026-12-10');
  assert.equal(create.body.properties['물 500ml'].checkbox, true);
});

test('POST refuses habits that are not checkbox properties', async () => {
  const n = fakeNotion([page('a', '2026-12-09')]);
  const r = await run({ method: 'POST', url: '/api/habits', headers: H, body: { date: '2026-12-09', habit: '한 줄', value: true } }, { env: ENV, fetch: n.fetch });
  assert.equal(r.status, 400);
  assert.ok(!n.calls.some(c => c.method === 'PATCH'));
});

test('addHabit adds a checkbox property and refuses duplicates', async () => {
  const n = fakeNotion();
  const r = await run({ method: 'POST', url: '/api/habits', headers: H, body: { action: 'addHabit', name: ' 스트레칭 ' } }, { env: ENV, fetch: n.fetch });
  assert.equal(r.status, 200);
  assert.deepEqual(n.calls.find(c => c.method === 'PATCH').body, { properties: { '스트레칭': { checkbox: {} } } });
  const dup = await run({ method: 'POST', url: '/api/habits', headers: H, body: { action: 'addHabit', name: '일기' } }, { env: ENV, fetch: n.fetch });
  assert.equal(dup.status, 409);
});

test('missing env gives 500, not a crash', async () => {
  const r = await run({ method: 'GET', url: '/api/habits', headers: H }, { env: {}, fetch: fakeNotion().fetch });
  assert.equal(r.status, 500);
});

test('accepts lowercase env var names', async () => {
  const n = fakeNotion();
  const r = await run({ method: 'GET', url: '/api/habits?start=2026-12-07', headers: H }, { env: { notion_token: 'tok', widget_key: 'secret' }, fetch: n.fetch });
  assert.equal(r.status, 200);
});
