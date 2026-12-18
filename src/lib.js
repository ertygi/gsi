/* GSI shared helpers — loaded by background, popup and dashboard. */
(() => {
  const api = globalThis.browser ?? globalThis.chrome;

  const DEFAULT_STORE_URL =
    "https://raw.githubusercontent.com/ertygi/gsi/main/src/store/index.json";
  const STORE_SUBMIT_URL = "https://github.com/ertygi/gsi/issues/new";

  const uid = () =>
    Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  function newScript(partial = {}) {
    const now = Date.now();
    return {
      id: uid(),
      name: "Untitled script",
      description: "",
      code: "// Runs on matching pages.\n// `document` and `window` are available.\n\nconsole.log('Hello from GSI on', location.href);\n",
      matches: ["https://*/*"],
      excludes: [],
      trigger: "manual", // "auto" = runs on page load, "manual" = run from the toolbar
      runAt: "document_idle", // document_start | document_end | document_idle
      world: "isolated", // isolated | main
      enabled: true,
      source: null, // { store: id, version } when installed from the Script Store
      created: now,
      updated: now,
      ...partial,
    };
  }

  /* ---------- DOM ---------- */
  // Tiny element builder, so pages never need innerHTML with user content.
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props ?? {})) {
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, "");
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    el.append(...kids.flat().filter((c) => c != null && c !== false));
    return el;
  }

  /* ---------- storage ---------- */
  async function getScripts() {
    const { scripts = [] } = await api.storage.local.get("scripts");
    return scripts;
  }
  async function saveScripts(scripts) {
    await api.storage.local.set({ scripts });
  }
  async function upsertScript(script) {
    const scripts = await getScripts();
    const i = scripts.findIndex((s) => s.id === script.id);
    script.updated = Date.now();
    if (i >= 0) scripts[i] = script;
    else scripts.unshift(script);
    await saveScripts(scripts);
    return script;
  }
  async function deleteScript(id) {
    await saveScripts((await getScripts()).filter((s) => s.id !== id));
  }
  async function getSettings() {
    const { settings = {} } = await api.storage.local.get("settings");
    return { storeUrl: DEFAULT_STORE_URL, ...settings };
  }
  async function saveSettings(patch) {
    const settings = { ...(await getSettings()), ...patch };
    await api.storage.local.set({ settings });
    return settings;
  }

  /* ---------- match patterns ---------- */
  // Converts a WebExtension match pattern into a RegExp (for listing scripts in the popup).
  function patternToRegExp(pattern) {
    if (pattern === "<all_urls>")
      return /^(https?|wss?|file|ftp|data):/;
    const m = /^(\*|https?|wss?|file|ftp|data):\/\/(\*|\*\.[^/*]+|[^/*]*)(\/.*)$/.exec(pattern);
    if (!m) return null;
    const [, scheme, host, path] = m;
    const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    const schemeRe = scheme === "*" ? "(https?|wss?)" : esc(scheme);
    let hostRe;
    if (host === "*") hostRe = "[^/]*";
    else if (host.startsWith("*.")) hostRe = "([^/]*\\.)?" + esc(host.slice(2));
    else hostRe = esc(host);
    const pathRe = path.split("*").map(esc).join(".*");
    return new RegExp(`^${schemeRe}://${hostRe}(:\\d+)?${pathRe}$`);
  }
  function isValidPattern(p) {
    return patternToRegExp(p) !== null;
  }
  function urlMatches(url, script) {
    if (!url) return false;
    const test = (p) => patternToRegExp(p)?.test(url);
    return script.matches.some(test) && !script.excludes.some(test);
  }

  /* ---------- execution ---------- */
  // Wraps user code so errors are labelled and top-level await works.
  function wrapCode(script) {
    const label = JSON.stringify(`[GSI] ${script.name}`);
    return `(async () => {\ntry {\n${script.code}\n} catch (e) { console.error(${label}, e); }\n})();`;
  }

  async function hasUserScripts() {
    try {
      return (
        !!api.userScripts &&
        (await api.permissions.contains({ permissions: ["userScripts"] }))
      );
    } catch {
      return false;
    }
  }

  // Run a script once in a tab, now.
  async function runOnTab(script, tabId) {
    const code = wrapCode(script);
    if (api.userScripts?.execute && (await hasUserScripts())) {
      await api.userScripts.execute({
        target: { tabId },
        js: [{ code }],
        world: script.world === "main" ? "MAIN" : "USER_SCRIPT",
      });
      return;
    }
    // Fallback: inject a <script> tag in the page. Sites with a strict
    // Content-Security-Policy may block this; userScripts.execute does not.
    await api.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: (c) => {
        const el = document.createElement("script");
        el.textContent = c;
        (document.head || document.documentElement).appendChild(el);
        el.remove();
      },
      args: [code],
    });
  }

  /* ---------- Script Store ---------- */
  async function fetchStore() {
    const { storeUrl } = await getSettings();
    try {
      const res = await fetch(storeUrl, { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return { scripts: data.scripts ?? [], source: storeUrl };
    } catch (err) {
      // Bundled copy, so the store works offline and before the repo exists.
      const res = await fetch(api.runtime.getURL("store/index.json"));
      const data = await res.json();
      return { scripts: data.scripts ?? [], source: "bundled", error: String(err) };
    }
  }

  function fromStoreEntry(entry) {
    return newScript({
      name: entry.name,
      description: entry.description ?? "",
      code: entry.code,
      matches: entry.matches ?? ["https://*/*"],
      excludes: entry.excludes ?? [],
      trigger: entry.trigger ?? "manual",
      runAt: entry.runAt ?? "document_idle",
      world: entry.world ?? "isolated",
      source: { store: entry.id, version: entry.version ?? "1" },
    });
  }

  function submitUrl(script) {
    const entry = {
      id: script.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      name: script.name,
      description: script.description,
      author: "",
      version: "1",
      tags: [],
      matches: script.matches,
      excludes: script.excludes,
      trigger: script.trigger,
      runAt: script.runAt,
      world: script.world,
      code: script.code,
    };
    const body =
      "Please add this script to the GSI Script Store.\n\n" +
      "**What it does:**\n" + (script.description || "_describe it here_") +
      "\n\n```json\n" + JSON.stringify(entry, null, 2) + "\n```\n";
    const q = new URLSearchParams({
      title: `[Store] ${script.name}`,
      labels: "store-submission",
      body,
    });
    return `${STORE_SUBMIT_URL}?${q}`;
  }

  /* ---------- import / export ---------- */
  function exportJson(scripts) {
    return JSON.stringify({ app: "gsi", version: 1, exported: new Date().toISOString(), scripts }, null, 2);
  }
  function parseImport(text) {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : data.scripts;
    if (!Array.isArray(list)) throw new Error("No scripts found in file");
    return list
      .filter((s) => typeof s.code === "string")
      .map((s) => newScript({ ...s, id: uid() }));
  }

  globalThis.GSI = {
    api, h, uid, newScript, getScripts, saveScripts, upsertScript, deleteScript,
    getSettings, saveSettings, patternToRegExp, isValidPattern, urlMatches,
    wrapCode, hasUserScripts, runOnTab, fetchStore, fromStoreEntry, submitUrl,
    exportJson, parseImport, DEFAULT_STORE_URL,
  };
})();
