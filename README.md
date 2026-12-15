# Dashboard

피클(Pickle, 조조)의 **작업 상태**, **평택 날씨**, **캠핑장 예약내역**, **월간 달력·할 일 메모**, **증시·환율·가상자산(USDT) 시세와 짧은 뉴스**, 그리고 **화분관리(식물 14종) 표와 물주기 기록**을 탭으로 나눠 보는 다크 모드 대시보드입니다.

## 탭 구성

헤더 아래 탭 바에서 세 화면을 오갑니다. 주소 끝의 해시(`#home` · `#market` · `#plants`)로 현재 탭이 유지되어, 새로고침하거나 링크로 열어도 같은 탭이 보입니다.

| 탭 | 내용 |
| --- | --- |
| **홈** (`#home`, 기본) | ① **평택 날씨 카드**(기온·체감·습도·바람 m/s·대기질·4일 예보) ② **달력**(월 이동·오늘 강조·캠핑 예약/빈자리 감시/휴장 표시·**화분 물주는 날 표시**) ③ **할 일 메모**(할 일 체크·삭제, 자유 메모 자동 저장) ④ **캠핑장 예약내역 카드**(확정 예약·예약일 날씨·빈자리 감시·휴장 공지) ⑤ **Pickle 현황 카드**(이름·상태·역할·작업 진행률·작업 목록) |
| **증시·뉴스** (`#market`) | 다우·S&P 500·나스닥·코스피·코스닥·원/달러 환율·비트코인(BTCUSDT)·이더리움(ETHUSDT) + 주요 뉴스 6건 |
| **화분관리** (`#plants`) | 화분 14종 관리표(필터 칩 + 사진 타일 + **휴면기 테두리 표시** + **물 준 날짜 체크·다음 물주는 날 추천** + **물주는 날 알림 도트·카드 하이라이트** + 클릭 시 상세 관리법 시트) |

- 탭을 나눠서 예전 한 페이지(휴대폰 기준 약 5,000px)보다 홈 탭 길이를 크게 줄였습니다.
- 외부 라이브러리·CDN 없이 `index.html` 하나로 동작합니다.
- 휴대폰(갤럭시 Z 폴드7 포함)과 데스크톱 모두에 맞춰 반응형으로 배치됩니다. 넓은 화면에서는 날씨 카드가 위에 한 장, 그 아래에 달력과 할 일 메모가 나란히, 다시 그 아래에 캠핑장 카드와 Pickle 카드가 나란히 놓이고, 좁은 화면에서는 위에서 아래로 쌓입니다.
- 작업 항목은 화면에서 바로 고칠 수 있고, 수정 내용은 그 브라우저의 `localStorage`에 저장됩니다. **서버 저장이 붙은 주소**(Cloudflare Pages 또는 `https://dashboard-o69g.netlify.app`)에서는 같은 내용이 서버(Cloudflare Workers KV 또는 Netlify Blobs)에도 저장되어 PC·휴대폰 어느 기기에서 열어도 똑같이 보입니다.
- 탭 바·카드 제목·달력·날씨의 아이콘은 모두 **인라인 SVG**(`index.html`의 `<body>` 맨 앞 아이콘 스프라이트)로 그립니다. 기기·운영체제마다 다른 이모지 글꼴에 기대지 않아, 최신 이모지가 없는 PC(예: `🪴` U+1FAB4가 빈 네모로 보이던 Windows)에서도 휴대폰과 똑같이 보입니다.

## 파일 구성

| 파일 | 설명 |
| --- | --- |
| `index.html` | 대시보드 화면 (HTML + CSS + JS, 자기완결형) |
| `functions/api/state.js` | 기기 간 공용 저장 API (`GET`·`PUT`·`POST` `/api/state`) — Cloudflare Pages Functions + Workers KV(바인딩 `DASHBOARD_KV`, 키 `state:waterLog`·`state:campingMemos`·`state:todos`·`state:memo`·`state:aisSaved`) |
| `functions/api/market.js` | 증시 지수·원/달러 실시간 조회 API (`GET` `/api/market`) — 네이버 금융 공개 시세 API를 서버에서 읽어 JSON으로 반환 (`Cache-Control: no-store`) |
| `functions/api/news.js` | 주요 뉴스 실시간 조회 API (`GET` `/api/news`) — 연합뉴스 RSS(마켓+·경제·산업·최신·세계)를 서버에서 읽어 6건으로 골라 반환 (`Cache-Control: no-store`) |
| `_routes.json` | Cloudflare Pages 라우팅: `/api/*`만 Functions로 보내고 나머지 정적 파일은 그대로 내보냅니다 |
| `netlify/functions/state.mjs` | Netlify용 같은 저장 API (`GET`·`PUT` `/.netlify/functions/state`) — Netlify Blobs `dashboard-state` 스토어의 `main` 키 |
| `netlify.toml` | Netlify 배포 설정 (루트 배포, 함수 폴더·esbuild 번들러, `/api/state` → `/.netlify/functions/state` 리다이렉트) |
| `package.json` | Netlify 함수 의존성 (`@netlify/blobs`) |
| `data.json` | 화면에 표시할 데이터 (AI 이름·상태·역할·작업, 시장 지수·뉴스·가상자산 USDT 기준값, 평택 날씨, **캠핑장 예약내역**·예약일 날씨, 식물 14종 급수 규칙) |
| `plants/` | 식물 14종 대표 사진 (원본) |
| `plants/thumbs/` | 식물 카드용 정사각 썸네일 (420×420) |
| `README.md` | 이 문서 |

## 시장 · 뉴스

**증시·뉴스** 탭의 시장 카드와 뉴스 목록은 **페이지를 열거나 새로고침할 때마다 새 값으로 갱신**됩니다. 지수·환율·뉴스는 브라우저에서 외부 사이트를 직접 부르면 CORS에 막히므로 Cloudflare Pages Functions가 서버에서 대신 읽어 JSON으로 돌려줍니다(`/api/market`, `/api/news`).

| 항목 | 방식 | 표시 |
| --- | --- | --- |
| 다우 · S&P 500 · 나스닥 · 코스피 · 코스닥 | **실시간** — `/api/market` → 네이버 금융 공개 시세(`polling.finance.naver.com/api/realtime/domestic/index/KOSPI,KOSDAQ`, `…/worldstock/index/.DJI,.INX,.IXIC`) | 장중이면 `LIVE` 태그와 `한국 거래소 · 12/15 10:13 장중`, 마감 뒤에는 `종가` 태그와 `미국 거래소 · 12/14 16:53(현지) 마감` |
| 원/달러 환율 | **실시간(매일 갱신)** — `/api/market` → 네이버 금융 매매기준율(`m.stock.naver.com/front-api/marketIndex/prices?category=exchange&reutersCode=FX_USDKRW`). 서버가 안 되면 `open.er-api.com`으로 한 번 더 시도 | `LIVE`, `네이버 금융 매매기준율 · 12/15 기준 · 매일 갱신`, 전일 대비(`전일 1,325.50 · ▲ 0.29%`) |
| 비트코인(BTCUSDT), 이더리움(ETHUSDT) USDT 시세 | **실시간** — 브라우저에서 바이낸스 공개 마켓 데이터(`data-api.binance.vision/api/v3/ticker/24hr`)를 직접 호출. 페이지를 열 때 + 60초마다 갱신 (`api.binance.com`은 이 환경에서 451로 막혀 있어 쓰지 않습니다) | 타일 오른쪽 위 `LIVE`, 값은 `$45,637.98 USDT`, 아래 `바이낸스 USDT · HH:MM 기준`과 원화 환산(`≈ ₩…만`) |
| 짧은 뉴스 6건 | **실시간** — `/api/news` → 연합뉴스 RSS 5개 피드(마켓+·경제·산업·최신·세계)를 72시간 이내 기사로 걸러 중복·보도자료성 기사를 빼고 `증시·증시·가상자산·경제·테크·사회(또는 세계)` 6칸을 채웁니다. 요약은 기사 첫 문단에서 `(서울=연합뉴스) … 기자 =`를 떼고 130자로 줄입니다 | `뉴스 12/15 10:13 갱신` 배지, 항목마다 태그·출처·시각 |

- 갱신 주기: 페이지를 열거나 새로고침할 때 **항상 다시 읽고**, 화면을 열어 둔 동안에는 지수·환율 4분, 뉴스 5분, BTC·ETH 60초마다 다시 읽습니다. 증시·뉴스 탭을 열 때 값이 1분 넘게 지났으면 그 자리에서 다시 읽습니다.
- 실시간 호출이 실패하면(오프라인, 소스 차단) 그 부분은 조용히 `data.json`에 저장해 둔 값으로 남고 배지가 `기준`으로 바뀝니다. 되지 않는 연동을 `LIVE`로 표시하지 않습니다.
- `data.json`의 `market`은 이제 **폴백 기준값**입니다. `market.indexes`·`market.fx`·`market.crypto`·`market.news`와 `market.snapshotLabel`을 가끔 새 값으로 맞춰 두면, 실시간 호출이 막힌 날에도 오래된 값이 보이지 않습니다.
- 지수 소스는 네이버 금융 공개 API라 값이 지연(약 20분)될 수 있고, 원/달러는 매매기준율(하루 1회 고시)입니다.
- 뉴스 링크는 새 탭에서 원문(연합뉴스)으로 열립니다.

## 화분관리 (식물 14종 관리표)

`plants-guide`에 정리한 14종(대표 사진·특징·햇빛·물주기·최저온도·관리 팁·주의사항)을 대시보드 안에 그대로 옮겼습니다.

- 지금 달의 급수 규칙이 단수인 화분은 카드 테두리가 **앰버-브론즈색**으로 은은하게 빛나고 `휴면` 배지가 붙어, 성장기 화분과 한눈에 구분됩니다(12월 기준 하형 5종).

- 사진 타일을 누르면 아래에서 상세 시트가 올라와 사진·특징·햇빛·물(성장기/휴면기)·최저온도·합식 여부·관리 팁·주의사항을 봅니다. `Esc` 또는 바깥을 누르면 닫힙니다.
- 위쪽 칩으로 `전체 14` / `동형 6` / `하형 7` / `춘추형 1`을 골라 볼 수 있습니다.
- 카드 순서는 **새로고침(페이지 로드) 시점의 물 준 날 기록**으로 정합니다. 다음 물주는 날이 가까운 화분이 위로 오고(이미 지난 날 → 오늘 → 내일 …), 같은 날이면 비휴면 화분 → 번호 순이며, 물 준 날 기록이 없거나 단수기라 다음 날을 계산할 수 없는 화분은 맨 뒤에 놓입니다. 날짜를 고치는 중에 카드가 튀지 않도록 화면을 보는 동안에는 순서를 바꾸지 않고, 다시 새로고침하면 최신 기록으로 다시 정렬합니다.
- 타일은 `plants/thumbs/`의 정사각 썸네일, 상세 시트는 `plants/`의 원본 사진을 씁니다.
- 사진은 각 종의 대표 개체라 실제 개체와 수형이 다를 수 있습니다. 출처: Wikimedia Commons(Yercaud-elango, C T Johansson, HelenaH, Petar43, Tariskal, Siamadenium) · iNaturalist.

### 물주기 기록과 다음 물주는 날 추천

각 식물 카드 아래에는 **물주기 칸**이 있습니다.

- **오늘 물줌** 버튼: 오늘 날짜로 바로 기록합니다.
- **📅 버튼**: 다른 날짜를 직접 고를 수 있습니다(휴대폰에서는 날짜 선택창이 열립니다).
- **✕ 버튼**: 잘못 체크했을 때 그 기록을 지웁니다(지운 직후 `실행 취소` 가능).
- 기록이 있으면 `12/4 · 3일 전`처럼 마지막으로 물 준 날과 경과일을 보여 주고, 그 아래에 **다음 물주는 날**을 계산해 표시합니다.
  - 성장기: `다음 12/18 (14일 뒤)`처럼 마지막 급수일 + 권장 간격.
  - 휴면기: `겨울 단수 · 3월부터`처럼 단수 기간과 재개 시점.
- 카드를 눌러 열리는 상세 시트에서는 같은 기록을 더 큰 칸으로 보여 주고, **다음 물주는 날과 그 이유**(예: `동형 성장기 · 흙이 마르면 흠뻑, 주 1회`)를 함께 적습니다.
- 겨울(12~2월) 기준으로 **동형 6종**(알부카·페라고늄·틸레코돈·미니부르게리·불바인·구갑룡)은 성장기라 간격을 두고 급수하고, **하형 7종**(아라비쿰 DHA·미니오베사·미니아라비쿰·바이네시·세로페기아·흑룡각·화이트라코비)은 휴면기라 단수 또는 월 1회 소량, **하월시아 옵투샤**는 춘추형으로 월 1~2회 소량입니다.

급수 규칙은 `index.html`의 `PLANT_WATER`(1~12월 권장 간격)와 `data.json`의 `plants.items[].water`에 같은 값으로 들어 있습니다.

```json
"water": {
  "months": [7, 7, 7, 10, "단수", "단수", "단수", "단수", 14, 7, 7, 7],
  "growNote": "동형 성장기 · 흙이 마르면 흠뻑, 주 1회",
  "restNote": "여름 휴면기 · 완전 단수, 서늘한 그늘 보관"
}
```

- `months`는 1월부터 12월까지의 권장 급수 간격(일)이고, `"단수"`는 물을 주지 않는 휴면기입니다.
- 기록은 그 브라우저의 `localStorage`(`dashboard.water.v1`)에만 저장됩니다.

### 물주는 날 알림 (탭 도트 · 카드 하이라이트)

- 기록한 마지막 급수일 + 이번 달 권장 간격이 **오늘이거나 이미 지난** 식물은 카드에 **붉은 테두리·은은한 붉은 배경·그림자**와 `물주는 날` 배지가 붙습니다. 휴면 화분의 앰버-브론즈 테두리와 헷갈리지 않도록 붉은색(`#ff5a6e`)으로 구분합니다.
- 그런 식물이 하나라도 있으면 위쪽 `화분관리` 탭에 **붉은 알림 도트**가 켜지고, 없으면 도트가 사라집니다. 스크린리더에는 `화분관리, 물주는 날 2종`처럼 읽힙니다.
- 이번 달이 단수(`null`)인 휴면기는 세지 않습니다(계절 휴면 화분이라도 급수 간격이 돌아오면 셉니다).
- `오늘 물줌`·날짜 직접 입력·기록 지우기·실행 취소를 누르면 카드·탭 도트·**홈 탭 메인 달력의 화분 아이콘**이 **그 자리에서** 다시 계산됩니다. 서버(`/.netlify/functions/state`)에서 기록을 받아올 때와 페이지를 새로 열 때도 같습니다.
- 계산은 `index.html`의 `waterPlan()` → `computeWaterDue()` → `updateWaterDue()` 순서로 한 곳에서만 하므로, 카드 한 장만 갱신해도(`refreshWater(no)`) 도트가 어긋나지 않습니다.

## 달력 · 할 일 메모

**홈** 탭 날씨 카드 아래에 달력과 할 일 메모가 나란히 있습니다.

- **달력**: 이전·다음 달 이동, `오늘` 버튼, **오늘 날짜 강조**(보라 테두리). 일요일은 붉은색, 토요일은 푸른색 숫자입니다.
- 날짜 칸에서 **초록 텐트 아이콘 = 예약**, **노랑 점 = 빈자리 감시**, **회색 점 = 휴장**, **초록 화분 아이콘 = 화분 물주기 예정(붉은 화분 = 물줄 날이 오늘이거나 지남)**입니다(예약·감시·화분이 겹치는 날은 나란히 표시). 날짜를 누르면 아래 줄에 그날 일정(사이트·숙박)과 **물줄 화분 이름**이 표시됩니다.
- 화분 아이콘은 [화분관리](#화분관리-식물-14종-관리표) 탭과 **같은 기록·같은 계산**(`waterLog` → `waterPlan()`)을 써서, 화분관리 탭에서 `오늘 물줌`·날짜 입력·기록 지우기를 누르면 메인 달력도 그 자리에서 바뀝니다. 같은 날 물줄 화분이 여러 개면 아이콘 옆에 **종수**가 붙습니다(예: 화분+`3`).
- 달력 아래 줄에는 이번 달 **물주기 날짜 수**와, 지금 물줄 날이 지난 화분 수(`물주기 지난 화분 1종 · 화분관리 탭에서 물 준 날 기록`)를 붉은 줄로 함께 적습니다. 단수·휴면기 화분은 날짜가 정해지지 않아 달력에 표시하지 않습니다.
- 캠핑 일정은 `data.json`의 `camping.reservations[].startDate`·`endDate`, `camping.watching[].startDate`·`endDate`, `camping.closed`(start·end·label)에서 읽습니다. 날짜 필드가 없으면 `dateLabel`(`12/18(금)`)을 해석해 씁니다.
- **할 일 메모**: 입력 후 `Enter` 또는 `추가`로 등록, 왼쪽 네모를 누르면 완료(취소선), `✕`로 삭제(삭제 직후 `실행 취소` 가능), `완료 정리`로 완료 항목을 한 번에 지웁니다. 아래 **간단 메모**는 입력하면 자동 저장됩니다.
- 저장 키는 할 일 `dashboard.todos.v1`, 메모 `dashboard.memo.v1`이며 **그 브라우저에만** 남습니다.

## 날씨 · 캠핑장 정보

**홈** 탭 맨 위에 날씨 카드가, 조금 아래에 캠핑 일정이 표시되는 달력·할 일 메모와 함께 캠핑장 예약내역 카드가 보입니다.

| 카드 | 내용 |
| --- | --- |
| **평택 날씨** | 현재 기온·체감·습도·바람(m/s)·최저/최고·일출/일몰, 오늘 예보, 대기질(PM10·PM2.5), 앞으로 4일 예보 |
| **캠핑장 예약내역** | 확정 예약(날짜·숙박·사이트·규격·주차 바닥·무료취소 기한), **예약별 메모 입력칸**, **예약일 날씨**, 빈자리 감시 중인 날짜, 휴장 공지 |

- 두 카드의 값은 모두 `data.json`의 `weather`, `camping` 객체에서 읽습니다. 화면에서 고치는 값이 아니므로 **`localStorage` 수정·초기화와 섞이지 않습니다**(`초기화`를 눌러도 그대로 유지).
- 값을 바꿀 때는 `data.json`을 고쳐 커밋합니다. 최신 값으로 바꿀 때 `weather.observedAt`, `weather.air.observedAt`, `camping.checkedAt`도 함께 갱신해 주세요.
- 확정 예약과 빈자리 감시 칸마다 **`메모` 입력칸**이 있습니다. 예약 한 칸은 `출발일_사이트`(예: `2026-12-18_H-129`) 키로 구분해 메모를 `localStorage`(`dashboard.campMemos.v1`)와 `/api/state`의 `campingMemos`에 함께 저장하므로, 목록 순서나 날짜 표기가 조금 바뀌어도 메모가 이어지고 PC·휴대폰에서 똑같이 보입니다. 메모를 비우면 그 키는 지워집니다.
- 통합 카드 아래쪽에는 **` Weather`**(Apple WeatherKit 데이터 출처)와 **`AirKorea · 한국환경공단`** 링크가 있습니다. Apple Weather 약관상 날씨를 표시할 때 이 출처 표시는 빼면 안 됩니다.
- 캠핑장 카드에는 예약번호·예약자 이름·전화번호를 넣지 않습니다. 화면 맨 아래에도 그 사실을 적어 두었습니다.

### 예약일 날씨

확정 예약과 빈자리 감시 항목마다 그 날짜의 날씨를 카드 안에 함께 보여 줍니다.

- Apple Weather 10일 예보 범위 **밖**의 날짜는 숫자를 지어내지 않고 `🌤️ 예보 대기 · 12/9부터 10일 예보 확인 가능`처럼 **예보가 열리는 날짜**만 적습니다(오늘 12/6 기준 12/18~20은 12/9부터, 12/25~27은 12/16부터).
- `data.json`의 해당 예약에 `weather.days` 배열을 채우면 자동으로 날짜별 칩(요일·아이콘·최저/최고·강수확률·바람 m/s)으로 바뀝니다.

```json
"weather": {
  "status": "ready",
  "days": [
    { "date": "2026-12-18", "weekday": "금", "condition": "비", "icon": "🌧️", "low": 4, "high": 11, "precipitationChance": 70, "windMs": 3.4 }
  ]
}
```

- 아직 예보가 없을 때는 `status: "pending"`, `note: "예보 대기"`, `availableFrom`·`availableFromLabel`, `days: []`로 둡니다.

## 여는 방법 (Cloudflare Pages · 서버 저장)

정적 파일과 `functions/`만 있으면 되므로 **빌드 명령 없이** 그대로 배포합니다.

| 설정 | 값 |
| --- | --- |
| 프로젝트 | GitHub `Clarks0nn/dashboard` 연결 (Private 저장소는 GitHub 권한 승인 필요) |
| Framework preset | `None` |
| Build command | (비움) |
| Build output directory | `.` (저장소 루트) |
| 환경 변수 | 없음 |
| KV 바인딩 | 변수명 **`DASHBOARD_KV`** → 만든 KV 네임스페이스 |

- 배포 주소는 `https://<프로젝트이름>.pages.dev`이고, `main` 브랜치를 푸시하면 자동으로 다시 배포됩니다.
- KV 바인딩을 연결하지 않으면 `/api/state`가 `503 {"ok":false,"error":"kv_unavailable"}`을 돌려주고, 대시보드는 그때 이 기기의 `localStorage`만으로 조용히 동작합니다(오류 창 없음).
- `_routes.json`이 `/api/*`만 Functions로 보내므로 `index.html`·`data.json`·`plants/` 요청은 함수를 거치지 않습니다.
- KV는 값이 엣지에 최대 60초 늦게 퍼질 수 있어, 상태를 필드별 키(`state:waterLog` …)로 나눠 저장합니다. 한 기기가 물준 날을 저장해도 다른 기기의 메모 저장이 그 값을 되돌리지 않습니다.
- 사이트는 **Cloudflare Zero Trust → Access** 애플리케이션으로 본인 이메일만 통과하게 잠가 두세요(One-time PIN).

### 백업한 기록 옮겨 넣기

Netlify에 저장돼 있던 상태는 `downloads/dashboard-state-backup-2026-12-08.json`에 받아 두었습니다. 새 KV로 옮길 때는 Access 로그인을 마친 브라우저에서 아래를 한 번 실행하면 됩니다(응답만 확인하고, 이미 값이 있으면 덮어씁니다).

```js
fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ waterLog: { /* 백업 파일의 waterLog */ } }) })
  .then(r => r.json()).then(console.log)
```

## 여는 방법 (Netlify · 서버 저장)

Netlify에 연결한 배포본은 `main` 브랜치를 푸시할 때마다 자동 배포되며, 아래 주소로 엽니다.

```
https://dashboard-o69g.netlify.app/
```

- `netlify/functions/state.mjs`가 Netlify Functions로 배포되고, 값은 Netlify Blobs(`dashboard-state` 스토어)에 저장됩니다. 별도 데이터베이스나 계정 설정은 필요 없습니다(BloBs 자격 증명은 Netlify가 함수 실행 환경에 자동으로 넣어 줍니다).
- 프런트엔드는 `/api/state`를 호출하고, `netlify.toml`의 리다이렉트(`status = 200`)가 이를 `/.netlify/functions/state`로 넘깁니다. 리다이렉트 없이 배포된 옛 설정에서도 `404`를 받으면 `/.netlify/functions/state`로 한 번 더 시도합니다.
- 함수가 도는 주소에서는 물준 날·할 일·메모·AI 편집 상태가 **기기와 무관하게 같게** 보입니다. 같은 와이파이의 다른 기기에서 열어도, 밖에서 휴대폰으로 열어도 같은 값입니다.
- Netlify 배포가 아닌 곳(`file://`, 로컬 `python3 -m http.server`)에서 열면 함수 호출이 실패하지만, 그때는 예전처럼 그 브라우저의 `localStorage`만으로 동작합니다.

### GitHub Pages로 열 때

1. 이 저장소의 **Settings** 로 이동합니다.
2. 왼쪽 메뉴에서 **Pages** 를 선택합니다.
3. **Build and deployment → Source** 를 `Deploy from a branch` 로 둡니다.
4. **Branch** 를 `main`, 폴더를 `/(root)` 로 선택하고 **Save** 를 누릅니다.
5. 1~2분 뒤 아래 주소에서 열립니다.

   ```
   https://clarks0nn.github.io/dashboard/
   ```

> 무료 GitHub 플랜의 Pages는 **Public(공개) 저장소**에서만 동작합니다. 지금 저장소는 Private이므로, 공개해도 되는 상태가 되었을 때
> **Settings → General → 맨 아래 Danger zone → Change repository visibility → Public** 으로 전환한 뒤 Pages를 켜면 됩니다.
> GitHub Pages에는 서버 함수가 없으므로 그 주소에서는 기기별 `localStorage`에만 저장됩니다. 기기 간 공유는 Cloudflare Pages 주소를 쓰세요.
> 이 페이지에는 연락처·주소·예약번호 같은 개인정보를 두지 않았습니다.

## 데이터 고치는 방법

### 1) 화면에서 바로 고치기

- **작업 상태**: 작업 아래 `진행 중` / `완료` 배지를 누르거나 왼쪽 동그라미를 누르면 바뀝니다.
- **작업 추가**: 카드 아래 `＋ 작업 추가` → 제목(필수)·세부 메모(선택) 입력 → `추가`.
- **작업 삭제**: 작업 오른쪽 `✕` (삭제 후 몇 초 안에 `실행 취소` 가능).
- **초기화**: 오른쪽 위 `초기화`를 두 번 누르면 이 브라우저에 저장된 수정이 지워지고 `data.json` 값으로 돌아갑니다.

수정 내용은 그 브라우저에 저장되고, Netlify 주소에서는 서버(Netlify Blobs)에도 함께 저장되어 다른 기기에서 열어도 같은 값이 보입니다.

### 2) data.json 고치기

`data.json`을 직접 편집해 커밋하면 모든 기기에서 같은 내용으로 시작합니다.

```json
{
  "schemaVersion": 2,
  "updatedAt": "2026-12-06T14:05:00+09:00",
  "weather": {
    "place": "경기도 평택시",
    "observedAt": "2026-12-06T14:02:00+09:00",
    "now": { "condition": "흐림", "icon": "☁️", "temperature": 14, "feelsLike": 10, "humidity": 77, "windDirection": "동풍", "windSpeedMs": 4.2 },
    "today": { "summary": "낮 동안 흐림, 저녁부터 이슬비 · 밤에는 비", "precipitation": "강수확률 낮 0~28% · 밤 91%", "high": 14, "low": 10, "sunrise": "07:31", "sunset": "17:15" },
    "forecast": [{ "date": "2026-12-07", "weekday": "월", "condition": "비", "icon": "🌧️", "high": 13, "low": 10, "precipitationChance": 98 }],
    "air": { "station": "평택항", "observedAt": "2026-12-06T13:00:00+09:00", "pm10": { "value": 9, "unit": "µg/m³", "grade": "좋음" }, "pm25": { "value": 7, "unit": "µg/m³", "grade": "좋음" } },
    "links": { "weather": "https://developer.apple.com/weatherkit/data-source-attribution/", "air": "https://www.airkorea.or.kr/" }
  },
  "camping": {
    "name": "캠핑장 예약내역",
    "place": "평택",
    "checkedAt": "2026-12-06T06:05:00+09:00",
    "source": "야놀자 예약내역",
    "summary": "확정 2건 · 3박",
    "reservations": [
      { "dateLabel": "12/18(금)", "endLabel": "12/20(일)", "nights": 2, "site": "H-129", "zone": "H구역", "size": "9m×6m", "parking": "주차 파쇄석", "freeCancel": "무료취소 ~12/13 00:00 · ~12/14 00:00" }
    ],
    "watching": [
      { "dateLabel": "12/25(금)", "endLabel": "12/26(토)", "nights": 1, "site": "G-124", "note": "연박용", "cadence": "30분 주기 자동 감시", "status": "13:35 기준 전석 마감" }
    ],
    "notice": "12/7(월) ~ 12/11(금) 캠핑장·주차장 개선공사로 휴장"
  },
  "ais": [
    {
      "id": "pickle",
      "name": "Pickle",
      "nameKo": "피클",
      "alias": "조조",
      "role": "일상 비서",
      "accent": "#8b7bff",
      "status": "가동 중",
      "tasks": [
        {
          "id": "pickle-t1",
          "title": "작업 제목",
          "status": "진행 중",
          "detail": "세부 메모"
        }
      ]
    }
  ]
}
```

- `weather` · `camping` · `market`은 선택 항목입니다. 없으면 해당 카드가 나타나지 않습니다.
- `market`은 `indexes[]`(label·market·value·changePct), `fx`(value·prevClose·prevCloseLabel·asOf·source·cadence), `crypto[]`(label·symbol·valueKrw·changePct·asOf·source), `news[]`(tag·title·summary·source·time·url)로 이루어집니다. 이 값은 화면에서 고칠 수 없고 `data.json`에서만 바뀝니다(가상자산·환율 타일은 페이지를 열 때 실시간 값으로 덮어씁니다).
- `alias`는 피클 비서의 이름으로, 카드 부제에 `피클 · 조조 · 일상 비서`처럼 표시됩니다.
- 날씨 아이콘(`icon`)은 `data.json`에 이모지로 적어 두면 화면에서 같은 뜻의 인라인 SVG(해·구름·비·이슬비·눈)로 그려집니다. 대기질 `grade`는 `좋음` · `보통` · `나쁨` · `매우나쁨`이며 색으로 구분됩니다.

- `status`(카드): `가동 중` · `수동 관리` · `점검 중` · `대기` · `중지`
- `status`(작업): `진행 중` · `완료`
- 피클 카드에는 이름·상태·역할과 작업 진행률, 작업 목록만 표시합니다.
- `ais` 배열에는 현재 피클 하나만 들어 있습니다. 홈 탭 오른쪽 칸에 카드 한 장이 놓이고, 좁은 화면에서는 캠핑장 카드 아래로 쌓입니다.
- 작업을 추가·수정했다면 `updatedAt`도 함께 바꿔 주세요.
- 날씨·캠핑장 값은 화면에서 고칠 수 없고 `data.json`에서만 바뀝니다. `현재 상태를 data.json으로 내려받기`는 그 두 값을 함께 담아 내려받습니다.

### 3) 화면에서 고친 내용을 파일로 내보내기

맨 아래 **현재 상태를 data.json으로 내려받기**를 누르면 지금 화면 상태가 `data.json` 파일로 저장됩니다.
그 파일로 저장소의 `data.json`을 바꿔 커밋하면 수정 내용이 모든 기기에 반영됩니다.

## 동작 방식

- 페이지를 열면 `data.json`을 읽어 표시합니다.
- 이어서 바이낸스 USDT(비트코인·이더리움)와 `open.er-api.com`(원/달러)을 브라우저에서 직접 호출해 시세 타일을 실시간 값으로 바꾸고, 60초마다 다시 확인합니다. 두 호출은 API가 CORS를 허용해 실제로 브라우저(Playwright 헤드리스 크롬)에서 200 OK가 나오는 것을 확인한 뒤 붙였습니다.
- `data.json`을 읽지 못하면(오프라인, `file://`로 직접 열기 등) `index.html`에 내장된 기본 데이터로 표시합니다.
- 브라우저에 저장된 수정이 있으면 그 내용을 우선 적용합니다. 저장 키는 `ai-dashboard.v1`입니다.
- **공용 저장(Cloudflare Workers KV / Netlify Blobs)**: 페이지를 열면 먼저 `localStorage`로 화면을 그리고, 곧바로 `GET /api/state`로 서버 값을 받아 옵니다. 서버에 값이 있으면 그것으로 화면·`localStorage`를 맞추고, 서버가 비어 있는데 이 기기에 기록이 남아 있으면 `PUT`으로 처음 한 번 올립니다.
  - 물준 날(`waterLog`)·예약 메모(`campingMemos`)·할 일(`todos`)·메모(`memo`, 입력이 멈추고 0.35초 뒤)·AI 편집 상태(`aisSaved`) 중 **바뀐 항목만** `PUT`으로 보내고, 서버는 받은 항목만 기존 값에 병합합니다(다른 기기의 다른 항목을 덮지 않음). 저장 시각은 `updatedAt`에 남습니다.
  - 서버 응답이 없거나 오프라인이면 조용히 `localStorage`만으로 동작하고, 탭으로 돌아오거나 다시 연결되면 서버 값과 다시 맞춥니다.
  - 서버 저장 값은 `waterLog`, `campingMemos`, `todos`, `memo`, `aisSaved`, `updatedAt` 여섯 가지입니다.
  - Cloudflare 판은 KV 앞단 캐시(최대 60초) 때문에 필드마다 키를 나눠 저장하고, 각 키에 값과 저장 시각을 함께 둡니다. 응답 모양은 Netlify 판과 같습니다.

## 개인정보 보호

이 대시보드는 공개 저장소로 전환될 수 있음을 전제로 만들었습니다.
전화번호, 생년월일, 이메일 본문, 예약번호, 예약자 이름, 상세 주소 같은 개인정보는 넣지 않고 **작업 이름·상태**, **날씨**, **캠핑장 예약 일정(날짜·사이트·규격)**, **식물 물주기 날짜**만 표시합니다. 위치 좌표·지도는 쓰지 않습니다.

서버(Cloudflare Workers KV / Netlify Blobs)에 저장되는 값은 **물준 날짜, 캠핑 예약 메모, 할 일 목록, 메모, AI 편집 상태**뿐입니다. 메모에는 개인적인 내용을 적을 수 있으므로, 사이트 보호는 켜 둔 상태를 유지하세요 — Cloudflare Pages는 **Zero Trust → Access**(본인 이메일 One-time PIN), Netlify는 **비밀번호 보호(Password protection)** 입니다. 보호를 끄면 주소를 아는 사람이 `/api/state`(`/.netlify/functions/state`)로 메모까지 읽고 고칠 수 있습니다. 저장소를 Public으로 바꾸는 것과는 별개이며, 저장소 공개만으로는 서버에 쌓인 물주기·메모가 공개되지 않습니다.
