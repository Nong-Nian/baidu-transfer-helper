/* 网盘链接批存助手 1.1.0 · MIT License */
"use strict";

// The extension's background context only brokers network/cookie requests and opens the
// panel. Transfer state and UI live in the content script, so an idle MV3 service worker
// cannot interrupt a rate-limit backoff or lose a running batch.

const hasBrowserNamespace = typeof globalThis.browser !== "undefined";
const ext = globalThis.browser || globalThis.chrome;
const pendingHttp = new Map();
const ALLOWED_ORIGINS = new Set([
  "https://pan.baidu.com",
  "https://drive-pc.quark.cn",
  "https://pc-api.uc.cn"
]);
const ALLOWED_METHODS = new Set(["GET", "POST"]);
const FORBIDDEN_HEADER = /^(?:authorization|proxy-authorization|cookie|origin|referer|host|content-length|connection|keep-alive|transfer-encoding|upgrade|sec-.*|user-agent|accept-encoding)$/i;

function call(api, method, ...args) {
  if (hasBrowserNamespace) return Promise.resolve(api[method](...args));
  return new Promise((resolve, reject) => {
    try {
      api[method](...args, (result) => {
        const error = globalThis.chrome.runtime.lastError;
        error ? reject(new Error(error.message)) : resolve(result);
      });
    } catch (error) { reject(error); }
  });
}

async function ensureNetRules() {
  if (!ext.declarativeNetRequest || typeof ext.declarativeNetRequest.updateDynamicRules !== "function") return;
  const rule = (id, domain, origin) => ({
    id,
    priority: 1,
    action: {
      type: "modifyHeaders",
      requestHeaders: [
        { header: "Origin", operation: "set", value: origin },
        { header: "Referer", operation: "set", value: `${origin}/` },
        ...(id === 1 ? [{ header: "Sec-Fetch-Site", operation: "set", value: "same-origin" }] : [])
      ]
    },
    condition: { urlFilter: `||${domain}/`, resourceTypes: ["xmlhttprequest"] }
  });
  const rules = [
    rule(1, "pan.baidu.com", "https://pan.baidu.com"),
    rule(2, "drive-pc.quark.cn", "https://pan.quark.cn"),
    rule(3, "pc-api.uc.cn", "https://drive.uc.cn")
  ];
  try {
    await call(ext.declarativeNetRequest, "updateDynamicRules", { removeRuleIds: [1, 2, 3], addRules: rules });
  } catch (error) {
    console.warn("[网盘链接批存助手] 无法更新请求头规则：", error);
  }
}

function safeHeaders(input) {
  const output = {};
  if (!input || typeof input !== "object") return output;
  for (const [key, value] of Object.entries(input)) {
    if (FORBIDDEN_HEADER.test(key)) continue;
    if (typeof value === "string" || typeof value === "number") output[key] = String(value);
  }
  return output;
}

function validateHttpRequest(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" ? raw.id.slice(0, 100) : "";
  if (!id || pendingHttp.has(id)) return null;
  let url;
  try { url = new URL(String(raw.url)); } catch (_) { return null; }
  if (url.protocol !== "https:" || !ALLOWED_ORIGINS.has(url.origin)) return null;
  const method = String(raw.method || "GET").toUpperCase();
  if (!ALLOWED_METHODS.has(method)) return null;
  if (raw.body !== null && raw.body !== undefined && typeof raw.body !== "string") return null;
  const timeout = Number.isFinite(Number(raw.timeoutMs)) ? Math.min(60000, Math.max(1000, Number(raw.timeoutMs))) : 20000;
  return { id, url: url.href, method, headers: safeHeaders(raw.headers), body: raw.body ?? undefined, timeoutMs: timeout };
}

async function proxyHttp(raw) {
  const request = validateHttpRequest(raw);
  if (!request) return { ok: false, error: "invalid", message: "扩展后台不允许该请求（域名、方法或参数无效）" };
  const controller = new AbortController();
  const entry = { controller, cancelled: false, timedOut: false };
  pendingHttp.set(request.id, entry);
  const timer = setTimeout(() => {
    if (!entry.cancelled) {
      entry.timedOut = true;
      controller.abort();
    }
  }, request.timeoutMs);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      credentials: "include",
      redirect: "follow",
      signal: controller.signal
    });
    const text = await response.text();
    const headers = {};
    response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
    return { ok: true, status: response.status, headers, text, finalUrl: response.url || request.url };
  } catch (error) {
    if (entry.cancelled) return { ok: false, error: "cancelled", message: "请求已取消" };
    if (entry.timedOut) return { ok: false, error: "timeout", message: "请求超时" };
    return { ok: false, error: "network", message: String(error && error.message || error) };
  } finally {
    clearTimeout(timer);
    if (pendingHttp.get(request.id) === entry) pendingHttp.delete(request.id);
  }
}

function cookiePath(details) {
  return details && typeof details.path === "string" && details.path.startsWith("/") ? details.path : "/";
}

async function setBaiduCookie(details) {
  // Only the narrowly scoped share cookie is writable through this bridge.
  if (!details || details.name !== "BDCLND" || !ext.cookies || typeof ext.cookies.set !== "function") return { ok: false };
  try {
    await call(ext.cookies, "set", {
      url: "https://pan.baidu.com/",
      name: "BDCLND",
      value: String(details.value ?? ""),
      path: cookiePath(details),
      domain: ".baidu.com",
      secure: true,
      sameSite: "no_restriction"
    });
    return { ok: true };
  } catch (_) { return { ok: false }; }
}

async function clearBaiduCookie(details) {
  if (!details || details.name !== "BDCLND" || !ext.cookies || typeof ext.cookies.remove !== "function") return { ok: false };
  try {
    await call(ext.cookies, "remove", { url: `https://pan.baidu.com${cookiePath(details)}`, name: "BDCLND" });
    return { ok: true };
  } catch (_) { return { ok: false }; }
}

async function handleMessage(message, sender) {
  if (!sender || sender.id !== ext.runtime.id) return { ok: false, error: "forbidden", message: "拒绝来自未知来源的请求" };
  if (!message || typeof message !== "object") return { ok: false, error: "invalid", message: "未知消息" };
  switch (message.type) {
    case "NBS_HTTP": return proxyHttp(message.request);
    case "NBS_ABORT": {
      const entry = pendingHttp.get(message.id);
      if (entry) {
        entry.cancelled = true;
        entry.controller.abort();
      }
      return { ok: true };
    }
    case "NBS_COOKIE_SET": return setBaiduCookie(message.details);
    case "NBS_COOKIE_CLEAR": return clearBaiduCookie(message.details);
    default: return { ok: false, error: "invalid", message: "未知消息" };
  }
}

ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string" || !message.type.startsWith("NBS_")) return false;
  const promise = handleMessage(message, sender).catch((error) => ({ ok: false, error: "internal", message: String(error && error.message || error) }));
  if (hasBrowserNamespace) return promise;
  promise.then(sendResponse);
  return true;
});

if (ext.action && ext.action.onClicked) {
  ext.action.onClicked.addListener((tab) => {
    if (!tab || tab.id === undefined) return;
    call(ext.tabs, "sendMessage", tab.id, { type: "NBS_TOGGLE_PANEL" }).catch(() => {});
  });
}

ext.runtime.onInstalled?.addListener(() => { ensureNetRules().catch(() => {}); });
ext.runtime.onStartup?.addListener(() => { ensureNetRules().catch(() => {}); });
ensureNetRules().catch(() => {});
