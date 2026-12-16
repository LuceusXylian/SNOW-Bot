import { describe, expect, it, vi } from "vitest";
import { openUrlInNewTabAndWait, type TabUpdatedListener } from "../components/page-navigation";

describe("tab navigation", () => {
	it("waits for the target tab to finish loading", async () => {
		const listeners = new Set<TabUpdatedListener>();
		const tabs = {
			onUpdated: {
				addListener: vi.fn((listener: TabUpdatedListener) => listeners.add(listener)),
				removeListener: vi.fn((listener: TabUpdatedListener) => listeners.delete(listener)),
			},
			create: vi.fn(async () => ({ id: 7, status: "complete", url: "about:blank" })),
		};
		const updateTab = vi.fn(async (_tabId: number, properties: { url: string }) => ({
			status: "loading",
			url: properties.url,
		}));

		let finished = false;
		const navigation = openUrlInNewTabAndWait(tabs, updateTab, "https://example.com");
		void navigation.then(() => {
			finished = true;
		});
		await Promise.resolve();

		expect(tabs.create).toHaveBeenCalledWith({ url: "about:blank", active: true });
		expect(updateTab).toHaveBeenCalledWith(7, { url: "https://example.com" });
		expect(finished).toBe(false);
		for (const listener of listeners) {
			listener(9, { status: "complete", url: "https://other.example" }, { url: "https://other.example" });
			listener(7, { status: "loading", url: "https://example.com" }, { url: "https://example.com" });
		}
		await Promise.resolve();
		expect(finished).toBe(false);

		for (const listener of listeners) {
			listener(7, { status: "complete", url: "https://example.com" }, { url: "https://example.com" });
		}
		await navigation;

		expect(finished).toBe(true);
		expect(listeners.size).toBe(0);
	});
});
