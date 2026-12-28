import dns from 'node:dns';
import mongoose from 'mongoose';
import { env } from './env.js';

let connected = false;

export async function connectDatabase() {
  if (connected && mongoose.connection.readyState === 1) {
    return true;
  }
  mongoose.set('strictQuery', true);

  try {
    try {
      await mongoose.connect(env.mongodbUri, {
        serverSelectionTimeoutMS: 6000,
      });
    } catch (firstErr) {
      // Some Windows / ISP DNS resolvers refuse mongodb+srv:// SRV lookups via Node c-ares.
      if (firstErr?.message?.includes('querySrv') && env.mongodbUri.startsWith('mongodb+srv://')) {
        console.warn(`[db] System DNS refused SRV lookup (${firstErr.message}); retrying with 8.8.8.8 / 1.1.1.1...`);
        dns.setServers(['8.8.8.8', '1.1.1.1']);
        await mongoose.connect(env.mongodbUri, {
          serverSelectionTimeoutMS: 8000,
        });
      } else {
        throw firstErr;
      }
    }
    connected = true;
    console.log(`[db] Connected to MongoDB (${mongoose.connection.name})`);
    return true;
  } catch (err) {
    connected = false;
    console.error(`[db] MongoDB connection failed: ${err.message}`);
    return false;
  }
}

export function isDatabaseConnected() {
  return mongoose.connection.readyState === 1;
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    connected = false;
  }
}
