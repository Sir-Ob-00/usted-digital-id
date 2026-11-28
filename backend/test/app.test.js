import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { chromium } from 'playwright';
import sharp from 'sharp';
import jsQR from 'jsqr';
import { application } from '../src/app.js';
import { connect } from '../src/db/connection.js';
import { indexes } from '../src/db/indexes.js';
import { credentials, ttl } from '../src/services/core.js';
import { demoPassword, seedDemo } from '../src/db/seed.js';
import { verifierProfileFlow } from './helpers/verifier-profile-flow.js';

let repl, client, db, server, origin, studentId, signer, nowOverride;
const clock = () => nowOverride ?? Date.now();
const cookies = {};
const checkpoint = 'Main Gate';

async function request(path, { role, body, method = body === undefined ? 'GET' : 'POST', raw } = {}) {
  const headers = { Origin: origin };
  if (role && cookies[role]) headers.Cookie = cookies[role];
  if (body !== undefined || raw !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(origin + '/api' + path, {
    method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body))
  });
  const data = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.arrayBuffer();
  return { status: response.status, data, response };
}
const scan = (token, extra = {}) => request('/verifier/scan', { role: 'verifier', body: { token, checkpoint, ...extra } });
const token = async () => (await signer.issue(studentId)).token;
const decodeImage = async source => {
  const buffer = Buffer.from(source.split(',')[1], 'base64');
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height).data;
};

before(async () => {
  const uri = process.env.TEST_MONGO_URI || (repl = await MongoMemoryReplSet.create({
    binary: { version: process.env.MONGOMS_VERSION || '7.0.24' },
    replSet: { count: 1, args: [...(process.platform === 'win32' ? [] : ['--nounixsocket']), '--setParameter', 'diagnosticDataCollectionEnabled=false'] }
  })).getUri();
  ({ db, client } = await connect(uri, 'usted_test_' + process.pid + '_' + Date.now()));
  await indexes(db);
  studentId = await seedDemo(db);
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  signer = credentials(keys.privateKey, keys.publicKey, clock);
  const socket = (await import('node:net')).createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  origin = 'http://127.0.0.1:' + port;
  server = application({ db, client, ...keys, origin, clock, checkpoints: [checkpoint] }).listen(port, '127.0.0.1');
  await once(server, 'listening');
  for (const role of ['student', 'verifier', 'admin']) {
    const login = await request('/login', { body: { username: role + '.demo', password: demoPassword } });
    assert.equal(login.status, 200);
    assert.equal(login.data.role, role);
    cookies[role] = login.response.headers.get('set-cookie').split(';')[0];
  }
});
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) await db.dropDatabase();
  if (client) await client.close();
  if (repl) await repl.stop();
});

test('admin summary uses full database counts, UTC boundaries, latest identities and role protection', async () => {
  assert.equal((await request('/admin/summary')).status, 401);
  assert.equal((await request('/admin/summary', { role: 'student' })).status, 403);
  assert.equal((await request('/admin/summary', { role: 'verifier' })).status, 403);
  const students = db.collection('students');
  const logs = db.collection('verification_logs');
  const date = new Date(clock()).toISOString().slice(0, 10);
  const start = new Date(date + 'T00:00:00Z');
  const end = new Date(start.getTime() + 86_400_000);
  let studentIds = [], logIds = [];
  try {
    await students.updateOne({ _id: studentId }, { $set: { status: 'Suspended' } });
    const empty = await request('/admin/summary', { role: 'admin' });
    assert.equal(empty.status, 200);
    assert.equal(empty.data.totalStudents, 1);
    assert.equal(empty.data.activeStudents, 0);
    assert.equal(empty.data.verificationAttemptsToday, 0);
    assert.equal(empty.data.acceptedScansToday, 0);
    assert.deepEqual(empty.data.latestAttempts, []);
    const inserted = await students.insertMany(Array.from({ length: 35 }, (_, i) => ({
      number: 'SUMMARY-' + i, name: 'Summary student', programme: 'Testing', status: i % 2 ? 'Active' : 'Graduated'
    })));
    studentIds = Object.values(inserted.insertedIds);
    const entries = [
      { at: new Date(start.getTime() - 1), outcome: 'accepted' },
      ...Array.from({ length: 31 }, (_, i) => ({ at: new Date(start.getTime() + i), outcome: i % 2 ? 'invalid' : 'accepted', studentId })),
      { at: new Date(end.getTime() - 1), outcome: 'expired' },
      { at: end, outcome: 'accepted' }
    ].map(value => ({ checkpoint: 'Summary checkpoint', verifier: 'verifier.demo', ...value }));
    logIds = Object.values((await logs.insertMany(entries)).insertedIds);
    const result = (await request('/admin/summary', { role: 'admin' })).data;
    const today = { at: { $gte: start, $lt: end } };
    assert.equal(result.totalStudents, await students.countDocuments({}));
    assert.equal(result.totalStudents, 36);
    assert.equal(result.activeStudents, await students.countDocuments({ status: 'Active' }));
    assert.equal(result.activeStudents, 17);
    assert.equal(result.verificationAttemptsToday, await logs.countDocuments(today));
    assert.equal(result.verificationAttemptsToday, 32);
    assert.equal(result.acceptedScansToday, 16);
    assert.deepEqual(result.day, { date, timezone: 'UTC', from: start.toISOString(), to: end.toISOString() });
    const filtered = (await request('/admin/logs?from=' + date + '&to=' + date, { role: 'admin' })).data;
    assert.equal(Object.values(filtered.totals).reduce((sum, count) => sum + count, 0), result.verificationAttemptsToday);
    assert.equal(filtered.totals.accepted, result.acceptedScansToday);
    const latest = await logs.find({}).sort({ at: -1, _id: -1 }).limit(6).toArray();
    assert.deepEqual(result.latestAttempts.map(item => item._id), latest.map(item => String(item._id)));
    assert.equal(result.latestAttempts[0].number, undefined);
    assert.equal(result.latestAttempts[2].number, 'DEMO-USTED-001');
  } finally {
    await students.deleteMany({ _id: { $in: studentIds } });
    await logs.deleteMany({ _id: { $in: logIds } });
    await students.updateOne({ _id: studentId }, { $set: { status: 'Active' } });
  }
});

test('connected path: student QR image → verification → administrator audit', async () => {
  for (const [path, type] of [
    ['/', 'text/html'], ['/styles/style.css', 'text/css'],
    ...['main', 'api', 'auth', 'student', 'verifier', 'admin', 'ui'].map(name => ['/js/' + name + '.js', 'javascript']),
    ['/vendor/jsqr.js', 'javascript'], ['/student-import.csv', 'text/csv']
  ]) {
    const asset = await fetch(origin + path);
    assert.equal(asset.status, 200, path);
    assert.ok(asset.headers.get('content-type').includes(type), path);
    assert.ok((await asset.text()).length > 0, path);
  }
  const profile = await request('/student/card', { role: 'student' });
  assert.equal(profile.data.number, 'DEMO-USTED-001');
  assert.equal((await request('/student/photo', { role: 'student' })).response.headers.get('content-type'), 'image/jpeg');
  const issued = await request('/student/credential', { role: 'student', method: 'POST' });
  assert.equal(issued.status, 200);
  const credential = await decodeImage(issued.data.image);
  const result = await scan(credential);
  assert.equal(result.data.outcome, 'accepted');
  assert.equal(result.data.student.name, 'Ama Mensah');
  assert.equal((await request('/verifier/photo/' + result.data.attemptId, { role: 'verifier' })).status, 200);
  assert.equal((await request('/verifier/photo/' + result.data.attemptId, { role: 'student' })).status, 403);
  const audit = await request('/admin/logs?outcome=accepted&checkpoint=Main%20Gate&verifier=verifier.demo&number=DEMO-USTED-001', { role: 'admin' });
  assert.equal(audit.data.items[0]._id, result.data.attemptId);
  assert.equal(audit.data.totals.accepted, 1);
  const record = await db.collection('verification_logs').findOne();
  assert.equal(record.verifier, 'verifier.demo');
  assert.equal(record.checkpoint, checkpoint);
  assert.ok(!JSON.stringify(record).includes(credential));
  assert.equal((await request('/admin/logs/' + result.data.attemptId, { role: 'admin', method: 'DELETE' })).status, 404);
});

test('roles, ownership, photo scope and same-origin mutations', async () => {
  assert.equal((await request('/student/card')).status, 401);
  assert.equal((await request('/student/card', { role: 'verifier' })).status, 403);
  assert.equal((await request('/admin/students', { role: 'student' })).status, 403);
  assert.equal((await request('/admin/logs', { role: 'verifier' })).status, 403);
  assert.equal((await request('/verifier/checkpoints', { role: 'student' })).status, 403);
  assert.equal((await request('/verifier/scan', { role: 'student', body: {} })).status, 403);
  assert.equal((await request('/student/photo/' + studentId, { role: 'student' })).status, 404);
  assert.equal((await request('/student/card', { role: 'student', body: {}, method: 'PATCH' })).status, 404);
  assert.equal((await fetch(origin + '/api/student/credential', { method: 'POST', headers: { Cookie: cookies.student, Origin: 'https://other.example' } })).status, 403);
});

test('exact 30-second boundary and future issuance', async () => {
  const start = Date.now();
  nowOverride = start;
  try {
    const lastMillisecond = await token();
    const atExpiry = await token();
    nowOverride = start - 1;
    assert.equal((await scan(lastMillisecond)).data.outcome, 'invalid');
    nowOverride = start + ttl - 1;
    assert.equal((await scan(lastMillisecond)).data.outcome, 'accepted');
    nowOverride = start + ttl;
    assert.equal((await scan(atExpiry)).data.outcome, 'expired');
    assert.equal((await scan(lastMillisecond)).data.outcome, 'expired');
  } finally {
    nowOverride = undefined;
  }
});

test('invalid and malformed submissions are audited without raw token or identity', async () => {
  const signed = (await token()).split('.');
  signed[2] = (signed[2][0] === 'A' ? 'B' : 'A') + signed[2].slice(1);
  assert.equal((await scan(signed.join('.'))).data.outcome, 'invalid');
  const malformed = await request('/verifier/scan', { role: 'verifier', method: 'POST', raw: '{' });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.data.outcome, 'invalid');
  const invalid = await db.collection('verification_logs').find({ outcome: 'invalid' }).toArray();
  assert.ok(invalid.length >= 3);
  assert.ok(invalid.some(item => item.checkpoint === null && item.studentId === null));
});

test('live status changes block already-issued credentials', async () => {
  const profile = (await request('/student/card', { role: 'student' })).data;
  const setStatus = status => request('/admin/students/' + studentId, {
    role: 'admin', method: 'PATCH', body: { ...profile, status }
  });
  try {
    for (const [status, expected] of [['Suspended', 'suspended'], ['Deferred', 'inactive'], ['Graduated', 'inactive']]) {
      await setStatus('Active');
      const issued = await token();
      assert.equal((await setStatus(status)).status, 204);
      const result = await scan(issued);
      assert.equal(result.data.outcome, expected);
      assert.equal(result.data.student, undefined);
      assert.equal((await request('/student/credential', { role: 'student', method: 'POST' })).status, 403);
    }
  } finally {
    await setStatus('Active');
  }
});

test('concurrent submissions produce exactly one acceptance and an audit entry for each', async () => {
  const issued = await token();
  const responses = await Promise.all(Array.from({ length: 12 }, () => scan(issued)));
  const values = responses.map(response => response.data.outcome);
  assert.equal(values.filter(value => value === 'accepted').length, 1);
  assert.equal(values.filter(value => value === 'already_used').length, 11);
  const ids = responses.map(({ data }) => data.attemptId);
  assert.equal(new Set(ids).size, 12);
  const ttlIndex = (await db.collection('replay_prevention').indexes()).find(index => index.key.expiresAt);
  assert.equal(ttlIndex.expireAfterSeconds, 0);
});

test('CSV import reports row-level errors and account updates revoke sessions', async () => {
  const imported = await request('/admin/import', {
    role: 'admin', body: { csv: 'number,name,programme,status\nDEMO-CSV,Ama Test,Education,Active\nDEMO-CSV,Duplicate,Education,Active\nWRONG,Other,Education,Bad\n' }
  });
  assert.equal(imported.data.imported, 1);
  assert.deepEqual(imported.data.errors.map(error => error.row), [3, 4]);
  const list = await request('/admin/students?q=DEMO-CSV', { role: 'admin' });
  assert.equal(list.data.items.length, 1);
  const uploaded = await request('/admin/students/' + list.data.items[0].id + '/photo', {
    role: 'admin', method: 'PUT', body: { image: 'data:image/png;base64,' +
      (await sharp({ create: { width: 4, height: 4, channels: 3, background: 'green' } }).png().toBuffer()).toString('base64') }
  });
  assert.equal(uploaded.status, 204);
  const newAccount = await request('/admin/accounts', { role: 'admin', body: {
    username: 'other.student', role: 'student', enabled: true, studentId: list.data.items[0].id, password: demoPassword
  } });
  assert.equal(newAccount.status, 201);
  const login = await request('/login', { body: { username: 'other.student', password: demoPassword } });
  cookies.other = login.response.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/student/card', { role: 'other' })).data.number, 'DEMO-CSV');
  assert.equal((await request('/student/photo', { role: 'other' })).status, 200);
  assert.equal((await request('/admin/accounts/' + newAccount.data.id, { role: 'admin', method: 'PATCH',
    body: { username: 'other.student', role: 'verifier', enabled: true } })).status, 200);
  assert.equal((await request('/me', { role: 'other' })).status, 401);
});

test('warm verification turnaround benchmark', async context => {
  const samples = [];
  for (let index = 0; index < 55; index++) {
    const issued = await token();
    const start = performance.now();
    assert.equal((await scan(issued)).data.outcome, 'accepted');
    if (index >= 5) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  context.diagnostic(JSON.stringify({ n: samples.length, meanMs: mean.toFixed(2),
    p95Ms: samples[Math.ceil(samples.length * .95) - 1].toFixed(2), maxMs: samples.at(-1).toFixed(2) }));
  assert.ok(mean < 1000);
});

test('student metadata server validation and legacy profile compatibility', async () => {
  const base = { number: 'FIELDS-API', name: 'Synthetic Test', programme: 'Education', status: 'Active' };
  const invalid = [
    { hall: 'Other' }, { validityStartYear: '2025', validityEndYear: '2024' },
    { validityStartYear: '25', validityEndYear: '2027' }, { validityStartYear: '2024.0', validityEndYear: '2027' },
    { validityStartYear: '2024', validityEndYear: '' }, { validityStartYear: '', validityEndYear: '2027' },
    { validityStartYear: 'abcd', validityEndYear: '2027' }, { validityStartYear: '2024', validityEndYear: { $gt: 1 } }
  ];
  for (const fields of invalid) assert.equal((await request('/admin/students', { role: 'admin', body: { ...base, ...fields } })).status, 400);
  assert.equal(await db.collection('students').countDocuments({ number: base.number }), 0);
  const old = (await request('/student/card', { role: 'student' })).data;
  for (const key of ['hall', 'campus', 'nationality', 'validityStartYear', 'validityEndYear']) assert.equal(old[key], null);
  const created = await request('/admin/students', { role: 'admin', body: { ...base, hall: 'Autonomy', campus: 'Kumasi', nationality: 'Ghanaian', validityStartYear: '2025', validityEndYear: '2025' } });
  assert.equal(created.status, 201);
  try {
    const updated = await request('/admin/students/' + created.data.id, { role: 'admin', method: 'PATCH', body: base });
    assert.equal(updated.status, 204);
    const saved = await db.collection('students').findOne({ number: base.number });
    assert.equal(saved.hall, 'Autonomy');
    assert.equal(saved.validityStartYear, '2025');
    assert.equal(saved.validityEndYear, '2025');
    assert.equal(saved.campus, 'Kumasi');
    assert.equal(saved.nationality, 'Ghanaian');
  } finally { await db.collection('students').deleteOne({ number: base.number }); }
});

test('admin form creates and edits card fields visible to the signed-in student at phone widths',
  { skip: process.env.BROWSER_TEST !== '1' }, async () => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    let createdId, accountId;
    try {
      const adminContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      await adminContext.addCookies([{ name: 'usted', value: cookies.admin.split('=')[1], url: origin }]);
      const adminPage = await adminContext.newPage();
      adminPage.setDefaultTimeout(10_000);
      await adminPage.goto(origin);
      await adminPage.getByRole('button', { name: 'Add student', exact: true }).click();
      const form = adminPage.locator('form').filter({ has: adminPage.getByRole('heading', { name: 'Add student', exact: true }) });
      assert.deepEqual(await form.getByLabel('Hall', { exact: true }).locator('option').allTextContents(), ['Opoku Ware', 'Atwima', 'Autonomy']);
      assert.equal(await form.getByLabel('Hall', { exact: true }).inputValue(), '');
      assert.equal(await form.getByLabel('Campus', { exact: true }).inputValue(), 'Kumasi');
      assert.equal(await form.getByLabel('Nationality', { exact: true }).inputValue(), 'Ghanaian');
      assert.equal(await form.getByLabel('Start year', { exact: true }).inputValue(), '');
      await form.getByLabel('Student number', { exact: true }).fill('FORM-FIELDS-001');
      await form.getByLabel('Full name').fill('Synthetic Student With A Long Name For Responsive Card Checks');
      const programme = 'Bachelor of Science in Information Technology Education and Entrepreneurial Development';
      await form.getByLabel('Programme or department').fill(programme);
      await form.getByLabel('Hall', { exact: true }).selectOption('Opoku Ware');
      await form.getByLabel('Start year', { exact: true }).fill('2021');
      await form.getByLabel('End year', { exact: true }).fill('2025');
      const createResponse = adminPage.waitForResponse(r => r.url().endsWith('/api/admin/students') && r.request().method() === 'POST');
      await form.getByRole('button', { name: 'Save student', exact: true }).click();
      const response = await createResponse;
      assert.equal(response.status(), 201);
      createdId = (await response.json()).id;
      const saved = await db.collection('students').findOne({ number: 'FORM-FIELDS-001' });
      assert.equal(saved.hall, 'Opoku Ware');
      assert.equal(saved.campus, 'Kumasi');
      assert.equal(saved.nationality, 'Ghanaian');
      assert.equal(saved.validityStartYear, '2021');
      assert.equal(saved.validityEndYear, '2025');
      const createdAccount = await request('/admin/accounts', { role: 'admin', body: { username: 'fields.student', role: 'student', studentId: createdId, password: demoPassword, enabled: true } });
      assert.equal(createdAccount.status, 201);
      accountId = createdAccount.data.id;
      const studentContext = await browser.newContext({ viewport: { width: 375, height: 844 } });
      const student = await studentContext.newPage();
      student.setDefaultTimeout(10_000);
      const errors = [];
      student.on('pageerror', error => errors.push(error.message));
      await student.goto(origin);
      await student.getByLabel('Username').fill('fields.student');
      await student.getByLabel('Password').fill(demoPassword);
      await student.getByRole('button', { name: 'Sign in', exact: true }).click();
      await student.locator('#qr').waitFor({ state: 'visible' });
      for (const value of ['Opoku Ware', 'Kumasi', 'Ghanaian', '2021\u20132025']) await student.getByText(value, { exact: true }).waitFor();
      const row = adminPage.getByRole('row').filter({ hasText: 'FORM-FIELDS-001' });
      await row.getByRole('button', { name: 'Edit', exact: true }).click();
      const edit = adminPage.locator('form').filter({ has: adminPage.getByRole('heading', { name: 'Edit student', exact: true }) });
      assert.equal(await edit.getByLabel('Hall', { exact: true }).inputValue(), 'Opoku Ware');
      assert.equal(await edit.getByLabel('Campus', { exact: true }).inputValue(), 'Kumasi');
      assert.equal(await edit.getByLabel('Nationality', { exact: true }).inputValue(), 'Ghanaian');
      assert.equal(await edit.getByLabel('Start year', { exact: true }).inputValue(), '2021');
      assert.equal(await edit.getByLabel('End year', { exact: true }).inputValue(), '2025');
      await edit.getByLabel('Hall', { exact: true }).selectOption('Atwima');
      await edit.getByLabel('End year', { exact: true }).fill('2020');
      const badResponse = adminPage.waitForResponse(r => r.url().endsWith('/api/admin/students/' + createdId) && r.request().method() === 'PATCH');
      await edit.getByRole('button', { name: 'Save student', exact: true }).click();
      assert.equal((await badResponse).status(), 400);
      await adminPage.getByText('End year must be the same as or later than Start year.', { exact: true }).waitFor();
      await edit.getByLabel('End year', { exact: true }).fill('2026');
      const updateResponse = adminPage.waitForResponse(r => r.url().endsWith('/api/admin/students/' + createdId) && r.request().method() === 'PATCH');
      await edit.getByRole('button', { name: 'Save student', exact: true }).click();
      assert.equal((await updateResponse).status(), 204);
      await student.reload();
      await student.getByText('Atwima', { exact: true }).waitFor();
      await student.getByText('2021\u20132026', { exact: true }).waitFor();
      for (const width of [320, 375, 1440]) {
        await student.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
        const info = await student.locator('.student-card-info').boundingBox();
        const photo = await student.locator('.student-photo-area').boundingBox();
        assert.ok(info.x + info.width <= photo.x);
        assert.ok(Math.abs(info.y - photo.y) < 2);
        assert.equal(await student.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        assert.equal(await student.locator('.student-card-info dt').count(), 5);
        await student.getByText(programme, { exact: true }).waitFor();
        if (process.env.STUDENT_SCREENSHOT_DIR) {
          mkdirSync(process.env.STUDENT_SCREENSHOT_DIR, { recursive: true });
          await student.screenshot({ path: join(process.env.STUDENT_SCREENSHOT_DIR, 'saved-fields-' + width + '.png'), fullPage: true });
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      if (accountId) await db.collection('accounts').deleteOne({ username: 'fields.student' });
      if (createdId) await db.collection('students').deleteOne({ number: 'FORM-FIELDS-001' });
    }
  });

test('accepted verifier profile reflects edits to the linked demo student in isolated sessions',
  { skip: process.env.BROWSER_TEST !== '1' }, async () => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    try {
      const result = await verifierProfileFlow(browser, origin, process.env.VERIFIER_SCREENSHOT_DIR);
      assert.equal(result.studentId, String(studentId));
      assert.equal(result.finalHall, 'Atwima');
      const saved = await db.collection('students').findOne({ _id: studentId });
      assert.equal(saved.hall, 'Atwima');
      assert.equal(saved.validityStartYear, '2025');
      assert.equal(saved.validityEndYear, '2028');
      const log = await db.collection('verification_logs').findOne({ studentId, outcome: 'accepted' });
      assert.ok(log);
    } finally {
      await browser.close();
      await db.collection('students').updateOne({ _id: studentId }, { $unset: { hall: '', campus: '', nationality: '', validityStartYear: '', validityEndYear: '' } });
    }
  });

test('admin dashboard at desktop and phone widths: navigation, forms, totals and states',
  { skip: process.env.BROWSER_TEST !== '1' }, async () => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    const directory = mkdtempSync(join(tmpdir(), 'usted-dashboard-'));
    try {
      for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
        const context = await browser.newContext({ viewport });
        await context.addCookies([{ name: 'usted', value: cookies.admin.split('=')[1], url: origin }]);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin);
        await page.locator('.summary-number').first().getByText(String(await db.collection('students').countDocuments({})), { exact: true }).waitFor();
        assert.equal(await page.locator('[data-tab=overview]').getAttribute('aria-current'), 'page');
        const actual = (await request('/admin/summary', { role: 'admin' })).data;
        assert.deepEqual(await page.locator('.summary-number').allTextContents(),
          [actual.totalStudents, actual.activeStudents, actual.verificationAttemptsToday, actual.acceptedScansToday].map(String));
        assert.match(await page.locator('.time-basis').textContent(), /UTC/);
        assert.ok(await page.locator('.outcome-accepted').count());
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('#admin *')].filter(el => el.getBoundingClientRect().right > innerWidth).map(el => [el.tagName, el.className, el.getBoundingClientRect().width]).slice(0, 15))));
        const fixedHeader = await page.locator('body > header').boundingBox();
        const fixedSidebar = await page.locator('.admin-sidebar').boundingBox();
        assert.equal(await page.getByText('Admin online', { exact: true }).isVisible(), true);
        if (viewport.width > 760) assert.ok(Math.abs(fixedSidebar.y + fixedSidebar.height - viewport.height) < 2);
        const nav = await page.locator('.admin-nav').boundingBox();
        const workspace = await page.locator('.admin-workspace').boundingBox();
        if (viewport.width > 760) assert.ok(nav.x < workspace.x);
        else assert.ok(nav.y < workspace.y);
        await page.screenshot({ path: join(directory, 'overview-' + viewport.width + '.png'), fullPage: true });
        await page.getByRole('button', { name: 'Add student', exact: true }).click();
        await page.getByRole('heading', { name: 'Add student', exact: true }).waitFor();
        assert.equal(await page.getByLabel('Student number', { exact: true }).isVisible(), true);
        await page.locator('.admin-workspace').evaluate(element => { element.scrollTop = element.scrollHeight; });
        assert.deepEqual(await page.locator('body > header').boundingBox(), fixedHeader);
        assert.deepEqual(await page.locator('.admin-sidebar').boundingBox(), fixedSidebar);
        assert.equal(await page.evaluate(() => document.documentElement.scrollTop), 0);
        await page.locator('[data-tab=overview]').click();
        await page.getByRole('button', { name: 'Import CSV', exact: true }).click();
        await page.getByLabel('Student CSV file').waitFor();
        await page.locator('[data-tab=accounts]').click();
        await page.getByRole('button', { name: 'Create account', exact: true }).click();
        await page.getByRole('heading', { name: 'Create account', exact: true }).waitFor();
        await page.locator('[data-tab=overview]').click();
        await page.getByRole('button', { name: 'View all logs', exact: true }).click();
        await page.getByLabel('From date (UTC)').fill(new Date().toISOString().slice(0, 10));
        const filtered = page.waitForResponse(response => response.url().includes('/api/admin/logs?from='));
        await page.getByRole('button', { name: 'Apply filters', exact: true }).click();
        assert.equal((await filtered).status(), 200);
        // Simulate a slow/failing response, then retry with a genuinely empty result.
        await page.route('**/api/admin/summary', route => route.fulfill({ status: 503, json: { error: 'Dashboard temporarily unavailable.' } }));
        await page.locator('[data-tab=overview]').click();
        await page.getByText('Dashboard temporarily unavailable.', { exact: true }).waitFor();
        await page.unroute('**/api/admin/summary');
        await page.route('**/api/admin/summary', route => route.fulfill({ json: {
          totalStudents: 0, activeStudents: 0, verificationAttemptsToday: 0, acceptedScansToday: 0,
          day: actual.day, latestAttempts: []
        } }));
        await page.getByRole('button', { name: 'Retry dashboard', exact: true }).click();
        await page.getByText('No verification attempts yet.', { exact: true }).waitFor();
        assert.deepEqual(await page.locator('.summary-number').allTextContents(), ['0', '0', '0', '0']);
        await page.unroute('**/api/admin/summary');
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        let received;
        const started = new Promise(resolve => { received = resolve; });
        await page.route('**/api/admin/summary', async route => { received(); await gate; await route.fulfill({ json: actual }); });
        await page.locator('[data-tab=overview]').click();
        await started;
        await page.getByText('Loading dashboard...', { exact: true }).waitFor();
        await page.locator('[data-tab=students]').click();
        release();
        await page.getByRole('button', { name: 'Add student', exact: true }).waitFor();
        assert.equal(await page.locator('#admin-title').textContent(), 'Students');
        assert.equal(await page.locator('.summary-grid').count(), 0);
        assert.deepEqual(errors, []);
        await context.close();
      }
    } finally {
      await browser.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

test('Chromium mobile layout and virtual-camera verification through all three interfaces',
  { skip: process.env.BROWSER_TEST !== '1' }, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'usted-camera-'));
    const video = join(directory, 'credential.y4m');
    const browserPath = process.env.CHROMIUM_PATH;
    const launch = args => chromium.launch({ executablePath: browserPath, args: [
      ...(process.env.CHROMIUM_SINGLE_PROCESS === '1' ? ['--single-process', '--no-zygote', '--disable-gpu'] : []), ...args
    ] });
    async function signIn(browser, role) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'] });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      await page.clock.install();
      await page.goto(origin);
      await page.getByLabel('Username').fill(role + '.demo');
      await page.getByLabel('Password').fill(demoPassword);
      await page.getByRole('button', { name: 'Sign in' }).click();
      return page;
    }
    const studentBrowser = await launch([]);
    let verifierBrowser, adminBrowser;
    try {
      const student = await signIn(studentBrowser, 'student');
      const image = student.locator('#qr');
      await image.waitFor({ state: 'visible' });
      const source = await image.getAttribute('src');
      assert.match(await student.locator('#countdown').innerText(), /Refreshes in/);
      const useFixture = process.env.CAMERA_STREAM_FIXTURE === '1';
      if (!useFixture) {
        const png = join(directory, 'qr.png');
        writeFileSync(png, Buffer.from(source.split(',')[1], 'base64'));
        execFileSync('ffmpeg', ['-loglevel', 'error', '-loop', '1', '-i', png, '-t', '1', '-vf',
          'pad=640:480:(ow-iw)/2:(oh-ih)/2:white', '-r', '15', '-pix_fmt', 'yuv420p', '-threads', '1', video]);
        verifierBrowser = await launch(['--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + video]);
      } else {
        verifierBrowser = await launch([]);
      }
      const verifier = await signIn(verifierBrowser, 'verifier');
      if (useFixture) {
        await verifier.evaluate(source => {
          const devices = navigator.mediaDevices;
          devices.getUserMedia = async () => {
            const image = new Image();
            image.src = source;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = 640;
            canvas.height = 480;
            const context = canvas.getContext('2d');
            const stream = canvas.captureStream(15);
            const paint = () => {
              context.fillStyle = '#fff';
              context.fillRect(0, 0, canvas.width, canvas.height);
              context.drawImage(image, 160, 80);
            };
            paint();
            const timer = setInterval(() => {
              if (stream.getVideoTracks()[0].readyState === 'ended') clearInterval(timer);
              else paint();
            }, 70);
            return stream;
          };
        }, source);
      }
      const browserErrors = [];
      verifier.on('pageerror', error => browserErrors.push(error.message));
      const scanResponse = verifier.waitForResponse(response => response.url().endsWith('/api/verifier/scan'));
      await verifier.getByRole('button', { name: 'Start camera' }).click();
      try {
        await verifier.getByRole('heading', { name: 'Access granted' }).waitFor({ timeout: 12_000 });
      } catch (error) {
        const message = await verifier.locator('#scan-status').textContent();
        const result = await verifier.locator('#scan-result').textContent();
        throw new Error([message, result, ...browserErrors].filter(Boolean).join(' | ') || error.message, { cause: error });
      }
      await verifier.getByText('Ama Mensah').waitFor();
      const photo = verifier.getByRole('img', { name: 'Student photograph' });
      await photo.waitFor();
      await verifier.waitForFunction(() => {
        const element = document.querySelector('#scan-result img');
        return element?.complete && element.naturalWidth > 0;
      });
      adminBrowser = await launch([]);
      const admin = await signIn(adminBrowser, 'admin');
      const { attemptId } = await (await scanResponse).json();
      const logResponse = admin.waitForResponse(response => response.url().includes('/api/admin/logs?'));
      await admin.getByRole('button', { name: 'Verification logs' }).click();
      const report = await (await logResponse).json();
      const row = report.items.find(item => item._id === attemptId);
      assert.equal(row.outcome, 'accepted');
      const timestamp = row.at.replace('T', ' ').slice(0, 23);
      const latest = admin.getByRole('row').filter({ hasText: timestamp }).filter({ hasText: 'accepted' });
      await latest.waitFor();
      assert.match(await latest.innerText(), /Main Gate.*verifier\.demo.*accepted.*DEMO-USTED-001/s);
      await student.clock.fastForward(30_100);
      await student.waitForFunction(previous => {
        const qr = document.querySelector('#qr');
        return !qr.hidden && qr.getAttribute('src') !== previous;
      }, source);
      for (const [name, message] of [
        ['NotAllowedError', 'Camera permission was denied.'],
        ['NotFoundError', 'No camera is available.']
      ]) {
        await verifier.evaluate(name => {
          navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('', name); };
        }, name);
        await verifier.getByRole('button', { name: 'Start camera' }).click();
        await verifier.getByText(message, { exact: name === 'NotFoundError' }).waitFor();
      }
    } finally {
      await adminBrowser?.close();
      await verifierBrowser?.close();
      await studentBrowser.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
