import { execute_script } from "@/components/scripting";
import type { Script, FunctionArgument } from "@/components/scripting";
import { BotCommander, Logger, SharedData } from "@/components/basics";
import { create_chat_bubble, create_element, create_text_element } from "@/components/ui";
import { MessageType, registerMessageHandler } from "@/components/messaging";
import { ScriptingUI } from "./scripting_ui";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isResultPayload(value: unknown): value is Record<string, unknown> | Record<string, unknown>[] {
	return isPlainRecord(value) || (Array.isArray(value) && value.every(isPlainRecord));
}

export class ChatUI extends ScriptingUI {
	private static activeInstance: ChatUI | null = null;
	private static isListenerRegistered = false;

	private selectedScriptId: string | null = null;
	private filteredScripts: Script[] = [];
	private historyContainer: HTMLElement | null = null;
	private suggestionContainer: HTMLElement | null = null;
	private suggestionButtons: HTMLButtonElement[] = [];
	private highlightedSuggestionIndex: number = -1;
	private inputRow: HTMLElement | null = null;
	private queryInput: HTMLInputElement | null = null;
	private executeButton: HTMLButtonElement | null = null;
	private statusContainer: HTMLElement | null = null;
	private cleanupCallbacks: Array<() => void> = [];
	private suggestionHideTimer: number | null = null;
	private argumentCollectionActive = false;
	private argumentResolve: ((value: string) => void) | null = null;

	constructor(shared: SharedData, LOGGER: Logger, COMMANDER: BotCommander) {
		super(shared, LOGGER, COMMANDER);
		ChatUI.ensureMessageListener();
	}

	private static ensureMessageListener() {
		if (ChatUI.isListenerRegistered) {
			return;
		}
		ChatUI.isListenerRegistered = true;

		// IMPORTANT: this handler should never return a response! Because this would block the background from beeing able to respond
		// which causes bots beeing unable to register
		registerMessageHandler(async (message) => {
			if (message.type === MessageType.PROGRESS_REPORT) {
				const instance = ChatUI.activeInstance;
				if (instance && message.data && message.data.session_id === instance.SESSION_ID && message.data.message) {
					console.log("message.data", message.data);
					const result = message.data.result;
					if (isResultPayload(result)) {
						instance.appendObjectCard(result, String(message.data.meta ?? ""));
					} else {
						instance.appendHistory(message.data.kind, message.data.kind, message.data.message, String(message.data.meta ?? ""));
					}
				}
			}
		});
	}

	private dispose() {
		if (this.suggestionHideTimer !== null) {
			window.clearTimeout(this.suggestionHideTimer);
			this.suggestionHideTimer = null;
		}
		this.highlightedSuggestionIndex = -1;
		this.suggestionButtons = [];
		for (const cleanup of this.cleanupCallbacks) {
			cleanup();
		}
		this.cleanupCallbacks = [];
		this.hideSuggestionPanel();
	}
	
	// SESSION_ID to know which controller should be notified for progress reports
	override readonly SESSION_ID: number = new Date().getTime();

	private appendHistory(kind: "command" | "response" | "progress" | "error" | "info" | "user", title: string, text: string, meta?: string) {
		if (!this.historyContainer) {
			return;
		}

		create_chat_bubble(this.historyContainer, kind, title, text, meta);
		this.historyContainer.scrollTop = this.historyContainer.scrollHeight;
	}

	private appendObjectCard(result: Record<string, unknown> | Record<string, unknown>[], scriptName: string) {
		if (!this.historyContainer) return;

		const row = create_element(this.historyContainer, "div", { class: "chat-history-entry chat-history-response chat-result-card" });
		const header = create_element(row, "div", { class: "chat-history-header" });
		create_text_element(header, "span", "Returned Object", { class: "chat-history-title" });
		if (scriptName) create_text_element(header, "span", scriptName, { class: "chat-history-meta" });

		const table = create_element(row, "table", { class: "table chat-result-table" });
		const thead = create_element(table, "thead");
		const headerRow = create_element(thead, "tr");
		const tbody = create_element(table, "tbody");
		if (Array.isArray(result)) {
			const columns = [...new Set(result.flatMap(item => Object.keys(item)))];
			for (const column of columns) create_text_element(headerRow, "th", column);
			for (const item of result) {
				const tableRow = create_element(tbody, "tr");
				for (const column of columns) {
					const cell = create_element(tableRow, "td");
					cell.innerText = this.formatResultValue(item[column]);
				}
			}
		} else {
			create_text_element(headerRow, "th", "Field");
			create_text_element(headerRow, "th", "Value");
			for (const [key, value] of Object.entries(result)) {
				const tableRow = create_element(tbody, "tr");
				create_text_element(tableRow, "th", key);
				const valueCell = create_element(tableRow, "td");
				valueCell.innerText = this.formatResultValue(value);
			}
		}

		this.historyContainer.scrollTop = this.historyContainer.scrollHeight;
	}

	private formatResultValue(value: unknown): string {
		return typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
	}

	private hideSuggestionPanel() {
		if (this.suggestionContainer) {
			this.suggestionContainer.style.display = "none";
		}
		this.suggestionButtons = [];
		this.highlightedSuggestionIndex = -1;
	}

	private updateSuggestionHighlight() {
		if (!this.suggestionButtons.length) {
			return;
		}

		const normalizedIndex = this.highlightedSuggestionIndex < 0
			? -1
			: Math.min(this.highlightedSuggestionIndex, this.suggestionButtons.length - 1);
		this.suggestionButtons.forEach((button, index) => {
			button.classList.toggle("is-active", index === normalizedIndex);
			if (index === normalizedIndex) {
				button.scrollIntoView({ block: "nearest" });
			}
		});
	}

	private moveSuggestionHighlight(direction: 1 | -1) {
		if (!this.filteredScripts.length) {
			return;
		}

		if (this.highlightedSuggestionIndex === -1) {
			this.highlightedSuggestionIndex = direction === 1 ? 0 : this.filteredScripts.length - 1;
		} else {
			this.highlightedSuggestionIndex = (this.highlightedSuggestionIndex + direction + this.filteredScripts.length) % this.filteredScripts.length;
		}

		const highlightedScript = this.filteredScripts[this.highlightedSuggestionIndex]!;
		this.selectedScriptId = highlightedScript.id;
		this.updateSuggestionHighlight();
	}

	private positionSuggestionPanel() {
		if (!this.queryInput || !this.suggestionContainer) {
			return;
		}
		const rect = this.queryInput.getBoundingClientRect();
		const preferredTop = rect.top - 8 - Math.min(this.suggestionContainer.offsetHeight, 260);
		const top = Math.max(8, preferredTop);
		this.suggestionContainer.style.left = `${rect.left}px`;
		this.suggestionContainer.style.top = `${top}px`;
		this.suggestionContainer.style.width = `${rect.width}px`;
	}

	private renderSuggestionPanel() {
		if (!this.queryInput) {
			return;
		}

		const query = this.queryInput.value.trim().toLowerCase();
		const scripts = this.getFilteredScripts(query);
		if (scripts.length === 0) {
			return;
		}

		if(this.suggestionContainer === null) {
			this.suggestionContainer = create_element(document.body, "div", { class: "chat-suggestion-panel" });
		} else {
			this.suggestionContainer.innerHTML = "";
			this.suggestionContainer.style.display = "";
		}
		this.suggestionButtons = [];

		for (const script of scripts) {
			const button = create_text_element(this.suggestionContainer, "button", "", { class: "chat-suggestion", type: "button" }) as HTMLButtonElement;
			this.suggestionButtons.push(button);
			const name = create_element(button, "span", { class: "chat-suggestion-name" });
			name.innerText = script.name;
			const meta = create_element(button, "span", { class: "chat-suggestion-meta" });
			meta.innerText = `${script.id} · ${script.lines.length} line${script.lines.length === 1 ? "" : "s"}`;

			button.addEventListener("pointerdown", (event) => {
				event.preventDefault();
				this.selectScript(script);
			});
		}

		this.updateSuggestionHighlight();

		this.positionSuggestionPanel();
		const reposition = () => this.positionSuggestionPanel();
		window.addEventListener("scroll", reposition, true);
		window.addEventListener("resize", reposition);
		this.cleanupCallbacks.push(() => window.removeEventListener("scroll", reposition, true));
		this.cleanupCallbacks.push(() => window.removeEventListener("resize", reposition));
	}

	private hideSuggestionPanelSoon() {
		if (this.suggestionHideTimer !== null) {
			window.clearTimeout(this.suggestionHideTimer);
		}
		this.suggestionHideTimer = window.setTimeout(() => {
			this.hideSuggestionPanel();
		}, 150);
	}

	private getFilteredScripts(query: string) {
		const normalized = query.trim();
		if (normalized.length === 0) {
			return this.shared.get_scripts_list().slice(0, 8);
		}
		const lowered = normalized.toLowerCase();
		return this.shared.data.scripts.filter((script) => {
			return script.name.toLowerCase().includes(lowered) || script.id.toLowerCase().includes(lowered);
		}).slice(0, 8);
	}

	private selectScript(script: Script) {
		if (!this.queryInput || !this.executeButton || !this.statusContainer) {
			return;
		}
		this.queryInput.value = script.name;
		this.selectedScriptId = script.id;
		this.executeButton.disabled = false;
		this.statusContainer.innerText = `Selected ${script.name}`;
		this.renderSuggestionPanel();
	}
	
	
	build(container: HTMLElement) {
		ChatUI.activeInstance?.dispose();
		ChatUI.activeInstance = this;
		container.innerHTML = "";
		this.selectedScriptId = null;

		this.historyContainer = create_element(container, "div", { class: "chat-history" });
		this.appendHistory("info", "Ready", "Pick a script to queue it, then watch progress updates arrive here.");

		const chat_footer = create_element(container, "div", { class: "chat-footer" });
		this.inputRow = create_element(chat_footer, "div", { class: "chat-input-row" });
		this.queryInput = create_element(this.inputRow, "input", { type: "text", class: "fc chat-input", placeholder: "Search scripts" }) as HTMLInputElement;
		this.queryInput.autocomplete = "off";

		this.executeButton = create_text_element(this.inputRow, "button", "Execute", { class: "fc fc-small chat-execute", type: "button" }) as HTMLButtonElement;
		this.executeButton.disabled = true;

		this.statusContainer = create_element(chat_footer, "div", { class: "chat-status" });
		create_text_element(chat_footer, "div", " • ", { class: "chat-suggestions-hint seperator", style: "padding: 0 1rem;" });
		const suggestionsHint = create_element(chat_footer, "div", { class: "chat-suggestions-hint" });
		suggestionsHint.innerText = "Autocomplete appears above the input while you type.";

		// Calculate this.historyContainer height = 100vh - header - chat_footer
		this.historyContainer.style.height = "calc(100vh - 62px - (0.6rem * 2) - "+chat_footer.clientHeight+"px)";

		const setStatus = (text: string) => {
			if (this.statusContainer) {
				this.statusContainer.innerText = text;
			}
		};
		const findExactMatch = (query: string) => {
			const normalized = query.trim().toLowerCase();
			if (normalized.length === 0) {
				return null;
			}
			return this.shared.data.scripts.find((script) => {
				return script.name.toLowerCase() === normalized || script.id.toLowerCase() === normalized;
			}) ?? null;
		};

		const renderSuggestions = () => {
			if (this.argumentCollectionActive) return;
			if (!this.queryInput || !this.executeButton) {
				return;
			}
			const query = this.queryInput.value;
			const exactMatch = findExactMatch(query);
			this.filteredScripts = this.getFilteredScripts(query);
			this.selectedScriptId = exactMatch?.id ?? null;
			this.executeButton.disabled = this.selectedScriptId === null && this.filteredScripts.length !== 1;

			if (exactMatch) {
				setStatus(`Selected ${exactMatch.name} (${exactMatch.lines.length} lines)`);
			} else if (this.filteredScripts.length > 0) {
				setStatus(`${this.filteredScripts.length} suggestion${this.filteredScripts.length === 1 ? "" : "s"}`);
			} else {
				setStatus("No matching script found.");
			}

			this.renderSuggestionPanel();
		};

		this.queryInput.addEventListener("click", () => {if(this.suggestionContainer?.style.display === "none") renderSuggestions()});
		this.queryInput.addEventListener("input", renderSuggestions);
		this.queryInput.addEventListener("focus", renderSuggestions);
		this.queryInput.addEventListener("blur", () => this.hideSuggestionPanelSoon());
		this.queryInput.addEventListener("keydown", (event) => {
			if (event.key === "ArrowDown") {
				event.preventDefault();
				renderSuggestions();
				this.moveSuggestionHighlight(1);
				return;
			}

			if (event.key === "ArrowUp") {
				event.preventDefault();
				renderSuggestions();
				this.moveSuggestionHighlight(-1);
				return;
			}

			if (event.key === "Enter") {
				event.preventDefault();
				if (this.argumentCollectionActive && this.argumentResolve) {
					this.argumentResolve(this.queryInput!.value);
					this.queryInput!.value = "";
				} else {
					this.executeSelectedScript();
				}
			}
		});
		this.executeButton.addEventListener("click", () => {
			if (this.argumentCollectionActive && this.argumentResolve) {
				this.argumentResolve(this.queryInput!.value);
				this.queryInput!.value = "";
			} else {
				this.executeSelectedScript();
			}
		});

		renderSuggestions();
		this.queryInput.focus();
	}

	private async promptFunctionArguments(functionArguments: FunctionArgument[]): Promise<Record<string, string> | null> {
		if (functionArguments === undefined || functionArguments.length === 0) return {};
		const result: Record<string, string> = {};
		for (const fa of functionArguments) {
			const answer = await this.awaitArgument(fa);
			if (answer === null) return null;
			result[fa.varname] = answer;
		}
		return result;
	}

	private awaitArgument(fa: FunctionArgument): Promise<string | null> {
		return new Promise((resolve) => {
			if (!this.queryInput || !this.executeButton || !this.statusContainer) {
				resolve(null);
				return;
			}
			this.appendHistory("info", "Question", fa.question);
			this.argumentCollectionActive = true;
			this.executeButton.disabled = false;
			this.statusContainer.innerText = `Enter value for: ${fa.question}`;
			this.queryInput.value = "";
			this.queryInput.placeholder = fa.question;
			this.queryInput.focus();

			this.argumentResolve = (value: string) => {
				this.argumentCollectionActive = false;
				this.argumentResolve = null;
				this.appendHistory("user", "Answer", value);
				this.queryInput!.placeholder = "Search scripts";
				resolve(value);
			};
		});
	}

	private async executeSelectedScript() {
		if (!this.queryInput || !this.executeButton) {
			return;
		}

		const selectedScript = this.shared.data.scripts.find((entry) => entry.id === this.selectedScriptId) ?? this.shared.data.scripts.find((script) => script.name.toLowerCase() === this.queryInput!.value.trim().toLowerCase());
		const script = selectedScript ?? (this.filteredScripts.length === 1 ? this.filteredScripts[0] : null);
		if (!script) {
			this.appendHistory("error", "Command", "Pick a script from the suggestions first.");
			return;
		}

		this.queryInput!.value = "";
		this.hideSuggestionPanel();
		this.appendHistory("command", "Command", `Execute script ${script.name}`, script.id);
		this.executeButton.disabled = true;
		this.statusContainer!.innerText = `Executing ${script.name}...`;

		const function_arguments = await this.promptFunctionArguments(script.function_arguments);
		if (function_arguments === null) {
			this.appendHistory("info", "Cancelled", `Execution of ${script.name} cancelled.`);
			this.statusContainer!.innerText = `Cancelled`;
			this.executeButton.disabled = false;
			return;
		}

		const response = await execute_script(this.LOGGER, this.SESSION_ID, script.id, function_arguments);
		if (!response.success) {
			this.appendHistory("error", "Response", response.error ?? `Failed to execute ${script.name}`);
		}
		this.statusContainer!.innerText = response.success ? `Queued ${script.name}` : `Failed to queue ${script.name}`;
		this.executeButton.disabled = false;
	}
}