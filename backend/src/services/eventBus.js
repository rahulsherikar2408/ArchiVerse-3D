import { EventEmitter } from 'node:events';
import Redis from 'ioredis';
import { env } from '../config/env.js';

const emitter = new EventEmitter();
emitter.setMaxListeners(200);

const latestStateByProject = new Map();
let pubClient = null;
let subClient = null;
let redisBusActive = false;

const CHANNEL = 'archiverse:job-events';

export async function initEventBus() {
  if (redisBusActive) return true;
  try {
    pubClient = new Redis(env.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2500,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });
    pubClient.on('error', () => {});
    await pubClient.connect();
    await pubClient.ping();

    subClient = pubClient.duplicate();
    subClient.on('error', () => {});
    await subClient.connect();
    await subClient.subscribe(CHANNEL);
    subClient.on('message', (_chan, raw) => {
      try {
        const evt = JSON.parse(raw);
        if (evt?.projectId) {
          const pid = String(evt.projectId);
          if (evt.action === 'clear') {
            latestStateByProject.delete(pid);
          } else {
            latestStateByProject.set(pid, evt);
            emitter.emit(`project:${pid}`, evt);
          }
        }
      } catch {
        // ignore malformed event payload
      }
    });

    redisBusActive = true;
    console.log('[events] Redis Pub/Sub SSE event bus active');
    return true;
  } catch {
    pubClient?.disconnect();
    subClient?.disconnect();
    pubClient = null;
    subClient = null;
    redisBusActive = false;
    console.log('[events] Redis unavailable — using in-process SSE event bus');
    return false;
  }
}

export function publishProjectEvent(projectId, payload) {
  const pid = String(projectId);
  const evt = {
    projectId: pid,
    timestamp: new Date().toISOString(),
    ...payload,
  };
  latestStateByProject.set(pid, evt);
  if (redisBusActive && pubClient) {
    pubClient.publish(CHANNEL, JSON.stringify(evt)).catch(() => {
      emitter.emit(`project:${pid}`, evt);
    });
  } else {
    emitter.emit(`project:${pid}`, evt);
  }
}

export function subscribeProjectEvents(projectId, handler) {
  const pid = String(projectId);
  const key = `project:${pid}`;
  emitter.on(key, handler);
  return () => emitter.off(key, handler);
}

export function getLatestProjectEvent(projectId) {
  return latestStateByProject.get(String(projectId)) || null;
}

export function clearProjectEvent(projectId) {
  const pid = String(projectId);
  latestStateByProject.delete(pid);
  if (redisBusActive && pubClient) {
    pubClient.publish(CHANNEL, JSON.stringify({ projectId: pid, action: 'clear' })).catch(() => {});
  }
}

export async function closeEventBus() {
  if (subClient) {
    await subClient.quit().catch(() => {});
    subClient = null;
  }
  if (pubClient) {
    await pubClient.quit().catch(() => {});
    pubClient = null;
  }
  redisBusActive = false;
}
