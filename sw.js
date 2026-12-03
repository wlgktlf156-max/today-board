/* 오늘 할 일 — service worker
 * 앱 껍데기(HTML/CSS/JS/아이콘)를 캐시해 홈 화면 앱처럼 오프라인에서도 열리게 합니다.
 * Google API 응답은 캐시하지 않습니다(항상 네트워크).
 */

const CACHE = "today-board-v1";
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

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  // Google API / 로그인: 항상 네트워크
  if (!sameOrigin) return;

  // 페이지 이동: 네트워크 우선, 실패하면 캐시된 index.html
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(scopeUrl("./index.html"), copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(scopeUrl("./index.html")).then((r) => r || caches.match(scopeUrl("./"))))
    );
    return;
  }

  // 정적 파일: 캐시 우선, 없으면 네트워크 후 캐시
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
