import test from "node:test";
import assert from "node:assert/strict";

const E1 = { eventId: "e1", type: "session_start", sessionId: "s1", at: 1000 };
const E2 = { eventId: "e2", type: "item_present", sessionId: "s1", at: 1001, itemId: "seed.item.1" };
const E3 = { eventId: "e3", type: "answer", sessionId: "s1", at: 5000, itemId: "seed.item.1", answer: "75", correct: true, rtMs: 4000 };
const STATE = { schema: "kid-state/1", sessionId: "s1", status: "presenting", totals: { answered: 1, correct: 1 } };

// 存储适配器契约：三种实现（内存 / 浏览器本地 / 小服务 HTTP）同跑这一套。
export function runStoreContract(label, makeStore) {
  async function withStore(fn) {
    const store = await makeStore();
    try { await fn(store); } finally { if (typeof store.close === "function") await store.close(); }
  }

  test(`${label}：追加事件幂等——同一批提交两次只存一份`, async () => {
    await withStore(async (store) => {
      assert.deepEqual(await store.appendEvents([E1, E2]), { appended: 2, duplicates: 0 });
      assert.deepEqual(await store.appendEvents([E1, E2]), { appended: 0, duplicates: 2 });
      const events = await store.allEvents();
      assert.deepEqual(events.map((e) => e.eventId), ["e1", "e2"]);
    });
  });

  test(`${label}：事件按追加顺序返回，重复 id 不会插队`, async () => {
    await withStore(async (store) => {
      await store.appendEvents([E1]);
      await store.appendEvents([E2, E1]);
      await store.appendEvents([E3]);
      const events = await store.allEvents();
      assert.deepEqual(events.map((e) => e.eventId), ["e1", "e2", "e3"]);
      assert.equal(events[2].rtMs, 4000);
    });
  });

  test(`${label}：状态存取往返一致`, async () => {
    await withStore(async (store) => {
      await store.saveState(STATE);
      assert.deepEqual(await store.loadState(), STATE);
    });
  });

  test(`${label}：导出整包 → 导入另一库 → 事件与状态一致`, async () => {
    await withStore(async (store) => {
      await store.appendEvents([E1, E2, E3]);
      await store.saveState(STATE);
      const pack = await store.exportPack();
      assert.equal(pack.schema, "pack/1");
      assert.equal(pack.events.length, 3);
      assert.deepEqual(pack.state, STATE);

      const other = await makeStore();
      try {
        await other.importPack(pack);
        assert.deepEqual((await other.allEvents()).map((e) => e.eventId), ["e1", "e2", "e3"]);
        assert.deepEqual(await other.loadState(), STATE);
      } finally { if (typeof other.close === "function") await other.close(); }
    });
  });
}
