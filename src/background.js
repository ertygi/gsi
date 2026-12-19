/* GSI background: keeps registered user scripts in step with storage. */
const { api } = GSI;

let syncing = Promise.resolve();

async function syncRegistrations() {
  if (!(await GSI.hasUserScripts())) {
    await api.storage.local.set({ status: { ready: false, errors: {} } });
    return;
  }
  try {
    // Messaging lets a script report its own errors back to GSI (see wrapCode).
    await api.userScripts.configureWorld?.({ messaging: true });
  } catch {}

  await api.userScripts.unregister().catch(() => {});

  const scripts = await GSI.getScripts();
  const errors = {};
  const pageWorld = [];
  for (const s of scripts) {
    // CSS snippets are added by applyAutoCss(), not registered as user scripts.
    if (GSI.isCss(s) || !s.enabled || s.trigger !== "auto" || !s.matches.length) continue;
    try {
      await api.userScripts.register([
        {
          id: "gsi_" + s.id,
          matches: s.matches,
          ...(s.excludes.length ? { excludeMatches: s.excludes } : {}),
          js: [{ code: GSI.wrapCode(s) }],
          runAt: s.runAt,
          world: s.world === "main" ? "MAIN" : "USER_SCRIPT",
        },
      ]);
      if (s.world === "main") pageWorld.push(...s.matches);
    } catch (err) {
      errors[s.id] = String(err?.message ?? err);
    }
  }
  // Page-world scripts cannot message GSI themselves; this relay forwards their errors.
  if (pageWorld.length) {
    await api.userScripts
      .register([{
        id: "gsi_relay",
        matches: [...new Set(pageWorld)],
        js: [{ code: GSI.RELAY_CODE }],
        runAt: "document_start",
        world: "USER_SCRIPT",
      }])
      .catch(() => {});
  }
  await api.storage.local.set({ status: { ready: true, errors } });
}

function queueSync() {
  syncing = syncing.then(syncRegistrations, syncRegistrations);
  return syncing;
}

api.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.scripts) queueSync();
  if (changes.scripts || changes.runErrors) refreshActiveBadges();
});
api.permissions.onAdded.addListener(() => queueSync().then(refreshActiveBadges));
api.permissions.onRemoved.addListener(() => queueSync().then(refreshActiveBadges));

/* ---------- errors reported by running scripts ---------- */
// The event only exists once the user-scripts permission is granted, so this is
// tried at startup and again whenever a permission is added.
let listening = false;
function listenForScriptErrors() {
  if (listening || !api.runtime.onUserScriptMessage) return;
  api.runtime.onUserScriptMessage.addListener((msg, sender) => {
    if (typeof msg?.gsiError !== "string") return;
    GSI.recordError(msg.gsiError, msg.message, sender?.url ?? sender?.tab?.url);
  });
  listening = true;
}
listenForScriptErrors();
api.permissions.onAdded.addListener(listenForScriptErrors);

/* ---------- CSS snippets + toolbar badge ---------- */
// Scripts that take effect on this URL without the user doing anything.
async function autoScriptsFor(url) {
  const canRunJs = await GSI.hasUserScripts();
  return (await GSI.getScripts()).filter(
    (s) => s.enabled && s.trigger === "auto" && (GSI.isCss(s) || canRunJs) && GSI.urlMatches(url, s)
  );
}

async function updateBadge(tabId, url) {
  const active = await autoScriptsFor(url);
  const runErrors = await GSI.getRunErrors();
  const failing = active.some((s) => runErrors[s.id]);
  try {
    await api.action.setBadgeText({ tabId, text: active.length ? String(active.length) : "" });
    await api.action.setBadgeBackgroundColor({ tabId, color: failing ? "#c92a2a" : "#5c5f66" });
    await api.action.setBadgeTextColor?.({ tabId, color: "#ffffff" });
  } catch {} // the tab closed in the meantime
}

async function applyAutoCss(tabId, url) {
  for (const s of await autoScriptsFor(url)) {
    if (GSI.isCss(s)) await GSI.applyCss(s, tabId).catch(() => {}); // pages GSI may not touch
  }
}

async function refreshActiveBadges() {
  for (const tab of await api.tabs.query({ active: true })) updateBadge(tab.id, tab.url);
}

// "loading" can fire before the new page exists, so the CSS is applied again on
// "complete"; applyCss() removes its previous copy first, so nothing stacks up.
api.tabs.onUpdated.addListener(
  (tabId, changeInfo, tab) => {
    if (!changeInfo.url && !changeInfo.status) return;
    applyAutoCss(tabId, tab.url);
    updateBadge(tabId, tab.url);
  },
  { properties: ["status", "url"] }
);
api.runtime.onStartup.addListener(queueSync);

api.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === "install") {
    const scripts = await GSI.getScripts();
    if (!scripts.length) {
      await GSI.saveScripts([
        GSI.newScript({
          name: "Hello GSI",
          description: "A first script. Click Run in the toolbar popup to try it.",
          code: "alert(`GSI is working on ${location.hostname}!`);\n",
          matches: ["<all_urls>"],
        }),
      ]);
    }
    api.runtime.openOptionsPage();
  }
  queueSync();
});

// A shared-script link opens the landing page; hand it to the dashboard,
// which shows the script and asks before adding anything.
api.tabs.onUpdated.addListener(
  (tabId, changeInfo) => {
    if (!changeInfo.url?.startsWith(GSI.SHARE_URL)) return;
    const payload = GSI.sharePayload(changeInfo.url);
    if (!payload) return;
    api.tabs.update(tabId, {
      url: api.runtime.getURL("dashboard.html#import=" + payload),
      loadReplace: true,
    });
  },
  { urls: [GSI.SHARE_URL + "*"], properties: ["url"] }
);
