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
