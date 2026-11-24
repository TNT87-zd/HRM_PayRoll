export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export const SESSION_EXPIRED = 'hrm:session-expired';
type RequestOptions = Omit<RequestInit, 'body'> & { body?: unknown; auth?: boolean };

/** Same-origin cookies only. Auth screens opt out of global 401 handling. */
export async function requestJSON<T>(path: string, { body, auth = true, headers, ...options }: RequestOptions = {}): Promise<T> {
  const requestHeaders = new Headers(headers);
  if (body !== undefined && !requestHeaders.has('Content-Type')) requestHeaders.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(path, {
      ...options, credentials: 'same-origin', cache: 'no-store',
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new ApiError('Không kết nối được máy chủ. Kiểm tra kết nối và thử lại.', 0);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && auth) window.dispatchEvent(new Event(SESSION_EXPIRED));
    const detail = typeof result?.detail === 'string' ? result.detail : response.status === 422
      ? 'Thông tin chưa hợp lệ. Kiểm tra các trường và thử lại.' : 'Không thể xử lý yêu cầu. Vui lòng thử lại.';
    throw new ApiError(detail, response.status);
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
