import { findTokens, readPlugin } from "./folder.js";
import { SAMPLE, copySample } from "./sample.fixture.js";

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

const manifest = readFileSync(join(SAMPLE, "versions/1.1.0.yaml"), "utf8");

describe("readPlugin", () => {
  it("reads the name and the versions of a plugin folder, each with its languages", () => {
    const plugin = readPlugin(SAMPLE);

    expect(plugin).toMatchObject({ path: SAMPLE, name: "sample", version: "1.1.0" });

    const languages = {
      en: expect.objectContaining({ title: "Sample" }),
      fr: expect.objectContaining({ title: "Exemple" }),
    };
    const beats = [
      { id: "opening", title: "Opening" },
      { id: "midpoint", title: "Midpoint" },
    ];
    expect(plugin.versions).toEqual([
      {
        version: "1.0.0",
        manifest: expect.objectContaining({ manifest: 1, exports: expect.any(Object) }),
        fixtures: { "fixtures/1.0.0/outline.json": beats },
        languages,
      },
      {
        version: "1.1.0",
        manifest: expect.objectContaining({ schema: expect.objectContaining({ default: { beats: [] } }) }),
        migration: "migrations/1.1.0.ts",
        fixtures: {
          "fixtures/1.1.0/outline.json": { beats },
          "fixtures/1.1.0/scenes.json": { beats: expect.any(Array) },
        },
        languages,
      },
    ]);
  });

  it("orders the versions by their numbers, and takes the highest as the current one", () => {
    const plugin = readPlugin(copySample({ "versions/1.9.0.yaml": manifest, "versions/1.10.0.yaml": manifest }));

    expect(plugin.versions.map(({ version }) => version)).toEqual(["1.0.0", "1.1.0", "1.9.0", "1.10.0"]);
    expect(plugin.version).toBe("1.10.0");
  });

  it("reads a plugin without a migration, a fixture or a language", () => {
    const plugin = readPlugin(
      copySample({ migrations: null, fixtures: null, i18n: null, "versions/1.0.0.yaml": null })
    );

    expect(plugin.versions).toEqual([{ version: "1.1.0", manifest: expect.any(Object), fixtures: {}, languages: {} }]);
  });

  it("reads a name that two objects each hold once", () => {
    const plugin = readPlugin(copySample({ "fixtures/1.1.0/twice.json": '{"a": {"id": 1}, "b": {"id": 2}}' }));

    expect(plugin.versions.at(-1)?.fixtures["fixtures/1.1.0/twice.json"]).toEqual({ a: { id: 1 }, b: { id: 2 } });
  });

  const refused: [name: string, files: Record<string, string | null>, error: string][] = [
    ["no manifest", { versions: null }, "versions: a plugin needs the manifest of one version at least."],
    [
      "a manifest that names no version",
      { "versions/next.yaml": manifest },
      "versions/next.yaml: a manifest is named after its version.",
    ],
    [
      "a version with a leading zero",
      { "versions/1.02.0.yaml": manifest },
      "versions/1.02.0.yaml: a manifest is named after its version.",
    ],
    [
      "a manifest with another extension",
      { "versions/1.2.0.yml": manifest },
      "versions/1.2.0.yml: expected a .yaml file.",
    ],
    [
      "a migration to a version without a manifest",
      { "migrations/2.0.0.ts": "export default (content) => ({ migrated: content });" },
      "migrations/2.0.0: no manifest declares this version.",
    ],
    [
      "fixtures of a version without a manifest",
      { "fixtures/0.9.0/outline.json": "[]" },
      "fixtures/0.9.0: no manifest declares this version.",
    ],
    [
      "a fixture that is not JSON",
      { "fixtures/1.1.0/notes.txt": "" },
      "fixtures/1.1.0/notes.txt: expected a .json file.",
    ],
    [
      "languages of a version without a manifest",
      { "i18n/0.9.0/en.json": "{}" },
      "i18n/0.9.0: no manifest declares this version.",
    ],
    [
      "a language outside the folder of a version",
      { "i18n/en.json": "{}" },
      "i18n/en.json: no manifest declares this version.",
    ],
    ["a language that is not JSON", { "i18n/1.1.0/notes.txt": "" }, "i18n/1.1.0/notes.txt: expected a .json file."],
    [
      "a language that repeats a name",
      { "i18n/1.1.0/fr.json": '{"title": "Exemple", "title": "Autre"}' },
      "i18n/1.1.0/fr.json: line 1, column 22: an object holds each name once.",
    ],
    [
      "a fixture that repeats a name deep inside it",
      {
        "fixtures/1.1.0/outline.json": '{\n  "beats": [\n    { "id": "opening", "notes": { "a": 1, "a": 2 } }\n  ]\n}',
      },
      "fixtures/1.1.0/outline.json: line 3, column 43: an object holds each name once.",
    ],
    [
      "a name repeated in another spelling",
      { "fixtures/1.1.0/outline.json": '{"beats": [], "\\u0062eats": []}' },
      "fixtures/1.1.0/outline.json: line 1, column 15: an object holds each name once.",
    ],
    [
      "a name repeated after a lone carriage return",
      { "fixtures/1.1.0/outline.json": '{"a":1,\r"a":2}' },
      "fixtures/1.1.0/outline.json: line 2, column 1: an object holds each name once.",
    ],
    [
      "a name repeated after each line break JSON allows",
      { "fixtures/1.1.0/outline.json": '{\n"a": 1,\r\n"b": 2,\r"b": 3}' },
      "fixtures/1.1.0/outline.json: line 4, column 1: an object holds each name once.",
    ],
    [
      "a name repeated inside 3,000 nested lists",
      { "fixtures/1.1.0/outline.json": `${"[".repeat(3000)}{"a": 1, "a": 2}${"]".repeat(3000)}` },
      "fixtures/1.1.0/outline.json: line 1, column 3010: an object holds each name once.",
    ],
  ];

  it.each(refused)("refuses %s", (_, files, error) => {
    expect(() => readPlugin(copySample(files))).toThrow(new Error(error));
  });

  // YAML tells `1` from `"1"`, which JSON writes as one name.
  it("refuses a manifest that holds one key in two spellings", () => {
    expect(() => readPlugin(copySample({ "versions/1.1.0.yaml": '1: x\n"1": y\n' }))).toThrow(
      /^versions\/1\.1\.0\.yaml: Map keys must be unique at line 2, column 1:/
    );
  });

  it.each([
    ["a manifest", "versions/1.1.0.yaml", "schema: [unclosed"],
    ["a language", "i18n/1.0.0/fr.json", "{"],
  ])("names %s that cannot be parsed", (_, file, text) => {
    expect(() => readPlugin(copySample({ [file]: text }))).toThrow(new RegExp(`^${file}: .`));
  });
});

describe("findTokens", () => {
  it("finds the tokens package of the UI kit a plugin depends on", () => {
    const tokens = findTokens(SAMPLE);

    expect(JSON.parse(readFileSync(join(tokens, "package.json"), "utf8"))).toMatchObject({
      name: "@a-novel-kit/uikit-tokens",
      bin: { "uikit-token-contract": expect.any(String) },
    });
    expect(readFileSync(join(tokens, "tokens.css"), "utf8")).toContain("--space-base:");
  });

  it("refuses a plugin that does not depend on the UI kit", () => {
    const folder = mkdtempSync(join(tmpdir(), "plugin-kit-"));
    onTestFinished(() => rmSync(folder, { recursive: true }));

    expect(() => findTokens(folder)).toThrow(
      new Error("package.json: a plugin depends on @a-novel-kit/uikit, whose tokens its build bundles.")
    );
  });
});
