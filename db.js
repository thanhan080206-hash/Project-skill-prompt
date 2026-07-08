(function (root) {
  "use strict";

  const DB_NAME = "promptvault-local";
  const DB_VERSION = 1;
  const STORE_NAME = "snippets";
  const META_KEY = "promptVaultSnippetIndex";
  const SETTINGS_KEY = "promptVaultSettings";
  const DEFAULTS_SEEDED_KEY = "promptVaultDefaultsSeeded";

  const DEFAULT_SETTINGS = Object.freeze({
    enableExpansion: true,
    createdAt: null,
    updatedAt: null
  });

  let dbPromise = null;

  function nowIso() {
    return new Date().toISOString();
  }

  function makeId() {
    if (root.crypto && typeof root.crypto.randomUUID === "function") {
      return root.crypto.randomUUID();
    }
    return "snippet-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  function openDatabase() {
    if (dbPromise) {
      return dbPromise;
    }

    dbPromise = new Promise((resolve, reject) => {
      if (!root.indexedDB) {
        reject(new Error("IndexedDB is not available in this browser context."));
        return;
      }

      const request = root.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        let store;

        if (!db.objectStoreNames.contains(STORE_NAME)) {
          store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        } else {
          store = request.transaction.objectStore(STORE_NAME);
        }

        if (!store.indexNames.contains("trigger")) {
          store.createIndex("trigger", "trigger", { unique: true });
        }
        if (!store.indexNames.contains("category")) {
          store.createIndex("category", "category", { unique: false });
        }
        if (!store.indexNames.contains("updatedAt")) {
          store.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Unable to open PromptVault Local database."));
      request.onblocked = () => reject(new Error("PromptVault Local database is blocked by another open tab."));
    });

    return dbPromise;
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("IndexedDB request failed."));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction was aborted."));
      transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed."));
    });
  }

  async function getStore(mode) {
    const db = await openDatabase();
    const transaction = db.transaction(STORE_NAME, mode);
    return {
      store: transaction.objectStore(STORE_NAME),
      done: transactionDone(transaction)
    };
  }

  function hasChromeStorage() {
    return Boolean(root.chrome && root.chrome.storage && root.chrome.storage.local);
  }

  function storageGet(keys) {
    if (!hasChromeStorage()) {
      return Promise.resolve({});
    }

    return new Promise((resolve, reject) => {
      root.chrome.storage.local.get(keys, (result) => {
        const err = root.chrome.runtime && root.chrome.runtime.lastError;
        if (err) {
          reject(new Error(err.message));
          return;
        }
        resolve(result || {});
      });
    });
  }

  function storageSet(values) {
    if (!hasChromeStorage()) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      root.chrome.storage.local.set(values, () => {
        const err = root.chrome.runtime && root.chrome.runtime.lastError;
        if (err) {
          reject(new Error(err.message));
          return;
        }
        resolve();
      });
    });
  }

  function normalizeTags(tags) {
    const raw = Array.isArray(tags) ? tags : String(tags || "").split(",");
    const seen = new Set();
    const cleaned = [];

    for (const tag of raw) {
      const value = String(tag || "").trim();
      const key = value.toLowerCase();
      if (value && !seen.has(key)) {
        seen.add(key);
        cleaned.push(value);
      }
    }

    return cleaned;
  }

  function normalizeTrigger(trigger) {
    return String(trigger || "").trim();
  }

  function normalizeSnippet(input, options) {
    const opts = Object.assign({ importing: false }, options || {});
    const errors = [];
    const timestamp = nowIso();
    const body = typeof input.body === "string" ? input.body : String(input.body || "");
    const snippet = {
      id: String(input.id || makeId()).trim() || makeId(),
      title: String(input.title || "").trim(),
      trigger: normalizeTrigger(input.trigger),
      category: String(input.category || "General").trim() || "General",
      tags: normalizeTags(input.tags),
      body,
      createdAt: String(input.createdAt || timestamp),
      updatedAt: String(input.updatedAt || timestamp),
      version: Number.isFinite(Number(input.version)) && Number(input.version) > 0 ? Number(input.version) : 1
    };

    if (!snippet.title) {
      errors.push("Title is required.");
    }

    if (!snippet.trigger) {
      errors.push("Trigger is required.");
    } else if (/\s/.test(snippet.trigger)) {
      errors.push("Trigger cannot contain spaces, tabs, or line breaks.");
    }

    if (!snippet.body.trim()) {
      errors.push("Body is required.");
    }

    if (opts.importing && typeof input.body !== "string") {
      errors.push("Body must be a string.");
    }

    return { snippet, errors };
  }

  function toMetadata(snippet) {
    return {
      id: snippet.id,
      title: snippet.title,
      trigger: snippet.trigger,
      category: snippet.category,
      tags: Array.isArray(snippet.tags) ? snippet.tags : [],
      createdAt: snippet.createdAt,
      updatedAt: snippet.updatedAt,
      version: snippet.version,
      bodyLength: typeof snippet.body === "string" ? snippet.body.length : 0
    };
  }

  async function getAllSnippets() {
    const context = await getStore("readonly");
    const snippets = await requestToPromise(context.store.getAll());
    await context.done;
    return snippets.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function getSnippet(id) {
    if (!id) {
      return null;
    }

    const context = await getStore("readonly");
    const snippet = await requestToPromise(context.store.get(id));
    await context.done;
    return snippet || null;
  }

  async function getSnippetByTrigger(trigger) {
    const cleaned = normalizeTrigger(trigger);
    if (!cleaned) {
      return null;
    }

    const context = await getStore("readonly");
    const index = context.store.index("trigger");
    const snippet = await requestToPromise(index.get(cleaned));
    await context.done;
    return snippet || null;
  }

  async function putSnippetRecord(snippet) {
    const context = await getStore("readwrite");
    context.store.put(snippet);
    await context.done;
    return snippet;
  }

  async function removeSnippetRecord(id) {
    const context = await getStore("readwrite");
    context.store.delete(id);
    await context.done;
  }

  async function refreshMetadataIndex() {
    const snippets = await getAllSnippets();
    const metadata = snippets.map(toMetadata);
    await storageSet({ [META_KEY]: metadata });
    return metadata;
  }

  async function readSettings() {
    const result = await storageGet([SETTINGS_KEY]);
    return Object.assign({}, DEFAULT_SETTINGS, result[SETTINGS_KEY] || {});
  }

  async function saveSettings(patch) {
    const current = await readSettings();
    const timestamp = nowIso();
    const next = Object.assign({}, current, patch || {}, {
      createdAt: current.createdAt || timestamp,
      updatedAt: timestamp
    });
    await storageSet({ [SETTINGS_KEY]: next });
    return next;
  }

  function duplicateTriggerError(trigger) {
    const error = new Error('A snippet already uses the trigger "' + trigger + '".');
    error.code = "DUPLICATE_TRIGGER";
    error.trigger = trigger;
    return error;
  }

  async function saveSnippet(input, options) {
    const opts = Object.assign({ overwriteTrigger: false }, options || {});
    const normalized = normalizeSnippet(input);

    if (normalized.errors.length) {
      const error = new Error(normalized.errors.join(" "));
      error.code = "VALIDATION_ERROR";
      error.errors = normalized.errors;
      throw error;
    }

    const next = normalized.snippet;
    const existingById = await getSnippet(next.id);
    const existingByTrigger = await getSnippetByTrigger(next.trigger);

    if (existingByTrigger && existingByTrigger.id !== next.id) {
      if (!opts.overwriteTrigger) {
        throw duplicateTriggerError(next.trigger);
      }
      next.id = existingByTrigger.id;
      next.createdAt = existingByTrigger.createdAt || next.createdAt;
    } else if (existingById) {
      next.createdAt = existingById.createdAt || next.createdAt;
      next.version = Number(existingById.version || 1) + 1;
    }

    next.updatedAt = nowIso();
    await putSnippetRecord(next);
    await refreshMetadataIndex();
    return next;
  }

  async function deleteSnippet(id) {
    await removeSnippetRecord(id);
    await refreshMetadataIndex();
  }

  function extractSnippetArray(payload) {
    if (Array.isArray(payload)) {
      return payload;
    }
    if (payload && Array.isArray(payload.snippets)) {
      return payload.snippets;
    }
    return null;
  }

  function validateImportPayload(payload) {
    const rawSnippets = extractSnippetArray(payload);
    const errors = [];
    const snippets = [];
    const triggers = new Set();

    if (!rawSnippets) {
      return {
        valid: false,
        errors: ["Import file must be a JSON array or an object with a snippets array."],
        snippets: []
      };
    }

    rawSnippets.forEach((raw, index) => {
      const rowLabel = "Snippet " + (index + 1) + ": ";
      if (!raw || typeof raw !== "object") {
        errors.push(rowLabel + "must be an object.");
        return;
      }

      const normalized = normalizeSnippet(raw, { importing: true });
      for (const error of normalized.errors) {
        errors.push(rowLabel + error);
      }

      if (normalized.snippet.trigger) {
        const key = normalized.snippet.trigger.toLowerCase();
        if (triggers.has(key)) {
          errors.push(rowLabel + 'duplicate trigger "' + normalized.snippet.trigger + '" inside import file.');
        }
        triggers.add(key);
      }

      snippets.push(normalized.snippet);
    });

    return {
      valid: errors.length === 0,
      errors,
      snippets
    };
  }

  async function importSnippets(payload, options) {
    const opts = Object.assign({ overwriteDuplicates: false }, options || {});
    const validation = validateImportPayload(payload);

    if (!validation.valid) {
      const error = new Error(validation.errors.join("\n"));
      error.code = "IMPORT_VALIDATION_ERROR";
      error.errors = validation.errors;
      throw error;
    }

    const existing = await getAllSnippets();
    const existingByTrigger = new Map(existing.map((snippet) => [snippet.trigger.toLowerCase(), snippet]));
    const existingIds = new Set(existing.map((snippet) => snippet.id));
    let importedCount = 0;
    let overwrittenCount = 0;
    let skippedCount = 0;

    for (const incoming of validation.snippets) {
      const key = incoming.trigger.toLowerCase();
      const conflict = existingByTrigger.get(key);
      const next = Object.assign({}, incoming, {
        tags: Array.isArray(incoming.tags) ? incoming.tags.slice() : []
      });

      if (conflict && !opts.overwriteDuplicates) {
        skippedCount += 1;
        continue;
      }

      if (conflict) {
        next.id = conflict.id;
        next.createdAt = conflict.createdAt || next.createdAt;
        overwrittenCount += 1;
      } else if (existingIds.has(next.id)) {
        next.id = makeId();
      }

      await putSnippetRecord(next);
      existingByTrigger.set(key, next);
      existingIds.add(next.id);
      importedCount += 1;
    }

    await refreshMetadataIndex();

    return {
      importedCount,
      overwrittenCount,
      skippedCount
    };
  }

  async function exportPayload() {
    const snippets = await getAllSnippets();
    return {
      app: "PromptVault Local",
      exportedAt: nowIso(),
      version: 1,
      snippets
    };
  }

  function searchInSnippets(snippets, query, filters) {
    const opts = Object.assign({ category: "", tag: "" }, filters || {});
    const terms = String(query || "")
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const category = String(opts.category || "").toLowerCase();
    const tag = String(opts.tag || "").toLowerCase();

    return snippets.filter((snippet) => {
      const snippetCategory = String(snippet.category || "").toLowerCase();
      const snippetTags = Array.isArray(snippet.tags) ? snippet.tags : [];
      const tagValues = snippetTags.map((value) => String(value).toLowerCase());

      if (category && snippetCategory !== category) {
        return false;
      }

      if (tag && !tagValues.includes(tag)) {
        return false;
      }

      if (!terms.length) {
        return true;
      }

      const haystack = [
        snippet.title,
        snippet.trigger,
        snippet.category,
        snippetTags.join(" "),
        snippet.body
      ].join("\n").toLowerCase();

      return terms.every((term) => haystack.includes(term));
    });
  }

  async function searchSnippets(query, filters) {
    const snippets = await getAllSnippets();
    return searchInSnippets(snippets, query, filters);
  }

  async function seedDefaultSnippetsFromUrl(url, options) {
    const opts = Object.assign({ overwriteDuplicates: false, onlyOnce: true }, options || {});
    const storage = await storageGet([DEFAULTS_SEEDED_KEY]);

    if (opts.onlyOnce && storage[DEFAULTS_SEEDED_KEY]) {
      return { importedCount: 0, overwrittenCount: 0, skippedCount: 0, alreadySeeded: true };
    }

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error("Could not load default snippets.");
    }

    const payload = await response.json();
    const result = await importSnippets(payload, { overwriteDuplicates: opts.overwriteDuplicates });
    await saveSettings({});
    await storageSet({ [DEFAULTS_SEEDED_KEY]: true });
    return Object.assign({}, result, { alreadySeeded: false });
  }

  root.PromptVaultDB = {
    META_KEY,
    SETTINGS_KEY,
    DEFAULTS_SEEDED_KEY,
    normalizeSnippet,
    validateImportPayload,
    getAllSnippets,
    getSnippet,
    getSnippetByTrigger,
    saveSnippet,
    deleteSnippet,
    importSnippets,
    exportPayload,
    searchSnippets,
    searchInSnippets,
    refreshMetadataIndex,
    readSettings,
    saveSettings,
    seedDefaultSnippetsFromUrl
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
