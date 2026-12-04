/* 수집함 — 공개 설정 파일
 *
 * workerUrl: 데이터 서버(Cloudflare Worker `today-board-auth`).
 *   앱은 구글 로그인을 하지 않습니다. 앱 PIN 하나를 이 서버에 보내고,
 *   서버가 서비스 계정으로 구글 캘린더·드라이브에 접근해 필요한 것만 돌려줍니다.
 *   PIN은 앱 화면에서 한 번 넣으면 이 기기에만 저장됩니다.
 */
window.TODAY_BOARD_CONFIG = {
  workerUrl: "https://today-board-auth.wlgktlf156.workers.dev"
};
