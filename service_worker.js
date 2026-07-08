importScripts("db.js");

chrome.runtime.onInstalled.addListener(() => {
  seedDefaults();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return false;
  }

  if (message.type === "promptvault:getSnippetByTrigger") {
    (async () => {
      try {
        const snippet = await PromptVaultDB.getSnippetByTrigger(message.trigger);
        sendResponse({ ok: true, snippet: snippet || null });
      } catch (error) {
        sendResponse({ ok: false, error: error.message || "Could not load snippet." });
      }
    })();
    return true;
  }

  if (message.type === "promptvault:syncMetadata") {
    (async () => {
      try {
        const metadata = await PromptVaultDB.refreshMetadataIndex();
        sendResponse({ ok: true, metadata });
      } catch (error) {
        sendResponse({ ok: false, error: error.message || "Could not sync snippet metadata." });
      }
    })();
    return true;
  }

  return false;
});

async function seedDefaults() {
  try {
    await PromptVaultDB.seedDefaultSnippetsFromUrl(chrome.runtime.getURL("sample-snippets.json"), {
      overwriteDuplicates: false,
      onlyOnce: true
    });
  } catch (error) {
    console.warn("PromptVault Local could not seed default snippets:", error);
  }
}
