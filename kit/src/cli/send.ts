import type { ApiKey } from "./publish.js";

import { setTimeout } from "node:timers/promises";

/** How many times a request waits out the rate of the registry before its answer stands. */
const WAITS = 3;

/** A Request names a route of the registry and what to send it. */
export interface Request {
  method: "GET" | "POST" | "PUT";
  /** The path of the route, as `/v1/plugin/version`, which follows the address of the registry. */
  path: string;
  /** The one permission the route requires, which a signed request names in its token. */
  scope: string;
  /** The JSON body. A read sends none, and its token signs no bytes. */
  body?: string;
}

/** An Answer is what the registry answered a request: its status and its body. */
export interface Answer {
  status: number;
  body: string;
}

/**
 * Sends a request to a registry and returns its answer. With an API key, each attempt signs a new
 * request token, so a request sent again after a wait carries a token that has not expired.
 *
 * A registry answers 429 to a key that sends too fast, with the seconds to wait in `Retry-After`.
 * The request then waits them and goes again, three times at most, so a command can send several
 * requests in a row. A 429 without a number of seconds stands.
 *
 * A redirect is an answer, never followed: after a 303, fetch would send a write again as a read,
 * whose success says nothing of the write. Each command names the one status that acknowledges its
 * request.
 *
 * @throws When the registry does not answer.
 */
export async function send(registry: string, { method, path, scope, body }: Request, apiKey?: ApiKey): Promise<Answer> {
  // A plain join: URL resolution would drop the last segment of an address without a final slash.
  const url = `${registry.replace(/\/+$/, "")}${path}`;

  for (let waits = 0; ; waits++) {
    const response = await fetch(url, {
      method,
      headers: {
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(apiKey && { authorization: `Bearer ${apiKey.signRequest(body ?? "", scope)}` }),
      },
      body,
      redirect: "manual",
    }).catch((error: Error) => {
      // fetch says only that it failed. Its cause says why, as a refused connection.
      const reason = error.cause instanceof Error ? error.cause.message : error.message;
      throw new Error(`The registry does not answer at ${url}: ${reason}`, { cause: error });
    });
    const answer = { status: response.status, body: await response.text() };

    const retryAfter = response.headers.get("retry-after") ?? "";
    if (answer.status !== 429 || waits === WAITS || !/^\d+$/.test(retryAfter)) return answer;

    console.log(`The registry asks to wait ${retryAfter} s before ${method} ${path} again.`);
    await setTimeout(Number(retryAfter) * 1000);
  }
}

/** The error of an answer a command does not expect, with its status and its body. */
export function refusal({ status, body }: Answer): Error {
  return new Error(`The registry answered ${status}: ${body}`);
}
