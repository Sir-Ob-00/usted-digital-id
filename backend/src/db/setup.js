import { connect } from './connection.js';
import { indexes } from './indexes.js';
import { passwordHash } from '../services/core.js';
import { seedDemo } from './seed.js';

if (!process.env.MONGO_URI) throw new Error('Set MONGO_URI.');
const { db, client } = await connect(process.env.MONGO_URI, process.env.MONGO_DB || 'usted_id');
try {
  await indexes(db);
  await db.collection('configuration').updateOne({ _id: 'accounts' }, { $setOnInsert: { version: 0 } }, { upsert: true });
  if (process.argv.includes('--demo')) {
    if (process.env.NODE_ENV === 'production' || !db.databaseName.endsWith('_demo')) throw new Error('Demo setup requires a non-production database ending in _demo.');
    await seedDemo(db);
  }
  if (process.argv.includes('--admin')) {
    const username = process.env.BOOTSTRAP_ADMIN_USERNAME?.trim().toLowerCase();
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    if (!/^[a-z0-9_.@-]{3,100}$/.test(username ?? '') || !password || password.length < 12 || password.length > 128) {
      throw new Error('Set BOOTSTRAP_ADMIN_USERNAME and a 12–128 character BOOTSTRAP_ADMIN_PASSWORD.');
    }
    await db.collection('accounts').insertOne({ username, passwordHash: await passwordHash(password),
      role: 'admin', enabled: true, version: 1, studentId: null });
  }
  console.log('Database setup completed.');
} finally {
  await client.close();
}
