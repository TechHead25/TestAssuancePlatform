/** Spins up an ephemeral in-memory MongoDB for a test file. */
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let server;

export async function startMongo() {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri(), { dbName: 'test' });
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
}

export async function stopMongo() {
  await mongoose.disconnect();
  await server?.stop();
}

export async function clearMongo() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}
