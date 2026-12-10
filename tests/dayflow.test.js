const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/dayflow');

const TASK = 'taskdb00000000000000000000000000';
const LOG = 'logdb000000000000000000000000000';
const PROJ = 'projdb0000000000000000000000000a';
const FOLD = 'folddb0000000000000000000000000a';
const ENV = { NOTION_TOKEN: 'tok', WIDGET_KEY: 'secret', TASK_DB_ID: TASK, HABIT_DB_ID: LOG, PROJECT_DB_ID: PROJ, FOLDER_DB_ID: FOLD };
const H = { 'x-widget-key': 'secret' };
const ID = (n) => String(n).padStart(32, 'a');

// 아주 작은 가짜 노션: 페이지 저장소 + 호출 기록.
function fakeNotion(seed = []) {
  const pages = seed.map((p) => ({ archived: false, ...p }));
  const calls = [];
  const ok = (d) => ({ ok: true, status: 200, json: async () => d });
  const fetch = async (url, opt) => {
    const path = url.replace('https://api.notion.com/v1', '');
    const body = opt.body ? JSON.parse(opt.body) : undefined;
    calls.push({ method: opt.method, path, body });
    let m;
    if (opt.method === 'GET' && path === `/databases/${LOG}`)
      return ok({ properties: { '기분': { type: 'select', select: { options: [{ name: '좋음' }, { name: '피곤' }] } } } });
    if ((m = path.match(/^\/databases\/(\w+)\/query$/)))
      return ok({ results: pages.filter((p) => p.parent.database_id === m[1] && !p.archived), has_more: false });
    if (opt.method === 'GET' && (m = path.match(/^\/pages\/(\w+)$/))) {
      const p = pages.find((x) => x.id === m[1]);
      return p ? ok(p) : { ok: false, status: 404, json: async () => ({ message: 'not found' }) };
    }
    if (opt.method === 'PATCH' && (m = path.match(/^\/pages\/(\w+)$/))) {
      const p = pages.find((x) => x.id === m[1]);
      Object.assign(p.properties, body.properties || {});
      if (body.archived) p.archived = true;
      return ok(p);
    }
    if (opt.method === 'POST' && path === '/pages') {
      const p = { id: ID(pages.length + 100), parent: body.parent, properties: body.properties, archived: false };
      pages.push(p);
      return ok(p);
    }
    throw new Error('unexpected ' + opt.method + ' ' + path);
  };
  return { fetch, calls, pages };
}
const task = (n, props) => ({ id: ID(n), parent: { database_id: TASK }, properties: {
  '이름': { title: [{ plain_text: props.name }] }, '완료': { checkbox: !!props.done },
  '날짜': { date: props.date ? { start: props.date } : null },
  '사분면': { select: props.quadrant ? { name: props.quadrant } : null },
  '시간대': { select: props.slot ? { name: props.slot } : null }, '순서': { number: props.order ?? null },
  '프로젝트': { relation: props.project ? [{ id: props.project }] : [] },
} });
const project = (n, name, stage) => ({ id: ID(n), parent: { database_id: PROJ }, properties: {
  '이름': { title: [{ plain_text: name }] }, '단계': { status: { name: stage } },
} });

function run(req, n, env = ENV) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, setHeader() {}, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
    handler(req, res, { env, fetch: n.fetch });
  });
}
const post = (body, n) => run({ method: 'POST', url: '/api/dayflow', headers: H, body }, n);

test('rejects a wrong key without calling Notion', async () => {
  const n = fakeNotion();
  const r = await run({ method: 'GET', url: '/api/dayflow?date=2026-12-09', headers: { 'x-widget-key': 'x' } }, n);
  assert.equal(r.status, 401);
  assert.equal(n.calls.length, 0);
});

test('GET returns tasks, review and mood options, asking for today + undone backlog', async () => {
  const n = fakeNotion([
    task(1, { name: '렌더 체크', date: '2026-12-09', quadrant: '긴급·중요', slot: '오전', order: 2 }),
    { id: ID(2), parent: { database_id: LOG }, properties: { '날짜': { date: { start: '2026-12-09' } }, '한 줄': { rich_text: [{ plain_text: '좋은 하루' }] }, '기분': { select: { name: '좋음' } } } },
  ]);
  const r = await run({ method: 'GET', url: '/api/dayflow?date=2026-12-09', headers: H }, n);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.tasks[0], { id: ID(1), name: '렌더 체크', done: false, date: '2026-12-09', quadrant: '긴급·중요', slot: '오전', order: 2, project: null });
  assert.deepEqual(r.body.review, { line: '좋은 하루', mood: '좋음' });
  assert.deepEqual(r.body.moods, ['좋음', '피곤']);
  const q = n.calls.find((c) => c.path === `/databases/${TASK}/query`).body.filter.or;
  assert.deepEqual(q[0], { property: '날짜', date: { equals: '2026-12-09' } });
  assert.deepEqual(q[1].and[1], { property: '날짜', date: { before: '2026-12-09' } });
  assert.deepEqual(q[2].and[1], { property: '날짜', date: { is_empty: true } });
});

test('GET rejects a bad date', async () => {
  const r = await run({ method: 'GET', url: '/api/dayflow?date=today', headers: H }, fakeNotion());
  assert.equal(r.status, 400);
});

test('addTask creates a dated task in the task DB', async () => {
  const n = fakeNotion();
  const r = await post({ action: 'addTask', name: '  메일 답장 ', date: '2026-12-09', quadrant: '긴급' }, n);
  assert.equal(r.status, 200);
  assert.equal(r.body.name, '메일 답장');
  const c = n.calls.find((x) => x.path === '/pages');
  assert.equal(c.body.parent.database_id, TASK);
  assert.equal(c.body.properties['날짜'].date.start, '2026-12-09');
  assert.equal(c.body.properties['사분면'].select.name, '긴급');
});

test('updateTask sets quadrant/slot/order/done and can clear them', async () => {
  const n = fakeNotion([task(1, { name: 'a', date: '2026-12-09', quadrant: '중요' })]);
  let r = await post({ action: 'updateTask', id: ID(1), slot: '밤', order: 3, done: true }, n);
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.slot, r.body.order, r.body.done], ['밤', 3, true]);
  r = await post({ action: 'updateTask', id: ID(1), quadrant: null, slot: null }, n);
  assert.deepEqual([r.body.quadrant, r.body.slot], [null, null]);
});

test('updateTask refuses bad values and pages outside the task DB', async () => {
  const n = fakeNotion([task(1, { name: 'a' }), { id: ID(9), parent: { database_id: LOG }, properties: {} }]);
  assert.equal((await post({ action: 'updateTask', id: ID(1), quadrant: '아무거나' }, n)).status, 400);
  assert.equal((await post({ action: 'updateTask', id: ID(1), done: 'yes' }, n)).status, 400);
  assert.equal((await post({ action: 'updateTask', id: ID(9), done: true }, n)).status, 403);
  assert.equal((await post({ action: 'updateTask', id: '../users', done: true }, n)).status, 400);
  assert.ok(!n.calls.some((c) => c.method === 'PATCH'));
});

test('deleteTask moves only task pages to trash', async () => {
  const n = fakeNotion([task(1, { name: 'a' }), { id: ID(9), parent: { database_id: LOG }, properties: {} }]);
  assert.equal((await post({ action: 'deleteTask', id: ID(9) }, n)).status, 403);
  assert.equal((await post({ action: 'deleteTask', id: ID(1) }, n)).status, 200);
  assert.equal(n.pages.find((p) => p.id === ID(1)).archived, true);
});

test('setReview updates the day log, creating it when missing, and checks the mood', async () => {
  const n = fakeNotion();
  assert.equal((await post({ action: 'setReview', date: '2026-12-09', mood: '최고' }, n)).status, 400);
  const r = await post({ action: 'setReview', date: '2026-12-09', line: '렌더 끝!', mood: '좋음' }, n);
  assert.equal(r.body.created, true);
  const log = n.pages.find((p) => p.parent.database_id === LOG);
  assert.equal(log.properties['한 줄'].rich_text[0].text.content, '렌더 끝!');
  assert.equal(log.properties['기분'].select.name, '좋음');
  assert.equal(log.properties['제목'].title[0].text.content, '2026-12-09');
  const again = await post({ action: 'setReview', date: '2026-12-09', line: '' }, n);
  assert.equal(again.body.created, false);
  assert.deepEqual(log.properties['한 줄'].rich_text, []);
});

test('unknown action is a 400', async () => {
  assert.equal((await post({ action: 'dropDatabase' }, fakeNotion())).status, 400);
});

test('updateTask can move a backlog task to today and rejects a bad date', async () => {
  const n = fakeNotion([task(1, { name: 'a', date: '2026-12-01' })]);
  const r = await post({ action: 'updateTask', id: ID(1), quadrant: '중요', date: '2026-12-09' }, n);
  assert.equal(r.body.date, '2026-12-09');
  assert.equal((await post({ action: 'updateTask', id: ID(1), date: 'tomorrow' }, n)).status, 400);
});

test('GET lists unfinished projects and the project of each task', async () => {
  const n = fakeNotion([
    project(50, '동문전', '제작'), project(51, '릴스', '완료'),
    task(1, { name: '렌더', date: '2026-12-09', project: ID(50) }),
  ]);
  const r = await run({ method: 'GET', url: '/api/dayflow?date=2026-12-09', headers: H }, n);
  assert.deepEqual(r.body.projects, [{ id: ID(50), name: '동문전', folder: null }]);
  assert.deepEqual(r.body.folders, []);
  assert.equal(r.body.tasks[0].project, ID(50));
});

test('updateTask puts a task into a project, clears it, and refuses non-project pages', async () => {
  const n = fakeNotion([project(50, '동문전', '제작'), task(1, { name: '렌더' }), task(2, { name: '다른 할 일' })]);
  let r = await post({ action: 'updateTask', id: ID(1), project: ID(50) }, n);
  assert.equal(r.status, 200);
  assert.equal(r.body.project, ID(50));
  assert.deepEqual(n.pages.find((p) => p.id === ID(1)).properties['프로젝트'], { relation: [{ id: ID(50) }] });
  r = await post({ action: 'updateTask', id: ID(1), project: null }, n);
  assert.equal(r.body.project, null);
  r = await post({ action: 'updateTask', id: ID(1), project: ID(2) }, n);
  assert.equal(r.status, 403);
  r = await post({ action: 'updateTask', id: ID(1), project: 'nope' }, n);
  assert.equal(r.status, 400);
});

test('updateTask renames a task and refuses an empty name', async () => {
  const n = fakeNotion([task(1, { name: 'a', date: '2026-12-10' })]);
  let r = await post({ action: 'updateTask', id: ID(1), name: '  메일 보내기 ' }, n);
  assert.equal(r.status, 200);
  assert.equal(r.body.name, '메일 보내기');
  r = await post({ action: 'updateTask', id: ID(1), name: '   ' }, n);
  assert.equal(r.status, 400);
});

test('GET tells each project its folder (name, color, icon) and lists folders', async () => {
  const folder = { id: ID(70), parent: { database_id: FOLD }, icon: { type: 'emoji', emoji: '🧊' }, properties: {
    '이름': { title: [{ plain_text: '3D · 블렌더' }] }, '색': { select: { name: '3D' } } } };
  const pj = project(50, '동문전', '제작'); pj.properties['폴더'] = { relation: [{ id: ID(70) }] };
  const n = fakeNotion([folder, pj, project(52, '혼자', '기획')]);
  const r = await run({ method: 'GET', url: '/api/dayflow?date=2026-12-09', headers: H }, n);
  const f = { id: ID(70), name: '3D · 블렌더', color: '3D', icon: '🧊' };
  assert.deepEqual(r.body.folders, [f]);
  assert.deepEqual(r.body.projects, [{ id: ID(50), name: '동문전', folder: ID(70) }, { id: ID(52), name: '혼자', folder: null }]);
});
