(function () {
  "use strict";

  const META_KEY = "promptVaultSnippetIndex";
  const SETTINGS_KEY = "promptVaultSettings";
  const EXPANSION_KEYS = new Set([" ", "Enter", "Tab"]);
  const TEXT_INPUT_TYPES = new Set([
    "email",
    "search",
    "tel",
    "text",
    "url"
  ]);

  let triggerMap = new Map();
  let expansionEnabled = true;

  loadMetadata();

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") {
        return;
      }
      if (changes[META_KEY]) {
        setMetadata(changes[META_KEY].newValue || []);
      }
      if (changes[SETTINGS_KEY]) {
        expansionEnabled = (changes[SETTINGS_KEY].newValue || {}).enableExpansion !== false;
      }
    });
  }

  document.addEventListener("keydown", handleKeydown, true);

  function loadMetadata() {
    chrome.storage.local.get([META_KEY, SETTINGS_KEY], (result) => {
      const err = chrome.runtime && chrome.runtime.lastError;
      if (err) {
        console.warn("PromptVault Local could not load trigger metadata:", err.message);
        return;
      }
      setMetadata(result[META_KEY] || []);
      expansionEnabled = (result[SETTINGS_KEY] || {}).enableExpansion !== false;
    });
  }

  function setMetadata(metadata) {
    triggerMap = new Map();
    for (const item of metadata || []) {
      if (item && item.trigger) {
        triggerMap.set(String(item.trigger), item);
      }
    }
  }

  async function handleKeydown(event) {
    if (!expansionEnabled || event.defaultPrevented || !EXPANSION_KEYS.has(event.key)) {
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    const editable = getEditableFromEvent(event);
    if (!editable) {
      return;
    }

    const candidate = getCandidate(editable);
    if (!candidate || !triggerMap.has(candidate.trigger)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    try {
      const snippet = await requestSnippet(candidate.trigger);
      if (!snippet || typeof snippet.body !== "string") {
        insertFallbackDelimiter(editable, event.key);
        return;
      }

      replaceCandidate(editable, candidate, snippet.body);
    } catch (error) {
      console.warn("PromptVault Local could not expand snippet:", error);
      insertFallbackDelimiter(editable, event.key);
    }
  }

  function requestSnippet(trigger) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: "promptvault:getSnippetByTrigger", trigger }, (response) => {
        const err = chrome.runtime && chrome.runtime.lastError;
        if (err) {
          reject(new Error(err.message));
          return;
        }
        if (!response || !response.ok) {
          reject(new Error((response && response.error) || "Snippet lookup failed."));
          return;
        }
        resolve(response.snippet || null);
      });
    });
  }

  function getEditableFromEvent(event) {
    const path = typeof event.composedPath === "function" ? event.composedPath() : [];

    for (const node of path) {
      if (!node || node === window || node === document) {
        continue;
      }
      if (isTextControl(node)) {
        return { type: "text-control", element: node };
      }
      const contentEditable = getContentEditableRoot(node);
      if (contentEditable) {
        return { type: "contenteditable", element: contentEditable };
      }
    }

    const active = getDeepActiveElement(document);
    if (isTextControl(active)) {
      return { type: "text-control", element: active };
    }

    const contentEditable = getContentEditableRoot(active);
    if (contentEditable) {
      return { type: "contenteditable", element: contentEditable };
    }

    return null;
  }

  function getDeepActiveElement(doc) {
    let active = doc.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  }

  function isTextControl(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) {
      return false;
    }

    const tag = node.tagName;
    if (tag === "TEXTAREA") {
      return !node.readOnly && !node.disabled;
    }

    if (tag === "INPUT") {
      const type = String(node.getAttribute("type") || "text").toLowerCase();
      return TEXT_INPUT_TYPES.has(type) && !node.readOnly && !node.disabled;
    }

    return false;
  }

  function getContentEditableRoot(node) {
    let element = node && node.nodeType === Node.ELEMENT_NODE ? node : node && node.parentElement;

    while (element && element !== document.documentElement) {
      const attr = element.getAttribute && element.getAttribute("contenteditable");
      if (attr === "true" || attr === "" || attr === "plaintext-only") {
        return element;
      }
      if (attr === "false") {
        return null;
      }
      element = element.parentElement;
    }

    return null;
  }

  function getCandidate(editable) {
    if (editable.type === "text-control") {
      return getTextControlCandidate(editable.element);
    }
    return getContentEditableCandidate(editable.element);
  }

  function getTextControlCandidate(element) {
    if (element.selectionStart === null || element.selectionEnd === null) {
      return null;
    }

    if (element.selectionStart !== element.selectionEnd) {
      return null;
    }

    const caret = element.selectionStart;
    const before = element.value.slice(0, caret);
    const match = before.match(/(?:^|\s)(\S+)$/);
    if (!match) {
      return null;
    }

    const trigger = match[1];
    return {
      trigger,
      start: caret - trigger.length,
      end: caret
    };
  }

  function getContentEditableCandidate(root) {
    const selection = root.ownerDocument.getSelection();
    if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) {
      return null;
    }

    const caretRange = selection.getRangeAt(0);
    if (!root.contains(caretRange.endContainer)) {
      return null;
    }

    const preRange = caretRange.cloneRange();
    preRange.selectNodeContents(root);
    preRange.setEnd(caretRange.endContainer, caretRange.endOffset);
    const before = preRange.toString().slice(-300);
    const match = before.match(/(?:^|\s)(\S+)$/);
    if (!match) {
      return null;
    }

    const trigger = match[1];
    const range = createTrailingRange(root, caretRange, trigger.length);
    if (!range) {
      return null;
    }

    return { trigger, range };
  }

  function createTrailingRange(root, caretRange, length) {
    const textNodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let total = 0;

    while (walker.nextNode()) {
      const node = walker.currentNode;
      const available = getNodeTextBeforeCaret(node, caretRange);
      if (available === null) {
        continue;
      }
      textNodes.push({ node, length: available });
      total += available;
      if (node === caretRange.endContainer) {
        break;
      }
    }

    const startAt = total - length;
    if (startAt < 0) {
      return null;
    }

    let cursor = 0;
    let startNode = null;
    let startOffset = 0;

    for (const item of textNodes) {
      if (cursor + item.length >= startAt) {
        startNode = item.node;
        startOffset = startAt - cursor;
        break;
      }
      cursor += item.length;
    }

    if (!startNode) {
      return null;
    }

    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(caretRange.endContainer, caretRange.endOffset);
    return range;
  }

  function getNodeTextBeforeCaret(node, caretRange) {
    if (node === caretRange.endContainer) {
      return caretRange.endOffset;
    }

    const nodeRange = document.createRange();
    nodeRange.selectNodeContents(node);

    try {
      if (nodeRange.compareBoundaryPoints(Range.END_TO_END, caretRange) <= 0) {
        return node.nodeValue.length;
      }
    } catch (error) {
      return null;
    }

    return null;
  }

  function replaceCandidate(editable, candidate, body) {
    if (editable.type === "text-control") {
      const element = editable.element;
      element.focus();
      element.setRangeText(body, candidate.start, candidate.end, "end");
      dispatchInput(element, body);
      return;
    }

    replaceContentEditable(editable.element, candidate.range, body);
  }

  function replaceContentEditable(root, range, body) {
    const selection = root.ownerDocument.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);

    let inserted = false;
    try {
      inserted = document.execCommand("insertText", false, body);
    } catch (error) {
      inserted = false;
    }

    if (!inserted) {
      range.deleteContents();
      const textNode = document.createTextNode(body);
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      dispatchInput(root, body);
    }
  }

  function insertFallbackDelimiter(editable, key) {
    let text = "";
    if (key === " ") {
      text = " ";
    } else if (key === "Enter") {
      text = "\n";
    } else if (key === "Tab") {
      text = "\t";
    }

    if (!text) {
      return;
    }

    if (editable.type === "text-control") {
      const element = editable.element;
      const start = element.selectionStart;
      const end = element.selectionEnd;
      element.setRangeText(text, start, end, "end");
      dispatchInput(element, text);
      return;
    }

    replaceContentEditable(editable.element, document.getSelection().getRangeAt(0), text);
  }

  function dispatchInput(element, data) {
    let event;
    try {
      event = new InputEvent("input", {
        bubbles: true,
        inputType: "insertReplacementText",
        data
      });
    } catch (error) {
      event = new Event("input", { bubbles: true });
    }
    element.dispatchEvent(event);
  }
})();
