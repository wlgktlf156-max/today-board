/* 오늘 할 일 — 공개 설정 파일
 *
 * Google Cloud에서 만든 "웹 애플리케이션" OAuth 클라이언트 ID.
 * 클라이언트 ID는 비밀 값이 아니며 웹 앱에서는 공개되는 값입니다.
 * (보안 비밀번호는 이 앱에 필요 없고, 저장하지 않습니다.)
 *
 * 승인된 JavaScript 원본: https://wlgktlf156-max.github.io
 * 승인된 리디렉션 URI:   https://wlgktlf156-max.github.io/today-board
 *                        https://today-board-auth.wlgktlf156.workers.dev/callback
 *
 * 요청 권한
 *   - https://www.googleapis.com/auth/calendar.readonly  (오늘 일정 읽기)
 *   - https://www.googleapis.com/auth/drive              (TodayBoard 폴더의 상태 파일)
 *
 * authWorkerUrl: 토큰 갱신 서버(Cloudflare Worker).
 *   한 번 로그인하면 refresh_token 을 암호화해 보관했다가, 앱이 만료된
 *   access_token 을 조용히 새로 받아옵니다. 비어 있으면 예전처럼
 *   Google Identity Services 팝업/리디렉션 방식만 씁니다.
 */
window.TODAY_BOARD_CONFIG = {
  clientId: "796180391972-18hf73obfl9ii8d0o0poo18saa0c4vca.apps.googleusercontent.com",
  authWorkerUrl: "https://today-board-auth.wlgktlf156.workers.dev"
};
