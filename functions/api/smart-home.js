/* 스마트홈 기기 상태 API (Cloudflare Pages Functions + Tuya OpenAPI)
 *
 * GET /api/smart-home
 *   → { ok, updatedAt,
 *       sensors:  [{ name, online, temp, humidity, battery }],
 *       switches: [{ name, online, on, channels: [{ label, on }] }] }
 * GET /api/smart-home?history=24   (시간 단위, 최대 168)
 *   → { ok, hours, history: [{ name, temp: [[시각ms, 값]], humidity: [[시각ms, 값]] }] }
 *   센서 기기 로그(type=7, DP 보고)에서 온습도 기록만 추려 구간 평균으로 줄입니다.
 *
 * Tuya IoT Platform 프로젝트(iot_home)에 Smart Life 계정을 연동한 뒤,
 * 기기 상태(온습도센서 va_temperature/va_humidity, 스위치 switch_*)를 읽어 옵니다.
 * 조회와 스위치 제어(POST)를 지원합니다.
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
  return tuyaRequest(env, 'GET', path, null, accessToken);
}

async function tuyaRequest(env, method, path, body, accessToken) {
  const host = env.TUYA_API_HOST || 'openapi.tuyaus.com';
  const t = String(Date.now());
  const nonce = crypto.randomUUID().replace(/-/g, '');
  const bodyText = body ? JSON.stringify(body) : '';
  const contentHash = await sha256Hex(bodyText);
  const stringToSign = method + '\n' + contentHash + '\n\n' + path;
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

  const res = await fetch('https://' + host + path, {
    method: method, headers: headers, body: bodyText || undefined
  });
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
        code: code,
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


/* 센서 온습도 기록. 기기 로그에서 va_temperature/va_humidity만 추립니다. */
async function sensorHistory(env, token, deviceId, hours) {
  const end = Date.now();
  const start = end - hours * 3600000;
  const temp = [];
  const humidity = [];
  let lastRowKey = '';
  for (let page = 0; page < 12; page++) {
    /* Tuya 서명은 쿼리 파라미터가 알파벳순일 때만 유효합니다. */
    const params = {
      end_time: String(end),
      size: '100',
      start_time: String(start),
      type: '7'
    };
    if (lastRowKey) params.last_row_key = lastRowKey;
    const query = Object.keys(params).sort()
      .map(function (k) { return k + '=' + encodeURIComponent(params[k]); })
      .join('&');
    const path = '/v1.0/devices/' + encodeURIComponent(deviceId) + '/logs?' + query;
    const result = await tuyaGet(env, path, token);
    const logs = (result && result.logs) || [];
    for (const log of logs) {
      const t = Number(log.event_time);
      const v = Number(log.value);
      if (!t || isNaN(v)) continue;
      if (log.code === 'va_temperature' || log.code === 'temp_current') {
        temp.push([t, Math.abs(v) > 60 ? v / 10 : v]);
      } else if (log.code === 'va_humidity' || log.code === 'humidity_value') {
        humidity.push([t, v]);
      }
    }
    if (!result || result.has_next !== true || !result.last_row_key) break;
    lastRowKey = result.last_row_key;
  }
  return { temp: bucketAverage(temp, start, end), humidity: bucketAverage(humidity, start, end) };
}

/* 그래프용으로 최대 96개 구간 평균으로 줄입니다. */
function bucketAverage(points, start, end) {
  points.sort(function (a, b) { return a[0] - b[0]; });
  if (points.length <= 96) return points;
  const width = (end - start) / 96;
  const buckets = new Map();
  for (const p of points) {
    const key = Math.min(95, Math.floor((p[0] - start) / width));
    const b = buckets.get(key) || { t: 0, v: 0, n: 0 };
    b.t += p[0]; b.v += p[1]; b.n += 1;
    buckets.set(key, b);
  }
  return Array.from(buckets.values())
    .map(function (b) { return [Math.round(b.t / b.n), Math.round(b.v / b.n * 10) / 10]; })
    .sort(function (a, b) { return a[0] - b[0]; });
}

function parsePurifier(name, device) {
  const dp = statusMap(device.status);
  const scaled = function (v) {
    return typeof v === 'number' ? (Math.abs(v) > 60 ? v / 10 : v) : null;
  };
  return {
    name: name,
    online: device.online === true,
    on: dp.switch === true,
    code: 'switch',
    pm25: typeof dp.pm25 === 'number' ? dp.pm25 : null,
    tvoc: typeof dp.tvoc === 'number' ? dp.tvoc : null,
    airQuality: typeof dp.air_quality === 'string' ? dp.air_quality : null,
    temp: scaled(typeof dp.temp_indoor === 'number' ? dp.temp_indoor : dp.temp),
    humidity: scaled(typeof dp.humidity === 'number' ? dp.humidity : dp.humidity_value),
    fanSpeed: typeof dp.fan_speed_enum === 'string' ? dp.fan_speed_enum : null,
    filterLife: typeof dp.filter_life === 'number' ? dp.filter_life : null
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

    const historyHours = Number(new URL(context.request.url).searchParams.get('history'));
    if (historyHours > 0) {
      const hours = Math.min(168, Math.max(1, Math.round(historyHours)));
      const sensorsOnly = devices.filter(function (d) { return d.type === 'sensor'; });
      const history = await Promise.all(sensorsOnly.map(async function (d) {
        const h = await sensorHistory(env, token, d.id, hours);
        return { name: d.name, temp: h.temp, humidity: h.humidity };
      }));
      return reply({ ok: true, hours: hours, history: history });
    }

    const results = await Promise.all(devices.map(async function (d) {
      const device = await tuyaGet(env, '/v1.0/devices/' + encodeURIComponent(d.id), token);
      return { config: d, device: device };
    }));

    const sensors = [];
    const switches = [];
    const purifiers = [];
    for (const r of results) {
      if (r.config.type === 'sensor') sensors.push(parseSensor(r.config.name, r.device));
      else if (r.config.type === 'purifier') purifiers.push(parsePurifier(r.config.name, r.device));
      else switches.push(parseSwitch(r.config.name, r.device));
    }

    return reply({
      ok: true,
      updatedAt: new Date().toISOString(),
      sensors: sensors,
      switches: switches,
      purifiers: purifiers
    });
  } catch (err) {
    return reply({ ok: false, error: 'tuya_failed', detail: String(err && err.message).slice(0, 200) }, 502);
  }
}

/* POST /api/smart-home  { device: '전등', code: 'switch_1', value: true }
 * TUYA_DEVICES에 등록된 스위치 기기의 switch_* 코드만 제어할 수 있습니다.
 * 대시보드가 공개 상태라 주소만 알면 누구나 제어할 수 있습니다(사용자 선택). */
export async function onRequestPost(context) {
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

  let body;
  try {
    body = await context.request.json();
  } catch (e) {
    return reply({ ok: false, error: 'bad_body' }, 400);
  }
  const target = devices.find(function (d) {
    return d.name === body.device && (d.type === 'switch' || d.type === 'purifier');
  });
  const code = String(body.code || '');
  const codeOk = target && (target.type === 'purifier'
    ? code === 'switch'
    : /^switch(_led)?_\d+$/.test(code));
  if (!target || !codeOk || typeof body.value !== 'boolean') {
    return reply({ ok: false, error: 'bad_command' }, 400);
  }

  try {
    const token = await getToken(env);
    await tuyaRequest(env, 'POST',
      '/v1.0/devices/' + encodeURIComponent(target.id) + '/commands',
      { commands: [{ code: code, value: body.value }] }, token);
    return reply({ ok: true, device: target.name, code: code, value: body.value });
  } catch (err) {
    return reply({ ok: false, error: 'tuya_failed', detail: String(err && err.message).slice(0, 200) }, 502);
  }
}

export async function onRequest() {
  return reply({ ok: false, error: 'method_not_allowed' }, 405);
}
