# AI 老師後端：安裝和管理

這個網頁任何人都看得到，但 AI 老師只有擁有者可以用。後端放在你自己的 Google Cloud，負責三件事：保管 OpenAI 金鑰、核實你的登入（只認你一個 Google 帳戶）、儲存學習記錄。不安裝後端，網頁其他功能照常使用。

## 安裝（約 15 分鐘，只需做一次）

**有圖的逐步教程：https://heymian-dotcom.github.io/kokugo-16/guide.html** ，包括怎樣在 OpenAI 加值和建立金鑰。以下是簡短版。

先準備：

- Google Cloud 專案，並且已[連結帳單帳戶](https://console.cloud.google.com/billing/linkedaccount)。網頁認的是編號 `280226917634` 的專案，用其他專案也裝得到，但要請維護者改網頁設定。
- [OpenAI API 金鑰](https://platform.openai.com/api-keys)，權限選 All。API 要另外付費，ChatGPT 訂閱不包括在內。

步驟：

1. 用專案擁有者的 Google 帳戶打開 [Cloud Shell](https://shell.cloud.google.com/)。出現「授權」就按「授權」。
2. 貼上這一行，按 Enter：

   ```sh
   d=$(mktemp -d) && git clone -q --depth 1 --filter=blob:none --sparse https://github.com/heymian-dotcom/kokugo-16 "$d" && git -C "$d" sparse-checkout set server && python3 "$d/server/setup.py"
   ```

3. 看清楚會建立甚麼、費用和地區說明，輸入 `y`。
4. 確認用來登入網站的 Google 帳戶：正確就按 Enter。程式會自動開啟 Firebase 的 Google 登入；自動做不到的步驟，它會寫明在 Firebase 網頁按哪裏。
5. 貼上 OpenAI 金鑰，按 Enter。畫面不會顯示任何字，這是正常的。
6. 等 5 至 10 分鐘，見到「全部完成」。打開網站，按「用 Google 帳戶登入」。

**已經裝好，用 passkey 和密碼登入的，**貼上同一行指令，選 1，再確認 Google 帳戶，就會改用 Google 登入。金鑰、學習記錄和登入中的裝置都不變。

中途斷線或者關了畫面，重新貼上同一行就會接着做，不會重複建立。

## 裝好之後

1. 到網頁的「設定」→「自我測試」，按一下就用真的 OpenAI 逐項試：文字、朗讀、聽寫、圖像、語音課……。每項會說明成功與否和怎樣處理，開始前會先列出估計費用。
2. 頂部的「職員室」是全部功能的入口。平時不用特地去：課文頁有「聽老師讀」「讀給老師聽」「精讀」，授業頁可以開聲上課，交卷後可以請老師批改全卷，圖書室可以影自己的書。
3. 替這個 Google 帳戶[開啟兩步驗證](https://myaccount.google.com/security)。它就是大門的鑰匙。

## 日後管理

貼上同一行指令，就會出現選單：

| 選項 | 用途 |
|---|---|
| 1　更新 | 換上最新的後端程式。登入、金鑰和學習記錄不變。未設定 Google 登入的話，會順便設定。 |
| 2　換金鑰 | 新金鑰核對成功後才換上，舊的會停用。記得到 OpenAI 刪除舊金鑰。 |
| 3　設定 Google 登入 | 設定，或者換另一個 Google 帳戶。換了之後，用舊帳戶登入的裝置要重新登入，學習記錄保留。 |
| 4　費用上限 | 每月 AI 費用到了上限就停用 AI，下個月恢復。預設 200 美元。 |
| 5　檢查狀態 | 只查看，不作改動。 |
| 6　Claude 金鑰 | 可選。加入或更換 Anthropic 的 API 金鑰（支援 `sk-ant-usr-` 個人金鑰及 `sk-ant-api` 工作區金鑰），並更新後端。做法見[教程](https://heymian-dotcom.github.io/kokugo-16/guide.html#claude)。 |

也可以在指令最後加 `--update`、`--key`、`--claude`、`--google`、`--limit 50` 或 `--status`，直接執行。

## 費用

- **Google Cloud**：一個人日常使用，估計每月 0 至 3 美元。沒有人使用時伺服器會自動停下。使用期間以及之後約 15 分鐘才計費，每小時約 0.07 美元，每月首 60 多小時通常在免費額度內。
- **Claude**（可選）：按用量收費，和 OpenAI 一起計入後端的每月上限。Claude 訂閱不包括 API。
- **OpenAI**：按用量收費。後端的上限是估算，並非帳單。建議同時在 [OpenAI 設定每月硬上限](https://platform.openai.com/settings/organization/limits)（Enforce a hard limit）。

## 使用地區

OpenAI 的[支援地區名單](https://developers.openai.com/api/docs/supported-countries)目前沒有香港。官方說明：在名單以外的地方使用或提供服務，帳戶可能被封鎖或暫停。

即時語音課的聲音由你的裝置直接連到 OpenAI，會用你所在地的 IP；其餘功能只由東京的後端連線。所以只有語音課接不通、其他功能正常的時候，也可能是地區的限制。

## 安全

- 金鑰只存放在 Google Secret Manager，不會出現在網頁、指令記錄、檔案或日誌。
- 不要把金鑰傳給任何人，包括維護者。安裝程式的錯誤訊息可以轉交維護者。
- 登入狀態存放在瀏覽器。同一個 GitHub 帳戶的其他 Pages 網站和這個網站屬於同一來源，那些網頁的程式也讀得到登入狀態和學習記錄。所以不要在那些網站加入來歷不明的程式，不再使用的就關掉 Pages。要完全隔開，就要替這個網站用自訂網域，或者搬到另一個 GitHub 組織，詳情見 [DESIGN.md](DESIGN.md)。
- 借用或共用的電腦，用完到「登入與安全」選「登出並清走本機記錄」。只按「登出」的話，學習記錄仍留在該瀏覽器。
- 見到不認得的登入記錄，馬上登出所有裝置，再檢查 Google 帳戶。
- Firebase 的網頁設定（`apiKey`、`authDomain`）是公開的識別資料，不是秘密；准不准入由後端核對電郵決定。擁有者的電郵只存放在你自己的 Cloud Run 環境變數，不在這個儲存庫，亦不會在公開的狀態頁出現。
- 在建立的服務帳戶之中，負責運行的一個只能讀寫 `kokugo` 資料庫、一個儲存空間和兩至三項秘密（含可選的 Claude 金鑰）。

## 停用

在 [Cloud Run](https://console.cloud.google.com/run) 刪除服務 `kokugo-ai`，AI 就會停用，學習記錄仍然保留。重新貼上安裝指令可以恢復。要連資料一併刪除，再到控制台刪除 Firestore 的 `kokugo` 資料庫（先關閉刪除保護）、名稱以 `kokugo-ai-` 開頭的儲存空間，以及 Secret Manager 內全部 `kokugo-ai-` 秘密（`openai`、`secret`，以及如有加入的 `anthropic`）。

維護者請看 [DESIGN.md](DESIGN.md) 和 [FEATURES.md](FEATURES.md)。測試：在 `server/` 執行 `npm test`、`npm run e2e`、`npm run test:pages` 和 `python3 test/test_setup.py`。
