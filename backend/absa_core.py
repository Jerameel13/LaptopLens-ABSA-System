import gc
import hashlib
import os
import re
import sqlite3
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

import pandas as pd

MODEL_REPO = os.getenv("HF_MODEL_REPO", "Jerameel13/Updated_Cognate_proj")
MODEL_SUBFOLDER = os.getenv(
    "HF_MODEL_SUBFOLDER",
    "FINAL RETRAINED DISTILBERT MODEL-20261203T153545Z-1-001/FINAL RETRAINED DISTILBERT MODEL",
)

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DATASET_PATH = Path(os.getenv("DATASET_PATH", str(DATA_DIR / "preprocessed_laptops_dataset.csv")))
CACHE_DB_PATH = Path(os.getenv("ABSA_CACHE_DB", str(DATA_DIR / "absa_cache.sqlite")))

ASPECTS = [
    "Battery Life",
    "Performance",
    "Gaming Capability",
    "Display Quality",
    "Portability",
    "Durability",
]

ASPECT_KEYWORDS: Dict[str, List[str]] = {
    "Battery Life": [
        "battery", "battery life", "backup", "charge", "charging", "charger",
        "power", "mah", "drain", "draining", "adapter", "unplugged", "hours",
        "hrs", "standby", "endurance", "watt", "type-c",
    ],
    "Performance": [
        "performance", "speed", "fast", "slow", "lag", "lagging", "processor",
        "cpu", "ram", "ssd", "coding", "multitasking", "boot", "hang", "hanging",
        "freeze", "thermal", "heat", "heating", "fan", "smooth", "ryzen", "intel",
        "core", "celeron", "m1", "m2", "m3", "snappy", "responsive", "render",
        "compiling", "benchmark", "throttling", "work", "office",
    ],
    "Gaming Capability": [
        "gaming", "game", "games", "gamer", "gpu", "graphics", "graphic", "fps",
        "rtx", "gtx", "nvidia", "radeon", "valorant", "gta", "pubg", "bgmi",
        "frame", "frames", "refresh rate", "144hz", "120hz", "165hz", "dlss",
        "ray tracing", "vram",
    ],
    "Display Quality": [
        "display", "screen", "ips", "oled", "brightness", "bright", "dim",
        "nits", "resolution", "fhd", "4k", "color", "colour", "bezel", "bezels",
        "glare", "anti-glare", "refresh", "hz", "panel", "viewing", "retina",
        "lcd", "tn", "backlight bleed", "sharp", "vivid", "clarity",
    ],
    "Portability": [
        "portable", "portability", "weight", "lightweight", "light", "heavy",
        "slim", "thin", "compact", "travel", "carry", "carrying", "backpack",
        "bag", "sleek", "handy", "bulky", "inch", "size",
    ],
    "Durability": [
        "durable", "durability", "build", "quality", "body", "chassis", "hinge",
        "hinges", "plastic", "metal", "aluminum", "aluminium", "sturdy", "flex",
        "finish", "solid", "flimsy", "rugged", "strong", "tough", "reliable",
        "last", "long lasting", "wear", "tear",
    ],
}

ASPECT_REGEXES: Dict[str, re.Pattern] = {
    aspect: re.compile(r"\b(?:" + "|".join(re.escape(w) for w in words) + r")\b", re.IGNORECASE)
    for aspect, words in ASPECT_KEYWORDS.items()
}

CLAUSE_SPLIT_RE = re.compile(r"[.!?;]+|\b(?:but|however|though|although|whereas|yet)\b", re.IGNORECASE)


def text_hash(text: str) -> str:
    return hashlib.sha1(text.strip().encode("utf-8")).hexdigest()


def extract_aspect_clauses(text: str) -> Dict[str, str]:
    """Splits review text into clauses and returns concatenated relevant clauses per aspect."""
    cleaned = str(text or "").strip()
    if not cleaned:
        return {}
    clauses = [c.strip() for c in CLAUSE_SPLIT_RE.split(cleaned) if c and c.strip()]
    if not clauses:
        clauses = [cleaned]
    matched_by_aspect: Dict[str, str] = {}
    for aspect, rx in ASPECT_REGEXES.items():
        hits = [c for c in clauses if rx.search(c)]
        if hits:
            matched_by_aspect[aspect] = ". ".join(hits)[:512]
    return matched_by_aspect


def slugify_id(name: str) -> str:
    h = hashlib.md5(name.encode("utf-8")).hexdigest()[:8]
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:48]
    return f"{base}-{h}"


def parse_laptop_specs(product_name: str, review_texts: Optional[List[str]] = None) -> Dict:
    raw = str(product_name or "").strip()
    tokens = raw.split()
    brand_raw = tokens[0] if tokens else "Unknown"
    brand_map = {
        "HP": "HP",
        "LENOVO": "Lenovo",
        "ACER": "Acer",
        "ASUS": "ASUS",
        "MSI": "MSI",
        "DELL": "Dell",
        "INFINIX": "Infinix",
        "SAMSUNG": "Samsung",
        "CHUWI": "CHUWI",
        "ULTIMUS": "Ultimus",
        "APPLE": "Apple",
        "COLORFUL": "Colorful",
        "PRIMEBOOK": "Primebook",
        "ZEBRONICS": "Zebronics",
        "WALKER": "Walker",
        "GIGABYTE": "Gigabyte",
        "REALME": "realme",
        "AXL": "AXL",
        "AVITA": "Avita",
        "THOMSON": "Thomson",
        "MICROSOFT": "Microsoft",
        "LG": "LG",
        "HONOR": "HONOR",
    }
    brand = brand_map.get(brand_raw.upper(), brand_raw.title())

    # Extract RAM / Storage / OS from parenthesis block if present
    ram = "8 GB"
    storage = "512 GB SSD"
    os_name = "Windows 11"
    cpu = "Standard Processor"

    ram_m = re.search(r"\b(\d+\s*GB)\b", raw, re.I)
    if ram_m:
        ram = ram_m.group(1).upper().replace("GB", " GB").replace("  ", " ")

    stor_m = re.search(r"\b(\d+\s*(?:GB|TB)\s*(?:SSD|HDD|EMMC|NVMe)(?:\s*Storage)?)\b", raw, re.I)
    if stor_m:
        storage = stor_m.group(1).strip()

    if "mac os" in raw.lower() or "macbook" in raw.lower():
        os_name = "macOS"
    elif "chrome" in raw.lower():
        os_name = "ChromeOS"
    elif "primeos" in raw.lower() or "primebook" in raw.lower():
        os_name = "PrimeOS"
    elif "dos" in raw.lower():
        os_name = "DOS"
    elif "windows 10" in raw.lower():
        os_name = "Windows 10"
    elif "windows 11" in raw.lower() or "win" in raw.lower():
        os_name = "Windows 11"

    cpu_patterns = [
        r"(Apple\s+M[123](?:\s+(?:Pro|Max))?)",
        r"(Intel\s+Core\s+i[3579](?:\s+\d+(?:th|rd|nd|st)\s+Gen)?(?:\s+[A-Z0-9]+)?)",
        r"(Intel\s+(?:Celeron|Pentium|Core\s+Ultra\s+\d+|Core\s+i\d)[^-\(]*)",
        r"(AMD\s+Ryzen\s+[3579][^-\(]*)",
        r"(MediaTek\s+[A-Za-z0-9\s]+?)(?:\s*-|\s*\(|$)",
    ]
    for pat in cpu_patterns:
        cm = re.search(pat, raw, re.I)
        if cm:
            cpu = re.sub(r"\s+", " ", cm.group(1)).strip().rstrip(".-")[:48]
            break

    short_model = re.sub(r"\s*-\s*\(.*$", "", raw).strip()
    if len(short_model) > 72:
        short_model = short_model[:69] + "..."

    return {
        "brand": brand,
        "model": short_model,
        "cpu": cpu,
        "ram": ram,
        "storage": storage,
        "os": os_name,
    }


class ABSAPredictor:
    """Singleton wrapper around Jerameel13/Updated_Cognate_proj DistilBERT model + SQLite cache."""

    _instance = None
    _lock = threading.Lock()

    def __init__(self):
        self.tokenizer: Any = None
        self.model: Any = None
        self._torch: Any = None
        self.id2label = {0: "Negative", 1: "Neutral", 2: "Positive"}
        self.loaded = False
        self.load_error: Optional[str] = None
        self.device = "cpu"
        self._db_lock = threading.Lock()
        self.cache_conn = self._init_cache_db()
        self._mem_cache: Dict[str, Dict] = self._load_mem_cache()

    @classmethod
    def get_instance(cls) -> "ABSAPredictor":
        with cls._lock:
            if cls._instance is None:
                cls._instance = cls()
            return cls._instance

    def _init_cache_db(self) -> sqlite3.Connection:
        CACHE_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(CACHE_DB_PATH), check_same_thread=False)
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA temp_store=MEMORY")
        conn.execute("PRAGMA cache_size=-16000")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS predictions (
                text_hash TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                negative REAL NOT NULL,
                neutral REAL NOT NULL,
                positive REAL NOT NULL
            )
            """
        )
        conn.commit()
        return conn

    def _load_mem_cache(self) -> Dict[str, Dict]:
        cache: Dict[str, Dict] = {}
        with self._db_lock:
            rows = self.cache_conn.execute(
                "SELECT text_hash, label, negative, neutral, positive FROM predictions"
            ).fetchall()
        for h, lbl, neg, neu, pos in rows:
            cache[h] = {
                "label": lbl,
                "scores": {"Negative": neg, "Neutral": neu, "Positive": pos},
                "confidence": max(neg, neu, pos),
            }
        return cache

    def load_model(self) -> None:
        if self.loaded:
            return
        with self._lock:
            if self.loaded:
                return
            try:
                import torch
                from transformers import AutoModelForSequenceClassification, AutoTokenizer

                self._torch = torch
                torch.set_num_threads(1)
                try:
                    self.tokenizer = AutoTokenizer.from_pretrained(
                        MODEL_REPO, subfolder=MODEL_SUBFOLDER, local_files_only=True
                    )
                    self.model = AutoModelForSequenceClassification.from_pretrained(
                        MODEL_REPO, subfolder=MODEL_SUBFOLDER, local_files_only=True
                    )
                except Exception:
                    self.tokenizer = AutoTokenizer.from_pretrained(
                        MODEL_REPO, subfolder=MODEL_SUBFOLDER
                    )
                    self.model = AutoModelForSequenceClassification.from_pretrained(
                        MODEL_REPO, subfolder=MODEL_SUBFOLDER
                    )
                self.model.eval()
                if hasattr(self.model.config, "id2label") and self.model.config.id2label:
                    self.id2label = {
                        int(k): str(v).capitalize() for k, v in self.model.config.id2label.items()
                    }
                self.loaded = True
                self.load_error = None
            except Exception as exc:
                self.load_error = str(exc)
                raise

    def get_cached_by_hashes(self, hashes: List[str]) -> Dict[str, Dict]:
        if not hashes:
            return {}
        mem = self._mem_cache
        return {h: mem[h] for h in hashes if h in mem}

    def get_cached(self, texts: List[str]) -> Dict[str, Dict]:
        if not texts:
            return {}
        mem = self._mem_cache
        result: Dict[str, Dict] = {}
        for t in texts:
            h = text_hash(t)
            entry = mem.get(h)
            if entry is not None:
                result[h] = entry
        return result

    def save_cached(self, items: List[Tuple[str, str, float, float, float]]) -> None:
        if not items:
            return
        with self._db_lock:
            self.cache_conn.executemany(
                "INSERT OR REPLACE INTO predictions (text_hash, label, negative, neutral, positive) VALUES (?, ?, ?, ?, ?)",
                items,
            )
            self.cache_conn.commit()
            for h, lbl, neg, neu, pos in items:
                self._mem_cache[h] = {
                    "label": lbl,
                    "scores": {"Negative": neg, "Neutral": neu, "Positive": pos},
                    "confidence": max(neg, neu, pos),
                }

    def predict_texts(self, texts: List[str], batch_size: int = 32) -> List[Dict]:
        cleaned = [str(t or "").strip() for t in texts]
        mem = self._mem_cache
        missing_map: Dict[str, str] = {}
        hashes_for_texts: List[str] = []
        for t in cleaned:
            h = text_hash(t)
            hashes_for_texts.append(h)
            if t and h not in mem and h not in missing_map:
                missing_map[h] = t

        if missing_map:
            self.load_model()
            torch = self._torch
            ordered_items = sorted(missing_map.items(), key=lambda kv: len(kv[1]))
            new_rows: List[Tuple[str, str, float, float, float]] = []
            with torch.inference_mode():
                for i in range(0, len(ordered_items), batch_size):
                    batch = ordered_items[i : i + batch_size]
                    batch_texts = [kv[1] for kv in batch]
                    enc = self.tokenizer(
                        batch_texts,
                        return_tensors="pt",
                        padding=True,
                        truncation=True,
                        max_length=128,
                    )
                    logits = self.model(**enc).logits
                    probs = torch.softmax(logits, dim=-1).cpu().tolist()
                    for (h, _), p in zip(batch, probs):
                        neg, neu, pos = float(p[0]), float(p[1]), float(p[2])
                        best_idx = max(range(3), key=lambda idx: p[idx])
                        lbl = self.id2label.get(best_idx, ["Negative", "Neutral", "Positive"][best_idx])
                        new_rows.append((h, lbl, round(neg, 4), round(neu, 4), round(pos, 4)))
            self.save_cached(new_rows)

        out: List[Dict] = []
        for h in hashes_for_texts:
            out.append(
                mem.get(
                    h,
                    {
                        "label": "Neutral",
                        "scores": {"Negative": 0.0, "Neutral": 1.0, "Positive": 0.0},
                        "confidence": 1.0,
                    },
                )
            )
        return out

    def analyze_review_absa(self, title: str, review: str) -> Dict:
        full_text = f"{title.strip()} {review.strip()}".strip() if title else review.strip()
        clauses = extract_aspect_clauses(full_text)

        texts_to_infer = [full_text]
        aspect_order = list(clauses.keys())
        for asp in aspect_order:
            texts_to_infer.append(clauses[asp])

        preds = self.predict_texts(texts_to_infer)
        overall_pred = preds[0]

        aspects_result = {}
        aspect_preds = dict(zip(aspect_order, preds[1:]))
        for asp in ASPECTS:
            if asp in aspect_preds:
                p = aspect_preds[asp]
                aspects_result[asp] = {
                    "mentioned": True,
                    "snippet": clauses[asp],
                    "label": p["label"],
                    "scores": p["scores"],
                    "confidence": p["confidence"],
                }
            else:
                aspects_result[asp] = {
                    "mentioned": False,
                    "snippet": None,
                    "label": "Not Mentioned",
                    "scores": None,
                    "confidence": None,
                }

        return {
            "text": full_text,
            "overall": overall_pred,
            "aspects": aspects_result,
        }


def load_clean_dataset() -> pd.DataFrame:
    df = pd.read_csv(DATASET_PATH, encoding="latin1")
    for col in ["product_name", "title", "review", "original_title", "original_review", "clean_title", "clean_review", "combined_text"]:
        if col in df.columns:
            df[col] = df[col].fillna("").astype(str).str.strip()
    df["overall_rating"] = pd.to_numeric(df["overall_rating"], errors="coerce").fillna(0.0)
    df["rating"] = pd.to_numeric(df["rating"], errors="coerce").fillna(3).astype(int)
    df["no_ratings"] = pd.to_numeric(df["no_ratings"], errors="coerce").fillna(0).astype(int)
    df["no_reviews"] = pd.to_numeric(df["no_reviews"], errors="coerce").fillna(0).astype(int)
    df["word_count"] = pd.to_numeric(df["word_count"], errors="coerce").fillna(0).astype(int)
    df = df[df["product_name"].str.len() > 0]
    df = df[df["combined_text"].str.len() > 0]
    df = df.drop_duplicates(subset=["product_name", "original_title", "original_review"]).reset_index(drop=True)
    df["laptop_id"] = df["product_name"].map(slugify_id)
    df["review_id"] = [f"rev-{i}" for i in range(len(df))]
    return df
