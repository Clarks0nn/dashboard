/* 스마트홈 기기 상태 API (Cloudflare Pages Functions + Tuya OpenAPI)
 *
 * GET /api/smart-home
 *   → { ok, updatedAt,
 *       sensors:  [{ name, online, temp, humidity, battery }],
 *       switches: [{ name, online, on, channels: [{ label, on }] }] }
 *
 * Tuya IoT Platform 프로젝트(iot_home)에 Smart Life 계정을 연동한 뒤,
 * 기기 상태(온습도센서 va_temperature/va_humidity, 스위치 switch_*)를 읽어 옵니다.
 * 조회 전용입니다. 기기 제어 명령은 보내지 않습니다.
 *
 * 필요한 환경변수 (Pages 프로젝트 Settings → Variables and Secrets):
 *   TUYA_ACCESS_ID     프로젝트 Overview의 Access ID
 *   TUYA_ACCESS_SECRET 프로젝트 Overview의 Access Secret
 *   TUYA_DEVICES       기기 목록 JSON
 *     [{"id":"...","name":"작은방","type":"sensor"},
 *      {"id":"...","name":"전등","type":"switch"}]
 *   TUYA_API_HOST      (선택) 기본 openapi.tuyaus.com (Western America)
 *
 * 키는 코드에 넣지 않습니다. 환경변수가 없으면 503을 돌려주고
 * 대시보드는 설정 안내 문구만 표시합니다.
 * IoT Core 무료 체험은 6개월마다 연장이 필요합니다. 만료되면 이 API가 실패합니다.
 */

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

/* 액세스 토큰은 모듈 범위 캐시. 만료 60초 전까지 재사용합니다. */
let tokenCache = { value: null, expiresAt: 0 };

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map(function (b) { return b.toString(16).padStart(2, '0'); })
    .join('');
}

async function hmacSha256Hex(secret, text) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(sig))
    .map(function (b) { return b.toString(16).padStart(2, '0'); })
    .join('')
    .toUpperCase();
}

/* Tuya 서명: clientId + [accessToken] + t + nonce + stringToSign 을
 * Access Secret으로 HMAC-SHA256 서명합니다. */
async function tuyaGet(env, path, accessToken) {
  const host = env.TUYA_API_HOST || 'openapi.tuyaus.com';
  const t = String(Date.now());
  const nonce = crypto.randomUUID().replace(/-/g, '');
  const contentHash = await sha256Hex('');
  const stringToSign = 'GET\n' + contentHash + '\n\n' + path;
  const signStr = env.TUYA_ACCESS_ID + (accessToken || '') + t + nonce + stringToSign;
  const sign = await hmacSha256Hex(env.TUYA_ACCESS_SECRET, signStr);

  const headers = {
    'client_id': env.TUYA_ACCESS_ID,
    'sign': sign,
    't': t,
    'sign_method': 'HMAC-SHA256',
    'nonce': nonce,
    'Content-Type': 'application/json'
  };
  if (accessToken) headers['access_token'] = accessToken;

  const res = await fetch('https://' + host + path, { method: 'GET', headers: headers });
  const json = await res.json().catch(function () { return null; });
  if (!json || json.success !== true) {
    const msg = json && (json.msg || json.code) ? String(json.msg || json.code) : 'HTTP ' + res.status;
    throw new Error('tuya_api_failed: ' + msg);
  }
  return json.result;
}

async function getToken(env) {
  const now = Date.now();
  if (tokenCache.value && tokenCache.expiresAt > now + 60000) return tokenCache.value;
  const result = await tuyaGet(env, '/v1.0/token?grant_type=1', null);
  tokenCache = {
    value: result.access_token,
    expiresAt: now + (Number(result.expire_time) || 7200) * 1000
  };
  return tokenCache.value;
}

function statusMap(status) {
  const map = {};
  if (Array.isArray(status)) {
    for (const item of status) {
      if (item && typeof item.code === 'string') map[item.code] = item.value;
    }
  }
  return map;
}

function parseSensor(name, device) {
  const dp = statusMap(device.status);
  let temp = typeof dp.va_temperature === 'number' ? dp.va_temperature
    : (typeof dp.temp_current === 'number' ? dp.temp_current : null);
  /* 스키마 scale=1인 센서는 25.0℃를 250으로 보고합니다. */
  if (temp !== null && Math.abs(temp) > 60) temp = temp / 10;
  const humidity = typeof dp.va_humidity === 'number' ? dp.va_humidity
    : (typeof dp.humidity_value === 'number' ? dp.humidity_value : null);
  const battery = typeof dp.va_battery === 'number' ? dp.va_battery
    : (typeof dp.battery_percentage === 'number' ? dp.battery_percentage : null);
  return {
    name: name,
    online: device.online === true,
    temp: temp,
    humidity: humidity,
    battery: battery
  };
}

/* 기기별 채널 이름. 여기 없으면 1번, 2번처럼 번호로 표시합니다. */
const CHANNEL_LABELS = {
  '전등': ['작은방등', '실링팬']
};

function parseSwitch(name, device) {
  const dp = statusMap(device.status);
  const channels = [];
  for (const code of Object.keys(dp).sort()) {
    if (/^switch(_led)?_\d+$/.test(code) || code === 'switch') {
      const num = code.match(/(\d+)$/);
      const named = CHANNEL_LABELS[name] && num
        ? CHANNEL_LABELS[name][Number(num[1]) - 1]
        : null;
      channels.push({
        label: named || (num ? num[1] + '번' : '스위치'),
        on: dp[code] === true
      });
    }
  }
  return {
    name: name,
    online: device.online === true,
    on: channels.some(function (c) { return c.on; }),
    channels: channels
  };
}

export async function onRequestGet(context) {
  const env = context.env || {};
  if (!env.TUYA_ACCESS_ID || !env.TUYA_ACCESS_SECRET || !env.TUYA_DEVICES) {
    return reply({ ok: false, error: 'not_configured' }, 503);
  }

  let devices;
  try {
    devices = JSON.parse(env.TUYA_DEVICES);
    if (!Array.isArray(devices) || !devices.length) throw new Error('empty');
  } catch (e) {
    return reply({ ok: false, error: 'bad_device_list' }, 500);
  }

  try {
    const token = await getToken(env);
    const results = await Promise.all(devices.map(async function (d) {
      const device = await tuyaGet(env, '/v1.0/devices/' + encodeURIComponent(d.id), token);
      return { config: d, device: device };
    }));

    const sensors = [];
    const switches = [];
    for (const r of results) {
      if (r.config.type === 'sensor') sensors.push(parseSensor(r.config.name, r.device));
      else switches.push(parseSwitch(r.config.name, r.device));
    }

    return reply({
      ok: true,
      updatedAt: new Date().toISOString(),
      sensors: sensors,
      switches: switches
    });
  } catch (err) {
    return reply({ ok: false, error: 'tuya_failed', detail: String(err && err.message).slice(0, 200) }, 502);
  }
}

export async function onRequest() {
  return reply({ ok: false, error: 'method_not_allowed' }, 405);
}
