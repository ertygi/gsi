// Fake WebExtension API for dev/serve.js. Storage lives in localStorage.
(() => {
  const listeners = { storage: [], permAdded: [] };
  const read = (k) => JSON.parse(localStorage.getItem("gsi:" + k) ?? "null");
  // ?perm=1 in the URL pretends the user-scripts permission was granted.
  if (new URLSearchParams(location.search).has("perm")) localStorage.setItem("gsi:perm", "true");
  globalThis.browser = {
    get userScripts() { return read("perm") === true ? {} : undefined; },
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
    runtime: { getManifest: () => ({ version: "0.3.0" }), getURL: (p) => "/" + p, openOptionsPage: () => (location.href = "/dashboard.html") },
    tabs: {
      async query() { return [{ id: 1, url: "https://www.example.com/article" }]; },
      create: ({ url }) => window.open(url, "_blank"),
    },
    scripting: {
      async executeScript(o) { console.log("[mock] executeScript", o.args?.[0]); },
      async insertCSS(o) { console.log("[mock] insertCSS", o.css); },
      async removeCSS() {},
    },
  };
  if (read("scripts") === null) {
    const base = { excludes: [], runAt: "document_idle", world: "isolated", enabled: true, source: null, created: 0, updated: 0 };
    localStorage.setItem("gsi:scripts", JSON.stringify([
      { ...base, id: "demo1", name: "Hide cookie banner", description: "Removes the cookie banner as soon as the page loads.", trigger: "auto", runAt: "document_end", matches: ["https://*.example.com/*"],
        code: "// Remove the cookie banner and unlock scrolling\nconst banner = document.querySelector('#cookie-banner, .cookie-consent');\nif (banner) {\n  banner.remove();\n  document.body.style.overflow = 'auto';\n  console.log('[GSI] Cookie banner removed');\n}\n" },
      { ...base, id: "demo2", name: "Quick dark mode", description: "Inverts the page colours.", trigger: "manual", matches: ["<all_urls>"], code: "document.documentElement.style.filter = 'invert(1) hue-rotate(180deg)';\n", source: { store: "dark-mode-toggle", version: "1" } },
      { ...base, id: "demo3", name: "Video speed 1.5×", description: "", trigger: "manual", matches: ["https://www.youtube.com/*"], code: "for (const v of document.querySelectorAll('video')) v.playbackRate = 1.5;\n" },
      { ...base, id: "demo4", name: "Reading time", description: "", trigger: "manual", matches: ["https://*/*"], enabled: false, code: "console.log(document.body.innerText.split(/\\s+/).length / 220);\n" },
    ]));
  }
})();
