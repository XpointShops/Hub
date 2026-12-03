import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, createApiTransport, createBrowserAdminClient, createPublicClient } from "../index.js";

const BASE = "https://catalog.example.invalid/api/v1";
const session = {user_id: "test-id", username: "manager", display_name: "مدیر", csrf_token: "a".repeat(64)};
const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), {status, headers});

test("module runs without a DOM and the public client never sends management cookies", async () => {
  let seen;
  const client = createPublicClient({apiBaseUrl: BASE, fetchImpl: async (url, options) => {
    seen = {url, options};
    return json({status: "ok", service: "xpoint-catalog-api"});
  }});
  assert.equal((await client.health()).status, "ok");
  assert.equal(seen.url, `${BASE}/health/live`);
  assert.equal(seen.options.credentials, "omit");
  assert.equal(seen.options.redirect, "error");
});

test("server location is injected and relative web configuration is supported", async () => {
  let seen;
  const request = createApiTransport({apiBaseUrl: "/api/v1", origin: "https://web.example.invalid", fetchImpl: async url => {
    seen = url;
    return json({ok: true});
  }});
  await request("/health/live");
  assert.equal(seen, "https://web.example.invalid/api/v1/health/live");
});

test("plain HTTP, credentials and unsafe configuration are rejected", () => {
  for (const apiBaseUrl of ["http://public.example.invalid/api/v1", "https://user:password@example.invalid/api/v1", "file:///api/v1"]) {
    assert.throws(() => createApiTransport({apiBaseUrl}), TypeError);
  }
  assert.throws(() => createApiTransport({apiBaseUrl: BASE, timeoutMs: 0}), TypeError);
  assert.doesNotThrow(() => createApiTransport({apiBaseUrl: "http://127.0.0.1:8000/api/v1", allowInsecureLocalhost: true}));
});

test("requests cannot escape the configured API or leak credentials to another host", async () => {
  let called = false;
  const request = createApiTransport({apiBaseUrl: BASE, fetchImpl: async () => {called = true; return json({});}});
  for (const path of ["https://evil.invalid", "//evil.invalid", "/../auth", "/%2e%2e/auth", "/x\\evil", "/auth/me#fragment"]) {
    await assert.rejects(request(path), TypeError);
  }
  assert.equal(called, false);
});

test("HTTP errors retain status and request ID but do not expose raw error pages", async () => {
  const request = createApiTransport({apiBaseUrl: BASE, fetchImpl: async () => json({detail: "ابتدا وارد شوید."}, 401, {"X-Request-ID": "request-123"})});
  await assert.rejects(request("/auth/me"), error => {
    assert.equal(error.status, 401);
    assert.equal(error.requestId, "request-123");
    assert.equal(error.message, "ابتدا وارد شوید.");
    return true;
  });
  const html = createApiTransport({apiBaseUrl: BASE, fetchImpl: async () => new Response("<b>internal-secret</b>", {status: 500})});
  await assert.rejects(html("/health/live"), error => !error.message.includes("internal-secret"));
});

test("invalid JSON fails explicitly and 204 responses do not require JSON", async () => {
  const request = createApiTransport({apiBaseUrl: BASE, fetchImpl: async () => new Response("not-json")});
  await assert.rejects(request("/health/live"), error => error.code === "INVALID_JSON");
  const empty = createApiTransport({apiBaseUrl: BASE, fetchImpl: async () => new Response(null, {status: 204})});
  assert.equal(await empty("/auth/logout", {method: "POST"}), undefined);
});

test("timeouts are bounded and writes are never automatically retried", async () => {
  let calls = 0;
  const request = createApiTransport({apiBaseUrl: BASE, timeoutMs: 10, fetchImpl: async (url, options) => {
    calls++;
    return new Promise((resolve, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  }});
  await assert.rejects(request("/imports/apply", {method: "POST", json: {batch_id: "test"}}), error => error.code === "TIMEOUT");
  assert.equal(calls, 1);
});

test("caller can cancel a request without depending on browser lifecycle", async () => {
  const controller = new AbortController();
  const request = createApiTransport({apiBaseUrl: BASE, fetchImpl: async (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("aborted")));
  })});
  const pending = request("/health/live", {signal: controller.signal});
  controller.abort();
  await assert.rejects(pending, error => error.code === "ABORTED");
});

test("admin session is memory-only and writes require CSRF from the actual server", async () => {
  const calls = [];
  const admin = createBrowserAdminClient({apiBaseUrl: BASE, fetchImpl: async (url, options) => {
    calls.push({url, options});
    return url.endsWith("/auth/login") ? json(session) : json({ok: true});
  }});
  await assert.rejects(admin.request("/products", {method: "POST", json: {name: "test"}}), error => error.code === "AUTH_REQUIRED");
  assert.equal(calls.length, 0);
  await admin.login("manager", "test-password-not-stored");
  await admin.request("/products", {method: "PATCH", json: {name: "test"}});
  assert.equal(calls[1].options.headers.get("X-CSRF-Token"), session.csrf_token);
  assert.equal(calls[1].options.credentials, "include");
  assert.equal(calls[1].options.cache, "no-store");
  assert.equal(calls[1].options.headers.get("Content-Type"), "application/json");
  assert.equal(calls[1].options.body, JSON.stringify({name: "test"}));
  assert.equal(Object.hasOwn(admin, "csrf"), false);
  admin.clearLocalSession();
  await assert.rejects(admin.request("/products", {method: "DELETE"}), error => error.code === "AUTH_REQUIRED");
});

test("expired login clears local mutation access and malformed sessions fail closed", async () => {
  const admin = createBrowserAdminClient({apiBaseUrl: BASE, fetchImpl: async url =>
    url.endsWith("/auth/login") ? json(session) : json({detail: "ورود معتبر نیست."}, 401)
  });
  await admin.login("manager", "test-password");
  await assert.rejects(admin.me(), error => error.status === 401);
  await assert.rejects(admin.request("/products", {method: "POST"}), error => error.code === "AUTH_REQUIRED");
  const invalid = createBrowserAdminClient({apiBaseUrl: BASE, fetchImpl: async () => json({csrf_token: "bad"})});
  await assert.rejects(invalid.me(), error => error instanceof ApiError && error.code === "INVALID_SESSION");
});

test("logout clears local session and handles the backend's empty 204 response", async () => {
  const admin = createBrowserAdminClient({apiBaseUrl: BASE, fetchImpl: async url =>
    url.endsWith("/auth/login") ? json(session) : new Response(null, {status: 204})
  });
  await admin.login("manager", "test-password");
  await admin.logout();
  await assert.rejects(admin.logout(), error => error.code === "AUTH_REQUIRED");
});

test("import validation errors retain the Persian message without reflecting validation input", async () => {
  const request = createApiTransport({apiBaseUrl: BASE, fetchImpl: async () => json({
    detail: {code: "missing_mapping", message: "نگاشت کد محصول لازم است."},
  }, 422)});
  await assert.rejects(request("/admin/imports/preview", {method: "POST"}), error => {
    assert.equal(error.code, "missing_mapping");
    assert.equal(error.message, "نگاشت کد محصول لازم است.");
    return true;
  });
  const fields = createApiTransport({apiBaseUrl: BASE, fetchImpl: async () => json({
    detail: [{input: "private-value", message: "not-for-display"}],
  }, 422)});
  await assert.rejects(fields("/auth/login"), error => !error.message.includes("private-value"));
});

test("admin file upload uses the platform multipart boundary and the existing CSRF session", async () => {
  let seen;
  const admin = createBrowserAdminClient({apiBaseUrl: BASE, fetchImpl: async (url, options) => {
    seen = options;
    return json(url.endsWith("/auth/login") ? session : {ok: true});
  }});
  await admin.login("manager", "test-password");
  const body = new FormData();
  body.set("file", new Blob(["sku,price\n001,100\n"]), "daily.csv");
  body.set("options", JSON.stringify({mode: "prices", currency: "rial"}));
  await admin.request("/admin/imports/preview", {method: "POST", body});
  assert.equal(seen.body, body);
  assert.equal(seen.headers.has("Content-Type"), false);
  assert.equal(seen.headers.get("X-CSRF-Token"), session.csrf_token);
  assert.equal(seen.credentials, "include");
});

test("private import reports can be downloaded without parsing CSV as JSON", async () => {
  const admin = createBrowserAdminClient({apiBaseUrl: BASE, fetchImpl: async url =>
    url.endsWith("/auth/login") ? json(session) : new Response("\ufeffردیف,شرح\n2,خطا\n", {
      headers: {"Content-Type": "text/csv; charset=utf-8"},
    })
  });
  await admin.login("manager", "test-password");
  const report = await admin.request("/admin/imports/test/report.csv", {responseType: "blob"});
  assert.ok(report instanceof Blob);
  assert.ok((await report.text()).includes("ردیف,شرح"));
});

test("binary requests still enforce error handling and reject unknown response formats", async () => {
  const request = createApiTransport({apiBaseUrl: BASE, fetchImpl: async () => json({detail: "ابتدا وارد شوید."}, 401)});
  await assert.rejects(request("/admin/imports/test/source", {responseType: "blob"}), error => error.status === 401);
  await assert.rejects(request("/health/live", {responseType: "html"}), TypeError);
});

test("long video requests opt into a bounded deadline without changing other requests or retrying", async () => {
  let count = 0;
  const request = createApiTransport({apiBaseUrl: BASE, fetchImpl: async () => { count += 1; return json({ok: true}); }});
  assert.deepEqual(await request("/admin/videos", {timeoutMs: 225000}), {ok: true});
  for (const timeoutMs of [0, -1, 240001, Infinity, "60000"]) {
    await assert.rejects(request("/admin/videos", {timeoutMs}), TypeError);
  }
  assert.equal(count, 1);
});
