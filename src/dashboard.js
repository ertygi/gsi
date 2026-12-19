/* GSI dashboard: script list + editor, Script Store, settings. */
const { api, h } = GSI;
const $ = (id) => document.getElementById(id);
const isMac = navigator.platform.toLowerCase().includes("mac");

let scripts = [];
let currentId = null;
let dirty = false;
let status = { ready: false, errors: {} };
let runErrors = {};
let storeData = null;

/* ---------- helpers ---------- */
let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2000 + msg.length * 45);
}
const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const current = () => scripts.find((s) => s.id === currentId);
function setDirty(v) {
  dirty = v;
  $("dirty").hidden = !v;
}
function confirmDiscard() {
  return !dirty || confirm("Discard unsaved changes to this script?");
}

/* ---------- views ---------- */
function showView(name) {
  for (const tab of document.querySelectorAll("[role=tab]")) {
    const on = tab.dataset.view === name;
    tab.setAttribute("aria-selected", String(on));
    $("view-" + tab.dataset.view).hidden = !on;
  }
  if (name === "store") loadStore();
  if (name === "settings") renderSettings();
}
for (const tab of document.querySelectorAll("[role=tab]"))
  tab.addEventListener("click", () => showView(tab.dataset.view));

/* ---------- script list ---------- */
function renderList() {
  const q = $("search").value.trim().toLowerCase();
  const list = $("script-list");
  const shown = scripts.filter(
    (s) => !q || (s.name + " " + s.description + " " + s.matches.join(" ")).toLowerCase().includes(q)
  );
  list.replaceChildren(
    ...shown.map((s) =>
      h("li", { class: s.enabled ? "" : "off" },
        h("button", {
            "aria-current": String(s.id === currentId),
            onclick: () => select(s.id),
          },
          h("span", { class: "name" }, s.name || "Untitled script"),
          runErrors[s.id] && h("span", { class: "pill bad", title: "Last run failed: " + runErrors[s.id].message }, "error"),
          GSI.isCss(s) && h("span", { class: "pill" }, "css"),
          h("span", { class: "pill " + s.trigger }, s.trigger === "auto" ? "auto" : "manual"),
          h("span", { class: "sub" }, s.matches.join(", ") || "no pages set")
        )
      )
    )
  );
  if (!shown.length)
    list.append(h("li", { class: "empty" }, q ? "No scripts match." : "No scripts yet."));
}

/* ---------- editor ---------- */
function updateGutter() {
  const n = $("f-code").value.split("\n").length;
  $("gutter").textContent = Array.from({ length: n }, (_, i) => i + 1).join("\n");
}

function showFormError(msg) {
  $("form-error").textContent = msg ?? "";
  $("form-error").hidden = !msg;
}

function showType(type) {
  const css = type === "css";
  for (const el of document.querySelectorAll(".js-only")) el.hidden = css;
  $("f-code").setAttribute("aria-label", css ? "CSS code" : "Script code");
}

function showRunError(s) {
  const err = s && runErrors[s.id];
  $("run-error").hidden = !err;
  if (!err) return;
  let where = "";
  try { where = " on " + new URL(err.url).hostname; } catch {}
  $("run-error-text").textContent =
    `Last run failed${where} (${new Date(err.time).toLocaleString()}): ${err.message}`;
}

function fillForm(s) {
  $("f-name").value = s.name;
  $("f-type").value = GSI.isCss(s) ? "css" : "js";
  showType($("f-type").value);
  showRunError(s);
  $("f-code").value = s.code;
  $("f-description").value = s.description;
  $("f-enabled").checked = s.enabled;
  $("f-matches").value = s.matches.join("\n");
  $("f-excludes").value = s.excludes.join("\n");
  $("f-runAt").value = s.runAt;
  $("f-world").value = s.world;
  for (const r of document.querySelectorAll("[name=trigger]")) r.checked = r.value === s.trigger;
  $("f-source").textContent = s.source ? `Installed from the Script Store (${s.source.store}).` : "";
  updateGutter();
  showFormError(status.errors?.[s.id] ? "The browser rejected this script: " + status.errors[s.id] : null);
}

function select(id, { force = false } = {}) {
  if (!force && id !== currentId && !confirmDiscard()) return;
  currentId = id;
  const s = current();
  $("editor").hidden = !s;
  $("no-selection").hidden = !!s;
  if (s) fillForm(s);
  setDirty(false);
  renderList();
  history.replaceState(null, "", s ? "#script=" + s.id : "#");
}

function readForm() {
  return {
    ...current(),
    name: $("f-name").value.trim() || "Untitled script",
    type: $("f-type").value,
    code: $("f-code").value,
    description: $("f-description").value.trim(),
    enabled: $("f-enabled").checked,
    matches: lines($("f-matches").value),
    excludes: lines($("f-excludes").value),
    runAt: $("f-runAt").value,
    world: $("f-world").value,
    trigger: document.querySelector("[name=trigger]:checked")?.value ?? "manual",
  };
}

async function save() {
  if (!current()) return;
  const s = readForm();
  const bad = [...s.matches, ...s.excludes].filter((p) => !GSI.isValidPattern(p));
  if (bad.length) return showFormError(`Not a valid match pattern: ${bad.join(", ")}. Example: https://*.example.com/*`);
  if (s.trigger === "auto" && !s.matches.length)
    return showFormError("Add at least one page pattern so the script knows where to run automatically.");
  showFormError(null);
  await GSI.upsertScript(s);
  await GSI.clearError(s.id); // the logged error belongs to the old code
  scripts = await GSI.getScripts();
  setDirty(false);
  renderList();
  toast("Saved");
  if (!GSI.isCss(s) && s.trigger === "auto" && s.enabled && !(await GSI.hasUserScripts()))
    toast("Saved. Allow user scripts (banner above) so it can run automatically.");
}

$("editor").addEventListener("input", (e) => {
  setDirty(true);
  if (e.target.id === "f-code") updateGutter();
});
$("editor").addEventListener("change", () => setDirty(true));
$("f-type").addEventListener("change", () => {
  const css = $("f-type").value === "css";
  showType($("f-type").value);
  // Swap the starter text only if the user has not written anything of their own.
  const starter = { js: GSI.newScript().code, css: GSI.CSS_TEMPLATE };
  const code = $("f-code").value;
  if (!code.trim() || code === starter[css ? "js" : "css"]) {
    $("f-code").value = starter[css ? "css" : "js"];
    updateGutter();
  }
});
$("run-error-clear").addEventListener("click", () => current() && GSI.clearError(current().id));
$("f-code").addEventListener("scroll", () => ($("gutter").scrollTop = $("f-code").scrollTop));
$("f-code").addEventListener("keydown", (e) => {
  // Tab indents; Escape then Tab leaves the editor for keyboard users.
  if (e.key === "Escape") return void (e.target.dataset.escape = "1");
  if (e.key === "Tab" && !e.shiftKey && !e.target.dataset.escape) {
    e.preventDefault();
    e.target.setRangeText("  ", e.target.selectionStart, e.target.selectionEnd, "end");
    setDirty(true);
  }
  delete e.target.dataset.escape;
});
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    save();
  }
});
window.addEventListener("beforeunload", (e) => dirty && e.preventDefault());

$("save").addEventListener("click", save);
$("save-kbd").textContent = isMac ? "⌘S" : "Ctrl+S";
$("search").addEventListener("input", renderList);

$("new").addEventListener("click", async () => {
  if (!confirmDiscard()) return;
  const s = await GSI.upsertScript(GSI.newScript());
  scripts = await GSI.getScripts();
  select(s.id, { force: true });
  $("f-name").select();
});

$("duplicate").addEventListener("click", async () => {
  const src = readForm();
  const s = await GSI.upsertScript(
    GSI.newScript({ ...src, id: GSI.uid(), name: src.name + " (copy)", source: null })
  );
  scripts = await GSI.getScripts();
  select(s.id, { force: true });
});

$("delete").addEventListener("click", async () => {
  const s = current();
  if (!s || !confirm(`Delete “${s.name}”? This cannot be undone.`)) return;
  await GSI.deleteScript(s.id);
  scripts = await GSI.getScripts();
  select(null, { force: true });
  toast("Deleted");
});

$("copy-link").addEventListener("click", async () => {
  const s = readForm();
  let link;
  try {
    link = await GSI.shareLink(s);
  } catch (err) {
    return toast(err.message === "too-long"
      ? "This script is too large for a link. Use Settings → Export scripts instead."
      : "Could not make a link: " + err.message);
  }
  const ok = confirm(
    "The link contains this script's code. Anyone who gets the link can read it.\n\n" +
    "Check that it holds no passwords, tokens or personal details. Copy the link?"
  );
  if (!ok) return;
  await navigator.clipboard.writeText(link);
  toast("Link copied. Whoever opens it with GSI installed can add the script.");
});

/* ---------- shared script arriving by link ---------- */
let pendingImport = null;
async function openImport(text) {
  let fields;
  try {
    fields = await GSI.readShare(text);
  } catch (err) {
    return toast("Could not open the link: " + err.message);
  }
  pendingImport = fields;
  const css = GSI.isCss(fields);
  const when = fields.trigger === "auto"
    ? "Automatically, every time a matching page opens"
    : `Only when you press ${css ? "Apply" : "Run"} in the toolbar`;
  const where = !fields.matches.length ? "No pages set"
    : fields.matches.includes("<all_urls>") ? "All websites"
    : fields.matches.join(", ");
  const rows = [
    ["Name", fields.name],
    ["Type", css ? "CSS stylesheet (cannot run code)" : "JavaScript"],
    fields.description && ["What it says it does", fields.description],
    ["Runs", when],
    ["On", where],
    !css && fields.world === "main" && ["Access", "Runs inside the page itself and can use the site's own data"],
  ].filter(Boolean);
  $("import-meta").replaceChildren(...rows.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)]));
  $("import-code").textContent = fields.code;
  const dlg = $("import-dialog");
  if (!dlg.open) dlg.showModal();
  $("import-code").scrollTop = 0;
}
$("import-cancel").addEventListener("click", () => $("import-dialog").close());
$("import-dialog").addEventListener("close", () => { pendingImport = null; });
$("import-add").addEventListener("click", async () => {
  if (!pendingImport) return;
  const s = GSI.newScript({ ...pendingImport, enabled: false });
  $("import-dialog").close();
  await GSI.upsertScript(s);
  scripts = await GSI.getScripts();
  showView("scripts");
  select(s.id, { force: true });
  toast("Added, switched off. Enable it when you have read it.");
});
$("share-open").addEventListener("click", () => {
  const text = $("share-link").value;
  if (!text.trim()) return;
  $("share-link").value = "";
  openImport(text);
});
function takeImportFromHash() {
  const m = /^#import=(.+)$/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, "", location.pathname + location.search);
  openImport(m[1]);
  return true;
}
addEventListener("hashchange", takeImportFromHash);

$("share").addEventListener("click", async () => {
  const s = readForm();
  const ok = confirm(
    "Sharing opens a public GitHub issue that contains this script's code.\n\n" +
    "Check that it holds no passwords, tokens or personal details. Continue?"
  );
  if (!ok) return;
  let url = GSI.submitUrl(s);
  if (url.length > 7000) {
    // Too long for a link: put the script on the clipboard instead.
    await navigator.clipboard.writeText(GSI.exportJson([s]));
    url = GSI.submitUrl({ ...s, code: "// Paste the script from your clipboard here." });
    toast("Script copied. Paste it into the submission.");
  }
  api.tabs.create({ url });
});

/* ---------- Script Store ---------- */
async function loadStore(force) {
  if (!storeData || force) {
    $("store-grid").replaceChildren(h("p", { class: "empty" }, "Loading…"));
    try {
      storeData = await GSI.fetchStore();
    } catch (err) {
      $("store-grid").replaceChildren(h("p", { class: "error" }, "Could not load the Script Store: " + err.message));
      return;
    }
  }
  $("store-source").textContent =
    storeData.source === "bundled"
      ? "Showing the built-in catalogue (the online store could not be reached)."
      : `${storeData.scripts.length} scripts`;
  renderStore();
}

const whereText = (e) =>
  !e.matches.length ? "no pages set"
  : e.matches.includes("<all_urls>") ? "runs on all websites"
  : "runs on " + e.matches.join(", ");

function installWarning(e) {
  if (GSI.isCss(e)) {
    const cssWhere = !e.matches.length ? "It has no pages set, so it only applies where you start it."
      : e.matches.includes("<all_urls>") ? "It applies to ALL websites."
      : "It applies to: " + e.matches.join(", ");
    const cssWhen = e.trigger === "auto"
      ? "It is added AUTOMATICALLY every time you open a matching page."
      : "It is added only when you press Apply in the toolbar.";
    return `Install “${e.name}”?\n\n${cssWhen}\n${cssWhere}\n\n` +
      "This is a stylesheet. It cannot run code, but it can hide or change what a page shows you, and it can load images from other sites. Only install it if you have read it.";
  }
  const where = !e.matches.length ? "It has no pages set, so it only runs where you start it."
    : e.matches.includes("<all_urls>") ? "It applies to ALL websites."
    : "It applies to: " + e.matches.join(", ");
  const when = e.trigger === "auto"
    ? "It runs AUTOMATICALLY every time you open a matching page."
    : "It runs only when you press Run in the toolbar.";
  const world = e.world === "main" ? "\nIt runs inside the page itself and can use the site's own data." : "";
  return `Install “${e.name}”?\n\n${when}\n${where}${world}\n\n` +
    "A script can read and change everything on the pages it runs on, including pages where you are signed in. Only install it if you have read the code and trust it.";
}

function renderStore() {
  if (!storeData) return;
  const q = $("store-search").value.trim().toLowerCase();
  const shown = storeData.scripts.filter(
    (e) => !q || [e.name, e.description, e.author, ...(e.tags ?? [])].join(" ").toLowerCase().includes(q)
  );
  $("store-grid").replaceChildren(
    ...shown.map((e) => {
      const installed = scripts.some((s) => s.source?.store === e.id);
      return h("article", { class: "card" },
        h("h3", null, e.name),
        h("p", null, e.description ?? ""),
        h("div", { class: "meta" },
          GSI.isCss(e) && h("span", { class: "pill" }, "css"),
          h("span", { class: "pill " + e.trigger }, e.trigger === "auto" ? "auto" : "manual"),
          ...(e.tags ?? []).map((t) => h("span", { class: "pill" }, t)),
          e.author && h("span", { class: "hint" }, "by " + e.author)
        ),
        h("details", null,
          h("summary", null, "View code · " + whereText(e)),
          h("pre", null, e.code)
        ),
        h("div", { class: "row" },
          h("button", {
              class: installed ? "" : "primary",
              disabled: installed,
              onclick: async () => {
                if (!confirm(installWarning(e))) return;
                await GSI.upsertScript(GSI.fromStoreEntry(e));
                scripts = await GSI.getScripts();
                renderList();
                renderStore();
                toast(`Installed “${e.name}”`);
              },
            },
            installed ? "Installed" : "Install"
          )
        )
      );
    })
  );
  if (!shown.length) $("store-grid").append(h("p", { class: "empty" }, "No scripts match."));
}
$("store-search").addEventListener("input", renderStore);

/* ---------- permissions ---------- */
async function refreshPermission() {
  const ok = await GSI.hasUserScripts();
  $("perm-banner").hidden = ok;
  $("perm-status").textContent = ok
    ? "User scripts are allowed. Automatic scripts will run on matching pages."
    : "User scripts are not allowed yet. Automatic scripts will not run until you allow them (see the banner at the top).";
}
$("grant").addEventListener("click", async () => {
  // Must be called directly from the click, with nothing awaited before it.
  const ok = await api.permissions.request({ permissions: ["userScripts"] }).catch(() => false);
  if (!ok) toast("Permission was not granted.");
  refreshPermission();
});

/* ---------- settings ---------- */
async function renderSettings() {
  $("store-url").value = (await GSI.getSettings()).storeUrl;
  refreshPermission();
}
$("store-url-save").addEventListener("click", async () => {
  const url = $("store-url").value.trim();
  if (!/^https:\/\//.test(url)) return toast("The store URL must start with https://");
  await GSI.saveSettings({ storeUrl: url });
  storeData = null;
  toast("Store source saved");
});
$("store-url-reset").addEventListener("click", async () => {
  await GSI.saveSettings({ storeUrl: GSI.DEFAULT_STORE_URL });
  storeData = null;
  renderSettings();
  toast("Store source reset");
});
$("export").addEventListener("click", () => {
  const blob = new Blob([GSI.exportJson(scripts)], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: "gsi-scripts.json" });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const added = GSI.parseImport(await file.text());
    await GSI.saveScripts([...added, ...(await GSI.getScripts())]);
    if (!added.length) return toast("No usable scripts found in that file.");
    toast(`Imported ${added.length} script${added.length === 1 ? "" : "s"}, switched off. Read each one before you enable it.`);
  } catch (err) {
    toast("Could not import: " + err.message);
  }
});

/* ---------- live updates (popup toggles, background status) ---------- */
api.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return;
  if (changes.status) status = changes.status.newValue ?? status;
  if (changes.runErrors) {
    runErrors = changes.runErrors.newValue ?? {};
    renderList();
    showRunError(current());
  }
  if (changes.scripts) {
    scripts = changes.scripts.newValue ?? [];
    renderList();
    if (!dirty && current()) fillForm(current());
    if (!current() && currentId) select(null, { force: true });
  } else if (changes.status && !dirty && current()) fillForm(current());
});
api.permissions.onAdded?.addListener(refreshPermission);
api.permissions.onRemoved?.addListener(refreshPermission);

/* ---------- start ---------- */
const version = api.runtime.getManifest?.().version;
if (version) {
  $("version").textContent = "v" + version;
  $("version-long").textContent = `GSI version ${version}. `;
}
(async () => {
  scripts = await GSI.getScripts();
  status = (await api.storage.local.get("status")).status ?? status;
  runErrors = await GSI.getRunErrors();
  refreshPermission();
  const hash = location.hash.slice(1);
  if (hash === "store" || hash === "settings") showView(hash);
  const wanted = /^script=(.+)$/.exec(hash)?.[1];
  select(scripts.some((s) => s.id === wanted) ? wanted : scripts[0]?.id ?? null, { force: true });
  takeImportFromHash();
})();
