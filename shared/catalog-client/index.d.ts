export interface ClientOptions {
  apiBaseUrl: string;
  origin?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  allowInsecureLocalhost?: boolean;
}

export interface RequestOptions {
  timeoutMs?: number;
  method?: string;
  json?: unknown;
  body?: BodyInit;
  headers?: HeadersInit;
  signal?: AbortSignal;
  credentials?: RequestCredentials;
  cache?: RequestCache;
  responseType?: "json" | "blob";
}

export interface SessionData {
  user_id: string;
  username: string;
  display_name: string;
  csrf_token: string;
  is_owner: boolean;
  permissions: string[];
}

export class ApiError extends Error {
  status: number;
  code: string;
  requestId: string | null;
  constructor(message: string, details?: {status?: number; code?: string; requestId?: string | null});
}

export interface ApiRequest {
  (path: string, options: RequestOptions & {responseType: "blob"}): Promise<Blob | undefined>;
  <T = unknown>(path: string, options?: RequestOptions & {responseType?: "json"}): Promise<T>;
}

export function createApiTransport(options: ClientOptions): ApiRequest;

export function createPublicClient(options: ClientOptions): Readonly<{
  read<T = unknown>(path: string, options?: {signal?: AbortSignal}): Promise<T>;
  health(options?: {signal?: AbortSignal}): Promise<{status: "ok"; service: string}>;
}>;

/** Browser management uses HttpOnly cookies; do not reuse it as native token authentication. */
export function createBrowserAdminClient(options: ClientOptions): Readonly<{
  request(path: string, options: Omit<RequestOptions, "credentials" | "cache"> & {responseType: "blob"}): Promise<Blob | undefined>;
  request<T = unknown>(path: string, options?: Omit<RequestOptions, "credentials" | "cache"> & {responseType?: "json"}): Promise<T>;
  login(username: string, password: string, options?: {signal?: AbortSignal}): Promise<SessionData>;
  me(options?: {signal?: AbortSignal}): Promise<SessionData>;
  logout(options?: {signal?: AbortSignal}): Promise<void>;
  clearLocalSession(): void;
}>;
