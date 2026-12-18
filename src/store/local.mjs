// 浏览器本地存储适配器：给一个 Web Storage 形态的对象（localStorage 或测试替身）。
const KEY = "xiaojunshi.store.v1";

export function createLocalStore(storage) {
  function read() {
    try {
      const raw = storage.getItem(KEY);
      const data = raw ? JSON.parse(raw) : null;
      return { events: Array.isArray(data?.events) ? data.events : [], state: data?.state ?? null };
    } catch {
      return { events: [], state: null };
    }
  }
  function write(data) { storage.setItem(KEY, JSON.stringify(data)); }
  const seenOf = (events) => new Set(events.map((e) => e.eventId));

  return {
    async appendEvents(batch) {
      const data = read();
      const seen = seenOf(data.events);
      let appended = 0;
      let duplicates = 0;
      for (const ev of batch || []) {
        if (!ev || typeof ev.eventId !== "string") throw new Error("event_missing_id");
        if (seen.has(ev.eventId)) { duplicates += 1; continue; }
        seen.add(ev.eventId);
        data.events.push(structuredClone(ev));
        appended += 1;
      }
      write(data);
      return { appended, duplicates };
    },
    async allEvents() { return structuredClone(read().events); },
    async saveState(s) { const d = read(); d.state = structuredClone(s); write(d); },
    async loadState() { const s = read().state; return s === null ? null : structuredClone(s); },
    async exportPack() { const d = read(); return { schema: "pack/1", events: structuredClone(d.events), state: d.state === null ? null : structuredClone(d.state) }; },
    async importPack(pack) {
      const events = [];
      const seen = new Set();
      for (const ev of pack.events || []) {
        if (seen.has(ev.eventId)) continue;
        seen.add(ev.eventId);
        events.push(structuredClone(ev));
      }
      write({ events, state: pack.state === undefined ? null : structuredClone(pack.state) });
    },
  };
}
