const palette = window.__md_get("__palette");
if (palette?.color) {
    if (palette.color.media === "(prefers-color-scheme)") {
        const media = matchMedia("(prefers-color-scheme: light)");
        const selector = media.matches
            ? "[data-md-color-media='(prefers-color-scheme: light)']"
            : "[data-md-color-media='(prefers-color-scheme: dark)']";
        const input = document.querySelector(selector);
        if (input) {
            palette.color.media = input.getAttribute("data-md-color-media");
            palette.color.scheme = input.getAttribute("data-md-color-scheme");
            palette.color.primary = input.getAttribute("data-md-color-primary");
            palette.color.accent = input.getAttribute("data-md-color-accent");
        }
    }
    for (const [key, value] of Object.entries(palette.color)) {
        document.body.setAttribute(`data-md-color-${key}`, value);
    }
}
