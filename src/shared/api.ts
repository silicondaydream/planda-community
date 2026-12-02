/** Fetch wrapper that always resolves with status + parsed JSON (status 0 = no connection). */
export async function api<T = Record<string, unknown>>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  try {
    const response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...init.headers },
    });
    const data = (await response.json().catch(() => ({}))) as T;
    return { status: response.status, data };
  } catch {
    return { status: 0, data: {} as T };
  }
}
