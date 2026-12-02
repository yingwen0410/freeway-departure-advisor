# 國道出發時間建議（Freeway Departure Advisor）

LSTM 預測國道旅行時間分位數（P10/P50/P90），Mamdani 模糊推論＋GA 調參推薦出發時間。

部署：Render（`render.yaml`，Docker）。模型以 ONNX 格式用 onnxruntime 推論，不需要 torch。
