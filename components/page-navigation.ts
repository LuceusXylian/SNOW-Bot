export interface UpdatedTab {
	status?: string;
	url?: string;
}

export type TabUpdatedListener = (
	tabId: number,
	changeInfo: UpdatedTab,
	tab: UpdatedTab,
) => void;

export interface TabUpdatedEvent {
	addListener(listener: TabUpdatedListener): void;
	removeListener(listener: TabUpdatedListener): void;
}

export interface NewTabNavigationApi {
	onUpdated: TabUpdatedEvent;
	create(properties: { url: string; active: boolean }): Promise<UpdatedTab & { id?: number }>;
}

export type UpdateTab = (tabId: number, properties: { url: string }) => Promise<UpdatedTab | undefined>;

export function createPageLoadWaiter(onUpdated: TabUpdatedEvent, tabId: number, previousUrl: string) {
	let navigationStarted = false;
	let finished = false;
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
		onUpdated.removeListener(onUpdatedListener);
		if (error) rejectPromise(error);
		else resolvePromise();
	};
	const observe = (status?: string, url?: string) => {
		if (status === "loading" || (url !== undefined && url !== previousUrl)) {
			navigationStarted = true;
		}
		if (navigationStarted && status === "complete") finish();
	};
	const onUpdatedListener: TabUpdatedListener = (updatedTabId, changeInfo, tab) => {
		if (updatedTabId === tabId) observe(changeInfo.status, changeInfo.url ?? tab.url);
	};
	const timeoutId = setTimeout(() => {
		finish(new Error(`Timed out waiting for tab ${tabId} to finish loading`));
	}, 30000);
	onUpdated.addListener(onUpdatedListener);

	return {
		promise,
		check: (tab: UpdatedTab) => observe(tab.status, tab.url),
		cancel: () => finish(),
	};
}

export async function navigateTabAndWait(onUpdated: TabUpdatedEvent, updateTab: UpdateTab, tabId: number, previousUrl: string, url: string) {
	const waiter = createPageLoadWaiter(onUpdated, tabId, previousUrl);
	try {
		const updatedTab = await updateTab(tabId, { url });
		if (updatedTab) waiter.check(updatedTab);
		await waiter.promise;
	} catch (error) {
		waiter.cancel();
		throw error;
	}
}

export async function openUrlInNewTabAndWait(tabs: NewTabNavigationApi, updateTab: UpdateTab, url: string): Promise<number> {
	const tab = await tabs.create({ url: "about:blank", active: true });
	if (tab.id === undefined) throw new Error("Unable to get the new tab ID");
	await navigateTabAndWait(tabs.onUpdated, updateTab, tab.id, tab.url ?? "about:blank", url);
	return tab.id;
}
