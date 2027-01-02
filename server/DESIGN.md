# AI 老師：設計與接口約定

公開網頁（GitHub Pages）＋一個只有擁有者能用的小型後端（Google Cloud Run）。後端保管 OpenAI 金鑰、核實登入、保存學習記錄。網頁的任何人都看得到，AI 只有擁有者能用。

原則
1. **後端薄而穩定**：只做登入、轉發、記帳、儲存。教學內容、prompt、流程全部在網頁的 `js/`，改功能只需要推送網頁，不用重新部署後端。
2. **金鑰不離開後端**：不進網頁、回應、日誌、錯誤訊息或儲存庫。
3. 沒有登入時，網站和現在完全一樣；後端停了，本機功能照常。
4. 前端是原生 ES module，沒有打包步驟，要在 **iOS 16.0 Safari** 運作（不可用正則 lookbehind、`light-dark()`、`Object.groupBy`、`Array.prototype.toSorted`、CSS nesting、`DecompressionStream` 等 16.4 或以後才有的功能；`js/old.js` 已補 `at`／`hasOwn`／`structuredClone`）。
5. 模型輸出一律當作不可信文字，經 `html```（`js/dom.js`）轉義後才顯示。
6. 介面文字：繁體中文書面語、香港用詞；日文內容標 `lang="ja"`。沿用 `css/app.css` 的樣式和變數，不加新字體、不用 emoji。

## 1　登入

單一擁有者。設定了 Google 登入（部署程式的預設）就用 Google 帳戶；沒有設定才用 passkey 加密碼。兩者最後都換成同一種 session token，其餘接口不用知道是哪一種。

### Google 登入（`lib/google.mjs`、`signin.html`、`js/signin.js`）

- 環境變數 `OWNER_EMAIL`、`FIREBASE_PROJECT`、`FIREBASE_KEY`、`FIREBASE_DOMAIN`，四個都有才開；只有一部分就拒絕啟動。都不是秘密，但電郵不會在公開接口出現。
- 流程：`signin.html` 用 Firebase Auth 的彈出視窗取得 ID token → `POST /v1/google/login` → 後端核對 RS256 簽名（Google 的 JWK，按 `max-age` 快取）、`aud`、`iss`、`exp`、`iat`、`auth_time`（4 分鐘內）、`sign_in_provider` 是 `google.com`、`email_verified`、電郵等於擁有者 → 發 session token。每個 ID token 只可用一次。
- 任何 Google 帳戶都可以在 Firebase 那邊「登入」，這沒有給他任何權限：資料庫、金鑰和 AI 全部在後端後面，後端只認一個電郵。
- Firebase 的登入狀態只留在記憶體，不寫入瀏覽器。SDK 打包成 `js/firebase-auth.js`，由 `tools/firebase-auth.js` 產生，做法寫在檔案開頭。
- 登入頁獨立一頁，因為 Google 的元件要放寬 CSP；`index.html` 的 CSP 不變。
- 換擁有者電郵，用舊電郵登入的 session 即時失效。
- 開了 Google 登入：設定碼失效；已有的 passkey 和密碼留作後備（`#login-passkey`），可以刪到一個不剩，密碼會一併清走；沒有密碼時不能再加 passkey。
- 網頁和後端分開更新：`/v1/status` 沒有 `google` 就顯示舊的登入頁。

### passkey 加密碼（未設定 Google 登入時，或者作後備）

**先 passkey，後密碼，兩樣都要**。密碼只有在 passkey 簽名有效時才會核對，所以陌生人連試密碼的機會都沒有。

- RP ID：`heymian-dotcom.github.io`；允許的 origin：`https://heymian-dotcom.github.io`。由環境變數 `RP_ID`、`ORIGIN` 設定，本地測試是 `localhost`、`http://localhost:8124`。
- WebAuthn 用 `@simplewebauthn/server`：`residentKey: required`、`userVerification: required`（伺服器端 `requireUserVerification: true`）、attestation `none`。登入 options 不列出憑證。
- challenge 不寫資料庫：`base64url(隨機32位元組 ‖ 用途 ‖ 到期時間 ‖ HMAC)`，5 分鐘有效，用途分 `setup`／`login`／`reauth`／`passkey`；驗證成功時把 challenge 雜湊記為已用，拒絕重放。
- 密碼：至少 12 個字元，擋掉常見密碼；`scrypt`（N=65536, r=8, p=1, 64 位元組，隨機鹽）再以伺服器秘密做 HMAC。比較用 `timingSafeEqual`。
- 有效 passkey 之下連續錯 5 次密碼：鎖 15 分鐘，之後每次加倍，上限 24 小時。
- 首次設定：部署程式產生一次性設定碼（32 位元組），後端只有它的 SHA-256 和到期時間（環境變數 `SETUP_HASH`、`SETUP_UNTIL`，預設 1 小時）。用過即作廢（資料庫記下雜湊）。已有擁有者時，只有部署程式以 `--reset` 重新發碼才能再設定；重新設定會移除舊 passkey、舊密碼、所有登入，保留學習記錄。
- session：token 是 16 位元組隨機值加 16 位元組伺服器 HMAC（43 個字元），先驗 HMAC 才讀資料庫，亂造的即時拒絕；資料庫只存 SHA-256。閒置 14 日或滿 60 日失效。前端放在 `localStorage['kokugo16.cloud']`，用 `Authorization: Bearer` 送出，不用 cookie。
- 重要操作（加／刪 passkey、改密碼、調高每月上限、登出另一部或所有裝置）要在 5 分鐘內 reauth。剛登入、剛設定也不算，所以單憑偷來的 token 不能接管帳戶。
- 不可刪除最後一個 passkey（開了 Google 登入除外）。刪除 passkey 時，用它登入的其他裝置一併登出。
- 登入事件的 `kind`：`setup`、`reset`、`login`、`reauth`、`bad_password`、`locked`、`logout`、`logout_all`、`session_removed`、`passkey_added`、`passkey_removed`、`password_changed`、`limit_raised`、`google_login`。
- 登入錯誤一律同一句「登入不成功」，不說明是 passkey 還是密碼錯；鎖定時可說明要等多久（此時已過 passkey）。
- 所有請求核對 `Origin`；CORS 只回允許的 origin，`Vary: Origin`。未登入的端點按 IP 限流（記憶體內即可）。**不設全局上限**：全局的名額會被大量來源（一段 IPv6 就夠）佔滿，擁有者反而登入不到。所以陌生人的請求要在碰資料庫之前就拒絕：先核對設定碼本身；passkey id 先對照三秒內的名單（`/v1/status` 的 `ready` 也用這份）；未收齊的 body 每個實例最多留 20 個，滿了請等得最久的先走。
- 後端網址寫死在 `js/cloud-config.js`，**絕不可由連結、查詢參數或 fragment 指定**（否則假後端可以騙取密碼並轉發 passkey 簽名）。只有網頁在 `localhost`／`127.0.0.1` 時才用本地後端。
- 頁面在 iframe 內時不顯示登入。

### 同一 origin 的其他網頁：未解決的限制

`localStorage` 以 origin 計，不分路徑。同一個 GitHub 帳戶的所有 Pages 專案都在 `https://heymian-dotcom.github.io` 之下，任何一個的腳本都可以讀到登入 token，或者開一個本網站的分頁直接操作畫面。換成 cookie、IndexedDB 或加密都擋不住，CSP、CORS 和 Origin 核對也分不出來。

- 後果：可以讀寫全部學習記錄（包括 `ai/karte`）、使用 AI 額度，直到登出或過期。改密碼和加減 passkey 要 reauth，但擁有者自己剛 reauth 的五分鐘內擋不住；同源的假登入頁亦可以騙取密碼和 passkey 簽名。
- 唯一穩妥的做法是獨立的 origin：自訂網域，或者另開一個 GitHub 組織專門放這個網站。要改 `server/setup.py` 的 `SITE`、`js/login.js` 的 `HOME`、README 的網址；RP ID 跟着變，舊 passkey 不能再用，要以 `--reset` 重新設定，各裝置的本機記錄先登入同步或下載備份。
- 未搬之前：同一帳戶的其他 Pages 專案不可載入第三方腳本，不可把訪客輸入或網址內容當作 HTML 顯示，合併別人的改動前要看清楚；不用的專案關掉 Pages。懷疑外洩就登出所有裝置，再改密碼，並檢查 passkey 和登入記錄。

## 2　後端 HTTP 接口

全部 JSON，除非註明。錯誤：`{"error":{"code":"…","message":"…"}}`。code 只用以下幾種：
`bad_request` 400、`login_required` 401、`bad_login` 401、`reauth_required` 403、`setup_closed` 403、`not_owner` 403（Google 帳戶不是擁有者）、`google_down` 503（取不到 Google 的公開金鑰）、`forbidden` 403、`not_found` 404、`conflict` 409、`too_large` 413、`locked` 429（附 `retry` 秒）、`rate_limited` 429（附 `retry`）、`budget` 402、以及上游問題：`upstream_key`（金鑰無效）、`upstream_quota`（額度或上限用完）、`upstream_region`（地區不受支援）、`upstream_model`（沒有這個模型的權限，附 `model`）、`upstream_verify`（要先核實機構）、`upstream_refused`、`upstream_busy`、`upstream_error`，HTTP 502（`upstream_busy` 503，附 `retry`）；後端自己出錯是 `internal` 500。`bad_request` 和上游問題可以另附 `param`（哪個欄位）和 `upstream`（上游的錯誤代號）；上游說參數不對時回 `bad_request`。`message` 是英文短句，不含金鑰、不含使用者內容；前端自己有中文說明。

| 方法與路徑 | 說明 |
|---|---|
| `GET /v1/status` | 公開。`{"ok":true,"ready":有沒有擁有者,"passkey":有沒有 passkey,"version":"…","google"?:{apiKey,authDomain,projectId}}` |
| `POST /v1/google/login` | `{token,device}`，Firebase 的 ID token → `{token}` |
| `POST /v1/google/reauth` | `{token}`，需登入；作用同 `/v1/reauth/finish` |
| `POST /v1/setup/options` | `{code}` → WebAuthn creation options |
| `POST /v1/setup/finish` | `{code,password,credential,device}` → `{token}` |
| `POST /v1/login/options` | → WebAuthn request options |
| `POST /v1/login/finish` | `{credential,password,device}` → `{token}` |
| `POST /v1/reauth/options`、`/finish` | 同上，需登入；成功後該 session 5 分鐘內視為新鮮 |
| `POST /v1/logout` | `{all?:true}` |
| `GET /v1/me` | `{passkeys:[{id,name,created,used}],sessions:[{id,device,created,seen,current}],events:[最近 30 項登入事件 {t,kind,device}],usage:{…同 /v1/usage},media:bool}` |
| `POST /v1/passkeys/options`、`/finish` | 加一個 passkey，`{credential,name}` |
| `DELETE /v1/passkeys/{id}`、`DELETE /v1/sessions/{id}` | 都要先 reauth |
| `POST /v1/password` | `{password}` |
| `GET /v1/models` | 上游 `/v1/models` 的 id 陣列，伺服器快取 1 小時 |
| `POST /v1/respond` | 轉發 Responses API。body 就是上游格式，伺服器只留白名單欄位，強制 `store:false`、`stream:true`。另可帶 `task`（記帳用標籤 `[a-z0-9-]{1,24}`，不送上游）。回應是**原樣轉發的 SSE**。上游在開始串流前出錯就回 JSON 錯誤；開始後出錯就轉發上游的錯誤事件；上游中途斷線就補一個 `{"type":"error","code":"stream_cut"}`。超過 15 秒沒有輸出時，在事件之間插入 `: ping` 註解行。客戶端斷線要取消上游 |
| `POST /v1/claude` | 可選的第二位老師（`lib/claude.mjs`，官方 SDK）。有 `ANTHROPIC_API_KEY` 才可用，`GET /v1/models` 會多一個 `claude-opus-5-6`。body：`{task, system, context, input, effort, schema, tools, last, max}`，`effort` 預設 `max`；`input` 和 Responses 的項目同形。串流事件也和 `/v1/respond` 同形，完成時 `output` 第一項是 `{type:'claude',content}`（含思考區塊），下一輪要原樣送回。格式對不上會自動重試一次，`pause_turn` 自動接續，拒答時由 Anthropic 換另一個 Claude 模型（server-side fallback）。費用計入同一個上限。 |
| `POST /v1/speak` | `{text≤600字,voice?,style?,engine?:"realtime"\|"audio",model?,fresh?}` → `{id,ms,said}`。以內容雜湊快取，已有就直接回；`said` 是模型回報的逐字稿。逐字稿與原文不符會自動重試和換引擎，仍不符就回 `upstream_error`（`upstream:"transcript_mismatch"`），並記住 14 日，期間直接回同樣的錯誤，不再付錢試；`fresh` 略過快取和這份記錄 |
| `POST /v1/transcribe` | 二進位音訊（`Content-Type` 為音訊類型，≤24MB），查詢參數 `prompt`、`keywords`（逗號分隔）、`lang`（預設 `ja`）→ `{text}` |
| `POST /v1/image` | `{prompt,size?,quality?,model?,refs?:[media id],tag?}` → `{id}`。中途斷線會繼續畫完，三十分鐘內用同樣要求再要就交回同一張；帶 `tag`（≤80 字，不送上游）的，交出去之後也留三十分鐘，換一個 `tag` 才會重畫 |
| `POST /v1/live` | `{sdp,session}`，session 為上游格式（白名單）→ `{id,sdp,ends}`（`ends` 是毫秒時間）。只收 `gpt-live-…` 模型，委派只准 `responses`／`client`。同時只准一節，否則 `conflict`，附進行中那節的 `id`，可以先 `/end` 再開；上限 60 分鐘 |
| `POST /v1/live/{id}/beat` | 每 45 秒一次 → `{left}` 秒，0 表示已結束；超時或超出預算就由伺服器結束該節。可帶 `{video}`：已開鏡頭的累計秒數（鏡頭另外收費，後端看不到） |
| `POST /v1/live/{id}/end` | 結束並記帳 → `{ok,seconds,usd}`。可帶 `{seconds,video}`：瀏覽器收到的 `session.closed` 秒數，後端自己問不到時採用。超過 3 分鐘沒有 beat 的一節當作已結束 |
| `GET /v1/media/{id}` | 取回快取的聲音或圖像（二進位，正確 `Content-Type`，`Cache-Control: private, max-age=31536000, immutable`，`Vary: Origin, Authorization`：登出後不可以由瀏覽器快取取回；圖像是 `private, no-store`，不留在磁碟） |
| `PUT /v1/media` | 上傳相片（≤12MB，jpeg／png／webp，核對檔頭）→ `{id}` |
| `DELETE /v1/media/{id}` | |
| `GET /v1/data?after=N` | `{rev,docs:{路徑:{rev,data}},gone:[路徑]}`；省略 `after` 給全部 |
| `POST /v1/data` | `{ops:[{op:"set"\|"merge"\|"delete",path,data,base?}]}`（≤50 項）→ `{rev,stale?:[路徑]}`。`merge` 是遞迴合併物件（陣列整個取代），文件不存在回 `not_found` 並且整批不做。`base` 是寫的一方見過的版本（該文件的 `rev`，未見過是 0）：後端那一份比它新就不寫，路徑列在 `stale`，其餘照寫；已刪除的文件不算較新。沒有 `base` 就無條件寫入 |
| `GET /v1/usage` | `{month,usd,cap,tasks:{標籤:usd},models:{…},days:{…}}` |
| `PUT /v1/limit` | `{usd}`（調高要 reauth） |

資料路徑：`^(lists/[a-z]{1,12}/[^/\s]{1,200}|[a-z0-9-]{1,40}(/[A-Za-z0-9._-]{1,120})?)$`（例：`prefs`、`srs-3`、`ai/karte`、`lists/own/<id>`），單份 ≤ 900KB，一次 `POST /v1/data` 合計 ≤ 9MB。`after` 大於現有 `rev` 時當作資料庫重建過，給全部。
媒體 id：`^[a-f0-9]{40}$`。
`respond` 模型白名單：`^gpt-\d+(\.\d+)?(-(astra|sol|terra|luna|pro|mini))?$`；工具只准 `function`、`web_search`。`input` 的項目只准 `message`、`reasoning`、`function_call`、`function_call_output`、`web_search_call`、`compaction`、`additional_tools`、`configuration_update`；後兩種夾帶的工具和 `reasoning` 守同一套規則（即時語音的 `session.input` 只准訊息）。上游 body 上限 32MB。
每月上限預設 US$200，到了就回 `budget`。費用按 `usage` 和價目表估算，未知模型按最貴一種計。金額是估算，實際以 OpenAI 帳單為準。
日誌只記：時間、路徑、狀態碼、耗時、任務標籤、模型、token 數、費用。不記內容、token、IP 全址。

環境變數：`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`（可選）、`SERVER_SECRET`、`ORIGIN`、`RP_ID`、`OWNER_EMAIL`、`FIREBASE_PROJECT`、`FIREBASE_KEY`、`FIREBASE_DOMAIN`、`SETUP_HASH`、`SETUP_UNTIL`、`STORE`（`firestore`｜`file:<目錄>`）、`FIRESTORE_DB`、`BUCKET`、`OPENAI_BASE`、`ANTHROPIC_BASE`、`GOOGLE_CERTS`（後三者僅限測試用，只有 `STORE=file:` 時才接受非預設值）、`PORT`、`LIMIT_USD`、`LIMIT_AT`。

部署的約定（`server/setup.py`）
- Cloud Run 服務 `kokugo-ai`，`asia-northeast1`，專案編號 `280226917634`，所以網址是 `https://kokugo-ai-280226917634.asia-northeast1.run.app`（寫死在 `js/cloud-config.js`）。由 `server/Dockerfile` 建置，聽 `PORT`。
- `SETUP_HASH`：設定碼文字（base64url、無填充、43 個字元）的 SHA-256，小寫十六進位。`SETUP_UNTIL`：Unix 秒。部署程式只在未有擁有者，或者 `--reset` 時寫入，所以後端見到有效而未用過的碼就可以接受，不用另外分辨。
- `SERVER_SECRET`：32 位元組的 base64url 文字，當作不透明字串用，永不更換（更換會令密碼失效）。
- `LIMIT_USD`（數字）、`LIMIT_AT`（Unix 秒）：部署程式設定的每月上限和設定時間，可以沒有。與 `PUT /v1/limit` 存下的值比較，時間較新的生效；兩者都沒有就用預設 200。
- 每次啟動都有 CPU（不按請求限制），所以回應完結後的記帳和計時器可靠；但沒有請求約 15 分鐘後，實例會關掉。
- `/v1/status` 的 `ready` 要真的讀過資料庫才回答；讀不到就回 5xx，部署後的檢查靠它發現權限問題。

## 3　前端模組

- `js/cloud-config.js`：`export const CLOUD`（後端網址）。
- `js/cloud.js`：登入狀態與接口。
  - `cloud.ready()`（後端有沒有開通，快取）、`cloud.in`（已登入）、`onCloud(f)`、`login(password)`、`setup(code,password,name)`、`reauth(password)`、`logout(all)`、`addPasskey(name)`、`api(path,{method,body,raw,signal,wait})`（`wait` 毫秒內未完成就是 `timeout`，和自己取消的 `cancelled` 分開；`raw:'blob'` 讀完整份才傳回）。401 `login_required` 自動登出並通知。
  - `cloudUse(name)`：和 `window.claude.use` 同樣的介面，讓現有 `store.js`、`voice.js` 不用知道後面是誰：`db`（collection／doc／onSnapshot／get／set／update／delete，路徑前綴 `data/users/owner/` 送出前去掉；id 內的 `/`、`%`、空白會轉成 `%xx`）、`user`（`id()` → `'owner'`）、`tts`。
  - 同步的衝突：`db` 的寫入都帶 `base`。別的裝置寫過而這裏未見過時，`cloud.js` 先取回那一版交給 `store.js` 合併，再重寫（錯誤碼 `conflict`，`store.js` 內部處理）。作文、筆記以後寫的為正本，另一份留在該項的 `old:[{text,at}]`；進度、成績取高的；溫習卡以後評的為準；刪除之後別人改過的不刪。
  - `getDoc(path)`（沒有就是 null）、`setDoc(path,data)`、`mergeDoc(path,data)`、`dropDoc(path)`、`listDocs(prefix)` → `[{path,data}]`：AI 功能自己的資料，放在 `ai/…`。寫入即時反映在 `getDoc`；斷線時傳回 `false`，會自動補交，不用自己重試。這些文件不帶 `base`，整份以最後送達的為準；會由兩部裝置同時改的內容，要一項一份文件，或者用 `mergeDoc` 只寫自己改的部分。`mergeDoc` 遇到文件未存在會建立；兩部裝置都以為是自己建立時會合併，不會互相蓋掉。未送達的存在 `localStorage['kokugo16.cloudq.<分頁編號>']`，每個分頁一份；分頁開着就握着同名的鎖（Web Locks），關掉後由其他分頁接手。
  - `freshDoc(path)`：先向後端取最新的再讀；要知道別的裝置做到哪裏時用。`beforeOut`：登出之前要收尾的事（語音課報告結束）。
  - 錯誤一律是 `{code}`；除了後端的 code，另有 `offline`、`timeout`、`cancelled`（自己取消，不用顯示）、`passkey_*`。
- `js/oai.js`：AI 核心。
  - `MODELS`：`best`、`main`、`fast`、`tiny` 全部先用 gpt-6.3-astra（擁有者要求），`respond` 會把各功能寫的 effort 升檔（low→high、medium→xhigh、high→max）並用加速通道，`tiny` 等、`ear`（聽聲，沒有後備），各附後備次序；`model` 寫角色名；登入後對照 `/v1/models` 選用。
  - `respond({task,model,effort,system,context,input,schema,tools,choice,verbosity,onText,onStep,onTool,signal,max})` → `{text,json,cites,usage,model,history,cut}`。`context` 是今次才有的背景（日期、病歷摘要），放在 `system` 之後；`onText({text,delta})`；`onStep({kind:'search'|'tool',name})`；`history` 可直接接上下一輪的 `input`。`schema` 和工具的 `parameters` 只要寫 `properties`，`required`／`additionalProperties` 會自動補上。`system` 放在 `input` 第一個 `developer` 訊息，夠長（約 1,200 字）就在尾端加快取斷點；`schema` 用 strict JSON schema；`onTool(name,args)` 回傳字串或物件，自動完成工具往返（最多 8 輪）。
  - `speak(text,opt)` → 可播放的 blob URL、`voiceOf(text,opt)` → `{id,ms,said}`、`transcribe(blob,opt)`（檢查讀音時不可給課文作 `prompt`）、`image(opt)` → media id、`putMedia(blob)` → media id、`dropMedia(id)`、`mediaURL(id)` → blob URL（有快取）、`dataURL(blob)`（給 `input_image`／`input_audio`）。CSP 不准 `fetch(blob:)`，要原始內容就留着 Blob。
  - `respond({by:'claude', only?})`：由 Claude 答，一律最高強度。未接上或它做不到，就自動由 GPT 做，結果的 `by`、`swap` 說明實際是誰和原因；`only:true` 不代替，直接報錯（問老師、対談、自我測試）。`claudeReady()`、`hasClaude()` 查有沒有接上。寫法和錯誤說明在 `js/claude.js`。
  - `during(f)`：工作期間不讓螢幕關（Screen Wake Lock，iOS 16.4 起）；`respond`、`image`、`transcribe`、`download` 已經包好。連線斷了而期間離開過畫面，錯誤附 `away`。
  - `tryAgain(text,opt)`：讀不準而記下了的一句，下次要的時候重新合成。
  - `Recorder`：錄音（iOS `audio/mp4`），有音量、時間、最長秒數；離開畫面、錄滿、咪被收回都會自己停（`onEnd(原因)`），錄到的仍在，叫 `stop()` 取得；`toWav(blob)`；`pickPhoto({camera})` → `{blob,w,h}` 或 null：選相或影相，轉正、縮到長邊 2048、JPEG，去除 EXIF；`shrink(blob,{crop,turn})`：裁剪和旋轉。
  - `aiMessage(e)`：錯誤碼 → 中文說明。要去別處處理的，連結登記在 `js/ai-ui.js` 的 `cures`，`errBox()` 會畫出來；`#aitest-<錯誤碼>` 直接打開那一種的處理方法。
- `js/player.js`：全站共用一個 `<audio>`。`play(items,{id,from,rate,gap,ahead,title,onLine,onMiss})`（項目可以是 `{text…}`、`{media}`、`{url}`：自己的錄音或離線聲音、`{wait: 毫秒}`：靜音）、`stop`、`pause`、`resume`、`seek(句)`、`setRate`、`onPlayer(f)`。要在使用者手勢內呼叫；不可自己 `new Audio()`，否則 iOS 不會自動接着播下一句。
- `js/login.js`：`#login`、`#setup-<碼>`、`#security` 三頁，用到才下載，`acts`／`input`／`submit` 載入時併入 `app.js` 的事件表。「登出」保留本機記錄；「登出並清走本機記錄」（`store.js` 的 `forget()`）給共用的電腦用，其他分頁的一份也會清走。登出後或未登入時有人在這部裝置寫過東西，登入頁會列出項數，由本人決定合併還是清走。
- `js/store.js`：備份檔和雲端的內容都是不可信的鍵名，所以記錄用沒有原型的物件，日期和裝置代號核對過格式才收。自己的資料結構要用外來字串做鍵時，也用 `Map` 或 `Object.create(null)`。寫字的欄用 `saveText(id,text,more,seen)`，打字期間別處傳來的新版不會被蓋掉。
- `js/ai.js`：批改、解釋、對話、釋義的入口，按登入狀態轉給 Claude（claude.ai 內）或 OpenAI。OpenAI 的一半在 `js/teacher.js`（解釋、`talk()`、釋義）和 `js/marking.js`（批改），登入後用到才下載。`WHO(學年)`、`DATA`、`quote()` 是全站唯一的人設和界線寫法。
- 畫面的共同寫法，新功能一律用這幾個檔案，不要另寫一套：
  - `js/ai-ui.js`（首頁也載入，很小）：`waiting()` 等待和取消、`errBox()` 出錯、`aiNote()`「由 AI 產生」的標示、`doing(step)` 老師正在查甚麼、`watch(位置, 文字)` 在頁面一角做一件短的事。
  - `js/ai-kit.js`：`job()` 較長的工作、`oops()` 錯誤說明、`twice(按鈕)` 刪除要按兩下、`delBtn()`、`talkIn()` 用說話輸入（按鈕都用同一個事件名，交給 `press(arg, got)`；轉不到文字時錄音仍在）、`recLine()` 錄音中的一行、`STUDENT`、`fence()`。
  - `js/ask-box.js`：全站同一個「問老師」對話框（課後、精讀、影相、自己的書）。
  - `js/checked.js`：有固定格式的請求加程式核對，不對就更正一次；寫 schema 的短寫。
  - `js/karte-core.js`：`saveWork()` 存產物（存不到會自己提示），`noteKarte()` 寫病歷，`readUpto()`／`AHEAD` 讀到哪裏和不可以說穿的一句。
  - `js/jp.js`：注音記號 `SEG`、數句的規則 `CHUNK`／`ENDS`（標色、朗讀、引文連結都靠它，`tools/works.py` 有同一套）。
  - `js/yomi.js`：沒有注音的日文要朗讀時用 `sayPlain(text,{hint})`；`js/offline.js`：IndexedDB 的離線聲音和錄音。
- `css/app.css` 是全站和訪客的樣式；`css/ai.css` 是登入頁和 AI 功能的樣式，登入後或打開這些頁時才下載。訪客見得到的頁，入口用 `cloud.in ? … : ''` 決定畫不畫，不要只靠 CSS 收起；登入、登出、過期時 `app.js` 會重畫目前一頁。
- 功能頁各自一個檔案，經 `js/ai-room.js`（`#ai`，名為「職員室」）進入，亦可由課文、測驗、作文、詞語卡直接進入。`js/app.js` 的 `MODS` 列出名稱和檔案，去到那一頁才下載。每個檔案 `export default {enter(arg),render,mount,leave,acts,input,change,submit}`；事件名寫 `名稱.動作`（`data-act="photo.shoot"` → `acts.shoot(arg,元素,事件)`），重畫叫自己的 `draw()`（由 app.js 加上）；設定改變時（包括其他裝置同步過來）app.js 也會隨時重畫目前一頁，所以輸入到一半的文字要存在狀態裏，`render` 時放回去；`leave()` 要關掉咪、鏡頭和計時器，登出時也會叫。

`body.has-cloud`：已登入。CSS `.cl` 只在已登入時顯示（`.chat` 內的 `.cl` 是老師的對話框，不受影響）；`.ai`／`.vo`／`.mic` 在該項能力可用時顯示。未登入的訪客只在「設定」底部看到一行「擁有者登入」。

## 4　測試

- `server/test/mock-openai.mjs`：假的 OpenAI（responses 串流並按 schema 產生合理假資料、transcriptions、realtime WebSocket 音訊、chat completions 音訊、images、live sessions、models；可用特定字串或控制端點觸發各種錯誤，用法寫在檔案開頭）。
- `server/dev.mjs`：以 `STORE=file:` 和假 OpenAI 在 8787 啟動後端，印出設定連結；同時在 `http://localhost:8124/kokugo-16/` 提供網頁（在 CSP 的 connect-src 加上本地後端）。`--fresh` 清空、`--reset` 重新發碼；`PORT`、`WEB_PORT`、`MOCK_PORT`、`DEV_DIR`、`SETUP_CODE` 可用環境變數改。
- 後端測試：在 `server/` 執行 `npm ci`、`npm test`；`npm run test:firestore` 用真的 Firestore SDK 加假伺服器再跑一次。
- `test/signin.mjs`：Google 登入全程，真的 Firebase SDK，假的 Google（`mock-google.mjs`）。`GOOGLE=1 npm run dev` 可以自己開來看，但假的 Google 沒有選帳戶的視窗。
- `test/claude-web.mjs`：Claude 在網頁上的行為（`CLAUDE=1` 的假 Anthropic）。其他瀏覽器測試不開 Claude，確保沒有它也照常。
- 瀏覽器測試要先裝好 Playwright，共用工具在 `test/lab.mjs`（起後端、虛擬 passkey、`brain()` 攔截 `/v1/respond` 自己寫老師的回應）。`SHOTS=<目錄>` 存截圖。
  - `npm run e2e`（`test/e2e.mjs`）：五組同時跑，約一分鐘。`owner` 登入、同步、安全；`teach` 問老師、批改、其餘接口；`read` 課文頁、詞語卡、自己的書；`write` 測驗、考卷、作文；`talk` 上課、補習、ゼミ、面談、電台。後三組由使用者會按的入口一直走到存檔和刪除。`node test/e2e.mjs read` 只跑一組。改動登入、同步或任何 AI 功能後都要跑一次。
  - `npm run test:pages`：各頁的細節（格式不對、斷線、鎖屏、額度用完……）。`away.mjs`（鎖屏、切走、逾時、兩個分頁同時批改、睡着了仍在播）、`ai-class.mjs`（補習班、ゼミ、面談、職員室、自我測試、離線補交）、`live-class.mjs`（語音課，`fake-rtc.mjs` 是假的 WebRTC）、`voice.mjs`（聽老師讀、朗讀老師、電台）、`photo.mjs`（影相、繪日記）。
  - 以上全部只用假 OpenAI，證明不到老師教得好不好。部署後要用網頁的「自我測試」和真人試用。
- 虛擬金鑰各自計數，抄到另一部裝置後，每次都要抄最新的一份，否則後端會當作複製的金鑰而拒絕；真的同步 passkey 計數永遠是 0。
