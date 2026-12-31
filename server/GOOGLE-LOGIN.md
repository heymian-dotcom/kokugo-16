# 改用 Google 帳戶登入：交接

分支 `google-login`。登入由「設定碼、passkey、密碼」改為按一下「用 Google 帳戶登入」，只准擁有者一個帳戶。

## 1　開 PR，合併到 main

在 Anti-Gravity 拉取分支 `google-login`，開 PR 到 `main`，合併。不用改任何檔案，也不用填金鑰或電郵。

PR 標題：`用 Google 帳戶登入`

合併後網頁約一分鐘更新。後端未更新之前，登入頁仍然是舊的 passkey 和密碼，不會中斷。

## 2　更新後端（一定要在合併之後）

用專案擁有者的 Google 帳戶打開 [Cloud Shell](https://shell.cloud.google.com/?show=terminal)，貼上：

```sh
d=$(mktemp -d) && git clone -q --depth 1 --filter=blob:none --sparse https://github.com/heymian-dotcom/kokugo-16 "$d" && git -C "$d" sparse-checkout set server && python3 "$d/server/setup.py"
```

1. 選單輸入 `1`。
2. 畫面顯示准許登入的 Google 帳戶，正確就按 Enter。
3. 程式自動開啟 Firebase 和 Google 登入，再更新後端。自動做不到的步驟，它會寫明在 Firebase 網頁按哪裏，做好按 Enter 就繼續。
4. 見到「全部完成」，打開[登入頁](https://heymian-dotcom.github.io/kokugo-16/#login)，按「用 Google 帳戶登入」。

## 金鑰

保留，不用刪除，也不用重新輸入。OpenAI 和 Claude 的金鑰本來就存放在擁有者自己的 Google Cloud（Secret Manager 的 `kokugo-ai-openai`、`kokugo-ai-anthropic`），這次改動沒有碰它們。`kokugo-ai-secret` 是後端自己用的，刪除會令所有裝置登出，也不要刪。

## 未驗證的部分

測試用真的 Firebase SDK 和假的 Google 伺服器。真的 Firebase 專案、真的 Google 視窗和真的 iPhone，要在第 2 步之後親自登入一次才算確認。登入不到，在同一個選單選 `3` 再設定一次，或者用後備登入 `https://heymian-dotcom.github.io/kokugo-16/#login-passkey`（舊的 passkey 和密碼仍然有效）。
