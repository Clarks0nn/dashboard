/* 대시보드 공용 상태 저장 API (Cloudflare Pages Functions + Workers KV)
 *
 * GET       /api/state  → 저장된 상태 JSON (없으면 {})
 * PUT·POST  /api/state  → 전달한 필드만 병합 저장한 뒤 최신 상태 반환
 *
 * 병합 대상 필드: waterLog, campingMemos, manualCamping, todos, memo, aisSaved, notice
 * 응답 모양과 값 검증 규칙은 Netlify 판(netlify/functions/state.mjs)과 같습니다.
 *
 * KV는 값이 전 세계 엣지에 최대 60초 늦게 퍼질 수 있어, 상태를 통짜 한 덩어리로
 * 읽고-고쳐-쓰면 다른 기기가 방금 저장한 필드까지 예전 값으로 되돌릴 수 있습니다.
 * 그래서 필드마다 키를 나눠(state:waterLog …) 저장하고, 각 키 안에 값과 저장 시각을
 * 함께 둡니다. 한 기기가 물준 날을 저장해도 다른 기기의 메모 저장이 그 값을 덮지 않습니다.
 *
 * 바인딩: Pages 프로젝트의 Settings → Bindings 에 KV 네임스페이스를
 *         변수명 DASHBOARD_KV 로 연결해야 합니다. 없으면 503을 돌려주고,
 *         대시보드는 그때 이 기기의 localStorage로 조용히 계속 동작합니다.
 */

const KV_KEY_PREFIX = 'state:';
const FIELD_KEYS = {
  waterLog: KV_KEY_PREFIX + 'waterLog',
  campingMemos: KV_KEY_PREFIX + 'campingMemos',
  manualCamping: KV_KEY_PREFIX + 'manualCamping',
  todos: KV_KEY_PREFIX + 'todos',
  memo: KV_KEY_PREFIX + 'memo',
  aisSaved: KV_KEY_PREFIX + 'aisSaved',
  notice: KV_KEY_PREFIX + 'notice'
};

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_MEMO_CHARS = 20000;
const MAX_TODOS = 300;
const MAX_TODO_CHARS = 500;
const MAX_AIS_BYTES = 400 * 1024;
const MAX_CAMP_MEMOS = 100;
const MAX_CAMP_MEMO_CHARS = 200;
const MAX_NOTICE_CHARS = 500;
const MAX_MANUAL_CAMPING = 100;

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0'
};

function reply(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: JSON_HEADERS
  });
}

function fail(code, status, detail) {
  const body = { ok: false, error: code };
  if (detail) body.detail = String(detail).slice(0, 300);
  return reply(body, status);
}

function isISODate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/* 화분 물주기 기록: { "1": "2026-12-06", ... } — 형식이 틀린 값이 하나라도 있으면 통째로 거부 */
function cleanWaterLog(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!/^\d{1,3}$/.test(key)) return null;
    if (!isISODate(value[key])) return null;
    out[key] = value[key];
  }
  return out;
}

/* 캠핑장 예약내역 메모: { "2026-12-18_H-129": "장작 챙기기", ... } — 키는 출발일_사이트 */
function cleanCampingMemos(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  const keys = Object.keys(value).slice(0, MAX_CAMP_MEMOS);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (typeof key !== 'string' || !key || key.length > 80) continue;
    const text = typeof value[key] === 'string' ? value[key].slice(0, MAX_CAMP_MEMO_CHARS) : '';
    if (!text.trim()) continue;
    out[key] = text;
  }
  return out;
}

/* 직접 입력 캠핑 예약: [{ id, campName, startDate, endDate, site, memo }] */
function cleanManualCamping(value) {
  if (!Array.isArray(value)) return null;
  const out = [];
  const list = value.slice(0, MAX_MANUAL_CAMPING);
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const campName = typeof item.campName === 'string' ? item.campName.trim().slice(0, 80) : '';
    if (!campName) continue;
    if (!isISODate(item.startDate) || !isISODate(item.endDate)) continue;
    if (item.endDate <= item.startDate) continue;
    out.push({
      id: typeof item.id === 'string' && item.id ? item.id.slice(0, 60) : 'm' + out.length,
      campName: campName,
      startDate: item.startDate,
      endDate: item.endDate,
      site: typeof item.site === 'string' ? item.site.trim().slice(0, 40) : '',
      memo: typeof item.memo === 'string' ? item.memo.trim().slice(0, 200) : ''
    });
  }
  return out;
}

/* 할 일 목록: [{ id, text, done, due(YYYY-MM-DD, 없으면 '') }] */
function cleanTodos(value) {
  if (!Array.isArray(value)) return null;
  const out = [];
  const list = value.slice(0, MAX_TODOS);
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, MAX_TODO_CHARS) : '';
    if (!text) continue;
    const id = typeof item.id === 'string' && item.id ? item.id.slice(0, 60) : 't' + out.length;
    /* due(날짜)는 없던 예전 항목과도 호환: 있으면 ISO 날짜만, 아니면 빈 값 */
    const due = isISODate(item.due) ? item.due : '';
    out.push({ id: id, text: text, done: item.done === true, due: due });
  }
  return out;
}

/* AI 현황 편집 상태: { savedAt, ais } */
function cleanAisSaved(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (!Array.isArray(value.ais)) return null;
  const saved = {
    savedAt: typeof value.savedAt === 'string' ? value.savedAt : new Date().toISOString(),
    ais: value.ais.slice(0, 30)
  };
  if (JSON.stringify(saved.ais).length > MAX_AIS_BYTES) return null;
  return saved;
}

/* 알림 배너 공지: 문자열 또는 { id, text, href } — 비우려면 null/빈 문자열 */
function cleanNotice(value) {
  if (typeof value === 'string') return value.trim().slice(0, MAX_NOTICE_CHARS);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const text = typeof value.text === 'string' ? value.text.trim().slice(0, MAX_NOTICE_CHARS) : '';
  if (!text) return '';
  const out = { text: text };
  if (typeof value.id === 'string' && value.id) out.id = value.id.slice(0, 80);
  if (typeof value.href === 'string' && /^https:\/\//.test(value.href)) out.href = value.href.slice(0, 500);
  return out;
}

function kvFrom(context) {
  const kv = context && context.env ? context.env.DASHBOARD_KV : null;
  if (!kv || typeof kv.get !== 'function' || typeof kv.put !== 'function') return null;
  return kv;
}

/* 키 하나 읽기: { value, updatedAt } 또는 null */
async function readEntry(kv, key) {
  const stored = await kv.get(key, { type: 'json' });
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
  if (!Object.prototype.hasOwnProperty.call(stored, 'value')) return null;
  return stored;
}

async function readState(kv) {
  const names = Object.keys(FIELD_KEYS);
  const entries = await Promise.all(names.map(function (name) {
    return readEntry(kv, FIELD_KEYS[name]).catch(function () { return null; });
  }));

  const state = {};
  let updatedAt = null;
  for (let i = 0; i < names.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;
    const name = names[i];
    const value = entry.value;
    if (name === 'memo') {
      if (typeof value !== 'string') continue;
    } else if (name === 'notice') {
      if (typeof value !== 'string' && (!value || typeof value !== 'object' || Array.isArray(value))) continue;
    } else if (name === 'todos' || name === 'manualCamping') {
      if (!Array.isArray(value)) continue;
    } else if (!value || typeof value !== 'object' || Array.isArray(value)) {
      continue;
    }
    state[name] = value;
    if (typeof entry.updatedAt === 'string' && (!updatedAt || entry.updatedAt > updatedAt)) {
      updatedAt = entry.updatedAt;
    }
  }
  if (updatedAt) state.updatedAt = updatedAt;
  return state;
}

async function writeEntry(kv, key, value, updatedAt) {
  await kv.put(key, JSON.stringify({ value: value, updatedAt: updatedAt }));
}

function methodNotAllowed() {
  const res = reply({ ok: false, error: 'method_not_allowed' }, 405);
  res.headers.set('Allow', 'GET, HEAD, PUT, POST, OPTIONS');
  return res;
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      'Allow': 'GET, HEAD, PUT, POST, OPTIONS',
      'Access-Control-Allow-Methods': 'GET, HEAD, PUT, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store'
    }
  });
}

export async function onRequestGet(context) {
  const kv = kvFrom(context);
  if (!kv) return fail('kv_unavailable', 503, 'DASHBOARD_KV binding is missing');

  try {
    const state = await readState(kv);
    return reply(state);
  } catch (err) {
    return fail('read_failed', 500, err && err.message);
  }
}

export async function onRequestHead(context) {
  const kv = kvFrom(context);
  if (!kv) return fail('kv_unavailable', 503, 'DASHBOARD_KV binding is missing');
  return new Response(null, { status: 200, headers: JSON_HEADERS });
}

export async function onRequestPut(context) {
  return handleWrite(context);
}

export async function onRequestPost(context) {
  return handleWrite(context);
}

/* GET·HEAD·PUT·POST·OPTIONS 외의 메서드 */
export async function onRequest() {
  return methodNotAllowed();
}

async function handleWrite(context) {
  const kv = kvFrom(context);
  if (!kv) return fail('kv_unavailable', 503, 'DASHBOARD_KV binding is missing');

  let raw;
  try {
    raw = await context.request.text();
  } catch (err) {
    return fail('body_unreadable', 400, err && err.message);
  }
  if (raw.length > MAX_BODY_BYTES) return fail('payload_too_large', 413);

  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch (err) {
    return fail('invalid_json', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('invalid_body', 400);

  const writes = [];
  const changed = {};

  if (Object.prototype.hasOwnProperty.call(body, 'waterLog')) {
    const waterLog = cleanWaterLog(body.waterLog);
    if (!waterLog) return fail('invalid_waterLog', 400);
    writes.push([FIELD_KEYS.waterLog, waterLog]);
    changed.waterLog = waterLog;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'campingMemos')) {
    if (body.campingMemos === null) {
      try {
        await kv.delete(FIELD_KEYS.campingMemos);
      } catch (err) {
        return fail('write_failed', 500, err && err.message);
      }
      changed.campingMemos = null;
    } else {
      const campingMemos = cleanCampingMemos(body.campingMemos);
      if (!campingMemos) return fail('invalid_campingMemos', 400);
      writes.push([FIELD_KEYS.campingMemos, campingMemos]);
      changed.campingMemos = campingMemos;
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'manualCamping')) {
    const manualCamping = cleanManualCamping(body.manualCamping);
    if (!manualCamping) return fail('invalid_manualCamping', 400);
    writes.push([FIELD_KEYS.manualCamping, manualCamping]);
    changed.manualCamping = manualCamping;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'todos')) {
    const todos = cleanTodos(body.todos);
    if (!todos) return fail('invalid_todos', 400);
    writes.push([FIELD_KEYS.todos, todos]);
    changed.todos = todos;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'memo')) {
    if (typeof body.memo !== 'string') return fail('invalid_memo', 400);
    const memo = body.memo.slice(0, MAX_MEMO_CHARS);
    writes.push([FIELD_KEYS.memo, memo]);
    changed.memo = memo;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'notice')) {
    if (body.notice === null) {
      try {
        await kv.delete(FIELD_KEYS.notice);
      } catch (err) {
        return fail('write_failed', 500, err && err.message);
      }
      changed.notice = null;
    } else {
      const notice = cleanNotice(body.notice);
      if (notice === null) return fail('invalid_notice', 400);
      writes.push([FIELD_KEYS.notice, notice]);
      changed.notice = notice;
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'aisSaved')) {
    if (body.aisSaved === null) {
      try {
        await kv.delete(FIELD_KEYS.aisSaved);
      } catch (err) {
        return fail('write_failed', 500, err && err.message);
      }
      changed.aisSaved = null;
    } else {
      const aisSaved = cleanAisSaved(body.aisSaved);
      if (!aisSaved) return fail('invalid_aisSaved', 400);
      writes.push([FIELD_KEYS.aisSaved, aisSaved]);
      changed.aisSaved = aisSaved;
    }
  }

  /* 응답에 쓸 병합 결과는 쓰기 전에 읽어 둔 현재 값 + 이번에 바꾼 값입니다. */
  let current;
  try {
    current = await readState(kv);
  } catch (err) {
    return fail('read_failed', 500, err && err.message);
  }

  const next = Object.assign({}, current);
  const updatedAt = new Date().toISOString();
  for (const name of Object.keys(changed)) {
    if (changed[name] === null) delete next[name];
    else next[name] = changed[name];
  }
  next.updatedAt = updatedAt;

  try {
    await Promise.all(writes.map(function (pair) {
      return writeEntry(kv, pair[0], pair[1], updatedAt);
    }));
  } catch (err) {
    return fail('write_failed', 500, err && err.message);
  }

  return reply(next);
}
