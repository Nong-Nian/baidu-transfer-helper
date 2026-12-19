// Shared entry point for the userscript build and the browser-extension content script.

// 在捕获阶段最先拦下面板内的剪贴板事件，避免宿主网站把粘贴当成“上传图片/文件”而取消默认粘贴。
// 只阻止事件继续传播，不调用 preventDefault，所以浏览器仍会把剪贴板文本写入输入框。
const PANEL_HOST_ID = "pan-batch-save-root";
function isPanelClipboardEvent(event) {
  try {
    return typeof event.composedPath === "function" && event.composedPath().some((node) => node && node.nodeType === 1 && node.id === PANEL_HOST_ID);
  } catch (_) { return false; }
}
function shieldPanelClipboard(event) {
  if (isPanelClipboardEvent(event)) event.stopImmediatePropagation();
}
try {
  for (const eventName of ["paste", "copy", "cut", "drop"]) {
    window.addEventListener(eventName, shieldPanelClipboard, true);
  }
} catch (_) { /* 极端环境没有 window 事件，面板内仍有影子根兜底 */ }

function getExtensionRuntime() {
  try {
    const api = globalThis.browser || globalThis.chrome;
    if (api && api.runtime && api.runtime.id && typeof api.runtime.sendMessage === "function") return api;
  } catch (_) { /* 普通网页环境 */ }
  return null;
}

const extensionRuntime = getExtensionRuntime();
let extensionRequestSeq = 0;

function extensionCall(method, ...args) {
  if (typeof globalThis.browser !== "undefined") return Promise.resolve(extensionRuntime.runtime[method](...args));
  return new Promise((resolve, reject) => {
    try {
      extensionRuntime.runtime[method](...args, (result) => {
        const error = globalThis.chrome.runtime.lastError;
        error ? reject(new Error(error.message)) : resolve(result);
      });
    } catch (error) { reject(error); }
  });
}

async function sendExtensionMessage(message) {
  return extensionCall("sendMessage", message);
}

// 浏览器扩展的内容脚本不能直接跨域读取三个网盘的接口；统一交给后台 service worker / event page。
async function extensionHttpRequest(url, options = {}) {
  const method = options.method || "GET";
  const timeoutMs = options.timeoutMs || 20000;
  const token = options.token;
  if (token) token.throwIfCancelled();
  const id = `req-${Date.now().toString(36)}-${++extensionRequestSeq}`;
  let offAbort = () => {};
  if (token) {
    offAbort = token.onAbort(() => {
      sendExtensionMessage({ type: "NBS_ABORT", id }).catch(() => {});
    });
  }
  let result;
  try {
    result = await sendExtensionMessage({
      type: "NBS_HTTP",
      request: { id, url, method, headers: options.headers || {}, body: options.body ?? null, timeoutMs }
    });
  } catch (error) {
    if (token && token.cancelled) throw new PanError(token.reason || "任务已停止", { kind: "cancelled" });
    throw new PanError("网络请求失败，请检查网络或代理后重试", { kind: "network", retryable: true, cause: error });
  } finally {
    offAbort();
  }
  if (!result || result.ok !== true) {
    if (result && result.error === "cancelled") throw new PanError(token && token.reason || "任务已停止", { kind: "cancelled" });
    if (result && result.error === "timeout") throw new PanError("请求超时，正在稍后重试", { kind: "network", retryable: true });
    if (result && (result.error === "forbidden" || result.error === "invalid")) {
      throw new PanError(result.message || "扩展后台不允许该网络请求", { kind: "environment" });
    }
    throw new PanError("网络请求失败，请检查网络或代理后重试", { kind: "network", retryable: true });
  }
  const headers = result.headers || {};
  const text = String(result.text ?? "");
  if (result.status < 200 || result.status >= 300) throw httpStatusError(result.status, headers, text);
  return { status: result.status, headers, text, finalUrl: result.finalUrl || url };
}

function createExtensionHttp() {
  return { request: extensionHttpRequest };
}

function gmCookie(method, details) {
  return new Promise((resolve) => {
    try {
      if (typeof GM_cookie === "undefined" || !GM_cookie || typeof GM_cookie[method] !== "function") {
        resolve(false);
        return;
      }
      let settled = false;
      const finish = (ok) => { if (settled) return; settled = true; resolve(Boolean(ok)); };
      GM_cookie[method](details, (error) => finish(!error));
      setTimeout(() => finish(true), 1000);
    } catch (_) { resolve(false); }
  });
}

function legacyCookie(name, value, path, domain) {
  try {
    const encoded = value === null || value === undefined ? "" : String(value);
    const expiry = value === null || value === undefined ? "; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT" : "";
    document.cookie = `${name}=${encoded}; path=${path || "/"}; domain=${domain || ".baidu.com"}; Secure; SameSite=None${expiry}`;
    return true;
  } catch (_) { return false; }
}

async function writeBaiduCookie(name, value, path, domain) {
  const details = { url: "https://pan.baidu.com/", name, value, path, domain, secure: true };
  const viaExtension = await gmCookie("set", details);
  // GM_cookie 管理的值可能是 HttpOnly；仅在脚本管理器不支持时写普通 cookie 兜底。
  if (!viaExtension) legacyCookie(name, value, path, domain);
  return viaExtension;
}

async function clearBaiduCookie(name, path, domain) {
  const details = { url: "https://pan.baidu.com/", name, path, domain };
  let cleared = false;
  if (typeof GM_cookie !== "undefined" && GM_cookie) {
    if (typeof GM_cookie.delete === "function") cleared = await gmCookie("delete", details);
    else if (typeof GM_cookie.remove === "function") cleared = await gmCookie("remove", details);
  }
  legacyCookie(name, null, path, domain);
  return cleared;
}

async function extensionWriteCookie(name, value, path, domain) {
  const result = await sendExtensionMessage({ type: "NBS_COOKIE_SET", details: { name, value, path, domain } });
  return Boolean(result && result.ok);
}

async function extensionClearCookie(name, path, domain) {
  const result = await sendExtensionMessage({ type: "NBS_COOKIE_CLEAR", details: { name, path, domain } });
  return Boolean(result && result.ok);
}

function boot() {
  const isExtension = Boolean(extensionRuntime);
  try {
    const http = isExtension ? createExtensionHttp() : createHttp({});
    const controls = mountApp({
      http,
      cookieWriter: isExtension ? extensionWriteCookie : writeBaiduCookie,
      cookieClearer: isExtension ? extensionClearCookie : clearBaiduCookie
    });
    if (isExtension && controls) {
      extensionRuntime.runtime.onMessage.addListener((message) => {
        if (message && message.type === "NBS_TOGGLE_PANEL") controls.toggle();
      });
    }
  } catch (error) {
    // 极端情况下（例如页面禁止 Shadow DOM）给出可见提示，不静默失败。
    const fallback = document.createElement("div");
    fallback.textContent = `网盘链接批存助手启动失败：${error && error.message ? error.message : error}`;
    fallback.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:12px 16px;background:#7f1d1d;color:#fff;border-radius:8px;font:14px sans-serif;";
    document.documentElement.appendChild(fallback);
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
else boot();
