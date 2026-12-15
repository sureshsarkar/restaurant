// Starts a throwaway stack for the browser tests: in-memory MongoDB, seeded data, the API on :5002.
// The web app is started separately by Playwright (vite on :5175, proxying to this API).
import fs from 'node:fs';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const root = path.resolve(import.meta.dirname, '../..');
// Fixed, wiped data folder: if Playwright kills this process hard (it does on Windows) nothing piles up in the system temp folder.
const dbPath = path.join(root, '.data/e2e-mongo');
fs.rmSync(dbPath, { recursive: true, force: true });
fs.mkdirSync(dbPath, { recursive: true });
const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' }, instanceOpts: [{ dbPath }], binary: { version: process.env.MONGOMS_VERSION || '7.0.14' } });
Object.assign(process.env, {
  NODE_ENV: 'development', PORT: '5002', MONGO_URI: rs.getUri('rms_e2e'), CLIENT_URLS: 'http://localhost:5175', PUBLIC_APP_URL: 'http://localhost:5175',
  PAYMENT_GATEWAY: 'mock', LOG_LEVEL: 'warn', JWT_ACCESS_SECRET: 'e2e-access-secret-not-for-real-use-1234', JWT_TABLE_SECRET: 'e2e-table-secret-not-for-real-use-12345',
});
const srv = (p) => import(new URL(`file:///${path.join(root, 'server/src', p).replace(/\\/g, '/')}`).href);
const { connectDb, disconnectDb } = await srv('config/db.js');
await connectDb();
const { seed } = await srv('seed/seed.js');
const { seedMenu } = await srv('seed/menu.seed.js');
const { Table } = await srv('models/index.js');
const r = await seed({ password: 'Password@123' });
await seedMenu(r.restaurant, r.branch);
const t = await Table.findOne({ branch: r.branch._id, number: 2 });
fs.writeFileSync(path.join(import.meta.dirname, '.state.json'), JSON.stringify({ table2: `/m/${t.qrToken}`, tableNumber: t.number }));

const http = await import('node:http');
const { createApp } = await srv('app.js');
const { initSockets } = await srv('sockets/index.js');
const server = http.createServer(createApp());
initSockets(server);
server.listen(5002, () => console.log('e2e API ready on :5002'));
const stop = async () => { server.close(); await disconnectDb(); await rs.stop({ doCleanup: false, force: true }); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
