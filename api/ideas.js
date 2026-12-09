// 생각 던지기(채팅) API. 💬 아이디어 DB.
// GET  /api/ideas            → { ideas: [{id, text, tags, status, at}] (오래된 것 → 최근, 최근 50개), tags: [...] }
// POST /api/ideas {text, tags?} → 새 생각 하나 (상태 '새 생각')
const { text, options, route, HttpError } = require('./_notion');

const IDEA_DB = '431b72e6c0e081989030cd4c8eaff0be'; // 💬 아이디어
const db = (env) => env('IDEA_DB_ID') || IDEA_DB;

const toIdea = (pg) => {
  const p = pg.properties || {};
  return {
    id: pg.id,
    text: text(p['내용']?.title),
    tags: (p['태그']?.multi_select || []).map((t) => t.name),
    status: p['상태']?.select?.name || null,
    at: pg.created_time || null,
  };
};

module.exports = route({
  async get(q, { call, env }) {
    const [pages, tags] = await Promise.all([
      call('POST', `/databases/${db(env)}/query`, { sorts: [{ timestamp: 'created_time', direction: 'descending' }], page_size: 50 }),
      options(call, db(env), '태그'),
    ]);
    return { ideas: pages.results.map(toIdea).reverse(), tags };
  },
  async post(b, { call, env }) {
    const t = String(b.text || '').trim();
    if (!t || t.length > 500) throw new HttpError(400, 'text must be 1-500 chars');
    const tags = b.tags || [];
    if (!Array.isArray(tags) || tags.length > 5) throw new HttpError(400, 'bad tags');
    if (tags.length) {
      const known = await options(call, db(env), '태그');
      if (tags.some((x) => !known.includes(x))) throw new HttpError(400, 'unknown tag');
    }
    const pg = await call('POST', '/pages', {
      parent: { database_id: db(env) },
      properties: {
        '내용': { title: [{ text: { content: t } }] },
        '상태': { select: { name: '새 생각' } },
        ...(tags.length ? { '태그': { multi_select: tags.map((name) => ({ name })) } } : {}),
      },
    });
    return toIdea(pg);
  },
});
