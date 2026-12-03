(function () {
  "use strict";

  /* ============================================================
     config / constants
     ============================================================ */

  var CFG = window.TODAY_BOARD_CONFIG || {};
  var SCOPE_CAL = "https://www.googleapis.com/auth/calendar.readonly";
  var SCOPE_DRIVE = "https://www.googleapis.com/auth/drive.appdata";
  var SCOPES = SCOPE_CAL + " " + SCOPE_DRIVE;
  var TZ = "Asia/Seoul";
  var DRIVE_FILE = "today-board-state.json";
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];

  var LS_STATE = "today-board-state";
  var LS_CLIENT = "today-board-client-id";
  var LS_MODE = "today-board-mode";
  var LS_GRANTED = "today-board-granted";

  /* ============================================================
     small utils
     ============================================================ */

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  var lastStamp = 0;
  function stamp() {
    var t = Date.now();
    if (t <= lastStamp) t = lastStamp + 1;
    lastStamp = t;
    return t;
  }

  function kstToday() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }

  function shiftDate(iso, days) {
    var p = String(iso).split("-");
    if (p.length !== 3) return iso;
    var t = Date.UTC(+p[0], +p[1] - 1, +p[2]) + days * 86400000;
    return new Date(t).toISOString().slice(0, 10);
  }

  function dateLabel(iso) {
    var p = String(iso).split("-");
    if (p.length !== 3) return "오늘";
    var y = +p[0], m = +p[1], d = +p[2];
    var wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return m + "월 " + d + "일 " + WEEK[wd] + "요일";
  }

  function hm(dt) {
    if (!dt) return "";
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(dt);
    if (!m) return "";
    var fallback = m[4] + ":" + m[5];
    if (dt.slice(-6) === "+09:00") return fallback;
    var d = new Date(dt);
    if (isNaN(d.getTime())) return fallback;
    try {
      return d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ });
    } catch (e) { return fallback; }
  }

  function timeLabel(ev) {
    if (ev.all_day) return "종일";
    var a = hm(ev.start), b = hm(ev.end);
    if (!a) return "";
    return b && b !== a ? a + " – " + b : a;
  }

  function ago(ts) {
    if (!ts) return "아직";
    var s = Math.round((Date.now() - ts) / 1000);
    if (s < 45) return "방금";
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + "분 전";
    if (s < 86400) return Math.round(s / 3600) + "시간 전";
    return Math.round(s / 86400) + "일 전";
  }

  function toast(msg) {
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 1900);
  }

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  /* ============================================================
     state (localStorage mirror of the Drive file)
     ------------------------------------------------------------------
     { v:1, updatedAt: <ms>,
       days: { "YYYY-MM-DD": {
         own: { id: {t:"text", d:0|1, o:<created ms>, u:<updated ms>, del?:1} },
         cal: { eventId: {d:0|1, u:<updated ms>} } } } }
     ============================================================ */

  var db = { v: 1, updatedAt: 0, days: {} };
  var today = kstToday();

  function emptyDay() { return { own: {}, cal: {} }; }

  var _missingDay = emptyDay();

  function dayOf(date, create) {
    var d = db.days[date];
    if (!d && create) { d = db.days[date] = emptyDay(); }
    return d || _missingDay;
  }

  function normalizeDb(raw) {
    var out = { v: 1, updatedAt: 0, days: {} };
    if (!raw || typeof raw !== "object") return out;
    out.updatedAt = +raw.updatedAt || 0;
    var days = (raw.days && typeof raw.days === "object") ? raw.days : {};
    Object.keys(days).forEach(function (k) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
      var src = days[k] || {};
      var own = {}, cal = {};
      var so = (src.own && typeof src.own === "object") ? src.own : {};
      Object.keys(so).forEach(function (id) {
        var it = so[id];
        if (!it || typeof it !== "object") return;
        var rec = {
          t: String(it.t == null ? "" : it.t),
          d: it.d ? 1 : 0,
          o: +it.o || 0,
          u: +it.u || 0
        };
        if (it.del) rec.del = 1;
        own[id] = rec;
      });
      var sc = (src.cal && typeof src.cal === "object") ? src.cal : {};
      Object.keys(sc).forEach(function (id) {
        var it = sc[id];
        if (it === 1 || it === 0) { cal[id] = { d: +it, u: 0 }; return; }
        if (!it || typeof it !== "object") return;
        cal[id] = { d: it.d ? 1 : 0, u: +it.u || 0 };
      });
      out.days[k] = { own: own, cal: cal };
    });
    return out;
  }

  function loadDb() {
    var raw = null;
    try { raw = JSON.parse(lsGet(LS_STATE) || "null"); } catch (e) { raw = null; }
    db = normalizeDb(raw);
  }

  function saveDb() {
    db.updatedAt = stamp();
    try { localStorage.setItem(LS_STATE, JSON.stringify(db)); } catch (e) {}
  }

  function mergeMap(A, B) {
    var out = {}, k, cur, inc, cu, iu;
    A = A || {}; B = B || {};
    Object.keys(A).forEach(function (x) { out[x] = A[x]; });
    Object.keys(B).forEach(function (x) {
      cur = out[x]; inc = B[x];
      cu = (cur && cur.u) || 0;
      iu = (inc && inc.u) || 0;
      if (!cur || iu > cu) { out[x] = inc; return; }
      if (iu === cu && cur && inc && cur.del && !inc.del) out[x] = inc;
    });
    return out;
  }

  /* merge two states item by item; newest write wins per item */
  function mergeDb(a, b) {
    a = normalizeDb(a); b = normalizeDb(b);
    var out = { v: 1, updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0), days: {} };
    var keys = {};
    Object.keys(a.days).forEach(function (k) { keys[k] = 1; });
    Object.keys(b.days).forEach(function (k) { keys[k] = 1; });
    var cutoff = shiftDate(kstToday(), -180);
    Object.keys(keys).forEach(function (k) {
      if (k < cutoff) return;                       /* keep the file small */
      var A = a.days[k] || {}, B = b.days[k] || {};
      var day = { own: mergeMap(A.own, B.own), cal: mergeMap(A.cal, B.cal) };
      var tcut = stamp() - 45 * 86400000;
      Object.keys(day.own).forEach(function (id) {
        var it = day.own[id];
        if (it.del && !(it.u > tcut)) delete day.own[id];  /* drop old tombstones */
      });
      out.days[k] = day;
    });
    return out;
  }

  /* ---- own todos ---- */

  function ownItems(date) {
    var d = dayOf(date, false), out = [];
    Object.keys(d.own).forEach(function (id) {
      var it = d.own[id];
      if (!it || !it.t || it.del) return;
      out.push({ id: id, t: it.t, d: it.d, o: it.o });
    });
    out.sort(function (a, b) { return (a.o - b.o) || a.id.localeCompare(b.id); });
    return out;
  }

  function addOwn(text) {
    var id = stamp().toString(36) + Math.random().toString(36).slice(2, 6);
    var d = dayOf(today, true);
    var s = stamp();
    d.own[id] = { t: text, d: 0, o: s, u: s };
    saveDb();
    return id;
  }

  function toggleOwn(id, on) {
    var d = dayOf(today, true);
    var it = d.own[id];
    if (!it) return;
    it.d = on ? 1 : 0;
    it.u = stamp();
    saveDb();
  }

  function delOwn(id) {
    var d = dayOf(today, true);
    var it = d.own[id];
    if (!it) return;
    it.del = 1;
    it.u = stamp();
    saveDb();
  }

  /* ---- calendar done ticks ---- */

  function calDone(id) {
    var c = dayOf(today, false).cal[id];
    return !!(c && c.d);
  }

  function setCalDone(id, on) {
    var d = dayOf(today, true);
    d.cal[id] = { d: on ? 1 : 0, u: stamp() };
    saveDb();
  }

  /* ============================================================
     calendar state
     ============================================================ */

  var cal = { events: [], loaded: false, loading: false, error: null, fetchedAt: 0, date: "" };

  /* ============================================================
     Google auth (GIS token client)
     ============================================================ */

  var clientId = String(lsGet(LS_CLIENT) || CFG.clientId || "").trim();
  var mode = String(lsGet(LS_MODE) || "");         /* "" | "local" | "google" */
  var token = null;
  var tokenExp = 0;
  var tokenClient = null;
  var gisPromise = null;

  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (gisPromise) return gisPromise;
    gisPromise = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.defer = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { gisPromise = null; reject(new Error("script_load_failed")); };
      document.head.appendChild(s);
    });
    return gisPromise;
  }

  function isStandalone() {
    try {
      if (window.navigator.standalone === true) return true;
      return !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
    } catch (e) { return false; }
  }

  function redirectUri() {
    return location.origin + location.pathname.replace(/index\.html$/, "");
  }

  /* token client. opts.redirect = true uses the full-page redirect flow,
     which iOS needs when the app runs from the home screen (popups are lost). */
  function requestToken(opts) {
    opts = opts || {};
    return loadGis().then(function () {
      return new Promise(function (resolve, reject) {
        if (!clientId) { reject(new Error("no_client_id")); return; }
        tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: SCOPES,
          ux_mode: opts.redirect ? "redirect" : "popup",
          redirect_uri: opts.redirect ? redirectUri() : undefined,
          callback: function (resp) {
            if (resp && resp.access_token) {
              token = resp.access_token;
              tokenExp = Date.now() + (Math.max(60, +resp.expires_in || 3600) - 60) * 1000;
              tokenClient = null;
              var ok = true;
              try {
                if (resp.scope) ok = resp.scope.indexOf(SCOPE_CAL) !== -1 && resp.scope.indexOf(SCOPE_DRIVE) !== -1;
              } catch (e) {}
              resolve({ resp: resp, allScopes: ok });
            } else {
              reject(new Error((resp && resp.error) || "no_token"));
            }
          },
          error_callback: function (err) {
            tokenClient = null;
            reject(new Error((err && (err.type || err.message)) || "auth_error"));
          }
        });
        tokenClient.requestAccessToken({ prompt: opts.redirect ? "consent" : "" });
      });
    });
  }

  /* the redirect flow comes back to this page with the token in the URL fragment */
  function readRedirectToken() {
    var h = String(location.hash || "");
    if (h.indexOf("access_token=") === -1) return false;
    var params = {};
    h.replace(/^#/, "").split("&").forEach(function (kv) {
      var i = kv.indexOf("=");
      if (i > 0) params[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
    });
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    if (!params.access_token) return false;
    token = params.access_token;
    tokenExp = Date.now() + (Math.max(60, +params.expires_in || 3600) - 60) * 1000;
    return true;
  }

  function ensureToken() {
    if (token && Date.now() < tokenExp) return Promise.resolve(token);
    return requestToken().then(function () { return token; });
  }

  /* fetch wrapper: adds the bearer token, retries once after a silent re-auth */
  function api(url, opts) {
    opts = opts || {};
    var retried = !!opts._retried;
    return ensureToken().then(function (tk) {
      var headers = {};
      Object.keys(opts.headers || {}).forEach(function (k) { headers[k] = opts.headers[k]; });
      headers.Authorization = "Bearer " + tk;
      return fetch(url, {
        method: opts.method || "GET",
        headers: headers,
        body: opts.body,
        cache: "no-store"
      });
    }).then(function (r) {
      if (r.status === 401 && !retried) {
        token = null; tokenExp = 0;
        opts._retried = true;
        return api(url, opts);
      }
      if (!r.ok) {
        return r.text().then(function (t) {
          var e = new Error("http_" + r.status);
          e.status = r.status;
          e.body = t;
          throw e;
        });
      }
      return r;
    });
  }

  /* ============================================================
     Google Calendar (today's events)
     ============================================================ */

  function fetchCalendar() {
    var date = today;
    var url = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
      + "?singleEvents=true&orderBy=startTime"
      + "&timeZone=" + encodeURIComponent(TZ)
      + "&timeMin=" + encodeURIComponent(date + "T00:00:00+09:00")
      + "&timeMax=" + encodeURIComponent(shiftDate(date, 1) + "T00:00:00+09:00")
      + "&maxResults=100"
      + "&fields=" + encodeURIComponent("items(id,summary,description,location,status,start,end)");
    cal.loading = true;
    cal.error = null;
    renderEvents();
    return api(url).then(function (r) { return r.json(); }).then(function (j) {
      var items = (j && j.items) || [];
      cal.events = items.filter(function (e) {
        return e && e.status !== "cancelled";
      }).map(function (e) {
        var allDay = !!(e.start && e.start.date);
        return {
          id: String(e.id || ""),
          summary: e.summary || "(제목 없음)",
          location: e.location || "",
          description: e.description || "",
          all_day: allDay,
          start: allDay ? String(e.start.date || "") : String((e.start && e.start.dateTime) || ""),
          end: allDay ? String((e.end && e.end.date) || "") : String((e.end && e.end.dateTime) || "")
        };
      });
      cal.loaded = true;
      cal.loading = false;
      cal.error = null;
      cal.fetchedAt = Date.now();
      cal.date = date;
      renderEvents();
      renderProgress();
    }).catch(function (err) {
      cal.loading = false;
      cal.loaded = true;
      cal.error = err;
      renderEvents();
    });
  }

  /* ============================================================
     Google Drive (appDataFolder sync)
     ============================================================ */

  var driveFileId = null;

  function driveEnsureFile() {
    if (driveFileId) return Promise.resolve(driveFileId);
    var q = encodeURIComponent("name = '" + DRIVE_FILE + "' and trashed = false");
    var url = "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder"
      + "&fields=" + encodeURIComponent("files(id,name,modifiedTime)")
      + "&q=" + q;
    return api(url).then(function (r) { return r.json(); }).then(function (j) {
      var f = (j && j.files && j.files[0]) || null;
      if (f && f.id) { driveFileId = f.id; return driveFileId; }
      return driveCreateFile();
    });
  }

  function driveCreateFile() {
    var boundary = "tb" + Date.now().toString(36);
    var meta = JSON.stringify({ name: DRIVE_FILE, parents: ["appDataFolder"], mimeType: "application/json" });
    var payload = "--" + boundary + "\r\n"
      + "Content-Type: application/json; charset=UTF-8\r\n\r\n"
      + meta + "\r\n--" + boundary + "\r\n"
      + "Content-Type: application/json; charset=UTF-8\r\n\r\n"
      + JSON.stringify(db) + "\r\n--" + boundary + "--";
    var url = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id";
    return api(url, {
      method: "POST",
      headers: { "Content-Type": "multipart/related; boundary=" + boundary },
      body: payload
    }).then(function (r) { return r.json(); }).then(function (j) {
      driveFileId = j && j.id;
      return driveFileId;
    });
  }

  function driveRead() {
    return driveEnsureFile().then(function (id) {
      return api("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "?alt=media")
        .then(function (r) { return r.text(); });
    }).then(function (txt) {
      try { return JSON.parse(txt); } catch (e) { return null; }
    }).catch(function (err) {
      if (err && err.status === 404) { driveFileId = null; return null; }
      throw err;
    });
  }

  function driveWrite() {
    return driveEnsureFile().then(function (id) {
      var url = "https://www.googleapis.com/upload/drive/v3/files/" + encodeURIComponent(id)
        + "?uploadType=media&fields=id,modifiedTime";
      return api(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json; charset=UTF-8" },
        body: JSON.stringify(db)
      }).then(function () { return true; });
    });
  }

  /* ============================================================
     sync orchestration
     ============================================================ */

  var sync = { state: "local", msg: "", lastAt: 0 };
  var pullPromise = null;
  var pushTimer = null;
  var pushing = false;

  function setSync(state, msg) {
    sync.state = state;
    sync.msg = msg || "";
    renderChrome();
  }

  function syncFailureState(err) {
    if (!err) return "error";
    if (err.message === "no_client_id" || err.message === "script_load_failed") return "noauth";
    if (err.status === 403 || err.status === 401) return "noauth";
    if (err.status === 404) return "error";
    return "error";
  }

  function fullSync() {
    if (mode !== "google") return Promise.resolve();
    if (pullPromise) return pullPromise;
    setSync("syncing");
    pullPromise = driveRead().then(function (remote) {
      if (remote) {
        db = mergeDb(db, remote);
      }
      saveDb();
      return driveWrite();
    }).then(function () {
      sync.lastAt = Date.now();
      setSync("idle");
      renderAll();
    }).catch(function (err) {
      console.warn("[today-board] sync failed", err);
      setSync(syncFailureState(err), err && err.body);
    }).then(function () {
      pullPromise = null;
    });
    return pullPromise;
  }

  function schedulePush() {
    if (mode !== "google" || !token) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      if (pushing) return;
      pushing = true;
      setSync("syncing");
      driveWrite().then(function () {
        sync.lastAt = Date.now();
        setSync("idle");
      }).catch(function (err) {
        setSync(syncFailureState(err));
      }).then(function () { pushing = false; });
    }, 1200);
  }

  /* ============================================================
     rendering
     ============================================================ */

  function renderAll() {
    $("dateLabel").textContent = dateLabel(today);
    renderEvents();
    renderOwn();
    renderProgress();
    renderChrome();
  }

  function renderProgress() {
    var own = ownItems(today);
    var total = cal.events.length + own.length, done = 0, i;
    for (i = 0; i < cal.events.length; i++) if (calDone(cal.events[i].id)) done++;
    for (i = 0; i < own.length; i++) if (own[i].d) done++;
    $("progBar").style.width = (total ? Math.round(done / total * 100) : 0) + "%";
    $("progText").textContent = total
      ? "완료 " + done + " / 전체 " + total
      : "아직 등록된 항목이 없어요";
  }

  function renderChrome() {
    var connected = mode === "google";
    $("connectBtn").hidden = connected;
    $("refreshBtn").hidden = !connected;

    var pill = $("syncPill"), txt = $("syncText");
    pill.className = "sync-pill";
    if (!connected) {
      txt.textContent = mode === "local" ? "이 기기에 저장 · 구글 연결" : "설정 필요";
      return;
    }
    if (sync.state === "syncing") {
      pill.classList.add("busy"); txt.textContent = "동기화 중…"; return;
    }
    if (sync.state === "idle") {
      pill.classList.add("on"); txt.textContent = "동기화됨 · " + ago(sync.lastAt); return;
    }
    if (sync.state === "noauth") {
      pill.classList.add("warn"); txt.textContent = "다시 연결이 필요해요"; return;
    }
    if (sync.state === "error") {
      pill.classList.add("warn"); txt.textContent = "동기화 오류 · 다시 시도"; return;
    }
    txt.textContent = "동기화 준비";
  }

  function renderEvents() {
    var box = $("eventList");
    var list = cal.events.slice().sort(function (a, b) {
      var x = a.all_day ? 0 : 1, y = b.all_day ? 0 : 1;
      if (x !== y) return x - y;
      return String(a.start || "").localeCompare(String(b.start || ""));
    });
    $("calCount").textContent = list.length;

    if (mode !== "google") {
      box.innerHTML = '<p class="empty">구글 캘린더를 연결하면 오늘 일정이 여기에 보여요.'
        + '<br><span class="inline"><button class="mini" type="button" data-act="connect">구글 연결</button></span></p>';
      return;
    }
    if (!token) {
      box.innerHTML = '<p class="empty">연결이 만료됐어요. 다시 연결하면 일정을 불러옵니다.'
        + '<br><span class="inline"><button class="mini" type="button" data-act="reconnect">다시 연결</button></span></p>';
      return;
    }
    if (cal.loading) {
      box.innerHTML = '<p class="empty">오늘 일정을 불러오는 중…</p>';
      return;
    }
    if (cal.error) {
      var msg = (cal.error.status === 403)
        ? "캘린더 접근이 허용되지 않았어요. 다시 연결해 주세요."
        : "일정을 불러오지 못했어요.";
      box.innerHTML = '<p class="empty">' + esc(msg)
        + '<br><span class="inline"><button class="mini" type="button" data-act="reconnect">다시 연결</button></span></p>';
      return;
    }
    if (!list.length) {
      box.innerHTML = '<p class="empty">오늘은 캘린더에 등록된 일정이 없어요</p>';
      return;
    }

    var html = "", i, ev, done, meta;
    for (i = 0; i < list.length; i++) {
      ev = list[i];
      done = calDone(ev.id);
      meta = '<span class="t">' + esc(timeLabel(ev)) + '</span>';
      if (ev.location) meta += '<span>' + esc(ev.location) + '</span>';
      html += '<div class="row' + (done ? " done" : "") + '">'
        + '<input class="chk" type="checkbox" data-cal="' + esc(ev.id) + '"'
        + (done ? " checked" : "") + ' aria-label="' + esc(ev.summary) + '">'
        + '<div class="body"><div class="title">' + esc(ev.summary) + '</div>'
        + '<div class="meta">' + meta + '</div>'
        + (ev.description ? '<div class="desc">' + esc(ev.description) + '</div>' : "")
        + '</div></div>';
    }
    box.innerHTML = html;
  }

  function renderOwn() {
    var box = $("ownList");
    var items = ownItems(today);
    $("ownCount").textContent = items.length;
    if (!items.length) {
      box.innerHTML = '<p class="empty">오늘 할 일을 적어 넣으면 여기에 쌓여요</p>';
      return;
    }
    var html = "";
    items.forEach(function (it) {
      html += '<div class="row' + (it.d ? " done" : "") + '">'
        + '<input class="chk" type="checkbox" data-own="' + esc(it.id) + '"'
        + (it.d ? " checked" : "") + ' aria-label="' + esc(it.t) + '">'
        + '<div class="body"><div class="title">' + esc(it.t) + '</div></div>'
        + '<button class="del" type="button" data-del="' + esc(it.id) + '" aria-label="삭제">×</button>'
        + '</div>';
    });
    box.innerHTML = html;
  }

  function fade(el) {
    if (!el) return;
    el.classList.remove("fade");
    void el.offsetWidth;
    el.classList.add("fade");
  }

  /* ============================================================
     gate (setup / sign-in)
     ============================================================ */

  function gateMessage() {
    if (!clientId) {
      $("gateMsg").innerHTML = "<b>2단계: Google OAuth 클라이언트 ID 설정 대기 중</b><br>"
        + "앱은 이미 인터넷에 올라가 있어요. Google Cloud에서 OAuth 클라이언트 ID를 만들면 아래에 붙여 넣어 바로 연결할 수 있습니다. "
        + "그전에도 「오늘 내 할 일」은 이 기기에 저장되며 그대로 쓸 수 있어요.";
      $("gateFine").textContent = "클라이언트 ID는 비밀 값이 아니며 이 페이지 소스에 그대로 들어갑니다. 승인된 JavaScript 원본에는 이 사이트의 주소(origin)를 등록해야 합니다.";
      $("signInBtn").hidden = true;
      $("gateClient").hidden = false;
      $("switchClientBtn").hidden = true;
      $("localBtn").textContent = "구글 연결 없이 로컬로 먼저 쓰기";
      return;
    }
    $("gateMsg").innerHTML = "Google 계정으로 연결하면 <b>오늘 캘린더 일정</b>을 불러오고, "
      + "할 일과 체크 상태를 드라이브의 앱 전용 폴더에 저장해 <b>아이폰과 맥북에서 같은 목록</b>을 봅니다.";
    $("gateFine").textContent = "요청 권한은 캘린더 읽기와 이 앱 전용 드라이브 폴더(drive.appdata) 두 가지입니다. 메일·파일 목록 등 다른 데이터는 읽지 않습니다.";
    $("signInBtn").hidden = false;
    $("gateClient").hidden = true;
    $("switchClientBtn").hidden = false;
    $("localBtn").textContent = mode === "local" ? "그냥 로컬로 계속 쓰기" : "구글 연결 없이 로컬로 먼저 쓰기";
    if (mode === "google" && token) $("signInBtn").textContent = "Google 계정 다시 연결";
  }

  function openGate() {
    $("gateErr").classList.remove("show");
    $("clientInput").value = clientId || "";
    gateMessage();
    $("gate").hidden = false;
  }

  function closeGate() {
    $("gate").hidden = true;
  }

  function gateError(msg) {
    var el = $("gateErr");
    el.textContent = msg;
    el.classList.add("show");
  }

  /* after a successful connect */
  function onConnected(allScopes) {
    mode = "google";
    lsSet(LS_MODE, "google");
    lsSet(LS_GRANTED, "1");
    closeGate();
    renderChrome();
    resetCal();
    if (!allScopes) {
      toast("권한 일부가 허용되지 않았어요. 다시 연결해 주세요.");
    }
    refreshAll(true);
  }

  function resetCal() {
    cal.loaded = false;
    cal.error = null;
    cal.events = [];
  }

  function refreshAll(force) {
    if (mode !== "google") { openGate(); return Promise.resolve(); }
    if (force) { cal.loaded = false; cal.error = null; }
    var p = fetchCalendar();
    var q = fullSync();
    return Promise.all([p, q]);
  }

  /* ============================================================
     wiring
     ============================================================ */

  $("eventList").addEventListener("change", function (e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var id = t.getAttribute("data-cal");
    if (!id) return;
    setCalDone(id, !!t.checked);
    var row = t.parentNode;
    if (row && row.classList) row.classList.toggle("done", !!t.checked);
    renderProgress();
    schedulePush();
  });

  $("eventList").addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("button[data-act]") : null;
    if (!b) return;
    var act = b.getAttribute("data-act");
    if (act === "connect") { openGate(); return; }
    if (act === "reconnect") {
      token = null; tokenExp = 0;
      requestToken().then(function (r) { onConnected(r.allScopes); })
        .catch(function () { openGate(); });
    }
  });

  $("ownList").addEventListener("change", function (e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var id = t.getAttribute("data-own");
    if (!id) return;
    toggleOwn(id, !!t.checked);
    var row = t.parentNode;
    if (row && row.classList) row.classList.toggle("done", !!t.checked);
    renderProgress();
    schedulePush();
  });

  $("ownList").addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("button[data-del]") : null;
    if (!b) return;
    var id = b.getAttribute("data-del");
    if (!id) return;
    delOwn(id);
    renderOwn();
    renderProgress();
    fade($("ownList"));
    schedulePush();
  });

  $("addForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var input = $("addInput");
    var v = (input.value || "").trim();
    if (!v) return;
    addOwn(v);
    input.value = "";
    renderOwn();
    renderProgress();
    fade($("ownList"));
    schedulePush();
    try { input.focus(); } catch (err) {}
  });

  $("refreshBtn").addEventListener("click", function () {
    var btn = $("refreshBtn");
    btn.classList.add("spin");
    refreshAll(true).then(function () {
      btn.classList.remove("spin");
      btn.classList.add("ok");
      setTimeout(function () { btn.classList.remove("ok"); }, 1400);
    }, function () {
      btn.classList.remove("spin");
    });
  });

  $("connectBtn").addEventListener("click", openGate);
  $("syncPill").addEventListener("click", function () {
    if (mode !== "google" || sync.state === "noauth") { openGate(); return; }
    refreshAll(false);
  });

  $("signInBtn").addEventListener("click", function () {
    var btn = $("signInBtn");
    btn.disabled = true;
    requestToken().then(function (r) {
      btn.disabled = false;
      onConnected(r.allScopes);
    }).catch(function (err) {
      btn.disabled = false;
      if (isStandalone()) { requestToken({ redirect: true }).catch(function (e) { gateError(tokenErrorText(e)); }); return; }
      gateError(tokenErrorText(err));
    });
  });

  $("useClientBtn").addEventListener("click", function () {
    var v = ($("clientInput").value || "").trim();
    if (!v) { gateError("클라이언트 ID를 붙여 넣어 주세요."); return; }
    if (v.indexOf(".apps.googleusercontent.com") === -1) {
      gateError("클라이언트 ID 형식이 아니에요. …apps.googleusercontent.com 으로 끝나는 값을 넣어 주세요.");
      return;
    }
    clientId = v;
    lsSet(LS_CLIENT, v);
    $("gateErr").classList.remove("show");
    gateMessage();
    if (mode !== "google") {
      var btn = $("signInBtn");
      btn.disabled = true;
      requestToken().then(function (r) { btn.disabled = false; onConnected(r.allScopes); })
        .catch(function (err) { btn.disabled = false; gateError(tokenErrorText(err)); });
    }
  });

  $("localBtn").addEventListener("click", function () {
    mode = "local";
    lsSet(LS_MODE, "local");
    closeGate();
    renderAll();
    if (!ownItems(today).length) toast("내 할 일은 이 기기에 저장돼요");
  });

  $("switchClientBtn").addEventListener("click", function () {
    $("gateClient").hidden = !$("gateClient").hidden;
    $("clientInput").value = clientId || "";
  });

  function tokenErrorText(err) {
    var m = (err && err.message) || "";
    if (m === "no_client_id") return "클라이언트 ID가 설정되지 않았어요.";
    if (m === "script_load_failed") return "구글 로그인 스크립트를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.";
    if (m === "popup_closed" || m === "popup_closed_by_user") return "로그인 창이 닫혔어요. 다시 시도해 주세요.";
    if (m === "access_denied" || m === "consent_required") return "권한 승인이 취소되었어요. 연결을 다시 시도해 주세요.";
    if (m === "idpiframe_initialization_failed") return "브라우저가 서드파티 쿠키를 막고 있어요. 설정에서 허용하거나 시크릿 창이 아닌 곳에서 시도해 주세요.";
    if (m === "popup_failed_to_open") return "팝업이 차단됐어요. 이 사이트의 팝업을 허용해 주세요.";
    return "연결하지 못했어요 (" + (m || "unknown") + "). 다시 시도해 주세요.";
  }

  /* date rollover + refresh on return */

  setInterval(function () {
    var t = kstToday();
    if (t !== today) {
      today = t;
      resetCal();
      renderAll();
      if (mode === "google") refreshAll(true);
    }
  }, 30000);

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") return;
    if (mode !== "google") return;
    if (Date.now() - cal.fetchedAt > 60000) refreshAll(false);
  });

  window.addEventListener("online", function () {
    if (mode === "google" && sync.state !== "idle") refreshAll(false);
  });

  /* ============================================================
     boot
     ============================================================ */

  loadDb();
  renderAll();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }

  if (readRedirectToken()) {
    /* came back from the full-page Google sign-in */
    mode = "google";
    lsSet(LS_MODE, "google");
    lsSet(LS_GRANTED, "1");
    resetCal();
    renderChrome();
    refreshAll(true);
  } else if (mode === "google" && clientId && lsGet(LS_GRANTED) === "1") {
    /* returning device: try a silent token first, keep local data on screen */
    requestToken().then(function () {
      renderChrome();
      refreshAll(true);
    }).catch(function () {
      setSync("noauth");
    });
  } else if (!mode) {
    openGate();
  } else if (mode === "google" && !clientId) {
    openGate();
  }
})();
