# SNOW-Bot
Browser automation assistant for form filling, scriptable workflows, and task automation.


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

## MCP diagnostics bridge
VS Code starts the local MCP server from `.vscode/mcp.json`. When prompted, enter the SNOW Bot extension ID shown in the browser's extension details. Keep the extension enabled; its background connects to the server over loopback WebSocket.

Available tools:
- `get_extension_debug_data` — extension identity, shared configuration, and recent background logs.
- `get_current_bots` — registered bots and their tab assignments.
- `get_active_tabs` — active tabs across windows and all frame URLs.

The MCP server binds only to `127.0.0.1` and checks the extension ID handshake. The external runtime port named `snow-bot-mcp` remains available for explicitly allowlisted companion extensions; set `SNOW_BOT_MCP_CLIENT_IDS` when building to enable that path.