// End-to-end test: loads GSI into a headless Zen/Firefox with a throwaway profile and
// checks that scripts, CSS snippets, the error log and the badge really work.
// Run with: npm run e2e   (set GSI_BROWSER to use another Firefox-based browser)
const net = require("net"), http = require("http"), { spawn } = require("child_process"), path = require("path"), fs = require("fs"), os = require("os");
const SRC = path.join(__dirname, "..", "src");
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), "gsi-e2e-"));
fs.writeFileSync(path.join(PROFILE, "user.js"), 'user_pref("marionette.port", 28281);\n');
const BROWSER = process.env.GSI_BROWSER || "/Applications/Zen.app/Contents/MacOS/zen";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
http.createServer((q, r) => { r.writeHead(200, { "Content-Type": "text/html" }); r.end("<!doctype html><title>t</title><body><p>hello</p>"); }).listen(8799, "127.0.0.1");
const zen = spawn(BROWSER, ["--headless", "-no-remote", "-profile", PROFILE, "--marionette", "--remote-allow-system-access"], { stdio: "ignore", env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } });
let sock, buf = Buffer.alloc(0), nextId = 1; const waiting = new Map();
function onData(d) {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const i = buf.indexOf(":"); if (i < 0) return;
    const len = Number(buf.subarray(0, i)); if (buf.length < i + 1 + len) return;
    const msg = JSON.parse(buf.subarray(i + 1, i + 1 + len)); buf = buf.subarray(i + 1 + len);
    if (Array.isArray(msg)) { const [, id, err, res] = msg; const w = waiting.get(id); waiting.delete(id); if (w) err ? w.rej(new Error(JSON.stringify(err).slice(0, 400))) : w.res(res); }
  }
}
const cmd = (name, params = {}) => new Promise((res, rej) => { const id = nextId++; waiting.set(id, { res, rej }); const j = JSON.stringify([0, id, name, params]); sock.write(Buffer.byteLength(j) + ":" + j); });
const exec = async (script, args = [], extra = {}) => (await cmd("WebDriver:ExecuteScript", { script, args, sandbox: null, ...extra })).value;
(async () => {
  for (let i = 0; i < 60; i++) { try { await new Promise((res, rej) => { sock = net.connect(28281, "127.0.0.1", res); sock.once("error", rej); }); break; } catch { await sleep(500); sock = null; } }
  if (!sock) throw new Error("no marionette");
  sock.on("data", onData);
  await sleep(300);
  await cmd("WebDriver:NewSession", {});
  const addon = await cmd("Addon:Install", { path: SRC, temporary: true });
  console.log("installed", JSON.stringify(addon));
  await cmd("Marionette:SetContext", { value: "chrome" });
  const host = await exec(`
    const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs");
    const policy = WebExtensionPolicy.getByID("gsi@ganihub");
    return ExtensionPermissions.add("gsi@ganihub", { permissions: ["userScripts"], origins: ["<all_urls>"] }, policy.extension).then(() => policy.mozExtensionHostname);`);
  console.log("uuid ok", !!host);
  await cmd("Marionette:SetContext", { value: "content" });
  const dash = `moz-extension://${host}/dashboard.html`;
  await sleep(1500);
  await cmd("WebDriver:Navigate", { url: dash }); await sleep(1500);
  const base = { excludes: [], runAt: "document_idle", world: "isolated", enabled: true, source: null, created: 0, updated: 0, description: "", trigger: "auto", type: "js", matches: ["http://127.0.0.1/*"] };
  const scripts = [
    { ...base, id: "a", name: "A ok", code: 'document.documentElement.dataset.gsiA = "ran";' },
    { ...base, id: "b", name: "B throws", code: 'throw new Error("isolated boom");' },
    { ...base, id: "c", name: "C main throws", world: "main", code: 'window.gsiMain = 1; document.documentElement.dataset.gsiC = "ran"; throw new Error("main boom");' },
    { ...base, id: "d", name: "D css", type: "css", code: "body { outline: 7px solid rgb(1, 2, 3) !important; }" },
    { ...base, id: "e", name: "E manual", trigger: "manual", code: 'document.documentElement.dataset.gsiE = "ran"; throw new Error("manual boom");' },
    { ...base, id: "f", name: "F manual css", trigger: "manual", type: "css", code: "p { letter-spacing: 9px !important; }" },
  ];
  console.log("perm", await exec(`return GSI.hasUserScripts()`), "seed", await exec(`return GSI.saveScripts(JSON.parse(arguments[0])).then(() => "ok")`, [JSON.stringify(scripts)]));
  await sleep(1500);
  console.log("status", JSON.stringify(await exec(`return browser.storage.local.get("status")`)));
  const dashHandle = await cmd("WebDriver:GetWindowHandle");
  const nw = await cmd("WebDriver:NewWindow", { type: "tab" });
  await cmd("WebDriver:SwitchToWindow", { handle: nw.handle });
  await cmd("WebDriver:Navigate", { url: "http://127.0.0.1:8799/" });
  await sleep(2500);
  const page = () => exec(`return { a: document.documentElement.dataset.gsiA, c: document.documentElement.dataset.gsiC, e: document.documentElement.dataset.gsiE, outline: getComputedStyle(document.body).outlineColor + " " + getComputedStyle(document.body).outlineWidth, spacing: getComputedStyle(document.querySelector("p")).letterSpacing }`);
  console.log("page", JSON.stringify(await page()));
  await cmd("WebDriver:SwitchToWindow", { handle: dashHandle.value ?? dashHandle });
  const ext = (body) => exec(body);
  console.log("errors", JSON.stringify(await ext(`return GSI.getRunErrors()`)));
  console.log("badge", JSON.stringify(await ext(`return browser.tabs.query({ url: "http://127.0.0.1/*" }).then(async ([t]) => ({ text: await browser.action.getBadgeText({ tabId: t.id }), color: await browser.action.getBadgeBackgroundColor({ tabId: t.id }) }))`)));
  // manual runs from the extension, like the popup does
  console.log("manual", JSON.stringify(await ext(`return browser.tabs.query({ url: "http://127.0.0.1/*" }).then(async ([t]) => { const s = await GSI.getScripts(); const r = {}; for (const id of ["e", "f"]) { try { await GSI.runOnTab(s.find((x) => x.id === id), t.id); r[id] = "ok"; } catch (err) { r[id] = String(err); } } return r; })`)));
  await sleep(1000);
  console.log("errors2", JSON.stringify(Object.fromEntries(Object.entries(await ext(`return GSI.getRunErrors()`)).map(([k, v]) => [k, v.message]))));
  await cmd("WebDriver:SwitchToWindow", { handle: nw.handle });
  console.log("page2", JSON.stringify(await page()));
  // reload: CSS must come back by itself
  await cmd("WebDriver:Refresh"); await sleep(2500);
  console.log("page3 after reload", JSON.stringify(await page()));
})().catch((e) => console.log("FAILED", e.message)).finally(() => { zen.kill(); setTimeout(() => { fs.rmSync(PROFILE, { recursive: true, force: true }); process.exit(0); }, 800); });
