# SolanaPulse — Launchpad Survival & Narrative Rotation Research Terminal

**SolanaPulse** turns live CoinGecko Solana market & pool data plus Solana Mainnet RPC telemetry into an interactive **Launchpad Survival Study**, **Narrative Rotation Tracker**, and **One-Click Shareable Research Brief Generator** (X Thread & Markdown).

Built for the **Long Tail: Analytics, Data & Media with CoinGecko Data** hackathon track.

---

## How CoinGecko API is Used
- **`/networks/solana/new_pools`** & **`/networks/solana/trending_pools`** — Samples newly launched Solana pools across PumpFun, PumpSwap, Raydium, Meteora, and Orca to compute live survival rates (`ALIVE >= $25k TVL`, `THIN $5k–$25k`, `ZOMBIE < $5k`), median TVL, and Volume/TVL churn.
- **`/coins/markets?category=solana-ecosystem`** — Tracks 24h & 7d performance across Solana sectors (DeFi & DEX, AI & Agents, DePIN & Infra, Memecoins), excluding stablecoins for accurate narrative rotation rankings.

*Market and pool data powered by [CoinGecko API](https://www.coingecko.com/en/api).*

---

## How Solana is Used
- **Live Solana Mainnet RPC Telemetry (`src/core/analytics.mjs`)**: Calls `getEpochInfo` and `getRecentPerformanceSamples` on Solana mainnet to embed real-time TPS, current epoch, and slot into every generated research brief.

---

## Setup & Run Locally

1. Copy `.env.example` to `.env` (optional — works without a key, or add `COINGECKO_PRO_API_KEY` for 500 RPM):
   ```bash
   cp .env.example .env
   ```
2. Run unit tests:
   ```bash
   npm test
   ```
3. Start the local server:
   ```bash
   npm start
   ```
   Open `http://127.0.0.1:4175`.

## Screenshots
![SolanaPulse Analytics](assets/01-analytics-dashboard.png)
