const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/progress');

const PROJ = 'projdb0000000000000000000000000a';
const ENV = { NOTION_TOKEN: 'tok', WIDGET_KEY: 'secret', PROJECT_DB_ID: PROJ };

function page(name, stage, opts = {}) {
  return {
    id: opts.id || name,
    parent: { database_id: PROJ },
    properties: {
      '이름': { type: 'title', title: [{ plain_text: name }] },
      '단계': { type: 'status', status: stage ? { name: stage } : null },
      '마감일': { type: 'date', date: opts.deadline ? { start: opts.deadline } : null },
      '할 일': { type: 'relation', relation: (opts.tasks || []).map((id) => ({ id })) },
      '진행률': { type: 'rollup', rollup: { type: 'number', number: opts.rollup ?? null } },
    },
  };
}

function run(pages, headers = { 'x-widget-key': 'secret' }) {
  const calls = [];
  const fetch = async (url, opt) => {
    calls.push({ url, method: opt.method, body: opt.body && JSON.parse(opt.body) });
    return { ok: true, status: 200, json: async () => ({ results: pages, has_more: false }) };
  };
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
  return handler({ method: 'GET', url: '/api/progress', headers }, res, { env: ENV, fetch }).then(() => ({ res, calls }));
}

test('rejects a wrong key', async () => {
  const { res, calls } = await run([], { 'x-widget-key': 'nope' });
  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('lists unfinished projects; tasks rollup wins, otherwise stage estimate', async () => {
  const { res, calls } = await run([
    page('동문전', '제작', { tasks: ['t1', 't2', 't3', 't4'], rollup: 0.75, deadline: '2027-01-20' }),
    page('FERMATA', '렌더·출력'),
    page('릴스', '완료'),
    page('애드온', '기획'),
  ]);
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].url, `https://api.notion.com/v1/databases/${PROJ}/query`);
  assert.deepEqual(res.body.projects.map((p) => [p.name, p.percent, p.source]), [
    ['동문전', 75, 'tasks'],
    ['FERMATA', 85, 'stage'],
    ['애드온', 10, 'stage'],
  ]);
  assert.equal(res.body.projects[0].tasks, 4);
  assert.equal(res.body.projects[0].deadline, '2027-01-20');
  assert.equal(res.body.projects[1].stage, '렌더·출력');
});

test('related tasks with no rollup value count as 0%', async () => {
  const { res } = await run([page('콩이', '제작', { tasks: ['t1'], rollup: null })]);
  assert.deepEqual(res.body.projects.map((p) => [p.percent, p.source]), [[0, 'tasks']]);
});

test('rejects POST', async () => {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
  await handler({ method: 'POST', url: '/api/progress', headers: { 'x-widget-key': 'secret' } }, res, { env: ENV, fetch: async () => { throw new Error('no'); } });
  assert.equal(res.statusCode, 405);
});
