import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "src");
const dist = path.join(root, "dist");
const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
const version = pkg.version;

const PAGE_PATTERNS = [
  "https://pan.baidu.com/*",
  "https://yun.baidu.com/*",
  "https://pan.quark.cn/*",
  "https://drive.uc.cn/*"
];
const HOST_PERMISSIONS = [
  ...PAGE_PATTERNS,
  "https://drive-pc.quark.cn/*",
  "https://pc-api.uc.cn/*"
];
const commonManifest = {
  manifest_version: 3,
  name: "网盘链接批存助手（跨浏览器版）",
  version,
  description: "批量识别百度、夸克、UC 网盘分享并转存到自己的网盘，支持自动建目录、失败重试和目录 Tab 补全。",
  action: { default_title: "打开 / 收起网盘链接批存助手" },
  icons: { 16: "icons/icon16.png", 32: "icons/icon32.png", 48: "icons/icon48.png", 128: "icons/icon128.png" },
  permissions: ["cookies", "declarativeNetRequestWithHostAccess"],
  host_permissions: HOST_PERMISSIONS,
  content_scripts: [{ matches: PAGE_PATTERNS, js: ["content.js"], run_at: "document_start", all_frames: false }]
};
const manifests = {
  chromium: { ...commonManifest, background: { service_worker: "background.js" } },
  firefox: {
    ...commonManifest,
    background: { scripts: ["background.js"] },
    browser_specific_settings: { gecko: { id: "baidu-pan-transfer@example.local", strict_min_version: "128.0" } }
  }
};

const parts = ["core.js", "providers.js", "runner.js", "ui.js", "main.js"];
const source = [];
for (const name of parts) {
  source.push(`// ---------- ${name} ----------\n${await fs.readFile(path.join(src, name), "utf8")}`);
}
const banner = `/* 网盘链接批存助手 ${version} · MIT License */`;
const content = `${banner}\n(function () {\n"use strict";\n${source.join("\n\n")}\n})();\n`;

const metadata = [
  "// ==UserScript==",
  "// @name         网盘链接批存助手",
  "// @name:zh-CN    网盘链接批存助手",
  `// @namespace    https://github.com/Nong-Nian/baidu-transfer-helper`,
  `// @version      ${version}`,
  "// @description  批量识别百度、夸克、UC 网盘分享并转存到自己的网盘，支持自动建目录、失败重试、目录 Tab 补全与自动深浅主题。",
  "// @author       kola-official, Nong-Nian and contributors",
  "// @license      MIT",
  "// @homepageURL  https://github.com/Nong-Nian/baidu-transfer-helper",
  ...PAGE_PATTERNS.map((pattern) => `// @match        ${pattern}`),
  "// @grant        GM_xmlhttpRequest",
  "// @grant        GM_cookie",
  "// @connect      pan.baidu.com",
  "// @connect      drive-pc.quark.cn",
  "// @connect      pc-api.uc.cn",
  "// @run-at       document-start",
  "// @noframes",
  "// ==/UserScript=="
].join("\n");

await fs.rm(dist, { recursive: true, force: true });
for (const [target, manifest] of Object.entries(manifests)) {
  const targetDir = path.join(dist, target);
  await fs.mkdir(path.join(targetDir, "icons"), { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(targetDir, "content.js"), content),
    fs.writeFile(path.join(targetDir, "background.js"), `${banner}\n${await fs.readFile(path.join(src, "background.js"), "utf8")}`),
    fs.writeFile(path.join(targetDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`),
    ...[16, 32, 48, 128].map((size) => fs.copyFile(path.join(src, "icons", `icon${size}.png`), path.join(targetDir, "icons", `icon${size}.png`)))
  ]);
}

await fs.mkdir(path.join(dist, "userscript"), { recursive: true });
await fs.writeFile(path.join(dist, "userscript", "baidu-transfer-helper.user.js"), `${metadata}\n${content}`, "utf8");
console.log(`Built Chromium, Firefox and userscript packages (v${version}).`);
