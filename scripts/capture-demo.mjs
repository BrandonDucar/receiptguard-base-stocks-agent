#!/usr/bin/env node
/**
 * Captures verified desktop (1440x900) + mobile (390x844) screenshots,
 * asserts every positive & negative UI gate in real Chromium,
 * renders an interactive 18s 1280x720 30fps demo MP4 via real DOM state frames +
 * system FFmpeg + local $0 ONNX Pocket-TTS narration, and extracts keyframes for eye-check.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const ARTIFACTS_DIR = path.join(ROOT, 'artifacts');
const FRAMES_DIR = path.join(ARTIFACTS_DIR, 'frames');
const TMP_DIR = path.join(ARTIFACTS_DIR, 'tmp');

fs.mkdirSync(FRAMES_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

// Resolve local Playwright without installing external npm dependencies
const pwCandidates = [
  'D:/DreamNet/repos/dreamnet-mcp-hybrid-20261125/package.json',
  'D:/DreamNet/worktrees/vibestack-wall-review/apps/app/package.json',
  path.join(ROOT, 'package.json'),
];
let chromium = null;
for (const pkgPath of pwCandidates) {
  if (!fs.existsSync(pkgPath)) continue;
  try {
    const req = createRequire(pkgPath);
    ({ chromium } = req('playwright'));
    if (chromium) break;
  } catch {
    // try next
  }
}
if (!chromium) {
  throw new Error('Local Playwright module not found');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const rel = url.pathname === '/' ? '/index.html' : url.pathname;
      const target = path.normalize(path.join(PUBLIC_DIR, rel));
      if (!target.startsWith(PUBLIC_DIR) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(target)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(target).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  const { server, baseUrl } = await startStaticServer();
  console.error('[capture] launching chromium (channel: chrome)...');
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const faults = [];

  try {
    // 1. Desktop (1440x900) + Mobile (390x844) verification & screenshots
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await desktopCtx.route('**/*', (route) => {
      const u = new URL(route.request().url());
      return u.origin === baseUrl ? route.continue() : route.abort();
    });
    const page = await desktopCtx.newPage();
    page.on('pageerror', (err) => faults.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') faults.push(`console.error: ${msg.text()}`);
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#kpi-verdict[data-verdict="APPROVED_PAPER_PLAN"]').waitFor();
    await page.locator('#verifier-pill[data-status="VERIFIED"]').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Desktop 1440x900 overflow');
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'desktop-approved.png'), fullPage: false });

    await page.click('#btn-drill-stale');
    await page.locator('#kpi-verdict[data-verdict="BLOCKED"]').waitFor();
    assert.equal(await page.locator('#btn-apply-fill').isDisabled(), true);
    assert.ok((await page.locator('#gates-list').textContent()).includes('STALE_ORACLE_PRICE'));
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'desktop-blocked-stale.png'), fullPage: false });

    await page.click('#btn-drill-risk');
    await page.locator('#kpi-verdict[data-verdict="BLOCKED"]').waitFor();
    assert.ok((await page.locator('#gates-list').textContent()).includes('MAX_POSITION_EXCEEDED'));

    await page.click('#btn-drill-drawdown');
    await page.locator('#kpi-verdict[data-verdict="BLOCKED"]').waitFor();
    assert.ok((await page.locator('#gates-list').textContent()).includes('DRAWDOWN_STOP_ACTIVE'));

    await page.click('#btn-drill-slippage');
    await page.locator('#kpi-verdict[data-verdict="BLOCKED"]').waitFor();
    assert.ok((await page.locator('#gates-list').textContent()).includes('SLIPPAGE_CAP_EXCEEDED'));

    await page.click('#btn-drill-live');
    await page.locator('#kpi-verdict[data-verdict="BLOCKED"]').waitFor();
    assert.ok((await page.locator('#gates-list').textContent()).includes('LIVE_SIGNING_REFUSED_PAPER_ONLY'));

    await page.click('#btn-drill-clean');
    await page.locator('#kpi-verdict[data-verdict="APPROVED_PAPER_PLAN"]').waitFor();
    await page.click('#btn-drill-tamper');
    await page.locator('#kpi-verdict[data-verdict="TAMPER_DETECTED"]').waitFor();
    await page.locator('#verifier-pill[data-status="TAMPER_DETECTED"]').waitFor();
    assert.equal(await page.locator('#btn-apply-fill').isDisabled(), true);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'desktop-tamper-detected.png'), fullPage: false });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('#btn-reset');
    await page.locator('#kpi-verdict[data-verdict="APPROVED_PAPER_PLAN"]').waitFor();
    await sleep(150);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Mobile 390x844 overflow');
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'mobile-approved.png'), fullPage: true });
    await desktopCtx.close();
    console.error('[capture] 4 desktop/mobile screenshots + 7 DOM gate checks verified!');

    // 2. Capture deterministic real interactive DOM transitions at 1280x720 for 18.0s 30fps MP4
    const videoCtx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    await videoCtx.route('**/*', (route) => {
      const u = new URL(route.request().url());
      return u.origin === baseUrl ? route.continue() : route.abort();
    });
    const vpage = await videoCtx.newPage();
    vpage.on('pageerror', (err) => faults.push(`video pageerror: ${err.message}`));

    await vpage.goto(baseUrl, { waitUntil: 'networkidle' });
    await vpage.locator('#kpi-verdict[data-verdict="APPROVED_PAPER_PLAN"]').waitFor();

    await vpage.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = `
        .demo-callout {
          position: fixed;
          bottom: 16px;
          left: 50%;
          transform: translateX(-50%);
          z-index: 9999;
          background: rgba(6, 11, 20, 0.95);
          border: 1.5px solid #3b82f6;
          color: #eef4ff;
          padding: 9px 18px;
          border-radius: 999px;
          font: 700 14px/1.3 Inter, system-ui, sans-serif;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65);
          white-space: nowrap;
        }
        .demo-callout[data-tone="emerald"] { border-color: #10b981; color: #a7f3d0; }
        .demo-callout[data-tone="crimson"] { border-color: #ef4444; color: #fecaca; }
        .demo-callout[data-tone="amber"] { border-color: #f59e0b; color: #fde68a; }
        .demo-focus-ring {
          outline: 3px solid #60a5fa !important;
          outline-offset: 2px !important;
          box-shadow: 0 0 0 6px rgba(59, 130, 246, 0.28) !important;
        }
      `;
      document.head.appendChild(style);
      const pill = document.createElement('div');
      pill.id = 'demo-callout';
      pill.className = 'demo-callout';
      pill.dataset.tone = 'emerald';
      pill.textContent = 'ReceiptGuard Stock Agent · Paper-Only Base Pre-Trade Verification';
      document.body.appendChild(pill);
    });

    const seqDir = path.join(TMP_DIR, 'seq');
    fs.rmSync(seqDir, { recursive: true, force: true });
    fs.mkdirSync(seqDir, { recursive: true });
    const segments = [];
    let frameIdx = 0;

    const snap = async (durationSec) => {
      frameIdx += 1;
      const p = path.join(seqDir, `s-${String(frameIdx).padStart(3, '0')}.png`);
      await vpage.screenshot({ path: p, fullPage: false });
      segments.push({ path: p, durationSec });
    };

    const setCallout = async (text, tone, focusSel = null) => {
      await vpage.evaluate(({ text, tone, focusSel }) => {
        document.querySelectorAll('.demo-focus-ring').forEach((n) => n.classList.remove('demo-focus-ring'));
        const pill = document.getElementById('demo-callout');
        if (pill) {
          pill.textContent = text;
          pill.dataset.tone = tone;
        }
        if (focusSel) {
          const target = document.querySelector(focusSel);
          if (target) target.classList.add('demo-focus-ring');
        }
      }, { text, tone, focusSel });
    };

    // Beat 1 (0.0s - 3.0s): Balanced Core -> AI & Compute Tilt (real click + live weights/orders shift)
    await setCallout('ReceiptGuard Stock Agent · Paper-Only Pre-Trade Verification on Base', 'emerald', '#paper-mode-badge');
    await snap(1.1);
    await setCallout('1/6 · Clean Paper Rebalance (AI Tilt): 5/5 Gates Passed + SHA-256 Receipt', 'emerald', '#btn-drill-clean');
    await vpage.click('#btn-drill-clean');
    await vpage.locator('#kpi-verdict[data-verdict="APPROVED_PAPER_PLAN"]').waitFor();
    await snap(1.0);
    await vpage.evaluate(() => window.scrollTo(0, 120));
    await snap(0.9);

    // Beat 2 (3.0s - 6.0s): Inject Stale Oracle (+185s) -> Hard-Blocked!
    await vpage.evaluate(() => window.scrollTo(0, 0));
    await setCallout('2/6 · Stale Oracle (+185s) Injected -> Hard-Blocked Fail-Closed', 'crimson', '#btn-drill-stale');
    await vpage.click('#btn-drill-stale');
    await vpage.locator('#kpi-verdict[data-verdict="BLOCKED"]').waitFor();
    await snap(1.5);
    await vpage.evaluate(() => window.scrollTo(0, 220));
    await snap(1.5);

    // Beat 3 (6.0s - 9.0s): Live slider push -> 62% tNVDA concentration breach -> MAX_POSITION_EXCEEDED!
    await vpage.evaluate(() => window.scrollTo(0, 0));
    await vpage.click('#btn-drill-clean');
    await vpage.locator('#kpi-verdict[data-verdict="APPROVED_PAPER_PLAN"]').waitFor();
    for (const w of [42, 52]) {
      await setCallout(`3/6 · Raising tNVDA Target to ${w}% (Policy Cap: 35%)...`, 'amber', 'input[data-sym="tNVDA"]');
      await vpage.evaluate((val) => {
        const inp = document.querySelector('input[data-sym="tNVDA"]');
        inp.value = String(val);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }, w);
      await sleep(80);
      await snap(0.5);
    }
    await setCallout('3/6 · 62% tNVDA Breaches 35% Cap -> BLOCKED (MAX_POSITION_EXCEEDED)', 'crimson', '#btn-drill-risk');
    await vpage.click('#btn-drill-risk');
    await vpage.locator('#kpi-verdict[data-verdict="BLOCKED"]').waitFor();
    await snap(2.0);

    // Beat 4 (9.0s - 11.8s): Attempt Live Signing -> Refused unconditionally!
    await setCallout('4/6 · Live Wallet Signing Attempt -> Hard-Refused (Paper-Only Lock)', 'crimson', '#btn-drill-live');
    await vpage.click('#btn-drill-live');
    await vpage.locator('#kpi-verdict[data-verdict="BLOCKED"]').waitFor();
    await snap(1.4);
    await vpage.evaluate(() => window.scrollTo(0, 210));
    await snap(1.4);

    // Beat 5 (11.8s - 15.2s): Tamper Receipt JSON -> Smooth scroll to Verifier showing TAMPER_DETECTED!
    await vpage.evaluate(() => window.scrollTo(0, 0));
    await vpage.click('#btn-drill-clean');
    await vpage.locator('#kpi-verdict[data-verdict="APPROVED_PAPER_PLAN"]').waitFor();
    await setCallout('5/6 · Alter Receipt Order Notional -> Independent Verifier Catches Tampering', 'amber', '#btn-drill-tamper');
    await vpage.click('#btn-drill-tamper');
    await vpage.locator('#kpi-verdict[data-verdict="TAMPER_DETECTED"]').waitFor();
    await snap(0.9);
    for (const y of [220, 440, 660, 820]) {
      await vpage.evaluate((top) => window.scrollTo(0, top), y);
      await snap(0.25);
    }
    await setCallout('5/6 · TAMPER_DETECTED (PIN_MISMATCH:ordersHash) · Paper Fill Disabled', 'crimson', '#verifier-banner');
    await snap(1.5);

    // Beat 6 (15.2s - 18.2s): Clean verified plan -> Apply Verified Paper Fill -> Ledger proof!
    await vpage.evaluate(() => window.scrollTo(0, 0));
    await vpage.click('#btn-drill-clean');
    await vpage.locator('#kpi-verdict[data-verdict="APPROVED_PAPER_PLAN"]').waitFor();
    await vpage.evaluate(() => window.scrollTo(0, 820));
    await setCallout('6/6 · Clean Receipt VERIFIED -> Apply Simulated Paper Fill', 'emerald', '#btn-apply-fill');
    await snap(1.0);
    await vpage.click('#btn-apply-fill');
    await sleep(150);
    await setCallout('6/6 · Paper Fill Applied & Logged · Open-Source MIT for Base Stocks Maxxing', 'emerald', '#fill-status');
    await snap(1.2);
    await vpage.evaluate(() => window.scrollTo(0, 1180));
    await snap(0.8);

    await videoCtx.close();
    assert.deepEqual(faults, [], `Unexpected browser errors: ${faults.join('; ')}`);
    console.error(`[capture] captured ${segments.length} real interactive DOM state frames!`);

    // Build FFmpeg concat file
    const concatPath = path.join(TMP_DIR, 'concat.txt');
    const concatLines = segments.map((s) => `file '${s.path.replace(/\\/g, '/')}'\nduration ${s.durationSec}`);
    concatLines.push(`file '${segments[segments.length - 1].path.replace(/\\/g, '/')}'`);
    fs.writeFileSync(concatPath, concatLines.join('\n') + '\n');

    // 3. Synthesize $0 local ONNX Pocket-TTS narration directly
    console.error('[capture] synthesizing $0 local ONNX Pocket-TTS narration...');
    const narrationScript =
      'Meet ReceiptGuard Stock Agent for Base tokenized equities. ' +
      'Every paper rebalance passes five deterministic gates and emits a SHA-256 receipt. ' +
      'Stale oracles, oversized positions, and live signing attempts are hard blocked. ' +
      'Tamper with any field and the verifier catches it instantly. ' +
      'Only verified paper plans execute.';
    const speechWav = path.join(TMP_DIR, 'narration.wav');
    let audioSource = null;
    let audioEngine = 'none';

    const onnxRunner = 'D:/DreamNet/repos/tiny-world-code-film/scripts/onnx_speech_runner.py';
    const pythonBin = path.join(process.env.USERPROFILE || 'C:/Users/brand', 'AppData/Local/hermes/hermes-agent/venv/Scripts/python.exe');
    const modelDir = path.join(process.env.USERPROFILE || 'C:/Users/brand', '.buzz/models/pocket-tts');
    if (fs.existsSync(onnxRunner) && fs.existsSync(pythonBin) && fs.existsSync(modelDir)) {
      const ttsRes = spawnSync(
        pythonBin,
        [
          onnxRunner,
          'synthesize',
          '--text', narrationScript,
          '--out', speechWav,
          '--voice', 'eve',
          '--seed', '42',
          '--lead-in', '0.35',
          '--target-duration', '18.0',
          '--model-dir', modelDir,
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 120000 }
      );
      if (ttsRes.status === 0 && fs.existsSync(speechWav)) {
        audioSource = speechWav;
        audioEngine = 'local-onnx-pocket-tts (RUNTIME-VERIFIED)';
        console.error('[capture] ONNX Pocket-TTS narration ready!');
      } else {
        console.error('[capture] ONNX Pocket-TTS fallback:', ttsRes.stderr || ttsRes.stdout);
      }
    }

    // 4. Encode crisp 1280x720 30fps H.264/AAC MP4
    const finalMp4 = path.join(ARTIFACTS_DIR, 'receiptguard-base-stocks-demo.mp4');
    const ffArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concatPath];
    if (audioSource) {
      ffArgs.push(
        '-i', audioSource,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-af', 'aresample=48000,pan=stereo|c0=c0|c1=c0,apad',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-ar', '48000'
      );
    } else {
      ffArgs.push(
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:a', 'aac',
        '-b:a', '96k'
      );
      audioEngine = 'silent-aac-fallback';
    }
    ffArgs.push(
      '-vf', 'scale=1280:720:flags=lanczos,fps=30,format=yuv420p',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '20',
      '-movflags', '+faststart',
      '-t', '18.2',
      finalMp4
    );
    const enc = spawnSync('ffmpeg', ffArgs, { encoding: 'utf8', windowsHide: true });
    if (enc.status !== 0) {
      throw new Error(`FFMPEG_ENCODE_FAILED: ${enc.stderr}`);
    }

    // 5. Extract 6 keyframes + 3x2 contact sheet from final MP4 for visual eye-check
    const timestamps = [1.5, 4.0, 8.0, 10.0, 14.2, 16.8];
    for (let i = 0; i < timestamps.length; i++) {
      const outPng = path.join(FRAMES_DIR, `frame-${i + 1}.png`);
      const ext = spawnSync(
        'ffmpeg',
        ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(timestamps[i]), '-i', finalMp4, '-frames:v', '1', outPng],
        { encoding: 'utf8', windowsHide: true }
      );
      if (ext.status !== 0) throw new Error(`FRAME_EXTRACT_FAILED: ${ext.stderr}`);
    }

    const sheetPath = path.join(ARTIFACTS_DIR, 'demo-contact-sheet.png');
    const sheet = spawnSync(
      'ffmpeg',
      [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', path.join(FRAMES_DIR, 'frame-1.png'),
        '-i', path.join(FRAMES_DIR, 'frame-2.png'),
        '-i', path.join(FRAMES_DIR, 'frame-3.png'),
        '-i', path.join(FRAMES_DIR, 'frame-4.png'),
        '-i', path.join(FRAMES_DIR, 'frame-5.png'),
        '-i', path.join(FRAMES_DIR, 'frame-6.png'),
        '-filter_complex',
        '[0:v]scale=640:360[v0];[1:v]scale=640:360[v1];[2:v]scale=640:360[v2];[3:v]scale=640:360[v3];[4:v]scale=640:360[v4];[5:v]scale=640:360[v5];[v0][v1][v2]hstack=inputs=3[top];[v3][v4][v5]hstack=inputs=3[bot];[top][bot]vstack=inputs=2[out]',
        '-map', '[out]',
        sheetPath,
      ],
      { encoding: 'utf8', windowsHide: true }
    );
    if (sheet.status !== 0) throw new Error(`CONTACT_SHEET_FAILED: ${sheet.stderr}`);

    const probe = spawnSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height,r_frame_rate', '-of', 'json', finalMp4],
      { encoding: 'utf8', windowsHide: true }
    );
    const mediaInfo = probe.status === 0 ? JSON.parse(probe.stdout) : null;

    const manifest = {
      capturedAt: new Date().toISOString(),
      audioEngine,
      browserFaults: faults.length,
      interactiveFramesCaptured: segments.length,
      desktopOverflow: false,
      mobileOverflow: false,
      files: {
        desktopApproved: { path: 'artifacts/desktop-approved.png', sha256: sha256File(path.join(ARTIFACTS_DIR, 'desktop-approved.png')) },
        desktopBlockedStale: { path: 'artifacts/desktop-blocked-stale.png', sha256: sha256File(path.join(ARTIFACTS_DIR, 'desktop-blocked-stale.png')) },
        desktopTamperDetected: { path: 'artifacts/desktop-tamper-detected.png', sha256: sha256File(path.join(ARTIFACTS_DIR, 'desktop-tamper-detected.png')) },
        mobileApproved: { path: 'artifacts/mobile-approved.png', sha256: sha256File(path.join(ARTIFACTS_DIR, 'mobile-approved.png')) },
        demoMp4: { path: 'artifacts/receiptguard-base-stocks-demo.mp4', sizeBytes: fs.statSync(finalMp4).size, sha256: sha256File(finalMp4) },
        contactSheet: { path: 'artifacts/demo-contact-sheet.png', sha256: sha256File(sheetPath) },
      },
      mediaInfo,
    };
    fs.writeFileSync(path.join(ARTIFACTS_DIR, 'capture-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
