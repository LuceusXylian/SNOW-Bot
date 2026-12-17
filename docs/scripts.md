# Scripts

Scripts are ordered lines of conditions and actions. Open **Script Editor** in the popup to create, edit, delete, or run a script. In the compact popup, the Script Editor opens in a full browser tab.

## Conditions

Each line has zero or more condition groups. Conditions inside one group are combined with **AND**; groups are combined with **OR**. A line with no conditions always runs its actions.

Targets can inspect the current URL or hostname, whether an element exists, an element attribute, or a variable. Element targets use CSS selectors. Element attributes include `value`, `innertext`, `innerhtml`, and `outerhtml`.

When an element ID contains a dot, use an attribute selector instead of `#`. For example, use `select[name='alm_hardware.install_status']` rather than `select#alm_hardware.install_status`; the dot in `#alm_hardware.install_status` is interpreted as a class selector.

Available comparisons are `IS`, `IS_NOT`, `CONTAINS`, `CONTAINS_NOT`, `EXISTS`, and `EXISTS_NOT`. The existence comparisons do not need a comparison value.

## Actions

The action editor provides:

- **Script** — run another saved script.
- **InsertTemplate** — insert a saved template into a selected page element.
- **Set Variable** and **Assign Variable from Element Attribute** — set a variable directly or read a selected element's attribute into one.
- **Assign Current URL** — read the active tab's URL into a variable.
- **Create Object**, **Set Object Property**, and **Return Object** — build a local string-valued object; Return Object ends the current script and returns an object (or array of objects) to the Chat view as a table card.
- **SetElementAttribute** — set an element attribute or form-control value.
- **TriggerElementEvent** — dispatch an event on matching page elements.
- **Click and Wait for Navigation** — open the selected element's `href` in the active tab when present; otherwise dispatch a click event. Waits for the page to finish loading and the content bot to become ready.
- **Notification**, **Play Audio**, and **Wait** — notify, play a sound, or pause execution.
- **Execute Per Element** — run a script for each element matching a selector.
- **Open URL** — navigate to a URL or open it in a new tab. Navigation in the current tab waits for the page load to complete, or continues immediately if the requested URL is already loaded.
- **Exit current Script** and **Exit all Scripts** — stop the current script level or the entire nested execution.

The available fields depend on the selected action. Select an existing script or template when an action offers a saved-item selector.

## Variables

Scripts support local, global, and persistent variables. See [Settings and Variables](settings.md) for the scope behavior and value syntax.

## MCP script authoring

The local MCP bridge can create, inspect, update, and delete saved scripts:

- `get_script_authoring_guide` describes the supported script format and action/condition types.
- `list_scripts` and `get_script` find and inspect existing scripts; `list_templates` provides template IDs for `InsertTemplate` actions.
- `save_script` creates a script when `id` is omitted, assigning an ID with a topic prefix followed by the current timestamp (for example, `SCRIPT1760000000000`). When `id` is provided, it replaces the script with the matching ID. Include the complete `lines` array when updating. See [ID conventions](development.md#id-conventions).
- `delete_script` removes a saved script by ID.

Scripts written through MCP are saved to extension storage but are **not executed automatically**. Review the script in the Script Editor and explicitly run it on the intended page. Names must be unique and contain no spaces.

For selector research, `inspect_active_page` reads a bounded snapshot of page headings and interactive-element metadata from the focused tab. It does not read form-control values or modify the page. The tab must have SNOW Bot's content script available; page inspection remains available while automation is disabled.

## Verify before relying on automation

Selectors, page structure, and website behavior can change. Run scripts on the intended page and check the popup logs before depending on an automated workflow.
