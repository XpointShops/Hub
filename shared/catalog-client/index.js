/** Shared by the web catalog, browser administration and a future packaged app.
 * No DOM, framework, browser storage, Google service or native plugin is required.
 */

export class ApiError extends Error {
  constructor(message, { status = 0, code = "REQUEST_FAILED", requestId = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function apiRoot({ apiBaseUrl, origin, allowInsecureLocalhost = false }) {
  if (typeof apiBaseUrl !== "string" || !apiBaseUrl.trim()) {
    throw new TypeError("apiBaseUrl is required; no production hostname is hard-coded");
  }
  const url = new URL(apiBaseUrl, origin);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(allowInsecureLocalhost && local && url.protocol === "http:")) {
    throw new TypeError("API requires HTTPS; plain HTTP is allowed only for explicit localhost development");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError("API URL must not contain credentials, query parameters or fragments");
  }
  url.pathname = url.pathname.replace(/\/+$/, "") + "/";
  return url;
}

export function createApiTransport(options) {
  const root = apiRoot(options);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15000;
  if (typeof fetchImpl !== "function") throw new TypeError("A Fetch-compatible transport is required");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) {
    throw new TypeError("timeoutMs must be an integer between 1 and 120000");
  }

  return async function request(path, {
    method = "GET", json, body, headers: suppliedHeaders, signal,
    credentials = "omit", cache = "no-store", responseType = "json",
    timeoutMs: requestTimeoutMs = timeoutMs,
  } = {}) {
    if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1 || requestTimeoutMs > 240000) {
      throw new TypeError("Request timeoutMs must be an integer between 1 and 240000");
    }
    if (!["json", "blob"].includes(responseType)) throw new TypeError("Unsupported responseType");
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
      throw new TypeError("Request path must be relative to the versioned API root");
    }
    const url = new URL(path.slice(1), root);
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname) || url.hash) {
      throw new TypeError("Request cannot escape the configured API root");
    }
    if (json !== undefined && body !== undefined) throw new TypeError("Use either json or body, not both");
    const headers = new Headers(suppliedHeaders);
    headers.set("Accept", responseType === "blob" ? "application/octet-stream, text/csv" : "application/json");
    if (json !== undefined) headers.set("Content-Type", "application/json");
    const controller = new AbortController();
    let timedOut = false;
    const abort = () => controller.abort(signal?.reason);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, requestTimeoutMs);
    try {
      // Deliberately no automatic retry: a timed-out import may already have committed.
      const response = await fetchImpl(url.href, {
        method, headers, signal: controller.signal, credentials, cache,
        body: json === undefined ? body : JSON.stringify(json),
        redirect: "error",
      });
      const requestId = response.headers.get("X-Request-ID");
      if (!response.ok) {
        let message = `خطای ارتباط با سرور (${response.status})`;
        let code = "HTTP_ERROR";
        try {
          const error = await response.json();
          if (typeof error.detail === "string") message = error.detail.slice(0, 1000);
          else if (error.detail && !Array.isArray(error.detail) && typeof error.detail.message === "string") {
            message = error.detail.message.slice(0, 1000);
            if (typeof error.detail.code === "string" && /^[a-z_]{1,80}$/.test(error.detail.code)) {
              code = error.detail.code;
            }
          }
        } catch { /* Never surface raw HTML/error pages or submitted credentials. */ }
        throw new ApiError(message, { status: response.status, code, requestId });
      }
      if (response.status === 204) return undefined;
      if (responseType === "blob") return await response.blob();
      try {
        return await response.json();
      } catch (error) {
        if (controller.signal.aborted) throw error;
        throw new ApiError("پاسخ سرور قابل خواندن نیست.", { code: "INVALID_JSON", requestId });
      }
    } catch (error) {
      if (timedOut) throw new ApiError("زمان دریافت پاسخ تمام شد.", { code: "TIMEOUT" });
      if (signal?.aborted) throw new ApiError("درخواست لغو شد.", { code: "ABORTED" });
      if (error instanceof ApiError) throw error;
      throw new ApiError("ارتباط با سرور برقرار نشد.", { code: "NETWORK_ERROR" });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  };
}

export function createPublicClient(options) {
  const transport = createApiTransport(options);
  return Object.freeze({
    read(path, { signal } = {}) {
      return transport(path, { signal, credentials: "omit" });
    },
    health({ signal } = {}) {
      return transport("/health/live", { signal, credentials: "omit" });
    },
  });
}

export function createBrowserAdminClient(options) {
  const transport = createApiTransport(options);
  let csrf = null;
  const acceptSession = data => {
    if (!data || typeof data.csrf_token !== "string" || !/^[a-f0-9]{64}$/.test(data.csrf_token)) {
      csrf = null;
      throw new ApiError("پاسخ ورود معتبر نیست.", { code: "INVALID_SESSION" });
    }
    csrf = data.csrf_token;
    return data;
  };
  async function request(path, options = {}) {
    const method = (options.method ?? "GET").toUpperCase();
    const mutates = !["GET", "HEAD", "OPTIONS"].includes(method);
    const headers = new Headers(options.headers);
    if (mutates) {
      if (!csrf) throw new ApiError("ابتدا وارد شوید.", { code: "AUTH_REQUIRED", status: 401 });
      headers.set("X-CSRF-Token", csrf);
    }
    try {
      return await transport(path, {
        ...options, method, headers, credentials: "include", cache: "no-store",
      });
    } catch (error) {
      if (error.status === 401) csrf = null;
      throw error;
    }
  }
  return Object.freeze({
    request,
    async login(username, password, { signal } = {}) {
      csrf = null;
      return acceptSession(await transport("/auth/login", {
        method: "POST", json: { username, password }, signal,
        credentials: "include", cache: "no-store",
      }));
    },
    async me({ signal } = {}) {
      return acceptSession(await request("/auth/me", { signal }));
    },
    async logout({ signal } = {}) {
      try {
        await request("/auth/logout", { method: "POST", signal });
      } finally {
        csrf = null;
      }
    },
    clearLocalSession() { csrf = null; },
  });
}
