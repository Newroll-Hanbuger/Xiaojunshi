// 零依赖本地小服务：同一进程里托管孩子端、开发端与数据接口。
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createFileStore } from "./store/file.mjs";
import { lintContent } from "./content-lint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function isAllowedAddress(addr) {
  if (!addr) return false;
  let a = String(addr).toLowerCase();
  if (a.startsWith("::ffff:")) a = a.slice(7);
  if (a.includes(":")) {
    return a === "::1" || a.startsWith("fc") || a.startsWith("fd") || /^fe[89ab]/.test(a);
  }
  const p = a.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [x, y] = p;
  if (x === 127) return true;                       // 本机回环
  if (x === 10) return true;                        // RFC1918
  if (x === 172 && y >= 16 && y <= 31) return true; // RFC1918
  if (x === 192 && y === 168) return true;          // RFC1918
  if (x === 169 && y === 254) return true;          // 链路本地
  if (x === 100 && y >= 64 && y <= 127) return true;// CGNAT / EasyTier 常见段
  return false;
}

function readJson(req, limit = 4_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(new Error("too_large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null); }
      catch { reject(new Error("bad_json")); }
    });
    req.on("error", reject);
  });
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function send(res, status, body, headers = {}) {
  const buf = body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8");
  res.writeHead(status, { "Content-Length": buf.length, ...headers });
  res.end(buf);
}
function json(res, status, obj, headers = {}) {
  send(res, status, JSON.stringify(obj), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
}

export function summarize(events) {
  const map = new Map();
  for (const ev of events) {
    const id = ev.sessionId;
    if (!id) continue;
    if (!map.has(id)) map.set(id, { sessionId: id, startedAt: null, endedAt: null, events: 0, presented: 0, answered: 0, correct: 0, reason: null });
    const s = map.get(id);
    s.events += 1;
    if (ev.type === "session_start") s.startedAt = ev.at;
    if (ev.type === "item_present") s.presented += 1;
    if (ev.type === "answer") { s.answered += 1; if (ev.correct) s.correct += 1; }
    if (ev.type === "session_end") { s.endedAt = ev.at; s.reason = ev.reason || "completed"; }
    if (typeof ev.at === "number" && (s.startedAt === null || ev.at < s.startedAt)) s.startedAt = ev.at;
  }
  const sessions = [...map.values()].map((s) => ({
    ...s,
    status: s.endedAt != null ? "ended" : "open",
    durationMs: s.endedAt != null && s.startedAt != null ? Math.max(0, s.endedAt - s.startedAt) : null,
  })).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  return {
    sessions,
    totals: { sessions: sessions.length, answered: sessions.reduce((n, s) => n + s.answered, 0), correct: sessions.reduce((n, s) => n + s.correct, 0) },
  };
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
};

export async function startServer(opts = {}) {
  const dataDir = opts.dataDir || path.join(ROOT, "data");
  const publicDir = opts.publicDir || path.join(ROOT, "public");
  const srcDir = path.join(ROOT, "src");
  fs.mkdirSync(dataDir, { recursive: true });
  const store = createFileStore(dataDir);

  // 内容包：首次启动把种子内容复制进数据目录
  const contentPath = path.join(dataDir, "content.json");
  let content = opts.content;
  if (!content) {
    if (fs.existsSync(contentPath)) content = JSON.parse(fs.readFileSync(contentPath, "utf8"));
    else { content = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "map.json"), "utf8")); fs.writeFileSync(contentPath, JSON.stringify(content), "utf8"); }
  }
  if (content.schema === "content/2") {
    const lint = lintContent(content);
    if (!lint.ok) throw new Error("content_lint_failed: " + lint.errors.slice(0, 5).map((e) => e.code + ":" + e.detail).join("; "));
  }

  // 开发端口令：首次启动生成 6 位数字，写进数据目录并打印
  const pinPath = path.join(dataDir, "pin.txt");
  let pin = opts.pin;
  if (!pin) {
    if (fs.existsSync(pinPath)) pin = fs.readFileSync(pinPath, "utf8").trim();
    else { pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0"); fs.writeFileSync(pinPath, pin + "\n", "utf8"); }
  }
  const tokens = new Set();

  const server = http.createServer(async (req, res) => {
    try {
      if (!isAllowedAddress(req.socket.remoteAddress)) return send(res, 403, "forbidden");
      const u = new URL(req.url, "http://local");
      const p = u.pathname;
      const method = req.method || "GET";

      // ---------- API ----------
      if (p === "/api/content" && method === "GET") return json(res, 200, content);
      if (p === "/api/kid/state" && method === "GET") return json(res, 200, await store.loadState());
      if (p === "/api/kid/state" && method === "PUT") {
        const body = await readJson(req);
        await store.saveState(body);
        return send(res, 204);
      }
      if (p === "/api/events" && method === "POST") {
        const body = await readJson(req);
        if (!body || !Array.isArray(body.events)) return json(res, 400, { error: "events_required" });
        return json(res, 200, await store.appendEvents(body.events));
      }
      if (p === "/api/dev/login" && method === "POST") {
        const body = await readJson(req);
        if (!body || String(body.pin) !== String(pin)) return json(res, 401, { error: "bad_pin" });
        const token = crypto.randomBytes(18).toString("hex");
        tokens.add(token);
        return json(res, 200, { ok: true }, { "Set-Cookie": `wb_dev=${token}; HttpOnly; SameSite=Strict; Path=/` });
      }

      // 以下为开发端接口：需要登录
      const isDev = (() => { const c = parseCookies(req.headers.cookie); return c.wb_dev && tokens.has(c.wb_dev); })();
      if (p.startsWith("/api/dev/") && p !== "/api/dev/login") {
        if (!isDev) return json(res, 401, { error: "unauthorized" });
        if (p === "/api/dev/events" && method === "GET") return json(res, 200, { events: await store.allEvents() });
        if (p === "/api/dev/summary" && method === "GET") return json(res, 200, summarize(await store.allEvents()));
        if (p === "/api/dev/content" && method === "GET") return json(res, 200, content);
        if (p === "/api/dev/export" && method === "GET") return json(res, 200, await store.exportPack());
        if (p === "/api/dev/import" && method === "POST") {
          const pack = await readJson(req);
          if (!pack || pack.schema !== "pack/1") return json(res, 400, { error: "bad_pack" });
          await store.importPack(pack);
          return json(res, 200, { ok: true, events: (await store.allEvents()).length });
        }
        return json(res, 404, { error: "not_found" });
      }

      // ---------- 静态页面 ----------
      if (method !== "GET" && method !== "HEAD") return send(res, 405, "method not allowed");
      let rel = p === "/" ? "/index.html" : p === "/dev" ? "/dev.html" : p;
      const base = rel.startsWith("/src/") ? srcDir : publicDir;
      const file = path.resolve(base, "." + rel.slice(rel.startsWith("/src/") ? 4 : 0));
      if (!file.startsWith(base + path.sep) && file !== base) return send(res, 403, "forbidden");
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, "not found");
      return send(res, 200, fs.readFileSync(file), { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache" });
    } catch (err) {
      const code = err && err.message === "bad_json" ? 400 : err && err.message === "too_large" ? 413 : 500;
      return json(res, code, { error: err && err.message ? err.message : "server_error" });
    }
  });

  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(opts.port ?? 8080, "0.0.0.0", resolve); });
  const port = server.address().port;
  return {
    server, port, url: `http://127.0.0.1:${port}`, dataDir, pin, store,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

// 直接运行：node src/server.mjs
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer({ port: Number(process.env.PORT || 8080) }).then((s) => {
    console.log(`小军师服务已起：`);
    console.log(`  孩子端   ${s.url}/`);
    console.log(`  开发端   ${s.url}/dev  （口令：${s.pin}，也写在 data/pin.txt）`);
    console.log(`  数据目录 ${s.dataDir}`);
  }).catch((e) => { console.error(e); process.exit(1); });
}
