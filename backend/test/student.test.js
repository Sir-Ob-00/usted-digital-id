import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { chromium } from 'playwright';

test('student digital ID layout, server-based countdown, refresh and failure states',
  { skip: process.env.BROWSER_TEST !== '1' }, async t => {
    const app = express();
    let serial = 0;
    app.get('/api/me', (_req, res) => res.json({ role: 'student' }));
    app.get('/api/student/card', (_req, res) => res.json({ name: 'Ama Mensah', number: 'USTED-001', programme: 'Education', status: 'Active', hasPhoto: false }));
    app.post('/api/student/credential', async (_req, res) => {
      const image = await QRCode.toDataURL('fixture-' + ++serial, { width: 320, margin: 4 });
      const serverTime = Date.now();
      res.json({ image, serverTime, expiresAt: serverTime + 30_000 });
    });
    app.use(express.static(fileURLToPath(new URL('../../frontend/', import.meta.url))));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    try {
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
      async function newPage(viewport = { width: 390, height: 844 }) {
        const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
        page.setDefaultTimeout(10_000);
        await page.clock.install();
        return page;
      }
      async function synced(page) {
        const remaining = Number(await page.locator('#remaining-seconds').textContent());
        assert.ok(remaining > 0 && remaining <= 30);
        assert.equal(await page.locator('#countdown').textContent(), 'Refreshes in ' + remaining + ' s');
        assert.equal(Number(await page.locator('#expiry-progress').getAttribute('stroke-dashoffset')), 30 - remaining);
        return remaining;
      }
      await t.test('desktop, phone and narrow phone layouts handle long fields and missing photos without horizontal scrolling', async () => {
        for (const viewport of [{ width: 1440, height: 1000 }, { width: 375, height: 844 }, { width: 320, height: 700 }]) {
          const page = await newPage(viewport);
          try {
            await page.goto(origin);
            await page.locator('#qr').waitFor({ state: 'visible' });
            assert.equal(await page.locator('.university-name').textContent(), 'Akenten Appiah-Menka University of Skills Training and Entrepreneurial Development');
            assert.deepEqual(await page.locator('.student-card-info dt').allTextContents(), ['Programme / department', 'Hall', 'Campus', 'Nationality', 'Validity']);
            assert.equal(await page.locator('.digital-id .enrolment-status').count(), 0);
            assert.equal(await page.locator('#student-enrolment strong').textContent(), 'Active');
            const info = await page.locator('.student-card-info').boundingBox();
            const portrait = await page.locator('.student-photo-area').boundingBox();
            assert.ok(info.x + info.width <= portrait.x);
            assert.ok(Math.abs(info.y - portrait.y) < 2);
            const portraitColumn = await page.locator('.student-portrait-column').boundingBox();
            assert.ok(Math.abs(info.height - portraitColumn.height) < 2);
            assert.equal(await page.locator('.digital-id-footer').count(), 0);
            assert.equal(await page.locator('.student-card-info dd').filter({ hasText: /^Not specified$/ }).count(), 4);
            const idNumber = await page.locator('.student-id-number').boundingBox();
            assert.ok(idNumber.y >= portrait.y + portrait.height);
            assert.equal(await page.locator('.student-id-number').textContent(), 'Student ID: USTED-001');
            const card = await page.locator('.digital-id').boundingBox();
            const credential = await page.locator('#credential').boundingBox();
            assert.ok(credential.y >= card.y + card.height);
            assert.equal(await page.locator('.digital-id').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(231, 242, 248)');
            if (process.env.STUDENT_SCREENSHOT_DIR) {
              await mkdir(process.env.STUDENT_SCREENSHOT_DIR, { recursive: true });
              await page.locator('.digital-id').screenshot({ path: join(process.env.STUDENT_SCREENSHOT_DIR, 'card-' + viewport.width + '.png') });
              await page.screenshot({ path: join(process.env.STUDENT_SCREENSHOT_DIR, 'portal-' + viewport.width + '.png'), fullPage: true });
            }
            const longName = 'Ama ' + 'Mensah'.repeat(18);
            await page.route('**/api/student/card', route => route.fulfill({ json: {
              name: longName, number: 'USTED-001', programme: 'Education and entrepreneurial development '.repeat(3), status: 'Active', hasPhoto: false
            } }));
            await page.goto(origin);
            await page.locator('#qr').waitFor({ state: 'visible' });
            await page.getByText('Photo unavailable', { exact: true }).waitFor();
            assert.equal(await page.locator('.student-card-info h2').textContent(), longName);
            assert.equal(await page.locator('.digital-id input, .digital-id button').count(), 0);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
            assert.equal(await page.locator('.qr-white-space').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
            const qr = await page.locator('#qr').boundingBox();
            assert.ok(qr.width >= 250 && qr.x >= 0 && qr.x + qr.width <= viewport.width);
            await page.getByRole('heading', { name: 'Show this code to a verifier.' }).waitFor();
            if (process.env.STUDENT_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.STUDENT_SCREENSHOT_DIR, 'long-fields-' + viewport.width + '.png'), fullPage: true });
            const before = await synced(page);
            await page.clock.fastForward(9100);
            assert.ok(await synced(page) < before);
          } finally { await page.close(); }
        }
      });
      await t.test('expiry hides the QR during loading and failed requests; automatic retry restores a fresh code', async () => {
        const page = await newPage();
        let requests = 0, release, received;
        const gate = new Promise(resolve => { release = resolve; });
        const started = new Promise(resolve => { received = resolve; });
        try {
          await page.route('**/api/student/credential', async route => {
            requests++;
            if (requests === 2) { received(); await gate; return route.fulfill({ status: 503, json: { error: 'Temporary connection failure.' } }); }
            await route.continue();
          });
          await page.goto(origin);
          await page.locator('#qr').waitFor({ state: 'visible' });
          const old = await page.locator('#qr').getAttribute('src');
          await page.clock.fastForward(30_100);
          await started;
          assert.equal(await page.locator('#qr').isVisible(), false);
          assert.equal(await page.locator('#qr').getAttribute('src'), null);
          assert.equal(await page.locator('#expiry-ring').isVisible(), false);
          assert.equal(await page.locator('#credential').getAttribute('aria-busy'), 'true');
          release();
          await page.getByText('Temporary connection failure.', { exact: true }).waitFor();
          await page.locator('#retry-qr').waitFor({ state: 'visible' });
          assert.equal(await page.locator('#qr').getAttribute('src'), null);
          await page.clock.fastForward(5100);
          await page.locator('#qr').waitFor({ state: 'visible' });
          assert.notEqual(await page.locator('#qr').getAttribute('src'), old);
          assert.equal(requests, 3);
          await synced(page);
        } finally { release(); await page.close(); }
      });
      await t.test('inactive enrolment blocks the code and retry does not expose old credentials', async () => {
        const page = await newPage();
        let requests = 0;
        try {
          await page.route('**/api/student/credential', route => {
            requests++;
            return route.fulfill({ status: 403, json: { error: 'Your enrolment status is Suspended.' } });
          });
          await page.goto(origin);
          await page.getByText('Your enrolment status is Suspended.', { exact: true }).waitFor();
          assert.equal(await page.locator('#qr').getAttribute('src'), null);
          assert.equal(await page.locator('#expiry-ring').isVisible(), false);
          await page.clock.fastForward(6000);
          assert.equal(requests, 1);
          await page.locator('#retry-qr').click();
          await page.getByText('Your enrolment status is Suspended.', { exact: true }).waitFor();
          assert.equal(requests, 2);
        } finally { await page.close(); }
      });
      await t.test('expired sessions clear the code and return to login; profile and photo errors have recoverable fallbacks', async () => {
        const page = await newPage();
        let cards = 0;
        try {
          await page.route('**/api/student/card', route => {
            if (++cards === 1) return route.fulfill({ status: 503, json: { error: 'Profile unavailable.' } });
            return route.fulfill({ json: { name: 'Ama Mensah', number: 'USTED-001', programme: 'Education', status: 'Active', hasPhoto: true } });
          });
          await page.route('**/api/student/photo', route => route.fulfill({ status: 404 }));
          await page.goto(origin);
          await page.getByText('Profile unavailable.', { exact: true }).waitFor();
          await page.locator('#retry-qr').click();
          await page.locator('#qr').waitFor({ state: 'visible' });
          await page.getByText('Photo unavailable', { exact: true }).waitFor();
          await page.route('**/api/student/credential', route => route.fulfill({ status: 401, json: { error: 'Sign in to continue.' } }));
          await page.clock.fastForward(30_100);
          await page.locator('#login').waitFor({ state: 'visible' });
          await page.getByText('Your session has ended. Sign in again.', { exact: true }).waitFor();
          assert.equal(await page.locator('#qr').getAttribute('src'), null);
          assert.equal(await page.locator('#student-details').textContent(), '');
        } finally { await page.close(); }
      });
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
    }
  });
