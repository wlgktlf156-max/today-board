/* 오늘 할 일 — service worker
 * 앱 껍데기(HTML/CSS/JS/아이콘)를 캐시해 홈 화면 앱처럼 오프라인에서도 열리게 합니다.
 * 서버(Worker) API 응답은 캐시하지 않습니다(항상 네트워크).
 * 코드 파일은 네트워크 우선이라, 배포한 수정이 다음 실행에 바로 반영됩니다.
 */

const CACHE = "today-board-v11";
const SHELL = [
  "./",
  "./index.html",
  "./app.js",
  "./config.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png"
];

const scopeUrl = (p) => new URL(p, self.registration.scope).toString();
const CODE = ["", "index.html", "app.js", "config.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL.map(scopeUrl)))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function isCode(req) {
  const path = new URL(req.url).pathname;
  return CODE.some((f) => path === scopeUrl(f).replace(self.location.origin, ""));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  // Google API / 로그인: 항상 네트워크
  if (!sameOrigin) return;

  // 페이지 이동과 코드 파일: 네트워크 우선, 실패하면 캐시
  if (req.mode === "navigate" || isCode(req)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() =>
          caches.match(req).then((hit) => hit || caches.match(scopeUrl("./index.html")))
        )
    );
    return;
  }

  // 아이콘·매니페스트: 캐시 우선, 뒤에서 갱신
  event.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
