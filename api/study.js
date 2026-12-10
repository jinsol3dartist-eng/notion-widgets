// 오늘 공부(📚 데일리 과제) API. 매일 아침 채워지는 과제를 보고 완료 체크만 한다.
// GET  /api/study?date=YYYY-MM-DD → { items: [{id, name, field, stage, done, tutorial}] }
// POST /api/study {id, done}      → 바뀐 항목
const { makeCall, HttpError, DATE_RE } = require('./_lib');
const { guard, readBody, send, fail } = require('./_http');

const STUDY_DB = '431b72e6c0e0812a8f71dc4f52049291'; // 데일리 과제
const text = (rt) => (rt || []).map((t) => t.plain_text ?? t.text?.content ?? '').join('');
const bare = (id) => String(id || '').replace(/-/g, '');

function toItem(pg) {
  const p = pg.properties || {};
  return {
    id: pg.id,
    name: text(p['과제']?.title),
    field: p['분야']?.select?.name || null,
    stage: p['단계']?.select?.name || null,
    done: !!p['완료']?.checkbox,
    tutorial: p['튜토리얼']?.url || null,
  };
}

module.exports = async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const c = guard(req, deps.env || process.env);
    const call = makeCall(c.token, deps.fetch);
    const db = c.get('STUDY_DB_ID') || STUDY_DB;
    if (req.method === 'GET') {
      const date = new URL(req.url, 'http://x').searchParams.get('date') || '';
      if (!DATE_RE.test(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
      const r = await call('POST', `/databases/${db}/query`, {
        filter: { property: '날짜', date: { equals: date } },
        sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
        page_size: 50,
      });
      return send(res, 200, { items: r.results.map(toItem) });
    }
    if (req.method === 'POST') {
      const b = await readBody(req);
      if (!/^[0-9a-f-]{32,36}$/i.test(String(b.id || ''))) throw new HttpError(400, 'bad id');
      if (typeof b.done !== 'boolean') throw new HttpError(400, 'done must be boolean');
      const pg = await call('GET', `/pages/${b.id}`);
      if (bare(pg.parent?.database_id) !== bare(db)) throw new HttpError(403, 'not a study item');
      return send(res, 200, toItem(await call('PATCH', `/pages/${b.id}`, { properties: { '완료': { checkbox: b.done } } })));
    }
    res.setHeader('Allow', 'GET, POST');
    throw new HttpError(405, 'method not allowed');
  } catch (e) {
    return fail(res, e);
  }
};
