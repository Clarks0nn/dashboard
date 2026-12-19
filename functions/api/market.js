/* 증시 지수·원/달러 환율 실시간 조회 API (Cloudflare Pages Functions)
 *
 * GET /api/market
 *   → { ok, updatedAt, source, indexes:[…], fx:{…}, errors:[…] }
 *
 * 대시보드가 페이지를 열거나 새로고침할 때마다 브라우저가 이 주소를 부릅니다.
 * 브라우저에서 직접 외부 사이트를 부르면 CORS에 막히므로 서버(엣지)에서 대신 받아
 * JSON으로 돌려줍니다.
 *
 * 값을 읽는 곳은 네이버 금융의 공개 시세 API입니다.
 *   - 국내 지수: polling.finance.naver.com/api/realtime/domestic/index/KOSPI,KOSDAQ
 *   - 해외 지수: polling.finance.naver.com/api/realtime/worldstock/index/.DJI,.INX,.IXIC
 *   - 원/달러  : m.stock.naver.com/front-api/marketIndex/prices?category=exchange&reutersCode=FX_USDKRW
 * 앞의 두 묶음 조회가 실패하면 지수별 단건 주소(api.stock.naver.com/index/{code}/basic,
 * m.stock.naver.com/api/index/{code}/basic)로 한 번 더 시도합니다.
 *
 * 일부 지수가 실패해도 나머지는 그대로 내려보내고(errors에 적음), 전부 실패하면
 * 502를 돌려줘 대시보드가 data.json의 마지막 값을 그대로 보여 주게 합니다.
 */

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const INDEXES = [
  { id: 'dow', label: '다우존스', market: 'US', code: '.DJI', yahoo: '^DJI' },
  { id: 'sp500', label: 'S&P 500', market: 'US', code: '.INX', yahoo: '^GSPC' },
  { id: 'nasdaq', label: '나스닥', market: 'US', code: '.IXIC', yahoo: '^IXIC' },
  { id: 'kospi', label: '코스피', market: 'KR', code: 'KOSPI', yahoo: '^KS11' },
  { id: 'kosdaq', label: '코스닥', market: 'KR', code: 'KOSDAQ', yahoo: '^KQ11' }
];

const TIMEOUT_MS = 5000;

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

function naverHeaders() {
  return {
    'User-Agent': UA,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
    Referer: 'https://m.stock.naver.com/'
  };
}

async function getJSON(url) {
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: naverHeaders(),
      signal: controller.signal,
      cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* "48,499.55" → 48499.55 */
function num(value) {
  if (typeof value === 'number' && isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const n = Number(value.replace(/,/g, '').trim());
  return isFinite(n) ? n : null;
}

function round(n, digits) {
  const p = Math.pow(10, digits == null ? 2 : digits);
  return Math.round(n * p) / p;
}

function safeISO(value) {
  if (typeof value !== 'string' || !value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/* 네이버 응답 한 건 → 대시보드 지수 한 칸 */
function indexRow(def, row) {
  if (!row || typeof row !== 'object') return null;
  const value = num(row.closePriceRaw) != null ? num(row.closePriceRaw) : num(row.closePrice);
  if (value == null) return null;
  const changeAbs = num(row.compareToPreviousClosePriceRaw) != null
    ? num(row.compareToPreviousClosePriceRaw)
    : num(row.compareToPreviousClosePrice);
  const changePct = num(row.fluctuationsRatioRaw) != null
    ? num(row.fluctuationsRatioRaw)
    : num(row.fluctuationsRatio);
  return {
    id: def.id,
    label: def.label,
    market: def.market,
    value: value,
    changeAbs: changeAbs == null ? null : changeAbs,
    changePct: changePct == null ? null : round(changePct, 2),
    marketStatus: typeof row.marketStatus === 'string' ? row.marketStatus : null,
    tradedAt: safeISO(row.localTradedAt),
    delayName: typeof row.delayTimeName === 'string' ? row.delayTimeName : null
  };
}

/* 국내·해외 지수를 한 번에 받는 주소 (실패하면 단건 주소로 재시도) */
async function fetchGroup(defs, batchUrl, singleUrl, errors) {
  const out = {};
  try {
    const json = await getJSON(batchUrl);
    const rows = json && Array.isArray(json.datas) ? json.datas : [];
    if (!rows.length) throw new Error('empty datas');
    for (const def of defs) {
      const row = rows.find(function (r) {
        return r && (r.itemCode === def.code || r.reutersCode === def.code || r.symbolCode === def.code);
      });
      const parsed = indexRow(def, row);
      if (parsed) out[def.id] = parsed;
    }
  } catch (err) {
    errors.push('batch:' + defs.map(function (d) { return d.code; }).join(',') + ' ' + (err && err.message));
  }

  const missing = defs.filter(function (d) { return !out[d.id]; });
  await Promise.all(missing.map(async function (def) {
    try {
      const json = await getJSON(singleUrl(def.code));
      const parsed = indexRow(def, json);
      if (parsed) out[def.id] = parsed;
      else errors.push('single:' + def.code + ' no value');
    } catch (err) {
      errors.push('single:' + def.code + ' ' + (err && err.message));
    }
  }));

  return out;
}

/* 지수별 최근 1개월 일봉(OHLC) — 칸 오른쪽 미니 캔들 차트용 (Yahoo Finance) */
async function fetchHistory(symbol, errors, tag) {
  try {
    const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' +
      encodeURIComponent(symbol) + '?range=1mo&interval=1d';
    const json = await getJSON(url);
    const result = json && json.chart && Array.isArray(json.chart.result) ? json.chart.result[0] : null;
    const quote = result && result.indicators && Array.isArray(result.indicators.quote)
      ? result.indicators.quote[0] : null;
    if (!quote) throw new Error('no quote');
    const candles = [];
    const n = Math.min(quote.open.length, quote.high.length, quote.low.length, quote.close.length);
    for (let i = 0; i < n; i++) {
      const o = num(quote.open[i]), h = num(quote.high[i]), l = num(quote.low[i]), c = num(quote.close[i]);
      if (o != null && h != null && l != null && c != null) {
        candles.push([round(o), round(h), round(l), round(c)]);
      }
    }
    return candles.length > 1 ? candles : null;
  } catch (err) {
    errors.push('history:' + (tag || symbol) + ' ' + (err && err.message));
    return null;
  }
}

/* 원/달러 매매기준율: 오늘 값과 직전 영업일 값을 함께 받아 전일 대비를 계산 */
async function fetchFx(errors) {
  const url =
    'https://m.stock.naver.com/front-api/marketIndex/prices?category=exchange&reutersCode=FX_USDKRW';
  try {
    const json = await getJSON(url);
    const rows = json && Array.isArray(json.result) ? json.result : [];
    const today = rows[0];
    const prev = rows[1];
    const value = num(today && today.closePrice);
    if (value == null) throw new Error('no closePrice');
    const prevClose = num(prev && prev.closePrice);
    const changeAbs = value - (prevClose == null ? value : prevClose);
    return {
      id: 'usdkrw',
      label: '원/달러',
      value: value,
      prevClose: prevClose,
      prevCloseDate: (prev && typeof prev.localTradedAt === 'string') ? prev.localTradedAt : null,
      changeAbs: prevClose == null ? null : round(changeAbs, 2),
      changePct: prevClose ? round((changeAbs / prevClose) * 100, 2) : null,
      asOf: (today && typeof today.localTradedAt === 'string') ? today.localTradedAt : null,
      source: '네이버 금융 매매기준율'
    };
  } catch (err) {
    errors.push('fx ' + (err && err.message));
    return null;
  }
}


/* 추가 지표: 미국채 10년물, 유가(WTI), 크립토 탐욕지수, 비트코인 도미넌스 */
async function fetchBond(errors) {
  const url = 'https://m.stock.naver.com/front-api/marketIndex/prices?category=bond&reutersCode=US10YT=RR';
  try {
    const json = await getJSON(url);
    const row = json && Array.isArray(json.result) ? json.result[0] : null;
    const value = num(row && row.closePrice);
    if (value == null) throw new Error('no closePrice');
    const changeAbs = num(row.fluctuations);
    return {
      id: 'us10y', label: '미국채 10년물', value: value, unit: '%',
      changeAbs: changeAbs, changePct: num(row.fluctuationsRatio),
      sub: changeAbs == null ? null : '전일 대비 ' + (changeAbs > 0 ? '+' : '') + changeAbs.toFixed(3) + '%p',
      asOf: typeof row.localTradedAt === 'string' ? row.localTradedAt : null,
      source: '네이버 금융'
    };
  } catch (err) { errors.push('us10y ' + (err && err.message)); return null; }
}

async function fetchOil(errors) {
  /* WTI 원유 선물(CL=F). 네이버 에너지 코드가 확인되지 않아 Yahoo Finance 사용. */
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/CL=F?range=5d&interval=1d';
  try {
    const json = await getJSON(url);
    const meta = json && json.chart && Array.isArray(json.chart.result) &&
      json.chart.result[0] && json.chart.result[0].meta;
    const value = num(meta && meta.regularMarketPrice);
    if (value == null) throw new Error('no regularMarketPrice');
    const changeAbs = num(meta.fulldayChange);
    const changePct = num(meta.fulldayChangePercent);
    return {
      id: 'wti', label: '유가 (WTI)', value: value, unit: '달러',
      changeAbs: changeAbs == null ? null : round(changeAbs, 2),
      changePct: changePct == null ? null : round(changePct, 2),
      sub: '배럴당',
      asOf: meta.regularMarketTime ? new Date(Number(meta.regularMarketTime) * 1000).toISOString() : null,
      source: 'Yahoo Finance'
    };
  } catch (err) { errors.push('wti ' + (err && err.message)); return null; }
}

const FNG_KO = {
  'Extreme Fear': '극단적 공포', Fear: '공포', Neutral: '중립',
  Greed: '탐욕', 'Extreme Greed': '극단적 탐욕'
};

async function fetchFearGreed(errors) {
  try {
    const json = await getJSON('https://api.alternative.me/fng/?limit=30');
    const rows = json && Array.isArray(json.data) ? json.data : [];
    const value = num(rows[0] && rows[0].value);
    if (value == null) throw new Error('no value');
    const prev = num(rows[1] && rows[1].value);
    const label = FNG_KO[rows[0].value_classification] || rows[0].value_classification || '';
    return {
      id: 'fng', label: '크립토 탐욕지수', value: value, unit: '',
      changeAbs: prev == null ? null : value - prev,
      changePct: null,
      sub: label + (prev == null ? '' : ' · 어제 ' + prev),
      asOf: rows[0].timestamp ? new Date(Number(rows[0].timestamp) * 1000).toISOString() : null,
      source: 'alternative.me',
      history: rows.slice().reverse().map(function (r) {
        const v = num(r && r.value); return v == null ? null : [v, v, v, v];
      }).filter(Boolean)
    };
  } catch (err) { errors.push('fng ' + (err && err.message)); return null; }
}

async function fetchDominance(errors) {
  /* CoinGecko는 엣지 IP를 자주 429로 막아 CoinPaprika를 먼저 씁니다. */
  try {
    const json = await getJSON('https://api.coinpaprika.com/v1/global');
    const value = num(json && json.bitcoin_dominance_percentage);
    if (value == null) throw new Error('no dominance');
    return {
      id: 'btcd', label: '비트코인 도미넌스', value: round(value, 2), unit: '%',
      changeAbs: null, changePct: null,
      sub: '전체 크립토 시총 중 비중',
      asOf: json.last_updated ? new Date(Number(json.last_updated) * 1000).toISOString() : null,
      source: 'CoinPaprika'
    };
  } catch (err) {
    try {
      const json = await getJSON('https://api.coingecko.com/api/v3/global');
      const pct = json && json.data && json.data.market_cap_percentage;
      const value = num(pct && pct.btc);
      if (value == null) throw new Error('no btc dominance');
      return {
        id: 'btcd', label: '비트코인 도미넌스', value: round(value, 2), unit: '%',
        changeAbs: null, changePct: null,
        sub: '전체 크립토 시총 중 비중',
        asOf: json.data.updated_at ? new Date(Number(json.data.updated_at) * 1000).toISOString() : null,
        source: 'CoinGecko'
      };
    } catch (err2) {
      errors.push('btcd ' + (err && err.message) + ' / ' + (err2 && err2.message));
      return null;
    }
  }
}


/* 실시간 거래대금 TOP 4: 국내 개장 중이면 국내, 미국 개장 중이면 미국,
   둘 다 닫혀 있으면 가장 최근에 닫힌 시장 기준. */
function tzParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(date);
  const get = function (t) { const p = parts.find(function (x) { return x.type === t; }); return p ? p.value : ''; };
  return { weekday: get('weekday'), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function marketPick(now) {
  const kr = tzParts(now, 'Asia/Seoul');
  const us = tzParts(now, 'America/New_York');
  const krWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(kr.weekday);
  const usWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(us.weekday);
  const krOpen = krWeekday && kr.minutes >= 540 && kr.minutes < 930;   /* 09:00~15:30 KST */
  const usOpen = usWeekday && us.minutes >= 570 && us.minutes < 960;   /* 09:30~16:00 ET */
  if (krOpen) return { market: 'KR', open: true };
  if (usOpen) return { market: 'US', open: true };
  /* 둘 다 마감: 최근 마감 시각 비교 (KR 15:30 KST=06:30 UTC, US 16:00 ET) */
  const usOffsetH = (() => {
    const et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
    return Math.round((now - et) / 3600000);
  })();
  function lastClose(utcHour, utcMinute) {
    for (let back = 0; back < 8; back++) {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() - back);
      d.setUTCHours(utcHour, utcMinute, 0, 0);
      const wd = d.getUTCDay();
      if (d <= now && wd >= 1 && wd <= 5) return d;
    }
    return new Date(0);
  }
  const krClose = lastClose(6, 30);
  const usClose = lastClose(16 + usOffsetH, 0);
  return { market: usClose > krClose ? 'US' : 'KR', open: false };
}

async function fetchTopKr(errors) {
  const url = 'https://stock.naver.com/api/domestic/market/stock/ranking' +
    '?exchangeType=krx&index=0&size=4&listingType=tradingValueDesc';
  const json = await getJSON(url);
  const items = (json && Array.isArray(json.items) ? json.items : []).slice(0, 4).map(function (it, i) {
    const k = it.krx || {};
    return {
      rank: i + 1, name: it.itemName, code: it.itemCode, marketType: it.marketType || '',
      price: num(k.currentPrice), changePct: num(k.changeRate),
      tradingValue: num(k.tradingValue), currency: 'KRW'
    };
  }).filter(function (x) { return x.name && x.price != null; });
  if (!items.length) throw new Error('empty ranking');
  return items;
}

async function fetchTopUs(errors) {
  /* Yahoo most_actives(거래량 상위 100)에서 가격×거래량으로 거래대금 순 정렬 */
  const url = 'https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved' +
    '?formatted=false&scrIds=most_actives&count=100&region=US&lang=en-US';
  const json = await getJSON(url);
  const quotes = json && json.finance && json.finance.result && json.finance.result[0]
    ? json.finance.result[0].quotes || [] : [];
  const items = quotes
    .filter(function (q) { return q && num(q.regularMarketPrice) != null && num(q.regularMarketVolume) != null; })
    .map(function (q) {
      return {
        name: q.shortName || q.symbol, code: q.symbol, marketType: q.fullExchangeName || '',
        price: num(q.regularMarketPrice),
        changePct: num(q.regularMarketChangePercent) == null ? null : round(num(q.regularMarketChangePercent), 2),
        tradingValue: num(q.regularMarketPrice) * num(q.regularMarketVolume),
        currency: 'USD'
      };
    })
    .sort(function (a, b) { return b.tradingValue - a.tradingValue; })
    .slice(0, 4)
    .map(function (x, i) { x.rank = i + 1; return x; });
  if (!items.length) throw new Error('empty screener');
  return items;
}

async function fetchTopStocks(errors) {
  const pick = marketPick(new Date());
  try {
    const items = pick.market === 'KR' ? await fetchTopKr(errors) : await fetchTopUs(errors);
    return {
      market: pick.market, open: pick.open, items: items,
      source: pick.market === 'KR' ? '네이버 증권 거래대금 순위' : 'Yahoo Finance (가격×거래량)'
    };
  } catch (err) {
    errors.push('topStocks ' + pick.market + ' ' + (err && err.message));
    return null;
  }
}

export async function onRequestGet() {
  const errors = [];

  const [usRows, krRows, fx, us10y, wti, fng, btcd, topStocks] = await Promise.all([
    fetchGroup(
      INDEXES.filter(function (d) { return d.market === 'US'; }),
      'https://polling.finance.naver.com/api/realtime/worldstock/index/.DJI,.INX,.IXIC',
      function (code) { return 'https://api.stock.naver.com/index/' + code + '/basic'; },
      errors
    ),
    fetchGroup(
      INDEXES.filter(function (d) { return d.market === 'KR'; }),
      'https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI,KOSDAQ',
      function (code) { return 'https://m.stock.naver.com/api/index/' + code + '/basic'; },
      errors
    ),
    fetchFx(errors),
    fetchBond(errors),
    fetchOil(errors),
    fetchFearGreed(errors),
    fetchDominance(errors),
    fetchTopStocks(errors)
  ]);

  const merged = Object.assign({}, usRows, krRows);
  const indexes = INDEXES.map(function (d) { return merged[d.id]; }).filter(Boolean);
  await Promise.all(indexes.map(async function (idx) {
    const def = INDEXES.find(function (d) { return d.id === idx.id; });
    if (def) idx.history = await fetchHistory(def.yahoo, errors, def.id);
  }));

  const extras = [us10y, wti, fng, btcd].filter(Boolean);
  await Promise.all([
    fx ? fetchHistory('USDKRW=X', errors, 'usdkrw').then(function (h) { fx.history = h; }) : null,
    us10y ? fetchHistory('^TNX', errors, 'us10y').then(function (h) { us10y.history = h; }) : null,
    wti ? fetchHistory('CL=F', errors, 'wti').then(function (h) { wti.history = h; }) : null
  ]);

  if (!indexes.length && !fx && !extras.length) {
    return reply({ ok: false, error: 'all_sources_failed', errors: errors.slice(0, 8) }, 502);
  }

  return reply({
    ok: true,
    updatedAt: new Date().toISOString(),
    source: '네이버 금융',
    indexes: indexes,
    fx: fx,
    extras: extras,
    topStocks: topStocks,
    errors: errors.slice(0, 8)
  });
}
