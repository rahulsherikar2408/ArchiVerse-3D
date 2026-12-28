import axios from 'axios';
import { env } from '../config/env.js';

export async function checkAiEngineHealth() {
  try {
    const res = await axios.get(`${env.aiEngineUrl}/health`, { timeout: 4000 });
    return { reachable: true, ...res.data };
  } catch (err) {
    return { reachable: false, error: err.message };
  }
}

/**
 * Call Python FastAPI blueprint reconstruction service with multipart FormData (Node 20+ native FormData/Blob).
 */
export async function callAiReconstruct({ fileBuffer, fileName, mimeType, projectName, referenceWidthMeters, pageIndex = 0 }) {
  const form = new FormData();
  const blob = new Blob([fileBuffer], { type: mimeType || 'application/octet-stream' });
  form.append('file', blob, fileName || 'blueprint.png');
  form.append('project_name', projectName || 'Untitled House');
  form.append('page_index', String(pageIndex));
  if (referenceWidthMeters && Number.isFinite(Number(referenceWidthMeters))) {
    form.append('reference_width_meters', String(referenceWidthMeters));
  }

  const headers = {};
  if (env.aiEngineInternalToken) {
    headers['x-internal-token'] = env.aiEngineInternalToken;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.aiEngineTimeoutMs);

  try {
    const response = await fetch(`${env.aiEngineUrl}/api/v1/reconstruct`, {
      method: 'POST',
      headers,
      body: form,
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errBody = await response.json();
        detail = errBody.detail || errBody.message || detail;
      } catch {
        // leave default
      }
      const err = new Error(`AI blueprint engine rejected request: ${detail}`);
      err.statusCode = response.status >= 400 && response.status < 500 ? 422 : 502;
      throw err;
    }

    const result = await response.json();
    if (!result?.success || !result?.structuralJSON) {
      throw new Error('AI blueprint engine returned an invalid reconstruction payload.');
    }
    return result;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`AI reconstruction timed out after ${Math.round(env.aiEngineTimeoutMs / 1000)}s.`);
    }
    if (err.cause?.code === 'ECONNREFUSED') {
      throw new Error(`AI reconstruction service is unreachable at ${env.aiEngineUrl}. Start the Python FastAPI engine first.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
