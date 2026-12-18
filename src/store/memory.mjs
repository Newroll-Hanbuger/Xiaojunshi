// 内存存储：契约测试的基线实现。
export function createMemoryStore() {
  const events = [];
  const seen = new Set();
  let state = null;

  return {
    async appendEvents(batch) {
      let appended = 0;
      let duplicates = 0;
      for (const ev of batch || []) {
        if (!ev || typeof ev.eventId !== "string") throw new Error("event_missing_id");
        if (seen.has(ev.eventId)) { duplicates += 1; continue; }
        seen.add(ev.eventId);
        events.push(structuredClone(ev));
        appended += 1;
      }
      return { appended, duplicates };
    },
    async allEvents() { return structuredClone(events); },
    async saveState(s) { state = structuredClone(s); },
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
      state = pack.state === undefined ? null : structuredClone(pack.state);
    },
  };
}
