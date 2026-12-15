# Architecture

ReceiptGuard is a deterministic, paper-only pre-trade verification desk for
tokenized equities on Base. It never signs, never holds keys, and never moves
real funds; every verdict is reproducible from the inputs embedded in its
receipt.

```mermaid
flowchart LR
  A[Proposed rebalance plan] --> B[Five fail-closed gates]
  B -->|any gate fails| C[Hard block + receipt]
  B -->|all gates pass| D[Approved paper plan + receipt]
  C --> E[Independent verifier]
  D --> E
  E -->|recompute hashes + re-run gates| F[Valid / TAMPER_DETECTED]
```

## Components

- `public/` — the interactive desk and the deterministic Web Crypto engine.
  The same engine code runs in the browser and under Node tests.
- `scripts/server.mjs` — zero-dependency local server for the desk.
- `test/engine.test.mjs`, `test/server.test.mjs` — positive and negative
  verification tests, run with `npm test` (Node 20+, no npm packages).

## The five gates

1. Paper-only signing lock — live signing is refused unconditionally.
2. Oracle freshness/validity — stale or non-positive quotes block the plan.
3. Drawdown circuit breaker — breach of the stop halts rebalances.
4. Max single-position cap — concentration and total-weight limits.
5. Pool slippage cap — order size checked against liquidity depth.

## Receipts

Every evaluation, approved or blocked, is serialized as key-sorted canonical
JSON and pinned with SHA-256 component digests (oracle snapshot, policy,
portfolio-before, orders, gates) plus a top-level receipt hash
(`receiptguard.base-stock-plan.v1`). The verifier recomputes every pin and
deterministically re-evaluates all five gates from the embedded inputs, so
editing a trade size or forging an approval verdict is detected even if the
JSON is re-hashed.

## Boundaries

Paper simulation and verification only. No wallet connection, no private
keys, no live transactions, no financial advice. See the README safety
disclosure.
