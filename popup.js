(function () {
  "use strict";

  const searchInput = document.getElementById("popupSearch");
  const list = document.getElementById("popupList");
  const status = document.getElementById("popupStatus");
  const count = document.getElementById("popupCount");
  const managerButton = document.getElementById("managerButton");
  const categoryChips = document.getElementById("categoryChips");
  const tagChips = document.getElementById("tagChips");
  const clearTagButton = document.getElementById("clearTagButton");
  const sortSelect = document.getElementById("popupSort");

  let snippets = [];
  let selectedCategory = "";
  let selectedTag = "";

  document.addEventListener("DOMContentLoaded", init);
  searchInput.addEventListener("input", render);
  managerButton.addEventListener("click", () => chrome.runtime.openOptionsPage());
  clearTagButton.addEventListener("click", () => {
    selectedTag = "";
    renderFilters();
    render();
  });
  sortSelect.addEventListener("change", render);

  async function init() {
    try {
      await PromptVaultDB.seedDefaultSnippetsFromUrl(chrome.runtime.getURL("sample-snippets.json"), {
        overwriteDuplicates: false,
        onlyOnce: true
      });
      snippets = await PromptVaultDB.getAllSnippets();
      renderFilters();
      render();
    } catch (error) {
      showStatus(error.message || "Could not load snippets.", true);
    }
  }

  function renderFilters() {
    renderCategoryChips();
    renderTagChips();
  }

  function renderCategoryChips() {
    const categories = uniqueValues(snippets.map((snippet) => snippet.category).filter(Boolean));
    categoryChips.textContent = "";
    categoryChips.appendChild(createChip("All", "", selectedCategory, (value) => {
      selectedCategory = value;
      renderFilters();
      render();
    }));

    for (const category of categories) {
      categoryChips.appendChild(createChip(category, category, selectedCategory, (value) => {
        selectedCategory = value;
        renderFilters();
        render();
      }));
    }
  }

  function renderTagChips() {
    const tags = uniqueValues(snippets.flatMap((snippet) => Array.isArray(snippet.tags) ? snippet.tags : []));
    tagChips.textContent = "";
    clearTagButton.classList.toggle("hidden", !selectedTag);

    for (const tag of tags) {
      tagChips.appendChild(createChip(tag, tag, selectedTag, (value) => {
        selectedTag = selectedTag === value ? "" : value;
        renderFilters();
        render();
      }));
    }

    if (!tags.length) {
      const empty = document.createElement("span");
      empty.className = "tag-empty";
      empty.textContent = "No tags yet";
      tagChips.appendChild(empty);
    }
  }

  function createChip(label, value, activeValue, onSelect) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "filter-chip" + (value === activeValue ? " active" : "");
    button.textContent = label;
    button.addEventListener("click", () => onSelect(value));
    return button;
  }

  function uniqueValues(values) {
    return Array.from(new Set(values.map((value) => String(value).trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  }

  function render() {
    const query = searchInput.value;
    const matches = sortSnippets(PromptVaultDB.searchInSnippets(snippets, query, {
      category: selectedCategory,
      tag: selectedTag
    }));
    list.textContent = "";
    count.textContent = matches.length + " of " + snippets.length + (snippets.length === 1 ? " snippet" : " snippets");

    if (!matches.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = snippets.length ? "No snippets match your filters." : "No snippets yet.";
      list.appendChild(empty);
      return;
    }

    for (const snippet of matches) {
      const button = document.createElement("button");
      button.className = "snippet-row";
      button.type = "button";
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
      button.addEventListener("click", () => copySnippet(snippet));
      list.appendChild(button);
    }
  }

  function sortSnippets(items) {
    const sorted = items.slice();
    const mode = sortSelect.value;

    if (mode === "title") {
      return sorted.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
    }

    if (mode === "category") {
      return sorted.sort((a, b) => {
        const categoryCompare = String(a.category || "").localeCompare(String(b.category || ""));
        if (categoryCompare !== 0) {
          return categoryCompare;
        }
        return String(a.title || "").localeCompare(String(b.title || ""));
      });
    }

    return sorted.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function copySnippet(snippet) {
    try {
      await navigator.clipboard.writeText(snippet.body);
      showStatus("Copied " + snippet.trigger + " to clipboard.", false);
    } catch (error) {
      fallbackCopy(snippet.body);
      showStatus("Copied " + snippet.trigger + " to clipboard.", false);
    }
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

  function showStatus(message, isError) {
    status.textContent = message;
    status.classList.toggle("error", Boolean(isError));
    if (!isError) {
      window.clearTimeout(showStatus.timer);
      showStatus.timer = window.setTimeout(() => {
        status.textContent = "";
      }, 2200);
    }
  }
})();
