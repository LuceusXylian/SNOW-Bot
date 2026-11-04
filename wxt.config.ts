import { defineConfig } from 'wxt';

const mcpClientIds = process.env.SNOW_BOT_MCP_CLIENT_IDS?.split(',').map((id) => id.trim()).filter(Boolean);

// See https://wxt.dev/api/config.html
export default defineConfig({
	manifest: {
		name: "SNOW Bot",
		permissions: [
			"activeTab",
			"dns",
			"menus",
			"privacy",
			"storage",
			"tabs",
			"contextMenus",
			"unlimitedStorage",
			"webNavigation",
			"webRequest",
			"notifications",
			"<all_urls>"
		],
		host_permissions: ["<all_urls>"],
		content_security_policy: {
			extension_pages: "script-src 'self'; object-src 'self'; connect-src 'self' ws://127.0.0.1:45127;",
		},
		...(mcpClientIds?.length ? { externally_connectable: { ids: mcpClientIds } } : {}),
		browser_specific_settings: {
			gecko: {
				"id": "@snow-bot",
				data_collection_permissions: {
					required: ["none"]
				}
			}
		}
	},
	webExt: {
		binaries: {
			win_chrome: "C:\\chromium\\chrome.exe"
		}
	},
	outDir: "output",
});