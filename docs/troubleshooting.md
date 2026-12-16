# Troubleshooting

## A template did not insert

- Confirm the bot is enabled.
- Focus the intended input or textarea before running the template.
- Check that the shortcode label matches a label on the page, or respond to the prompt when no value can be resolved.
- Confirm the page is accessible to the extension, then review the popup logs.

## A script or trigger did not run

- Check the script's conditions and the trigger's event, interval, and condition groups.
- Confirm the selectors match elements on the current page.
- Verify that the trigger references the intended saved script.
- Review the **Logs** section for execution details.

## A selector stopped matching

Web pages can change their markup. Prefer stable selectors such as an element's name or a distinctive class. Some generated element IDs are unstable; the selector generator may use an element's `name` instead when the ID ends in three digits.

## Import or export issues

Import a JSON file exported from SNOW Bot and check the popup status message. Keep an export of the current configuration before importing another file.

## MCP tools are unavailable

- Start the local bridge with `pnpm mcp:start`; it listens at `http://127.0.0.1:45127/mcp`.
- Configure the MCP client to use Streamable HTTP at that URL, not a stdio command. The client must initialize its MCP session before requesting tools.
- Keep the browser extension enabled and make sure `SNOW_BOT_EXTENSION_ID` matches its extension ID if it is not `@snow-bot`.
- If the bridge reports `Server not initialized`, the client is sending MCP requests before completing the HTTP initialization handshake. Check that the client is using the HTTP endpoint and restart its connection after the bridge is running.
