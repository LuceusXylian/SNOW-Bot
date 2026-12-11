window.__md_scope = new URL(".", location);
window.__md_hash = (value) => [...value].reduce((hash, character) => (hash << 5) - hash + character.charCodeAt(0), 0);
window.__md_get = (key, storage = localStorage, scope = window.__md_scope) => JSON.parse(storage.getItem(scope.pathname + "." + key));
window.__md_set = (key, value, storage = localStorage, scope = window.__md_scope) => {
    try {
        storage.setItem(scope.pathname + "." + key, JSON.stringify(value));
    } catch (error) {
        console.warn("Could not save documentation preference", error);
    }
};
