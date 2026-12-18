import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryStore } from "../src/store/memory.mjs";
import { createLocalStore } from "../src/store/local.mjs";
import { createOutboxStore } from "../src/store/outbox.mjs";

function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}
const E = (id) => ({ eventId: id, type: "answer", sessionId: "s1", at: 1000, itemId: "seed.item.1", answer: "75", correct: true, rtMs: 1000 });

function offlineRemote(inner) {
  return {
    isDown: true,
    async appendEvents(events) {
      if (this.isDown) throw new Error("offline");
      return inner.appendEvents(events);
    },
  };
}

test("断网时答一题：事件先进本地队列，远端一条不写", async () => {
  const inner = createMemoryStore();
  const remote = offlineRemote(inner);
  const outbox = createOutboxStore({ remote, queue: createLocalStore(fakeStorage()) });

  const res = await outbox.appendEvents([E("e1")]);
  assert.equal(res.queued, 1);
  assert.equal((await inner.allEvents()).length, 0);
  assert.equal((await outbox.queue.allEvents()).length, 1);
});

test("恢复后补交：事件恰好一次进入远端；再 flush 不重复；本地队列清空", async () => {
  const inner = createMemoryStore();
  const remote = offlineRemote(inner);
  const outbox = createOutboxStore({ remote, queue: createLocalStore(fakeStorage()) });

  await outbox.appendEvents([E("e1")]);
  await outbox.appendEvents([E("e2")]);
  remote.isDown = false;

  const first = await outbox.flush();
  assert.deepEqual(first, { flushed: 2, duplicates: 0 });
  const second = await outbox.flush();
  assert.deepEqual(second, { flushed: 0, duplicates: 0 });

  assert.deepEqual((await inner.allEvents()).map((e) => e.eventId), ["e1", "e2"]);
  assert.equal((await outbox.queue.allEvents()).length, 0);
});

test("补交同时又有新事件进队列：只清掉已补交的那部分", async () => {
  const inner = createMemoryStore();
  const remote = offlineRemote(inner);
  const outbox = createOutboxStore({ remote, queue: createLocalStore(fakeStorage()) });

  await outbox.appendEvents([E("e1")]);
  const flushing = outbox.flush();          // 开始补交 e1（此时远端已恢复）
  remote.isDown = false;
  await outbox.appendEvents([E("e2")]);     // 补交过程中又断网/新事件
  await flushing.catch(() => {});
  // 此时队列里至少还应有 e2 或 e1/e2 待补；恢复后能补齐且不重
  remote.isDown = false;
  await outbox.flush().catch(() => {});
  const ids = (await inner.allEvents()).map((e) => e.eventId).sort();
  assert.deepEqual(ids, ["e1", "e2"]);
  assert.equal(new Set(ids).size, 2);
});
