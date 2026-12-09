// 마감 카운트다운 API. 🎬 프로젝트의 마감일(끝나지 않은 것) + 📅 일정 중 '작업'.
// GET /api/deadlines?today=YYYY-MM-DD → { items: [{id, name, date, source: '프로젝트'|'일정', stage}] } 날짜 가까운 순
//   지난 마감은 7일까지만 보여 준다(놓친 것 확인용).
const { text, queryAll, ymd, route, HttpError, DATE_RE } = require('./_notion');

const PROJECT_DB = '431b72e6c0e0813587b7e2bfd62e1a6d'; // 🎬 프로젝트
const EVENT_DB = '431b72e6c0e081feaeedf552e04464fd';   // 📅 일정
const PAST_DAYS = 7;

module.exports = route({
  async get(q, { call, env }) {
    const today = q.get('today') || '';
    if (!DATE_RE.test(today)) throw new HttpError(400, 'today must be YYYY-MM-DD');
    const [y, m, d] = today.split('-').map(Number);
    const since = ymd(new Date(y, m - 1, d - PAST_DAYS));
    const [projects, events] = await Promise.all([
      queryAll(call, env('PROJECT_DB_ID') || PROJECT_DB, { filter: { property: '마감일', date: { on_or_after: since } } }),
      queryAll(call, env('EVENT_DB_ID') || EVENT_DB, { filter: { and: [
        { property: '날짜', date: { on_or_after: since } },
        { property: '종류', select: { equals: '작업' } },
      ] } }),
    ]);
    const items = [];
    for (const pg of projects) {
      const p = pg.properties || {};
      const stage = p['단계']?.status?.name || p['단계']?.select?.name || null;
      const date = (p['마감일']?.date?.end || p['마감일']?.date?.start || '').slice(0, 10);
      if (stage === '완료' || !date) continue;
      items.push({ id: pg.id, name: text(p['이름']?.title), date, source: '프로젝트', stage });
    }
    for (const pg of events) {
      const p = pg.properties || {};
      const date = (p['날짜']?.date?.end || p['날짜']?.date?.start || '').slice(0, 10);
      if (date) items.push({ id: pg.id, name: text(p['이름']?.title), date, source: '일정', stage: null });
    }
    items.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    return { today, items };
  },
});
