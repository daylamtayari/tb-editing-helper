/* Editing Helper — background script.
 *
 * Two small jobs:
 *  1. Tell each compose script whether its window is plain text (the helper
 *     disables itself there, since lists / fixed-width / <pre> need HTML).
 *  2. Relay clicks on the compose toolbar button to the compose script so it
 *     can convert the current selection.
 */

browser.runtime.onMessage.addListener(async (msg, sender) => {
  if (!msg || typeof msg !== "object") {
    return undefined;
  }

  if (msg.type === "teh:get-mode") {
    if (!sender.tab) {
      return { isPlainText: false };
    }
    try {
      const details = await browser.compose.getComposeDetails(sender.tab.id);
      return { isPlainText: Boolean(details.isPlainText) };
    } catch (err) {
      console.error("[editing-helper] getComposeDetails failed", err);
      return { isPlainText: false };
    }
  }

  return undefined;
});

browser.composeAction.onClicked.addListener(async (tab) => {
  try {
    await browser.tabs.sendMessage(tab.id, { type: "teh:convert-selection" });
  } catch (err) {
    console.error("[editing-helper] could not reach compose script", err);
  }
});
