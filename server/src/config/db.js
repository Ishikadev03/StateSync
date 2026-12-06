import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let memoryServer = null;

export async function connectDatabase() {
  const mongoUri = process.env.MONGO_URI?.trim();

  if (mongoUri) {
    await mongoose.connect(mongoUri);
    console.log('Connected to MongoDB');
    return;
  }

  console.log('MONGO_URI not set — starting in-memory MongoDB for local dev...');
  memoryServer = await MongoMemoryServer.create();
  const uri = memoryServer.getUri();
  await mongoose.connect(uri);
  console.log(`Connected to in-memory MongoDB at ${uri}`);
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
