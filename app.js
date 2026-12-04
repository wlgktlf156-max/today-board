(function () {
  "use strict";

  /* ============================================================
     config / constants
     ============================================================ */

  var CFG = window.TODAY_BOARD_CONFIG || {};
  var SCOPE_CAL = "https://www.googleapis.com/auth/calendar.readonly";
  var SCOPE_DRIVE = "https://www.googleapis.com/auth/drive";
  var SCOPES = SCOPE_CAL + " " + SCOPE_DRIVE;
  var TZ = "Asia/Seoul";
  var DRIVE_FILE = "today-board-state.json";
  var DRIVE_FOLDER = "TodayBoard";
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];

  var LS_STATE = "today-board-state";
  var LS_MODE = "today-board-mode";
  var LS_GRANTED = "today-board-granted";
  var LS_BASE = "today-board-sync-base";
  var LS_TOKEN = "today-board-token";
  var LS_TOKEN_EXP = "today-board-token-exp";
  var LS_SESSION = "today-board-session";

  /* ============================================================
     small utils
     ============================================================ */

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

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

  /* ISO·밀리초·초 어느 쪽이 와도 밀리초로 */
  function toMs(v) {
    if (v == null) return 0;
    if (typeof v === "number") return v > 1e11 ? Math.round(v) : Math.round(v * 1000);
    var s = String(v).trim();
    if (!s) return 0;
    if (/^\d+$/.test(s)) { var n = +s; return n > 1e11 ? n : n * 1000; }
    var t = Date.parse(s);
    return isNaN(t) ? 0 : t;
  }

  function iso(ms) {
    var t = +ms || 0;
    if (!t) return null;
    try { return new Date(t).toISOString(); } catch (e) { return null; }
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

  function newId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    } catch (e) {}
    return "i-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  /* ============================================================
     state — Drive 파일(today-board-state.json)과 같은 모양
     ------------------------------------------------------------------
     { "updatedAt": "ISO",
       "inbox": [ { "id": "uuid", "text": "...", "createdAt": "ISO", "processedAt": null } ],
       "done":  [ { "id": "...", "text": "...", "createdAt": "ISO", "processedAt": "ISO" } ],
       "calDone": { "YYYY-MM-DD": { "<eventId>": { "done": true, "updatedAt": "ISO" } } },
       "questions": [ { "id": "uuid", "inboxId": "원본 inbox id 또는 null", "text": "병원 가기",
                        "prompt": "며칠 일정으로 잡을까요?", "options": ["내일", "이번 주말"],
                        "answer": null, "createdAt": "ISO", "answeredAt": null } ] }

     · 앱은 inbox 에 담고, 지우면 inbox 에서 뺍니다.
     · questions 는 피클이 올린 「확인 필요」 질문입니다. answer 가 null 이면 답변 대기,
       답을 저장하면 answer·answeredAt 이 채워지고 피클이 읽어 간 뒤 원격에서 지웁니다.
     · processedAt 이 찬 항목(피클이 처리한 것)은 화면에서 숨기고, 저장할 때 되살리지 않습니다.
     ============================================================ */

  var db = { updatedAt: 0, inbox: [], done: [], calDone: {}, questions: [] };
  var today = kstToday();

  function normItem(raw) {
    if (!raw || typeof raw !== "object") return null;
    var text = String(raw.text == null ? "" : raw.text).trim();
    if (!text) return null;
    var created = toMs(raw.createdAt) || toMs(raw.updatedAt) || 0;
    return {
      id: String(raw.id || "").trim() || newId(),
      text: text,
      createdAt: created,
      processedAt: toMs(raw.processedAt) || 0
    };
  }

  /* 확인 필요(questions) 한 건 */
  function normQuestion(raw) {
    if (!raw || typeof raw !== "object") return null;
    var text = String(raw.text == null ? "" : raw.text).trim();
    var prompt = String(raw.prompt == null ? "" : raw.prompt).trim();
    if (!text && !prompt) return null;
    var options = [];
    (Array.isArray(raw.options) ? raw.options : []).forEach(function (o) {
      var s = String(o == null ? "" : o).trim();
      if (s && options.indexOf(s) === -1) options.push(s);
    });
    var answer = raw.answer == null ? "" : String(raw.answer).trim();
    return {
      id: String(raw.id || "").trim() || newId(),
      inboxId: raw.inboxId ? String(raw.inboxId) : null,
      text: text,
      prompt: prompt,
      options: options,
      answer: answer || null,
      createdAt: toMs(raw.createdAt) || 0,
      answeredAt: answer ? (toMs(raw.answeredAt) || 0) : 0
    };
  }

  /* 예전 형식(할 일 목록: days{...} 또는 todos[]) → 수집함으로 옮겨 담기 */
  function fromLegacy(raw) {
    var out = { updatedAt: raw.updatedAt || 0, inbox: [], done: [], calDone: {}, questions: [] };

    if (Array.isArray(raw.todos)) {
      raw.todos.forEach(function (t) {
        if (!t || !t.text) return;
        var created = toMs(t.createdAt) || toMs(t.updatedAt) || 0;
        if (t.done) {
          out.done.push({ id: String(t.id || newId()), text: String(t.text), createdAt: created, processedAt: toMs(t.updatedAt) || created });
        } else {
          out.inbox.push({ id: String(t.id || newId()), text: String(t.text), createdAt: created, processedAt: 0 });
        }
      });
    }

    var days = (raw.days && typeof raw.days === "object") ? raw.days : {};
    Object.keys(days).forEach(function (date) {
      var d = days[date] || {};
      var own = (d.own && typeof d.own === "object") ? d.own : {};
      Object.keys(own).forEach(function (id) {
        var it = own[id] || {};
        if (it.del || !it.t) return;                     /* 예전에 지운 것 */
        out.inbox.push({ id: id, text: String(it.t), createdAt: toMs(it.o) || toMs(it.u), processedAt: 0 });
      });
      var sc = (d.cal && typeof d.cal === "object") ? d.cal : {};
      Object.keys(sc).forEach(function (id) {
        var it = sc[id];
        var on = it === 1 || (it && typeof it === "object" && (it.d === 1 || it.d === true));
        if (!on) return;
        out.calDone[date] = out.calDone[date] || {};
        out.calDone[date][id] = { done: 1, updatedAt: toMs(it && it.u) };
      });
    });

    return out;
  }

  function normalizeDb(raw) {
    var out = { updatedAt: 0, inbox: [], done: [], calDone: {}, questions: [] };
    if (!raw || typeof raw !== "object") return out;

    if (!Array.isArray(raw.inbox) && (Array.isArray(raw.todos) || (raw.days && typeof raw.days === "object"))) {
      raw = fromLegacy(raw);
    }

    out.updatedAt = toMs(raw.updatedAt);

    var seen = {};
    (Array.isArray(raw.inbox) ? raw.inbox : []).forEach(function (it) {
      var t = normItem(it);
      if (!t || seen[t.id]) return;
      seen[t.id] = 1;
      out.inbox.push(t);
    });
    (Array.isArray(raw.done) ? raw.done : []).forEach(function (it) {
      var t = normItem(it);
      if (!t || seen[t.id]) return;
      seen[t.id] = 1;
      if (!t.processedAt) t.processedAt = t.createdAt;
      out.done.push(t);
    });

    var seenQ = {};
    (Array.isArray(raw.questions) ? raw.questions : []).forEach(function (it) {
      var q = normQuestion(it);
      if (!q || seenQ[q.id]) return;
      seenQ[q.id] = 1;
      out.questions.push(q);
    });

    var cd = (raw.calDone && typeof raw.calDone === "object") ? raw.calDone : {};
    Object.keys(cd).forEach(function (d) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      var src = cd[d], m = {};
      if (!src || typeof src !== "object") return;
      Object.keys(src).forEach(function (id) {
        var v = src[id];
        if (v === true || v === 1) { m[id] = { done: 1, updatedAt: 0 }; return; }
        if (v === false || v === 0 || !v || typeof v !== "object") return;
        m[id] = { done: (v.done === true || v.done === 1) ? 1 : 0, updatedAt: toMs(v.updatedAt) };
      });
      if (Object.keys(m).length) out.calDone[d] = m;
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

  /* 파일에 쓰는 모양 */
  function serializeDb() {
    function item(t) {
      return {
        id: t.id,
        text: t.text,
        createdAt: iso(t.createdAt) || iso(Date.now()),
        processedAt: t.processedAt ? iso(t.processedAt) : null
      };
    }
    var calDone = {};
    Object.keys(db.calDone).forEach(function (d) {
      var src = db.calDone[d], m = {};
      Object.keys(src).forEach(function (id) {
        m[id] = { done: !!src[id].done, updatedAt: iso(src[id].updatedAt) };
      });
      if (Object.keys(m).length) calDone[d] = m;
    });
    function question(q) {
      return {
        id: q.id,
        inboxId: q.inboxId || null,
        text: q.text,
        prompt: q.prompt,
        options: (q.options || []).slice(),
        answer: q.answer ? q.answer : null,
        createdAt: iso(q.createdAt) || iso(Date.now()),
        answeredAt: q.answer ? (iso(q.answeredAt) || iso(Date.now())) : null
      };
    }
    return {
      updatedAt: iso(db.updatedAt || Date.now()),
      inbox: db.inbox.slice().sort(function (a, b) { return b.createdAt - a.createdAt; }).map(item),
      done: db.done.slice().sort(function (a, b) { return (b.processedAt || 0) - (a.processedAt || 0); }).map(item),
      calDone: calDone,
      questions: db.questions.map(question)
    };
  }

  /* ============================================================
     merge — 마지막으로 본 원격(base)과 이 기기, 원격을 3방향으로 합칩니다.
     한쪽에서 지운 항목이 다른 쪽에서 되살아나지 않게 하기 위해서입니다.
     ============================================================ */

  var baseIds = { inbox: {}, done: {}, questions: {} };

  function loadBase() {
    var b = null;
    try { b = JSON.parse(lsGet(LS_BASE) || "null"); } catch (e) { b = null; }
    if (b && typeof b === "object" && b.inbox && b.done) {
      baseIds = { inbox: b.inbox, done: b.done, questions: b.questions || {} };
    }
  }

  function saveBase(state) {
    var inbox = {}, done = {}, questions = {};
    state.inbox.forEach(function (it) { inbox[it.id] = 1; });
    state.done.forEach(function (it) { done[it.id] = 1; });
    state.questions.forEach(function (q) { questions[q.id] = 1; });
    baseIds = { inbox: inbox, done: done, questions: questions };
    try { lsSet(LS_BASE, JSON.stringify(baseIds)); } catch (e) {}
  }

  function byId(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function mergeItem(a, b) {
    if (!a) return b;
    if (!b) return a;
    var pa = a.processedAt || 0, pb = b.processedAt || 0;
    var processed = pa && pb ? Math.min(pa, pb) : (pa || pb);
    return {
      id: a.id,
      text: a.text || b.text,
      createdAt: a.createdAt || b.createdAt,
      processedAt: processed || 0
    };
  }

  function mergeQuestion(a, b) {
    if (!a) return b;
    if (!b) return a;
    var answer = a.answer, at = a.answeredAt || 0;
    if (!answer && b.answer) { answer = b.answer; at = b.answeredAt || 0; }
    else if (b.answer && (b.answeredAt || 0) > at) { answer = b.answer; at = b.answeredAt || 0; }
    return {
      id: a.id,
      inboxId: a.inboxId || b.inboxId || null,
      text: a.text || b.text,
      prompt: a.prompt || b.prompt,
      options: (a.options && a.options.length) ? a.options : (b.options || []),
      answer: answer || null,
      createdAt: a.createdAt || b.createdAt,
      answeredAt: answer ? at : 0
    };
  }

  function mergeDb(local, remote) {
    var L = normalizeDb(local), R = normalizeDb(remote);
    var out = { updatedAt: Math.max(L.updatedAt || 0, R.updatedAt || 0), inbox: [], done: [], calDone: {}, questions: [] };
    var seen = {};

    R.inbox.forEach(function (it) {
      seen[it.id] = 1;
      var mine = byId(L.inbox, it.id);
      if (!mine && baseIds.inbox[it.id]) return;          /* 이 기기에서 지운 항목 */
      out.inbox.push(mergeItem(it, mine));
    });
    L.inbox.forEach(function (it) {
      if (seen[it.id]) return;
      if (!byId(R.inbox, it.id) && baseIds.inbox[it.id]) return;   /* 다른 기기·피클이 옮긴 항목 */
      out.inbox.push(it);
    });

    R.done.forEach(function (it) {
      seen[it.id] = 1;
      out.done.push(mergeItem(it, byId(L.done, it.id)));
    });
    L.done.forEach(function (it) {
      if (seen[it.id]) return;
      out.done.push(it);
    });

    var cutoff = shiftDate(kstToday(), -120);
    var keepFrom = shiftDate(kstToday(), -30);
    out.inbox = out.inbox.filter(function (it) {
      if (!it.processedAt) return true;                    /* 아직 안 처리한 건 계속 보관 */
      return (iso(it.processedAt) || "") >= cutoff + "T00:00:00.000Z";
    });
    out.done = out.done.filter(function (it) {
      return (iso(it.processedAt || it.createdAt) || "") >= keepFrom + "T00:00:00.000Z";
    });

    /* 확인 필요: 원격이 기준. 이 기기에서 답한 것은 원격에 반영하고,
       피클이 원격에서 지운 질문은 되살리지 않습니다. */
    var qSeen = {};
    function localQuestion(id) {
      for (var i = 0; i < L.questions.length; i++) if (L.questions[i].id === id) return L.questions[i];
      return null;
    }
    R.questions.forEach(function (q) {
      qSeen[q.id] = 1;
      out.questions.push(mergeQuestion(q, localQuestion(q.id)));
    });
    L.questions.forEach(function (q) {
      if (qSeen[q.id]) return;
      if (baseIds.questions[q.id]) return;        /* 원격에서 지워진 질문 */
      if (!q.answer) return;                      /* 답 없이 이 기기에만 남은 질문은 버림 */
      out.questions.push(q);
    });

    [L.calDone, R.calDone].forEach(function (src) {
      Object.keys(src).forEach(function (d) {
        if (d < cutoff) return;
        var tgt = out.calDone[d] || (out.calDone[d] = {});
        Object.keys(src[d]).forEach(function (id) {
          var inc = src[d][id], cur = tgt[id];
          if (!cur || (inc.updatedAt || 0) > (cur.updatedAt || 0)) tgt[id] = inc;
        });
      });
    });

    return out;
  }

  /* ---- inbox ---- */

  function inboxItems() {
    var out = db.inbox.filter(function (it) { return !it.processedAt; });
    out.sort(function (a, b) { return (b.createdAt - a.createdAt) || b.id.localeCompare(a.id); });
    return out;
  }

  function addItem(text) {
    var s = stamp();
    var it = { id: newId(), text: text, createdAt: s, processedAt: 0 };
    db.inbox.unshift(it);
    saveDb();
    return it;
  }

  function removeItem(id) {
    var before = db.inbox.length;
    db.inbox = db.inbox.filter(function (x) { return x.id !== id; });
    if (db.inbox.length !== before) saveDb();
  }

  /* ---- 확인 필요(questions) ---- */

  function openQuestions() {
    return db.questions.filter(function (q) { return !q.answer; })
      .sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
  }

  function answerQuestion(id, text) {
    var q = null, i;
    for (i = 0; i < db.questions.length; i++) {
      if (db.questions[i].id === id) { q = db.questions[i]; break; }
    }
    if (!q) return null;
    var v = String(text == null ? "" : text).trim();
    if (!v) return null;
    q.answer = v.slice(0, 200);
    q.answeredAt = stamp();
    saveDb();
    return q;
  }

  function submitAnswer(qid, text) {
    var q = answerQuestion(qid, text);
    if (!q) { toast("답을 적어 주세요"); return; }
    renderQuestions();
    renderHeader();
    schedulePush();
    toast("답했어요 · " + q.answer);
  }

  function renderQuestions() {
    var card = $("askCard"), box = $("askList");
    if (!card || !box) return;
    var list = openQuestions();
    $("askCount").textContent = list.length;
    card.hidden = !list.length;
    if (!list.length) { box.innerHTML = ""; return; }

    var html = "";
    list.forEach(function (q) {
      html += '<div class="ask-item" data-qid="' + esc(q.id) + '">';
      if (q.text) html += '<div class="ask-title">' + esc(q.text) + '</div>';
      if (q.prompt) html += '<div class="ask-prompt">' + esc(q.prompt) + '</div>';
      if (q.options && q.options.length) {
        html += '<div class="ask-opts">';
        q.options.forEach(function (o) {
          html += '<button class="opt" type="button" data-opt="' + esc(o) + '">' + esc(o) + '</button>';
        });
        html += '</div>';
      }
      html += '<form class="ask-form" data-qform="' + esc(q.id) + '" autocomplete="off">'
        + '<input type="text" maxlength="200" enterkeyhint="done" placeholder="직접 입력" aria-label="답변 직접 입력">'
        + '<button type="submit">저장</button>'
        + '</form>';
      html += '</div>';
    });
    box.innerHTML = html;
  }

  /* ---- calendar ticks ---- */

  function calDone(id) {
    var d = db.calDone[today];
    return !!(d && d[id] && d[id].done);
  }

  function setCalDone(id, on) {
    if (!db.calDone[today]) db.calDone[today] = {};
    db.calDone[today][id] = { done: on ? 1 : 0, updatedAt: stamp() };
    saveDb();
  }

  /* ============================================================
     calendar state
     ============================================================ */

  var cal = { events: [], loaded: false, loading: false, error: null, fetchedAt: 0, date: "" };

  /* ============================================================
     Google auth (GIS token client)
     ============================================================ */

  var clientId = String(CFG.clientId || "").trim();
  var authWorker = String(CFG.authWorkerUrl || "").trim().replace(/\/+$/, "");
  var mode = String(lsGet(LS_MODE) || "");         /* "" | "local" | "google" */
  var token = null;
  var tokenExp = 0;
  var tokenClient = null;
  var gisPromise = null;
  var session = "";            /* 서버가 만든 불투명 문자열(암호화된 refresh_token) */
  var refreshPromise = null;
  var lastAuthError = "";

  /* 이전 실행에서 저장해 둔 값 복원 (앱을 다시 열어도 로그인 창 없이 이어짐) */
  function restoreAuth() {
    session = lsGet(LS_SESSION) || "";
    var t = lsGet(LS_TOKEN) || "";
    var e = +lsGet(LS_TOKEN_EXP) || 0;
    if (t) { token = t; tokenExp = e; }
  }

  function saveToken(tk, secs) {
    token = tk;
    tokenExp = Date.now() + (Math.max(120, +secs || 3600) - 60) * 1000;
    lsSet(LS_TOKEN, tk);
    lsSet(LS_TOKEN_EXP, String(tokenExp));
  }

  function saveSession(s) {
    session = s || "";
    lsSet(LS_SESSION, session);
  }

  function clearAuth() {
    token = null; tokenExp = 0;
    lsSet(LS_TOKEN, ""); lsSet(LS_TOKEN_EXP, "");
  }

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
    /* OAuth 클라이언트에 등록된 값과 정확히 같아야 합니다.
       등록된 리디렉션 URI: https://wlgktlf156-max.github.io/today-board (끝 슬래시 없음) */
    var u = location.origin + location.pathname.replace(/index\.html$/, "");
    return u.replace(/\/+$/, "");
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
                if (resp.scope) {
                  var got = String(resp.scope).split(/\s+/);
                  ok = got.indexOf(SCOPE_CAL) !== -1 && got.indexOf(SCOPE_DRIVE) !== -1;
                }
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

  /* 워커가 돌려준 값(#session=...&access_token=...&expires_in=...)을 읽어 저장합니다.
     예전 GIS 리디렉션(#access_token=...)도 같이 받습니다. */
  function readRedirectToken() {
    var h = String(location.hash || "");
    if (h.length < 2) return false;
    if (h.indexOf("access_token=") === -1 && h.indexOf("session=") === -1 && h.indexOf("error=") === -1) return false;
    var params = {};
    h.replace(/^#/, "").split("&").forEach(function (kv) {
      var i = kv.indexOf("=");
      if (i > 0) params[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
    });
    /* 주소창에 토큰이 남지 않게 바로 지움 */
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}

    if (params.session) saveSession(params.session);
    if (params.access_token) saveToken(params.access_token, params.expires_in);
    if (params.error) {
      lastAuthError = params.error;
      if (params.error === "invalid_grant") saveSession("");
    }
    return !!(params.access_token || params.session);
  }

  function authErrorText(code) {
    var m = String(code || "");
    if (m === "invalid_grant") return "저장된 연결이 만료됐어요. 「Google로 로그인」을 다시 눌러 주세요.";
    if (m === "no_refresh_token") return "구글에서 자동 갱신용 키를 받지 못했어요. 「Google로 로그인」을 다시 눌러 주세요.";
    if (m === "access_denied") return "권한 승인이 취소됐어요. 연결을 다시 시도해 주세요.";
    if (m === "state_mismatch") return "로그인 확인값이 맞지 않았어요. 처음부터 다시 시도해 주세요.";
    if (m === "session_expired" || m === "auth_required") return "연결이 만료됐어요. 「Google로 로그인」을 다시 눌러 주세요.";
    if (!m) return "";
    return "연결하지 못했어요 (" + m + "). 다시 시도해 주세요.";
  }

  /* 로그인 시작: 워커가 있으면 워커의 /login 으로 이동(전체 페이지 이동, 팝업 없음),
     없으면 예전처럼 GIS로 토큰을 받습니다. */
  function startLogin(btn) {
    if (authWorker) {
      if (btn) btn.disabled = true;
      location.href = authWorker + "/login";
      return Promise.resolve(null);
    }
    return requestToken();
  }

  /* 워커 /refresh 로 새 access_token 을 조용히 받아옵니다 (화면 전환 없음). */
  function refreshWithSession() {
    if (!authWorker || !session) return Promise.reject(new Error("auth_required"));
    if (refreshPromise) return refreshPromise;
    refreshPromise = fetch(authWorker + "/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session: session }),
      cache: "no-store"
    }).then(function (r) {
      if (r.status === 401) {
        saveSession("");
        throw new Error("auth_required");
      }
      if (!r.ok) throw new Error("refresh_failed_" + r.status);
      return r.json();
    }).then(function (j) {
      if (!j || !j.access_token) throw new Error("refresh_failed");
      saveToken(j.access_token, j.expires_in);
      return token;
    });
    refreshPromise.then(function () { refreshPromise = null; }, function () { refreshPromise = null; });
    return refreshPromise;
  }

  /* 유효한 토큰 → 그대로 / 만료 + session → 조용히 갱신 / 둘 다 없음 → 로그인 필요 */
  function ensureToken() {
    if (token && Date.now() < tokenExp) return Promise.resolve(token);
    if (session && authWorker) return refreshWithSession();
    if (authWorker) return Promise.reject(new Error("auth_required"));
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
        clearAuth();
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
      renderHeader();
    }).catch(function (err) {
      cal.loading = false;
      cal.loaded = true;
      cal.error = err;
      renderEvents();
    });
  }

  /* ============================================================
     Google Drive (TodayBoard/today-board-state.json)
     ============================================================ */

  var driveFileId = null;
  var driveFolderId = null;

  function driveList(q, fields) {
    var url = "https://www.googleapis.com/drive/v3/files?spaces=drive&pageSize=20"
      + "&orderBy=" + encodeURIComponent("modifiedTime desc")
      + "&fields=" + encodeURIComponent("files(" + fields + ")")
      + "&q=" + encodeURIComponent(q);
    return api(url).then(function (r) { return r.json(); }).then(function (j) {
      return (j && j.files) || [];
    });
  }

  function driveEnsureFolder() {
    if (driveFolderId) return Promise.resolve(driveFolderId);
    var q = "name = '" + DRIVE_FOLDER + "' and mimeType = 'application/vnd.google-apps.folder' and trashed = false";
    return driveList(q, "id,name").then(function (files) {
      if (files.length) { driveFolderId = files[0].id; return driveFolderId; }
      return api("https://www.googleapis.com/drive/v3/files?fields=id", {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=UTF-8" },
        body: JSON.stringify({ name: DRIVE_FOLDER, mimeType: "application/vnd.google-apps.folder" })
      }).then(function (r) { return r.json(); }).then(function (j) {
        driveFolderId = j && j.id;
        return driveFolderId;
      });
    });
  }

  function driveEnsureFile() {
    if (driveFileId) return Promise.resolve(driveFileId);
    return driveEnsureFolder().then(function (folderId) {
      var q = "name = '" + DRIVE_FILE + "' and trashed = false and mimeType != 'application/vnd.google-apps.folder'";
      return driveList(q, "id,name,parents,modifiedTime").then(function (files) {
        if (files.length) {
          var pick = files[0];
          for (var i = 0; i < files.length; i++) {
            if ((files[i].parents || []).indexOf(folderId) !== -1) { pick = files[i]; break; }
          }
          driveFileId = pick.id;
          return driveFileId;
        }
        return driveCreateFile(folderId);
      });
    });
  }

  function driveCreateFile(folderId) {
    var boundary = "tb" + Date.now().toString(36);
    var meta = JSON.stringify({
      name: DRIVE_FILE,
      parents: folderId ? [folderId] : [],
      mimeType: "application/json"
    });
    var payload = "--" + boundary + "\r\n"
      + "Content-Type: application/json; charset=UTF-8\r\n\r\n"
      + meta + "\r\n--" + boundary + "\r\n"
      + "Content-Type: application/json; charset=UTF-8\r\n\r\n"
      + JSON.stringify(serializeDb()) + "\r\n--" + boundary + "--";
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
        body: JSON.stringify(serializeDb())
      }).then(function () { return true; });
    });
  }

  /* ============================================================
     sync orchestration
     ============================================================ */

  var sync = { state: "local", msg: "", lastAt: 0 };
  var pullPromise = null;
  var pushTimer = null;

  function setSync(state, msg) {
    sync.state = state;
    sync.msg = msg || "";
    renderChrome();
  }

  function syncFailureState(err) {
    if (!err) return "error";
    if (err.message === "no_client_id" || err.message === "script_load_failed") return "noauth";
    if (err.message === "auth_required" || err.message === "session_expired") return "noauth";
    if (err.status === 403 || err.status === 401) return "noauth";
    return "error";
  }

  function fullSync() {
    if (mode !== "google") return Promise.resolve();
    if (pullPromise) return pullPromise;
    setSync("syncing");
    pullPromise = driveRead().then(function (remote) {
      db = remote ? mergeDb(db, remote) : normalizeDb(db);
      saveDb();
      return driveWrite();
    }).then(function () {
      saveBase(db);
      sync.lastAt = Date.now();
      setSync("idle");
      renderAll();
    }).catch(function (err) {
      console.warn("[inbox] sync failed", err);
      setSync(syncFailureState(err), err && err.body);
    }).then(function () {
      pullPromise = null;
    });
    return pullPromise;
  }

  function schedulePush() {
    if (mode !== "google" || !token) return;
    clearTimeout(pushTimer);
    /* 올리기 전에 원격을 먼저 합쳐, 다른 기기·피클이 적은 내용을 덮어쓰지 않게 합니다 */
    pushTimer = setTimeout(function () { fullSync(); }, 1000);
  }

  /* ============================================================
     rendering
     ============================================================ */

  function renderAll() {
    renderHeader();
    renderQuestions();
    renderInbox();
    renderEvents();
    renderChrome();
  }

  function renderHeader() {
    $("dateLabel").textContent = dateLabel(today);
    var n = inboxItems().length;
    $("subLabel").textContent = n
      ? "아직 정리 안 된 " + n + "건 · 밤 11시에 피클이 노션으로 옮겨요"
      : "떠오르는 대로 적어 두면 피클이 밤에 정리해요";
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
    if (sync.state === "syncing") { pill.classList.add("busy"); txt.textContent = "동기화 중…"; return; }
    if (sync.state === "idle") { pill.classList.add("on"); txt.textContent = "동기화됨 · " + ago(sync.lastAt); return; }
    if (sync.state === "noauth") { pill.classList.add("warn"); txt.textContent = "다시 연결이 필요해요"; return; }
    if (sync.state === "error") { pill.classList.add("warn"); txt.textContent = "동기화 오류 · 다시 시도"; return; }
    txt.textContent = "동기화 준비";
  }

  function renderInbox() {
    var box = $("inboxList");
    var items = inboxItems();
    $("inboxCount").textContent = items.length;

    if (!items.length) {
      box.innerHTML = '<p class="empty">아직 담긴 게 없어요.<br>위 칸에 떠오른 것을 그냥 적어 두세요.</p>';
      return;
    }
    var html = "";
    items.forEach(function (it) {
      var t = hm(iso(it.createdAt));
      html += '<div class="row">'
        + '<div class="body"><div class="title">' + esc(it.text) + '</div>'
        + '<div class="meta"><span class="t">' + esc(t || "") + '</span></div></div>'
        + '<button class="del" type="button" data-del="' + esc(it.id) + '" aria-label="삭제">×</button>'
        + '</div>';
    });
    box.innerHTML = html;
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

  function fade(el) {
    if (!el) return;
    el.classList.remove("fade");
    void el.offsetWidth;
    el.classList.add("fade");
  }

  /* ============================================================
     capture box
     ============================================================ */

  function autosize() {
    var el = $("captureInput");
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(180, Math.max(28, el.scrollHeight)) + "px";
  }

  function submitCapture() {
    var el = $("captureInput");
    if (!el) return;
    var v = String(el.value || "").trim();
    if (!v) { try { el.focus(); } catch (e) {} return; }
    addItem(v.replace(/[ \t]*\n[ \t]*/g, " "));
    el.value = "";
    autosize();
    renderInbox();
    renderHeader();
    fade($("inboxList"));
    schedulePush();
    try { el.focus(); } catch (e) {}
  }

  /* ============================================================
     gate (sign-in)
     ============================================================ */

  function gateMessage() {
    if (!clientId) {
      $("gateMsg").innerHTML = "앱 설정(config.js)에 <b>Google OAuth 클라이언트 ID</b>가 없어 로그인할 수 없어요.";
      $("gateFine").textContent = "클라이언트 ID를 채워 배포하면 이 화면에 「Google로 로그인」 버튼이 나타납니다.";
      $("signInBtn").hidden = true;
      $("localBtn").textContent = "구글 연결 없이 로컬로 먼저 쓰기";
      return;
    }
    $("gateMsg").innerHTML = "Google 계정으로 로그인하면 수집한 내용이 드라이브의 "
      + "<b>TodayBoard 파일</b>에 저장돼, 밤에 피클이 읽어 정리하고 <b>아이폰·맥북에서 같은 수집함</b>을 봅니다.";
    $("gateFine").textContent = authWorker
      ? "한 번만 로그인하면 이후에는 만료된 접속을 앱이 알아서 갱신해요(로그인 창이 다시 뜨지 않습니다). 요청 권한은 캘린더 읽기와 드라이브 파일 접근 두 가지이고, 처음 로그인할 때 Google이 「확인되지 않은 앱」 경고를 한 번 보여 줄 수 있어요."
      : "요청 권한은 캘린더 읽기와 드라이브 파일 접근 두 가지입니다. 처음 로그인할 때 Google이 「확인되지 않은 앱」 경고를 한 번 보여 줄 수 있어요.";
    $("signInBtn").hidden = false;
    $("signInBtn").textContent = (mode === "google" && token) ? "Google 계정 다시 연결" : "Google로 로그인";
    $("localBtn").textContent = mode === "local" ? "그냥 로컬로 계속 쓰기" : "구글 연결 없이 로컬로 먼저 쓰기";
  }

  function openGate() {
    $("gateErr").classList.remove("show");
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

  function onConnected(allScopes) {
    mode = "google";
    lsSet(LS_MODE, "google");
    lsSet(LS_GRANTED, "1");
    closeGate();
    renderChrome();
    resetCal();
    if (!allScopes) toast("권한 일부가 허용되지 않았어요. 다시 연결해 주세요.");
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

  $("captureForm").addEventListener("submit", function (e) {
    e.preventDefault();
    submitCapture();
  });

  $("captureInput").addEventListener("keydown", function (e) {
    if (e.key !== "Enter" || e.shiftKey) return;
    if (e.isComposing || e.keyCode === 229) return;   /* 한글 조합 중 Enter는 무시 */
    e.preventDefault();
    submitCapture();
  });

  $("captureInput").addEventListener("input", autosize);

  $("inboxList").addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("button[data-del]") : null;
    if (!b) return;
    var id = b.getAttribute("data-del");
    if (!id) return;
    removeItem(id);
    renderInbox();
    renderHeader();
    schedulePush();
    toast("지웠어요");
  });

  var askBox = $("askList");
  if (askBox) {
    askBox.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button[data-opt]") : null;
      if (!b) return;
      var card = b.closest(".ask-item");
      var qid = card && card.getAttribute("data-qid");
      if (!qid) return;
      submitAnswer(qid, b.getAttribute("data-opt"));
    });

    askBox.addEventListener("submit", function (e) {
      var f = e.target.closest ? e.target.closest("form[data-qform]") : null;
      if (!f) return;
      e.preventDefault();
      var qid = f.getAttribute("data-qform");
      var input = f.querySelector("input");
      submitAnswer(qid, input ? input.value : "");
    });
  }

  $("eventList").addEventListener("change", function (e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var id = t.getAttribute("data-cal");
    if (!id) return;
    setCalDone(id, !!t.checked);
    var row = t.parentNode;
    if (row && row.classList) row.classList.toggle("done", !!t.checked);
    schedulePush();
  });

  $("eventList").addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("button[data-act]") : null;
    if (!b) return;
    var act = b.getAttribute("data-act");
    if (act === "connect") { openGate(); return; }
    if (act === "reconnect") {
      if (authWorker) { location.href = authWorker + "/login"; return; }
      clearAuth();
      requestToken().then(function (r) { onConnected(r.allScopes); })
        .catch(function () { openGate(); });
    }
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
    if (btn.disabled) return;
    btn.disabled = true;
    /* 토큰 갱신 서버가 있으면 그쪽 로그인으로 넘깁니다(자동 갱신용 키를 함께 받음). */
    if (authWorker) {
      location.href = authWorker + "/login";
      return;
    }
    /* 팝업을 그냥 닫으면 GIS가 콜백을 주지 않아 버튼이 잠긴 채 남을 수 있어,
       창으로 돌아오면 다시 누를 수 있게 풀어 줍니다. */
    var release = function () {
      setTimeout(function () { btn.disabled = false; }, 900);
    };
    window.addEventListener("focus", release, { once: true });
    requestToken().then(function (r) {
      btn.disabled = false;
      onConnected(r.allScopes);
    }).catch(function (err) {
      btn.disabled = false;
      if (isStandalone()) { requestToken({ redirect: true }).catch(function (e) { gateError(tokenErrorText(e)); }); return; }
      gateError(tokenErrorText(err));
    });
  });

  $("localBtn").addEventListener("click", function () {
    mode = "local";
    lsSet(LS_MODE, "local");
    closeGate();
    renderAll();
    if (!inboxItems().length) toast("수집한 내용은 이 기기에 저장돼요");
    try { $("captureInput").focus(); } catch (e) {}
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
  loadBase();
  renderAll();
  autosize();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }

  restoreAuth();

  if (readRedirectToken()) {
    /* 구글 로그인(워커 /callback 또는 GIS 리디렉션)에서 돌아옴 */
    mode = "google";
    lsSet(LS_MODE, "google");
    lsSet(LS_GRANTED, "1");
    closeGate();
    resetCal();
    renderChrome();
    if (lastAuthError && !token && !session) gateError(authErrorText(lastAuthError));
    refreshAll(true);
  } else if (mode === "google" && (session || (token && Date.now() < tokenExp))) {
    /* 돌아온 기기: 보관한 session 으로 토큰을 조용히 갱신합니다(로그인 창 없음) */
    renderChrome();
    refreshAll(true);
  } else if (mode === "google" && authWorker) {
    /* session 이 지워졌다: 로컬 수집함은 그대로 두고 연결만 다시 요청 */
    setSync("noauth");
    openGate();
  } else if (mode === "google" && clientId && lsGet(LS_GRANTED) === "1") {
    /* 토큰 갱신 서버가 없을 때의 예전 방식: GIS로 조용히 시도 */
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
  } else {
    try { $("captureInput").focus(); } catch (e) {}
  }
})();
