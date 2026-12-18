// 小服务 HTTP 适配器：孩子端/开发端都通过它读写数据。
export function createHttpStore({ baseUrl = "", headers = {}, fetchImpl = fetch } = {}) {
  const url = (p) => (baseUrl ? baseUrl.replace(/\/$/, "") + p : p);
  const init = (method, body) => ({
    method,
    headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  async function ok(resp) {
    if (!resp.ok) throw new Error(`http_${resp.status}`);
    return resp;
  }
  return {
    async appendEvents(events) {
      const resp = await ok(await fetchImpl(url("/api/events"), init("POST", { events })));
      return resp.json();
    },
    async allEvents() {
      const resp = await ok(await fetchImpl(url("/api/dev/events"), init("GET")));
      return (await resp.json()).events;
    },
    async saveState(state) {
      await ok(await fetchImpl(url("/api/kid/state"), init("PUT", state)));
    },
    async loadState() {
      const resp = await ok(await fetchImpl(url("/api/kid/state"), init("GET")));
      return resp.json();
    },
    async exportPack() {
      const resp = await ok(await fetchImpl(url("/api/dev/export"), init("GET")));
      return resp.json();
    },
    async importPack(pack) {
      await ok(await fetchImpl(url("/api/dev/import"), init("POST", pack)));
    },
  };
}
