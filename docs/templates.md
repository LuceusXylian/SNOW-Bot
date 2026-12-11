# Templates

Templates insert reusable text into a focused page input or textarea. Open **Templates** in the extension popup to create and manage them.

## Create and edit

1. Enter a template name and its content.
2. Select **Save Template**.
3. Use **Edit** beside a saved template to update it, or **Delete** to remove it.

## Insert a template

Focus the input or textarea that should receive the text, then select **Execute Insert** on the template. The target page must be open and the bot enabled.

Templates can contain shortcodes such as `[Caller]`. When the template runs, SNOW Bot looks for a matching page label and uses the value of its associated form control. If a value cannot be resolved from the page, the bot asks for it. A list of alternative labels can be written as `[Caller|Created for]`.

## Tips

- Keep the target field focused before executing the template.
- Use labels that match the text shown on the page.
- If insertion does not happen, check that the page is available to the extension and review the popup logs.
