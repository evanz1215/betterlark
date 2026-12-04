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

  // ── BL.Webpack：搶先卡位 webpack chunk 全域，攔內部模組並抓 __webpack_require__ ──
  // 全段自包 try/catch；只 hook 承載陣列自身的 push，不碰 Array.prototype，
  // 故下方既有插件載入迴圈不受影響。某視窗被 Lark 搶先建立則優雅降級略過。
  try {
    var BL = window.BL || {};
    var registry = {};   // moduleId -> factory
    var modules = [];     // [{ id, factory }]，供 find/findBySource 走訪
    var cache = {};       // moduleId -> exports（首次 require 後快取）
    var webpackRequire = null;
    var OUR_CHUNK = 'betterlark';
    var OUR_MODULE = '__betterlark_grab__';

    function addModules(more) {
      if (!more) return;
      for (var id in more) {
        if (!Object.prototype.hasOwnProperty.call(more, id)) continue;
        if (registry[id]) continue;
        registry[id] = more[id];
        modules.push({ id: id, factory: more[id] });
      }
    }

    // 拿 __webpack_require__：wp5 runtime-fn 契約為主，wp4 executeModules entry 為後備。
    function grabRequire(arr) {
      try {
        // wp5：第三元素為函式，runtime 會 runtime(require) 呼叫之；空 modules，不汙染 registry。
        arr.push([[OUR_CHUNK], {}, function (require) { webpackRequire = require; }]);
        if (webpackRequire) return;
        // 後備 wp4：第三元素為 executeModules，push 即 require(OUR_MODULE) 執行拿 require。
        var mods = {};
        mods[OUR_MODULE] = function (module, exports, require) { webpackRequire = require; };
        arr.push([[OUR_CHUNK], mods, [[OUR_MODULE]]]);
      } catch (e) { logErr('webpack grab-require', e); }
    }

    // 以 get/set 包裝陣列的 push：getter 永遠回我方 handler，
    // runtime 之後覆寫 push 時由 setter 收進 $$original，再補抓 require。
    function hookPush(arr) {
      function handlePush(chunk) {
        try { if (chunk && chunk[1]) addModules(chunk[1]); } catch (e) { logErr('webpack push', e); }
        return handlePush.$$original.apply(arr, arguments);
      }
      handlePush.$$original = arr.push;
      handlePush.bind = function () { return handlePush.$$original.bind.apply(handlePush.$$original, arguments); };
      Object.defineProperty(arr, 'push', {
        configurable: true,
        get: function () { return handlePush; },
        set: function (v) {
          handlePush.$$original = v;
          if (!webpackRequire) grabRequire(arr);
        }
      });
    }

    function hookGlobal(name) {
      var holder;
      Object.defineProperty(window, name, {
        configurable: true,
        get: function () { return holder; },
        set: function (v) {
          holder = v;
          try { if (v && typeof v.push === 'function') hookPush(v); } catch (e) { logErr('webpack hook ' + name, e); }
        }
      });
    }

    var KNOWN = ['webpackChunk_byted_larklet_setting', 'webpackChunk_byted_larklet_main_window'];
    for (var ki = 0; ki < KNOWN.length; ki++) {
      try { hookGlobal(KNOWN[ki]); } catch (e) { logErr('webpack defineProperty ' + KNOWN[ki], e); }
    }

    function exportsOf(id) {
      if (!(id in cache)) cache[id] = webpackRequire(id);
      return cache[id];
    }

    function find(filter) {
      if (!webpackRequire) return null;
      for (var j = 0; j < modules.length; j++) {
        var ex;
        try { ex = exportsOf(modules[j].id); } catch (e) { continue; } // 某些模組實體化會丟錯，略過
        try { if (ex && filter(ex)) return ex; } catch (e) {}
      }
      return null;
    }

    function findByProps() {
      var props = Array.prototype.slice.call(arguments);
      return find(function (ex) {
        for (var k = 0; k < props.length; k++) if (!(props[k] in ex)) return false;
        return true;
      });
    }

    // 獨立能力：比對 factory 原始碼字串，非 findByProps 替代（查不到 exports 屬性）。
    function findBySource() {
      var needles = Array.prototype.slice.call(arguments);
      for (var j = 0; j < modules.length; j++) {
        var src;
        try { src = Function.prototype.toString.call(modules[j].factory); } catch (e) { continue; }
        var ok = true;
        for (var k = 0; k < needles.length; k++) { if (src.indexOf(needles[k]) === -1) { ok = false; break; } }
        if (!ok) continue;
        if (webpackRequire) { try { return exportsOf(modules[j].id); } catch (e) {} }
        return modules[j].factory;
      }
      return null;
    }

    // BL.patch(module, key, hooks)：hooks = { before?, after?, instead? }，值為 hook 函式。
    function patch(module, key, hooks) {
      if (!module || typeof module[key] !== 'function' || !hooks) return function () {};
      var original = module[key];
      module[key] = function () {
        var args = arguments, ret;
        if (hooks.before) { try { var rb = hooks.before.call(this, args); if (rb) args = rb; } catch (e) { logErr('patch before', e); } }
        if (hooks.instead) { try { ret = hooks.instead.call(this, args, original); } catch (e) { logErr('patch instead', e); } }
        else { ret = original.apply(this, args); }
        if (hooks.after) { try { var ra = hooks.after.call(this, args, ret); if (ra !== undefined) ret = ra; } catch (e) { logErr('patch after', e); } }
        return ret;
      };
      return function unpatch() { module[key] = original; };
    }

    BL.Webpack = {
      modules: modules,
      registry: registry,
      get require() { return webpackRequire; },
      find: find,
      findByProps: findByProps,
      findBySource: findBySource
    };
    BL.patch = patch;
    window.BL = BL;

    // 一次性探針徽章：T1 肉眼驗證真機攔截模組數與是否取得 require。交付前設 false 或移除。
    var SHOW_PROBE = false;
    if (SHOW_PROBE && typeof document !== 'undefined') {
      var showBadge = function () {
        try {
          var b = document.createElement('div');
          b.textContent = 'BetterLark: ' + modules.length + ' mods, require ' + (webpackRequire ? 'ok' : 'no');
          b.style.cssText = 'position:fixed;bottom:8px;right:8px;z-index:2147483647;padding:4px 8px;' +
            'font:12px/1.4 monospace;background:#1f6feb;color:#fff;border-radius:4px;opacity:.85;pointer-events:none;';
          document.body.appendChild(b);
          setTimeout(function () { try { b.parentNode && b.parentNode.removeChild(b); } catch (_) {} }, 8000);
        } catch (e) { logErr('probe badge', e); }
      };
      if (document.body) setTimeout(showBadge, 3000);
      else document.addEventListener('DOMContentLoaded', function () { setTimeout(showBadge, 3000); });
    }
  } catch (e) {
    logErr('webpack init', e);
  }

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
