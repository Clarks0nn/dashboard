/* 리버풀FC·인천유나이티드 경기 일정 API (Cloudflare Pages Functions)
 *
 * GET /api/football
 *   → { ok, updatedAt, teams:[{ id, name, next, recent:[…], source }], errors:[…] }
 *
 * 리버풀은 ESPN 공개 API(전 대회 일정), 인천은 네이버 스포츠 K리그 일정 API에서
 * 서버(엣지)가 대신 읽어 옵니다. 브라우저 직접 호출은 CORS에 막힐 수 있어
 * market.js와 같은 방식으로 서버에서 JSON으로 돌려줍니다.
 * 인천은 시즌 종료 후 다음 시즌 일정이 발표되기 전까지 next가 null입니다.
 */

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TIMEOUT_MS = 6000;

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

async function getJSON(url, referer) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
        Referer: referer || 'https://www.espn.com/'
      },
      signal: controller.signal,
      cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- 리버풀 (ESPN) ---------- */

const COMP_KO = [
  [/Premier League/i, '프리미어리그'],
  [/Champions League/i, '챔피언스리그'],
  [/Europa League/i, '유로파리그'],
  [/Conference League/i, '컨퍼런스리그'],
  [/FA Cup/i, 'FA컵'],
  [/Carabao Cup|EFL Cup|League Cup/i, '카라바오컵'],
  [/Community Shield/i, '커뮤니티 실드'],
  [/Club World Cup/i, '클럽월드컵'],
  [/Friendly/i, '친선경기']
];

function compKo(displayName) {
  const name = String(displayName || '').replace(/^\d{4}-\d{2}\s+/, '');
  for (const pair of COMP_KO) {
    if (pair[0].test(name)) return pair[1];
  }
  return name;
}

const TEAM_KO = {
  'Liverpool': '리버풀', 'Tottenham Hotspur': '토트넘', 'Arsenal': '아스날',
  'Chelsea': '첼시', 'Manchester City': '맨시티', 'Manchester United': '맨유',
  'Newcastle United': '뉴캐슬', 'Aston Villa': '아스톤 빌라',
  'Brighton & Hove Albion': '브라이튼', 'West Ham United': '웨스트햄',
  'Everton': '에버턴', 'Leeds United': '리즈', 'AFC Bournemouth': '본머스',
  'FC Porto': '포르투', 'Real Madrid': '레알 마드리드', 'FC Barcelona': '바르셀로나',
  'Bayern Munich': '바이에른 뮌헨', 'Paris Saint-Germain': '파리 생제르맹',
  'Inter Milan': '인터 밀란', 'AC Milan': 'AC 밀란', 'Atlético Madrid': '아틀레티코 마드리드',
  'Borussia Dortmund': '도르트문트', 'Hull City': '헐 시티', 'Coventry City': '코번트리'
};

function teamKo(name) {
  return TEAM_KO[name] || name;
}

function espnMatch(event) {
  const comp = event && Array.isArray(event.competitions) ? event.competitions[0] : null;
  if (!comp) return null;
  const sides = comp.competitors || [];
  const home = sides.find(function (s) { return s.homeAway === 'home'; });
  const away = sides.find(function (s) { return s.homeAway === 'away'; });
  if (!home || !away) return null;
  const score = function (s) {
    const v = s.score && typeof s.score === 'object' ? s.score.value : s.score;
    const n = Number(v);
    return v == null || !isFinite(n) ? null : n;
  };
  const state = comp.status && comp.status.type ? comp.status.type.state : 'pre';
  return {
    date: event.date,
    competition: compKo(event.season && event.season.displayName),
    home: teamKo(home.team.displayName),
    away: teamKo(away.team.displayName),
    homeScore: score(home),
    awayScore: score(away),
    venue: comp.venue && comp.venue.fullName ? comp.venue.fullName : null,
    status: state === 'post' ? 'post' : state === 'in' ? 'in' : 'pre',
    isHome: home.team.id === '364'
  };
}

async function fetchLiverpool(errors) {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/364/schedule';
  const results = await Promise.allSettled([
    getJSON(base + '?fixture=true'),
    getJSON(base)
  ]);
  let next = null;
  let recent = [];
  if (results[0].status === 'fulfilled') {
    const events = (results[0].value.events || []).map(espnMatch).filter(Boolean);
    next = events.find(function (m) { return m.status !== 'post'; }) || null;
  } else {
    errors.push('liverpool fixture ' + (results[0].reason && results[0].reason.message));
  }
  if (results[1].status === 'fulfilled') {
    recent = (results[1].value.events || []).map(espnMatch)
      .filter(function (m) { return m && m.status === 'post'; })
      .slice(0, 2);
  } else {
    errors.push('liverpool past ' + (results[1].reason && results[1].reason.message));
  }
  if (!next && !recent.length) return null;
  return { id: 'liverpool', name: '리버풀FC', next: next, recent: recent, source: 'ESPN' };
}

/* ---------- 인천유나이티드 (네이버 스포츠 K리그) ---------- */

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

async function fetchIncheonWindow(categoryId, from, to) {
  const url = 'https://api-gw.sports.naver.com/schedule/games' +
    '?fields=basic,schedule,homeTeam,awayTeam&upperCategoryId=kfootball' +
    '&categoryId=' + categoryId + '&fromDate=' + from + '&toDate=' + to + '&size=1000';
  const json = await getJSON(url, 'https://m.sports.naver.com/kfootball/index');
  const games = json && json.result && Array.isArray(json.result.games) ? json.result.games : [];
  return games.filter(function (g) {
    return (g.homeTeamName || '').includes('인천') || (g.awayTeamName || '').includes('인천');
  });
}

function naverMatch(g) {
  const finished = g.statusCode === 'RESULT';
  const live = !finished && g.statusNum >= 2 && g.statusNum < 4 && !g.cancel;
  return {
    /* gameDateTime은 KST 기준이라 +09:00을 붙여 ISO로 만듭니다 */
    date: g.gameDateTime ? g.gameDateTime + '+09:00' : null,
    competition: g.categoryName || 'K리그',
    home: g.homeTeamName,
    away: g.awayTeamName,
    homeScore: finished || live ? g.homeTeamScore : null,
    awayScore: finished || live ? g.awayTeamScore : null,
    venue: g.stadium || null,
    status: finished ? 'post' : live ? 'in' : 'pre',
    isHome: (g.homeTeamName || '').includes('인천')
  };
}

async function fetchIncheon(errors) {
  const now = Date.now();
  const pastFrom = ymd(new Date(now - 200 * 86400000));
  const today = ymd(new Date(now));
  const futureTo = ymd(new Date(now + 300 * 86400000));
  const windows = [];
  for (const cat of ['kleague', 'kleague2']) {
    windows.push(fetchIncheonWindow(cat, pastFrom, today));
    windows.push(fetchIncheonWindow(cat, today, futureTo));
  }
  const results = await Promise.allSettled(windows);
  const byId = {};
  results.forEach(function (r, i) {
    if (r.status === 'fulfilled') {
      r.value.forEach(function (g) { byId[g.gameId] = g; });
    } else {
      errors.push('incheon window' + i + ' ' + (r.reason && r.reason.message));
    }
  });
  const matches = Object.values(byId).map(naverMatch)
    .filter(function (m) { return m.date; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  if (!matches.length) return null;
  const next = matches.find(function (m) { return m.status !== 'post'; }) || null;
  const recent = matches.filter(function (m) { return m.status === 'post'; }).slice(-2).reverse();
  return { id: 'incheon', name: '인천유나이티드', next: next, recent: recent, source: '네이버 스포츠' };
}

export async function onRequestGet() {
  const errors = [];
  const teams = (await Promise.all([
    fetchLiverpool(errors).catch(function (err) {
      errors.push('liverpool ' + (err && err.message));
      return null;
    }),
    fetchIncheon(errors).catch(function (err) {
      errors.push('incheon ' + (err && err.message));
      return null;
    })
  ])).filter(Boolean);

  if (!teams.length) {
    return reply({ ok: false, error: 'all_sources_failed', errors: errors.slice(0, 8) }, 502);
  }
  return reply({
    ok: true,
    updatedAt: new Date().toISOString(),
    teams: teams,
    errors: errors.slice(0, 8)
  });
}
