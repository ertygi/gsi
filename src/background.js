/* GSI background: keeps registered user scripts in step with storage. */
const { api } = GSI;

let syncing = Promise.resolve();

async function syncRegistrations() {
  if (!(await GSI.hasUserScripts())) {
    await api.storage.local.set({ status: { ready: false, errors: {} } });
    return;
  }
  try {
    await api.userScripts.configureWorld?.({ messaging: false });
  } catch {}

  await api.userScripts.unregister().catch(() => {});

  const scripts = await GSI.getScripts();
  const errors = {};
  for (const s of scripts) {
    if (!s.enabled || s.trigger !== "auto" || !s.matches.length) continue;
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
    } catch (err) {
      errors[s.id] = String(err?.message ?? err);
    }
  }
  await api.storage.local.set({ status: { ready: true, errors } });
}

function queueSync() {
  syncing = syncing.then(syncRegistrations, syncRegistrations);
  return syncing;
}

api.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.scripts) queueSync();
});
api.permissions.onAdded.addListener(queueSync);
api.permissions.onRemoved.addListener(queueSync);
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
