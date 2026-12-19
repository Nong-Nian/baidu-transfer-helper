import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const pages = [
  "https://pan.baidu.com/*", "https://yun.baidu.com/*", "https://pan.quark.cn/*", "https://drive.uc.cn/*"
];
const hosts = [...pages, "https://drive-pc.quark.cn/*", "https://pc-api.uc.cn/*"];
const exists = (file) => access(file);

for (const target of ["chromium", "firefox"]) {
  const dir = path.join(dist, target);
  const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3, `${target} 必须为 Manifest V3`);
  assert.equal(manifest.version, pkg.version);
  assert.ok(manifest.name.includes("网盘链接批存助手"));
  assert.deepEqual(manifest.host_permissions, hosts);
  assert.deepEqual(manifest.permissions, ["cookies", "declarativeNetRequestWithHostAccess"]);
  assert.deepEqual(manifest.content_scripts[0].matches, pages);
  assert.deepEqual(manifest.content_scripts[0].js, ["content.js"]);
  assert.equal(manifest.content_scripts[0].run_at, "document_start");
  assert.equal(manifest.content_scripts[0].all_frames, false);
  assert.equal(manifest.action.default_popup, undefined, "不再使用旧版 popup，界面由内容脚本覆盖层提供");
  if (target === "chromium") {
    assert.deepEqual(manifest.background, { service_worker: "background.js" });
    assert.equal(manifest.browser_specific_settings, undefined);
  } else {
    assert.deepEqual(manifest.background, { scripts: ["background.js"] });
    assert.equal(manifest.browser_specific_settings.gecko.strict_min_version, "128.0");
  }
  const content = await readFile(path.join(dir, "content.js"), "utf8");
  const background = await readFile(path.join(dir, "background.js"), "utf8");
  new vm.Script(content, { filename: `${target}/content.js` });
  new vm.Script(background, { filename: `${target}/background.js` });
  for (const marker of ["NBS_HTTP", "NBS_ABORT", "NBS_COOKIE_SET", "createExtensionHttp", "pan-batch-save-root", "runBatch", "mountApp"]) {
    assert.ok(content.includes(marker), `${target}/content.js 缺少 ${marker}`);
  }
  for (const marker of ["NBS_TOGGLE_PANEL", "NBS_HTTP", "modifyHeaders", "drive-pc.quark.cn", "pc-api.uc.cn"]) {
    assert.ok(background.includes(marker), `${target}/background.js 缺少 ${marker}`);
  }
  assert.ok(!content.includes("BaiduPanTransfer"), "旧核心不应残留在新内容脚本中");
  assert.ok(!background.includes("BaiduPanTransfer"), "旧后台转存循环应已替换为轻量网络桥");
  for (const size of [16, 32, 48, 128]) {
    const icon = await readFile(path.join(dir, "icons", `icon${size}.png`));
    assert.deepEqual([...icon.subarray(1, 4)].map((byte) => String.fromCharCode(byte)).join(""), "PNG");
  }
  const files = await readdir(dir);
  assert.ok(!files.some((name) => name.startsWith("popup.")), "旧 popup 文件应已移除");
  await exists(path.join(dir, "background.js"));
  await exists(path.join(dir, "content.js"));
}
assert.deepEqual((await readdir(path.join(dist, "chromium"))).sort(), ["background.js", "content.js", "icons", "manifest.json"]);
assert.deepEqual((await readdir(path.join(dist, "firefox"))).sort(), ["background.js", "content.js", "icons", "manifest.json"]);

const userscript = await readFile(path.join(dist, "userscript", "baidu-transfer-helper.user.js"), "utf8");
for (const marker of [
  "// ==UserScript==", "@name         网盘链接批存助手", `@version      ${pkg.version}`, "@grant        GM_xmlhttpRequest", "@grant        GM_cookie",
  ...pages.map((page) => `// @match        ${page}`), "@connect      pan.baidu.com", "@connect      drive-pc.quark.cn", "@connect      pc-api.uc.cn", "@run-at       document-start"
]) assert.ok(userscript.includes(marker), `油猴元数据缺少 ${marker}`);
assert.ok(userscript.includes("mountApp"));
assert.ok(userscript.includes("createHttp({})"));
assert.ok(!userscript.includes("TODO"));
assert.ok(userscript.length > 100000);
new vm.Script(userscript, { filename: "baidu-transfer-helper.user.js" });
assert.deepEqual((await readdir(path.join(dist, "userscript"))), ["baidu-transfer-helper.user.js"]);

console.log("构建产物通过：Chromium、Firefox、油猴脚本三端清单、语法与关键桥接标记均符合预期。");
