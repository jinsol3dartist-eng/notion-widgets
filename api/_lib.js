// 노션 하루 기록 DB와 습관 위젯 사이의 중간 로직.
// 열쇠(NOTION_TOKEN)는 Vercel 환경 변수에만 있고, 이 파일과 저장소에는 없다.

const NOTION = 'https://api.notion.com/v1';
const VERSION = '2022-06-28';
const DATE_PROP = '날짜';
// 위젯에 보여줄 순서. 여기 없는 체크박스는 뒤에 붙는다.
const ORDER = ['물 500ml', '일기', '콩이 산책', '스텝퍼 500개 이상'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function weekDates(start) {
  if (!DATE_RE.test(start)) throw new HttpError(400, 'start must be YYYY-MM-DD');
  const [y, m, d] = start.split('-').map(Number);
  return Array.from({ length: 7 }, (_, i) => {
    const t = new Date(Date.UTC(y, m - 1, d + i));
    return t.toISOString().slice(0, 10);
  });
}

function habitNames(schema) {
  const names = Object.entries(schema.properties || {})
    .filter(([, p]) => p.type === 'checkbox')
    .map(([n]) => n);
  return names.sort((a, b) => {
    const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
}

function titleProp(schema) {
  const e = Object.entries(schema.properties || {}).find(([, p]) => p.type === 'title');
  return e ? e[0] : null;
}

// pages: 노션 query 결과. 날짜별로 첫 페이지만 쓴다.
function buildWeek(schema, pages, start) {
  const habits = habitNames(schema);
  const dates = weekDates(start);
  const days = {};
  for (const date of dates) days[date] = { pageId: null, checks: {} };
  for (const pg of pages) {
    const date = pg.properties?.[DATE_PROP]?.date?.start?.slice(0, 10);
    if (!date || !days[date] || days[date].pageId) continue;
    days[date].pageId = pg.id;
    for (const h of habits) days[date].checks[h] = !!pg.properties?.[h]?.checkbox;
  }
  return { habits, dates, days };
}

class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

function makeCall(token, fetchImpl = fetch) {
  return async function call(method, path, body) {
    const r = await fetchImpl(NOTION + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': VERSION,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpError(r.status === 404 ? 404 : 502, data.message || `Notion ${r.status}`);
    return data;
  };
}

function makeClient(token, dbId, fetchImpl = fetch) {
  const call = makeCall(token, fetchImpl);
  const schema = () => call('GET', `/databases/${dbId}`);
  async function pagesBetween(from, to) {
    const out = [];
    let cursor;
    do {
      const res = await call('POST', `/databases/${dbId}/query`, {
        filter: { and: [
          { property: DATE_PROP, date: { on_or_after: from } },
          { property: DATE_PROP, date: { on_or_before: to } },
        ] },
        sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
        start_cursor: cursor,
        page_size: 100,
      });
      out.push(...res.results);
      cursor = res.has_more ? res.next_cursor : undefined;
    } while (cursor);
    return out;
  }

  async function getWeek(start) {
    const dates = weekDates(start);
    const [s, pages] = await Promise.all([schema(), pagesBetween(dates[0], dates[6])]);
    return buildWeek(s, pages, start);
  }

  async function setCheck(date, habit, value) {
    if (!DATE_RE.test(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
    const s = await schema();
    if (!habitNames(s).includes(habit)) throw new HttpError(400, 'unknown habit');
    const [existing] = await pagesBetween(date, date);
    const props = { [habit]: { checkbox: !!value } };
    if (existing) {
      await call('PATCH', `/pages/${existing.id}`, { properties: props });
      return { pageId: existing.id, created: false };
    }
    const t = titleProp(s);
    if (t) props[t] = { title: [{ text: { content: date } }] };
    props[DATE_PROP] = { date: { start: date } };
    const pg = await call('POST', '/pages', { parent: { database_id: dbId }, properties: props });
    return { pageId: pg.id, created: true };
  }

  async function addHabit(name) {
    const n = String(name || '').trim();
    if (!n || n.length > 30) throw new HttpError(400, 'name must be 1-30 chars');
    const s = await schema();
    if (s.properties?.[n]) throw new HttpError(409, 'property already exists');
    await call('PATCH', `/databases/${dbId}`, { properties: { [n]: { checkbox: {} } } });
    return { name: n };
  }

  return { getWeek, setCheck, addHabit };
}

module.exports = { weekDates, habitNames, buildWeek, makeClient, makeCall, HttpError, DATE_PROP, DATE_RE };
