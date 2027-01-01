import { makeApiKey, readToken } from "./apiKey.fixture.js";
import { readPlugin } from "./folder.js";
import { sendMessages } from "./messages.js";
import { API_KEY_VARIABLE, readApiKey } from "./publish.js";
import { sha256, startRegistry } from "./registry.fixture.js";
import { SAMPLE, copySample } from "./sample.fixture.js";

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("node:timers/promises", { spy: true });

const read = (file: string) => readFileSync(join(SAMPLE, file), "utf8");

/** Reads the claims of the request token a request carried, verified against the API key. */
const claims = (authorization: string | undefined, apiKey: ReturnType<typeof makeApiKey>) =>
  readToken(authorization!.replace(/^Bearer /, ""), apiKey.publicKey).claims as Record<string, unknown>;

describe("sendMessages", () => {
  it("sends every language of the current version, signed for the route", async () => {
    const apiKey = makeApiKey();
    const registry = await startRegistry([{ status: 204 }]);
    const plugin = readPlugin(SAMPLE);

    const sent = await sendMessages(plugin, {
      url: registry.url,
      apiKey: readApiKey({ [API_KEY_VARIABLE]: apiKey.pem }),
    });

    expect(sent).toEqual(["en", "fr"]);
    expect(registry.requests).toHaveLength(1);
    const [received] = registry.requests;
    expect(received).toMatchObject({ method: "PUT", url: "/v1/plugin/version/messages" });
    expect(JSON.parse(received!.body)).toEqual({
      plugin: "sample",
      version: "1.1.0",
      languages: plugin.versions.at(-1)!.languages,
    });
    expect(claims(received!.headers.authorization, apiKey)).toMatchObject({
      aud: "publish-narrative-engine-plugin",
      scope: "narrative:plugin:messages:write",
      bodySHA256: sha256(received!.body),
    });

    for (const secret of apiKey.secrets) expect(JSON.stringify(received)).not.toContain(secret);
  });

  it("sends the languages of a past version from the folder of that version alone", async () => {
    const registry = await startRegistry([{ status: 204 }]);
    const corrected = read("i18n/1.0.0/fr.json").replace('"title": "Exemple"', '"title": "Exemple corrigé"');

    await sendMessages(readPlugin(copySample({ "i18n/1.0.0/fr.json": corrected })), {
      url: registry.url,
      version: "1.0.0",
    });

    const body = JSON.parse(registry.requests[0]!.body);
    expect(body).toMatchObject({ plugin: "sample", version: "1.0.0" });
    expect(body.languages.fr).toEqual(JSON.parse(corrected));
    expect(body.languages.en).toEqual(JSON.parse(read("i18n/1.0.0/en.json")));
  });

  it("sends no credential without an API key", async () => {
    const registry = await startRegistry([{ status: 204 }]);

    await sendMessages(readPlugin(SAMPLE), { url: registry.url });

    expect(registry.requests[0]!.headers.authorization).toBeUndefined();
  });

  it.each<{ name: string; files: Record<string, string>; problems: string[] }>([
    {
      name: "a language that lacks a key of the version's English",
      files: { "i18n/1.0.0/fr.json": read("i18n/1.0.0/fr.json").replace(',\n    "add": "Ajouter le temps fort"', "") },
      problems: ["i18n/1.0.0/fr.json: /messages/add: the translation is missing."],
    },
    {
      name: "a language not named after the canonical spelling of its tag",
      files: { "i18n/1.0.0/fr_FR.json": read("i18n/1.0.0/fr.json") },
      problems: [
        'i18n/1.0.0/fr_FR.json: a language file is named after the canonical spelling of its BCP 47 tag, such as "fr-FR".',
      ],
    },
    {
      name: "a manifest whose key the version's English lacks",
      files: {
        "versions/1.0.0.yaml": read("versions/1.0.0.yaml").replace("name: exports.beats", "name: exports.scenes"),
      },
      problems: ['versions/1.0.0.yaml: /exports/beats/name: "exports.scenes" is not a key of the English messages.'],
    },
  ])("refuses $name before any request", async ({ files, problems }) => {
    const registry = await startRegistry([{ status: 204 }]);

    await expect(sendMessages(readPlugin(copySample(files)), { url: registry.url, version: "1.0.0" })).rejects.toThrow(
      new Error(problems.join("\n"))
    );
    expect(registry.requests).toEqual([]);
  });

  it("refuses a version the folder does not hold before any request", async () => {
    const registry = await startRegistry([{ status: 204 }]);

    await expect(sendMessages(readPlugin(SAMPLE), { url: registry.url, version: "0.9.0" })).rejects.toThrow(
      new Error("versions/0.9.0.yaml: the plugin has no such version.")
    );
    expect(registry.requests).toEqual([]);
  });

  it("signs the request again in the next second and sends it once more after a 409", async () => {
    const apiKey = makeApiKey();
    const registry = await startRegistry([{ status: 409 }, { status: 204 }]);

    await sendMessages(readPlugin(SAMPLE), {
      url: registry.url,
      apiKey: readApiKey({ [API_KEY_VARIABLE]: apiKey.pem }),
    });

    expect(registry.requests).toHaveLength(2);
    const [first, second] = registry.requests;
    expect(second!.body).toBe(first!.body);
    const iat = (received: typeof first) => claims(received!.headers.authorization, apiKey).iat as number;
    expect(iat(second)).toBeGreaterThan(iat(first));
  });

  it("waits out the rest of the second when its timer wakes before the next one", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-09T12:00:00.900Z") });
    onTestFinished(() => void vi.useRealTimers());
    // The first timer wakes one millisecond early.
    const wake = (after: number) => void vi.setSystemTime(Date.now() + after);
    vi.mocked(setTimeout)
      .mockImplementationOnce(async (delay) => wake(delay! - 1))
      .mockImplementationOnce(async (delay) => wake(delay!));
    const apiKey = makeApiKey();
    const registry = await startRegistry([{ status: 409 }, { status: 204 }]);

    await sendMessages(readPlugin(SAMPLE), {
      url: registry.url,
      apiKey: readApiKey({ [API_KEY_VARIABLE]: apiKey.pem }),
    });

    const signed = registry.requests.map(({ headers }) => claims(headers.authorization, apiKey).iat);
    expect(signed).toEqual([Date.parse("2026-12-09T12:00:00Z") / 1000, Date.parse("2026-12-09T12:00:01Z") / 1000]);
  });

  it("fails when the registry answers 409 again", async () => {
    const registry = await startRegistry([{ status: 409, body: "stale" }]);

    await expect(sendMessages(readPlugin(SAMPLE), { url: registry.url })).rejects.toThrow(
      new Error("The registry answered 409: stale")
    );
    expect(registry.requests).toHaveLength(2);
  });

  it("names the version the registry does not hold", async () => {
    const registry = await startRegistry([{ status: 404 }]);

    await expect(sendMessages(readPlugin(SAMPLE), { url: registry.url, version: "1.0.0" })).rejects.toThrow(
      new Error("The registry holds no sample@1.0.0.")
    );
  });

  // A 200 is no write: a page in front of the registry answers so.
  it.each([
    { status: 422, body: '{"field":"languages[fr].title"}' },
    { status: 200, body: "<h1>Sign in</h1>" },
  ])("fails on any other answer, with its status and its body: $status", async ({ status, body }) => {
    const registry = await startRegistry([{ status, body }]);

    await expect(sendMessages(readPlugin(SAMPLE), { url: registry.url })).rejects.toThrow(
      new Error(`The registry answered ${status}: ${body}`)
    );
  });
});
