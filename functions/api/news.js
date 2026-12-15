/* 주요 뉴스 실시간 조회 API (Cloudflare Pages Functions)
 *
 * GET /api/news
 *   → { ok, updatedAt, source, items:[{ id, tag, title, summary, source, publishedAt, url }], errors }
 *
 * 대시보드를 새로고침할 때마다 연합뉴스 RSS(공개 피드)를 서버에서 받아 제목·요약·링크를
 * 다시 만들어 돌려줍니다. 브라우저에서 RSS를 직접 부르면 CORS에 막히므로 서버가 대신 받습니다.
 *
 * 피드 네 갈래를 섞어 예전 화면과 같은 구성(증시·증시·가상자산·경제·테크·사회) 6건을 고릅니다.
 *   - 마켓+ : https://www.yna.co.kr/rss/market.xml      (증시·가상자산 중심)
 *   - 경제  : https://www.yna.co.kr/rss/economy.xml
 *   - 산업  : https://www.yna.co.kr/rss/industry.xml    (테크)
 *   - 최신  : https://www.yna.co.kr/rss/news.xml        (사회·일반)
 *
 * 한 피드가 실패해도 나머지로 채우고, 전부 실패하면 502를 돌려줘 대시보드가 data.json의
 * 마지막 뉴스 목록을 그대로 보여 주게 합니다.
 */

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const FEEDS = [
  { key: 'market', name: '연합뉴스 마켓+', url: 'https://www.yna.co.kr/rss/market.xml' },
  { key: 'economy', name: '연합뉴스 경제', url: 'https://www.yna.co.kr/rss/economy.xml' },
  { key: 'industry', name: '연합뉴스 산업', url: 'https://www.yna.co.kr/rss/industry.xml' },
  { key: 'latest', name: '연합뉴스', url: 'https://www.yna.co.kr/rss/news.xml' },
  { key: 'world', name: '연합뉴스 세계', url: 'https://www.yna.co.kr/rss/international.xml' }
];

/* 화면 구성: 앞에서부터 한 칸씩 채우고, 못 채운 칸은 남은 기사로 대신합니다.
   prefer는 그 칸에서 되도록 골고 싶은 제목(시장을 움직이는 기사)입니다.
   마지막 칸은 국내 사회 기사 대신 쓸 만한 세계 뉴스도 받습니다. */
const SLOTS = [
  { tag: '증시', prefer: /코스피|코스닥|뉴욕증시|나스닥|다우|S&P|주가|지수/ },
  { tag: '증시', prefer: /코스피|코스닥|뉴욕증시|나스닥|다우|S&P|주가|지수/ },
  { tag: '가상자산', prefer: /비트코인|이더리움|가상자산|암호화폐|코인/ },
  { tag: '경제', prefer: /환율|금리|물가|한은|한국은행|수출|무역|유가/ },
  { tag: '테크', prefer: /인공지능|AI\b|반도체|엔비디아|삼성전자|SK하이닉스|테슬라|오픈AI/ },
  { tag: '사회', also: ['세계'], prefer: /사고|화재|한파|폭설|대설|날씨|교통|지하철|버스|항공|물가|부동산|아파트|의료|병원|안전|적발|검거|사망|부상|미세먼지|요금/ }
];

const TIMEOUT_MS = 5000;
const SUMMARY_CHARS = 130;
const MAX_AGE_HOURS = 72;

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0'
};

const TAGS = [
  { tag: '가상자산', re: /비트코인|이더리움|가상자산|암호화폐|디지털자산|코인\b|업비트|빗썸|블록체인|스테이블코인|코인베이스|리플|솔라나|토큰|NFT/ },
  { tag: '증시', re: /코스피|코스닥|증시|주가|지수|외국인|기관투자|상장|공모주|배당|공매도|주식|나스닥|다우|S&P|뉴욕증시|증권|시가총액|ETF/ },
  { tag: '테크', re: /인공지능|AI\b|반도체|삼성전자|SK하이닉스|애플|엔비디아|테슬라|구글|오픈AI|로봇|휴머노이드|클라우드|스타트업|챗GPT|데이터센터/ },
  { tag: '경제', re: /환율|금리|한은|한국은행|물가|소비자물가|수출|수입|무역|GDP|성장률|고용|실업|부동산|집값|전세|세금|예산|재정|국세|관세|유가|최저임금|가계부채/ }
];

/* 게시판·부고처럼 대시보드에 올릴 필요 없는 알림성 기사 */
const SKIP_TITLE = /^\[(?:게시판|부고|인사|동정|포토|카툰|만평|사설|경제스냅|북리뷰|오늘의 날씨|날씨)\]|부고|인사말|동정입니다/;
/* 행사·홍보·협약 보도자료처럼 읽을거리가 적은 기사 */
const PR_TITLE = /발표대회|시상|수상|선정|협약|MOU|위촉|모집|공모|캠페인|간담회|세미나|특강|교육|봉사|기부|나눔|출범|현판|기념식|개최|워크숍|토론회|포럼|간담|설명회|박람회|전시회/;
/* "태백시, …" "안산도시공사, …"처럼 지자체·공공기관 보도자료 냄새가 나는 제목 */
const LOCAL_TITLE = /^[가-힣]{2,8}(?:시|군|구|도|청|공사|공단|도시공사|교육청|진흥원|재단)\s*,|^[가-힣]{2,5}(?:시|군|구)\s*(?=["‘'「])/;
/* 사회 칸을 채울 때는 정치 기사를 뒤로 미룹니다 */
const POLITICAL = /탄핵|국회|여야|대통령|장관|의원|검찰|경찰|선거|정당|청문회|특검/;

function reply(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: JSON_HEADERS
  });
}

async function getText(url) {
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
        'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7'
      },
      signal: controller.signal,
      cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function stripCdata(text) {
  let s = text.trim();
  if (s.startsWith('<![CDATA[')) s = s.slice(9);
  if (s.endsWith(']]>')) s = s.slice(0, -3);
  return s.trim();
}

function decodeEntities(text) {
  return text
    .replace(/&#(\d+);/g, function (_, code) { return String.fromCharCode(Number(code)); })
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, code) { return String.fromCharCode(parseInt(code, 16)); })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function tagText(block, tag) {
  const m = block.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>', 'i'));
  return m ? decodeEntities(stripCdata(m[1])) : '';
}

/* 연합뉴스 요약문: "(서울=연합뉴스) 홍길동 기자 = …" 머리말을 떼고 한 줄로 줄입니다. */
function cleanSummary(raw) {
  let s = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^▲\s*/, '');
  s = s.replace(/^(?:\([^)]{0,24}\)\s*)+/, '');
  s = s.replace(/^[^=]{0,16}기자\s*=\s*/, '');
  s = s.replace(/^[▲■◆◇·]\s*/, '');
  s = s.trim();
  /* 속보처럼 요약이 "(" 한 글자만 오는 경우는 요약 없이 제목만 보여 줍니다. */
  if (s.replace(/[^0-9가-힣A-Za-z]/g, '').length < 8) return '';
  if (s.length > SUMMARY_CHARS) {
    const cut = s.slice(0, SUMMARY_CHARS);
    s = cut.replace(/[\s,·]$/, '') + '…';
  }
  return s;
}

function classify(text, feedKey) {
  for (const entry of TAGS) {
    if (entry.re.test(text)) return entry.tag;
  }
  return feedKey === 'world' ? '세계' : '사회';
}

function parseFeed(xml, feed) {
  const items = [];
  const blocks = xml.match(/<item>[\s\S]*?<\/item>/g);
  if (!blocks) return items;

  for (const block of blocks) {
    const title = tagText(block, 'title').replace(/\s+/g, ' ').trim();
    const link = tagText(block, 'link').trim();
    const pubDate = tagText(block, 'pubDate').trim();
    const description = tagText(block, 'description');
    if (!title || !/^https?:\/\//.test(link)) continue;
    if (SKIP_TITLE.test(title) || PR_TITLE.test(title) || LOCAL_TITLE.test(title)) continue;

    const when = pubDate ? new Date(pubDate) : null;
    const publishedAt = when && !isNaN(when.getTime()) ? when.toISOString() : null;
    const summary = cleanSummary(description);
    const tag = classify(title + ' ' + summary, feed.key);

    items.push({
      feed: feed.key,
      tag: tag,
      title: title,
      summary: summary,
      source: '연합뉴스',
      publishedAt: publishedAt,
      url: link.split('?')[0]
    });
  }
  return items;
}

function titleKey(item) {
  return item.title.replace(/[^0-9a-zA-Z가-힣]/g, '').slice(0, 28);
}

export async function onRequestGet() {
  const errors = [];
  const pool = [];
  let feedOk = 0;

  const results = await Promise.all(FEEDS.map(function (feed) {
    return getText(feed.url)
      .then(function (xml) {
        feedOk += 1;
        return parseFeed(xml, feed);
      })
      .catch(function (err) {
        errors.push(feed.key + ' ' + (err && err.message));
        return [];
      });
  }));

  const oldest = Date.now() - MAX_AGE_HOURS * 3600 * 1000;
  for (const list of results) {
    for (const item of list) {
      if (!item.summary && !item.title) continue;
      if (item.publishedAt && new Date(item.publishedAt).getTime() < oldest) continue;
      pool.push(item);
    }
  }

  if (!pool.length) {
    return reply({ ok: false, error: 'all_sources_failed', errors: errors.slice(0, 8) }, 502);
  }

  /* 같은 기사가 여러 피드에 실리므로 제목·링크로 한 번만 남깁니다. */
  const seen = new Set();
  const unique = [];
  for (const item of pool) {
    const key = titleKey(item);
    if (seen.has(key) || seen.has(item.url)) continue;
    seen.add(key);
    seen.add(item.url);
    unique.push(item);
  }

  unique.sort(function (a, b) {
    return (b.publishedAt ? new Date(b.publishedAt).getTime() : 0) -
      (a.publishedAt ? new Date(a.publishedAt).getTime() : 0);
  });

  const used = new Set();
  const chosen = [];

  for (const slot of SLOTS) {
    const want = slot.tag;
    const tags = [want].concat(slot.also || []);
    const candidates = unique.filter(function (item) {
      if (used.has(item.url) || tags.indexOf(item.tag) < 0) return false;
      if (want !== '증시' && want !== '가상자산' && !item.summary) return false;
      return true;
    });
    /* 같은 태그 안에서도 시장을 움직이는 기사를 먼저, 그 다음은 최신 순 */
    const preferred = slot.prefer
      ? candidates.filter(function (item) { return slot.prefer.test(item.title); })
      : [];
    const calm = want === '사회'
      ? candidates.filter(function (item) { return !POLITICAL.test(item.title); })
      : candidates;
    const hit = preferred[0] || calm[0] || candidates[0];
    if (hit) {
      used.add(hit.url);
      chosen.push({ tag: hit.tag, item: hit });
    }
  }

  /* 못 채운 칸은 남은 기사로 (정치 기사는 맨 뒤로) 채웁니다. */
  if (chosen.length < SLOTS.length) {
    const rest = unique.filter(function (item) { return !used.has(item.url); });
    const preferred = rest.filter(function (item) { return !POLITICAL.test(item.title); });
    const fallback = rest.filter(function (item) { return POLITICAL.test(item.title); });
    for (const item of preferred.concat(fallback)) {
      if (chosen.length >= SLOTS.length) break;
      used.add(item.url);
      chosen.push({ tag: item.tag, item: item });
    }
  }

  const items = chosen.slice(0, SLOTS.length).map(function (entry, i) {
    return {
      id: 'n' + (i + 1),
      tag: entry.tag,
      title: entry.item.title,
      summary: entry.item.summary,
      source: entry.item.source,
      publishedAt: entry.item.publishedAt,
      url: entry.item.url
    };
  });

  return reply({
    ok: items.length > 0,
    updatedAt: new Date().toISOString(),
    source: '연합뉴스 RSS',
    feeds: feedOk,
    items: items,
    errors: errors.slice(0, 8)
  });
}
