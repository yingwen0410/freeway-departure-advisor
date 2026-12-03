# 國道出發時間建議（Freeway Departure Advisor）

網站：https://freeway-departure-advisor.onrender.com

國1 沿線 8 個城市任選起訖（56 條路線，各一個 LSTM），預測國道車程分位數（P10/P50/P90）；並比較同一天的國道客運（預測抵達）、台鐵與高鐵（表定）班次。Mamdani 模糊推論＋GA 調參推薦出發時間。

- 部署：Render（`render.yaml`，Docker）。模型以 ONNX 用 onnxruntime 推論，不需要 torch。
- 即時路況：高公局資料站擋 Render 主機，改由台灣的電腦每 15 分鐘把最近 8 小時資料傳到 HF dataset（`fda/relay.py`），伺服器每 5 分鐘拉一次；狀態見 `/api/health`。
- 使用紀錄：只存匿名查詢參數與回饋；設定 `HF_TOKEN` 後同步到私人 HF dataset。

此 repo 由主專案的 `scripts/deploy.sh` 產生，請勿直接修改。
