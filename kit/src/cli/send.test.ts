import { makeApiKey, readToken } from "./apiKey.fixture.js";
import { API_KEY_VARIABLE, readApiKey } from "./publish.js";
import { captureLog, sha256, startRegistry } from "./registry.fixture.js";
import { send } from "./send.js";

import { describe, expect, it } from "vitest";

const request = {
  method: "PUT",
  path: "/v1/plugin/version/messages",
  scope: "narrative:plugin:messages:write",
} as const;

describe("send", () => {
  it("signs the body for the permission of the route, and returns the answer", async () => {
    const apiKey = makeApiKey();
    const registry = await startRegistry([{ status: 204 }]);

    const answer = await send(registry.url, { ...request, body: "{}" }, readApiKey({ [API_KEY_VARIABLE]: apiKey.pem }));

    expect(answer).toEqual({ status: 204, body: "" });
    const [received] = registry.requests;
    expect(received).toMatchObject({ method: "PUT", url: "/v1/plugin/version/messages", body: "{}" });
    expect(received!.headers["content-type"]).toBe("application/json");
    const token = received!.headers.authorization!.replace(/^Bearer /, "");
    expect(readToken(token, apiKey.publicKey).claims).toMatchObject({
      aud: "publish-narrative-engine-plugin",
      scope: "narrative:plugin:messages:write",
      bodySHA256: sha256("{}"),
    });
  });

  it("signs no bytes for a read, which sends no body", async () => {
    const apiKey = makeApiKey();
    const registry = await startRegistry([{ status: 200, body: "[]" }]);

    const read = {
      method: "GET",
      path: "/v1/plugin/versions/checksums",
      scope: "narrative:plugin:checksums:read",
    } as const;
    expect(await send(registry.url, read, readApiKey({ [API_KEY_VARIABLE]: apiKey.pem }))).toMatchObject({
      body: "[]",
    });

    const [received] = registry.requests;
    expect(received!.headers["content-type"]).toBeUndefined();
    const token = received!.headers.authorization!.replace(/^Bearer /, "");
    expect(readToken(token, apiKey.publicKey).claims).toMatchObject({
      scope: "narrative:plugin:checksums:read",
      bodySHA256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    });
  });

  it("follows an address with or without a final slash", async () => {
    const registry = await startRegistry([{ status: 204 }]);

    await send(`${registry.url}/relay/`, request);
    await send(`${registry.url}/relay`, request);

    expect(registry.requests.map(({ url }) => url)).toEqual([
      "/relay/v1/plugin/version/messages",
      "/relay/v1/plugin/version/messages",
    ]);
  });

  it("returns a redirect as the answer, and follows it nowhere", async () => {
    const registry = await startRegistry([
      { status: 303, headers: { location: "/sign-in" } },
      { status: 200, body: "<h1>Sign in</h1>" },
    ]);

    expect(await send(registry.url, { ...request, body: "{}" })).toEqual({ status: 303, body: "" });
    expect(registry.requests).toHaveLength(1);
  });

  it("waits the seconds of a 429, then sends again with a new token", async () => {
    const apiKey = makeApiKey();
    const registry = await startRegistry([{ status: 429, headers: { "retry-after": "1" } }, { status: 204 }]);
    const log = captureLog();

    const started = Date.now();
    const answer = await send(registry.url, { ...request, body: "{}" }, readApiKey({ [API_KEY_VARIABLE]: apiKey.pem }));

    expect(answer.status).toBe(204);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
    expect(log).toHaveBeenCalledWith("The registry asks to wait 1 s before PUT /v1/plugin/version/messages again.");
    const [first, second] = registry.requests.map(
      ({ headers }) =>
        readToken(headers.authorization!.replace(/^Bearer /, ""), apiKey.publicKey).claims as { iat: number }
    );
    expect(second!.iat).toBeGreaterThan(first!.iat);
  });

  it("returns the 429 after three waits", async () => {
    const registry = await startRegistry([{ status: 429, body: "slow down", headers: { "retry-after": "0" } }]);
    captureLog();

    expect(await send(registry.url, request)).toEqual({ status: 429, body: "slow down" });
    expect(registry.requests).toHaveLength(4);
  });

  it.each<{ name: string; headers: Record<string, string> }>([
    { name: "no Retry-After", headers: {} },
    { name: "a date in Retry-After", headers: { "retry-after": "Wed, 09 Dec 2026 12:00:00 GMT" } },
  ])("returns at once a 429 with $name", async ({ headers }) => {
    const registry = await startRegistry([{ status: 429, headers }]);

    expect(await send(registry.url, request)).toMatchObject({ status: 429 });
    expect(registry.requests).toHaveLength(1);
  });
});
