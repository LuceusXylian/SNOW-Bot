# Settings and Variables

## Import and export

Use **Settings** to export or import the saved configuration and automation definitions as JSON. Export a backup before importing data from another browser or changing a configuration you rely on.

## Variable scopes

Use `${scope:NAME}` syntax in supported string values:

- `${local:NAME}` — available during the current script run.
- `${global:NAME}` — shared across scripts.
- `${persistent:NAME}` — stored and retained between runs.

The script editor can set variables directly or assign a value read from a page element.

## Predefined persistent variables

The predefined persistent variable editor manages reusable persistent values:

- **Global** values are available in every profile.
- **Profile** values apply to the selected Button Grid profile and override global values with the same name.

When the active profile changes, the persistent variable map is rebuilt from the global defaults and the selected profile's values. Values belonging only to the previous profile are not carried forward.

## Logs

The **Logs** section shows recent activity and execution details. Review it after importing configuration or testing a workflow to find errors and confirm what ran.
