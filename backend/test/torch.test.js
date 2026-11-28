import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { chromium } from 'playwright';

test('verifier torch controls with simulated camera capabilities',
  { skip: process.env.BROWSER_TEST !== '1' }, async t => {
    const app = express();
    let scans = 0;
    app.get('/api/me', (_req, res) => res.json({ role: 'verifier' }));
    app.get('/api/verifier/checkpoints', (_req, res) => res.json(['Main Gate']));
    app.post('/api/verifier/scan', express.json(), (req, res) => {
      assert.equal(req.body.checkpoint, 'Main Gate');
      assert.equal(req.body.token, 'simulated-qr');
      scans++;
      res.json({ outcome: 'invalid', attemptId: 'test-attempt' });
    });
    app.get('/vendor/jsqr.js', (_req, res) => res.sendFile(fileURLToPath(new URL('../../node_modules/jsqr/dist/jsQR.js', import.meta.url))));
    app.use(express.static(fileURLToPath(new URL('../../frontend/', import.meta.url))));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let browser;
    try {
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
      async function camera(options = {}) {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        await page.goto('http://127.0.0.1:' + server.address().port);
        await page.locator('#start-camera:enabled').waitFor();
        await page.evaluate(options => {
          window.fixture = { calls: [], cameraRequests: 0, tracks: [], mode: 'success', on: options.initialOn === true };
          navigator.mediaDevices.getUserMedia = async constraints => {
            window.fixture.cameraRequests++;
            window.fixture.request = constraints;
            window.fixture.on = options.initialOn === true;
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 100;
            const context = canvas.getContext('2d');
            const paint = () => { context.fillStyle = '#fff'; context.fillRect(0, 0, 100, 100); };
            paint();
            const stream = canvas.captureStream(15);
            const track = stream.getVideoTracks()[0];
            window.fixture.track = track;
            window.fixture.tracks.push(track);
            track.getCapabilities = options.missing ? undefined : () => {
              if (options.throws) throw new Error('Capability read failed');
              return { torch: options.capability };
            };
            track.getSettings = () => ({ torch: window.fixture.on });
            track.applyConstraints = async constraints => {
              window.fixture.calls.push(constraints);
              if (window.fixture.mode === 'deferred') await new Promise((resolve, reject) => {
                window.fixture.resolve = resolve;
                window.fixture.reject = reject;
              });
              if (window.fixture.mode === 'failure') throw new Error('Camera rejected torch');
              if (window.fixture.mode !== 'ignored') window.fixture.on = constraints.advanced[0].torch;
            };
            const timer = setInterval(() => { if (track.readyState === 'ended') clearInterval(timer); else paint(); }, 60);
            return stream;
          };
        }, options);
        await page.locator('#start-camera').click();
        await page.getByText('Align the QR code inside the camera view.').waitFor();
        assert.equal(await page.locator('#video').isVisible(), true);
        assert.equal(await page.locator('#stop-camera').isVisible(), true);
        assert.deepEqual(await page.evaluate(() => window.fixture.request), {
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false
        });
        return page;
      }
      async function stopped(page) {
        assert.equal(await page.locator('#torch').isVisible(), false);
        assert.equal(await page.locator('#torch').textContent(), 'Turn on torch');
        assert.equal(await page.locator('#torch').getAttribute('aria-pressed'), 'false');
        assert.equal(await page.evaluate(() => window.fixture.track.readyState), 'ended');
      }
      await t.test('boolean and list support; successful toggles; mobile layout; Stop camera reset', async () => {
        for (const capability of [true, [false, true]]) {
          const page = await camera({ capability });
          try {
            const button = page.locator('#torch');
            assert.equal(await button.isVisible(), true);
            const box = await button.boundingBox();
            assert.ok(box.x >= 0 && box.x + box.width <= 390);
            await button.click();
            await page.getByRole('button', { name: 'Turn off torch', exact: true }).waitFor();
            assert.equal(await button.getAttribute('aria-pressed'), 'true');
            await button.click();
            await page.getByRole('button', { name: 'Turn on torch', exact: true }).waitFor();
            assert.deepEqual(await page.evaluate(() => window.fixture.calls), [
              { advanced: [{ torch: true }] }, { advanced: [{ torch: false }] }
            ]);
            await page.locator('#stop-camera').click();
            await stopped(page);
          } finally { await page.close(); }
        }
      });
      await t.test('unsupported, absent, one-value and unreadable capabilities keep scanning and stopping available', async () => {
        for (const options of [{}, { capability: false }, { capability: [false] }, { capability: [] },
          { capability: [true] }, { missing: true }, { throws: true }]) {
          const page = await camera(options);
          try {
            assert.equal(await page.locator('#torch').isVisible(), false);
            await page.locator('#stop-camera').click();
            await stopped(page);
          } finally { await page.close(); }
        }
      });
      await t.test('failures and silently ignored constraints do not change label or interrupt scanning', async () => {
        for (const mode of ['failure', 'ignored']) {
          const page = await camera({ capability: true });
          try {
            await page.evaluate(mode => { window.fixture.mode = mode; }, mode);
            await page.locator('#torch').click();
            await page.getByText('The camera torch is unavailable.', { exact: true }).waitFor();
            assert.equal(await page.locator('#torch').textContent(), 'Turn on torch');
            assert.equal(await page.locator('#torch').isEnabled(), true);
            // A subsequent decode still reaches the verifier API and stops the track.
            const response = page.waitForResponse(response => response.url().endsWith('/api/verifier/scan'));
            await page.evaluate(() => { window.jsQR = () => ({ data: 'simulated-qr' }); });
            await response;
            await page.getByRole('heading', { name: 'Invalid token' }).waitFor();
            await stopped(page);
          } finally { await page.close(); }
        }
        assert.equal(scans, 2);
      });
      await t.test('pending toggles are serialized and cannot restore stale state after Stop camera', async () => {
        const page = await camera({ capability: true });
        try {
          await page.evaluate(() => { window.fixture.mode = 'deferred'; });
          await page.locator('#torch').click();
          assert.equal(await page.locator('#torch').isDisabled(), true);
          assert.equal(await page.locator('#torch').textContent(), 'Turn on torch');
          await page.evaluate(() => document.querySelector('#torch').onclick());
          assert.equal(await page.evaluate(() => window.fixture.calls.length), 1);
          await page.locator('#stop-camera').click();
          await page.evaluate(async () => { window.fixture.resolve(); await new Promise(resolve => setTimeout(resolve, 0)); });
          await stopped(page);
          await page.locator('#start-camera').click();
          await page.getByText('Align the QR code inside the camera view.').waitFor();
          assert.equal(await page.locator('#torch').textContent(), 'Turn on torch');
        } finally { await page.close(); }
      });
      await t.test('phone preview uses the available width with a non-cropping alignment guide and large controls', async () => {
        const page = await camera({ capability: true });
        try {
          const video = await page.locator('#video').boundingBox();
          assert.equal(Math.round(video.width), 390);
          const guide = await page.locator('.qr-guide > span').boundingBox();
          assert.ok(guide.x >= video.x && guide.x + guide.width <= video.x + video.width);
          assert.equal(await page.locator('#video').evaluate(el => getComputedStyle(el).objectFit), 'contain');
          assert.equal(await page.locator('#checkpoint').inputValue(), 'Main Gate');
          assert.equal(await page.locator('#checkpoint').isVisible(), true);
          assert.ok((await page.locator('#stop-camera').boundingBox()).height >= 48);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
          await page.locator('#stop-camera').click();
          await stopped(page);
          assert.ok((await page.locator('#start-camera').boundingBox()).height >= 48);
        } finally { await page.close(); }
      });
      await t.test('all outcomes, acceptance photo, rejected privacy, and repeated Scan next taps', async () => {
        for (const [outcome, heading] of [['accepted', 'Access granted'], ['expired', 'Expired code'],
          ['invalid', 'Invalid token'], ['already_used', 'Already used'],
          ['inactive', 'Student account inactive'], ['suspended', 'Account suspended']]) {
          const page = await camera({ capability: true });
          let submissions = 0;
          try {
            await page.route('**/api/verifier/scan', route => {
              submissions++;
              return route.fulfill({ json: { outcome, attemptId: 'test-attempt', student: {
                name: 'Ama Test', number: 'USTED-TEST-1', programme: 'Education', status: 'Active', hasPhoto: true
              } } });
            });
            await page.route('**/api/verifier/photo/test-attempt', route => route.fulfill({
              contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGv0AAAAASUVORK5CYII=', 'base64')
            }));
            await page.evaluate(() => { window.jsQR = () => ({ data: 'simulated-qr' }); });
            await page.getByRole('heading', { name: heading, exact: true }).waitFor();
            await page.locator('#scan-next:enabled').waitFor();
            await stopped(page);
            assert.equal(submissions, 1);
            const result = page.locator('#scan-result');
            assert.match(await result.textContent(), /Checkpoint: Main Gate/);
            if (outcome === 'accepted') {
              assert.match(await result.textContent(), /Ama Test.*USTED-TEST-1.*Education/s);
              const photo = result.getByRole('img', { name: 'Student photograph' });
              await photo.waitFor();
              assert.ok((await photo.boundingBox()).width >= 150);
            } else {
              assert.equal(await result.locator('img, .identity').count(), 0);
              assert.ok(!(await result.textContent()).includes('Ama Test'));
            }
            await page.evaluate(() => {
              window.jsQR = () => null;
              document.querySelector('#scan-next').onclick();
              document.querySelector('#scan-next').onclick();
              document.querySelector('#start-camera').onclick();
            });
            await page.getByText('Align the QR code inside the camera view.').waitFor();
            assert.equal(await page.evaluate(() => window.fixture.cameraRequests), 2);
            assert.equal(await page.evaluate(() => window.fixture.tracks.filter(t => t.readyState === 'live').length), 1);
            assert.equal(await result.isVisible(), false);
            assert.equal(await page.locator('#checkpoint').inputValue(), 'Main Gate');
            await page.evaluate(() => { window.jsQR = () => ({ data: 'simulated-qr' }); });
            await page.getByRole('heading', { name: heading, exact: true }).waitFor();
            assert.equal(submissions, 2);
            await stopped(page);
          } finally { await page.close(); }
        }
      });
      await t.test('verification in flight blocks restarts and connection failures allow a safe retry', async () => {
        const page = await camera();
        let release, received;
        const gate = new Promise(resolve => { release = resolve; });
        const started = new Promise(resolve => { received = resolve; });
        let submissions = 0;
        try {
          await page.route('**/api/verifier/scan', async route => {
            submissions++; received(); await gate;
            await route.fulfill({ status: 503, json: { error: 'Service unavailable. Try again.' } });
          });
          await page.evaluate(() => { window.jsQR = () => ({ data: 'simulated-qr' }); });
          await started;
          await page.getByText('Checking credential...', { exact: true }).waitFor();
          await page.evaluate(() => {
            document.querySelector('#start-camera').onclick();
            document.querySelector('#scan-next').onclick();
          });
          assert.equal(await page.evaluate(() => window.fixture.cameraRequests), 1);
          assert.equal(submissions, 1);
          release();
          await page.getByText('Service unavailable. Try again. Ask for a fresh code before scanning again.', { exact: true }).waitFor();
          await page.locator('#scan-next:enabled').waitFor();
          assert.equal(await page.locator('#scan-result').isVisible(), false);
          await page.evaluate(() => { window.jsQR = () => null; });
          await page.locator('#scan-next').click();
          await page.getByText('Align the QR code inside the camera view.').waitFor();
          assert.equal(await page.evaluate(() => window.fixture.cameraRequests), 2);
          await page.locator('#stop-camera').click();
          await stopped(page);
        } finally { release(); await page.close(); }
      });
      await t.test('active torch resets on scan completion, track end and logout', async () => {
        for (const action of ['scan', 'ended', 'logout']) {
          const page = await camera({ capability: true, initialOn: true });
          try {
            assert.equal(await page.locator('#torch').textContent(), 'Turn off torch');
            if (action === 'scan') {
              await page.evaluate(() => { window.jsQR = () => ({ data: 'simulated-qr' }); });
              await page.getByRole('heading', { name: 'Invalid token' }).waitFor();
            } else if (action === 'ended') {
              await page.evaluate(() => window.fixture.track.dispatchEvent(new Event('ended')));
              await page.getByText('Camera disconnected. Start it again to continue.').waitFor();
            } else {
              await page.route('**/api/logout', route => route.fulfill({ status: 204 }));
              await page.locator('#logout').click();
              await page.locator('#login').waitFor({ state: 'visible' });
            }
            await stopped(page);
          } finally { await page.close(); }
        }
      });
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
    }
  });
