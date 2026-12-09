// 위젯 API 공통: 비밀키 확인, 본문 읽기, 응답 보내기.
const crypto = require('crypto');
const { HttpError } = require('./_lib');

function sameKey(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

// Vercel 변수 이름은 대소문자를 구분한다. 소문자로 넣어도 읽는다.
function config(env) {
  return {
    token: env.NOTION_TOKEN || env.notion_token,
    widgetKey: env.WIDGET_KEY || env.widget_key,
    get: (name) => env[name] || env[name.toLowerCase()],
  };
}

function guard(req, env) {
  const c = config(env);
  if (!c.token || !c.widgetKey) throw new HttpError(500, 'server not configured');
  if (!sameKey(req.headers['x-widget-key'], c.widgetKey)) throw new HttpError(401, 'bad key');
  return c;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  let raw = '';
  for await (const c of req) raw += c;
  return JSON.parse(raw || '{}');
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function fail(res, e) {
  const status = e instanceof HttpError ? e.status : (e instanceof SyntaxError ? 400 : 500);
  return send(res, status, { error: e.message });
}

module.exports = { guard, readBody, send, fail };
