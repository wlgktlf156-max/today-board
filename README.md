# 오늘 할 일 (today-board)

김동현 님의 개인용 「오늘 할 일」 PWA.
오늘의 **구글 캘린더 일정**과 **내가 적은 할 일**을 한 화면에서 보고 체크합니다.
아이폰·맥북 어디서 체크해도 Google Drive의 **`TodayBoard/today-board-state.json`** 파일로
자동 동기화됩니다. 이 파일은 일반 드라이브 파일이라, 피클(에이전트)이 `gog drive`로
같은 파일을 읽고 **말로 시킨 할 일을 대신 적을 수 있습니다.**

- 라이브: https://wlgktlf156-max.github.io/today-board/
- 저장소: https://github.com/wlgktlf156-max/today-board
- 클라이언트 ID: `config.js`에 설정됨 (OAuth 2.0 웹 애플리케이션)

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면(디자인·레이아웃) |
| `app.js` | 상태 저장(localStorage), 캘린더 조회, 드라이브 동기화, 로그인 |
| `config.js` | 공개 설정 — `clientId` |
| `manifest.webmanifest` | 홈 화면 설치용 PWA 매니페스트 |
| `sw.js` | 앱 껍데기 오프라인 캐시 (API 응답은 캐시하지 않음) |
| `icon-192.png`, `icon-512.png` | 앱 아이콘 (apple-touch-icon 포함) |

## 로그인 권한

| 스코프 | 쓰임 |
| --- | --- |
| `https://www.googleapis.com/auth/calendar.readonly` | 오늘 일정 읽기 |
| `https://www.googleapis.com/auth/drive` | `TodayBoard` 폴더의 상태 파일 읽기·쓰기 |

> `drive`는 드라이브 전체 접근 권한입니다. 앱 전용 숨김 폴더(`drive.appdata`)를 쓰면
> 에이전트(gog)가 같은 파일을 볼 수 없어서, 같은 파일을 공유하려고 일반 폴더 + `drive`
> 스코프를 씁니다. 처음 로그인할 때 Google이 「확인되지 않은 앱」 경고를 한 번 보여 줍니다
> (테스트 사용자 본인 계정으로 계속 진행하면 됩니다).

## 저장 형식 — `TodayBoard/today-board-state.json`

앱과 에이전트가 같은 파일을 고치므로, 아래 모양을 그대로 유지합니다.

```json
{
  "updatedAt": "2026-12-04T03:00:00.000Z",
  "todos": [
    {
      "id": "t-lx9f2a",
      "date": "2026-12-04",
      "text": "우유 사기",
      "done": false,
      "createdAt": "2026-12-04T02:00:00.000Z",
      "updatedAt": "2026-12-04T02:00:00.000Z"
    }
  ],
  "tombstones": { "t-old123": "2026-12-04T03:05:00.000Z" },
  "calDone": { "2026-12-04": { "<calendarEventId>": true } }
}
```

- `todos`: 할 일 목록. `date`가 그 할 일이 보이는 날짜(KST)입니다.
- `tombstones`: 지운 할 일의 id → 지운 시각. **배열에서 빼기만 하면 다른 기기의 사본이
  되살리므로**, 지울 때는 반드시 tombstone을 남깁니다.
- `calDone`: 날짜별로 체크한 캘린더 일정 id.
- `updatedAt`: 파일 전체를 마지막으로 고친 시각(ISO).
- 병합 규칙: 항목마다 `updatedAt`이 더 최신인 쪽이 이기고, tombstone이 항목보다 최신이면
  삭제가 이깁니다. 180일 지난 날짜와 45일 지난 tombstone은 앱이 정리합니다.

## 동작 메모

- 캘린더: `calendars/primary/events` (`singleEvents=true`, `orderBy=startTime`, 오늘 00:00~내일 00:00 KST)
- 저장: 변경 즉시 `localStorage` → 1.2초 뒤 **원격 파일을 먼저 읽어 병합한 다음** 업로드
  (다른 기기·에이전트가 적은 내용을 덮어쓰지 않음)
- 앱을 열 때·새로고침할 때도 같은 방식으로 병합합니다.
- 접근 토큰은 메모리에만 두고, 만료되면 조용히 재발급합니다.
- 아이폰 홈 화면 앱(standalone)에서는 팝업 로그인이 막히는 경우가 있어, 실패하면 자동으로
  페이지 이동(redirect) 방식으로 다시 시도합니다.
- GitHub Pages는 HTML을 약 10분간 캐시할 수 있어, `config.js` 수정은 최대 10분 뒤 반영될 수 있습니다.
