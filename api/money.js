// 이번 달 가계부 API. 💰 가계부 DB.
// GET  /api/money?month=YYYY-MM → { month, items: [{id, name, amount, type, category, date}], income, expense, byCategory: {분류: 지출합}, categories }
// POST /api/money {name, amount, type: '수입'|'지출', category?, date}
const { text, queryAll, monthRange, options, route, HttpError, DATE_RE } = require('./_notion');

const MONEY_DB = '431b72e6c0e081649234e6ce124d954b'; // 💰 가계부
const db = (env) => env('MONEY_DB_ID') || MONEY_DB;
const TYPES = ['수입', '지출'];

const toItem = (pg) => {
  const p = pg.properties || {};
  return {
    id: pg.id,
    name: text(p['내용']?.title),
    amount: typeof p['금액']?.number === 'number' ? p['금액'].number : 0,
    type: p['구분']?.select?.name || null,
    category: p['분류']?.select?.name || null,
    date: p['날짜']?.date?.start?.slice(0, 10) || null,
  };
};

module.exports = route({
  async get(q, { call, env }) {
    const month = q.get('month') || '';
    const { from, to } = monthRange(month);
    const [pages, categories] = await Promise.all([
      queryAll(call, db(env), {
        filter: { and: [{ property: '날짜', date: { on_or_after: from } }, { property: '날짜', date: { before: to } }] },
        sorts: [{ property: '날짜', direction: 'descending' }],
      }),
      options(call, db(env), '분류'),
    ]);
    const items = pages.map(toItem);
    let income = 0, expense = 0;
    const byCategory = {};
    for (const it of items) {
      if (it.type === '수입') income += it.amount;
      else if (it.type === '지출') {
        expense += it.amount;
        const k = it.category || '기타';
        byCategory[k] = (byCategory[k] || 0) + it.amount;
      }
    }
    return { month, items, income, expense, byCategory, categories };
  },
  async post(b, { call, env }) {
    const name = String(b.name || '').trim();
    if (!name || name.length > 100) throw new HttpError(400, 'name must be 1-100 chars');
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e10) throw new HttpError(400, 'bad amount');
    if (!TYPES.includes(b.type)) throw new HttpError(400, 'type must be 수입 or 지출');
    if (!DATE_RE.test(b.date || '')) throw new HttpError(400, 'date must be YYYY-MM-DD');
    const props = {
      '내용': { title: [{ text: { content: name } }] },
      '금액': { number: Math.round(amount) },
      '구분': { select: { name: b.type } },
      '날짜': { date: { start: b.date } },
    };
    if (b.category) {
      if (!(await options(call, db(env), '분류')).includes(b.category)) throw new HttpError(400, 'unknown category');
      props['분류'] = { select: { name: b.category } };
    }
    return toItem(await call('POST', '/pages', { parent: { database_id: db(env) }, properties: props }));
  },
});
