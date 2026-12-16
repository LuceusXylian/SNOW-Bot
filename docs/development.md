# Developer Guide

## Requirements

- Node.js and pnpm for the extension.
- Python 3 for Zensical.

Install dependencies:

```sh
pnpm install
python -m pip install -r requirements-docs.txt
```

On Windows, if the Python launcher is used instead of `python`, install Zensical with:

```powershell
py -m pip install -r requirements-docs.txt
```

## Build and run

The `pnpm dev`, `pnpm build`, and `pnpm zip` scripts build the documentation before invoking WXT. To build just the documentation:

```sh
pnpm docs:build
```

Zensical reads Markdown from `docs/`, configuration from `zensical.toml`, and writes the static site to `public/docs/`. Theme overrides in `docs-theme/` keep the generated pages compatible with the extension's strict content security policy. WXT copies the site into the browser extension, where the popup documentation button opens `docs/index.html`. Do not edit the generated `public/docs/` files; edit the Markdown sources and rebuild.

## Project layout

- `components/` — shared browser-extension behavior and types.
- `entrypoints/background.ts` — background state and message relay.
- `entrypoints/content.ts` — page interaction and content-script behavior.
- `entrypoints/popup/` — popup UI and its feature modules.
- `docs/` — user and developer documentation sources.
- `docs-theme/` — Zensical theme overrides.
- `public/` — static assets copied into the extension.

The extension uses WXT and `@wxt-dev/runtime` for communication between the popup, background, and content scripts. Keep changes within the existing message flow and update the relevant documentation when behavior changes.

## ID conventions

Saved-item IDs use a topic prefix followed by a number so their type is identifiable at a glance. Use `Date.now()` for the numeric timestamp when creating most IDs, then add any additional uniqueness suffix only when collisions remain possible.

Examples:

- Scripts: `SCRIPT1760000000000`
- Templates: `TPL1760000000000`
- Triggers: `TRG1760000000000`

Preserve an existing ID when editing an item. Only generate a new ID when creating one.

## MCP bridge

The loopback MCP server is implemented in `scripts/mcp-server.mjs`; tool schemas are exposed there and handled by the extension in `entrypoints/background.ts`. Keep both tool lists and input schemas aligned when adding capabilities. Script changes go through `SharedData`; page inspection uses a read-only content-script message and must not collect field values. MCP script authoring details are in [Scripts](scripts.md#mcp-script-authoring).
