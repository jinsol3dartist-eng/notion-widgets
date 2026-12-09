// 위젯 공통: 비밀키(#k=), 노션 API 부르기, 날짜 글자, 상태 표시.
const KIT = (() => {
  const hash = new URLSearchParams(location.hash.slice(1));
  const KEY = hash.get('k');
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const ym = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const won = (n) => Math.round(n).toLocaleString('ko-KR') + '원';
  // 404는 그 DB에 '습관 위젯' 연결이 없다는 뜻
  async function api(path, method = 'GET', body, dbName = 'DB') {
    const r = await fetch('/api/' + path, {
      method, headers: { 'x-widget-key': KEY, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(r.status === 401 ? '비밀키가 맞지 않아요' : r.status === 404 ? dbName + '에 위젯 연결이 필요해요' : (d.error || '연결 실패'));
    return d;
  }
  function status(text, err) { $('url').textContent = text; $('msg').textContent = err || ''; }
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  return { hash, KEY, $, ymd, ym, won, api, status, el };
})();
