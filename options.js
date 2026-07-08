(function () {
  "use strict";

  const state = {
    snippets: [],
    selectedId: null
  };

  const elements = {
    newButton: document.getElementById("newButton"),
    exportButton: document.getElementById("exportButton"),
    importFile: document.getElementById("importFile"),
    searchInput: document.getElementById("searchInput"),
    categoryFilter: document.getElementById("categoryFilter"),
    tagFilter: document.getElementById("tagFilter"),
    libraryStatus: document.getElementById("libraryStatus"),
    snippetList: document.getElementById("snippetList"),
    form: document.getElementById("snippetForm"),
    snippetId: document.getElementById("snippetId"),
    titleInput: document.getElementById("titleInput"),
    triggerInput: document.getElementById("triggerInput"),
    categoryInput: document.getElementById("categoryInput"),
    tagsInput: document.getElementById("tagsInput"),
    bodyInput: document.getElementById("bodyInput"),
    bodyCount: document.getElementById("bodyCount"),
    formStatus: document.getElementById("formStatus"),
    copyButton: document.getElementById("copyButton"),
    deleteButton: document.getElementById("deleteButton")
  };

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    bindEvents();
    try {
      await PromptVaultDB.seedDefaultSnippetsFromUrl(chrome.runtime.getURL("sample-snippets.json"), {
        overwriteDuplicates: false,
        onlyOnce: true
      });
      await loadSnippets();
      if (state.snippets.length) {
        selectSnippet(state.snippets[0].id);
      } else {
        clearForm();
      }
    } catch (error) {
      setFormStatus(error.message || "Could not initialize PromptVault Local.", true);
    }
  }

  function bindEvents() {
    elements.newButton.addEventListener("click", clearForm);
    elements.exportButton.addEventListener("click", exportSnippets);
    elements.importFile.addEventListener("change", importFromFile);
    elements.searchInput.addEventListener("input", renderList);
    elements.categoryFilter.addEventListener("change", renderList);
    elements.tagFilter.addEventListener("change", renderList);
    elements.form.addEventListener("submit", saveCurrentSnippet);
    elements.deleteButton.addEventListener("click", deleteCurrentSnippet);
    elements.copyButton.addEventListener("click", copyCurrentBody);
    elements.bodyInput.addEventListener("input", updateBodyCount);
  }

  async function loadSnippets() {
    state.snippets = await PromptVaultDB.getAllSnippets();
    renderFilters();
    renderList();
  }

  function renderFilters() {
    const selectedCategory = elements.categoryFilter.value;
    const selectedTag = elements.tagFilter.value;
    const categories = uniqueValues(state.snippets.map((snippet) => snippet.category).filter(Boolean));
    const tags = uniqueValues(state.snippets.flatMap((snippet) => Array.isArray(snippet.tags) ? snippet.tags : []));

    fillSelect(elements.categoryFilter, "All categories", categories, selectedCategory);
    fillSelect(elements.tagFilter, "All tags", tags, selectedTag);
  }

  function uniqueValues(values) {
    return Array.from(new Set(values.map((value) => String(value).trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  }

  function fillSelect(select, allLabel, values, previousValue) {
    select.textContent = "";
    const all = document.createElement("option");
    all.value = "";
    all.textContent = allLabel;
    select.appendChild(all);

    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    }

    select.value = values.includes(previousValue) ? previousValue : "";
  }

  function renderList() {
    const matches = PromptVaultDB.searchInSnippets(state.snippets, elements.searchInput.value, {
      category: elements.categoryFilter.value,
      tag: elements.tagFilter.value
    });

    elements.snippetList.textContent = "";
    elements.libraryStatus.textContent = matches.length + " of " + state.snippets.length + " snippets";

    if (!matches.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No snippets match these filters.";
      elements.snippetList.appendChild(empty);
      return;
    }

    for (const snippet of matches) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "snippet-row" + (snippet.id === state.selectedId ? " active" : "");
      button.innerHTML = [
        '<span class="snippet-main">',
        '<strong></strong>',
        '<small></small>',
        "</span>",
        '<span class="snippet-trigger"></span>'
      ].join("");
      button.querySelector("strong").textContent = snippet.title;
      button.querySelector("small").textContent = [snippet.category, snippet.tags.join(", ")].filter(Boolean).join(" - ");
      button.querySelector(".snippet-trigger").textContent = snippet.trigger;
      button.addEventListener("click", () => selectSnippet(snippet.id));
      elements.snippetList.appendChild(button);
    }
  }

  function selectSnippet(id) {
    const snippet = state.snippets.find((item) => item.id === id);
    if (!snippet) {
      clearForm();
      return;
    }

    state.selectedId = id;
    elements.snippetId.value = snippet.id;
    elements.titleInput.value = snippet.title;
    elements.triggerInput.value = snippet.trigger;
    elements.categoryInput.value = snippet.category;
    elements.tagsInput.value = (snippet.tags || []).join(", ");
    elements.bodyInput.value = snippet.body;
    elements.deleteButton.disabled = false;
    updateBodyCount();
    setFormStatus("Editing " + snippet.trigger + ".", false);
    renderList();
  }

  function clearForm() {
    state.selectedId = null;
    elements.form.reset();
    elements.snippetId.value = "";
    elements.categoryInput.value = "General";
    elements.deleteButton.disabled = true;
    updateBodyCount();
    setFormStatus("Ready for a new snippet.", false);
    renderList();
  }

  function getFormSnippet() {
    return {
      id: elements.snippetId.value || undefined,
      title: elements.titleInput.value,
      trigger: elements.triggerInput.value,
      category: elements.categoryInput.value,
      tags: elements.tagsInput.value,
      body: elements.bodyInput.value
    };
  }

  async function saveCurrentSnippet(event) {
    event.preventDefault();

    try {
      const saved = await PromptVaultDB.saveSnippet(getFormSnippet());
      await loadSnippets();
      selectSnippet(saved.id);
      setFormStatus("Saved " + saved.trigger + ".", false);
    } catch (error) {
      if (error.code === "DUPLICATE_TRIGGER") {
        setFormStatus(error.message, true);
      } else {
        setFormStatus(error.message || "Could not save snippet. Browser storage may be unavailable.", true);
      }
    }
  }

  async function deleteCurrentSnippet() {
    const id = elements.snippetId.value;
    if (!id) {
      return;
    }

    const snippet = state.snippets.find((item) => item.id === id);
    const label = snippet ? snippet.trigger + " - " + snippet.title : "this snippet";
    if (!confirm("Delete " + label + "? This only removes it from this browser.")) {
      return;
    }

    try {
      await PromptVaultDB.deleteSnippet(id);
      await loadSnippets();
      clearForm();
      setFormStatus("Snippet deleted.", false);
    } catch (error) {
      setFormStatus(error.message || "Could not delete snippet.", true);
    }
  }

  async function copyCurrentBody() {
    const body = elements.bodyInput.value;
    if (!body) {
      setFormStatus("Nothing to copy.", true);
      return;
    }

    try {
      await navigator.clipboard.writeText(body);
      setFormStatus("Prompt body copied.", false);
    } catch (error) {
      fallbackCopy(body);
      setFormStatus("Prompt body copied.", false);
    }
  }

  async function exportSnippets() {
    try {
      const payload = await PromptVaultDB.exportPayload();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const date = new Date().toISOString().slice(0, 10);
      anchor.href = url;
      anchor.download = "promptvault-local-backup-" + date + ".json";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setFormStatus("Exported " + payload.snippets.length + " snippets.", false);
    } catch (error) {
      setFormStatus(error.message || "Could not export snippets.", true);
    }
  }

  async function importFromFile(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    try {
      const payload = JSON.parse(await file.text());
      const validation = PromptVaultDB.validateImportPayload(payload);
      if (!validation.valid) {
        throw new Error(validation.errors.slice(0, 8).join("\n"));
      }

      const conflicts = findImportConflicts(validation.snippets);
      let overwriteDuplicates = false;

      if (conflicts.length) {
        overwriteDuplicates = confirm(
          conflicts.length + " imported trigger" + (conflicts.length === 1 ? " already exists. " : "s already exist. ") +
          "Select OK to overwrite matching triggers, or Cancel to skip those duplicates."
        );
      }

      const result = await PromptVaultDB.importSnippets(payload, { overwriteDuplicates });
      await loadSnippets();
      if (state.snippets.length && !state.selectedId) {
        selectSnippet(state.snippets[0].id);
      } else {
        renderList();
      }
      setFormStatus(
        "Import complete: " + result.importedCount + " saved, " + result.overwrittenCount + " overwritten, " + result.skippedCount + " skipped.",
        false
      );
    } catch (error) {
      setFormStatus(error.message || "Import failed. Check that the file is valid JSON.", true);
    }
  }

  function findImportConflicts(importedSnippets) {
    const currentTriggers = new Set(state.snippets.map((snippet) => snippet.trigger.toLowerCase()));
    return importedSnippets.filter((snippet) => currentTriggers.has(snippet.trigger.toLowerCase()));
  }

  function updateBodyCount() {
    const count = elements.bodyInput.value.length;
    elements.bodyCount.textContent = count.toLocaleString() + (count === 1 ? " character" : " characters");
  }

  function setFormStatus(message, isError) {
    elements.formStatus.textContent = message;
    elements.formStatus.classList.toggle("error", Boolean(isError));
  }

  function fallbackCopy(text) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.remove();
  }
})();
