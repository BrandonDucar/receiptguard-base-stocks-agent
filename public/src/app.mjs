import {
  BASE_TOKENIZED_EQUITIES,
  DEFAULT_RISK_POLICY,
  STRATEGY_PRESETS,
  applyPaperFill,
  computePortfolioValuation,
  createDefaultOracleSnapshot,
  createDefaultPaperPortfolio,
  evaluateRebalancePlan,
  verifyTradeReceipt,
} from './engine.mjs';

const state = {
  portfolio: createDefaultPaperPortfolio(),
  oracleAgeOffsetSec: 8,
  thinCoinPool: false,
  executionMode: 'PAPER_ONLY',
  strategyName: STRATEGY_PRESETS.balanced_core.label,
  activePreset: 'balanced_core',
  targetWeightsPct: { ...STRATEGY_PRESETS.balanced_core.targetWeightsPct },
  policy: { ...DEFAULT_RISK_POLICY },
  currentReceipt: null,
  currentVerification: null,
  ledger: [],
};

const el = (id) => document.getElementById(id);

function fmtUsd(n) {
  return `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function shortHash(h) {
  if (!h) return '—';
  return h.length > 22 ? `${h.slice(0, 18)}…${h.slice(-6)}` : h;
}

function buildCurrentOracle(nowMs) {
  const oracle = createDefaultOracleSnapshot(nowMs - state.oracleAgeOffsetSec * 1000);
  if (state.thinCoinPool) {
    oracle.quotes.tCOIN.poolLiquidityUsd = 110000;
  }
  return oracle;
}

function renderSliders() {
  const container = el('sliders-list');
  container.innerHTML = '';
  let invested = 0;

  for (const asset of BASE_TOKENIZED_EQUITIES) {
    const val = Number(state.targetWeightsPct[asset.symbol] ?? 0);
    invested += val;
    const overCap = val > state.policy.maxPositionPct;
    const row = document.createElement('div');
    row.className = 'slider-row';
    row.innerHTML = `
      <div>
        <div class="slider-sym">${asset.symbol}</div>
        <div class="slider-sub">${asset.sector}</div>
      </div>
      <input type="range" min="0" max="70" step="1" value="${val}" data-sym="${asset.symbol}" aria-label="${asset.symbol} target weight percent" />
      <div class="slider-pct ${overCap ? 'over-cap' : ''}" id="pct-${asset.symbol}">${val.toFixed(0)}%</div>
    `;
    const input = row.querySelector('input');
    input.addEventListener('input', (e) => {
      const next = Number(e.target.value);
      state.targetWeightsPct[asset.symbol] = next;
      state.activePreset = 'custom';
      state.strategyName = 'Custom Target Allocation';
      updatePresetChips();
      el(`pct-${asset.symbol}`).textContent = `${next.toFixed(0)}%`;
      el(`pct-${asset.symbol}`).classList.toggle('over-cap', next > state.policy.maxPositionPct);
      updateAllocationSummary();
    });
    input.addEventListener('change', () => {
      void runEvaluation('Target weight updated');
    });
    container.appendChild(row);
  }
  updateAllocationSummary();
}

function updateAllocationSummary() {
  const invested = BASE_TOKENIZED_EQUITIES.reduce((s, a) => s + Number(state.targetWeightsPct[a.symbol] ?? 0), 0);
  const cash = 100 - invested;
  el('alloc-invested').textContent = `${invested.toFixed(1)}%`;
  el('alloc-invested').style.color = invested > 100 ? '#f87171' : '#eef4ff';
  el('alloc-cash').textContent = `${cash.toFixed(1)}%`;
}

function updatePresetChips() {
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.classList.toggle('chip-active', btn.dataset.preset === state.activePreset);
  });
}

function syncPolicyInputsFromState() {
  el('pol-max-pos').value = state.policy.maxPositionPct;
  el('pol-max-dd').value = state.policy.maxDrawdownPct;
  el('pol-max-age').value = state.policy.maxOracleAgeSec;
  el('pol-max-slip').value = state.policy.maxSlippageBps;
}

function readPolicyFromInputs() {
  state.policy = {
    ...DEFAULT_RISK_POLICY,
    maxPositionPct: Math.max(1, Number(el('pol-max-pos').value) || DEFAULT_RISK_POLICY.maxPositionPct),
    maxDrawdownPct: Math.max(0.5, Number(el('pol-max-dd').value) || DEFAULT_RISK_POLICY.maxDrawdownPct),
    maxOracleAgeSec: Math.max(5, Number(el('pol-max-age').value) || DEFAULT_RISK_POLICY.maxOracleAgeSec),
    maxSlippageBps: Math.max(5, Number(el('pol-max-slip').value) || DEFAULT_RISK_POLICY.maxSlippageBps),
    allowLiveSigning: false,
  };
}

function renderAll(receipt, verification, eventLabel) {
  const valuation = computePortfolioValuation(receipt.portfolioBefore, receipt.oracleSnapshot);

  // KPI strip
  el('kpi-equity').textContent = fmtUsd(valuation.totalEquityUsd);
  el('kpi-cash').textContent = `USDC Cash: ${fmtUsd(valuation.cashUsd)} (${valuation.cashWeightPct.toFixed(1)}%)`;

  el('kpi-drawdown').textContent = `-${valuation.drawdownPct.toFixed(2)}%`;
  el('kpi-drawdown').style.color = valuation.drawdownPct > receipt.policy.maxDrawdownPct ? '#fca5a5' : '#34d399';
  el('kpi-hwm').textContent = `Stop limit: -${receipt.policy.maxDrawdownPct}% · HWM ${fmtUsd(valuation.highWaterMarkUsd)}`;

  const maxAge = Math.max(
    0,
    ...BASE_TOKENIZED_EQUITIES.map((a) => {
      const obs = Date.parse(receipt.oracleSnapshot.quotes[a.symbol]?.observedAt || '');
      return Number.isFinite(obs) ? Math.max(0, Math.round((receipt.evaluatedAtMs - obs) / 1000)) : 999;
    })
  );
  el('kpi-oracle-age').textContent = `${maxAge}s`;
  el('kpi-oracle-age').style.color = maxAge > receipt.policy.maxOracleAgeSec ? '#fca5a5' : '#34d399';
  el('kpi-oracle-limit').textContent = `Freshness gate: <= ${receipt.policy.maxOracleAgeSec}s`;

  const effectiveVerdict = verification.valid ? receipt.verdict : 'TAMPER_DETECTED';
  const verdictPill = el('kpi-verdict');
  verdictPill.textContent = effectiveVerdict;
  verdictPill.dataset.verdict = effectiveVerdict;
  el('kpi-verdict-card').dataset.state = effectiveVerdict === 'APPROVED_PAPER_PLAN' ? 'approved' : 'blocked';

  const passedCount = receipt.gates.filter((g) => g.pass).length;
  el('kpi-verdict-sub').textContent = !verification.valid
    ? `Tamper detected (${verification.mismatches[0]}) · Execution hard-blocked`
    : receipt.verdict === 'APPROVED_PAPER_PLAN'
      ? `${passedCount}/5 gates passed · SHA-256 receipt verified`
      : `Blocked: ${receipt.blockedReasons.join(', ')}`;

  // Orders table
  const ordersBySym = new Map(receipt.orders.map((o) => [o.symbol, o]));
  el('orders-count-badge').textContent = `${receipt.orders.length} order${receipt.orders.length === 1 ? '' : 's'}`;
  const tbody = el('orders-tbody');
  tbody.innerHTML = '';
  for (const asset of BASE_TOKENIZED_EQUITIES) {
    const pos = valuation.positions[asset.symbol];
    const q = receipt.oracleSnapshot.quotes[asset.symbol];
    const tgt = receipt.targetWeightsPct[asset.symbol];
    const ord = ordersBySym.get(asset.symbol);
    const tr = document.createElement('tr');
    const orderHtml = ord
      ? `<span class="${ord.side === 'BUY' ? 'side-buy' : 'side-sell'}">${ord.side} ${fmtUsd(ord.notionalUsd)}</span><div class="pool-sub">${ord.shares.toFixed(2)} sh</div>`
      : `<span class="side-hold">HOLD</span>`;
    const slipHtml = ord
      ? `<span style="font-family:var(--mono);color:${ord.estSlippageBps > receipt.policy.maxSlippageBps ? '#fca5a5' : '#cbd5e1'}">${ord.estSlippageBps} bps</span>`
      : `<span class="side-hold">0 bps</span>`;
    tr.innerHTML = `
      <td>
        <div class="ticker-cell">${asset.symbol}</div>
        <div class="pool-sub">TVL $${(q.poolLiquidityUsd / 1e6).toFixed(2)}M</div>
      </td>
      <td style="font-family:var(--mono)">${fmtUsd(q.priceUsd)}</td>
      <td style="font-family:var(--mono)">${pos.weightPct.toFixed(1)}% → <strong>${tgt.toFixed(0)}%</strong></td>
      <td>${orderHtml}</td>
      <td>${slipHtml}</td>
    `;
    tbody.appendChild(tr);
  }

  // Gates list
  el('gates-summary-badge').textContent = `${passedCount}/5 PASS`;
  const gatesList = el('gates-list');
  gatesList.innerHTML = '';
  for (const g of receipt.gates) {
    const item = document.createElement('div');
    item.className = 'gate-item';
    item.dataset.pass = String(g.pass);
    item.innerHTML = `
      <div class="gate-top">
        <span class="gate-name">${g.name}</span>
        <span class="gate-badge" data-pass="${g.pass}">${g.pass ? 'PASS' : g.reasonCode || 'BLOCKED'}</span>
      </div>
      <div class="gate-metrics">Measured: ${g.measured} · Limit: ${g.threshold}</div>
      <div class="gate-detail">${g.detail}</div>
    `;
    gatesList.appendChild(item);
  }

  // Verifier panel
  el('verifier-pill').textContent = verification.status;
  el('verifier-pill').dataset.status = verification.status;
  el('verifier-banner').dataset.status = verification.status;
  if (verification.valid) {
    el('verifier-title').textContent = 'Cryptographic & Logic Verification Passed';
    el('verifier-detail').textContent =
      receipt.verdict === 'APPROVED_PAPER_PLAN'
        ? 'All 5 component hashes, top-level receiptHash, and deterministic gate rules match canonical inputs.'
        : 'Blocked receipt integrity verified: refusal proof is tamper-evident and cannot be forged into approval.';
  } else {
    el('verifier-title').textContent = 'TAMPER DETECTED — Independent Verifier Rejected Receipt';
    el('verifier-detail').textContent = `Mismatches: ${verification.mismatches.join(' | ')} (Claimed ${shortHash(verification.claimedReceiptHash)} vs Recomputed ${shortHash(verification.recomputedReceiptHash)})`;
  }

  // Pins grid
  const pinsGrid = el('pins-grid');
  const pinRows = [
    ['Receipt Hash', receipt.receiptHash],
    ['Oracle Snapshot', receipt.pins.oracleSnapshotHash],
    ['Risk Policy', receipt.pins.policyHash],
    ['Proposed Orders', receipt.pins.ordersHash],
  ];
  pinsGrid.innerHTML = pinRows
    .map(
      ([label, hash]) => `
      <div class="pin-box">
        <div class="pin-label">${label}</div>
        <div class="pin-hash" title="${hash}">${shortHash(hash)}</div>
      </div>`
    )
    .join('');

  // Apply button lock
  const canApply = verification.valid && receipt.verdict === 'APPROVED_PAPER_PLAN' && receipt.orders.length > 0;
  el('btn-apply-fill').disabled = !canApply;
  el('receipt-json').textContent = JSON.stringify(receipt, null, 2);

  // Append ledger entry
  if (eventLabel) {
    state.ledger.unshift({
      time: new Date(receipt.evaluatedAtMs).toISOString().slice(11, 19) + 'Z',
      label: eventLabel,
      verdict: effectiveVerdict,
      hash: shortHash(receipt.receiptHash),
    });
    state.ledger = state.ledger.slice(0, 6);
    renderLedger();
  }
}

function renderLedger() {
  const list = el('ledger-list');
  list.innerHTML = state.ledger
    .map(
      (entry) => `
      <li class="ledger-item">
        <div>
          <strong>${entry.label}</strong>
          <div class="pool-sub">${entry.time} · <span class="ledger-hash">${entry.hash}</span></div>
        </div>
        <span class="verdict-pill" data-verdict="${entry.verdict}">${entry.verdict}</span>
      </li>`
    )
    .join('');
}

async function runEvaluation(eventLabel = 'Plan evaluated', { preserveStatus = false } = {}) {
  readPolicyFromInputs();
  const nowMs = Date.now();
  const oracleSnapshot = buildCurrentOracle(nowMs);
  const receipt = await evaluateRebalancePlan({
    portfolio: state.portfolio,
    oracleSnapshot,
    targetWeightsPct: state.targetWeightsPct,
    policy: state.policy,
    executionMode: state.executionMode,
    strategyName: state.strategyName,
    nowMs,
  });
  const verification = await verifyTradeReceipt(receipt);
  state.currentReceipt = receipt;
  state.currentVerification = verification;
  if (!preserveStatus) {
    el('fill-status').textContent = '';
    el('fill-status').classList.remove('error');
  }
  renderAll(receipt, verification, eventLabel);
}

function resetCleanState() {
  state.portfolio = createDefaultPaperPortfolio();
  state.oracleAgeOffsetSec = 8;
  state.thinCoinPool = false;
  state.executionMode = 'PAPER_ONLY';
  state.activePreset = 'balanced_core';
  state.strategyName = STRATEGY_PRESETS.balanced_core.label;
  state.targetWeightsPct = { ...STRATEGY_PRESETS.balanced_core.targetWeightsPct };
  state.policy = { ...DEFAULT_RISK_POLICY };
  syncPolicyInputsFromState();
  updatePresetChips();
  renderSliders();
}

function wireEvents() {
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = STRATEGY_PRESETS[btn.dataset.preset];
      if (!preset) return;
      state.activePreset = preset.id;
      state.strategyName = preset.label;
      state.targetWeightsPct = { ...preset.targetWeightsPct };
      state.executionMode = 'PAPER_ONLY';
      updatePresetChips();
      renderSliders();
      void runEvaluation(`Preset: ${preset.label}`);
    });
  });

  ['pol-max-pos', 'pol-max-dd', 'pol-max-age', 'pol-max-slip'].forEach((id) => {
    el(id).addEventListener('change', () => {
      renderSliders();
      void runEvaluation('Risk policy updated');
    });
  });

  el('btn-evaluate').addEventListener('click', () => void runEvaluation('Manual rebalance evaluation'));

  el('btn-reset').addEventListener('click', () => {
    resetCleanState();
    void runEvaluation('Reset to clean paper baseline');
  });

  el('btn-drill-clean').addEventListener('click', () => {
    resetCleanState();
    state.activePreset = 'ai_momentum';
    state.strategyName = STRATEGY_PRESETS.ai_momentum.label;
    state.targetWeightsPct = { ...STRATEGY_PRESETS.ai_momentum.targetWeightsPct };
    updatePresetChips();
    renderSliders();
    void runEvaluation('Drill: Clean Paper Rebalance (AI Tilt)');
  });

  el('btn-drill-stale').addEventListener('click', () => {
    resetCleanState();
    state.oracleAgeOffsetSec = 185;
    void runEvaluation('Drill: Injected Stale Oracle (+185s)');
  });

  el('btn-drill-risk').addEventListener('click', () => {
    resetCleanState();
    state.activePreset = 'custom';
    state.strategyName = 'Concentrated tNVDA Override';
    state.targetWeightsPct = { tAAPL: 10, tNVDA: 62, tTSLA: 8, tSPY: 10, tCOIN: 5 };
    updatePresetChips();
    renderSliders();
    void runEvaluation('Drill: Max Position Breach (62% tNVDA)');
  });

  el('btn-drill-drawdown').addEventListener('click', () => {
    resetCleanState();
    state.portfolio.highWaterMarkUsd = 117100; // ~14.5% drawdown
    void runEvaluation('Drill: Portfolio Drawdown Stop (-14.5%)');
  });

  el('btn-drill-slippage').addEventListener('click', () => {
    resetCleanState();
    state.thinCoinPool = true;
    state.activePreset = 'custom';
    state.strategyName = 'Thin Liquidity Stress';
    state.targetWeightsPct = { tAAPL: 20, tNVDA: 20, tTSLA: 10, tSPY: 20, tCOIN: 25 };
    updatePresetChips();
    renderSliders();
    void runEvaluation('Drill: Base Pool Slippage Breach');
  });

  el('btn-drill-tamper').addEventListener('click', async () => {
    if (!state.currentReceipt) {
      await runEvaluation('Baseline before tamper');
    }
    const tampered = structuredClone(state.currentReceipt);
    if (tampered.orders.length > 0) {
      tampered.orders[0].notionalUsd = Number((tampered.orders[0].notionalUsd + 25000).toFixed(2));
    } else {
      tampered.verdict = 'APPROVED_PAPER_PLAN';
    }
    const verification = await verifyTradeReceipt(tampered);
    state.currentReceipt = tampered;
    state.currentVerification = verification;
    el('fill-status').textContent = 'Tampered receipt rejected by independent verifier — Paper Fill disabled.';
    el('fill-status').classList.add('error');
    renderAll(tampered, verification, 'Drill: Tampered Receipt JSON Detected');
  });

  el('btn-drill-live').addEventListener('click', () => {
    resetCleanState();
    state.executionMode = 'LIVE_SIGNING';
    void runEvaluation('Drill: Live Signing Attempt Refused');
  });

  el('btn-apply-fill').addEventListener('click', async () => {
    if (!state.currentReceipt) return;
    const res = await applyPaperFill(state.portfolio, state.currentReceipt);
    if (!res.ok) {
      el('fill-status').textContent = `Refused: ${res.reason}`;
      el('fill-status').classList.add('error');
      return;
    }
    state.portfolio = res.portfolioAfter;
    el('fill-status').textContent = `Simulated paper fill applied (${res.ordersFilled} orders, $${res.totalSlippageCostUsd.toFixed(2)} est. paper slippage).`;
    el('fill-status').classList.remove('error');
    await runEvaluation('Paper fill applied & re-verified', { preserveStatus: true });
  });

  el('btn-copy-receipt').addEventListener('click', async () => {
    if (!state.currentReceipt) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(state.currentReceipt, null, 2));
      el('fill-status').textContent = 'Canonical SHA-256 receipt copied to clipboard.';
      el('fill-status').classList.remove('error');
    } catch {
      el('fill-status').textContent = 'Clipboard unavailable in this browser context; use Download JSON.';
      el('fill-status').classList.remove('error');
    }
  });

  el('btn-download-receipt').addEventListener('click', () => {
    if (!state.currentReceipt) return;
    const blob = new Blob([JSON.stringify(state.currentReceipt, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `receiptguard-${state.currentReceipt.verdict.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    el('fill-status').textContent = 'Downloaded canonical SHA-256 receipt JSON.';
    el('fill-status').classList.remove('error');
  });
}

resetCleanState();
wireEvents();
void runEvaluation('Initial clean Base paper evaluation');
