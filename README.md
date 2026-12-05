# AI 대시보드

피클(Pickle) · 뮤즈(Muse) · 키링(Keyring)의 **현재 작업 상태**와 **잔여 크레딧**, 그리고 **평택 날씨**와 **진위천캠핑장 예약 정보**를 한 화면에서 보는 다크 모드 대시보드입니다.

- 외부 라이브러리·CDN 없이 `index.html` 하나로 동작합니다.
- 휴대폰(갤럭시 Z 폴드7 포함)과 데스크톱 모두에 맞춰 반응형으로 배치됩니다.
- 크레딧과 작업 항목은 화면에서 바로 고칠 수 있고, 수정 내용은 그 브라우저의 `localStorage`에 저장됩니다.

## 파일 구성

| 파일 | 설명 |
| --- | --- |
| `index.html` | 대시보드 화면 (HTML + CSS + JS, 자기완결형) |
| `data.json` | 화면에 표시할 데이터 (AI 목록·상태·플랜·크레딧·작업, 평택 날씨, 진위천캠핑장 예약 정보) |
| `README.md` | 이 문서 |

## 날씨 · 캠핑장 정보

화면 위쪽에 두 장의 카드가 먼저 보입니다.

| 카드 | 내용 |
| --- | --- |
| **평택 날씨** | 현재 기온·체감·습도·바람(m/s)·일출/일몰, 오늘 예보, 대기질(PM10·PM2.5), 앞으로 4일 예보 |
| **진위천유원지 캠핑장** | 확정 예약(날짜·숙박·사이트·규격·주차 바닥·무료취소 기한), 빈자리 감시 중인 날짜, 휴장 공지 |

- 두 카드의 값은 모두 `data.json`의 `weather`, `camping` 객체에서 읽습니다. 화면에서 고치는 값이 아니므로 **`localStorage` 수정·초기화와 섞이지 않습니다**(`초기화`를 눌러도 그대로 유지).
- 값을 바꿀 때는 `data.json`을 고쳐 커밋합니다. 최신 값으로 바꿀 때 `weather.observedAt`, `weather.air.observedAt`, `camping.checkedAt`도 함께 갱신해 주세요.
- 날씨 카드 아래에는 **` Weather`**(Apple WeatherKit 데이터 출처)와 **`AirKorea · 한국환경공단`** 링크가 있습니다. Apple Weather 약관상 날씨를 표시할 때 이 출처 표시는 빼면 안 됩니다.
- 캠핑장 카드에는 예약번호·예약자 이름·전화번호를 넣지 않습니다. 화면 맨 아래에도 그 사실을 적어 두었습니다.

## 여는 방법 (GitHub Pages)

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
> 이 페이지에는 연락처·주소·예약번호 같은 개인정보를 두지 않았습니다.

## 데이터 고치는 방법

### 1) 화면에서 바로 고치기

- **잔여 크레딧 / 플랜 / 메모**: 카드 안의 글자를 눌러 입력합니다.
- **작업 상태**: 작업 아래 `진행 중` / `완료` 배지를 누르거나 왼쪽 동그라미를 누르면 바뀝니다.
- **작업 추가**: 카드 아래 `＋ 작업 추가` → 제목(필수)·세부 메모(선택) 입력 → `추가`.
- **작업 삭제**: 작업 오른쪽 `✕` (삭제 후 몇 초 안에 `실행 취소` 가능).
- **초기화**: 오른쪽 위 `초기화`를 두 번 누르면 이 브라우저에 저장된 수정이 지워지고 `data.json` 값으로 돌아갑니다.

수정 내용은 그 브라우저에만 저장되므로, 다른 기기나 방문자에게는 보이지 않습니다.

### 2) data.json 고치기

`data.json`을 직접 편집해 커밋하면 모든 기기에서 같은 내용으로 시작합니다.

```json
{
  "schemaVersion": 2,
  "updatedAt": "2026-12-06T06:10:00+09:00",
  "weather": {
    "place": "경기도 평택시",
    "observedAt": "2026-12-06T06:05:00+09:00",
    "now": { "condition": "흐림", "icon": "☁️", "temperature": 10, "feelsLike": 8, "humidity": 91, "windDirection": "동풍", "windSpeedMs": 3.3 },
    "today": { "summary": "낮 동안 흐림, 저녁 19시부터 이슬비", "precipitation": "강수확률 39~59%", "high": 14, "low": 10, "sunrise": "07:31", "sunset": "17:15" },
    "forecast": [{ "date": "2026-12-07", "weekday": "월", "condition": "비", "icon": "🌧️", "high": 13, "low": 10, "precipitationChance": 95 }],
    "air": { "station": "평택항", "observedAt": "2026-12-06T05:00:00+09:00", "pm10": { "value": 12, "unit": "µg/m³", "grade": "좋음" }, "pm25": { "value": 7, "unit": "µg/m³", "grade": "좋음" } },
    "links": { "weather": "https://developer.apple.com/weatherkit/data-source-attribution/", "air": "https://www.airkorea.or.kr/" }
  },
  "camping": {
    "name": "진위천유원지 캠핑장",
    "place": "평택",
    "checkedAt": "2026-12-06T06:05:00+09:00",
    "source": "야놀자 예약내역",
    "summary": "확정 2건 · 3박",
    "reservations": [
      { "dateLabel": "12/18(금)", "endLabel": "12/20(일)", "nights": 2, "site": "H-129", "zone": "H구역", "size": "9m×6m", "parking": "주차 파쇄석", "freeCancel": "무료취소 ~12/13 00:00 · ~12/14 00:00" }
    ],
    "watching": [
      { "dateLabel": "12/25(금)", "endLabel": "12/26(토)", "nights": 1, "site": "G-124", "note": "연박용", "cadence": "30분 주기 자동 감시", "status": "06:05 기준 전석 마감" }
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
      "plan": "Free Plan",
      "credit": "미입력",
      "creditNote": "앱에서 직접 입력",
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

- `weather` · `camping`은 선택 항목입니다. 없으면 해당 카드가 나타나지 않습니다.
- `alias`는 피클 비서의 이름으로, 카드 부제에 `피클 · 조조 · 일상 비서`처럼 표시됩니다.
- 날씨 아이콘(`icon`)은 이모지를 그대로 씁니다. 대기질 `grade`는 `좋음` · `보통` · `나쁨` · `매우나쁨`이며 색으로 구분됩니다.

- `status`(카드): `가동 중` · `수동 관리` · `점검 중` · `대기` · `중지`
- `status`(작업): `진행 중` · `완료`
- `credit`은 숫자든 글자든 그대로 표시됩니다. (예: `"12,500"`, `"미입력"`)
- 작업을 추가·수정했다면 `updatedAt`도 함께 바꿔 주세요.
- 날씨·캠핑장 값은 화면에서 고칠 수 없고 `data.json`에서만 바뀝니다. `현재 상태를 data.json으로 내려받기`는 그 두 값을 함께 담아 내려받습니다.

### 3) 화면에서 고친 내용을 파일로 내보내기

맨 아래 **현재 상태를 data.json으로 내려받기**를 누르면 지금 화면 상태가 `data.json` 파일로 저장됩니다.
그 파일로 저장소의 `data.json`을 바꿔 커밋하면 수정 내용이 모든 기기에 반영됩니다.

## 동작 방식

- 페이지를 열면 `data.json`을 읽어 표시합니다.
- `data.json`을 읽지 못하면(오프라인, `file://`로 직접 열기 등) `index.html`에 내장된 기본 데이터로 표시합니다.
- 브라우저에 저장된 수정이 있으면 그 내용을 우선 적용합니다. 저장 키는 `ai-dashboard.v1`입니다.

## 개인정보 보호

이 대시보드는 공개 저장소로 전환될 수 있음을 전제로 만들었습니다.
전화번호, 생년월일, 이메일 본문, 예약번호, 예약자 이름, 상세 주소 같은 개인정보는 넣지 않고 **작업 이름·상태·크레딧**과 **날씨·캠핑장 예약 일정(날짜·사이트·규격)** 만 표시합니다.
