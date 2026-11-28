import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { demoPassword } from '../../src/db/seed.js';

// Real HTTP/UI flow, reusable against the temporary test DB or a local demo server.
export async function verifierProfileFlow(browser, origin, screenshotDirectory) {
  const contexts = [];
  const errors = [];
  async function signIn(role) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    contexts.push(context);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    await page.getByLabel('Username').fill(role + '.demo');
    await page.getByLabel('Password').fill(demoPassword);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    return page;
  }
  try {
    const admin = await signIn('admin');
    const student = await signIn('student');
    const verifier = await signIn('verifier');
    let studentOnlyPhotoRequests = 0;
    const photoResponses = [];
    verifier.on('request', req => { if (new URL(req.url()).pathname === '/api/student/photo') studentOnlyPhotoRequests++; });
    verifier.on('response', res => { if (new URL(res.url()).pathname.startsWith('/api/verifier/photo/')) photoResponses.push(res.status()); });
    await verifier.locator('#start-camera:enabled').waitFor();
    const initial = await student.context().request.get(origin + '/api/student/card');
    const profile = await initial.json();
    assert.equal(profile.number, 'DEMO-USTED-001');
    async function scanImage(source, restart = false) {
      await verifier.evaluate(source => {
        navigator.mediaDevices.getUserMedia = async () => {
          const image = new Image(); image.src = source; await image.decode();
          const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
          const ctx = canvas.getContext('2d');
          const paint = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 480); ctx.drawImage(image, 160, 80); };
          paint();
          const stream = canvas.captureStream(15);
          const timer = setInterval(() => { if (stream.getVideoTracks()[0].readyState === 'ended') clearInterval(timer); else paint(); }, 60);
          return stream;
        };
      }, source);
      const response = verifier.waitForResponse(res => res.url().endsWith('/api/verifier/scan'));
      await verifier.locator(restart ? '#scan-next' : '#start-camera').click();
      const data = await (await response).json();
      await verifier.locator('#scan-next:enabled').waitFor();
      return data;
    }
    async function freshSource() {
      await student.reload();
      await student.locator('#qr').waitFor({ state: 'visible' });
      return student.locator('#qr').getAttribute('src');
    }
    // The initial scan must reflect precisely what is stored, including legacy nulls.
    const first = await scanImage(await freshSource());
    assert.equal(first.outcome, 'accepted');
    assert.equal(first.student.id, profile.id);
    for (const key of ['hall', 'campus', 'nationality', 'validityStartYear', 'validityEndYear']) assert.equal(first.student[key], profile[key]);
    if (!profile.hall && !profile.campus && !profile.nationality && !profile.validityStartYear && !profile.validityEndYear) {
      assert.deepEqual(await verifier.locator('.verification-profile-fields dd').allTextContents(), Array(4).fill('Not specified'));
    }
    async function edit(fields) {
      await admin.locator('[data-tab=students]').click();
      await admin.getByLabel('Search by name, number or programme').fill('DEMO-USTED-001');
      const search = admin.waitForResponse(res => res.url().includes('/api/admin/students?q='));
      await admin.getByRole('button', { name: 'Search', exact: true }).click();
      await search;
      await admin.getByRole('row').filter({ hasText: 'DEMO-USTED-001' }).getByRole('button', { name: 'Edit', exact: true }).click();
      const form = admin.locator('form').filter({ has: admin.getByRole('heading', { name: 'Edit student', exact: true }) });
      await form.getByLabel('Hall', { exact: true }).selectOption(fields.hall);
      for (const [label, key] of [['Campus', 'campus'], ['Nationality', 'nationality'], ['Start year', 'validityStartYear'], ['End year', 'validityEndYear']]) {
        await form.getByLabel(label, { exact: true }).fill(fields[key]);
      }
      const response = admin.waitForResponse(res => res.url().endsWith('/api/admin/students/' + profile.id) && res.request().method() === 'PATCH');
      await form.getByRole('button', { name: 'Save student', exact: true }).click();
      assert.equal((await response).status(), 204);
    }
    let accepted;
    let lastSource;
    for (const fields of [
      { hall: 'Opoku Ware', campus: 'Kumasi', nationality: 'Ghanaian', validityStartYear: '2024', validityEndYear: '2027' },
      { hall: 'Atwima', campus: 'Kumasi', nationality: 'Ghanaian', validityStartYear: '2025', validityEndYear: '2028' }
    ]) {
      await edit(fields);
      const current = await (await student.context().request.get(origin + '/api/student/card')).json();
      assert.equal(current.id, profile.id);
      for (const [key, value] of Object.entries(fields)) assert.equal(current[key], value);
      lastSource = await freshSource();
      accepted = await scanImage(lastSource, true);
      assert.equal(accepted.outcome, 'accepted');
      assert.equal(accepted.student.id, profile.id);
      for (const [key, value] of Object.entries(fields)) assert.equal(accepted.student[key], value);
      assert.deepEqual(await verifier.locator('.verification-profile-fields dd').allTextContents(),
        [fields.hall, fields.campus, fields.nationality, fields.validityStartYear + '\u2013' + fields.validityEndYear]);
      const photo = verifier.locator('#scan-result img');
      await verifier.waitForFunction(() => { const photo = document.querySelector('#scan-result img'); return photo?.complete && photo.naturalWidth > 0; });
      assert.equal(new URL(await photo.getAttribute('src'), origin).pathname, '/api/verifier/photo/' + accepted.attemptId);
      assert.equal((await verifier.context().request.get(origin + '/api/student/photo')).status(), 403);
      assert.equal((await student.context().request.get(origin + '/api/verifier/photo/' + accepted.attemptId)).status(), 403);
    }
    if (screenshotDirectory) {
      await mkdir(screenshotDirectory, { recursive: true });
      await verifier.screenshot({ path: join(screenshotDirectory, 'accepted-demo-profile.png'), fullPage: true });
    }
    const rejected = await scanImage(lastSource, true);
    assert.equal(rejected.outcome, 'already_used');
    assert.equal(rejected.student, undefined);
    assert.equal(await verifier.locator('#scan-result .identity').count(), 0);
    assert.equal(await verifier.locator('#scan-result img').count(), 0);
    assert.equal(studentOnlyPhotoRequests, 0);
    assert.ok(photoResponses.length >= 3 && photoResponses.every(status => status === 200));
    assert.deepEqual(errors, []);
    return { studentId: profile.id, number: profile.number, initialHall: profile.hall, finalHall: accepted.student.hall,
      finalValidity: accepted.student.validityStartYear + '-' + accepted.student.validityEndYear,
      separateSessions: true, studentOnlyPhotoRequests, replayOutcome: rejected.outcome };
  } finally { await Promise.all(contexts.map(context => context.close())); }
}
