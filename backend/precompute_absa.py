import time
from backend.absa_core import ABSAPredictor, extract_aspect_clauses, load_clean_dataset, text_hash


def main():
    t0 = time.time()
    print("Loading cleaned dataset...")
    df = load_clean_dataset()
    print(f"Loaded {len(df)} cleaned unique reviews across {df['product_name'].nunique()} laptops.")

    unique_map = {}
    for txt in df["combined_text"].tolist():
        t = txt.strip()
        if t:
            unique_map[text_hash(t)] = t
        clauses = extract_aspect_clauses(t)
        for snippet in clauses.values():
            s = snippet.strip()
            if s:
                unique_map[text_hash(s)] = s

    all_texts = list(unique_map.values())
    print(f"Total unique text & aspect-clause inputs to score: {len(all_texts)}")

    predictor = ABSAPredictor.get_instance()
    cached = predictor.get_cached(all_texts)
    remaining = [t for t in all_texts if text_hash(t) not in cached]
    print(f"Already cached: {len(cached)} | Remaining to run through DistilBERT: {len(remaining)}")

    if remaining:
        predictor.load_model()
        remaining_sorted = sorted(remaining, key=len)
        chunk_size = 512
        for start in range(0, len(remaining_sorted), chunk_size):
            chunk = remaining_sorted[start : start + chunk_size]
            predictor.predict_texts(chunk, batch_size=48)
            done = min(start + chunk_size, len(remaining_sorted))
            elapsed = time.time() - t0
            rate = done / max(elapsed, 0.1)
            eta = (len(remaining_sorted) - done) / max(rate, 0.1)
            print(f"Progress: {done}/{len(remaining_sorted)} ({rate:.1f} texts/s, ETA {eta:.0f}s)")

    print(f"Precomputation complete in {time.time() - t0:.1f}s!")


if __name__ == "__main__":
    main()
