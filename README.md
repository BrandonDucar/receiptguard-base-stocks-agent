# ReceiptGuard Stock Agent (Base Tokenized Equities)

**Track:** Base Stocks Maxxing — *Agentic Stock Finance*  
**Mode:** Paper Simulation Only (Zero wallet signing, zero real funds, zero paid APIs)  
**License:** MIT

## Problem

AI portfolio agents interacting with tokenized equities on Base (`tAAPL`, `tNVDA`, `tTSLA`, `tSPY`, `tCOIN`) can easily propose dangerous orders when an oracle feed goes stale, liquidity thins out, a single position exceeds concentration limits, or a portfolio breaches its drawdown stop. Worse, plain text agent explanations are not cryptographically bound to the exact prices and risk policy checked before execution.

## What ReceiptGuard Does

ReceiptGuard Stock Agent is a **deterministic, fail-closed pre-trade verification desk and paper portfolio copilot** for tokenized equities on Base:

1. **Five Fail-Closed Pre-Trade Gates** (every single gate must pass or the entire rebalance plan is hard-blocked):
   - **Paper-Only Signing Lock** — Unconditionally refuses any `LIVE_SIGNING` or real-fund execution attempt (`LIVE_SIGNING_REFUSED_PAPER_ONLY`).
   - **Oracle Freshness & Validity Gate** — Blocks stale oracle quotes exceeding the configured max age (default `60s`) or any non-positive/missing quote (`STALE_ORACLE_PRICE` / `INVALID_ORACLE_QUOTE`).
   - **Portfolio Drawdown Circuit Breaker** — Halts rebalances when portfolio drawdown from high-water mark exceeds the stop limit (default `-10%`, `DRAWDOWN_STOP_ACTIVE`).
   - **Max Single-Position Cap** — Enforces per-stock concentration limits (default `35%`) and `<= 100%` total weight (`MAX_POSITION_EXCEEDED` / `INVALID_TARGET_WEIGHTS`).
   - **Base Pool Slippage Cap** — Sizes proposed rebalance orders against Base pool liquidity depth and blocks orders exceeding the basis-point cap (default `50 bps`, `SLIPPAGE_CAP_EXCEEDED`).
2. **Tamper-Evident SHA-256 Canonical Receipts** (`receiptguard.base-stock-plan.v1`):
   - Every evaluation — approved or blocked — is serialized with key-sorted `canonicalJson` and pinned via Web Crypto SHA-256 across five component digests (`oracleSnapshotHash`, `policyHash`, `portfolioBeforeHash`, `ordersHash`, `gatesHash`) plus a top-level `receiptHash`.
3. **Independent Pure Verifier (`verifyTradeReceipt`)**:
   - Recomputes all SHA-256 pins **and** deterministically re-evaluates all 5 risk gates from the embedded inputs. Even if someone edits a trade size or forges `verdict: "APPROVED_PAPER_PLAN"` and re-hashes the JSON, the verifier detects it (`TAMPER_DETECTED`) and disables paper execution.
4. **Interactive Adversarial Proof Desk**:
   - One-click drill buttons let judges immediately trigger a clean paper rebalance, stale oracle injection (`+185s`), max-risk breach (`62% tNVDA`), drawdown stop (`-14.5%`), thin-pool slippage breach, receipt JSON tampering, and a refused live signing attempt.

## Run Locally (Zero Dependencies)

Requires **Node.js 20+** (tested on Node 26). No external npm packages or API keys required.

```bash
# 1. Run all automated positive + negative verification tests
npm test

# 2. Launch the local interactive desk (http://127.0.0.1:4179)
npm start
```

## Deploy to Cloudflare Pages

The entire frontend and deterministic Web Crypto engine live cleanly inside `public/`:

```bash
npx --yes wrangler pages deploy public --project-name receiptguard-base-stocks
```

## Safety Disclosure

This repository is an open-source **paper-only simulation and verification tool**. It does not connect a wallet, does not hold private keys, does not sign live transactions, does not move real funds, and does not constitute financial advice.
