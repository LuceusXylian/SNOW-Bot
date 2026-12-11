# Scripts

Scripts are ordered lines of conditions and actions. Open **Script Editor** in the popup to create, edit, delete, or run a script. In the compact popup, the Script Editor opens in a full browser tab.

## Conditions

Each line has zero or more condition groups. Conditions inside one group are combined with **AND**; groups are combined with **OR**. A line with no conditions always runs its actions.

Targets can inspect the current URL or hostname, whether an element exists, an element attribute, or a variable. Element targets use CSS selectors. Element attributes include `value`, `innertext`, `innerhtml`, and `outerhtml`.

Available comparisons are `IS`, `IS_NOT`, `CONTAINS`, `CONTAINS_NOT`, `EXISTS`, and `EXISTS_NOT`. The existence comparisons do not need a comparison value.

## Actions

The action editor provides:

- **Script** — run another saved script.
- **InsertTemplate** — insert a saved template into a selected page element.
- **Set Variable** and **Assign Variable from Element Attribute** — set a variable directly or read a selected element's attribute into one.
- **SetElementAttribute** — set an element attribute or form-control value.
- **TriggerElementEvent** — dispatch an event on matching page elements.
- **Notification**, **Play Audio**, and **Wait** — notify, play a sound, or pause execution.
- **Execute Per Element** — run a script for each element matching a selector.
- **Open URL** — navigate to a URL or open it in a new tab.
- **Exit current Script** and **Exit all Scripts** — stop the current script level or the entire nested execution.

The available fields depend on the selected action. Select an existing script or template when an action offers a saved-item selector.

## Variables

Scripts support local, global, and persistent variables. See [Settings and Variables](settings.md) for the scope behavior and value syntax.

## Verify before relying on automation

Selectors, page structure, and website behavior can change. Run scripts on the intended page and check the popup logs before depending on an automated workflow.
