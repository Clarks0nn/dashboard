/* 샤오미 로봇청소기 X10+ 상태 API (Cloudflare Pages Functions + Xiaomi Cloud MIoT)
 *
 * GET /api/vacuum
 *   → { ok, updatedAt, name, model, online, status, statusCode, battery,
 *       chargingState, fault, suctionMode, cleaningTimeMin, cleaningArea,
 *       lastCleanStart, consumables: { mainBrush, sideBrush, filter, mop },
 *       totalCleanTimeMin, totalCleanTimes, totalCleanArea }
 *   조회 전용입니다. 시작/일시정지/복귀 같은 제어는 넣지 않습니다
 *   (대시보드가 로그인 없이 공개돼 있기 때문입니다).
 *
 * 연동 방식: micloud/python-miio의 클라우드 구현과 같은 흐름입니다.
 *   account.xiaomi.com 로그인(sid=xiaomiio, 비밀번호 MD5 해시)
 *   → ssecurity/serviceToken → api.io.mi.com 서명 요청(HMAC-SHA256)
 *   → /home/device_list에서 dreame.vacuum.p2114a 찾기
 *   → /miotspec/prop/get으로 속성 조회
 * 속성 번호는 MIoT spec(dreame.vacuum.p2114a) 기준입니다.
 *
 * 필요한 환경변수 (Pages 프로젝트 Settings → Variables and Secrets):
 *   XIAOMI_USERNAME  Xiaomi 계정 아이디(이메일/전화번호/계정 ID)
 *   XIAOMI_PASSWORD  Xiaomi 계정 비밀번호 (Secret으로 등록 권장)
 *   XIAOMI_REGION    (선택) Xiaomi Home 앱 서버 지역. 기본 kr.
 *                    앱 지역이 대한민국이 아니면 de/cn/sg/us/ru/i2 등으로 바꾸세요.
 *
 * 자격증명은 코드에 넣지 않고 응답/로그에도 노출하지 않습니다.
 * 환경변수가 없으면 503 not_configured를 돌려주고 카드는 설정 안내만 표시합니다.
 * 샤오미 로그인은 캡차/2단계 인증이 걸리면 자동 로그인이 막힐 수 있고,
 * 토큰이 만료되면 다시 로그인합니다(모듈 범위 캐시).
 */

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0'
};
const UA = 'Android-7.1.1-1.0.0-ONEPLUS A3010-136-%s APP/xiaomi.smarthome APPV/62830';
const MODEL = 'dreame.vacuum.p2114a';

function reply(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: JSON_HEADERS
  });
}

/* 로그인 세션은 모듈 범위 캐시. 실패하면 버리고 한 번 다시 로그인합니다. */
let authCache = null; /* { userId, ssecurity, serviceToken, deviceId, at } */
let deviceCache = null; /* { did, name, model, region, at } */

/* ---------- MD5 (비밀번호 해시용, WebCrypto에 MD5가 없어 직접 구현) ---------- */
function md5Hex(input) {
  const bytes = new TextEncoder().encode(input);
  const K = [];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
             5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
             4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
             6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
  const rotl = function (x, c) { return (x << c) | (x >>> (32 - c)); };
  const padded = Array.from(bytes);
  const bitLen = bytes.length * 8;
  padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0);
  for (let i = 0; i < 8; i++) padded.push(Math.floor(bitLen / Math.pow(2, 8 * i)) % 256);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < padded.length; off += 64) {
    const M = [];
    for (let i = 0; i < 16; i++) {
      M[i] = padded[off + i * 4] | (padded[off + i * 4 + 1] << 8) |
             (padded[off + i * 4 + 2] << 16) | (padded[off + i * 4 + 3] << 24);
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) | 0;
      A = D; D = C; C = B;
      B = (B + rotl(F, S[i])) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  return [a0, b0, c0, d0].map(function (x) {
    let s = '';
    for (let i = 0; i < 4; i++) s += ((x >>> (8 * i)) & 0xff).toString(16).padStart(2, '0');
    return s;
  }).join('');
}

/* ---------- base64 / 서명 도우미 ---------- */
function b64encode(bytes) {
  let s = '';
  bytes.forEach(function (b) { s += String.fromCharCode(b); });
  return btoa(s);
}
function b64decode(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function sha256Bytes(parts) {
  let len = 0;
  parts.forEach(function (p) { len += p.length; });
  const buf = new Uint8Array(len);
  let off = 0;
  parts.forEach(function (p) { buf.set(p, off); off += p.length; });
  return new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
}
async function hmacSha256(keyBytes, text) {
  const key = await crypto.subtle.importKey('raw', keyBytes,
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}
function randomDeviceId() {
  const seq = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const rnd = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(rnd).map(function (b) { return seq[b % seq.length]; }).join('');
}
function parseXiaomiJson(text) {
  /* 응답 앞에 &&&START&&& 접두사가 붙습니다. */
  const start = text.indexOf('{');
  if (start < 0) throw new Error('bad_login_response');
  return JSON.parse(text.slice(start));
}

/* ---------- 로그인 ---------- */
async function login(env) {
  const deviceId = randomDeviceId();
  const ua = UA.replace('%s', deviceId);
  const cookies = 'sdkVersion=3.8.6; deviceId=' + deviceId;

  const step1 = await fetch(
    'https://account.xiaomi.com/pass/serviceLogin?sid=xiaomiio&_json=true',
    { headers: { 'User-Agent': ua, Cookie: cookies } });
  const payload = parseXiaomiJson(await step1.text());
  const form = new URLSearchParams();
  ['sid', 'qs', 'callback', '_sign'].forEach(function (k) {
    if (payload[k] != null) form.set(k, payload[k]);
  });
  form.set('user', env.XIAOMI_USERNAME);
  form.set('hash', md5Hex(env.XIAOMI_PASSWORD).toUpperCase());

  const step2 = await fetch('https://account.xiaomi.com/pass/serviceLoginAuth2?_json=true', {
    method: 'POST',
    headers: {
      'User-Agent': ua,
      Cookie: cookies,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: form.toString()
  });
  const data = parseXiaomiJson(await step2.text());
  if (!data.location || !data.ssecurity) {
    /* 캡차/2단계 인증이 걸리면 notificationUrl 등이 옵니다. */
    const err = new Error(data.notificationUrl ? 'login_verification_required' : 'login_failed');
    err.code = data.notificationUrl ? 'verification_required' : 'login_failed';
    throw err;
  }

  const step3 = await fetch(data.location, {
    headers: { 'User-Agent': ua },
    redirect: 'manual'
  });
  const setCookie = step3.headers.get('set-cookie') || '';
  const m = setCookie.match(/serviceToken=([^;]+)/);
  if (!m) {
    const err = new Error('login_failed');
    err.code = 'login_failed';
    throw err;
  }
  authCache = {
    userId: String(data.userId),
    ssecurity: data.ssecurity,
    serviceToken: m[1],
    deviceId: deviceId,
    at: Date.now()
  };
  return authCache;
}

/* ---------- 서명 API 호출 ---------- */
async function apiCall(env, region, path, dataObj) {
  const auth = authCache;
  const base = region === 'cn'
    ? 'https://api.io.mi.com/app'
    : 'https://' + region + '.api.io.mi.com/app';
  const data = JSON.stringify(dataObj);
  const nonceBytes = new Uint8Array(12);
  nonceBytes.set(crypto.getRandomValues(new Uint8Array(8)), 0);
  const minutes = Math.floor(Date.now() / 60000);
  nonceBytes[8] = (minutes >>> 24) & 0xff;
  nonceBytes[9] = (minutes >>> 16) & 0xff;
  nonceBytes[10] = (minutes >>> 8) & 0xff;
  nonceBytes[11] = minutes & 0xff;
  const nonce = b64encode(nonceBytes);
  const signedNonceBytes = await sha256Bytes([b64decode(auth.ssecurity), nonceBytes]);
  const signedNonce = b64encode(signedNonceBytes);
  const signText = [path, signedNonce, nonce, 'data=' + data].join('&');
  const signature = b64encode(await hmacSha256(signedNonceBytes, signText));

  const form = new URLSearchParams();
  form.set('signature', signature);
  form.set('_nonce', nonce);
  form.set('data', data);
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'User-Agent': UA.replace('%s', auth.deviceId),
      'x-xiaomi-protocal-flag-cli': 'PROTOCAL-HTTP2',
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: 'userId=' + auth.userId + '; serviceToken=' + auth.serviceToken + '; locale=ko_KR'
    },
    body: form.toString()
  });
  const json = await res.json().catch(function () { return null; });
  if (!json || json.code !== 0) {
    const err = new Error('xiaomi_api_failed');
    err.code = 'api_failed';
    err.apiCode = json ? json.code : res.status;
    throw err;
  }
  return json.result;
}

async function findDevice(env, region) {
  if (deviceCache && deviceCache.region === region &&
      Date.now() - deviceCache.at < 3600000) {
    return deviceCache;
  }
  const result = await apiCall(env, region, '/home/device_list',
    { getVirtualModel: false, getHuamiDevices: 0 });
  const list = (result && result.list) || [];
  const dev = list.find(function (d) { return d.model === MODEL; }) ||
    list.find(function (d) { return /vacuum/.test(d.model || ''); });
  if (!dev) {
    const err = new Error('device_not_found');
    err.code = 'device_not_found';
    throw err;
  }
  deviceCache = {
    did: String(dev.did),
    name: dev.name || '로봇청소기',
    model: dev.model,
    online: dev.isOnline !== false,
    region: region,
    at: Date.now()
  };
  return deviceCache;
}

/* MIoT spec (dreame.vacuum.p2114a) 속성 */
const PROPS = [
  ['status', 2, 1], ['fault', 2, 2], ['suctionMode', 2, 3],
  ['battery', 3, 1], ['chargingState', 3, 2],
  ['cleaningTimeMin', 4, 2], ['cleaningArea', 4, 3], ['lastCleanStart', 4, 8],
  ['mainBrushLife', 9, 2], ['mainBrushLeftHours', 9, 1],
  ['sideBrushLife', 10, 2], ['sideBrushLeftHours', 10, 1],
  ['filterLife', 11, 1], ['filterLeftHours', 11, 2],
  ['mopLife', 18, 1], ['mopLeftHours', 18, 2],
  ['totalCleanTimeMin', 12, 2], ['totalCleanTimes', 12, 3], ['totalCleanArea', 12, 4]
];
const STATUS_KO = {
  1: '청소 중', 2: '대기', 3: '일시정지', 4: '일시정지', 5: '복귀 중',
  6: '충전 중', 7: '물걸레 청소 중', 8: '물걸레 건조 중', 9: '물걸레 세척 중',
  10: '물걸레 세척하러 복귀 중', 11: '지도 작성 중', 12: '청소·물걸레 중',
  13: '충전 완료'
};

async function fetchVacuum(env, region) {
  const dev = await findDevice(env, region);
  const params = PROPS.map(function (p) {
    return { did: dev.did, siid: p[1], piid: p[2] };
  });
  const result = await apiCall(env, region, '/miotspec/prop/get', { params: params });
  const values = {};
  (Array.isArray(result) ? result : []).forEach(function (r) {
    if (r && r.code === 0) values[r.siid + '.' + r.piid] = r.value;
  });
  const get = function (key) {
    const p = PROPS.find(function (x) { return x[0] === key; });
    return p ? values[p[1] + '.' + p[2]] : undefined;
  };
  const num = function (v) { return typeof v === 'number' ? v : null; };
  const statusCode = num(get('status'));
  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    name: dev.name,
    model: dev.model,
    online: dev.online,
    status: statusCode != null ? (STATUS_KO[statusCode] || '상태 ' + statusCode) : null,
    statusCode: statusCode,
    fault: num(get('fault')),
    suctionMode: num(get('suctionMode')),
    battery: num(get('battery')),
    chargingState: num(get('chargingState')),
    cleaningTimeMin: num(get('cleaningTimeMin')),
    cleaningArea: num(get('cleaningArea')),
    lastCleanStart: get('lastCleanStart') != null ? String(get('lastCleanStart')) : null,
    consumables: {
      mainBrush: { life: num(get('mainBrushLife')), leftHours: num(get('mainBrushLeftHours')) },
      sideBrush: { life: num(get('sideBrushLife')), leftHours: num(get('sideBrushLeftHours')) },
      filter: { life: num(get('filterLife')), leftHours: num(get('filterLeftHours')) },
      mop: { life: num(get('mopLife')), leftHours: num(get('mopLeftHours')) }
    },
    totalCleanTimeMin: num(get('totalCleanTimeMin')),
    totalCleanTimes: num(get('totalCleanTimes')),
    totalCleanArea: num(get('totalCleanArea'))
  };
}

export async function onRequestGet(context) {
  const env = context.env || {};
  if (!env.XIAOMI_USERNAME || !env.XIAOMI_PASSWORD) {
    return reply({ ok: false, error: 'not_configured' }, 503);
  }
  const region = (env.XIAOMI_REGION || 'kr').toLowerCase();
  try {
    if (!authCache) await login(env);
    try {
      return reply(await fetchVacuum(env, region));
    } catch (e) {
      if (e && e.code === 'device_not_found') throw e;
      /* 토큰 만료로 보고 한 번만 다시 로그인해 재시도합니다. */
      authCache = null;
      deviceCache = null;
      await login(env);
      return reply(await fetchVacuum(env, region));
    }
  } catch (e) {
    const code = (e && e.code) || 'xiaomi_failed';
    return reply({ ok: false, error: code }, code === 'device_not_found' ? 404 : 502);
  }
}
