// FOLDERS 위젯 API. 📁 폴더 DB의 폴더마다 안에 든 🎬 프로젝트와 평균 진행률을 준다.
// GET /api/folders → { folders: [{id, name, color, icon, url, percent, active, projects:[{id, name, stage, deadline, percent, source, tasks, done, url}]}] }
//   폴더 진행률 = 안에 든 프로젝트 진행률 평균(완료는 100). 프로젝트 진행률 계산은 progress.js와 같다.
const { makeCall, HttpError } = require('./_lib');
const { guard, send, fail } = require('./_http');
const { toProject, PROJECT_DB } = require('./progress');

const FOLDER_DB = '431b72e6c0e0818cb063c9fd62b4d9a2'; // 📁 폴더
const text = (rt) => (rt || []).map((t) => t.plain_text ?? t.text?.content ?? '').join('');

function iconOf(ic) {
  if (!ic) return null;
  if (ic.type === 'emoji') return ic.emoji;
  if (ic.type === 'external') return ic.external?.url || null;
  if (ic.type === 'file') return ic.file?.url || null;
  return null;
}

async function queryAll(call, db) {
  const out = [];
  let cursor;
  do {
    const r = await call('POST', `/databases/${db}/query`, { start_cursor: cursor, page_size: 100 });
    out.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out;
}

function toFolder(pg, byId) {
  const p = pg.properties || {};
  const projects = (p['프로젝트']?.relation || []).map((r) => byId.get(r.id)).filter(Boolean);
  const percent = projects.length ? Math.round(projects.reduce((s, x) => s + x.percent, 0) / projects.length) : 0;
  return {
    id: pg.id,
    name: text(p['이름']?.title),
    color: p['색']?.select?.name || null,
    icon: iconOf(pg.icon),
    url: pg.url || null,
    percent,
    active: projects.filter((x) => !x.done).length,
    projects,
  };
}

module.exports = async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const c = guard(req, deps.env || process.env);
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      throw new HttpError(405, 'method not allowed');
    }
    const call = makeCall(c.token, deps.fetch);
    const [folders, projects] = await Promise.all([
      queryAll(call, c.get('FOLDER_DB_ID') || FOLDER_DB),
      queryAll(call, c.get('PROJECT_DB_ID') || PROJECT_DB),
    ]);
    const byId = new Map(projects.map((pg) => {
      const x = toProject(pg);
      const done = x.stage === '완료';
      return [pg.id, { ...x, percent: done ? 100 : x.percent, done, url: pg.url || null }];
    }));
    return send(res, 200, { folders: folders.map((f) => toFolder(f, byId)) });
  } catch (e) {
    return fail(res, e);
  }
};
