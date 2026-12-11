/**
 * ReceiptGuard Stock Agent — Deterministic Paper-Only Pre-Trade Verification Engine
 * for Base Tokenized Equities (Base Mainnet / Base Sepolia Paper Simulation).
 *
 * HARD SAFETY BOUNDARY:
 * - Paper simulation only. Zero live wallet signing. Zero real funds. Zero broadcast.
 * - Any non-PAPER_ONLY execution mode is hard-refused fail-closed.
 */

import { canonicalJson, sha256Canonical } from './canonical.mjs';

export const RECEIPT_SCHEMA = 'receiptguard.base-stock-plan.v1';
export const NETWORK_METADATA = Object.freeze({
  networkName: 'Base (Paper Simulation — Chain ID 8453 / Sepolia 84532)',
  chainId: 8453,
  executionMode: 'PAPER_ONLY',
  liveSigningSupported: false,
});

export const BASE_TOKENIZED_EQUITIES = Object.freeze([
  {
    symbol: 'tAAPL',
    name: 'Tokenized Apple Inc.',
    sector: 'Consumer Tech',
    basePool: 'tAAPL/USDC · Base Liquidity Pool',
    referencePriceUsd: 234.5,
    poolLiquidityUsd: 18500000,
    oracleProvider: 'Base Equity Feed (Paper Snapshot)',
  },
  {
    symbol: 'tNVDA',
    name: 'Tokenized NVIDIA Corp.',
    sector: 'AI Compute',
    basePool: 'tNVDA/USDC · Base Liquidity Pool',
    referencePriceUsd: 142.8,
    poolLiquidityUsd: 24000000,
    oracleProvider: 'Base Equity Feed (Paper Snapshot)',
  },
  {
    symbol: 'tTSLA',
    name: 'Tokenized Tesla Inc.',
    sector: 'Autonomy & EV',
    basePool: 'tTSLA/USDC · Base Liquidity Pool',
    referencePriceUsd: 358.2,
    poolLiquidityUsd: 14200000,
    oracleProvider: 'Base Equity Feed (Paper Snapshot)',
  },
  {
    symbol: 'tSPY',
    name: 'Tokenized S&P 500 ETF',
    sector: 'Broad Index',
    basePool: 'tSPY/USDC · Base Liquidity Pool',
    referencePriceUsd: 604.1,
    poolLiquidityUsd: 36000000,
    oracleProvider: 'Base Equity Feed (Paper Snapshot)',
  },
  {
    symbol: 'tCOIN',
    name: 'Tokenized Coinbase Global',
    sector: 'Onchain Infrastructure',
    basePool: 'tCOIN/USDC · Base Liquidity Pool',
    referencePriceUsd: 292.4,
    poolLiquidityUsd: 9800000,
    oracleProvider: 'Base Equity Feed (Paper Snapshot)',
  },
]);

export const STRATEGY_PRESETS = Object.freeze({
  balanced_core: {
    id: 'balanced_core',
    label: 'Balanced Base Core',
    description: 'Broad S&P anchor with capped mega-cap tech and Base ecosystem exposure.',
    targetWeightsPct: { tAAPL: 20, tNVDA: 20, tTSLA: 10, tSPY: 30, tCOIN: 10 },
  },
  ai_momentum: {
    id: 'ai_momentum',
    label: 'AI & Compute Tilt',
    description: 'Overweights tNVDA and tAAPL within the 35% single-asset policy cap.',
    targetWeightsPct: { tAAPL: 24, tNVDA: 32, tTSLA: 12, tSPY: 18, tCOIN: 8 },
  },
  defensive_shield: {
    id: 'defensive_shield',
    label: 'Defensive Index Shield',
    description: 'Raises USDC cash buffer and anchors in tSPY for lower volatility.',
    targetWeightsPct: { tAAPL: 15, tNVDA: 10, tTSLA: 5, tSPY: 34, tCOIN: 6 },
  },
});

export const DEFAULT_RISK_POLICY = Object.freeze({
  policyVersion: 'risk-policy.v1',
  maxPositionPct: 35,
  maxDrawdownPct: 10,
  maxOracleAgeSec: 60,
  maxSlippageBps: 50,
  minOrderUsd: 50,
  allowLiveSigning: false,
});

export function createDefaultOracleSnapshot(nowMs = Date.now()) {
  const observedAt = new Date(nowMs).toISOString();
  const quotes = {};
  for (const asset of BASE_TOKENIZED_EQUITIES) {
    quotes[asset.symbol] = {
      symbol: asset.symbol,
      priceUsd: asset.referencePriceUsd,
      poolLiquidityUsd: asset.poolLiquidityUsd,
      basePool: asset.basePool,
      provider: asset.oracleProvider,
      observedAt,
    };
  }
  return {
    snapshotId: `base-paper-oracle-${Math.floor(nowMs / 1000)}`,
    network: 'base-paper-sim',
    observedAt,
    quotes,
  };
}

export function createDefaultPaperPortfolio() {
  return {
    accountId: 'paper-vault-base-01',
    mode: 'PAPER_ONLY',
    cashUsd: 16500,
    highWaterMarkUsd: 102000,
    holdings: {
      tAAPL: 85,   // ~$19,932.50
      tNVDA: 130,  // ~$18,564.00
      tTSLA: 35,   // ~$12,537.00
      tSPY: 36,    // ~$21,747.60
      tCOIN: 37,   // ~$10,818.80
    },
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

export function computePortfolioValuation(portfolio, oracleSnapshot) {
  let equitiesUsd = 0;
  const positions = {};
  for (const asset of BASE_TOKENIZED_EQUITIES) {
    const sym = asset.symbol;
    const shares = Number(portfolio?.holdings?.[sym] ?? 0);
    const quote = oracleSnapshot?.quotes?.[sym];
    const priceUsd = quote && Number.isFinite(quote.priceUsd) && quote.priceUsd > 0 ? quote.priceUsd : 0;
    const marketValueUsd = round2(shares * priceUsd);
    equitiesUsd += marketValueUsd;
    positions[sym] = { shares: round6(shares), priceUsd, marketValueUsd };
  }
  const cashUsd = round2(Number(portfolio?.cashUsd ?? 0));
  const totalEquityUsd = round2(cashUsd + equitiesUsd);
  const hwm = Math.max(totalEquityUsd, Number(portfolio?.highWaterMarkUsd ?? totalEquityUsd));
  const drawdownPct = hwm > 0 ? round2(Math.max(0, ((hwm - totalEquityUsd) / hwm) * 100)) : 0;

  for (const sym of Object.keys(positions)) {
    positions[sym].weightPct = totalEquityUsd > 0 ? round2((positions[sym].marketValueUsd / totalEquityUsd) * 100) : 0;
  }

  return {
    cashUsd,
    equitiesUsd: round2(equitiesUsd),
    totalEquityUsd,
    highWaterMarkUsd: round2(hwm),
    drawdownPct,
    cashWeightPct: totalEquityUsd > 0 ? round2((cashUsd / totalEquityUsd) * 100) : 0,
    positions,
  };
}

export function estimateSlippageBps(orderNotionalUsd, poolLiquidityUsd) {
  if (!Number.isFinite(orderNotionalUsd) || orderNotionalUsd <= 0) return 0;
  if (!Number.isFinite(poolLiquidityUsd) || poolLiquidityUsd <= 0) return 10000;
  // Deterministic AMM impact model: 1.25x constant-product ratio in basis points, floor 1 bps for non-zero trades
  const raw = (Math.abs(orderNotionalUsd) / poolLiquidityUsd) * 10000 * 1.25;
  return Math.max(1, Math.round(raw));
}

function evaluateGatesInternal({
  portfolio,
  oracleSnapshot,
  targetWeightsPct,
  policy,
  executionMode,
  nowMs,
}) {
  const blockedReasons = [];
  const gates = [];

  // Gate 1: Paper-Mode Signing Lock (always fail-closed on any live signing attempt)
  const isPaperOnly = executionMode === 'PAPER_ONLY' && policy.allowLiveSigning === false && portfolio.mode === 'PAPER_ONLY';
  gates.push({
    id: 'paper_signing_lock',
    name: 'Paper-Only Signing Lock',
    pass: isPaperOnly,
    measured: executionMode,
    threshold: 'PAPER_ONLY (live signing disabled)',
    reasonCode: isPaperOnly ? null : 'LIVE_SIGNING_REFUSED_PAPER_ONLY',
    detail: isPaperOnly
      ? 'Execution locked to local paper simulation. Zero wallet signing or onchain broadcast.'
      : `Refused executionMode="${executionMode}". Live signing and real funds are hard-disabled in paper mode.`,
  });
  if (!isPaperOnly) blockedReasons.push('LIVE_SIGNING_REFUSED_PAPER_ONLY');

  // Gate 2: Oracle Freshness & Price Validity
  let maxObservedAgeSec = 0;
  let staleTickers = [];
  let invalidTickers = [];
  for (const asset of BASE_TOKENIZED_EQUITIES) {
    const sym = asset.symbol;
    const q = oracleSnapshot?.quotes?.[sym];
    const obsMs = q?.observedAt ? Date.parse(q.observedAt) : NaN;
    const priceValid = q && typeof q.priceUsd === 'number' && Number.isFinite(q.priceUsd) && q.priceUsd > 0;
    const liqValid = q && typeof q.poolLiquidityUsd === 'number' && Number.isFinite(q.poolLiquidityUsd) && q.poolLiquidityUsd > 0;
    if (!priceValid || !liqValid || !Number.isFinite(obsMs)) {
      invalidTickers.push(sym);
      continue;
    }
    const ageSec = Math.max(0, Math.round((nowMs - obsMs) / 1000));
    if (ageSec > maxObservedAgeSec) maxObservedAgeSec = ageSec;
    if (ageSec > policy.maxOracleAgeSec) {
      staleTickers.push(`${sym} (${ageSec}s)`);
    }
  }
  const oraclePass = invalidTickers.length === 0 && staleTickers.length === 0;
  const oracleReason = invalidTickers.length > 0 ? 'INVALID_ORACLE_QUOTE' : staleTickers.length > 0 ? 'STALE_ORACLE_PRICE' : null;
  gates.push({
    id: 'oracle_freshness',
    name: 'Oracle Freshness & Validity',
    pass: oraclePass,
    measured: invalidTickers.length > 0 ? `Invalid: ${invalidTickers.join(', ')}` : `${maxObservedAgeSec}s max age`,
    threshold: `<= ${policy.maxOracleAgeSec}s`,
    reasonCode: oracleReason,
    detail: oraclePass
      ? `All 5 Base tokenized equity quotes valid and fresh (max age ${maxObservedAgeSec}s <= ${policy.maxOracleAgeSec}s).`
      : invalidTickers.length > 0
        ? `Missing or non-positive oracle quotes for: ${invalidTickers.join(', ')}.`
        : `Blocked stale oracle quotes exceeding ${policy.maxOracleAgeSec}s limit: ${staleTickers.join(', ')}.`,
  });
  if (!oraclePass) blockedReasons.push(oracleReason);

  // Compute valuation + target validation + proposed orders
  const valuation = computePortfolioValuation(portfolio, oracleSnapshot);

  let targetSum = 0;
  let maxTargetPct = 0;
  let maxTargetSym = null;
  let invalidWeights = false;
  for (const asset of BASE_TOKENIZED_EQUITIES) {
    const sym = asset.symbol;
    const w = Number(targetWeightsPct?.[sym] ?? 0);
    if (!Number.isFinite(w) || w < 0 || w > 100) {
      invalidWeights = true;
    } else {
      targetSum += w;
      if (w > maxTargetPct) {
        maxTargetPct = w;
        maxTargetSym = sym;
      }
    }
  }
  targetSum = round2(targetSum);
  if (targetSum > 100.001) invalidWeights = true;

  // Gate 3: Drawdown Circuit Breaker
  const drawdownPass = valuation.drawdownPct <= policy.maxDrawdownPct;
  gates.push({
    id: 'drawdown_stop',
    name: 'Portfolio Drawdown Stop',
    pass: drawdownPass,
    measured: `-${valuation.drawdownPct.toFixed(2)}%`,
    threshold: `<= -${policy.maxDrawdownPct.toFixed(2)}%`,
    reasonCode: drawdownPass ? null : 'DRAWDOWN_STOP_ACTIVE',
    detail: drawdownPass
      ? `Portfolio drawdown -${valuation.drawdownPct.toFixed(2)}% from $${valuation.highWaterMarkUsd.toLocaleString()} HWM is within -${policy.maxDrawdownPct}% limit.`
      : `Drawdown circuit breaker triggered: -${valuation.drawdownPct.toFixed(2)}% exceeds -${policy.maxDrawdownPct}% policy stop.`,
  });
  if (!drawdownPass) blockedReasons.push('DRAWDOWN_STOP_ACTIVE');

  // Gate 4: Max Single-Position Concentration Cap
  const positionPass = !invalidWeights && maxTargetPct <= policy.maxPositionPct;
  const positionReason = invalidWeights ? 'INVALID_TARGET_WEIGHTS' : !positionPass ? 'MAX_POSITION_EXCEEDED' : null;
  gates.push({
    id: 'max_position_cap',
    name: 'Max Single-Position Cap',
    pass: positionPass,
    measured: invalidWeights ? `Invalid sum (${targetSum}%)` : `${maxTargetSym} ${maxTargetPct.toFixed(1)}%`,
    threshold: `<= ${policy.maxPositionPct.toFixed(1)}% per stock (sum <= 100%)`,
    reasonCode: positionReason,
    detail: positionPass
      ? `Largest target weight is ${maxTargetSym} at ${maxTargetPct.toFixed(1)}% (total invested ${targetSum.toFixed(1)}%, cash ${(100 - targetSum).toFixed(1)}%).`
      : invalidWeights
        ? `Target weights are invalid or sum to ${targetSum.toFixed(1)}% (> 100%).`
        : `${maxTargetSym} target weight ${maxTargetPct.toFixed(1)}% exceeds ${policy.maxPositionPct.toFixed(1)}% concentration cap.`,
  });
  if (!positionPass) blockedReasons.push(positionReason);

  // Build proposed orders (deterministic order by symbol list)
  const orders = [];
  let maxOrderSlippageBps = 0;
  let slippageBreaches = [];

  for (const asset of BASE_TOKENIZED_EQUITIES) {
    const sym = asset.symbol;
    const q = oracleSnapshot?.quotes?.[sym];
    const priceUsd = q && Number.isFinite(q.priceUsd) && q.priceUsd > 0 ? q.priceUsd : 0;
    const poolLiquidityUsd = q && Number.isFinite(q.poolLiquidityUsd) && q.poolLiquidityUsd > 0 ? q.poolLiquidityUsd : 0;
    const currentVal = valuation.positions[sym]?.marketValueUsd ?? 0;
    const targetPct = Number(targetWeightsPct?.[sym] ?? 0);
    const targetVal = round2((valuation.totalEquityUsd * targetPct) / 100);
    const deltaUsd = round2(targetVal - currentVal);

    if (Math.abs(deltaUsd) >= policy.minOrderUsd && priceUsd > 0) {
      const side = deltaUsd > 0 ? 'BUY' : 'SELL';
      const notionalUsd = round2(Math.abs(deltaUsd));
      const shares = round6(notionalUsd / priceUsd);
      const estSlippageBps = estimateSlippageBps(notionalUsd, poolLiquidityUsd);
      if (estSlippageBps > maxOrderSlippageBps) maxOrderSlippageBps = estSlippageBps;
      if (estSlippageBps > policy.maxSlippageBps) {
        slippageBreaches.push(`${sym} (${estSlippageBps} bps)`);
      }
      orders.push({
        symbol: sym,
        basePool: q.basePool || asset.basePool,
        side,
        notionalUsd,
        shares,
        oraclePriceUsd: priceUsd,
        estSlippageBps,
        estSlippageCostUsd: round2((notionalUsd * estSlippageBps) / 10000),
      });
    }
  }

  // Gate 5: Pool Slippage Cap
  const slippagePass = slippageBreaches.length === 0;
  gates.push({
    id: 'slippage_cap',
    name: 'Base Pool Slippage Cap',
    pass: slippagePass,
    measured: `${maxOrderSlippageBps} bps max`,
    threshold: `<= ${policy.maxSlippageBps} bps`,
    reasonCode: slippagePass ? null : 'SLIPPAGE_CAP_EXCEEDED',
    detail: slippagePass
      ? `Max estimated Base DEX impact is ${maxOrderSlippageBps} bps across ${orders.length} order(s) (limit ${policy.maxSlippageBps} bps).`
      : `Estimated pool slippage breaches ${policy.maxSlippageBps} bps cap: ${slippageBreaches.join(', ')}.`,
  });
  if (!slippagePass) blockedReasons.push('SLIPPAGE_CAP_EXCEEDED');

  return {
    valuation,
    gates,
    blockedReasons,
    orders,
    verdict: blockedReasons.length === 0 ? 'APPROVED_PAPER_PLAN' : 'BLOCKED',
  };
}

export async function evaluateRebalancePlan({
  portfolio = createDefaultPaperPortfolio(),
  oracleSnapshot = createDefaultOracleSnapshot(),
  targetWeightsPct = STRATEGY_PRESETS.balanced_core.targetWeightsPct,
  policy = DEFAULT_RISK_POLICY,
  executionMode = 'PAPER_ONLY',
  strategyName = 'Balanced Base Core',
  nowMs = Date.now(),
} = {}) {
  const mergedPolicy = { ...DEFAULT_RISK_POLICY, ...policy };
  const evaluated = evaluateGatesInternal({
    portfolio,
    oracleSnapshot,
    targetWeightsPct,
    policy: mergedPolicy,
    executionMode,
    nowMs,
  });

  const normalizedTargets = {};
  for (const asset of BASE_TOKENIZED_EQUITIES) {
    normalizedTargets[asset.symbol] = round2(Number(targetWeightsPct?.[asset.symbol] ?? 0));
  }

  const pins = {
    oracleSnapshotHash: await sha256Canonical(oracleSnapshot),
    policyHash: await sha256Canonical(mergedPolicy),
    portfolioBeforeHash: await sha256Canonical(portfolio),
    ordersHash: await sha256Canonical(evaluated.orders),
    gatesHash: await sha256Canonical(evaluated.gates),
  };

  const receiptBody = {
    schema: RECEIPT_SCHEMA,
    network: NETWORK_METADATA.networkName,
    chainId: NETWORK_METADATA.chainId,
    paperMode: true,
    executionMode,
    liveSigningAllowed: false,
    evaluatedAt: new Date(nowMs).toISOString(),
    evaluatedAtMs: nowMs,
    strategyName,
    verdict: evaluated.verdict,
    blockedReasons: evaluated.blockedReasons,
    valuationSummary: {
      totalEquityUsd: evaluated.valuation.totalEquityUsd,
      cashUsd: evaluated.valuation.cashUsd,
      highWaterMarkUsd: evaluated.valuation.highWaterMarkUsd,
      drawdownPct: evaluated.valuation.drawdownPct,
    },
    targetWeightsPct: normalizedTargets,
    policy: mergedPolicy,
    oracleSnapshot,
    portfolioBefore: portfolio,
    orders: evaluated.orders,
    gates: evaluated.gates,
    pins,
    paperOnlyDisclaimer:
      'PAPER SIMULATION RECEIPT ONLY. No wallet connected, no transaction signed, no real funds moved. Verifies deterministic pre-trade risk and oracle staleness rules.',
  };

  const receiptHash = await sha256Canonical(receiptBody);
  return {
    ...receiptBody,
    receiptHash,
  };
}

export async function verifyTradeReceipt(receipt) {
  const mismatches = [];
  if (!receipt || typeof receipt !== 'object') {
    return {
      valid: false,
      status: 'TAMPER_DETECTED',
      mismatches: ['RECEIPT_NOT_OBJECT'],
      claimedReceiptHash: null,
      recomputedReceiptHash: null,
    };
  }

  if (receipt.schema !== RECEIPT_SCHEMA) {
    mismatches.push(`SCHEMA_MISMATCH: expected ${RECEIPT_SCHEMA}, got ${receipt.schema}`);
  }
  if (receipt.paperMode !== true || receipt.liveSigningAllowed !== false) {
    mismatches.push('PAPER_MODE_SAFETY_FLAG_TAMPERED');
  }

  // Recompute component pins
  const expectedPins = {
    oracleSnapshotHash: await sha256Canonical(receipt.oracleSnapshot),
    policyHash: await sha256Canonical(receipt.policy),
    portfolioBeforeHash: await sha256Canonical(receipt.portfolioBefore),
    ordersHash: await sha256Canonical(receipt.orders),
    gatesHash: await sha256Canonical(receipt.gates),
  };

  for (const [key, expected] of Object.entries(expectedPins)) {
    if (receipt.pins?.[key] !== expected) {
      mismatches.push(`PIN_MISMATCH:${key}`);
    }
  }

  // Recompute top-level receiptHash
  const { receiptHash: claimedReceiptHash, ...bodyWithoutHash } = receipt;
  const recomputedReceiptHash = await sha256Canonical(bodyWithoutHash);
  if (claimedReceiptHash !== recomputedReceiptHash) {
    mismatches.push('RECEIPT_HASH_MISMATCH');
  }

  // Check verdict consistency against gates
  const allGatesPassed = Array.isArray(receipt.gates) && receipt.gates.length === 5 && receipt.gates.every((g) => g.pass === true);
  const expectedVerdict = allGatesPassed ? 'APPROVED_PAPER_PLAN' : 'BLOCKED';
  if (receipt.verdict !== expectedVerdict) {
    mismatches.push(`VERDICT_INCONSISTENT: claimed ${receipt.verdict}, gates require ${expectedVerdict}`);
  }

  // Independent deterministic re-evaluation of the embedded inputs (catches re-hashed forged verdicts!)
  try {
    const reEval = evaluateGatesInternal({
      portfolio: receipt.portfolioBefore,
      oracleSnapshot: receipt.oracleSnapshot,
      targetWeightsPct: receipt.targetWeightsPct,
      policy: receipt.policy,
      executionMode: receipt.executionMode,
      nowMs: receipt.evaluatedAtMs,
    });
    if (reEval.verdict !== receipt.verdict) {
      mismatches.push(`REEVAL_VERDICT_TAMPERED: inputs require ${reEval.verdict}, receipt claims ${receipt.verdict}`);
    }
    if (canonicalJson(reEval.orders) !== canonicalJson(receipt.orders)) {
      mismatches.push('REEVAL_ORDERS_MISMATCH');
    }
    if (canonicalJson(reEval.gates) !== canonicalJson(receipt.gates)) {
      mismatches.push('REEVAL_GATES_MISMATCH');
    }
  } catch (err) {
    mismatches.push(`REEVAL_ERROR: ${err.message}`);
  }

  return {
    valid: mismatches.length === 0,
    status: mismatches.length === 0 ? 'VERIFIED' : 'TAMPER_DETECTED',
    mismatches,
    claimedReceiptHash: claimedReceiptHash || null,
    recomputedReceiptHash,
  };
}

export async function applyPaperFill(portfolio, receipt) {
  const verification = await verifyTradeReceipt(receipt);
  if (!verification.valid) {
    return {
      ok: false,
      reason: 'CANNOT_APPLY_TAMPERED_RECEIPT',
      verification,
    };
  }
  if (receipt.verdict !== 'APPROVED_PAPER_PLAN') {
    return {
      ok: false,
      reason: 'CANNOT_APPLY_BLOCKED_PLAN',
      blockedReasons: receipt.blockedReasons,
      verification,
    };
  }
  if (receipt.executionMode !== 'PAPER_ONLY' || receipt.liveSigningAllowed !== false) {
    return {
      ok: false,
      reason: 'LIVE_SIGNING_REFUSED_PAPER_ONLY',
      verification,
    };
  }

  const nextHoldings = { ...portfolio.holdings };
  let nextCash = Number(portfolio.cashUsd);
  let totalSlippageCostUsd = 0;

  for (const order of receipt.orders) {
    const prevShares = Number(nextHoldings[order.symbol] ?? 0);
    if (order.side === 'BUY') {
      nextHoldings[order.symbol] = round6(prevShares + order.shares);
      nextCash -= order.notionalUsd + order.estSlippageCostUsd;
    } else {
      nextHoldings[order.symbol] = round6(Math.max(0, prevShares - order.shares));
      nextCash += order.notionalUsd - order.estSlippageCostUsd;
    }
    totalSlippageCostUsd += order.estSlippageCostUsd;
  }

  const nextPortfolio = {
    ...portfolio,
    cashUsd: round2(Math.max(0, nextCash)),
    holdings: nextHoldings,
  };
  const nextVal = computePortfolioValuation(nextPortfolio, receipt.oracleSnapshot);
  nextPortfolio.highWaterMarkUsd = round2(Math.max(portfolio.highWaterMarkUsd, nextVal.totalEquityUsd));

  return {
    ok: true,
    mode: 'PAPER_FILL_SIMULATED',
    receiptHash: receipt.receiptHash,
    ordersFilled: receipt.orders.length,
    totalSlippageCostUsd: round2(totalSlippageCostUsd),
    portfolioAfter: nextPortfolio,
    valuationAfter: nextVal,
  };
}
