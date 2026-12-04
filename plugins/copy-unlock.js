/*
 * copy-unlock
 * @name Copy Unlock
 * @version 1.0.0
 * @description 關閉 Lark 剪貼簿保護，讓在 Lark 內複製的內容以純文字寫入系統剪貼簿，
 *              可直接貼到其他 app（記事本、瀏覽器、VS Code…）。
 *
 * 功能：
 *   Lark 預設會把複製的內容寫成加密的 <lark-paste-protect> 版本，貼到外部 app 是亂碼或空白。
 *   本插件把這個保護固定為關閉，複製出來就是純文字。
 *
 * 做法：
 *   這個保護的開關是 native 狀態 ShellAPI.app.security.getClipboardControlStatus().enabled，
 *   狀態由 native 持有、全 app 共用，關一次即整個 Lark 生效。插件三步壓制：
 *   1. 每秒檢查 getClipboardControlStatus()，只要被開回 true 就呼叫
 *      switchClipboardControlStatus({enabled:false}) 關掉。
 *   2. 把保護狀態的 localStorage 紀錄設成 0，避免 Lark 開機時自己再打開。
 *   3. 保險：包一層 navigator.clipboard.write / writeText，真正寫入前再關一次。
 *
 * 注意：這是繞過企業 DLP 的行為。只可在你被授權的裝置／環境使用。
 */
(function () {
  'use strict';

  var STATUS_KEY = '@lark/paste-protection/PcPasteProtectionPlugin/protection-status';
  var RECHECK_MS = 1000;

  try {
    localStorage.setItem(STATUS_KEY, '0');
  } catch (e) {}

  function getSecurity() {
    try {
      return (window.ShellAPI && ShellAPI.app && ShellAPI.app.security) || null;
    } catch (e) {
      return null;
    }
  }

  function turnOff(security) {
    if (!security || typeof security.switchClipboardControlStatus !== 'function') return;
    try {
      // 不等待結果：Lark 可能在極早期呼叫，Promise 失敗也不影響後續輪詢。
      Promise.resolve(
        security.switchClipboardControlStatus({ enabled: false, fromServer: false })
      ).catch(function () {});
    } catch (e) {}
  }

  function enforceOff(security) {
    if (!security || typeof security.getClipboardControlStatus !== 'function') return;
    Promise.resolve()
      .then(function () {
        return security.getClipboardControlStatus();
      })
      .then(function (status) {
        if (status && status.enabled) turnOff(security);
      })
      .catch(function () {});
  }

  // 第二層保險：真正寫入剪貼簿前，再確認一次保護是關的。
  function installClipboardGuard(security) {
    if (!security) return;
    var clipboard;
    try {
      clipboard = navigator.clipboard;
    } catch (e) {}
    if (!clipboard) return;

    ['writeText', 'write'].forEach(function (method) {
      var original = clipboard[method];
      if (typeof original !== 'function' || original.__larkCopyUnlock) return;

      var patched = function () {
        var receiver = this;
        var args = arguments;
        return Promise.resolve()
          .then(function () {
            return security.getClipboardControlStatus();
          })
          .then(function (status) {
            if (status && status.enabled) {
              return security.switchClipboardControlStatus({ enabled: false, fromServer: false });
            }
            return null;
          })
          .catch(function () {})
          .then(function () {
            return original.apply(receiver, args);
          });
      };
      patched.__larkCopyUnlock = true;
      try {
        clipboard[method] = patched;
      } catch (e) {}
    });
  }

  var guardInstalled = false;

  function tick() {
    var security = getSecurity();
    if (!security) return;
    enforceOff(security);
    if (!guardInstalled) {
      installClipboardGuard(security);
      guardInstalled = true;
    }
  }

  tick();
  setInterval(tick, RECHECK_MS);
  window.addEventListener('focus', tick, true);
  window.addEventListener('copy', tick, true);
  window.addEventListener('cut', tick, true);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) tick();
  });
})();
