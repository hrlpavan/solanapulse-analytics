const GECKO_TERMINAL_BASE = "https://api.geckoterminal.com/api/v2";
const COINGECKO_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const COINGECKO_PUB_BASE = "https://api.coingecko.com/api/v3";
const SOLANA_RPC_DEFAULT = "https://api.mainnet-beta.solana.com";

const cache = new Map();

function getCached(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function setCached(key, value, ttlMs = 60_000) {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

async function fetchJson(url, headers = {}, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "SolanaPulse-Analytics/1.0",
        ...headers,
      },
    });
    if (res.status === 429 && attempt < retries) {
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
      continue;
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status} from ${url}: ${txt.slice(0, 140)}`);
    }
    return res.json();
  }
}

async function fetchOnchain(path, env = {}) {
  const proKey = env.COINGECKO_PRO_API_KEY || env.COINGECKO_API_KEY || "";
  const cacheKey = `onchain:${proKey ? "pro" : "pub"}:${path}`;
  const hit = getCached(cacheKey);
  if (hit) return hit;

  if (proKey) {
    try {
      const data = await fetchJson(`${COINGECKO_PRO_BASE}/onchain${path}`, {
        "x-cg-pro-api-key": proKey,
      });
      return setCached(cacheKey, { ...data, _source: "coingecko_pro" });
    } catch {
      // Fall back to public GeckoTerminal
    }
  }
  const data = await fetchJson(`${GECKO_TERMINAL_BASE}${path}`);
  return setCached(cacheKey, { ...data, _source: "geckoterminal_public" });
}

async function fetchCgMarkets(env = {}) {
  const proKey = env.COINGECKO_PRO_API_KEY || env.COINGECKO_API_KEY || "";
  const qs =
    "/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=50&page=1&price_change_percentage=24h,7d";
  const cacheKey = `markets:${proKey ? "pro" : "pub"}`;
  const hit = getCached(cacheKey);
  if (hit) return hit;

  if (proKey) {
    try {
      const data = await fetchJson(`${COINGECKO_PRO_BASE}${qs}`, {
        "x-cg-pro-api-key": proKey,
      });
      return setCached(cacheKey, { data, _source: "coingecko_pro" }, 90_000);
    } catch {
      // Fall back to public CoinGecko
    }
  }
  const data = await fetchJson(`${COINGECKO_PUB_BASE}${qs}`);
  return setCached(cacheKey, { data, _source: "coingecko_public" }, 90_000);
}

export async function getSolanaTelemetry(env = {}) {
  const rpcUrl = env.SOLANA_RPC_URL || SOLANA_RPC_DEFAULT;
  const call = async (method, params = []) => {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const j = await res.json();
    return j.result;
  };

  try {
    const [epoch, samples] = await Promise.all([
      call("getEpochInfo"),
      call("getRecentPerformanceSamples", [4]),
    ]);
    let tps = 0;
    if (Array.isArray(samples) && samples.length > 0) {
      const totalTx = samples.reduce((s, x) => s + (x.numTransactions || 0), 0);
      const totalSec = samples.reduce((s, x) => s + (x.samplePeriodSecs || 60), 0);
      tps = totalSec > 0 ? Math.round(totalTx / totalSec) : 0;
    }
    return {
      ok: true,
      epoch: epoch?.epoch ?? null,
      absoluteSlot: epoch?.absoluteSlot ?? null,
      liveTps: tps,
    };
  } catch (err) {
    return { ok: false, error: err.message, epoch: null, absoluteSlot: null, liveTps: null };
  }
}

export function median(nums) {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Computes launchpad / DEX survival metrics across newly launched & trending Solana pools.
 * Survival tiers:
 *  - ALIVE: TVL >= $25,000
 *  - THIN:  $5,000 <= TVL < $25,000
 *  - ZOMBIE: TVL < $5,000
 */
export function analyzePoolSurvival(rawPools = []) {
  const pools = rawPools.map((p) => {
    const attrs = p.attributes || {};
    const dex = p.relationships?.dex?.data?.id || "unknown";
    const tvl = Number(attrs.reserve_in_usd || 0);
    const vol24 = Number(attrs.volume_usd?.h24 || 0);
    const tier = tvl >= 25_000 ? "ALIVE" : tvl >= 5_000 ? "THIN" : "ZOMBIE";
    return {
      address: attrs.address || "",
      name: attrs.name || "Unknown",
      dex,
      createdAt: attrs.pool_created_at || null,
      tvlUsd: tvl,
      volume24hUsd: vol24,
      churnRatio: tvl > 0 ? Number((vol24 / tvl).toFixed(2)) : 0,
      tier,
    };
  });

  const byDexMap = new Map();
  for (const p of pools) {
    if (!byDexMap.has(p.dex)) {
      byDexMap.set(p.dex, []);
    }
    byDexMap.get(p.dex).push(p);
  }

  const byDex = Array.from(byDexMap.entries())
    .map(([dex, list]) => {
      const alive = list.filter((x) => x.tier === "ALIVE").length;
      const thin = list.filter((x) => x.tier === "THIN").length;
      const zombie = list.filter((x) => x.tier === "ZOMBIE").length;
      const totalVol = list.reduce((s, x) => s + x.volume24hUsd, 0);
      return {
        dex,
        poolCount: list.length,
        aliveCount: alive,
        thinCount: thin,
        zombieCount: zombie,
        survivalRatePct: Number(((alive / list.length) * 100).toFixed(1)),
        medianTvlUsd: Number(median(list.map((x) => x.tvlUsd)).toFixed(2)),
        totalVolume24hUsd: Number(totalVol.toFixed(2)),
      };
    })
    .sort((a, b) => b.poolCount - a.poolCount);

  const total = pools.length || 1;
  const aliveTotal = pools.filter((p) => p.tier === "ALIVE").length;
  const thinTotal = pools.filter((p) => p.tier === "THIN").length;
  const zombieTotal = pools.filter((p) => p.tier === "ZOMBIE").length;

  return {
    sampleSize: pools.length,
    aliveCount: aliveTotal,
    thinCount: thinTotal,
    zombieCount: zombieTotal,
    overallSurvivalPct: Number(((aliveTotal / total) * 100).toFixed(1)),
    medianTvlUsd: Number(median(pools.map((p) => p.tvlUsd)).toFixed(2)),
    byDex,
    topSurvivors: [...pools].sort((a, b) => b.tvlUsd - a.tvlUsd).slice(0, 10),
  };
}

const SECTOR_RULES = [
  { sector: "DeFi & DEX", match: /jupiter|raydium|orca|drift|kamino|marginfi|jito|meteora|solend|marinade|parcl/i },
  { sector: "AI & Agents", match: /ai|gpt|agent|render|nosana|io\.net|grass|virtual|goat|zerebro|eliza|griffain/i },
  { sector: "DePIN & Infra", match: /helium|hivemapper|pyth|wormhole|tensor|shdw|genesys|mobile|iot/i },
  { sector: "Memecoins", match: /bonk|wif|popcat|dogwifhat|cat|pepe|bome|slerf|mew|pengu|fart|trump|meme|ponke/i },
];

const STABLE_SYMBOLS = new Set(["usdt", "usdc", "pyusd", "dai", "fdusd", "usds", "usde"]);

export function analyzeNarratives(coins = []) {
  const nonStables = coins.filter((c) => !STABLE_SYMBOLS.has((c.symbol || "").toLowerCase()));
  const totalMcap = nonStables.reduce((s, c) => s + Number(c.market_cap || 0), 0) || 1;

  const buckets = new Map();
  for (const c of nonStables) {
    const label = `${c.name || ""} ${c.symbol || ""}`;
    let sector = "Core & Ecosystem";
    for (const rule of SECTOR_RULES) {
      if (rule.match.test(label)) {
        sector = rule.sector;
        break;
      }
    }
    if (!buckets.has(sector)) buckets.set(sector, []);
    buckets.get(sector).push(c);
  }

  const sectors = Array.from(buckets.entries())
    .map(([sector, list]) => {
      const mcap = list.reduce((s, c) => s + Number(c.market_cap || 0), 0);
      const vol = list.reduce((s, c) => s + Number(c.total_volume || 0), 0);
      const avg24h =
        list.reduce((s, c) => s + Number(c.price_change_percentage_24h_in_currency ?? c.price_change_percentage_24h ?? 0), 0) /
        list.length;
      const avg7d =
        list.reduce((s, c) => s + Number(c.price_change_percentage_7d_in_currency || 0), 0) /
        list.length;
      const leader = [...list].sort(
        (a, b) =>
          Number(b.price_change_percentage_7d_in_currency || 0) -
          Number(a.price_change_percentage_7d_in_currency || 0)
      )[0];

      return {
        sector,
        tokenCount: list.length,
        marketCapUsd: Math.round(mcap),
        marketSharePct: Number(((mcap / totalMcap) * 100).toFixed(1)),
        volume24hUsd: Math.round(vol),
        avg24hPct: Number(avg24h.toFixed(2)),
        avg7dPct: Number(avg7d.toFixed(2)),
        top7dMover: leader
          ? {
              symbol: (leader.symbol || "").toUpperCase(),
              change7dPct: Number((leader.price_change_percentage_7d_in_currency || 0).toFixed(2)),
            }
          : null,
      };
    })
    .sort((a, b) => b.avg7dPct - a.avg7dPct);

  const topGainers24h = [...nonStables]
    .sort((a, b) => Number(b.price_change_percentage_24h || 0) - Number(a.price_change_percentage_24h || 0))
    .slice(0, 5)
    .map((c) => ({
      symbol: (c.symbol || "").toUpperCase(),
      name: c.name,
      priceUsd: c.current_price,
      change24hPct: Number((c.price_change_percentage_24h || 0).toFixed(2)),
      change7dPct: Number((c.price_change_percentage_7d_in_currency || 0).toFixed(2)),
    }));

  return {
    analyzedTokens: nonStables.length,
    totalNonStableMcapUsd: Math.round(totalMcap),
    sectors,
    topGainers24h,
  };
}

export function generateShareableBrief({ survival, narratives, telemetry, generatedAt }) {
  const bestDex = [...(survival.byDex || [])].sort((a, b) => b.survivalRatePct - a.survivalRatePct)[0];
  const hottestSector = narratives.sectors?.[0];
  const topGainer = narratives.topGainers24h?.[0];

  const xThread = [
    `1/ Solana Onchain Pulse (${generatedAt.slice(0, 10)}) — powered by @coingecko_api & Solana Mainnet RPC:\n• Live TPS: ${telemetry.liveTps ?? "N/A"} | Epoch: ${telemetry.epoch ?? "N/A"}\n• New Pool Survival (> $25k TVL): ${survival.overallSurvivalPct}% across ${survival.sampleSize} recent pools\n• Median New Pool TVL: $${survival.medianTvlUsd.toLocaleString()}`,
    bestDex
      ? `2/ Launchpad & DEX Survival Breakdown:\n${bestDex.dex} leads with a ${bestDex.survivalRatePct}% survival rate (${bestDex.aliveCount}/${bestDex.poolCount} pools > $25k TVL, median $${bestDex.medianTvlUsd.toLocaleString()}). Meanwhile, ${survival.zombieCount} of ${survival.sampleSize} newly launched pools sit under $5k TVL.`
      : `2/ ${survival.zombieCount} of ${survival.sampleSize} new pools sit under $5k TVL.`,
    hottestSector
      ? `3/ Narrative Rotation (7d):\nLeading Solana sector: ${hottestSector.sector} (${hottestSector.avg7dPct >= 0 ? "+" : ""}${hottestSector.avg7dPct}% avg 7d, ${hottestSector.marketSharePct}% ecosystem share).${topGainer ? ` Top 24h mover: $${topGainer.symbol} (${topGainer.change24hPct >= 0 ? "+" : ""}${topGainer.change24hPct}%).` : ""}`
      : `3/ Narrative rotation data compiled via CoinGecko Markets.`,
  ].join("\n\n");

  const markdownReport = `# SolanaPulse Research Brief (${generatedAt.slice(0, 10)})
*Data powered by [CoinGecko API](https://www.coingecko.com/en/api) & Solana Mainnet RPC*

## 1. Network Telemetry
- **Live TPS:** ${telemetry.liveTps ?? "N/A"}
- **Current Epoch:** ${telemetry.epoch ?? "N/A"}

## 2. New Pool Survival Study (n=${survival.sampleSize})
- **Overall Survival Rate (TVL ≥ $25k):** ${survival.overallSurvivalPct}% (${survival.aliveCount} Alive / ${survival.thinCount} Thin / ${survival.zombieCount} Zombie)
- **Median Pool TVL:** $${survival.medianTvlUsd.toLocaleString()}
${bestDex ? `- **Top Surviving DEX:** \`${bestDex.dex}\` (${bestDex.survivalRatePct}% survival)` : ""}

## 3. Narrative Rotation (7d)
${(narratives.sectors || [])
  .map((s) => `- **${s.sector}:** ${s.avg7dPct >= 0 ? "+" : ""}${s.avg7dPct}% (7d) · ${s.marketSharePct}% share`)
  .join("\n")}
`;

  return { xThread, markdownReport };
}

export async function buildAnalyticsReport(env = {}) {
  const [newPools1, trendingPools, marketsRes, telemetry] = await Promise.all([
    fetchOnchain("/networks/solana/new_pools?page=1", env),
    fetchOnchain("/networks/solana/trending_pools?page=1", env).catch(() => ({ data: [] })),
    fetchCgMarkets(env).catch(() => ({ data: [], _source: "unavailable" })),
    getSolanaTelemetry(env),
  ]);

  const newSurvival = analyzePoolSurvival(newPools1.data || []);
  const trendingSurvival = analyzePoolSurvival(trendingPools.data || []);
  const narratives = analyzeNarratives(marketsRes.data || []);
  const generatedAt = new Date().toISOString();
  const brief = generateShareableBrief({
    survival: newSurvival,
    narratives,
    telemetry,
    generatedAt,
  });

  return {
    generatedAt,
    sources: {
      onchain: newPools1._source,
      markets: marketsRes._source,
    },
    telemetry,
    newPoolSurvival: newSurvival,
    trendingPoolStats: trendingSurvival,
    narratives,
    brief,
  };
}
