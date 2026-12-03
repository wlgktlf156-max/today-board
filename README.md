# 오늘 할 일 (today-board)

김동현 님의 개인용 「오늘 할 일」 PWA.
오늘의 **구글 캘린더 일정**과 **내가 적은 할 일**을 한 화면에서 보고 체크합니다.
아이폰·맥북 어디서 체크해도 Google Drive 앱 전용 폴더(`appDataFolder`)의
`today-board-state.json` 으로 자동 동기화됩니다.

- 라이브: https://wlgktlf156-max.github.io/today-board/
- 저장소: https://github.com/wlgktlf156-max/today-board

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면(디자인·레이아웃) |
| `app.js` | 상태 저장(localStorage), 캘린더 조회, 드라이브 동기화, 로그인 |
| `config.js` | 공개 설정 — `clientId` (2단계에서 채움) |
| `manifest.webmanifest` | 홈 화면 설치용 PWA 매니페스트 |
| `sw.js` | 앱 껍데기 오프라인 캐시 (API 응답은 캐시하지 않음) |
| `icon-192.png`, `icon-512.png` | 앱 아이콘 (apple-touch-icon 포함) |

## 1단계 (완료) — 코드·배포

- 저장소: public, `main` 브랜치, GitHub Pages(`main` / 루트)로 배포.
- `config.js`의 `clientId`가 비어 있으면 로그인 화면에
  **“2단계: Google OAuth 클라이언트 ID 설정 대기 중”** 안내와 함께 ID를 직접 붙여 넣어
  시험할 수 있는 입력창이 뜹니다. (입력한 값은 그 브라우저 localStorage에만 저장)
- 구글 연결 없이도 「오늘 내 할 일」은 이 기기에 저장되며 사용할 수 있습니다.

## 2단계 — Google Cloud OAuth 클라이언트 준비

1. https://console.cloud.google.com 에서 프로젝트를 만듭니다.
2. **API 및 서비스 → 라이브러리**에서 아래 두 API를 사용 설정합니다.
   - Google Calendar API
   - Google Drive API
3. **OAuth 동의 화면**을 구성합니다(외부, 테스트 사용자에 본인 계정 추가).
   - 스코프: `.../auth/calendar.readonly`, `.../auth/drive.appdata`
4. **사용자 인증 정보 → OAuth 클라이언트 ID 만들기 → 웹 애플리케이션**
   - 승인된 JavaScript 원본:
     - `https://wlgktlf156-max.github.io`
   - 승인된 리디렉션 URI (아이폰 홈 화면 앱에서 쓰는 대체 로그인 경로):
     - `https://wlgktlf156-max.github.io/today-board/`
5. 발급된 클라이언트 ID를 `config.js`의 `clientId`에 넣고 커밋·푸시합니다.

```js
window.TODAY_BOARD_CONFIG = {
  clientId: "000000000000-xxxxxxxxxxxxxxxx.apps.googleusercontent.com"
};
```

> 테스트 게시 상태에서는 등록한 테스트 사용자만 로그인할 수 있습니다.
> 계속 쓰려면 OAuth 동의 화면을 “프로덕션”으로 게시하세요(개인용은 검증 없이 게시 가능).

## 동작 메모

- 캘린더: `calendars/primary/events` (`singleEvents=true`, `orderBy=startTime`, 오늘 00:00~내일 00:00 KST)
- 저장: 변경 즉시 `localStorage` → 1.2초 뒤 드라이브로 푸시, 앱을 열 때 드라이브와 병합
- 병합: 항목(할 일·일정 체크)마다 갱신 시각이 최신인 쪽이 이깁니다. 삭제는 tombstone으로 전파됩니다.
- 접근 토큰은 메모리에만 두고, 만료되면 조용히 재발급합니다.
- 아이폰 홈 화면 앱(standalone)에서는 팝업 로그인이 막히는 경우가 있어, 실패하면 자동으로
  페이지 이동(redirect) 방식으로 다시 시도합니다. 그때 위의 리디렉션 URI가 필요합니다.
  (그래서 홈 화면 앱에서는 로그인 확인 화면이 한 번 더 나올 수 있습니다.)
- GitHub Pages는 HTML을 약 10분간 캐시할 수 있어, `config.js` 수정은 최대 10분 뒤 반영될 수 있습니다.
