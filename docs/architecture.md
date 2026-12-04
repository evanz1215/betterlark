# BetterLark 架構

BetterDiscord 式的 Lark 桌面客戶端（Windows）插件框架。核心理念：

> **注入一次 loader，之後丟 `.js` 熱載插件。**

## 一句話模型

`install.js` 跑一次，把一段**固定的 loader**注入 `resource.asar`；loader 在每個 Lark 視窗
開機最早期執行，用 `file://` 讀 `plugins/manifest.json`、逐一 `fetch` 並 `new Function`
執行啟用的插件。之後「裝插件 = 丟 `.js` + 改 `manifest.json` + 重啟 Lark」，不必再跑 `install.js`。

## 分層

```
① 安裝器 install.js [Node, 一次性]
   把 src/loader.js 注入 resource.asar 的 js/before-css-load.js + js/before-js-load.js
   （原子替換、自動備份 .backups/、--restore 還原、--dry 自我檢查）
        │ 開機最早期、每個視窗都跑
        ▼
② 熱載 loader src/loader.js [renderer]
   file:// 讀 manifest.json → 逐一 fetch 插件 → new Function 執行（逐插件 try/catch 隔離）
        │
        ▼
③ 插件 plugins/*.js + manifest.json
   manifest 列啟用的檔名（enabled:false 才跳過）；每個插件一個 .js
```

> ③ 之下未來會加一層 **BetterLark API（`BL`）**：webpack 模組 find／patch、`BL.Data`、
> `BL.injectCSS`／DOM 工具。見「路線圖」。目前兩個內建插件只用 `ShellAPI`，不需要 `BL`。

## 為什麼是這個注入點

`js/before-js-load.js`（與 `before-css-load.js`）是 **Lark 原廠**的 pre-boot 腳本，
是**每個視窗開機最早、排在所有 webpack chunk 之前、同步執行**的地方，也是 renderer
環境下唯一能讓我們的碼跑起來的管道（CDP 被企業策略封死、CSP 擋其他路）。
我們不建立這個檔，只把 loader **append 在 Lark 原始內容後面**（原始初始化先跑，loader 接棒）。

## 可行性（已實測，延續 PoC 專案 enable-copy-extension）

- 注入點 `resource.asar → before-js-load.js`：全 app、開機最早、同步 ✅
- `file://` 讀本機已知檔名、`fetch('file:///…')` ✅
- `new Function` 動態執行（此 context CSP 未擋）✅
- `ShellAPI.app.security` / `ShellAPI.app.screenshot` 原生 bridge 可呼叫 ✅

## bake 版 vs loader-stub 版

| | bake（PoC 舊版） | loader-stub（本專案）|
|---|---|---|
| 注入進 asar 的是 | 插件碼本體（全部串接）| 固定的 loader |
| 加/改/移插件 | 每次重跑 patcher 重烘 | 丟檔 + 改 manifest + 重啟，免重跑 |
| asar 改動次數 | 每次異動都改 | 只在首裝與 OTA 後 |

## 路線圖

- **v0.1（現在）**：loader-stub 安裝器 + file:// 熱載 + 內建 copy-unlock / screenshot-unlock。
- **v0.2 `BL` API**：`BL.Webpack.findByProps/findByDisplayName`、`BL.patch(mod,fn,{before|after|instead})`
  （搶先 `Object.defineProperty` 卡位 `webpackChunk_byted_larklet_*` 攔內部模組）。
- **v0.3 資料/DOM**：`BL.Data`（`ShellAPI.app.storage` + localStorage fallback）、`BL.injectCSS`、`BL.DOM.waitFor`。
- **（設計保留）宣告式 asar patch**：讓個別插件在 manifest 宣告 `asar:[{entry,op,…}]`（append/anchor/replace/addFile），
  由 install.js 當交易協調者「收集 → 檢衝突 → 一次套用」。插件仍不自己寫 asar（renderer 無 fs）。
  僅在「需要比 loader 更早、或改非 renderer 的檔」時才需要；多數插件用 `BL.patch` 即可。

## 風險與未知

- **OTA 更新覆寫 `resource.asar`** → loader 消失，需重跑 `npm run patch`。
- **loader 路徑寫死** → `plugins/` 的絕對 `file://` 路徑在注入時填入；倉庫搬家要重跑 `npm run patch`。
- **資料夾自動列舉未測** → 用 `manifest.json` 列已知檔名，不靠目錄掃描。
- **`before-js-load.js` 路徑分隔符**：此 Lark 版本以 `\js\before-js-load.js` 打包；OTA 改版可能變動，`ENTRIES` 要跟著調。
- **無熱載 fallback**：若執行期 `file://` 載入失敗則插件全不生效（未保留 bake 退路）。
- **合規**：改企業客戶端、繞 DLP，僅限授權裝置／環境。

## 驗證

無自動化測試；靠「改檔 → 重啟 Lark → 觀察」。各插件的具體驗證法見 `README.md`。
`node install.js --dry` 可在不碰 Lark 的情況下檢查將注入的 loader 是否正確（路徑已填入、無殘留模板）。
