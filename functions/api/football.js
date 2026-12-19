/* 리버풀FC·인천유나이티드 경기 일정 API (Cloudflare Pages Functions)
 *
 * GET /api/football
 *   → { ok, updatedAt, teams:[{ id, name, next, recent:[…], source }], errors:[…] }
 *
 * 리버풀은 ESPN 공개 API(전 대회 일정), 인천은 K리그 공식 일정 API에서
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
  [/AFC Champions League Elite/i, 'ACL 엘리트'],
  [/AFC Champions League/i, '아시아챔피언스리그'],
  [/Korea Cup|Korean FA Cup/i, '코리아컵'],
  [/K League/i, 'K리그'],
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
  'Liverpool': '리버풀', 'Incheon United': '인천유나이티드', 'Tottenham Hotspur': '토트넘', 'Arsenal': '아스날',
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

function espnMatch(event, teamId) {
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
    isHome: home.team.id === String(teamId || '364')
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
  let schedule = [];
  if (results[0].status === 'fulfilled') {
    const events = (results[0].value.events || []).map(function (e) { return espnMatch(e, '364'); }).filter(Boolean);
    next = events.find(function (m) { return m.status !== 'post'; }) || null;
    schedule = schedule.concat(events);
  } else {
    errors.push('liverpool fixture ' + (results[0].reason && results[0].reason.message));
  }
  if (results[1].status === 'fulfilled') {
    const past = (results[1].value.events || []).map(function (e) { return espnMatch(e, '364'); }).filter(Boolean);
    recent = past.filter(function (m) { return m.status === 'post'; }).slice(0, 2);
    schedule = schedule.concat(past);
  } else {
    errors.push('liverpool past ' + (results[1].reason && results[1].reason.message));
  }
  if (!next && !recent.length) return null;
  return { id: 'liverpool', name: '리버풀FC', logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/364.png', next: next, recent: recent, schedule: schedule, source: 'ESPN' };
}

/* ---------- 인천유나이티드 (K리그 공식 일정) ---------- */
/* 네이버 스포츠 API는 Cloudflare 엣지에서 520/시간초과로 막혀
   K리그 공식 사이트의 월별 일정 JSON(getScheduleList.do)을 씁니다. */

async function kleagueMonth(leagueId, year, month) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
  try {
    const res = await fetch('https://www.kleague.com/getScheduleList.do', {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'ko-KR,ko;q=0.9',
        Referer: 'https://www.kleague.com/schedule.do'
      },
      body: JSON.stringify({ leagueId: String(leagueId), year: String(year), month: String(month) }),
      signal: controller.signal,
      cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const list = json && json.data && Array.isArray(json.data.scheduleList)
      ? json.data.scheduleList : [];
    return list.filter(function (g) {
      return /인천|INCHEON/i.test((g.homeTeamName || '') + ' ' + (g.awayTeamName || ''));
    });
  } finally {
    clearTimeout(timer);
  }
}

function kleagueMatch(g, leagueId) {
  const finished = g.endYn === 'Y' || g.gameStatus === 'FE';
  const live = !finished && g.gameStatus && g.gameStatus !== 'BE' && g.gameStatus !== 'FE';
  const date = g.gameDate
    ? g.gameDate.replace(/\./g, '-') + 'T' + (g.gameTime || '00:00') + ':00+09:00'
    : null;
  return {
    date: date,
    competition: 'K리그' + leagueId,
    home: g.homeTeamName,
    away: g.awayTeamName,
    homeScore: finished || live ? g.homeGoal : null,
    awayScore: finished || live ? g.awayGoal : null,
    venue: g.fieldNameFull || g.fieldName || null,
    status: finished ? 'post' : live ? 'in' : 'pre',
    isHome: /인천|INCHEON/i.test(g.homeTeamName || '')
  };
}

async function fetchIncheonLeague(leagueId, months, errors) {
  const results = await Promise.allSettled(months.map(function (ym) {
    return kleagueMonth(leagueId, ym[0], ym[1]);
  }));
  const matches = [];
  results.forEach(function (r, i) {
    if (r.status === 'fulfilled') {
      r.value.forEach(function (g) { matches.push(kleagueMatch(g, leagueId)); });
    } else {
      errors.push('incheon kleague' + leagueId + ' ' + months[i].join('-') + ' ' +
        (r.reason && r.reason.message));
    }
  });
  return matches.filter(function (m) { return m.date; });
}

async function fetchEspnTeam(league, teamId, errors) {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/soccer/' +
    league + '/teams/' + teamId + '/schedule';
  const results = await Promise.allSettled([
    getJSON(base + '?fixture=true'),
    getJSON(base)
  ]);
  const out = [];
  results.forEach(function (r) {
    if (r.status === 'fulfilled') {
      (r.value.events || []).forEach(function (e) {
        const m = espnMatch(e, teamId);
        if (m && new Date(m.date).getTime() > Date.now() - 400 * 86400000) out.push(m);
      });
    } else {
      errors.push('espn ' + league + ' ' + (r.reason && r.reason.message));
    }
  });
  return out;
}

async function fetchIncheon(errors) {
  /* 최근 2개월 + 앞으로 4개월. 시즌 일정이 발표되면 다음 경기가 자동으로 잡힙니다. */
  const now = new Date(Date.now() + 9 * 3600000); /* KST 기준 연/월 */
  const months = [];
  for (let off = -2; off <= 4; off++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + off, 1));
    months.push([d.getUTCFullYear(), d.getUTCMonth() + 1]);
  }
  /* K리그1·2 + ACL 엘리트 + 코리아컵(ESPN) 전 대회 병합 */
  const parts = await Promise.all([
    fetchIncheonLeague(1, months, errors),
    fetchIncheonLeague(2, months, errors),
    fetchEspnTeam('afc.champions', '21923', errors),
    fetchEspnTeam('kor.fa', '21923', errors)
  ]);
  const seen = new Set();
  const matches = [];
  for (const list of parts) {
    for (const m of list) {
      const key = m.date + '|' + m.home + '|' + m.away;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push(m);
    }
  }
  if (!matches.length) return null;
  matches.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  const next = matches.find(function (m) { return m.status !== 'post'; }) || null;
  const recent = matches.filter(function (m) { return m.status === 'post'; }).slice(-2).reverse();
  return {
    id: 'incheon', name: '인천유나이티드', logo: 'https://www.kleague.com/assets/images/emblem/emblem_K18.png', next: next, recent: recent,
    schedule: matches, source: 'K리그·ESPN'
  };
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
