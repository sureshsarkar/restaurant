import mongoose from 'mongoose';
import { beforeAll, afterAll, beforeEach } from 'vitest';
import { connectDb } from '../src/config/db.js';

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGO_URI);
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
});
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
});
afterAll(async () => {
  await mongoose.disconnect();
});
