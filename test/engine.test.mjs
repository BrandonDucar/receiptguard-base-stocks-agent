import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, sha256Canonical } from '../public/src/canonical.mjs';
import {
  DEFAULT_RISK_POLICY,
  STRATEGY_PRESETS,
  applyPaperFill,
  createDefaultOracleSnapshot,
  createDefaultPaperPortfolio,
  evaluateRebalancePlan,
  verifyTradeReceipt,
} from '../public/src/engine.mjs';

const FIXED_NOW_MS = Date.parse('2026-12-11T16:00:00.000Z');

test('canonicalJson is key-order independent and deterministic', async () => {
  const a = { z: 1, a: { c: 3, b: 2 }, arr: [{ y: 9, x: 8 }] };
  const b = { arr: [{ x: 8, y: 9 }], a: { b: 2, c: 3 }, z: 1 };
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.equal(await sha256Canonical(a), await sha256Canonical(b));
});

test('POSITIVE: valid paper rebalance emits APPROVED_PAPER_PLAN with verifiable SHA-256 receipt', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 12_000); // 12s old (fresh)
  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: STRATEGY_PRESETS.balanced_core.targetWeightsPct,
    policy: DEFAULT_RISK_POLICY,
    executionMode: 'PAPER_ONLY',
    strategyName: 'Balanced Base Core',
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(receipt.verdict, 'APPROVED_PAPER_PLAN');
  assert.deepEqual(receipt.blockedReasons, []);
  assert.equal(receipt.paperMode, true);
  assert.equal(receipt.liveSigningAllowed, false);
  assert.match(receipt.receiptHash, /^sha256:[0-9a-f]{64}$/);
  assert.ok(receipt.orders.length > 0, 'expected rebalance orders');
  assert.equal(receipt.gates.every((g) => g.pass), true);

  const verification = await verifyTradeReceipt(receipt);
  assert.equal(verification.valid, true);
  assert.equal(verification.status, 'VERIFIED');
  assert.deepEqual(verification.mismatches, []);
});

test('POSITIVE: applying verified APPROVED_PAPER_PLAN updates paper portfolio cleanly', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 5_000);
  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: STRATEGY_PRESETS.ai_momentum.targetWeightsPct,
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(receipt.verdict, 'APPROVED_PAPER_PLAN');
  const filled = await applyPaperFill(portfolio, receipt);
  assert.equal(filled.ok, true);
  assert.equal(filled.mode, 'PAPER_FILL_SIMULATED');
  assert.equal(filled.ordersFilled, receipt.orders.length);
  // Equity after fill should match equity before minus simulated slippage (within $5 rounding)
  const diff = Math.abs(receipt.valuationSummary.totalEquityUsd - filled.totalSlippageCostUsd - filled.valuationAfter.totalEquityUsd);
  assert.ok(diff < 5, `expected equity conservation within $5, got diff=${diff}`);
});

test('NEGATIVE: stale oracle price (> maxOracleAgeSec) is hard-blocked fail-closed', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 185_000); // 185s old > 60s limit
  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: STRATEGY_PRESETS.balanced_core.targetWeightsPct,
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(receipt.verdict, 'BLOCKED');
  assert.ok(receipt.blockedReasons.includes('STALE_ORACLE_PRICE'));
  const verification = await verifyTradeReceipt(receipt);
  assert.equal(verification.valid, true, 'blocked receipt itself must remain cryptographically verifiable');

  const fillAttempt = await applyPaperFill(portfolio, receipt);
  assert.equal(fillAttempt.ok, false);
  assert.equal(fillAttempt.reason, 'CANNOT_APPLY_BLOCKED_PLAN');
});

test('NEGATIVE: missing or zero oracle price is blocked with INVALID_ORACLE_QUOTE', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 5_000);
  oracle.quotes.tNVDA.priceUsd = 0;

  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: STRATEGY_PRESETS.balanced_core.targetWeightsPct,
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(receipt.verdict, 'BLOCKED');
  assert.ok(receipt.blockedReasons.includes('INVALID_ORACLE_QUOTE'));
});

test('NEGATIVE: exceeding max single-position % cap is hard-blocked', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 10_000);
  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: { tAAPL: 10, tNVDA: 62, tTSLA: 8, tSPY: 10, tCOIN: 5 },
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(receipt.verdict, 'BLOCKED');
  assert.ok(receipt.blockedReasons.includes('MAX_POSITION_EXCEEDED'));
});

test('NEGATIVE: target weights summing above 100% are blocked with INVALID_TARGET_WEIGHTS', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 10_000);
  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: { tAAPL: 30, tNVDA: 30, tTSLA: 20, tSPY: 20, tCOIN: 15 },
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(receipt.verdict, 'BLOCKED');
  assert.ok(receipt.blockedReasons.includes('INVALID_TARGET_WEIGHTS'));
});

test('NEGATIVE: portfolio drawdown exceeding stop limit triggers DRAWDOWN_STOP_ACTIVE', async () => {
  const portfolio = createDefaultPaperPortfolio();
  portfolio.highWaterMarkUsd = 117000; // ~14.5% drawdown from $100k current equity
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 8_000);

  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: STRATEGY_PRESETS.balanced_core.targetWeightsPct,
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(receipt.verdict, 'BLOCKED');
  assert.ok(receipt.blockedReasons.includes('DRAWDOWN_STOP_ACTIVE'));
});

test('NEGATIVE: pool slippage exceeding cap triggers SLIPPAGE_CAP_EXCEEDED', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 8_000);
  // Thin tCOIN pool liquidity to force >50 bps slippage on rebalance
  oracle.quotes.tCOIN.poolLiquidityUsd = 120000;

  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: { tAAPL: 20, tNVDA: 20, tTSLA: 10, tSPY: 20, tCOIN: 25 },
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(receipt.verdict, 'BLOCKED');
  assert.ok(receipt.blockedReasons.includes('SLIPPAGE_CAP_EXCEEDED'));
});

test('NEGATIVE: live signing mode is unconditionally refused in paper mode', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 5_000);

  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: STRATEGY_PRESETS.balanced_core.targetWeightsPct,
    executionMode: 'LIVE_SIGNING',
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(receipt.verdict, 'BLOCKED');
  assert.ok(receipt.blockedReasons.includes('LIVE_SIGNING_REFUSED_PAPER_ONLY'));
  assert.equal(receipt.liveSigningAllowed, false);
});

test('NEGATIVE: tampering with order notional in emitted receipt fails verification and blocks paper fill', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 5_000);
  const receipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: STRATEGY_PRESETS.balanced_core.targetWeightsPct,
    nowMs: FIXED_NOW_MS,
  });

  const tampered = structuredClone(receipt);
  tampered.orders[0].notionalUsd += 5000;

  const verification = await verifyTradeReceipt(tampered);
  assert.equal(verification.valid, false);
  assert.equal(verification.status, 'TAMPER_DETECTED');
  assert.ok(verification.mismatches.includes('PIN_MISMATCH:ordersHash'));
  assert.ok(verification.mismatches.includes('RECEIPT_HASH_MISMATCH'));

  const fillAttempt = await applyPaperFill(portfolio, tampered);
  assert.equal(fillAttempt.ok, false);
  assert.equal(fillAttempt.reason, 'CANNOT_APPLY_TAMPERED_RECEIPT');
});

test('NEGATIVE: forging APPROVED_PAPER_PLAN on a blocked receipt fails verification even if re-hashed', async () => {
  const portfolio = createDefaultPaperPortfolio();
  const oracle = createDefaultOracleSnapshot(FIXED_NOW_MS - 200_000); // stale!
  const blockedReceipt = await evaluateRebalancePlan({
    portfolio,
    oracleSnapshot: oracle,
    targetWeightsPct: STRATEGY_PRESETS.balanced_core.targetWeightsPct,
    nowMs: FIXED_NOW_MS,
  });
  assert.equal(blockedReceipt.verdict, 'BLOCKED');

  // Attacker flips verdict AND re-hashes the whole receipt
  const forged = structuredClone(blockedReceipt);
  forged.verdict = 'APPROVED_PAPER_PLAN';
  forged.blockedReasons = [];
  forged.gates = forged.gates.map((g) => ({ ...g, pass: true, reasonCode: null }));
  forged.pins.gatesHash = await sha256Canonical(forged.gates);
  const { receiptHash: _old, ...forgedBody } = forged;
  forged.receiptHash = await sha256Canonical(forgedBody);

  const verification = await verifyTradeReceipt(forged);
  assert.equal(verification.valid, false);
  assert.equal(verification.status, 'TAMPER_DETECTED');
  assert.ok(
    verification.mismatches.some((m) => m.startsWith('REEVAL_VERDICT_TAMPERED')),
    `expected REEVAL_VERDICT_TAMPERED, got ${JSON.stringify(verification.mismatches)}`
  );
});
