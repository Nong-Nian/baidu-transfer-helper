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
