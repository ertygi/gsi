/* GSI shared helpers — loaded by background, popup and dashboard. */
(() => {
  const api = globalThis.browser ?? globalThis.chrome;

  const DEFAULT_STORE_URL =
    "https://raw.githubusercontent.com/ertygi/gsi/main/src/store/index.json";
  const STORE_SUBMIT_URL = "https://github.com/ertygi/gsi/issues/new";
  // Landing page for shared scripts. The script itself travels after the "#",
  // which browsers never send to the server.
  const SHARE_URL = "https://ertygi.github.io/gsi/import/";
  const SHARE_MAX_LINK = 30000; // characters
  const SHARE_MAX_BYTES = 512 * 1024; // unpacked size limit for a received link

  const uid = () =>
    Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  const CSS_TEMPLATE = "/* Styles added to matching pages. */\n\n.example-banner {\n  display: none !important;\n}\n";
  const isCss = (script) => script?.type === "css";

  function newScript(partial = {}) {
    const now = Date.now();
    return {
      id: uid(),
      name: "Untitled script",
      description: "",
      type: "js", // "js" = JavaScript, "css" = a stylesheet added to the page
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

  /* ---------- untrusted script data (imports, store) ---------- */
  // Keeps only known fields with the right types. Returns null if unusable.
  function cleanFields(raw) {
    if (!raw || typeof raw !== "object" || typeof raw.code !== "string") return null;
    const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
    const patterns = (v) =>
      Array.isArray(v)
        ? v.filter((p) => typeof p === "string" && isValidPattern(p)).slice(0, 50)
        : [];
    const oneOf = (v, options) => (options.includes(v) ? v : options[0]);
    const matches = patterns(raw.matches);
    return {
      name: str(raw.name, 120).trim() || "Untitled script",
      description: str(raw.description, 500),
      type: oneOf(raw.type, ["js", "css"]),
      code: raw.code,
      matches,
      excludes: patterns(raw.excludes),
      // Without a valid page pattern a script can only be run by hand.
      trigger: matches.length ? oneOf(raw.trigger, ["manual", "auto"]) : "manual",
      runAt: oneOf(raw.runAt, ["document_idle", "document_start", "document_end"]),
      world: oneOf(raw.world, ["isolated", "main"]),
    };
  }

  function cleanStoreEntries(data) {
    const list = Array.isArray(data?.scripts) ? data.scripts : [];
    const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
    return list.flatMap((raw) => {
      const fields = cleanFields(raw);
      if (!fields || typeof raw.id !== "string" || !raw.id) return [];
      return [{
        ...fields,
        id: raw.id.slice(0, 80),
        author: str(raw.author, 60),
        version: str(raw.version, 20) || "1",
        tags: Array.isArray(raw.tags)
          ? raw.tags.filter((t) => typeof t === "string").slice(0, 6).map((t) => t.slice(0, 24))
          : [],
      }];
    });
  }

  /* ---------- execution ---------- */
  // Wraps user code so top-level await works and errors are labelled and reported.
  // Isolated scripts report through the user-script message channel; scripts in the
  // page's own world have no such channel, so they raise an event the relay picks up.
  function wrapCode(script) {
    const label = JSON.stringify(`[GSI] ${script.name}`);
    const id = JSON.stringify(script.id);
    return `(async () => {
try {
${script.code}
} catch (e) {
  console.error(${label}, e);
  const m = String((e && e.message) || e).slice(0, 300);
  try {
    if (typeof browser !== "undefined" && browser.runtime && browser.runtime.sendMessage)
      browser.runtime.sendMessage({ gsiError: ${id}, message: m });
    else
      dispatchEvent(new CustomEvent("gsi-error", { detail: JSON.stringify({ gsiError: ${id}, message: m }) }));
  } catch (_) {}
  return { gsiError: m };
}
})();`;
  }

  // Runs in the isolated world and forwards errors raised by page-world scripts.
  const RELAY_CODE = `addEventListener("gsi-error", (e) => {
  try {
    const d = JSON.parse(String(e.detail));
    browser.runtime.sendMessage({ gsiError: String(d.gsiError), message: String(d.message) });
  } catch (_) {}
});`;

  /* ---------- run errors ---------- */
  async function getRunErrors() {
    const { runErrors = {} } = await api.storage.local.get("runErrors");
    return runErrors;
  }
  // Changes run one after another: two scripts failing on the same page load
  // would otherwise both read the old log and one error would be lost.
  let errorQueue = Promise.resolve();
  const queued = (fn) => (errorQueue = errorQueue.then(fn, fn));

  function recordError(id, message, url) {
    return queued(async () => {
      if (!(await getScripts()).some((s) => s.id === id)) return;
      const runErrors = await getRunErrors();
      runErrors[id] = {
        message: String(message).slice(0, 300),
        url: typeof url === "string" ? url.slice(0, 300) : "",
        time: Date.now(),
      };
      await api.storage.local.set({ runErrors });
    });
  }
  function clearError(id) {
    return queued(async () => {
      const runErrors = await getRunErrors();
      if (!(id in runErrors)) return;
      delete runErrors[id];
      await api.storage.local.set({ runErrors });
    });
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

  // Adds a CSS snippet to a tab. Removing it first keeps a second run from stacking copies.
  async function applyCss(script, tabId) {
    const details = { target: { tabId }, css: script.code, origin: "USER" };
    await api.scripting.removeCSS(details).catch(() => {});
    await api.scripting.insertCSS(details);
  }

  // Run a script once in a tab, now.
  async function runOnTab(script, tabId) {
    if (isCss(script)) return applyCss(script, tabId);
    const code = wrapCode(script);
    if (api.userScripts?.execute && (await hasUserScripts())) {
      const results = await api.userScripts.execute({
        target: { tabId },
        js: [{ code }],
        world: script.world === "main" ? "MAIN" : "USER_SCRIPT",
      });
      // Isolated scripts already reported through the message channel.
      const failed = results?.[0]?.result?.gsiError;
      if (failed && script.world === "main") {
        const tab = await api.tabs.get(tabId).catch(() => null);
        await recordError(script.id, failed, tab?.url);
      }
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
      return { scripts: cleanStoreEntries(await res.json()), source: storeUrl };
    } catch (err) {
      // Bundled copy, so the store works offline and before the repo exists.
      const res = await fetch(api.runtime.getURL("store/index.json"));
      return { scripts: cleanStoreEntries(await res.json()), source: "bundled", error: String(err) };
    }
  }

  // `entry` comes from fetchStore(), so it has already been through cleanFields().
  function fromStoreEntry(entry) {
    return newScript({
      ...cleanFields(entry),
      source: { store: entry.id, version: entry.version },
    });
  }

  function submitUrl(script) {
    const entry = {
      id: script.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      name: script.name,
      description: script.description,
      type: isCss(script) ? "css" : "js",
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

  /* ---------- share one script as a link ---------- */
  async function pipe(bytes, transform, limit = Infinity) {
    const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        reader.cancel();
        throw new Error("Shared script is too large");
      }
      chunks.push(value);
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }

  async function shareLink(script) {
    const fields = cleanFields(script);
    const packed = await pipe(
      new TextEncoder().encode(JSON.stringify(fields)),
      new CompressionStream("deflate-raw")
    );
    let bin = "";
    for (const b of packed) bin += String.fromCharCode(b);
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const link = `${SHARE_URL}#1.${b64}`;
    if (link.length > SHARE_MAX_LINK) throw new Error("too-long");
    return link;
  }

  // Accepts a whole link or just the part after "#". Returns the payload or null.
  function sharePayload(text) {
    const m = /(?:#(?:import=)?|^)(1\.[A-Za-z0-9_-]+)\s*$/.exec(String(text).trim());
    return m ? m[1] : null;
  }

  // Unpacks a shared link into cleaned script fields (not saved, not enabled).
  async function readShare(text) {
    const payload = sharePayload(text);
    if (!payload) throw new Error("That is not a GSI share link");
    let fields;
    try {
      const bin = atob(payload.slice(2).replace(/-/g, "+").replace(/_/g, "/"));
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const raw = await pipe(bytes, new DecompressionStream("deflate-raw"), SHARE_MAX_BYTES);
      fields = cleanFields(JSON.parse(new TextDecoder().decode(raw)));
    } catch (err) {
      throw new Error(/too large/.test(err.message) ? err.message : "The link is damaged or cut off");
    }
    if (!fields) throw new Error("The link holds no usable script");
    return fields;
  }

  /* ---------- import / export ---------- */
  function exportJson(scripts) {
    return JSON.stringify({ app: "gsi", version: 1, exported: new Date().toISOString(), scripts }, null, 2);
  }
  function parseImport(text) {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : data?.scripts;
    if (!Array.isArray(list)) throw new Error("No scripts found in file");
    // Imported scripts arrive switched off, so nothing runs before the user has read it.
    return list
      .map(cleanFields)
      .filter(Boolean)
      .map((fields) => newScript({ ...fields, enabled: false }));
  }

  globalThis.GSI = {
    api, h, uid, newScript, getScripts, saveScripts, upsertScript, deleteScript,
    getSettings, saveSettings, patternToRegExp, isValidPattern, urlMatches,
    wrapCode, hasUserScripts, runOnTab, applyCss, isCss, CSS_TEMPLATE, RELAY_CODE,
    getRunErrors, recordError, clearError, fetchStore, fromStoreEntry, submitUrl,
    exportJson, parseImport, shareLink, sharePayload, readShare,
    DEFAULT_STORE_URL, SHARE_URL,
  };
})();
