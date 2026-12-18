// 孩子端：只负责把屏幕描述画出来 + 把动作交给引擎 + 把事件交出去。
import { createInitialState, step } from "/src/engine.mjs";
import { createHttpStore } from "/src/store/http.mjs";
import { createLocalStore } from "/src/store/local.mjs";
import { createOutboxStore } from "/src/store/outbox.mjs";

const LS_CONTENT = "xiaojunshi.content.v1";
const LS_STATE = "xiaojunshi.state.v1";
const app = document.getElementById("app");
const bubble = document.getElementById("bubble");

const BUBBLE = {
  idle: "军师，我是金满仓，氪金派来的。数学我不太行，靠你了。",
  question: "军师，这题交给你了。",
  correct: "漂亮！这一步稳了。",
  wrong: "没事，回到题上再看一眼。",
  done: "今天到这儿，辛苦了。",
};

let content = null;
let state = null;
let screen = null;
let outbox = null;
let input = "";

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

async function loadContent() {
  try {
    const r = await fetch("/api/content");
    if (!r.ok) throw new Error("http " + r.status);
    const c = await r.json();
    localStorage.setItem(LS_CONTENT, JSON.stringify(c));
    return c;
  } catch {
    const raw = localStorage.getItem(LS_CONTENT);
    if (raw) return JSON.parse(raw);
    throw new Error("content_unavailable");
  }
}

async function loadRemoteState() {
  try {
    const r = await fetch("/api/kid/state");
    if (!r.ok) return null;
    const s = await r.json();
    return s && s.schema === "kid-state/1" ? s : null;
  } catch { return null; }
}

function persist() {
  try { localStorage.setItem(LS_STATE, JSON.stringify({ state, screen })); } catch { /* 存不下就算了，不影响玩 */ }
}

function saveRemoteState() {
  fetch("/api/kid/state", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(state) }).catch(() => {});
}

function dispatch(action) {
  const now = Date.now();
  let out;
  try {
    out = step({ content, state, action, now, newId: () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)) });
  } catch (e) { console.error("step failed", e); return; }
  state = out.state;
  screen = out.screen;
  input = "";
  persist();
  render();
  saveRemoteState();
  if (out.events.length) {
    outbox.appendEvents(out.events).catch(() => {});
    outbox.flush().catch(() => {});
  }
}

// ---------- 画面 ----------
function render() {
  app.replaceChildren();
  if (!screen) {
    const rebuilt = rebuildScreen();
    if (rebuilt) { screen = rebuilt; persist(); }
  }
  if (state.phase === "idle" || state.status === "idle") {
    if (state.phase === "lesson_ready" || (screen && screen.kind === "lesson_ready")) return renderLessonReady();
    return renderWelcome();
  }
  if (!screen) return renderWelcome();
  if (screen.kind === "placement_question") return renderPlacementQuestion();
  if (screen.kind === "placement_feedback") return renderPlacementFeedback();
  if (screen.kind === "placement_done") return renderPlacementDone();
  if (screen.kind === "lesson_ready") return renderLessonReady();
  if (screen.kind === "question") return renderQuestion();
  if (screen.kind === "feedback") return renderFeedback();
  if (screen.kind === "done") return renderDone();
  renderWelcome();
}

// 刷新后没有屏幕描述时，从状态还原一个能接着演的屏（不还原题面细节的场合，回退到可重开的欢迎屏）。
function rebuildScreen() {
  if (state.phase === "placement_done" && state.placement) {
    const p = state.placement;
    const titles = p.frontier.map((id) => (content.nodes.find((n) => n.id === id) || {}).title || id);
    return {
      kind: "placement_done", title: "地图开了！",
      summary: { band: p.probeBandName, mastered: p.mastered.length, pending: p.pending.length, untouched: content.nodes.length - p.mastered.length - p.pending.length, frontier: titles },
      action: { type: "begin_learning", label: "开始今天的学习" },
    };
  }
  if (state.phase === "lesson" && state.session) {
    const n = content.nodes.find((x) => x.id === state.session.targetNodeId) || {};
    return { kind: "lesson_ready", nodeId: state.session.targetNodeId, nodeTitle: n.title || "", action: { type: "begin_lesson", label: "开始" } };
  }
  return null;
}

function renderPlacementQuestion() {
  setBubble("军师，先探探路，一块一块把地图点亮。");
  const display = input === "" ? "?" : input;
  const pad = h("div", { class: "pad" },
    ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => h("button", { class: "key", onclick: () => press(d) }, d)),
    h("button", { class: "key ghost", onclick: () => { input = ""; render(); } }, "清空"),
    h("button", { class: "key", onclick: () => press("0") }, "0"),
    h("button", { class: "key ghost", onclick: () => { input = input.slice(0, -1); render(); } }, "退一格"),
  );
  app.append(
    h("div", { class: "sub" }, `探路 · 第 ${screen.progress?.asked ?? 1} 块`),
    h("div", { class: "prompt" }, screen.prompt),
    h("div", { class: "display" }, display),
    pad,
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => submit() }, "就这个")),
  );
}

function renderPlacementFeedback() {
  setBubble(screen.title === "这块图亮了" ? "这块亮了！" : "这块先记下，回头再来开。");
  app.append(
    h("h1", { class: "title" }, screen.title),
    h("div", { class: "prompt small" }, screen.prompt),
    h("p", { class: "sub" }, screen.detail || ""),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "continue" }) }, screen.action?.label || "继续探路")),
  );
}

function renderPlacementDone() {
  setBubble("地图开了！军师请看，这是你今天能走的路。");
  const s = screen.summary || {};
  app.append(
    h("h1", { class: "title" }, screen.title || "地图开了！"),
    h("p", { class: "sub" }, `已点亮 ${s.mastered ?? 0} 块 · 待确认 ${s.pending ?? 0} 块 · 还没开 ${s.untouched ?? 0} 块`),
    h("p", { class: "sub" }, `现在能学：${(s.frontier || []).slice(0, 3).join("、")}${(s.frontier || []).length > 3 ? " 等" : ""}`),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "begin_learning" }) }, screen.action?.label || "开始今天的学习")),
  );
}

function renderLessonReady() {
  setBubble("下一关在等你，军师。");
  app.append(
    h("h1", { class: "title" }, `下一关：${screen.nodeTitle || ""}`),
    h("p", { class: "sub" }, "这一关的教具与闯关，在下一张工单里接上。"),
  );
}

function setBubble(text) { bubble.textContent = text; }

function renderWelcome() {
  setBubble(BUBBLE.idle);
  app.append(
    h("h1", { class: "title" }, "小军师"),
    h("p", { class: "sub" }, "今天从三道探路题开始。点数字键作答，不用打字。"),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "start" }) }, "开始今天")),
  );
}

function renderQuestion() {
  setBubble(BUBBLE.question);
  const display = input === "" ? "?" : input;
  const pad = h("div", { class: "pad" },
    ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => h("button", { class: "key", onclick: () => press(d) }, d)),
    h("button", { class: "key ghost", onclick: () => { input = ""; render(); } }, "清空"),
    h("button", { class: "key", onclick: () => press("0") }, "0"),
    h("button", { class: "key ghost", onclick: () => { input = input.slice(0, -1); render(); } }, "退一格"),
  );
  app.append(
    h("div", { class: "sub" }, screen.nodeTitle || ""),
    h("div", { class: "prompt" }, screen.prompt),
    h("div", { class: "display" }, display),
    pad,
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => submit() }, "就这个")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function press(d) { if (input.length < 6) { input += d; render(); } }
function submit() { if (input !== "") dispatch({ type: "answer", value: input }); }

function renderFeedback() {
  const ok = !!screen.correct;
  setBubble(ok ? BUBBLE.correct : BUBBLE.wrong);
  app.append(
    h("h1", { class: "title" }, screen.title),
    h("div", { class: "prompt small" }, screen.prompt),
    h("p", { class: "sub" }, screen.detail || ""),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "continue" }) }, screen.action?.label || "继续")),
  );
}

function renderDone() {
  setBubble(BUBBLE.done);
  const s = screen.summary || { answered: 0, correct: 0 };
  app.append(
    h("h1", { class: "title" }, screen.title),
    h("p", { class: "sub" }, `答了 ${s.answered} 题 · 对了 ${s.correct} 题`),
    h("div", { class: "actions" },
      h("button", { class: "btn", onclick: () => { state = createInitialState(); screen = null; persist(); dispatch({ type: "start" }); } }, "再来一节"),
    ),
  );
}

window.addEventListener("keydown", (e) => {
  if (!screen || (screen.kind !== "question" && screen.kind !== "placement_question")) return;
  if (/^[0-9]$/.test(e.key)) press(e.key);
  else if (e.key === "Backspace") { input = input.slice(0, -1); render(); }
  else if (e.key === "Enter") submit();
});

async function boot() {
  try {
    content = await loadContent();
  } catch {
    setBubble("内容没加载出来：先在家里电脑上打开一次服务（或检查小服务在不在跑）。");
    return;
  }
  outbox = createOutboxStore({ remote: createHttpStore(), queue: createLocalStore(localStorage) });
  const local = (() => { try { return JSON.parse(localStorage.getItem(LS_STATE) || "null"); } catch { return null; } })();
  if (local && local.state) { state = local.state; screen = local.screen || null; }
  else {
    const remote = await loadRemoteState();
    state = remote || createInitialState();
    screen = null;
  }
  if (state.phase === "placement" && !screen) { state = createInitialState(); screen = null; }
  setInterval(() => { outbox.flush().catch(() => {}); }, 15000);
  window.addEventListener("online", () => { outbox.flush().catch(() => {}); });
  render();
  outbox.flush().catch(() => {});
}

boot();
