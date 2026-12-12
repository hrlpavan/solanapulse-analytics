import assert from "node:assert/strict";
import {
  analyzePoolSurvival,
  analyzeNarratives,
  generateShareableBrief,
} from "../src/core/analytics.mjs";

const mockPools = [
  { attributes: { address: "A", name: "TOKENA / SOL", reserve_in_usd: "50000", volume_usd: { h24: "100000" } }, relationships: { dex: { data: { id: "raydium" } } } },
  { attributes: { address: "B", name: "TOKENB / SOL", reserve_in_usd: "10000", volume_usd: { h24: "5000" } }, relationships: { dex: { data: { id: "pump-fun" } } } },
  { attributes: { address: "C", name: "TOKENC / SOL", reserve_in_usd: "1500", volume_usd: { h24: "200" } }, relationships: { dex: { data: { id: "pump-fun" } } } },
];

const survival = analyzePoolSurvival(mockPools);
assert.equal(survival.sampleSize, 3);
assert.equal(survival.aliveCount, 1);
assert.equal(survival.thinCount, 1);
assert.equal(survival.zombieCount, 1);
assert.equal(survival.overallSurvivalPct, 33.3);
assert.equal(survival.medianTvlUsd, 10000);

const mockCoins = [
  { symbol: "usdc", name: "USD Coin", market_cap: 1e10, total_volume: 1e9, price_change_percentage_24h: 0, price_change_percentage_7d_in_currency: 0 },
  { symbol: "jup", name: "Jupiter", market_cap: 1e9, total_volume: 2e8, price_change_percentage_24h: 5, price_change_percentage_7d_in_currency: 12 },
  { symbol: "wif", name: "dogwifhat", market_cap: 2e9, total_volume: 3e8, price_change_percentage_24h: -2, price_change_percentage_7d_in_currency: -6 },
];

const narratives = analyzeNarratives(mockCoins);
assert.equal(narratives.analyzedTokens, 2, "Stablecoins must be excluded");
assert.equal(narratives.sectors[0].sector, "DeFi & DEX", "Highest 7d sector should sort first");

const brief = generateShareableBrief({
  survival,
  narratives,
  telemetry: { liveTps: 3500, epoch: 700 },
  generatedAt: "2026-12-13T00:00:00.000Z",
});
assert.ok(brief.xThread.includes("33.3%"));
assert.ok(brief.markdownReport.includes("DeFi & DEX"));

console.log("All SolanaPulse Analytics tests passed.");
