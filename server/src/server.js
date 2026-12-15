import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDb, disconnectDb } from './config/db.js';
import { initSockets } from './sockets/index.js';
import { startDelayedOrderJob } from './services/delayed.service.js';
import { startPaymentRecoveryJob } from './services/payment.service.js';
import { startLoyaltyJob } from './services/loyalty.service.js';
import { startReservationJob } from './services/reservation.service.js';

await connectDb();
const app = createApp();
const server = http.createServer(app);
initSockets(server);
startDelayedOrderJob();
startPaymentRecoveryJob();
startLoyaltyJob();
startReservationJob();
server.listen(env.PORT, () => logger.info(`API listening on :${env.PORT} (${env.NODE_ENV})`));

async function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  server.close(async () => {
    await disconnectDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandledRejection'));
