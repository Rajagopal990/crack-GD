const trimTrailingSlash = (value: string) => value.replace(/\/+$/, '');

const resolveApiBase = () => {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (configured) return trimTrailingSlash(configured);
  if (typeof window === 'undefined') return 'http://127.0.0.1:5000';
  const { protocol, hostname } = window.location;
  return `${protocol}//${hostname}:5000`;
};

const API_BASE = resolveApiBase();
const API_TIMEOUT_MS = 20000;

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      signal: controller.signal,
      ...options,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) {
      throw new Error(data.message || 'Request failed');
    }
    return data as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error(`Request timed out after ${Math.round(API_TIMEOUT_MS / 1000)} seconds`);
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export { API_BASE, request };
