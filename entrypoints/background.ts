import { LogFrom, Logger, SharedData, type SharedDataInner, type BotInstance, BotCommander, error_message, BotSelect, type ScriptMessageContext, background_check_conditions } from "@/components/basics";
import { registerMessageHandler, type Message, type MessageResponse, MessageType, withTimeout } from "@/components/messaging";
import { KEY_SHARED_DATA, APP_NAME, SCRIPTING_VERSION } from "@/components/constants";
import { ActionSetMethod, ActionKind, type Action, type ActionArguments, type Condition, type ConditionGroup, ConditionTargetType, ConditionType, type ForeachContext, type FunctionArgument, type Script, type ScriptLine, SCRIPTING_ACTIONS_TYPES, parseScriptObject, parseScriptReturnValue, testCondition, conditionType_toString } from "@/components/scripting";
import { play_audio } from "@/components/client";

const LOGGER = new Logger(LogFrom.background);
LOGGER.debug("start");

const MCP_PORT_NAME = "snow-bot-mcp";
const MCP_BRIDGE_URL = "ws://127.0.0.1:45127";
const MCP_PROTOCOL_VERSION = "2024-11-05";
const MCP_TOOLS = [
	{
		name: "get_extension_debug_data",
		description: "Get extension identity, current shared configuration, and recent background logs.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "get_current_bots",
		description: "Get the currently registered content-script bots and their tab assignments.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "get_active_tabs",
		description: "Get active tabs in all windows, including every frame ID, parent frame ID, and frame URL.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "get_script_authoring_guide",
		description: "Get the supported SNOW Bot script format, condition enums, and action types. Scripts saved by MCP are not run automatically.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "list_scripts",
		description: "List saved script IDs, names, versions, and hidden status.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "get_script",
		description: "Get a saved SNOW Bot script by ID, including its lines and actions.",
		inputSchema: {
			type: "object",
			properties: { script_id: { type: "string", minLength: 1 } },
			required: ["script_id"],
			additionalProperties: false,
		},
	},
	{
		name: "list_templates",
		description: "List saved template IDs and names for use by InsertTemplate script actions.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "save_script",
		description: "Create or update a SNOW Bot script with name and lines [{ conditionGroups: [{ conditions: [...] }], actions: [{ type, arguments }] }]. Use get_script_authoring_guide for enum values and action argument requirements. Omit id to create an id in the SCRIPT + current timestamp format; saving never executes it.",
		inputSchema: {
			type: "object",
			properties: {
				script: {
					type: "object",
					properties: {
						id: { type: "string" },
						name: { type: "string" },
						hide: { type: "boolean" },
						function_arguments: { type: "array", items: { type: "object" } },
						lines: { type: "array", items: { type: "object" } },
					},
					required: ["name", "lines"],
				},
			},
			required: ["script"],
			additionalProperties: false,
		},
	},
	{
		name: "delete_script",
		description: "Delete a saved SNOW Bot script by ID.",
		inputSchema: {
			type: "object",
			properties: { script_id: { type: "string", minLength: 1 } },
			required: ["script_id"],
			additionalProperties: false,
		},
	},
	{
		name: "inspect_active_page",
		description: "Read a bounded snapshot of headings and interactive-element metadata from the focused active tab. Does not read field values or change the page.",
		inputSchema: {
			type: "object",
			properties: { max_elements: { type: "integer", minimum: 1, maximum: 100 } },
			additionalProperties: false,
		},
	},
];

type McpRequest = {
	jsonrpc?: string;
	id?: string | number;
	method?: string;
	params?: Record<string, any>;
};

function mcpError(id: string | number, code: number, message: string) {
	return { jsonrpc: "2.0", id, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeScriptLines(value: unknown): ScriptLine[] {
	if (!Array.isArray(value)) throw new Error("script.lines must be an array");
	return value.map((line, lineIndex) => {
		if (!isRecord(line) || !Array.isArray(line.conditionGroups) || !Array.isArray(line.actions)) {
			throw new Error(`script.lines[${lineIndex}] must include conditionGroups and actions arrays`);
		}
		const conditionGroups: ConditionGroup[] = line.conditionGroups.map((group, groupIndex) => {
			if (!isRecord(group) || !Array.isArray(group.conditions)) {
				throw new Error(`script.lines[${lineIndex}].conditionGroups[${groupIndex}].conditions must be an array`);
			}
			const conditions: Condition[] = group.conditions.map((condition, conditionIndex) => {
				if (!isRecord(condition) || !isRecord(condition.target)
					|| typeof condition.type !== "number" || !Number.isInteger(condition.type) || condition.type < 0 || condition.type > 5
					|| typeof condition.string_value !== "string"
					|| typeof condition.target.target_type !== "number" || !Number.isInteger(condition.target.target_type)
					|| condition.target.target_type < 0 || condition.target.target_type > 4) {
					throw new Error(`Invalid condition at script.lines[${lineIndex}].conditionGroups[${groupIndex}].conditions[${conditionIndex}]`);
				}
				const target = condition.target;
				if (["element_selector", "attribute", "variable_scope", "variable_name"].some(key => target[key] !== undefined && typeof target[key] !== "string")) {
					throw new Error(`Condition target fields must be strings at script.lines[${lineIndex}].conditionGroups[${groupIndex}].conditions[${conditionIndex}]`);
				}
				if ((condition.target.target_type === ConditionTargetType.ELEMENT || condition.target.target_type === ConditionTargetType.ELEMENT_ATTRIBUTE)
					&& !target.element_selector) {
					throw new Error(`Element conditions require element_selector at script.lines[${lineIndex}].conditionGroups[${groupIndex}].conditions[${conditionIndex}]`);
				}
				if (condition.target.target_type === ConditionTargetType.ELEMENT_ATTRIBUTE && !target.attribute) {
					throw new Error(`Element attribute conditions require attribute at script.lines[${lineIndex}].conditionGroups[${groupIndex}].conditions[${conditionIndex}]`);
				}
				if (condition.target.target_type === ConditionTargetType.VARIABLE && (!target.variable_scope || !target.variable_name)) {
					throw new Error(`Variable conditions require variable_scope and variable_name at script.lines[${lineIndex}].conditionGroups[${groupIndex}].conditions[${conditionIndex}]`);
				}
				return {
					target: {
						target_type: condition.target.target_type as ConditionTargetType,
						...(typeof target.element_selector === "string" ? { element_selector: target.element_selector } : {}),
						...(typeof target.attribute === "string" ? { attribute: target.attribute } : {}),
						...(typeof target.variable_scope === "string" ? { variable_scope: target.variable_scope } : {}),
						...(typeof target.variable_name === "string" ? { variable_name: target.variable_name } : {}),
					},
					type: condition.type as ConditionType,
					string_value: condition.string_value,
				};
			});
			return { conditions };
		});
		const actions: Action[] = line.actions.map((action, actionIndex) => {
			if (!isRecord(action)) {
				throw new Error(`Invalid action at script.lines[${lineIndex}].actions[${actionIndex}]`);
			}
			const actionTypeInput = action.type;
			const actionArgumentsInput = action.arguments;
			if (!isRecord(actionTypeInput) || !isRecord(actionArgumentsInput)
				|| typeof actionTypeInput.name !== "string" || typeof actionTypeInput.kind !== "number" || !Number.isInteger(actionTypeInput.kind)) {
				throw new Error(`Invalid action at script.lines[${lineIndex}].actions[${actionIndex}]`);
			}
			const actionType = SCRIPTING_ACTIONS_TYPES.find(type => type.name === actionTypeInput.name && type.kind === actionTypeInput.kind);
			if (!actionType) throw new Error(`Unsupported action type "${actionTypeInput.name}"`);

			const arguments_: ActionArguments = {};
			for (const [key, argument] of Object.entries(actionArgumentsInput)) {
				if (key === "pass_variables" && isRecord(argument)) {
					const passVariables: Record<string, string> = {};
					for (const [name, value] of Object.entries(argument)) {
						if (typeof value !== "string") throw new Error("Action pass_variables values must be strings");
						passVariables[name] = value;
					}
					arguments_[key] = passVariables;
					continue;
				}
				if (typeof argument !== "string" && typeof argument !== "number" && typeof argument !== "boolean") {
					throw new Error(`Action argument "${key}" must be a string, number, or boolean`);
				}
				arguments_[key] = argument;
			}
			for (const definition of actionType.available_arguments) {
				const argument = arguments_[definition.argument];
				if (definition.required && (argument === undefined || argument === "")) {
					throw new Error(`Action "${actionType.name}" requires argument "${definition.argument}"`);
				}
			}
			return { type: actionType, arguments: arguments_ };
		});
		return { conditionGroups, actions };
	});
}

function normalizeFunctionArguments(value: unknown): FunctionArgument[] {
	if (!Array.isArray(value)) throw new Error("script.function_arguments must be an array");
	return value.map((argument, index) => {
		if (!isRecord(argument) || typeof argument.question !== "string" || typeof argument.varname !== "string") {
			throw new Error(`Invalid function argument at script.function_arguments[${index}]`);
		}
		const type = argument.type ?? "text";
		const varvalue = argument.varvalue ?? "";
		const delimiters = argument.delimiters ?? [];
		const optional = argument.optional ?? false;
		const trim = argument.trim ?? false;
		if (typeof type !== "string" || typeof varvalue !== "string"
			|| !Array.isArray(delimiters) || !delimiters.every(delimiter => typeof delimiter === "string")
			|| typeof optional !== "boolean" || typeof trim !== "boolean") {
			throw new Error(`Invalid function argument fields at script.function_arguments[${index}]`);
		}
		return { question: argument.question, varname: argument.varname, varvalue, type, delimiters, optional, trim };
	});
}

function normalizeScript(value: unknown, existingScripts: Script[]): Script {
	if (!isRecord(value)) throw new Error("script must be an object");
	if (typeof value.name !== "string" || value.name.trim().length === 0 || value.name.includes(" ")) {
		throw new Error("script.name must be a non-empty name without spaces");
	}
	const id = value.id === undefined ? "SCRIPT" + Date.now() : value.id;
	if (typeof id !== "string" || id.length === 0) throw new Error("script.id must be a non-empty string");
	const hide = value.hide ?? false;
	if (typeof hide !== "boolean") throw new Error("script.hide must be a boolean");
	if (existingScripts.some(script => script.name === value.name && script.id !== id)) {
		throw new Error(`A script named "${value.name}" already exists`);
	}
	return {
		version: SCRIPTING_VERSION,
		id,
		name: value.name,
		hide,
		function_arguments: normalizeFunctionArguments(value.function_arguments ?? []),
		lines: normalizeScriptLines(value.lines),
	};
}

// Initialize shared data from localStorage or use defaults
async function initializeSharedData(COMMANDER: BotCommander): Promise<SharedData> {
	await LOGGER.init_background();
	const stored = await storage.getItem<SharedDataInner>(KEY_SHARED_DATA);
	if (stored) {
		try {
			return new SharedData(LOGGER, COMMANDER, stored);
		} catch (error) {
			LOGGER.log("Failed to parse stored SharedData, using defaults");
		}
	}

	return new SharedData(LOGGER, COMMANDER);
}

export default defineBackground(() => {
	// In-memory storage for active bot instances (reconstructed on start)
	const COMMANDER = new BotCommander(LOGGER);
	const global_variables: Record<string, string> = {};
	let shared: SharedData;
	let handleMessage: ((message: Message, sender?: any) => Promise<MessageResponse<any>>) | undefined;
	const sharedReady = initializeSharedData(COMMANDER);

	registerMessageHandler(async (message, sender) => {
		await sharedReady;
		if (!handleMessage) return error_message("Background message handler is not ready");
		return handleMessage(message, sender);
	});

	function resolveActionArgument(value: string, local_variables: Record<string, string>): string {
		console.log("resolveActionArgument", value);
		
		if (typeof value !== "string") return value;
		console.log("resolveActionArgument 2222", value);
		
		return value.replace(/\$\{(local|global|persistent):([a-zA-Z0-9_\-]+)\}/g, (_match, scope, name) => {
			const variableName = String(name);
			switch (scope) {
				case "local":
					return local_variables[variableName] ?? "";
				case "global":
					return global_variables[variableName] ?? "";
				case "persistent":
					return shared?.data?.persistent_variables?.[variableName] ?? "";
			}
			return "";
		});
	}

	browser.runtime.onInstalled.addListener((details) => {
		if (details.reason === "install") {
			browser.tabs.create({ url: browser.runtime.getURL("/welcome.html") });
		}
	});

	browser.tabs.onActivated.addListener((activeInfo) => {
		LOGGER.debug("Tab activated", activeInfo.tabId);
		COMMANDER.trackFocusedTab(activeInfo.tabId);
	});

	browser.tabs.onRemoved.addListener((tabId) => {
		COMMANDER.forgetTab(tabId);
	});

	async function handleMcpRequest(request: McpRequest): Promise<Record<string, unknown> | undefined> {
		if (request?.jsonrpc !== "2.0" || typeof request.method !== "string") {
			return request?.id === undefined ? undefined : mcpError(request.id, -32600, "Invalid JSON-RPC request");
		}
		if (request.method === "notifications/initialized" || request.id === undefined) return undefined;

		try {
			let result: unknown;
			switch (request.method) {
				case "initialize":
					result = {
						protocolVersion: MCP_PROTOCOL_VERSION,
						capabilities: { tools: {} },
						serverInfo: {
							name: "snow-bot",
							version: browser.runtime.getManifest().version,
						},
					};
					break;
				case "ping":
					result = {};
					break;
				case "tools/list":
					result = { tools: MCP_TOOLS };
					break;
				case "tools/call": {
					const currentShared = await sharedReady;
					const toolName = request.params?.name;
					if (typeof toolName !== "string") return mcpError(request.id, -32602, "Missing tool name");

					let data: unknown;
					switch (toolName) {
						case "get_extension_debug_data":
							data = {
								extension: {
									id: browser.runtime.id,
									version: browser.runtime.getManifest().version,
								},
								sharedData: currentShared.export(),
								recentLogs: LOGGER.log_array,
							};
							break;
						case "get_current_bots":
							data = COMMANDER.getBotDiagnostics();
							break;
						case "get_active_tabs": {
							const tabs = await browser.tabs.query({ active: true });
							data = await Promise.all(tabs.map(async (tab) => {
								let frames: Array<{ frameId: number; parentFrameId: number; url: string }> = [];
								let frameError: string | undefined;
								if (tab.id !== undefined) {
									try {
										frames = (await browser.webNavigation.getAllFrames({ tabId: tab.id }) ?? []).map((frame) => ({
											frameId: frame.frameId,
											parentFrameId: frame.parentFrameId,
											url: frame.url,
										}));
									} catch (error) {
										frameError = error instanceof Error ? error.message : String(error);
									}
								}
								return {
									tabId: tab.id,
									windowId: tab.windowId,
									title: tab.title,
									url: tab.url,
									frames,
									...(frameError ? { frameError } : {}),
								};
							}));
							break;
						}
					case "get_script_authoring_guide":
						data = {
							version: SCRIPTING_VERSION,
							scriptShape: {
								version: SCRIPTING_VERSION,
								id: "optional; omit when creating a script",
								name: "UniqueNameWithoutSpaces",
								hide: false,
								function_arguments: [],
								lines: [{ conditionGroups: [], actions: [] }],
							},
							conditionTypes: [
								{ name: "IS", value: ConditionType.IS },
								{ name: "IS_NOT", value: ConditionType.IS_NOT },
								{ name: "CONTAINS", value: ConditionType.CONTAINS },
								{ name: "CONTAINS_NOT", value: ConditionType.CONTAINS_NOT },
								{ name: "EXISTS", value: ConditionType.EXISTS },
								{ name: "EXISTS_NOT", value: ConditionType.EXISTS_NOT },
							],
							conditionTargetTypes: [
								{ name: "URL", value: ConditionTargetType.URL },
								{ name: "HOSTNAME", value: ConditionTargetType.HOSTNAME },
								{ name: "ELEMENT", value: ConditionTargetType.ELEMENT },
								{ name: "ELEMENT_ATTRIBUTE", value: ConditionTargetType.ELEMENT_ATTRIBUTE },
								{ name: "VARIABLE", value: ConditionTargetType.VARIABLE },
							],
							actionSetMethods: [
								{ name: "STRING", value: ActionSetMethod.STRING },
								{ name: "DATE_NOW_PLUS_DAYS", value: ActionSetMethod.DATE_NOW_PLUS_DAYS },
								{ name: "TEMPLATE", value: ActionSetMethod.TEMPLATE },
							],
							actionTypes: SCRIPTING_ACTIONS_TYPES.map(({ name, kind, message_type, available_arguments }) => ({
								name, kind, message_type, available_arguments,
							})),
							actionEncoding: "Each action is { type: one entry from actionTypes, arguments: { ... } }. Each condition is { target: { target_type, element_selector?, attribute?, variable_scope?, variable_name? }, type, string_value }. Conditions inside a group are AND; groups are OR.",
							execution: "Saving a script never runs it. Run it explicitly from SNOW Bot's Script Editor.",
						};
						break;
					case "list_scripts":
						data = currentShared.data.scripts.map(({ id, name, version, hide }) => ({ id, name, version, hide }));
						break;
					case "get_script": {
						const args = isRecord(request.params?.arguments) ? request.params.arguments : {};
						if (typeof args.script_id !== "string" || args.script_id.length === 0) {
							throw new Error("script_id must be a non-empty string");
						}
						const script = currentShared.data.scripts.find(item => item.id === args.script_id);
						if (!script) throw new Error(`Script "${args.script_id}" was not found`);
						data = script;
						break;
					}
					case "list_templates":
						data = currentShared.data.templates.map(({ id, name }) => ({ id, name }));
						break;
					case "save_script": {
						const args = isRecord(request.params?.arguments) ? request.params.arguments : {};
						const script = normalizeScript(args.script, currentShared.data.scripts);
						await currentShared.setScript(script);
						data = { saved: true, script };
						break;
					}
					case "delete_script": {
						const args = isRecord(request.params?.arguments) ? request.params.arguments : {};
						if (typeof args.script_id !== "string" || args.script_id.length === 0) {
							throw new Error("script_id must be a non-empty string");
						}
						if (!currentShared.data.scripts.some(script => script.id === args.script_id)) {
							throw new Error(`Script "${args.script_id}" was not found`);
						}
						await currentShared.deleteScript(args.script_id);
						data = { deleted: true, script_id: args.script_id };
						break;
					}
					case "inspect_active_page": {
						const args = isRecord(request.params?.arguments) ? request.params.arguments : {};
						const maxElements = args.max_elements ?? 50;
						if (typeof maxElements !== "number" || !Number.isInteger(maxElements) || maxElements < 1 || maxElements > 100) {
							throw new Error("max_elements must be an integer between 1 and 100");
						}
						const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
						if (tab?.id === undefined) throw new Error("No focused active browser tab was found");
						const response = await browser.tabs.sendMessage(tab.id, {
							type: MessageType.INSPECT_PAGE,
							data: { max_elements: maxElements },
						});
						if (!response?.success) throw new Error(response?.error ?? "The active page could not be inspected");
						data = response.data;
						break;
					}
					default:
						return mcpError(request.id, -32602, `Unknown tool: ${toolName}`);
				}

				result = {
					content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
					isError: false,
				};
				break;
			}
			default:
				return mcpError(request.id, -32601, `Method not found: ${request.method}`);
		}

		return { jsonrpc: "2.0", id: request.id, result };
	} catch (error) {
		return mcpError(request.id, -32603, error instanceof Error ? error.message : String(error));
	}
}

	browser.runtime.onConnectExternal.addListener((port) => {
		if (port.name !== MCP_PORT_NAME) return;

		const manifest = browser.runtime.getManifest() as unknown as {
			externally_connectable?: { ids?: string[] };
		};
		const allowedClientIds = manifest.externally_connectable?.ids ?? [];
		if (!port.sender?.id || !allowedClientIds.includes(port.sender.id)) {
			port.disconnect();
			return;
		}

		port.onMessage.addListener(async (request: McpRequest) => {
			const response = await handleMcpRequest(request);
			if (response) port.postMessage(response);
		});
	});

	function connectMcpLocalBridge() {
		const socket = new WebSocket(MCP_BRIDGE_URL);
		socket.addEventListener("open", () => {
			socket.send(JSON.stringify({ type: "hello", extensionId: browser.runtime.id }));
		});
		socket.addEventListener("message", async (event) => {
			if (typeof event.data !== "string") return;
			let request: McpRequest;
			try {
				request = JSON.parse(event.data);
			} catch {
				return;
			}
			const response = await handleMcpRequest(request);
			if (response && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(response));
		});
		socket.addEventListener("close", () => setTimeout(connectMcpLocalBridge, 10000));
		socket.addEventListener("error", () => socket.close());
	}
	connectMcpLocalBridge();

	async function template_execute_insert(_bot: BotInstance|undefined, template_id: string, options: Object, local_variables: Record<string, string>, message_context?: ScriptMessageContext) {
		const bot = _bot ?? await COMMANDER.getBotFocus();
		const template = shared.get_template(template_id);
		let content = resolveActionArgument(template.content, local_variables);
		for (const [key, value] of Object.entries(shared.data.persistent_variables)) {
			content = content.split("["+key+"]").join(value);
		}
		return bot.sendMessage(MessageType.INSERT_TEMPLATE, {...options, content: content }, message_context);
	}

	sharedReady.then(async (loadedShared) => {
		shared = loadedShared;
		LOGGER.log("Background script initialized", { id: browser.runtime.id });

		/**
		 * Message handler for all incoming messages
		 */
		handleMessage = async function(message: Message, sender?: any): Promise<MessageResponse<any>> {
			LOGGER.debug(`Received message: ${message.type}`, message);

			try {
				switch (message.type) {
					case MessageType.GET_LOGS:
						// Return array of recent logs
						return success_message(LOGGER.log_array);
					
					case MessageType.SAVE_LOG:
						// Save a log entry from popup or background
						LOGGER.log_array.push(message.data);
						LOGGER.save();
						return success_message({});

					case MessageType.GET_STATE:
						// Return current shared data
						LOGGER.debug("shared.export()", shared.export())
						const response = success_message(JSON.stringify(shared.export(), null));
						return response;

					case MessageType.UPDATE_SHARED_DATA: {
						// Update active state
						const data = message.data;
						if (data) {
							return await shared.applyStateChange(data);
						}
						return error_message("Invalid new sharedData");
					}

					case MessageType.GET_BOT_ID: {
						// Content script requests its bot_id
						console.log("sender", sender);
						if (!sender) throw new Error("Could not determine sender");
						if (!sender.tab) throw new Error("Could not determine sender.tab");
						if (!sender.tab.id) throw new Error("Could not determine sender.tab.id");
						
						const tabId = sender.tab.id;
						const hostname = message.data.hostname;
						if (typeof message.data.hostname !== "string") return error_message("Could not determine hostname");

						const bot = COMMANDER.add_bot(BotSelect.BOT_ID, tabId, hostname);
						return success_message({ bot_id: bot.bot_id });
					}

					case MessageType.BOT_READY: {
						// Content script signals it's ready / no longer busy
						const bot = COMMANDER.set_busy(message.data.bot_id, false);
						LOGGER.log(`Bot is ready: ${bot.bot_id} on tab ${bot.tabId}, href: ${message.data.href}`);

						return success_message({ bot_id: bot.bot_id, acknowledged: true });
					}

					case MessageType.ELEMENT_SELECTOR: {
						// Broadcast start signal to all bots and wait for first successful selector reply
						const { session_id } = message.data || {};

						try {
							// Wait for the first bot that returns a selector
							const winner = await COMMANDER.sendMessageAll(MessageType.ELEMENT_SELECTOR,
								{ session_id, active: true }
							);
							LOGGER.debug("ELEMENT_SELECTOR winner", winner)
							// Tell all bots to stop selection mode (abort others)
							await COMMANDER.sendMessageAll(MessageType.ELEMENT_SELECTOR, { session_id, active: false });
							return success_message({ selector: winner.data.selector });
						} catch (error) {
							// No bot returned a selector — ensure all are aborted
							await COMMANDER.sendMessageAll(MessageType.ELEMENT_SELECTOR, { session_id, active: false });
							return error_message('No element selected');
						}
					}

					case MessageType.RELAY_COMMAND: {
						// Execute an action (will be processed by content)
						// we also gather the bot selection method from popup
						LOGGER.debug("Action queued for execution", message.data);

						const bot_select = message.data.bot_select as BotSelect;
						switch (bot_select) {
							case BotSelect.BOT_ID: return COMMANDER.sendMessage(message.data.bot_id, message.data.type, message.data.data);
							case BotSelect.ACTIVE_TAB: return COMMANDER.sendMessageFocus(message.data.type, message.data.data);
							case BotSelect.ALL: 
								await COMMANDER.sendMessageAll(message.data.type, message.data.data);
								return success_message({});
							default: return error_message("RELAY_COMMAND: Unknown BotSelect:" + bot_select);
						}
					}

					case MessageType.SET_TEMPLATE: {
						// Handle template creation/update/deletion
						const { template, action, templateId } = message.data || {};

						if (action === 'delete' && templateId) {
							const templates = shared.data.templates;
							shared.applyStateChange({
								templates: templates.filter(t => t.id !== templateId),
							});
							LOGGER.debug(`Template deleted: ${templateId}`);
							return success_message({});
						}

						if (template) {
							const templates = shared.data.templates;
							const index = templates.findIndex(t => t.id === template.id);

							if (index >= 0) {
								templates[index] = template;
							} else {
								templates.push(template);
							}

							shared.applyStateChange({ templates });
							LOGGER.debug(`Template saved: ${template.id}`);

							return success_message({});
						}

						return error_message("Invalid template data");
					}

					case MessageType.INSERT_TEMPLATE: {
						let { template_id } = message.data || {};

						if (template_id) {
							const result = await template_execute_insert(await COMMANDER.getBotFocus(), template_id, {}, {})
							if (result.success) {
								return success_message(result.data);
							} else {
								return error_message(result.error);
							}
						}
						return error_message("Invalid template_id "+template_id);
					}

				case MessageType.EXECUTE_SCRIPT: {
					let { session_id, script_id, function_arguments } = message.data || {};
					if (typeof session_id !== "number") session_id = null;

					if (script_id) {
						const script = shared.get_script(script_id);
						if (script) {
							void script_worker(session_id, script, function_arguments ?? {}, true);
							return success_message({});
						}
						progress_report(session_id, { name: String(script_id) } as Script, "error", "Invalid script with id " + script_id);
					}
					return error_message("Invalid script with id "+script_id);
				}
					
					case MessageType.TRIGGER_FIRED: {
						let { session_id, focus_bot, bot_id, trigger_id } = message.data || {};
						if (typeof session_id !== "number") session_id = null;
						const bot = focus_bot? await COMMANDER.getBotFocus() : await COMMANDER.getBot(bot_id);
						if(!trigger_id) return error_message("Invalid trigger with id "+trigger_id);
						const trigger = shared.get_trigger(trigger_id);
						if (!trigger) {
							progress_report(session_id, { name: String(trigger_id) } as Script, "error", "Invalid trigger with id " + trigger_id);
							return error_message("Invalid trigger with id "+trigger_id);
						}
						const script = shared.get_script(trigger.script_id);
						if (!script) {
							progress_report(session_id, { name: trigger.name } as Script, "error", "Trigger `"+trigger.name+"` references missing script `"+trigger.script_id+"`.");
							return error_message("Trigger #"+trigger_id+" references missing script");
						}

						if (trigger.conditionGroups.length) {
							const lineContext = conditionGroupsToMessageContext(trigger.conditionGroups);
							const result = await checkConditions(trigger.conditionGroups, {}, lineContext, bot, undefined);
							if(!result.success || !result.result) return error_message("Trigger #"+trigger_id+" conditions failed. "+result.error);
						}

						progress_report(session_id, script, "progress", "Trigger `"+trigger.name+"` conditions fulfilled.");
						void script_worker(session_id, script, {}, true, bot);
						return success_message({});
					}

					default:
						LOGGER.log(`Unknown message type: ${message.type}`);
						return error_message(`Unknown message type: ${message.type}`);
				}
			} catch (error) {
				LOGGER.log("Error processing message", error);
				return error_message(error instanceof Error ? error.message : String(error));
			}
		}

		// create function to send progress reports
		async function progress_report(session_id: number|null, script: Script, kind: "progress" | "error" | "info" | "response", message: string, result?: Record<string, string> | Record<string, string>[]) {
			LOGGER.log("PROGRESS_REPORT", message);
			if(session_id === null) return;

			try {
				await browser.runtime.sendMessage({
					type: MessageType.PROGRESS_REPORT,
					data: { session_id, kind, message, meta: script.name, ...(result ? { result } : {}) }
				});
			} catch (error) {
				LOGGER.log("PROGRESS_REPORT", error);
			}
		}

		async function report_script_issue(session_id: number|null, script: Script, context: string, error: unknown) {
			const errorText = error instanceof Error ? error.message : String(error);
			LOGGER.log(context, error);
			progress_report(session_id, script, "error", `${context}: ${errorText}`);
		}

		function conditionGroupsToMessageContext(conditionGroups: ConditionGroup[]): ScriptMessageContext {
			const groups = conditionGroups
				.map(group => ({ conditions: group.conditions.filter(condition =>
					condition.target.target_type === ConditionTargetType.HOSTNAME || condition.target.target_type === ConditionTargetType.URL
				) }))
				.filter(group => group.conditions.length);
			return { conditionGroups: groups };
		}

		async function checkConditionGroup(conditions: Condition[], local_variables: Record<string, string>, message_context: ScriptMessageContext, bot?: BotInstance, foreach_context?: ForeachContext): Promise<{ success: boolean; result: boolean; error: string; message_context: ScriptMessageContext }> {
			const variableConditions: Condition[] = [];
			const urlConditions: Condition[] = [];
			const otherConditions: Condition[] = [];
			for (let condIndex = 0; condIndex < conditions.length; condIndex++) {
				const condition = conditions[condIndex]!;
				if (condition.target.target_type === ConditionTargetType.VARIABLE) {
					variableConditions.push(condition);
				} else if (condition.target.target_type === ConditionTargetType.HOSTNAME
					|| condition.target.target_type === ConditionTargetType.URL
				) {
					urlConditions.push(condition);
				} else {
					otherConditions.push(condition);
				}
			}

			for (let condIndex = 0; condIndex < variableConditions.length; condIndex++) {
				const condition = variableConditions[condIndex]!;
				const scope = condition.target.variable_scope;
				const name = condition.target.variable_name;
				if (!scope || !name) {
					return { success: false, result: false, error: "Condition "+condIndex+": Variable condition missing scope or name", message_context };
				}
				const value1 = getVariable(local_variables, scope, name);
				const value2 = resolveActionArgument(condition.string_value, local_variables);
				const debug_text = `Condition ${condIndex}: Variable ${scope}:${name} ${JSON.stringify(value1)} ${conditionType_toString(condition.type)} ${JSON.stringify(condition.string_value)} ${value2}`;
				LOGGER.debug(debug_text);
				if (!testCondition(condition.type, value1, value2)) {
					return {
						success: true,
						result: false,
						error: "Failed "+debug_text,
						message_context,
					};
				}
			}

			if (urlConditions.length > 0) {
				if (!message_context) {
					message_context = { conditionGroups: [{ conditions: urlConditions }] };
				}

				let bot_is_none: boolean;
				try {
					bot = bot ?? await COMMANDER.getBotFocus();
					bot_is_none = false;
				} catch {
					bot_is_none = true;
					LOGGER.debug("COMMANDER.getBotFocus was unable to get a bot, but this can be intended behavihour then opening new URLs");
				}

				for(const c of urlConditions) {
					// Exists checks
					switch (c.type) {
						case ConditionType.EXISTS: {
							if(bot_is_none) {
								return { success: true, result: false, error: "", message_context };
							}
							continue;
						}
						case ConditionType.EXISTS_NOT
							|| ConditionType.IS_NOT
							|| ConditionType.CONTAINS_NOT
						: {
							if(bot_is_none) {
								return { success: true, result: true, error: "", message_context };
							}
							continue;
						}
						default:
							break;
					}
				}
				
				if(!bot) return { success: true, result: false, error: "", message_context };
				const result = background_check_conditions(await bot.getUrl(), message_context);
				if(!result) return { success: true, result: false, error: "", message_context };
			}

			if (otherConditions.length > 0) {
				bot = bot ?? await COMMANDER.getBotFocus();
				const messageData: Record<string, any> = { conditionGroups: [{ conditions: otherConditions }] };
				if (foreach_context) {
					messageData.foreach_selector = foreach_context.foreach_selector;
					messageData.foreach_index = foreach_context.foreach_index;
				}
				const response = await bot.sendMessage(MessageType.CHECK_CONDITIONS, messageData, message_context);
				return {
					success: response.success,
					result: response.data?.result,
					error: response.success? (response.data?.message ?? "") : (response.error ?? ""),
					message_context,
				};
			}
			return { success: true, result: true, error: "", message_context };
		}

		async function checkConditions(conditionGroups: ConditionGroup[], local_variables: Record<string, string>, message_context: ScriptMessageContext, bot?: BotInstance, foreach_context?: ForeachContext): Promise<{ success: boolean; result: boolean; error: string; message_context?: ScriptMessageContext }> {
			if (!conditionGroups.length) return { success: true, result: true, error: "", message_context };
			let lastResult: { success: boolean; result: boolean; error: string; message_context?: ScriptMessageContext } = { success: true, result: false, error: "", message_context };
			for (const group of conditionGroups) {
				const groupContext = conditionGroupsToMessageContext([group]);
				const result = await checkConditionGroup(group.conditions, local_variables, message_context, bot, foreach_context);
				if (!result.success) return result;
				if (result.result) return result;
				lastResult = result;
			}
			return lastResult;
		}

		class ExitAllScriptsError extends Error {}
		
		function getVariable(local_variables: Record<string, string>, scope: string, name: string): string | null {
			switch (scope) {
				case 'local': return local_variables[name] ?? null;
				case 'global': return global_variables[name] ?? null;
				case 'persistent': return shared.data.persistent_variables[name] ?? null;
				default: return null;
			}
		}

		function readLocalObject(local_variables: Record<string, string>, name: string): Record<string, string> {
			const serialized = local_variables[name];
			if (serialized === undefined) throw new Error(`Object "${name}" has not been created`);
			return parseScriptObject(serialized, name);
		}

		function readLocalReturnValue(local_variables: Record<string, string>, name: string): Record<string, string> | Record<string, string>[] {
			const serialized = local_variables[name];
			if (serialized === undefined) throw new Error(`Return value "${name}" does not exist`);
			return parseScriptReturnValue(serialized, name);
		}

		function createPageLoadWaiter(tabId: number, previousUrl: string, expectedUrl?: string) {
			let navigationStarted = false;
			let finished = false;
			let pollTimeoutId: ReturnType<typeof setTimeout> | undefined;
			let resolvePromise: () => void = () => {};
			let rejectPromise: (error: Error) => void = () => {};
			const promise = new Promise<void>((resolve, reject) => {
				resolvePromise = resolve;
				rejectPromise = reject;
			});

			const finish = (error?: Error) => {
				if (finished) return;
				finished = true;
				clearTimeout(timeoutId);
				if (pollTimeoutId !== undefined) clearTimeout(pollTimeoutId);
				browser.tabs.onUpdated.removeListener(onUpdated);
				if (error) rejectPromise(error);
				else resolvePromise();
			};
			const observe = (status?: string, url?: string) => {
				if (status === "loading" || (url !== undefined && url !== previousUrl)) {
					navigationStarted = true;
				}
				if (status === "complete" && (navigationStarted || (expectedUrl !== undefined && url === expectedUrl))) finish();
			};
			const onUpdated = (updatedTabId: number, changeInfo: { status?: string; url?: string }, tab: { url?: string }) => {
				if (updatedTabId === tabId) observe(changeInfo.status, changeInfo.url ?? tab.url);
			};
			const pollTabStatus = async () => {
				if (finished) return;
				try {
					const tab = await browser.tabs.get(tabId);
					observe(tab.status, tab.url);
				} catch (error) {
					finish(error instanceof Error ? error : new Error(String(error)));
					return;
				}
				if (!finished) pollTimeoutId = setTimeout(() => void pollTabStatus(), 250);
			};
			const timeoutId = setTimeout(() => {
				finish(new Error(`Timed out waiting for tab ${tabId} to finish loading`));
			}, 30000);
			browser.tabs.onUpdated.addListener(onUpdated);
			void pollTabStatus();

			return {
				promise,
				check: (tab: { status?: string; url?: string }) => observe(tab.status, tab.url),
				cancel: () => finish(),
			};
		}

		// pass_variables become local_variables
		async function script_worker(session_id: number|null, script: Script, pass_variables: Record<string, string>, is_main: boolean, bot?: BotInstance, foreach_context?: ForeachContext) {
			try {
				// We do not get bot focus on start, because we have actions that opens URLs -> new bot
				// const bot = _bot  ?? await COMMANDER.getBotFocus();
				progress_report(session_id, script, "progress", "Script `" + script.name + "` started");

				const local_variables: Record<string, string> = pass_variables;
				function setVariable(scope: string, name: string, value: string) {
					if (!name) return;
					switch (scope) {
						case 'local':
							local_variables[name] = value;
							break;
						case 'global':
							global_variables[name] = value;
							break;
						case 'persistent': {
							const persistent_variables = { ...shared.data.persistent_variables, [name]: value };
							shared.applyStateChange({ persistent_variables });
							break;
						}
					}
				}

				for (let index = 0; index < script.lines.length; index++) {
					const script_line = script.lines[index]!;
					const lineContext = conditionGroupsToMessageContext(script_line.conditionGroups);
					if (script_line.conditionGroups.length) {
						const result = await checkConditions(script_line.conditionGroups, local_variables, lineContext, bot, foreach_context);
						// "No bot available with the current conditions" -> ERROR, should skip instead
						LOGGER.debug("line #"+index+" sendMessage_filtered_frames0 result ", result);
						if (!result.success) {
							progress_report(session_id, script, "error", "Script `"+script.name+"` line #"+index+" aborted. "+result.error);
							// should not abort here on false
							return;
						}
						if (!result.result) {
							progress_report(session_id, script, "info", "Script `"+script.name+"`: line #"+index+" skipped — condition false: "+result.error);
							continue;
						}
						progress_report(session_id, script, "progress", "Script `"+script.name+"`: line #"+index+" — All conditions are true.");
					}

					for (let actionIndex = 0; actionIndex < script_line.actions.length; actionIndex++) {
						const action = script_line.actions[actionIndex]!;
						try {
							switch (action.type.kind) {
								case ActionKind.SCRIPT: {
									if (!action.arguments.id) throw new Error("Error in script#" + script.id + ": script_id is invalid");
									const action_script = shared.get_script(action.arguments.id);
									if (!action_script) throw new Error("Error in script#"+script.id+": missing nested script `"+action.arguments.id+"`");
									progress_report(session_id, script, "progress", "START Action: Script `"+action_script.name+"` from Script `"+script.name+"`.");
									const pass_vars: Record<string, string> = {};
									if (action.arguments.pass_variables) {
										for(const [name, value] of Object.entries(action.arguments.pass_variables)) {
											pass_vars[name] = resolveActionArgument(value, local_variables);
										}
									}
									await script_worker(session_id, action_script, pass_vars, false, bot);
									progress_report(session_id, script, "progress", "DONE  Action: Script `"+action_script.name+"` from Script `"+script.name+"`.");
								break;
								}
								case ActionKind.SET_VARIABLE: {
									const scope = action.arguments.scope;
									const name = action.arguments.name;
									if (!scope) throw new Error("Error in script#" + script.id + ": variable scope is invalid");
									if (!name) throw new Error("Error in script#" + script.id + ": variable name is invalid");

									if (action.arguments.set_method === ActionSetMethod.TEMPLATE) {
										// send INSERT_TEMPLTE with return_content option
										const response = await template_execute_insert(bot, action.arguments.id as string, { return_content: true }, local_variables, lineContext);
										if (!response.success) {
											throw new Error("Failed to resolve template content: " + response.error);
										}
										setVariable(scope, name, response.data.resolvedContent);
									} else {
										const value = resolveActionArgument(action.arguments.value ?? "", local_variables);
										setVariable(scope, name, value);
									}
									break;
								}
								case ActionKind.ASSIGN_VARIABLE_ELEMENT_ATTRIBUTE: {
									bot = await COMMANDER.getBotFocus();
									const scope = action.arguments.scope;
									const name = action.arguments.name;
									if (!scope) throw new Error("Error in script#" + script.id + ": variable scope is invalid");
									if (!name) throw new Error("Error in script#" + script.id + ": variable name is invalid");

									const element_selector = resolveActionArgument(action.arguments.element_selector ?? "", local_variables);
									const attribute = resolveActionArgument(action.arguments.attribute ?? "", local_variables);
									if (!element_selector) throw new Error("Error in script#" + script.id + ": element_selector is invalid");
									if (!attribute) throw new Error("Error in script#" + script.id + ": attribute is invalid");

									const getAttrData: Record<string, any> = {
										element_selector,
										attribute,
									};
									if (foreach_context) {
										getAttrData.foreach_selector = foreach_context.foreach_selector;
										getAttrData.foreach_index = foreach_context.foreach_index;
									}
									const result = await withTimeout(
										bot.sendMessage(MessageType.GET_ELEMENT_ATTRIBUTE, getAttrData),
										5000,
										`Timed out while reading element attribute for selector ${element_selector}`
									);
									if (!result.success) {
										throw new Error("Failed to get element attribute: " + result.error);
									}
									const value = result.data?.value.toString() ?? "";
									setVariable(scope, name, value);
									break;
								}
								case ActionKind.CREATE_OBJECT: {
									const name = resolveActionArgument(action.arguments.name ?? "", local_variables);
									if (!name) throw new Error("Object name is invalid");
									setVariable("local", name, "{}");
									break;
								}
								case ActionKind.SET_OBJECT_PROPERTY: {
									const name = resolveActionArgument(action.arguments.name ?? "", local_variables);
									const property = resolveActionArgument(action.arguments.property ?? "", local_variables);
									if (!name) throw new Error("Object name is invalid");
									if (!property) throw new Error("Object property is invalid");
									const object = readLocalObject(local_variables, name);
									Object.defineProperty(object, property, {
										value: resolveActionArgument(action.arguments.value ?? "", local_variables),
										enumerable: true,
										writable: true,
										configurable: true,
									});
									setVariable("local", name, JSON.stringify(object));
									break;
								}
								case ActionKind.RETURN_OBJECT: {
									const name = resolveActionArgument(action.arguments.name ?? "", local_variables);
									if (!name) throw new Error("Object name is invalid");
									const result = readLocalReturnValue(local_variables, name);
									await progress_report(session_id, script, "response", `Returned object "${name}"`, result);
									return;
								}
								case ActionKind.ASSIGN_CURRENT_URL: {
									bot = bot ?? await COMMANDER.getBotFocus();
									const scope = action.arguments.scope;
									const name = action.arguments.name;
									if (!scope) throw new Error("Variable scope is invalid");
									if (!name) throw new Error("Variable name is invalid");
									setVariable(scope, name, await bot.getUrl());
									break;
								}
								case ActionKind.CLICK_AND_WAIT_FOR_NAVIGATION: {
									bot = bot ?? await COMMANDER.getBotFocus();
									const element_selector = resolveActionArgument(action.arguments.element_selector ?? "", local_variables);
									if (!element_selector) throw new Error("Element selector is invalid");
									const hrefData: Record<string, any> = {
										element_selector,
										attribute: "href",
									};
									if (foreach_context) {
										hrefData.foreach_selector = foreach_context.foreach_selector;
										hrefData.foreach_index = foreach_context.foreach_index;
									}
									const hrefResult = await withTimeout(
										bot.sendMessage(MessageType.GET_ELEMENT_ATTRIBUTE, hrefData),
										5000,
										`Timed out while reading href for selector ${element_selector}`
									);
									if (!hrefResult.success) throw new Error(`Failed to read href for ${element_selector}: ${hrefResult.error}`);
									const href = hrefResult.data?.value?.toString() ?? "";
									const previousUrl = await bot.getUrl();
									const targetUrl = href ? new URL(href, previousUrl).href : undefined;
									const tabId = bot.tabId;
									const waiter = createPageLoadWaiter(tabId, previousUrl, targetUrl);
									try {
										if (targetUrl) {
											const updatedTab = await browser.tabs.update(tabId, { url: targetUrl });
											if (updatedTab) waiter.check(updatedTab);
											waiter.check(await browser.tabs.get(tabId));
										} else {
											const response = await withTimeout(
												bot.sendMessage(MessageType.TRIGGER_ELEMENT_EVENT, {
													element_selector,
													event_type: "click",
													...(foreach_context && {
														foreach_selector: foreach_context.foreach_selector,
														foreach_index: foreach_context.foreach_index,
													}),
												}),
												5000,
												`Timed out while clicking ${element_selector}`
											);
											if (!response.success) throw new Error(`Failed to click ${element_selector}: ${response.error}`);
										}
										await waiter.promise;
										bot = await COMMANDER.waitForTabBot(tabId);
									} catch (error) {
										waiter.cancel();
										throw error;
									}
									break;
								}
								case ActionKind.MESSAGE_TYPE: {
									if (!action.type.message_type) throw new Error("Error in script#" + script.id + ": action.type.message_type is invalid");
									progress_report(session_id, script, "progress", "START Action: " + action.type.name);

									switch (action.type.message_type) {
										case MessageType.INSERT_TEMPLATE: {
											if (!action.arguments.id) throw new Error("Error in script#" + script.id + ": id is invalid");
											if (!action.arguments.element_selector) throw new Error("Error in script#" + script.id + ": element_selector is invalid");

											const insertData: Record<string, any> = {
												element_selector: resolveActionArgument(action.arguments.element_selector ?? "", local_variables),
												delete_insert: true,
												dispatch_input: action.arguments.dispatch_input,
												dispatch_change: action.arguments.dispatch_change,
											};
											if (foreach_context) {
												insertData.foreach_selector = foreach_context.foreach_selector;
												insertData.foreach_index = foreach_context.foreach_index;
											}
											const result = await template_execute_insert(bot, action.arguments.id as string, insertData, local_variables, lineContext);
											if (!result.success) {
												progress_report(session_id, script, "error", "Script `"+script.name+"` aborted. Action "+action.type.message_type+" failed. "+result.error);
												return;
											}
											break;
										}

										case MessageType.SET_ELEMENT_ATTRIBUTE: {
											bot = await COMMANDER.getBotFocus();
											if (!action.arguments.element_selector) throw new Error("Error in script#"+script.id+": element_selector is invalid");
											if (!action.arguments.attribute) throw new Error("Error in script#"+script.id+": attribute is invalid");
											const setAttrData: Record<string, any> = {
												element_selector: resolveActionArgument(action.arguments.element_selector ?? "", local_variables),
												attribute: action.arguments.attribute,
												set_method: action.arguments.set_method,
												value: resolveActionArgument(action.arguments.value ?? "", local_variables),
												dispatch_input: action.arguments.dispatch_input,
												dispatch_change: action.arguments.dispatch_change,
											};
											if (foreach_context) {
												setAttrData.foreach_selector = foreach_context.foreach_selector;
												setAttrData.foreach_index = foreach_context.foreach_index;
											}
											const result = await bot.sendMessage(action.type.message_type, setAttrData, lineContext);
											if (!result.success) {
												progress_report(session_id, script, "error", "Script `"+script.name+"` aborted. Action "+action.type.message_type+" failed. "+result.error);
												return;
											}
											break;
										}

										case MessageType.TRIGGER_ELEMENT_EVENT: {
											bot = await COMMANDER.getBotFocus();
											if (!action.arguments.element_selector) throw new Error("Error in script#"+script.id+": element_selector is invalid");
											if (!action.arguments.event_type) throw new Error("Error in script#"+script.id+": event_type is invalid");
											const triggerData: Record<string, any> = {
												element_selector: resolveActionArgument(action.arguments.element_selector ?? "", local_variables),
												event_type: action.arguments.event_type,
											};
											if (foreach_context) {
												triggerData.foreach_selector = foreach_context.foreach_selector;
												triggerData.foreach_index = foreach_context.foreach_index;
											}
											const result = await bot.sendMessage(action.type.message_type, triggerData, lineContext);
											if (!result.success) {
												progress_report(session_id, script, "error", "Script `"+script.name+"` aborted. Action "+action.type.message_type+" failed. "+result.error);
												return;
											}
											break;
										}
										
										default:
											throw new Error("ActionKind.MESSAGE_TYPE:" + action.type.message_type + " is not supported");
									}
									progress_report(session_id, script, "progress", "DONE  Action: " + action.type.name);
									break;
								}
								case ActionKind.NOTIFY: {
									if (!action.arguments.value) throw new Error("Error in script#" + script.id + ": action.arguments.value is invalid");
									const text = resolveActionArgument(action.arguments.value ?? "", local_variables);
									progress_report(session_id, script, "info", "NOTIFY: " + text);
									try {
										await browser.notifications.create('notify-' + Date.now(), {
											type: 'basic',
											title: APP_NAME,
											message: text,
											iconUrl: browser.runtime.getURL('/icon-48.png'),
										});
									} catch (err) {
										await report_script_issue(session_id, script, "Notification error", err);
									}
									if (shared.data.allow_alert_notify) COMMANDER.sendMessageFocus(MessageType.ALERT, { text: text });
									break;
								}
							case ActionKind.PLAY_AUDIO: {
								let source = resolveActionArgument(action.arguments.source || shared.data.notify_sound_source, local_variables);
								if (!shared.data.notify_sound_enabled) break;
								progress_report(session_id, script, "info", "PLAY_AUDIO: " + source);
								const source_is_beep = source === "beep";
								if (!source_is_beep) {
									source = browser.runtime.getURL(source as any);
								}

								if (navigator.userAgent.includes("Firefox")) {
									const response = await fetch(source);
									const arrayBuffer = await response.arrayBuffer();
									await play_audio(arrayBuffer, shared.data.notify_speaker_device);
								} else {
									if (source_is_beep) {
										COMMANDER.sendMessageFocus(MessageType.PLAY_AUDIO, {
											source,
											speaker_device: shared.data.notify_speaker_device,
										});
										break;
									} 

									// Fetch audio bytes in background and send as base64 to content for playback
									try {
										const response = await fetch(source);
										const arrayBuffer = await response.arrayBuffer();
										const bytes = new Uint8Array(arrayBuffer);
										let binary = "";
										for (let i = 0; i < bytes.byteLength; i++) {
											binary += String.fromCharCode(bytes[i]!);
										}
										const base64 = btoa(binary);

										COMMANDER.sendMessageFocus(MessageType.PLAY_AUDIO, {
											audio_base64: base64,
											speaker_device: shared.data.notify_speaker_device,
										});
									} catch (err) {
										LOGGER.log("Failed to fetch audio and send bytes to content", err);
									}
								}
								break;
							}
							case ActionKind.OPEN_URL: {
								const url = resolveActionArgument(action.arguments.url ?? "", local_variables);
								if (!url) throw new Error("Error in script#" + script.id + ": url is invalid");
								const newTab = action.arguments.new_tab !== "false";
								progress_report(session_id, script, "progress", "Opening URL: " + url + (newTab ? " (new tab)" : ""));
								if (newTab) {
									// TODO: if varname is provided then save created tabId as local variable
									await browser.tabs.create({ url, active: true });
								} else {
									bot = bot ?? await COMMANDER.getBotFocus();
									const previousUrl = await bot.getUrl();
									const waiter = createPageLoadWaiter(bot.tabId, previousUrl, url);
									try {
										const updatedTab = await browser.tabs.update(bot.tabId, { url });
										if (updatedTab) waiter.check(updatedTab);
										waiter.check(await browser.tabs.get(bot.tabId));
										await waiter.promise;
										bot = await COMMANDER.waitForTabBot(bot.tabId);
									} catch (error) {
										waiter.cancel();
										throw error;
									}
								}
								break;
								}
								case ActionKind.EXIT_CURRENT_SCRIPT:
									return;
								case ActionKind.EXIT_ALL_SCRIPTS:
									throw new ExitAllScriptsError();
								case ActionKind.WAIT: {
									if (!action.arguments.seconds) throw new Error("Error in script#" + script.id + ": action.arguments.seconds is invalid");
									progress_report(session_id, script, "progress", "WAIT: " + action.arguments.seconds + " seconds");
									await new Promise(resolve => setTimeout(resolve, action.arguments.seconds! * 1000));
									break;
								}
								case ActionKind.FOREACH_ELEMENT: {
									bot = bot ?? await COMMANDER.getBotFocus();
									const forEachSelector = resolveActionArgument(action.arguments.element_selector ?? "", local_variables);
									if (!forEachSelector) throw new Error("Error in script#" + script.id + ": element_selector is invalid");
									if (!action.arguments.id) throw new Error("Error in script#" + script.id + ": id is invalid");

									const foreachScript = shared.get_script(action.arguments.id);
									progress_report(session_id, script, "progress", "START Action: Execute Per Element with `" + foreachScript.name + "`");

									const countResult = await bot.sendMessage(MessageType.GET_ELEMENT_ATTRIBUTE, {
										element_selector: forEachSelector,
										attribute: "length",
										use_cache: true,
									});
									if (!countResult.success) {
										throw new Error("Failed to count elements: " + countResult.error);
									}
									const count = parseInt(countResult.data?.value ?? "0");

									try {
										for (let i = 0; i < count; i++) {
											setVariable("local", "foreach_index", String(i));
											setVariable("local", "foreach_count", String(count));
											setVariable("local", "foreach_selector", forEachSelector);
											await script_worker(session_id, foreachScript, {}, false, bot, {
												foreach_selector: forEachSelector,
												foreach_index: i,
											});
										}
									} finally {
										await bot.sendMessage(MessageType.CLEAR_FOREACH_CACHE, {});
									}
									progress_report(session_id, script, "progress", "DONE  Action: Execute Per Element with `" + foreachScript.name + "`");
									break;
								}
								default:
									break;
							}
						} catch (error) {
							if (error instanceof ExitAllScriptsError) throw error;
							await report_script_issue(session_id, script, "Script action failed", error);
							return;
						}
					}
				}

				if (is_main) progress_report(session_id, script, "response", "Script `" + script.name + "` completed. All actions ended successfully.");
			} catch (error) {
				if (error instanceof ExitAllScriptsError) {
					progress_report(session_id, script, "info", "Script `" + script.name + "` stopped by Exit All.");
					throw error;
				}
				await report_script_issue(session_id, script, "Script execution failed", error);
			}
		}
	});
});
