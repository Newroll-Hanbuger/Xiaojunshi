// 文件存储：事件追加写入 events.jsonl，状态原子替换写 state.json。
import fs from "node:fs";
import path from "node:path";

export function createFileStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const eventsPath = path.join(dataDir, "events.jsonl");
  const statePath = path.join(dataDir, "state.json");

  const events = [];
  const seen = new Set();
  if (fs.existsSync(eventsPath)) {
    for (const line of fs.readFileSync(eventsPath, "utf8").split("\n")) {
      const t = line.trim();
      if (!t) continue;
      try {
        const ev = JSON.parse(t);
        if (ev && typeof ev.eventId === "string" && !seen.has(ev.eventId)) {
          seen.add(ev.eventId);
          events.push(ev);
        }
      } catch { /* 跳过坏行，不让单行脏数据拖垮整个日志 */ }
    }
  }

  let state = null;
  if (fs.existsSync(statePath)) {
    try { state = JSON.parse(fs.readFileSync(statePath, "utf8")); } catch { state = null; }
  }

  return {
    async appendEvents(batch) {
      let appended = 0;
      let duplicates = 0;
      const lines = [];
      for (const ev of batch || []) {
        if (!ev || typeof ev.eventId !== "string") throw new Error("event_missing_id");
        if (seen.has(ev.eventId)) { duplicates += 1; continue; }
        seen.add(ev.eventId);
        events.push(structuredClone(ev));
        lines.push(JSON.stringify(ev));
        appended += 1;
      }
      if (lines.length) fs.appendFileSync(eventsPath, lines.join("\n") + "\n", "utf8");
      return { appended, duplicates };
    },
    async allEvents() { return structuredClone(events); },
    async saveState(s) {
      state = structuredClone(s);
      const tmp = statePath + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(state), "utf8");
      fs.renameSync(tmp, statePath);
    },
    async loadState() { return state === null ? null : structuredClone(state); },
    async exportPack() {
      return { schema: "pack/1", events: structuredClone(events), state: state === null ? null : structuredClone(state) };
    },
    async importPack(pack) {
      events.length = 0;
      seen.clear();
      for (const ev of pack.events || []) {
        if (seen.has(ev.eventId)) continue;
        seen.add(ev.eventId);
        events.push(structuredClone(ev));
      }
      fs.writeFileSync(eventsPath, events.map((e) => JSON.stringify(e)).join("\n") + (events.length ? "\n" : ""), "utf8");
      state = pack.state === undefined ? null : structuredClone(pack.state);
      if (state === null) { if (fs.existsSync(statePath)) fs.rmSync(statePath); }
      else fs.writeFileSync(statePath, JSON.stringify(state), "utf8");
    },
  };
}
