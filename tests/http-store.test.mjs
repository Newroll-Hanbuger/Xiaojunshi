import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runStoreContract } from "./contract.mjs";
import { startServer } from "../src/server.mjs";
import { createHttpStore } from "../src/store/http.mjs";

const PIN = "246810";

runStoreContract("HttpStore", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "xjs-http-"));
  const srv = await startServer({ dataDir, port: 0, pin: PIN });
  const resp = await fetch(`${srv.url}/api/dev/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin: PIN }),
  });
  const cookie = resp.headers.getSetCookie()[0].split(";")[0];
  const store = createHttpStore({ baseUrl: srv.url, headers: { Cookie: cookie } });
  store.close = () => srv.close();
  return store;
});
