// Fake WebExtension API for dev/serve.js. Storage lives in localStorage.
(() => {
  const listeners = { storage: [], permAdded: [] };
  const read = (k) => JSON.parse(localStorage.getItem("gsi:" + k) ?? "null");
  globalThis.browser = {
    storage: {
      local: {
        async get(key) { const v = read(key); return v === null ? {} : { [key]: v }; },
        async set(obj) {
          const changes = {};
          for (const [k, v] of Object.entries(obj)) {
            changes[k] = { oldValue: read(k), newValue: v };
            localStorage.setItem("gsi:" + k, JSON.stringify(v));
          }
          listeners.storage.forEach((fn) => fn(changes, "local"));
        },
      },
      onChanged: { addListener: (fn) => listeners.storage.push(fn) },
    },
    permissions: {
      async contains() { return read("perm") === true; },
      async request() { localStorage.setItem("gsi:perm", "true"); listeners.permAdded.forEach((fn) => fn()); return true; },
      onAdded: { addListener: (fn) => listeners.permAdded.push(fn) },
      onRemoved: { addListener() {} },
    },
    runtime: { getURL: (p) => "/" + p, openOptionsPage: () => (location.href = "/dashboard.html") },
    tabs: {
      async query() { return [{ id: 1, url: "https://www.example.com/article" }]; },
      create: ({ url }) => window.open(url, "_blank"),
    },
    scripting: { async executeScript(o) { console.log("[mock] executeScript", o.args?.[0]); } },
  };
  if (read("scripts") === null) {
    localStorage.setItem("gsi:scripts", JSON.stringify([
      { id: "demo1", name: "Hello GSI", description: "A first script.", code: "alert(`GSI is working on ${location.hostname}!`);\n", matches: ["<all_urls>"], excludes: [], trigger: "manual", runAt: "document_idle", world: "isolated", enabled: true, source: null, created: 0, updated: 0 },
      { id: "demo2", name: "Hide cookie banner", description: "", code: "document.querySelector('#cookie-banner')?.remove();\n", matches: ["https://*.example.com/*"], excludes: [], trigger: "auto", runAt: "document_end", world: "isolated", enabled: true, source: null, created: 0, updated: 0 },
    ]));
  }
})();
