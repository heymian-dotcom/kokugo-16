# 資料來源與授權

這個儲存庫的不同部分有不同的授權。要轉用任何一部分，請先看這裏。

## 第三方資料

| 用在哪裏 | 來源 | 授權 |
|---|---|---|
| `dict/`、`data/eng.json`、`data/gloss.json`、`data/kanji.json`、`data/texts/` 的英文釋義和詞條 | JMdict、KANJIDIC2，© [Electronic Dictionary Research and Development Group](https://www.edrdg.org/)，經 jamdict-data 1.5 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)，見 `licenses/JMdict-KANJIDIC2-EDRDG.md` |
| `data/strokes-*.json` 筆順 | [KanjiVG](https://kanjivg.tagaini.net/)，© Ulrich Apel | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)，見 `licenses/KanjiVG.txt` |
| `dict/` 的聲調 | [Kanjium](https://github.com/mifunetoshiro/kanjium)，© Uros O. | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `data/kanji.json` 的音訓與學年 | 《常用漢字表》（平成 22 年內閣告示），經日文維基百科整理 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `dict/tok-*.json` 瀏覽器內分詞 | mecab-ipadic，奈良先端科學技術大學院大學、ICOT | 見 `licenses/mecab-ipadic.txt` |
| 課文的自動注音 | UniDic，© The UniDic Consortium | BSD，見 `licenses/UniDic.txt` |
| 韓國漢字音 | libhangul 漢字表，© Choe Hwanjin | BSD，見 `licenses/libhangul-hanja.txt` |
| 粵拼 | to-jyutping，© Cantonese Computational Linguistics Infrastructure Development Workgroup | BSD，見 `licenses/to-jyutping.txt` |
| `js/firebase-auth.js` Google 登入 | Firebase JS SDK 13.5.1，© Google LLC，由 `tools/firebase-auth.js` 打包 | Apache-2.0，見 `licenses/firebase-Apache-2.0.txt` |
| `data/t2s.json` 繁簡對照 | OpenCC，經 opencc-js | Apache-2.0，見 `licenses/OpenCC-Apache-2.0.txt` 和 `licenses/opencc-js.txt` |

The pitch accent notation, verb particle data, phonetics, homonyms and other additions or modifications to EDICT, KANJIDIC or KRADFILE were provided by Uros O. through his free database.

以上資料都經過挑選、合併和改格式。由 CC BY-SA 資料衍生的檔案（`dict/`、`data/eng.json`、`data/gloss.json`、`data/kanji.json`、`data/hanzi.json`、`data/strokes-*.json`、`data/texts/` 內的詞條）以同一授權 CC BY-SA 4.0 提供；筆順檔案為 CC BY-SA 3.0。

## 文學原文

`raw/plain/`、`raw/reading/ao*.txt` 和 `data/texts/` 的文學作品來自[青空文庫](https://www.aozora.gr.jp/)，每篇末尾列出底本、輸入者和校對者。這些作品在日本和香港的著作權保護期已過。其他地方的保護期可能不同：例如在美國，1931 年或以後發表的作品有些仍受保護。轉載前請查當地法律。

新增的 37 篇青空文庫原作均在 [延伸閱讀目錄](raw/reading/catalog.json) 列出圖書卡、底本、輸入者和校對者。轉換文字時保留原來的注音，分詞和補加的讀音由本站處理。

詩歌、古文、漢文的原文參考維基文庫、青空文庫和通行教科書本文，每段原文標明底本。〈たけくらべ〉用青空文庫的新潮文庫本，〈浅茅が宿〉用青空文庫的角川文庫本（只取上田秋成的原文，現代語譯和語注由本站重寫），〈夕顔〉用維基文庫的渋谷栄一校訂本文。

## 仍受保護的作品

村上春樹、東野圭吾、レオ・レオニ、あまんきみこ等作品沒有收錄原文。相關課堂有介紹、發問和測驗，另選的延伸閱讀會獨立標出來源。教科書目錄只列標題，來源是[光村圖書出版](https://www.mitsumura-tosho.co.jp/)的公開頁面。本網站與任何出版社、學校和考試機構無關。

## 課程文字

延伸閱讀的發問、提示和 `raw/reading/read-*.txt` 的 16 篇練習由 OpenAI Codex 協助撰寫。原有課文講解、板書、發問、測驗、考試題、範文、現代語譯、中譯，以及中文和韓文釋義，都由 Claude 撰寫。考試題仿照日本學校的形式，不是真實試題。內容可能有錯，以教科書和字典為準。
