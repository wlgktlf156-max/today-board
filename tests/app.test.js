/* today-board/app.js 단위 테스트 — 의존성 없이 순수 node 로 실행합니다.
 *
 *   node tests/app.test.js
 *
 * 실제 app.js 를 가짜 DOM·가짜 fetch 위에서 그대로 실행하고, 파일 끝에 테스트용
 * 훅을 덧붙여 내부 함수를 부릅니다. 검사 항목:
 *   1) 날짜 선택기 — 열림 / 취소 / 확인 제출 형식 / 날짜 필수 / 일반 선택지 원클릭
 *   2) 기존 방어 로직 회귀 — 삭제 딱지, 빈 원격 방어, 불필요한 PUT 생략, base 정합성
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

const SRC = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const WORKER = "https://worker.test";

const IDS = ["toast", "dateLabel", "subLabel", "connectBtn", "refreshBtn", "syncPill", "syncText",
  "inboxList", "inboxCount", "calCount", "eventList", "askCard", "askList", "askCount",
  "weekCard", "weekList", "weekCount",
  "captureForm", "captureInput", "captureBtn", "gate", "gateMsg", "gateErr", "gateFine",
  "pinInput", "pinBtn"];

function makeEl(id) {
  return {
    id, textContent: "", innerHTML: "", className: "", hidden: false, value: "",
    style: {}, scrollHeight: 0, offsetWidth: 0, parentNode: null,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, focus() {}, querySelector() { return null; },
    getAttribute() { return null; }, closest() { return null; }
  };
}

function makeRes(body, opts) {
  opts = opts || {};
  const status = opts.status || 200;
  return {
    status, ok: status < 400,
    headers: { get: (h) => (opts.headers && (opts.headers[h] || opts.headers[h.toLowerCase()])) || null },
    text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)),
    json: () => Promise.resolve(typeof body === "string" ? JSON.parse(body) : body)
  };
}

const HOOK = `
  window.__tb = {
    mergeDb: mergeDb, normalizeDb: normalizeDb, serializeDb: serializeDb,
    markDeleted: markDeleted, removeItem: removeItem, addItem: addItem,
    getDb: function () { return db; },
    setDb: function (x) { db = normalizeDb(x); },
    clearBase: function () { baseIds = { inbox: {}, done: {}, questions: {} }; },
    saveBase: saveBase, loadBase: loadBase,
    fullSync: fullSync,
    contentSignature: contentSignature,
    isEmptyRemote: isEmptyRemote,
    setMode: function (m) { mode = m; },
    setPin: function (p) { pin = p; },
    getBase: function () { return baseIds; },
    /* 날짜 선택기 */
    renderQuestions: renderQuestions,
    getPicker: function () { return askPicker; },
    openDatePicker: openDatePicker,
    cancelDatePicker: cancelDatePicker,
    submitDatedAnswer: submitDatedAnswer,
    submitAnswer: submitAnswer,
    isDateOption: isDateOption,
    datedAnswer: datedAnswer,
    validYmd: validYmd,
    validHm: validHm,
    kstToday: kstToday,
    /* 월간 달력 */
    monthGrid: monthGrid, monthLast: monthLast, addMonths: addMonths, monthTitle: monthTitle,
    eventDates: eventDates, mapEventsByDate: mapEventsByDate, sortDayEvents: sortDayEvents,
    normEvent: normEvent, renderCalendar: renderCalendar,
    saveMonthCache: saveMonthCache, loadMonthCache: loadMonthCache,
    getCalm: function () { return calm; },
    setCalm: function (x) { calm = x; },
    selectDate: selectDate,
    goMonth: goMonth, goToday: goToday,
    setPage: setPage, getPager: function () { return pager; },
    /* 3버튼 즉시 분류 */
    addPending: addPending, pendingItems: pendingItems, findPending: findPending,
    classifyPending: classifyPending, retryPending: retryPending,
    openPendPicker: openPendPicker, cancelPendPicker: cancelPendPicker,
    getPendPicker: function () { return pendPicker; },
    setPending: function (x) { pending = x; savePending(); },
    loadPending: loadPending, submitCapture: submitCapture,
    /* 토요일 주간 점검 */
    renderWeekly: renderWeekly, fetchSomeday: fetchSomeday, scheduleSomeday: scheduleSomeday,
    openWeekPicker: openWeekPicker, retrySomeday: retrySomeday,
    getWeek: function () { return week; }, setWeek: function (x) { week = x; },
    getWeekPicker: function () { return weekPicker; },
    isSaturday: isSaturday, weekdayOf: weekdayOf,
    setToday: function (t) { today = t; },
    loadWeekCache: loadWeekCache, saveWeekCache: saveWeekCache
  };
})();`;

function createApp(storeIn) {
  const store = storeIn || {};
  const els = {};
  const doc = {
    getElementById(id) { return els[id] || (els[id] = makeEl(id)); },
    addEventListener() {},
    visibilityState: "visible"
  };
  const sandbox = {
    console, Date, Math, JSON, Promise, String, Number, Array, Object, isNaN,
    setTimeout, clearTimeout,
    setInterval: () => ({ unref() {} }),
    document: doc,
    navigator: {},
    fetch: () => Promise.reject(new Error("no_network_in_test")),
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }
    },
    crypto: crypto.webcrypto
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.window.TODAY_BOARD_CONFIG = { workerUrl: WORKER };
  sandbox.window.addEventListener = () => {};

  const patched = SRC.replace(/\}\)\(\);\s*$/, HOOK);
  if (patched === SRC) { console.error("PATCH FAILED (app.js 끝의 IIFE 마지막 줄을 찾지 못함)"); process.exit(1); }

  vm.createContext(sandbox);
  vm.runInContext(patched, sandbox, { filename: "app.js" });
  const tb = sandbox.window.__tb;
  if (!tb) { console.error("HOOK MISSING"); process.exit(1); }
  return { tb, sandbox, store, els };
}

function makeFetch(state) {
  state.puts = state.puts || [];
  return (url, opts) => {
    opts = opts || {};
    const u = String(url);
    if (u.endsWith("/api/state")) {
      if ((opts.method || "GET") === "PUT") {
        state.puts.push(opts.body);
        state.remote = opts.body;
        return Promise.resolve(makeRes('{"ok":true}'));
      }
      return Promise.resolve(makeRes(state.remote, { headers: state.headers || {} }));
    }
    if (u.indexOf("/api/cal") !== -1) return Promise.resolve(makeRes({ events: [] }));
    if (u.indexOf("/api/verify") !== -1) return Promise.resolve(makeRes({ ok: true }));
    return Promise.resolve(makeRes({}));
  };
}

const out = [];
const check = (name, pass, detail) => out.push({ name, pass: !!pass, detail });
const idsOf = (l) => (l || []).map((x) => x.id);
const textsOf = (l) => (l || []).map((x) => x.text);
const now = Date.now();
const daysAgo = (n) => new Date(now - n * 86400000).toISOString();
const mk = (id, text, created, processed) => ({ id, text, createdAt: created, processedAt: processed || null });

const QID = "q-date-1";
const DATE_OPT = "날짜 정해서 일정(캘린더)으로";
const Q = {
  id: QID, inboxId: null, text: "치과 예약 날짜 정하기",
  prompt: "날짜를 정할까요?", options: [DATE_OPT, "날짜 없이 다음행동으로", "노션 노트로 저장"],
  answer: null, createdAt: daysAgo(1), answeredAt: null
};

async function fresh(app) {
  app.tb.setMode("cloud");
  app.tb.setPin("9999");
}

function withQuestion() {
  const app = createApp();
  app.tb.setDb({ updatedAt: now, inbox: [], done: [], calDone: {}, questions: [Q] });
  app.tb.renderQuestions();
  return app;
}

(async function main() {
  /* ============================================================
     1) 날짜 선택기
     ============================================================ */

  {
    const app = createApp();
    const tb = app.tb;

    /* --- 어떤 선택지가 날짜 선택기인가 --- */
    check("D1 '날짜 정해서 일정(캘린더)으로' 는 날짜 선택지", tb.isDateOption(DATE_OPT) === true);
    check("D2 '날짜 선택…'·'날짜정해서'·공백 변형도 날짜 선택지",
      tb.isDateOption("날짜 선택") && tb.isDateOption("날짜선택해서 캘린더로") &&
      tb.isDateOption("날짜정해서") && tb.isDateOption("날짜  정해서 일정으로"));
    check("D3 '날짜 없이 다음행동으로' 는 날짜 선택지가 아님", tb.isDateOption("날짜 없이 다음행동으로") === false);
    check("D4 '노션 노트로 저장' 은 날짜 선택지가 아님", tb.isDateOption("노션 노트로 저장") === false);
    check("D5 날짜만: '<선택지> · YYYY-MM-DD'",
      tb.datedAnswer(DATE_OPT, "2026-12-10", "") === DATE_OPT + " · 2026-12-10",
      tb.datedAnswer(DATE_OPT, "2026-12-10", ""));
    check("D6 시간까지: '<선택지> · YYYY-MM-DD HH:MM'",
      tb.datedAnswer(DATE_OPT, "2026-12-10", "15:30") === DATE_OPT + " · 2026-12-10 15:30",
      tb.datedAnswer(DATE_OPT, "2026-12-10", "15:30"));
    check("D7 잘못된 날짜는 거부", tb.datedAnswer(DATE_OPT, "", "") === "" &&
      tb.datedAnswer(DATE_OPT, "2026-02-30", "") === "" && tb.datedAnswer(DATE_OPT, "2026-13-01", "") === "");
    check("D8 잘못된 시간은 거부", tb.datedAnswer(DATE_OPT, "2026-12-10", "25:00") === "" &&
      tb.datedAnswer(DATE_OPT, "2026-12-10", "9:00") === "");
  }

  /* --- 열림: 인라인 date/time 입력 + 확인/취소 --- */
  {
    const app = withQuestion();
    const tb = app.tb;
    const box = app.els.askList;

    tb.openDatePicker(QID, DATE_OPT);
    const p = tb.getPicker();
    check("D9 날짜 선택기 상태 열림(qid·선택지·기본 날짜=오늘)",
      p && p.qid === QID && p.opt === DATE_OPT && p.date === tb.kstToday() && p.time === "",
      p);
    const html = box.innerHTML;
    check("D9 카드 안에 date 입력(기본값=오늘)",
      html.indexOf('type="date"') !== -1 && html.indexOf('data-dfield="date" value="' + tb.kstToday() + '"') !== -1);
    check("D9 시간 입력은 선택(값 비어 있음)", html.indexOf('type="time"') !== -1 && html.indexOf('data-dfield="time" value=""') !== -1);
    check("D9 확인·취소 버튼", html.indexOf('class="ok">확인') !== -1 && html.indexOf("data-dcancel=\"" + QID + "\"") !== -1);
    check("D9 날짜 선택지는 aria-expanded=true 로 표시", html.indexOf('aria-expanded="true"') !== -1);
    check("D9 바로 답이 기록되지는 않음", (tb.getDb().questions[0] || {}).answer == null, tb.getDb().questions[0]);

    /* --- 취소: 원래 선택지 버튼으로 복귀 --- */
    tb.cancelDatePicker(QID);
    check("D10 취소하면 선택기 상태 닫힘", tb.getPicker() === null);
    check("D10 취소하면 date/time 입력이 사라짐", box.innerHTML.indexOf('type="date"') === -1);
    check("D10 취소해도 선택지 버튼은 그대로", box.innerHTML.indexOf('data-opt="' + DATE_OPT + '"') !== -1);
    check("D10 취소는 답을 만들지 않음", (tb.getDb().questions[0] || {}).answer == null);

    /* --- 확인: 날짜 필수 --- */
    tb.openDatePicker(QID, DATE_OPT);
    tb.submitDatedAnswer(QID, "", "");
    check("D11 날짜 없이 확인 → 제출되지 않고 선택기 유지",
      (tb.getDb().questions[0] || {}).answer == null && !!tb.getPicker(), tb.getDb().questions[0]);

    /* --- 확인: 날짜만 --- */
    tb.submitDatedAnswer(QID, "2026-12-25", "");
    const a1 = tb.getDb().questions[0] || {};
    check("D12 날짜만 확인 → '<선택지> · YYYY-MM-DD' 저장", a1.answer === DATE_OPT + " · 2026-12-25", a1.answer);
    check("D12 확인 뒤 선택기 닫힘·카드에서 사라짐",
      tb.getPicker() === null && app.els.askList.innerHTML.indexOf('type="date"') === -1);
    check("D12 답한 질문은 목록에서 빠짐(askCard hidden)", app.els.askCard.hidden === true && app.els.askCount.textContent === 0);
  }

  /* --- 확인: 날짜+시간 --- */
  {
    const app = withQuestion();
    const tb = app.tb;
    tb.openDatePicker(QID, DATE_OPT);
    tb.submitDatedAnswer(QID, "2026-12-24", "19:30");
    check("D13 날짜+시간 확인 → '<선택지> · YYYY-MM-DD HH:MM'",
      (tb.getDb().questions[0] || {}).answer === DATE_OPT + " · 2026-12-24 19:30",
      (tb.getDb().questions[0] || {}).answer);
  }

  /* --- 일반 선택지는 기존처럼 원클릭 --- */
  {
    const app = withQuestion();
    const tb = app.tb;
    tb.submitAnswer(QID, "노션 노트로 저장");
    check("D14 '노션 노트로 저장' 은 원클릭으로 그대로 저장",
      (tb.getDb().questions[0] || {}).answer === "노션 노트로 저장" && tb.getPicker() === null,
      (tb.getDb().questions[0] || {}).answer);
  }
  {
    const app = withQuestion();
    const tb = app.tb;
    tb.submitAnswer(QID, "날짜 없이 다음행동으로");
    check("D15 '날짜 없이 다음행동으로' 도 원클릭 저장(날짜 붙지 않음)",
      (tb.getDb().questions[0] || {}).answer === "날짜 없이 다음행동으로",
      (tb.getDb().questions[0] || {}).answer);
  }

  /* --- 방어: 다른 질문 취소는 무시, 날짜 선택지 아닌 것에는 선택기 안 열림 --- */
  {
    const app = withQuestion();
    const tb = app.tb;
    tb.openDatePicker(QID, DATE_OPT);
    tb.cancelDatePicker("other-q");
    check("D16 다른 질문 id 로 취소해도 열린 선택기는 유지", !!tb.getPicker());
    tb.openDatePicker(QID, "노션 노트로 저장");
    check("D17 날짜 선택지가 아닌 텍스트로는 선택기가 바뀌지 않음/열리지 않음",
      tb.getPicker() && tb.getPicker().opt === DATE_OPT, tb.getPicker());
  }

  /* --- 고른 날짜·시간은 다른 날짜 선택지로 바꿔도 유지 --- */
  {
    const app = withQuestion();
    const tb = app.tb;
    tb.openDatePicker(QID, DATE_OPT);
    const p = tb.getPicker();
    p.date = "2026-12-31";
    p.time = "23:00";
    tb.openDatePicker(QID, "날짜 선택해서 노션에 넣기");
    const p2 = tb.getPicker();
    check("D18 같은 질문의 다른 날짜 선택지로 바꾸면 고른 날짜·시간 유지",
      p2 && p2.opt === "날짜 선택해서 노션에 넣기" && p2.date === "2026-12-31" && p2.time === "23:00", p2);
  }

  /* --- 아주 긴 선택지도 200자 제한 안에서 안전 --- */
  {
    const app = withQuestion();
    const tb = app.tb;
    const longOpt = "날짜 정해서 " + "가".repeat(300);
    tb.openDatePicker(QID, longOpt);
    tb.submitDatedAnswer(QID, "2026-12-24", "");
    const ans = (tb.getDb().questions[0] || {}).answer || "";
    check("D19 긴 선택지도 저장되고 200자 이하", ans.length > 0 && ans.length <= 200, ans.length);
  }

  /* --- 선택기가 열린 채 다시 그려져도 상태 유지 --- */
  {
    const app = withQuestion();
    const tb = app.tb;
    tb.openDatePicker(QID, DATE_OPT);
    tb.renderQuestions();
    check("D20 다시 그려도 선택기 유지", !!tb.getPicker() && app.els.askList.innerHTML.indexOf('type="date"') !== -1);
  }

  /* ============================================================
     2) 기존 방어 로직 회귀
     ============================================================ */

  const TESTID = "test-id-0001";

  {
    const app = createApp(); const tb = app.tb;
    tb.clearBase();
    const m1 = tb.mergeDb(
      { updatedAt: daysAgo(0), inbox: [mk(TESTID, "테스트 항목 A", daysAgo(1)), mk("keep-1", "남아야 하는 항목", daysAgo(1))], done: [], calDone: {}, questions: [] },
      { updatedAt: daysAgo(0), inbox: [], done: [], calDone: {}, questions: [], deletedIds: [{ id: TESTID, deletedAt: daysAgo(0) }] }
    );
    check("T1 병합 후 테스트 항목 제거", idsOf(m1.inbox).indexOf(TESTID) === -1, idsOf(m1.inbox));
    check("T1 다른 항목은 유지", idsOf(m1.inbox).indexOf("keep-1") !== -1, idsOf(m1.inbox));
    check("T1 딱지 유지", idsOf(m1.deletedIds).indexOf(TESTID) !== -1, m1.deletedIds);

    tb.setDb({ updatedAt: now, inbox: [mk(TESTID, "테스트 항목 A", daysAgo(1)), mk("keep-2", "둘째", daysAgo(1))], done: [], calDone: {}, questions: [] });
    tb.removeItem(TESTID);
    const ser = tb.serializeDb();
    check("T2 삭제 직후 파일 본문에 딱지 기록", (ser.deletedIds || []).some((t) => t.id === TESTID), ser.deletedIds);
    check("T2 삭제 직후 inbox 에서 빠짐", idsOf(ser.inbox).indexOf(TESTID) === -1, idsOf(ser.inbox));
    tb.clearBase();
    const m2 = tb.mergeDb(ser, { updatedAt: daysAgo(0), inbox: [mk(TESTID, "테스트 항목 A", daysAgo(1))], done: [], calDone: {}, questions: [] });
    check("T2 늦게 올라온 원격 항목도 되살아나지 않음", idsOf(m2.inbox).indexOf(TESTID) === -1, idsOf(m2.inbox));

    const m3 = tb.mergeDb(
      { inbox: [], done: [], calDone: {}, questions: [] },
      { inbox: [], done: [{ id: TESTID, text: "테스트 항목 A", createdAt: daysAgo(2), processedAt: daysAgo(1) }], calDone: {}, questions: [], deletedIds: [TESTID] }
    );
    check("T3 done 에서도 제거 + 문자열 딱지 허용", idsOf(m3.done).indexOf(TESTID) === -1 && idsOf(m3.deletedIds).indexOf(TESTID) !== -1, { done: idsOf(m3.done), del: idsOf(m3.deletedIds) });

    const m4 = tb.mergeDb(
      { inbox: [], done: [], calDone: {}, questions: [] },
      { inbox: [], done: [], calDone: {}, questions: [], deletedIds: [{ id: "old-tomb", deletedAt: daysAgo(40) }, { id: "recent-tomb", deletedAt: daysAgo(3) }] }
    );
    check("T4 30일 지난 딱지 정리", idsOf(m4.deletedIds).indexOf("old-tomb") === -1, idsOf(m4.deletedIds));
    check("T4 최근 딱지 보존", idsOf(m4.deletedIds).indexOf("recent-tomb") !== -1, idsOf(m4.deletedIds));
    tb.setDb({ updatedAt: now, inbox: [], done: [], calDone: {}, questions: [], deletedIds: [{ id: "old-tomb2", deletedAt: daysAgo(45) }, { id: "recent-tomb2", deletedAt: daysAgo(1) }] });
    const ser4 = tb.serializeDb();
    check("T4 저장 본문에서도 30일 지난 딱지 정리", idsOf(ser4.deletedIds).indexOf("old-tomb2") === -1 && idsOf(ser4.deletedIds).indexOf("recent-tomb2") !== -1, ser4.deletedIds);

    const m5 = tb.mergeDb(
      { updatedAt: now, inbox: [mk("local-new", "로컬에서 새로 담음", daysAgo(0))], done: [], calDone: {}, questions: [{ id: "q1", text: "질문", prompt: "어떻게?", options: ["A"], answer: "A", createdAt: daysAgo(1), answeredAt: daysAgo(0) }] },
      { updatedAt: now, inbox: [mk("remote-1", "원격 항목", daysAgo(2))], done: [], calDone: {}, questions: [{ id: "q1", text: "질문", prompt: "어떻게?", options: ["A"], answer: null, createdAt: daysAgo(1) }] }
    );
    check("T5 회귀: 양쪽 항목 모두 유지", idsOf(m5.inbox).sort().join(",") === "local-new,remote-1", idsOf(m5.inbox));
    check("T5 회귀: 질문 답변 유지", (m5.questions[0] || {}).answer === "A", m5.questions[0]);
    check("T5 회귀: 딱지 없으면 빈 배열", Array.isArray(m5.deletedIds) && m5.deletedIds.length === 0, m5.deletedIds);

    const m6 = tb.normalizeDb({ todos: [{ id: "t1", text: "옛 할 일", done: false, createdAt: daysAgo(3) }] });
    check("T6 예전 형식 읽기", m6.inbox.length === 1 && m6.inbox[0].text === "옛 할 일", m6.inbox);
  }

  /* --- 빈 원격 방어 --- */

  async function emptyRemoteCase(remoteBody, headers, label) {
    const app = createApp(); const tb = app.tb;
    tb.setDb({ updatedAt: now, inbox: [mk("local-1", "지워지면 안 되는 항목", daysAgo(0))], done: [], calDone: {}, questions: [] });
    tb.clearBase();
    const state = { remote: remoteBody, headers: headers || {} };
    app.sandbox.fetch = makeFetch(state);
    await fresh(app);
    await tb.fullSync();
    const db = tb.getDb();
    check(label + ": 로컬 수집함 보존", textsOf(db.inbox).indexOf("지워지면 안 되는 항목") !== -1, textsOf(db.inbox));
    check(label + ": 빈 응답을 원격 없음으로 보고 업로드", state.puts.length === 1 &&
      textsOf(JSON.parse(state.puts[0]).inbox).indexOf("지워지면 안 되는 항목") !== -1,
      { puts: state.puts.length, inbox: state.puts[0] ? textsOf(JSON.parse(state.puts[0]).inbox) : null });
    return { app, state };
  }

  await emptyRemoteCase("{}", {}, "빈 {} 응답");
  await emptyRemoteCase('{"updatedAt":"2026-12-05T00:00:00Z"}', {}, "데이터 키 없는 객체");
  await emptyRemoteCase("{}", { "X-State-Empty": "1" }, "X-State-Empty 응답");
  await emptyRemoteCase("not-json", {}, "깨진 JSON");

  /* --- 변경 없으면 PUT 생략 --- */
  {
    const app = createApp(); const tb = app.tb;
    const initial = { updatedAt: "2026-12-05T14:44:36.857Z", inbox: [mk("a1", "우유 사기", daysAgo(1))], done: [{ id: "d1", text: "끝난 일", createdAt: daysAgo(2), processedAt: daysAgo(1) }], calDone: { "2026-12-04": { e1: { done: true, updatedAt: daysAgo(1) } } }, questions: [{ id: "q1", text: "질문", prompt: "어떻게?", options: ["A"], answer: null, createdAt: daysAgo(1), answeredAt: null }], deletedIds: [{ id: "gone", deletedAt: daysAgo(1) }] };
    tb.setDb(initial);
    tb.clearBase();
    const state = { remote: JSON.stringify(tb.serializeDb()), headers: {} };
    app.sandbox.fetch = makeFetch(state);
    await fresh(app);
    await tb.fullSync();
    check("변경 없음: PUT 생략", state.puts.length === 0, state.puts.length);
    check("변경 없음: base 에 원격 id 기록", !!tb.getBase().inbox.a1 && !!tb.getBase().done.d1 && !!tb.getBase().questions.q1, tb.getBase());
  }

  /* --- 원격 변화만 있으면 PUT 생략 --- */
  {
    const app = createApp(); const tb = app.tb;
    tb.setDb({ updatedAt: "2026-12-05T10:00:00.000Z", inbox: [mk("l1", "로컬 항목", daysAgo(1))], done: [], calDone: {}, questions: [] });
    tb.saveBase(tb.serializeDb());
    const remoteObj = tb.normalizeDb({ updatedAt: "2026-12-05T11:00:00.000Z", inbox: [mk("l1", "로컬 항목", daysAgo(1)), mk("r1", "다른 기기 항목", daysAgo(0))], done: [], calDone: {}, questions: [] });
    const state = { remote: JSON.stringify(tb.serializeDb(remoteObj)), headers: {} };
    app.sandbox.fetch = makeFetch(state);
    await fresh(app);
    await tb.fullSync();
    const db = tb.getDb();
    check("원격 변화 수신: PUT 생략", state.puts.length === 0, state.puts.length);
    check("원격 변화 수신: 원격 항목 로컬 반영", textsOf(db.inbox).indexOf("다른 기기 항목") !== -1, textsOf(db.inbox));
    check("원격 변화 수신: base 도 원격 기준", !!tb.getBase().inbox.r1, tb.getBase());
  }

  /* --- 로컬 변경이 있으면 PUT + base 는 올린 본문 기준 --- */
  {
    const app = createApp(); const tb = app.tb;
    const remoteObj = tb.normalizeDb({ updatedAt: "2026-12-05T11:00:00.000Z", inbox: [mk("r1", "원격 항목", daysAgo(1))], done: [], calDone: {}, questions: [] });
    tb.setDb({ updatedAt: "2026-12-05T10:00:00.000Z", inbox: [mk("r1", "원격 항목", daysAgo(1))], done: [], calDone: {}, questions: [] });
    tb.saveBase(tb.serializeDb());
    tb.setDb(tb.mergeDb(tb.getDb(), { inbox: [mk("r1", "원격 항목", daysAgo(1))] }));
    tb.addItem("새로 담은 항목");
    const state = { remote: JSON.stringify(tb.serializeDb(remoteObj)), headers: {} };
    app.sandbox.fetch = makeFetch(state);
    await fresh(app);
    await tb.fullSync();
    check("로컬 변경: PUT 1회", state.puts.length === 1, state.puts.length);
    const body = state.puts[0] ? JSON.parse(state.puts[0]) : {};
    check("로컬 변경: 올린 본문에 새 항목·원격 항목", textsOf(body.inbox).indexOf("새로 담은 항목") !== -1 && textsOf(body.inbox).indexOf("원격 항목") !== -1, textsOf(body.inbox));
    const baseIdsOf = Object.keys(tb.getBase().inbox).sort().join(",");
    const bodyIds = idsOf(body.inbox).sort().join(",");
    check("base = 올린 본문의 id 목록", baseIdsOf === bodyIds, { baseIdsOf, bodyIds });
    check("base 에 유령 id 없음", !Object.keys(tb.getBase().inbox).some((id) => idsOf(body.inbox).indexOf(id) === -1), tb.getBase().inbox);
  }

  /* --- 정상적인 빈 배열 원격은 삭제로 존중 --- */
  {
    const app = createApp(); const tb = app.tb;
    tb.setDb({ updatedAt: "2026-12-05T10:00:00.000Z", inbox: [mk("x1", "원격에서 지운 항목", daysAgo(1))], done: [], calDone: {}, questions: [] });
    tb.saveBase(tb.serializeDb());
    const state = { remote: JSON.stringify({ updatedAt: "2026-12-05T11:00:00.000Z", inbox: [], done: [], calDone: {}, questions: [], deletedIds: [] }), headers: {} };
    app.sandbox.fetch = makeFetch(state);
    await fresh(app);
    await tb.fullSync();
    check("정상 빈 배열: 삭제 존중(수집함 비움)", tb.getDb().inbox.length === 0, textsOf(tb.getDb().inbox));
    check("정상 빈 배열: PUT 생략", state.puts.length === 0, state.puts.length);
  }

  /* ============================================================
     3) 월간 달력 — 범위·날짜 매핑·렌더·캐시
     ============================================================ */

  {
    const app = createApp();
    const tb = app.tb;

    /* --- 달력 그리드 범위: 앞뒤 달 날짜 포함, 일~토 --- */
    const g1 = tb.monthGrid("2026-12");
    check("M1 2026-12 범위 = 11-29(일) ~ 2027-01-02(토)",
      g1.from === "2026-11-29" && g1.to === "2027-01-02" && g1.first === "2026-12-01" && g1.last === "2026-12-31", g1);
    const g2 = tb.monthGrid("2026-02");
    check("M2 2026-02 범위 = 02-01 ~ 02-28 (28일, 4주)",
      g2.from === "2026-02-01" && g2.to === "2026-02-28", g2);
    const g3 = tb.monthGrid("2026-08");
    check("M3 2026-08 범위가 6주(42일)를 넘지 않음",
      Math.round((Date.parse(g3.to + "T00:00:00Z") - Date.parse(g3.from + "T00:00:00Z")) / 86400000) + 1 <= 42, g3);
    check("M4 달 이동: 12월 다음 = 2027-01, 1월 이전 = 2025-12",
      tb.addMonths("2026-12", 1) === "2027-01" && tb.addMonths("2026-01", -1) === "2025-12");
    check("M5 월 마지막 날(윤년 포함)", tb.monthLast("2026-02") === "2026-02-28" && tb.monthLast("2024-02") === "2024-02-29");
    check("M6 제목 형식 '2026년 12월'", tb.monthTitle("2026-12") === "2026년 12월", tb.monthTitle("2026-12"));

    /* --- 종일 일정: end.date 는 배타적 → 하루 빼기 --- */
    check("M7 종일 12-07~12-09(end 배타적) → 07·08 이틀",
      JSON.stringify(tb.eventDates({ all_day: true, start: "2026-12-07", end: "2026-12-09" })) === JSON.stringify(["2026-12-07", "2026-12-08"]),
      tb.eventDates({ all_day: true, start: "2026-12-07", end: "2026-12-09" }));
    check("M8 종일 end.date 가 start 와 같으면(하루짜리 저장) 그날 하루",
      JSON.stringify(tb.eventDates({ all_day: true, start: "2026-12-07", end: "2026-12-07" })) === JSON.stringify(["2026-12-07"]),
      tb.eventDates({ all_day: true, start: "2026-12-07", end: "2026-12-07" }));
    check("M9 종일 end 가 없으면 시작일 하루",
      JSON.stringify(tb.eventDates({ all_day: true, start: "2026-12-07" })) === JSON.stringify(["2026-12-07"]));
    check("M10 달을 넘는 종일 일정(12-30~01-02 end 배타적) → 30·31·01-01",
      JSON.stringify(tb.eventDates({ all_day: true, start: "2026-12-30", end: "2027-01-02" })) === JSON.stringify(["2026-12-30", "2026-12-31", "2027-01-01"]),
      tb.eventDates({ all_day: true, start: "2026-12-30", end: "2027-01-02" }));
    check("M11 시간 일정은 시작일 하루(KST)",
      JSON.stringify(tb.eventDates({ all_day: false, start: "2026-12-07T13:00:00+09:00", end: "2026-12-07T17:00:00+09:00" })) === JSON.stringify(["2026-12-07"]));
    check("M12 시작이 없거나 이상한 일정은 날짜 없음",
      tb.eventDates({ all_day: false, start: "" }).length === 0 && tb.eventDates({ all_day: true, start: "x" }).length === 0);

    /* --- 날짜별 매핑·정렬 --- */
    const evs = [
      { id: "e1", summary: "오후 수업", all_day: false, start: "2026-12-07T13:00:00+09:00", end: "2026-12-07T17:00:00+09:00" },
      { id: "e2", summary: "종일 약속", all_day: true, start: "2026-12-07", end: "2026-12-08" },
      { id: "e3", summary: "이틀 종일", all_day: true, start: "2026-12-07", end: "2026-12-09" },
      { id: "e4", summary: "다른 날", all_day: false, start: "2026-12-08T09:00:00+09:00", end: "2026-12-08T10:00:00+09:00" }
    ];
    const map = tb.mapEventsByDate(evs);
    check("M13 12-07 매핑: 종일 먼저(이틀 종일·하루 종일), 다음 시작 시각 순",
      (map["2026-12-07"] || []).map((e) => e.id).join(",") === "e3,e2,e1",
      (map["2026-12-07"] || []).map((e) => e.id));
    check("M14 12-08 매핑: 전날 시작한 이틀 종일 + 시간 일정 (하루 종일 e2 는 07 하루만)",
      (map["2026-12-08"] || []).map((e) => e.id).sort().join(",") === "e3,e4",
      (map["2026-12-08"] || []).map((e) => e.id));
    check("M15 종일 end 배타적이라 12-09 에는 아무 일정 없음", !map["2026-12-09"]);

    /* --- 렌더: 날짜 칸·점·선택·이번 달 아닌 날 --- */
    tb.setCalm({ month: "2026-12", events: evs, byDate: map, loaded: true, loading: false,
      error: null, fetchedAt: Date.now(), from: "2026-11-29", to: "2027-01-02", selected: "2026-12-07" });
    tb.renderCalendar();
    const grid = app.els.calGrid.innerHTML;
    check("M16 그리드에 35칸(11-29~01-02) 렌더",
      (grid.match(/data-date=/g) || []).length === 35, (grid.match(/data-date=/g) || []).length);
    check("M17 앞뒤 달 날짜 포함 + out 표시",
      grid.indexOf('data-date="2026-11-29"') !== -1 && grid.indexOf('data-date="2027-01-02"') !== -1 &&
      /class="cal-cell out" type="button" data-date="2026-11-29"/.test(grid));
    check("M18 일정 있는 날은 점 최대 3개",
      /data-date="2026-12-07"[^>]*>.*?class="cal-dots">(<i><\/i>){3}</.test(grid.replace(/\n/g, "")), grid.slice(0, 200));
    check("M19 선택한 날에 sel, 제목·목록 머리표",
      /class="cal-cell sel" type="button" data-date="2026-12-07"/.test(grid) &&
      app.els.calSelLabel.textContent.indexOf("12월 7일") !== -1);
    check("M20 그날 목록: 종일/시간 + 제목",
      app.els.calDayList.innerHTML.indexOf("종일") !== -1 &&
      app.els.calDayList.innerHTML.indexOf("오후 수업") !== -1 &&
      app.els.calDayList.innerHTML.indexOf("13:00") !== -1 &&
      app.els.calDayList.innerHTML.indexOf("17:00") !== -1,
      app.els.calDayList.innerHTML.slice(0, 300));
    check("M21 월 제목 '2026년 12월'", app.els.calMonth.textContent === "2026년 12월", app.els.calMonth.textContent);

    /* --- 일정 없는 날 --- */
    tb.selectDate("2026-12-05");
    check("M22 일정 없는 날은 안내 문구", app.els.calDayList.innerHTML.indexOf("일정이 없어요") !== -1 &&
      tb.getCalm().selected === "2026-12-05");

    /* --- 캐시: 마지막 달을 localStorage 에 저장/복원 --- */
    tb.setCalm({ month: "2026-12", events: evs, byDate: map, loaded: true, loading: false,
      error: null, fetchedAt: 1765000000000, from: "2026-11-29", to: "2027-01-02", selected: "2026-12-07" });
    tb.saveMonthCache();
    tb.setCalm({ month: "", events: [], byDate: {}, loaded: false, loading: false,
      error: null, fetchedAt: 0, from: "", to: "", selected: "" });
    const cached = tb.loadMonthCache();
    const c2 = tb.getCalm();
    check("M23 캐시 복원: 달·일정·날짜 맵",
      cached === true && c2.month === "2026-12" && c2.events.length === 4 &&
      (c2.byDate["2026-12-07"] || []).length === 3 && c2.loaded === true, c2.month);
    tb.setCalm({ month: "", events: [], byDate: {}, loaded: false, loading: false,
      error: null, fetchedAt: 0, from: "", to: "", selected: "" });
    app.sandbox.localStorage.setItem("today-board-cal-cache", "broken-json");
    check("M23b 깨진 캐시는 무시", tb.loadMonthCache() === false);

    /* --- 페이저: 페이지 전환 상태 --- */
    tb.setPage(1, false);
    check("M24 페이지 1(달력)로 전환", tb.getPager().index === 1);
    tb.setPage(0, false);
    check("M25 페이지 0(수집함)으로 복귀", tb.getPager().index === 0);
  }

  /* ============================================================
     4) 즉시 분류 3버튼 — 카드 생성·원클릭·잠금·부분 실패 재시도
     ============================================================ */

  function apiFetch(routes) {
    const calls = [];
    const f = (url, opts) => {
      const u = String(url);
      const m = (opts && opts.method) || "GET";
      calls.push({ url: u, method: m, body: opts && opts.body });
      for (const r of routes) {
        if (u.indexOf(r.match) !== -1) return Promise.resolve(r.res(u, opts));
      }
      if (u.indexOf("/api/cal") !== -1) return Promise.resolve(makeRes({ events: [] }));
      if (u.endsWith("/api/state")) return Promise.resolve(makeRes("{}"));
      return Promise.resolve(makeRes({ ok: true }));
    };
    f.calls = calls;
    return f;
  }

  const lastBody = (calls, match) => {
    const hit = calls.filter((c) => c.url.indexOf(match) !== -1);
    return hit.length ? JSON.parse(hit[hit.length - 1].body) : null;
  };

  {
    const app = createApp();
    const tb = app.tb;
    tb.setToday("2026-12-06");
    app.els.captureInput.value = "치과 예약 잡기";
    tb.submitCapture();
    check("P1 담으면 즉시 확인 필요 카드", tb.pendingItems().length === 1 && app.els.askCard.hidden === false,
      { pending: tb.pendingItems(), hidden: app.els.askCard.hidden });
    check("P1 확인 필요 개수 1", app.els.askCount.textContent === 1, app.els.askCount.textContent);
    check("P1 카드에 3버튼", ["data-pact=\"schedule\"", "data-pact=\"someday\"", "data-pact=\"idea\""]
      .every((s) => app.els.askList.innerHTML.indexOf(s) !== -1), app.els.askList.innerHTML.slice(0, 300));
    check("P1 입력창은 비워짐", app.els.captureInput.value === "");
    check("P1 수집함(inbox)에는 넣지 않음", tb.getDb().inbox.length === 0, tb.getDb().inbox);
  }

  /* --- localStorage 보관: 다시 열어도 카드가 남는다 --- */
  {
    const store = {};
    const app1 = createApp(store);
    app1.tb.addPending("오프라인에서 적은 것");
    check("P2 localStorage 에 카드 보관", String(store["today-board-pending"] || "").indexOf("오프라인에서 적은 것") !== -1,
      store["today-board-pending"]);
    const app2 = createApp(store);
    check("P2 앱을 다시 열면 카드 복원", app2.tb.pendingItems().length === 1 &&
      app2.tb.pendingItems()[0].text === "오프라인에서 적은 것", app2.tb.pendingItems());
    check("P2 복원된 카드도 3버튼 표시", app2.els.askList.innerHTML.indexOf("data-pact=\"someday\"") !== -1);
  }

  /* --- 잠금: 요청이 끝나기 전에 두 번 눌러도 한 번만 --- */
  {
    const app = createApp();
    const tb = app.tb;
    await fresh(app);
    const p = tb.addPending("중복 클릭 확인");
    let release;
    const calls = [];
    app.sandbox.fetch = (url, opts) => {
      calls.push(String(url));
      return new Promise((res) => { release = () => res(makeRes({ ok: true })); });
    };
    const a = tb.classifyPending(p.id, "someday", "", "");
    const b = tb.classifyPending(p.id, "someday", "", "");
    check("P3 잠금 중 두 번째 클릭은 요청하지 않음", calls.length === 1, calls);
    check("P3 잠금 중 버튼 disabled·저장 중 표시",
      app.els.askList.innerHTML.indexOf("저장 중") !== -1 && app.els.askList.innerHTML.indexOf("disabled") !== -1);
    check("P3 두 번째 호출은 false", (await b) === false);
    release();
    await a;
    check("P3 성공하면 카드 제거", tb.pendingItems().length === 0, tb.pendingItems());
    check("P3 확인 필요 카드 숨김", app.els.askCard.hidden === true);
  }

  /* --- 원클릭: 언젠가 / 아이디어 --- */
  {
    const app = createApp();
    const tb = app.tb;
    await fresh(app);
    const f = apiFetch([{ match: "/api/classify", res: () => makeRes({ ok: true, notionPageId: "pg" }) }]);
    app.sandbox.fetch = f;
    const p1 = tb.addPending("언젠가 할 일");
    await tb.classifyPending(p1.id, "someday", "", "");
    check("P4 언젠가 원클릭 body", (lastBody(f.calls, "/api/classify") || {}).action === "someday" &&
      (lastBody(f.calls, "/api/classify") || {}).text === "언젠가 할 일", lastBody(f.calls, "/api/classify"));
    const p2 = tb.addPending("떠오른 아이디어");
    await tb.classifyPending(p2.id, "idea", "", "");
    check("P4 아이디어 원클릭 body", (lastBody(f.calls, "/api/classify") || {}).action === "idea");
    check("P4 두 카드 모두 사라짐", tb.pendingItems().length === 0, tb.pendingItems());
  }

  /* --- 언제 할거야? → 날짜 선택 → schedule --- */
  {
    const app = createApp();
    const tb = app.tb;
    await fresh(app);
    const f = apiFetch([{ match: "/api/classify", res: () => makeRes({ ok: true, notionPageId: "pg", calendarEventId: "ev" }) }]);
    app.sandbox.fetch = f;
    const p = tb.addPending("치과 예약");
    tb.openPendPicker(p.id);
    check("P5 날짜 선택기 열림(기본 오늘·시간 비어 있음)",
      tb.getPendPicker() && tb.getPendPicker().id === p.id && tb.getPendPicker().date === tb.kstToday() &&
      tb.getPendPicker().time === "", tb.getPendPicker());
    check("P5 카드 안에 날짜·시간 입력", app.els.askList.innerHTML.indexOf('data-pform="' + p.id + '"') !== -1 &&
      app.els.askList.innerHTML.indexOf('type="date"') !== -1 && app.els.askList.innerHTML.indexOf('type="time"') !== -1);
    await tb.classifyPending(p.id, "schedule", "2026-12-24", "19:30");
    const body = lastBody(f.calls, "/api/classify");
    check("P5 schedule body 날짜·시간", body.action === "schedule" && body.date === "2026-12-24" && body.time === "19:30", body);
    check("P5 성공하면 카드 제거", tb.pendingItems().length === 0 && tb.getPendPicker() === null);
    check("P5 성공 후 오늘 일정·월간 달력 새로고침",
      f.calls.filter((c) => c.url.indexOf("/api/cal") !== -1).length >= 2, f.calls.map((c) => c.url));
  }

  /* --- 부분 실패 → 다시 시도(partial 전달) --- */
  {
    const app = createApp();
    const tb = app.tb;
    await fresh(app);
    let n = 0;
    const f = apiFetch([{ match: "/api/classify", res: () => {
      n += 1;
      return n === 1
        ? makeRes({ ok: false, error: "cal_write_failed", partial: { notionPageId: "pg-1", calendarEventId: "" } }, { status: 207 })
        : makeRes({ ok: true, notionPageId: "pg-1", calendarEventId: "ev-1" });
    } }]);
    app.sandbox.fetch = f;
    const p = tb.addPending("부분 실패 확인");
    await tb.classifyPending(p.id, "schedule", "2026-12-25", "10:00");
    const after = tb.findPending(p.id);
    check("P6 부분 실패: 카드 유지", !!after && after.status === "error", after);
    check("P6 부분 실패: partial 보관", after && after.partial.notionPageId === "pg-1", after && after.partial);
    check("P6 부분 실패: 캘린더만 다시 넣는다는 안내", app.els.askList.innerHTML.indexOf("캘린더만 다시 넣어요") !== -1,
      app.els.askList.innerHTML.slice(0, 400));
    check("P6 다시 시도 버튼", app.els.askList.innerHTML.indexOf("data-pretry=\"" + p.id + "\"") !== -1);
    tb.retryPending(p.id);
    await new Promise((r) => setTimeout(r, 20));
    const retryBody = lastBody(f.calls, "/api/classify");
    check("P6 재시도는 성공한 노션을 건너뛴다(partial 전달)",
      retryBody.partial && retryBody.partial.notionPageId === "pg-1", retryBody);
    check("P6 재시도 성공 시 카드 제거", tb.pendingItems().length === 0, tb.pendingItems());
  }

  /* --- 기존 questions 와 함께 표시(호환) --- */
  {
    const app = createApp();
    const tb = app.tb;
    const Q2 = { id: "old-q", inboxId: null, text: "옛 질문", prompt: "어떻게?", options: ["오늘 할 일로"], answer: null, createdAt: daysAgo(1) };
    tb.setDb({ updatedAt: now, inbox: [], done: [], calDone: {}, questions: [Q2] });
    tb.addPending("새 카드");
    tb.renderQuestions();
    check("P7 확인 필요에 새 카드 + 기존 질문 함께",
      app.els.askList.innerHTML.indexOf('data-pid="') !== -1 && app.els.askList.innerHTML.indexOf('data-qid="old-q"') !== -1,
      app.els.askList.innerHTML.slice(0, 300));
    check("P7 개수 2", app.els.askCount.textContent === 2, app.els.askCount.textContent);
  }

  /* ============================================================
     5) 토요일 주간 점검
     ============================================================ */

  {
    const app = createApp();
    const tb = app.tb;
    tb.setToday("2026-12-12");                 /* 토요일 */
    tb.renderWeekly();
    check("W1 토요일에는 주간 점검 보임", tb.isSaturday() === true && app.els.weekCard.hidden === false);
    tb.setToday("2026-12-13");                 /* 일요일 */
    tb.renderWeekly();
    check("W1 일요일 00:00 이 지나면 숨김", tb.isSaturday() === false && app.els.weekCard.hidden === true);
  }

  {
    const app = createApp();
    const tb = app.tb;
    await fresh(app);
    tb.setToday("2026-12-12");
    const f = apiFetch([
      { match: "/api/someday/schedule", res: () => makeRes({ ok: true, notionUpdated: true, calendarEventId: "ev-w" }) },
      { match: "/api/someday", res: () => makeRes({ ok: true, items: [
        { id: "sp-1", title: "양옥관 컨셉 정리", url: "https://notion.so/sp-1", createdAt: "2026-12-01T00:00:00.000Z" },
        { id: "sp-2", title: "요시코 캐릭터 정리", url: "https://notion.so/sp-2", createdAt: "2026-12-02T00:00:00.000Z" }
      ] }) }
    ]);
    app.sandbox.fetch = f;
    await tb.fetchSomeday(true);
    check("W2 토요일 목록 로드", tb.getWeek().items.length === 2 && tb.getWeek().loaded === true, tb.getWeek());
    check("W2 각 항목에 '언제 할거야?' 버튼",
      (app.els.weekList.innerHTML.match(/data-wact="schedule"/g) || []).length === 2 &&
      app.els.weekList.innerHTML.indexOf("양옥관 컨셉 정리") !== -1, app.els.weekList.innerHTML.slice(0, 300));
    check("W2 개수 2", app.els.weekCount.textContent === 2);

    tb.openWeekPicker("sp-1");
    check("W2 날짜 선택기(기본 오늘)", tb.getWeekPicker() && tb.getWeekPicker().id === "sp-1" &&
      tb.getWeekPicker().date === tb.kstToday());
    await tb.scheduleSomeday("sp-1", "2026-12-17", "15:00");
    const body = lastBody(f.calls, "/api/someday/schedule");
    check("W2 schedule body(pageId/title/date/time)", body.pageId === "sp-1" && body.title === "양옥관 컨셉 정리" &&
      body.date === "2026-12-17" && body.time === "15:00", body);
    check("W2 성공한 항목은 목록에서 제거", tb.getWeek().items.map((x) => x.id).join(",") === "sp-2",
      tb.getWeek().items.map((x) => x.id));
    check("W2 성공 후 달력 새로고침", f.calls.filter((c) => c.url.indexOf("/api/cal") !== -1).length >= 2);
  }

  {
    const app = createApp();
    const tb = app.tb;
    await fresh(app);
    tb.setToday("2026-12-12");
    let n = 0;
    const f = apiFetch([
      { match: "/api/someday/schedule", res: () => {
        n += 1;
        return n === 1
          ? makeRes({ ok: false, error: "cal_write_failed", partial: { notionUpdated: true, calendarEventId: "" } }, { status: 207 })
          : makeRes({ ok: true, notionUpdated: true, calendarEventId: "ev-r" });
      } },
      { match: "/api/someday", res: () => makeRes({ ok: true, items: [
        { id: "sp-9", title: "주말에 할 일", url: "", createdAt: "2026-12-01T00:00:00.000Z" }
      ] }) }
    ]);
    app.sandbox.fetch = f;
    await tb.fetchSomeday(true);
    await tb.scheduleSomeday("sp-9", "2026-12-18", "");
    const it = tb.getWeek().items[0];
    check("W3 주간 부분 실패: 항목 유지·오류 표시", it.status === "error" && it.partial.notionUpdated === true,
      it);
    check("W3 다시 시도 버튼", app.els.weekList.innerHTML.indexOf("data-wretry=\"sp-9\"") !== -1);
    tb.retrySomeday("sp-9");
    await new Promise((r) => setTimeout(r, 20));
    check("W3 재시도는 partial(notionUpdated)을 전달",
      (lastBody(f.calls, "/api/someday/schedule") || {}).partial.notionUpdated === true,
      lastBody(f.calls, "/api/someday/schedule"));
    check("W3 재시도 성공 시 목록에서 제거", tb.getWeek().items.length === 0, tb.getWeek().items);
  }

  {
    const app = createApp();
    const tb = app.tb;
    await fresh(app);
    tb.setToday("2026-12-12");
    const f = apiFetch([
      { match: "/api/someday/schedule", res: () => makeRes({ ok: false, error: "notion_failed",
        partial: { notionUpdated: false, calendarEventId: "ev-only" } }, { status: 207 }) }
    ]);
    app.sandbox.fetch = f;
    tb.setWeek({ items: [{ id: "sp-c", title: "캘린더만 된 항목", url: "", createdAt: "", status: "idle",
      error: "", partial: { notionPageId: "", calendarEventId: "", notionUpdated: false }, date: "", time: "" }],
      loaded: true, loading: false, error: null, fetchedAt: Date.now() });
    tb.renderWeekly();
    await tb.scheduleSomeday("sp-c", "2026-12-19", "");
    check("W3b 캘린더만 성공하면 '노션만 다시' 안내",
      tb.getWeek().items[0].error.indexOf("노션만 다시") !== -1, tb.getWeek().items[0].error);
  }

  {
    const store = {};
    const app1 = createApp(store);
    app1.tb.setWeek({ items: [{ id: "c1", title: "캐시 항목", url: "", createdAt: "", status: "idle", error: "",
      partial: { notionPageId: "", calendarEventId: "", notionUpdated: false }, date: "", time: "" }],
      loaded: true, loading: false, error: null, fetchedAt: Date.now() });
    app1.tb.saveWeekCache();
    const app2 = createApp(store);
    const ok = app2.tb.loadWeekCache();
    check("W4 주간 목록 localStorage 캐시 복원", ok === true && app2.tb.getWeek().items.length === 1 &&
      app2.tb.getWeek().items[0].title === "캐시 항목", app2.tb.getWeek());
  }

  /* ============================================================
     결과
     ============================================================ */

  const failed = out.filter((r) => !r.pass);
  out.forEach((r) => console.log((r.pass ? "PASS " : "FAIL ") + r.name + (r.pass ? "" : "  >> " + JSON.stringify(r.detail))));
  console.log("\n" + (failed.length ? failed.length + " FAILED / " : "ALL PASS / ") + out.length + " checks");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
