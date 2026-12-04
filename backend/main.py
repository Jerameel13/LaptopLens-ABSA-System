import gc
import io
import json
import math
import os
import threading
import time
import urllib.request
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from backend.absa_core import (
    ASPECTS,
    DATASET_PATH,
    MODEL_REPO,
    MODEL_SUBFOLDER,
    ABSAPredictor,
    extract_aspect_clauses,
    load_clean_dataset,
    parse_laptop_specs,
    text_hash,
)

app = FastAPI(
    title="LaptopLens ABSA Recommendation API",
    description="FastAPI + PyTorch DistilBERT Aspect-Based Sentiment Analysis backend using Jerameel13/Updated_Cognate_proj",
    version="1.1.0",
)

allowed_origins_env = os.getenv("CORS_ORIGINS", "*")
allowed_origins = [o.strip() for o in allowed_origins_env.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


class PredictRequest(BaseModel):
    title: str = Field(default="", max_length=200)
    review: str = Field(..., min_length=1, max_length=4000)


class BatchItem(BaseModel):
    title: str = Field(default="", max_length=200)
    review: str = Field(..., min_length=1, max_length=4000)


class BatchPredictRequest(BaseModel):
    items: List[BatchItem] = Field(..., min_length=1, max_length=50)


class RecommendationRequest(BaseModel):
    selected_aspects: Optional[List[str]] = None
    sentiment_filter: str = Field(default="All Sentiments")
    weights: Dict[str, float] = Field(
        default_factory=lambda: {a: 0.0 for a in ASPECTS}
    )
    brand: Optional[str] = None
    min_rating: float = Field(default=0.0, ge=0.0, le=5.0)
    query: Optional[str] = None
    sort_by: str = Field(default="absa_match")
    limit: int = Field(default=15, ge=1, le=50)


class CompareRequest(BaseModel):
    laptop_ids: List[str] = Field(..., min_length=2, max_length=4)


class AppState:
    def __init__(self):
        self.lock = threading.Lock()
        self.start_time = time.time()
        self.predictor = ABSAPredictor.get_instance()
        self.df: Optional[pd.DataFrame] = None
        self.laptops: List[Dict[str, Any]] = []
        self.public_laptops: List[Dict[str, Any]] = []
        self.laptop_map: Dict[str, Dict[str, Any]] = {}
        self.public_laptop_map: Dict[str, Dict[str, Any]] = {}
        self.all_brands: List[str] = []
        self.reviews_enriched: List[Dict[str, Any]] = []
        self.dashboard_cache: Optional[Dict[str, Any]] = None
        self.model_metrics: Dict[str, Any] = {
            "accuracy": 0.9594444444444444,
            "macro_precision": 0.8955483967060739,
            "macro_recall": 0.8967664105470176,
            "macro_f1": 0.8961345562093906,
        }
        self.ready = False
        self.cache_warming = False
        self.warm_remaining = 0
        self._warm_generation = 0
        self._warm_thread: Optional[threading.Thread] = None

    def _prepare_dataset_metadata(
        self, df: pd.DataFrame
    ) -> Tuple[
        List[Dict[str, str]],
        List[str],
        List[Dict[str, str]],
        Dict[str, Dict[str, Any]],
        List[Tuple[str, str]],
    ]:
        review_texts = df["combined_text"].tolist()
        aspect_clauses_list: List[Dict[str, str]] = []
        row_hashes: List[str] = []
        clause_hashes_list: List[Dict[str, str]] = []
        unique_map: Dict[str, str] = {}

        for txt in review_texts:
            cleaned_txt = txt.strip() if txt else ""
            th = text_hash(cleaned_txt) if cleaned_txt else ""
            row_hashes.append(th)
            if cleaned_txt and th not in unique_map:
                unique_map[th] = cleaned_txt

            clauses = extract_aspect_clauses(txt)
            aspect_clauses_list.append(clauses)
            c_hashes: Dict[str, str] = {}
            for asp, snippet in clauses.items():
                sh = text_hash(snippet)
                c_hashes[asp] = sh
                if snippet and sh not in unique_map:
                    unique_map[sh] = snippet
            clause_hashes_list.append(c_hashes)

        specs_by_laptop_id: Dict[str, Dict[str, Any]] = {}
        for lid, pname in zip(df["laptop_id"].tolist(), df["product_name"].tolist()):
            if lid not in specs_by_laptop_id:
                specs_by_laptop_id[lid] = parse_laptop_specs(pname)

        return (
            aspect_clauses_list,
            row_hashes,
            clause_hashes_list,
            specs_by_laptop_id,
            list(unique_map.items()),
        )

    def _build_aggregations(
        self,
        df: pd.DataFrame,
        aspect_clauses_list: List[Dict[str, str]],
        row_hashes: List[str],
        clause_hashes_list: List[Dict[str, str]],
        specs_by_laptop_id: Dict[str, Dict[str, Any]],
    ) -> Tuple[
        List[Dict[str, Any]],
        List[Dict[str, Any]],
        List[Dict[str, Any]],
        Dict[str, Dict[str, Any]],
        Dict[str, Dict[str, Any]],
        List[str],
        Dict[str, Any],
    ]:
        cached_preds = self.predictor._mem_cache

        reviews_enriched: List[Dict[str, Any]] = []
        by_laptop: Dict[str, List[int]] = defaultdict(list)

        overall_counts = Counter()
        aspect_global_counts: Dict[str, Counter] = {a: Counter() for a in ASPECTS}
        rating_counts = Counter()

        default_overall = {
            "label": "Neutral",
            "scores": {"Negative": 0.0, "Neutral": 1.0, "Positive": 0.0},
            "confidence": 0.0,
        }
        not_mentioned = {
            "mentioned": False,
            "label": "Not Mentioned",
            "confidence": None,
            "snippet": None,
        }

        for idx, row in enumerate(df.itertuples(index=False)):
            txt = row.combined_text
            txt_h = row_hashes[idx]
            overall_pred = cached_preds.get(txt_h)
            if overall_pred is not None:
                overall_counts[overall_pred["label"]] += 1
            else:
                overall_pred = default_overall

            rating_val = int(row.rating)
            if 1 <= rating_val <= 5:
                rating_counts[rating_val] += 1

            clauses = aspect_clauses_list[idx]
            c_hashes = clause_hashes_list[idx]
            aspect_preds: Dict[str, Any] = {}
            for asp in ASPECTS:
                snip = clauses.get(asp)
                if snip is not None:
                    ap = cached_preds.get(c_hashes[asp])
                    if ap is not None:
                        aspect_global_counts[asp][ap["label"]] += 1
                        aspect_preds[asp] = {
                            "mentioned": True,
                            "label": ap["label"],
                            "confidence": ap["confidence"],
                            "snippet": snip,
                        }
                    else:
                        aspect_preds[asp] = not_mentioned
                else:
                    aspect_preds[asp] = not_mentioned

            rev_obj = {
                "review_id": row.review_id,
                "laptop_id": row.laptop_id,
                "product_name": row.product_name,
                "overall_rating": float(row.overall_rating),
                "rating": rating_val,
                "title": row.original_title or row.title,
                "review": row.original_review or row.review,
                "clean_text": txt,
                "word_count": int(row.word_count),
                "overall_sentiment": overall_pred["label"],
                "overall_confidence": overall_pred["confidence"],
                "overall_scores": overall_pred["scores"],
                "aspects": aspect_preds,
            }
            rev_idx = len(reviews_enriched)
            reviews_enriched.append(rev_obj)
            by_laptop[row.laptop_id].append(rev_idx)

        laptops_list: List[Dict[str, Any]] = []
        laptop_map: Dict[str, Dict[str, Any]] = {}
        brand_stats: Dict[str, Dict[str, Any]] = defaultdict(
            lambda: {
                "brand": "",
                "laptops": 0,
                "reviews": 0,
                "positive": 0,
                "neutral": 0,
                "negative": 0,
                "rating_sum": 0.0,
            }
        )

        for laptop_id, indices in by_laptop.items():
            first = reviews_enriched[indices[0]]
            product_name = first["product_name"]
            specs = specs_by_laptop_id[laptop_id]

            lap_overall = Counter()
            lap_aspects: Dict[str, Dict[str, Any]] = {}
            aspect_counters = {a: Counter() for a in ASPECTS}

            rating_sum = 0.0
            scored_reviews = 0
            for i in indices:
                r = reviews_enriched[i]
                if r["overall_confidence"] > 0:
                    lap_overall[r["overall_sentiment"]] += 1
                    scored_reviews += 1
                rating_sum += r["rating"]
                for a in ASPECTS:
                    if r["aspects"][a]["mentioned"]:
                        aspect_counters[a][r["aspects"][a]["label"]] += 1

            total_rev = len(indices)
            sentiment_denom = max(scored_reviews, 1)
            avg_rev_rating = round(rating_sum / max(total_rev, 1), 2)
            catalog_rating = round(first["overall_rating"] or avg_rev_rating, 2)

            pos_overall_pct = round(100.0 * lap_overall["Positive"] / sentiment_denom, 1)
            neu_overall_pct = round(100.0 * lap_overall["Neutral"] / sentiment_denom, 1)
            neg_overall_pct = round(100.0 * lap_overall["Negative"] / sentiment_denom, 1)
            baseline_score = pos_overall_pct + 0.5 * neu_overall_pct

            aspect_score_sum = 0.0
            for a in ASPECTS:
                c = aspect_counters[a]
                m_total = c["Positive"] + c["Neutral"] + c["Negative"]
                if m_total > 0:
                    p_pct = round(100.0 * c["Positive"] / m_total, 1)
                    n_pct = round(100.0 * c["Neutral"] / m_total, 1)
                    neg_pct = round(100.0 * c["Negative"] / m_total, 1)
                    raw_asp_score = (p_pct - neg_pct + 100.0) / 2.0
                    conf_weight = m_total / (m_total + 3.0)
                    score = round(conf_weight * raw_asp_score + (1.0 - conf_weight) * baseline_score, 1)
                    dominant = (
                        "Positive"
                        if c["Positive"] >= c["Neutral"] and c["Positive"] >= c["Negative"]
                        else (
                            "Negative"
                            if c["Negative"] > c["Positive"] and c["Negative"] >= c["Neutral"]
                            else "Neutral"
                        )
                    )
                else:
                    p_pct = 0.0
                    n_pct = 0.0
                    neg_pct = 0.0
                    score = round(baseline_score * 0.85, 1)
                    dominant = "No Mentions"

                aspect_score_sum += score
                lap_aspects[a] = {
                    "mentions": m_total,
                    "positive": c["Positive"],
                    "neutral": c["Neutral"],
                    "negative": c["Negative"],
                    "positive_pct": p_pct,
                    "neutral_pct": n_pct,
                    "negative_pct": neg_pct,
                    "score": score,
                    "dominant_sentiment": dominant,
                }

            absa_overall_score = round(aspect_score_sum / len(ASPECTS), 1)

            laptop_obj = {
                "laptop_id": laptop_id,
                "product_name": product_name,
                "brand": specs["brand"],
                "model": specs["model"],
                "cpu": specs["cpu"],
                "ram": specs["ram"],
                "storage": specs["storage"],
                "os": specs["os"],
                "overall_rating": catalog_rating,
                "avg_review_rating": avg_rev_rating,
                "dataset_review_count": total_rev,
                "sentiment_counts": {
                    "Positive": lap_overall["Positive"],
                    "Neutral": lap_overall["Neutral"],
                    "Negative": lap_overall["Negative"],
                },
                "sentiment_pct": {
                    "Positive": pos_overall_pct,
                    "Neutral": neu_overall_pct,
                    "Negative": neg_overall_pct,
                },
                "absa_score": absa_overall_score,
                "aspects": lap_aspects,
                "review_indices": indices,
            }
            laptops_list.append(laptop_obj)
            laptop_map[laptop_id] = laptop_obj

            bs = brand_stats[specs["brand"]]
            bs["brand"] = specs["brand"]
            bs["laptops"] += 1
            bs["reviews"] += total_rev
            bs["positive"] += lap_overall["Positive"]
            bs["neutral"] += lap_overall["Neutral"]
            bs["negative"] += lap_overall["Negative"]
            bs["rating_sum"] += catalog_rating

        laptops_list.sort(key=lambda x: (-x["absa_score"], -x["dataset_review_count"]))
        public_laptops = [public_laptop_view(l) for l in laptops_list]
        public_laptop_map = {l["laptop_id"]: l for l in public_laptops}
        all_brands = sorted({l["brand"] for l in public_laptops})

        total_revs = len(reviews_enriched)
        scored_global = max(
            overall_counts["Positive"] + overall_counts["Neutral"] + overall_counts["Negative"],
            1,
        )

        aspect_dashboard = []
        for a in ASPECTS:
            c = aspect_global_counts[a]
            m = c["Positive"] + c["Neutral"] + c["Negative"]
            aspect_dashboard.append(
                {
                    "aspect": a,
                    "mentions": m,
                    "positive": c["Positive"],
                    "neutral": c["Neutral"],
                    "negative": c["Negative"],
                    "positive_pct": round(100.0 * c["Positive"] / max(m, 1), 1),
                    "neutral_pct": round(100.0 * c["Neutral"] / max(m, 1), 1),
                    "negative_pct": round(100.0 * c["Negative"] / max(m, 1), 1),
                }
            )

        brands_summary = []
        for bs in brand_stats.values():
            r_cnt = max(bs["positive"] + bs["neutral"] + bs["negative"], 1)
            brands_summary.append(
                {
                    "brand": bs["brand"],
                    "laptops": bs["laptops"],
                    "reviews": bs["reviews"],
                    "avg_rating": round(bs["rating_sum"] / max(bs["laptops"], 1), 2),
                    "positive": bs["positive"],
                    "neutral": bs["neutral"],
                    "negative": bs["negative"],
                    "positive_pct": round(100.0 * bs["positive"] / r_cnt, 1),
                }
            )
        brands_summary.sort(key=lambda x: -x["reviews"])

        total_valid_ratings = sum(rating_counts.get(star, 0) for star in [5, 4, 3, 2, 1])
        rating_distribution = [
            {
                "rating": star,
                "label": f"{star} star",
                "count": rating_counts.get(star, 0),
                "percentage": round(
                    100.0 * rating_counts.get(star, 0) / max(total_valid_ratings, 1), 1
                ),
            }
            for star in [5, 4, 3, 2, 1]
        ]

        dashboard_cache = {
            "total_laptops": len(public_laptops),
            "total_reviews": total_revs,
            "total_brands": len(brands_summary),
            "avg_rating": round(
                sum(l["overall_rating"] for l in public_laptops) / max(len(public_laptops), 1), 2
            ),
            "sentiment_distribution": {
                "Positive": overall_counts["Positive"],
                "Neutral": overall_counts["Neutral"],
                "Negative": overall_counts["Negative"],
                "positive_pct": round(100.0 * overall_counts["Positive"] / scored_global, 1),
                "neutral_pct": round(100.0 * overall_counts["Neutral"] / scored_global, 1),
                "negative_pct": round(100.0 * overall_counts["Negative"] / scored_global, 1),
            },
            "aspects": aspect_dashboard,
            "brands": brands_summary,
            "rating_distribution": rating_distribution,
            "dataset_rating_summary": {
                "total_valid_ratings": total_valid_ratings,
                "dataset_filename": DATASET_PATH.name,
                "distribution": rating_distribution,
            },
            "top_laptops": sorted(
                [l for l in public_laptops if l["dataset_review_count"] >= 10],
                key=lambda x: (-x["absa_score"], -x["overall_rating"]),
            )[:8],
            "model_metrics": self.model_metrics,
        }
        return (
            reviews_enriched,
            laptops_list,
            public_laptops,
            laptop_map,
            public_laptop_map,
            all_brands,
            dashboard_cache,
        )

    def _background_warm_cache(
        self,
        generation: int,
        df: pd.DataFrame,
        aspect_clauses_list: List[Dict[str, str]],
        row_hashes: List[str],
        clause_hashes_list: List[Dict[str, str]],
        specs_by_laptop_id: Dict[str, Dict[str, Any]],
        missing_texts: List[str],
        preload_model: bool = True,
    ) -> None:
        chunk_size = 64
        try:
            if preload_model and not self.predictor.loaded:
                self.predictor.load_model()

            for offset in range(0, len(missing_texts), chunk_size):
                if generation != self._warm_generation:
                    return
                chunk = missing_texts[offset : offset + chunk_size]
                self.predictor.predict_texts(chunk, batch_size=32)
                self.warm_remaining = max(0, len(missing_texts) - (offset + len(chunk)))

                chunk_idx = (offset // chunk_size) + 1
                if chunk_idx % 12 == 0 or self.warm_remaining == 0:
                    if generation != self._warm_generation:
                        return
                    (
                        revs,
                        laps,
                        pub_laps,
                        lap_map,
                        pub_lap_map,
                        all_brands,
                        dash,
                    ) = self._build_aggregations(
                        df,
                        aspect_clauses_list,
                        row_hashes,
                        clause_hashes_list,
                        specs_by_laptop_id,
                    )
                    with self.lock:
                        if generation == self._warm_generation:
                            self.reviews_enriched = revs
                            self.laptops = laps
                            self.public_laptops = pub_laps
                            self.laptop_map = lap_map
                            self.public_laptop_map = pub_lap_map
                            self.all_brands = all_brands
                            self.dashboard_cache = dash
                    gc.collect()
                time.sleep(0.02)
        except Exception as exc:
            print(f"[fastapi] Background cache warm note: {exc}")
        finally:
            if generation == self._warm_generation:
                self.cache_warming = False
                self.warm_remaining = 0

    def load_all(self, preload_model: bool = True) -> None:
        with self.lock:
            self._warm_generation += 1
            generation = self._warm_generation

            def _refresh_remote_metrics() -> None:
                try:
                    metrics_url = (
                        f"https://huggingface.co/{MODEL_REPO}/resolve/main/"
                        f"{MODEL_SUBFOLDER.replace(' ', '%20')}/performance_metrics.json"
                    )
                    with urllib.request.urlopen(metrics_url, timeout=2) as resp:
                        self.model_metrics = json.loads(resp.read().decode("utf-8"))
                except Exception:
                    pass

            threading.Thread(target=_refresh_remote_metrics, daemon=True).start()

            df = load_clean_dataset()
            self.df = df
            (
                aspect_clauses_list,
                row_hashes,
                clause_hashes_list,
                specs_by_laptop_id,
                unique_pairs,
            ) = self._prepare_dataset_metadata(df)

            mem_cache = self.predictor._mem_cache
            missing = [txt for h, txt in unique_pairs if h not in mem_cache]

            if missing and len(mem_cache) == 0:
                # Fresh cold start with empty cache: load model + micro-seed 48 representative texts quickly
                if preload_model and not self.predictor.loaded:
                    self.predictor.load_model()
                seed_indices = df.groupby("laptop_id", sort=False).head(1).index.tolist()
                review_texts = df["combined_text"].tolist()
                seed_texts: List[str] = []
                seed_seen = set()
                for idx in seed_indices:
                    txt = review_texts[idx]
                    if txt and txt not in seed_seen:
                        seed_seen.add(txt)
                        seed_texts.append(txt)
                    for snip in aspect_clauses_list[idx].values():
                        if snip and snip not in seed_seen:
                            seed_seen.add(snip)
                            seed_texts.append(snip)
                    if len(seed_texts) >= 48:
                        break
                if seed_texts:
                    self.predictor.predict_texts(seed_texts[:48], batch_size=32)
                remaining_missing = [txt for h, txt in unique_pairs if h not in mem_cache]
            elif missing and len(missing) <= 64 and self.predictor.loaded:
                self.predictor.predict_texts(missing, batch_size=32)
                remaining_missing = []
            else:
                remaining_missing = missing

            (
                revs,
                laps,
                pub_laps,
                lap_map,
                pub_lap_map,
                all_brands,
                dash,
            ) = self._build_aggregations(
                df,
                aspect_clauses_list,
                row_hashes,
                clause_hashes_list,
                specs_by_laptop_id,
            )
            self.reviews_enriched = revs
            self.laptops = laps
            self.public_laptops = pub_laps
            self.laptop_map = lap_map
            self.public_laptop_map = pub_lap_map
            self.all_brands = all_brands
            self.dashboard_cache = dash
            self.ready = True

            if remaining_missing or (preload_model and not self.predictor.loaded):
                self.cache_warming = bool(remaining_missing)
                self.warm_remaining = len(remaining_missing)
                t = threading.Thread(
                    target=self._background_warm_cache,
                    args=(
                        generation,
                        df,
                        aspect_clauses_list,
                        row_hashes,
                        clause_hashes_list,
                        specs_by_laptop_id,
                        remaining_missing,
                        preload_model,
                    ),
                    daemon=True,
                )
                self._warm_thread = t
                t.start()
            else:
                self.cache_warming = False
                self.warm_remaining = 0


state = AppState()


@app.on_event("startup")
def startup_event():
    threading.Thread(
        target=state.load_all, kwargs={"preload_model": True}, daemon=True
    ).start()


def public_laptop_view(lap: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in lap.items() if k != "review_indices"}


@app.get("/health")
@app.get("/api/health")
def health_check():
    return {
        "status": "ok" if state.ready else "initializing",
        "uptime_seconds": round(time.time() - state.start_time, 1),
        "model_loaded": state.predictor.loaded,
        "dataset_rows": len(state.reviews_enriched),
        "laptop_count": len(state.laptops),
        "cache_warming": state.cache_warming,
        "warm_remaining": state.warm_remaining,
    }


@app.get("/api/model/status")
def model_status():
    return {
        "repo": MODEL_REPO,
        "subfolder": MODEL_SUBFOLDER,
        "architecture": "DistilBertForSequenceClassification",
        "loaded": state.predictor.loaded,
        "load_error": state.predictor.load_error,
        "device": state.predictor.device,
        "labels": state.predictor.id2label,
        "aspects": ASPECTS,
        "metrics": state.model_metrics,
        "dataset_path": str(DATASET_PATH),
        "total_laptops": len(state.laptops),
        "total_reviews": len(state.reviews_enriched),
    }


@app.get("/api/dashboard")
def get_dashboard():
    if not state.ready or not state.dashboard_cache:
        raise HTTPException(status_code=503, detail="Backend is still initializing")
    return state.dashboard_cache


@app.get("/api/dashboard/rating-distribution")
def get_dashboard_rating_distribution():
    if not state.ready or not state.dashboard_cache:
        raise HTTPException(status_code=503, detail="Backend is still initializing")
    return state.dashboard_cache["dataset_rating_summary"]


def _matches_laptop_query(lap: Dict[str, Any], query: Optional[str]) -> bool:
    if not query:
        return True
    ql = query.strip().lower()
    if not ql:
        return True
    haystack = " ".join(
        str(lap.get(k, "") or "")
        for k in ("product_name", "brand", "model", "cpu", "ram", "storage", "os")
    ).lower()
    if ql in haystack:
        return True
    tokens = [tok for tok in ql.split() if tok]
    return bool(tokens) and all(tok in haystack for tok in tokens)


@app.get("/api/laptops")
def list_laptops(
    q: Optional[str] = Query(default=None),
    brand: Optional[str] = Query(default=None),
    aspect: Optional[str] = Query(default=None),
    min_aspect_sentiment: Optional[str] = Query(default=None),
    min_rating: float = Query(default=0.0, ge=0.0, le=5.0),
    sort: str = Query(default="score"),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=24, ge=1, le=400),
):
    if not state.ready:
        raise HTTPException(status_code=503, detail="Backend is still initializing")
    items = state.public_laptops
    if q:
        items = [l for l in items if _matches_laptop_query(l, q)]
    if brand and brand != "All":
        brand_lower = brand.lower()
        items = [l for l in items if l["brand"].lower() == brand_lower]
    if min_rating > 0:
        items = [l for l in items if l["overall_rating"] >= min_rating]
    if aspect and aspect in ASPECTS:
        if min_aspect_sentiment == "Positive":
            items = [l for l in items if l["aspects"][aspect]["dominant_sentiment"] == "Positive"]
        elif min_aspect_sentiment == "Neutral":
            items = [l for l in items if l["aspects"][aspect]["dominant_sentiment"] in ("Positive", "Neutral")]
        elif min_aspect_sentiment == "Negative":
            items = [l for l in items if l["aspects"][aspect]["dominant_sentiment"] == "Negative"]

    if sort == "rating":
        items = sorted(items, key=lambda x: (-x["overall_rating"], -x["dataset_review_count"]))
    elif sort == "reviews":
        items = sorted(items, key=lambda x: (-x["dataset_review_count"], -x["absa_score"]))
    elif aspect and aspect in ASPECTS and sort == "aspect":
        items = sorted(items, key=lambda x: (-x["aspects"][aspect]["score"], -x["aspects"][aspect]["mentions"]))

    total = len(items)
    start = (page - 1) * limit
    end = start + limit
    page_items = items[start:end]

    return {
        "total": total,
        "page": page,
        "limit": limit,
        "total_pages": max(1, math.ceil(total / limit)),
        "brands": state.all_brands,
        "items": page_items,
    }


@app.get("/api/laptops/{laptop_id}")
def get_laptop_detail(laptop_id: str, review_limit: int = Query(default=40, ge=1, le=200)):
    if not state.ready:
        raise HTTPException(status_code=503, detail="Backend is still initializing")
    lap = state.laptop_map.get(laptop_id)
    if not lap:
        raise HTTPException(status_code=404, detail="Laptop not found")
    pub_lap = state.public_laptop_map.get(laptop_id) or public_laptop_view(lap)
    reviews = [state.reviews_enriched[i] for i in lap["review_indices"][:review_limit]]
    return {
        "laptop": pub_lap,
        "reviews": reviews,
        "total_reviews": len(lap["review_indices"]),
    }


@app.post("/api/absa/predict")
def predict_absa(payload: PredictRequest):
    return state.predictor.analyze_review_absa(payload.title, payload.review)


@app.post("/api/absa/batch")
def batch_predict_absa(payload: BatchPredictRequest):
    results = [
        state.predictor.analyze_review_absa(item.title, item.review)
        for item in payload.items
    ]
    return {"count": len(results), "results": results}


@app.post("/api/recommendations")
def recommend_laptops(payload: RecommendationRequest):
    if not state.ready:
        raise HTTPException(status_code=503, detail="Backend is still initializing")
    if payload.selected_aspects is not None:
        selected_aspects: List[str] = []
        for asp in payload.selected_aspects:
            if asp in ASPECTS and asp not in selected_aspects:
                selected_aspects.append(asp)
    else:
        selected_aspects = [a for a in ASPECTS if float(payload.weights.get(a, 0.0)) > 0.0]

    raw_sf = (payload.sentiment_filter or "All Sentiments").strip()
    if raw_sf.lower() in ("all", "all sentiments"):
        sentiment_filter = "All Sentiments"
    elif raw_sf.capitalize() in ("Positive", "Neutral", "Negative"):
        sentiment_filter = raw_sf.capitalize()
    else:
        sentiment_filter = "All Sentiments"

    raw_sort = (payload.sort_by or "absa_match").strip().lower()
    if raw_sort not in ("absa_match", "rating_asc", "rating_desc"):
        raw_sort = "absa_match"

    if not selected_aspects:
        return {
            "selected_aspects": [],
            "sentiment_filter": sentiment_filter,
            "sort_by": raw_sort,
            "weights_normalized": {a: 0.0 for a in ASPECTS},
            "total_candidates": 0,
            "recommendations": [],
        }

    norm_weights = {
        a: (1.0 / len(selected_aspects) if a in selected_aspects else 0.0)
        for a in ASPECTS
    }

    candidates = state.laptops
    if payload.brand and payload.brand != "All":
        candidates = [l for l in candidates if l["brand"].lower() == payload.brand.lower()]
    if payload.min_rating > 0:
        candidates = [l for l in candidates if l["overall_rating"] >= payload.min_rating]
    if payload.query:
        candidates = [l for l in candidates if _matches_laptop_query(l, payload.query)]

    reviews_enriched = state.reviews_enriched
    scored: List[Dict[str, Any]] = []

    for lap in candidates:
        selected_aspect_details: Dict[str, Any] = {}
        available_aspects: List[str] = []
        matching_sentiment_aspects: List[str] = []
        total_selected_mentions = 0
        metric_values: List[float] = []

        for asp in selected_aspects:
            asp_data = lap["aspects"][asp]
            mentions = asp_data["mentions"]
            if mentions > 0:
                available_aspects.append(asp)
                total_selected_mentions += mentions
                dom = asp_data["dominant_sentiment"]

                if sentiment_filter != "All Sentiments" and dom == sentiment_filter:
                    matching_sentiment_aspects.append(asp)

                # Gather real customer review excerpts mentioning this aspect
                matching_excerpts: List[Dict[str, Any]] = []
                other_excerpts: List[Dict[str, Any]] = []
                for idx in lap["review_indices"]:
                    rev = reviews_enriched[idx]
                    rev_asp = rev["aspects"][asp]
                    if not rev_asp["mentioned"]:
                        continue
                    excerpt_obj = {
                        "review_id": rev["review_id"],
                        "title": rev["title"],
                        "snippet": rev_asp["snippet"] or rev["review"][:180],
                        "sentiment": rev_asp["label"],
                        "rating": rev["rating"],
                    }
                    if sentiment_filter != "All Sentiments" and rev_asp["label"] == sentiment_filter:
                        if len(matching_excerpts) < 2:
                            matching_excerpts.append(excerpt_obj)
                    elif len(other_excerpts) < 2:
                        other_excerpts.append(excerpt_obj)
                    if len(matching_excerpts) >= 2:
                        break

                excerpts = (matching_excerpts + other_excerpts)[:2]

                if sentiment_filter == "Negative":
                    asp_metric = asp_data["negative_pct"] * (mentions / (mentions + 2.0))
                elif sentiment_filter == "Neutral":
                    asp_metric = asp_data["neutral_pct"] * (mentions / (mentions + 2.0))
                else:
                    asp_metric = asp_data["score"]
                metric_values.append(asp_metric)

                selected_aspect_details[asp] = {
                    "available": True,
                    "sentiment": dom,
                    "mentions": mentions,
                    "positive_count": asp_data["positive"],
                    "neutral_count": asp_data["neutral"],
                    "negative_count": asp_data["negative"],
                    "positive_pct": asp_data["positive_pct"],
                    "neutral_pct": asp_data["neutral_pct"],
                    "negative_pct": asp_data["negative_pct"],
                    "score": asp_data["score"],
                    "excerpts": excerpts,
                }
            else:
                selected_aspect_details[asp] = {
                    "available": False,
                    "sentiment": "Unavailable",
                    "mentions": 0,
                    "positive_count": 0,
                    "neutral_count": 0,
                    "negative_count": 0,
                    "positive_pct": 0.0,
                    "neutral_pct": 0.0,
                    "negative_pct": 0.0,
                    "score": None,
                    "excerpts": [],
                }

        # Require at least one selected aspect to have actual review data
        if not available_aspects:
            continue

        # When filtering by Positive/Neutral/Negative, require at least one selected aspect with that dominant sentiment
        if sentiment_filter != "All Sentiments" and not matching_sentiment_aspects:
            continue

        coverage_ratio = len(available_aspects) / len(selected_aspects)
        avg_metric = sum(metric_values) / len(metric_values)
        coverage_factor = 0.72 + 0.28 * coverage_ratio
        evidence_factor = min(1.0, 0.86 + 0.14 * (min(total_selected_mentions, 20) / 20.0))
        final_score = round(min(100.0, avg_metric * coverage_factor * evidence_factor), 1)

        reasons: List[str] = []
        for asp in selected_aspects:
            det = selected_aspect_details[asp]
            if det["available"]:
                reasons.append(
                    f"{asp}: {det['sentiment']} ({det['mentions']} review mentions · "
                    f"{det['positive_pct']}% Pos / {det['neutral_pct']}% Neu / {det['negative_pct']}% Neg)"
                )
            else:
                reasons.append(f"{asp}: Unavailable (no aspect-specific mentions in dataset reviews)")

        if sentiment_filter == "All Sentiments":
            summary = (
                f"Covers {len(available_aspects)} of {len(selected_aspects)} selected aspect"
                f"{'s' if len(selected_aspects) != 1 else ''} across {total_selected_mentions} aspect mentions "
                f"({lap['dataset_review_count']} total reviews, {lap['overall_rating']}/5 rating)."
            )
        else:
            summary = (
                f"Matches {sentiment_filter} sentiment on {', '.join(matching_sentiment_aspects)} "
                f"({len(available_aspects)}/{len(selected_aspects)} selected aspects reviewed across "
                f"{lap['dataset_review_count']} customer reviews)."
            )

        scored.append(
            {
                "laptop": public_laptop_view(lap),
                "recommendation_score": final_score,
                "aspect_contributions": {
                    a: round(
                        norm_weights[a] * (lap["aspects"][a]["score"] if selected_aspect_details.get(a, {}).get("available") else 0.0),
                        1,
                    )
                    for a in ASPECTS
                },
                "reasons": reasons,
                "sentiment_summary": summary,
                "selected_aspect_details": selected_aspect_details,
                "covered_aspects_count": len(available_aspects),
                "selected_aspects_count": len(selected_aspects),
            }
        )

    if raw_sort == "rating_asc":
        scored.sort(
            key=lambda x: (
                x["laptop"]["overall_rating"],
                -x["recommendation_score"],
                -x["laptop"]["dataset_review_count"],
            )
        )
    elif raw_sort == "rating_desc":
        scored.sort(
            key=lambda x: (
                -x["laptop"]["overall_rating"],
                -x["recommendation_score"],
                -x["laptop"]["dataset_review_count"],
            )
        )
    else:
        scored.sort(
            key=lambda x: (
                -x["recommendation_score"],
                -x["covered_aspects_count"],
                -x["laptop"]["dataset_review_count"],
            )
        )

    return {
        "selected_aspects": selected_aspects,
        "sentiment_filter": sentiment_filter,
        "sort_by": raw_sort,
        "weights_normalized": {a: round(norm_weights[a] * 100.0, 1) for a in ASPECTS},
        "total_candidates": len(scored),
        "recommendations": scored[: payload.limit],
    }


@app.post("/api/compare")
def compare_laptops(payload: CompareRequest):
    if not state.ready:
        raise HTTPException(status_code=503, detail="Backend is still initializing")
    selected: List[Dict[str, Any]] = []
    for lid in payload.laptop_ids:
        lap = state.laptop_map.get(lid)
        if not lap:
            raise HTTPException(status_code=404, detail=f"Laptop ID not found: {lid}")
        selected.append(public_laptop_view(lap))

    aspect_winners: Dict[str, str] = {}
    aspect_diffs: Dict[str, float] = {}
    for asp in ASPECTS:
        scores = [(l["laptop_id"], l["aspects"][asp]["score"]) for l in selected]
        best_id, best_score = max(scores, key=lambda x: x[1])
        worst_score = min(s for _, s in scores)
        aspect_winners[asp] = best_id
        aspect_diffs[asp] = round(best_score - worst_score, 1)

    # Equal-weight overall aspect match score across all 6 ABSA aspects
    ranked_entries: List[Dict[str, Any]] = []
    for lap in selected:
        aspect_scores = {asp: float(lap["aspects"][asp]["score"]) for asp in ASPECTS}
        overall_aspect_score = round(sum(aspect_scores.values()) / len(ASPECTS), 1)
        ranked_entries.append(
            {
                "laptop_id": lap["laptop_id"],
                "product_name": lap["product_name"],
                "brand": lap["brand"],
                "model": lap["model"],
                "overall_aspect_score": overall_aspect_score,
                "aspect_scores": aspect_scores,
            }
        )

    ranked_sorted = sorted(
        ranked_entries,
        key=lambda item: -item["overall_aspect_score"],
    )
    top_score = ranked_sorted[0]["overall_aspect_score"]
    winners = [
        item for item in ranked_sorted if abs(item["overall_aspect_score"] - top_score) < 1e-6
    ]
    is_tie = len(winners) > 1
    winner_ids = [w["laptop_id"] for w in winners]
    others = [item for item in ranked_sorted if item["laptop_id"] not in winner_ids]

    # Count outright or tied aspect leads per winner
    aspect_leads_by_id: Dict[str, List[str]] = {}
    for item in winners:
        leads = [
            asp
            for asp in ASPECTS
            if item["aspect_scores"][asp]
            >= max(other["aspect_scores"][asp] for other in ranked_sorted) - 1e-6
        ]
        aspect_leads_by_id[item["laptop_id"]] = leads

    # Build concise selection explanation
    if is_tie:
        tied_names = " and ".join(w["model"] for w in winners)
        tie_aspect_notes = []
        for w in winners:
            strongest_asp = max(ASPECTS, key=lambda a: w["aspect_scores"][a])
            tie_aspect_notes.append(
                f"{w['model']} leads in {strongest_asp} ({w['aspect_scores'][strongest_asp]}/100)"
            )
        selection_reason = (
            f"{tied_names} are tied with an equal overall 6-aspect ABSA score of {top_score}/100. "
            + "; ".join(tie_aspect_notes)
            + "."
        )
    else:
        primary = winners[0]
        primary_leads = aspect_leads_by_id[primary["laptop_id"]]
        top_aspects_sorted = sorted(
            ASPECTS, key=lambda a: -primary["aspect_scores"][a]
        )
        standout_text = ", ".join(
            f"{asp} ({primary['aspect_scores'][asp]}/100)"
            for asp in top_aspects_sorted[:2]
        )
        if others:
            runner_up = others[0]
            margin = round(top_score - runner_up["overall_aspect_score"], 1)
            selection_reason = (
                f"{primary['model']} achieved the highest equal-weight 6-aspect ABSA score at "
                f"{top_score}/100 (+{margin} pts ahead of {runner_up['model']}), leading or tying in "
                f"{len(primary_leads)} of 6 aspects with standout results in {standout_text}."
            )
        else:
            selection_reason = (
                f"{primary['model']} achieved an overall 6-aspect ABSA score of {top_score}/100, "
                f"with standout results in {standout_text}."
            )

    # Pairwise head-to-head comparisons against non-winning laptops
    head_to_head: List[Dict[str, Any]] = []
    reference_winner = winners[0]
    for other in others:
        aspect_deltas = {
            asp: round(
                reference_winner["aspect_scores"][asp] - other["aspect_scores"][asp],
                1,
            )
            for asp in ASPECTS
        }
        better_aspects = [asp for asp in ASPECTS if aspect_deltas[asp] > 0]
        trailing_aspects = [asp for asp in ASPECTS if aspect_deltas[asp] < 0]
        overall_margin = round(top_score - other["overall_aspect_score"], 1)

        better_sorted = sorted(better_aspects, key=lambda a: -aspect_deltas[a])
        better_summary = ", ".join(
            f"{asp} (+{aspect_deltas[asp]} pts)" for asp in better_sorted[:3]
        )
        subject_label = (
            "The tied Best Choice laptops"
            if is_tie
            else reference_winner["model"]
        )
        if better_summary and trailing_aspects:
            trailing_sorted = sorted(trailing_aspects, key=lambda a: aspect_deltas[a])
            trailing_summary = ", ".join(
                f"{asp} ({abs(aspect_deltas[asp])} pts)" for asp in trailing_sorted[:2]
            )
            comp_text = (
                f"{subject_label} scored {overall_margin} pts higher overall than {other['model']} "
                f"({top_score} vs {other['overall_aspect_score']}), outperforming it in {better_summary}, "
                f"while {other['model']} held an edge in {trailing_summary}."
            )
        elif better_summary:
            comp_text = (
                f"{subject_label} outperformed {other['model']} by {overall_margin} pts overall "
                f"({top_score} vs {other['overall_aspect_score']}), led by {better_summary}."
            )
        else:
            comp_text = (
                f"{subject_label} ranked higher overall ({top_score} vs {other['overall_aspect_score']})."
            )

        head_to_head.append(
            {
                "laptop_id": other["laptop_id"],
                "product_name": other["product_name"],
                "brand": other["brand"],
                "model": other["model"],
                "overall_aspect_score": other["overall_aspect_score"],
                "overall_margin": overall_margin,
                "aspect_deltas": aspect_deltas,
                "better_aspects": better_sorted,
                "trailing_aspects": trailing_aspects,
                "explanation": comp_text,
            }
        )

    return {
        "laptops": selected,
        "aspect_winners": aspect_winners,
        "aspect_spreads": aspect_diffs,
        "best_choice": {
            "is_tie": is_tie,
            "top_score": top_score,
            "winner_ids": winner_ids,
            "ranked": ranked_sorted,
            "aspect_leads": aspect_leads_by_id,
            "selection_reason": selection_reason,
            "head_to_head": head_to_head,
        },
    }


@app.get("/api/reviews")
def list_reviews(
    q: Optional[str] = Query(default=None),
    laptop_id: Optional[str] = Query(default=None),
    sentiment: Optional[str] = Query(default=None),
    aspect: Optional[str] = Query(default=None),
    rating: Optional[int] = Query(default=None, ge=1, le=5),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=25, ge=1, le=100),
):
    if not state.ready:
        raise HTTPException(status_code=503, detail="Backend is still initializing")
    items = state.reviews_enriched
    if laptop_id:
        items = [r for r in items if r["laptop_id"] == laptop_id]
    if sentiment and sentiment != "All":
        items = [r for r in items if r["overall_sentiment"].lower() == sentiment.lower()]
    if aspect and aspect in ASPECTS:
        items = [r for r in items if r["aspects"][aspect]["mentioned"]]
    if rating is not None:
        items = [r for r in items if r["rating"] == rating]
    if q:
        ql = q.strip().lower()
        items = [
            r for r in items
            if ql in r["title"].lower()
            or ql in r["review"].lower()
            or ql in r["product_name"].lower()
        ]

    total = len(items)
    start = (page - 1) * limit
    end = start + limit
    return {
        "total": total,
        "page": page,
        "limit": limit,
        "total_pages": max(1, math.ceil(total / limit)),
        "items": items[start:end],
    }


@app.get("/api/admin/dataset-info")
def admin_dataset_info():
    return {
        "dataset_path": str(DATASET_PATH),
        "exists": DATASET_PATH.exists(),
        "size_bytes": DATASET_PATH.stat().st_size if DATASET_PATH.exists() else 0,
        "total_rows": len(state.reviews_enriched),
        "unique_laptops": len(state.laptops),
        "columns": list(state.df.columns) if state.df is not None else [],
    }


@app.post("/api/admin/reload-dataset")
def admin_reload_dataset():
    state.load_all(preload_model=False)
    return {
        "status": "reloaded",
        "total_rows": len(state.reviews_enriched),
        "unique_laptops": len(state.laptops),
    }


@app.post("/api/admin/upload-dataset")
async def admin_upload_dataset(file: UploadFile = File(...)):
    if not file.filename or not file.filename.endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only .csv dataset files are supported")
    raw = await file.read()
    if len(raw) > 25 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="CSV exceeds 25MB limit")
    try:
        test_df = pd.read_csv(io.BytesIO(raw))
        required = {"product_name", "rating", "review"}
        if not required.issubset(set(test_df.columns)):
            raise HTTPException(
                status_code=400,
                detail=f"CSV missing required columns: {', '.join(sorted(required))}",
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid CSV file: {exc}")

    DATASET_PATH.write_bytes(raw)
    state.load_all(preload_model=False)
    return {
        "status": "uploaded_and_analyzed",
        "total_rows": len(state.reviews_enriched),
        "unique_laptops": len(state.laptops),
    }
