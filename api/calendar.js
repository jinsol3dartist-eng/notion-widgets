// 캘린더 API. 📅 일정 + 📸 하루 기록(기분·한 줄)을 한 달 단위로.
// GET  /api/calendar?month=YYYY-MM → { month, events: [{id, name, start, end, kind}], days: {date: {mood, line}}, kinds }
// POST /api/calendar {name, date, kind?}  → 일정 하나 추가
const { text, queryAll, monthRange, options, route, HttpError, DATE_RE } = require('./_notion');

const EVENT_DB = '431b72e6c0e081feaeedf552e04464fd'; // 📅 일정
const LOG_DB = '431b72e6c0e08105ab4cc549b85eb4f8';   // 📸 하루 기록
const ev = (env) => env('EVENT_DB_ID') || EVENT_DB;
const lg = (env) => env('HABIT_DB_ID') || LOG_DB;

const toEvent = (pg) => {
  const p = pg.properties || {};
  const d = p['날짜']?.date || {};
  return {
    id: pg.id,
    name: text(p['이름']?.title),
    start: d.start ? d.start.slice(0, 10) : null,
    end: d.end ? d.end.slice(0, 10) : null,
    time: d.start && d.start.length > 10 ? d.start.slice(11, 16) : null,
    kind: p['종류']?.select?.name || null,
  };
};

module.exports = route({
  async get(q, { call, env }) {
    const month = q.get('month') || '';
    const { from, to } = monthRange(month);
    const inMonth = { and: [{ property: '날짜', date: { on_or_after: from } }, { property: '날짜', date: { before: to } }] };
    const [events, logs, kinds] = await Promise.all([
      queryAll(call, ev(env), { filter: inMonth, sorts: [{ property: '날짜', direction: 'ascending' }] }),
      queryAll(call, lg(env), { filter: inMonth }),
      options(call, ev(env), '종류'),
    ]);
    const days = {};
    for (const pg of logs) {
      const p = pg.properties || {};
      const date = p['날짜']?.date?.start?.slice(0, 10);
      if (!date) continue;
      const mood = p['기분']?.select?.name || null, line = text(p['한 줄']?.rich_text);
      if (mood || line) days[date] = { mood, line };
    }
    return { month, events: events.map(toEvent).filter((e) => e.start), days, kinds };
  },
  async post(b, { call, env }) {
    const name = String(b.name || '').trim();
    if (!name || name.length > 100) throw new HttpError(400, 'name must be 1-100 chars');
    if (!DATE_RE.test(b.date || '')) throw new HttpError(400, 'date must be YYYY-MM-DD');
    const props = { '이름': { title: [{ text: { content: name } }] }, '날짜': { date: { start: b.date } } };
    if (b.kind) {
      if (!(await options(call, ev(env), '종류')).includes(b.kind)) throw new HttpError(400, 'unknown kind');
      props['종류'] = { select: { name: b.kind } };
    }
    return toEvent(await call('POST', '/pages', { parent: { database_id: ev(env) }, properties: props }));
  },
});
