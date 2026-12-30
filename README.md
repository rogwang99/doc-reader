# 中英對照文件閱讀器（PWA）

純靜態網頁，放上任何 HTTPS 主機就能用，文件都在瀏覽器裡處理，不會上傳。

## 發佈到 GitHub Pages

1. 建一個 repo（例如 `doc-reader`），把這個資料夾的所有內容放在根目錄。
2. 到 repo 的 Settings → Pages，Source 選 `Deploy from a branch`，分支選 `main`、資料夾選 `/ (root)`。
3. 開啟 `https://<帳號>.github.io/doc-reader/`。

## 安裝

- 電腦版 Chrome、Edge：按頁面上的「安裝成 App」。
- iPhone、iPad：Safari 的「分享」→「加入主畫面」。
- Android：Chrome 選單的「安裝應用程式」。

第一次開啟後會在背景下載約 18 MB 的字型與轉檔元件，完成後可離線使用。

## 翻譯

使用電腦版 Chrome 或 Edge 內建的翻譯功能（英翻中、中翻英）。其他瀏覽器可以閱讀和轉檔，但不能翻譯。手機要看譯文，可在電腦翻好後按「下載 → 對照檔」匯出，再到手機匯入。

## 改版

修改檔案後，把 `sw.js` 第一行的版本字串改掉，使用者下次開啟就會更新。
