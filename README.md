# TOEFL Subject Vocabulary PWA

An offline-capable Progressive Web App (PWA) built for iPhone to master **1,380 academic vocabulary entries across 35 TOEFL subject categories** (1,338 unique words), featuring SM-2 spaced repetition, Taiwan Traditional Chinese definitions, bilingual contextual examples, and etymology breakdowns.

---

## English

### Key Features

- **Spaced Repetition Dashboard (SM-2)**
  - Real-time KPI tracking (`New`, `Learning`, `Due`, `Mastered`), 7-day study volume bar chart, cumulative accuracy, streak tracking, and 35 subject decks with per-category mastery progress.
  - Supports Light / Dark theme switching and local `localStorage` persistence with JSON backup export/import.
- **Mode 3 — Reading Multiple-Choice Quiz**
  - Supports both `EN → ZH` and `ZH → EN` directions.
  - **Anti-Ambiguity Distractor Engine**: Prevents near-synonyms (via `synGroup` tagging) and overlapping Chinese definition keywords from appearing together in the same question.
  - Includes pre-answer English context audio preview, post-answer bilingual example cards with per-sentence speech playback (`1.0x` / `0.85x`), **Etymology / Word Parts** notes, and errata annotations.
- **Mode 4 — Listening Training**
  - **4A Listening Recognition Quiz**: Audio-first blind multiple-choice drills using US/UK pronunciations (automatic Web Speech API fallback when offline), adjustable speed, and optional spelling hint.
  - **4B Auto-Play Listening Playlist**: Hands-free sequential playback (`English pronunciation → thinking pause → Traditional Chinese definition`) with configurable repeat count, pause duration, queue jump, and automatic progress logging.
- **Mode 5 — Contextual Cloze & Spelling**
  - Automatically masks target words (including inflected forms) inside TOEFL bilingual example sentences, with progressive letter hints and instant validation.
- **Vocabulary Index & Error Review**
  - Full-text search across English words, Chinese definitions, and subject names; filter by `Learning`, `Mistakes`, `Starred`, `Due`, or `Mastered`.

### Installation on iPhone (Add to Home Screen)

1. Open the deployed HTTPS URL in **iPhone Safari**.
2. Tap the **Share (`↑`)** button at the bottom toolbar and select **Add to Home Screen**.
3. Launch the app from the Home Screen icon for full-screen, offline-capable study.
   - To fetch future updates without losing progress, open **Settings (⚙) → Force Update (Keep Study Progress)**.

### Recommended iOS Voice Configuration (Example Sentence Read-Aloud)

Individual word pronunciations use recorded `.mp3` audio files, while full-sentence read-aloud uses iOS Safari's built-in Web Speech API (`speechSynthesis`).

> **Important iOS Safari Note:** Apple's **Premium** neural voices can trigger audio buffer distortion inside mobile Safari/WebKit. Use an **Enhanced** voice instead, and leave the in-app voice selector on the safe system default.

1. On your iPhone, go to:
   **Settings → Accessibility → Spoken Content** *(or **Read & Speak** on newer iOS)* **→ Voices → English → English (US)**
2. Download an **Enhanced** voice such as **`Zoe (Enhanced)`**, **`Ava (Enhanced)`**, or **`Samantha (Enhanced)`** and select it as active (do not select a `Premium` voice).
   - For British English, download **`Daniel (Enhanced)`** or **`Stephanie (Enhanced)`** under **English (UK)**.
3. Open this app → tap **Settings (⚙) → Example Sentence Voice** → select **iOS System Safe Default** (`iOS 系統安全預設`) → tap **Preview (🔊)** to verify.
   - *Why isn't `Zoe` listed by name in the dropdown?* For anti-fingerprinting privacy, iOS Safari only exposes a standard list of system voice names to web apps. Choosing the system default allows iOS to route speech through your downloaded Accessibility voice cleanly without distortion.

---

## 繁體中文

### 核心功能

- **SM-2 記憶曲線儀表板**
  - 即時追蹤四項學習狀態（`未學新詞`、`學習中`、`到期複習`、`已熟記`）、近 7 日刷題統計長條圖、累積正確率、連續學習天數與 35 個托福學科進度牌組。
  - 支援淺色／深色主題切換，所有進度儲存於本機 `localStorage`，並提供 JSON 備份匯出與還原。
- **模式 3：托福閱讀四選一測驗**
  - 支援「看英選中」與「看中選英」兩種方向。
  - **防撞義出題演算法**：透過近義群組（`synGroup`）與中文詞素重疊過濾，避免語意相近的選項同時出現在同一題。
  - 支援作答前純英文語境朗誦、作答後完整雙語例句逐句朗誦（`1.0x`／`0.85x` 語速切換）、**字根字源記憶**與原站勘誤註記。
- **模式 4：托福聽力訓練**
  - **4A 聽音辨字測驗**：先聽美式／英式發音盲選釋義（離線自動改用系統語音），支援語速調整與拼法提示。
  - **4B 聽力自動連播清單**：依序自動播放「英文發音 → 思考停頓 → 中文釋義」，可自訂朗讀次數、停頓秒數、佇列跳播，並自動記錄學習進度。
- **模式 5：例句挖空拼字**
  - 自動將托福雙語例句中的目標單字（含詞形變化）挖空練習，支援逐字提示與即時拼寫驗證。
- **詞庫檢索與錯題本**
  - 支援英文單字、中文釋義與學科即時搜尋，並可依「學習中／錯題本／收藏／到期／已熟記」快速篩選與集中複習。

### 安裝至 iPhone 主畫面

1. 使用 **iPhone Safari** 開啟部署好的 HTTPS 網址。
2. 點擊底部工具列 **「分享（↑）」→「加入主畫面」**。
3. 之後從主畫面圖示開啟即可全螢幕離線使用；日後版本更新時，點右上角 **⚙ 設定 → 檢查並強制更新版本** 即可立即套用新版且完整保留學習紀錄。

### iPhone 例句朗誦語音設定建議

單字發音使用真人錄製的 `.mp3` 音檔；**例句朗誦**則呼叫 iOS Safari 內建語音引擎（Web Speech API）。

> **iOS Safari 已知限制說明**：Apple 的 **Premium（超擬真）** 語音在手機 Safari 網頁沙盒中容易因取樣率衝突而出現破音失真。請改用 **Enhanced（進階）** 語音，並於 App 內選擇系統安全預設。

1. 在 iPhone 前往：
   - **英文系統**：**Settings → Accessibility → Spoken Content** *(新版 iOS 為 **Read & Speak**)* **→ Voices → English → English (US)**
   - **中文系統**：**設定 → 輔助使用 → 朗讀內容 → 聲音 → 英文 → 英文（美國）**
2. 下載並勾選 **Enhanced（進階）** 版本，例如 **`Zoe (Enhanced)`**、**`Ava (Enhanced)`** 或 **`Samantha (Enhanced)`**（請避免使用 `Premium` 版本）。
   - 若偏好英式發音，可於 **English (UK)** 下載 **`Daniel (Enhanced)`** 或 **`Stephanie (Enhanced)`**。
3. 回到 App 點右上角 **⚙ 設定 → 例句朗誦人聲** → 選擇 **`iOS 系統安全預設（不指定人聲，絕不破音）`** → 點擊 **「🔊 試聽」** 確認。
   - *為何下拉選單中看不到 `Zoe`？* 由於 iOS Safari 的防追蹤隱私限制，網頁僅能讀取系統公版語音清單（如 `Samantha`、`Daniel`），不會顯示額外下載的輔助使用人聲名稱。選擇「系統安全預設」並重開 App 後，iOS 便會直接套用你在系統設定中勾選的人聲且穩定不破音。
