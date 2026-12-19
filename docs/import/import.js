// Shows what a GSI share link contains. Everything stays in the browser:
// the script lives after the "#", which is never sent to the server.
(async () => {
  const m = /^#(1\.[A-Za-z0-9_-]+)$/.exec(location.hash);
  if (!m) {
    document.getElementById("lead").textContent =
      "This link holds no script. Ask the sender to copy it again.";
    return;
  }
  try {
    const bin = atob(m[1].slice(2).replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const reader = new Blob([bytes]).stream()
      .pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 512 * 1024) throw new Error("too large");
      chunks.push(value);
    }
    const data = JSON.parse(await new Blob(chunks).text());
    if (typeof data?.code !== "string") throw new Error("no code");
    const text = (v) => (typeof v === "string" ? v.slice(0, 500) : "");
    const list = (v) => (Array.isArray(v) ? v.filter((p) => typeof p === "string").slice(0, 50) : []);
    const matches = list(data.matches);
    const rows = [
      ["Runs", data.trigger === "auto" && matches.length
        ? "Automatically, every time a matching page opens"
        : "Only when you press Run in the toolbar"],
      ["On", matches.length ? matches.join(", ") : "No pages set"],
    ];
    if (text(data.description)) rows.unshift(["Description", text(data.description)]);
    const meta = document.getElementById("meta");
    for (const [k, v] of rows) {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      meta.append(dt, dd);
    }
    document.getElementById("title").textContent = text(data.name).slice(0, 120) || "Shared script";
    document.getElementById("code").textContent = data.code;
    document.getElementById("preview").hidden = false;
  } catch {
    document.getElementById("lead").textContent =
      "This link is damaged. Ask the sender to copy it again.";
  }
})();
