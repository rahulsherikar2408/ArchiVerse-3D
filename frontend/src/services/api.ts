import axios from 'axios';
import type {
  GeneratedModelRecord,
  ProcessingJob,
  Project,
  StructuralReconstruction,
  WalkthroughPayload,
  WarningItem,
} from '../types/archiverse';

const rawBase = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
export const API_BASE_URL = rawBase;

export function resolveAssetUrl(url?: string | null): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('blob:') || url.startsWith('data:')) {
    return url;
  }
  // Proxy-relative API assets (e.g. /api/assets/...)
  if (rawBase.startsWith('http')) {
    try {
      const origin = new URL(rawBase).origin;
      return `${origin}${url}`;
    } catch {
      return url;
    }
  }
  return url;
}

type TokenGetter = () => Promise<string | null>;
let tokenGetter: TokenGetter = async () => null;
let devUserHeader: { id: string; name: string } | null = null;

export function configureApiAuth(getter: TokenGetter, devUser?: { id: string; name: string } | null) {
  tokenGetter = getter;
  devUserHeader = devUser || null;
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000,
});

apiClient.interceptors.request.use(async (config) => {
  const token = await tokenGetter();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  } else if (devUserHeader) {
    config.headers['x-dev-user-id'] = devUserHeader.id;
    config.headers['x-dev-user-name'] = devUserHeader.name;
  }
  return config;
});

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const token = await tokenGetter();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (devUserHeader) {
    headers['x-dev-user-id'] = devUserHeader.id;
    headers['x-dev-user-name'] = devUserHeader.name;
  }
  return headers;
}

export const archiverseApi = {
  async health() {
    const { data } = await apiClient.get('/health');
    return data;
  },
  async getMe() {
    const { data } = await apiClient.get('/users/me');
    return data.data;
  },
  async listProjects(params?: { search?: string; status?: string; sort?: string }) {
    const { data } = await apiClient.get('/projects', { params });
    return data.data as {
      projects: Project[];
      summary: {
        totalProjects: number;
        completedReconstructions: number;
        processingProjects: number;
        failedProjects: number;
      };
    };
  },
  async createProject(payload: { projectName: string; description?: string; referenceWidthMeters?: number | null }) {
    const { data } = await apiClient.post('/projects', payload);
    return data.data as Project;
  },
  async getProject(id: string) {
    const { data } = await apiClient.get(`/projects/${id}`);
    return data.data as Project;
  },
  async updateProject(id: string, payload: { projectName?: string; description?: string; referenceWidthMeters?: number | null }) {
    const { data } = await apiClient.patch(`/projects/${id}`, payload);
    return data.data as Project;
  },
  async deleteProject(id: string) {
    const { data } = await apiClient.delete(`/projects/${id}`);
    return data.data;
  },
  async uploadBlueprint(
    formData: FormData,
    opts?: { onProgress?: (pct: number) => void; signal?: AbortSignal }
  ) {
    const { data } = await apiClient.post('/blueprints/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      signal: opts?.signal,
      timeout: 120000,
      onUploadProgress: (evt) => {
        if (opts?.onProgress && evt.total) {
          opts.onProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      },
    });
    return data.data as { project: Project; blueprint: Project['blueprint']; storageProvider: string };
  },
  async startReconstruction(projectId: string) {
    const { data } = await apiClient.post(`/reconstruction/${projectId}/start`);
    return data.data as { job: ProcessingJob; queueMode: string };
  },
  async retryReconstruction(projectId: string) {
    const { data } = await apiClient.post(`/reconstruction/${projectId}/retry`);
    return data.data as { job: ProcessingJob; queueMode: string };
  },
  async getReconstructionStatus(projectId: string) {
    const { data } = await apiClient.get(`/reconstruction/${projectId}/status`);
    return data.data as { projectStatus: string; job: ProcessingJob | null; queueMode: string };
  },
  async getReconstructionResult(projectId: string) {
    const { data } = await apiClient.get(`/reconstruction/${projectId}/result`);
    return data.data as {
      structuralJSON: StructuralReconstruction;
      measuredDimensions: Record<string, unknown>;
      estimatedDimensions: Record<string, unknown>;
      validationWarnings: WarningItem[];
      previewUrl: string;
      version: number;
    };
  },
  async getModel(projectId: string) {
    const { data } = await apiClient.get(`/models/${projectId}`);
    return data.data as GeneratedModelRecord;
  },
  async getWalkthrough(projectId: string) {
    const { data } = await apiClient.get(`/walkthrough/${projectId}`);
    return data.data as WalkthroughPayload;
  },
};

/**
 * Subscribe to authenticated Server-Sent Events (SSE) using fetch ReadableStream
 * so Clerk Bearer tokens / dev headers are cleanly forwarded.
 */
export function connectReconstructionSSE(
  projectId: string,
  handlers: {
    onSnapshot?: (payload: { projectStatus: string; job: ProcessingJob | null }) => void;
    onProgress?: (payload: Record<string, unknown>) => void;
    onError?: (err: Error) => void;
  }
): () => void {
  const controller = new AbortController();
  let stopped = false;

  (async () => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${API_BASE_URL}/reconstruction/${projectId}/events`, {
        method: 'GET',
        headers: { ...headers, Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`SSE stream failed (HTTP ${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';
        for (const frame of frames) {
          if (!frame.trim() || frame.startsWith(':')) continue;
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          if (!dataLines.length) continue;
          try {
            const parsed = JSON.parse(dataLines.join('\n'));
            if (eventName === 'snapshot') handlers.onSnapshot?.(parsed);
            else if (eventName === 'progress') handlers.onProgress?.(parsed);
          } catch {
            // ignore malformed frame
          }
        }
      }
    } catch (err) {
      if (!stopped && (err as Error).name !== 'AbortError') {
        handlers.onError?.(err as Error);
      }
    }
  })();

  return () => {
    stopped = true;
    controller.abort();
  };
}
