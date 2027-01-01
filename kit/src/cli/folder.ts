import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";

import type { Json } from "@a-novel/plugins-narrative-engine-contract";

import { LineCounter, parseDocument, parse as parseYaml } from "yaml";

/** A PluginVersion is one released version of a plugin, as its folder holds it. */
export interface PluginVersion {
  version: string;
  /** The parsed manifest, which nothing has checked yet. */
  manifest: unknown;
  /** The path of the version's migration from the plugin folder, when it has one. */
  migration?: string;
  /** The sample contents of the version, by their path from the plugin folder. */
  fixtures: Record<string, Json>;
  /** The parsed language files of the version, by language. Nothing has checked them yet. */
  languages: Record<string, unknown>;
}

/** A PluginFolder is what the folder of a plugin holds, read once for every command. */
export interface PluginFolder {
  /** The absolute path of the folder. */
  path: string;
  /** The name of the plugin, which is the name of its folder. */
  name: string;
  /** The current version, which is the highest one. */
  version: string;
  /** Every released version, oldest first. */
  versions: PluginVersion[];
}

// A version is three numbers without a leading zero, as semantic versioning writes a release.
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * Reads the folder of a plugin: the manifest, the migration, the fixtures and the languages of each
 * version. The UI stays on disk for the build.
 *
 * @throws When the folder holds no manifest, when a file is not where the layout expects it, and
 *   when a file cannot be parsed or a JSON file repeats a name inside one object.
 */
export function readPlugin(path: string): PluginFolder {
  // Numeric collation orders 1.10.0 after 1.9.0.
  const released = names(path, "versions", ".yaml").sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const current = released.at(-1);
  if (current === undefined) throw new Error("versions: a plugin needs the manifest of one version at least.");

  for (const version of released) {
    if (!VERSION.test(version)) throw new Error(`versions/${version}.yaml: a manifest is named after its version.`);
  }

  const migrations = names(path, "migrations", ".ts");
  const fixtures = names(path, "fixtures", "");
  const i18n = names(path, "i18n", "");
  for (const [directory, entries] of Object.entries({ migrations, fixtures, i18n })) {
    const unknown = entries.find((version) => !released.includes(version));
    if (unknown !== undefined) throw new Error(`${directory}/${unknown}: no manifest declares this version.`);
  }

  const versions = released.map((version) => ({
    version,
    manifest: read(path, `versions/${version}.yaml`, parseYaml),
    ...(migrations.includes(version) && { migration: `migrations/${version}.ts` }),
    fixtures: files(path, `fixtures/${version}`),
    languages: Object.fromEntries(
      Object.entries(files(path, `i18n/${version}`)).map(([file, messages]) => [basename(file, ".json"), messages])
    ),
  }));

  return { path, name: basename(path), version: current, versions };
}

/**
 * Finds the tokens package of the UI kit a plugin depends on: the tokens its components were
 * written against, whatever the kit or the host carries. The UI kit pins its own tokens, so they
 * are read from where the UI kit itself resolves them.
 *
 * @throws When the plugin does not depend on the UI kit.
 */
export function findTokens(path: string): string {
  const folders = createRequire(join(path, "package.json")).resolve.paths("@a-novel-kit/uikit") ?? [];
  const uikit = folders.map((folder) => join(folder, "@a-novel-kit/uikit")).find((folder) => existsSync(folder));
  if (uikit === undefined) {
    throw new Error("package.json: a plugin depends on @a-novel-kit/uikit, whose tokens its build bundles.");
  }

  // A package manager links a dependency from a store, where its own dependencies sit beside it.
  const fromUikit = createRequire(join(realpathSync(uikit), "package.json"));

  return dirname(fromUikit.resolve("@a-novel-kit/uikit-tokens/tokens.css"));
}

/** Reads every JSON file of a directory of the plugin, by its path from the plugin folder. */
function files(path: string, directory: string): Record<string, Json> {
  const paths = names(path, directory, ".json").map((name) => `${directory}/${name}.json`);

  return Object.fromEntries(paths.map((file) => [file, read(path, file, parseJson)]));
}

/**
 * Decodes a JSON document that holds each name once in an object. `JSON.parse` keeps the last
 * value of a repeated name without a word, so the registry would never see the repeat.
 *
 * JSON is YAML, whose parser reports a repeated name in any of its spellings, such as `"b"` and
 * `"\u0062"`. `JSON.parse` alone decides what JSON is.
 */
function parseJson(text: string): Json {
  const value = JSON.parse(text) as Json;

  const lines = new LineCounter();
  const repeat = parseDocument(text, { lineCounter: lines }).errors.find(({ code }) => code === "DUPLICATE_KEY");
  if (repeat !== undefined) {
    const { line, col } = lines.linePos(repeat.pos[0]);
    throw new Error(`line ${line}, column ${col}: an object holds each name once.`);
  }

  return value;
}

/**
 * Lists the entries of a directory of the plugin without their extension. A directory the plugin
 * does not have lists nothing, and an entry with another extension is an error.
 */
function names(path: string, directory: string, extension: string): string[] {
  if (!existsSync(join(path, directory))) return [];

  return readdirSync(join(path, directory)).map((entry) => {
    if (!entry.endsWith(extension)) throw new Error(`${directory}/${entry}: expected a ${extension} file.`);

    return entry.slice(0, entry.length - extension.length);
  });
}

/** Decodes a file of the plugin, and names the file in what the decoder throws. */
function read<Decoded>(path: string, file: string, decode: (text: string) => Decoded): Decoded {
  try {
    return decode(readFileSync(join(path, file), "utf8"));
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}
