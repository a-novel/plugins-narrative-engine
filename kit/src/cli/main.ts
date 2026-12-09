#!/usr/bin/env node
// The `plugin-kit` command. It runs in the folder of a plugin.
import { build, writeBuild } from "./build.js";
import { check } from "./check.js";
import { readPlugin } from "./folder.js";
import { sendMessages } from "./messages.js";
import { preview } from "./preview.js";
import { API_KEY_VARIABLE, publish, readApiKey } from "./publish.js";
import { signAgain } from "./signAgain.js";

import { basename } from "node:path";
import { parseArgs } from "node:util";

// Vite and Svelte build for the mode NODE_ENV names, and a development build holds the paths of the
// machine it ran on. The command builds what a registry serves, whatever its shell sets.
process.env.NODE_ENV = "production";

const USAGE = `Usage, from the folder of a plugin:
  plugin-kit check
  plugin-kit build
  plugin-kit preview [--port <port>] [--host <address>]
  plugin-kit publish --url <registry> [--prerelease <identifiers>]
  plugin-kit messages --url <registry> [--version <version>]
  plugin-kit sign-again --url <registry> --cutoff <instant>`;

const COMMANDS = ["check", "build", "preview", "publish", "messages", "sign-again"];

/** Runs the command the arguments name, and returns what to tell the developer. */
async function run(): Promise<string> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: "string" },
      prerelease: { type: "string" },
      version: { type: "string" },
      cutoff: { type: "string" },
      port: { type: "string" },
      host: { type: "string" },
    },
  });
  const [command] = positionals;
  if (positionals.length !== 1 || !COMMANDS.includes(command!)) throw new Error(USAGE);

  const plugin = readPlugin(process.cwd());
  const current = `${plugin.name}@${plugin.version}`;

  if (command === "build") {
    writeBuild(plugin, await build(plugin));
    return `Built ${current} to dist.`;
  }

  if (command === "preview") {
    const server = await preview(plugin.path, {
      port: values.port ? Number(values.port) : undefined,
      host: values.host,
    });
    const { fixtures, languages } = plugin.versions.at(-1)!;
    const starts = Object.keys(fixtures).map((file) => basename(file, ".json"));

    // The page shows the plugin alone, so the command names what its address takes.
    return [
      `Previewing ${current} at ${server.resolvedUrls!.local[0]}`,
      `  ?locale=<${Object.keys(languages).join("|")}>`,
      `  ?content=<${starts.join("|")}>, the schema default without it`,
      "  ?reset forgets what the plugin saved for that start",
    ].join("\n");
  }

  if (command === "check") {
    const problems = await check(plugin);
    if (problems.length > 0) throw new Error(problems.join("\n"));
    return `${current} passes every check.`;
  }

  const { url, prerelease, version, cutoff } = values;
  if (url === undefined) throw new Error(USAGE);
  const apiKey = readApiKey(process.env);

  if (command === "messages") {
    const languages = await sendMessages(plugin, { url, version, apiKey });
    return `${plugin.name}@${version ?? plugin.version} holds the languages of its folder: ${languages.join(", ")}.`;
  }

  if (command === "sign-again") {
    if (cutoff === undefined) throw new Error(USAGE);
    if (apiKey === undefined) throw new Error(`${API_KEY_VARIABLE} holds the key that signs again, and it is unset.`);

    const { signed, prereleases, late } = await signAgain(plugin, { url, cutoff, apiKey });
    const list = (versions: string[]) => (versions.length > 0 ? versions.join(", ") : "none");
    return [
      `Signed again the releases of ${plugin.name}: ${list(signed)}.`,
      `Left out its prereleases: ${list(prereleases)}.`,
      `Left out its releases published at or after ${cutoff}: ${list(late)}.`,
    ].join("\n");
  }

  const published = await publish(plugin, { url, prerelease, apiKey });
  return `${plugin.name}@${published.version} ${published.published ? "is published" : "was already published"}.`;
}

try {
  console.log(await run());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
