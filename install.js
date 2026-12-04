#!/usr/bin/env node
// BetterLark install.js —— loader-stub 安裝器
//
// 把 src/loader.js 這段「固定的小載入器」注入 Lark 的 resource.asar
// （js/before-css-load.js 與 js/before-js-load.js，全 app、開機最早期、同步執行）。
// loader 本身內容固定，所以這支腳本「只需在首次安裝、以及 Lark OTA 更新後重裝時跑一次」。
// 之後裝插件 = 丟 .js 進 plugins/ + 改 manifest.json + 重啟 Lark，不必再跑本腳本。
//
// 用法：
//   node install.js            安裝/重裝 loader（首次、或 OTA 更新後）
//   node install.js --restore  還原成未改過的原始 resource.asar
//   node install.js --dry      只印出要注入的 loader（不碰 asar），用來自我檢查
//
// 限制：renderer context，CSP 有效、無 Node fs。改客戶端檔案，使用前請確認合規。

const fs = require('fs');
const path = require('path');
const os = require('os');

let asar;
try {
  asar = require('@electron/asar');
} catch {
  console.error('缺少相依套件 @electron/asar。請先在此資料夾執行:  npm install');
  process.exit(1);
}

const WEBCONTENT = path.join(process.env.LOCALAPPDATA || '', 'Lark', 'app', 'webcontent');
const TARGET = path.join(WEBCONTENT, 'resource.asar');
// 兩個 pre-boot 腳本都注入：主視窗載 before-css-load、各 modal／內嵌頁載 before-js-load，
// 兩邊都覆蓋才不會漏掉主聊天視窗。
const ENTRIES = [path.join('js', 'before-css-load.js'), path.join('js', 'before-js-load.js')];
const PLUGINS_DIR = path.join(__dirname, 'plugins');
const LOADER_SRC = path.join(__dirname, 'src', 'loader.js');
const BACKUP_DIR = path.join(__dirname, '.backups');
const BACKUP = path.join(BACKUP_DIR, 'resource.asar.orig');
const MARK = '/*BETTERLARK*/';

// plugins/ 的絕對 file:// URL（結尾帶斜線）。loader 在執行期用它 fetch manifest 與各插件。
function pluginsBaseUrl() {
  let p = PLUGINS_DIR.replace(/\\/g, '/');
  if (!/^[A-Za-z]:\//.test(p) && p[0] !== '/') p = '/' + p;
  if (p[0] !== '/') p = '/' + p; // C:/... -> /C:/... 讓 file:// + p = file:///C:/...
  return 'file://' + p + '/';
}

// 讀 src/loader.js、把 __PLUGINS_BASE__ 換成實際路徑，前面加 MARK 方便辨識／去重。
function buildLoaderStub() {
  if (!fs.existsSync(LOADER_SRC)) {
    console.error('找不到 loader 原始碼:', LOADER_SRC);
    process.exit(1);
  }
  const base = pluginsBaseUrl();
  const src = fs.readFileSync(LOADER_SRC, 'utf8').replace(/__PLUGINS_BASE__/g, base);
  if (src.includes('__PLUGINS_BASE__')) {
    console.error('loader 模板替換失敗：仍殘留 __PLUGINS_BASE__');
    process.exit(1);
  }
  return { base, loader: '\n' + MARK + src.replace(/\s*$/, '') + '\n' };
}

function ensureBackup() {
  if (!fs.existsSync(TARGET)) {
    console.error('找不到 resource.asar:', TARGET, '\n（Lark 未安裝，或路徑不同？）');
    process.exit(1);
  }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  if (!fs.existsSync(BACKUP)) {
    fs.copyFileSync(TARGET, BACKUP);
    console.log('已備份原始 resource.asar →', BACKUP);
  } else {
    console.log('沿用既有備份:', BACKUP);
  }
}

// 把 loader append 到 pre-boot 腳本（Lark 原始初始化先跑，loader 接棒）。
function injectEntry(root, entry, loader) {
  const entryPath = path.join(root, entry);
  if (!fs.existsSync(entryPath)) {
    console.error('找不到注入目標:', entry, '（Lark 版本結構可能變了）');
    process.exit(1);
  }
  let src = fs.readFileSync(entryPath, 'utf8');
  if (src.includes(MARK)) src = src.slice(0, src.indexOf(MARK)); // 保險：切掉舊注入段再重寫
  fs.writeFileSync(entryPath, src.replace(/\s*$/, '') + loader);
}

async function patch() {
  ensureBackup();
  const { base, loader } = buildLoaderStub();
  console.log('loader 讀取插件自:', base);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'betterlark-'));
  try {
    console.log('解包 resource.asar（從原始備份）…');
    asar.extractAll(BACKUP, tmp); // 一律從乾淨備份改，避免重複注入
    for (const entry of ENTRIES) injectEntry(tmp, entry, loader);
    console.log('已注入 loader 到', ENTRIES.join(', '));
    console.log('重打包 resource.asar…');
    const staged = path.join(path.dirname(TARGET), `.resource.asar.new-${process.pid}`);
    await asar.createPackage(tmp, staged);
    try {
      fs.renameSync(staged, TARGET);
    } catch (e) {
      try { fs.rmSync(staged, { force: true }); } catch (_) {}
      throw new Error(
        `無法替換 resource.asar（${e.code || e.message}）。請先「完全關閉」Lark（含系統匣）再重跑。`
      );
    }
    console.log('\n✅ 完成。請「完全關閉」Lark（系統匣右鍵→結束）後重新開啟。');
    console.log('   之後裝插件：丟 .js 進 plugins/ + 加進 plugins/manifest.json + 重啟 Lark（免重跑本腳本）。');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function restore() {
  if (!fs.existsSync(BACKUP)) {
    console.error('沒有備份可還原（.backups/resource.asar.orig 不存在）。');
    process.exit(1);
  }
  const staged = path.join(path.dirname(TARGET), `.resource.asar.restore-${process.pid}`);
  try {
    fs.copyFileSync(BACKUP, staged);
    fs.renameSync(staged, TARGET);
  } catch (e) {
    try { fs.rmSync(staged, { force: true }); } catch (_) {}
    console.error(`無法還原 resource.asar（${e.code || e.message}）。請先「完全關閉」Lark 再重跑。`);
    process.exit(1);
  }
  console.log('✅ 已還原原始 resource.asar。請重新開啟 Lark。');
}

const arg = process.argv[2];
if (arg === '--restore') restore();
else if (arg === '--dry') {
  const { base, loader } = buildLoaderStub();
  console.log('[dry] plugins base:', base);
  console.log('[dry] 要注入的 loader：\n' + loader);
} else patch();
