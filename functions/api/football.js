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
  'Borussia Dortmund': '도르트문트', 'Hull City': '헐 시티', 'Coventry City': '코번트리', 'Sunderland': '선덜랜드',
  'Ipswich Town': '입스위치', 'Fulham': '풀럼', 'Wolverhampton Wanderers': '울버햄튼',
  'Nottingham Forest': '노팅엄', 'Crystal Palace': '크리스털 팰리스', 'Burnley': '번리'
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
  /* 패널용 작은 앰블럼: ESPN combiner로 64px 축소 (원본 500px는 64KB 초과) */
  const logo = function (side) {
    const logos = side.team && Array.isArray(side.team.logos) ? side.team.logos : [];
    const href = logos.length && logos[0].href ? logos[0].href : null;
    if (!href) return null;
    try {
      const u = new URL(href);
      return 'https://a.espncdn.com/combiner/i?img=' + encodeURIComponent(u.pathname) + '&w=64&h=64';
    } catch (e) { return href; }
  };
  return {
    eventId: event.id || null,
    date: event.date,
    competition: compKo(event.season && event.season.displayName),
    home: teamKo(home.team.displayName),
    away: teamKo(away.team.displayName),
    homeScore: score(home),
    awayScore: score(away),
    homeLogo: logo(home),
    awayLogo: logo(away),
    venue: comp.venue && comp.venue.fullName ? comp.venue.fullName : null,
    status: state === 'post' ? 'post' : state === 'in' ? 'in' : 'pre',
    isHome: home.team.id === String(teamId || '364')
  };
}


/* ---------- 다음 경기 상세 (폼·맞대결·예측·순위) ---------- */

function americanToProb(ml) {
  const n = Number(ml);
  if (!isFinite(n) || n === 0) return null;
  return n < 0 ? (-n) / (-n + 100) : 100 / (n + 100);
}

/* 배당(머니라인) → 정규화된 승/무/패 확률(%) */
function oddsPrediction(oddsList, homeName, awayName) {
  if (!Array.isArray(oddsList) || !oddsList.length) return null;
  const o = oddsList.find(function (x) {
    return x && x.homeTeamOdds && x.awayTeamOdds && x.drawOdds &&
      x.homeTeamOdds.moneyLine != null && x.awayTeamOdds.moneyLine != null &&
      x.drawOdds.moneyLine != null;
  });
  if (!o) return null;
  const ph = americanToProb(o.homeTeamOdds.moneyLine);
  const pd = americanToProb(o.drawOdds.moneyLine);
  const pa = americanToProb(o.awayTeamOdds.moneyLine);
  if (ph == null || pd == null || pa == null) return null;
  const sum = ph + pd + pa;
  return {
    kind: 'odds',
    label: '배당 기반 승부예측' + (o.provider && o.provider.name ? ' (' + o.provider.name + ')' : ''),
    home: homeName, away: awayName,
    homePct: Math.round(ph / sum * 100),
    drawPct: Math.round(pd / sum * 100),
    awayPct: Math.round(pa / sum * 100)
  };
}

/* 배당이 없을 때: 최근 5경기 승점 + 홈 이점으로 만든 간단한 예상 */
function formPrediction(homeName, awayName, homeForm, awayForm) {
  const pts = function (form) {
    if (!Array.isArray(form) || !form.length) return null;
    return form.reduce(function (a, r) {
      return a + (r.result === '승' ? 3 : r.result === '무' ? 1 : 0);
    }, 0);
  };
  const hp = pts(homeForm), ap = pts(awayForm);
  if (hp == null || ap == null) return null;
  const diff = (hp - ap) + 2; /* 홈 이점 */
  const homePct = Math.max(15, Math.min(70, Math.round(38 + diff * 2.2)));
  const awayPct = Math.max(12, Math.min(65, Math.round(34 - diff * 2.2)));
  return {
    kind: 'form', label: '최근 폼 기반 예상',
    home: homeName, away: awayName,
    homePct: homePct, drawPct: Math.max(10, 100 - homePct - awayPct), awayPct: awayPct
  };
}

/* ESPN 경기 요약의 keyEvents에서 득점자·득점 시간·도움을 뽑습니다. */
function espnGoals(summary) {
  const events = (summary && Array.isArray(summary.keyEvents)) ? summary.keyEvents : [];
  return events
    .filter(function (e) { return e && e.scoringPlay && !e.shootout; })
    .map(function (e) {
      const parts = Array.isArray(e.participants) ? e.participants : [];
      const nameOf = function (p) {
        return p && p.athlete ? p.athlete.displayName : null;
      };
      const typeText = (e.type && e.type.text) || '';
      const ownGoal = /own goal/i.test(typeText) || /own goal/i.test(e.text || '');
      const penalty = /penalty/i.test(typeText);
      return {
        minute: (e.clock && e.clock.displayValue) || '',
        team: teamKo(e.team && e.team.displayName),
        scorer: nameOf(parts[0]) || '',
        assist: (!ownGoal && !penalty && parts[1]) ? nameOf(parts[1]) : null,
        ownGoal: ownGoal,
        penalty: penalty
      };
    })
    .filter(function (g) { return g.scorer; });
}

async function attachEspnGoals(match, errors, label) {
  if (!match || !match.eventId) return;
  try {
    const summary = await getJSON(
      'https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=' + match.eventId);
    match.goals = espnGoals(summary);
  } catch (err) {
    errors.push(label + ' goals ' + (err && err.message));
  }
}

function espnForm(summary) {
  const out = [];
  for (const t of (summary && summary.lastFiveGames) || []) {
    const results = (t.events || []).map(function (e) {
      return {
        result: e.gameResult === 'W' ? '승' : e.gameResult === 'D' ? '무' : '패',
        score: e.score || null,
        opponent: teamKo(e.opponent && e.opponent.displayName),
        home: e.atVs === 'vs'
      };
    });
    out.push({ team: teamKo(t.team && t.team.displayName), results: results });
  }
  return out;
}

function espnH2H(summary) {
  const series = summary && Array.isArray(summary.seasonseries) ? summary.seasonseries[0] : null;
  if (!series || !Array.isArray(series.events)) return [];
  return series.events
    .filter(function (e) { return e.status === 'post'; })
    .slice(0, 3)
    .map(function (e) {
      const sides = e.competitors || [];
      const home = sides.find(function (c) { return c.homeAway === 'home'; });
      const away = sides.find(function (c) { return c.homeAway === 'away'; });
      if (!home || !away) return null;
      return {
        date: e.date,
        home: teamKo(home.team.displayName), away: teamKo(away.team.displayName),
        homeScore: Number(home.score), awayScore: Number(away.score)
      };
    }).filter(Boolean);
}

function espnStandings(json) {
  const child = json && Array.isArray(json.children) ? json.children[0] : null;
  const entries = child && child.standings && Array.isArray(child.standings.entries)
    ? child.standings.entries : [];
  const stat = function (e, name) {
    const st = (e.stats || []).find(function (x) { return x.name === name; });
    return st ? Number(st.displayValue) : null;
  };
  return entries.map(function (e) {
    return {
      rank: stat(e, 'rank'), team: teamKo(e.team.displayName),
      played: stat(e, 'gamesPlayed'), win: stat(e, 'wins'),
      draw: stat(e, 'ties'), loss: stat(e, 'losses'),
      gd: stat(e, 'pointDifferential'), points: stat(e, 'points')
    };
  }).filter(function (r) { return r.rank != null; })
    .sort(function (a, b) { return a.rank - b.rank; });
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
  const team = { id: 'liverpool', name: '리버풀FC', logo: 'emblem-liverpool.png', next: next, recent: recent, schedule: schedule, source: 'ESPN' };
  /* 프리미어리그 순위표 + 다음 경기 상세 (실패해도 기본 정보는 유지) */
  const extra = await Promise.allSettled([
    getJSON('https://site.api.espn.com/apis/v2/sports/soccer/eng.1/standings'),
    next && next.eventId
      ? getJSON('https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=' + next.eventId)
      : Promise.reject(new Error('no next event'))
  ]);
  if (extra[0].status === 'fulfilled') {
    const rows = espnStandings(extra[0].value);
    if (rows.length) team.standings = { title: '프리미어리그 순위', rows: rows, highlight: '리버풀' };
  } else {
    errors.push('liverpool standings ' + (extra[0].reason && extra[0].reason.message));
  }
  if (extra[1].status === 'fulfilled' && next) {
    const summary = extra[1].value;
    const form = espnForm(summary);
    const homeForm = form.find(function (f) { return f.team === next.home; });
    const awayForm = form.find(function (f) { return f.team === next.away; });
    const broadcasts = [];
    for (const b of summary.broadcasts || []) {
      const name = b.media && (b.media.shortName || b.media.name);
      if (name && !broadcasts.includes(name)) broadcasts.push(name);
    }
    const rankOf = function (name) {
      if (!team.standings) return null;
      const row = team.standings.rows.find(function (r) { return r.team === name; });
      return row ? { rank: row.rank, points: row.points } : null;
    };
    team.detail = {
      form: form,
      h2h: espnH2H(summary),
      prediction: oddsPrediction(summary.odds, next.home, next.away) ||
        formPrediction(next.home, next.away,
          homeForm && homeForm.results, awayForm && awayForm.results),
      broadcasts: broadcasts.length ? broadcasts.join(' · ') + ' (미국)' : null,
      homeRank: rankOf(next.home), awayRank: rankOf(next.away)
    };
  } else if (next) {
    errors.push('liverpool summary ' + (extra[1].reason && extra[1].reason.message));
  }
  /* 최근 경기(과 진행 중인 경기) 득점자 */
  const goalTargets = recent.slice();
  if (next && next.status === 'in') goalTargets.push(next);
  await Promise.all(goalTargets.map(function (m) {
    return attachEspnGoals(m, errors, 'liverpool');
  }));
  return team;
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
    broadcast: g.broadcastName ? String(g.broadcastName).replace(/\/\//g, ' · ') : null,
    status: finished ? 'post' : live ? 'in' : 'pre',
    isHome: /인천|INCHEON/i.test(g.homeTeamName || ''),
    kleague: { year: g.year, meetSeq: g.meetSeq || leagueId, gameId: g.gameId }
  };
}

/* K리그 매치센터 데이터(matchInfo.do)에서 득점자·득점 시간을 가져옵니다. */
async function attachKleagueGoals(match, errors) {
  const k = match && match.kleague;
  if (!k || !k.gameId) return;
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
  try {
    const res = await fetch('https://www.kleague.com/api/ddf/match/matchInfo.do', {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'ko-KR,ko;q=0.9',
        Referer: 'https://www.kleague.com/match.do'
      },
      body: 'year=' + encodeURIComponent(k.year) +
        '&meetSeq=' + encodeURIComponent(k.meetSeq) +
        '&gameId=' + encodeURIComponent(k.gameId),
      signal: controller.signal,
      cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const data = (json && json.data) || {};
    const minuteText = function (t) {
      const n = Number(t);
      if (!isFinite(n)) return '';
      return (n > 90 ? '90+' + (n - 90) : String(n)) + "'";
    };
    const goals = [];
    const collect = function (list, teamName) {
      (Array.isArray(list) ? list : []).forEach(function (s) {
        if (s && s.name) {
          goals.push({
            minute: minuteText(s.time), time: Number(s.time) || 0,
            team: teamName, scorer: s.name, assist: null,
            ownGoal: !!s.isOwnGoal, penalty: false
          });
        }
      });
    };
    collect(data.homeScorer, match.home);
    collect(data.awayScorer, match.away);
    goals.sort(function (a, b) { return a.time - b.time; });
    goals.forEach(function (g) { delete g.time; });
    match.goals = goals;
  } catch (err) {
    errors.push('incheon goals ' + (err && err.message));
  } finally {
    clearTimeout(timer);
  }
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


async function kleagueStandings(leagueId, year) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
  try {
    const res = await fetch('https://www.kleague.com/record/teamRank.do', {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'ko-KR,ko;q=0.9',
        Referer: 'https://www.kleague.com/record/teamRank.do'
      },
      body: 'leagueId=' + leagueId + '&year=' + year,
      signal: controller.signal,
      cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const list = json && json.data && Array.isArray(json.data.teamRank) ? json.data.teamRank : [];
    return list.map(function (r) {
      return {
        rank: r.rank, team: r.teamName, played: r.gameCount,
        win: r.winCnt, draw: r.tieCnt, loss: r.lossCnt,
        gd: r.gapCnt, points: r.gainPoint,
        form: [r.game05, r.game04, r.game03, r.game02, r.game01]
          .filter(Boolean)
          .map(function (x) { return { result: x }; })
      };
    }).sort(function (a, b) { return a.rank - b.rank; });
  } finally {
    clearTimeout(timer);
  }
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
  const team = {
    id: 'incheon', name: '인천유나이티드', logo: 'emblem-incheon.png', next: next, recent: recent,
    schedule: matches, source: 'K리그·ESPN'
  };
  /* 최근 경기(과 진행 중인 경기) 득점자: K리그는 매치센터, ACL·코리아컵은 ESPN */
  const goalTargets = recent.slice();
  if (next && next.status === 'in') goalTargets.push(next);
  await Promise.all(goalTargets.map(function (m) {
    return m.kleague ? attachKleagueGoals(m, errors)
      : attachEspnGoals(m, errors, 'incheon');
  }));
  /* K리그 순위표: 올해 K리그1에 인천이 있으면 1, 없으면 2, 그래도 없으면 작년 */
  try {
    const year = now.getUTCFullYear();
    let found = null;
    for (const cand of [[1, year], [2, year], [1, year - 1], [2, year - 1]]) {
      const rows = await kleagueStandings(cand[0], cand[1]);
      if (rows.some(function (r) { return /인천/.test(r.team); })) {
        found = { leagueId: cand[0], year: cand[1], rows: rows };
        break;
      }
    }
    if (found) {
      team.standings = {
        title: 'K리그' + found.leagueId + ' 순위 (' + found.year + ')',
        rows: found.rows.map(function (r) {
          const copy = Object.assign({}, r); delete copy.form; return copy;
        }),
        highlight: '인천'
      };
      if (next) {
        const rowOf = function (name) {
          return found.rows.find(function (r) {
            return name && (r.team === name || name.includes(r.team) || r.team.includes(name));
          }) || null;
        };
        const homeRow = rowOf(next.home), awayRow = rowOf(next.away);
        const form = [];
        if (homeRow) form.push({ team: next.home, results: homeRow.form });
        if (awayRow) form.push({ team: next.away, results: awayRow.form });
        const opponent = next.isHome ? next.away : next.home;
        const h2h = matches
          .filter(function (m) {
            return m.status === 'post' && (m.home === opponent || m.away === opponent);
          })
          .slice(-3).reverse()
          .map(function (m) {
            return { date: m.date, home: m.home, away: m.away,
              homeScore: m.homeScore, awayScore: m.awayScore };
          });
        team.detail = {
          form: form,
          h2h: h2h,
          prediction: formPrediction(next.home, next.away,
            homeRow && homeRow.form, awayRow && awayRow.form),
          broadcasts: next.broadcast || null,
          homeRank: homeRow ? { rank: homeRow.rank, points: homeRow.points } : null,
          awayRank: awayRow ? { rank: awayRow.rank, points: awayRow.points } : null
        };
      }
    }
  } catch (err) {
    errors.push('incheon standings ' + (err && err.message));
  }
  return team;
}

export async function onRequestGet(context) {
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
  /* 패널(ESP32)용 축소 응답: 전체 응답(~36KB)이 패널 버퍼를 넘어
     JSON 파싱 부하/재부팅 후보라, 패널이 쓰는 필드만 보낸다. */
  const panel = context && context.request &&
    new URL(context.request.url).searchParams.get('panel') === '1';
  if (panel) {
    return reply({
      ok: true,
      teams: teams.map(function (t) {
        const nx = t.next || null;
        return {
          id: t.id,
          next: nx ? {
            home: nx.home, away: nx.away, date: nx.date,
            competition: nx.competition, venue: nx.venue || '',
            isHome: !!nx.isHome
          } : null,
          detail: t.detail ? {
            homeRank: t.detail.homeRank || null,
            awayRank: t.detail.awayRank || null,
            prediction: t.detail.prediction ? {
              kind: t.detail.prediction.kind,
              homePct: t.detail.prediction.homePct,
              drawPct: t.detail.prediction.drawPct,
              awayPct: t.detail.prediction.awayPct
            } : null
          } : null,
          schedule: (t.schedule || []).map(function (m) {
            return { date: m.date };
          })
        };
      })
    });
  }
  return reply({
    ok: true,
    updatedAt: new Date().toISOString(),
    teams: teams,
    errors: errors.slice(0, 8)
  });
}
