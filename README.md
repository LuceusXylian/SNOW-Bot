# SNOW-Bot
Browser automation assistant for form filling, scriptable workflows, and task automation.

The [documentation](docs/index.md) covers user workflows, scripting, triggers, settings, and development. It is built with Zensical and packaged with the browser extension.

## Development setup

- Install Node.js and pnpm (see the requirements below).
- Install Python 3 and the documentation dependencies with `python -m pip install -r requirements-docs.txt` (on Windows, use `py -m pip install -r requirements-docs.txt`).
- Install project dependencies with `pnpm install`.
- Run `pnpm dev` or `pnpm build`. Both commands build the Zensical site into the extension before running WXT.

To preview the docs locally, run `pnpm docs:build` and serve the generated `public/docs/` directory with a local static-file server.

Required tools:
- Node.js: https://nodejs.org/en/download/current
- pnpm: https://pnpm.io/installation
- Python 3: https://www.python.org/downloads/

## Features
- Toggle active state
- Templates
	- Able to create templates from popup
	- "Execute insert" resolves shortcodes from input labels and insert text into textarea/input
- Scripting for custom (half) automations
	- Script
		- executed on background, sends commands to content
		- reports progress to popup
		- Conditions
			- IS, IS NOT, CONTAINS, CONTAINS NOT
			- Hostname/URL checks
			- Element checks
			- Element attribute checks
		- Actions
			- Templates: execute insert
				- execute, but save content to variable
			- Get/Set element attribute
				- Special values as "attribute": "value" for formcontrols, innertext, innerhtml, outerhtml
			- Trigger element events
			- Send notifications
			- Wait
			- Foreach Element do Actions
	- Triggers
		- On Conditions met notify background
		- execute Script on user interactions
		- execute Script every x seconds
	- Variables
		- local - Variable exists for Script
		- global - Variable exists for all Scripts
		- peristant - Variable exists for all Script and is saved to peristant storage
	- [ ] Half automation for returns
		- give the bot the serial number and it will guide you through the return process
- Chat UI to send commands and receive responses
- ButtonGrid: customizable Script launcher
- Popup navigation with location.hash
	- if empty it uses persistent stored value

## Permissions
- `notifications` — Required to show native OS notification popups.
- Storage, tabs, web navigation, etc. — See `wxt.config.ts` for the full list.

## Devtools requirements
- nodejs: https://nodejs.org/en/download/current
- pnpm: https://pnpm.io/installation#on-posix-systems

Browser Debug Pages
- about:debugging#/runtime/this-firefox
- chrome://extensions/  

## MCP bridge
The MCP bridge uses Streamable HTTP, so `.vscode/mcp.json` connects VS Code to `http://127.0.0.1:45127/mcp`. Start the bridge in a terminal with `pnpm mcp:start`; keep the extension enabled so its background can connect to the bridge over loopback WebSocket.

If the extension ID is not `@snow-bot`, set `SNOW_BOT_EXTENSION_ID` to the ID shown in the browser's extension details before starting the bridge. In PowerShell:

```powershell
$env:SNOW_BOT_EXTENSION_ID = "<extension-id>"
pnpm mcp:start
```

Available tools:
- `get_extension_debug_data` — extension identity, shared configuration, and recent background logs.
- `get_current_bots` — registered bots and their tab assignments.
- `get_active_tabs` — active tabs across windows and all frame URLs.
- `get_script_authoring_guide`, `list_scripts`, `get_script`, `list_templates` — discover the script format and existing items.
- `save_script`, `delete_script` — manage saved scripts; saved scripts are not run automatically.
- `inspect_active_page` — read a bounded, value-free snapshot of headings and interactive controls from the focused tab.

The MCP server binds only to `127.0.0.1` and checks the extension ID handshake. Configure the MCP client as an HTTP server rather than a stdio command; the HTTP initialization handshake is required before tools can be used. The external runtime port named `snow-bot-mcp` remains available for explicitly allowlisted companion extensions; set `SNOW_BOT_MCP_CLIENT_IDS` when building to enable that path.
See [MCP script authoring](docs/scripts.md#mcp-script-authoring) for the script format and safety notes.