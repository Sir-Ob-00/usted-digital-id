import { ObjectId } from 'mongodb';
import sharp from 'sharp';
import { passwordHash } from '../services/core.js';

export const demoPassword = 'USTED-Demo-2026!';
export async function seedDemo(db) {
  const studentId = new ObjectId('64ae1e720000000000000001');
  const photo = await sharp(Buffer.from('<svg width="320" height="400"><rect width="320" height="400" fill="#d9eee9"/><circle cx="160" cy="150" r="63" fill="#325d57"/><rect x="61" y="228" width="198" height="130" rx="55" fill="#325d57"/></svg>')).jpeg().toBuffer();
  await db.collection('students').updateOne({ _id: studentId }, { $setOnInsert: {
    name: 'Ama Mensah', number: 'DEMO-USTED-001', programme: 'BSc Information Technology Education', status: 'Active', photo
  } }, { upsert: true });
  for (const role of ['student', 'verifier', 'admin']) {
    const username = role + '.demo';
    await db.collection('accounts').updateOne({ username }, { $setOnInsert: {
      role, enabled: true, version: 1, studentId: role === 'student' ? studentId : null,
      passwordHash: await passwordHash(demoPassword)
    } }, { upsert: true });
  }
  return studentId;
}
