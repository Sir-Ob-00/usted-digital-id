import { MongoClient } from 'mongodb';

export async function connect(uri, name) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db(name);
  try {
    const hello = await db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('MongoDB replica set or sharded cluster required.');
    return { client, db };
  } catch (error) {
    await client.close();
    throw error;
  }
}

