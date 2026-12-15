import { MongoMemoryReplSet } from 'mongodb-memory-server';

let mongod;
export async function setup() {
  // MongoDB 8.x binaries fail on some Windows 10 machines (missing runtime); 7.0 is broadly compatible.
  mongod = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: process.env.MONGOMS_VERSION || '7.0.14' },
  });
  process.env.TEST_MONGO_URI = mongod.getUri('rms_test');
}
export async function teardown() {
  await mongod?.stop({ doCleanup: true, force: true }); // always delete the ~200 MB scratch database
}
