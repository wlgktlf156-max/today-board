# 수집함 (today-board)

김동현 님의 개인용 **수집함(inbox)** PWA.
떠오르는 것을 1초 만에 툭 던져 넣어 두면, 밤 11시에 피클(에이전트)이 Google Drive 파일을 읽어
노션 SECOND BRAIN OS 규격으로 정리하고 처리된 항목은 수집함에서 사라집니다.
오늘의 **구글 캘린더 일정**은 옆(좁은 화면에서는 아래)에 보조로 함께 보여 줍니다.

- 라이브: https://wlgktlf156-max.github.io/today-board/
- 저장소: https://github.com/wlgktlf156-max/today-board
- 저장 파일: Google Drive `TodayBoard/today-board-state.json`
  (https://drive.google.com/file/d/1ibW38cIBqTrmtkJs3L6VRn8ifGGEk0gR/view)
- 에이전트용 도구: `today-board-sync/tb.py`

## 구조 (2026-12-04 전환)

```
[수집함 PWA]  --(X-App-Pin)-->  [Cloudflare Worker today-board-auth]  --(서비스 계정 JWT)-->  Google Calendar / Drive
```

- **앱에는 구글 로그인이 없습니다.** 앱은 **앱 PIN** 하나만 알고, PIN이 맞으면 워커가
  서비스 계정(today-board-bot)으로 대신 캘린더·드라이브에 접근해 필요한 데이터만 돌려줍니다.
- 구글 자격 증명(서비스 계정 키)은 **워커 비밀값**으로만 존재하며 저장소·브라우저에 없습니다.
- PIN은 첫 1회만 입력하고 `localStorage`(`today-board-pin`)에 저장됩니다. 이후에는 묻지 않습니다.
  워커가 401을 주면(예: PIN 변경) 저장된 PIN을 비우고 다시 묻습니다.
- 이전 OAuth 방식(GIS 로그인 + refresh_token 갱신)은 제거했습니다. 7일 만료 문제가 없습니다.

## 화면

상단 **수집함 | 달력** 탭으로 두 페이지를 오갑니다. 좌우로 밀어도 전환됩니다(세로 스크롤은 그대로).
왼쪽이 기본(수집함·오늘 일정), 오른쪽이 **월간 구글 캘린더**입니다.

- **월간 달력**: `YYYY년 M월` + 이전/다음(`‹` `›`) + `오늘` 버튼. 앞뒤 달 날짜까지 채운
  일요일~토요일 그리드에 일정이 있는 날은 점(`●`, 최대 3개)으로 표시합니다.
  날짜를 누르면 달력 아래에 그날 일정(시간 또는 `종일` + 제목, 장소)이 펼쳐지고 기본 선택은 오늘입니다.
  조회 범위는 그리드 전체(최대 42일)이고, 종일 일정은 `end.date`(배타적)에서 하루를 빼 표시하므로
  다음 날까지 번지지 않습니다. `end.date`가 `start.date`와 같은 하루짜리 저장도 그날 하루로 처리합니다.
- **오프라인**: 마지막으로 불러온 달의 일정을 `localStorage`(`today-board-cal-cache`)에 저장해,
  인터넷이 없어도 그 달의 점·날짜별 목록이 보입니다.
- **위쪽 큰 입력창**: Enter로 바로 담기(줄바꿈은 Shift+Enter), 담은 뒤 입력창은 비워지고 포커스 유지.
- **확인 필요**: 피클이 날짜·프로젝트가 애매한 항목을 질문으로 올리면 카드로 나타납니다.
  빠른 선택 버튼 또는 직접 입력 → 답변이 드라이브 파일에 기록되고 피클이 읽어 반영합니다.
  선택지에 **"날짜 정해서…" / "날짜 선택…"**이 들어 있으면 바로 제출하지 않고 그 자리에서
  **날짜(필수, 기본 오늘)·시간(선택)** 선택기가 펼쳐집니다. `확인`을 누르면
  `"<선택지> · YYYY-MM-DD"`(시간까지 고르면 `"<선택지> · YYYY-MM-DD HH:MM"`)로 저장되고,
  `취소`를 누르면 원래 선택지 버튼으로 돌아갑니다. 그 밖의 선택지는 지금처럼 한 번에 제출됩니다.
- **수집함 목록**: 아직 처리 안 된 항목만 최신순. 담은 시각 표시, × 로 삭제.
- **오늘 일정**: 체크는 캘린더 일정에만 있습니다(체크 상태도 드라이브에 동기화).

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면(디자인·레이아웃)·PIN 게이트 |
| `app.js` | 상태 저장(localStorage), 워커 API 호출(일정·드라이브 동기화), 병합, PIN 게이트 |
| `config.js` | 공개 설정 — `workerUrl` (서버 주소, 비밀 아님) |
| `manifest.webmanifest` | 홈 화면 설치용 PWA 매니페스트 |
| `sw.js` | 앱 껍데기 오프라인 캐시 `today-board-v10` (API 응답은 캐시하지 않음) |
| `tests/app.test.js` | 단위 테스트 — `node tests/app.test.js` (의존성 없음, 89개 검사) |
| `icon-192.png`, `icon-512.png` | 앱 아이콘 |

## 서버 API (Worker `today-board-auth`)

모든 `/api/*` 요청은 `X-App-Pin` 헤더가 필요합니다(불일치·누락 → 401).
CORS는 `https://wlgktlf156-max.github.io` 만 허용하고
`Access-Control-Allow-Headers: Content-Type, X-App-Pin`, `Access-Control-Expose-Headers: X-State-Empty` 를 보냅니다.
`X-State-Empty: 1` 은 상태 파일이 아직 없을 때(`{}` 본문)이며, 브라우저가 이 헤더를 읽어
"원격 없음"으로 구분할 수 있습니다.

| 경로 | 하는 일 |
| --- | --- |
| `GET /health` | 상태 확인(비밀 없음) |
| `POST /api/verify` | PIN 확인 (200/401) |
| `GET /api/cal?date=YYYY-MM-DD` | 그 날(KST)의 캘린더 일정 목록(예전 형식) |
| `GET /api/cal?from=YYYY-MM-DD&to=YYYY-MM-DD` | 기간(양끝 포함, KST) 일정 — 월간 달력용. 최대 92일 |
| `GET /api/state` | Drive 상태 파일 내용(JSON) |
| `PUT /api/state` | Drive 상태 파일 덮어쓰기(본문 = 상태 JSON) |

- 캘린더: `wlgktlf156@gmail.com` 기본 캘린더를 서비스 계정에 **'일정 세부정보 보기'(읽기)** 로 공유.
- 드라이브: `TodayBoard` 폴더를 서비스 계정에 **편집자**로 공유. 다른 파일·폴더는 공유하지 않음.
- 서비스 계정: `today-board-bot@charged-genre-516702-e6.iam.gserviceaccount.com`
  (프로젝트 `My Project 92925` / `charged-genre-516702-e6`).

## 저장 형식 — `TodayBoard/today-board-state.json`

```json
{
  "updatedAt": "2026-12-04T03:14:38Z",
  "inbox": [
    { "id": "8f14e45f-ceea-467a-9c2b-5a1f2c3d4e5f", "text": "우유 사기",
      "createdAt": "2026-12-04T03:10:00Z", "processedAt": null }
  ],
  "done": [
    { "id": "b2c1...", "text": "은행 가기",
      "createdAt": "2026-12-03T12:00:00Z", "processedAt": "2026-12-03T14:00:00Z" }
  ],
  "calDone": { "2026-12-04": { "<calendarEventId>": { "done": true, "updatedAt": "2026-12-04T03:12:00Z" } } },
  "questions": [
    { "id": "9c7f....", "inboxId": "8f14e45f-...", "text": "병원 가기",
      "prompt": "며칠 일정으로 잡을까요?", "options": ["내일", "이번 주말", "날짜 없이 할 일"],
      "answer": null, "createdAt": "2026-12-04T14:00:00Z", "answeredAt": null }
  ],
  "deletedIds": [
    { "id": "63a0b028-8dc9-46c9-b467-4fc46afe1ba9", "deletedAt": "2026-12-05T15:00:00Z" }
  ]
}
```

- `inbox`: 담긴 것. `processedAt`이 `null`이면 아직 처리 전(화면에 보임).
- `done`: 피클이 처리한 것(`processedAt` 채워짐). 앱 화면에는 나오지 않습니다.
- `calDone`: 날짜별 캘린더 일정 체크.
- `questions`: 피클이 올린 **확인 필요** 질문. `answer`가 `null`이면 답변 대기.
- `deletedIds`: **삭제 딱지**(tombstone). 여기 id가 있으면 `inbox`·`done` 어디에도 되살아나지 않습니다.
  앱의 × 삭제, `tb.py del`, `tb.py tombstone <id>` 가 기록하고, 30일 지난 딱지는 자동 정리합니다.
- `updatedAt`: 파일 전체를 마지막으로 고친 시각.

## 병합 규칙 (앱 ↔ 에이전트)

앱은 저장하기 전에 **원격 파일을 먼저 읽고 합칩니다.**

- 마지막으로 본 원격 항목 목록(`base`)을 브라우저에 기억해 두고 3방향으로 비교합니다.
- `processedAt`이 채워진 항목은 화면에서 숨기고, 저장할 때 지우지 않습니다.
- `done`은 30일, 처리된 `inbox` 항목은 120일이 지나면 파일에서 정리합니다.
- `deletedIds`(삭제 딱지)에 있는 id는 병합 결과에서 항상 빠집니다. 이 기기의 `base` 스냅샷과
  무관하게 동작하므로, 다른 기기가 늦게 올린 항목도 지운 채로 남습니다. 딱지는 30일 뒤 정리됩니다.
- `questions`: 원격이 기준. `answeredAt`이 더 늦은 쪽이 이깁니다.
- 예전 형식(`todos[]` 또는 `days{...}`) 데이터는 읽을 때 `inbox`로 옮깁니다.
- **빈 원격 방어**: 원격 응답이 `{}` 이거나 `inbox`·`done`·`questions`·`calDone`·`deletedIds` 가
  모두 없는 객체면 "원격 파일 없음"으로 보고, 이 기기의 수집함을 지우지 않습니다.
  (파일이 비거나 잘린 경우의 보호. `inbox: []` 처럼 키가 있는 빈 상태는 정상 상태로 존중합니다.)
- **변경 없으면 업로드 생략**: 병합 결과가 원격 내용과 같으면 `PUT` 을 하지 않습니다.
  `updatedAt` 은 비교에서 빼고, 키·배열 순서 차이도 무시합니다.
- **base 정합성**: `base` 는 `PUT` 한 본문(또는 그대로 받은 원격 본문)에서 다시 읽어 기록하므로,
  base 에만 있고 원격에는 없는 유령 항목이 생기지 않습니다.

## 동작 메모

- 입력 즉시 `localStorage` → 1초 뒤 원격 병합 후, **바뀐 게 있을 때만** 업로드(`PUT /api/state`).
- `tb.py` 는 실행마다 `tempfile.mkdtemp()` 임시 폴더를 써서 동시 실행이 서로의 파일을 덮지 않습니다.
  쓰기 직전에 원격 `updatedAt`·Drive `modifiedTime` 을 다시 확인하고, 그사이 바뀌었으면
  3방향 병합(내 변경 + 그사이 원격 변경) 후 올립니다.
- GitHub Pages는 HTML을 약 10분간 캐시할 수 있어, `config.js`·`app.js` 수정은 최대 10분 뒤 반영될 수 있습니다.
  `sw.js` 캐시는 `today-board-v10` 으로 올렸으니, 각 기기에서 앱을 한 번 새로 열면 새 버전을 받습니다.
