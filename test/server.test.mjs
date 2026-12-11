import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_SCRIPT = path.join(ROOT, 'scripts', 'server.mjs');

function startServer(port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER_SCRIPT], {
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Server start timeout'));
    }, 5000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('listening on')) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

test('HTTP server serves UI assets cleanly and rejects path traversal with 404', async () => {
  const port = 43100 + Math.floor(Math.random() * 500);
  const child = await startServer(port);
  try {
    // Bypass any shell http_proxy for loopback
    const prevHttp = process.env.http_proxy;
    const prevHttps = process.env.https_proxy;
    delete process.env.http_proxy;
    delete process.env.https_proxy;

    try {
      const home = await fetch(`http://127.0.0.1:${port}/`);
      assert.equal(home.status, 200);
      const html = await home.text();
      assert.ok(html.includes('ReceiptGuard Stock Agent'));
      assert.ok(html.includes('PAPER MODE ONLY'));

      const eng = await fetch(`http://127.0.0.1:${port}/src/engine.mjs`);
      assert.equal(eng.status, 200);
      assert.ok((eng.headers.get('content-type') || '').includes('javascript'));

      const traversal = await fetch(`http://127.0.0.1:${port}/../package.json`);
      assert.equal(traversal.status, 404);
    } finally {
      if (prevHttp !== undefined) process.env.http_proxy = prevHttp;
      if (prevHttps !== undefined) process.env.https_proxy = prevHttps;
    }
  } finally {
    child.kill();
  }
});
