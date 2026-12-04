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

## 화면

- **위쪽 큰 입력창**: 항상 포커스. Enter로 바로 담기(줄바꿈은 Shift+Enter), 담은 뒤 입력창은 비워지고 포커스가 유지됩니다.
- **확인 필요**: 피클이 날짜·프로젝트가 애매한 항목을 질문으로 올리면 입력창과 수집함 사이에 카드로 나타납니다. 빠른 선택 버튼을 탭하거나 직접 입력해 저장하면 답변이 드라이브 파일에 기록되고, 피클이 읽어 노션·캘린더에 반영합니다. **답변 대기 질문이 1건 이상일 때만** 섹션이 보이고 0건이면 숨겨집니다.
- **수집함 목록**: 아직 처리 안 된 항목만 **최신순**. 담은 시각 표시, × 로 삭제. 완료 체크는 없습니다(수집 단계에는 완료가 없음).
- **오늘 일정**: 오른쪽(820px 미만에서는 아래)에 작게. 체크는 캘린더 일정에만 있습니다.

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면(디자인·레이아웃) |
| `app.js` | 상태 저장(localStorage), 캘린더 조회, 드라이브 동기화, 로그인 |
| `config.js` | 공개 설정 — `clientId`, `authWorkerUrl` |
| `manifest.webmanifest` | 홈 화면 설치용 PWA 매니페스트 |
| `sw.js` | 앱 껍데기 오프라인 캐시 (API 응답은 캐시하지 않음) |
| `icon-192.png`, `icon-512.png` | 앱 아이콘 |

## 로그인 권한

| 스코프 | 쓰임 |
| --- | --- |
| `https://www.googleapis.com/auth/calendar.readonly` | 오늘 일정 읽기 |
| `https://www.googleapis.com/auth/drive` | 위 상태 파일 읽기·쓰기 |

> `drive`는 드라이브 전체 접근 권한입니다. 앱 전용 숨김 폴더(`drive.appdata`)를 쓰면
> 에이전트(gog)가 같은 파일을 볼 수 없어서, 같은 파일을 공유하려고 일반 폴더 + `drive`
> 스코프를 씁니다. OAuth 동의 화면은 **테스트 중**이고 테스트 사용자에 본인 계정이 들어 있습니다.
> 처음 로그인할 때 Google이 「확인되지 않은 앱」 경고를 한 번 보여 줍니다.
>
> 승인된 JavaScript 원본: `https://wlgktlf156-max.github.io`
> 승인된 리디렉션 URI: `https://wlgktlf156-max.github.io/today-board` (끝 슬래시 없음 —
> 아이폰 홈 화면 앱에서 쓰는 대체 로그인 경로가 이 값으로 돌아옵니다)
> `https://today-board-auth.wlgktlf156.workers.dev/callback` (토큰 자동 갱신용 워커)

## 토큰 자동 갱신 (Cloudflare Worker `today-board-auth`)

아이폰 홈 화면 앱에서는 팝업 로그인이 막히고, 서드파티 쿠키 차단 때문에 GIS의 무음 재발급도
자주 실패합니다. 그래서 **refresh_token 을 서버(Cloudflare Worker)에 암호화해 두고 조용히
새 access_token 을 받아오는** 구조를 씁니다. 사용자는 **처음 한 번만** 로그인합니다.

- 워커: `https://today-board-auth.wlgktlf156.workers.dev`
  - `GET /login` → Google OAuth 동의 화면(`access_type=offline`, `prompt=consent`)
  - `GET /callback` → code 교환 후 refresh_token 을 AES-GCM 으로 암호화한 `session` 과 함께
    `https://wlgktlf156-max.github.io/today-board/#session=…&access_token=…&expires_in=…` 로 복귀
  - `POST /refresh` → `{ "session": "…" }` 를 받아 `{ access_token, expires_in }` 반환
    (갱신 실패·`invalid_grant` 는 401)
  - CORS는 `https://wlgktlf156-max.github.io` 만 허용
- 비밀 값(`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TOKEN_ENC_KEY`)은 Cloudflare Workers
  Secrets 에만 있고 **저장소에 없습니다**. `session` 은 서버만 풀 수 있는 불투명 문자열입니다.
- 앱은 `token`·`token_exp`·`session` 을 `localStorage` 에 두고, 토큰이 만료되면
  화면 전환 없이 `/refresh` 로 새 토큰을 받습니다. `/refresh` 가 401 이면 그때만 다시 로그인합니다.
- **알려진 한계(2026-12-04 확인)**: OAuth 동의 화면이 아직 **테스트 중**이라 Google 이 발급하는
  refresh_token 은 **7일 뒤 만료**됩니다(Google 공식 문서: Testing + External 앱). 그때는
  `invalid_grant` → 앱이 「다시 연결이 필요해요」로 바꾸고 재로그인을 요청합니다.
  이 7일 제한을 없애려면 동의 화면을 **게시(프로덕션)** 상태로 바꿔야 하고, 그러면 `drive`(제한 범위)
  검증 이슈와 「확인되지 않은 앱」 경고·사용자 100명 제한을 함께 검토해야 합니다.

## 저장 형식 — `TodayBoard/today-board-state.json`

앱과 에이전트가 같은 파일을 고치므로 아래 모양을 유지합니다.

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
  ]
}
```

- `inbox`: 담긴 것. `processedAt`이 `null`이면 아직 처리 전(화면에 보임).
- `done`: 피클이 처리한 것(`processedAt` 채워짐). 앱 화면에는 나오지 않습니다.
- `calDone`: 날짜별 캘린더 일정 체크. 일정 id마다 `done`·`updatedAt`을 둬서, 체크를 푸는 것도 다른 기기로 전파됩니다.
- `questions`: 피클이 올린 **확인 필요** 질문. `answer`가 `null`이면 답변 대기(앱에 카드로 보임), 문자열이면 답변이며 `answeredAt`에 답한 시각이 들어갑니다. 피클이 답을 읽어 반영한 뒤 원격에서 지웁니다.
- `updatedAt`: 파일 전체를 마지막으로 고친 시각.

## 병합 규칙 (앱 ↔ 에이전트)

앱은 저장하기 전에 **원격 파일을 먼저 읽고 합칩니다.**

- 마지막으로 본 원격 항목 목록(`base`)을 브라우저에 기억해 두고, 3방향으로 비교합니다.
  한쪽에서 지운 항목은 다른 쪽에서 되살아나지 않고, 다른 기기·피클이 새로 담은 항목은 유지됩니다.
- `processedAt`이 채워진 항목은 화면에서 숨기고, 앱이 저장할 때 `processedAt`을 지우지 않습니다.
- `done`은 30일, 처리된 `inbox` 항목은 120일이 지나면 파일에서 정리합니다.
- `questions`: 원격이 기준입니다. 이 기기에서 답한 질문은 `answeredAt`이 더 늦은 쪽이 이겨 원격에 올라가고, 피클이 원격에서 지운 질문은 이 기기에 남아 있어도 되살리지 않습니다.
- 예전 형식(`todos[]` 또는 `days{...}`) 데이터가 남아 있으면 읽을 때 `inbox`로 옮깁니다.

## 동작 메모

- 캘린더: `calendars/primary/events` (`singleEvents=true`, `orderBy=startTime`, 오늘 00:00~내일 00:00 KST)
- 저장: 입력 즉시 `localStorage` → 1초 뒤 원격 병합 후 업로드
- 접근 토큰은 `localStorage` 에 두고, 만료되면 워커 `/refresh` 로 조용히 재발급합니다
  (`authWorkerUrl` 이 비어 있으면 예전처럼 메모리에만 두고 GIS로 재발급).
- 아이폰 홈 화면 앱(standalone)에서 팝업 로그인이 막히면 자동으로 페이지 이동(redirect) 방식으로 다시 시도합니다.
- `authWorkerUrl` 이 설정된 동안에는 「Google로 로그인」이 워커 `/login` 으로 이동합니다.
- GitHub Pages는 HTML을 약 10분간 캐시할 수 있어, `config.js`·`app.js` 수정은 최대 10분 뒤 반영될 수 있습니다.
- 「확인 필요(`questions`)」는 이 기능이 들어간 `app.js` 에서만 유지됩니다. 예전 코드가 캐시된
  기기(아이폰 홈 화면 앱 등)가 먼저 동기화하면 `questions` 가 비워질 수 있으니, 기능을 배포한 뒤에는
  각 기기에서 앱을 한 번씩 새로 열어(당장 반영되지 않으면 10분 뒤 다시) 새 버전을 받게 해 주세요.
