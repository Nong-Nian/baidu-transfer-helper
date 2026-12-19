import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = await readFile(path.join(root, "src", "background.js"), "utf8");
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function event() {
  const listeners = [];
  return {
    addListener(listener) { listeners.push(listener); },
    listeners
  };
}

function makeChromeContext(fetchImpl) {
  const calls = { rules: [], cookiesSet: [], cookiesRemove: [], tabMessages: [] };
  const runtime = { id: "nbs-test-extension", lastError: undefined, onMessage: event(), onInstalled: event(), onStartup: event() };
  const ext = {
    runtime,
    action: { onClicked: event() },
    tabs: { sendMessage(tabId, message, callback) { calls.tabMessages.push({ tabId, message }); callback?.({ ok: true }); } },
    cookies: {
      set(details, callback) { calls.cookiesSet.push(details); callback?.({ ...details }); },
      remove(details, callback) { calls.cookiesRemove.push(details); callback?.({ url: details.url }); }
    },
    declarativeNetRequest: {
      updateDynamicRules(options, callback) { calls.rules.push(options); callback?.(); }
    }
  };
  const context = { globalThis: null, browser: undefined, chrome: ext, fetch: fetchImpl, URL, AbortController, Headers, setTimeout, clearTimeout, console };
  context.globalThis = context;
  vm.runInNewContext(source, context, { filename: "background.js" });
  const dispatch = (message, sender = { id: ext.runtime.id }) => new Promise((resolve, reject) => {
    let settled = false;
    const listener = runtime.onMessage.listeners[0];
    const timer = setTimeout(() => { if (!settled) reject(new Error("background listener did not respond")); }, 1500);
    try {
      const returned = listener(message, sender, (response) => { settled = true; clearTimeout(timer); resolve(JSON.parse(JSON.stringify(response))); });
      if (returned === false) {
        settled = true;
        clearTimeout(timer);
        resolve({ notHandled: true });
      }
    } catch (error) { clearTimeout(timer); reject(error); }
  });
  return { ext, calls, dispatch };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS  ${name}`);
}

let fetchImpl = async () => { throw new Error("unexpected fetch"); };
const { ext, calls, dispatch } = makeChromeContext((url, options) => fetchImpl(url, options));

await test("扩展后台安装三类网盘的请求头规则", async () => {
  await tick(5);
  assert.equal(calls.rules.length, 1);
  const option = calls.rules[0];
  assert.deepEqual([...option.removeRuleIds], [1, 2, 3]);
  const rules = Array.from(option.addRules);
  assert.deepEqual(rules.map((rule) => rule.id), [1, 2, 3]);
  const originOf = (rule, header) => rule.action.requestHeaders.find((item) => item.header === header)?.value;
  assert.equal(originOf(rules[0], "Origin"), "https://pan.baidu.com");
  assert.equal(originOf(rules[0], "Referer"), "https://pan.baidu.com/");
  assert.equal(originOf(rules[0], "Sec-Fetch-Site"), "same-origin");
  assert.equal(originOf(rules[1], "Origin"), "https://pan.quark.cn");
  assert.equal(originOf(rules[2], "Origin"), "https://drive.uc.cn");
  assert.ok(rules.every((rule) => rule.action.type === "modifyHeaders"));
  assert.ok(rules.every((rule) => rule.condition.resourceTypes.includes("xmlhttprequest")));
});

await test("允许的请求经后台转发，并剥离浏览器禁止的请求头", async () => {
  let seen;
  fetchImpl = async (url, options) => {
    seen = { url, options };
    return {
      status: 200, ok: true, url,
      headers: new Headers({ "content-type": "application/json; charset=utf-8", "x-test": "ok" }),
      text: async () => JSON.stringify({ errno: 0, value: 1 })
    };
  };
  const response = await dispatch({ type: "NBS_HTTP", request: {
    id: "req-ok", url: "https://pan.baidu.com/api/list?dir=%2F", method: "POST",
    headers: { "X-Requested-With": "XMLHttpRequest", "Content-Type": "application/x-www-form-urlencoded", Origin: "https://evil.example", Referer: "https://evil.example/", Cookie: "leak=1", "User-Agent": "fake", "Sec-Fetch-Site": "cross-site" },
    body: "pwd=abcd", timeoutMs: 20000
  } });
  assert.equal(response.ok, true);
  assert.equal(response.status, 200);
  assert.equal(response.headers["content-type"], "application/json; charset=utf-8");
  assert.equal(JSON.parse(response.text).value, 1);
  assert.equal(response.finalUrl, "https://pan.baidu.com/api/list?dir=%2F");
  assert.equal(seen.options.method, "POST");
  assert.equal(seen.options.credentials, "include");
  assert.equal(seen.options.body, "pwd=abcd");
  assert.equal(seen.options.headers["X-Requested-With"], "XMLHttpRequest");
  assert.equal(seen.options.headers["Content-Type"], "application/x-www-form-urlencoded");
  for (const forbidden of ["Origin", "Referer", "Cookie", "User-Agent", "Sec-Fetch-Site"]) {
    assert.equal(Object.keys(seen.options.headers).some((key) => key.toLowerCase() === forbidden.toLowerCase()), false, `${forbidden} 不应由内容脚本注入`);
  }
  assert.ok(seen.options.signal instanceof AbortSignal);
});

await test("HTTP 错误状态原样返回给内容脚本统一转成友好错误", async () => {
  fetchImpl = async (url) => ({ status: 503, url, headers: new Headers({ "retry-after": "1" }), text: async () => "busy" });
  const response = await dispatch({ type: "NBS_HTTP", request: { id: "req-503", url: "https://drive-pc.quark.cn/1/clouddrive/share", method: "GET" } });
  assert.equal(response.ok, true);
  assert.equal(response.status, 503);
  assert.equal(response.headers["retry-after"], "1");
  assert.equal(response.text, "busy");
});

await test("拒绝越权来源、非法协议、方法、body 与未知调用者", async () => {
  let count = 0;
  fetchImpl = async () => { count += 1; return { status: 200, url: "", headers: new Headers(), text: async () => "" }; };
  for (const request of [
    { id: "bad-host", url: "https://evil.example/api", method: "GET" },
    { id: "bad-http", url: "http://pan.baidu.com/api", method: "GET" },
    { id: "bad-method", url: "https://pan.baidu.com/api", method: "DELETE" },
    { id: "bad-body", url: "https://pan.baidu.com/api", method: "POST", body: { pwd: "x" } },
    { id: "", url: "https://pan.baidu.com/api", method: "GET" }
  ]) {
    const response = await dispatch({ type: "NBS_HTTP", request });
    assert.equal(response.ok, false);
    assert.equal(response.error, "invalid");
  }
  assert.equal((await dispatch({ type: "NBS_HTTP", request: { id: "wrong-sender", url: "https://pan.baidu.com/api" } }, { id: "page-script" }) ).error, "forbidden");
  assert.equal(count, 0);
});

await test("网络异常带回可重试类型；停止任务会中止对应请求", async () => {
  fetchImpl = async () => { throw new TypeError("offline"); };
  const offline = await dispatch({ type: "NBS_HTTP", request: { id: "req-offline", url: "https://pan.baidu.com/api/list", method: "GET" } });
  assert.deepEqual({ ok: offline.ok, error: offline.error }, { ok: false, error: "network" });

  let aborted = false;
  fetchImpl = (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }, { once: true });
  });
  const pending = dispatch({ type: "NBS_HTTP", request: { id: "req-abort", url: "https://pan.baidu.com/share/list", method: "GET" } });
  await tick(10);
  assert.deepEqual(await dispatch({ type: "NBS_ABORT", id: "req-abort" }), { ok: true });
  const cancelled = await pending;
  assert.equal(aborted, true);
  assert.deepEqual({ ok: cancelled.ok, error: cancelled.error }, { ok: false, error: "cancelled" });
  assert.deepEqual(await dispatch({ type: "NBS_ABORT", id: "missing" }), { ok: true });
});

await test("只允许写入 / 清除百度分享 Cookie，默认目录与域正确", async () => {
  const set = await dispatch({ type: "NBS_COOKIE_SET", details: { name: "BDCLND", value: "randsk-value", path: "/", domain: ".baidu.com" } });
  assert.deepEqual(set, { ok: true });
  assert.equal(calls.cookiesSet.length, 1);
  const details = calls.cookiesSet[0];
  assert.equal(details.url, "https://pan.baidu.com/");
  assert.equal(details.name, "BDCLND");
  assert.equal(details.value, "randsk-value");
  assert.equal(details.domain, ".baidu.com");
  assert.equal(details.path, "/");
  assert.equal(details.secure, true);

  assert.deepEqual(await dispatch({ type: "NBS_COOKIE_SET", details: { name: "BDUSS", value: "must-not-write" } }), { ok: false });
  assert.deepEqual(await dispatch({ type: "NBS_COOKIE_CLEAR", details: { name: "BDCLND", path: "/" } }), { ok: true });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.cookiesRemove)), [{ url: "https://pan.baidu.com/", name: "BDCLND" }]);
  assert.deepEqual(await dispatch({ type: "NBS_COOKIE_CLEAR", details: { name: "BDUSS" } }), { ok: false });
  assert.equal(calls.cookiesSet.length, 1);
  assert.equal(calls.cookiesRemove.length, 1);
});

await test("工具栏图标点击会通知当前标签页切换面板", async () => {
  ext.action.onClicked.listeners[0]({ id: 77 });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.tabMessages)), [{ tabId: 77, message: { type: "NBS_TOGGLE_PANEL" } }]);
});

await test("Firefox Promise 风格 API 也能完成请求与中止", async () => {
  let seenUrl = "";
  const browser = {
    runtime: { id: "nbs-firefox", onMessage: event(), onInstalled: event(), onStartup: event() },
    action: { onClicked: event() },
    tabs: { sendMessage: async () => ({ ok: true }) },
    cookies: { set: async () => ({}), remove: async () => ({}) },
    declarativeNetRequest: { updateDynamicRules: async () => {} }
  };
  const context = { globalThis: null, browser, chrome: undefined, fetch: async (url) => ({ status: 200, url, headers: new Headers(), text: async () => "{}" }), URL, AbortController, Headers, setTimeout, clearTimeout, console };
  context.globalThis = context;
  vm.runInNewContext(source, context, { filename: "background.js" });
  const listener = browser.runtime.onMessage.listeners[0];
  const response = listener({ type: "NBS_HTTP", request: { id: "ff-1", url: "https://pc-api.uc.cn/1/clouddrive/file", method: "GET" } }, { id: "nbs-firefox" });
  assert.equal(typeof response.then, "function");
  const value = await response;
  assert.equal(value.ok, true);
  assert.equal(value.status, 200);
});

console.log(`\n扩展后台通过：${passed} 项测试`);
