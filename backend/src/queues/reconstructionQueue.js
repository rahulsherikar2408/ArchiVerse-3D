import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { env } from '../config/env.js';
import { ProcessingJob } from '../models/ProcessingJob.js';
import { executeReconstructionPipeline } from '../services/reconstructionRunner.js';

const QUEUE_NAME = 'blueprint-reconstruction';

let bullQueue = null;
let bullWorker = null;
let redisConn = null;
let workerConn = null;
let mode = 'uninitialized'; // 'bullmq' | 'in-memory-dev' | 'unavailable'
const activeInMemoryProjects = new Set();

export async function initReconstructionQueue() {
  if (mode !== 'uninitialized') return mode;

  let probeConn = null;
  try {
    const isTls = env.redisUrl.startsWith('rediss://');
    probeConn = new Redis(env.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 10000,
      retryStrategy: () => null,
      ...(isTls ? { tls: {} } : {}),
    });
    probeConn.on('error', () => {});
    await probeConn.connect();
    await probeConn.ping();
    await probeConn.quit().catch(() => {});
    probeConn = null;

    // Dedicated BullMQ connections (enableOfflineQueue stays true; maxRetriesPerRequest must be null)
    const bullRedisOptions = {
      maxRetriesPerRequest: null,
      connectTimeout: 10000,
      retryStrategy: (times) => Math.min(times * 500, 5000),
      ...(isTls ? { tls: {} } : {}),
    };
    redisConn = new Redis(env.redisUrl, bullRedisOptions);
    redisConn.on('error', (err) => {
      console.warn(`[queue] Redis connection warning: ${err.message}`);
    });

    bullQueue = new Queue(QUEUE_NAME, {
      connection: redisConn,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 3000 },
        removeOnComplete: 50,
        removeOnFail: 100,
      },
    });

    workerConn = new Redis(env.redisUrl, bullRedisOptions);
    workerConn.on('error', (err) => {
      console.warn(`[queue] Redis worker connection warning: ${err.message}`);
    });

    bullWorker = new Worker(
      QUEUE_NAME,
      async (job) => {
        const { projectId, dbJobId, userId } = job.data;
        await ProcessingJob.findByIdAndUpdate(dbJobId, {
          $set: { attempts: job.attemptsMade + 1 },
        });
        return executeReconstructionPipeline({ projectId, jobId: dbJobId, userId });
      },
      {
        connection: workerConn,
        concurrency: 2,
      }
    );

    bullWorker.on('failed', (job, err) => {
      console.error(`[queue] BullMQ job ${job?.id} failed: ${err?.message}`);
    });

    mode = 'bullmq';
    console.log('[queue] BullMQ + Redis reconstruction queue active');
    return mode;
  } catch (err) {
    probeConn?.disconnect();
    workerConn?.disconnect();
    workerConn = null;
    redisConn?.disconnect();
    redisConn = null;
    console.error(`[queue] Redis initialization failed: ${err?.message || err}`);
    if (env.allowInMemoryQueue) {
      mode = 'in-memory-dev';
      console.log('[queue] Redis unavailable — using in-memory async queue (development mode)');
    } else {
      mode = 'unavailable';
      console.error('[queue] Redis unavailable and ALLOW_IN_MEMORY_QUEUE=false');
    }
    return mode;
  }
}

export function getQueueMode() {
  return mode;
}

export async function enqueueReconstructionJob({ projectId, dbJobId, userId }) {
  const pid = String(projectId);
  if (mode === 'uninitialized') {
    await initReconstructionQueue();
  }

  if (mode === 'bullmq' && bullQueue) {
    // Duplicate job prevention via stable jobId tied to active project job
    const existing = await bullQueue.getJob(`recon-${pid}`);
    if (existing) {
      const state = await existing.getState();
      if (state === 'active' || state === 'waiting' || state === 'delayed') {
        throw Object.assign(new Error('A reconstruction job is already running for this project.'), {
          statusCode: 409,
          code: 'JOB_ALREADY_RUNNING',
        });
      }
      await existing.remove().catch(() => {});
    }

    const bullJob = await bullQueue.add(
      'reconstruct',
      { projectId: pid, dbJobId: String(dbJobId), userId: String(userId) },
      { jobId: `recon-${pid}` }
    );
    await ProcessingJob.findByIdAndUpdate(dbJobId, { $set: { bullJobId: String(bullJob.id) } });
    return { queuedWith: 'bullmq', jobId: String(bullJob.id) };
  }

  if (mode === 'in-memory-dev') {
    if (activeInMemoryProjects.has(pid)) {
      throw Object.assign(new Error('A reconstruction job is already running for this project.'), {
        statusCode: 409,
        code: 'JOB_ALREADY_RUNNING',
      });
    }
    activeInMemoryProjects.add(pid);
    // Run asynchronously after HTTP response returns
    setImmediate(async () => {
      try {
        await ProcessingJob.findByIdAndUpdate(dbJobId, { $set: { attempts: 1 } });
        await executeReconstructionPipeline({ projectId: pid, jobId: String(dbJobId), userId: String(userId) });
      } catch {
        // Error already persisted and broadcast by runner
      } finally {
        activeInMemoryProjects.delete(pid);
      }
    });
    return { queuedWith: 'in-memory-dev', jobId: `dev-${dbJobId}` };
  }

  throw Object.assign(
    new Error('Background job queue is unavailable. Start Redis or configure REDIS_URL.'),
    { statusCode: 503, code: 'QUEUE_UNAVAILABLE' }
  );
}

export async function removeReconstructionJob(projectId) {
  const pid = String(projectId);
  activeInMemoryProjects.delete(pid);
  if (mode !== 'bullmq' || !bullQueue) return { removed: false };
  try {
    const job = await bullQueue.getJob(`recon-${pid}`);
    if (!job) return { removed: false };
    const state = await job.getState();
    // BullMQ cannot forcefully delete a locked active job; skip safely instead of failing deletion.
    if (state === 'active') {
      console.warn(`[queue] Job recon-${pid} is currently active; skipping immediate Redis removal.`);
      return { removed: false, state };
    }
    await job.remove();
    return { removed: true, state };
  } catch (err) {
    console.warn(`[queue] Failed to remove Redis job recon-${pid}: ${err.message}`);
    return { removed: false, error: err.message };
  }
}

export async function closeReconstructionQueue() {
  if (bullWorker) {
    await bullWorker.close().catch(() => {});
    bullWorker = null;
  }
  if (bullQueue) {
    await bullQueue.close().catch(() => {});
    bullQueue = null;
  }
  if (workerConn) {
    await workerConn.quit().catch(() => {});
    workerConn = null;
  }
  if (redisConn) {
    await redisConn.quit().catch(() => {});
    redisConn = null;
  }
  mode = 'uninitialized';
}
