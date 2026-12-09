// 생각 던지기·캘린더·가계부·마감 API 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');

const ENV = { NOTION_TOKEN: 'tok', WIDGET_KEY: 'secret', IDEA_DB_ID: 'IDEA', EVENT_DB_ID: 'EVENT', HABIT_DB_ID: 'LOG', MONEY_DB_ID: 'MONEY', PROJECT_DB_ID: 'PROJ' };
const H = { 'x-widget-key': 'secret' };
const title = (s) => ({ title: [{ plain_text: s }] });
const sel = (s) => ({ select: s ? { name: s } : null });
const date = (start, end) => ({ date: start ? { start, end: end || null } : null });

// 아주 작은 가짜 노션: DB별 페이지 목록, 스키마 선택지, 호출 기록.
function fakeNotion(dbs = {}, schemas = {}) {
  const calls = [];
  const ok = (d) => ({ ok: true, status: 200, json: async () => d });
  const fetch = async (url, opt) => {
    const path = url.replace('https://api.notion.com/v1', '');
    const body = opt.body ? JSON.parse(opt.body) : undefined;
    calls.push({ method: opt.method, path, body });
    let m;
    if (opt.method === 'GET' && (m = path.match(/^\/databases\/(\w+)$/))) {
      const props = {};
      for (const [k, v] of Object.entries(schemas[m[1]] || {})) props[k] = { select: { options: v.map((name) => ({ name })) }, multi_select: { options: v.map((name) => ({ name })) } };
      return ok({ properties: props });
    }
    if ((m = path.match(/^\/databases\/(\w+)\/query$/))) return ok({ results: dbs[m[1]] || [], has_more: false });
    if (opt.method === 'POST' && path === '/pages') return ok({ id: 'new', created_time: '2026-12-09T10:00:00.000Z', properties: body.properties });
    throw new Error('unexpected ' + opt.method + ' ' + path);
  };
  return { fetch, calls };
}
function run(mod, req, n) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, setHeader() {}, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
    require('../api/' + mod)({ headers: H, ...req }, res, { env: ENV, fetch: n.fetch });
  });
}
// 실제 노션은 쓴 글자를 plain_text로 돌려준다. 가짜는 text.content만 있으니 꺼내 본다.
const firstText = (prop) => prop.title?.[0]?.text?.content;

test('all four APIs refuse a wrong key without calling Notion', async () => {
  for (const mod of ['ideas', 'calendar', 'money', 'deadlines']) {
    const n = fakeNotion();
    const r = await run(mod, { method: 'GET', url: '/x', headers: { 'x-widget-key': 'no' } }, n);
    assert.equal(r.status, 401, mod);
    assert.equal(n.calls.length, 0, mod);
  }
});

test('ideas: GET returns oldest→newest with tags; POST saves a new thought', async () => {
  const n = fakeNotion({ IDEA: [
    { id: 'b', created_time: '2026-12-09T09:00:00Z', properties: { '내용': title('두 번째'), '태그': { multi_select: [{ name: '3D' }] }, '상태': sel('새 생각') } },
    { id: 'a', created_time: '2026-12-08T09:00:00Z', properties: { '내용': title('첫 생각'), '태그': { multi_select: [] }, '상태': sel('키우는 중') } },
  ] }, { IDEA: { '태그': ['3D', '영상'] } });
  let r = await run('ideas', { method: 'GET', url: '/api/ideas' }, n);
  assert.deepEqual(r.body.ideas.map((i) => i.text), ['첫 생각', '두 번째']);
  assert.deepEqual(r.body.ideas[1].tags, ['3D']);
  assert.deepEqual(r.body.tags, ['3D', '영상']);
  r = await run('ideas', { method: 'POST', url: '/api/ideas', body: { text: '  토끼 굿즈  ', tags: ['3D'] } }, n);
  assert.equal(r.status, 200);
  const sent = n.calls.at(-1).body;
  assert.deepEqual(sent.parent, { database_id: 'IDEA' });
  assert.equal(firstText(sent.properties['내용']), '토끼 굿즈');
  assert.deepEqual(sent.properties['상태'], { select: { name: '새 생각' } });
  assert.deepEqual(sent.properties['태그'], { multi_select: [{ name: '3D' }] });
});

test('ideas: POST rejects empty text and unknown tags', async () => {
  const n = fakeNotion({}, { IDEA: { '태그': ['3D'] } });
  assert.equal((await run('ideas', { method: 'POST', url: '/x', body: { text: '   ' } }, n)).status, 400);
  assert.equal((await run('ideas', { method: 'POST', url: '/x', body: { text: 'a', tags: ['없는태그'] } }, n)).status, 400);
});

test('calendar: GET merges month events with mood/line days', async () => {
  const n = fakeNotion({
    EVENT: [{ id: 'e1', properties: { '이름': title('촬영'), '날짜': date('2026-12-12T14:00:00.000+09:00'), '종류': sel('작업') } }],
    LOG: [
      { id: 'l1', properties: { '날짜': date('2026-12-09'), '기분': sel('설렘'), '한 줄': { rich_text: [{ plain_text: '렌더 끝' }] } } },
      { id: 'l2', properties: { '날짜': date('2026-12-10'), '기분': sel(null), '한 줄': { rich_text: [] } } },
    ],
  }, { EVENT: { '종류': ['약속', '작업', '개인'] } });
  const r = await run('calendar', { method: 'GET', url: '/api/calendar?month=2026-12' }, n);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.events, [{ id: 'e1', name: '촬영', start: '2026-12-12', end: null, time: '14:00', kind: '작업' }]);
  assert.deepEqual(r.body.days, { '2026-12-09': { mood: '설렘', line: '렌더 끝' } });
  assert.deepEqual(r.body.kinds, ['약속', '작업', '개인']);
  const q = n.calls.find((c) => c.path === '/databases/EVENT/query').body.filter.and;
  assert.deepEqual(q.map((f) => Object.values(f.date)[0]), ['2026-12-01', '2027-01-01']);
});

test('calendar: bad month is 400; POST adds an event and checks the kind', async () => {
  const n = fakeNotion({}, { EVENT: { '종류': ['약속'] } });
  assert.equal((await run('calendar', { method: 'GET', url: '/api/calendar?month=2026-13' }, n)).status, 400);
  let r = await run('calendar', { method: 'POST', url: '/x', body: { name: '병원', date: '2026-12-20', kind: '약속' } }, n);
  assert.equal(r.status, 200);
  assert.deepEqual(n.calls.at(-1).body.properties['종류'], { select: { name: '약속' } });
  r = await run('calendar', { method: 'POST', url: '/x', body: { name: '병원', date: '2026-12-20', kind: '여행' } }, n);
  assert.equal(r.status, 400);
  r = await run('calendar', { method: 'POST', url: '/x', body: { name: '병원', date: '12/20' } }, n);
  assert.equal(r.status, 400);
});

test('money: GET totals income, expense and expense by category', async () => {
  const it = (name, amount, type, cat, d) => ({ id: name, properties: { '내용': title(name), '금액': { number: amount }, '구분': sel(type), '분류': sel(cat), '날짜': date(d) } });
  const n = fakeNotion({ MONEY: [
    it('라떼', 5000, '지출', '카페', '2026-12-09'), it('외주', 300000, '수입', '수입원', '2026-12-05'),
    it('필라멘트', 25000, '지출', '재료', '2026-12-03'), it('아메리카노', 4000, '지출', '카페', '2026-12-02'), it('메모', 1000, '지출', null, '2026-12-01'),
  ] }, { MONEY: { '분류': ['카페', '재료'] } });
  const r = await run('money', { method: 'GET', url: '/api/money?month=2026-12' }, n);
  assert.equal(r.body.income, 300000);
  assert.equal(r.body.expense, 35000);
  assert.deepEqual(r.body.byCategory, { '카페': 9000, '재료': 25000, '기타': 1000 });
  assert.equal(r.body.items.length, 5);
});

test('money: POST validates amount/type/category and rounds the amount', async () => {
  const n = fakeNotion({}, { MONEY: { '분류': ['카페'] } });
  const base = { name: '라떼', amount: 5000.4, type: '지출', category: '카페', date: '2026-12-09' };
  let r = await run('money', { method: 'POST', url: '/x', body: base }, n);
  assert.equal(r.status, 200);
  assert.deepEqual(n.calls.at(-1).body.properties['금액'], { number: 5000 });
  for (const bad of [{ amount: -1 }, { amount: 'abc' }, { type: '환불' }, { category: '여행' }, { date: '' }]) {
    r = await run('money', { method: 'POST', url: '/x', body: { ...base, ...bad } }, n);
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
});

test('deadlines: unfinished project deadlines + work events, nearest first', async () => {
  const n = fakeNotion({
    PROJ: [
      { id: 'p1', properties: { '이름': title('동문전'), '단계': { status: { name: '제작' } }, '마감일': date('2026-12-20') } },
      { id: 'p2', properties: { '이름': title('릴스'), '단계': { status: { name: '완료' } }, '마감일': date('2026-12-11') } },
      { id: 'p3', properties: { '이름': title('MV'), '단계': { status: { name: '제작' } }, '마감일': date('2026-12-01', '2026-12-15') } },
    ],
    EVENT: [{ id: 'e1', properties: { '이름': title('포폴 제출'), '날짜': date('2026-12-10T18:00:00.000+09:00') } }],
  });
  const r = await run('deadlines', { method: 'GET', url: '/api/deadlines?today=2026-12-09' }, n);
  assert.deepEqual(r.body.items.map((i) => [i.name, i.date, i.source]), [
    ['포폴 제출', '2026-12-10', '일정'], ['MV', '2026-12-15', '프로젝트'], ['동문전', '2026-12-20', '프로젝트'],
  ]);
  const ev = n.calls.find((c) => c.path === '/databases/EVENT/query').body.filter.and;
  assert.deepEqual(ev[0], { property: '날짜', date: { on_or_after: '2026-12-02' } });
  assert.deepEqual(ev[1], { property: '종류', select: { equals: '작업' } });
  assert.equal((await run('deadlines', { method: 'GET', url: '/api/deadlines' }, n)).status, 400);
});
