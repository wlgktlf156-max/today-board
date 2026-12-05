(function () {
  "use strict";

  /* ============================================================
     config / constants
     ============================================================ */

  var CFG = window.TODAY_BOARD_CONFIG || {};
  var WORKER = String(CFG.workerUrl || "").trim().replace(/\/+$/, "");
  var TZ = "Asia/Seoul";
  var DRIVE_FILE = "today-board-state.json";
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];

  var LS_STATE = "today-board-state";
  var LS_MODE = "today-board-mode";
  var LS_BASE = "today-board-sync-base";
  var LS_PIN = "today-board-pin";
  var LS_CAL_CACHE = "today-board-cal-cache";
  var LS_PENDING = "today-board-pending";
  var LS_WEEK = "today-board-week";
  var LS_LEGACY_SESSION = "today-board-session";
  var LS_LEGACY_TOKEN = "today-board-token";
  var LS_LEGACY_TOKEN_EXP = "today-board-token-exp";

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

  /* ---- month helpers (월간 달력) ---- */

  function currentMonth() { return kstToday().slice(0, 7); }

  function weekdayOf(iso) {
    var p = String(iso).split("-");
    if (p.length !== 3) return 0;
    return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();
  }

  /* "2026-12" 의 마지막 날 */
  function monthLast(ym) {
    var p = String(ym).split("-"), y = +p[0], m = +p[1];
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }

  function addMonths(ym, n) {
    var p = String(ym).split("-"), y = +p[0], m = +p[1] - 1 + n;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + "-" + (m + 1 < 10 ? "0" : "") + (m + 1);
  }

  /* 달력에 그릴 범위 — 앞뒤 달 날짜까지 포함한 일요일~토요일 6주 이하 */
  function monthGrid(ym) {
    var m = String(ym || currentMonth());
    if (!/^\d{4}-\d{2}$/.test(m)) m = currentMonth();
    var first = m + "-01";
    var last = monthLast(m);
    var from = shiftDate(first, -weekdayOf(first));
    var to = shiftDate(last, 6 - weekdayOf(last));
    return { month: m, from: from, to: to, first: first, last: last };
  }

  function monthTitle(ym) {
    var p = String(ym).split("-");
    return +p[0] + "년 " + +p[1] + "월";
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
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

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
                        "answer": null, "createdAt": "ISO", "answeredAt": null } ],
       "deletedIds": [ { "id": "uuid", "deletedAt": "ISO" } ] }
       deletedIds 는 삭제 딱지(tombstone)입니다. 여기 있는 id 는 기기가 어느 쪽에서
       보든 inbox·done 어디에도 되살아나지 않습니다. 30일 지난 딱지는 정리합니다.
     ============================================================ */

  var db = { updatedAt: 0, inbox: [], done: [], calDone: {}, questions: [], deletedIds: [] };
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

  /* 삭제 딱지 목록 — 문자열 id 와 {id, deletedAt} 둘 다 받습니다 */
  function normDeleted(raw) {
    var out = [], seen = {};
    (Array.isArray(raw) ? raw : []).forEach(function (v) {
      var id = "", at = 0;
      if (v && typeof v === "object") {
        id = String(v.id == null ? "" : v.id).trim();
        at = toMs(v.deletedAt) || toMs(v.deleted) || 0;
      } else {
        id = String(v == null ? "" : v).trim();
      }
      if (!id || seen[id]) return;
      seen[id] = 1;
      out.push({ id: id, deletedAt: at });
    });
    return out;
  }

  /* 예전 형식(할 일 목록: days{...} 또는 todos[]) → 수집함으로 옮겨 담기 */
  function fromLegacy(raw) {
    var out = { updatedAt: raw.updatedAt || 0, inbox: [], done: [], calDone: {}, questions: [], deletedIds: [] };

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
    var out = { updatedAt: 0, inbox: [], done: [], calDone: {}, questions: [], deletedIds: [] };
    if (!raw || typeof raw !== "object") return out;

    if (!Array.isArray(raw.inbox) && (Array.isArray(raw.todos) || (raw.days && typeof raw.days === "object"))) {
      raw = fromLegacy(raw);
    }

    out.updatedAt = toMs(raw.updatedAt);

    /* 삭제 딱지가 있는 id 는 어떤 배열에도 남기지 않습니다 */
    var tombstones = normDeleted(raw.deletedIds);
    out.deletedIds = tombstones;
    var dead = {};
    tombstones.forEach(function (t) { dead[t.id] = 1; });

    var seen = {};
    (Array.isArray(raw.inbox) ? raw.inbox : []).forEach(function (it) {
      var t = normItem(it);
      if (!t || seen[t.id] || dead[t.id]) return;
      seen[t.id] = 1;
      out.inbox.push(t);
    });
    (Array.isArray(raw.done) ? raw.done : []).forEach(function (it) {
      var t = normItem(it);
      if (!t || seen[t.id] || dead[t.id]) return;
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

  /* updatedAt 은 그대로 두고 현재 상태만 저장 */
  function persistDb() {
    try { localStorage.setItem(LS_STATE, JSON.stringify(db)); } catch (e) {}
  }

  function saveDb() {
    db.updatedAt = stamp();
    persistDb();
  }

  /* 파일에 쓰는 모양 (from 을 주면 그 상태 기준) */
  function serializeDb(from) {
    var src = from || db;
    function item(t) {
      return {
        id: t.id,
        text: t.text,
        createdAt: iso(t.createdAt) || iso(Date.now()),
        processedAt: t.processedAt ? iso(t.processedAt) : null
      };
    }
    var cut30 = shiftDate(kstToday(), -30);
    var deletedIds = (src.deletedIds || []).filter(function (t) {
      if (!t || !t.id) return false;
      if (!t.deletedAt) return true;                       /* 시각을 모르는 딱지는 보존 */
      return (iso(t.deletedAt) || "") >= cut30 + "T00:00:00.000Z";
    }).sort(function (a, b) { return (b.deletedAt || 0) - (a.deletedAt || 0); }).map(function (t) {
      return { id: t.id, deletedAt: iso(t.deletedAt) };
    });
    var calDone = {};
    Object.keys(src.calDone).forEach(function (d) {
      var day = src.calDone[d], m = {};
      Object.keys(day).forEach(function (id) {
        m[id] = { done: !!day[id].done, updatedAt: iso(day[id].updatedAt) };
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
      updatedAt: iso(src.updatedAt || Date.now()),
      inbox: src.inbox.slice().sort(function (a, b) { return b.createdAt - a.createdAt; }).map(item),
      done: src.done.slice().sort(function (a, b) { return (b.processedAt || 0) - (a.processedAt || 0); }).map(item),
      calDone: calDone,
      questions: src.questions.map(question),
      deletedIds: deletedIds
    };
  }

  /* 내용 비교용 지문 — 파일 전체 시각(updatedAt)은 빼고, 키·배열 순서 차이는 무시합니다. */
  function canonical(v) {
    if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
    if (v && typeof v === "object") {
      return "{" + Object.keys(v).sort().map(function (k) {
        return JSON.stringify(k) + ":" + canonical(v[k]);
      }).join(",") + "}";
    }
    if (v === undefined) return "null";
    return JSON.stringify(v);
  }

  function byIdOrder(a, b) {
    return String(a && a.id).localeCompare(String(b && b.id));
  }

  function contentSignature(payload) {
    payload = payload || {};
    return canonical({
      inbox: (payload.inbox || []).slice().sort(byIdOrder),
      done: (payload.done || []).slice().sort(byIdOrder),
      calDone: payload.calDone || {},
      questions: (payload.questions || []).slice().sort(byIdOrder),
      deletedIds: (payload.deletedIds || []).slice().sort(byIdOrder)
    });
  }

  /* 원격이 {} 이거나 데이터 키가 하나도 없는 빈 객체면 "원격 없음"으로 봅니다.
     (파일이 비거나 잘린 경우 이 기기의 수집함을 지우지 않기 위한 방어) */
  function isEmptyRemote(remote) {
    if (!remote || typeof remote !== "object") return true;
    return !("inbox" in remote) && !("done" in remote) && !("questions" in remote)
      && !("calDone" in remote) && !("deletedIds" in remote);
  }

  /* ============================================================
     merge — 마지막으로 본 원격(base)과 이 기기, 원격을 3방향으로 합칩니다.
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
    var out = { updatedAt: Math.max(L.updatedAt || 0, R.updatedAt || 0), inbox: [], done: [], calDone: {}, questions: [], deletedIds: [] };
    var seen = {};

    /* 삭제 딱지: 이 기기·원격 양쪽 것을 합칩니다. 30일 지난 딱지는 버립니다. */
    var keep30 = shiftDate(kstToday(), -30), tomb = {}, tombList = [];
    [L.deletedIds, R.deletedIds].forEach(function (list) {
      (list || []).forEach(function (t) {
        if (!t || !t.id) return;
        if (tomb[t.id]) {
          if ((t.deletedAt || 0) > (tomb[t.id].deletedAt || 0)) tomb[t.id].deletedAt = t.deletedAt;
          return;
        }
        if (t.deletedAt && (iso(t.deletedAt) || "") < keep30 + "T00:00:00.000Z") return;
        var rec = { id: t.id, deletedAt: t.deletedAt || 0 };
        tomb[t.id] = rec;
        tombList.push(rec);
      });
    });
    out.deletedIds = tombList;

    R.inbox.forEach(function (it) {
      if (tomb[it.id]) { seen[it.id] = 1; return; }      /* 삭제된 항목은 원격에 있어도 버림 */
      seen[it.id] = 1;
      var mine = byId(L.inbox, it.id);
      if (!mine && baseIds.inbox[it.id]) return;          /* 이 기기에서 지운 항목 */
      out.inbox.push(mergeItem(it, mine));
    });
    L.inbox.forEach(function (it) {
      if (tomb[it.id]) return;
      if (seen[it.id]) return;
      if (!byId(R.inbox, it.id) && baseIds.inbox[it.id]) return;   /* 다른 기기·피클이 옮긴 항목 */
      out.inbox.push(it);
    });

    R.done.forEach(function (it) {
      if (tomb[it.id]) { seen[it.id] = 1; return; }
      seen[it.id] = 1;
      out.done.push(mergeItem(it, byId(L.done, it.id)));
    });
    L.done.forEach(function (it) {
      if (tomb[it.id]) return;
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

  /* 삭제 딱지 남기기 — 기기마다 들고 있는 base 스냅샷과 무관하게 되살아나지 않게 */
  function markDeleted(id) {
    if (!id) return;
    for (var i = 0; i < db.deletedIds.length; i++) {
      if (db.deletedIds[i].id === id) { db.deletedIds[i].deletedAt = stamp(); return; }
    }
    db.deletedIds.push({ id: id, deletedAt: stamp() });
  }

  function removeItem(id) {
    var before = db.inbox.length;
    db.inbox = db.inbox.filter(function (x) { return x.id !== id; });
    if (db.inbox.length === before) return;
    markDeleted(id);
    saveDb();
  }

  /* ============================================================
     즉시 분류 카드(pending) — 담는 즉시 「확인 필요」에 뜨고
     세 버튼(언제 할거야? / 언젠가 해야지 / 아이디어)으로 바로 보냅니다.
     서버가 실패하거나 오프라인이어도 카드는 localStorage 에 남습니다.
     ============================================================ */

  var pending = [];
  var pendPicker = null;      /* { id, date, time } — 한 번에 하나만 */
  var busyIds = {};           /* 중복 클릭 잠금 (요청이 끝날 때까지) */

  function normPartial(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    return {
      notionPageId: String(raw.notionPageId || ""),
      calendarEventId: String(raw.calendarEventId || ""),
      notionUpdated: !!raw.notionUpdated
    };
  }

  function normPending(raw) {
    if (!raw || typeof raw !== "object") return null;
    var text = String(raw.text == null ? "" : raw.text).trim();
    if (!text) return null;
    return {
      id: String(raw.id || "").trim() || newId(),
      text: text.slice(0, 500),
      createdAt: toMs(raw.createdAt) || Date.now(),
      status: raw.status === "error" ? "error" : "idle",   /* 다시 열면 잠금은 풉니다 */
      error: String(raw.error || ""),
      action: (raw.action === "someday" || raw.action === "idea") ? raw.action : "schedule",
      partial: normPartial(raw.partial),
      date: String(raw.date || ""),
      time: String(raw.time || "")
    };
  }

  function loadPending() {
    var arr = [];
    try { arr = JSON.parse(lsGet(LS_PENDING) || "[]"); } catch (e) { arr = []; }
    pending = (Array.isArray(arr) ? arr : []).map(normPending).filter(Boolean);
  }

  function savePending() {
    lsSet(LS_PENDING, JSON.stringify(pending));
  }

  function pendingItems() {
    return pending.slice().sort(function (a, b) {
      return (b.createdAt - a.createdAt) || b.id.localeCompare(a.id);
    });
  }

  function findPending(id) {
    for (var i = 0; i < pending.length; i++) {
      if (pending[i].id === id) return pending[i];
    }
    return null;
  }

  function addPending(text) {
    var t = String(text == null ? "" : text).trim();
    if (!t) return null;
    var it = {
      id: newId(), text: t.slice(0, 500), createdAt: stamp(), status: "idle", error: "",
      action: "schedule", partial: normPartial(null), date: "", time: ""
    };
    pending.unshift(it);
    savePending();
    return it;
  }

  function dropPending(id) {
    pending = pending.filter(function (x) { return x.id !== id; });
    if (pendPicker && pendPicker.id === id) pendPicker = null;
    savePending();
  }

  function openPendPicker(id) {
    var p = findPending(id);
    if (!p || p.status === "busy") return;
    if (pendPicker && pendPicker.id === id) { pendPicker = null; renderQuestions(); return; }
    pendPicker = {
      id: id,
      date: validYmd(p.date) ? p.date : defaultPickDate(),
      time: validHm(p.time) && p.time ? p.time : ""
    };
    renderQuestions();
  }

  function cancelPendPicker(id) {
    if (!pendPicker) return;
    if (id && pendPicker.id !== id) return;
    pendPicker = null;
    renderQuestions();
  }

  function classifyErrorText(j, action) {
    var p = normPartial(j && j.partial);
    if (p.notionPageId && !p.calendarEventId) {
      return "노션에는 들어갔는데 캘린더에 못 넣었어요. 다시 시도하면 캘린더만 다시 넣어요.";
    }
    if (p.calendarEventId && !p.notionPageId) {
      return "캘린더에는 들어갔는데 노션에 못 넣었어요. 다시 시도하면 노션만 다시 넣어요.";
    }
    if (action === "someday") return "「언젠가」로 저장하지 못했어요. 다시 시도해 주세요.";
    if (action === "idea") return "아이디어로 저장하지 못했어요. 다시 시도해 주세요.";
    return "저장하지 못했어요. 다시 시도해 주세요.";
  }

  /* 버튼 하나로 분류 — 성공하면 카드를 지우고, 실패하면 partial 을 남겨 재시도 */
  function classifyPending(id, action, date, time) {
    var p = findPending(id);
    if (!p || p.status === "busy" || busyIds[id]) return Promise.resolve(false);
    if (action === "schedule") {
      if (!validYmd(date)) { toast("날짜를 골라 주세요"); return Promise.resolve(false); }
      if (!validHm(time)) { toast("시간을 다시 골라 주세요"); return Promise.resolve(false); }
    }

    busyIds[id] = 1;
    p.status = "busy";
    p.error = "";
    p.action = action;
    if (action === "schedule") { p.date = date; p.time = String(time || ""); }
    savePending();
    renderQuestions();

    var body = { text: p.text, action: action };
    if (action === "schedule") {
      body.date = date;
      body.time = String(time || "");
      var pr = p.partial || {};
      if (pr.notionPageId || pr.calendarEventId) {
        body.partial = { notionPageId: pr.notionPageId || "", calendarEventId: pr.calendarEventId || "" };
      }
    }

    return postJson("/api/classify", body).then(function (j) {
      if (j && j.ok === true) {
        dropPending(id);
        toast(action === "schedule" ? "일정에 넣었어요"
          : action === "someday" ? "「언젠가」에 넣었어요" : "노션에 아이디어로 넣었어요");
        renderQuestions();
        renderHeader();
        if (action === "schedule") refreshAfterWrite();
        else if (isSaturday()) fetchSomeday(true);
        return true;
      }
      p.status = "error";
      p.partial = normPartial(j && j.partial);
      p.error = classifyErrorText(j, action);
      savePending();
      renderQuestions();
      return false;
    }).catch(function (err) {
      p.status = "error";
      p.partial = normPartial(null);
      p.error = (err && err.status === 401) ? "PIN 확인이 필요해요." : "연결하지 못했어요. 다시 시도해 주세요.";
      savePending();
      renderQuestions();
      if (err && err.status === 401) handleUnauthorized();
      return false;
    }).then(function (r) {
      delete busyIds[id];
      return r;
    });
  }

  function retryPending(id) {
    var p = findPending(id);
    if (!p || p.status === "busy" || busyIds[id]) return;
    if (p.action === "schedule" && !validYmd(p.date)) { openPendPicker(id); return; }
    classifyPending(id, p.action, p.date, p.time);
  }

  /* 분류 성공 뒤 오늘 일정·월간 달력을 바로 새로고침 */
  function refreshAfterWrite() {
    if (mode !== "cloud") return;
    cal.loaded = false;
    cal.error = null;
    fetchCalendar();
    fetchMonth(true);
  }

  /* ============================================================
     토요일 「주간 점검」 — 노션의 「언젠가」를 이번 주 일정으로
     ============================================================ */

  var week = { items: [], loaded: false, loading: false, error: null, fetchedAt: 0 };
  var weekPicker = null;      /* { id, title, date, time } */

  function isSaturday() {
    return weekdayOf(today || kstToday()) === 6;
  }

  function weekItems() {
    return week.items.slice().sort(function (a, b) {
      var x = a.createdAt || "", y = b.createdAt || "";
      if (x === y) return String(a.title).localeCompare(String(b.title));
      return x < y ? -1 : 1;
    });
  }

  function loadWeekCache() {
    var c = null;
    try { c = JSON.parse(lsGet(LS_WEEK) || "null"); } catch (e) { c = null; }
    if (!c || typeof c !== "object" || !Array.isArray(c.items)) return false;
    week.items = c.items.filter(function (x) { return x && x.id; }).map(function (x) {
      return {
        id: String(x.id), title: String(x.title || "(제목 없음)"), url: String(x.url || ""),
        createdAt: String(x.createdAt || ""), status: x.status === "error" ? "error" : "idle",
        error: String(x.error || ""), partial: normPartial(x.partial),
        date: String(x.date || ""), time: String(x.time || ""), action: "schedule"
      };
    });
    week.fetchedAt = toMs(c.fetchedAt) || 0;
    week.loaded = true;
    return true;
  }

  function saveWeekCache() {
    lsSet(LS_WEEK, JSON.stringify({ fetchedAt: week.fetchedAt, items: week.items }));
  }

  function fetchSomeday(force) {
    if (mode !== "cloud" || !pin) return Promise.resolve();
    if (week.loading) return Promise.resolve();
    if (!force && week.loaded && Date.now() - week.fetchedAt < 30000) { renderWeekly(); return Promise.resolve(); }
    week.loading = true;
    week.error = null;
    renderWeekly();
    return api("/api/someday").then(function (r) { return r.json(); }).then(function (j) {
      if (!j || j.ok !== true || !Array.isArray(j.items)) throw new Error("bad_someday");
      var failed = week.items.filter(function (x) { return x.status === "error"; });
      var out = [];
      j.items.forEach(function (x) {
        if (!x || !x.id) return;
        out.push({
          id: String(x.id), title: String(x.title || "(제목 없음)"), url: String(x.url || ""),
          createdAt: String(x.createdAt || ""), status: "idle", error: "",
          partial: normPartial(null), date: "", time: "", action: "schedule"
        });
      });
      /* 아직 캘린더에 못 넣은 항목은 서버 목록에서 빠져도 화면에 남겨 재시도 */
      failed.forEach(function (f) {
        if (!out.some(function (x) { return x.id === f.id; })) out.push(f);
      });
      week.items = out;
      week.loaded = true;
      week.loading = false;
      week.error = null;
      week.fetchedAt = Date.now();
      saveWeekCache();
      renderWeekly();
      queueHeightSync();
    }).catch(function (err) {
      week.loading = false;
      week.error = err;
      week.loaded = true;
      renderWeekly();
      if (err && err.status === 401) handleUnauthorized();
    });
  }

  function openWeekPicker(id) {
    var it = null;
    for (var i = 0; i < week.items.length; i++) {
      if (week.items[i].id === id) { it = week.items[i]; break; }
    }
    if (!it || it.status === "busy" || busyIds["w-" + id]) return;
    if (weekPicker && weekPicker.id === id) { weekPicker = null; renderWeekly(); return; }
    weekPicker = {
      id: id, title: it.title,
      date: validYmd(it.date) ? it.date : defaultPickDate(),
      time: validHm(it.time) && it.time ? it.time : ""
    };
    renderWeekly();
  }

  function cancelWeekPicker(id) {
    if (!weekPicker) return;
    if (id && weekPicker.id !== id) return;
    weekPicker = null;
    renderWeekly();
  }

  function scheduleSomeday(id, date, time) {
    var it = null;
    for (var i = 0; i < week.items.length; i++) {
      if (week.items[i].id === id) { it = week.items[i]; break; }
    }
    if (!it || it.status === "busy" || busyIds["w-" + id]) return Promise.resolve(false);
    if (!validYmd(date)) { toast("날짜를 골라 주세요"); return Promise.resolve(false); }
    if (!validHm(time)) { toast("시간을 다시 골라 주세요"); return Promise.resolve(false); }

    busyIds["w-" + id] = 1;
    it.status = "busy";
    it.error = "";
    it.date = date;
    it.time = String(time || "");
    renderWeekly();

    var body = { pageId: it.id, title: it.title, date: date, time: String(time || "") };
    var pr = it.partial || {};
    if (pr.notionUpdated || pr.calendarEventId) {
      body.partial = { notionUpdated: !!pr.notionUpdated, calendarEventId: pr.calendarEventId || "" };
    }

    return postJson("/api/someday/schedule", body).then(function (j) {
      if (j && j.ok === true) {
        week.items = week.items.filter(function (x) { return x.id !== id; });
        if (weekPicker && weekPicker.id === id) weekPicker = null;
        saveWeekCache();
        toast("이번 주 일정에 넣었어요");
        renderWeekly();
        refreshAfterWrite();
        return true;
      }
      it.status = "error";
      it.partial = normPartial(j && j.partial);
      if (it.partial.notionUpdated && !it.partial.calendarEventId) {
        it.error = "노션은 일정으로 바꿨는데 캘린더에 못 넣었어요. 다시 시도하면 캘린더만 다시 넣어요.";
      } else if (it.partial.calendarEventId && !it.partial.notionUpdated) {
        it.error = "캘린더에는 넣었는데 노션에 못 바꿨어요. 다시 시도하면 노션만 다시 바꿔요.";
      } else {
        it.error = "일정으로 바꾸지 못했어요. 다시 시도해 주세요.";
      }
      saveWeekCache();
      renderWeekly();
      return false;
    }).catch(function (err) {
      it.status = "error";
      it.error = (err && err.status === 401) ? "PIN 확인이 필요해요." : "연결하지 못했어요. 다시 시도해 주세요.";
      saveWeekCache();
      renderWeekly();
      if (err && err.status === 401) handleUnauthorized();
      return false;
    }).then(function (r) {
      delete busyIds["w-" + id];
      return r;
    });
  }

  function retrySomeday(id) {
    var it = null;
    for (var i = 0; i < week.items.length; i++) {
      if (week.items[i].id === id) { it = week.items[i]; break; }
    }
    if (!it || busyIds["w-" + id]) return;
    if (!validYmd(it.date)) { openWeekPicker(id); return; }
    scheduleSomeday(id, it.date, it.time);
  }

  /* ---- 확인 필요(questions) ---- */

  /* "날짜 정해서…" / "날짜 선택…" 선택지는 바로 제출하지 않고 날짜·시간 선택기를 펼칩니다 */
  var DATE_OPT_RE = /(날짜\s*정해서|날짜\s*선택)/;

  function isDateOption(text) {
    return DATE_OPT_RE.test(String(text == null ? "" : text));
  }

  /* 날짜 선택기 상태 — 한 번에 하나만 열립니다 */
  var askPicker = null;   /* { qid, opt, date: "YYYY-MM-DD", time: "HH:MM"|"" } */

  function defaultPickDate() { return kstToday(); }

  function validYmd(s) {
    s = String(s == null ? "" : s).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split("-"), y = +p[0], m = +p[1], d = +p[2];
    var t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }

  function validHm(s) {
    s = String(s == null ? "" : s).trim();
    if (!s) return true;                       /* 시간은 선택 */
    if (!/^\d{2}:\d{2}$/.test(s)) return false;
    var p = s.split(":"), h = +p[0], mi = +p[1];
    return h >= 0 && h < 24 && mi >= 0 && mi < 60;
  }

  /* 선택지 원문 + 날짜(+시간) → 답변 문구 "<선택지> · YYYY-MM-DD[ HH:MM]" */
  function datedAnswer(opt, date, time) {
    var o = String(opt == null ? "" : opt).trim();
    var d = String(date == null ? "" : date).trim();
    var t = String(time == null ? "" : time).trim();
    if (!o || !validYmd(d) || !validHm(t)) return "";
    return o + " · " + d + (t ? " " + t : "");
  }

  function openDatePicker(qid, opt) {
    opt = String(opt == null ? "" : opt);
    if (!qid || !isDateOption(opt)) return;
    if (askPicker && askPicker.qid === qid) {
      askPicker.opt = opt;                     /* 다른 날짜 선택지로 바꿔도 고른 날짜·시간은 유지 */
      renderQuestions();
      return;
    }
    askPicker = { qid: qid, opt: opt, date: defaultPickDate(), time: "" };
    renderQuestions();
  }

  function cancelDatePicker(qid) {
    if (!askPicker) return;
    if (qid && askPicker.qid !== qid) return;
    askPicker = null;
    renderQuestions();
  }

  function submitDatedAnswer(qid, date, time) {
    var opt = (askPicker && askPicker.qid === qid) ? askPicker.opt : "";
    if (!opt) return;
    var d = String(date == null ? "" : date).trim();
    var t = String(time == null ? "" : time).trim();
    if (!validYmd(d)) { toast("날짜를 골라 주세요"); focusDateField(); return; }
    if (!validHm(t)) { toast("시간을 다시 골라 주세요"); return; }
    var text = datedAnswer(opt, d, t);
    if (!text) { toast("날짜를 골라 주세요"); return; }
    askPicker = null;
    submitAnswer(qid, text);
  }

  function focusDateField() {
    var box = $("askList");
    if (!box || !box.querySelector) return;
    var el = box.querySelector('input[data-dfield="date"]');
    if (el && el.focus) el.focus();
  }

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
    if (askPicker && askPicker.qid === qid) askPicker = null;
    renderQuestions();
    renderHeader();
    schedulePush();
    toast("답했어요 · " + q.answer);
  }

  function pendingHtml(p) {
    var busy = p.status === "busy";
    var picker = (pendPicker && pendPicker.id === p.id) ? pendPicker : null;
    var dis = busy ? " disabled" : "";
    var html = '<div class="ask-item pend-item" data-pid="' + esc(p.id) + '">';
    html += '<div class="ask-title">' + esc(p.text) + '</div>';
    html += '<div class="pend-meta"><span class="t">' + esc(hm(iso(p.createdAt)) || "") + '</span>'
      + (busy ? '<span class="saving">저장 중…</span>' : '') + '</div>';
    html += '<div class="pend-opts">'
      + '<button class="opt' + (picker ? " on" : "") + '" type="button" data-pact="schedule"' + dis + '>언제 할거야?</button>'
      + '<button class="opt" type="button" data-pact="someday"' + dis + '>언젠가 해야지</button>'
      + '<button class="opt" type="button" data-pact="idea"' + dis + '>아이디어</button>'
      + '</div>';
    if (picker) {
      html += '<form class="ask-date" data-pform="' + esc(p.id) + '" autocomplete="off">'
        + '<div class="ask-date-row">'
        + '<label class="ask-date-field"><span>날짜</span>'
        + '<input type="date" data-dfield="date" value="' + esc(picker.date) + '" required aria-label="날짜">'
        + '</label>'
        + '<label class="ask-date-field"><span>시간 <em>선택</em></span>'
        + '<input type="time" data-dfield="time" value="' + esc(picker.time) + '" aria-label="시간(선택)">'
        + '</label>'
        + '</div>'
        + '<div class="ask-date-acts">'
        + '<button type="submit" class="ok">확인</button>'
        + '<button type="button" class="cancel" data-pcancel="' + esc(p.id) + '">취소</button>'
        + '</div>'
        + '</form>';
    }
    if (p.status === "error") {
      html += '<p class="pend-err">' + esc(p.error || "저장하지 못했어요. 다시 시도해 주세요.") + '</p>';
    }
    html += '<div class="pend-acts">';
    if (p.status === "error") {
      html += '<button class="mini" type="button" data-pretry="' + esc(p.id) + '">다시 시도</button>';
    }
    html += '<button class="mini ghost" type="button" data-pdel="' + esc(p.id) + '">지우기</button>';
    html += '</div></div>';
    return html;
  }

  function questionHtml(q) {
    var picker = (askPicker && askPicker.qid === q.id) ? askPicker : null;
    var html = '<div class="ask-item" data-qid="' + esc(q.id) + '">';
    if (q.text) html += '<div class="ask-title">' + esc(q.text) + '</div>';
    if (q.prompt) html += '<div class="ask-prompt">' + esc(q.prompt) + '</div>';
    if (q.options && q.options.length) {
      html += '<div class="ask-opts">';
      q.options.forEach(function (o) {
        var dateOpt = isDateOption(o);
        html += '<button class="opt' + (dateOpt && picker ? " on" : "") + '" type="button" data-opt="' + esc(o) + '"'
          + (dateOpt ? ' data-dateopt="1" aria-expanded="' + (picker ? "true" : "false") + '"' : "")
          + '>' + esc(o) + '</button>';
      });
      html += '</div>';
    }
    if (picker) {
      html += '<form class="ask-date" data-dform="' + esc(q.id) + '" autocomplete="off">'
        + '<div class="ask-date-row">'
        + '<label class="ask-date-field"><span>날짜</span>'
        + '<input type="date" data-dfield="date" value="' + esc(picker.date) + '" required aria-label="날짜">'
        + '</label>'
        + '<label class="ask-date-field"><span>시간 <em>선택</em></span>'
        + '<input type="time" data-dfield="time" value="' + esc(picker.time) + '" aria-label="시간(선택)">'
        + '</label>'
        + '</div>'
        + '<div class="ask-date-acts">'
        + '<button type="submit" class="ok">확인</button>'
        + '<button type="button" class="cancel" data-dcancel="' + esc(q.id) + '">취소</button>'
        + '</div>'
        + '</form>';
    }
    html += '<form class="ask-form" data-qform="' + esc(q.id) + '" autocomplete="off">'
      + '<input type="text" maxlength="200" enterkeyhint="done" placeholder="직접 입력" aria-label="답변 직접 입력">'
      + '<button type="submit">저장</button>'
      + '</form>';
    html += '</div>';
    return html;
  }

  function renderQuestions() {
    var card = $("askCard"), box = $("askList");
    if (!card || !box) return;
    var qs = openQuestions();
    var ps = pendingItems();
    /* 답이 이미 끝났거나 원격에서 사라진 질문의 선택기는 접습니다 */
    if (askPicker && !qs.some(function (q) { return q.id === askPicker.qid; })) askPicker = null;
    if (pendPicker && !ps.some(function (p) { return p.id === pendPicker.id; })) pendPicker = null;
    $("askCount").textContent = ps.length + qs.length;
    card.hidden = !(ps.length + qs.length);
    if (!ps.length && !qs.length) { box.innerHTML = ""; return; }

    var html = "";
    ps.forEach(function (p) { html += pendingHtml(p); });
    qs.forEach(function (q) { html += questionHtml(q); });
    box.innerHTML = html;
  }

  /* 토요일 「주간 점검」 카드 */
  function renderWeekly() {
    var card = $("weekCard");
    if (!card) return;
    if (!isSaturday()) { card.hidden = true; return; }
    card.hidden = false;

    var box = $("weekList");
    if (!box) return;
    var items = weekItems();
    var cnt = $("weekCount");
    if (cnt) cnt.textContent = items.length;

    if (mode !== "cloud") {
      box.innerHTML = '<p class="empty">PIN을 넣으면 노션의 「언젠가」 목록을 불러와요.</p>';
      return;
    }
    if (week.loading && !items.length) {
      box.innerHTML = '<p class="empty">불러오는 중…</p>';
      return;
    }
    if (week.error && !items.length) {
      box.innerHTML = '<p class="empty">' + (week.error.status === 401 ? "PIN 확인이 필요해요." : "목록을 불러오지 못했어요.")
        + '<br><span class="inline"><button class="mini" type="button" data-weekact="reload">다시 확인</button></span></p>';
      return;
    }
    if (!items.length) {
      box.innerHTML = '<p class="empty">밀려 있는 「언젠가」가 없어요. 이번 주는 깔끔해요.</p>';
      return;
    }

    var html = "";
    items.forEach(function (it) {
      var busy = it.status === "busy";
      var picker = (weekPicker && weekPicker.id === it.id) ? weekPicker : null;
      var dis = busy ? " disabled" : "";
      html += '<div class="ask-item week-item" data-wid="' + esc(it.id) + '">';
      html += '<div class="ask-title">' + esc(it.title) + '</div>';
      html += '<div class="pend-opts">'
        + '<button class="opt' + (picker ? " on" : "") + '" type="button" data-wact="schedule"' + dis + '>언제 할거야?</button>'
        + '</div>';
      if (picker) {
        html += '<form class="ask-date" data-wform="' + esc(it.id) + '" autocomplete="off">'
          + '<div class="ask-date-row">'
          + '<label class="ask-date-field"><span>날짜</span>'
          + '<input type="date" data-wfield="date" value="' + esc(picker.date) + '" required aria-label="날짜">'
          + '</label>'
          + '<label class="ask-date-field"><span>시간 <em>선택</em></span>'
          + '<input type="time" data-wfield="time" value="' + esc(picker.time) + '" aria-label="시간(선택)">'
          + '</label>'
          + '</div>'
          + '<div class="ask-date-acts">'
          + '<button type="submit" class="ok">확인</button>'
          + '<button type="button" class="cancel" data-wcancel="' + esc(it.id) + '">취소</button>'
          + '</div>'
          + '</form>';
      }
      if (it.status === "error") {
        html += '<p class="pend-err">' + esc(it.error || "일정으로 바꾸지 못했어요. 다시 시도해 주세요.") + '</p>';
        html += '<div class="pend-acts"><button class="mini" type="button" data-wretry="' + esc(it.id) + '">다시 시도</button></div>';
      }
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

  /* 월간 캘린더 상태 — 마지막으로 불러온 달을 localStorage 에 캐시합니다 */
  var calm = {
    month: "", events: [], byDate: {}, loaded: false, loading: false,
    error: null, fetchedAt: 0, from: "", to: "", selected: ""
  };

  /* ============================================================
     worker API — PIN 하나로 캘린더·드라이브에 접근 (구글 로그인 없음)
     ============================================================ */

  var pin = "";                  /* 사용자가 넣은 앱 PIN (localStorage) */
  var mode = "";                 /* "" | "cloud" */
  var lastError = "";

  function authError() {
    var e = new Error("unauthorized");
    e.status = 401;
    return e;
  }

  function api(path, opts) {
    opts = opts || {};
    if (!WORKER) return Promise.reject(new Error("no_worker"));
    var headers = { "X-App-Pin": pin };
    if (opts.body != null) headers["Content-Type"] = "application/json; charset=UTF-8";
    return fetch(WORKER + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body,
      cache: "no-store"
    }).then(function (r) {
      if (r.status === 401) throw authError();
      if (!r.ok) {
        var e = new Error("http_" + r.status);
        e.status = r.status;
        throw e;
      }
      return r;
    });
  }

  /* POST + JSON — 실패 응답(207·502)의 partial 도 읽어야 해서 api() 대신 직접 파싱합니다 */
  function postJson(path, body) {
    if (!WORKER) return Promise.reject(new Error("no_worker"));
    return fetch(WORKER + path, {
      method: "POST",
      headers: { "X-App-Pin": pin, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(body),
      cache: "no-store"
    }).then(function (r) {
      if (r.status === 401) throw authError();
      return r.text().then(function (txt) {
        var j = null;
        try { j = JSON.parse(txt); } catch (e) { j = null; }
        if (!j) {
          var err = new Error("http_" + r.status);
          err.status = r.status;
          throw err;
        }
        return j;
      });
    });
  }

  /* PIN 확인: /api/verify */
  function verifyPin(candidate) {
    if (!WORKER) return Promise.reject(new Error("no_worker"));
    return fetch(WORKER + "/api/verify", {
      method: "POST",
      headers: { "X-App-Pin": candidate },
      cache: "no-store"
    }).then(function (r) {
      if (r.status === 401) throw authError();
      if (!r.ok) throw new Error("http_" + r.status);
      return true;
    });
  }

  /* ============================================================
     calendar (worker /api/cal)
     ============================================================ */

  function fetchCalendar() {
    var date = today;
    cal.loading = true;
    cal.error = null;
    renderEvents();
    return api("/api/cal?date=" + encodeURIComponent(date)).then(function (r) { return r.json(); }).then(function (j) {
      var items = (j && j.events) || [];
      cal.events = items.map(function (e) {
        return {
          id: String(e.id || ""),
          summary: e.summary || "(제목 없음)",
          location: e.location || "",
          description: e.description || "",
          all_day: !!e.all_day,
          start: String(e.start || ""),
          end: String(e.end || "")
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
      if (err && err.status === 401) handleUnauthorized();
    });
  }

  /* ============================================================
     월간 캘린더 (worker /api/cal?from=&to=)
     ============================================================ */

  function normEvent(e) {
    if (!e || typeof e !== "object") return null;
    return {
      id: String(e.id || ""),
      summary: String(e.summary || "").trim() || "(제목 없음)",
      location: String(e.location || ""),
      description: String(e.description || ""),
      all_day: !!e.all_day,
      start: String(e.start || ""),
      end: String(e.end || "")
    };
  }

  /* 일정이 차지하는 날짜들.
     · 종일: start.date ~ (end.date - 1일). end.date 는 배타적 종료일이라 하루 뺍니다.
       end 가 없거나 start 와 같거나 그보다 이르면(하루짜리로 저장된 경우) 그날 하루만.
     · 시간 일정: 시작하는 날(KST) 하루. */
  function eventDates(ev) {
    if (!ev) return [];
    var s = String(ev.start || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return [];
    if (!ev.all_day) return [s];

    var e = String(ev.end || "").slice(0, 10);
    var last = s;
    if (/^\d{4}-\d{2}-\d{2}$/.test(e)) {
      var before = shiftDate(e, -1);
      if (before > s) last = before;
    }
    var out = [], d = s, guard = 0;
    while (d <= last && guard < 400) { out.push(d); d = shiftDate(d, 1); guard += 1; }
    return out;
  }

  /* 날짜별 일정 맵 — 하루 목록은 종일 먼저, 그 다음 시작 시각 순 */
  function mapEventsByDate(events) {
    var map = {};
    (events || []).forEach(function (ev) {
      eventDates(ev).forEach(function (d) {
        (map[d] || (map[d] = [])).push(ev);
      });
    });
    Object.keys(map).forEach(function (d) { map[d] = sortDayEvents(map[d]); });
    return map;
  }

  function sortDayEvents(list) {
    return (list || []).slice().sort(function (a, b) {
      var x = a.all_day ? 0 : 1, y = b.all_day ? 0 : 1;
      if (x !== y) return x - y;
      var s1 = String(a.start || ""), s2 = String(b.start || "");
      if (s1 !== s2) return s1 < s2 ? -1 : 1;
      return String(a.summary || "").localeCompare(String(b.summary || ""));
    });
  }

  function saveMonthCache() {
    try {
      localStorage.setItem(LS_CAL_CACHE, JSON.stringify({
        month: calm.month, from: calm.from, to: calm.to,
        fetchedAt: calm.fetchedAt, events: calm.events
      }));
    } catch (e) {}
  }

  function loadMonthCache() {
    var c = null;
    try { c = JSON.parse(lsGet(LS_CAL_CACHE) || "null"); } catch (e) { c = null; }
    if (!c || typeof c !== "object" || !/^\d{4}-\d{2}$/.test(String(c.month || ""))) return false;
    var evs = [];
    (Array.isArray(c.events) ? c.events : []).forEach(function (e) {
      var n = normEvent(e);
      if (n && n.id) evs.push(n);
    });
    calm.month = String(c.month);
    calm.events = evs;
    calm.byDate = mapEventsByDate(evs);
    calm.from = String(c.from || "");
    calm.to = String(c.to || "");
    calm.fetchedAt = toMs(c.fetchedAt) || 0;
    calm.loaded = true;
    calm.error = null;
    return true;
  }

  function fetchMonth(force) {
    if (mode !== "cloud") return Promise.resolve();
    var ym = calm.month || currentMonth();
    if (!force && calm.loading) return Promise.resolve();
    var grid = monthGrid(ym);
    calm.month = ym;
    calm.loading = true;
    calm.error = null;
    renderCalendar();
    return api("/api/cal?from=" + encodeURIComponent(grid.from) + "&to=" + encodeURIComponent(grid.to))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var evs = [];
        ((j && j.events) || []).forEach(function (e) {
          var n = normEvent(e);
          if (n && n.id) evs.push(n);
        });
        if (calm.month !== ym) { calm.loading = false; return; }
        calm.events = evs;
        calm.byDate = mapEventsByDate(evs);
        calm.loaded = true;
        calm.loading = false;
        calm.error = null;
        calm.fetchedAt = Date.now();
        calm.from = grid.from;
        calm.to = grid.to;
        saveMonthCache();
        renderCalendar();
        queueHeightSync();
      })
      .catch(function (err) {
        if (calm.month !== ym) { calm.loading = false; return; }
        calm.loading = false;
        calm.loaded = true;
        calm.error = err;
        renderCalendar();
        if (err && err.status === 401) handleUnauthorized();
      });
  }

  function ensureMonth(force) {
    if (mode !== "cloud") return;
    if (force || !calm.loaded || calm.month !== currentMonth() || Date.now() - calm.fetchedAt > 60000) {
      fetchMonth(!!force);
    }
  }

  /* ============================================================
     Drive 상태 파일 (worker /api/state)
     ============================================================ */

  function driveRead() {
    return api("/api/state").then(function (r) {
      if (r.headers.get("X-State-Empty") === "1") return null;
      return r.text();
    }).then(function (txt) {
      if (!txt) return null;
      try { return JSON.parse(txt); } catch (e) { return null; }
    });
  }

  function driveWrite(body) {
    return api("/api/state", {
      method: "PUT",
      body: body
    }).then(function () { return true; });
  }

  /* ============================================================
     sync orchestration
     ============================================================ */

  var sync = { state: "off", msg: "", lastAt: 0 };
  var pullPromise = null;
  var pushTimer = null;

  function setSync(state, msg) {
    sync.state = state;
    sync.msg = msg || "";
    renderChrome();
  }

  function syncFailureState(err) {
    if (!err) return "error";
    if (err.message === "no_worker") return "noauth";
    if (err.status === 401) return "noauth";
    return "error";
  }

  function fullSync() {
    if (mode !== "cloud") return Promise.resolve();
    if (pullPromise) return pullPromise;
    setSync("syncing");
    pullPromise = driveRead().then(function (remote) {
      /* 빈 응답({} 또는 데이터 키가 없는 객체)은 원격 파일이 없는 것으로 보고,
         로컬 수집함을 지우지 않습니다. */
      if (remote && isEmptyRemote(remote)) remote = null;

      var remotePayload = remote ? serializeDb(normalizeDb(remote)) : null;
      db = remote ? mergeDb(db, remote) : normalizeDb(db);

      /* 올릴 내용이 원격에 이미 있는 그대로면 PUT 을 건너뜁니다. */
      var changed = !remotePayload ||
        contentSignature(serializeDb(db)) !== contentSignature(remotePayload);

      if (!changed) {
        db.updatedAt = toMs(remotePayload.updatedAt) || db.updatedAt;
        persistDb();
        saveBase(remotePayload);              /* 실제로 받은 원격 내용을 base 로 */
        return false;
      }

      db.updatedAt = stamp();
      var body = JSON.stringify(serializeDb(db));
      persistDb();
      return driveWrite(body).then(function () {
        saveBase(JSON.parse(body));           /* 실제로 올린 본문을 base 로 */
        return true;
      });
    }).then(function () {
      sync.lastAt = Date.now();
      setSync("idle");
      renderAll();
    }).catch(function (err) {
      console.warn("[inbox] sync failed", err);
      setSync(syncFailureState(err), err && err.message);
      if (err && err.status === 401) handleUnauthorized();
    }).then(function () {
      pullPromise = null;
    });
    return pullPromise;
  }

  function schedulePush() {
    if (mode !== "cloud" || !pin) return;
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
    renderWeekly();
    renderInbox();
    renderEvents();
    renderCalendar();
    renderChrome();
    queueHeightSync();
  }

  function renderHeader() {
    var dl = $("dateLabel");
    if (dl) dl.textContent = dateLabel(today);
    var cl = $("calDateLabel");
    if (cl) cl.textContent = dateLabel(today);
    var n = pendingItems().length + openQuestions().length;
    var sl = $("subLabel");
    if (sl) sl.textContent = n
      ? "확인 필요 " + n + "건 · 버튼으로 바로 노션·캘린더에 넣어요"
      : "떠오르는 대로 적으면 바로 정리할 수 있어요";
  }

  function renderChrome() {
    var connected = mode === "cloud";
    var connectBtn = $("connectBtn");
    if (connectBtn) connectBtn.hidden = connected;
    $("refreshBtn").hidden = !connected;

    var pill = $("syncPill"), txt = $("syncText");
    pill.className = "sync-pill";
    if (!connected) {
      txt.textContent = "PIN 필요";
      return;
    }
    if (sync.state === "syncing") { pill.classList.add("busy"); txt.textContent = "동기화 중…"; return; }
    if (sync.state === "idle") { pill.classList.add("on"); txt.textContent = "동기화됨 · " + ago(sync.lastAt); return; }
    if (sync.state === "noauth") { pill.classList.add("warn"); txt.textContent = "PIN 확인이 필요해요"; return; }
    if (sync.state === "error") { pill.classList.add("warn"); txt.textContent = "동기화 오류 · 다시 시도"; return; }
    txt.textContent = "동기화 준비";
  }

  function renderInbox() {
    var box = $("inboxList");
    var items = inboxItems();
    $("inboxCount").textContent = items.length;

    if (!items.length) {
      box.innerHTML = '<p class="empty">여기엔 남은 게 없어요.<br>위 칸에 적으면 「확인 필요」에 바로 떠요.</p>';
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

  /* ---- 월간 달력 렌더 ---- */

  function renderCalendar() {
    var ym = calm.month || currentMonth();
    calm.month = ym;
    if (!calm.selected || calm.selected.slice(0, 7) !== ym) {
      calm.selected = (ym === currentMonth()) ? kstToday() : ym + "-01";
    }

    var title = $("calMonth");
    if (title) title.textContent = monthTitle(ym);

    var grid = monthGrid(ym);
    var gridEl = $("calGrid");
    if (gridEl) {
      var html = "", d = grid.from, guard = 0;
      while (d <= grid.to && guard < 42) {
        var n = (calm.byDate[d] || []).length;
        var cls = "cal-cell";
        if (d.slice(0, 7) !== ym) cls += " out";
        if (d === today) cls += " today";
        if (d === calm.selected) cls += " sel";
        var dots = "";
        if (n) {
          var k = Math.min(3, n);
          dots = '<span class="cal-dots">';
          for (var i = 0; i < k; i++) dots += "<i></i>";
          dots += "</span>";
        }
        html += '<button class="' + cls + '" type="button" data-date="' + d + '"'
          + ' aria-label="' + esc(dateLabel(d)) + (n ? " · 일정 " + n + "개" : "") + '"'
          + (d === calm.selected ? ' aria-pressed="true"' : '') + '>'
          + '<span class="cal-num">' + (+d.slice(8, 10)) + '</span>' + dots + '</button>';
        d = shiftDate(d, 1);
        guard += 1;
      }
      gridEl.innerHTML = html;
    }

    var status = "";
    if (mode !== "cloud") status = "PIN을 넣으면 달력이 채워져요";
    else if (calm.loading && !calm.events.length) status = "일정을 불러오는 중…";
    else if (calm.error) {
      if (calm.error.status === 401) status = "PIN 확인이 필요해요";
      else if (calm.events.length) status = "일정을 불러오지 못했어요 · 저장된 내용을 보여 드려요";
      else status = "일정을 불러오지 못했어요 · 연결되면 다시 채워요";
    }
    else if (calm.loaded && !calm.events.length) status = "이 달에는 등록된 일정이 없어요";
    var statusEl = $("calStatus");
    if (statusEl) statusEl.textContent = status;

    var sel = calm.selected;
    var lbl = $("calSelLabel");
    if (lbl) lbl.textContent = sel ? dateLabel(sel) : "날짜";

    var list = calm.byDate[sel] || [];
    var cnt = $("calSelCount");
    if (cnt) cnt.textContent = list.length;

    var box = $("calDayList");
    if (!box) return;
    if (mode === "cloud" && !calm.loaded) {
      box.innerHTML = '<p class="empty">불러오는 중…</p>';
      return;
    }
    if (calm.loading && !calm.events.length) {
      box.innerHTML = '<p class="empty">불러오는 중…</p>';
      return;
    }
    if (!list.length) {
      box.innerHTML = '<p class="empty">이 날은 일정이 없어요</p>';
      return;
    }
    var rows = "";
    list.forEach(function (ev) {
      var t = "";
      if (ev.all_day) {
        t = '<b>종일</b>';
      } else {
        var a = hm(ev.start), b = hm(ev.end);
        t = "<b>" + esc(a || "") + "</b>" + (b && b !== a ? "<i>–" + esc(b) + "</i>" : "");
      }
      rows += '<div class="ev' + (ev.all_day ? " allday" : "") + '">'
        + '<span class="ev-t">' + t + '</span>'
        + '<div class="ev-body"><div class="ev-title">' + esc(ev.summary) + '</div>'
        + (ev.location ? '<div class="ev-meta">' + esc(ev.location) + '</div>' : "")
        + '</div></div>';
    });
    box.innerHTML = rows;
  }

  function renderEvents() {
    var box = $("eventList");
    var list = cal.events.slice().sort(function (a, b) {
      var x = a.all_day ? 0 : 1, y = b.all_day ? 0 : 1;
      if (x !== y) return x - y;
      return String(a.start || "").localeCompare(String(b.start || ""));
    });
    $("calCount").textContent = list.length;

    if (mode !== "cloud") {
      box.innerHTML = '<p class="empty">PIN을 넣으면 오늘 일정이 여기에 보여요.</p>';
      return;
    }
    if (cal.loading) {
      box.innerHTML = '<p class="empty">오늘 일정을 불러오는 중…</p>';
      return;
    }
    if (cal.error) {
      var msg = (cal.error.status === 401)
        ? "PIN 확인이 필요해요."
        : "일정을 불러오지 못했어요.";
      box.innerHTML = '<p class="empty">' + esc(msg)
        + '<br><span class="inline"><button class="mini" type="button" data-act="reconnect">다시 확인</button></span></p>';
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
    addPending(v.replace(/[ \t]*\n[ \t]*/g, " "));
    el.value = "";
    autosize();
    renderQuestions();
    renderHeader();
    fade($("askList"));
    queueHeightSync();
    try { el.focus(); } catch (e) {}
  }

  /* ============================================================
     gate (앱 PIN)
     ============================================================ */

  var gateBusy = false;

  function gateMessage() {
    var msg = $("gateMsg"), fine = $("gateFine");
    if (msg) msg.innerHTML = "한 번만 <b>앱 PIN</b>을 넣으면, 그 뒤로는 묻지 않고 바로 열립니다. "
      + "적은 글은 이 기기에 남고, 버튼을 누르면 노션·구글 캘린더로 바로 들어갑니다.";
    if (fine) fine.textContent = "구글·노션 로그인은 필요 없습니다. PIN은 이 기기에만 저장됩니다.";
  }

  function openGate() {
    var err = $("gateErr");
    if (err) { err.classList.remove("show"); err.textContent = ""; }
    gateMessage();
    $("gate").hidden = false;
    var input = $("pinInput");
    if (input) { input.value = ""; setTimeout(function () { try { input.focus(); } catch (e) {} }, 60); }
  }

  function closeGate() {
    $("gate").hidden = true;
  }

  function gateError(msg) {
    var el = $("gateErr");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
  }

  function resetCal() {
    cal.loaded = false;
    cal.error = null;
    cal.events = [];
    calm.loaded = false;
    calm.error = null;
    calm.events = [];
    calm.byDate = {};
  }

  function refreshAll(force) {
    if (mode !== "cloud") { openGate(); return Promise.resolve(); }
    if (force) { cal.loaded = false; cal.error = null; }
    var p = fetchCalendar();
    var q = fullSync();
    var jobs = [p, q];
    if (force || pager.index === 1 || !calm.loaded || Date.now() - calm.fetchedAt > 300000) {
      jobs.push(fetchMonth(!!force));
    }
    if (isSaturday()) jobs.push(fetchSomeday(!!force));
    return Promise.all(jobs);
  }

  /* PIN이 저장돼 있는데 서버가 401을 주면: 저장된 PIN을 비우고 게이트를 띄웁니다 */
  function handleUnauthorized() {
    if (mode !== "cloud") return;
    pin = "";
    lsSet(LS_PIN, "");
    setSync("noauth");
    lastError = "unauthorized";
    openGate();
    gateError("PIN이 맞지 않아 다시 넣어야 해요.");
  }

  function submitPin() {
    if (gateBusy) return;
    var input = $("pinInput");
    var btn = $("pinBtn");
    var value = String(input ? input.value : "").trim();
    if (!value) { gateError("PIN을 입력해 주세요."); return; }
    if (!WORKER) { gateError("앱 설정(config.js)에 서버 주소(workerUrl)가 없어요."); return; }

    gateBusy = true;
    if (btn) { btn.disabled = true; btn.textContent = "확인 중…"; }
    verifyPin(value).then(function () {
      pin = value;
      lsSet(LS_PIN, pin);
      mode = "cloud";
      lsSet(LS_MODE, "cloud");
      gateBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = "들어가기"; }
      closeGate();
      resetCal();
      renderChrome();
      renderAll();
      refreshAll(true);
      try { $("captureInput").focus(); } catch (e) {}
    }).catch(function (err) {
      gateBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = "들어가기"; }
      if (err && err.status === 401) gateError("PIN이 맞지 않아요. 다시 확인해 주세요.");
      else if (err && err.message === "no_worker") gateError("서버 주소가 설정되지 않았어요.");
      else gateError("확인하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.");
    });
  }

  /* ============================================================
     swipe pager — 수집함(왼쪽) ⇄ 달력(오른쪽)
     ============================================================ */

  var pager = { index: 0 };
  var swipe = { on: false, axis: "", x0: 0, y0: 0, dx: 0, t0: 0 };

  function paneEl(i) { return i === 1 ? $("paneCal") : $("paneHome"); }

  /* 지금 보이는 페이지만큼만 높이를 잡아, 짧은 쪽에서 빈 공간이 남지 않게 */
  function syncPagerHeight() {
    var box = $("pager");
    if (!box || !box.style) return;
    var active = paneEl(pager.index);
    if (!active || !active.offsetHeight) return;
    var h = active.offsetHeight + "px";
    if (box.style.height !== h) box.style.height = h;
  }

  /* 글꼴·줄바꿈·목록 길이 때문에 높이가 늦게 바뀌는 경우까지 따라가기 */
  function queueHeightSync() {
    syncPagerHeight();
    clearTimeout(queueHeightSync._t);
    queueHeightSync._t = setTimeout(syncPagerHeight, 140);
  }

  function applyDrag(dx) {
    var track = $("pagerTrack");
    if (!track) return;
    var w = ($("pager") && $("pager").clientWidth) || 0;
    track.style.transition = "none";
    track.style.transform = "translate3d(" + Math.round(-pager.index * w + dx) + "px,0,0)";
  }

  function setPage(i, animate) {
    var n = i === 1 ? 1 : 0;
    var changed = n !== pager.index;
    pager.index = n;

    var track = $("pagerTrack");
    if (track) {
      if (animate === false) track.style.transition = "none";
      track.style.transform = "translate3d(-" + (n * 100) + "%,0,0)";
      if (animate === false) {
        void track.offsetWidth;
        track.style.transition = "";
      }
    }
    var box = $("pager");
    if (box && box.classList) box.classList.remove("drag");

    var tabs = [$("tabHome"), $("tabCal")];
    for (var k = 0; k < tabs.length; k++) {
      var t = tabs[k];
      if (!t) continue;
      if (t.classList) t.classList.toggle("on", k === n);
      if (t.setAttribute) t.setAttribute("aria-selected", k === n ? "true" : "false");
    }

    syncPagerHeight();
    if (n === 1) ensureMonth(false);
    if (changed) {
      try { if (window.scrollY > 0) window.scrollTo(0, 0); } catch (e) {}
    }
  }

  function endSwipe() {
    if (!swipe.on) return;
    var wasX = swipe.axis === "x";
    var dx = swipe.dx || 0;
    var dt = Math.max(1, Date.now() - swipe.t0);
    var v = dx / dt;
    var w = ($("pager") && $("pager").clientWidth) || 1;
    swipe.on = false;
    swipe.axis = "";
    swipe.dx = 0;
    var track = $("pagerTrack");
    if (track) track.style.transition = "";
    if (!wasX) return;
    var target = pager.index;
    if (dx < 0 && (-dx > w * 0.2 || v < -0.3)) target = pager.index + 1;
    else if (dx > 0 && (dx > w * 0.2 || v > 0.3)) target = pager.index - 1;
    setPage(target, true);
  }

  function initPager() {
    var box = $("pager");
    if (box) {
      box.addEventListener("touchstart", function (e) {
        if (!e.touches || e.touches.length !== 1) return;
        var t = e.touches[0];
        swipe.on = true;
        swipe.axis = "";
        swipe.dx = 0;
        swipe.x0 = t.clientX;
        swipe.y0 = t.clientY;
        swipe.t0 = Date.now();
      }, { passive: true });

      box.addEventListener("touchmove", function (e) {
        if (!swipe.on || !e.touches || e.touches.length !== 1) return;
        var t = e.touches[0];
        var dx = t.clientX - swipe.x0;
        var dy = t.clientY - swipe.y0;
        if (!swipe.axis) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          swipe.axis = (Math.abs(dx) > Math.abs(dy) * 1.15) ? "x" : "y";
          if (swipe.axis !== "x") { swipe.on = false; return; }
          if (box.classList) box.classList.add("drag");
        }
        if (swipe.axis !== "x") return;
        if (e.cancelable) e.preventDefault();
        var w = box.clientWidth || 1;
        var d = dx;
        if ((pager.index === 0 && d > 0) || (pager.index === 1 && d < 0)) d *= 0.34;
        swipe.dx = d;
        applyDrag(d);
      }, { passive: false });

      box.addEventListener("touchend", endSwipe);
      box.addEventListener("touchcancel", endSwipe);
    }

    var tHome = $("tabHome"), tCal = $("tabCal");
    if (tHome) tHome.addEventListener("click", function () { setPage(0, true); });
    if (tCal) tCal.addEventListener("click", function () { setPage(1, true); });

    /* 목록이 늘거나 줄어도 클립되지 않게 높이를 계속 맞춥니다 */
    if (typeof ResizeObserver === "function") {
      var ro = new ResizeObserver(function () { syncPagerHeight(); });
      var ph = $("paneHome"), pc = $("paneCal");
      if (ph) ro.observe(ph);
      if (pc) ro.observe(pc);
    }
  }

  window.addEventListener("resize", function () { syncPagerHeight(); });
  window.addEventListener("orientationchange", function () { setTimeout(syncPagerHeight, 250); });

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
      var pick = e.target.closest ? e.target.closest.bind(e.target) : null;
      /* 즉시 분류 카드 — 세 버튼 */
      var pdel = pick ? pick("button[data-pdel]") : null;
      if (pdel) {
        var did = pdel.getAttribute("data-pdel");
        if (did) { dropPending(did); renderQuestions(); renderHeader(); queueHeightSync(); toast("지웠어요"); }
        return;
      }
      var pretry = pick ? pick("button[data-pretry]") : null;
      if (pretry) { retryPending(pretry.getAttribute("data-pretry")); return; }
      var pcancel = pick ? pick("button[data-pcancel]") : null;
      if (pcancel) { cancelPendPicker(pcancel.getAttribute("data-pcancel")); return; }
      var pact = pick ? pick("button[data-pact]") : null;
      if (pact) {
        var pcard = pact.closest ? pact.closest(".ask-item") : null;
        var pid = pcard && pcard.getAttribute("data-pid");
        if (!pid) return;
        var act = pact.getAttribute("data-pact") || "";
        if (act === "schedule") { openPendPicker(pid); return; }
        classifyPending(pid, act, "", "");
        return;
      }

      /* 날짜 선택기 취소 */
      var cancel = e.target.closest ? e.target.closest("button[data-dcancel]") : null;
      if (cancel) {
        cancelDatePicker(cancel.getAttribute("data-dcancel"));
        return;
      }
      var b = e.target.closest ? e.target.closest("button[data-opt]") : null;
      if (!b) return;
      var card = b.closest(".ask-item");
      var qid = card && card.getAttribute("data-qid");
      if (!qid) return;
      var opt = b.getAttribute("data-opt") || "";
      /* "날짜 정해서…"는 바로 제출하지 않고 날짜·시간 선택기를 펼칩니다 */
      if (isDateOption(opt)) { openDatePicker(qid, opt); return; }
      submitAnswer(qid, opt);
    });

    /* 선택기를 다시 그려도 고른 날짜·시간을 잃지 않게 상태에 적어 둡니다
       (iOS 사파리는 날짜·시간 입력에서 change 만 보내는 경우가 있습니다) */
    function rememberPick(e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var field = t.getAttribute("data-dfield") || t.getAttribute("data-wfield");
      if (!field) return;
      var pf = t.closest ? t.closest("form[data-pform]") : null;
      if (pf && pendPicker && pf.getAttribute("data-pform") === pendPicker.id) {
        if (field === "date") pendPicker.date = t.value;
        else if (field === "time") pendPicker.time = t.value;
        return;
      }
      var f = t.closest ? t.closest("form[data-dform]") : null;
      if (!f || !askPicker || f.getAttribute("data-dform") !== askPicker.qid) return;
      if (field === "date") askPicker.date = t.value;
      else if (field === "time") askPicker.time = t.value;
    }
    askBox.addEventListener("input", rememberPick);
    askBox.addEventListener("change", rememberPick);

    askBox.addEventListener("submit", function (e) {
      var pf = e.target.closest ? e.target.closest("form[data-pform]") : null;
      if (pf) {
        e.preventDefault();
        var pid = pf.getAttribute("data-pform");
        var pdi = pf.querySelector('input[data-dfield="date"]');
        var pti = pf.querySelector('input[data-dfield="time"]');
        var pd = pdi ? pdi.value : "";
        var pt = pti ? pti.value : "";
        var p = findPending(pid);
        if (p) { p.date = pd; p.time = pt; }
        pendPicker = null;
        classifyPending(pid, "schedule", pd, pt);
        return;
      }
      var df = e.target.closest ? e.target.closest("form[data-dform]") : null;
      if (df) {
        e.preventDefault();
        var dq = df.getAttribute("data-dform");
        var di = df.querySelector('input[data-dfield="date"]');
        var ti = df.querySelector('input[data-dfield="time"]');
        submitDatedAnswer(dq, di ? di.value : "", ti ? ti.value : "");
        return;
      }
      var f = e.target.closest ? e.target.closest("form[data-qform]") : null;
      if (!f) return;
      e.preventDefault();
      var qid = f.getAttribute("data-qform");
      var input = f.querySelector("input");
      submitAnswer(qid, input ? input.value : "");
    });
  }

  /* ---- 토요일 주간 점검 ---- */
  var weekBox = $("weekList");
  if (weekBox) {
    weekBox.addEventListener("click", function (e) {
      var pick = e.target.closest ? e.target.closest.bind(e.target) : null;
      var reload = pick ? pick("button[data-weekact='reload']") : null;
      if (reload) { fetchSomeday(true); return; }
      var wretry = pick ? pick("button[data-wretry]") : null;
      if (wretry) { retrySomeday(wretry.getAttribute("data-wretry")); return; }
      var wcancel = pick ? pick("button[data-wcancel]") : null;
      if (wcancel) { cancelWeekPicker(wcancel.getAttribute("data-wcancel")); return; }
      var b = pick ? pick("button[data-wact]") : null;
      if (!b) return;
      var item = b.closest(".ask-item");
      var wid = item && item.getAttribute("data-wid");
      if (wid) openWeekPicker(wid);
    });

    weekBox.addEventListener("input", function (e) {
      var t = e.target;
      if (!t || !t.getAttribute || !weekPicker) return;
      var f = t.closest ? t.closest("form[data-wform]") : null;
      if (!f || f.getAttribute("data-wform") !== weekPicker.id) return;
      var field = t.getAttribute("data-wfield");
      if (field === "date") weekPicker.date = t.value;
      else if (field === "time") weekPicker.time = t.value;
    });

    weekBox.addEventListener("change", function (e) {
      var t = e.target;
      if (!t || !t.getAttribute || !weekPicker) return;
      var f = t.closest ? t.closest("form[data-wform]") : null;
      if (!f || f.getAttribute("data-wform") !== weekPicker.id) return;
      var field = t.getAttribute("data-wfield");
      if (field === "date") weekPicker.date = t.value;
      else if (field === "time") weekPicker.time = t.value;
    });

    weekBox.addEventListener("submit", function (e) {
      var f = e.target.closest ? e.target.closest("form[data-wform]") : null;
      if (!f) return;
      e.preventDefault();
      var wid = f.getAttribute("data-wform");
      var di = f.querySelector('input[data-wfield="date"]');
      var ti = f.querySelector('input[data-wfield="time"]');
      var d = di ? di.value : "";
      var t = ti ? ti.value : "";
      var it = null;
      for (var i = 0; i < week.items.length; i++) {
        if (week.items[i].id === wid) { it = week.items[i]; break; }
      }
      if (it) { it.date = d; it.time = t; }
      weekPicker = null;
      scheduleSomeday(wid, d, t);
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
      if (!pin) { openGate(); return; }
      resetCal();
      refreshAll(true).catch(function () {});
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

  var connectBtn = $("connectBtn");
  if (connectBtn) connectBtn.addEventListener("click", openGate);

  $("syncPill").addEventListener("click", function () {
    if (mode !== "cloud" || sync.state === "noauth") { openGate(); return; }
    refreshAll(false);
  });

  $("pinBtn").addEventListener("click", submitPin);
  $("pinInput").addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    submitPin();
  });

  /* ---- 월간 달력 조작 ---- */

  function selectDate(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ""))) return;
    var ym = d.slice(0, 7);
    if (ym !== calm.month) {
      calm.month = ym;
      calm.selected = d;
      calm.events = [];
      calm.byDate = {};
      calm.loaded = false;
      calm.error = null;
      renderCalendar();
      queueHeightSync();
      fetchMonth(false);
      return;
    }
    calm.selected = d;
    renderCalendar();
    queueHeightSync();
  }

  function goMonth(n) {
    calm.month = addMonths(calm.month || currentMonth(), n);
    calm.selected = (calm.month === currentMonth()) ? kstToday() : calm.month + "-01";
    calm.events = [];
    calm.byDate = {};
    calm.loaded = false;
    calm.error = null;
    renderCalendar();
    queueHeightSync();
    fetchMonth(true);
  }

  function goToday() {
    var ym = currentMonth();
    var g = monthGrid(ym);
    calm.month = ym;
    calm.selected = kstToday();
    if (calm.loaded && calm.from === g.from && calm.to === g.to) {
      renderCalendar();
      queueHeightSync();
      return;
    }
    calm.events = [];
    calm.byDate = {};
    calm.loaded = false;
    calm.error = null;
    renderCalendar();
    queueHeightSync();
    fetchMonth(true);
  }

  var calGridEl = $("calGrid");
  if (calGridEl) {
    calGridEl.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button[data-date]") : null;
      if (!b) return;
      selectDate(b.getAttribute("data-date"));
    });
  }
  if ($("calPrev")) $("calPrev").addEventListener("click", function () { goMonth(-1); });
  if ($("calNext")) $("calNext").addEventListener("click", function () { goMonth(1); });
  if ($("calToday")) $("calToday").addEventListener("click", goToday);

  /* date rollover + refresh on return */

  setInterval(function () {
    var t = kstToday();
    if (t !== today) {
      today = t;
      resetCal();
      renderAll();
      if (mode === "cloud") refreshAll(true);
    }
  }, 30000);

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") return;
    if (mode !== "cloud") return;
    if (Date.now() - cal.fetchedAt > 60000) refreshAll(false);
    else if (pager.index === 1) ensureMonth(false);
  });

  window.addEventListener("online", function () {
    if (mode === "cloud" && sync.state !== "idle") refreshAll(false);
  });

  /* ============================================================
     boot
     ============================================================ */

  loadDb();
  loadBase();
  loadPending();
  loadWeekCache();
  if (!calm.month) calm.month = currentMonth();
  loadMonthCache();
  /* 달이 바뀌었으면 늘 오늘 기준 달로 열립니다(기본 선택: 오늘). */
  if (calm.month !== currentMonth()) {
    calm.month = currentMonth();
    calm.events = [];
    calm.byDate = {};
    calm.loaded = false;
    calm.error = null;
    calm.fetchedAt = 0;
    calm.from = "";
    calm.to = "";
  }
  calm.selected = kstToday();
  renderAll();
  autosize();
  initPager();
  setPage(0, false);
  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener("loadingdone", function () { syncPagerHeight(); });
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }

  /* 예전 구글 로그인 흔적 정리 (이 버전은 구글 토큰을 쓰지 않습니다) */
  lsDel(LS_LEGACY_SESSION);
  lsDel(LS_LEGACY_TOKEN);
  lsDel(LS_LEGACY_TOKEN_EXP);

  pin = lsGet(LS_PIN) || "";
  mode = String(lsGet(LS_MODE) || "");
  if (mode === "google") mode = "cloud";            /* 예전 저장값 */
  if (mode && mode !== "cloud") mode = "";       /* 예전 "local" 저장값도 게이트로 */

  if (mode === "cloud" && pin) {
    renderChrome();
    refreshAll(true);
  } else {
    openGate();
  }

  /* 마지막으로 본 달을 다시 그리기만 해도 달력은 보입니다(오프라인 포함) */
  renderCalendar();
  syncPagerHeight();
})();
