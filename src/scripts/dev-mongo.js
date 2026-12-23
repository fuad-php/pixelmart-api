/**
 * Optional local MongoDB for development and demos.
 *
 *   npm run db:memory
 *
 * Starts an in-memory MongoDB instance on 127.0.0.1:27017 (ephemeral — data is
 * lost when the process stops). Useful when you do not have MongoDB installed
 * locally. In production, use MongoDB Atlas through MONGODB_URI instead.
 */
import { MongoMemoryServer } from 'mongodb-memory-server';

const port = Number(process.env.MEMORY_MONGO_PORT || 27017);

const mongo = await MongoMemoryServer.create({
  instance: { port, dbName: process.env.MONGODB_DB_NAME || 'pixelmart', ip: '127.0.0.1' },
});

console.log(`[dev-mongo] in-memory MongoDB ready at ${mongo.getUri()}`);
console.log('[dev-mongo] set MONGODB_URI=mongodb://127.0.0.1:' + port + '/' + (process.env.MONGODB_DB_NAME || 'pixelmart'));
console.log('[dev-mongo] press Ctrl+C to stop (data is ephemeral)');

const stop = async () => {
  await mongo.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
