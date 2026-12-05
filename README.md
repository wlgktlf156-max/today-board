# 수집함 (today-board)

김동현 님의 개인용 **수집함(inbox)** PWA.
떠오르는 것을 그냥 적어 두면 **「확인 필요」 카드**가 즉시 뜨고, 세 버튼
**`언제 할거야?` · `언젠가 해야지` · `아이디어`** 로 노션 SECOND BRAIN OS와 구글 캘린더에
바로 들어갑니다. 토요일에는 노션의 「언젠가」를 이번 주 일정으로 옮기는 **주간 점검**이 열립니다.

- 라이브: https://wlgktlf156-max.github.io/today-board/
- 저장소: https://github.com/wlgktlf156-max/today-board
- 저장 파일: Google Drive `TodayBoard/today-board-state.json`
  (https://drive.google.com/file/d/1ibW38cIBqTrmtkJs3L6VRn8ifGGEk0gR/view)
- 에이전트용 도구: `today-board-sync/tb.py`

## 구조 (2026-12-05)

```
[수집함 PWA] --(X-App-Pin)--> [Cloudflare Worker today-board-auth] --(SA JWT)--> Google Calendar / Drive
                                                              \--(NOTION_TOKEN)--> Notion 「할 일」·「노트」
```

- **앱에는 구글·노션 로그인이 없습니다.** 앱은 **앱 PIN** 하나만 알고, PIN이 맞으면 워커가
  서비스 계정과 노션 통합 토큰으로 대신 접근해 필요한 것만 처리합니다.
- 구글 자격 증명(서비스 계정 키)과 노션 토큰은 **워커 비밀값**으로만 존재하며 저장소·브라우저에 없습니다.
- PIN은 첫 1회만 입력하고 `localStorage`(`today-board-pin`)에 저장됩니다. 이후에는 묻지 않습니다.

## 화면

상단 **수집함 | 달력** 탭으로 두 페이지를 오갑니다. 좌우로 밀어도 전환됩니다(세로 스크롤은 그대로).
왼쪽이 기본(수집함·오늘 일정), 오른쪽이 **월간 구글 캘린더**입니다.

- **즉시 「확인 필요」 3버튼**: 위 입력창에 적고 담으면 **0초 만에** 「확인 필요」 목록에 카드가 뜹니다.
  `localStorage`(`today-board-pending`)에 보관하므로 오프라인이거나 앱을 다시 열어도 카드가 남습니다.
  - **`언제 할거야?`** — 카드 안에 **날짜(필수, 기본 오늘 KST) + 시간(선택, 비우면 종일)** 선택기가 펼쳐집니다.
    `확인`을 누르면 노션 「할 일」에 `명료화=일정`·`날짜`로 만들고, 구글 캘린더에도 넣습니다
    (시간이 있으면 1시간 일정, 없으면 종일).
  - **`언젠가 해야지`** — 원클릭으로 노션 「할 일」에 `명료화=언젠가`, 날짜 없이 만듭니다.
  - **`아이디어`** — 원클릭으로 노션 「노트」에 제목만 넣어 만듭니다.
  - 버튼을 누르면 그 카드는 **잠기고**(중복 등록 방지) `저장 중…`이 표시됩니다. 성공하면 카드가 사라지고
    **오늘 일정과 월간 달력을 즉시 새로고침**합니다. 실패하면 이유와 **`다시 시도`** 버튼이 뜨고,
    한쪽만 성공한 경우(`partial`)에는 다음 시도에서 **빠진 쪽만** 다시 넣습니다.
  - `지우기`로 잘못 적은 카드를 없앨 수 있습니다.
- **토요일 「주간 점검」**: KST 토요일에만 보입니다. `GET /api/someday`로 노션의 `명료화=언젠가 & 완료=false`
  목록을 불러와 각 항목에 **`언제 할거야?`** 버튼을 답니다. 날짜·시간을 골라 확인하면
  `POST /api/someday/schedule`로 노션 페이지를 일정으로 바꾸고 캘린더에 넣은 뒤 목록에서 지웁니다.
  일요일 `00:00` KST가 지나면 자동으로 숨겨집니다(30초 주기 날짜 확인).
- **확인 필요(기존 질문)**: 예전에 피클이 Drive에 올린 `questions`도 같은 목록에 함께 나오고,
  지금처럼 선택지·날짜 선택기로 답할 수 있습니다(답은 Drive 상태 파일에 기록).
- **월간 달력**: `YYYY년 M월` + 이전/다음(`‹` `›`) + `오늘` 버튼. 앞뒤 달 날짜까지 채운
  일요일~토요일 그리드에 일정이 있는 날은 점(`●`, 최대 3개)으로 표시합니다.
  날짜를 누르면 달력 아래에 그날 일정(시간 또는 `종일` + 제목, 장소)이 펼쳐지고 기본 선택은 오늘입니다.
  마지막으로 불러온 달은 `localStorage`(`today-board-cal-cache`)에 저장돼 오프라인에서도 보입니다.
- **수집함 목록**: 예전 방식으로 Drive에 남아 있는 미처리 항목(있다면)을 최신순으로 보여 줍니다.
  새로 적은 글은 여기가 아니라 「확인 필요」 카드로 갑니다(중복 방지).
- **오늘 일정**: 체크는 캘린더 일정에만 있습니다(체크 상태는 드라이브에 동기화).

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면(디자인·레이아웃)·PIN 게이트 |
| `app.js` | 상태 저장(localStorage), 워커 API 호출, 3버튼 분류, 주간 점검, 병합, PIN 게이트 |
| `config.js` | 공개 설정 — `workerUrl` (서버 주소, 비밀 아님) |
| `manifest.webmanifest` | 홈 화면 설치용 PWA 매니페스트 |
| `sw.js` | 앱 껍데기 오프라인 캐시 `today-board-v11` (API 응답은 캐시하지 않음) |
| `tests/app.test.js` | 단위 테스트 — `node tests/app.test.js` (의존성 없음, 133개 검사) |
| `icon-192.png`, `icon-512.png` | 앱 아이콘 |

## 서버 API (Worker `today-board-auth`)

모든 `/api/*` 요청은 `X-App-Pin` 헤더가 필요합니다(불일치·누락 → 401).
CORS는 `https://wlgktlf156-max.github.io` 만 허용하고
`Access-Control-Allow-Headers: Content-Type, X-App-Pin`, `Access-Control-Expose-Headers: X-State-Empty` 를 보냅니다.

| 경로 | 하는 일 |
| --- | --- |
| `GET /health` | 상태 확인(비밀 없음) |
| `POST /api/verify` | PIN 확인 (200/401) |
| `POST /api/classify` | `{text, action: "schedule"\|"someday"\|"idea", date?, time?, partial?}` — 노션(+캘린더)에 만들기. 부분 실패는 207/502 + `{ok:false, error, partial:{notionPageId, calendarEventId}}` |
| `GET /api/someday` | 노션 「할 일」의 `명료화=언젠가 & 완료=false` → `[{id, title, url, createdAt}]` |
| `POST /api/someday/schedule` | `{pageId, title, date, time?, partial?}` — 노션 페이지를 일정으로 바꾸고 캘린더에 만들기 |
| `GET /api/cal?date=YYYY-MM-DD` | 그 날(KST)의 캘린더 일정 목록(예전 형식) |
| `GET /api/cal?from=YYYY-MM-DD&to=YYYY-MM-DD` | 기간(양끝 포함, KST) 일정 — 월간 달력용. 최대 92일 |
| `GET /api/state` | Drive 상태 파일 내용(JSON) |
| `PUT /api/state` | Drive 상태 파일 덮어쓰기(본문 = 상태 JSON) |

- `partial` 복구: `partial.notionPageId` 가 오면 노션 생성을 건너뛰고 캘린더만,
  `partial.calendarEventId` 가 오면 캘린더 생성을 건너뛰고 노션만 다시 시도합니다.
  `/api/someday/schedule` 은 `partial.notionUpdated`·`partial.calendarEventId`로 같은 방식입니다.
- 캘린더: `wlgktlf156@gmail.com` 기본 캘린더를 서비스 계정에 **'일정 변경'(쓰기)** 권한으로 공유.
- 드라이브: `TodayBoard` 폴더를 서비스 계정에 **편집자**로 공유. 다른 파일·폴더는 공유하지 않음.
- 노션: `SECOND BRAIN OS`의 「할 일」(`169cb084-65c8-81a9-832c-e15b46fe2ec4`)과
  「노트」(`169cb084-65c8-81d1-a8e3-d19058c77ea4`)만 통합에 공유.
- 서비스 계정: `today-board-bot@charged-genre-516702-e6.iam.gserviceaccount.com`
  (프로젝트 `My Project 92925` / `charged-genre-516702-e6`).

## localStorage 키

| 키 | 내용 |
| --- | --- |
| `today-board-pin` | 앱 PIN |
| `today-board-mode` | `cloud` |
| `today-board-state` | Drive 상태의 로컬 사본 |
| `today-board-sync-base` | 마지막으로 본 원격 id 목록(3방향 병합용) |
| `today-board-cal-cache` | 마지막으로 불러온 달의 일정 |
| `today-board-pending` | 아직 분류하지 않은 「확인 필요」 카드(오프라인 보관) |
| `today-board-week` | 토요일 주간 점검 목록 캐시 |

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

- `inbox`: 예전 방식으로 Drive에 담긴 것. `processedAt`이 `null`이면 아직 처리 전(화면에 보임).
- `done`: 처리된 것. 앱 화면에는 나오지 않습니다.
- `calDone`: 날짜별 캘린더 일정 체크.
- `questions`: 예전에 피클이 올린 **확인 필요** 질문. `answer`가 `null`이면 답변 대기.
- `deletedIds`: **삭제 딱지**(tombstone). 여기 id가 있으면 `inbox`·`done` 어디에도 되살아나지 않습니다.
- `updatedAt`: 파일 전체를 마지막으로 고친 시각.

## 병합 규칙 (앱 ↔ 에이전트)

앱은 저장하기 전에 **원격 파일을 먼저 읽고 합칩니다.**

- 마지막으로 본 원격 항목 목록(`base`)을 브라우저에 기억해 두고 3방향으로 비교합니다.
- `processedAt`이 채워진 항목은 화면에서 숨기고, 저장할 때 지우지 않습니다.
- `done`은 30일, 처리된 `inbox` 항목은 120일이 지나면 파일에서 정리합니다.
- `deletedIds`(삭제 딱지)에 있는 id는 병합 결과에서 항상 빠집니다.
- `questions`: 원격이 기준. `answeredAt`이 더 늦은 쪽이 이깁니다.
- 예전 형식(`todos[]` 또는 `days{...}`) 데이터는 읽을 때 `inbox`로 옮깁니다.
- **빈 원격 방어**: 원격 응답이 `{}` 이거나 데이터 키가 모두 없는 객체면 "원격 파일 없음"으로 보고,
  이 기기의 수집함을 지우지 않습니다.
- **변경 없으면 업로드 생략**: 병합 결과가 원격 내용과 같으면 `PUT` 을 하지 않습니다.

## 동작 메모

- 새로 적은 글은 Drive `inbox`에 쓰지 않고 **`today-board-pending`(localStorage)** 에만 두었다가,
  버튼을 누를 때 바로 노션·캘린더로 보냅니다. 분류 전 카드가 수집함 목록과 중복되지 않습니다.
- GitHub Pages는 HTML을 약 10분간 캐시할 수 있어, `config.js`·`app.js` 수정은 최대 10분 뒤 반영될 수 있습니다.
  `sw.js` 캐시는 `today-board-v11` 으로 올렸으니, 각 기기에서 앱을 한 번 새로 열면 새 버전을 받습니다.
