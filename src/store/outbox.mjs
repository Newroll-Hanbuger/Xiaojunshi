// 离线队列：断网时事件先进本地队列，恢复后由 flush 补交；远端按 eventId 幂等去重。
export function createOutboxStore({ remote, queue }) {
  let flushing = null;

  async function appendEvents(events) {
    try {
      const res = await remote.appendEvents(events);
      return { ...res, queued: 0 };
    } catch {
      const res = await queue.appendEvents(events);
      return { appended: 0, duplicates: 0, queued: res.appended };
    }
  }

  async function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      const pending = await queue.allEvents();
      if (!pending.length) return { flushed: 0, duplicates: 0 };
      const res = await remote.appendEvents(pending);
      const sent = new Set(pending.map((e) => e.eventId));
      const remain = (await queue.allEvents()).filter((e) => !sent.has(e.eventId));
      await queue.importPack({ schema: "pack/1", events: remain, state: null });
      return { flushed: res.appended, duplicates: res.duplicates };
    })().finally(() => { flushing = null; });
    return flushing;
  }

  return { appendEvents, flush, queue };
}
