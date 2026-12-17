# GBA 模擬器

在瀏覽器執行的 Game Boy Advance 模擬器，可加入手機主畫面，離線也能玩。

- 手機開啟：https://eastsheep.github.io/gba-emulator/
- 支援 `.gba` 與 `.zip`，遊戲檔與存檔只留在裝置上，不會上傳
- 遊戲內建存檔自動保存，另有 3 格即時存檔，可匯入與匯出 `.sav`
- 內建原創示範遊戲 Star Drift，原始碼在 `src/demo`

本專案不提供任何遊戲 ROM 或 Nintendo BIOS，與 Nintendo 無關。

## 原始碼

- `index.html`：完成的單頁程式
- `src/core.js`：模擬器核心（CPU、畫面、音效、存檔）
- `src/demo`：示範遊戲
