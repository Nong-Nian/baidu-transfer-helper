import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const names = ["core.js", "providers.js", "runner.js"];
const source = (await Promise.all(names.map((name) => readFile(path.join(root, "src", name), "utf8")))).join("\n");
const exported = `
return { PanError, createCancelToken, sleep, withRetry, parseShareText, normalizeShareUrl, extractShareKey,
  parseSharePage, normalizeQuarkItem, normalizePath, joinPath, createHttp, createProvider, runBatch, friendlyTaskError };`;
const api = new Function(`${source}\n${exported}`)();
const { PanError, createCancelToken, withRetry, parseShareText, normalizeShareUrl, parseSharePage, createHttp, createProvider, runBatch } = api;

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    console.error(`  FAIL  ${name}`);
    throw error;
  }
}

function fakeGm(handler) {
  const calls = [];
  const gm = (options) => {
    const url = new URL(options.url);
    const call = { url, rawUrl: options.url, method: options.method || "GET", body: options.data || "", headers: options.headers || {} };
    calls.push(call);
    Promise.resolve().then(() => handler(call, options)).then((result) => {
      if (!result) return;
      if (result.networkError) { options.onerror?.(); return; }
      if (result.timeout) { options.ontimeout?.(); return; }
      options.onload?.({
        status: result.status ?? 200,
        responseHeaders: result.responseHeaders ?? "Content-Type: application/json\r\n",
        responseText: typeof result.body === "string" ? result.body : JSON.stringify(result.body ?? {})
      });
    }).catch((error) => options.onerror?.(error));
    return { abort() { options.onabort?.(); } };
  };
  return { gm, calls };
}

console.log("核心解析：");

await test("混合文案、Markdown、提取码前后置、重复链接与不支持平台", () => {
  const text = [
    "资料一 https://pan.baidu.com/s/1AbCdEfGhIjKl?pwd=ab12 后面还有文字",
    "资料二 夸克 https://pan.quark.cn/s/QuArkKey123，提取码：cd34",
    "**UC资料** https://drive.uc.cn/s/UcKey987654?public=1",
    "提取码: ef56 链接: pan.baidu.com/s/1AnotherKey789",
    "重复 https://pan.baidu.com/s/1AbCdEfGhIjKl?pwd=zz99",
    "暂不支持 https://www.alipan.com/s/SomeAliKey 和 https://pan.xunlei.com/s/XleiKey"
  ].join("\n");
  const { entries, unsupported } = parseShareText(text);
  assert.equal(entries.length, 4);
  assert.deepEqual(entries.map((item) => [item.provider, item.key, item.password]), [
    ["baidu", "AbCdEfGhIjKl", "ab12"],
    ["quark", "QuArkKey123", "cd34"],
    ["uc", "UcKey987654", ""],
    ["baidu", "AnotherKey789", "ef56"]
  ]);
  assert.equal(entries[0].canonicalUrl, "https://pan.baidu.com/s/1AbCdEfGhIjKl");
  assert.equal(entries[2].canonicalUrl, "https://drive.uc.cn/s/UcKey987654");
  assert.deepEqual([...new Set(unsupported.map((item) => item.name))].sort(), ["阿里云盘", "迅雷云盘"].sort());
  const overridden = parseShareText(text, { "uc:UcKey987654": "zzzz" });
  assert.equal(overridden.entries.find((item) => item.provider === "uc").password, "zzzz");
});

await test("百度 /share/init?surl 保留标识前导 1，不误当成前缀剥掉", () => {
  const parsed = normalizeShareUrl("https://pan.baidu.com/share/init?surl=1abcDEF234");
  assert.equal(parsed.key, "1abcDEF234");
  assert.equal(parsed.canonicalUrl, "https://pan.baidu.com/s/11abcDEF234");
  assert.equal(api.extractShareKey("https://pan.baidu.com/s/1AbCdEfG"), "AbCdEfG");
});

await test("旧版 locals.mset：大整数 fs_id、百分号路径、目录与文件分类", () => {
  const raw = `{"shareid":1234567890123456789,"share_uk":9876543210123456789,"bdstoken":"page-token","parent_path":"%2F%E5%88%86%E4%BA%AB%E6%A0%B9","file_list":[
    {"fs_id":1000000000000000001,"server_filename":"目录 A","isdir":1,"parent_path":"%2F%E5%88%86%E4%BA%AB%E6%A0%B9"},
    {"fs_id":1000000000000000002,"server_filename":"第一份.txt","isdir":0,"parent_path":"%2F%E5%88%86%E4%BA%AB%E6%A0%B9"},
    {"fs_id":1000000000000000002,"server_filename":"重复项.txt","isdir":0}
  ]}`;
  const html = `<html><head><title>百度网盘-学习资料</title></head><body><script>locals.mset(${raw});</script></body></html>`;
  const data = parseSharePage(html);
  assert.equal(data.shareId, "1234567890123456789");
  assert.equal(data.userId, "9876543210123456789");
  assert.equal(data.bdstoken, "page-token");
  assert.equal(data.shareRoot, "/分享根");
  assert.deepEqual(data.files.map((item) => [item.id, item.name]), [["1000000000000000002", "第一份.txt"]]);
  assert.equal(data.directories[0].id, "1000000000000000001");
  assert.equal(data.directories[0].sourcePath, "/分享根/目录 A");
});

await test("新版页面与通用内嵌对象：从嵌套 __INITIAL_STATE__ 回溯提取", () => {
  const payload = {
    shareid: "5566778899", share_uk: "1122334455",
    initialData: { share: { title: "嵌套", file_list: [
      { fs_id: "778899", server_filename: "子目录", isdir: 1, parent_path: "/根" },
      { fs_id: "778900", server_filename: "素材.zip", isdir: 0, parent_path: "/根" }
    ] } }
  };
  const html = `<script>window.__INITIAL_STATE__ = ${JSON.stringify(payload)};</script>`;
  const data = parseSharePage(html);
  assert.equal(data.files[0].name, "素材.zip");
  assert.equal(data.directories[0].name, "子目录");
  assert.equal(data.shareRoot, "/根");
});

await test("错误页面给出可操作的分类错误", () => {
  assert.throws(() => parseSharePage("<title>请输入提取码</title>"), (error) => error instanceof PanError && error.kind === "password");
  assert.throws(() => parseSharePage("<title>分享已失效</title>"), (error) => error instanceof PanError && error.kind === "notFound");
  assert.throws(() => parseSharePage("<title>安全验证</title>"), (error) => error instanceof PanError && error.kind === "verification");
  assert.throws(() => parseSharePage("<html>完全未知的新页面</html>"), (error) => error instanceof PanError && error.kind === "parse");
});

console.log("重试、取消与传输层：");

await test("指数退避只重试 retryable，保留 Retry-After，并通知进度", async () => {
  const messages = [];
  let attempts = 0;
  const start = Date.now();
  const value = await withRetry(async () => {
    attempts += 1;
    if (attempts < 3) throw new PanError("限流", { kind: "rateLimit", retryable: true, retryAfterMs: 5 });
    return "ok";
  }, { retries: 4, baseDelay: 2, random: () => 0, progress: (message) => messages.push(message) });
  assert.equal(value, "ok");
  assert.equal(attempts, 3);
  assert.equal(messages.length, 2);
  assert.ok(messages[0].includes("1/4"));
  assert.ok(Date.now() - start >= 10);
  let fatalAttempts = 0;
  await assert.rejects(withRetry(async () => { fatalAttempts += 1; throw new PanError("提取码错误", { kind: "password" }); }, { retries: 5, baseDelay: 1 }), /提取码错误/);
  assert.equal(fatalAttempts, 1);
});

await test("取消后正在重试/等待的请求立即停止", async () => {
  const token = createCancelToken();
  let attempts = 0;
  const task = withRetry(async () => {
    attempts += 1;
    throw new PanError("暂时不可用", { kind: "network", retryable: true });
  }, { retries: 5, baseDelay: 10000, token });
  setTimeout(() => token.abort("用户停止"), 15);
  await assert.rejects(task, (error) => error instanceof PanError && error.kind === "cancelled");
  assert.equal(attempts, 1);
});

await test("GM 传输层：429 的分类与 Retry-After、404、断网及主动取消", async () => {
  let reply = { status: 429, responseHeaders: "Retry-After: 7\r\n", body: { errno: 111 } };
  const net = fakeGm(() => reply);
  const http = createHttp({ gmRequest: net.gm });
  await assert.rejects(http.request("https://pan.baidu.com/x"), (error) => error.kind === "rateLimit" && error.retryAfterMs === 7000 && error.retryable);
  reply = { status: 404, body: "not found" };
  await assert.rejects(http.request("https://pan.baidu.com/x"), (error) => error.kind === "notFound" && !error.retryable);
  reply = { networkError: true };
  await assert.rejects(http.request("https://pan.baidu.com/x"), (error) => error.kind === "network" && error.retryable);

  let abortOptions = null;
  const hanging = createHttp({ gmRequest: (options) => { abortOptions = options; return { abort() { options.onabort?.(); } }; } });
  const token = createCancelToken();
  const pending = hanging.request("https://pan.baidu.com/x", { token });
  await new Promise((resolve) => setTimeout(resolve, 5));
  token.abort("已停止任务");
  await assert.rejects(pending, (error) => error.kind === "cancelled" && error.message === "已停止任务");
  assert.ok(abortOptions);
});

console.log("百度网盘适配器（完整模拟接口）：");

async function testBaiduHappyPath() {
  const shareHtml = `<html><head><title>百度网盘-测试分享</title></head><body><script>locals.mset({
    "shareid":1234567890123456789,"share_uk":9876543210123456789,"bdstoken":"tok/public","parent_path":"%2F%E5%88%86%E4%BA%AB%E6%A0%B9",
    "file_list":[
      {"fs_id":9,"server_filename":"目录A","isdir":1,"parent_path":"/分享根"},
      {"fs_id":2,"server_filename":"a.txt","isdir":0,"parent_path":"/分享根"},
      {"fs_id":3,"server_filename":"b.txt","isdir":0,"parent_path":"/分享根"}
    ]});</script></body></html>`;
  const dirs = new Set();
  const transfers = [];
  let verifyCalls = 0;
  let templateCalls = 0;
  const fake = fakeGm(({ url, method, body }) => {
    const p = url.pathname;
    if (p === "/api/gettemplatevariable") {
      templateCalls += 1;
      return { body: { errno: 0, result: { bdstoken: "tok/public" } } };
    }
    if (p === "/share/verify" && method === "POST") {
      verifyCalls += 1;
      assert.equal(url.searchParams.get("surl"), "AbCdEfGh");
      assert.equal(url.searchParams.get("bdstoken"), "tok/public");
      assert.equal(new URLSearchParams(body).get("pwd"), "ab12");
      return { body: { errno: 0, randsk: "abc%2Bxyz%3D" } };
    }
    if (p === "/s/1AbCdEfGh") {
      assert.equal(url.searchParams.get("pwd"), "ab12");
      return { status: 200, responseHeaders: "Content-Type: text/html\r\n", body: shareHtml };
    }
    if (p === "/api/list") {
      const dir = url.searchParams.get("dir");
      if (dir === "/") return { body: { errno: 0, list: [] } };
      return { body: dirs.has(dir) ? { errno: 0, list: [] } : { errno: -9, list: [] } };
    }
    if (p === "/api/create" && method === "POST") {
      const params = new URLSearchParams(body);
      assert.equal(params.get("isdir"), "1");
      dirs.add(params.get("path"));
      return { body: { errno: 0 } };
    }
    if (p === "/share/transfer" && method === "POST") {
      assert.ok(url.href.includes("sekey=abc%2Bxyz%3D"), "sekey 必须保留 randsk 原始百分号编码");
      assert.equal(url.searchParams.get("shareid"), "1234567890123456789");
      assert.equal(url.searchParams.get("from"), "9876543210123456789");
      assert.equal(url.searchParams.get("ondup"), "newcopy");
      const params = new URLSearchParams(body);
      const ids = JSON.parse(params.get("fsidlist"));
      const destination = params.get("path");
      transfers.push({ ids, destination });
      if ((ids.length > 1 && (ids.includes("9") || ids.includes("90"))) || (ids.length > 1 && ids.every((id) => ["2", "3", "901", "902", "903"].includes(id))) || ids[0] === "9" || ids[0] === "90") {
        return { body: { errno: 12, errmsg: "文件数量超过限制" } };
      }
      return { body: { errno: 0, extra: { list: ids.map((id) => ({ from: id, to: id })) } } };
    }
    if (p === "/share/list") {
      assert.equal(url.searchParams.get("root"), null, "分享列表不能带 root=1");
      assert.ok(url.href.includes("sekey=abc%2Bxyz%3D"));
      const dir = url.searchParams.get("dir");
      if (dir === "/分享根/目录A") {
        return { body: { errno: 0, total: 3, list: [
          { fs_id: 901, server_filename: "c.txt", isdir: 0 },
          { fs_id: 902, server_filename: "d.txt", isdir: 0 },
          { fs_id: 90, server_filename: "子目录B", isdir: 1 }
        ] } };
      }
      if (dir === "/分享根/目录A/子目录B") {
        return { body: { errno: 0, total: 1, list: [{ fs_id: 903, server_filename: "e.txt", isdir: 0 }] } };
      }
      throw new Error(`错误的分页目录：${dir}`);
    }
    throw new Error(`未模拟的请求：${method} ${p}`);
  });
  const cookieWrites = [];
  const cookieClears = [];
  const progress = [];
  const http = createHttp({ gmRequest: fake.gm });
  const provider = createProvider("baidu", {
    http, retries: 2, retryBaseDelay: 1,
    cookieWriter: (...args) => { cookieWrites.push(args); },
    cookieClearer: (...args) => { cookieClears.push(args); },
    onProgress: (message) => progress.push(message)
  });
  const result = await provider.transfer({ key: "AbCdEfGh", password: "ab12", destination: "/网盘链接批存/测试目录" });
  assert.equal(templateCalls, 1);
  assert.equal(verifyCalls, 1);
  assert.deepEqual(cookieClears[0], ["BDCLND", "/", ".baidu.com"]);
  assert.deepEqual(cookieWrites[0], ["BDCLND", "abc%2Bxyz%3D", "/", ".baidu.com"]);
  assert.ok(dirs.has("/网盘链接批存"));
  assert.ok(dirs.has("/网盘链接批存/测试目录"));
  assert.ok(dirs.has("/网盘链接批存/测试目录/目录A"));
  assert.ok(dirs.has("/网盘链接批存/测试目录/目录A/子目录B"));
  assert.equal(result.files, 5);
  assert.equal(result.destination, "/网盘链接批存/测试目录");
  assert.equal(result.title, "测试分享");
  assert.deepEqual(transfers.map((item) => item.ids), [["9"], ["90"], ["903"], ["901", "902"], ["901"], ["902"], ["2", "3"], ["2"], ["3"]]);
  assert.ok(transfers.filter((item) => ["901", "902"].includes(item.ids[0]) && item.ids.length === 1).every((item) => item.destination === "/网盘链接批存/测试目录/目录A"));
  assert.ok(transfers.filter((item) => ["2", "3"].includes(item.ids[0]) && item.ids.length === 1).every((item) => item.destination === "/网盘链接批存/测试目录"));
  assert.equal(transfers.find((item) => item.ids[0] === "903").destination, "/网盘链接批存/测试目录/目录A/子目录B");
  assert.ok(progress.some((line) => line.includes("拆分")));
  assert.ok(!fake.calls.some((call) => call.url.pathname === "/share/transfer" && call.method === "GET"));
}

await test("百度：验证提取码 → 清旧 cookie → 写新 randsk → 递归分页/拆分转存", testBaiduHappyPath);

await test("百度：Tab 补全只读取目录，过滤文件、不存在目录返回空且不创建目录", async () => {
  const fake = fakeGm(({ url, method }) => {
    if (url.pathname === "/api/gettemplatevariable") return { body: { errno: 0, result: { bdstoken: "tok" } } };
    if (url.pathname === "/api/list") {
      assert.equal(method, "GET");
      assert.equal(url.searchParams.get("bdstoken"), "tok");
      assert.equal(url.searchParams.get("num"), "100");
      assert.equal(url.searchParams.get("order"), "name");
      const dir = url.searchParams.get("dir");
      if (dir === "/") {
        return { body: { errno: 0, list: [
          { fs_id: "1", server_filename: "readme.txt", isdir: 0 },
          { fs_id: "2", server_filename: "Zeta", isdir: 1 },
          { fs_id: "3", server_filename: "alpha", isdir: 1 }
        ] } };
      }
      if (dir === "/不存在") return { body: { errno: -9, errmsg: "目录不存在" } };
      throw new Error(`错误目录：${dir}`);
    }
    throw new Error(`不应请求：${method} ${url.pathname}`);
  });
  const provider = createProvider("baidu", { http: createHttp({ gmRequest: fake.gm }), retries: 0, retryBaseDelay: 1 });
  assert.deepEqual(await provider.listDirectories("/"), ["alpha", "Zeta"]);
  assert.deepEqual(await provider.listDirectories("/不存在"), []);
  assert.ok(fake.calls.every((call) => call.method === "GET"));
  assert.ok(!fake.calls.some((call) => ["/api/create", "/share/transfer"].includes(call.url.pathname)));
});

await test("百度：提取码错误不重试，返回密码分类", async () => {
  let verifyCalls = 0;
  const fake = fakeGm(({ url }) => {
    if (url.pathname === "/api/gettemplatevariable") return { body: { errno: 0, result: { bdstoken: "tok" } } };
    if (url.pathname === "/share/verify") { verifyCalls += 1; return { body: { errno: -9, errmsg: "提取码错误" } }; }
    throw new Error("不应继续请求");
  });
  const provider = createProvider("baidu", { http: createHttp({ gmRequest: fake.gm }), retries: 3, retryBaseDelay: 1 });
  await assert.rejects(provider.transfer({ key: "badKey123", password: "xxxx", destination: "/x" }), (error) => error.kind === "password");
  assert.equal(verifyCalls, 1);
});

await test("百度：限流 errno 111 自动退避后成功", async () => {
  let calls = 0;
  const fake = fakeGm(({ url }) => {
    if (url.pathname === "/api/gettemplatevariable") return { body: { errno: 0, result: { bdstoken: "tok" } } };
    if (url.pathname === "/share/transfer") {
      calls += 1;
      return calls === 1 ? { body: { errno: 111, errmsg: "请求过于频繁" } } : { body: { errno: 0 } };
    }
    throw new Error("不应请求");
  });
  const provider = createProvider("baidu", { http: createHttp({ gmRequest: fake.gm }), retries: 3, retryBaseDelay: 1 });
  provider.shareId = "1"; provider.userId = "2"; provider.bdstoken = "tok";
  const result = await provider.transferIds(["fs1"], "/测试");
  assert.equal(result.errno, 0);
  assert.equal(calls, 2);
});

console.log("夸克 / UC 适配器（完整模拟接口）：");

await test("夸克：token 字符集规范化、分页详情、创建目录、提交任务并轮询成功", async () => {
  const calls = [];
  const saveBodies = [];
  let taskPolls = 0;
  const fake = fakeGm(({ url, method, body }) => {
    calls.push({ path: url.pathname, method, query: Object.fromEntries(url.searchParams), body });
    assert.equal(url.hostname, "drive-pc.quark.cn");
    assert.equal(url.searchParams.get("pr"), "ucpro");
    if (url.pathname === "/1/clouddrive/share/sharepage/token" && method === "POST") {
      assert.deepEqual(JSON.parse(body), { pwd_id: "QuarkKey", passcode: "12ab" });
      return { body: { status: 200, code: 0, data: { stoken: "tok+slash/x" } } };
    }
    if (url.pathname === "/1/clouddrive/share/sharepage/detail") {
      assert.equal(url.searchParams.get("stoken"), "tok-slash_x");
      assert.equal(url.searchParams.get("pwd_id"), "QuarkKey");
      assert.equal(url.searchParams.get("_page"), "1");
      assert.equal(url.searchParams.get("_size"), "100");
      return { body: { status: 200, code: 0, data: { share_stoken: "share+token/1", _total: 2, list: [
        { fid: "f1", file_name: "课程.mp4", dir: false, share_fid_token: "ft1" },
        { fid: "d1", file_name: "资料", dir: true, share_fid_token: "ft2" }
      ] } } };
    }
    if (url.pathname === "/1/clouddrive/file/sort") {
      const parent = url.searchParams.get("pdir_fid");
      return { body: { status: 200, code: 0, data: { list: parent === "0" ? [{ fid: "dir1", file_name: "Batch", dir: true }] : [] } } };
    }
    if (url.pathname === "/1/clouddrive/file" && method === "POST") {
      assert.deepEqual(JSON.parse(body), { pdir_fid: "dir1", file_name: "New", dir_path: "", dir_init_lock: false });
      return { body: { status: 200, code: 0, data: { fid: "dir2" } } };
    }
    if (url.pathname === "/1/clouddrive/share/sharepage/save" && method === "POST") {
      assert.equal(url.searchParams.get("entry"), "update_share");
      saveBodies.push(JSON.parse(body));
      return { body: { status: 200, code: 0, data: { task_id: "task-1" } } };
    }
    if (url.pathname === "/1/clouddrive/task") {
      assert.equal(url.searchParams.get("task_id"), "task-1");
      taskPolls += 1;
      return { body: { status: 200, code: 0, data: { status: taskPolls >= 2 ? 2 : 1 } } };
    }
    throw new Error(`未模拟的夸克请求：${method} ${url.pathname}`);
  });
  const provider = createProvider("quark", { http: createHttp({ gmRequest: fake.gm }), retries: 1, retryBaseDelay: 1, taskInterval: 1 });
  const result = await provider.transfer({ key: "QuarkKey", password: "12ab", destination: "/Batch/New" });
  assert.equal(result.items, 2);
  assert.equal(result.destination, "/Batch/New");
  assert.equal(taskPolls, 2);
  assert.deepEqual(saveBodies, [{
    fid_list: ["f1", "d1"], fid_token_list: ["ft1", "ft2"], to_pdir_fid: "dir2",
    pwd_id: "QuarkKey", stoken: "share+token/1", pdir_fid: "0", scene: "link"
  }]);
});

await test("夸克 / UC：Tab 补全按路径解析 fid，只返回目录并支持不存在路径", async () => {
  const fake = fakeGm(({ url, method }) => {
    assert.equal(method, "GET");
    if (url.pathname !== "/1/clouddrive/file/sort") throw new Error(`不应请求：${url.pathname}`);
    const parent = url.searchParams.get("pdir_fid");
    if (parent === "0") {
      return { body: { status: 200, code: 0, data: { list: [
        { fid: "d1", file_name: "归档", dir: true },
        { fid: "f1", file_name: "readme.txt", dir: false }
      ] } } };
    }
    if (parent === "d1") {
      return { body: { status: 200, code: 0, data: { list: [
        { fid: "d2", file_name: "Zeta", dir: true },
        { fid: "d3", file_name: "alpha", dir: true },
        { fid: "f2", file_name: "note.txt", dir: false }
      ] } } };
    }
    return { body: { status: 200, code: 0, data: { list: [] } } };
  });
  for (const kind of ["quark", "uc"]) {
    const provider = createProvider(kind, { http: createHttp({ gmRequest: fake.gm }), retries: 0, retryBaseDelay: 1 });
    assert.deepEqual(await provider.listDirectories("/归档"), ["alpha", "Zeta"]);
    assert.deepEqual(await provider.listDirectories("/不存在"), []);
    assert.deepEqual(await provider.listDirectories("/归档/不存在"), []);
  }
  assert.ok(fake.calls.every((call) => call.url.pathname === "/1/clouddrive/file/sort"));
});

await test("UC：优先 v2/detail 取 token、保留空格转加号、保存任务成功", async () => {
  const calls = [];
  const fake = fakeGm(({ url, method, body }) => {
    calls.push({ path: url.pathname, method, query: Object.fromEntries(url.searchParams), body });
    assert.equal(url.hostname, "pc-api.uc.cn");
    assert.equal(url.searchParams.get("pr"), "UCBrowser");
    if (url.pathname === "/1/clouddrive/share/sharepage/v2/detail" && method === "POST") {
      assert.deepEqual(JSON.parse(body), { pwd_id: "UcKey", passcode: "uc12" });
      return { body: { status: 200, code: 0, data: { token_info: { stoken: "u c+t" } } } };
    }
    if (url.pathname === "/1/clouddrive/share/sharepage/detail") {
      assert.equal(url.searchParams.get("pwd_id"), "UcKey");
      assert.equal(url.searchParams.get("stoken"), "u+c+t");
      return { body: { status: 200, code: 0, data: { share_stoken: "uc-share", _total: 1, list: [
        { fid: "uf1", file_name: "资料.pdf", dir: 0, share_fid_token: "uft1" }
      ] } } };
    }
    if (url.pathname === "/1/clouddrive/share/sharepage/save" && method === "POST") {
      const parsed = JSON.parse(body);
      assert.deepEqual(parsed.fid_list, ["uf1"]);
      assert.deepEqual(parsed.fid_token_list, ["uft1"]);
      assert.equal(parsed.to_pdir_fid, "0");
      assert.equal(parsed.stoken, "uc-share");
      return { body: { status: 200, code: 0, data: { task_id: "uc-task" } } };
    }
    if (url.pathname === "/1/clouddrive/task") {
      assert.equal(url.searchParams.get("task_id"), "uc-task");
      return { body: { status: 200, code: 0, data: { status: 2 } } };
    }
    throw new Error(`未模拟的 UC 请求：${method} ${url.pathname}`);
  });
  const provider = createProvider("uc", { http: createHttp({ gmRequest: fake.gm }), retries: 1, retryBaseDelay: 1, taskInterval: 1 });
  const result = await provider.transfer({ key: "UcKey", password: "uc12", destination: "/" });
  assert.equal(result.items, 1);
  assert.ok(!calls.some((call) => call.path.endsWith("/token")), "UC 不应先走旧 token 接口");
  assert.equal(calls.filter((call) => call.path.endsWith("/task")).length, 1);
});

await test("夸克：空间不足、登录失效、限流分类可读", () => {
  const provider = createProvider("quark", { http: createHttp({}), retries: 0 });
  assert.equal(provider.apiError({ status: 400, code: 31001, message: "空间不足" }).kind, "capacity");
  assert.equal(provider.apiError({ status: 401, code: 401, message: "require login" }).kind, "auth");
  assert.equal(provider.apiError({ status: 429, code: 429, message: "请求过于频繁" }).kind, "rateLimit");
});

console.log("批次编排与产物：");

await test("单任务失败隔离、停止取消剩余任务、失败可友好解释", async () => {
  const entries = [
    { id: "a", provider: "baidu", key: "a" }, { id: "b", provider: "quark", key: "b" }, { id: "c", provider: "uc", key: "c" }
  ];
  const events = [];
  const results = await runBatch(entries, {
    onEvent: (event) => events.push(event.type),
    createProvider: (id) => ({
      async transfer({ key }) {
        if (key === "b") throw new PanError("链接已失效", { kind: "notFound" });
        return { message: `已保存 ${id}` };
      }
    })
  });
  assert.deepEqual(results.map((item) => item.status), ["success", "error", "success"]);
  assert.ok(!results[1].message.includes("请先"));
  assert.equal(events.filter((type) => type === "task-success").length, 2);

  const token = createCancelToken();
  let started = 0;
  const cancelled = await runBatch(entries, {
    token,
    createProvider: () => ({ async transfer() { started += 1; token.abort("用户停止"); return { message: "ok" }; } })
  });
  assert.equal(started, 1);
  assert.deepEqual(cancelled.map((item) => item.status), ["success", "cancelled", "cancelled"]);
});

await test("构建产物：元数据、关键能力与语法基线", async () => {
  const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const built = await readFile(path.join(root, "dist", "userscript", "baidu-transfer-helper.user.js"), "utf8");
  for (const marker of ["// ==UserScript==", "@name         网盘链接批存助手", `@version      ${pkg.version}`, "@run-at       document-start", "@grant        GM_xmlhttpRequest", "@grant        GM_cookie", "@match        https://pan.baidu.com/*", "@match        https://pan.quark.cn/*", "@match        https://drive.uc.cn/*", "@connect      drive-pc.quark.cn", "@connect      pc-api.uc.cn"]) {
    assert.ok(built.includes(marker), `缺少 ${marker}`);
  }
  assert.ok(built.length > 60000);
  assert.ok(!built.includes("TODO"));
  new Function(built.replace(/^\/\/.*$/gm, "")); // 仅校验函数体语法，不执行
});

console.log(`\n全部通过：${passed} 项测试`);
