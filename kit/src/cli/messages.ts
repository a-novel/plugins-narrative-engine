import { checkFiles } from "./check.js";
import type { PluginFolder } from "./folder.js";
import type { ApiKey } from "./publish.js";
import { type Request, refusal, send } from "./send.js";

import { setTimeout } from "node:timers/promises";

/** MessagesOptions say where the translations of a version go, and which version. */
export interface MessagesOptions {
  /** The address of the registry, which the paths of its routes follow. */
  url: string;
  /** The version whose languages to send: the current one when omitted. */
  version?: string;
  /**
   * The publisher's API key. Without it, the request carries no credential, for the open registry of
   * a local stack.
   */
  apiKey?: ApiKey;
}

/**
 * Sends every language of a published version of a plugin, from the folder of that version, in
 * place of those the registry holds. The registry keeps a language the request leaves out, so the
 * command sends them all each time. It first checks each language against the English of the
 * version, and the translation keys of its manifest against that English.
 *
 * The registry orders the writes of a version's translations by the `iat` of their tokens, in whole
 * seconds, and answers 409 to a write signed no later than the last one, the publish included. A
 * write signed in the same second as the last one gets that answer: the command then waits for the
 * next second, and signs and sends the request once more.
 *
 * @returns The languages sent.
 * @throws When the folder holds no such version, when a language fails its check, with every
 *   problem, when the registry refuses the translations, and when it does not answer.
 */
export async function sendMessages(
  plugin: PluginFolder,
  { url, version = plugin.version, apiKey }: MessagesOptions
): Promise<string[]> {
  const sent = plugin.versions.find((released) => released.version === version);
  if (sent === undefined) throw new Error(`versions/${version}.yaml: the plugin has no such version.`);

  const problems = checkFiles(sent);
  if (problems.length > 0) throw new Error(problems.join("\n"));

  const request: Request = {
    method: "PUT",
    path: "/v1/plugin/version/messages",
    scope: "narrative:plugin:messages:write",
    body: JSON.stringify({ plugin: plugin.name, version, languages: sent.languages }),
  };
  let answer = await send(url, request, apiKey);
  if (answer.status === 409) {
    await nextSecond();
    answer = await send(url, request, apiKey);
  }
  if (answer.status === 404) throw new Error(`The registry holds no ${plugin.name}@${version}.`);
  if (answer.status !== 204) throw refusal(answer);

  return Object.keys(sent.languages);
}

/** Waits for the clock to reach its next second. A timer can wake before its time, so the clock decides. */
async function nextSecond(): Promise<void> {
  const next = (Math.floor(Date.now() / 1000) + 1) * 1000;
  while (Date.now() < next) await setTimeout(next - Date.now());
}
