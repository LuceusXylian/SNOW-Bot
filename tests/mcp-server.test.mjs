import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it } from "vitest";
import WebSocket from "ws";

async function getAvailablePort() {
	const server = createServer();
	await new Promise((resolveListen, rejectListen) => {
		server.once("error", rejectListen);
		server.listen(0, "127.0.0.1", resolveListen);
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Could not get an available port");
	await new Promise((resolveClose, rejectClose) => server.close((error) => error ? rejectClose(error) : resolveClose()));
	return address.port;
}

it("exposes diagnostics tools and forwards calls to the browser bridge", async () => {
	const extensionId = "test-extension-id";
	const port = await getAvailablePort();
	const serverProcess = spawn(process.execPath, [resolve("scripts/mcp-server.mjs")], {
		cwd: process.cwd(),
		env: { ...process.env, SNOW_BOT_EXTENSION_ID: extensionId, SNOW_BOT_MCP_PORT: String(port) },
		stdio: ["ignore", "ignore", "pipe"],
	});
	const client = new Client({ name: "mcp-bridge-test", version: "1.0.0" });
	let extension;
	let serverOutput = "";
	const toolCalls = [];

	try {
		await new Promise((resolveReady, rejectReady) => {
			const timeout = setTimeout(() => rejectReady(new Error(`MCP server did not start: ${serverOutput}`)), 5000);
			serverProcess.stderr.on("data", (chunk) => {
				serverOutput += chunk.toString();
				if (serverOutput.includes("MCP HTTP server listening")) {
					clearTimeout(timeout);
					resolveReady();
				}
			});
			serverProcess.once("error", (error) => {
				clearTimeout(timeout);
				rejectReady(error);
			});
			serverProcess.once("exit", (code) => {
				clearTimeout(timeout);
				rejectReady(new Error(`MCP server exited before starting with code ${code}: ${serverOutput}`));
			});
		});
		await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
		extension = new WebSocket(`ws://127.0.0.1:${port}`, {
			origin: `chrome-extension://${extensionId}`,
		});
		await new Promise((resolveReady, rejectReady) => {
			extension.once("error", rejectReady);
			extension.on("open", () => {
				extension.send(JSON.stringify({ type: "hello", extensionId }));
		});
			extension.on("message", (rawMessage) => {
				const message = JSON.parse(rawMessage.toString());
				if (message.type === "ready") resolveReady();
				else if (message.id !== undefined) {
					if (message.method === "tools/call") toolCalls.push(message.params);
					const result = message.method === "tools/call"
						? { content: [{ type: "text", text: "[]" }], isError: false }
						: {};
					extension.send(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
				}
			});
		});

		const listed = await client.listTools();
		expect(listed.tools.map((tool) => tool.name)).toEqual([
			"get_extension_debug_data",
			"get_current_bots",
			"get_active_tabs",
			"get_script_authoring_guide",
			"list_scripts",
			"get_script",
			"list_templates",
			"save_script",
			"delete_script",
			"inspect_active_page",
		]);

		const result = await client.callTool({ name: "get_current_bots", arguments: {} });
		expect(result.content).toEqual([{ type: "text", text: "[]" }]);
		expect(serverOutput).not.toContain("Bad Request: Server not initialized");

		const script = { name: "Example", lines: [{ conditionGroups: [], actions: [] }] };
		await client.callTool({ name: "save_script", arguments: { script } });
		expect(toolCalls.at(-1)).toEqual({ name: "save_script", arguments: { script } });
		expect(listed.tools.find((tool) => tool.name === "delete_script").annotations.destructiveHint).toBe(true);
	} finally {
		if (extension?.readyState === WebSocket.OPEN) extension.close();
		await client.close();
		serverProcess.kill();
	}
}, 20000);