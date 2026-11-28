import type {
  AuthUser,
  DocumentFull,
  DocumentSummary,
  HealthInfo,
  JobState,
  UploadResult,
} from './types';

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiError('Нет связи с сервером. Проверьте подключение и попробуйте снова.', 0);
  }

  if (!response.ok) {
    let message = 'Что-то пошло не так. Попробуйте ещё раз.';
    try {
      const payload = (await response.json()) as { message?: string };
      if (payload?.message) message = payload.message;
    } catch {
      /* тело не JSON */
    }
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const api = {
  // ── Аккаунт ─────────────────────────────────────────────────────────────

  register(phone: string, password: string): Promise<{ user: AuthUser }> {
    return request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, password }),
    });
  },

  login(phone: string, password: string): Promise<{ user: AuthUser }> {
    return request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, password }),
    });
  },

  logout(): Promise<{ ok: boolean }> {
    return request('/api/auth/logout', { method: 'POST' });
  },

  me(): Promise<{ user: AuthUser }> {
    return request('/api/auth/me');
  },

  health(): Promise<HealthInfo> {
    return request<HealthInfo>('/api/health');
  },

  async upload(file: File): Promise<UploadResult> {
    const form = new FormData();
    form.append('file', file);
    return request<UploadResult>('/api/upload', { method: 'POST', body: form });
  },

  startRewrite(text: string, title?: string): Promise<{ jobId: string; total: number }> {
    return request('/api/rewrite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, title }),
    });
  },

  job(id: string): Promise<JobState> {
    return request<JobState>(`/api/rewrite/${id}`);
  },

  cancelJob(id: string): Promise<{ ok: boolean }> {
    return request(`/api/rewrite/${id}/cancel`, { method: 'POST' });
  },

  async listDocuments(): Promise<DocumentSummary[]> {
    const payload = await request<{ documents: DocumentSummary[] }>('/api/documents');
    return payload.documents;
  },

  getDocument(id: string): Promise<DocumentFull> {
    return request<DocumentFull>(`/api/documents/${id}`);
  },

  updateDocument(id: string, patch: { title?: string; result?: string }): Promise<DocumentFull> {
    return request<DocumentFull>(`/api/documents/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  deleteDocument(id: string): Promise<{ ok: boolean }> {
    return request(`/api/documents/${id}`, { method: 'DELETE' });
  },

  docxUrl(id: string): string {
    return `/api/documents/${id}/docx`;
  },
};

export { ApiError };
