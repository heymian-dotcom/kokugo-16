# 國語十六年

**打開網站：https://heymian-dotcom.github.io/kokugo-16/**

由小學一年級到高校三年級，再到大學文學部日本文學／日本語學專攻：用日本人的次序，重新讀一次「国語」。給識中文、已有 JLPT N1 或相近程度的讀者自學，介面是繁體中文，可以轉簡體。

- **174 課**：每課有本文、授業（板書和老師的發問）、語句、測驗、宿題，並有各學年的時間割、行事和通知表。
- **19 份考試**：學年末、高校入試型、共通テスト型、大學院入試型。全部是新寫的題目，不是真實試題。
- **70 篇著作權已過的文學原文**，可以直排、注音、逐句朗讀，點任何一個詞都有讀音和中、英、韓解釋。
- **字典**：約 1.7 萬個詞有中文和韓文釋義，其餘有英文；漢字列出音訓、粵音、普通話、韓音和筆順。
- 仍受著作權保護的作品（村上春樹、東野圭吾等）只有自己寫的導讀，沒有原文。自己買了電子書，可以把段落貼到「貼文讀解」查字，貼上的文字只留在你的瀏覽器。

學習記錄存在瀏覽器裏，不會上傳，也不會同步到其他裝置（擁有者登入後除外）。請間中在「設定」下載備份檔。

課程文字、考試題和中韓釋義由 Claude 撰寫，可能有錯；發現不對勁，以教科書和字典為準。資料來源和授權見 [NOTICE.md](NOTICE.md)。

## 本地試用

不用安裝或打包。在儲存庫資料夾執行 `python3 -m http.server`，打開 http://localhost:8000 。

## 檔案

- `index.html`、`css/`、`js/`、`img/`：網站本身，原生 HTML、CSS、ES 模組。`js/store.js` 是學習記錄，`js/fsrs.js` 是溫習間隔，`js/reader.js` 是課文閱讀器，`js/dict.js` 是字典，`js/tok.js` 是瀏覽器內分詞。
- `raw/`：內容原稿。`raw/units/` 每課一檔，`raw/years/` 學年，`raw/exams/` 考試，`raw/gloss/` 詞語的中韓釋義，`raw/yomi_fix.json` 核對過的讀音，`raw/extra/` 自己寫的練習短篇，`raw/plain/` 課文純文字。格式見 `raw/SPEC.md`。
- `data/`、`dict/`：由 `tools/` 產生，不要直接改。

## 修改課程

只改課文講解、測驗、學年或考試（`raw/units/`、`raw/years/`、`raw/exams/`），用標準的 Python 3 就可以：

```
python3 tools/check.py      # 檢查格式
python3 tools/lessons.py    # 重新產生 data/
```

要重做文學原文的注音或字典，需要先把來源資料放進 `tools/.src/`（或者用環境變數 `KOKUGO_SRC` 指定）：青空文庫文字檔、jamdict-data 1.5、unidic-lite 1.0.8、mecab-ipadic-seed、KanjiVG、Kanjium 聲調表、libhangul 漢字表、to-jyutping。各檔案的位置寫在每個程式的開頭。次序是 `build_texts.py` → `kanji.py` → `sounds.py` → `dictfull.py` → `tok_build.py` → `build.py`。

**不要改動課的 `id`、語句的 `w`、考試的 `id`**，學習記錄靠它們對應。

## AI 老師（只限擁有者）

批改、解釋、問老師、AI 朗讀、朗讀檢查和跨裝置同步，要經擁有者自己的後端，登入後才會出現；其他人見不到，也不會連接後端。安裝和管理見 [server/README.md](server/README.md)，設計和接口見 [server/DESIGN.md](server/DESIGN.md)。

- `js/cloud.js` 是登入與同步，`js/oai.js` 是 AI 核心，`js/login.js` 是登入和安全頁，`js/player.js` 是語音播放器。
- 改 `js/` 只需要推送網頁；改 `server/lib/` 才要重新執行安裝程式。
- 本機試用（假 OpenAI，不收費）：在 `server/` 執行 `npm ci`，再執行 `node dev.mjs`。
