/*
 * BetterLark loader stub
 *
 * 這段「固定的小載入器」由 install.js 注入進 Lark 的 resource.asar
 * （js/before-js-load.js 與 js/before-css-load.js，每個視窗開機最早期執行）。
 * 它本身內容固定；真正的插件 .js 在執行期才從磁碟讀進來跑，所以：
 *   裝插件 = 丟 .js 進 plugins/ + 改 manifest.json + 重啟 Lark，不必再跑 install.js。
 *
 * __PLUGINS_BASE__ 由 install.js 在注入時填成 plugins/ 的絕對 file:// 路徑
 * （結尾帶斜線，例如 file:///C:/Users/USER/repos/betterlark/plugins/）。
 *
 * 可行性（見 docs/architecture.md）：file:// 讀已知檔名、fetch、new Function 均已實測可行。
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || window.__betterLarkLoaded) return;
  window.__betterLarkLoaded = true;

  var base = '__PLUGINS_BASE__';

  function logErr(where, e) {
    try { console.error('[BetterLark] ' + where, e); } catch (_) {}
  }

  // 逐插件隔離執行：一個壞插件不影響其他、也不讓 loader 整個死。
  function runPlugin(file) {
    fetch(base + file)
      .then(function (r) { return r.text(); })
      .then(function (src) {
        try {
          // 以 window 為 this 執行插件原始碼（插件多為 IIFE，直接跑）。
          new Function(src).call(window);
        } catch (e) {
          logErr('run ' + file, e);
        }
      })
      .catch(function (e) { logErr('fetch ' + file, e); });
  }

  fetch(base + 'manifest.json')
    .then(function (r) { return r.json(); })
    .then(function (m) {
      var list = (m && m.plugins) || [];
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        var file = typeof p === 'string' ? p : (p && p.file);
        if (!file) continue;
        if (p && p.enabled === false) continue; // 預設啟用；只有明確 false 才跳過
        runPlugin(file);
      }
    })
    .catch(function (e) { logErr('manifest', e); });
})();
