import type { PluginFolder } from "./folder.js";
import type { ApiKey } from "./publish.js";
import { refusal, send } from "./send.js";

/** SignAgainOptions say which registry holds the versions, which to sign again, and with what. */
export interface SignAgainOptions {
  /** The address of the registry, which the paths of its routes follow. */
  url: string;
  /** The instant, in RFC 3339, before which a release was published to be signed again. */
  cutoff: string;
  /** The API key that signs the new proofs and the requests. */
  apiKey: ApiKey;
}

/** What signing again did with each version of the plugin the registry holds. */
export interface SignedAgain {
  /** The releases signed again. */
  signed: string[];
  /** The prereleases, left as they are. */
  prereleases: string[];
  /** The releases published at or after the cutoff, left as they are. */
  late: string[];
}

/** One version as the registry lists it, with the digests of its stored modules. */
interface Checksums {
  plugin: string;
  version: string;
  uiChecksum: string;
  migrationChecksum?: string;
  publishedAt: string;
}

/**
 * An instant of RFC 3339 with every digit of its fraction, where `Date` keeps milliseconds alone.
 */
interface Instant {
  /** The whole second, in milliseconds since the epoch. */
  second: number;
  /** The digits of the fraction, without the zeros that end it, so their text sorts as they do. */
  fraction: string;
}

// A date-time of RFC 3339, section 5.6: the date and time to the second, the fraction, the offset.
const INSTANT = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
// The most versions one page of the list holds, and one write of proofs takes.
const PAGE = 500;
const BATCH = 100;

/**
 * Signs again, with the API key it is given, the releases of a plugin that the registry received
 * before a cutoff. Each new proof carries the digests of the modules the registry stores: signing
 * again trusts the registry's copy of the code (a-novel/.github#617). The proofs go in batches of
 * 100, each written whole or not at all.
 *
 * @returns The versions signed again, and those left out: the prereleases, and the releases
 *   published at or after the cutoff.
 * @throws When the cutoff is no RFC 3339 instant, before any request. When the registry lists a
 *   release whose publication is none, before any write. When the registry refuses a request, and
 *   when it does not answer.
 */
export async function signAgain(plugin: PluginFolder, { url, cutoff, apiKey }: SignAgainOptions): Promise<SignedAgain> {
  const end = readInstant("The cutoff", cutoff);

  const versions = (await listChecksums(url, apiKey)).filter((listed) => listed.plugin === plugin.name);
  const prereleases = versions.filter(({ version }) => version.includes("-"));
  const releases = versions.filter(({ version }) => !version.includes("-"));
  const { signed = [], late = [] } = Object.groupBy(releases, ({ version, publishedAt }) =>
    isBefore(readInstant(`The publication of ${version}`, publishedAt), end) ? "signed" : "late"
  );

  for (let start = 0; start < signed.length; start += BATCH) {
    const proofs = signed.slice(start, start + BATCH).map(({ version, uiChecksum, migrationChecksum }) => ({
      plugin: plugin.name,
      version,
      proof: apiKey.signProof({
        plugin: plugin.name,
        version,
        uiSHA256: uiChecksum,
        migrationSHA256: migrationChecksum,
      }),
    }));
    const body = JSON.stringify({ proofs });

    const answer = await send(
      url,
      { method: "PUT", path: "/v1/plugin/versions/proofs", scope: "narrative:plugin:proofs:write", body },
      apiKey
    );
    if (answer.status !== 204) throw refusal(answer);
  }

  const names = (listed: Checksums[]) => listed.map(({ version }) => version);
  return { signed: names(signed), prereleases: names(prereleases), late: names(late) };
}

/**
 * Reads an instant of RFC 3339, whose letters the RFC takes in either case, and refuses a date or a
 * time that does not exist (section 5.7). It also refuses a leap second, which the RFC allows:
 * `Date` has none, and neither has the clock of the registry.
 */
function readInstant(name: string, text: string): Instant {
  const [, local = "", fraction = "", offset = ""] = INSTANT.exec(text.toUpperCase()) ?? [];
  const read = new Date(`${local}Z`);
  // Date rolls February 30 and the hour 24 into the next day, so only a real time reads back as written.
  if (Number.isNaN(read.getTime()) || !read.toISOString().startsWith(local)) {
    throw new Error(`${name} is an RFC 3339 instant, as 2026-12-09T12:00:00Z: ${text}`);
  }

  return { second: Date.parse(`${local}${offset}`), fraction: fraction.replace(/0+$/, "") };
}

/** Whether an instant comes before another, to the last digit of both. */
function isBefore(instant: Instant, other: Instant): boolean {
  return instant.second === other.second ? instant.fraction < other.fraction : instant.second < other.second;
}

/**
 * Reads every version the registry holds, page after page. A version published during the read can
 * make a page repeat one already read, never skip one, so the list keeps one entry per plugin and
 * version: the proofs route refuses a version named twice.
 */
async function listChecksums(url: string, apiKey: ApiKey): Promise<Checksums[]> {
  const listed = new Map<string, Checksums>();

  for (let offset = 0, total = 1; offset < total;) {
    const path = `/v1/plugin/versions/checksums?limit=${PAGE}&offset=${offset}`;
    const answer = await send(url, { method: "GET", path, scope: "narrative:plugin:checksums:read" }, apiKey);
    if (answer.status !== 200) throw refusal(answer);

    const page = JSON.parse(answer.body) as { versions: Checksums[]; total: number };
    for (const version of page.versions) listed.set(`${version.plugin}@${version.version}`, version);
    // A page past the end is empty, and reports a total of 0.
    offset += page.versions.length;
    total = page.versions.length === 0 ? 0 : page.total;
  }

  return [...listed.values()];
}
