// 孩子端：只负责把屏幕描述画出来 + 把动作交给引擎 + 把事件交出去。
import { createInitialState, step } from "/src/engine.mjs";
import { LESSON_BEATS } from "/src/flow.mjs";
import { remainingFitnessMs, SENSE_ITEM_MS } from "/src/fluency.mjs";
import { BUILD_ITEMS } from "/src/game-shell.mjs";
import { createHttpStore } from "/src/store/http.mjs";
import { createLocalStore } from "/src/store/local.mjs";
import { createOutboxStore } from "/src/store/outbox.mjs";

const LS_CONTENT = "xiaojunshi.content.v1";
const LS_STATE = "xiaojunshi.state.v1";
const app = document.getElementById("app");
const bubble = document.getElementById("bubble");

const BUBBLE = {
  idle: "军师，我是金满仓。从三年级上册开始，会的就快速点亮，不会的就在这儿学。",
  check: "先试两道，会就直接点亮这一块。",
  passed: "这块图点亮了！",
  warmup: "先热热身，做两道已经亮的题。",
  teach: "先看一个例子，看懂了我再带你练。",
  practice: "轮到你闯关了。",
  hint: "没事，看一眼提示再试。",
  explain: "用一句话讲清：这一步的关键是什么？",
  gateFail: "别急，换条路再来一次。",
  stuck: "卡一下很正常，看看这张小卡片。",
  remedy: "30 秒补救，试一道小题。",
  remedyDone: "记住这句小提示。",
  question: "军师，这题交给你了。",
  correct: "漂亮！这一步稳了。",
  wrong: "没事，回到题上再看一眼。",
  done: "今天到这儿，辛苦了。",
  sprint: "90 秒冲刺！连对越多，倍率越高。",
  sense: "数感小玩法：不用死算，先找感觉。",
};

let content = null;
let state = null;
let screen = null;
let outbox = null;
let input = "";
let authMode = "l1";
let authForm = { situationId: null, qty: [], questionId: null, values: {} };
let sprintDeadline = null;
let sprintTimerId = null;

function stopSprintTimer() {
  if (sprintTimerId) clearInterval(sprintTimerId);
  sprintTimerId = null;
  sprintDeadline = null;
}
function syncSprintTimer() {
  if (!screen || screen.kind !== "sprint_question") { stopSprintTimer(); return; }
  if (sprintDeadline === null) sprintDeadline = Date.now() + (screen.timeLeftMs || 0);
  if (!sprintTimerId) {
    sprintTimerId = setInterval(() => {
      const left = sprintDeadline - Date.now();
      const el = document.getElementById("sprint-left");
      if (el) el.textContent = `${Math.max(0, Math.ceil(left / 1000))} 秒`;
      if (left <= 0) { stopSprintTimer(); dispatch({ type: "fluency_timeout" }); }
    }, 250);
  }
}

function resetAuthoringForm() {
  authMode = "l1";
  authForm = { situationId: null, qty: [], questionId: null, values: {} };
}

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
  const prevScreen = screen;
  const wasAuth = screen && screen.kind === "lesson_authoring";
  state = out.state;
  screen = out.screen;
  input = "";
  if (wasAuth && out.screen.kind !== "lesson_authoring") resetAuthoringForm();
  if (out.screen.kind !== "sprint_question" || !prevScreen || prevScreen.kind !== "sprint_question" || prevScreen.itemId !== out.screen.itemId) {
    stopSprintTimer();
  }
  persist();
  render();
  saveRemoteState();
  if (out.events.length) {
    outbox.appendEvents(out.events).catch(() => {});
    outbox.flush().catch(() => {});
  }
}

// ---------- 地图与节拍辅助（只做展示，规则以引擎为准） ----------
const nodeById = (id) => content.nodes.find((n) => n.id === id) || {};
const nodeTitleOf = (id) => nodeById(id).title || id;
const itemById = (id) => content.items.find((i) => i.id === id);

function frontierNow() {
  const st = (id) => (state.nodes && state.nodes[id] && state.nodes[id].status) || "未接触";
  const ready = (s) => s === "已会" || s === "默认";
  const pre = new Map();
  for (const e of content.edges || []) { if (!pre.has(e.to)) pre.set(e.to, []); pre.get(e.to).push(e.from); }
  return content.nodes
    .filter((n) => st(n.id) !== "已会" && st(n.id) !== "默认")
    .filter((n) => (pre.get(n.id) || []).every((p) => ready(st(p))))
    .map((n) => n.id);
}
const litCount = () => Object.values(state.nodes || {}).filter((n) => n.status === "已会").length;

function beatOf(key) {
  const i = LESSON_BEATS.findIndex((b) => b.key === key);
  return i < 0 ? null : { ...LESSON_BEATS[i], index: i + 1, total: LESSON_BEATS.length };
}
function beatLine(beat) {
  if (!beat) return "";
  return `第 ${beat.index} / ${beat.total} 步 · ${beat.label} · 约 ${beat.minutes} 分钟`;
}
function missingNow(l) {
  const variants = content.items.filter((i) => i.nodeId === l.nodeId && i.kind === "variant");
  const variantOk = variants.filter((v) => l.correct[v.id] === true).length;
  const transferOk = variants.some((v) => v.transfer && l.correct[v.id] === true);
  const missing = [];
  if (variantOk < 2) missing.push(`变式还差 ${2 - variantOk} 道（需要 2 道）`);
  if (!transferOk) missing.push("换情境的变式还没过");
  if (!l.explainCorrect) missing.push("还没讲清关键做法");
  return missing;
}

// ---------- 画面 ----------
function render() {
  app.replaceChildren();
  if (!screen) {
    const rebuilt = rebuildScreen();
    if (rebuilt) { screen = rebuilt; persist(); }
    else if (state.phase !== "idle") { state = createInitialState(); persist(); }
  }
  syncSprintTimer();
  if (!screen) return renderWelcome();
  switch (screen.kind) {
    case "welcome": return renderWelcome();
    case "map": return renderMap();
    case "check_question": return renderCheckQuestion();
    case "check_passed": return renderCheckPassed();
    case "lesson_warmup": return renderLessonWarmup();
    case "lesson_teach": return renderLessonTeach();
    case "lesson_practice": return renderLessonPractice();
    case "lesson_hint": return renderLessonHint();
    case "lesson_explain": return renderLessonExplain();
    case "lesson_authoring": return renderAuthoring();
    case "stuck_card": return renderStuckCard();
    case "remedy_question": return renderRemedyQuestion();
    case "remedy_result": return renderRemedyResult();
    case "gate_failed": return renderGateFailed();
    case "question": return renderQuestion();
    case "feedback": return renderFeedback();
    case "done": return renderDone();
    case "sprint_question": return renderSprintQuestion();
    case "sense_question": return renderSenseQuestion();
    case "fluency_result": return renderFluencyResult();
    case "fluency_closed": return renderFluencyClosed();
    default: return renderWelcome();
  }
}

// 刷新后没有屏幕描述时，从状态还原一个能接着演的屏。
function rebuildScreen() {
  if (state.phase === "check" && state.current) {
    if (state.current.kind === "check") {
      const it = itemById(state.current.itemId);
      if (!it) return null;
      return {
        kind: "check_question", itemId: it.id, nodeId: it.nodeId, nodeTitle: nodeTitleOf(it.nodeId),
        prompt: it.prompt, input: "numeric",
        progress: { index: state.current.step + 1, total: state.current.checkItems.length },
      };
    }
    if (state.current.kind === "check_passed") {
      const frontier = frontierNow();
      const next = frontier[0] || null;
      return {
        kind: "check_passed", nodeId: state.current.nodeId, nodeTitle: nodeTitleOf(state.current.nodeId),
        lit: litCount(), done: frontier.length === 0,
        nextNodeId: next, nextNodeTitle: next ? nodeTitleOf(next) : null, frontier,
        action: { type: frontier.length ? "next_node" : "end", label: frontier.length ? "下一块" : "收尾" },
      };
    }
  }
  if (state.phase === "lesson" && state.lesson) {
    const l = state.lesson;
    const node = nodeById(l.nodeId);
    if (l.step === "teach") {
      const mode = l.teachMode || "first";
      return {
        kind: "lesson_teach", nodeId: l.nodeId, nodeTitle: node.title, beat: beatOf("teach"), mode,
        title: mode === "reteach" ? "换个说法再看一遍" : "先看一个例子",
        card: {
          definition: node.card?.definition || "", skill: node.card?.skill || "",
          example: node.card?.example || "", boundaryCase: node.card?.boundaryCase || "",
        },
        action: { type: "teach_done", label: mode === "reteach" ? "看懂了，再练一次" : "看懂了，开始练" },
      };
    }
    if (l.step === "warmup" || l.step === "hint" || l.step === "practice") {
      const id = l.currentItemId || (l.step === "warmup" ? l.warmupItems[l.warmupPos] : l.practiceQueue[l.practicePos]);
      const it = itemById(id);
      if (!it) return null;
      if (l.step === "warmup") {
        return {
          kind: "lesson_warmup", nodeId: it.nodeId, nodeTitle: nodeTitleOf(it.nodeId), itemId: it.id,
          prompt: it.prompt, input: "numeric",
          progress: { index: l.warmupPos + 1, total: l.warmupItems.length }, beat: beatOf("warmup"),
        };
      }
      if (l.step === "hint") {
        return {
          kind: "lesson_hint", nodeId: l.nodeId, nodeTitle: node.title, itemId: it.id, prompt: it.prompt,
          hint: `再读一遍题，想想「${node.card?.skill || "关键做法"}」，这一步别急。`, beat: beatOf("practice"),
          action: { type: "retry", label: "再试一次" },
        };
      }
      const kindLabel = it.kind === "variant" ? (it.transfer ? "换情境变式" : "变式") : "练习";
      return {
        kind: "lesson_practice", nodeId: l.nodeId, nodeTitle: node.title, itemId: it.id, prompt: it.prompt,
        input: "numeric", kindLabel,
        progress: { index: l.practicePos + 1, total: l.practiceQueue.length }, beat: beatOf("practice"),
      };
    }
    if (l.step === "explain") {
      return {
        kind: "lesson_explain", nodeId: l.nodeId, nodeTitle: node.title,
        prompt: node.explain?.prompt || "", options: [...(node.explain?.options || [])], wrong: false, detail: "",
        beat: beatOf("explain"), action: { type: "choose", label: "就选这个" },
      };
    }
    if (l.step === "stuck") {
      const p = l.pending || {};
      return {
        kind: "stuck_card", nodeId: l.nodeId, nodeTitle: node.title, beat: beatOf("practice"),
        category: p.category, confidence: p.confidence, message: p.message || "",
        backtrack: p.probe ? { targetNodeId: p.probe.targetNodeId, depth: p.probe.depth, itemId: p.probe.itemId } : null,
        action: { type: "start_remedy", label: "30 秒补救" },
      };
    }
    if (l.step === "remedy") {
      const rr = l.remedy;
      const it = itemById(rr.itemId);
      if (!it) return null;
      return {
        kind: "remedy_question", nodeId: rr.targetNodeId, nodeTitle: nodeTitleOf(rr.targetNodeId),
        itemId: it.id, prompt: it.prompt, input: "numeric", beat: beatOf("practice"),
        timeLimitMs: 30000, progress: { index: 1, total: 1 },
        detail: rr.mode === "backtrack" ? "30 秒补救：试一道更早的小题，看看卡在哪。" : "30 秒补救：再看一道同类题。",
      };
    }
    if (l.step === "remedy_result") {
      const rr = l.remedyResult || {};
      return {
        kind: "remedy_result", nodeId: l.nodeId, nodeTitle: node.title, beat: beatOf("practice"),
        correct: !!rr.correct, gapNodeId: rr.gapNodeId || null, stop: rr.stop || null,
        withinLimit: rr.withinLimit !== false, message: rr.message || "记住这句小提示。",
        action: { type: "resume_practice", label: "接着练" },
      };
    }
    if (l.step === "authoring") {
      const l1s = content.authoring?.l1 || [];
      const l1 = l1s.length ? l1s[(state.today?.authoringCount || 0) % l1s.length] : null;
      const l2 = content.authoring?.l2 || { situations: [], quantityCards: [], questionCards: [] };
      return {
        kind: "lesson_authoring", nodeId: l.nodeId, nodeTitle: node.title,
        beat: beatOf("explain"), receipt: null, todayCount: state.today?.authoringCount || 0,
        detail: "想一道自己的题交给金满仓：找茬改错，或拼一张条件卡。过了就记进你的题册。",
        l1: l1 ? { id: l1.id, prompt: l1.prompt, options: [...l1.options] } : null,
        l2: {
          situations: l2.situations.map(({ id, text }) => ({ id, text })),
          quantityCards: l2.quantityCards.map(({ id, text, var: v, value }) => ({ id, text, var: v, value })),
          questionCards: l2.questionCards.map(({ id, text, uses, steps }) => ({ id, text, uses: [...uses], steps })),
        },
      };
    }
    if (l.step === "gate_failed") {
      const missing = missingNow(l);
      return {
        kind: "gate_failed", nodeId: l.nodeId, nodeTitle: node.title, beat: beatOf("practice"), missing,
        detail: "别急，换条路再来一次：再看一遍教具，或者把没过的变式再练一次。",
        actions: [
          { type: "retry_practice", label: "再练一次" },
          { type: "reteach", label: "再看一遍教具" },
          { type: "end", label: "今天就到这" },
        ],
      };
    }
    return null;
  }
  if (state.phase === "map") {
    const w = state.world || { materials: 0, built: [] };
    const frontier = frontierNow();
    const builtIds = new Set((w.built || []).map((b) => b.itemId || b.id));
    const nextGoal = frontier[0] ? nodeTitleOf(frontier[0]) : null;
    const nextBuild = BUILD_ITEMS.find((it) => !builtIds.has(it.id));
    return {
      kind: "map", title: "金满仓的洞府地图", bands: content.bands,
      nodes: content.nodes.map((n) => ({ id: n.id, title: n.title, band: n.band, status: (state.nodes[n.id] && state.nodes[n.id].status) || "未接触" })),
      frontier, lit: litCount(), materials: w.materials || 0, built: w.built || [],
      buildItems: BUILD_ITEMS.map(({ id, name, cost, where, desc }) => ({ id, name, cost, where, desc })),
      book: state.book || [],
      objective: nextGoal ? `今日委托：点亮「${nextGoal}」` : "地图已全亮，洞府也快修好了。",
      buildGoal: nextBuild ? `再攒 ${Math.max(0, nextBuild.cost - (w.materials || 0))} 灵砂就能建「${nextBuild.name}」` : "工地全部建好啦。",
      notice: null,
      cat: { key: "map", text: "军师，点一块发光的图块，咱们开工！", knowledge: null },
    };
  }
  if (state.phase === "fluency" && state.fluency) {
    const f = state.fluency;
    const remaining = remainingFitnessMs(state.today);
    if (f.mode === "sprint") {
      const items = content.fluency?.sprint?.items || [];
      const it = items.length ? items[f.index % items.length] : null;
      if (!it) return null;
      const elapsed = Date.now() - f.startedAt;
      return {
        kind: "sprint_question", itemId: it.id, prompt: it.prompt, input: "numeric",
        streak: f.streak, streakMax: f.streakMax, answered: f.answered, correct: f.correct,
        timeLeftMs: Math.max(0, f.roundMs - elapsed), roundMs: f.roundMs, remainingMs: remaining,
      };
    }
    const puzzles = content.fluency?.sense?.puzzles || [];
    const p = puzzles.find((x) => x.id === f.puzzleId) || puzzles[0];
    if (!p) return null;
    return {
      kind: "sense_question", puzzleId: p.id, puzzleKind: p.kind, kindLabel: p.kindLabel,
      prompt: p.prompt, input: "numeric", remainingMs: remaining, slotMs: SENSE_ITEM_MS,
    };
  }
  if (state.phase === "done") {
    return {
      kind: "done", title: "今天到这儿",
      summary: { answered: state.totals?.answered || 0, correct: state.totals?.correct || 0, lit: litCount() },
      action: { type: "resume", label: "接着来" },
    };
  }
  return null;
}

function setBubble(text) { bubble.textContent = text; }

function remainText(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(sec / 60), r = sec % 60;
  return m ? `${m} 分 ${r} 秒` : `${r} 秒`;
}

function renderFluencyEntry() {
  const rem = remainingFitnessMs(state.today);
  const closed = rem < SENSE_ITEM_MS;
  return h("div", { class: "fluency-entry" },
    h("div", { class: "fluency-head" }, `熟练线（计算自动化）· 今天还剩 ${remainText(rem)}`),
    closed
      ? h("div", { class: "fluency-note" }, "今天的 3 分钟练完了，明天再来！")
      : h("div", { class: "fluency-btns" },
          h("button", { class: "btn small plain", onclick: () => dispatch({ type: "start_sprint" }) }, "90 秒冲刺"),
          h("button", { class: "btn small plain", onclick: () => dispatch({ type: "start_sense" }) }, "数感小玩法"),
        ),
  );
}

function renderWelcome() {
  setBubble((screen && screen.cat && screen.cat.text) || BUBBLE.idle);
  const kids = [h("h1", { class: "title" }, "小军师")];
  if (screen && Array.isArray(screen.opening) && screen.opening.length) {
    kids.push(h("div", { class: "cat-opening" }, ...screen.opening.map((line) => h("div", { class: "cat-line" }, `金满仓：${line}`))));
  }
  kids.push(
    h("p", { class: "sub" }, "从三年级上册开始。会的就快速点亮，不会的就在这儿学。点数字键作答，不用打字。"),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "open_map" }) }, "打开洞府地图")),
    renderFluencyEntry(),
  );
  app.append(...kids);
}

function numberPad() {
  return h("div", { class: "pad" },
    ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => h("button", { class: "key", onclick: () => press(d) }, d)),
    h("button", { class: "key ghost", onclick: () => { input = ""; render(); } }, "清空"),
    h("button", { class: "key", onclick: () => press("0") }, "0"),
    h("button", { class: "key ghost", onclick: () => { input = input.slice(0, -1); render(); } }, "退一格"),
  );
}

function renderCheckQuestion() {
  setBubble(BUBBLE.check);
  const display = input === "" ? "?" : input;
  const p = screen.progress || { index: 1, total: 2 };
  app.append(
    h("div", { class: "sub" }, `${screen.nodeTitle || ""} · 试金石 第 ${p.index} 道 / 共 ${p.total} 道`),
    h("div", { class: "prompt" }, screen.prompt),
    h("div", { class: "display" }, display),
    numberPad(),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => submit() }, "就这个")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function renderCheckPassed() {
  setBubble((screen.cat && screen.cat.text) || BUBBLE.passed);
  app.append(
    h("h1", { class: "title" }, "这块图点亮了！"),
    h("p", { class: "sub" }, `「${screen.nodeTitle}」已经点亮 · 已点亮 ${screen.lit} 块`),
    h("p", { class: "sub" }, screen.done ? "这张图走完了！" : `下一块：${screen.nextNodeTitle}`),
    renderBook(screen.book),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: screen.action.type }) }, screen.action.label)),
  );
}

function renderLessonWarmup() {
  setBubble(BUBBLE.warmup);
  const display = input === "" ? "?" : input;
  const p = screen.progress || { index: 1, total: 1 };
  app.append(
    h("div", { class: "sub" }, beatLine(screen.beat)),
    h("div", { class: "sub" }, `旧题热身 · 第 ${p.index} / ${p.total} 道`),
    h("div", { class: "prompt" }, screen.prompt),
    h("div", { class: "display" }, display),
    numberPad(),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => submit() }, "就这个")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function renderTeachVisual(visual, stepIndex) {
  const v = visual || { kind: "generic" };
  if (v.kind === "vertical") {
    const atEnd = stepIndex >= (v.resultStep ?? 2);
    return h("div", { class: "visual-box v-sum" },
      h("div", { class: "v-carry" }, v.carries && v.carries.length ? `进位：${v.carries.join("、")}` : ""),
      h("div", { class: "v-row" }, v.a),
      h("div", { class: "v-row" }, h("span", { class: "v-op" }, v.op || "×"), v.b),
      h("div", { class: "v-line" }),
      h("div", { class: "v-row v-result" }, atEnd ? v.result : "?"),
      h("div", { class: "v-caption" }, v.title || "竖式"),
    );
  }
  if (v.kind === "rect_perimeter") {
    const svg = `<svg viewBox="0 0 320 190" xmlns="http://www.w3.org/2000/svg">
      <rect x="45" y="45" width="200" height="100" rx="4" fill="#fff3dd" stroke="#3a2c22" stroke-width="4"/>
      <text x="145" y="32" text-anchor="middle" font-size="17" font-weight="700" fill="#3a2c22">长 ${v.w} 厘米</text>
      <text x="262" y="100" text-anchor="middle" font-size="17" font-weight="700" fill="#3a2c22">宽 ${v.h} 厘米</text>
      <text x="145" y="102" text-anchor="middle" font-size="15" fill="#8a7a6a">绕边走一圈 = 周长</text>
      <text x="145" y="178" text-anchor="middle" font-size="16" font-weight="700" fill="#d97c06">周长 =（长 + 宽）× 2</text>
    </svg>`;
    return h("div", { class: "visual-box svg-box", innerHTML: svg });
  }
  if (v.kind === "fraction_bar") {
    const parts = v.parts || 8, filled = v.filled || 3;
    let rects = "";
    const cellW = 300 / parts;
    for (let i = 0; i < parts; i++) {
      rects += `<rect x="${10 + i * cellW}" y="18" width="${cellW}" height="44" fill="${i < filled ? "#f5a524" : "#fff"}" stroke="#3a2c22" stroke-width="2.5"/>`;
    }
    const svg = `<svg viewBox="0 0 320 92" xmlns="http://www.w3.org/2000/svg">${rects}
      <text x="160" y="84" text-anchor="middle" font-size="16" font-weight="700" fill="#3a2c22">平均分成 ${parts} 份，涂了 ${filled} 份 = ${filled}/${parts}</text></svg>`;
    return h("div", { class: "visual-box svg-box", innerHTML: svg });
  }
  return h("div", { class: "visual-box teach-example" }, v.example || "");
}

function renderLessonTeach() {
  setBubble(BUBBLE.teach);
  const c = screen.card || {};
  const total = screen.stepTotal || (screen.visual && screen.visual.steps ? screen.visual.steps.length : 1);
  const idx = (screen.stepIndex || 0) + 1;
  const dots = [];
  for (let i = 0; i < total; i++) dots.push(h("span", { class: "step-dot" + (i < idx ? " on" : "") }));
  app.append(
    h("div", { class: "sub" }, beatLine(screen.beat)),
    h("h1", { class: "title" }, `${screen.title || "跟着一步一步看"}：${screen.nodeTitle}`),
    h("div", { class: "teach-read" }, h("b", {}, "是什么  "), c.definition || ""),
    renderTeachVisual(screen.visual, screen.stepIndex || 0),
    h("div", { class: "teach-step" },
      h("div", { class: "step-dots" }, ...dots),
      h("div", { class: "step-count" }, `第 ${idx} / ${total} 步`),
      h("div", { class: "step-text" }, (screen.step && screen.step.text) || ""),
    ),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: screen.action.type }) }, screen.action.label)),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function renderLessonPractice() {
  setBubble(BUBBLE.practice);
  const display = input === "" ? "?" : input;
  const p = screen.progress || { index: 1, total: 4 };
  app.append(
    h("div", { class: "sub" }, beatLine(screen.beat)),
    h("div", { class: "sub" }, `${screen.nodeTitle} · ${screen.kindLabel || "练习"} · 第 ${p.index} / ${p.total} 道`),
    h("div", { class: "prompt" }, screen.prompt),
    h("div", { class: "display" }, display),
    numberPad(),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => submit() }, "就这个")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function renderLessonHint() {
  setBubble(BUBBLE.hint);
  app.append(
    h("div", { class: "sub" }, beatLine(screen.beat)),
    h("h1", { class: "title" }, "小提示"),
    h("div", { class: "prompt small" }, screen.prompt),
    h("p", { class: "bubble" }, screen.hint || ""),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "retry" }) }, screen.action?.label || "再试一次")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function renderLessonExplain() {
  setBubble(BUBBLE.explain);
  const opts = screen.options || [];
  app.append(
    h("div", { class: "sub" }, beatLine(screen.beat)),
    h("div", { class: "sub" }, screen.nodeTitle || ""),
    h("h1", { class: "title", style: "font-size:20px" }, screen.prompt),
    screen.wrong ? h("p", { class: "sub" }, screen.detail || "再想一想") : null,
    h("div", { class: "choices" }, ...opts.map((text, i) =>
      h("button", { class: "choice", onclick: () => dispatch({ type: "choose", value: i }) }, text),
    )),
    h("div", { class: "actions" }, h("button", { class: "btn plain", onclick: () => dispatch({ type: "to_authoring" }) }, "我直接出题")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function renderBook(book) {
  if (!book || !book.length) return null;
  return h("div", { class: "book" },
    h("div", { class: "book-head" }, `我的题册（${book.length}）`),
    ...book.map((e) => h("div", { class: "book-item" },
      h("div", { class: "book-text" }, e.text || ""),
      h("div", { class: "book-author" }, `—— ${e.author || "我"} 出`),
    )),
  );
}

function renderAuthoringL2() {
  const l2 = screen.l2 || { situations: [], quantityCards: [], questionCards: [] };
  const f = authForm;
  const kids = [];

  kids.push(h("div", { class: "auth-step" }, "1. 选一个情境"));
  kids.push(h("div", { class: "choices tight" }, ...l2.situations.map((sit) =>
    h("button", {
      class: "choice" + (f.situationId === sit.id ? " on" : ""),
      onclick: () => { if (f.situationId !== sit.id) { f.situationId = sit.id; f.qty = []; f.questionId = null; f.values = {}; render(); } },
    }, sit.text),
  )));

  kids.push(h("div", { class: "auth-step" }, "2. 选数量卡（可多选）"));
  kids.push(h("div", { class: "card-grid" }, ...l2.quantityCards.map((c) => {
    const sel = f.qty.includes(c.id);
    return h("button", {
      class: "qty" + (sel ? " on" : ""),
      onclick: () => {
        const i = f.qty.indexOf(c.id);
        if (i >= 0) f.qty.splice(i, 1);
        else f.qty.push(c.id);
        const stillSameVar = f.qty.some((id) => (l2.quantityCards.find((x) => x.id === id) || {}).var === c.var);
        if (!stillSameVar) delete f.values[c.var];
        render();
      },
    }, `${c.text}`);
  })));

  const seenVars = new Set();
  const sliders = [];
  for (const id of f.qty) {
    const card = l2.quantityCards.find((x) => x.id === id);
    if (!card || seenVars.has(card.var)) continue;
    seenVars.add(card.var);
    const val = f.values[card.var] ?? card.value;
    sliders.push(h("label", { class: "slider" },
      h("span", {}, `${card.text}：`),
      h("b", {}, String(val)),
      h("input", {
        type: "range", min: "1", max: "99", step: "1", value: String(val),
        oninput: (e) => {
          const n = Number(e.target.value);
          f.values[card.var] = n;
          const b = e.target.parentNode.querySelector("b");
          if (b) b.textContent = String(n);
        },
      }),
    ));
  }
  if (sliders.length) kids.push(h("div", { class: "sliders" }, ...sliders));

  kids.push(h("div", { class: "auth-step" }, "3. 选一个问句"));
  kids.push(h("div", { class: "choices tight" }, ...l2.questionCards.map((q) =>
    h("button", {
      class: "choice" + (f.questionId === q.id ? " on" : ""),
      onclick: () => { f.questionId = q.id; render(); },
    }, `${q.text}（${q.steps >= 2 ? "两步" : "一步"}）`),
  )));

  kids.push(h("div", { class: "actions" }, h("button", {
    class: "btn",
    onclick: () => dispatch({
      type: "author_l2", situationId: f.situationId,
      quantityCardIds: [...f.qty], questionCardId: f.questionId, values: { ...f.values },
    }),
  }, "把这道题交给金满仓")));
  return kids;
}

function renderAuthoring() {
  setBubble((screen.cat && screen.cat.text) || "轮到你出题了：让金满仓做你出的题。");
  const tab = (key, label) => h("button", {
    class: "tab" + (authMode === key ? " on" : ""),
    onclick: () => { authMode = key; render(); },
  }, label);
  const kids = [
    h("div", { class: "sub" }, beatLine(screen.beat)),
    h("h1", { class: "title" }, "出题关"),
    h("p", { class: "sub" }, screen.detail || ""),
    h("div", { class: "tabs" }, tab("l1", "找茬改错"), tab("l2", "拼一道题")),
  ];
  const rec = screen.receipt;
  if (rec && ((authMode === "l1" && rec.kind === "L1") || (authMode === "l2" && rec.kind === "L2"))) {
    kids.push(h("div", { class: "receipt" }, rec.message || "还差一点，再改改。"));
  }
  if (authMode === "l1") {
    if (screen.l1) {
      kids.push(h("div", { class: "auth-prompt" }, ...screen.l1.prompt.split("\n").map((line) => h("div", {}, line))));
      kids.push(h("p", { class: "sub" }, "小老师做错了：点出他错在哪一步？"));
      kids.push(h("div", { class: "choices" }, ...screen.l1.options.map((opt, i) =>
        h("button", { class: "choice", onclick: () => dispatch({ type: "author_l1", l1Id: screen.l1.id, choice: i }) }, opt),
      )));
    } else {
      kids.push(h("p", { class: "sub" }, "找茬题还没准备好，先换「拼一道题」。"));
    }
  } else {
    kids.push(...renderAuthoringL2());
  }
  kids.push(h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")));
  app.append(...kids);
}

function renderStuckCard() {
  setBubble(BUBBLE.stuck);
  app.append(
    h("div", { class: "sub" }, beatLine(screen.beat)),
    h("div", { class: "stuck-card" },
      h("div", { class: "stuck-tag" }, "卡点小卡"),
      h("div", { class: "stuck-msg" }, screen.message || ""),
    ),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "start_remedy" }) }, screen.action?.label || "30 秒补救")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function renderRemedyQuestion() {
  setBubble(BUBBLE.remedy);
  const display = input === "" ? "?" : input;
  app.append(
    h("div", { class: "sub" }, beatLine(screen.beat)),
    h("div", { class: "sub" }, `30 秒补救 · ${screen.nodeTitle || ""}`),
    screen.detail ? h("p", { class: "sub" }, screen.detail) : null,
    h("div", { class: "prompt" }, screen.prompt),
    h("div", { class: "display" }, display),
    numberPad(),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => submit() }, "就这个")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function renderRemedyResult() {
  setBubble(BUBBLE.remedyDone);
  app.append(
    h("div", { class: "sub" }, beatLine(screen.beat)),
    h("div", { class: "stuck-card" },
      h("div", { class: "stuck-tag" }, "小提示"),
      h("div", { class: "stuck-msg" }, screen.message || ""),
    ),
    screen.withinLimit === false ? h("p", { class: "sub" }, "超过 30 秒也没关系，慢慢来。") : null,
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "resume_practice" }) }, screen.action?.label || "接着练")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "end" }) }, "今天就到这")),
  );
}

function renderGateFailed() {
  setBubble((screen.cat && screen.cat.text) || BUBBLE.gateFail);
  app.append(
    h("h1", { class: "title" }, "再过一次闸"),
    h("p", { class: "sub" }, `「${screen.nodeTitle}」还差一点，换条路再来：`),
    h("ul", { class: "miss" }, ...(screen.missing || []).map((m) => h("li", {}, m))),
    h("p", { class: "sub" }, screen.detail || ""),
    h("div", { class: "actions" }, ...(screen.actions || []).map((a) => {
      const first = a.type === "retry_practice";
      return h("button", { class: "btn" + (first ? "" : " plain"), onclick: () => dispatch({ type: a.type }) }, a.label);
    })),
  );
}

function renderMap() {
  setBubble((screen.cat && screen.cat.text) || "军师，点一块发光的图块，咱们开工！");
  const w = { materials: screen.materials ?? 0, built: screen.built || [] };
  const items = screen.buildItems || [];
  const byId = new Map(items.map((it) => [it.id, it]));
  const builtIds = new Set(w.built.map((b) => b.itemId || b.id));
  const baseBuilt = w.built.map((b) => byId.get(b.itemId || b.id)).filter((it) => it && it.where === "洞府");
  const catBuilt = w.built.map((b) => byId.get(b.itemId || b.id)).filter((it) => it && it.where === "金满仓");

  app.append(
    h("div", { class: "world-head" },
      h("h1", { class: "title", style: "margin:0;font-size:20px" }, "金满仓的洞府"),
      h("span", { class: "materials" }, `灵砂 ${w.materials}`),
    ),
    h("div", { class: "world-scene" + (w.built.length ? " has-buildings" : "") },
      h("div", { class: "scene-row" }, h("b", {}, "洞府里："), ...(baseBuilt.length ? baseBuilt.map((it) => h("span", { class: "built-chip" }, it.name)) : [h("span", { class: "muted" }, "还空着")])),
      h("div", { class: "scene-row" }, h("b", {}, "金满仓身上："), ...(catBuilt.length ? catBuilt.map((it) => h("span", { class: "built-chip" }, it.name)) : [h("span", { class: "muted" }, "只有金链子")])),
    ),
    screen.notice ? h("div", { class: "receipt" }, screen.notice) : null,
    h("p", { class: "sub", style: "text-align:left;margin:8px 0 2px" }, screen.objective || ""),
    h("p", { class: "sub", style: "text-align:left;margin:2px 0 8px" }, screen.buildGoal || ""),
  );

  // 地图：按年级带分组，只有外沿节点可点
  const frontier = new Set(screen.frontier || []);
  for (const band of screen.bands || []) {
    const ns = (screen.nodes || []).filter((n) => n.band === band);
    app.append(h("div", { class: "map-band" },
      h("div", { class: "map-band-title" }, `${band} · ${ns.filter((n) => n.status === "已会").length}/${ns.length} 已亮`),
      h("div", { class: "map-nodes" }, ...ns.map((n) => {
        const lit = n.status === "已会";
        const canGo = frontier.has(n.id);
        const cls = "node" + (lit ? " lit" : canGo ? " open" : n.status === "默认" ? " assumed" : " dim");
        const label = lit ? "已亮" : canGo ? "可去" : n.status === "默认" ? "默认" : n.status === "待确认" ? "待确认" : "未开";
        return h("button", {
          class: cls, title: n.title, disabled: canGo ? null : "true",
          onclick: canGo ? () => dispatch({ type: "start", nodeId: n.id }) : null,
        }, h("span", { class: "node-name" }, n.title), h("span", { class: "node-tag" }, label));
      }))),
    );
  }

  // 工地：用灵砂建东西
  app.append(h("div", { class: "auth-step" }, "工地（花灵砂，看得见的变化）"));
  app.append(h("div", { class: "build-list" }, ...items.map((it) => {
    const owned = builtIds.has(it.id);
    const afford = w.materials >= it.cost;
    return h("button", {
      class: "build-item" + (owned ? " owned" : afford ? " afford" : ""),
      disabled: owned || !afford ? "true" : null,
      onclick: () => dispatch({ type: "build", itemId: it.id }),
    }, `${owned ? "已建" : "建"}「${it.name}」· ${it.cost} 灵砂（${it.where}）`);
  })));

  const bookEl = renderBook(screen.book);
  if (bookEl) app.append(bookEl);
  app.append(renderFluencyEntry());
}

function renderSprintQuestion() {
  setBubble(BUBBLE.sprint);
  const display = input === "" ? "?" : input;
  app.append(
    h("div", { class: "sprint-top" },
      h("span", { class: "badge" }, `剩余 `), h("b", { id: "sprint-left" }, `${Math.ceil((screen.timeLeftMs || 0) / 1000)} 秒`),
      h("span", { class: "badge" }, `连击 ${screen.streak ?? 0}`),
      h("span", { class: "badge" }, `答 ${screen.answered ?? 0} · 对 ${screen.correct ?? 0}`),
    ),
    h("div", { class: "prompt" }, screen.prompt),
    h("div", { class: "display" }, display),
    numberPad(),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => submit() }, "就这个")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "fluency_end" }) }, "先结束这轮")),
  );
}

function renderSenseQuestion() {
  setBubble(BUBBLE.sense);
  const display = input === "" ? "?" : input;
  app.append(
    h("div", { class: "sprint-top" },
      h("span", { class: "badge" }, screen.kindLabel || "数感"),
      h("span", { class: "badge" }, `今天还剩 ${remainText(screen.remainingMs ?? remainingFitnessMs(state.today))}`),
    ),
    h("p", { class: "sub" }, "一题占 30 秒额度；可以用草稿纸，也可以心算。"),
    h("div", { class: "prompt" }, screen.prompt),
    h("div", { class: "display" }, display),
    numberPad(),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => submit() }, "就这个")),
    h("div", { class: "footer" }, h("button", { class: "btn ghost", onclick: () => dispatch({ type: "fluency_end" }) }, "先不玩了")),
  );
}

function renderFluencyResult() {
  setBubble((screen.cat && screen.cat.text) || screen.praise || "");
  const rem = typeof screen.remainingMs === "number" ? screen.remainingMs : remainingFitnessMs(state.today);
  const closed = !!screen.closed;
  const kids = [];
  if (screen.mode === "sprint") {
    kids.push(
      h("h1", { class: "title" }, "90 秒冲刺结束！"),
      h("p", { class: "sub" }, `答了 ${screen.answered} 题 · 对了 ${screen.correct} 题 · 最高连击 ${screen.streakMax}`),
      h("p", { class: "sub" }, `熟练倍率 ×${screen.multiplier}（只影响称号与倍率，不影响关卡进度）`),
      h("p", { class: "sub" }, `这轮记了 ${Math.round((screen.chargedMs || 0) / 1000)} 秒额度 · 今天还剩 ${remainText(rem)}`),
    );
  } else {
    kids.push(
      h("h1", { class: "title" }, screen.correct ? "答对啦！" : "差一点！"),
      h("div", { class: "prompt small" }, screen.prompt || ""),
      screen.correct ? null : h("p", { class: "sub" }, `正确答案：${screen.answer}`),
      h("div", { class: "teach-box" }, h("div", { class: "teach-row" }, h("b", {}, "小套路"), h("span", {}, screen.explain || ""))),
      h("p", { class: "sub" }, `这题记了 ${Math.round((screen.chargedMs || 0) / 1000)} 秒额度 · 今天还剩 ${remainText(rem)}`),
    );
  }
  kids.push(h("div", { class: "bubble" }, screen.praise || ""));
  if (closed) {
    kids.push(h("p", { class: "sub" }, "今天的 3 分钟练完了，明天再来！"));
    kids.push(h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "fluency_exit" }) }, "回到刚才")));
  } else {
    kids.push(h("div", { class: "actions" },
      h("button", { class: "btn", onclick: () => dispatch({ type: screen.mode === "sprint" ? "start_sprint" : "start_sense" }) }, screen.mode === "sprint" ? "再来一轮" : "再来一题"),
      h("button", { class: "btn plain", onclick: () => dispatch({ type: "fluency_exit" }) }, "回到刚才"),
    ));
  }
  app.append(...kids);
}

function renderFluencyClosed() {
  setBubble("金满仓：今天的额度用完了，明天再来！");
  app.append(
    h("h1", { class: "title" }, screen.title || "今天练完了"),
    h("p", { class: "sub" }, screen.message || "今天的 3 分钟练完了，明天再来！"),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => dispatch({ type: "fluency_exit" }) }, screen.action?.label || "回到刚才")),
  );
}

function renderQuestion() {
  setBubble(BUBBLE.question);
  const display = input === "" ? "?" : input;
  app.append(
    h("div", { class: "sub" }, screen.nodeTitle || ""),
    h("div", { class: "prompt" }, screen.prompt),
    h("div", { class: "display" }, display),
    numberPad(),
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
  setBubble((screen.cat && screen.cat.text) || BUBBLE.done);
  const s = screen.summary || { answered: 0, correct: 0 };
  const litPart = typeof s.lit === "number" ? ` · 点亮 ${s.lit} 块` : "";
  app.append(
    h("h1", { class: "title" }, screen.title),
    h("p", { class: "sub" }, `答了 ${s.answered} 题 · 对了 ${s.correct} 题${litPart}`),
    renderBook(screen.book),
    h("div", { class: "actions" },
      h("button", { class: "btn", onclick: () => dispatch({ type: "resume" }) }, screen.action?.label || "接着来"),
      h("button", { class: "btn plain", onclick: () => dispatch({ type: "open_map" }) }, "回洞府地图"),
    ),
    renderFluencyEntry(),
  );
}

window.addEventListener("keydown", (e) => {
  const numeric = screen && (screen.kind === "question" || screen.kind === "check_question" || screen.kind === "lesson_practice" || screen.kind === "lesson_warmup" || screen.kind === "remedy_question" || screen.kind === "sprint_question" || screen.kind === "sense_question");
  if (!numeric) return;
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
  const KNOWN = ["idle", "check", "lesson", "done", "map"];
  if (!KNOWN.includes(state.phase)) { state = createInitialState(); screen = null; }
  setInterval(() => { outbox.flush().catch(() => {}); }, 15000);
  window.addEventListener("online", () => { outbox.flush().catch(() => {}); });
  render();
  if (state.phase === "idle" && !(state.cat && state.cat.openingSeen)) {
    dispatch({ type: "opening" });
  }
  outbox.flush().catch(() => {});
}

boot();
