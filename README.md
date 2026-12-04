# BetterLark

BetterDiscord 式的 Lark 桌面客戶端（Windows）插件框架：**注入一次 loader，之後丟 `.js` 熱載插件。**

> ⚠️ **合規提醒**：本專案會修改企業通訊客戶端的檔案，並繞過 Lark 的剪貼簿／螢幕防洩密（DLP）控制。
> 只可在你被授權的裝置／環境使用。正式環境請先確認公司資安規範，或請 IT／管理員調整該群組設定。

架構與逆向分析見 [`docs/architecture.md`](./docs/architecture.md)。

## 運作方式

1. `npm run patch` 把一段固定的 **loader**（`src/loader.js`）注入 Lark 的 `resource.asar`
   （`js/before-css-load.js` 與 `js/before-js-load.js`，每個視窗開機最早期執行）。
2. loader 在開機時用 `file://` 讀 `plugins/manifest.json`，逐一 `fetch` 並 `new Function`
   執行**啟用**的插件（逐插件 `try/catch` 隔離，一個壞插件不影響其他）。
3. 所以 **loader 只需裝一次**；之後裝插件 = 丟 `.js` + 改 `manifest.json` + 重啟 Lark，**免重跑 `npm run patch`**。

## 安裝

需求：Windows、已安裝 Lark、Node.js 18+。

```powershell
npm install
# 先「完全關閉」Lark（含系統匣圖示 → 結束）
npm run patch
# 重新開啟 Lark
```

> 若出現 `EPERM`，表示 `resource.asar` 被執行中的 Lark 鎖住；確認所有 `Lark.exe` 都已結束再重跑。

## 裝一個新插件（免重跑 patch）

1. 把插件 `.js` 丟進 `plugins/`。
2. 在 `plugins/manifest.json` 的 `plugins` 陣列加一筆 `{ "file": "你的檔名.js", "enabled": true }`。
3. **重啟 Lark**。

停用某插件：把它那筆改成 `"enabled": false`，重啟 Lark 即可（不必重跑 patch）。

> 只有在**首次安裝**、或 **Lark OTA 更新覆寫了 `resource.asar`** 之後，才需要（重）跑 `npm run patch`。

## 內建插件

| 檔案 | 作用 | 關鍵 API |
|---|---|---|
| `plugins/copy-unlock.js` | 解除剪貼簿 DLP：Lark 內複製的文字可貼到其他 app | `ShellAPI.app.security.switchClipboardControlStatus({enabled:false})` |
| `plugins/screenshot-unlock.js` | 解除截圖／錄影保護：外部截圖不再整窗全黑 | `ShellAPI.app.screenshot.setWindowScreenshotEnable({enable:true})` |

兩者皆為**純執行期 patch**：不包裝 native bridge（`ShellAPI` 是動態 Proxy，覆寫會被靜默忽略），
只用「開機立即呼叫 + 每秒輪詢」壓制伺服器權限刷新時的重設。

## 還原

```powershell
# 先完全關閉 Lark
npm run restore
```

原始 `resource.asar` 備份在 `.backups/resource.asar.orig`。

## 驗證

**剪貼簿**：在 Lark 複製一段文字後執行——
```powershell
powershell -STA -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::GetDataObject().GetFormats()"
```
修好後會看到 `UnicodeText`／`Text`；保護仍開啟時只有 `HTML Format`（內容是 `<lark-paste-protect …>`）。

**截圖**：用系統截圖（Win+Shift+S）或讀 native display affinity（`0x1`=保護中、`0x0`=已解除）——
```powershell
powershell -STA -Command @'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class G { [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a); }
"@
$p = Get-Process Lark | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
$a = 0; [G]::GetWindowDisplayAffinity($p.MainWindowHandle, [ref]$a) | Out-Null
"affinity=0x{0:X}" -f $a
'@
```
> Lark 自家 `capturePage` 不受保護影響，不能用 app 內截圖驗證；要用外部截圖或讀 affinity。

**loader 本身（不碰 Lark）**：`npm run dry` 印出將注入的 loader，確認 `plugins/` 路徑已填入、無殘留 `__PLUGINS_BASE__`。

## 限制

- **Lark OTA 更新會覆寫 `webcontent`**：更新後 loader 消失，需重跑 `npm run patch`。
- **loader 路徑寫死**：`plugins/` 的絕對路徑在注入時填入；把本倉庫搬到別處後要重跑 `npm run patch`。
- **無熱載 fallback**：執行期 `file://` 載入若失敗，插件全不生效（未保留 bake 退路）。
- copy-unlock 只處理 native 剪貼簿保護，不處理伺服器端 `antiLeakPermission.copy`（複製選單被隱藏需管理端調整）。
- screenshot-unlock 只解「整窗塗黑」那層；Lark 自家截圖流程的內容遮罩（`screenShotMask`）是另一層，尚未處理。
- 繞過企業 DLP 的客戶端修改，可能牴觸公司規範／Lark 條款，也可能被 EDR 偵測。

## 專案結構

```
betterlark/
├─ install.js            安裝器：注入/還原 loader（node install.js [--restore|--dry]）
├─ src/loader.js         被注入的 loader stub（__PLUGINS_BASE__ 由 install.js 填入）
├─ plugins/
│  ├─ manifest.json      啟用清單
│  ├─ copy-unlock.js
│  └─ screenshot-unlock.js
└─ docs/architecture.md  架構、可行性、路線圖、風險
```
