# 网盘链接批存助手

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-blue.svg)](dist/chromium/manifest.json)

一个完全开源、无第三方服务器的多网盘批量转存工具。粘贴整段分享文案，自动识别网盘链接和提取码，把分享内容依次转存到你已登录的网盘账号。支持 **百度网盘、夸克网盘、UC 网盘**。

同一套最新界面与核心逻辑同时提供三种安装方式：

- **方法一（推荐）**：Tampermonkey / Violentmonkey 油猴脚本，兼容 Chrome、Edge、Firefox；
- **方法二**：Chrome / Edge / Brave / 360 等 Chromium 浏览器扩展（Manifest V3）；
- **方法三**：Firefox 扩展（Manifest V3，最低 Firefox 128）。

当前版本 **1.1.0**。纯原生 JavaScript，无运行时依赖，不收集、不上传分享链接、提取码、Cookie 或网盘文件信息。

## 功能

- **智能识别**：混合文案、Markdown、一行多条、前后置「提取码 / 访问码 / 密码」、`?pwd=`、`?passcode=`、百度 `share/init?surl=` 均可识别；同一分享自动去重，不支持的其他网盘链接会提示但不会提交。
- **批量转存**：逐个处理，单个失败不影响其余任务；可只重试失败项。
- **自动建目录**：逐级检查目标目录，不存在时自动创建；支持自定义多级目录。
- **百度目录展开**：超过单次数量限制时自动拆批；仍被限制时递归展开分享目录并保留层级。
- **百度提取码与校验**：验证提取码并处理 `BDCLND` 校验状态，保留 `sekey` 原始编码。
- **夸克 / UC 适配**：分别处理 host、`pr` 参数和 token；优先用 UC 的 `v2/detail` 获取访问令牌。
- **可靠性**：指数退避 + 随机抖动，尊重 `Retry-After`，仅重试可恢复错误；对提取码错误、空间不足、未登录等给出可操作的中文提示。
- **停止任务**：取消当前请求、退避等待和轮询，剩余排队任务不再提交。
- **粘贴修复**：从页面加载早期隔离面板内的剪贴板事件，避免宿主网站把面板里的粘贴误当成上传；`Ctrl+V` / `⌘+V`、右键粘贴均可用。
- **现代化界面**：单焦点环输入框、清晰分区、易读的排版、粘贴快捷键提示与示例、识别结果摘要、任务状态卡片。默认跟随宿主页面 / 系统主题实时切换深浅色，也可在「自动 → 浅色 → 深色」间手动切换。
- **保存目录 Tab 补全**：在「保存到」输入框按 `Tab`，只读列出当前网盘的目录并补全路径。多候选时 `Tab` / `Shift+Tab` 循环，`↑` / `↓` 选择，`Enter` 确认（确认后再按 `Tab` 进入下一级），`Esc` 关闭，也可点击候选；只补全已有目录，不会因此创建目录。
- **本地持久化**：只在浏览器本地记住保存目录与主题偏好。

## 安装方法

建议直接使用仓库 `dist/` 中已构建好的产物，或从 [GitHub Releases](https://github.com/kola-official/baidu-transfer-helper/releases) 下载。也可以按下文「从源码构建」在本机重新生成。

### 方法一：油猴脚本（推荐）

油猴版无需开启浏览器开发者模式，同时兼容 Chrome、Edge 和 Firefox。

1. 安装 [Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/)（需支持 `GM_xmlhttpRequest` 与 `GM_cookie`）；
2. 从 Releases 下载 `baidu-transfer-helper.user.js`，或使用仓库中的 `dist/userscript/baidu-transfer-helper.user.js`；
3. 在脚本管理器中选择「添加新脚本」或「从文件导入」，确认安装；
4. 登录你要使用的网盘：`pan.baidu.com`、`pan.quark.cn` 或 `drive.uc.cn`；
5. 打开任一受支持页面并刷新，右下角出现「网盘批存」悬浮按钮即表示安装成功。

> 油猴版运行在网盘页面中，任务完成前不要关闭或刷新该标签页。若忘记给脚本管理器跨域 / Cookie 授权，通常表现为请求失败或提示登录失效。

### 方法二：Chrome / Edge / Chromium 扩展

1. 从 Releases 下载 `baidu-transfer-helper-chromium.zip` 并解压，或直接使用仓库的 `dist/chromium/`；
2. Chrome 打开 `chrome://extensions/`；Edge 打开 `edge://extensions/`；
3. 开启页面右上角的「开发者模式」；
4. 点击「加载已解压的扩展程序」，选择 `dist/chromium/`（若从 Release 下载，则选择解压后的目录）；
5. **刷新**已经打开的百度 / 夸克 / UC 网盘页面，页面右下角会出现「网盘批存」；
6. 登录目标网盘后即可使用。也可以点击浏览器工具栏的扩展图标，在当前网盘标签页打开或收起面板；当前标签页不是受支持页面时不会注入面板。

扩展不再使用旧版 `popup`。**转存界面与任务状态运行在页面内容脚本里，MV3 后台只负责代理跨域请求、Cookie 操作与打开面板**；因此后台 service worker 空闲被回收也不会打断正在退避等待或轮询的任务。

安装时浏览器会提示「读取和更改您在所有已访问网站上的数据」只针对下方列出的网盘域名。扩展申请的权限与用途：

| 权限 | 用途 |
|---|---|
| `cookies` | 只在百度分享校验时写入 / 清理 `BDCLND` 分享 Cookie |
| `declarativeNetRequestWithHostAccess` | 为扩展后台到百度 / 夸克 / UC API 的请求设置 `Origin` / `Referer`，模拟网页请求 |
| `https://pan.baidu.com/*` 等六项站点权限 | 在百度、夸克、UC 页面显示面板，以及访问其接口；完整列表见 [manifest.json](dist/chromium/manifest.json) |

### 方法三：Firefox 扩展

临时安装（开发 / 试用）：

1. 从 Releases 下载 `baidu-transfer-helper-firefox.xpi`，或直接使用仓库；
2. 打开 `about:debugging#/runtime/this-firefox`；
3. 点击「临时载入附加组件」；
4. 选择 XPI，或选择仓库中的 `dist/firefox/manifest.json`；
5. 刷新并打开受支持网盘页面，右下角出现「网盘批存」；工具栏图标同样可以打开 / 收起面板。

Firefox 临时扩展会在浏览器重启后被移除。长期安装需要提交 Mozilla AMO 审核并取得正式签名。扩展要求 Firefox 128 或更高版本。

## 使用方法

1. 在当前浏览器中登录要保存到的网盘；
2. 打开扩展面板或页面右下角的「网盘批存」；
3. 粘贴整段分享文案（`Ctrl+V` / `⌘+V` 或右键粘贴）；
4. 核对识别结果：链接未带提取码时会显示补填框，可手动输入；
5. 保存目录默认 `/网盘链接批存`，可改成 `/资料/2026` 等；按 `Tab` 可补全当前网盘已有目录；
6. 点击「开始转存」，等待各任务状态更新；失败项可单独「重试失败项」；
7. 完成后刷新网盘文件列表查看结果。

请勿在多个页面或多个扩展实例中同时启动相同任务，以免重复转存。转存期间请保持发起任务的标签页打开；关闭页面或停止脚本会中断尚未开始的任务。

## 从源码构建

需要 Node.js 18 或更高版本，项目没有 npm 运行时依赖。

```bash
git clone https://github.com/Nong-Nian/baidu-transfer-helper.git
cd baidu-transfer-helper
npm run check
```

`npm run check` 会依次执行单元测试 → 构建 → 构建产物检查 → UI 冒烟测试，并生成：

```text
dist/chromium/                                   # 加载已解压的扩展目录
dist/firefox/                                    # 临时载入 manifest.json 或打包为 XPI
dist/userscript/baidu-transfer-helper.user.js    # 油猴脚本
```

只重新构建：

```bash
npm run build
```

生成可提交浏览器商店 / 签名服务的 ZIP、XPI 与 SHA-256 校验值（需要 `sh`、`zip`、`shasum`，Windows 可在 Git Bash 中运行）：

```bash
npm run package
```

## 项目结构

```text
src/core.js          链接 / 提取码识别、分享页解析、错误模型、取消令牌、重试退避
src/providers.js     网络层、百度 / 夸克 / UC 适配器、转存与只读目录列举
src/runner.js        批次编排、失败隔离、友好错误说明
src/ui.js            Shadow DOM 面板、主题、粘贴隔离兜底、目录 Tab 补全、任务卡片
src/main.js          统一入口：油猴用 GM API；扩展内容脚本用消息桥调用后台
src/background.js    扩展后台：受限网络代理、Cookie 操作、请求头规则、工具栏切换
scripts/build.mjs    生成 Chromium、Firefox、userscript 三端产物
scripts/package.sh   发布包与校验值生成脚本
tests/run.mjs        核心、三网盘适配器、编排与油猴产物回归测试
tests/extension.test.mjs  扩展后台安全边界、请求头、Cookie、中止、Firefox Promise API 测试
tests/build.test.mjs 三端 manifest、元数据、文件完整性与脚本语法检查
tests/ui-smoke.mjs   Headless Edge 真实浏览器 UI 冒烟测试
tests/extension-browser-smoke.mjs  可选：真实加载未打包 Chromium 扩展并读取公开页面 / 目录接口
dist/                可直接安装的三端构建产物
```

## 测试说明

```bash
npm test              # 核心 / 适配器 / 编排 + 扩展后台测试
npm run build         # 生成三端产物
npm run test:build    # 校验 manifest、产物文件、元数据与语法
npm run test:ui       # Headless Edge：真实 Ctrl+V、Tab 补全、主题与重试流程
npm run test:extension-ui  # 可选：真实加载扩展、访问公开百度网盘页面并验证后台桥
npm run check         # 上述本地自动检查（不含可选的扩展外网冒烟）
```

- **核心与适配器单测**：`tests/run.mjs` 用模拟接口覆盖三网盘提取码校验、分页、限流、重试、目录递归、拆批、停止取消、只读目录列举与错误隔离。
- **扩展后台单测**：`tests/extension.test.mjs` 在独立 VM 中模拟 Chrome 回调式与 Firefox Promise 式 API，验证只允许白名单 HTTPS 域名与 `GET` / `POST`、剥离内容脚本传入的敏感请求头、HTTP 状态原样返回、网络异常分类、取消进行中的请求、只允许写入 / 清除 `BDCLND`、工具栏点击通知，以及三类站点请求头规则。
- **UI 冒烟**：`tests/ui-smoke.mjs` 启动本机无头 Edge，加载构建后的油猴脚本与本地模拟接口，向真实剪贴板写入样例后发送 `Ctrl+V`，同时监听宿主页面确认粘贴不泄漏；使用真实 `Tab` / `Shift+Tab` / `Enter` 验证目录补全；切换宿主页背景色验证自动深浅色，并验证识别、转存、失败隔离、重试与停止。截图保存在 `test-results/ui/`。如果本机未找到 Edge，会明确打印 `SKIP UI smoke` 并跳过；可用 `EDGE_PATH` 指定 Chromium 内核浏览器路径。
- **扩展真浏览器冒烟（可选，需要访问 `pan.baidu.com`）**：`tests/extension-browser-smoke.mjs` 用无头 Edge 真正加载 `dist/chromium/` 未打包扩展，确认 MV3 `background.js` service worker 注册、内容脚本在公开百度网盘首页注入 launcher、面板可打开，并在未登录状态触发只读目录查询，观察到「百度网盘登录已过期」这一预期业务提示，从而验证内容脚本 → 后台 → 请求头规则 → 百度接口的完整桥接链路。截图保存在 `test-results/extension/`。该测试只访问公开首页并做只读查询，不登录、不转存；因依赖外网不放入 `npm run check`，如未安装 Edge 会显式跳过。
- **浏览器差异**：三端共享同一份内容脚本核心与界面；扩展端额外通过后台消息桥访问接口，后台桥有单独单测。自动化测试使用本地模拟的网盘接口，**不包含真实账号登录或真实网盘写入**；首次使用建议先用一条自己的小文件分享验证登录状态，再批量执行。

## 许可

本项目以 [MIT License](LICENSE) 完全开源。

你可以自由使用、复制、修改、合并、发布、分发、再许可和商业使用，但需要保留原版权声明和 MIT 许可文本。软件按「原样」提供，不附带任何明示或暗示担保。

接口研究与思路参考了 `kola-official/baidu-transfer-helper`（MIT）及社区公开文档；当前实现为独立重写，并保留了原仓库的 MIT 许可与致谢。
