/*
 * BetterLark Webpack 攔截框架測試（步驟 2 / T1 驗證）
 *
 * 在 Node 下用 harness 模擬 Lark 的 webpack chunk-loading 契約：
 *   1. stub window / document / fetch
 *   2. 跑完整 src/loader.js body（含既有插件載入迴圈）
 *   3. 模擬 webpack runtime：建承載陣列 → 覆寫 push（觸發 grab-require）→ push 真實 chunk
 *   4. assert 攔截數、findByProps、BL.patch、既有兩插件被觸發且 Array.prototype.push 未改
 *
 * 執行：node test/bl-webpack.test.js
 */
'use strict';

var fs = require('fs');
var path = require('path');

var loaderSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'loader.js'), 'utf8');

// ── 小 assert（比對具體值，壞掉就 throw）──
var passed = 0;
function assert(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  passed++;
  console.log('  ok - ' + msg);
}
function eq(actual, expected, msg) {
  assert(actual === expected, msg + ' (expected ' + expected + ', got ' + actual + ')');
}

// loader 內部常數：grab-require 用的自帶 module id（算攔截數時要排除）
var GRAB_ID = '__betterlark_grab__';

// ── harness 狀態 ──
var win = {};
var doc = { body: null, addEventListener: function () {} }; // body:null → 探針走 else 分支（註冊 listener 但永不觸發），無計時器掛住 Node

// 被 loader 載入的兩個假插件各自設一個旗標，證明 runPlugin 真的跑到並執行了插件碼
var PLUGIN_MANIFEST = { plugins: ['p1.js', 'p2.js'] };
var PLUGIN_SRC = {
  'p1.js': 'window.__bl_p1 = (window.__bl_p1 || 0) + 1;',
  'p2.js': 'window.__bl_p2 = (window.__bl_p2 || 0) + 1;'
};
var fetchCalls = [];
function fetchStub(url) {
  fetchCalls.push(url);
  return Promise.resolve({
    json: function () { return Promise.resolve(PLUGIN_MANIFEST); },
    text: function () {
      for (var k in PLUGIN_SRC) {
        if (url.indexOf(k) !== -1) return Promise.resolve(PLUGIN_SRC[k]);
      }
      return Promise.reject(new Error('unexpected fetch ' + url));
    }
  });
}

// loader body（IIFE）以 free var 取用 window/document/fetch → 掛到 global
var nativeArrayPush = Array.prototype.push; // 跑 loader 前先存原生 push
global.window = win;
global.document = doc;
global.fetch = fetchStub;

// ── 跑完整 loader body ──
new Function(loaderSrc)();

var BL = win.BL;
assert(BL && BL.Webpack, 'loader 執行後掛出 window.BL.Webpack');

// ── 模擬 webpack runtime 契約 ──
// 真實 webpack jsonp：註冊 chunk[1] 的 module factory，並執行 chunk[2] 的 entry（給 __webpack_require__）
var factories = {};
var installed = {};
function webpackRequire(id) {
  if (installed[id]) return installed[id].exports;
  var module = installed[id] = { id: id, exports: {} };
  factories[id].call(module.exports, module, module.exports, webpackRequire);
  return module.exports;
}
function jsonpCallback(parentPush, data) {
  var more = data[1];
  for (var id in more) {
    if (Object.prototype.hasOwnProperty.call(more, id) && !factories[id]) factories[id] = more[id];
  }
  var r = parentPush ? parentPush(data) : undefined; // 原生 push：把 chunk 存進承載陣列
  var exec = data[2], result;
  if (typeof exec === 'function') result = exec(webpackRequire);            // wp5 runtime-fn：runtime(require)
  else if (exec) for (var i = 0; i < exec.length; i++) result = webpackRequire(exec[i][0]); // wp4 executeModules
  return result;
}

var CHUNK_GLOBAL = 'webpackChunk_byted_larklet_setting'; // loader KNOWN 名單之一
// runtime 標準開場：window[name] = window[name] || [] → 觸發 loader 的 hookGlobal setter → hookPush
var g = win[CHUNK_GLOBAL] = win[CHUNK_GLOBAL] || [];
// 取原生 push（loader 的 handlePush.bind 會回傳底層原生 push 的 bound 版）
var parentPush = g.push.bind(g);
// runtime 覆寫 push → 觸發 loader 的 push setter → grabRequire（抓 __webpack_require__ + 收 grab module）
g.push = function (data) { return jsonpCallback(parentPush, data); };

// 推一個含 N 個 module factory 的真實 chunk（無 entry）
var N = 3;
var ALPHA_EXPORTS = { alpha: 1, beta: 2, gamma: 3 };
var realModules = {};
realModules['mod_alpha'] = function (module) { module.exports = ALPHA_EXPORTS; };
realModules['mod_plain1'] = function (module) { module.exports = { onlyThis: true }; };
realModules['mod_plain2'] = function (module) { module.exports = { somethingElse: 42 }; };
g.push([[7], realModules]);

// ── 標準 1：攔截邏輯 ──
var mods = BL.Webpack.modules;
var intercepted = mods.filter(function (m) { return m.id !== GRAB_ID; });
console.log('標準 1 攔截：modules.length=' + mods.length + '（wp5 空 modules，不含 grab module）, 注入攔截數=' + intercepted.length);
eq(intercepted.length, N, '攔截到的注入 module 數 === N');
assert(intercepted.length > 0, '攔截數 N > 0');
// wp5 runtime-fn 契約下 grab chunk 為空 modules → 不汙染 registry/modules（順帶修探針徽章 +1）
eq(mods.length, N, 'modules.length 等於注入數 N（攔截數不含 grab module）');
assert(!BL.Webpack.registry[GRAB_ID], 'grab module 未進 registry（wp5 空 modules）');
['mod_alpha', 'mod_plain1', 'mod_plain2'].forEach(function (id) {
  assert(!!BL.Webpack.registry[id], 'registry 含注入 module ' + id);
});
assert(typeof BL.Webpack.require === 'function', 'wp5 runtime-fn 契約下 grab-require 取得 __webpack_require__（findByProps 前置）');

// ── 標準 2：findByProps 定位已知模組 ──
var found = BL.Webpack.findByProps('alpha', 'beta');
assert(found === ALPHA_EXPORTS, 'findByProps(alpha,beta) 回傳即植入的 exports 物件');
eq(found.alpha, 1, 'findByProps 命中物件 .alpha');
eq(found.beta, 2, 'findByProps 命中物件 .beta');
assert(BL.Webpack.findByProps('noSuchProp') === null, 'findByProps 查不到時回 null');

// ── 標準 3：BL.patch 生效且簽名對齊 BL.patch(module, key, hooks) ──
var target = { m: function () { return 1; } };
var unpatch1 = BL.patch(target, 'm', { instead: function (args, original) { return 42; } });
eq(target.m(), 42, 'patch {instead} 使回傳固定值 42');
unpatch1();
eq(target.m(), 1, 'unpatch 後回原始行為');
var unpatch2 = BL.patch(target, 'm', { after: function (args, ret) { return ret + 100; } });
eq(target.m(), 101, 'patch {after} 以原回傳(1)改為 101');
unpatch2();
eq(target.m(), 1, 'unpatch 後回原始行為(after)');

// ── 標準 4：既有插件行為不受影響（需等 async fetch 鏈）──
setTimeout(function () {
  try {
    eq(win.__bl_p1, 1, '插件 p1 被 runPlugin 觸發且執行一次');
    eq(win.__bl_p2, 1, '插件 p2 被 runPlugin 觸發且執行一次');
    assert(fetchCalls.some(function (u) { return u.indexOf('manifest.json') !== -1; }), 'loader fetch 了 manifest.json');
    assert(Array.prototype.push === nativeArrayPush, 'Array.prototype.push 未被改動（仍為原生）');

    console.log('\n全部通過：' + passed + ' assertions');
    process.exit(0);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}, 50);
