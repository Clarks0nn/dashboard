/* 스마트홈 기기 상태 API (Cloudflare Pages Functions + Tuya OpenAPI)
 *
 * GET /api/smart-home
 *   → { ok, updatedAt,
 *       sensors:  [{ name, online, temp, humidity, battery }],
 *       switches: [{ name, online, on, channels: [{ label, code, on }] }],
 *       purifiers: [{ name, online, on, code, pm25, ... }],
 *       devices:  [{ name, type, online, category, status: { DP코드: 값 },
 *                    (타입별 파싱 필드: temp/humidity/battery, channels, pm25 등) }] }
 *   devices는 스마트홈 탭용 전체 기기 목록입니다. type은
 *   sensor | switch | purifier | fanlight | generic 중 하나입니다.
 * GET /api/smart-home?only=switches → { ok, switches } (패널 토글 확인용 경량 조회)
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
 *      {"id":"...","name":"전등","type":"switch"},
 *      {"id":"...","name":"실링팬","type":"fanlight"},
 *      {"id":"...","name":"TV","type":"generic"}]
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

/* 액세스 토큰은 모듈 범위 캐시. 만료 60초 전까지 재사용합니다.
 * isolate가 새로 뜨면 캐시가 비어 토큰 발급 왕복(Tuya 미국 리전)이
 * 제어 지연에 그대로 붙으므로, KV(DASHBOARD_KV)에도 같이 보관해
 * 콜드 스타트 때 재사용합니다. KV가 없거나 실패하면 기존 방식대로. */
let tokenCache = { value: null, expiresAt: 0 };
let hmacKeyCache = null;

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map(function (b) { return b.toString(16).padStart(2, '0'); })
    .join('');
}

async function hmacSha256Hex(secret, text) {
  if (!hmacKeyCache) {
    hmacKeyCache = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
    );
  }
  const key = hmacKeyCache;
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
  const kv = env.DASHBOARD_KV || null;
  if (kv) {
    try {
      const saved = await kv.get('tuya_token', 'json');
      if (saved && saved.value && saved.expiresAt > now + 60000) {
        tokenCache = saved;
        return tokenCache.value;
      }
    } catch (e) { /* KV 실패 시 발급으로 진행 */ }
  }
  const result = await tuyaGet(env, '/v1.0/token?grant_type=1', null);
  tokenCache = {
    value: result.access_token,
    expiresAt: now + (Number(result.expire_time) || 7200) * 1000
  };
  if (kv) {
    try {
      const ttl = Math.max(60, Math.floor((tokenCache.expiresAt - now) / 1000) - 60);
      await kv.put('tuya_token', JSON.stringify(tokenCache), { expirationTtl: ttl });
    } catch (e) { /* 저장 실패해도 이번 요청은 진행 */ }
  }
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


/* 실링팬(fanlight) 조명/팬 채널. 패널 타일이 조명·팬을 따로 제어합니다. */
function parseFanlightSwitch(name, device) {
  const dp = statusMap(device.status);
  const channels = [
    { label: '조명', code: 'switch_led', on: dp.switch_led === true },
    { label: '팬', code: 'fan_switch', on: dp.fan_switch === true }
  ];
  return { name: name, online: device.online === true,
           on: channels.some(function (c) { return c.on; }), channels: channels };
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

/* mode DP는 표준 명령에 매핑되지 않아 /v1.0/devices/{id} 상태에 안 나옵니다.
 * things shadow properties에서 읽어 옵니다. 실패하면 null (카드 표시는 생략). */
async function purifierMode(env, token, deviceId) {
  try {
    const result = await tuyaGet(env,
      '/v2.0/cloud/thing/' + encodeURIComponent(deviceId) + '/shadow/properties', token);
    const props = (result && result.properties) || result || [];
    if (Array.isArray(props)) {
      for (const p of props) {
        if (p && p.code === 'mode'
            && (p.value === 'Air_Purifier' || p.value === 'Humidifier')) return p.value;
      }
    }
  } catch (e) { /* shadow 조회 실패 시 모드 없이 동작 */ }
  return null;
}

function parsePurifier(name, device, mode) {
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
    mode: (mode === 'Air_Purifier' || mode === 'Humidifier') ? mode
      : (dp.mode === 'Air_Purifier' || dp.mode === 'Humidifier' ? dp.mode : null),
    filterLife: typeof dp.filter_life === 'number' ? dp.filter_life : null
  };
}

/* 스마트홈 탭용 전체 기기 항목. 상태 DP 원본(status)과 타입별 파싱 필드를 함께 담습니다. */
function parseDevice(config, device, mode) {
  const entry = {
    name: config.name,
    type: config.type || 'generic',
    online: device.online === true,
    category: typeof device.category === 'string' ? device.category : null,
    status: statusMap(device.status)
  };
  if (entry.type === 'sensor') {
    const parsed = parseSensor(config.name, device);
    entry.temp = parsed.temp;
    entry.humidity = parsed.humidity;
    entry.battery = parsed.battery;
  } else if (entry.type === 'switch') {
    entry.channels = parseSwitch(config.name, device).channels;
  } else if (entry.type === 'purifier') {
    const parsed = parsePurifier(config.name, device, mode);
    entry.on = parsed.on;
    entry.code = parsed.code;
    entry.pm25 = parsed.pm25;
    entry.tvoc = parsed.tvoc;
    entry.airQuality = parsed.airQuality;
    entry.temp = parsed.temp;
    entry.humidity = parsed.humidity;
    entry.fanSpeed = parsed.fanSpeed;
    entry.mode = parsed.mode;
    if (parsed.mode) entry.status.mode = parsed.mode;
    entry.filterLife = parsed.filterLife;
  }
  return entry;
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

    /* 패널 토글 후 확인용 경량 조회: 스위치 기기만 읽습니다.
     * 전체 조회(센서+가습공기청정기 shadow 포함)보다 왕복이 적어 빠릅니다. */
    if (new URL(context.request.url).searchParams.get('only') === 'switches') {
      const switchDevices = devices.filter(function (d) {
        return d.type === 'switch' || d.type === 'fanlight';
      });
      const switchesOnly = await Promise.all(switchDevices.map(async function (d) {
        const device = await tuyaGet(env, '/v1.0/devices/' + encodeURIComponent(d.id), token);
        return d.type === 'fanlight' ? parseFanlightSwitch(d.name, device)
                                     : parseSwitch(d.name, device);
      }));
      return reply({ ok: true, switches: switchesOnly });
    }

    const results = await Promise.all(devices.map(async function (d) {
      const pair = await Promise.all([
        tuyaGet(env, '/v1.0/devices/' + encodeURIComponent(d.id), token),
        d.type === 'purifier' ? purifierMode(env, token, d.id) : Promise.resolve(null)
      ]);
      return { config: d, device: pair[0], mode: pair[1] };
    }));

    const sensors = [];
    const switches = [];
    const purifiers = [];
    const allDevices = [];
    for (const r of results) {
      allDevices.push(parseDevice(r.config, r.device, r.mode));
      if (r.config.type === 'sensor') sensors.push(parseSensor(r.config.name, r.device));
      else if (r.config.type === 'purifier') purifiers.push(parsePurifier(r.config.name, r.device, r.mode));
      else if (r.config.type === 'switch') switches.push(parseSwitch(r.config.name, r.device));
      else if (r.config.type === 'fanlight') switches.push(parseFanlightSwitch(r.config.name, r.device));
      /* generic은 devices에만 담습니다. */
    }

    return reply({
      ok: true,
      updatedAt: new Date().toISOString(),
      sensors: sensors,
      switches: switches,
      purifiers: purifiers,
      devices: allDevices
    });
  } catch (err) {
    return reply({ ok: false, error: 'tuya_failed', detail: String(err && err.message).slice(0, 200) }, 502);
  }
}

/* POST /api/smart-home  { device: '전등', code: 'switch_1', value: true }
 * TUYA_DEVICES에 등록된 기기만 제어할 수 있고, 허용 코드·값은 기기 타입별로 제한합니다.
 *   switch:   switch_* / switch_led_* (boolean), bright_value_* (10-1000, 식물등 밝기)
 *   purifier: switch (boolean), mode ('Air_Purifier'|'Humidifier')
 *   fanlight: switch_led·fan_switch(boolean), work_mode·fan_mode·fan_direction(enum),
 *             bright_value(10-1000)·temp_value(0-1000)·fan_speed(1-100)·
 *             countdown(0-86400)·countdown_left_fan(0-540) 숫자,
 *             colour_data {h:0-360, s:0-1000, v:0-1000}
 *   generic:  boolean/숫자/짧은 문자열 값인 DP (TV·에어컨·IR 등 DP 미확인 기기용)
 *   sensor:   제어 불가
 * 대시보드가 공개 상태라 주소만 알면 누구나 제어할 수 있습니다(사용자 선택). */

const FANLIGHT_RULES = {
  switch_led: function (v) { return typeof v === 'boolean'; },
  fan_switch: function (v) { return typeof v === 'boolean'; },
  work_mode: function (v) { return ['white', 'colour', 'scene', 'music'].indexOf(v) >= 0; },
  fan_mode: function (v) { return ['fresh', 'nature'].indexOf(v) >= 0; },
  fan_direction: function (v) { return ['forward', 'reverse'].indexOf(v) >= 0; },
  bright_value: function (v) { return Number.isInteger(v) && v >= 10 && v <= 1000; },
  temp_value: function (v) { return Number.isInteger(v) && v >= 0 && v <= 1000; },
  fan_speed: function (v) { return Number.isInteger(v) && v >= 1 && v <= 100; },
  countdown: function (v) { return Number.isInteger(v) && v >= 0 && v <= 86400; },
  countdown_left_fan: function (v) { return Number.isInteger(v) && v >= 0 && v <= 540; },
  colour_data: function (v) {
    return !!v && typeof v === 'object' && !Array.isArray(v)
      && Number.isInteger(v.h) && v.h >= 0 && v.h <= 360
      && Number.isInteger(v.s) && v.s >= 0 && v.s <= 1000
      && Number.isInteger(v.v) && v.v >= 0 && v.v <= 1000;
  }
};

function commandOk(target, code, value) {
  if (!target || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(code)) return false;
  if (target.type === 'switch') {
    if (/^switch(_led)?_\d+$/.test(code)) return typeof value === 'boolean';
    if (/^bright_value_\d+$/.test(code)) {
      return Number.isInteger(value) && value >= 10 && value <= 1000;
    }
    return false;
  }
  if (target.type === 'purifier') {
    if (code === 'switch') return typeof value === 'boolean';
    if (code === 'mode') return value === 'Air_Purifier' || value === 'Humidifier';
    return false;
  }
  if (target.type === 'fanlight') {
    const rule = FANLIGHT_RULES[code];
    return !!rule && rule(value);
  }
  if (target.type === 'generic') {
    return typeof value === 'boolean'
      || (typeof value === 'number' && isFinite(value))
      || (typeof value === 'string' && value.length > 0 && value.length <= 200);
  }
  return false; /* sensor 등 그 외 타입은 제어 불가 */
}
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
  const target = devices.find(function (d) { return d.name === body.device; });
  const code = String(body.code || '');
  if (!commandOk(target, code, body.value)) {
    return reply({ ok: false, error: 'bad_command' }, 400);
  }

  /* 명령 전송은 waitUntil로 백그라운드에서 보내고 응답을 먼저 돌려줍니다.
   * 패널(ESPHome http_request)은 응답이 올 때까지 화면·터치가 멈추는
   * 동기 방식이라, Tuya 왕복(미국 리전)까지 기다리면 그만큼 얼어붙습니다.
   * 기기 동작 시점 자체는 같고, 실패 여부는 호출 쪽 확인 조회
   * (패널 토글 후 경량 조회 / 웹 재조회)에서 상태가 되돌아가 드러납니다. */
  const send = (async function () {
    const token = await getToken(env);
    try {
      await tuyaRequest(env, 'POST',
        '/v1.0/devices/' + encodeURIComponent(target.id) + '/commands',
        { commands: [{ code: code, value: body.value }] }, token);
    } catch (e) {
      /* mode처럼 표준 명령에 매핑되지 않은 DP는 shadow properties 발행으로 보냅니다. */
      if (!(target.type === 'purifier' && code === 'mode')) throw e;
      const props = {};
      props[code] = body.value;
      await tuyaRequest(env, 'POST',
        '/v2.0/cloud/thing/' + encodeURIComponent(target.id) + '/shadow/properties',
        { properties: JSON.stringify(props) }, token);
    }
  })();
  if (context.waitUntil) {
    context.waitUntil(send.catch(function () { /* 확인 조회에서 드러남 */ }));
    return reply({ ok: true, queued: true, device: target.name, code: code, value: body.value });
  }
  try {
    await send;
    return reply({ ok: true, device: target.name, code: code, value: body.value });
  } catch (err) {
    return reply({ ok: false, error: 'tuya_failed', detail: String(err && err.message).slice(0, 200) }, 502);
  }
}

export async function onRequest() {
  return reply({ ok: false, error: 'method_not_allowed' }, 405);
}
