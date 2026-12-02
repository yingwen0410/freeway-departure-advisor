"""LSTM encoder + per-horizon MLP decoder producing P10/P50/P90 of normalized route travel time."""
import json

import numpy as np
import pandas as pd
import torch
from torch import nn

from fda.calendar_tw import N_CAL
from fda.config import MODEL_DIR

QS = (0.1, 0.5, 0.9)


class TTForecaster(nn.Module):
    def __init__(self, n_cal: int = N_CAL, hidden: int = 64, layers: int = 2, H: int = 288, step_dim: int = 16):
        super().__init__()
        self.lstm = nn.LSTM(1 + n_cal + 1, hidden, layers, batch_first=True)
        self.step = nn.Embedding(H, step_dim)
        self.head = nn.Sequential(nn.Linear(hidden + n_cal + step_dim, 64), nn.ReLU(), nn.Linear(64, 3))

    def forward(self, x_hist, x_fut, hist_mask):
        B, k, _ = x_hist.shape
        H = x_fut.shape[1]
        m = hist_mask.to(x_hist.dtype)[:, None, None].expand(B, k, 1)
        x = torch.cat([x_hist[..., :1] * m, x_hist[..., 1:], m], dim=-1)
        _, (h, _) = self.lstm(x)
        z = torch.cat([h[-1][:, None, :].expand(B, H, -1), x_fut,
                       self.step.weight[:H][None].expand(B, H, -1)], dim=-1)
        return 1.0 + self.head(z)          # normalized tt is ~1 at free flow


def pinball_loss(pred, y, mask, qs=QS):
    total = 0.0
    for i, q in enumerate(qs):
        e = y - pred[..., i]
        total = total + torch.maximum(q * e, (q - 1) * e)
    return (total * mask).sum() / mask.sum().clamp_min(1.0)


def infer(model, x_hist, x_fut, hist_mask, device="cpu") -> np.ndarray:
    model.eval()
    with torch.no_grad():
        out = model(torch.as_tensor(x_hist, device=device), torch.as_tensor(x_fut, device=device),
                    torch.as_tensor(hist_mask, device=device))
    return np.sort(out.cpu().numpy(), axis=2)


def predict(model, meta: dict, tau: pd.Timestamp, tt_hist: pd.Series | None, H: int) -> pd.DataFrame:
    """tt_hist: observed instantaneous route time (minutes) before tau; None -> calendar-only.

    Inputs are built by fda.model_rt so the torch model and the deployed ONNX model see identical features.
    """
    from fda import model_rt
    return model_rt.predict(lambda xh, xf, m: infer(model, xh, xf, m), meta, tau, tt_hist, H)


def export_onnx(model, meta: dict, route_id: str) -> None:
    """Write models/<route>.onnx with inputs x_hist [1,k,F], x_fut [1,H,C], hist_mask [1] (float 0/1)."""
    from fda import model_rt
    xh, xf, _, _ = model_rt.build_inputs(meta, pd.Timestamp("2026-01-01"), None, meta["H"])
    args = (torch.as_tensor(xh), torch.as_tensor(xf), torch.ones(1))
    torch.onnx.export(model.eval(), args, str(MODEL_DIR / f"{route_id}.onnx"), input_names=["x_hist", "x_fut", "hist_mask"],
                      output_names=["q"], opset_version=17, dynamo=False)


def save_forecaster(model, meta: dict, route_id: str) -> None:
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    torch.save(model.state_dict(), MODEL_DIR / f"{route_id}.pt")
    (MODEL_DIR / f"{route_id}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


def load_forecaster(route_id: str):
    meta = json.loads((MODEL_DIR / f"{route_id}.json").read_text(encoding="utf-8"))
    model = TTForecaster(hidden=meta["hidden"], layers=meta["layers"], H=meta["H"])
    model.load_state_dict(torch.load(MODEL_DIR / f"{route_id}.pt", map_location="cpu", weights_only=True))
    return model.eval(), meta
