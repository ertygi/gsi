// UI preview server: serves src/ in a normal browser tab with a fake `browser` API,
// so the dashboard and popup can be designed without loading the extension.
const http = require("http");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..", "src");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
const port = Number(process.env.PORT) || 8766;

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/") p = "/dashboard.html";
  const file = p === "/__mock.js" ? path.join(__dirname, "mock.js") : path.join(root, path.normalize(p));
  if (p !== "/__mock.js" && !file.startsWith(root)) return res.writeHead(403).end();
  fs.readFile(file, (err, buf) => {
    if (err) return res.writeHead(404).end("Not found");
    const ext = path.extname(file);
    if (ext === ".html") buf = buf.toString().replace('<script src="lib.js">', '<script src="/__mock.js"></script><script src="lib.js">');
    res.writeHead(200, { "Content-Type": types[ext] ?? "application/octet-stream", "Cache-Control": "no-store" }).end(buf);
  });
}).listen(port, "127.0.0.1", () => console.log(`GSI preview on http://127.0.0.1:${port}`));
