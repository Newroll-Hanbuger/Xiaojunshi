import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, isAllowedAddress, summarize } from "../src/server.mjs";

const SEED = JSON.parse(fs.readFileSync(new URL("../content/seed.json", import.meta.url), "utf8"));

// 老用例用种子内容（3 题、无开图关）；默认地图内容另有用例。
async function boot(pin = "135790") {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "xjs-srv-"));
  return startServer({ dataDir, port: 0, pin, content: structuredClone(SEED) });
}
async function bootMap(pin = "135790") {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "xjs-map-"));
  return startServer({ dataDir, port: 0, pin });
}
async function login(url, pin) {
  const r = await fetch(`${url}/api/dev/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin }) });
  const sc = r.headers.getSetCookie();
  return { status: r.status, cookie: sc[0] ? sc[0].split(";")[0] : null };
}

test("开发端接口未登录一律 401；口令错 401；口令对 200 且能进", async () => {
  const srv = await boot("135790");
  try {
    for (const p of ["/api/dev/events", "/api/dev/summary", "/api/dev/export"]) {
      assert.equal((await fetch(srv.url + p)).status, 401, p);
    }
    assert.equal((await login(srv.url, "000000")).status, 401);
    const bad = await login(srv.url, "000000");
    assert.equal(bad.cookie, null);

    const ok = await login(srv.url, "135790");
    assert.equal(ok.status, 200);
    assert.ok(ok.cookie);
    const r = await fetch(srv.url + "/api/dev/summary", { headers: { Cookie: ok.cookie } });
    assert.equal(r.status, 200);
  } finally { await srv.close(); }
});

test("网段白名单：本机与私网/EasyTier 可进，公网被拒", () => {
  for (const a of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "192.168.1.8", "10.126.126.1", "10.126.5.99", "172.20.1.1", "::ffff:10.126.126.1", "fe80::1", "fd00::1"]) {
    assert.equal(isAllowedAddress(a), true, a);
  }
  for (const a of ["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "11.0.0.1", "2001:4860::8888", "", null]) {
    assert.equal(isAllowedAddress(a), false, String(a));
  }
});

test("开发端会话摘要：按 sessionId 汇总时长、答题数与对错", () => {
  const events = [
    { eventId: "a", type: "session_start", sessionId: "s1", at: 1000 },
    { eventId: "b", type: "item_present", sessionId: "s1", at: 1000, itemId: "i1" },
    { eventId: "c", type: "answer", sessionId: "s1", at: 5200, itemId: "i1", answer: "75", correct: true, rtMs: 4200 },
    { eventId: "d", type: "session_end", sessionId: "s1", at: 6000, reason: "completed", totals: { answered: 1, correct: 1 } },
  ];
  const out = summarize(events);
  assert.equal(out.sessions.length, 1);
  assert.equal(out.sessions[0].durationMs, 5000);
  assert.equal(out.sessions[0].answered, 1);
  assert.equal(out.sessions[0].correct, 1);
  assert.equal(out.sessions[0].status, "ended");
  assert.deepEqual(out.totals, { sessions: 1, answered: 1, correct: 1 });
});

test("孩子端数据流经 HTTP：答一题的事件落盘后，开发端摘要能看到这一节", async () => {
  const srv = await boot("135790");
  try {
    const content = await (await fetch(srv.url + "/api/content")).json();
    assert.equal(content.items.length, 3);

    const batch = [
      { eventId: "ev-1", type: "session_start", sessionId: "sess-A", at: 1000 },
      { eventId: "ev-2", type: "item_present", sessionId: "sess-A", at: 1000, itemId: "seed.item.1", nodeId: "seed.add.two" },
      { eventId: "ev-3", type: "answer", sessionId: "sess-A", at: 4600, itemId: "seed.item.1", answer: "75", correct: true, rtMs: 3600 },
      { eventId: "ev-4", type: "session_end", sessionId: "sess-A", at: 5000, reason: "completed", totals: { answered: 1, correct: 1 } },
    ];
    const r = await fetch(srv.url + "/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events: batch }) });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { appended: 4, duplicates: 0 });

    const { cookie } = await login(srv.url, "135790");
    const sum = await (await fetch(srv.url + "/api/dev/summary", { headers: { Cookie: cookie } })).json();
    assert.equal(sum.sessions.length, 1);
    assert.equal(sum.sessions[0].durationMs, 4000);
    assert.equal(sum.sessions[0].answered, 1);
  } finally { await srv.close(); }
});

test("静态页面与模块可访问：孩子端 / 开发端 / 引擎与存储模块", async () => {
  const srv = await boot();
  try {
    const checks = [
      ["/", "小军师"], ["/dev", "开发端"], ["/kid.js", "createInitialState"], ["/dev.js", "showLogin"],
      ["/style.css", "--gold"], ["/src/engine.mjs", "export function step"], ["/src/store/http.mjs", "createHttpStore"],
    ];
    for (const [p, needle] of checks) {
      const r = await fetch(srv.url + p);
      assert.equal(r.status, 200, p);
      assert.ok((await r.text()).includes(needle), p);
    }
    assert.equal((await fetch(srv.url + "/nope.js")).status, 404);
  } finally { await srv.close(); }
});

test("整链：脚本孩子用引擎答一题 → HTTP 落盘 → 开发端摘要见到这一节", async () => {
  const { createInitialState, step } = await import("../src/engine.mjs");
  const { createHttpStore } = await import("../src/store/http.mjs");
  const srv = await boot("135790");
  try {
    const content = await (await fetch(srv.url + "/api/content")).json();
    const store = createHttpStore({ baseUrl: srv.url });
    let n = 0; const newId = () => "chain-" + (++n);
    let state = createInitialState();

    let out = step({ content, state, action: { type: "start" }, now: 1000, newId });
    await store.appendEvents(out.events); state = out.state;
    out = step({ content, state, action: { type: "answer", value: "75" }, now: 5200, newId });
    await store.appendEvents(out.events); state = out.state;
    out = step({ content, state, action: { type: "end" }, now: 6000, newId });
    await store.appendEvents(out.events); state = out.state;
    await store.saveState(state);

    const { cookie } = await login(srv.url, "135790");
    const sum = await (await fetch(srv.url + "/api/dev/summary", { headers: { Cookie: cookie } })).json();
    assert.equal(sum.sessions.length, 1);
    assert.equal(sum.sessions[0].durationMs, 5000);
    assert.equal(sum.sessions[0].answered, 1);
    assert.equal(sum.sessions[0].correct, 1);
    assert.equal(sum.sessions[0].reason, "early");

    const st = await (await fetch(srv.url + "/api/kid/state")).json();
    assert.equal(st.status, "done");
    assert.equal(st.totals.answered, 1);
  } finally { await srv.close(); }
});

test("默认加载地图内容：30 节点 120 题；开发端内容表需登录", async () => {
  const srv = await bootMap("135790");
  try {
    const content = await (await fetch(srv.url + "/api/content")).json();
    assert.equal(content.schema, "content/2");
    assert.equal(content.nodes.length, 30);
    assert.equal(content.items.length, 120);
    assert.equal((await fetch(srv.url + "/api/dev/content")).status, 401);
    const { cookie } = await login(srv.url, "135790");
    const r = await fetch(srv.url + "/api/dev/content", { headers: { Cookie: cookie } });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).nodes.length, 30);
  } finally { await srv.close(); }
});
