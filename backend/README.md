---
title: LaptopLens ABSA Backend
emoji: 💻
colorFrom: blue
colorTo: purple
sdk: docker
app_port: 7860
pinned: false
---

# LaptopLens ABSA FastAPI Backend

Free-tier Hugging Face Spaces Docker backend running **PyTorch + Hugging Face Transformers (`Jerameel13/Updated_Cognate_proj`)** and **FastAPI** over `preprocessed_laptops_dataset.csv`.

## Free Hugging Face Spaces Deployment Instructions
1. Create a new **Space** at [huggingface.co/new-space](https://huggingface.co/new-space) and select **Docker** as the SDK (**Blank** template, free `CPU basic · 2 vCPU · 16 GB RAM`).
2. Upload the contents of `/backend` to your Space repository (or push via Git). Ensure `data/preprocessed_laptops_dataset.csv` and `data/absa_cache.sqlite` (if precomputed) are included, or let `Dockerfile` fetch them at build time.
3. Configure Space **Variables** if needed:
   - `CORS_ORIGINS`: Your deployed frontend origin (e.g. `https://your-app.run.app`).
   - `HF_MODEL_REPO`: `Jerameel13/Updated_Cognate_proj`
4. Once built, your API will be available at `https://<your-username>-<space-name>.hf.space`.
5. Set `PYTHON_BACKEND_URL=https://<your-username>-<space-name>.hf.space` in your frontend/Express server environment to connect directly to the Space.

## Free-Tier Optimizations
- CPU-only PyTorch wheels keep the container lean and within free memory limits.
- Model weights and tokenizer are loaded once as a singleton on startup and executed inside `torch.inference_mode()`.
- Length-sorted batch inference + SQLite prediction cache (`absa_cache.sqlite`) minimizes CPU latency on cold wake-ups after HF Space sleep.
