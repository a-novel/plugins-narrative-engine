import { makeApiKey, readToken } from "./apiKey.fixture.js";
import { readPlugin } from "./folder.js";
import { API_KEY_VARIABLE, readApiKey } from "./publish.js";
import { type Received, type Reply, sha256, startRegistry } from "./registry.fixture.js";
import { SAMPLE } from "./sample.fixture.js";
import { signAgain } from "./signAgain.js";

import { describe, expect, it } from "vitest";

const CUTOFF = "2026-12-09T12:00:00Z";

/** A version as the registry lists it, published on the day it names. */
const listed = (plugin: string, version: string, day: string, migrationChecksum?: string) => ({
  plugin,
  version,
  uiChecksum: sha256(`${plugin}@${version}`),
  ...(migrationChecksum && { migrationChecksum }),
  publishedAt: `2026-12-${day}T08:15:30.123456Z`,
});

/**
 * Answers the reads of the list from pages of `pages`, by the offset each read names, and every
 * write of proofs with `written`.
 */
const registryOf = (pages: Record<number, { versions: unknown[]; total: number }>, written: Reply = { status: 204 }) =>
  startRegistry(({ method, url }: Received) => {
    if (method === "PUT") return written;

    const offset = Number(new URL(url, "http://registry").searchParams.get("offset"));
    return { status: 200, body: JSON.stringify(pages[offset] ?? { versions: [], total: 0 }) };
  });

const claims = (token: string, apiKey: ReturnType<typeof makeApiKey>) =>
  readToken(token.replace(/^Bearer /, ""), apiKey.publicKey).claims as Record<string, unknown>;

describe("signAgain", () => {
  it("signs again with the new key each release of the plugin published before the cutoff, from the stored digests", async () => {
    const apiKey = makeApiKey();
    const migrated = sha256("a migration");
    // A version published during the read moves the list by one: the second page repeats the
    // last version of the first.
    const registry = await registryOf({
      0: { versions: [listed("sample", "1.0.0", "01"), listed("other", "1.0.0", "01")], total: 5 },
      2: { versions: [listed("other", "1.0.0", "01"), listed("sample", "1.1.0", "02", migrated)], total: 6 },
      4: { versions: [listed("sample", "1.2.0-dev.1", "03"), listed("sample", "1.2.0", "10")], total: 6 },
    });

    const result = await signAgain(readPlugin(SAMPLE), {
      url: registry.url,
      cutoff: CUTOFF,
      apiKey: readApiKey({ [API_KEY_VARIABLE]: apiKey.pem })!,
    });

    expect(result).toEqual({ signed: ["1.0.0", "1.1.0"], prereleases: ["1.2.0-dev.1"], late: ["1.2.0"] });

    const reads = registry.requests.filter(({ method }) => method === "GET");
    expect(reads.map(({ url }) => url)).toEqual([
      "/v1/plugin/versions/checksums?limit=500&offset=0",
      "/v1/plugin/versions/checksums?limit=500&offset=2",
      "/v1/plugin/versions/checksums?limit=500&offset=4",
    ]);
    for (const { headers } of reads) {
      expect(claims(headers.authorization!, apiKey)).toMatchObject({
        scope: "narrative:plugin:checksums:read",
        bodySHA256: sha256(""),
      });
    }

    const [write, ...others] = registry.requests.filter(({ method }) => method === "PUT");
    expect(others).toEqual([]);
    expect(write!.url).toBe("/v1/plugin/versions/proofs");
    expect(claims(write!.headers.authorization!, apiKey)).toMatchObject({
      scope: "narrative:plugin:proofs:write",
      bodySHA256: sha256(write!.body),
    });

    const { proofs } = JSON.parse(write!.body) as { proofs: { plugin: string; version: string; proof: string }[] };
    expect(proofs.map(({ plugin, version }) => `${plugin}@${version}`)).toEqual(["sample@1.0.0", "sample@1.1.0"]);
    expect(proofs.map(({ proof }) => readToken(proof, apiKey.publicKey))).toEqual([
      {
        header: { alg: "EdDSA", typ: "proof+jwt", kid: apiKey.id },
        claims: {
          aud: "publish-narrative-engine-plugin",
          iat: expect.any(Number),
          plugin: "sample",
          version: "1.0.0",
          uiSHA256: sha256("sample@1.0.0"),
        },
      },
      {
        header: { alg: "EdDSA", typ: "proof+jwt", kid: apiKey.id },
        claims: {
          aud: "publish-narrative-engine-plugin",
          iat: expect.any(Number),
          plugin: "sample",
          version: "1.1.0",
          uiSHA256: sha256("sample@1.1.0"),
          migrationSHA256: migrated,
        },
      },
    ]);

    for (const secret of apiKey.secrets) expect(JSON.stringify(registry.requests)).not.toContain(secret);
  });

  it("sends the proofs in batches of 100", async () => {
    const versions = Array.from({ length: 150 }, (_, index) => listed("sample", `1.${index}.0`, "01"));
    const registry = await registryOf({ 0: { versions, total: 150 } });

    const { signed } = await signAgain(readPlugin(SAMPLE), {
      url: registry.url,
      cutoff: CUTOFF,
      apiKey: readApiKey({ [API_KEY_VARIABLE]: makeApiKey().pem })!,
    });

    expect(signed).toHaveLength(150);
    const writes = registry.requests.filter(({ method }) => method === "PUT");
    expect(writes.map(({ body }) => (JSON.parse(body) as { proofs: unknown[] }).proofs.length)).toEqual([100, 50]);
  });

  it("sends nothing when no release comes before the cutoff", async () => {
    const registry = await registryOf({ 0: { versions: [listed("sample", "1.0.0", "10")], total: 1 } });

    const result = await signAgain(readPlugin(SAMPLE), {
      url: registry.url,
      cutoff: CUTOFF,
      apiKey: readApiKey({ [API_KEY_VARIABLE]: makeApiKey().pem })!,
    });

    expect(result).toEqual({ signed: [], prereleases: [], late: ["1.0.0"] });
    expect(registry.requests.filter(({ method }) => method === "PUT")).toEqual([]);
  });

  it.each([
    { name: "at the cutoff", published: "2026-03-01T00:00:00Z", cutoff: "2026-03-01T00:00:00Z", before: false },
    {
      name: "a microsecond before the cutoff",
      published: "2026-03-01T00:00:00Z",
      cutoff: "2026-03-01T00:00:00.000001Z",
      before: true,
    },
    {
      name: "a microsecond after the cutoff",
      published: "2026-03-01T00:00:00.000002Z",
      cutoff: "2026-03-01T00:00:00.000001Z",
      before: false,
    },
    {
      name: "at a cutoff written with more zeros",
      published: "2026-03-01T00:00:00.5Z",
      cutoff: "2026-03-01T00:00:00.500Z",
      before: false,
    },
    {
      name: "before a cutoff of another offset",
      published: "2026-02-28T22:59:59Z",
      cutoff: "2026-03-01t00:00:00+01:00",
      before: true,
    },
  ])("compares to the last digit a release published $name", async ({ published, cutoff, before }) => {
    const release = { ...listed("sample", "1.0.0", "01"), publishedAt: published };
    const registry = await registryOf({ 0: { versions: [release], total: 1 } });

    const { signed, late } = await signAgain(readPlugin(SAMPLE), {
      url: registry.url,
      cutoff,
      apiKey: readApiKey({ [API_KEY_VARIABLE]: makeApiKey().pem })!,
    });

    expect({ signed, late }).toEqual(before ? { signed: ["1.0.0"], late: [] } : { signed: [], late: ["1.0.0"] });
    expect(registry.requests.filter(({ method }) => method === "PUT")).toHaveLength(before ? 1 : 0);
  });

  it("refuses a list whose release names no instant, before any write", async () => {
    const release = { ...listed("sample", "1.0.0", "01"), publishedAt: "0000" };
    const registry = await registryOf({ 0: { versions: [listed("sample", "1.1.0", "01"), release], total: 2 } });

    await expect(
      signAgain(readPlugin(SAMPLE), {
        url: registry.url,
        cutoff: CUTOFF,
        apiKey: readApiKey({ [API_KEY_VARIABLE]: makeApiKey().pem })!,
      })
    ).rejects.toThrow(new Error("The publication of 1.0.0 is an RFC 3339 instant, as 2026-12-09T12:00:00Z: 0000"));
    expect(registry.requests.filter(({ method }) => method === "PUT")).toEqual([]);
  });

  it.each([
    "yesterday",
    "2026-12-09",
    "2026-12-09 12:00:00Z",
    "2026-12-09T12:00:00",
    "2026-13-09T12:00:00Z",
    "2026-02-29T00:30:00Z",
    "2026-12-09T24:00:00Z",
    "2026-12-09T12:60:00Z",
    "2026-12-31T23:59:60Z",
    "2026-12-09T12:00:00+24:00",
  ])("refuses the cutoff %j before any request", async (cutoff) => {
    const registry = await registryOf({});

    await expect(
      signAgain(readPlugin(SAMPLE), {
        url: registry.url,
        cutoff,
        apiKey: readApiKey({ [API_KEY_VARIABLE]: makeApiKey().pem })!,
      })
    ).rejects.toThrow(new Error(`The cutoff is an RFC 3339 instant, as 2026-12-09T12:00:00Z: ${cutoff}`));
    expect(registry.requests).toEqual([]);
  });

  it("stops at an empty page, whatever total the list reported", async () => {
    const registry = await registryOf({ 0: { versions: [listed("sample", "1.0.0", "01")], total: 3 } });

    const { signed } = await signAgain(readPlugin(SAMPLE), {
      url: registry.url,
      cutoff: CUTOFF,
      apiKey: readApiKey({ [API_KEY_VARIABLE]: makeApiKey().pem })!,
    });

    expect(signed).toEqual(["1.0.0"]);
    expect(registry.requests.filter(({ method }) => method === "GET")).toHaveLength(2);
  });

  // A 200 is no write: a page in front of the registry answers so.
  it.each([
    { status: 422, body: '{"field":"proofs[0].proof"}' },
    { status: 200, body: "<h1>Sign in</h1>" },
  ])("fails when the registry does not take the proofs, with its answer: $status", async ({ status, body }) => {
    const registry = await registryOf(
      { 0: { versions: [listed("sample", "1.0.0", "01")], total: 1 } },
      { status, body }
    );

    await expect(
      signAgain(readPlugin(SAMPLE), {
        url: registry.url,
        cutoff: CUTOFF,
        apiKey: readApiKey({ [API_KEY_VARIABLE]: makeApiKey().pem })!,
      })
    ).rejects.toThrow(new Error(`The registry answered ${status}: ${body}`));
  });

  it("fails when the registry refuses the read of the list", async () => {
    const registry = await startRegistry([{ status: 401 }]);

    await expect(
      signAgain(readPlugin(SAMPLE), {
        url: registry.url,
        cutoff: CUTOFF,
        apiKey: readApiKey({ [API_KEY_VARIABLE]: makeApiKey().pem })!,
      })
    ).rejects.toThrow(new Error("The registry answered 401: "));
    expect(registry.requests).toHaveLength(1);
  });
});
