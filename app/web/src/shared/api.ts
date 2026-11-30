export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail?: unknown,
  ) {
    super(message);
  }
}

export const SESSION_EXPIRED = 'hrm:session-expired';

type RequestOptions = Omit<RequestInit, 'body'> & { body?: unknown; auth?: boolean };

function extractErrorDetail(result: unknown, status: number): string {
  const payload = result as { detail?: unknown } | null;
  const detail = payload?.detail;
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    return detail
      .map((item) => {
        const entry = item as { loc?: unknown[]; msg?: string };
        const field = Array.isArray(entry.loc) ? String(entry.loc[entry.loc.length - 1] ?? '') : '';
        return field ? `${field}: ${entry.msg ?? 'không hợp lệ'}` : entry.msg ?? 'Thông tin chưa hợp lệ';
      })
      .join('; ');
  }
  if (detail && typeof detail === 'object') {
    const obj = detail as { message?: string; code?: string };
    if (obj.message) return obj.message;
    if (obj.code) return obj.code;
  }
  return status === 422
    ? 'Thông tin chưa hợp lệ. Kiểm tra các trường và thử lại.'
    : 'Không thể xử lý yêu cầu. Vui lòng thử lại.';
}

/** Same-origin cookies only. Auth screens opt out of global 401 handling. */
export async function requestJSON<T>(
  path: string,
  { body, auth = true, headers, ...options }: RequestOptions = {},
): Promise<T> {
  const requestHeaders = new Headers(headers);
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isFormData && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json');
  }
  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: requestHeaders,
      body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new ApiError('Không kết nối được máy chủ. Kiểm tra kết nối và thử lại.', 0);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && auth) window.dispatchEvent(new Event(SESSION_EXPIRED));
    throw new ApiError(extractErrorDetail(result, response.status), response.status, result);
  }
  return result as T;
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Có lỗi xảy ra. Vui lòng thử lại.';
}

export function websocketURL(path = '/ws/events') {
  const url = new URL(path, window.location.origin);
  url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

export function createIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `key-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
