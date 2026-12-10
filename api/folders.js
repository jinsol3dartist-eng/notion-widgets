// FOLDERS 위젯 API. 📁 폴더 DB의 폴더마다 안에 든 🎬 프로젝트와 평균 진행률을 준다.
// GET /api/folders → { folders: [{id, name, color, icon, url, percent, active, projects:[{id, name, stage, deadline, percent, source, tasks, done, url}]}] }
// POST /api/folders {action:'addProject', folder, name, deadline?} → 그 폴더 안에 '기획' 단계 프로젝트를 만든다
//   폴더 진행률 = 안에 든 프로젝트 진행률 평균(완료는 100). 프로젝트 진행률 계산은 progress.js와 같다.
const { makeCall, HttpError } = require('./_lib');
const { guard, readBody, send, fail } = require('./_http');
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

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const bare = (id) => String(id || '').replace(/-/g, '');

async function addProject(call, folderDb, projectDb, b) {
  if (!/^[0-9a-f-]{32,36}$/i.test(String(b.folder || ''))) throw new HttpError(400, 'bad folder id');
  const name = String(b.name || '').trim();
  if (!name || name.length > 100) throw new HttpError(400, 'name must be 1-100 chars');
  if (b.deadline != null && b.deadline !== '' && !DATE_RE.test(b.deadline)) throw new HttpError(400, 'deadline must be YYYY-MM-DD');
  const f = await call('GET', `/pages/${b.folder}`);
  if (bare(f.parent?.database_id) !== bare(folderDb)) throw new HttpError(403, 'not a folder');
  const props = {
    '이름': { title: [{ text: { content: name } }] },
    '단계': { status: { name: '기획' } },
    '폴더': { relation: [{ id: b.folder }] },
  };
  if (b.deadline) props['마감일'] = { date: { start: b.deadline } };
  const pg = await call('POST', '/pages', { parent: { database_id: projectDb }, properties: props });
  const x = toProject(pg);
  return { ...x, name: x.name || name, stage: x.stage || '기획', percent: x.percent || 10, deadline: x.deadline || b.deadline || null, done: false, url: pg.url || null };
}

module.exports = async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const c = guard(req, deps.env || process.env);
    const call = makeCall(c.token, deps.fetch);
    const folderDb = c.get('FOLDER_DB_ID') || FOLDER_DB, projectDb = c.get('PROJECT_DB_ID') || PROJECT_DB;
    if (req.method === 'POST') {
      const b = await readBody(req);
      if (b.action !== 'addProject') throw new HttpError(400, 'unknown action');
      return send(res, 200, await addProject(call, folderDb, projectDb, b));
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET, POST');
      throw new HttpError(405, 'method not allowed');
    }
    const [folders, projects] = await Promise.all([
      queryAll(call, folderDb),
      queryAll(call, projectDb),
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
