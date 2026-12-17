"""Train SoH models: a median model + 10th/90th percentile models (gives a confidence band)."""
import os
import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split

from app.features import FEATURES
from data_generator import generate

df = generate()
if os.path.exists("data/real_data.csv"):          # optional: merge real datasets
    real = pd.read_csv("data/real_data.csv")[FEATURES + ["soh_percent"]].dropna()
    df = pd.concat([df, real.sample(len(real), replace=True, random_state=1)], ignore_index=True)
    print(f"Merged {len(real)} real rows")

X, y = df[FEATURES], df["soh_percent"]
Xtr, Xte, ytr, yte = train_test_split(X, y, test_size=0.2, random_state=7)

params = dict(n_estimators=300, max_depth=3, learning_rate=0.05, subsample=0.8, random_state=7)
mid = GradientBoostingRegressor(loss="squared_error", **params).fit(Xtr, ytr)
low = GradientBoostingRegressor(loss="quantile", alpha=0.1, **params).fit(Xtr, ytr)
high = GradientBoostingRegressor(loss="quantile", alpha=0.9, **params).fit(Xtr, ytr)

pred = mid.predict(Xte)
cover = np.mean((yte >= low.predict(Xte)) & (yte <= high.predict(Xte)))
print(f"MAE: {mean_absolute_error(yte, pred):.2f} SoH points | R2: {r2_score(yte, pred):.3f} | 80% band coverage: {cover:.2f}")

os.makedirs("model", exist_ok=True)
joblib.dump({"mid": mid, "low": low, "high": high, "features": FEATURES}, "model/soh_model.joblib")
print("Saved model/soh_model.joblib")
