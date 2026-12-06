"""Harder charts than the in-app benchmark: values are not snapped to a grid,
gridlines are sparse or missing, and one chart has 24 thin bars.
The true values are known because this script draws the charts.

    python scripts/stress.py <out-dir> [http://127.0.0.1:8787]

With a server URL (live mode, GEMINI_API_KEY set) every chart is sent to
/api/read and scored the same way as the app: error as a share of the
largest true value. Writes <out-dir>/stress.json and the PNGs.
"""
import base64
import json
import sys
import urllib.request
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

out = Path(sys.argv[1])
server = sys.argv[2] if len(sys.argv) > 2 else None
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(7)


def bars_no_grid():
    cats = ["North", "East", "South", "West", "Central"]
    vals = np.round(rng.uniform(12, 97, len(cats)), 1)
    fig, ax = plt.subplots(figsize=(8, 5), dpi=120)
    ax.bar(cats, vals, color="#4a6fa5")
    ax.set_yticks([0, 50, 100])
    ax.set_title("Parcels delivered per hour (no gridlines)")
    ax.set_ylabel("Parcels")
    return "bars_no_grid", "bar", cats, [("Parcels", vals)], fig


def dense_bars():
    cats = [f"{h:02d}h" for h in range(24)]
    vals = np.round(rng.uniform(3, 61, 24), 1)
    fig, ax = plt.subplots(figsize=(10, 5), dpi=120)
    ax.bar(cats, vals, color="#7a8b6f")
    ax.tick_params(axis="x", labelsize=7, rotation=90)
    ax.grid(axis="y", alpha=0.3)
    ax.set_title("Requests per minute by hour (24 bars)")
    ax.set_ylabel("Requests")
    return "dense_bars", "bar", cats, [("Requests", vals)], fig


def two_lines_close():
    cats = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug"]
    a = np.round(50 + np.cumsum(rng.normal(0, 3, 8)), 1)
    b = np.round(a + rng.normal(0, 1.5, 8), 1)
    fig, ax = plt.subplots(figsize=(8, 5), dpi=120)
    ax.plot(cats, a, marker="o", label="Store A")
    ax.plot(cats, b, marker="s", label="Store B")
    ax.legend()
    ax.set_title("Weekly visitors, two stores that overlap")
    ax.set_ylabel("Visitors (hundreds)")
    return "two_lines_close", "line", cats, [("Store A", a), ("Store B", b)], fig


def score(truth_series, reading):
    top = max(float(np.max(v)) for _, v in truth_series)
    errs, missing = [], 0
    got = {s["name"].strip().lower(): s["values"] for s in reading.get("series", [])}
    for i, (name, vals) in enumerate(truth_series):
        rv = got.get(name.lower())
        if rv is None and i < len(reading.get("series", [])):
            rv = reading["series"][i]["values"]
        for j, t in enumerate(vals):
            v = rv[j] if rv is not None and j < len(rv) else None
            if v is None:
                missing += 1
            else:
                errs.append(abs(v - float(t)) / top * 100)
    return {
        "meanErrPct": round(float(np.mean(errs)), 2) if errs else None,
        "maxErrPct": round(float(np.max(errs)), 2) if errs else None,
        "missing": missing,
        "categoriesRead": len(reading.get("categories", [])),
    }


rows = []
for make in (bars_no_grid, dense_bars, two_lines_close):
    cid, kind, cats, series, fig = make()
    png = out / f"{cid}.png"
    fig.tight_layout()
    fig.savefig(png)
    plt.close(fig)
    row = {"id": cid, "kind": kind, "categories": cats, "truth": [{"name": n, "values": v.tolist()} for n, v in series]}
    if server:
        data = "data:image/png;base64," + base64.b64encode(png.read_bytes()).decode()
        req = urllib.request.Request(server.rstrip("/") + "/api/read", data=json.dumps({"image": data}).encode(), headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                body = json.loads(r.read())
            row.update(score(series, body["reading"]), model=body["meta"]["model"], ms=body["meta"]["ms"], reading=body["reading"])
        except Exception as e:  # keep going; record the failure
            row["error"] = str(e)
    rows.append(row)
    print(cid, {k: row.get(k) for k in ("meanErrPct", "maxErrPct", "missing", "categoriesRead", "ms", "error")})

(out / "stress.json").write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
