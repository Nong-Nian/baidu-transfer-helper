// Optional live-browser smoke test for the unpacked Chromium extension.
// It loads dist/chromium into headless Edge, opens the public Baidu Netdisk home page,
// checks the real content script/launcher, opens the panel, and exercises one read-only
// directory lookup through the MV3 background bridge. It never logs in or transfers files.
// Requires network access to pan.baidu.com; run with: npm run test:extension-ui
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const edge = process.env.EDGE_PATH || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
if (!existsSync(edge)) {
  console.log(`SKIP extension browser smoke: Edge not found at ${edge}. Set EDGE_PATH to a Chromium-based browser.`);
  process.exit(0);
}
const extensionDir = path.join(root, "dist", "chromium");
await access(path.join(extensionDir, "manifest.json"));
const artifacts = path.join(root, "test-results", "extension");
const profile = path.join(tmpdir(), `nbs-extension-smoke-${process.pid}-${Date.now()}`);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const port = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => { const value = server.address().port; server.close(() => resolve(value)); });
});

const browserProcess = spawn(edge, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--disable-background-networking", "--disable-component-update",
  "--disable-component-extensions-with-background-pages",
  `--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`,
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank"
], { stdio: "ignore" });

let ws;
let workerWs;
try {
  let targets = [];
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await delay(150);
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch (_) { continue; }
    if (targets.some((item) => item.type === "page") && targets.some((item) => item.type === "service_worker" && item.url.endsWith("/background.js"))) break;
  }
  const serviceWorker = targets.find((item) => item.type === "service_worker" && item.url.endsWith("/background.js"));
  if (!serviceWorker) throw new Error(`unpacked extension service worker did not register. Targets: ${targets.map((item) => `${item.type}:${item.url}`).join(", ")}`);
  workerWs = new WebSocket(serviceWorker.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { workerWs.onopen = resolve; workerWs.onerror = reject; });
  let workerSequence = 0;
  const workerPending = new Map();
  workerWs.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const job = workerPending.get(message.id);
    if (!job) return;
    workerPending.delete(message.id);
    if (message.error || message.result?.exceptionDetails) job.reject(new Error(JSON.stringify(message.error || message.result.exceptionDetails)));
    else job.resolve(message.result);
  };
  const workerCall = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++workerSequence;
    workerPending.set(id, { resolve, reject });
    workerWs.send(JSON.stringify({ id, method, params }));
  });
  await workerCall("Runtime.enable");
  const workerEval = async (expression) => {
    const result = await workerCall("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    return result.result.value;
  };
  let installedRules = [];
  for (let attempt = 0; attempt < 60 && installedRules.length !== 3; attempt += 1) {
    await delay(150);
    try {
      if (!(await workerEval("Boolean(globalThis.chrome && chrome.declarativeNetRequest && chrome.declarativeNetRequest.getDynamicRules)"))) continue;
      installedRules = JSON.parse(await workerEval("chrome.declarativeNetRequest.getDynamicRules().then((rules) => JSON.stringify(rules))"));
    } catch (_) { /* service worker 的扩展 API 才刚初始化，继续轮询 */ }
  }
  if (installedRules.length !== 3) throw new Error(`DNR rules not installed: ${JSON.stringify(installedRules)}`);
  const headerValue = (rule, header) => rule.action.requestHeaders.find((item) => item.header === header)?.value;
  if (headerValue(installedRules[0], "Origin") !== "https://pan.baidu.com"
    || headerValue(installedRules[1], "Origin") !== "https://pan.quark.cn"
    || headerValue(installedRules[2], "Origin") !== "https://drive.uc.cn") {
    throw new Error(`DNR header rules unexpected: ${JSON.stringify(installedRules)}`);
  }
  const page = targets.find((item) => item.type === "page");
  if (!page) throw new Error("Edge page target did not become ready");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const job = pending.get(message.id);
    if (!job) return;
    pending.delete(message.id);
    if (message.error) job.reject(new Error(message.error.message)); else job.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const reply = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  };
  const screenshot = async (name) => {
    const shot = await send("Page.captureScreenshot", { format: "png" });
    await mkdir(artifacts, { recursive: true });
    await writeFile(path.join(artifacts, name), Buffer.from(shot.data, "base64"));
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: "https://pan.baidu.com/" });
  let mounted = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await delay(250);
    mounted = await evaluate(`Boolean(document.getElementById('pan-batch-save-root') && document.getElementById('pan-batch-save-root').shadowRoot && document.getElementById('pan-batch-save-root').shadowRoot.querySelector('.launcher'))`);
    if (mounted) break;
  }
  if (!mounted) throw new Error("extension content script did not mount the launcher on https://pan.baidu.com/ (site unreachable or content script failed)");
  const initial = JSON.parse(await evaluate(`(() => {
    const host = document.getElementById('pan-batch-save-root');
    const shadow = host.shadowRoot;
    return JSON.stringify({ theme: host.dataset.theme, mode: host.dataset.themeMode, launcher: shadow.querySelector('.launcher').textContent.trim(), fallback: [...document.querySelectorAll('div')].filter((node) => node.textContent.startsWith('网盘链接批存助手启动失败')).length });
  })()`));
  if (!["light", "dark"].includes(initial.theme) || initial.mode !== "auto" || !initial.launcher.includes("网盘批存") || initial.fallback !== 0) {
    throw new Error(`extension launcher state unexpected: ${JSON.stringify(initial)}`);
  }
  await evaluate(`document.getElementById('pan-batch-save-root').shadowRoot.querySelector('.launcher').click()`);
  await delay(400);
  const panel = JSON.parse(await evaluate(`(() => {
    const host = document.getElementById('pan-batch-save-root');
    const shadow = host.shadowRoot;
    const input = shadow.querySelector('#pan-batch-input');
    const panel = shadow.querySelector('.panel');
    return JSON.stringify({ hasPanel: Boolean(panel), inputPlaceholder: input && input.placeholder, title: shadow.querySelector('.title')?.textContent || shadow.querySelector('.brand-title')?.textContent || '', panelOpen: host.dataset.open || shadow.querySelector('.panel').getAttribute('class') });
  })()`));
  if (!panel.hasPanel || !panel.inputPlaceholder.includes("粘贴")) throw new Error(`extension panel did not open correctly: ${JSON.stringify(panel)}`);
  await screenshot("extension-panel.png");

  // Exercise the actual content-script -> MV3 background -> DNR -> pan.baidu.com path.
  // We are logged out, so any API/login message is fine; a bridge/TLS/DNR failure is not.
  await evaluate(`(() => {
    const shadow = document.getElementById('pan-batch-save-root').shadowRoot;
    const input = shadow.querySelector('#pan-batch-dest');
    input.value = '/';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  })()`);
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  let completion = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await delay(250);
    completion = JSON.parse(await evaluate(`(() => {
      const shadow = document.getElementById('pan-batch-save-root').shadowRoot;
      const menu = shadow.querySelector('.dest-menu');
      return JSON.stringify({ hidden: !menu || menu.hidden || getComputedStyle(menu).display === 'none', text: menu ? menu.textContent.replace(/\\s+/g, ' ').trim().slice(0, 260) : '', status: shadow.querySelector('.dest-menu-status')?.textContent?.trim() || '' });
    })()`));
    if (!completion.hidden && completion.text && !completion.text.includes("正在读取")) break;
  }
  if (!completion || completion.hidden || !completion.text || completion.text.includes("正在读取")) throw new Error(`background directory lookup did not return a visible result: ${JSON.stringify(completion)}`);
  console.log("Extension browser smoke PASS");
  console.log("service worker:", serviceWorker.url);
  console.log("installed DNR rules:", installedRules.map((rule) => `${rule.id}:${rule.condition.urlFilter}`).join(", "));
  console.log("launcher:", initial);
  console.log("panel:", panel);
  console.log("background lookup UI:", completion);
  console.log(`screenshot: ${path.relative(root, path.join(artifacts, "extension-panel.png"))}`);
} finally {
  try { ws?.close(); } catch (_) {}
  try { workerWs?.close(); } catch (_) {}
  try { browserProcess.kill(); } catch (_) {}
  await delay(600);
  try { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) {}
}
