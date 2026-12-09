// GET  /api/habits?start=YYYY-MM-DD           → 그 주 7일 습관 체크
// POST /api/habits {date, habit, value}        → 그날 체크 켜기/끄기 (그날 기록이 없으면 만든다)
// POST /api/habits {action:'addHabit', name}   → 하루 기록 DB에 체크박스 습관 추가
// 모든 요청은 x-widget-key 헤더가 WIDGET_KEY 환경 변수와 같아야 한다.
const crypto = require('crypto');
const { makeClient, HttpError } = require('./_lib');

const DEFAULT_DB = '431b72e6c0e08105ab4cc549b85eb4f8'; // 📸 하루 기록

function sameKey(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  let raw = '';
  for await (const c of req) raw += c;
  return JSON.parse(raw || '{}');
}

module.exports = async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  const env = deps.env || process.env;
  // Vercel 변수 이름은 대소문자를 구분한다. 소문자로 넣어도 읽는다.
  const token = env.NOTION_TOKEN || env.notion_token;
  const widgetKey = env.WIDGET_KEY || env.widget_key;
  try {
    if (!token || !widgetKey) throw new HttpError(500, 'server not configured');
    if (!sameKey(req.headers['x-widget-key'], widgetKey)) throw new HttpError(401, 'bad key');
    const client = makeClient(token, env.HABIT_DB_ID || env.habit_db_id || DEFAULT_DB, deps.fetch);

    if (req.method === 'GET') {
      const url = new URL(req.url, 'http://x');
      return send(res, 200, await client.getWeek(url.searchParams.get('start') || ''));
    }
    if (req.method === 'POST') {
      const b = await readBody(req);
      if (b.action === 'addHabit') return send(res, 200, await client.addHabit(b.name));
      if (typeof b.habit !== 'string' || typeof b.value !== 'boolean') throw new HttpError(400, 'habit and value required');
      return send(res, 200, await client.setCheck(b.date, b.habit, b.value));
    }
    res.setHeader('Allow', 'GET, POST');
    throw new HttpError(405, 'method not allowed');
  } catch (e) {
    const status = e instanceof HttpError ? e.status : (e instanceof SyntaxError ? 400 : 500);
    return send(res, status, { error: e.message });
  }
};

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}
