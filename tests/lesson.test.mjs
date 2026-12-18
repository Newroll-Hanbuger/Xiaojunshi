import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createInitialState, step } from "../src/engine.mjs";
import { LESSON_CAP_MS, LESSON_BEATS } from "../src/flow.mjs";

const map = JSON.parse(fs.readFileSync(new URL("../content/map.json", import.meta.url), "utf8"));
const NODE = map.nodes.find((n) => n.id === "g3.mul.2x1");
const itemOf = (id) => map.items.find((i) => i.id === id);

function harness(plan = {}) {
  let n = 0;
  const ids = () => `id-${++n}`;
  let t = 1000;
  let state = createInitialState();
  const screens = [];
  const events = [];
  function go(action, advanceMs = 3000) {
    t += advanceMs;
    const out = step({ content: map, state, action, now: t, newId: ids });
    state = out.state;
    screens.push(out.screen);
    events.push(...out.events);
    return out;
  }
  return {
    go,
    get state() { return state; },
    get now() { return t; },
    get screens() { return screens; },
    get events() { return events; },
  };
}

// 起点第一块试金石答错 → 直接进入这一块的教具屏（没有旧题可热身）
function enterLesson(h) {
  let r = h.go({ type: "start" });
  assert.equal(r.screen.kind, "check_question");
  r = h.go({ type: "answer", value: "27" });
  assert.equal(r.screen.kind, "lesson_teach");
  return r;
}

function answerPractice(h, value) {
  return h.go({ type: "answer", value: String(value) });
}

// 出题闸门：把当前找茬题选对，交出有效题（默认第 1 道 l1.1，correctIndex 0）
function passAuthoring(h) {
  const a = h.go({ type: "author_l1", l1Id: "l1.1", choice: map.authoring.l1[0].correctIndex });
  return a;
}

// 第二次错 → 卡点卡 → 30 秒补救（选对）→ 接着练
function finishStuck(h) {
  const rem = h.go({ type: "start_remedy" });
  assert.equal(rem.screen.kind, "remedy_question");
  const it = itemOf(rem.screen.itemId);
  const ans = h.go({ type: "answer", value: String(it.answer) });
  assert.equal(ans.screen.kind, "remedy_result");
  return h.go({ type: "resume_practice" });
}

test("教具屏：节拍 2/5（教具 5 分钟）、有定义/技能/例子/边界例，教完进练习第一题", () => {
  const h = harness();
  const t = enterLesson(h);
  assert.deepEqual({ key: t.screen.beat.key, label: t.screen.beat.label, minutes: t.screen.beat.minutes, index: t.screen.beat.index, total: t.screen.beat.total },
    { key: "teach", label: "教具与例题", minutes: 5, index: 2, total: 5 });
  assert.equal(t.screen.card.definition, NODE.card.definition);
  assert.equal(t.screen.card.example, NODE.card.example);
  assert.ok(t.screen.card.boundaryCase);
  assert.equal(t.screen.mode, "first");

  const p = h.go({ type: "teach_done" });
  assert.equal(p.screen.kind, "lesson_practice");
  assert.equal(p.screen.itemId, "g3.mul.2x1#p1");
  assert.equal(p.screen.kindLabel, "练习");
  assert.deepEqual(p.screen.progress, { index: 1, total: 4 });
  assert.equal(p.screen.beat.key, "practice");
  assert.equal(p.screen.beat.minutes, 4);
  assert.equal(p.events[0].type, "item_present");
  assert.equal(p.events[0].mode, "practice");
});

test("答错先提示再试：第一次错给提示不改进度，第二次错记在案（mistake）才进下一题", () => {
  const h = harness();
  enterLesson(h);
  h.go({ type: "teach_done" });

  const h1 = h.go({ type: "answer", value: "27" });
  assert.equal(h1.screen.kind, "lesson_hint");
  assert.equal(h1.screen.itemId, "g3.mul.2x1#p1");
  assert.match(h1.screen.hint, /进位乘法/);
  assert.deepEqual(h1.events.map((e) => e.type), ["answer", "triage", "hint"]);
  assert.equal(h1.events[1].category, "concept");
  assert.equal(h1.events[1].fingerprintId, "fp.mul.as.add");
  assert.equal(h1.events[0].correct, false);
  assert.equal(h1.state.lesson.practicePos, 0);
  assert.equal(h1.state.lesson.attempts["g3.mul.2x1#p1"], 1);
  assert.equal(h1.state.lesson.mistakes.length, 0);

  const retry = h.go({ type: "retry" });
  assert.equal(retry.screen.kind, "lesson_practice");
  assert.equal(retry.screen.itemId, "g3.mul.2x1#p1");

  const h2 = h.go({ type: "answer", value: "28" });
  assert.equal(h2.screen.kind, "stuck_card");
  assert.deepEqual(h2.events.map((e) => e.type), ["answer", "triage", "mistake", "stuck_card"]);
  assert.equal(h2.events[0].attempt, 2);
  assert.equal(h2.state.lesson.correct["g3.mul.2x1#p1"], false);
  assert.deepEqual(h2.state.lesson.mistakes, ["g3.mul.2x1#p1"]);
  assert.equal(h2.state.lesson.practicePos, 0); // 补救关后才推进
  assert.equal(h2.state.totals.answered, 3); // 试金石 1 + 练习两次

  const next = finishStuck(h);
  assert.equal(next.screen.kind, "lesson_practice");
  assert.equal(next.screen.itemId, "g3.mul.2x1#p2");
  assert.equal(next.state.lesson.practicePos, 1);
  assert.equal(next.state.totals.answered, 4); // 多了一次补救题
});

test("只做对原题不能过闸：变式没过 + 讲清答错再答对 → gate_failed，不点亮，给出换路选项", () => {
  const h = harness();
  enterLesson(h);
  h.go({ type: "teach_done" });

  answerPractice(h, 72);    // p1 对
  answerPractice(h, 144);   // p2 对
  // v1 连错两次
  assert.equal(h.go({ type: "answer", value: "85" }).screen.kind, "lesson_hint");
  h.go({ type: "retry" });
  let r = answerPractice(h, "80");
  assert.equal(r.screen.kind, "stuck_card");
  r = finishStuck(h);
  assert.equal(r.screen.itemId, "g3.mul.2x1#v2");
  // v2 连错两次
  assert.equal(h.go({ type: "answer", value: "70" }).screen.kind, "lesson_hint");
  h.go({ type: "retry" });
  r = answerPractice(h, "71");
  assert.equal(r.screen.kind, "stuck_card");
  r = finishStuck(h);
  assert.equal(r.screen.kind, "lesson_explain");
  assert.equal(r.screen.beat.key, "explain");
  assert.equal(r.screen.beat.minutes, 3);
  assert.equal(r.screen.options.length, 3);
  assert.equal(r.screen.correctIndex, undefined);

  // 讲清先选错：不推进、给提示
  const wrong = h.go({ type: "choose", value: (NODE.explain.correctIndex + 1) % 3 });
  assert.equal(wrong.screen.kind, "lesson_explain");
  assert.equal(wrong.screen.wrong, true);
  assert.equal(wrong.state.lesson.explainAttempts, 1);
  assert.match(wrong.screen.detail, /再想一想/);

  // 再选对 → 出题屏（必须有有效题才谈结算）
  const auth = h.go({ type: "choose", value: NODE.explain.correctIndex });
  assert.equal(auth.screen.kind, "lesson_authoring");
  assert.equal(auth.screen.beat.key, "explain");
  const g = passAuthoring(h);
  assert.equal(g.screen.kind, "gate_failed");
  assert.equal(g.screen.nodeId, "g3.mul.2x1");
  assert.ok(g.screen.missing.some((m) => /变式还差 2 道/.test(m)), JSON.stringify(g.screen.missing));
  assert.ok(g.screen.missing.some((m) => /换情境/.test(m)));
  assert.deepEqual(g.screen.actions.map((a) => a.type), ["retry_practice", "reteach", "end"]);
  assert.equal(g.state.lesson.step, "gate_failed");
  assert.notEqual(g.state.nodes["g3.mul.2x1"].status, "已会");
  assert.ok(!g.events.some((e) => e.type === "node_lit"));
  const gf = g.events.find((e) => e.type === "gate_failed");
  assert.ok(gf);
  assert.equal(gf.variantOk, 0);
  assert.equal(gf.transferOk, false);
  assert.equal(g.state.lesson.explainAttempts, 2);
  assert.equal(g.state.totals.answered, 11); // 试金石 1 + p1,p2 + v1×2 + v2×2 + 两次补救 + 讲清×2
});

test("过闸：变式 2 道对（含换情境）+ 讲清对 → 点亮、解锁下一块", () => {
  const h = harness();
  enterLesson(h);
  h.go({ type: "teach_done" });
  for (const v of ["72", "144", "90"]) {
    const r = answerPractice(h, v);
    assert.equal(r.screen.kind, "lesson_practice");
  }
  const ex = answerPractice(h, "72"); // v2 换情境
  assert.equal(ex.screen.kind, "lesson_explain");
  const auth = h.go({ type: "choose", value: NODE.explain.correctIndex });
  assert.equal(auth.screen.kind, "lesson_authoring");
  const lit = passAuthoring(h);
  assert.equal(lit.screen.kind, "check_passed");
  assert.equal(lit.screen.via, "gate");
  assert.equal(lit.screen.nodeId, "g3.mul.2x1");
  assert.equal(lit.screen.lit, 1);
  assert.equal(lit.screen.done, false);
  assert.ok(lit.screen.nextNodeId);
  assert.equal(lit.state.nodes["g3.mul.2x1"].status, "已会");
  assert.equal(lit.state.phase, "check");
  assert.equal(lit.state.lesson, null);
  const nl = lit.events.find((e) => e.type === "node_lit");
  assert.ok(nl);
  assert.equal(nl.via, "gate");
  // 节拍顺序：教具 5 → 练习 4 → 讲清 3
  const beats = h.screens.filter((s) => s.beat).map((s) => s.beat.key);
  assert.deepEqual([...new Set(beats)], ["teach", "practice", "explain"]);
  // 练习事件都带 mode=practice 与 rtMs
  const pa = h.events.filter((e) => e.type === "answer" && e.mode === "practice");
  assert.equal(pa.length, 4);
  assert.ok(pa.every((e) => e.correct === true && e.rtMs === 3000));
});

test("没过闸换条路：再看一遍教具（换表征）→ 只重练没过的变式 → 过闸", () => {
  const h = harness();
  enterLesson(h);
  h.go({ type: "teach_done" });
  answerPractice(h, 72); answerPractice(h, 144);
  let r = answerPractice(h, "85"); // v1 错一次 → 提示
  assert.equal(r.screen.kind, "lesson_hint");
  h.go({ type: "retry" });
  r = answerPractice(h, "80");     // 第二次错 → 卡点卡 → 补救 → 下一题
  assert.equal(r.screen.kind, "stuck_card");
  r = finishStuck(h);
  assert.equal(r.screen.itemId, "g3.mul.2x1#v2");
  r = answerPractice(h, "70");
  assert.equal(r.screen.kind, "lesson_hint");
  h.go({ type: "retry" });
  r = answerPractice(h, "71");
  assert.equal(r.screen.kind, "stuck_card");
  r = finishStuck(h);
  assert.equal(r.screen.kind, "lesson_explain");
  const explainOut = h.go({ type: "choose", value: NODE.explain.correctIndex });
  assert.equal(explainOut.screen.kind, "lesson_authoring");
  assert.equal(passAuthoring(h).screen.kind, "gate_failed");

  const re = h.go({ type: "reteach" });
  assert.equal(re.screen.kind, "lesson_teach");
  assert.equal(re.screen.mode, "reteach");
  assert.equal(re.screen.title, "换个说法再看一遍");
  assert.equal(re.screen.beat.key, "teach");

  const p = h.go({ type: "teach_done" });
  assert.equal(p.screen.kind, "lesson_practice");
  assert.equal(p.screen.itemId, "g3.mul.2x1#v1");
  assert.deepEqual(p.state.lesson.practiceQueue, ["g3.mul.2x1#v1", "g3.mul.2x1#v2"]);
  assert.deepEqual(p.screen.progress, { index: 1, total: 2 });

  const p2 = answerPractice(h, "90");
  assert.equal(p2.screen.itemId, "g3.mul.2x1#v2");
  const lit = answerPractice(h, "72"); // 讲清已过 → 练完直接过闸，不用重讲
  assert.equal(lit.screen.kind, "check_passed");
  assert.equal(lit.screen.via, "gate");
  assert.equal(lit.state.nodes["g3.mul.2x1"].status, "已会");
  assert.equal(lit.events.filter((e) => e.type === "node_lit").length, 1);
});

test("硬上限：进课满 16 分钟再作答 → 自动收尾（time_cap），进度留存、可接着来", () => {
  const h = harness();
  const t = enterLesson(h);
  const startedAt = t.state.lesson.startedAt;
  assert.equal(LESSON_CAP_MS, LESSON_BEATS.reduce((n, b) => n + b.minutes, 0) * 60000);
  assert.equal(LESSON_CAP_MS, 16 * 60000);

  // 上限前 1 秒仍正常
  const p = step({ content: map, state: t.state, action: { type: "teach_done" }, now: startedAt + LESSON_CAP_MS - 1000, newId: (() => { let k = 0; return () => `cap-${++k}`; })() });
  assert.equal(p.screen.kind, "lesson_practice");
  assert.equal(p.state.phase, "lesson");

  const over = step({ content: map, state: p.state, action: { type: "answer", value: "72" }, now: startedAt + LESSON_CAP_MS, newId: (() => { let k = 0; return () => `cap2-${++k}`; })() });
  assert.equal(over.screen.kind, "done");
  assert.equal(over.screen.title, "到点了，今天就到这");
  assert.equal(over.state.phase, "done");
  assert.ok(over.state.paused && over.state.paused.phase === "lesson");
  const end = over.events.find((e) => e.type === "session_end");
  assert.equal(end.reason, "time_cap");
  assert.equal(over.screen.summary.lit, 0);
});

test("提前结束保留进度，接着来能续上（回到刚才那道练习）", () => {
  const h = harness();
  enterLesson(h);
  h.go({ type: "teach_done" });
  const p1 = answerPractice(h, 72); // p1 对，屏上已是 p2
  assert.equal(p1.screen.itemId, "g3.mul.2x1#p2");

  const ended = h.go({ type: "end" });
  assert.equal(ended.screen.kind, "done");
  assert.equal(ended.state.phase, "done");
  assert.equal(ended.screen.summary.lit, 0);
  assert.equal(ended.events.find((e) => e.type === "session_end").reason, "early");
  assert.equal(ended.state.paused.phase, "lesson");

  const resumed = h.go({ type: "resume" });
  assert.equal(resumed.screen.kind, "lesson_practice");
  assert.equal(resumed.screen.itemId, "g3.mul.2x1#p2");
  assert.equal(resumed.screen.progress.index, 2);
  assert.equal(resumed.state.phase, "lesson");
  assert.equal(resumed.state.lesson.practicePos, 1);
  assert.ok(resumed.events.some((e) => e.type === "session_start" && e.resumed === true));
});

test("旧题热身：已有亮过的块时，进新的一块先做旧题热身（节拍 1/5，3 分钟）", () => {
  const h = harness();
  h.go({ type: "start" });
  h.go({ type: "answer", value: "72" });
  const pass = h.go({ type: "answer", value: "72" });
  assert.equal(pass.screen.kind, "check_passed");
  h.go({ type: "next_node" }); // 三位数乘一位数
  const fail = h.go({ type: "answer", value: "500" }); // 128×4=512，故意答错 → 进课
  assert.equal(fail.screen.kind, "lesson_warmup");
  assert.equal(fail.screen.beat.key, "warmup");
  assert.equal(fail.screen.beat.minutes, 3);
  assert.equal(fail.screen.beat.index, 1);
  assert.equal(fail.screen.itemId, "g3.mul.2x1#p1");
  assert.deepEqual(fail.screen.progress, { index: 1, total: 1 });
  assert.equal(fail.state.nodes["g3.mul.2x1"].status, "已会");

  const doneWarm = h.go({ type: "answer", value: "72" });
  assert.equal(doneWarm.screen.kind, "lesson_teach");
  assert.equal(doneWarm.screen.beat.key, "teach");
  assert.equal(doneWarm.state.totals.correct, 3);
  const warmAns = doneWarm.events.find((e) => e.type === "answer");
  assert.equal(warmAns.mode, "warmup");
});

test("教具分步演示：起点块有竖式 visual 与 3 步过程，teach_next 逐步推进，走完才提示开始练", () => {
  const h = harness();
  const t = enterLesson(h);
  assert.equal(t.screen.visual.kind, "vertical");
  assert.equal(t.screen.visual.a, "24");
  assert.equal(t.screen.visual.op, "×");
  assert.equal(t.screen.visual.b, "3");
  assert.equal(t.screen.visual.result, "72");
  assert.equal(t.screen.stepTotal, 3);
  assert.equal(t.screen.stepIndex, 0);
  assert.match(t.screen.step.text, /个位：4 × 3 = 12/);
  assert.equal(t.screen.action.type, "teach_next");
  assert.equal(t.screen.action.label, "下一步");

  const s1 = h.go({ type: "teach_next" });
  assert.equal(s1.screen.stepIndex, 1);
  assert.match(s1.screen.step.text, /进位的 1/);
  assert.equal(s1.screen.action.type, "teach_next");

  const s2 = h.go({ type: "teach_next" });
  assert.equal(s2.screen.stepIndex, 2);
  assert.match(s2.screen.step.text, /24 × 3 = 72/);
  assert.equal(s2.screen.action.type, "teach_done");
  assert.equal(s2.screen.action.label, "看懂了，开始练");
  const p = h.go({ type: "teach_done" });
  assert.equal(p.screen.kind, "lesson_practice");
});
