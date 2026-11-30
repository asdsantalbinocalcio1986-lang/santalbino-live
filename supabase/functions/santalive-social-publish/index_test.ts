import { allowedEvents, classifyInstagramContainerStatus, classifyMetaApiError, classifyMetaFailure, graphGet, graphPost, MetaRequestError, safeError } from "./index.ts";

Deno.test("publisher accepts exactly the approved automatic event types, including kickoff", () => {
  const expected = ["kickoff", "goal", "red", "halftime", "fulltime"];
  const actual = [...allowedEvents].sort();
  if (JSON.stringify(actual) !== JSON.stringify([...expected].sort())) {
    throw new Error("Publisher event allowlist does not match the approved event types");
  }
});

Deno.test("explicit Meta rejection is retryable", () => {
  const error = new MetaRequestError("Meta HTTP 400: rejected", "failed_retryable");
  if (classifyMetaFailure(error) !== "failed_retryable") {
    throw new Error("Expected explicit rejection to be retryable");
  }
});

Deno.test("network and unexpected failures remain unknown", () => {
  if (classifyMetaFailure(new TypeError("connection reset")) !== "unknown") {
    throw new Error("Unexpected network failure must remain unknown");
  }
  if (classifyMetaFailure(new Error("missing remote id")) !== "unknown") {
    throw new Error("Unclassified post failure must remain unknown");
  }
});

Deno.test("an ambiguous Meta outcome is never automatically retryable", () => {
  const error = new MetaRequestError("request outcome unknown", "unknown");
  if (classifyMetaFailure(error) !== "unknown") {
    throw new Error("Ambiguous Meta outcome must require reconciliation");
  }
});

Deno.test("Instagram container must be FINISHED before media_publish", () => {
  if (classifyInstagramContainerStatus("FINISHED") !== "ready") {
    throw new Error("FINISHED container should be publishable");
  }
  if (classifyInstagramContainerStatus(undefined) !== "pending") {
    throw new Error("Missing status must never be treated as ready");
  }
  if (classifyInstagramContainerStatus("IN_PROGRESS") !== "pending") {
    throw new Error("IN_PROGRESS container must continue polling");
  }
  if (classifyInstagramContainerStatus("ERROR") !== "retry_new") {
    throw new Error("ERROR container should be replaced on retry");
  }
  if (classifyInstagramContainerStatus("EXPIRED") !== "retry_new") {
    throw new Error("EXPIRED container should be replaced on retry");
  }
});

Deno.test("Graph POST uses injected transport and never needs a Facebook test page", async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async (_input, init) => {
    calls++;
    if (init?.method !== "POST") throw new Error("Expected POST");
    if (!init.signal) throw new Error("Expected a bounded request timeout");
    return new Response(JSON.stringify({ id: "mock-post-123" }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });
  };
  const result = await graphPost("mock/photos", { caption: "test" }, fakeFetch);
  if (result.id !== "mock-post-123" || calls !== 1) {
    throw new Error("Injected Meta transport was not used exactly once");
  }
});

Deno.test("Graph POST sends access token only in Authorization header", async () => {
  const token = "mock-secret-token";
  let requestUrl = "";
  let requestBody = "";
  let authorization = "";
  const fakeFetch: typeof fetch = async (input, init) => {
    requestUrl = String(input);
    requestBody = String(init?.body || "");
    authorization = new Headers(init?.headers).get("authorization") || "";
    return new Response(JSON.stringify({ id: "mock-post" }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  };
  await graphPost("mock/photos", { caption: "test", access_token: token }, fakeFetch);
  if (requestUrl.includes(token) || requestBody.includes(token)) {
    throw new Error("Access token leaked into Graph POST URL or body");
  }
  if (authorization !== `Bearer ${token}`) {
    throw new Error("Graph POST did not send the Bearer authorization header");
  }
});

Deno.test("Graph GET sends access token only in Authorization header", async () => {
  const token = "mock-secret-token";
  let requestUrl = "";
  let authorization = "";
  const fakeFetch: typeof fetch = async (input, init) => {
    requestUrl = String(input);
    authorization = new Headers(init?.headers).get("authorization") || "";
    return new Response(JSON.stringify({ id: "mock-page" }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  };
  await graphGet("mock/page", { fields: "id", access_token: token }, fakeFetch);
  if (requestUrl.includes(token)) throw new Error("Access token leaked into Graph GET URL");
  if (authorization !== `Bearer ${token}`) {
    throw new Error("Graph GET did not send the Bearer authorization header");
  }
});

Deno.test("Graph POST classifies transport failure as unknown", async () => {
  const fakeFetch: typeof fetch = async () => {
    throw new TypeError("simulated connection reset after request");
  };
  try {
    await graphPost("mock/photos", { caption: "test" }, fakeFetch);
    throw new Error("Expected the transport failure to throw");
  } catch (error) {
    if (classifyMetaFailure(error) !== "unknown") {
      throw new Error("Transport failure must require reconciliation");
    }
  }
});

Deno.test("Graph POST classifies permanent 4xx rejection as non-retryable", async () => {
  const fakeFetch: typeof fetch = async () => new Response(
    JSON.stringify({ error: { message: "invalid test payload", code: 100 } }),
    { status: 400, headers: { "Content-Type": "application/json" } }
  );
  try {
    await graphPost("mock/photos", { caption: "test" }, fakeFetch);
    throw new Error("Expected the explicit rejection to throw");
  } catch (error) {
    if (classifyMetaFailure(error) !== "failed") {
      throw new Error("Permanent Meta parameter rejection must not be retried");
    }
  }
});

Deno.test("Graph POST classifies documented Meta rate-limit codes as retryable", async () => {
  const fakeFetch: typeof fetch = async () => new Response(
    JSON.stringify({ error: { message: "rate limit reached", code: 32 } }),
    { status: 400, headers: { "Content-Type": "application/json" } }
  );
  try {
    await graphPost("mock/photos", { caption: "test" }, fakeFetch);
    throw new Error("Expected the rate-limit rejection to throw");
  } catch (error) {
    if (classifyMetaFailure(error) !== "failed_retryable") {
      throw new Error("Meta rate-limit code 32 must be safely retryable");
    }
  }
});

Deno.test("Graph POST classifies invalid access tokens as permanent failures", async () => {
  const fakeFetch: typeof fetch = async () => new Response(
    JSON.stringify({ error: { message: "invalid access token", code: 190 } }),
    { status: 400, headers: { "Content-Type": "application/json" } }
  );
  try {
    await graphPost("mock/photos", { caption: "test" }, fakeFetch);
    throw new Error("Expected the token rejection to throw");
  } catch (error) {
    if (classifyMetaFailure(error) !== "failed") {
      throw new Error("Invalid access tokens must not consume automatic retry attempts");
    }
  }
});

Deno.test("Meta API response classifier distinguishes read-only and write 5xx outcomes", () => {
  if (classifyMetaApiError({ code: 2 }, 503, true) !== "unknown") {
    throw new Error("A Meta write 5xx must remain ambiguous");
  }
  if (classifyMetaApiError({ code: 2 }, 503, false) !== "failed_retryable") {
    throw new Error("A Meta read 5xx must remain safely retryable");
  }
  if (classifyMetaApiError({ is_transient: true }, 400, true) !== "failed_retryable") {
    throw new Error("Meta is_transient errors must be retryable");
  }
});

Deno.test("error sanitizer removes access tokens and limits message size", () => {
  const message = safeError(
    new Error("Graph failed?access_token=secret-value&other=1"),
    "secret-value",
  );
  if (message.includes("secret-value") || message.includes("access_token=secret-value")) {
    throw new Error("Sensitive access token leaked through error sanitizer");
  }
  if (message.length > 300) throw new Error("Sanitized error exceeds 300 characters");
});

Deno.test("Graph POST classifies Meta server errors as unknown", async () => {
  const fakeFetch: typeof fetch = async () => new Response(
    JSON.stringify({ error: { message: "temporary server failure" } }),
    { status: 500, headers: { "Content-Type": "application/json" } }
  );
  try {
    await graphPost("mock/photos", { caption: "test" }, fakeFetch);
    throw new Error("Expected server error to throw");
  } catch (error) {
    if (classifyMetaFailure(error) !== "unknown") {
      throw new Error("Meta 5xx must require reconciliation");
    }
  }
});

Deno.test("Graph POST treats malformed responses as unknown", async () => {
  const fakeFetch: typeof fetch = async () => new Response(
    "not-json",
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
  try {
    await graphPost("mock/photos", { caption: "test" }, fakeFetch);
    throw new Error("Expected malformed response to throw");
  } catch (error) {
    if (classifyMetaFailure(error) !== "unknown") {
      throw new Error("Malformed response must require reconciliation");
    }
  }
});


Deno.test("Graph GET transport failure is retryable because reads have no publication side effect", async () => {
  const fakeFetch: typeof fetch = async () => {
    throw new TypeError("simulated read timeout");
  };
  try {
    await graphGet("mock/container", { fields: "status_code" }, fakeFetch);
    throw new Error("Expected the read transport to fail");
  } catch (error) {
    if (classifyMetaFailure(error) !== "failed_retryable") {
      throw new Error("A failed read must remain safely retryable");
    }
  }
});

Deno.test("Graph GET server error is retryable and does not become an unknown publication", async () => {
  const fakeFetch: typeof fetch = async () => new Response(
    JSON.stringify({ error: { message: "temporary read failure" } }),
    { status: 503, headers: { "Content-Type": "application/json" } }
  );
  try {
    await graphGet("mock/container", { fields: "status_code" }, fakeFetch);
    throw new Error("Expected the read server error");
  } catch (error) {
    if (classifyMetaFailure(error) !== "failed_retryable") {
      throw new Error("A read-only 5xx must remain safely retryable");
    }
  }
});

Deno.test("an already PUBLISHED Instagram container is never republished", () => {
  if (classifyInstagramContainerStatus("PUBLISHED") !== "reconcile") {
    throw new Error("PUBLISHED container must require reconciliation");
  }
});


Deno.test("Graph POST preserves safe Meta error diagnostics for a Facebook 403", async () => {
  const token = "mock-secret-token";
  const fakeFetch: typeof fetch = async (_input, init) => {
    const authorization = new Headers(init?.headers).get("authorization") || "";
    if (authorization !== `Bearer ${token}`) throw new Error("Missing test authorization");
    return new Response(JSON.stringify({
      error: {
        message: "Unsupported post request",
        type: "OAuthException",
        code: 200,
        error_subcode: 123,
        fbtrace_id: "TRACE-123",
      },
    }), { status: 403, headers: { "Content-Type": "application/json" } });
  };
  try {
    await graphPost("mock/photos", { caption: "test", access_token: token }, fakeFetch);
    throw new Error("Expected Meta to reject the mocked Facebook request");
  } catch (error) {
    const message = safeError(error, token);
    if (classifyMetaFailure(error) !== "failed") throw new Error("403 must remain a permanent rejection");
    for (const detail of ["Unsupported post request", "OAuthException", "code=200", "subcode=123", "TRACE-123"]) {
      if (!message.includes(detail)) throw new Error(`Missing diagnostic detail: ${detail}`);
    }
    if (message.includes(token)) throw new Error("Meta diagnostic leaked the access token");
  }
});
