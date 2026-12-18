import { runStoreContract } from "./contract.mjs";
import { createMemoryStore } from "../src/store/memory.mjs";
import { createLocalStore } from "../src/store/local.mjs";

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

runStoreContract("MemoryStore", async () => createMemoryStore());
runStoreContract("LocalStore", async () => createLocalStore(fakeStorage()));
