import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";

import type { Json } from "@a-novel/plugins-narrative-engine-contract";

import { parse as parseYaml } from "yaml";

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
 * @throws When the folder holds no manifest, when a file is not where the layout expects it, when a
 *   file cannot be parsed, and when a file repeats a name inside one object or mapping.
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
    // Every key reads as text, as in the JSON the registry receives: `1` and `"1"` are one key, which
    // the parser refuses twice, and a key that is no string, such as a list, is an error.
    manifest: read(path, `versions/${version}.yaml`, (text) => parseYaml(text, { stringKeys: true })),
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
 * A line ends at `\n`, `\r\n` or a lone `\r`, the line breaks JSON allows between tokens, and a
 * column counts UTF-16 code units from 1.
 */
function parseJson(text: string): Json {
  const value = JSON.parse(text) as Json;

  const repeat = findRepeatedName(text);
  if (repeat !== undefined) {
    const lines = text.slice(0, repeat).split(/\r\n|\r|\n/);
    throw new Error(`line ${lines.length}, column ${lines.at(-1)!.length + 1}: an object holds each name once.`);
  }

  return value;
}

/**
 * Finds the first name that an object of a JSON text holds twice, and returns the index of its
 * opening quote. The text is valid JSON, so every string ends and every object and list closes.
 * Names compare once decoded, so `"b"` and `"\u0062"` are one name.
 */
function findRepeatedName(text: string): number | undefined {
  // The names of each open object, and undefined for each open list, the innermost last.
  const open: (Set<string> | undefined)[] = [];
  // The last character outside whitespace: a string after `{` or `,` in an object is a name.
  let previous = "";

  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;

    if (char === "{") open.push(new Set());
    else if (char === "[") open.push(undefined);
    else if (char === "}" || char === "]") open.pop();
    else if (char === '"') {
      const end = closingQuote(text, index);
      const names = open.at(-1);

      if (names !== undefined && (previous === "{" || previous === ",")) {
        const name = JSON.parse(text.slice(index, end + 1)) as string;
        if (names.has(name)) return index;
        names.add(name);
      }
      index = end;
    }

    if (!" \t\n\r".includes(char)) previous = char;
  }

  return undefined;
}

/** Finds the quote that closes the string of a JSON text opening at `start`. */
function closingQuote(text: string, start: number): number {
  let index = start + 1;
  while (text[index] !== '"') index += text[index] === "\\" ? 2 : 1;

  return index;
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
