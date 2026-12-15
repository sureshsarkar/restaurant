// Starts a local, persistent MongoDB (single-node replica set, so transactions work) without installing MongoDB.
// For development only. Data is kept in ../.data/mongo. Usage: npm run dev:db -w server
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve(import.meta.dirname, '../../.data/mongo');
fs.mkdirSync(dbPath, { recursive: true });

const rs = await MongoMemoryReplSet.create({
  replSet: { count: 1, storageEngine: 'wiredTiger', dbName: 'restaurant_rms' },
  instanceOpts: [{ port: 27017, dbPath }],
  binary: { version: process.env.MONGOMS_VERSION || '7.0.14' },
});
console.log(`\nDev MongoDB ready:\n  MONGO_URI=${rs.getUri('restaurant_rms')}\n`);
process.on('SIGINT', async () => { await rs.stop({ doCleanup: false }); process.exit(0); });
setInterval(() => {}, 1 << 30);
