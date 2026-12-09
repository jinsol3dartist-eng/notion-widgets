// PROGRESS 위젯 API. 🎬 프로젝트 DB에서 끝나지 않은 프로젝트의 진행률을 준다.
// GET /api/progress → { projects: [{id, name, stage, deadline, percent, source, tasks}] }
//   연결된 할 일이 있으면 그 완료 비율(source 'tasks'), 없으면 단계로 어림한 값(source 'stage').
// 모든 요청은 x-widget-key 헤더가 WIDGET_KEY와 같아야 한다.
const { makeCall, HttpError } = require('./_lib');
const { guard, send, fail } = require('./_http');

const PROJECT_DB = '431b72e6c0e0813587b7e2bfd62e1a6d'; // 🎬 프로젝트
const STAGE_PERCENT = { '기획': 10, '보류': 10, '제작': 50, '렌더·출력': 85, '완료': 100 };
const DONE_STAGE = '완료';

const text = (rt) => (rt || []).map((t) => t.plain_text ?? t.text?.content ?? '').join('');

function toProject(pg) {
  const p = pg.properties || {};
  const stage = p['단계']?.status?.name || p['단계']?.select?.name || null;
  const tasks = (p['할 일']?.relation || []).length;
  const roll = p['진행률']?.rollup?.number;
  const percent = tasks > 0
    ? Math.round((typeof roll === 'number' ? roll : 0) * 100)
    : (STAGE_PERCENT[stage] ?? 0);
  return {
    id: pg.id,
    name: text(p['이름']?.title),
    stage,
    deadline: p['마감일']?.date?.start?.slice(0, 10) || null,
    percent,
    source: tasks > 0 ? 'tasks' : 'stage',
    tasks,
  };
}

async function listProjects(call, db) {
  const out = [];
  let cursor;
  do {
    const r = await call('POST', `/databases/${db}/query`, { start_cursor: cursor, page_size: 100 });
    out.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out.map(toProject).filter((x) => x.stage !== DONE_STAGE);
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
    return send(res, 200, { projects: await listProjects(call, c.get('PROJECT_DB_ID') || PROJECT_DB) });
  } catch (e) {
    return fail(res, e);
  }
};
module.exports.toProject = toProject;
module.exports.PROJECT_DB = PROJECT_DB;
