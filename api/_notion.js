// 위젯 API들이 같이 쓰는 작은 도구: 전체 조회, 글자 꺼내기, 달 범위, 요청 처리 틀.
const { makeCall, HttpError, DATE_RE } = require('./_lib');
const { guard, readBody, send, fail } = require('./_http');

const MONTH_RE = /^\d{4}-\d{2}$/;
const text = (rt) => (rt || []).map((t) => t.plain_text ?? t.text?.content ?? '').join('');
const bare = (id) => String(id || '').replace(/-/g, '');
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function queryAll(call, db, body = {}) {
  const out = [];
  let cursor;
  do {
    const r = await call('POST', `/databases/${db}/query`, { ...body, start_cursor: cursor, page_size: 100 });
    out.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out;
}

// 'YYYY-MM' → { from: 그달 1일, to: 다음 달 1일 }
function monthRange(month) {
  if (!MONTH_RE.test(month || '')) throw new HttpError(400, 'month must be YYYY-MM');
  const [y, m] = month.split('-').map(Number);
  if (m < 1 || m > 12) throw new HttpError(400, 'month must be YYYY-MM');
  return { from: `${month}-01`, to: ymd(new Date(y, m, 1)) };
}

const options = async (call, db, prop) => {
  const s = await call('GET', `/databases/${db}`);
  const p = s.properties?.[prop];
  return (p?.select?.options || p?.multi_select?.options || []).map((o) => o.name);
};

// handler 틀: 비밀키 확인 → GET/POST 나눠 부르기 → 오류는 JSON으로.
function route({ get, post }) {
  return async function handler(req, res, deps = {}) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const c = guard(req, deps.env || process.env);
      const ctx = { call: makeCall(c.token, deps.fetch), env: c.get };
      if (req.method === 'GET' && get) return send(res, 200, await get(new URL(req.url, 'http://x').searchParams, ctx));
      if (req.method === 'POST' && post) return send(res, 200, await post(await readBody(req), ctx));
      res.setHeader('Allow', [get && 'GET', post && 'POST'].filter(Boolean).join(', '));
      throw new HttpError(405, 'method not allowed');
    } catch (e) {
      return fail(res, e);
    }
  };
}

module.exports = { text, bare, ymd, queryAll, monthRange, options, route, HttpError, DATE_RE, MONTH_RE };
