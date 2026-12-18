import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createInitialState, step } from "../src/engine.mjs";

const map = JSON.parse(fs.readFileSync(new URL("../content/map.json", import.meta.url), "utf8"));
const BANNED = /测试|正确率|得分|评估|诊断|错题|落后|失败/;

function newIds() { let n = 0; return () => `id-${++n}`; }
const itemOf = (id) => map.items.find((i) => i.id === id);

function drive(plan, opts = {}) {
  const newId = newIds();
  let t = opts.start ?? 1000;
  const tick = () => (t += opts.stepMs ?? 3000);
  let state = createInitialState();
  const screens = [];
  const events = [];
  let out = step({ content: map, state, action: { type: "start" }, now: tick(), newId });
  let guard = 0;
  while (guard++ < 400) {
    screens.push(out.screen);
    events.push(...out.events);
    state = out.state;
    if (out.screen.kind === "done") break;
    if (out.screen.kind === "check_question") {
      const it = itemOf(out.screen.itemId);
      const how = plan(it, out.screen, state);
      const value = how === "right" ? String(it.answer) : String(how);
      out = step({ content: map, state, action: { type: "answer", value }, now: tick(), newId });
    } else if (out.screen.kind === "check_passed") {
      if (out.screen.done) {
        out = step({ content: map, state, action: { type: "end" }, now: tick(), newId });
      } else {
        out = step({ content: map, state, action: { type: "next_node" }, now: tick(), newId });
      }
    } else throw new Error("unexpected screen " + out.screen.kind);
  }
  return { state, screens, events };
}

test("开始：直接从三上第一块起步，第一道就是试金石；二下五块标默认，不是摸底测试", () => {
  const out = step({ content: map, state: createInitialState(), action: { type: "start" }, now: 1000, newId: newIds() });
  assert.equal(out.screen.kind, "check_question");
  assert.equal(out.screen.nodeId, "g3.mul.2x1");
  assert.equal(out.screen.prompt, "24 × 3 = ?");
  assert.deepEqual(out.screen.progress, { index: 1, total: 2 });
  assert.equal(out.state.phase, "check");
  assert.equal(out.state.nodes["g3.mul.2x1"].status, "未接触");
  for (const n of map.nodes.filter((x) => x.band === "二下")) assert.equal(out.state.nodes[n.id].status, "默认", n.id);
  assert.equal(out.state.nodes["g3.mul.2x1"].status, "未接触");
  assert.deepEqual(out.events.map((e) => e.type), ["session_start", "item_present"]);
  assert.equal(out.events[1].mode, "check");
  assert.ok(!BANNED.test(JSON.stringify(out.screen)));
});

test("试金石两道都对：立即点亮这一块、跳过教学，下一块接着来", () => {
  const ids = newIds();
  let r = step({ content: map, state: createInitialState(), action: { type: "start" }, now: 1000, newId: ids });
  r = step({ content: map, state: r.state, action: { type: "answer", value: "72" }, now: 4000, newId: ids });
  assert.equal(r.screen.kind, "check_question");
  assert.deepEqual(r.screen.progress, { index: 2, total: 2 });
  assert.equal(r.screen.itemId, "g3.mul.2x1#v2");
  assert.match(r.screen.prompt, /每箱牛奶 24 瓶/);

  const lit = step({ content: map, state: r.state, action: { type: "answer", value: "72" }, now: 7000, newId: ids });
  assert.equal(lit.screen.kind, "check_passed");
  assert.equal(lit.screen.nodeId, "g3.mul.2x1");
  assert.equal(lit.screen.lit, 1);
  assert.equal(lit.screen.done, false);
  assert.equal(lit.screen.nextNodeId, "g3.mul.3x1");
  assert.equal(lit.state.nodes["g3.mul.2x1"].status, "已会");
  assert.equal(lit.events.length, 2);
  assert.deepEqual(lit.events.map((e) => e.type), ["answer", "node_lit"]);

  const next = step({ content: map, state: lit.state, action: { type: "next_node" }, now: 8000, newId: ids });
  assert.equal(next.screen.kind, "check_question");
  assert.equal(next.screen.nodeId, "g3.mul.3x1");
  assert.equal(next.screen.nodeTitle, "三位数乘一位数");
});

test("全对：2 题一块、共 25 块 50 题走完非二下地图，二下始终是默认、不被当已会", () => {
  const r = drive(() => "right");
  const asked = r.screens.filter((s) => s.kind === "check_question").length;
  const passed = r.screens.filter((s) => s.kind === "check_passed").length;
  assert.equal(asked, 50);
  assert.equal(passed, 25);
  assert.equal(r.state.phase, "done");
  const lit = Object.values(r.state.nodes).filter((n) => n.status === "已会").length;
  assert.equal(lit, 25);
  const assumed = Object.values(r.state.nodes).filter((n) => n.status === "默认").length;
  assert.equal(assumed, 5);
  assert.equal(r.state.totals.answered, 50);
  assert.equal(r.state.totals.correct, 50);
  const last = r.screens[r.screens.length - 1];
  assert.equal(last.kind, "done");
  assert.equal(last.title, "这张图走完了");
  const end = r.events.filter((e) => e.type === "session_end").pop();
  assert.equal(end.reason, "completed");
  for (const s of r.screens) assert.ok(!BANNED.test(JSON.stringify(s)), JSON.stringify(s).slice(0, 80));
});

test("第一道试金石没过：不点亮、转教学，不出现测试/错题/失败字样", () => {
  const ids = newIds();
  let r = step({ content: map, state: createInitialState(), action: { type: "start" }, now: 1000, newId: ids });
  r = step({ content: map, state: r.state, action: { type: "answer", value: "27" }, now: 4000, newId: ids });
  assert.equal(r.screen.kind, "lesson_teach");
  assert.equal(r.screen.nodeId, "g3.mul.2x1");
  assert.equal(r.screen.card.example, "24×3=72");
  assert.equal(r.state.phase, "lesson");
  assert.equal(r.state.lesson.step, "teach");
  assert.equal(r.state.session.targetNodeId, "g3.mul.2x1");
  assert.notEqual(r.state.nodes["g3.mul.2x1"].status, "已会");
  assert.deepEqual(r.events.map((e) => e.type), ["answer", "check_failed", "lesson_open"]);
  assert.ok(!BANNED.test(JSON.stringify(r.screen)));
  assert.equal(r.state.totals.answered, 1);
  assert.equal(r.state.totals.correct, 0);
});

test("试金石第二道没过：第一道对也不点亮，同样转教学", () => {
  const ids = newIds();
  let r = step({ content: map, state: createInitialState(), action: { type: "start" }, now: 1000, newId: ids });
  r = step({ content: map, state: r.state, action: { type: "answer", value: "72" }, now: 4000, newId: ids });
  const out = step({ content: map, state: r.state, action: { type: "answer", value: "70" }, now: 7000, newId: ids });
  assert.equal(out.screen.kind, "lesson_teach");
  assert.equal(out.state.phase, "lesson");
  assert.equal(out.state.lesson.step, "teach");
  assert.deepEqual(out.events.map((e) => e.type), ["answer", "check_failed", "lesson_open"]);
  assert.equal(out.events[0].correct, false);
  assert.ok(!out.events.some((e) => e.type === "node_lit"));
});

test("还没答题就点今天就到这：记 session_end(early)，结算屏显示答/对/点亮数", () => {
  const ids = newIds();
  let r = step({ content: map, state: createInitialState(), action: { type: "start" }, now: 1000, newId: ids });
  r = step({ content: map, state: r.state, action: { type: "end" }, now: 2000, newId: ids });
  assert.equal(r.screen.kind, "done");
  assert.equal(r.state.phase, "done");
  assert.deepEqual(r.screen.summary, { answered: 0, correct: 0, lit: 0 });
  const end = r.events.find((e) => e.type === "session_end");
  assert.equal(end.reason, "early");
});
