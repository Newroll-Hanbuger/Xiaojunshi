import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createInitialState, step } from "../src/engine.mjs";
import { DAILY_FITNESS_LIMIT_MS, SPRINT_MS, SENSE_ITEM_MS, sprintMultiplier, remainingFitnessMs } from "../src/fluency.mjs";

const map = JSON.parse(fs.readFileSync(new URL("../content/map.json", import.meta.url), "utf8"));
const SPRINT = map.fluency.sprint.items;
const SENSE = map.fluency.sense.puzzles;

function harness(now0 = 1_700_000_000_000) {
  let n = 0;
  const ids = () => `fl-${++n}`;
  let t = now0;
  let state = createInitialState();
  function go(action, advanceMs = 3000) {
    t += advanceMs;
    const out = step({ content: map, state, action, now: t, newId: ids });
    state = out.state;
    return out;
  }
  return { go, get state() { return state; }, get now() { return t; } };
}

test("90 秒冲刺：出题→答对连击→到点即停（time_up），不碰错题/节点/进度，只记倍率", () => {
  const h = harness();
  const s0 = h.go({ type: "start_sprint" });
  assert.equal(s0.screen.kind, "sprint_question");
  assert.equal(s0.screen.itemId, SPRINT[0].id);
  assert.equal(s0.screen.prompt, SPRINT[0].prompt);
  assert.equal(s0.screen.timeLeftMs, SPRINT_MS);
  assert.equal(s0.screen.streak, 0);
  assert.equal(s0.state.phase, "fluency");
  assert.ok(s0.events.some((e) => e.type === "session_start" && e.kind === "sprint"));

  const a1 = h.go({ type: "answer", value: String(SPRINT[0].answer) });
  assert.equal(a1.screen.kind, "sprint_question");
  assert.equal(a1.screen.itemId, SPRINT[1].id);
  assert.equal(a1.screen.streak, 1);
  assert.equal(a1.screen.answered, 1);
  assert.equal(a1.screen.correct, 1);
  assert.equal(a1.screen.timeLeftMs, SPRINT_MS - 3000);
  const ans = a1.events.find((e) => e.type === "answer" && e.mode === "sprint");
  assert.equal(ans.correct, true);
  assert.equal(ans.streak, 1);

  // 到点（累计 90 秒）后作答：直接收尾，不处理这道答案
  const end = h.go({ type: "answer", value: "1" }, SPRINT_MS - 3000);
  assert.equal(end.screen.kind, "fluency_result");
  assert.equal(end.screen.mode, "sprint");
  assert.equal(end.screen.reason, "time_up");
  assert.equal(end.screen.answered, 1);
  assert.equal(end.screen.correct, 1);
  assert.equal(end.screen.streakMax, 1);
  assert.equal(end.screen.chargedMs, SPRINT_MS);
  assert.equal(end.screen.multiplier, 1.25);
  assert.equal(end.screen.remainingMs, DAILY_FITNESS_LIMIT_MS - SPRINT_MS);
  assert.equal(end.screen.closed, false);
  assert.equal(end.state.today.fitnessMs, SPRINT_MS);
  assert.equal(end.state.today.multiplier, 1.25);
  assert.equal(end.state.phase, "idle");
  assert.equal(end.state.fluency, null);
  assert.deepEqual(end.state.nodes, {});
  assert.deepEqual(end.state.lesson, null);
  assert.equal(end.state.fluencyLog.length, 1);
  assert.equal(end.state.fluencyLog[0].mode, "sprint");
  assert.ok(end.events.some((e) => e.type === "session_end" && e.reason === "time_up"));
  assert.ok(end.events.some((e) => e.type === "fluency_round" && e.mode === "sprint"));
});

test("冲刺可重来；每日累计满 3 分钟后入口收起（提示明天再来）", () => {
  const h = harness();
  h.go({ type: "start_sprint" });
  const r1 = h.go({ type: "fluency_timeout" });
  assert.equal(r1.screen.kind, "fluency_result");
  assert.equal(r1.screen.closed, false);
  assert.equal(r1.state.today.fitnessMs, 90000);

  const again = h.go({ type: "start_sprint" });
  assert.equal(again.screen.kind, "sprint_question"); // 可重来
  assert.equal(again.screen.timeLeftMs, 90000);
  const r2 = h.go({ type: "fluency_timeout" });
  assert.equal(r2.screen.closed, true);
  assert.equal(r2.screen.remainingMs, 0);
  assert.equal(r2.state.today.fitnessMs, 180000);

  const closed = h.go({ type: "start_sprint" });
  assert.equal(closed.screen.kind, "fluency_closed");
  assert.match(closed.screen.message, /明天再来/);
  assert.equal(closed.state.phase, "idle");
  const closed2 = h.go({ type: "start_sense" });
  assert.equal(closed2.screen.kind, "fluency_closed");
  assert.equal(closed2.state.phase, "idle");
  // 关门屏点「回到刚才」→ 回欢迎屏
  const back = h.go({ type: "fluency_exit" });
  assert.equal(back.screen.kind, "welcome");
});

test("数感玩法独立一栏：拆数/估算/找规律三类题，一题占 30 秒额度，不进错题，不算错", () => {
  assert.deepEqual([...new Set(SENSE.map((p) => p.kind))].sort(), ["estimate", "pattern", "split"]);
  assert.equal(SENSE.filter((p) => p.kindLabel === "拆数").length >= 3, true);
  assert.ok(SENSE.some((p) => /324 = 18 × \?/.test(p.prompt)));
  // 冲刺题与数感题不重样
  const sprintIds = new Set(SPRINT.map((i) => i.id));
  assert.ok(SENSE.every((p) => !sprintIds.has(p.id)));

  const h = harness();
  const q = h.go({ type: "start_sense" });
  assert.equal(q.screen.kind, "sense_question");
  assert.equal(q.screen.kindLabel, "拆数");
  assert.equal(q.screen.puzzleId, "fl.n.1");
  assert.equal(q.screen.prompt, "36 × 5 = 36 × 10 ÷ 2 = ?");
  assert.equal(q.screen.slotMs, SENSE_ITEM_MS);
  assert.equal(q.state.phase, "fluency");

  const res = h.go({ type: "answer", value: "180" });
  assert.equal(res.screen.kind, "fluency_result");
  assert.equal(res.screen.mode, "sense");
  assert.equal(res.screen.correct, true);
  assert.equal(res.screen.answer, 180);
  assert.equal(res.screen.chargedMs, 30000);
  assert.equal(res.screen.remainingMs, 150000);
  assert.match(res.screen.explain, /36×10=360/);
  assert.equal(res.state.today.fitnessMs, 30000);
  assert.equal(res.state.today.senseIndex, 1);
  assert.equal(res.state.phase, "idle");
  assert.deepEqual(res.state.errors, []);
  assert.ok(!res.events.some((e) => e.type === "mistake"));
  assert.ok(res.events.some((e) => e.type === "fluency_round" && e.mode === "sense" && e.correct === true));

  // 下一题轮换到第二题；答错也给解释、不记错题
  const q2 = h.go({ type: "start_sense" });
  assert.equal(q2.screen.puzzleId, "fl.n.2");
  const w = h.go({ type: "answer", value: "0" });
  assert.equal(w.screen.mode, "sense");
  assert.equal(w.screen.correct, false);
  assert.equal(w.screen.answer, 400);
  assert.match(w.screen.explain, /25×4=100/);
  assert.equal(w.state.today.fitnessMs, 60000);
  assert.deepEqual(w.state.errors, []);
});

test("每日额度：6 道数感正好 3 分钟；隔天自动重置额度与倍率", () => {
  const h = harness();
  let last;
  for (let i = 0; i < 6; i++) {
    const q = h.go({ type: "start_sense" });
    assert.equal(q.screen.kind, "sense_question");
    const p = SENSE[i % SENSE.length];
    last = h.go({ type: "answer", value: String(p.answer) });
    assert.equal(last.screen.kind, "fluency_result");
  }
  assert.equal(last.state.today.fitnessMs, 180000);
  assert.equal(last.screen.remainingMs, 0);
  assert.equal(last.screen.closed, true);
  assert.equal(h.go({ type: "start_sense" }).screen.kind, "fluency_closed");

  // 隔天：ensureToday 重置额度、数感序号、倍率
  const nextDay = h.go({ type: "start_sense" }, 24 * 60 * 60 * 1000);
  assert.equal(nextDay.screen.kind, "sense_question");
  assert.equal(nextDay.screen.remainingMs, 180000);
  assert.equal(nextDay.state.today.fitnessMs, 0);
  assert.equal(nextDay.state.today.multiplier, 1);
  assert.equal(nextDay.state.today.senseIndex, 0);
});

test("倍率只记不改闸门：练过冲刺与没练过，同一节课的过闸结果与节点状态完全一致", () => {
  function runLesson(withSprint) {
    let n = 0;
    const ids = () => `g-${++n}`;
    let t = 1_700_000_000_000;
    let state = createInitialState();
    const go = (action, advanceMs = 3000) => {
      t += advanceMs;
      const out = step({ content: map, state, action, now: t, newId: ids });
      state = out.state;
      return out;
    };
    if (withSprint) {
      go({ type: "start_sprint" });
      go({ type: "answer", value: String(SPRINT[0].answer) });
      const sr = go({ type: "fluency_timeout" });
      assert.equal(sr.screen.kind, "fluency_result");
      assert.equal(sr.state.today.multiplier, 1.25);
    }
    go({ type: "start" });
    go({ type: "answer", value: "27" });
    go({ type: "teach_done" });
    for (const v of ["72", "144", "90", "72"]) go({ type: "answer", value: v });
    const node = map.nodes.find((x) => x.id === "g3.mul.2x1");
    go({ type: "choose", value: node.explain.correctIndex });
    return go({ type: "author_l1", l1Id: "l1.1", choice: map.authoring.l1[0].correctIndex });
  }
  const plain = runLesson(false);
  const trained = runLesson(true);
  assert.equal(plain.screen.kind, "check_passed");
  assert.equal(trained.screen.kind, "check_passed");
  assert.equal(trained.screen.via, "gate");
  assert.equal(plain.state.nodes["g3.mul.2x1"].status, "已会");
  assert.equal(trained.state.nodes["g3.mul.2x1"].status, "已会");
  assert.deepEqual(plain.screen.nodeId, trained.screen.nodeId);
  assert.equal(plain.state.today.multiplier, 1);
  assert.equal(trained.state.today.multiplier, 1.25);
  assert.equal(plain.state.fluencyLog.length, 0);
  assert.equal(trained.state.fluencyLog.length, 1);
});

test("冲刺倍率公式：连击 1/2/3/4/6 对应 1.25/1.5/1.75/2/2（封顶 ×2）", () => {
  assert.equal(sprintMultiplier(0), 1);
  assert.equal(sprintMultiplier(1), 1.25);
  assert.equal(sprintMultiplier(2), 1.5);
  assert.equal(sprintMultiplier(3), 1.75);
  assert.equal(sprintMultiplier(4), 2);
  assert.equal(sprintMultiplier(6), 2);
  assert.equal(remainingFitnessMs({ fitnessMs: 150000 }), 30000);
});
