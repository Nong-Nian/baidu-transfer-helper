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
