/*
 * screenshot-unlock
 * @name Screenshot Unlock
 * @version 1.0.0
 * @description 關閉 Lark 的截圖／錄影保護，讓系統截圖、錄影與第三方工具能正常拍到 Lark 視窗。
 *
 * 功能：
 *   Lark 預設會讓外部截圖或錄影時整個視窗變全黑。本插件把這個保護關閉，截圖就能拍到正常畫面。
 *
 * 做法：
 *   JS 這側的總開關是 ShellAPI.app.screenshot.setWindowScreenshotEnable(...)，
 *   接受的是物件 { enable, source }：
 *     { enable: true  } → 允許截圖（清除全黑）
 *     { enable: false } → 禁止截圖（整窗全黑）
 *   注意：直接傳布林 true 語意相反、會把保護打開，所以只傳物件。
 *   保護狀態由 native 持有、全 app 共用，Lark 可能在權限刷新時重設，
 *   因此開機立即呼叫、之後每秒（及 focus／visibilitychange）再呼叫一次 { enable:true } 壓制。
 *
 * 注意：這是繞過企業螢幕防洩密的行為。只可在你被授權的裝置／環境使用。
 */
(function () {
  'use strict';

  var RECHECK_MS = 1000;
  var ALLOW = { enable: true, source: 'policy' };

  function getScreenshot() {
    try {
      return (window.ShellAPI && ShellAPI.app && ShellAPI.app.screenshot) || null;
    } catch (e) {
      return null;
    }
  }

  function allowScreenshot(screenshot) {
    if (!screenshot || typeof screenshot.setWindowScreenshotEnable !== 'function') return;
    try {
      // 傳物件（不是布林）：enable:true 代表「允許截圖」。
      var result = screenshot.setWindowScreenshotEnable(ALLOW);
      if (result && typeof result.catch === 'function') result.catch(function () {});
    } catch (e) {}
  }

  function tick() {
    allowScreenshot(getScreenshot());
  }

  tick();
  setInterval(tick, RECHECK_MS);
  window.addEventListener('focus', tick, true);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) tick();
  });
})();
