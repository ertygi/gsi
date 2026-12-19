/* GSI toolbar popup: run and toggle scripts for the current tab. */
const { api, h } = GSI;
const $ = (id) => document.getElementById(id);

let tab = null;
let scripts = [];
let runErrors = {};

function showMsg(text) {
  $("msg").textContent = text ?? "";
  $("msg").hidden = !text;
}

function openDashboard(hash = "") {
  api.tabs.create({ url: api.runtime.getURL("dashboard.html") + hash });
  window.close();
}

function row(s) {
  const css = GSI.isCss(s);
  const verb = css ? "Apply" : "Run";
  const runBtn = h("button", { class: "run", title: `${verb} “${s.name}” on this page now` }, verb);
  runBtn.addEventListener("click", async () => {
    showMsg(null);
    try {
      await GSI.runOnTab(s, tab.id);
      runBtn.textContent = css ? "Applied ✓" : "Ran ✓";
      setTimeout(() => (runBtn.textContent = verb), 1200);
    } catch (err) {
      showMsg("Could not run here. Browser pages and the add-ons site do not allow scripts. " + (err?.message ?? ""));
    }
  });
  const toggle = h("input", { type: "checkbox", "aria-label": `Enable ${s.name}` });
  toggle.checked = s.enabled;
  toggle.addEventListener("change", () => GSI.upsertScript({ ...s, enabled: toggle.checked }));
  const err = runErrors[s.id];
  return h("li", null,
    h("button", { class: "name-btn", title: "Edit in dashboard", onclick: () => openDashboard("#script=" + s.id) },
      h("span", { class: "name" }, s.name),
      css && h("span", { class: "pill" }, "css"),
      s.trigger === "auto" && h("span", { class: "pill auto" }, "auto")
    ),
    h("label", { class: "switch" }, toggle),
    runBtn,
    err && h("p", { class: "row-error" }, "Last run failed: " + err.message)
  );
}

function render() {
  const here = scripts.filter((s) => GSI.urlMatches(tab?.url, s));
  const others = scripts.filter((s) => !here.includes(s));
  $("here").replaceChildren(...here.map(row));
  if (!here.length)
    $("here").append(h("li", { class: "empty hint" }, scripts.length ? "No scripts match this page." : "You have no scripts yet."));
  $("others").replaceChildren(...others.map(row));
  $("others-wrap").hidden = !others.length;
}

$("open-dashboard").addEventListener("click", () => openDashboard());
$("new-here").addEventListener("click", async () => {
  let matches = ["https://*/*"];
  let name = "New script";
  try {
    const u = new URL(tab.url);
    if (/^https?:$/.test(u.protocol)) {
      matches = [`${u.protocol}//${u.hostname}/*`];
      name = `Script for ${u.hostname}`;
    }
  } catch {}
  const s = await GSI.upsertScript(GSI.newScript({ name, matches }));
  openDashboard("#script=" + s.id);
});

api.storage.onChanged.addListener((changes) => {
  if (changes.scripts) {
    scripts = changes.scripts.newValue ?? [];
    // Leave the rows alone while the user is interacting; state is already reflected.
  }
  if (changes.runErrors) {
    // A script just failed (or its error was cleared): show it straight away.
    runErrors = changes.runErrors.newValue ?? {};
    render();
  }
});

(async () => {
  [tab] = await api.tabs.query({ active: true, currentWindow: true });
  scripts = await GSI.getScripts();
  runErrors = await GSI.getRunErrors();
  render();
})();
