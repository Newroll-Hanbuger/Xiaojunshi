import test from "node:test";
import assert from "node:assert/strict";
import { createInitialState, step } from "../src/engine.mjs";

const content = {
  nodes: [{ id: "seed.add.two", title: "两位数加两位数（进位）" }],
  items: [
    { id: "seed.item.1", nodeId: "seed.add.two", prompt: "48 + 27 = ?", type: "numeric", answer: 75 },
    { id: "seed.item.2", nodeId: "seed.add.two", prompt: "36 + 25 = ?", type: "numeric", answer: 61 },
    { id: "seed.item.3", nodeId: "seed.add.two", prompt: "59 + 18 = ?", type: "numeric", answer: 77 },
  ],
};

function newIds(prefix = "id") {
  let n = 0;
  return () => `${prefix}-${++n}`;
}

test("开始一节：屏幕显示第一题，并记录 session_start 与 item_present", () => {
  const state = createInitialState();
  const out = step({ content, state, action: { type: "start" }, now: 1000, newId: newIds() });

  assert.equal(out.screen.kind, "question");
  assert.equal(out.screen.prompt, "48 + 27 = ?");
  assert.equal(out.screen.input, "numeric");

  const types = out.events.map((e) => e.type);
  assert.deepEqual(types, ["session_start", "item_present"]);
  assert.equal(out.events[1].itemId, "seed.item.1");
  assert.equal(out.events[1].nodeId, "seed.add.two");
  assert.equal(out.state.status, "presenting");
  assert.equal(out.state.currentItemId, "seed.item.1");
});

test("答对：屏幕反馈答对，answer 事件带对错与用时", () => {
  const ids = newIds();
  const started = step({ content, state: createInitialState(), action: { type: "start" }, now: 1000, newId: ids });
  const out = step({ content, state: started.state, action: { type: "answer", value: "75" }, now: 5200, newId: ids });

  assert.equal(out.screen.kind, "feedback");
  assert.equal(out.screen.correct, true);
  assert.equal(out.state.status, "feedback");

  assert.equal(out.events.length, 1);
  const ev = out.events[0];
  assert.equal(ev.type, "answer");
  assert.equal(ev.itemId, "seed.item.1");
  assert.equal(ev.answer, "75");
  assert.equal(ev.correct, true);
  assert.equal(ev.rtMs, 4200);
  assert.equal(out.state.totals.answered, 1);
  assert.equal(out.state.totals.correct, 1);
});

test("答错：反馈不判失败，answer 事件 correct=false 且用时正确", () => {
  const ids = newIds();
  const started = step({ content, state: createInitialState(), action: { type: "start" }, now: 1000, newId: ids });
  const out = step({ content, state: started.state, action: { type: "answer", value: "70" }, now: 4000, newId: ids });

  assert.equal(out.screen.kind, "feedback");
  assert.equal(out.screen.correct, false);
  assert.notEqual(out.screen.title, "答错了");
  assert.match(out.screen.title, /再想一想/);

  const ev = out.events[0];
  assert.equal(ev.type, "answer");
  assert.equal(ev.correct, false);
  assert.equal(ev.rtMs, 3000);
  assert.equal(out.state.totals.answered, 1);
  assert.equal(out.state.totals.correct, 0);
});

test("继续：下一题出现，item_present 指向第二题", () => {
  const ids = newIds();
  const started = step({ content, state: createInitialState(), action: { type: "start" }, now: 1000, newId: ids });
  const answered = step({ content, state: started.state, action: { type: "answer", value: "75" }, now: 2000, newId: ids });
  const out = step({ content, state: answered.state, action: { type: "continue" }, now: 2100, newId: ids });

  assert.equal(out.screen.kind, "question");
  assert.equal(out.screen.prompt, "36 + 25 = ?");
  assert.deepEqual(out.events.map((e) => e.type), ["item_present"]);
  assert.equal(out.events[0].itemId, "seed.item.2");
  assert.equal(out.state.status, "presenting");
});

test("答完最后一题继续：进结算屏，session_end 记完成与总计", () => {
  const ids = newIds();
  let state = createInitialState();
  const feed = (action, now) => { const r = step({ content, state, action, now, newId: ids }); state = r.state; return r; };

  feed({ type: "start" }, 1000);
  feed({ type: "answer", value: "75" }, 2000);
  feed({ type: "continue" }, 2100);
  feed({ type: "answer", value: "61" }, 3000);
  feed({ type: "continue" }, 3100);
  feed({ type: "answer", value: "77" }, 4000);
  const last = feed({ type: "continue" }, 4100);

  assert.equal(last.screen.kind, "done");
  assert.equal(last.screen.summary.answered, 3);
  assert.equal(last.screen.summary.correct, 3);

  const end = last.events.find((e) => e.type === "session_end");
  assert.ok(end);
  assert.equal(end.reason, "completed");
  assert.equal(end.totals.answered, 3);
  assert.equal(end.totals.correct, 3);
  assert.equal(last.state.status, "done");
});

test("提前结束：中途点结束也记 session_end(reason=early) 并到结算屏", () => {
  const ids = newIds();
  const started = step({ content, state: createInitialState(), action: { type: "start" }, now: 1000, newId: ids });
  const answered = step({ content, state: started.state, action: { type: "answer", value: "70" }, now: 2000, newId: ids });
  const out = step({ content, state: answered.state, action: { type: "end" }, now: 2500, newId: ids });

  assert.equal(out.screen.kind, "done");
  assert.equal(out.screen.summary.answered, 1);
  assert.equal(out.screen.summary.correct, 0);

  const end = out.events.find((e) => e.type === "session_end");
  assert.ok(end);
  assert.equal(end.reason, "early");
  assert.equal(out.state.status, "done");
});
