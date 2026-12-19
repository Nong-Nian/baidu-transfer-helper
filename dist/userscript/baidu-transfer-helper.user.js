// ==UserScript==
// @name         网盘链接批存助手
// @name:zh-CN    网盘链接批存助手
// @namespace    https://github.com/Nong-Nian/baidu-transfer-helper
// @version      1.1.0
// @description  批量识别百度、夸克、UC 网盘分享并转存到自己的网盘，支持自动建目录、失败重试、目录 Tab 补全与自动深浅主题。
// @author       kola-official, Nong-Nian and contributors
// @license      MIT
// @homepageURL  https://github.com/Nong-Nian/baidu-transfer-helper
// @match        https://pan.baidu.com/*
// @match        https://yun.baidu.com/*
// @match        https://pan.quark.cn/*
// @match        https://drive.uc.cn/*
// @grant        GM_xmlhttpRequest
// @grant        GM_cookie
// @connect      pan.baidu.com
// @connect      drive-pc.quark.cn
// @connect      pc-api.uc.cn
// @run-at       document-start
// @noframes
// ==/UserScript==
/* 网盘链接批存助手 1.1.0 · MIT License */
(function () {
"use strict";
// ---------- core.js ----------
/* eslint-disable no-control-regex */
// Pure helpers only: this file has no DOM/network dependency and is reused by the tests.

class PanError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "PanError";
    this.kind = options.kind || "unknown";
    this.code = options.code ?? null;
    this.retryable = Boolean(options.retryable);
    this.retryAfterMs = options.retryAfterMs || 0;
    this.cause = options.cause;
  }
}

function createCancelToken() {
  const listeners = new Set();
  const token = {
    cancelled: false,
    reason: "",
    onAbort(listener) {
      if (token.cancelled) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    abort(reason = "已停止") {
      if (token.cancelled) return;
      token.cancelled = true;
      token.reason = reason;
      for (const listener of [...listeners]) {
        try { listener(); } catch (_) { /* 清理回调不应阻断停止流程 */ }
      }
      listeners.clear();
    },
    throwIfCancelled() {
      if (token.cancelled) {
        throw new PanError(token.reason || "任务已停止", { kind: "cancelled" });
      }
    }
  };
  return token;
}

function sleep(ms, token) {
  if (!token) return new Promise((resolve) => setTimeout(resolve, ms));
  token.throwIfCancelled();
  return new Promise((resolve, reject) => {
    let off = () => {};
    const timer = setTimeout(() => {
      off();
      resolve();
    }, ms);
    off = token.onAbort(() => {
      clearTimeout(timer);
      reject(new PanError(token.reason || "任务已停止", { kind: "cancelled" }));
    });
  });
}

async function withRetry(task, options = {}) {
  const retries = Number.isInteger(options.retries) ? options.retries : 4;
  const baseDelay = options.baseDelay ?? 1200;
  const maxDelay = options.maxDelay ?? 30000;
  const random = options.random || Math.random;
  const token = options.token;
  for (let attempt = 0; ; attempt += 1) {
    if (token) token.throwIfCancelled();
    try {
      return await task(attempt);
    } catch (error) {
      if (!(error instanceof PanError)) {
        error = new PanError(error && error.message ? error.message : String(error), {
          kind: "network", retryable: true, cause: error
        });
      }
      if (token && token.cancelled) {
        throw new PanError(token.reason || "任务已停止", { kind: "cancelled", cause: error });
      }
      if (!error.retryable || attempt >= retries) throw error;
      const exponential = Math.min(maxDelay, baseDelay * (2 ** attempt));
      const jittered = Math.round(exponential * (0.65 + random() * 0.35));
      const delay = Math.min(maxDelay, Math.max(error.retryAfterMs || 0, jittered));
      if (typeof options.onRetry === "function") {
        options.onRetry(error, attempt + 1, delay);
      }
      if (options.progress) {
        options.progress(`${error.message || "请求暂时失败"}，${Math.ceil(delay / 1000)} 秒后自动重试（第 ${attempt + 1}/${retries} 次）`);
      }
      await sleep(delay, token);
    }
  }
}

const LINK_RULES = [
  { provider: "baidu", hosts: ["pan.baidu.com", "yun.baidu.com"] },
  { provider: "quark", hosts: ["pan.quark.cn"] },
  { provider: "uc", hosts: ["drive.uc.cn"] }
];

const HOST_PROVIDER = new Map();
for (const rule of LINK_RULES) {
  for (const host of rule.hosts) HOST_PROVIDER.set(host, rule.provider);
}

const PROVIDER_LABEL = { baidu: "百度网盘", quark: "夸克网盘", uc: "UC网盘" };
const UNSUPPORTED_HOSTS = new Map([
  ["alipan.com", "阿里云盘"], ["aliyundrive.com", "阿里云盘"],
  ["123pan.com", "123云盘"], ["123684.com", "123云盘"], ["123865.com", "123云盘"],
  ["pan.xunlei.com", "迅雷云盘"],
  ["cloud.189.cn", "天翼云盘"], ["caiyun.139.com", "移动云盘"],
  ["weiyun.com", "腾讯微云"]
]);

function pick(object, keys) {
  if (!object || typeof object !== "object") return undefined;
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function truthyFlag(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

function normalizePath(input = "/") {
  const raw = String(input ?? "").trim().replace(/\\/g, "/");
  if (!raw || raw === "/") return "/";
  const parts = raw.split("/").map((part) => part.trim()).filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) {
    throw new PanError("保存目录不能包含 . 或 ..", { kind: "input" });
  }
  if (parts.some((part) => /[\u0000-\u001f\u007f<>:"|?*]/.test(part))) {
    throw new PanError("保存目录包含网盘不支持的字符", { kind: "input" });
  }
  const path = `/${parts.join("/")}`;
  if (path.length > 500) throw new PanError("保存目录过长", { kind: "input" });
  return path;
}

function joinPath(base, name) {
  const left = normalizePath(base);
  const part = String(name ?? "").trim();
  if (!part) return left;
  return left === "/" ? `/${part}` : `${left}/${part}`;
}

function parentPath(path) {
  const value = normalizePath(path);
  if (value === "/") return "/";
  const index = value.lastIndexOf("/");
  return index <= 0 ? "/" : value.slice(0, index);
}

function pathSegments(path) {
  const value = normalizePath(path);
  return value === "/" ? [] : value.slice(1).split("/");
}

function stripHtml(value) {
  return String(value ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ").trim();
}

function serverMessage(data, fallback = "") {
  if (!data) return fallback;
  if (typeof data === "string") return stripHtml(data).slice(0, 260) || fallback;
  const message = pick(data, ["show_msg", "showMsg", "errmsg", "err_msg", "message", "msg", "error_description", "error"]);
  return stripHtml(message ?? fallback).slice(0, 260) || fallback;
}

function isUnsupportedHost(host) {
  const lower = String(host || "").toLowerCase();
  return [...UNSUPPORTED_HOSTS.keys()].some((item) => lower === item || lower.endsWith(`.${item}`));
}

function normalizeShareUrl(input) {
  const value = String(input ?? "").trim();
  if (!value) return null;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch (_) {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const provider = HOST_PROVIDER.get(host);
  if (!provider) return null;
  const path = url.pathname;
  let key = "";
  if (provider === "baidu") {
    let match = path.match(/^\/s\/1([A-Za-z0-9_-]{8,})/i);
    if (match) key = match[1];
    if (!key && /^\/share\/init\/?$/i.test(path)) {
      // surl 是短分享标识，转为详情页时在 /s/ 后补一个 1；不能假设标识本身不带 1。
      key = String(url.searchParams.get("surl") || "");
    }
  } else {
    const match = path.match(/^\/s\/([A-Za-z0-9_-]{6,})/i);
    if (match) key = match[1];
  }
  if (!/^[A-Za-z0-9_-]{6,}$/.test(key)) return null;
  return {
    provider,
    key,
    canonicalUrl: provider === "baidu"
      ? `https://pan.baidu.com/s/1${key}`
      : `https://${host}/s/${key}`,
    inlinePassword: String(url.searchParams.get("pwd") || url.searchParams.get("passcode") || "").trim()
  };
}

function trimUrlPunctuation(value) {
  let result = value;
  const pairs = { "(": ")", "[": "]", "{": "}" };
  while (result.length) {
    const last = result[result.length - 1];
    if (/[.,;:!?'"`]/.test(last)) {
      result = result.slice(0, -1);
      continue;
    }
    if (last === ")" || last === "]" || last === "}") {
      const opener = Object.keys(pairs).find((key) => pairs[key] === last);
      const opens = result.split(opener).length - 1;
      const closes = result.split(last).length - 1;
      if (closes > opens) {
        result = result.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return result;
}

// Matches the supported share hosts with or without a scheme. A guard rejects
// lookalike hosts such as "evilpan.baidu.com"; URLs inside a query are still accepted.
const SHARE_URL_PATTERN = /(?:https?:\/\/)?(?:pan\.baidu\.com|yun\.baidu\.com|pan\.quark\.cn|drive\.uc\.cn)\/[^\s<>"'`\u3000-\u303f\uff00-\uffef]+/gi;
const PASSWORD_LABEL = /(?:提取码|访问码|提取密码|分享密码|密码|口令|pwd|passcode|code)\s*[:：=]?\s*([A-Za-z0-9]{4,8})/gi;

function lineBounds(text, position) {
  const start = text.lastIndexOf("\n", position - 1) + 1;
  let end = text.indexOf("\n", position);
  if (end < 0) end = text.length;
  return [start, end];
}

/**
 * 从一段可含标题、Markdown、多个链接、重复链接、前后置提取码的文本中提取任务。
 * 支持百度的 /s/1…、/share/init?surl=…，以及夸克/UC 的 /s/…。
 */
function parseShareText(input, passwordOverrides = {}) {
  const text = String(input ?? "").replace(/\r\n?/g, "\n").replace(/&amp;/gi, "&");
  const tokens = [];
  SHARE_URL_PATTERN.lastIndex = 0;
  let match;
  while ((match = SHARE_URL_PATTERN.exec(text))) {
    const start = match.index;
    const before = start > 0 ? text[start - 1] : "";
    if (!/^https?:\/\//i.test(match[0]) && /[A-Za-z0-9.-]/.test(before)) continue;
    const token = trimUrlPunctuation(match[0]);
    const parsed = normalizeShareUrl(token);
    if (!parsed) continue;
    tokens.push({ ...parsed, start, end: start + token.length, password: parsed.inlinePassword || "" });
  }
  const used = [];
  function findLabel(from, to, token, nextToken = null) {
    const segment = text.slice(from, to);
    PASSWORD_LABEL.lastIndex = 0;
    let found;
    let result = null;
    while ((found = PASSWORD_LABEL.exec(segment))) {
      const start = from + found.index;
      const end = start + found[0].length;
      if (used.some((range) => start < range.end && end > range.start)) continue;
      // Inline query passwords were already consumed with their URL token.
      if (tokens.some((item) => start < item.end && end > item.start)) continue;
      // "提取码: abcd 链接: 下一条" 是下一条的前置标签，不能因为它在两条链接之间就归给上一条。
      if (nextToken) {
        const currentLineEnd = text.indexOf("\n", token.end);
        const labelLineEnd = text.indexOf("\n", start) >= 0 ? text.indexOf("\n", start) : text.length;
        if (currentLineEnd >= 0 && start > currentLineEnd
          && nextToken.start > end && nextToken.start < labelLineEnd) continue;
      }
      result = { password: found[1], start, end };
    }
    if (result) {
      used.push(result);
      token.password = result.password;
    }
    return result;
  }
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.password) continue;
    findLabel(token.end, index + 1 < tokens.length ? tokens[index + 1].start : text.length, token, tokens[index + 1] || null);
  }
  // 兼容“提取码:abcd 链接:https://…”以及“链接1 链接2 提取码:abcd”两种写法。
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.password) continue;
    const prevEnd = index > 0 ? tokens[index - 1].end : 0;
    if (findLabel(prevEnd, token.start, token)) continue;
    const [lineStart, lineEnd] = lineBounds(text, token.start);
    const shared = used.find((range) => range.start >= token.end && range.start >= lineStart && range.end <= lineEnd);
    if (shared) token.password = shared.password;
  }
  const map = new Map();
  for (const token of tokens) {
    const id = `${token.provider}:${token.key}`;
    const override = passwordOverrides && Object.prototype.hasOwnProperty.call(passwordOverrides, id)
      ? String(passwordOverrides[id] || "").trim() : "";
    const password = override || token.password || "";
    if (map.has(id)) {
      if (!map.get(id).password && password) map.get(id).password = password;
      continue;
    }
    map.set(id, {
      id, provider: token.provider, key: token.key, canonicalUrl: token.canonicalUrl,
      password, raw: text.slice(token.start, token.end), position: token.start
    });
  }
  const entries = [...map.values()];
  const unsupported = [];
  const seenUnsupported = new Set();
  const genericUrl = /(?:https?:\/\/|(?<![A-Za-z0-9.-]))(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?:\/[^\s<>"'`\u3000-\u303f\uff00-\uffef]*)?/gi;
  let found;
  while ((found = genericUrl.exec(text))) {
    let host = "";
    try { host = new URL(/^https?:\/\//i.test(found[0]) ? found[0] : `https://${found[0]}`).hostname.toLowerCase(); } catch (_) { continue; }
    if (HOST_PROVIDER.has(host) || !isUnsupportedHost(host)) continue;
    const name = [...UNSUPPORTED_HOSTS.entries()].find(([key]) => host === key || host.endsWith(`.${key}`))[1];
    if (seenUnsupported.has(host)) continue;
    seenUnsupported.add(host);
    unsupported.push({ host, name });
  }
  return { entries, unsupported };
}

function extractShareKey(input) {
  const value = String(input ?? "").trim();
  let url = null;
  try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); } catch (_) { /* 继续尝试原始提取码 */ }
  if (url) {
    const parsed = normalizeShareUrl(url.href);
    if (parsed) return parsed.key;
  }
  const match = value.match(/\/s\/1([A-Za-z0-9_-]{6,})/) || value.match(/[?&]surl=([A-Za-z0-9_-]{6,})/i);
  return match ? match[1] : null;
}

function braceEnd(text, start) {
  if (text[start] !== "{") return -1;
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function quoteLargeIntegers(jsonText) {
  // fs_id 等字段可能超过 JS 的安全整数范围；解析前转成字符串，避免精度丢失。
  return jsonText.replace(/("(?:[A-Za-z_]*id|[A-Za-z_]*uk|fsid|fs_id|shareid|share_uk|uk)"\s*:\s*)(-?\d{16,})(?=\s*[,}])/gi, '$1"$2"');
}

function tryParseShareJson(text) {
  try {
    const value = JSON.parse(quoteLargeIntegers(text));
    return value && typeof value === "object" ? value : null;
  } catch (_) {
    return null;
  }
}

function looksLikeSharePayload(value) {
  if (!value || typeof value !== "object") return false;
  const files = pick(value, ["file_list", "fileList", "list"]);
  const hasShare = pick(value, ["shareid", "shareId", "share_id", "share_uk", "shareUk", "uk"]) !== undefined;
  return Array.isArray(files) && hasShare;
}

function findShareObject(root) {
  if (!root || typeof root !== "object") return null;
  const queue = [[root, 0, []]];
  let visited = 0;
  let fallback = null;
  while (queue.length && visited < 5000) {
    const [node, depth, ancestors] = queue.shift();
    visited += 1;
    if (!node || typeof node !== "object") continue;
    if (looksLikeSharePayload(node)) return node;
    // 部分新版水合数据把 file_list 放在 share 子对象里，而 shareid/share_uk 留在一层或几层父对象。
    const files = pick(node, ["file_list", "fileList", "list"]);
    if (!fallback && Array.isArray(files) && files.some((item) => item && typeof item === "object")) {
      const merged = { ...node };
      for (const key of ["shareid", "shareId", "share_id", "share_uk", "shareUk", "uk", "user_id", "userId", "bdstoken"]) {
        if (pick(merged, [key]) !== undefined) continue;
        for (let index = ancestors.length - 1; index >= 0; index -= 1) {
          const value = pick(ancestors[index], [key]);
          if (value !== undefined) { merged[key] = value; break; }
        }
      }
      if (pick(merged, ["shareid", "shareId", "share_id", "share_uk", "shareUk", "uk"]) !== undefined) fallback = merged;
    }
    if (depth >= 6) continue;
    for (const value of Object.values(node)) {
      if (value && typeof value === "object") queue.push([value, depth + 1, [...ancestors, node]]);
    }
  }
  return fallback;
}

function extractSharePayload(html) {
  const text = String(html ?? "");
  const found = [];
  const seen = new Set();
  const consider = (start, hint) => {
    if (start < 0 || seen.has(start)) return;
    seen.add(start);
    const end = braceEnd(text, start);
    if (end < 0) return;
    const parsed = tryParseShareJson(text.slice(start, end + 1));
    if (!parsed) return;
    const payload = findShareObject(parsed);
    if (payload) found.push(payload);
  };
  const marker = /(?:locals\s*\.\s*mset|yunData\s*\.\s*setData|__INITIAL_STATE__|__PRELOADED_STATE__)\s*(?:=\s*)?\(?\s*/g;
  let match;
  while ((match = marker.exec(text))) {
    const start = text.indexOf("{", match.index + match[0].length);
    if (start >= 0 && start - (match.index + match[0].length) < 30) consider(start, "marker");
  }
  const keyPositions = [];
  const keyPattern = /"(?:file_list|fileList|shareid|share_uk)"/g;
  while ((match = keyPattern.exec(text))) keyPositions.push(match.index);
  for (const keyPos of keyPositions.slice(0, 80)) {
    let start = text.lastIndexOf("{", keyPos);
    let attempts = 0;
    while (start >= 0 && keyPos - start < 65536 && attempts < 120) {
      consider(start, "generic");
      if (found.length) break;
      start = text.lastIndexOf("{", start - 1);
      attempts += 1;
    }
    if (found.length) break;
  }
  return found[0] || null;
}

function decodeSharePath(path) {
  let value = String(path || "/");
  if (/%2f/i.test(value)) {
    try { value = decodeURIComponent(value); } catch (_) { /* 保留原路径 */ }
  }
  if (!value.startsWith("/")) value = `/${value}`;
  return value.replace(/\/+/g, "/").replace(/\/$/, "") || "/";
}

function normalizeShareItem(item) {
  if (!item || typeof item !== "object") return null;
  const rawId = pick(item, ["fs_id", "fsId", "fsid", "file_id", "fileId", "id", "fid"]);
  if (rawId === undefined) return null;
  const name = String(pick(item, ["server_filename", "serverFilename", "file_name", "fileName", "filename", "name", "title"]) ?? rawId);
  const isdirRaw = pick(item, ["isdir", "isDir", "is_dir", "dir", "is_folder"]);
  let isDirectory = truthyFlag(isdirRaw);
  if (isdirRaw === undefined) {
    const type = pick(item, ["type", "file_type"]);
    isDirectory = type === 1 || type === "1" || type === "folder" || type === "dir";
  }
  const parent = pick(item, ["parent_path", "parentPath", "parent_dir", "pdir"]);
  return { id: String(rawId), name, isDirectory, parentPath: parent !== undefined ? decodeSharePath(parent) : undefined };
}

function parseSharePage(html) {
  const text = String(html ?? "");
  const payload = extractSharePayload(text) || findShareObject(tryParseShareJson(text));
  if (!payload) {
    if (/请输入提取码|share\/init|提取码检验|输入提取码/i.test(text)) {
      throw new PanError("该分享需要提取码，请填写后重试", { kind: "password" });
    }
    if (/分享已失效|链接不存在|分享不存在|已被取消|已过期|你访问的页面不存在|内容已被删除/i.test(stripHtml(text))) {
      throw new PanError("分享链接已失效或被取消", { kind: "notFound" });
    }
    if (/安全验证|验证码|验证中心|captcha/i.test(text)) {
      throw new PanError("百度要求进行安全验证，请先在浏览器中打开该分享完成验证", { kind: "verification" });
    }
    if (/passport\.baidu\.com|登录百度账号|请登录/i.test(text)) {
      throw new PanError("读取分享页需要登录百度账号，请先登录 pan.baidu.com", { kind: "auth" });
    }
    throw new PanError("无法解析分享页数据，链接可能已失效，或分享页面结构已更新", { kind: "parse" });
  }
  const shareId = pick(payload, ["shareid", "shareId", "share_id"]);
  const userId = pick(payload, ["share_uk", "shareUk", "uk", "user_id", "userId"]);
  const rawFiles = pick(payload, ["file_list", "fileList", "list"]);
  const items = Array.isArray(rawFiles) ? rawFiles.map(normalizeShareItem).filter(Boolean) : [];
  if (!shareId || userId === undefined || !items.length) {
    throw new PanError("分享页没有可转存的文件，或分享已失效", { kind: "notFound" });
  }
  let shareRoot = pick(payload, ["parent_path", "parentPath", "dir"]);
  if (shareRoot === undefined) shareRoot = items.find((item) => item.parentPath)?.parentPath || "/";
  shareRoot = decodeSharePath(shareRoot);
  const seen = new Set();
  const files = [];
  const directories = [];
  for (const item of items) {
    const key = `${item.isDirectory ? "d" : "f"}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const node = {
      id: item.id, name: item.name, isDirectory: item.isDirectory,
      sourcePath: item.parentPath ? joinPath(item.parentPath, item.name) : ""
    };
    (item.isDirectory ? directories : files).push(node);
  }
  const bdstoken = pick(payload, ["bdstoken", "bdstoken"]);
  return {
    title: stripHtml(text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/^百度网盘\s*[-_|]\s*/, "") || "",
    shareId: String(shareId), userId: String(userId), bdstoken: bdstoken ? String(bdstoken) : "",
    shareRoot, files, directories
  };
}

function normalizeQuarkItem(item, parentFid = "0") {
  if (!item || typeof item !== "object") return null;
  const rawId = pick(item, ["fid", "file_id", "fileId", "id"]);
  if (rawId === undefined) return null;
  const name = String(pick(item, ["file_name", "fileName", "name", "title"]) ?? rawId);
  let isdirRaw = pick(item, ["dir", "is_dir", "isDir", "is_directory", "isDir"]);
  let isDirectory = truthyFlag(isdirRaw);
  if (isdirRaw === undefined) {
    const type = pick(item, ["type", "file_type"]);
    isDirectory = type === 1 || type === "1" || type === "folder";
  }
  return {
    id: String(rawId), name, isDirectory, parentFid: String(parentFid),
    shareToken: String(pick(item, ["share_fid_token", "shareFidToken", "fid_token", "share_token"]) ?? "")
  };
}


// ---------- providers.js ----------
// Network layer and provider adapters. Every adapter shares the same retry,
// cancellation, pagination and error-normalisation behaviour.

function parseHeaderBlock(raw) {
  const headers = {};
  for (const line of String(raw || "").split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index > 0) headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
  }
  return headers;
}

function retryAfterMs(headers) {
  const value = headers && headers["retry-after"];
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

function httpStatusError(status, headers, text = "") {
  const notice = serverMessage(text, "");
  if (status === 401 || status === 403) {
    return new PanError(`登录已失效或无权访问（HTTP ${status}），请重新登录网盘后重试`, { kind: "auth", code: status });
  }
  if (status === 404) return new PanError("服务返回 404，链接可能已失效", { kind: "notFound", code: status });
  const retryable = status === 408 || status === 425 || status === 429 || status >= 500;
  return new PanError(`请求失败：HTTP ${status}${notice ? ` · ${notice}` : ""}`, {
    kind: status === 429 ? "rateLimit" : "http", code: status, retryable,
    retryAfterMs: retryAfterMs(headers)
  });
}

function createHttp(deps = {}) {
  const fetchImpl = deps.fetchImpl || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
  const defaultTimeout = deps.timeoutMs || 20000;
  async function request(url, options = {}) {
    const method = options.method || "GET";
    const timeoutMs = options.timeoutMs || defaultTimeout;
    const token = options.token;
    if (token) token.throwIfCancelled();
    const gm = deps.gmRequest || (typeof GM_xmlhttpRequest === "function" ? GM_xmlhttpRequest : null);
    if (gm) {
      return new Promise((resolve, reject) => {
        let settled = false;
        let offAbort = () => {};
        let handle;
        const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          offAbort();
          callback(value);
        };
        offAbort = token ? token.onAbort(() => {
          try { if (handle && typeof handle.abort === "function") handle.abort(); } catch (_) { /* 忽略 */ }
          finish(reject, new PanError(token.reason || "任务已停止", { kind: "cancelled" }));
        }) : offAbort;
        if (settled) return;
        try {
          handle = gm({
            method, url, headers: options.headers || {}, data: options.body, timeout: timeoutMs,
            anonymous: false, onload(res) {
              const headers = parseHeaderBlock(res.responseHeaders);
              const text = String(res.responseText ?? "");
              if (res.status < 200 || res.status >= 300) finish(reject, httpStatusError(res.status, headers, text));
              else finish(resolve, { status: res.status, headers, text, finalUrl: res.finalUrl || url });
            },
            onerror() {
              finish(reject, new PanError("网络连接失败，请检查网络或代理后重试", { kind: "network", retryable: true }));
            },
            ontimeout() {
              finish(reject, new PanError("请求超时，正在稍后重试", { kind: "network", retryable: true }));
            },
            onabort() {
              finish(reject, token && token.cancelled
                ? new PanError(token.reason || "任务已停止", { kind: "cancelled" })
                : new PanError("请求被中止", { kind: "network", retryable: true }));
            }
          });
        } catch (error) {
          finish(reject, new PanError(`无法发起网络请求：${error.message}`, { kind: "network", retryable: true, cause: error }));
        }
      });
    }
    if (!fetchImpl) throw new PanError("当前环境不支持网络请求", { kind: "environment" });
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const offAbort = token ? token.onAbort(() => controller.abort()) : () => {};
    try {
      const response = await fetchImpl(url, {
        method, headers: options.headers || {}, body: options.body, credentials: "include", signal: controller.signal
      });
      const text = await response.text();
      const headers = {};
      response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
      if (!response.ok) throw httpStatusError(response.status, headers, text);
      return { status: response.status, headers, text, finalUrl: response.url || url };
    } catch (error) {
      if (token && token.cancelled) throw new PanError(token.reason || "任务已停止", { kind: "cancelled" });
      if (error instanceof PanError) throw error;
      if (timedOut) throw new PanError("请求超时，正在稍后重试", { kind: "network", retryable: true, cause: error });
      throw new PanError("网络请求失败，请检查网络或跨域权限", { kind: "network", retryable: true, cause: error });
    } finally {
      clearTimeout(timer);
      offAbort();
    }
  }
  return { request };
}

const BAIDU_BASE = "https://pan.baidu.com";

function baiduMessage(data, fallback) {
  const errno = Number(data && data.errno);
  const server = serverMessage(data, "");
  const known = {
    "-9": "提取码错误或分享校验失败",
    "-6": "百度网盘登录已过期，请重新登录 pan.baidu.com 后刷新页面",
    2: "请求参数错误，请刷新页面后重试",
    12: "本次转存超过百度网盘的单次数量限制",
    "-12": "分享的文件数超过转存上限",
    105: "分享链接地址错误或已失效",
    111: "请求过于频繁，已被百度网盘限流",
    1504: "操作过于频繁，百度网盘限制了本次请求",
    9019: "需要重新验证提取码，或分享校验已过期",
    "-130": "操作过快，触发百度网盘安全限制"
  };
  if (/请求超时|请求过快|访问过于频繁|操作频繁|稍后再试|try again later/i.test(server)) {
    return `${server}（百度网盘限流）`;
  }
  return known[String(errno)] || server || fallback || `百度网盘返回错误 ${Number.isFinite(errno) ? errno : ""}`.trim();
}

function baiduApiError(data, label = "百度网盘请求") {
  const errno = Number(data && data.errno);
  const message = baiduMessage(data, `${label}失败`);
  let kind = "api";
  let retryable = false;
  if (errno === 12) kind = "limit";
  else if (errno === -9 || errno === 9019) kind = "password";
  else if (errno === -6) kind = "auth";
  else if (errno === 105 || errno === 113 || errno === -7) kind = "notFound";
  else if ([111, 1504, -130, 9013, 1001, 1002].includes(errno)) { kind = "rateLimit"; retryable = true; }
  else if (/请求超时|请求过快|访问过于频繁|操作频繁|稍后再试|try again later/i.test(message)) { kind = "rateLimit"; retryable = true; }
  return new PanError(message, { kind, code: errno, retryable });
}

function baiduPageNotice(html) {
  const text = String(html || "");
  for (const pattern of [
    /<title[^>]*>([\s\S]{1,160}?)<\/title>/i,
    /"err_msg"\s*:\s*"([^"]{2,160})"/i,
    /"show_msg"\s*:\s*"([^"]{2,160})"/i,
    /<div[^>]*class="[^"]*(?:error|tip|notice)[^"]*"[^>]*>([^<]{2,160})</i
  ]) {
    const match = text.match(pattern);
    if (match) {
      const value = stripHtml(match[1]);
      if (value && !/^(百度网盘|百度云|百度网盘-我的网盘)$/.test(value)) return value;
    }
  }
  return "";
}

function encodeBaiduPath(path) {
  return encodeURIComponent(path).replace(/%2F/gi, "/");
}

class BaiduProvider {
  constructor(ctx = {}) {
    this.id = "baidu";
    this.name = PROVIDER_LABEL.baidu;
    this.http = ctx.http;
    this.token = ctx.token || createCancelToken();
    this.progress = ctx.onProgress || (() => {});
    this.cookieWriter = ctx.cookieWriter || null;
    this.cookieClearer = ctx.cookieClearer || null;
    this.retries = ctx.retries ?? 4;
    this.retryBaseDelay = ctx.retryBaseDelay ?? 1000;
    this.batchSize = ctx.batchSize || 100;
    this.maxDepth = ctx.maxDepth ?? 24;
    this.bdstoken = "";
    this.randsk = "";
    this.shareId = "";
    this.userId = "";
    this.shareRoot = "/";
  }

  authParams() {
    if (!this.randsk) return "";
    return `&sekey=${String(this.randsk).replace(/^"|"$/g, "")}`;
  }

  async raw(path, options = {}) {
    const query = options.query ? `?${options.query}` : "";
    return this.http.request(`${BAIDU_BASE}${path}${query}`, {
      method: options.method || "GET",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        Referer: `${BAIDU_BASE}/`, ...(options.headers || {})
      },
      body: options.body, timeoutMs: options.timeoutMs, token: this.token
    });
  }

  async call(path, options = {}) {
    return withRetry(async () => {
      const response = await this.raw(path, options);
      let data;
      try { data = JSON.parse(response.text); } catch (_) {
        const notice = baiduPageNotice(response.text);
        const kind = /验证码|安全验证|captcha/i.test(response.text) ? "verification"
          : /登录|passport/i.test(response.text) ? "auth" : "parse";
        throw new PanError(notice || "百度网盘返回了网页而不是接口数据，可能登录已失效或需要安全验证", { kind });
      }
      if (options.allowErrno && options.allowErrno.includes(Number(data.errno))) return data;
      if (Number(data.errno || 0) !== 0) throw baiduApiError(data, options.label);
      return data;
    }, {
      retries: this.retries, token: this.token, progress: this.progress,
      baseDelay: options.baseDelay ?? this.retryBaseDelay, maxDelay: options.maxDelay ?? 30000
    });
  }

  async getBdstoken() {
    if (this.bdstoken) return this.bdstoken;
    const data = await this.call("/api/gettemplatevariable", {
      query: `fields=${encodeURIComponent('["bdstoken"]')}&clienttype=0&app_id=250528&web=1&channel=chunlei`,
      label: "获取百度网盘令牌"
    });
    this.bdstoken = String(pick(data, ["result"])?.bdstoken || "");
    if (!this.bdstoken) throw new PanError("未检测到百度网盘登录状态，请先登录 pan.baidu.com 后刷新", { kind: "auth" });
    return this.bdstoken;
  }

  async verifyShare(key, password) {
    await this.getBdstoken();
    const data = await this.call("/share/verify", {
      method: "POST",
      query: `surl=${encodeURIComponent(key)}&bdstoken=${encodeURIComponent(this.bdstoken)}&t=${Date.now()}&channel=chunlei&web=1&app_id=250528&clienttype=0`,
      body: `pwd=${encodeURIComponent(password)}&vcode=&vcode_str=`,
      headers: { Referer: `${BAIDU_BASE}/s/1${key}` }, label: "验证提取码"
    });
    if (!data.randsk) {
      if (Number(data.errno) === 0) throw new PanError("提取码验证失败，请检查后重试", { kind: "password" });
    }
    this.randsk = String(data.randsk || "").replace(/^"|"$/g, "");
    if (this.cookieWriter) {
      try { await this.cookieWriter("BDCLND", this.randsk, "/", ".baidu.com"); } catch (_) { /* sekey 参数仍会携带 */ }
    }
    return this.randsk;
  }

  async loadShare(key, password) {
    // 上一个分享留下的 BDCLND 会让新分享的 /share/list 返回 errno -9，必须先清掉。
    if (this.cookieClearer) {
      try { await this.cookieClearer("BDCLND", "/", ".baidu.com"); } catch (_) { /* 忽略清理失败 */ }
    }
    if (password) await this.verifyShare(key, password);
    else await this.getBdstoken();
    let html = "";
    await withRetry(async () => {
      const response = await this.raw(`/s/1${key}${password ? `?pwd=${encodeURIComponent(password)}` : ""}`, {
        headers: { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }
      });
      html = response.text;
      if (!html.trim()) throw new PanError("分享页返回为空，正在重试", { kind: "network", retryable: true });
    }, { retries: this.retries, token: this.token, progress: this.progress, baseDelay: Math.min(900, this.retryBaseDelay) });
    const data = parseSharePage(html);
    this.shareId = data.shareId;
    this.userId = data.userId;
    this.shareRoot = data.shareRoot;
    if (!this.bdstoken && data.bdstoken) this.bdstoken = data.bdstoken;
    if (!this.bdstoken) await this.getBdstoken();
    return data;
  }

  async ensureDirectory(path) {
    const target = normalizePath(path);
    if (target === "/") return;
    let current = "";
    for (const part of pathSegments(target)) {
      current += `/${part}`;
      const listed = await this.call("/api/list", {
        query: `order=time&desc=1&showempty=0&page=1&num=1&dir=${encodeBaiduPath(current)}&bdstoken=${encodeURIComponent(this.bdstoken)}&clienttype=0&app_id=250528&web=1&channel=chunlei`,
        label: `检查目录 ${current}`, allowErrno: [-9, 2]
      });
      if (Number(listed.errno || 0) === 0) continue;
      const created = await this.call("/api/create", {
        method: "POST",
        query: `a=commit&bdstoken=${encodeURIComponent(this.bdstoken)}&clienttype=0&app_id=250528&web=1&channel=chunlei`,
        body: `path=${encodeURIComponent(current)}&isdir=1&block_list=[]&size=0`,
        label: `创建目录 ${current}`, allowErrno: [-8]
      });
      if (Number(created.errno || 0) !== 0 && Number(created.errno) !== -8) throw baiduApiError(created, "创建保存目录");
    }
  }

  // 供保存目录的 Tab 补全使用：只列出指定路径下的子目录，不创建任何内容。
  async listDirectories(path) {
    await this.getBdstoken();
    const dir = normalizePath(path);
    const names = new Set();
    for (let page = 1; page <= 20; page += 1) {
      const data = await this.call("/api/list", {
        query: `order=name&desc=0&showempty=0&page=${page}&num=100&dir=${encodeBaiduPath(dir)}&bdstoken=${encodeURIComponent(this.bdstoken)}&clienttype=0&app_id=250528&web=1&channel=chunlei`,
        label: `读取目录 ${dir}`, allowErrno: [-9]
      });
      if (Number(data.errno || 0) === -9) return [];
      const list = Array.isArray(data.list) ? data.list : [];
      for (const raw of list) {
        if (!truthyFlag(pick(raw, ["isdir", "is_dir", "isDirectory"]))) continue;
        const name = String(pick(raw, ["server_filename", "filename", "name"]) || "").trim();
        if (name) names.add(name);
      }
      if (list.length < 100 || names.size >= 500) break;
    }
    return [...names].sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" }));
  }

  async transferIds(ids, destination, label = "转存文件") {
    const data = await this.call("/share/transfer", {
      method: "POST",
      query: [
        `shareid=${encodeURIComponent(this.shareId)}`, `from=${encodeURIComponent(this.userId)}`,
        "ondup=newcopy", "channel=chunlei", "web=1", "app_id=250528", "clienttype=0",
        `bdstoken=${encodeURIComponent(this.bdstoken)}`
      ].join("&") + this.authParams(),
      body: `fsidlist=${encodeURIComponent(JSON.stringify(ids))}&path=${encodeURIComponent(destination || "/")}`,
      headers: { Referer: `${BAIDU_BASE}/disk/main` },
      label, allowErrno: [12], baseDelay: Math.min(1400, this.retryBaseDelay)
    });
    if (Number(data.errno) === 12) throw baiduApiError(data, label);
    return data;
  }

  async listShareDirectory(path) {
    const result = [];
    let total = null;
    for (let page = 1; page <= 500; page += 1) {
      const data = await this.call("/share/list", {
        query: [
          `uk=${encodeURIComponent(this.userId)}`, `shareid=${encodeURIComponent(this.shareId)}`,
          "order=name", "desc=0", "showempty=0", `page=${page}`, "num=100",
          `dir=${encodeBaiduPath(path)}`, "bdstoken=" + encodeURIComponent(this.bdstoken)
        ].join("&") + this.authParams(),
        label: `读取分享目录 ${path}`
      });
      const list = Array.isArray(data.list) ? data.list : Array.isArray(data.file_list) ? data.file_list : [];
      if (total === null) total = Number(pick(data, ["total", "count", "total_count"])) || null;
      for (const raw of list) {
        const item = normalizeShareItem(raw);
        if (!item) continue;
        result.push({ id: item.id, name: item.name, isDirectory: item.isDirectory, sourcePath: joinPath(path, item.name) });
      }
      if (list.length < 100 || (total !== null && result.length >= total)) break;
    }
    return result;
  }

  async _transferFileBatch(files, dest, depth = 0) {
    if (!files.length) return 0;
    if (depth > 14) throw new PanError("文件批次拆分层级过深，已停止以避免重复请求", { kind: "limit" });
    try {
      await this.transferIds(files.map((item) => item.id), dest, `转存 ${files.length} 个文件`);
      return files.length;
    } catch (error) {
      if (error.kind !== "limit" || files.length <= 1) {
        if (error.kind === "limit" && files.length === 1) {
          throw new PanError(`文件「${files[0].name}」无法转存：${error.message}`, { kind: "limit", code: error.code });
        }
        throw error;
      }
      const middle = Math.ceil(files.length / 2);
      this.progress(`文件数量超过上限，正在拆分 ${files.length} 个文件…`);
      return (await this._transferFileBatch(files.slice(0, middle), dest, depth + 1))
        + (await this._transferFileBatch(files.slice(middle), dest, depth + 1));
    }
  }

  async _transferFiles(files, dest, stats) {
    await this.ensureDirectory(dest);
    for (let index = 0; index < files.length; index += this.batchSize) {
      const batch = files.slice(index, index + this.batchSize);
      stats.files += await this._transferFileBatch(batch, dest);
      if (files.length > this.batchSize) this.progress(`已提交 ${Math.min(index + batch.length, files.length)}/${files.length} 个文件`);
    }
  }

  async _transferDirectories(directories, dest, stats, depth = 0, seen = new Set()) {
    if (!directories.length) return;
    await this.ensureDirectory(dest);
    try {
      await this.transferIds(directories.map((item) => item.id), dest, `转存 ${directories.length} 个目录`);
      stats.directories += directories.length;
      return;
    } catch (error) {
      if (error.kind !== "limit") throw error;
    }
    this.progress(`目录数量超过限制，正在拆分：${directories.map((item) => item.name).slice(0, 4).join("、")}${directories.length > 4 ? "…" : ""}`);
    if (directories.length > 1) {
      const middle = Math.ceil(directories.length / 2);
      await this._transferDirectories(directories.slice(0, middle), dest, stats, depth, seen);
      await this._transferDirectories(directories.slice(middle), dest, stats, depth, seen);
      return;
    }
    const directory = directories[0];
    if (depth >= this.maxDepth) {
      throw new PanError(`目录「${directory.name}」嵌套层级超过 ${this.maxDepth} 层，已停止拆分以避免无限请求`, { kind: "limit" });
    }
    const sourcePath = normalizePath(directory.sourcePath || joinPath(this.shareRoot, directory.name));
    const visitKey = `${directory.id}@${sourcePath}`;
    if (seen.has(visitKey)) throw new PanError(`目录「${directory.name}」出现循环引用，已停止拆分`, { kind: "limit" });
    seen.add(visitKey);
    const children = await this.listShareDirectory(sourcePath);
    if (!children.length) {
      throw new PanError(`目录「${directory.name}」超过限制但无法继续展开，请直接在网盘网页端手动保存`, { kind: "limit" });
    }
    if (children.length === 1 && children[0].isDirectory && (children[0].id === directory.id || children[0].name === directory.name)) {
      throw new PanError(`目录「${directory.name}」的列表发生自引用，无法继续拆分；请改用网盘网页端手动保存`, { kind: "limit" });
    }
    const childDest = joinPath(dest, directory.name);
    await this.ensureDirectory(childDest);
    const childDirs = children.filter((item) => item.isDirectory);
    const childFiles = children.filter((item) => !item.isDirectory);
    if (childDirs.length) await this._transferDirectories(childDirs, childDest, stats, depth + 1, seen);
    if (childFiles.length) await this._transferFiles(childFiles, childDest, stats);
  }

  async transfer({ key, password, destination }) {
    this.authParams();
    this.bdstoken = "";
    this.randsk = "";
    const dest = normalizePath(destination);
    const data = await this.loadShare(key, password || "");
    this.progress(`已读取分享：${data.directories.length} 个目录、${data.files.length} 个文件`);
    const stats = { files: 0, directories: 0, destination: dest };
    if (data.directories.length) {
      const roots = data.directories.map((item) => ({
        ...item, sourcePath: item.sourcePath || joinPath(data.shareRoot, item.name)
      }));
      await this._transferDirectories(roots, dest, stats);
    }
    if (data.files.length) await this._transferFiles(data.files, dest, stats);
    return { ...stats, title: data.title, message: `已提交 ${stats.directories} 个目录、${stats.files} 个文件` };
  }
}

class QuarkLikeProvider {
  constructor(kind, ctx = {}) {
    this.id = kind;
    this.name = PROVIDER_LABEL[kind];
    this.http = ctx.http;
    this.token = ctx.token || createCancelToken();
    this.progress = ctx.onProgress || (() => {});
    this.retries = ctx.retries ?? 4;
    this.retryBaseDelay = ctx.retryBaseDelay ?? 1200;
    this.taskInterval = ctx.taskInterval ?? 900;
    this.saveBatchSize = ctx.saveBatchSize || 50;
    this.kind = kind;
    this.uc = kind === "uc";
    this.base = this.uc ? "https://pc-api.uc.cn" : "https://drive-pc.quark.cn";
    this.pr = this.uc ? "UCBrowser" : "ucpro";
    this.referer = this.uc ? "https://drive.uc.cn/" : "https://pan.quark.cn/";
    this.driveId = "0";
  }

  query(extra = {}) {
    const params = new URLSearchParams({ pr: this.pr, fr: "pc", uc_param_str: "", ...extra });
    return params.toString();
  }

  async requestJson(path, options = {}) {
    return withRetry(async () => {
      const method = options.method || "GET";
      const url = `${this.base}${path}${options.query ? `?${options.query}` : ""}`;
      const response = await this.http.request(url, {
        method, token: this.token,
        headers: {
          Accept: "application/json, text/plain, */*", Referer: this.referer,
          ...(options.body !== undefined ? { "Content-Type": "application/json;charset=UTF-8" } : {}),
          ...(options.headers || {})
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined
      });
      let data;
      try { data = JSON.parse(response.text); } catch (_) {
        throw new PanError(`${this.name}接口返回了非 JSON 数据，登录可能已失效`, { kind: "parse", retryable: true });
      }
      const status = Number(data.status ?? 200);
      if (data.code !== undefined && Number(data.code) !== 0 && Number(data.code) !== 200 && status === 200) {
        throw this.apiError(data);
      }
      if (status !== 200 && status !== 0) throw this.apiError(data);
      return data;
    }, { retries: this.retries, token: this.token, progress: this.progress, baseDelay: this.retryBaseDelay, maxDelay: 30000 });
  }

  apiError(data) {
    const message = serverMessage(data, `${this.name}返回错误`);
    const code = data.code ?? data.status;
    let kind = "api";
    let retryable = false;
    if (/require login|not login|登录|guest|未登录|授权/i.test(message)) kind = "auth";
    else if (/容量|capacity|space is not enough|空间不足/i.test(message)) kind = "capacity";
    else if (/频繁|请求过快|rate.?limit|too many|稍后|frequen/i.test(message)) { kind = "rateLimit"; retryable = true; }
    else if (/提取码|访问码|passcode|password|密码|share.*invalid|分享.*失效/i.test(message)) kind = "password";
    return new PanError(message, { kind, code, retryable });
  }

  // 夸克和 UC 的分享接口结构接近，但 token 的取法不同，旧版 UC 可能仍使用 token 接口。
  async getStoken(key, password) {
    const passcode = password || "";
    const body = { pwd_id: key, passcode };
    let data = null;
    if (this.uc) {
      try {
        const detail = await this.requestJson("/1/clouddrive/share/sharepage/v2/detail", {
          method: "POST", query: `pr=${this.pr}&fr=pc`, body, headers: { Referer: "https://drive.uc.cn/" }
        });
        const tokenInfo = pick(detail.data, ["token_info"]) || detail.data;
        const stoken = pick(tokenInfo, ["stoken"]);
        if (stoken) return String(stoken).replace(/ /g, "+");
      } catch (error) {
        if (error && (error.kind === "cancelled" || error.kind === "password")) throw error;
      }
    }
    data = await this.requestJson("/1/clouddrive/share/sharepage/token", {
      method: "POST", query: this.query(), body,
      headers: this.uc ? { Referer: "https://drive.uc.cn/" } : undefined
    });
    const stoken = pick(data.data, ["stoken"]);
    if (!stoken) throw new PanError("未能获取夸克分享访问令牌，请检查提取码或链接是否有效", { kind: "password" });
    return this.uc ? String(stoken).replace(/ /g, "+") : String(stoken).replace(/\+/g, "-").replace(/\//g, "_");
  }

  async getDetail(key, stoken) {
    const items = [];
    let shareStoken = stoken;
    for (let page = 1; page <= 500; page += 1) {
      const query = this.query({
        pwd_id: key, stoken: shareStoken, pdir_fid: "0", force: "0", _page: String(page), _size: "100",
        _fetch_banner: "0", _fetch_share: "1", _fetch_total: "1", _sort: "file_type:asc,updated_at:desc"
      });
      const response = await this.requestJson("/1/clouddrive/share/sharepage/detail", { query });
      const data = response.data || {};
      shareStoken = String(pick(data, ["share_stoken", "stoken"]) || shareStoken);
      const list = Array.isArray(data.list) ? data.list : [];
      for (const raw of list) {
        const item = normalizeQuarkItem(raw);
        if (item) items.push(item);
      }
      const total = Number(pick(data, ["_total", "total"]) ?? pick(data.metadata || {}, ["_total", "total"])) || 0;
      if (list.length < 100 || (total && items.length >= total)) break;
    }
    const dedup = new Map();
    for (const item of items) if (!dedup.has(item.id)) dedup.set(item.id, item);
    if (!dedup.size) throw new PanError("分享为空，或没有可保存的内容", { kind: "notFound" });
    return { items: [...dedup.values()], stoken: shareStoken, title: "" };
  }

  async listChildItems(parentFid) {
    const items = [];
    const seen = new Set();
    let total = 0;
    for (let page = 1; page <= 100; page += 1) {
      const listQuery = this.query({
        pdir_fid: parentFid, _page: String(page), _size: "100", _fetch_total: "1", _fetch_sub_dirs: "0", _sort: "file_type:asc,updated_at:desc"
      });
      const listed = await this.requestJson("/1/clouddrive/file/sort", { query: listQuery });
      const data = listed.data || {};
      const list = Array.isArray(data.list) ? data.list : [];
      total = Number(pick(data, ["_total", "total"]) ?? pick(listed.metadata || {}, ["_total", "total"])) || total;
      for (const raw of list) {
        const item = normalizeQuarkItem(raw, parentFid);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      if (list.length < 100 || (total && items.length >= total)) break;
    }
    return items;
  }

  async findChildItem(parentFid, name) {
    for (let page = 1; page <= 100; page += 1) {
      const listQuery = this.query({
        pdir_fid: parentFid, _page: String(page), _size: "100", _fetch_total: "1", _fetch_sub_dirs: "0", _sort: "file_type:asc,updated_at:desc"
      });
      const listed = await this.requestJson("/1/clouddrive/file/sort", { query: listQuery });
      const list = Array.isArray(listed.data?.list) ? listed.data.list : [];
      const found = list.map((raw) => normalizeQuarkItem(raw, parentFid)).filter(Boolean).find((item) => item.name === name);
      if (found || list.length < 100) return found || null;
    }
    return null;
  }

  // 供保存目录的 Tab 补全使用：把用户目录路径解析为 fid，再只返回子目录名称。
  async listDirectories(path) {
    const target = normalizePath(path);
    let parent = "0";
    for (const part of pathSegments(target)) {
      const found = await this.findChildItem(parent, part);
      if (!found || !found.isDirectory) return [];
      parent = found.id;
    }
    const children = await this.listChildItems(parent);
    return [...new Set(children.filter((item) => item.isDirectory).map((item) => item.name))].filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" }));
  }

  async ensureDirectory(path) {
    const target = normalizePath(path);
    let parent = "0";
    for (const part of pathSegments(target)) {
      const found = await this.findChildItem(parent, part);
      if (found) {
        if (!found.isDirectory) throw new PanError(`保存目录中的「${part}」已是文件，请更换目录`, { kind: "input" });
        parent = found.id;
        continue;
      }
      const created = await this.requestJson("/1/clouddrive/file", {
        method: "POST", query: this.query(),
        body: { pdir_fid: parent, file_name: part, dir_path: "", dir_init_lock: false }
      });
      const fid = pick(created.data || {}, ["fid", "file_id", "id"]);
      if (!fid) throw new PanError(`创建保存目录「${part}」失败`, { kind: "api" });
      parent = String(fid);
    }
    return parent;
  }

  async waitTask(taskId) {
    for (let index = 0; index < 90; index += 1) {
      this.token.throwIfCancelled();
      const query = this.query({ task_id: String(taskId), ...(this.uc ? { retry_index: String(index) } : {}) });
      const response = await this.requestJson("/1/clouddrive/task", { query });
      const data = response.data || {};
      const status = Number(data.status);
      if (status === 2 || data.finish === true) return data;
      if (data.err_msg || data.error_msg) {
        const text = serverMessage(data, `${this.name}保存任务失败`);
        throw new PanError(text, { kind: /容量|capacity/i.test(text) ? "capacity" : "api", code: data.status });
      }
      await sleep(this.taskInterval + Math.min(index * 150, 1700), this.token);
    }
    throw new PanError(`${this.name}保存任务等待超时，请先到网盘中确认是否已保存，避免重复提交`, { kind: "timeout" });
  }

  async saveBatch(items, key, stoken, destFid) {
    const response = await this.requestJson("/1/clouddrive/share/sharepage/save", {
      method: "POST",
      query: this.query({ entry: "update_share" }),
      body: {
        fid_list: items.map((item) => item.id),
        fid_token_list: items.map((item) => item.shareToken),
        to_pdir_fid: destFid, pwd_id: key, stoken, pdir_fid: "0", scene: "link"
      }
    });
    const data = response.data || {};
    if (data.task_id) return this.waitTask(data.task_id);
    if (data.finish === true || Number(data.status) === 2) return data;
    // 仅显式成功信号才算保存成功，避免把已受理但尚未完成的任务误报为成功。
    if (Number(response.code) === 0 && Array.isArray(data.save_as?.save_as_top_fids)) return data;
    throw new PanError(`${this.name}未返回保存任务编号，无法确认是否成功`, { kind: "api" });
  }

  async transfer({ key, password, destination }) {
    const dest = normalizePath(destination);
    const stoken = await this.getStoken(key, password || "");
    const detail = await this.getDetail(key, stoken);
    const destFid = dest === "/" ? "0" : await this.ensureDirectory(dest);
    this.progress(`已读取分享：${detail.items.length} 个顶层项目，正在保存…`);
    let submitted = 0;
    for (let index = 0; index < detail.items.length; index += this.saveBatchSize) {
      const batch = detail.items.slice(index, index + this.saveBatchSize);
      await this.saveBatch(batch, key, detail.stoken, destFid);
      submitted += batch.length;
      if (detail.items.length > this.saveBatchSize) this.progress(`已保存 ${submitted}/${detail.items.length} 个项目`);
    }
    return { items: submitted, destination: dest, message: `已保存 ${submitted} 个项目` };
  }
}

function createProvider(id, ctx = {}) {
  if (id === "baidu") return new BaiduProvider(ctx);
  if (id === "quark" || id === "uc") return new QuarkLikeProvider(id, ctx);
  throw new PanError(`暂不支持 ${id}`, { kind: "unsupported" });
}


// ---------- runner.js ----------
// Batch orchestration is kept free of DOM code so it can be exercised with a fake HTTP transport.

function friendlyTaskError(error) {
  if (error instanceof PanError) {
    const advice = {
      auth: "请先在对应网盘官网登录，再回到脚本页面重试。",
      password: "请核对提取码；如仍失败，分享可能已更新或失效，请重新获取分享链接。",
      verification: "请先在浏览器里打开该分享并完成验证，再回来重试。",
      capacity: "请清理网盘空间或更换保存目录。",
      limit: "可尝试减少单次链接数量或使用网盘网页端手动保存。",
      parse: "可刷新分享页面或稍后重试；如仍失败，可能是网盘页面结构更新。"
    }[error.kind];
    return advice ? `${error.message} ${advice}` : error.message;
  }
  return error && error.message ? error.message : String(error);
}

/**
 * 顺序处理分享链接：单个失败不会中断其它任务；停止时未开始的任务标记为 cancelled。
 * onEvent 事件：task-start / progress / task-success / task-error / task-cancelled。
 */
async function runBatch(entries, options = {}) {
  const token = options.token || createCancelToken();
  const onEvent = typeof options.onEvent === "function" ? options.onEvent : () => {};
  const results = new Array(entries.length);
  const providerOptions = { ...(options.providerOptions || {}) };
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (token.cancelled) {
      results[index] = { id: entry.id, entry, status: "cancelled", message: token.reason || "已停止" };
      onEvent({ type: "task-cancelled", index, entry, message: results[index].message });
      continue;
    }
    onEvent({ type: "task-start", index, entry });
    try {
      const provider = (options.createProvider || createProvider)(entry.provider, {
        ...providerOptions,
        http: options.http,
        retries: options.retries,
        batchSize: options.batchSize,
        token,
        onProgress(message) { onEvent({ type: "progress", index, entry, message: String(message || "") }); }
      });
      const result = await provider.transfer({
        key: entry.key, password: entry.password || "", destination: options.destination || "/网盘链接批存"
      });
      results[index] = { id: entry.id, entry, status: "success", message: result.message || "保存完成", detail: result };
      onEvent({ type: "task-success", index, entry, message: results[index].message, detail: result });
    } catch (error) {
      if (token.cancelled || (error instanceof PanError && error.kind === "cancelled")) {
        results[index] = { id: entry.id, entry, status: "cancelled", message: token.reason || "已停止" };
        onEvent({ type: "task-cancelled", index, entry, message: results[index].message });
      } else {
        results[index] = { id: entry.id, entry, status: "error", message: friendlyTaskError(error), error };
        onEvent({ type: "task-error", index, entry, message: results[index].message, error });
      }
    }
  }
  return results;
}


// ---------- ui.js ----------
// Floating Shadow-DOM panel. All user-visible text is inserted with textContent.

const PANEL_CSS = `
:host {
  all: initial; color-scheme: light;
  --nbs-font: "Inter", "SF Pro Text", "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  --nbs-surface: #ffffff;
  --nbs-surface-muted: #f7f9fc;
  --nbs-surface-strong: #eef2f7;
  --nbs-hover: #f2f4f7;
  --nbs-border: #e4e9f1;
  --nbs-border-strong: #cfd8e6;
  --nbs-border-hover: #aebbd0;
  --nbs-text: #101828;
  --nbs-text-2: #475467;
  --nbs-text-3: #667085;
  --nbs-placeholder: #7e8b9f;
  --nbs-primary: #2563eb;
  --nbs-primary-hover: #1d4ed8;
  --nbs-primary-alt: #1d4ed8;
  --nbs-primary-soft: #eff6ff;
  --nbs-primary-border: #bfdbfe;
  --nbs-focus: rgba(37, 99, 235, .18);
  --nbs-success: #067647;
  --nbs-success-solid: #12b76a;
  --nbs-success-bg: #ecfdf3;
  --nbs-success-border: #abefc6;
  --nbs-success-surface: #f6fef9;
  --nbs-danger: #b42318;
  --nbs-danger-solid: #f04438;
  --nbs-danger-bg: #fef3f2;
  --nbs-danger-border: #fecdca;
  --nbs-danger-surface: #fffbfa;
  --nbs-warning: #b54708;
  --nbs-warning-solid: #f79009;
  --nbs-warning-bg: #fffaeb;
  --nbs-warning-border: #fedf89;
  --nbs-neutral-bg: #eef2f6;
  --nbs-neutral-dot: #98a2b3;
  --nbs-cta: #2563eb;
  --nbs-cta-hover: #1d4ed8;
  --nbs-cta-shadow: 0 1px 2px rgba(16,24,40,.08), 0 6px 14px -5px rgba(37,99,235,.45);
  --nbs-head-glow-1: rgba(37, 99, 235, .11);
  --nbs-head-glow-2: rgba(8, 145, 178, .08);
  --nbs-logo-grad: linear-gradient(140deg, #2563eb 0%, #0891b2 100%);
  --nbs-launcher-grad: linear-gradient(135deg, #1677ff 0%, #2563eb 44%, #0891b2 100%);
  --nbs-launcher-shadow: 0 12px 28px rgba(37,99,235,.30), 0 2px 6px rgba(15,23,42,.16);
  --nbs-shadow: 0 28px 72px -22px rgba(16,24,40,.28), 0 10px 24px -14px rgba(16,24,40,.18);
}
:host([data-theme="dark"]) {
  color-scheme: dark;
  --nbs-surface: #111827;
  --nbs-surface-muted: #151f2e;
  --nbs-surface-strong: #1c293b;
  --nbs-hover: #202d40;
  --nbs-border: #273449;
  --nbs-border-strong: #34455e;
  --nbs-border-hover: #4a5d78;
  --nbs-text: #f2f5fa;
  --nbs-text-2: #c5d0df;
  --nbs-text-3: #93a4ba;
  --nbs-placeholder: #7d8ea5;
  --nbs-primary: #6ea8ff;
  --nbs-primary-hover: #8bbcff;
  --nbs-primary-alt: #93c5fd;
  --nbs-primary-soft: rgba(59,130,246,.14);
  --nbs-primary-border: rgba(96,165,250,.32);
  --nbs-focus: rgba(110,168,255,.22);
  --nbs-success: #6ce9a6;
  --nbs-success-solid: #32d583;
  --nbs-success-bg: rgba(18,183,106,.13);
  --nbs-success-border: rgba(50,213,131,.28);
  --nbs-success-surface: rgba(18,183,106,.06);
  --nbs-danger: #fda29b;
  --nbs-danger-solid: #f97066;
  --nbs-danger-bg: rgba(240,68,56,.13);
  --nbs-danger-border: rgba(249,112,102,.28);
  --nbs-danger-surface: rgba(240,68,56,.06);
  --nbs-warning: #fec84b;
  --nbs-warning-solid: #fdb022;
  --nbs-warning-bg: rgba(247,144,9,.13);
  --nbs-warning-border: rgba(253,176,34,.28);
  --nbs-neutral-bg: rgba(148,163,184,.14);
  --nbs-neutral-dot: #8492a6;
  --nbs-cta: #3b82f6;
  --nbs-cta-hover: #2563eb;
  --nbs-cta-shadow: 0 1px 2px rgba(0,0,0,.25), 0 6px 16px -5px rgba(59,130,246,.48);
  --nbs-head-glow-1: rgba(59,130,246,.20);
  --nbs-head-glow-2: rgba(6,182,212,.11);
  --nbs-logo-grad: linear-gradient(140deg, #3b82f6 0%, #0891b2 100%);
  --nbs-launcher-grad: linear-gradient(135deg, #2f7df6 0%, #2563eb 44%, #0891b2 100%);
  --nbs-launcher-shadow: 0 12px 28px rgba(0,0,0,.42), 0 2px 8px rgba(37,99,235,.35);
  --nbs-shadow: 0 30px 80px -20px rgba(0,0,0,.65), 0 12px 28px -16px rgba(0,0,0,.5);
}
*, *::before, *::after { box-sizing: border-box; }
button, input, textarea { font: inherit; }
button { -webkit-tap-highlight-color: transparent; }
[hidden] { display: none !important; }
.launcher {
  position: fixed; right: 24px; bottom: 24px; z-index: 2147483647;
  display: flex; align-items: center; gap: 8px; height: 50px; padding: 0 16px 0 14px;
  border: 1px solid rgba(255,255,255,.18); border-radius: 999px; cursor: pointer;
  color: #fff; background: var(--nbs-launcher-grad); box-shadow: var(--nbs-launcher-shadow);
  font: 650 14.5px/1 var(--nbs-font); letter-spacing: .1px;
  transition: transform .18s cubic-bezier(.2,.8,.2,1), box-shadow .18s ease, filter .18s ease;
}
.launcher:hover { transform: translateY(-2px); filter: brightness(1.04); box-shadow: 0 16px 34px rgba(37,99,235,.38), 0 3px 8px rgba(15,23,42,.18); }
.launcher:active { transform: translateY(0) scale(.98); }
.launcher svg { width: 21px; height: 21px; }
.launcher .badge {
  min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px;
  display: inline-flex; align-items: center; justify-content: center;
  background: rgba(255,255,255,.20); box-shadow: inset 0 0 0 1px rgba(255,255,255,.14);
  font: 700 11.5px/1 var(--nbs-font); font-variant-numeric: tabular-nums;
}
.launcher:focus-visible, button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--nbs-primary); outline-offset: 2px; }
.panel {
  position: fixed; right: 24px; bottom: 88px; z-index: 2147483647;
  width: 476px; max-width: calc(100vw - 24px); max-height: calc(100vh - 112px);
  display: flex; flex-direction: column; overflow: hidden;
  color: var(--nbs-text); background: var(--nbs-surface);
  border: 1px solid var(--nbs-border); border-radius: 20px;
  box-shadow: var(--nbs-shadow), 0 0 0 1px rgba(16,24,40,.03);
  font: 14px/1.55 var(--nbs-font); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
  animation: nbs-pop .22s cubic-bezier(.2,.8,.2,1);
}
.head {
  flex: none; display: flex; align-items: center; gap: 12px; padding: 17px 16px 16px 18px;
  background:
    radial-gradient(120% 150% at 0% 0%, var(--nbs-head-glow-1), transparent 54%),
    radial-gradient(100% 130% at 100% 0%, var(--nbs-head-glow-2), transparent 58%),
    var(--nbs-surface);
  border-bottom: 1px solid var(--nbs-border);
}
.brand { flex: 1; min-width: 0; display: flex; align-items: center; gap: 11px; }
.logo {
  flex: none; width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center;
  background: var(--nbs-logo-grad); color: #fff;
  box-shadow: 0 8px 18px -8px rgba(37,99,235,.65), inset 0 1px 0 rgba(255,255,255,.24);
}
.logo svg { width: 23px; height: 23px; }
.titles { flex: 1; min-width: 0; }
.title { color: var(--nbs-text); font-size: 16px; font-weight: 650; letter-spacing: .1px; line-height: 1.35; white-space: nowrap; }
.sub { margin-top: 2px; color: var(--nbs-text-3); font-size: 11.5px; line-height: 1.5; }
.head-actions { flex: none; display: flex; align-items: center; gap: 5px; align-self: flex-start; }
.theme-btn {
  height: 31px; padding: 0 9px; display: inline-flex; align-items: center; gap: 5px;
  border: 1px solid var(--nbs-border); border-radius: 9px; cursor: pointer;
  color: var(--nbs-text-2); background: var(--nbs-surface-muted); font-size: 11.5px; font-weight: 550;
  transition: background .15s ease, border-color .15s ease, color .15s ease;
}
.theme-btn:hover { background: var(--nbs-hover); border-color: var(--nbs-border-strong); color: var(--nbs-text); }
.theme-icon { width: 14px; height: 14px; display: inline-flex; }
.theme-icon svg { width: 14px; height: 14px; }
.icon-btn {
  flex: none; width: 31px; height: 31px; padding: 0; border-radius: 9px; border: 1px solid transparent;
  cursor: pointer; color: var(--nbs-text-3); background: transparent; display: grid; place-items: center;
  transition: background .15s ease, color .15s ease;
}
.icon-btn svg { width: 16px; height: 16px; }
.icon-btn:hover { background: var(--nbs-hover); color: var(--nbs-text); }
.body {
  flex: 1; min-height: 0; overflow-y: auto; padding: 16px 18px 10px;
  scrollbar-width: thin; scrollbar-color: var(--nbs-border-strong) transparent;
}
.body::-webkit-scrollbar, .task-list::-webkit-scrollbar { width: 6px; }
.body::-webkit-scrollbar-thumb, .task-list::-webkit-scrollbar-thumb { background: var(--nbs-border-strong); border-radius: 999px; }
.body::-webkit-scrollbar-track, .task-list::-webkit-scrollbar-track { background: transparent; }
.field-label { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 7px; color: var(--nbs-text-2); font-size: 12px; font-weight: 650; letter-spacing: .1px; }
.field-label small { color: var(--nbs-text-3); font-weight: 400; font-size: 11px; white-space: nowrap; }
.composer {
  position: relative; border: 1px solid var(--nbs-border-strong); border-radius: 14px;
  background: var(--nbs-surface-muted); overflow: hidden;
  transition: border-color .16s ease, box-shadow .16s ease, background .16s ease;
}
.composer:hover { border-color: var(--nbs-border-hover); }
.composer:focus-within { background: var(--nbs-surface); border-color: var(--nbs-primary); box-shadow: 0 0 0 4px var(--nbs-focus); }
.composer:has(textarea:disabled) { opacity: .62; }
.composer textarea {
  display: block; width: 100%; height: 138px; min-height: 108px; max-height: 260px; resize: vertical;
  padding: 12px 14px 4px; border: 0; outline: none; box-shadow: none;
  color: var(--nbs-text); background: transparent; caret-color: var(--nbs-primary);
  font: 400 13px/1.65 var(--nbs-font);
}
.composer textarea::placeholder, .text-input::placeholder, .dest-row input::placeholder { color: var(--nbs-placeholder); opacity: 1; }
.composer-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 1px 12px 9px 13px; color: var(--nbs-text-3); font-size: 11px; line-height: 1.6; user-select: none; }
.composer-hint { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.kbd {
  min-width: 19px; padding: 0 5px; display: inline-flex; justify-content: center;
  border: 1px solid var(--nbs-border); border-bottom-color: var(--nbs-border-strong);
  border-radius: 5px; background: var(--nbs-surface); color: var(--nbs-text-2);
  font: 550 10px/1.65 var(--nbs-font); box-shadow: 0 1px 0 var(--nbs-border);
}
.char-count { flex: none; font-variant-numeric: tabular-nums; white-space: nowrap; }
.text-input {
  width: 100%; color: var(--nbs-text); background: var(--nbs-surface); border: 1px solid var(--nbs-border-strong); border-radius: 10px;
  padding: 8px 11px; font: 400 12.5px/1.5 var(--nbs-font);
  transition: border-color .15s ease, box-shadow .15s ease, background .15s ease;
}
.text-input:hover { border-color: var(--nbs-border-hover); }
.text-input:focus { outline: none; border-color: var(--nbs-primary); box-shadow: 0 0 0 3px var(--nbs-focus); }
.hint { margin-top: 7px; color: var(--nbs-text-3); font-size: 11.5px; line-height: 1.55; }
.preview {
  display: flex; align-items: flex-start; gap: 8px; margin-top: 10px; padding: 9px 11px;
  border-radius: 11px; background: var(--nbs-primary-soft); border: 1px solid var(--nbs-primary-border);
  color: var(--nbs-primary-alt); font-size: 12px; line-height: 1.55;
}
.preview::before { content: ""; flex: none; width: 6px; height: 6px; margin-top: 6px; border-radius: 50%; background: currentColor; box-shadow: 0 0 0 3px var(--nbs-focus); }
.preview.empty { color: var(--nbs-text-3); background: var(--nbs-surface-muted); border-color: var(--nbs-border); }
.preview.empty::before { background: var(--nbs-neutral-dot); box-shadow: none; }
.preview.unsupported { color: var(--nbs-warning); background: var(--nbs-warning-bg); border-color: var(--nbs-warning-border); margin-top: 8px; }
.pwd-list { margin-top: 9px; display: grid; gap: 7px; }
.pwd-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 10px; background: var(--nbs-surface-muted); border: 1px solid var(--nbs-border); border-radius: 11px; }
.pwd-row .who { flex: 1; min-width: 0; color: var(--nbs-text-2); font-size: 12px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.pwd-row input { width: 106px; flex: none; padding: 6px 8px; background: var(--nbs-surface); font-size: 12px; text-align: center; letter-spacing: .6px; }
.tag { flex: none; display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 6px; font: 650 10.5px/1.55 var(--nbs-font); white-space: nowrap; }
.tag.baidu { color: #175cd3; background: #eff8ff; }
.tag.quark { color: #5925dc; background: #f4f3ff; }
.tag.uc { color: #b93815; background: #fff4ed; }
:host([data-theme="dark"]) .tag.baidu { color: #93c5fd; background: rgba(59,130,246,.16); }
:host([data-theme="dark"]) .tag.quark { color: #c4b5fd; background: rgba(139,92,246,.17); }
:host([data-theme="dark"]) .tag.uc { color: #fdba74; background: rgba(249,115,22,.15); }
.dest-label { margin-top: 14px; }
.dest-field { position: relative; }
.dest-row {
  display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 12px;
  background: var(--nbs-surface-muted); border: 1px solid var(--nbs-border-strong); border-radius: 12px;
  transition: border-color .16s ease, box-shadow .16s ease, background .16s ease;
}
.dest-row:hover { border-color: var(--nbs-border-hover); }
.dest-row:focus-within { background: var(--nbs-surface); border-color: var(--nbs-primary); box-shadow: 0 0 0 3px var(--nbs-focus); }
.dest-row .prefix { flex: none; display: inline-flex; color: var(--nbs-text-3); }
.dest-row:focus-within .prefix { color: var(--nbs-primary); }
.dest-row .prefix svg { width: 16px; height: 16px; }
.dest-row input {
  flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: none; box-shadow: none;
  color: var(--nbs-text); background: transparent; font: 500 13px/1.5 var(--nbs-font);
}
.dest-row input:focus, .dest-row input:focus-visible { border: 0; outline: none; box-shadow: none; }
.dest-hint { flex: none; display: inline-flex; align-items: center; gap: 4px; color: var(--nbs-text-3); font-size: 10.5px; line-height: 1.5; white-space: nowrap; user-select: none; }
.dest-hint .kbd { min-width: 23px; padding: 0 5px; font-size: 9.5px; line-height: 1.65; }
.dest-menu {
  margin-top: 6px; padding: 5px; background: var(--nbs-surface); border: 1px solid var(--nbs-border);
  border-radius: 12px; box-shadow: 0 12px 24px -16px rgba(16,24,40,.28);
}
:host([data-theme="dark"]) .dest-menu { box-shadow: 0 14px 28px -16px rgba(0,0,0,.7); }
.dest-menu-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 7px 5px; color: var(--nbs-text-3); font-size: 10.5px; line-height: 1.5; }
.dest-menu-head span:last-child { flex: none; font-variant-numeric: tabular-nums; }
.dest-menu-list { display: grid; gap: 2px; max-height: 166px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--nbs-border-strong) transparent; }
.dest-option {
  display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 5px 8px;
  border: 0; border-radius: 8px; cursor: pointer; text-align: left; color: var(--nbs-text-2);
  background: transparent; font: 500 12.5px/1.5 var(--nbs-font);
  transition: background .12s ease, color .12s ease;
}
.dest-option:hover, .dest-option.active { background: var(--nbs-primary-soft); color: var(--nbs-primary-alt); }
.dest-option svg { flex: none; width: 15px; height: 15px; color: var(--nbs-text-3); }
.dest-option.active svg { color: var(--nbs-primary); }
.dest-option-name { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.dest-option-mark { flex: none; margin-left: auto; color: var(--nbs-text-3); font-size: 10px; font-weight: 400; white-space: nowrap; }
.dest-menu-status { padding: 8px 8px 9px; color: var(--nbs-text-3); font-size: 11.5px; line-height: 1.55; }
.dest-menu-status.error { color: var(--nbs-danger); }
.dest-menu-foot { margin-top: 5px; padding: 6px 7px 2px; border-top: 1px solid var(--nbs-border); color: var(--nbs-text-3); font-size: 10.5px; line-height: 1.5; }
.task-area { margin-top: 15px; padding-top: 13px; border-top: 1px solid var(--nbs-border); }
.summary { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; color: var(--nbs-text-3); font-size: 12px; }
.summary strong { color: var(--nbs-text-2); font-weight: 600; text-align: right; }
.task-list { display: grid; gap: 7px; max-height: 232px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--nbs-border-strong) transparent; padding-right: 1px; }
.task {
  display: grid; grid-template-columns: 20px minmax(0,1fr) auto; column-gap: 9px; align-items: start;
  padding: 9px 10px; border: 1px solid var(--nbs-border); border-radius: 12px; background: var(--nbs-surface-muted);
  transition: border-color .2s ease, background .2s ease;
}
.task.running { border-color: var(--nbs-primary-border); background: var(--nbs-primary-soft); }
.task.success { border-color: var(--nbs-success-border); background: var(--nbs-success-surface); }
.task.error { border-color: var(--nbs-danger-border); background: var(--nbs-danger-surface); }
.dot { position: relative; width: 20px; height: 20px; margin-top: 0; border-radius: 50%; background: var(--nbs-neutral-bg); color: var(--nbs-neutral-dot); display: grid; place-items: center; flex: none; }
.dot::before, .dot::after { content: ""; position: absolute; display: block; }
.dot::before { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.task.running .dot { color: var(--nbs-primary); background: var(--nbs-primary-border); }
.task.running .dot::before { width: 10px; height: 10px; border-radius: 50%; background: transparent; border: 1.8px solid currentColor; border-top-color: transparent; animation: nbs-spin .75s linear infinite; }
.task.success .dot { color: var(--nbs-success-solid); background: var(--nbs-success-bg); }
.task.success .dot::before { width: 4px; height: 8px; border-radius: 0; background: transparent; border: solid currentColor; border-width: 0 1.8px 1.8px 0; transform: translateY(-1px) rotate(45deg); }
.task.error .dot { color: var(--nbs-danger-solid); background: var(--nbs-danger-bg); }
.task.error .dot::before { width: 9px; height: 1.7px; border-radius: 2px; background: currentColor; transform: rotate(45deg); }
.task.error .dot::after { width: 9px; height: 1.7px; border-radius: 2px; background: currentColor; transform: rotate(-45deg); }
.task.cancelled .dot { color: var(--nbs-neutral-dot); background: var(--nbs-neutral-bg); }
.task.cancelled .dot::before { width: 8px; height: 1.7px; border-radius: 2px; background: currentColor; }
.task-main { min-width: 0; }
.task-name { display: flex; align-items: center; gap: 6px; color: var(--nbs-text); font-size: 12.5px; font-weight: 550; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.task-name .key { color: var(--nbs-text-3); font-family: ui-monospace, "SFMono-Regular", Consolas, monospace; font-size: 10.5px; font-weight: 400; overflow: hidden; text-overflow: ellipsis; }
.task-msg { margin-top: 3px; color: var(--nbs-text-2); font-size: 11.5px; line-height: 1.55; word-break: break-word; }
.task.error .task-msg { color: var(--nbs-danger); }
.task.success .task-msg { color: var(--nbs-success); }
.task-state { padding: 1px 7px; border-radius: 999px; background: var(--nbs-neutral-bg); color: var(--nbs-text-3); font-size: 10.5px; font-weight: 600; line-height: 1.65; white-space: nowrap; margin-top: 1px; }
.task.running .task-state { color: var(--nbs-primary-alt); background: var(--nbs-surface); }
.task.success .task-state { color: var(--nbs-success); background: var(--nbs-success-bg); }
.task.error .task-state { color: var(--nbs-danger); background: var(--nbs-danger-bg); }
.task.cancelled .task-state { color: var(--nbs-text-3); background: var(--nbs-neutral-bg); }
@keyframes nbs-pulse { 50% { opacity: .45; transform: scale(.86); } }
@keyframes nbs-spin { to { transform: rotate(360deg); } }
@keyframes nbs-pop { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
.panel-footer { flex: none; border-top: 1px solid var(--nbs-border); background: var(--nbs-surface); }
.foot { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 12px 18px 9px; }
button.action {
  min-height: 38px; border: 1px solid transparent; border-radius: 10px; padding: 0 15px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; white-space: nowrap;
  font: 600 13px/1 var(--nbs-font); letter-spacing: .1px;
  transition: transform .12s ease, background .15s ease, border-color .15s ease, box-shadow .15s ease, opacity .15s ease;
}
button.action:active:not(:disabled) { transform: scale(.985); }
button.action:disabled { opacity: .45; cursor: not-allowed; box-shadow: none; transform: none; }
.primary { flex: 1; color: #fff; background: var(--nbs-cta); box-shadow: var(--nbs-cta-shadow); }
.primary:hover:not(:disabled) { background: var(--nbs-cta-hover); }
.ghost { color: var(--nbs-text-2); background: var(--nbs-surface-muted); border-color: var(--nbs-border); }
.ghost:hover:not(:disabled) { background: var(--nbs-hover); border-color: var(--nbs-border-strong); color: var(--nbs-text); }
.danger { flex: 1; color: var(--nbs-danger); background: var(--nbs-danger-bg); border-color: var(--nbs-danger-border); }
.danger:hover:not(:disabled) { filter: brightness(.97); }
.warn { color: var(--nbs-warning); background: var(--nbs-warning-bg); border-color: var(--nbs-warning-border); }
.warn:hover:not(:disabled) { filter: brightness(.97); }
.ticker { display: flex; align-items: center; gap: 6px; padding: 0 18px 12px; color: var(--nbs-text-3); font-size: 11px; line-height: 1.5; }
.ticker .shield { flex: none; display: inline-flex; color: var(--nbs-success-solid); }
.ticker .shield svg { width: 13px; height: 13px; }
@media (max-width: 520px) {
  .panel { right: 10px; bottom: 78px; width: calc(100vw - 20px); max-width: none; max-height: calc(100vh - 96px); border-radius: 18px; }
  .launcher { right: 12px; bottom: 14px; }
  .head { padding: 15px 12px 14px 14px; gap: 8px; }
  .logo { width: 36px; height: 36px; border-radius: 11px; }
  .brand { gap: 9px; }
  .title { font-size: 15px; }
  .sub { font-size: 11px; }
  .body { padding: 14px 14px 9px; }
  .foot { padding: 11px 14px 8px; }
  .ticker { padding: 0 14px 11px; }
  .field-label small { display: none; }
}
@media (max-width: 360px) {
  .theme-btn { width: 31px; padding: 0; justify-content: center; }
  .theme-btn .theme-label { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .panel, .launcher, .task.running .dot::before, button.action { animation: none !important; transition: none !important; }
}
`;

const SVG_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.2 18.5h9.5a4.3 4.3 0 00.7-8.54A6.1 6.1 0 005.3 9.2 4.7 4.7 0 007.2 18.5z"/><path d="M12 11.2v5.4m0 0l-2.2-2.2M12 16.6l2.2-2.2"/></svg>';
const ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.5a2 2 0 012-2h4l2 2h7a2 2 0 012 2v7a2 2 0 01-2 2h-13a2 2 0 01-2-2z"/></svg>';
const ICON_LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2.2"/><path d="M8 10V7a4 4 0 018 0v3"/><path d="M12 14.2v2.2"/></svg>';
const THEME_ICONS = {
  auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2.2"/><path d="M8 21h8M12 17v4"/></svg>',
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6L6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 019.8 3.5 8.5 8.5 0 1020.5 14.2z"/></svg>'
};
const THEME_LABELS = { auto: "自动", light: "浅色", dark: "深色" };
const THEME_CYCLE = ["auto", "light", "dark"];

function parseCssColor(value) {
  const match = String(value || "").match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i);
  if (!match) return null;
  let alpha = match[4] === undefined ? 1 : (match[4].endsWith("%") ? parseFloat(match[4]) / 100 : parseFloat(match[4]));
  return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: alpha };
}

function relativeLuminance(color) {
  const channel = (value) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

// 自动模式优先读取页面自身的主题标记和实际背景色，取不到时才回退到系统偏好。
function detectPageTheme() {
  const elements = [document.documentElement, document.body].filter(Boolean);
  const darkHints = new Set(["dark", "night", "darkmode", "dark-mode", "dark-theme", "theme-dark", "is-dark", "app-dark"]);
  const lightHints = new Set(["light", "day", "lightmode", "light-mode", "light-theme", "theme-light", "is-light", "app-light"]);
  for (const element of elements) {
    for (const attribute of ["data-theme", "data-color-mode", "data-color-scheme", "data-mode", "data-appearance"]) {
      const value = String(element.getAttribute(attribute) || "").trim().toLowerCase();
      if (!value) continue;
      if (/dark|night/.test(value)) return "dark";
      if (/light|day/.test(value)) return "light";
    }
    const classes = String(element.getAttribute("class") || "").toLowerCase().split(/\s+/);
    if (classes.some((name) => darkHints.has(name))) return "dark";
    if (classes.some((name) => lightHints.has(name))) return "light";
  }
  let scheme = "";
  for (const element of elements) {
    const style = getComputedStyle(element);
    const color = parseCssColor(style.backgroundColor);
    if (color && color.a >= 0.5) return relativeLuminance(color) < 0.32 ? "dark" : "light";
    const computedScheme = String(style.colorScheme || "").toLowerCase();
    if (!scheme && /\b(dark|light)\b/.test(computedScheme)) scheme = computedScheme;
  }
  const schemes = scheme.split(/\s+/).filter((value) => value === "dark" || value === "light");
  if (schemes.length === 1) return schemes[0];
  try {
    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) return "dark";
  } catch (_) { /* 忽略 */ }
  return "light";
}

function el(tag, attrs = {}, text = "") {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (value === true) node.setAttribute(key, "");
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(key, value);
  }
  if (text) node.textContent = text;
  return node;
}

function entryTitle(entry, index) {
  const raw = String(entry.raw || "").replace(/^https?:\/\//, "").replace(/\?.*$/, "");
  const suffix = entry.key ? entry.key.slice(-8) : "";
  return `${index + 1}. ${PROVIDER_LABEL[entry.provider] || entry.provider} · …${suffix || raw.slice(-14)}`;
}

function mountApp(runtime) {
  const existing = document.getElementById("pan-batch-save-root");
  if (existing) existing.remove();
  const host = el("div", { id: "pan-batch-save-root" });
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = PANEL_CSS;
  shadow.appendChild(style);

  const state = {
    entries: [], unsupported: [], results: [], running: false, token: null,
    destination: "/网盘链接批存", runningIndex: -1, panelOpen: false, tickerTimer: 0, themeMode: "auto"
  };
  try {
    const stored = localStorage.getItem("pan-batch-save:destination");
    if (stored) state.destination = stored;
  } catch (_) { /* 有些网站禁止 localStorage */ }
  try {
    const storedTheme = localStorage.getItem("pan-batch-save:theme");
    if (THEME_CYCLE.includes(storedTheme)) state.themeMode = storedTheme;
  } catch (_) { /* 忽略 */ }

  // ---------- launcher ----------
  const launcher = el("button", { class: "launcher", type: "button", "aria-label": "打开网盘链接批存助手", title: "网盘链接批存助手" });
  launcher.innerHTML = `${SVG_ICON}<span>网盘批存</span><span class="badge" hidden>0</span>`;
  const badge = launcher.querySelector(".badge");
  shadow.appendChild(launcher);

  // ---------- panel skeleton ----------
  const panel = el("section", { class: "panel", role: "dialog", "aria-modal": "false", "aria-label": "网盘链接批存助手", hidden: true });
  const head = el("div", { class: "head" });
  const logo = el("div", { class: "logo" });
  logo.innerHTML = SVG_ICON;
  const titles = el("div", { class: "titles" });
  titles.append(el("div", { class: "title", id: "pan-batch-title" }, "网盘链接批存助手"), el("div", { class: "sub" }, "粘贴分享内容，一次收进你的网盘"));
  const themeBtn = el("button", { class: "theme-btn", type: "button", title: "切换主题" });
  const themeIcon = el("span", { class: "theme-icon" });
  const themeLabel = el("span", { class: "theme-label" }, THEME_LABELS[state.themeMode]);
  themeBtn.append(themeIcon, themeLabel);
  const closeBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "收起面板", title: "收起（Esc）" });
  closeBtn.innerHTML = ICON_CLOSE;
  const headActions = el("div", { class: "head-actions" });
  headActions.append(themeBtn, closeBtn);
  const brand = el("div", { class: "brand" });
  brand.append(logo, titles);
  head.append(brand, headActions);

  const body = el("div", { class: "body" });
  const inputLabel = el("label", { class: "field-label", for: "pan-batch-input" });
  inputLabel.append(el("span", {}, "分享内容"), el("small", {}, "整段文案 / Markdown / 多条链接"));
  const textarea = el("textarea", {
    id: "pan-batch-input", spellcheck: "false", autocomplete: "off",
    placeholder: "在这里粘贴分享链接或整段文案…\n示例：活动素材 https://pan.baidu.com/s/1xxxx?pwd=abcd\n支持百度 / 夸克 / UC 网盘，可粘贴多条链接。"
  });
  const charCount = el("span", { class: "char-count", "aria-hidden": "true" }, "0 字");
  const composerFoot = el("div", { class: "composer-foot" });
  const pasteHint = el("span", { class: "composer-hint" });
  pasteHint.innerHTML = '<span class="kbd">Ctrl</span><span>/</span><span class="kbd">⌘</span><span>+</span><span class="kbd">V</span><span>粘贴分享内容</span>';
  composerFoot.append(pasteHint, charCount);
  const composer = el("div", { class: "composer" });
  composer.append(textarea, composerFoot);
  const hint = el("div", { class: "hint" }, "自动识别链接与附近的提取码；缺失的提取码可在下方补填，同一分享仅处理一次。");
  const preview = el("div", { class: "preview empty", "aria-live": "polite" }, "等待粘贴分享文本…");
  const unsupportedBox = el("div", { class: "preview unsupported", hidden: true });
  const pwdList = el("div", { class: "pwd-list" });
  const destLabel = el("label", { class: "field-label dest-label", for: "pan-batch-dest" });
  destLabel.append(el("span", {}, "保存到"), el("small", {}, "目录不存在时自动创建"));
  const destRow = el("div", { class: "dest-row" });
  const destPrefix = el("span", { class: "prefix" });
  destPrefix.innerHTML = ICON_FOLDER;
  destRow.append(destPrefix);
  const destInput = el("input", {
    class: "dest-input", id: "pan-batch-dest", type: "text", spellcheck: "false", autocomplete: "off",
    placeholder: "/网盘链接批存", "aria-label": "保存目录", role: "combobox", "aria-autocomplete": "list",
    "aria-expanded": "false", "aria-controls": "pan-batch-dest-menu"
  });
  destInput.value = state.destination;
  const destHintText = el("span", {}, "补全");
  const destHint = el("span", { class: "dest-hint", "aria-hidden": "true" });
  destHint.append(el("span", { class: "kbd" }, "Tab"), destHintText);
  destRow.append(destInput, destHint);
  const destMenu = el("div", { class: "dest-menu", id: "pan-batch-dest-menu", role: "listbox", "aria-label": "目录补全建议", hidden: true });
  const destField = el("div", { class: "dest-field" });
  destField.append(destRow, destMenu);

  const taskArea = el("div", { class: "task-area", hidden: true });
  const summary = el("div", { class: "summary", "aria-live": "polite" });
  const summaryText = el("span", {}, "");
  const summaryRight = el("strong", {}, "");
  summary.append(summaryText, summaryRight);
  const taskList = el("div", { class: "task-list" });
  taskArea.append(summary, taskList);
  body.append(inputLabel, composer, hint, preview, unsupportedBox, pwdList, destLabel, destField, taskArea);

  const foot = el("div", { class: "foot" });
  const startBtn = el("button", { class: "action primary", type: "button", disabled: true }, "开始转存");
  const stopBtn = el("button", { class: "action danger", type: "button", hidden: true }, "停止");
  const retryBtn = el("button", { class: "action warn", type: "button", hidden: true }, "重试失败项");
  const clearBtn = el("button", { class: "action ghost", type: "button" }, "清空");
  foot.append(startBtn, stopBtn, retryBtn, clearBtn);
  const tickerIcon = el("span", { class: "shield" });
  tickerIcon.innerHTML = ICON_LOCK;
  const ticker = el("div", { class: "ticker" });
  ticker.append(tickerIcon, el("span", {}, "仅保存到你的网盘，不收集账号、链接或 Cookie；请先登录对应网盘。"));
  const wrapper = el("div", { class: "panel-footer" });
  wrapper.append(foot, ticker);
  panel.append(head, body, wrapper);
  shadow.appendChild(panel);

  // 面板运行在 Shadow DOM 中，但 paste 等事件会跨过影子边界冒泡到宿主页面。
  // 除了 main.js 在 document-start 安装的捕获守卫，再在影子根兜底，兼容晚注入的脚本管理器。
  for (const eventName of ["paste", "copy", "cut", "drop"]) {
    shadow.addEventListener(eventName, (event) => event.stopPropagation());
  }

  function applyTheme() {
    const resolved = state.themeMode === "auto" ? detectPageTheme() : state.themeMode;
    host.setAttribute("data-theme", resolved);
    host.setAttribute("data-theme-mode", state.themeMode);
    host.style.colorScheme = resolved;
    themeIcon.innerHTML = THEME_ICONS[state.themeMode];
    themeLabel.textContent = THEME_LABELS[state.themeMode];
    const detail = state.themeMode === "auto" ? `（当前${resolved === "dark" ? "深色" : "浅色"}）` : "";
    themeBtn.title = `主题：${THEME_LABELS[state.themeMode]}${detail}，点击切换`;
    themeBtn.setAttribute("aria-label", themeBtn.title);
  }

  let themeFrame = 0;
  function scheduleTheme() {
    if (state.themeMode !== "auto") return;
    if (themeFrame) return;
    const run = () => { themeFrame = 0; applyTheme(); };
    if (typeof requestAnimationFrame === "function") themeFrame = requestAnimationFrame(run);
    else themeFrame = setTimeout(run, 16);
  }

  themeBtn.addEventListener("click", () => {
    const index = THEME_CYCLE.indexOf(state.themeMode);
    state.themeMode = THEME_CYCLE[(index + 1) % THEME_CYCLE.length];
    try { localStorage.setItem("pan-batch-save:theme", state.themeMode); } catch (_) { /* 忽略 */ }
    applyTheme();
  });

  const themeAttributes = ["class", "style", "data-theme", "data-color-mode", "data-color-scheme", "data-mode", "data-appearance"];
  let observedBody = document.body;
  const themeObserver = new MutationObserver(() => {
    if (observedBody !== document.body) {
      observedBody = document.body;
      if (observedBody) themeObserver.observe(observedBody, { attributes: true, attributeFilter: themeAttributes });
    }
    scheduleTheme();
  });
  if (document.documentElement) {
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: themeAttributes, childList: true });
    if (observedBody) themeObserver.observe(observedBody, { attributes: true, attributeFilter: themeAttributes });
  }
  try {
    const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
    if (typeof systemDark.addEventListener === "function") systemDark.addEventListener("change", scheduleTheme);
    else if (typeof systemDark.addListener === "function") systemDark.addListener(scheduleTheme);
  } catch (_) { /* 忽略 */ }
  applyTheme();

  function setPanel(open) {
    state.panelOpen = open;
    panel.hidden = !open;
    if (open) {
      refreshPreview();
      setTimeout(() => { try { textarea.focus({ preventScroll: true }); } catch (_) { /* 忽略 */ } }, 30);
    } else resetDestCompletion();
  }
  launcher.addEventListener("click", () => setPanel(!state.panelOpen));
  closeBtn.addEventListener("click", () => setPanel(false));
  panel.addEventListener("keydown", (event) => { if (event.key === "Escape") setPanel(false); });

  function passwordOverrides() {
    const map = {};
    for (const row of pwdList.querySelectorAll("input[data-id]")) {
      const value = row.value.trim();
      if (value) map[row.dataset.id] = value;
    }
    return map;
  }

  function refreshPreview() {
    const parsed = parseShareText(textarea.value, passwordOverrides());
    state.entries = parsed.entries;
    state.unsupported = parsed.unsupported;
    charCount.textContent = `${textarea.value.length} 字`;
    if (badge) {
      badge.textContent = String(parsed.entries.length);
      badge.hidden = parsed.entries.length === 0;
    }
    // Preserve typed passwords while rebuilding rows.
    const oldValues = passwordOverrides();
    pwdList.replaceChildren();
    const missing = parsed.entries.filter((entry) => !entry.password);
    for (const entry of missing) {
      const row = el("div", { class: "pwd-row" });
      const index = parsed.entries.indexOf(entry);
      row.append(el("span", { class: `tag ${entry.provider}` }, PROVIDER_LABEL[entry.provider] || entry.provider));
      row.append(el("span", { class: "who", title: entry.raw }, entryTitle(entry, index)));
      const input = el("input", { class: "text-input", type: "text", maxlength: "8", placeholder: "提取码（可空）", autocomplete: "off", spellcheck: "false", "aria-label": `第 ${index + 1} 个链接的提取码`, dataset: { id: entry.id } });
      input.value = oldValues[entry.id] || "";
      // 不在每次按键时重建整行，否则输入框会失去焦点；开始转存时会统一读取覆盖值。
      input.addEventListener("input", () => {
        const current = state.entries.find((item) => item.id === entry.id);
        if (current) current.password = input.value.trim();
      });
      input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); startBtn.click(); } });
      row.append(input);
      pwdList.append(row);
    }
    if (!textarea.value.trim()) {
      preview.className = "preview empty";
      preview.textContent = "等待粘贴分享文本…";
    } else if (!parsed.entries.length) {
      preview.className = "preview empty";
      preview.textContent = "还没有识别到受支持的分享链接。支持百度网盘、夸克网盘、UC网盘。";
    } else {
      const counts = {};
      for (const entry of parsed.entries) counts[entry.provider] = (counts[entry.provider] || 0) + 1;
      const breakdown = Object.entries(counts).map(([id, count]) => `${PROVIDER_LABEL[id]} ${count}`).join(" · ");
      const withPwd = parsed.entries.filter((entry) => entry.password).length;
      preview.className = "preview";
      preview.textContent = `识别到 ${parsed.entries.length} 个分享链接：${breakdown}${withPwd ? `；其中 ${withPwd} 个已带提取码` : ""}`;
    }
    if (parsed.unsupported.length) {
      unsupportedBox.hidden = false;
      unsupportedBox.textContent = `暂不支持：${parsed.unsupported.map((item) => `${item.name || item.host}（${item.host}）`).join("、")}。这些链接不会提交，请改用对应网盘客户端。`;
    } else {
      unsupportedBox.hidden = true;
    }
    startBtn.disabled = state.running || parsed.entries.length === 0;
    retryBtn.hidden = state.running || !state.results.some((item) => item && item.status === "error");
    return parsed;
  }

  let parseTimer = 0;
  textarea.addEventListener("input", () => {
    charCount.textContent = `${textarea.value.length} 字`;
    clearTimeout(parseTimer);
    parseTimer = setTimeout(refreshPreview, 120);
  });
  textarea.addEventListener("paste", () => {
    clearTimeout(parseTimer);
    setTimeout(refreshPreview, 60);
  });
  const destCache = new Map();
  const destCompletion = { provider: "", parent: "", prefix: "", items: [], index: -1, key: "", loading: false, request: 0 };

  function rememberDestination() {
    state.destination = destInput.value.trim() || "/网盘链接批存";
    try { localStorage.setItem("pan-batch-save:destination", state.destination); } catch (_) { /* 忽略 */ }
  }

  function setDestHint(text) { destHintText.textContent = text; }

  function closeDestMenu() {
    destMenu.hidden = true;
    destInput.setAttribute("aria-expanded", "false");
    destInput.removeAttribute("aria-activedescendant");
  }

  function resetDestCompletion() {
    destCompletion.provider = "";
    destCompletion.parent = "";
    destCompletion.prefix = "";
    destCompletion.items = [];
    destCompletion.index = -1;
    destCompletion.key = "";
    destCompletion.loading = false;
    destCompletion.request += 1;
    setDestHint("补全");
    closeDestMenu();
  }

  function pageProviderId() {
    const host = String(location.hostname || "").toLowerCase();
    if (host === "pan.baidu.com" || host === "yun.baidu.com") return "baidu";
    if (host === "pan.quark.cn") return "quark";
    if (host === "drive.uc.cn") return "uc";
    return "";
  }

  function completionProviderId() {
    const available = [...new Set(state.entries.map((entry) => entry.provider))];
    const current = pageProviderId();
    if (available.length === 1) return available[0];
    if (available.length > 1 && current && available.includes(current)) return current;
    if (available.length) return available[0];
    return current || "baidu";
  }

  function destinationContext(value) {
    const raw = String(value || "").trim().replace(/\\/g, "/");
    if (!raw) return { parent: "/", prefix: "" };
    const slash = raw.lastIndexOf("/");
    const parentRaw = slash >= 0 ? raw.slice(0, slash) || "/" : "/";
    const prefix = slash >= 0 ? raw.slice(slash + 1) : raw;
    return { parent: normalizePath(parentRaw), prefix: prefix.trim() };
  }

  function completionPath(parent, name) {
    return `${joinPath(parent, name)}/`;
  }

  function showDestStatus(provider, parent, message, isError = false) {
    const head = el("div", { class: "dest-menu-head" });
    head.append(el("span", {}, `${PROVIDER_LABEL[provider] || provider || "当前网盘"} · ${parent}`));
    destMenu.replaceChildren(head, el("div", { class: `dest-menu-status${isError ? " error" : ""}`, role: "status" }, message));
    destMenu.hidden = false;
    destInput.setAttribute("aria-expanded", "true");
    destInput.removeAttribute("aria-activedescendant");
  }

  function renderDestOptions() {
    const items = destCompletion.items;
    const provider = destCompletion.provider;
    const head = el("div", { class: "dest-menu-head" });
    head.append(el("span", {}, `${PROVIDER_LABEL[provider] || provider} · ${destCompletion.parent}`), el("span", {}, `${items.length} 个目录`));
    const list = el("div", { class: "dest-menu-list" });
    items.forEach((name, index) => {
      const active = index === destCompletion.index;
      const option = el("button", {
        class: `dest-option${active ? " active" : ""}`, type: "button", role: "option",
        id: `pan-batch-dest-option-${index}`, "aria-selected": active ? "true" : "false", tabindex: "-1"
      });
      option.innerHTML = ICON_FOLDER;
      option.append(el("span", { class: "dest-option-name", title: name }, name));
      if (items.length > 1) option.append(el("span", { class: "dest-option-mark" }, `${index + 1}/${items.length}`));
      option.addEventListener("mousedown", (event) => event.preventDefault());
      option.addEventListener("click", () => {
        applyDestCompletion(index);
        acceptDestCompletion();
        try { destInput.focus({ preventScroll: true }); } catch (_) { /* 忽略 */ }
      });
      list.append(option);
    });
    setDestHint("补全");
    const tip = items.length > 1
      ? "Tab / Shift+Tab 切换 · ↑↓ 选择 · Enter 确认后再按 Tab 进入下一级"
      : "Tab 进入下一级 · Enter 确认";
    destMenu.replaceChildren(head, list, el("div", { class: "dest-menu-foot" }, `${tip} · Esc 关闭`));
    destMenu.hidden = false;
    destInput.setAttribute("aria-expanded", "true");
    destInput.setAttribute("aria-activedescendant", `pan-batch-dest-option-${destCompletion.index}`);
  }

  function applyDestCompletion(index) {
    const items = destCompletion.items;
    if (!items.length) return;
    const safeIndex = ((index % items.length) + items.length) % items.length;
    destCompletion.index = safeIndex;
    destInput.value = completionPath(destCompletion.parent, items[safeIndex]);
    rememberDestination();
    renderDestOptions();
  }

  function acceptDestCompletion() {
    destCompletion.items = [];
    destCompletion.index = -1;
    destCompletion.key = "";
    destCompletion.loading = false;
    destCompletion.request += 1;
    setDestHint("补全");
    closeDestMenu();
  }

  async function loadDestDirectories(provider, parent) {
    const cacheKey = `${provider}\u0000${parent}`;
    const cached = destCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 30000) return cached.names;
    const api = createProvider(provider, {
      http: runtime.http, token: createCancelToken(), retries: 0, retryBaseDelay: 200
    });
    if (typeof api.listDirectories !== "function") return [];
    const raw = await api.listDirectories(parent);
    const names = [...new Set((Array.isArray(raw) ? raw : []).map((name) => String(name || "").trim()).filter(Boolean))];
    destCache.set(cacheKey, { at: Date.now(), names });
    return names;
  }

  async function completeDestination(reverse = false) {
    const provider = completionProviderId();
    // 多个候选时，Tab / Shift+Tab 在当前候选集合内循环，不立刻进入刚补全的目录。
    if (destCompletion.items.length > 1 && destCompletion.index >= 0
      && destInput.value === completionPath(destCompletion.parent, destCompletion.items[destCompletion.index])) {
      applyDestCompletion(destCompletion.index + (reverse ? -1 : 1));
      return;
    }
    let context;
    try { context = destinationContext(destInput.value); } catch (error) {
      showDestStatus(provider, "/", error && error.message ? error.message : "保存目录格式不正确", true);
      return;
    }
    const { parent, prefix } = context;
    const key = `${provider}\u0000${parent}\u0000${prefix.toLocaleLowerCase()}`;
    if (destCompletion.key === key && destCompletion.items.length) {
      applyDestCompletion(destCompletion.index + (reverse ? -1 : 1));
      return;
    }
    destCompletion.request += 1;
    const request = destCompletion.request;
    destCompletion.provider = provider;
    destCompletion.parent = parent;
    destCompletion.prefix = prefix;
    destCompletion.items = [];
    destCompletion.index = -1;
    destCompletion.key = key;
    destCompletion.loading = true;
    setDestHint("读取中…");
    showDestStatus(provider, parent, "正在读取网盘目录…");
    let names;
    try {
      names = await loadDestDirectories(provider, parent);
    } catch (error) {
      if (request !== destCompletion.request) return;
      destCompletion.loading = false;
      setDestHint("补全");
      showDestStatus(provider, parent, `无法读取目录：${error && error.message ? error.message : error}`, true);
      return;
    }
    if (request !== destCompletion.request) return;
    destCompletion.loading = false;
    const lower = prefix.toLocaleLowerCase();
    const items = names.filter((name) => name.toLocaleLowerCase().startsWith(lower));
    if (!items.length) {
      setDestHint("补全");
      showDestStatus(provider, parent, prefix ? `没有找到以「${prefix}」开头的目录，可直接输入新目录名` : "当前目录下没有子目录，可直接输入新目录名");
      return;
    }
    destCompletion.items = items;
    applyDestCompletion(reverse ? items.length - 1 : 0);
  }

  destInput.addEventListener("input", () => {
    rememberDestination();
    resetDestCompletion();
  });
  destInput.addEventListener("keydown", (event) => {
    if (state.running) return;
    if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      completeDestination(event.shiftKey);
      return;
    }
    if (destMenu.hidden) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!destCompletion.items.length) return;
      event.preventDefault();
      applyDestCompletion(destCompletion.index + (event.key === "ArrowDown" ? 1 : -1));
      return;
    }
    if (event.key === "Enter" && destCompletion.items.length) {
      event.preventDefault();
      event.stopPropagation();
      acceptDestCompletion();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      resetDestCompletion();
    }
  });
  destInput.addEventListener("blur", () => {
    setTimeout(() => {
      if (destMenu.hidden) return;
      const active = shadow.activeElement;
      if (active !== destInput) resetDestCompletion();
    }, 0);
  });

  function makeTaskRow(entry, index) {
    const row = el("div", { class: "task pending", dataset: { index: String(index) } });
    row.append(el("span", { class: "dot" }));
    const main = el("div", { class: "task-main" });
    const nameLine = el("div", { class: "task-name" });
    nameLine.append(el("span", { class: `tag ${entry.provider}` }, PROVIDER_LABEL[entry.provider] || entry.provider));
    nameLine.append(el("span", { class: "key", title: entry.canonicalUrl }, entry.key));
    main.append(nameLine, el("div", { class: "task-msg" }, entry.password ? "已带提取码，等待开始" : "未填提取码，等待开始"));
    row.append(main, el("span", { class: "task-state" }, "等待"));
    return row;
  }

  function updateSummary(total) {
    const success = state.results.filter((item) => item && item.status === "success").length;
    const failed = state.results.filter((item) => item && item.status === "error").length;
    const cancelled = state.results.filter((item) => item && item.status === "cancelled").length;
    const finished = state.results.filter(Boolean).length;
    if (state.running) {
      summaryText.textContent = `正在处理第 ${Math.min(state.runningIndex + 1, total)}/${total} 个`;
      summaryRight.textContent = `成功 ${success} · 失败 ${failed}`;
    } else {
      summaryText.textContent = `本次共 ${total} 个链接`;
      summaryRight.textContent = `${failed ? "完成" : "全部完成"} · 成功 ${success} · 失败 ${failed}${cancelled ? ` · 已停止 ${cancelled}` : ""}`;
    }
  }

  function handleEvent(event, total) {
    const row = taskList.querySelector(`.task[data-index="${event.index}"]`);
    if (row) {
      const message = row.querySelector(".task-msg");
      const status = row.querySelector(".task-state");
      if (event.type === "task-start") {
        row.className = "task running"; message.textContent = "正在读取分享信息…"; status.textContent = "处理中";
        state.runningIndex = event.index;
        row.scrollIntoView({ block: "nearest" });
      } else if (event.type === "progress") {
        message.textContent = event.message; status.textContent = "处理中";
      } else if (event.type === "task-success") {
        row.className = "task success"; message.textContent = event.message; status.textContent = "成功";
      } else if (event.type === "task-error") {
        row.className = "task error"; message.textContent = event.message; status.textContent = "失败";
      } else if (event.type === "task-cancelled") {
        row.className = "task cancelled"; message.textContent = "已停止，未继续提交"; status.textContent = "已停止";
      }
    }
    if (["task-success", "task-error", "task-cancelled"].includes(event.type)) {
      state.results[event.index] = {
        id: event.entry.id, entry: event.entry, status: event.type.replace("task-", "").replace("error", "error"),
        message: event.message
      };
    }
    updateSummary(total);
  }

  function setRunning(running) {
    state.running = running;
    if (running) resetDestCompletion();
    startBtn.hidden = running;
    stopBtn.hidden = !running;
    clearBtn.disabled = running;
    textarea.disabled = running;
    destInput.disabled = running;
    for (const input of pwdList.querySelectorAll("input")) input.disabled = running;
    startBtn.disabled = running || state.entries.length === 0;
    retryBtn.hidden = running || !state.results.some((item) => item && item.status === "error");
    stopBtn.disabled = false;
  }

  async function execute(entries) {
    if (!entries.length) return;
    const destination = normalizePath(destInput.value.trim() || "/网盘链接批存");
    destInput.value = destination;
    state.destination = destination;
    try { localStorage.setItem("pan-batch-save:destination", destination); } catch (_) { /* 忽略 */ }
    state.token = createCancelToken();
    state.results = new Array(entries.length).fill(null);
    state.runningIndex = -1;
    taskList.replaceChildren(...entries.map(makeTaskRow));
    taskArea.hidden = false;
    retryBtn.hidden = true;
    setRunning(true);
    updateSummary(entries.length);
    let results;
    try {
      results = await runBatch(entries, {
        destination, token: state.token, http: runtime.http, retries: 4, batchSize: 100,
        cookieWriter: runtime.cookieWriter, cookieClearer: runtime.cookieClearer,
        onEvent(event) { handleEvent(event, entries.length); }
      });
    } catch (error) {
      // 防御性兜底：runBatch 自身不应抛错。
      results = entries.map((entry) => ({ id: entry.id, entry, status: "error", message: friendlyTaskError(error) }));
      const first = taskList.querySelector(".task");
      if (first) { first.className = "task error"; first.querySelector(".task-msg").textContent = friendlyTaskError(error); first.querySelector(".task-state").textContent = "失败"; }
    }
    state.results = results;
    state.running = false;
    state.token = null;
    destCache.clear();
    setRunning(false);
    updateSummary(entries.length);
  }

  startBtn.addEventListener("click", () => {
    if (state.running) return;
    const parsed = refreshPreview();
    if (!parsed.entries.length) return;
    execute(parsed.entries);
  });
  stopBtn.addEventListener("click", () => {
    if (state.token && !state.token.cancelled) {
      state.token.abort("已停止任务");
      stopBtn.disabled = true;
    }
  });
  retryBtn.addEventListener("click", () => {
    if (state.running) return;
    const failed = state.results.filter((item) => item && item.status === "error");
    const entries = failed.map((item) => item.entry);
    if (entries.length) execute(entries);
  });
  clearBtn.addEventListener("click", () => {
    if (state.running) return;
    textarea.value = "";
    state.results = [];
    taskArea.hidden = true;
    taskList.replaceChildren();
    refreshPreview();
  });

  // 用户从别的页面复制新链接后切回本页，若面板开着则自动刷新预览。
  window.addEventListener("focus", () => { if (state.panelOpen && !state.running) refreshPreview(); });
  refreshPreview();
  return {
    open: () => setPanel(true),
    close: () => setPanel(false),
    toggle: () => setPanel(!state.panelOpen)
  };
}


// ---------- main.js ----------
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

})();
