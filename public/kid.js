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
  if (!screen || state.status === "idle") return renderWelcome();
  if (screen.kind === "question") return renderQuestion();
  if (screen.kind === "feedback") return renderFeedback();
  if (screen.kind === "done") return renderDone();
  renderWelcome();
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
  if (!screen || screen.kind !== "question") return;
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
  setInterval(() => { outbox.flush().catch(() => {}); }, 15000);
  window.addEventListener("online", () => { outbox.flush().catch(() => {}); });
  render();
  outbox.flush().catch(() => {});
}

boot();
