// DAY-FLOW 위젯 API. 할 일 DB(✅ 할 일)와 하루 기록 DB(📸 하루 기록)를 쓴다.
// GET  /api/dayflow?date=YYYY-MM-DD   → 그날 할 일 + 밀린 할 일 + 회고(한 줄·기분)
// POST /api/dayflow {action, ...}
//   addTask    {name, date, quadrant?}
//   updateTask {id, name?, done?, quadrant?, slot?, order?, date?, project?}   (quadrant/slot/project에 null이면 비움)
//   deleteTask {id}                                    (노션 휴지통으로)
//   setReview  {date, line?, mood?}
// 모든 요청은 x-widget-key 헤더가 WIDGET_KEY와 같아야 한다.
const { makeCall, HttpError, DATE_RE } = require('./_lib');
const { guard, readBody, send, fail } = require('./_http');

const TASK_DB = '431b72e6c0e08159b3f9e48411558ec2'; // ✅ 할 일
const LOG_DB = '431b72e6c0e08105ab4cc549b85eb4f8';  // 📸 하루 기록
const PROJECT_DB = '431b72e6c0e0813587b7e2bfd62e1a6d'; // 🎬 프로젝트
const FOLDER_DB = '431b72e6c0e0818cb063c9fd62b4d9a2';  // 📁 폴더
const QUADRANTS = ['긴급·중요', '중요', '긴급', '나중에'];
const SLOTS = ['오전', '오후', '밤'];
const P = { name: '이름', done: '완료', date: '날짜', quadrant: '사분면', slot: '시간대', order: '순서', project: '프로젝트' };
const L = { title: '제목', date: '날짜', line: '한 줄', mood: '기분' };

const bare = (id) => String(id || '').replace(/-/g, '');
const text = (rt) => (rt || []).map((t) => t.plain_text ?? t.text?.content ?? '').join('');
const checkDate = (d) => { if (!DATE_RE.test(d || '')) throw new HttpError(400, 'date must be YYYY-MM-DD'); };

function toTask(pg) {
  const p = pg.properties || {};
  return {
    id: pg.id,
    name: text(p[P.name]?.title),
    done: !!p[P.done]?.checkbox,
    date: p[P.date]?.date?.start?.slice(0, 10) || null,
    quadrant: p[P.quadrant]?.select?.name || null,
    slot: p[P.slot]?.select?.name || null,
    order: typeof p[P.order]?.number === 'number' ? p[P.order].number : null,
    project: p[P.project]?.relation?.[0]?.id || null,
  };
}

function taskProps(fields) {
  const props = {};
  if ('name' in fields) {
    const n = String(fields.name || '').trim();
    if (!n || n.length > 100) throw new HttpError(400, 'name must be 1-100 chars');
    props[P.name] = { title: [{ text: { content: n } }] };
  }
  if ('done' in fields) {
    if (typeof fields.done !== 'boolean') throw new HttpError(400, 'done must be boolean');
    props[P.done] = { checkbox: fields.done };
  }
  if ('quadrant' in fields) {
    if (fields.quadrant !== null && !QUADRANTS.includes(fields.quadrant)) throw new HttpError(400, 'bad quadrant');
    props[P.quadrant] = { select: fields.quadrant ? { name: fields.quadrant } : null };
  }
  if ('slot' in fields) {
    if (fields.slot !== null && !SLOTS.includes(fields.slot)) throw new HttpError(400, 'bad slot');
    props[P.slot] = { select: fields.slot ? { name: fields.slot } : null };
  }
  if ('date' in fields) {
    checkDate(fields.date);
    props[P.date] = { date: { start: fields.date } };
  }
  if ('order' in fields) {
    if (fields.order !== null && !Number.isFinite(fields.order)) throw new HttpError(400, 'bad order');
    props[P.order] = { number: fields.order };
  }
  return props;
}

function makeDayflow(token, fetchImpl, ids = {}) {
  const call = makeCall(token, fetchImpl);
  const taskDb = ids.taskDb || TASK_DB, logDb = ids.logDb || LOG_DB, projectDb = ids.projectDb || PROJECT_DB, folderDb = ids.folderDb || FOLDER_DB;

  async function queryAll(db, body) {
    const out = [];
    let cursor;
    do {
      const r = await call('POST', `/databases/${db}/query`, { ...body, start_cursor: cursor, page_size: 100 });
      out.push(...r.results);
      cursor = r.has_more ? r.next_cursor : undefined;
    } while (cursor);
    return out;
  }

  // 그 id가 정말 할 일 DB의 페이지인지 확인한다 (다른 노션 페이지를 건드리지 않게).
  async function ownTask(id) {
    if (!/^[0-9a-f-]{32,36}$/i.test(String(id || ''))) throw new HttpError(400, 'bad id');
    const pg = await call('GET', `/pages/${id}`);
    if (bare(pg.parent?.database_id) !== bare(taskDb)) throw new HttpError(403, 'not a task');
    return pg;
  }

  // 끝나지 않은 프로젝트 목록. 프로젝트 DB가 연결 안 됐으면 빈 목록(하루 화면은 계속 동작).
  async function openProjects() {
    try {
      const pages = await queryAll(projectDb, { sorts: [{ timestamp: 'created_time', direction: 'ascending' }] });
      return pages
        .filter((pg) => (pg.properties?.['단계']?.status?.name || pg.properties?.['단계']?.select?.name) !== '완료')
        .map((pg) => ({ id: pg.id, name: text(pg.properties?.['이름']?.title), folder: pg.properties?.['폴더']?.relation?.[0]?.id || null }));
    } catch (e) {
      if (e instanceof HttpError && (e.status === 404 || e.status === 403)) return [];
      throw e;
    }
  }

  // 폴더 목록(이름·색·아이콘). 폴더 DB가 연결 안 됐으면 빈 목록.
  async function listFolders() {
    try {
      const pages = await queryAll(folderDb, { sorts: [{ timestamp: 'created_time', direction: 'ascending' }] });
      return pages.map((pg) => ({
        id: pg.id,
        name: text(pg.properties?.['이름']?.title),
        color: pg.properties?.['색']?.select?.name || null,
        icon: pg.icon?.type === 'emoji' ? pg.icon.emoji : pg.icon?.external?.url || pg.icon?.file?.url || null,
      }));
    } catch (e) {
      if (e instanceof HttpError && (e.status === 404 || e.status === 403)) return [];
      throw e;
    }
  }

  async function ownProject(id) {
    if (!/^[0-9a-f-]{32,36}$/i.test(String(id || ''))) throw new HttpError(400, 'bad project id');
    const pg = await call('GET', `/pages/${id}`);
    if (bare(pg.parent?.database_id) !== bare(projectDb)) throw new HttpError(403, 'not a project');
  }

  async function logPage(date) {
    const [pg] = await queryAll(logDb, {
      filter: { property: L.date, date: { equals: date } },
      sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
    });
    return pg || null;
  }

  async function getDay(date) {
    checkDate(date);
    const [tasks, log, logSchema, projects, folders] = await Promise.all([
      queryAll(taskDb, {
        filter: { or: [
          { property: P.date, date: { equals: date } },
          { and: [{ property: P.done, checkbox: { equals: false } }, { property: P.date, date: { before: date } }] },
          { and: [{ property: P.done, checkbox: { equals: false } }, { property: P.date, date: { is_empty: true } }] },
        ] },
        sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
      }),
      logPage(date),
      call('GET', `/databases/${logDb}`),
      openProjects(),
      listFolders(),
    ]);
    const moods = (logSchema.properties?.[L.mood]?.select?.options || []).map((o) => o.name);
    return {
      date,
      tasks: tasks.map(toTask),
      review: { line: text(log?.properties?.[L.line]?.rich_text), mood: log?.properties?.[L.mood]?.select?.name || null },
      moods,
      projects,
      folders,
    };
  }

  async function addTask({ name, date, quadrant }) {
    checkDate(date);
    const props = taskProps(quadrant === undefined ? { name } : { name, quadrant });
    props[P.date] = { date: { start: date } };
    const pg = await call('POST', '/pages', { parent: { database_id: taskDb }, properties: props });
    return toTask(pg);
  }

  async function updateTask(b) {
    const fields = {};
    for (const k of ['name', 'done', 'quadrant', 'slot', 'order', 'date']) if (k in b) fields[k] = b[k];
    const props = taskProps(fields);
    if ('project' in b) {
      if (b.project !== null) await ownProject(b.project);
      props[P.project] = { relation: b.project ? [{ id: b.project }] : [] };
    }
    if (!Object.keys(props).length) throw new HttpError(400, 'nothing to update');
    await ownTask(b.id);
    return toTask(await call('PATCH', `/pages/${b.id}`, { properties: props }));
  }

  async function deleteTask({ id }) {
    await ownTask(id);
    await call('PATCH', `/pages/${id}`, { archived: true });
    return { id, deleted: true };
  }

  async function setReview({ date, line, mood }) {
    checkDate(date);
    const props = {};
    if (line !== undefined) {
      const l = String(line ?? '');
      if (l.length > 300) throw new HttpError(400, 'line too long');
      props[L.line] = { rich_text: l ? [{ text: { content: l } }] : [] };
    }
    if (mood !== undefined) {
      const s = await call('GET', `/databases/${logDb}`);
      const opts = (s.properties?.[L.mood]?.select?.options || []).map((o) => o.name);
      if (mood !== null && !opts.includes(mood)) throw new HttpError(400, 'unknown mood');
      props[L.mood] = { select: mood ? { name: mood } : null };
    }
    if (!Object.keys(props).length) throw new HttpError(400, 'nothing to update');
    const pg = await logPage(date);
    if (pg) { await call('PATCH', `/pages/${pg.id}`, { properties: props }); return { pageId: pg.id, created: false }; }
    props[L.title] = { title: [{ text: { content: date } }] };
    props[L.date] = { date: { start: date } };
    const created = await call('POST', '/pages', { parent: { database_id: logDb }, properties: props });
    return { pageId: created.id, created: true };
  }

  return { getDay, addTask, updateTask, deleteTask, setReview };
}

module.exports = async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const c = guard(req, deps.env || process.env);
    const df = makeDayflow(c.token, deps.fetch, { taskDb: c.get('TASK_DB_ID'), logDb: c.get('HABIT_DB_ID'), projectDb: c.get('PROJECT_DB_ID'), folderDb: c.get('FOLDER_DB_ID') });
    if (req.method === 'GET') {
      const url = new URL(req.url, 'http://x');
      return send(res, 200, await df.getDay(url.searchParams.get('date') || ''));
    }
    if (req.method === 'POST') {
      const b = await readBody(req);
      const fn = { addTask: df.addTask, updateTask: df.updateTask, deleteTask: df.deleteTask, setReview: df.setReview }[b.action];
      if (!fn) throw new HttpError(400, 'unknown action');
      return send(res, 200, await fn(b));
    }
    res.setHeader('Allow', 'GET, POST');
    throw new HttpError(405, 'method not allowed');
  } catch (e) {
    return fail(res, e);
  }
};
module.exports.QUADRANTS = QUADRANTS;
module.exports.SLOTS = SLOTS;
