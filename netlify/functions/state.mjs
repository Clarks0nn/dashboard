/* 대시보드 공용 상태 저장 API (Netlify Functions v2 + Netlify Blobs)
 *
 * GET  /.netlify/functions/state  → 저장된 상태 JSON (없으면 {})
 * PUT  /.netlify/functions/state  → 전달한 필드만 병합 저장 후 최신 상태 반환
 * POST 위와 동일
 *
 * 병합 대상 필드: waterLog, campingMemos, manualCamping, todos, memo, aisSaved, notice
 */

import { getStore } from '@netlify/blobs';

const STORE_NAME = 'dashboard-state';
const BLOB_KEY = 'main';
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

/* 화분 물주기 기록: { "1": "2026-12-07", ... } — 형식이 틀린 값이 하나라도 있으면 통째로 거부 */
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

async function readState(store) {
  /* 기기 간 즉시 반영을 위해 강한 일관성으로 읽습니다. */
  const stored = await store.get(BLOB_KEY, { type: 'json', consistency: 'strong' });
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  return stored;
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

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { 'Allow': 'GET, HEAD, PUT, POST, OPTIONS', 'Cache-Control': 'no-store' }
    });
  }

  let store;
  try {
    store = getStore(STORE_NAME);
  } catch (err) {
    return fail('store_unavailable', 500, err && err.message);
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    try {
      const state = await readState(store);
      return reply(state);
    } catch (err) {
      return fail('read_failed', 500, err && err.message);
    }
  }

  if (req.method !== 'PUT' && req.method !== 'POST') {
    return reply({ ok: false, error: 'method_not_allowed' }, 405);
  }

  let raw;
  try {
    raw = await req.text();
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

  let current;
  try {
    current = await readState(store);
  } catch (err) {
    return fail('read_failed', 500, err && err.message);
  }

  const next = Object.assign({}, current);

  if (Object.prototype.hasOwnProperty.call(body, 'waterLog')) {
    const waterLog = cleanWaterLog(body.waterLog);
    if (!waterLog) return fail('invalid_waterLog', 400);
    next.waterLog = waterLog;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'campingMemos')) {
    if (body.campingMemos === null) {
      delete next.campingMemos;
    } else {
      const campingMemos = cleanCampingMemos(body.campingMemos);
      if (!campingMemos) return fail('invalid_campingMemos', 400);
      next.campingMemos = campingMemos;
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'manualCamping')) {
    const manualCamping = cleanManualCamping(body.manualCamping);
    if (!manualCamping) return fail('invalid_manualCamping', 400);
    next.manualCamping = manualCamping;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'todos')) {
    const todos = cleanTodos(body.todos);
    if (!todos) return fail('invalid_todos', 400);
    next.todos = todos;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'memo')) {
    if (typeof body.memo !== 'string') return fail('invalid_memo', 400);
    next.memo = body.memo.slice(0, MAX_MEMO_CHARS);
  }

  if (Object.prototype.hasOwnProperty.call(body, 'notice')) {
    if (body.notice === null) {
      delete next.notice;
    } else {
      const notice = cleanNotice(body.notice);
      if (notice === null) return fail('invalid_notice', 400);
      next.notice = notice;
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'aisSaved')) {
    if (body.aisSaved === null) {
      delete next.aisSaved;
    } else {
      const aisSaved = cleanAisSaved(body.aisSaved);
      if (!aisSaved) return fail('invalid_aisSaved', 400);
      next.aisSaved = aisSaved;
    }
  }

  next.updatedAt = new Date().toISOString();

  try {
    await store.set(BLOB_KEY, JSON.stringify(next), { metadata: { updatedAt: next.updatedAt } });
  } catch (err) {
    return fail('write_failed', 500, err && err.message);
  }

  return reply(next);
}
