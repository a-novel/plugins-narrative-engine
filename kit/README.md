# @a-novel/plugins-narrative-engine-kit

What an author needs to write a plugin of the Narrative Engine: the contract with the application
that hosts it, and the tools that check, build, test and publish a plugin.

## Installation

Configure the registry as the
[repository README](https://github.com/a-novel/plugins-narrative-engine#installation) shows, then add
the package:

```bash
pnpm add @a-novel/plugins-narrative-engine-kit
```

## What it holds

A plugin version is a manifest, a UI module, an optional migration and its messages. An instance is
one use of a plugin in a project: it pins a version and holds one JSON document, its content. The
host is the application that mounts plugins and saves their content, which is Studio today.

| Part                                           | For               | What it gives                                              |
| ---------------------------------------------- | ----------------- | ---------------------------------------------------------- |
| `@a-novel/plugins-narrative-engine-kit`        | A plugin          | The contract between a plugin and its host                 |
| `@a-novel/plugins-narrative-engine-kit/svelte` | A plugin          | `definePlugin`, which makes a plugin of a Svelte component |
| `@a-novel/plugins-narrative-engine-kit/test`   | A plugin's tests  | `mountPlugin`, a host that keeps everything in memory      |
| `plugin-kit`                                   | A plugin's folder | The commands that check, build, show and publish a plugin  |

The main entry exports the whole
[contract](https://github.com/a-novel/plugins-narrative-engine/tree/master/contract), the
package `@a-novel/plugins-narrative-engine-contract`, so a plugin installs this package alone. The
contract's README is the reference for the `Plugin` and `Host` types, and for the formats of a
manifest, of a language and of a migration. An application that hosts plugins installs the contract
without the kit.

## Writing a plugin

### The folder

A plugin is one folder, named after the plugin, and a private package of its workspace. Its
`package.json` depends on `svelte`, on `@a-novel-kit/uikit` and on this package. The build bundles
the tokens of that uikit, which is 0.27.0 or later.

```text
scenes-composer/
├── package.json
├── versions/1.0.0.yaml      one manifest per released version
├── migrations/1.1.0.ts      optional: the migration to that version
├── fixtures/1.0.0/*.json    sample contents of that version
├── ui/index.ts              the UI module of the current version
└── i18n/1.0.0/en.json       the languages of that version, English at least
```

The highest version among the manifests is the current version: the UI belongs to it. Releasing a
version adds a manifest and leaves the earlier ones as they are, since instances still pin them.
Each version keeps its own languages, the current one included, so the translations of a published
version can still change.

Every file of the folder, a manifest, a language or a fixture, holds each name once inside an
object. `JSON.parse` keeps the last of two values without a word, and YAML tells `1` from `"1"`
where JSON writes one name, while the registry refuses the repeat. So every command refuses such a
file at its line and column. A manifest reads every key as text, as JSON does, and a key that is no
string, such as a list or an alias, is an error.

### The UI module

A UI module exports a
[`Plugin`](https://github.com/a-novel/plugins-narrative-engine/tree/master/contract#the-ui-module)
by default. The host calls `mount` with an element and a `Host`, and keeps the handle it gets back.
Everything a plugin exchanges with the host is JSON, and every call returns a promise.

A plugin written in Svelte wraps its root component, which receives the host as its `host` prop:

```ts
import App from "./App.svelte";

import { definePlugin } from "@a-novel/plugins-narrative-engine-kit/svelte";

export default definePlugin(App);
```

### The styles

A plugin brings its own components and its own design tokens. `build` bundles the tokens of the
[uikit](https://github.com/a-novel-kit/uikit) the plugin depends on, and the UI module sets them on
the shadow root it mounts in. The host gives the rest: the fonts, the canvas and its lamp.

- **A version renders as built.** An instance pins a version of a plugin, and uikit removes and
  renames tokens between releases. With its tokens in its module, a version looks the same under
  whatever uikit its host runs since.
- **The canvas holds a plugin.** A plugin renders on the page of its host, not inside a card. It
  titles its own groups with uikit's `Section` and builds its own `Card`s, as a page does.
- **A plugin fills its box.** A host mounts a plugin in a target of a definite size, and its page
  does not scroll for the plugin. The root of a plugin takes the whole target (`block-size: 100%`),
  and what outgrows it scrolls inside. A plugin never sizes itself from the screen.
- **A plugin's own CSS keeps uikit's token contract.** Text takes a style in one declaration,
  `font: var(--text-body)`, and each space, size and color takes the token of its role. A value no
  token holds carries an `/* off-scale: <reason> */` comment directly above it. `plugin-kit check`
  holds the `ui` folder to the contract of the tokens it bundles. A browser drops a custom property
  nothing defines without a word, so a misspelled or removed token shows as a missing color or
  space, never as an error: the check is what reports it.
- **The lamp is the host's.** The tokens name the three lamps and read the one the document chose,
  `--color-lamp`. A plugin sets none.

What a plugin opens above its own content behaves as follows from inside a shadow root:

| What a plugin opens                                       | In a shadow root                                       |
| --------------------------------------------------------- | ------------------------------------------------------ |
| The list of a `Select` or a `Combobox`, a menu, a tooltip | Opens against its source, as on a page                 |
| A modal `Dialog`, from uikit 0.29.1                       | Dims, blurs and holds the page behind it, as on a page |
| A modal `Dialog`, before uikit 0.29.1                     | Dims the page, which it neither blurs nor holds still  |

A plugin that opens a modal dialog depends on uikit 0.29.1 or later. Its dialog then holds the page
through a stylesheet it adds to the document while it shows, as the
[contract](https://github.com/a-novel/plugins-narrative-engine/tree/master/contract#mounting-a-plugin)
tells a host.

### The manifest

A manifest holds the schema of the content, the items an instance exports for links, and the rules
that derive its dynamic links. A plugin writes one per version in YAML, `versions/<version>.yaml`,
and publishes it as JSON. The contract
holds
[its format and its rules](https://github.com/a-novel/plugins-narrative-engine/tree/master/contract#the-manifest),
which `plugin-kit check` applies.

### The messages

Each language of a version is one document, `i18n/<version>/<language>.json`, in the
[format of the contract](https://github.com/a-novel/plugins-narrative-engine/tree/master/contract#the-messages).
The English of the version is the reference: every other language of that version holds exactly
its keys. A new version starts from a copy of the languages of the version before it. The build,
the preview and `publish` read those of the current version. The file is named after the canonical
spelling of the language's BCP 47 tag: `fr-FR.json`, never `fr_FR.json` or `FR-fr.json`.

### A migration

A version whose schema refuses the content of the version before it ships a migration,
`migrations/<version>.ts`. The module exports a `Migration` by default: it receives the content of
the previous version and returns it in the new shape. What the new shape has no place for goes in
`unmigrated`, which the host keeps for the writer.

```ts
import type { Migration } from "@a-novel/plugins-narrative-engine-kit";

// The version before held the list of beats alone.
const migrate: Migration = (content) => ({ migrated: { beats: content } });

export default migrate;
```

Each version keeps sample contents in `fixtures/<version>/`, one JSON document per file. They are
what proves an upgrade: `plugin-kit check` carries each one to the current version.

### The commands

The package installs `plugin-kit`, which runs in the folder of a plugin.

| Command                                                      | What it does                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `plugin-kit check`                                           | Checks the manifests, the languages and the styles, then every fixture   |
| `plugin-kit build`                                           | Writes `dist/ui.js` and one `dist/migrations/<version>.js` per migration |
| `plugin-kit preview`                                         | Serves a page that mounts the plugin as a host does, to look at it       |
| `plugin-kit publish --url <registry>`                        | Checks and builds the plugin, then sends its current version             |
| `plugin-kit messages --url <registry> [--version <version>]` | Sends the languages of a published version again                         |
| `plugin-kit sign-again --url <registry> --cutoff <instant>`  | Signs the releases published before the cutoff again, with a new key     |

`check` lists every problem under its file, and fails when it finds one. It runs in two stages:

1. Every language of a version is named after its canonical BCP 47 tag and holds the keys of that
   version's English, and every manifest follows the rules of its format, its translation keys read
   in its own English. These are `isCanonicalLanguageTag`, `checkMessages` and `checkManifest` of
   the contract, which a tool can
   [call itself](https://github.com/a-novel/plugins-narrative-engine/tree/master/contract#checking-a-version).
   The styles of the `ui` folder keep
   [uikit's token contract](#the-styles), which the check of the plugin's own tokens package
   verifies (`uikit-token-contract`).
2. Every fixture is valid against the schema of its own version, and the rules of that version
   address each of its steps and parts, as `checkRules` of the contract verifies. It then upgrades
   through each later version as a host upgrades an instance, with the migrations as `build` writes
   them. An upgrade may set content aside only on the step that enters a new major version, and no
   step may stop it.

`build` bundles each module with everything it imports, minified, into one file that a browser
loads as it is. The command always builds for production, whatever `NODE_ENV` says. A UI module
holds its own Svelte runtime and the components it uses, and nothing of those it leaves out. Its
styles come from its Svelte components, which add them to the shadow root they mount in, and a
build that needs a second file fails. The class that scopes a component's styles is hashed with the
name and the version of the plugin, so two versions on one page never share a style. The tokens add
about 18 KB to the module, 3.4 KB once compressed.

`preview` serves one page and opens no browser: it prints the address to open. The page mounts the
UI module as `build` writes it, in [the test host](#testing-a-plugin), so it shows what a registry
would serve. It builds again and reloads when a file of the plugin changes.

```bash
plugin-kit preview --port 5300 --host 127.0.0.1
```

- **The page shows the plugin and nothing else,** in the box a host gives it: the screen, inside
  the insets of a page.
- **The address holds the choices,** which the command lists when it starts. `?locale=fr` picks a
  language of the plugin, and `?content=<name>` starts from the fixture
  `fixtures/<current version>/<name>.json`. Without `content`, the page starts from the schema
  default, as a new instance does.
- **A reload keeps what the plugin saved.** The page keeps the content and the links in the storage
  of the browser, one copy per version of the plugin and per start. `?reset` forgets the copy of
  the start it names.
- **`--host` names the address to listen on,** the machine alone by default. Without `--port`, the
  server takes the first free port from 5173.

`publish`, `messages` and `sign-again` call the registry at `--url`, its address, which the paths of
its routes follow, as `/v1/plugin/version`. A registry that answers 429 to a key sending too fast
gives the seconds to wait in `Retry-After`: a command waits them, then sends the request again,
three times at most. A command follows no redirect, and succeeds on the one status its route
documents: 201 for `publish`, 204 for the two others.

`publish` sends the current version in one `POST` request to `/v1/plugin/version`:

```json
{
  "plugin": "scenes-composer",
  "version": "1.1.0",
  "schema": {},
  "exports": {},
  "links": {},
  "ui": "the source of the UI module",
  "migration": "the source of the migration to this version, when it has one",
  "languages": { "en": { "title": "", "description": "", "messages": {} } },
  "proof": "the version's proof, when the command holds an API key"
}
```

The body carries `links`, the rules of the version, only when its manifest declares them.

A registry answers 409 for a version it already holds, which `publish` reads as done, so a release
can run twice. Any other refusal fails the command with the status and the body of the answer.
`--prerelease dev.1` publishes the current version as `<version>-dev.1`, for the registry of a local
stack.

The publisher proves who it is with an API key, an Ed25519 key pair whose public key JSON Keys
holds for the registry. `PLUGIN_PUBLISH_PRIVATE_KEY` holds its private key, in PEM. The command
never sends it. It signs two JWTs for the purpose `publish-narrative-engine-plugin`, each naming the
key by the JWK thumbprint of its public half:

- **The version's proof** goes in the body as `proof`. It carries the plugin's name, its version and
  the SHA-256 of each module as sent (`uiSHA256`, and `migrationSHA256` when the version has a
  migration). It never expires: the registry keeps it with the version, and a host verifies it
  before it loads the modules.
- **The request token** goes as the bearer token. It lives five minutes and carries the SHA-256 of
  the body, proof included, so its signature covers what is published as well as who publishes it.
  It names the permission of the route in `scope`, without which the registry refuses it.

The command reads the variable before it checks or builds anything:

- **Unset,** the request carries no credential and the version no proof, for the open registry of a
  local stack.
- **Set to anything but an Ed25519 private key in PEM,** an empty value included, the command fails
  and names the variable. A release job whose secret is missing gets an empty variable, so it fails
  before it sends anything.

A registry that refuses a token answers 401, without saying why. No message of the command quotes
the key.

`messages` sends every language of a published version again, from the folder of that version, in
one `PUT` request to `/v1/plugin/version/messages`. A corrected translation thus reaches writers
without a new version, and the proof of the version, which covers its modules alone, stays valid.
`--version` names a past version, the current one by default. The command first checks each
language of the version against its English, and the translation keys of its manifest against that
English, and sends nothing when one fails. The registry keeps a language a request leaves out, so
the command sends them all each time. It reads `PLUGIN_PUBLISH_PRIVATE_KEY` as `publish` does.

```json
{
  "plugin": "scenes-composer",
  "version": "1.0.0",
  "languages": { "en": { "title": "", "description": "", "messages": {} } }
}
```

The registry orders the writes of a version's translations by the `iat` of their request tokens,
the publish included, and answers 409 to a token signed no later than the last write, in the same
second too. The command then waits for the next second, signs the request again and sends it once
more. A second 409 fails the command: someone wrote the translations later.

`sign-again` signs the releases of the plugin again with the key `PLUGIN_PUBLISH_PRIVATE_KEY` holds,
which it needs. It reads every version the registry holds from `/v1/plugin/versions/checksums`,
page after page, keyed by plugin and version, since a version published during the read can repeat
on the next page. It signs a new proof for each release of the plugin published before `--cutoff`,
an RFC 3339 instant compared to its last digit, from the digests of the modules the registry stores,
and sends the proofs in batches of 100 to `/v1/plugin/versions/proofs`. It prints what it left out:
the prereleases, and the releases published at or after the cutoff. A key that leaked is replaced
this way: the runbook chooses the cutoff.

Each command's request token names the permission of its route in `scope`:

| Route                               | Permission                        |
| ----------------------------------- | --------------------------------- |
| `POST /v1/plugin/version`           | `narrative:plugin:publish`        |
| `PUT /v1/plugin/version/messages`   | `narrative:plugin:messages:write` |
| `GET /v1/plugin/versions/checksums` | `narrative:plugin:checksums:read` |
| `PUT /v1/plugin/versions/proofs`    | `narrative:plugin:proofs:write`   |

The private key lives in the `release` environment of this repository alone, so both commands run
from the `registry` workflow, started by hand from `master`: its `command` input picks one, `plugin`
the plugin (every plugin when empty), `version` the version for `messages`, which needs a plugin,
and `cutoff` the instant for `sign-again`.

### Testing a plugin

`mountPlugin` mounts a plugin as a host does: in a shadow root, on a document that carries uikit's
fonts and canvas. The document is lit by Studio's lamp, and the plugin sits in the insets of a
page. Its target is a box of a definite size, what the screen leaves: plugins mounted together
share the height of the screen. Its host keeps the content and the links in memory, so a test reads
back what the plugin saved. It needs a real browser, as Vitest gives in browser mode.

A project that imports the UI from its sources compiles Svelte with `css: "injected"`, as `build`
does, so the styles follow the plugin into the shadow root. Such a UI comes without its tokens: it
reads those of the test host's document, and gets none of their rules, so a field in a card keeps
the ring it takes on the canvas. Mount the module `plugin-kit build` writes to see a plugin as its
registry serves it.

```ts
import plugin from "../ui/index.ts";

import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { mountPlugin } from "@a-novel/plugins-narrative-engine-kit/test";

it("saves a new beat", async () => {
  const mounted = mountPlugin(plugin, { content: { beats: [] } });
  const view = page.elementLocator(mounted.target);

  await view.getByRole("textbox", { name: "Title" }).fill("Opening");
  await view.getByRole("button", { name: "Add" }).click();

  await expect.poll(() => mounted.content()).toEqual({ beats: [{ id: "opening", title: "Opening" }] });
  mounted.destroy();
});
```

| Option               | What the test host does with it                                                   |
| -------------------- | --------------------------------------------------------------------------------- |
| `manifest`           | Starts from the schema default, refuses an invalid content, and lists the exports |
| `content`            | Starts from this content                                                          |
| `locale`, `messages` | Gives the plugin this locale, and the `messages` of one language file             |
| `links`              | Holds these links for the project                                                 |
| `pick`               | Answers a link picker in place of the writer, who dismisses it otherwise          |

The test host stands for one instance, `TEST_INSTANCE`. What `mountPlugin` returns reads the host
back: `content()` and `links()` as it holds them, and `opened`, the identifiers the plugin followed.
Its `target` carries a test ID, so `page.elementLocator(mounted.target)` stays on the plugin
whatever it renders.
Every value that crosses the host is copied, so a value that is not plain data, such as a Svelte
state proxy, is refused as a `postMessage` boundary refuses it.
