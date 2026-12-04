# 0002 — Offline Python Modeling Pipeline with Static Precomputed Vercel Frontend

**Status:** accepted

All heavy play-by-play parsing, possession reconstruction, chronological model training, ablation validation, and uncertainty estimation will run **offline in Python**, exporting compact JSON artifacts into a **Next.js / React frontend hosted on Vercel**.

## Considered Options

- **Live Python backend on Vercel Serverless Functions or external PaaS:** Rejected because raw play-by-play CSVs (`2024–2025` ~208 MB, `2025–2026` ~304 MB) exceed serverless payload/memory limits, introduce cold-start latency during the 5-minute live demo, and add deployment surface area before Thursday noon.
- **Pure Streamlit app:** Faster to prototype, but the team selected Vercel + React/Next.js for custom UI polish and responsive client-side scenario calculation.

## Consequences

- Linear/ridge model predictions (`Offensive Rating`, `Defensive Rating`, `Teammate Compatibility`, `Substitution Advantage`) can be evaluated instantaneously in TypeScript in the browser directly from compact exported coefficient tables, lineup-exposure counts, and curated Decision Moment JSONs.
- All Python training/validation scripts must be cleanly documented and reproducible inside the GitHub repository before the Thursday, Dec 3 (12:00 PM PST) lock.
