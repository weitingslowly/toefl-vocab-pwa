# TOEFL 學科單字儀表板（iPhone PWA）

以 `toefl_kmf_subject_vocab.md`（35 個托福學科、1,380 筆單字、台灣繁中校訂與完整例句）打造的 iPhone 離線背單字 PWA。

## 內建功能
- **風格 C：Anki 高效刷題儀表板**：深藍頂部 KPI（新詞／到期複習／已熟記）、SM-2 記憶曲線自動排程、近 7 日刷詞長條圖、35 學科三色熟練度牌組、淺色／深色主題切換。
- **模式 3：托福閱讀四選一測驗**：支援「看英選中／看中選英」、同學科干擾項、即時例句解析與錯題自動收錄。
- **模式 4：托福聽力磨耳朵**：
  - **4A 聽音辨字測驗**：自動播放美／英音（離線自動退回 iOS 語音）、拼法隱藏提示、語速切換。
  - **4B 磨耳朵自動連播清單**：支援英文朗讀次數、思考停頓秒數、是否朗讀中文釋義、佇列跳播與螢幕防休眠。
- **模式 5：例句挖空／拼字填空**：智慧匹配托福例句中的單字與詞形變化（99.6% 句內挖空覆蓋）、逐字提示、即時檢查與發音。
- **詞庫與資料備份**：即時中英搜尋、錯題本／收藏／到期篩選、JSON 進度匯出與還原。

## 如何在 iPhone 上使用

### 方式一：立刻在區網試玩（免部署）
在 Mac 終端機執行：
```bash
cd /Users/weitingslowly/Desktop/01_weiting/toefl-vocab-pwa
python3 -m http.server 8080 --bind 0.0.0.0
```
接著讓 iPhone 連上與 Mac 相同的 Wi-Fi，用 Safari 開啟 `http://<你的Mac區網IP>:8080`。

### 方式二：免費上線成正式 iPhone App（支援完整離線 PWA，推薦！）
> iOS Safari 需要 **HTTPS** 才能啟用 Service Worker 完整離線快取。

1. 將整個 `toefl-vocab-pwa` 資料夾免費部署到以下任一平台：
   - **Cloudflare Pages**（直接拖曳資料夾上傳）
   - **Netlify Drop**（`app.netlify.com/drop`，拖曳資料夾即產生 HTTPS 網址）
   - **GitHub Pages**（推到 repo 後開啟 Pages）
2. 用 **iPhone Safari** 開啟該 HTTPS 網址。
3. 點擊底部工具列的 **「分享（↑）」→「加入主畫面」**，即可當成獨立全螢幕 App 離線使用、永不過期！

## 重新匯入單字資料
若日後修改了上層的 `toefl_kmf_subject_vocab.md`，執行以下指令即可更新 App 單字庫：
```bash
python3 /Users/weitingslowly/Desktop/01_weiting/toefl-vocab-pwa/build_data.py
```
