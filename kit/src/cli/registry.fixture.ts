// A registry for the tests of the commands that call one: it records each request and answers it
// as the test says.
import { createHash } from "node:crypto";
import { type IncomingHttpHeaders, createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { onTestFinished, vi } from "vitest";

/** A request the registry received, with its body as sent. */
export interface Received {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** What the registry answers to one request. */
export interface Reply {
  status: number;
  body?: string;
  headers?: Record<string, string>;
}

/**
 * Starts a registry for the running test, which closes it once finished. `answer` replies to each
 * request in turn: a list answers the requests in order, then repeats its last reply.
 */
export async function startRegistry(answer: Reply[] | ((request: Received) => Reply)) {
  const requests: Received[] = [];
  const server = createServer(async (request, response) => {
    const body = Buffer.concat(await request.toArray()).toString();
    const received = { method: request.method!, url: request.url!, headers: request.headers, body };
    requests.push(received);

    const reply =
      typeof answer === "function" ? answer(received) : answer[Math.min(requests.length, answer.length) - 1]!;
    response.writeHead(reply.status, reply.headers).end(reply.body);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });

  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

/** The lowercase hex SHA-256 of a body, as a request token carries it. */
export const sha256 = (body: string) => createHash("sha256").update(body).digest("hex");

/** Captures what a command logs during the running test, such as a wait, and returns the spy. */
export function captureLog() {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  onTestFinished(() => void log.mockRestore());

  return log;
}
