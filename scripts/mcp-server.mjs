import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";

const port = Number(process.env.SNOW_BOT_MCP_PORT ?? 45127);
let expectedExtensionId = process.env.SNOW_BOT_EXTENSION_ID?.trim();
const pendingRequests = new Map();
let activeExtension = null;
let nextRequestId = 1;
const mcpSessions = new Map();

if (!expectedExtensionId) {
	expectedExtensionId = "@snow-bot";
}

const httpServer = createServer(async (request, response) => {
	const host = request.headers.host;
	const origin = request.headers.origin;
	const allowedOrigins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
	if ((host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) || (origin && !allowedOrigins.includes(origin))) {
		response.writeHead(403).end("Forbidden");
		return;
	}

	const pathname = new URL(request.url ?? "/", `http://${host}`).pathname;
	if (pathname !== "/" && pathname !== "/mcp") {
		response.writeHead(404).end("Not found");
		return;
	}

	const sessionId = request.headers["mcp-session-id"];
	let session = sessionId ? mcpSessions.get(sessionId) : undefined;
	if (sessionId && !session) {
		response.writeHead(404).end("Unknown MCP session");
		return;
	}
	if (!session) {
		if (request.method !== "POST") {
			response.writeHead(400).end("MCP initialization requires POST");
			return;
		}
		session = await createMcpSession();
	}

	try {
		await session.transport.handleRequest(request, response);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error("SNOW Bot MCP HTTP request failed:", message);
		if (!response.headersSent) response.writeHead(500).end("Internal server error");
	}
});
const webSocketServer = new WebSocketServer({ noServer: true });

httpServer.on("upgrade", (request, socket, head) => {
	const origin = request.headers.origin ?? "";
	const isChromeExtension = origin === `chrome-extension://${expectedExtensionId}`;
	const isFirefoxExtension = origin.startsWith("moz-extension://");
	if (!isChromeExtension && !isFirefoxExtension) {
		socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
		socket.destroy();
		return;
	}

	webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
		webSocketServer.emit("connection", webSocket, request);
	});
});

webSocketServer.on("connection", (webSocket, request) => {
	let authorized = false;
	const origin = request.headers.origin ?? "";

	webSocket.on("message", (rawMessage) => {
		let message;
		try {
			message = JSON.parse(rawMessage.toString());
		} catch {
			webSocket.close(1003, "Invalid JSON");
			return;
		}

		if (!authorized) {
			const validIdentity = message.type === "hello" && message.extensionId === expectedExtensionId;
			if (!validIdentity || (origin.startsWith("chrome-extension://") && origin !== `chrome-extension://${expectedExtensionId}`)) {
				webSocket.close(1008, "Extension identity mismatch");
				return;
			}
			if (activeExtension && activeExtension !== webSocket) activeExtension.close(1012, "Replaced by a new connection");
			authorized = true;
			activeExtension = webSocket;
			webSocket.send(JSON.stringify({ type: "ready" }));
			console.error("SNOW Bot extension connected to the MCP bridge.");
			return;
		}

		const pending = pendingRequests.get(message.id);
		if (!pending) return;
		clearTimeout(pending.timeout);
		pendingRequests.delete(message.id);
		if (message.error) pending.reject(new Error(message.error.message ?? "Extension request failed"));
		else pending.resolve(message);
	});

	webSocket.on("close", () => {
		if (activeExtension === webSocket) activeExtension = null;
		for (const [id, pending] of pendingRequests) {
			clearTimeout(pending.timeout);
			pending.reject(new Error("SNOW Bot extension disconnected"));
			pendingRequests.delete(id);
		}
		console.error("SNOW Bot extension disconnected from the MCP bridge.");
	});
});

function requestExtension(method, params = {}) {
	if (!activeExtension || activeExtension.readyState !== WebSocket.OPEN) {
		throw new Error("SNOW Bot is not connected. Open or reload the extension in your browser and retry.");
	}

	const id = nextRequestId++;
	return new Promise((resolve, reject) => {
		const timeout = setTimeout(() => {
			pendingRequests.delete(id);
			reject(new Error(`Timed out waiting for SNOW Bot (${method}).`));
		}, 15000);
		pendingRequests.set(id, { resolve, reject, timeout });
		activeExtension.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }), (error) => {
			if (!error) return;
			clearTimeout(timeout);
			pendingRequests.delete(id);
			reject(error);
		});
	});
}

const tools = [
	{
		name: "get_extension_debug_data",
		description: "Get extension identity, current shared configuration, and recent background logs.",
		inputSchema: {},
		readOnly: true,
	},
	{
		name: "get_current_bots",
		description: "Get the currently registered content-script bots and their tab assignments.",
		inputSchema: {},
		readOnly: true,
	},
	{
		name: "get_active_tabs",
		description: "Get active tabs in all windows, including every frame ID, parent frame ID, and frame URL.",
		inputSchema: {},
		readOnly: true,
	},
	{
		name: "get_script_authoring_guide",
		description: "Get the supported SNOW Bot script format, condition enums, and action types. Scripts saved by MCP are not run automatically.",
		inputSchema: {},
		readOnly: true,
	},
	{
		name: "list_scripts",
		description: "List saved script IDs, names, versions, and hidden status.",
		inputSchema: {},
		readOnly: true,
	},
	{
		name: "get_script",
		description: "Get a saved SNOW Bot script by ID, including its lines and actions.",
		inputSchema: { script_id: z.string().min(1) },
		readOnly: true,
	},
	{
		name: "list_templates",
		description: "List saved template IDs and names for use by InsertTemplate script actions.",
		inputSchema: {},
		readOnly: true,
	},
	{
		name: "save_script",
		description: "Create or update a SNOW Bot script with name and lines [{ conditionGroups: [{ conditions: [...] }], actions: [{ type, arguments }] }]. Use get_script_authoring_guide for enum values and action argument requirements. Omit id to create an id in the SCRIPT + current timestamp format; saving never executes it.",
		inputSchema: { script: z.record(z.string(), z.unknown()) },
		readOnly: false,
	},
	{
		name: "delete_script",
		description: "Delete a saved SNOW Bot script by ID.",
		inputSchema: { script_id: z.string().min(1) },
		readOnly: false,
		destructive: true,
	},
	{
		name: "inspect_active_page",
		description: "Read a bounded snapshot of headings and interactive-element metadata from the focused active tab. Does not read field values or change the page.",
		inputSchema: { max_elements: z.number().int().min(1).max(100).optional() },
		readOnly: true,
	},
];

function createMcpServer() {
	const server = new McpServer({ name: "snow-bot", version: "1.3.0" });
	for (const tool of tools) {
		server.registerTool(tool.name, {
			description: tool.description,
			inputSchema: tool.inputSchema,
			annotations: { readOnlyHint: tool.readOnly, destructiveHint: tool.destructive ?? false },
		}, async (arguments_) => {
			const response = await requestExtension("tools/call", { name: tool.name, arguments: arguments_ });
			if (response.error) throw new Error(response.error.message ?? "SNOW Bot tool call failed");
			return response.result;
		});
	}
	return server;
}

async function createMcpSession() {
	const server = createMcpServer();
	let sessionId;
	const transport = new StreamableHTTPServerTransport({
		sessionIdGenerator: randomUUID,
		onsessioninitialized: (id) => {
			sessionId = id;
			mcpSessions.set(id, { server, transport });
		},
	});
	transport.onclose = () => {
		if (sessionId) mcpSessions.delete(sessionId);
	};
	transport.onerror = (error) => console.error("SNOW Bot MCP transport error:", error.message);
	await server.connect(transport);
	return { server, transport };
}

httpServer.on("error", (error) => {
	console.error("SNOW Bot MCP bridge failed to start:", error.message);
	process.exitCode = 1;
});
httpServer.listen(port, "127.0.0.1", () => {
	console.error(`SNOW Bot MCP HTTP server listening on 127.0.0.1:${port}.`);
});

setInterval(() => {
	if (activeExtension) requestExtension("ping").catch((error) => console.error(error.message));
}, 20000);