// Headless Edge smoke test: loads the built userscript with a mocked GM transport,
// exercises the real Shadow DOM panel, and saves a screenshot for visual inspection.
// No real network request or real netdisk transfer is made.
import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const edge = process.env.EDGE_PATH || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const artifacts = path.join(root, "test-results", "ui");
if (!existsSync(edge)) {
  console.log(`SKIP UI smoke: Edge not found at ${edge}. Set EDGE_PATH to a Chromium-based browser.`);
  process.exit(0);
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const profile = path.join(tmpdir(), `pan-batch-ui-${process.pid}-${Date.now()}`);
const port = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => { const value = server.address().port; server.close(() => resolve(value)); });
});
const testServer = http.createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end("<!doctype html><meta charset='utf-8'><title>测试网盘页面</title><style>html,body{margin:0;min-height:100%}body{background:#e2e8f0}h1{font:24px sans-serif;padding:24px}</style><h1>测试网盘页面（本地模拟）</h1>");
});
const sitePort = await new Promise((resolve, reject) => {
  testServer.once("error", reject);
  testServer.listen(0, "127.0.0.1", () => resolve(testServer.address().port));
});
const testOrigin = `http://127.0.0.1:${sitePort}`;

const KEY1 = "AbCdEfGhIjKlMnOpQrStUvWx";
const KEY2 = "ZyXwVuTsRqPoNmLkJiHgFeDc";
const sample = `测试分享一 https://pan.baidu.com/s/1${KEY1}?pwd=ab12\n测试分享二 https://pan.baidu.com/s/1${KEY2}?pwd=zz99`;
const mockSource = `(() => {
  window.__uiMock = { requests: [], transfers: [], created: [], allowSecond: false };
  window.GM_cookie = {
    set(details, callback) { setTimeout(() => callback(null), 0); },
    delete(details, callback) { setTimeout(() => callback(null), 0); }
  };
  window.GM_xmlhttpRequest = (details) => {
    let aborted = false, done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      const u = new URL(details.url);
      const pathname = u.pathname;
      const mock = window.__uiMock;
      mock.requests.push((details.method || "GET") + " " + pathname);
      const respond = (body, status = 200, headers = {}) => details.onload({
        status, finalUrl: details.url, responseText: typeof body === "string" ? body : JSON.stringify(body),
        responseHeaders: Object.entries(headers).map(([k,v]) => k + ": " + v).join("\\r\\n")
      });
      if (pathname === "/api/gettemplatevariable") return respond({ errno: 0, result: { bdstoken: "mock-token" } });
      if (pathname === "/share/verify") {
        const key = u.searchParams.get("surl");
        const pwd = new URLSearchParams(details.data || "").get("pwd");
        if ((key === ${JSON.stringify(KEY1)} && pwd === "ab12") || (key === ${JSON.stringify(KEY2)} && pwd === "zz99" && mock.allowSecond)) {
          return respond({ errno: 0, randsk: "abc%2Bxyz%3D" });
        }
        return respond({ errno: -9, errmsg: "提取码错误" });
      }
      if (pathname === "/s/1${KEY1}" || pathname === "/s/1${KEY2}") {
        const html = '<html><head><title>百度网盘-测试分享</title></head><body><script>locals={};locals.mset({"shareid":"1111111111111111111","share_uk":"2222222222222222222","bdstoken":"mock-token","parent_path":"/测试分享","file_list":[{"fs_id":"3333333333333333333","server_filename":"测试文件.txt","isdir":0}]});</' + 'script></body></html>';
        return respond(html, 200, { "content-type": "text/html" });
      }
      if (pathname === "/api/list") {
        const dir = u.searchParams.get("dir");
        if (u.searchParams.get("num") === "100") {
          if (dir === "/") return respond({ errno: 0, list: [
            { fs_id: "d1", server_filename: "工作归档", isdir: 1 },
            { fs_id: "d2", server_filename: "网盘链接批存", isdir: 1 },
            { fs_id: "d3", server_filename: "项目资料", isdir: 1 },
            { fs_id: "f1", server_filename: "说明.txt", isdir: 0 }
          ] });
          if (dir === "/网盘链接批存") return respond({ errno: 0, list: [
            { fs_id: "d4", server_filename: "2026 活动", isdir: 1 },
            { fs_id: "d5", server_filename: "临时资料", isdir: 1 },
            { fs_id: "f2", server_filename: "索引.txt", isdir: 0 }
          ] });
          return respond({ errno: -9, errmsg: "目录不存在" });
        }
        return respond({ errno: -9, errmsg: "目录不存在" });
      }
      if (pathname === "/api/create") { mock.created.push(new URLSearchParams(details.data || "").get("path")); return respond({ errno: 0 }); }
      if (pathname === "/share/transfer") {
        const form = new URLSearchParams(details.data || "");
        mock.transfers.push({ ids: JSON.parse(form.get("fsidlist")), path: form.get("path") });
        return respond({ errno: 0, info: [] });
      }
      return respond({ errno: -1, errmsg: "unexpected mock request: " + pathname }, 500);
    }, 25);
    return { abort() { if (done) return; aborted = true; done = true; clearTimeout(timer); setTimeout(() => details.onabort && details.onabort(), 0); } };
  };
})();`;

const edgeProcess = spawn(edge, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
  "--disable-background-networking", "--disable-component-update", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank"
], { stdio: "ignore" });

let ws;
try {
  let page;
  for (let attempt = 0; attempt < 80 && !page; attempt += 1) {
    await delay(150);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      page = list.find((item) => item.type === "page");
    } catch (_) { /* Edge 仍在启动 */ }
  }
  if (!page) throw new Error("Headless Edge DevTools endpoint did not become ready");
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
  await send("Page.addScriptToEvaluateOnNewDocument", { source: mockSource });
  try {
    await send("Browser.grantPermissions", { origin: testOrigin, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  } catch (_) { /* 个别 Edge 版本不支持该权限名，后面的剪贴板断言会给出明确结果 */ }
  await send("Page.navigate", { url: `${testOrigin}/` });
  await delay(500);
  const userscript = await readFile(path.join(root, "dist", "userscript", "baidu-transfer-helper.user.js"), "utf8");
  await evaluate(userscript);
  const panel = `document.getElementById('pan-batch-save-root').shadowRoot`;
  await evaluate(`(() => { ${panel}.querySelector('.launcher').click(); })()`);
  await delay(250);
  const themeState = async () => JSON.parse(await evaluate(`(() => { const r = ${panel}; const h = document.getElementById('pan-batch-save-root'); return JSON.stringify({
    theme: h.dataset.theme, mode: h.dataset.themeMode, label: r.querySelector('.theme-label').textContent,
    title: r.querySelector('.theme-btn').title, panelBg: getComputedStyle(r.querySelector('.panel')).backgroundColor
  }); })()`));
  const clickTheme = async () => { await evaluate(`(() => { ${panel}.querySelector('.theme-btn').click(); })()`); await delay(80); };
  const initialTheme = await themeState();
  if (initialTheme.theme !== "light" || initialTheme.mode !== "auto" || initialTheme.label !== "自动" || initialTheme.panelBg !== "rgb(255, 255, 255)") {
    throw new Error(`初始主题不符：${JSON.stringify(initialTheme)}`);
  }
  await screenshot("ui-empty.png");

  // A composed paste from inside the Shadow DOM must not reach listeners on the host page.
  const pasteGuard = JSON.parse(await evaluate(`(() => {
    window.__pasteLeaks = { windowCapture: 0, documentCapture: 0, documentBubble: 0 };
    window.addEventListener('paste', () => { window.__pasteLeaks.windowCapture += 1; }, true);
    document.addEventListener('paste', () => { window.__pasteLeaks.documentCapture += 1; }, true);
    document.addEventListener('paste', () => { window.__pasteLeaks.documentBubble += 1; }, false);
    const t = ${panel}.querySelector('#pan-batch-input');
    const event = new Event('paste', { bubbles: true, cancelable: true, composed: true });
    const dispatched = t.dispatchEvent(event);
    return JSON.stringify({ dispatched, defaultPrevented: event.defaultPrevented, leaks: window.__pasteLeaks });
  })()`));
  if (!pasteGuard.dispatched || pasteGuard.defaultPrevented || Object.values(pasteGuard.leaks).some((count) => count !== 0)) {
    throw new Error(`粘贴事件仍泄漏到宿主或默认粘贴被阻止：${JSON.stringify(pasteGuard)}`);
  }

  // Put sample text on the real Chromium clipboard, focus the textarea, then press Ctrl+V.
  await send("Page.bringToFront");
  const clipboardText = await evaluate(`(async () => { try { await navigator.clipboard.writeText(${JSON.stringify(sample)}); return await navigator.clipboard.readText(); } catch (error) { return 'ERR:' + error.name + ':' + error.message; } })()`);
  if (clipboardText.replace(/\r\n/g, "\n").replace(/\r/g, "\n") !== sample) throw new Error(`测试剪贴板不可用：${clipboardText}`);
  await evaluate(`(() => { ${panel}.querySelector('#pan-batch-input').focus(); })()`);
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17, modifiers: 2 });
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "v", code: "KeyV", windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 86, modifiers: 2, commands: ["paste"] });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "v", code: "KeyV", windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 86, modifiers: 2 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17, modifiers: 0 });
  await delay(550);
  const snapshot = async () => JSON.parse(await evaluate(`(() => { const r = ${panel}; return JSON.stringify({
    value: r.querySelector('#pan-batch-input').value,
    charCount: r.querySelector('.char-count').textContent,
    leaks: window.__pasteLeaks,
    preview: r.querySelector('.preview').textContent,
    unsupportedHidden: r.querySelector('.unsupported').hidden,
    startDisabled: r.querySelector('.primary').disabled,
    retryHidden: r.querySelector('.warn').hidden,
    stopHidden: r.querySelector('.danger').hidden,
    summary: r.querySelector('.summary').textContent,
    tasks: [...r.querySelectorAll('.task')].map((row) => ({ state: row.querySelector('.task-state').textContent, message: row.querySelector('.task-msg').textContent })),
    mock: window.__uiMock
  }); })()`));
  const firstPreview = await snapshot();
  if (firstPreview.value !== sample || firstPreview.charCount !== `${sample.length} 字` || Object.values(firstPreview.leaks).some((count) => count !== 0)) {
    throw new Error(`Ctrl+V 未把文本送入输入框，或粘贴事件泄漏：${JSON.stringify(firstPreview)}`);
  }
  if (firstPreview.preview !== "识别到 2 个分享链接：百度网盘 2；其中 2 个已带提取码" || firstPreview.startDisabled) {
    throw new Error(`预览状态不符：${JSON.stringify(firstPreview)}`);
  }
  await screenshot("ui-ready.png");

  // Tab completion: real key events against mocked personal-drive directory listing.
  const setDestination = async (value) => {
    await evaluate(`(() => {
      const input = ${panel}.querySelector('#pan-batch-dest');
      input.value = ${JSON.stringify(value)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    })()`);
    await delay(60);
  };
  const pressKey = async (key, code, virtualKeyCode, modifiers = 0) => {
    const params = { key, code, windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode, modifiers };
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...params });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
  };
  const completionState = async () => JSON.parse(await evaluate(`(() => {
    const r = ${panel};
    const input = r.querySelector('#pan-batch-dest');
    const menu = r.querySelector('.dest-menu');
    const options = [...menu.querySelectorAll('.dest-option')];
    return JSON.stringify({
      value: input.value, expanded: input.getAttribute('aria-expanded'), hidden: menu.hidden,
      options: options.map((option) => option.querySelector('.dest-option-name').textContent),
      active: options.findIndex((option) => option.classList.contains('active')),
      activeId: input.getAttribute('aria-activedescendant'),
      head: menu.querySelector('.dest-menu-head') ? menu.querySelector('.dest-menu-head').textContent : '',
      foot: menu.querySelector('.dest-menu-foot') ? menu.querySelector('.dest-menu-foot').textContent : '',
      status: menu.querySelector('.dest-menu-status') ? menu.querySelector('.dest-menu-status').textContent : '',
      hint: r.querySelector('.dest-hint').lastElementChild.textContent
    });
  })()`));
  await setDestination("/网");
  await pressKey("Tab", "Tab", 9);
  await delay(650);
  const completionRoot = await completionState();
  if (completionRoot.value !== "/网盘链接批存/" || completionRoot.hidden || completionRoot.expanded !== "true"
    || completionRoot.options.length !== 1 || completionRoot.options[0] !== "网盘链接批存"
    || completionRoot.active !== 0 || completionRoot.activeId !== "pan-batch-dest-option-0"
    || !completionRoot.head.includes("百度网盘") || completionRoot.hint !== "补全") {
    throw new Error(`Tab 前缀补全异常：${JSON.stringify(completionRoot)}`);
  }
  await pressKey("Tab", "Tab", 9);
  await delay(650);
  const completionChildren = await completionState();
  if (completionChildren.value !== `/网盘链接批存/${completionChildren.options[0]}/`
    || completionChildren.options.length !== 2 || !completionChildren.options.includes("2026 活动")
    || !completionChildren.options.includes("临时资料") || completionChildren.options.some((name) => name.includes(".txt"))
    || completionChildren.active !== 0 || !completionChildren.head.includes("/网盘链接批存")) {
    throw new Error(`Tab 下一级目录补全异常：${JSON.stringify(completionChildren)}`);
  }
  await screenshot("ui-autocomplete.png");
  await evaluate("document.body.style.backgroundColor = '#0f172a'");
  await delay(350);
  if ((await themeState()).theme !== "dark") throw new Error("目录补全菜单打开时自动深色主题未生效");
  await screenshot("ui-autocomplete-dark.png");
  await evaluate("document.body.style.backgroundColor = '#e2e8f0'");
  await delay(350);
  await pressKey("Tab", "Tab", 9);
  await delay(160);
  const completionNext = await completionState();
  if (completionNext.active !== 1 || completionNext.value !== `/网盘链接批存/${completionNext.options[1]}/`) {
    throw new Error(`Tab 切换下一个候选异常：${JSON.stringify(completionNext)}`);
  }
  await pressKey("Tab", "Tab", 9);
  await delay(160);
  const completionWrapped = await completionState();
  if (completionWrapped.active !== 0 || completionWrapped.value !== completionChildren.value) {
    throw new Error(`Tab 候选循环异常：${JSON.stringify(completionWrapped)}`);
  }
  await pressKey("Tab", "Tab", 9, 8);
  await delay(160);
  const completionReverse = await completionState();
  if (completionReverse.active !== 1 || completionReverse.value !== completionNext.value) {
    throw new Error(`Shift+Tab 反向切换异常：${JSON.stringify(completionReverse)}`);
  }
  await pressKey("Enter", "Enter", 13);
  await delay(160);
  const completionAccepted = await completionState();
  if (!completionAccepted.hidden || completionAccepted.expanded !== "false" || completionAccepted.value !== completionNext.value) {
    throw new Error(`Enter 确认目录补全异常：${JSON.stringify(completionAccepted)}`);
  }
  await pressKey("Tab", "Tab", 9);
  await delay(650);
  const completionLeaf = await completionState();
  if (completionLeaf.value !== completionNext.value || completionLeaf.hidden
    || !completionLeaf.status.includes("没有子目录")) {
    throw new Error(`补全到空目录时的状态异常：${JSON.stringify(completionLeaf)}`);
  }
  await setDestination("/网盘链接批存/不存在的子目录");
  await pressKey("Tab", "Tab", 9);
  await delay(650);
  const completionMissing = await completionState();
  if (completionMissing.hidden || !completionMissing.status.includes("没有找到")
    || completionMissing.value !== "/网盘链接批存/不存在的子目录") {
    throw new Error(`不存在路径的补全提示异常：${JSON.stringify(completionMissing)}`);
  }
  await setDestination("/网盘链接批存");

  await evaluate("document.body.style.backgroundColor = '#0f172a'");
  await delay(300);
  const autoDark = await themeState();
  if (autoDark.theme !== "dark" || autoDark.mode !== "auto" || autoDark.label !== "自动" || autoDark.panelBg !== "rgb(17, 24, 39)") {
    throw new Error(`自动深色主题不符：${JSON.stringify(autoDark)}`);
  }
  await screenshot("ui-ready-dark.png");
  await evaluate("document.body.style.backgroundColor = '#e2e8f0'");
  await delay(300);
  if ((await themeState()).theme !== "light") throw new Error("页面切回浅色后，自动主题未恢复");
  await clickTheme();
  await evaluate("document.body.style.backgroundColor = '#0f172a'");
  await delay(300);
  const manualLight = await themeState();
  if (manualLight.theme !== "light" || manualLight.mode !== "light" || manualLight.label !== "浅色") {
    throw new Error(`手动浅色未覆盖页面深色：${JSON.stringify(manualLight)}`);
  }
  await clickTheme();
  const manualDark = await themeState();
  if (manualDark.theme !== "dark" || manualDark.mode !== "dark" || manualDark.label !== "深色") {
    throw new Error(`手动深色不符：${JSON.stringify(manualDark)}`);
  }
  await clickTheme();
  const backToAuto = await themeState();
  if (backToAuto.theme !== "dark" || backToAuto.mode !== "auto" || backToAuto.label !== "自动") {
    throw new Error(`切回自动主题不符：${JSON.stringify(backToAuto)}`);
  }
  await evaluate("document.body.style.backgroundColor = '#e2e8f0'");
  await delay(300);
  if ((await themeState()).theme !== "light") throw new Error("自动主题未跟随页面恢复浅色");
  await evaluate(`(() => { ${panel}.querySelector('.primary').click(); })()`);
  const finished = await evaluate(`(async () => { const r = ${panel}; const start = Date.now(); while (Date.now() - start < 15000) { const rows = [...r.querySelectorAll('.task')]; if (rows.length === 2 && rows.every((row) => row.matches('.success, .error, .cancelled'))) return true; await new Promise((resolve) => setTimeout(resolve, 100)); } return false; })()`);
  if (!finished) throw new Error("UI 批次未在超时前完成");
  const firstResult = await snapshot();
  if (firstResult.tasks.length !== 2 || !firstResult.tasks[0].state.includes("成功") || !firstResult.tasks[1].state.includes("失败")) {
    throw new Error(`批次结果不符：${JSON.stringify(firstResult)}`);
  }
  if (firstResult.retryHidden || !firstResult.stopHidden || firstResult.mock.transfers.length !== 1) {
    throw new Error(`重试按钮或传输次数异常：${JSON.stringify(firstResult)}`);
  }
  if (firstResult.mock.created[0] !== "/网盘链接批存" || firstResult.mock.transfers[0].path !== "/网盘链接批存") {
    throw new Error(`保存目录参数异常：${JSON.stringify(firstResult.mock)}`);
  }
  await screenshot("ui-result.png");

  // Make the second share acceptable, then verify the retry button really resubmits only that failed link.
  await evaluate("window.__uiMock.allowSecond = true");
  await evaluate(`(() => { ${panel}.querySelector('.warn').click(); })()`);
  const retried = await evaluate(`(async () => { const r = ${panel}; const start = Date.now(); while (Date.now() - start < 15000) { const rows = [...r.querySelectorAll('.task')]; if (rows.length === 1 && rows[0].classList.contains('success')) return true; await new Promise((resolve) => setTimeout(resolve, 100)); } return false; })()`);
  if (!retried) throw new Error("重试失败项没有成功");
  const finalResult = await snapshot();
  if (finalResult.mock.transfers.length !== 2 || finalResult.tasks[0].state !== "成功") {
    throw new Error(`重试结果异常：${JSON.stringify(finalResult)}`);
  }
  console.log("UI smoke PASS");
  console.log("ready:", firstPreview.preview);
  console.log("first run:", firstResult.summary, "|", firstResult.tasks.map((task) => `${task.state}: ${task.message}`).join(" | "));
  console.log("retry:", finalResult.summary, "|", finalResult.tasks.map((task) => `${task.state}: ${task.message}`).join(" | "));
  console.log("theme:", JSON.stringify({ initial: initialTheme, autoDark, manualLight, manualDark, backToAuto }));
  console.log("paste guard:", JSON.stringify(pasteGuard), "| Ctrl+V input chars:", firstPreview.value.length);
  console.log(`screenshots: ${path.relative(root, artifacts)}\\ui-empty.png, ui-ready.png, ui-ready-dark.png, ui-result.png`);
} finally {
  try { if (ws && ws.readyState === 1) { ws.send(JSON.stringify({ id: 999999, method: "Browser.close" })); } } catch (_) { /* ignore */ }
  await delay(500);
  try { edgeProcess.kill(); } catch (_) { /* ignore */ }
  await delay(400);
  try { testServer.closeAllConnections?.(); await new Promise((resolve) => testServer.close(resolve)); } catch (_) { /* ignore */ }
  try { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) { /* 临时目录可留给系统清理 */ }
}
