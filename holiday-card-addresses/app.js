import { isUnlocked, mountLicenseBox } from "../assets/unlock.js";
import {
  FREE_ADDRESS_LIMIT,
  LABEL_FORMATS,
  SAMPLE_CSV,
  SAMPLE_NOTE,
  TRACKER_NOTE_MAX,
  applyEdit,
  duplicateGroups,
  flaggedAoa,
  householdKey,
  householdLabel,
  labelPages,
  mergeRows,
  parseAddresses,
  summarizeRows,
  summarizeTracker,
  toFlaggedCsv,
  toMailMergeCsv,
  trackerEntry,
  trackerHouseholdKey,
  undoMerge,
} from "./clean.js";

const TOOL_ID = "holiday-card-addresses";
const TRACKER_STORAGE_KEY = "np-holiday-card-tracker";
const MAX_FILE = 5 * 1024 * 1024;
const FIELDS = [
  ["", "Skip this column"],
  ["name", "Full name"],
  ["first", "First name"],
  ["last", "Last name"],
  ["street", "Street"],
  ["street2", "Street line 2"],
  ["city", "City"],
  ["state", "State or region"],
  ["zip", "ZIP or postal code"],
  ["country", "Country"],
];

const els = {
  paste: document.getElementById("paste"),
  format: document.getElementById("input-format"),
  file: document.getElementById("address-file"),
  drop: document.getElementById("drop"),
  clean: document.getElementById("clean"),
  sample: document.getElementById("sample"),
  clear: document.getElementById("clear"),
  sampleNote: document.getElementById("sample-note"),
  mapping: document.getElementById("mapping"),
  status: document.getElementById("status"),
  error: document.getElementById("error"),
  result: document.getElementById("result"),
  heading: document.getElementById("result-heading"),
  review: document.getElementById("review-mount"),
  printRoot: document.getElementById("print-root"),
};

let allRows = [];
let parsed = null;
let showMapping = false;
let skipped = new Set();
let labelFormat = "5160";
let returnText = "";
let usingSample = false;
let trackerStore = loadTrackerStore();
let trackerSaveWarning = "";
const ephemeralTracker = new Map();

mountLicenseBox(document.getElementById("unlock"), {
  toolId: TOOL_ID,
  onChange() {
    if (allRows.length) render();
  },
});

els.clean.addEventListener("click", () => runParse());
els.sample.addEventListener("click", () => {
  els.paste.value = SAMPLE_CSV;
  els.format.value = "auto";
  usingSample = true;
  els.sampleNote.hidden = false;
  runParse();
});
els.clear.addEventListener("click", () => {
  allRows = [];
  parsed = null;
  showMapping = false;
  skipped = new Set();
  usingSample = false;
  els.paste.value = "";
  els.sampleNote.hidden = true;
  els.mapping.replaceChildren();
  els.review.replaceChildren();
  els.printRoot.replaceChildren();
  els.result.hidden = true;
  showError("");
  setStatus("Cleared. Addresses are no longer held in this tab.");
});
els.file.addEventListener("change", () => {
  const file = els.file.files && els.file.files[0];
  els.file.value = "";
  if (file) handleFile(file, false);
});
els.drop.addEventListener("dragover", (event) => {
  event.preventDefault();
  els.drop.classList.add("over");
});
els.drop.addEventListener("dragleave", () => els.drop.classList.remove("over"));
els.drop.addEventListener("drop", (event) => {
  event.preventDefault();
  els.drop.classList.remove("over");
  const files = event.dataTransfer && event.dataTransfer.files;
  if (files && files[0]) handleFile(files[0], files.length > 1);
});

if (new URLSearchParams(location.search).get("demo") === "1") els.sample.click();

function shownRows() {
  return isUnlocked(TOOL_ID) ? allRows : allRows.slice(0, FREE_ADDRESS_LIMIT);
}

function runParse(extra = {}) {
  const text = els.paste.value;
  parsed = parseAddresses(text, {
    format: els.format.value,
    ...extra,
  });
  allRows = parsed.rows;
  skipped = new Set();
  showMapping = parsed.needsMapping;
  showError("");
  if (parsed.needsMapping) {
    els.result.hidden = true;
    els.review.replaceChildren();
    renderMapping();
    setStatus(parsed.warnings.join(" ") || "Choose the columns, then apply them. Nothing was uploaded.");
    return;
  }
  if (!allRows.length) {
    els.result.hidden = true;
    els.review.replaceChildren();
    renderMapping();
    showError(parsed.warnings.join(" ") || "No addresses were found. Nothing was uploaded.");
    setStatus("");
    return;
  }
  const sampleBit = usingSample ? ` ${SAMPLE_NOTE}` : "";
  setStatus(`Cleaned in this browser. Nothing was uploaded.${sampleBit}`);
  render();
  els.heading.focus();
}

function renderMapping() {
  els.mapping.replaceChildren();
  if (!showMapping || !parsed || parsed.format === "blocks" || !parsed.headers.length) return;
  const box = document.createElement("div");
  box.className = "limits";
  const title = document.createElement("h2");
  title.textContent = parsed.needsMapping ? "Match the columns" : "Columns";
  box.appendChild(title);
  const note = document.createElement("p");
  note.textContent = parsed.needsMapping
    ? "These columns were not recognized on their own. Pick what each one is, then apply."
    : "These columns were recognized. Change one if a field landed in the wrong place.";
  box.appendChild(note);
  const grid = document.createElement("div");
  parsed.headers.forEach((header, index) => {
    const field = document.createElement("div");
    field.className = "field";
    const label = document.createElement("label");
    const selectId = `map-${index}`;
    label.htmlFor = selectId;
    label.textContent = header || `Column ${index + 1}`;
    const select = document.createElement("select");
    select.id = selectId;
    select.dataset.column = String(index);
    FIELDS.forEach(([value, text]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      select.appendChild(option);
    });
    const current = Object.entries(parsed.mapping || {}).find(([, column]) => column === index);
    if (current) select.value = current[0];
    const sample = (parsed.sample[0] && parsed.sample[0][index]) || "";
    if (sample) {
      const hint = document.createElement("span");
      hint.className = "note";
      hint.textContent = `Example: ${String(sample).slice(0, 80)}`;
      field.append(label, select, hint);
    } else field.append(label, select);
    grid.appendChild(field);
  });
  box.appendChild(grid);
  const apply = document.createElement("button");
  apply.type = "button";
  apply.className = "btn";
  apply.textContent = "Apply columns";
  apply.addEventListener("click", () => {
    const mapping = {};
    grid.querySelectorAll("select").forEach((select) => {
      if (!select.value) return;
      mapping[select.value] = Number(select.dataset.column);
    });
    if (!Object.keys(mapping).length) {
      showError("Pick at least one column. Nothing was uploaded.");
      return;
    }
    runParse({
      format: "csv",
      hasHeader: parsed.hasHeader,
      mapping,
    });
  });
  box.appendChild(apply);
  els.mapping.appendChild(box);
}

function render() {
  const pro = isUnlocked(TOOL_ID);
  const shown = shownRows();
  const omitted = pro ? 0 : Math.max(0, allRows.length - shown.length);
  const counts = summarizeRows(shown);
  const wrap = document.createElement("div");

  const stats = document.createElement("div");
  stats.className = "stats";
  [
    ["Total", counts.total],
    ["Cleaned", counts.cleaned],
    ["Flagged", counts.flagged],
    ["Merged", counts.merged],
  ].forEach(([label, value]) => {
    const card = document.createElement("div");
    card.className = "stat";
    const name = document.createElement("span");
    name.className = "note";
    name.textContent = label;
    const strong = document.createElement("b");
    strong.textContent = String(value);
    card.append(name, strong);
    stats.appendChild(card);
  });
  wrap.appendChild(stats);

  if (usingSample) {
    const sample = document.createElement("p");
    sample.className = "note";
    sample.textContent = SAMPLE_NOTE;
    wrap.appendChild(sample);
  }
  if (omitted) {
    const limit = document.createElement("p");
    limit.className = "warn";
    limit.textContent = `Free includes the first ${FREE_ADDRESS_LIMIT} addresses. ${omitted} more stay in this tab and are not shown, printed, or exported until Pro is on.`;
    wrap.appendChild(limit);
  }

  if (parsed && parsed.format === "csv" && parsed.headers.length && !showMapping) {
    const used = document.createElement("p");
    used.className = "note";
    const names = Object.entries(parsed.mapping || {})
      .map(([field, index]) => `${fieldLabel(field)}: ${parsed.headers[index] || `Column ${index + 1}`}`)
      .join("; ");
    used.textContent = names ? `Columns used: ${names}.` : "Columns were set by hand.";
    const change = document.createElement("button");
    change.type = "button";
    change.className = "btn line";
    change.textContent = "Change columns";
    change.addEventListener("click", () => {
      showMapping = true;
      renderMapping();
    });
    wrap.appendChild(used);
    wrap.appendChild(change);
  }

  wrap.appendChild(trackerBlock(shown));

  duplicateGroups(shown).forEach((group) => {
    const key = householdKey(group[0]);
    if (skipped.has(key)) return;
    wrap.appendChild(householdCard(group, key));
  });

  wrap.appendChild(reviewTable(shown));
  wrap.appendChild(previewBlock(shown, pro));
  wrap.appendChild(exportBlock(shown, pro));

  els.review.replaceChildren(wrap);
  els.result.hidden = false;
  renderMapping();
}

function fieldLabel(field) {
  const found = FIELDS.find(([value]) => value === field);
  return found ? found[1] : field;
}

function householdCard(group, key) {
  const card = document.createElement("div");
  card.className = "household";
  const title = document.createElement("h3");
  title.textContent = "Same street and ZIP";
  const names = document.createElement("p");
  names.textContent = group.map((row) => row.name || "(no name)").join(", ");
  const help = document.createElement("p");
  help.className = "note";
  help.textContent = "Merge these into one label, or leave them as separate rows.";
  const actions = document.createElement("div");
  actions.className = "actions";
  const options = [
    ["ampersand", `Use “${householdLabel(group, "ampersand")}”`],
    ["family", `Use “${householdLabel(group, "family")}”`],
    ["first", `Keep “${householdLabel(group, "first") || "the first name"}”`],
  ];
  options.forEach(([style, text]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = style === "ampersand" ? "btn" : "btn line";
    button.textContent = text;
    button.addEventListener("click", () => {
      const prior = group.map((row) => trackerFor(row));
      const keepId = group[0].id;
      allRows = mergeRows(allRows, group.map((row) => row.id), style);
      const mergedRow = allRows.find((row) => row.id === keepId);
      if (mergedRow) rememberMergedTracker(mergedRow, prior);
      render();
    });
    actions.appendChild(button);
  });
  const skip = document.createElement("button");
  skip.type = "button";
  skip.className = "btn line";
  skip.textContent = "Not the same household";
  skip.addEventListener("click", () => {
    skipped.add(key);
    render();
  });
  actions.appendChild(skip);
  card.append(title, names, help, actions);
  return card;
}

function loadTrackerStore() {
  try {
    const raw = localStorage.getItem(TRACKER_STORAGE_KEY);
    if (!raw) return Object.create(null);
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return Object.create(null);
    const out = Object.create(null);
    Object.entries(data).forEach(([key, value]) => {
      if (typeof key !== "string" || !key || key.length > 2000) return;
      const entry = trackerEntry(value);
      if (entry.sent || entry.received || entry.note) out[key] = entry;
    });
    return out;
  } catch {
    return Object.create(null);
  }
}

function persistTracker() {
  try {
    localStorage.setItem(TRACKER_STORAGE_KEY, JSON.stringify(trackerStore));
    trackerSaveWarning = "";
  } catch {
    trackerSaveWarning = "This browser did not store the card tracker. Marks stay for this visit only and are not uploaded.";
  }
}

function trackerFor(row) {
  const key = trackerHouseholdKey(row);
  if (!key) return ephemeralTracker.get(row.id) || trackerEntry(null);
  return trackerStore[key] || trackerEntry(null);
}

function writeTracker(row, patch) {
  const next = trackerEntry({ ...trackerFor(row), ...patch });
  const key = trackerHouseholdKey(row);
  const keep = next.sent || next.received || next.note;
  if (!key) {
    if (keep) ephemeralTracker.set(row.id, next);
    else ephemeralTracker.delete(row.id);
    return;
  }
  if (keep) trackerStore[key] = next;
  else delete trackerStore[key];
  persistTracker();
}

function moveTracker(previousKey, previous, updated) {
  if (!previous.sent && !previous.received && !previous.note) return;
  const nextKey = trackerHouseholdKey(updated);
  if (previousKey && previousKey === nextKey) return;
  if (previousKey) delete trackerStore[previousKey];
  if (!nextKey) {
    ephemeralTracker.set(updated.id, previous);
    persistTracker();
    return;
  }
  ephemeralTracker.delete(updated.id);
  if (!trackerStore[nextKey]) trackerStore[nextKey] = previous;
  persistTracker();
}

function rememberMergedTracker(mergedRow, prior) {
  const key = trackerHouseholdKey(mergedRow);
  if (!key || trackerStore[key]) return;
  const combined = trackerEntry({
    sent: prior.some((entry) => entry.sent),
    received: prior.some((entry) => entry.received),
    note: prior.map((entry) => entry.note).filter(Boolean).join("; "),
  });
  if (!combined.sent && !combined.received && !combined.note) return;
  trackerStore[key] = combined;
  persistTracker();
}

function rowsWithTracker(rows) {
  return rows.map((row) => {
    const entry = trackerFor(row);
    return { ...row, cardSent: entry.sent, cardReceived: entry.received, cardNote: entry.note };
  });
}

function householdTitle(row) {
  return row.name || row.street || "Untitled household";
}

function trackerBlock(rows) {
  const block = document.createElement("div");
  block.className = "tracker";
  const title = document.createElement("h3");
  title.id = "tracker-heading";
  title.textContent = "Holiday card tracker";
  const help = document.createElement("p");
  help.className = "note";
  help.textContent = "Free on the rows this page is already showing. Card sent, card received, and the note stay in this browser, matched to the normalized name and address, and are not uploaded. The same household keeps its marks after a reload or a new import. Clear tracker deletes them from this device. This does not raise the 25-address limit.";
  const guide = document.createElement("p");
  guide.className = "note";
  const guideLink = document.createElement("a");
  guideLink.href = "../guides/christmas-card-list-tracker/";
  guideLink.textContent = "Guide: Christmas card list tracker";
  guide.appendChild(guideLink);
  const summary = summarizeTracker(rows, (row) => trackerFor(row));
  const bar = document.createElement("p");
  bar.id = "tracker-summary";
  bar.className = "tracker-bar";
  bar.setAttribute("role", "status");
  bar.setAttribute("aria-live", "polite");
  bar.setAttribute("aria-label", "Holiday card tracker summary");
  [
    ["tracker-sent-count", summary.sent, "sent", ""],
    ["tracker-received-count", summary.received, "received", ""],
    ["tracker-send-back-count", summary.sendBack, "received, not sent", "send-back-count"],
  ].forEach(([id, value, label, className]) => {
    const item = document.createElement("span");
    if (className) item.className = className;
    const strong = document.createElement("b");
    strong.id = id;
    strong.textContent = String(value);
    item.append(strong, document.createTextNode(` ${label}`));
    bar.appendChild(item);
  });
  block.append(title, help, guide, bar);
  if (trackerSaveWarning) {
    const warn = document.createElement("p");
    warn.className = "warn";
    warn.textContent = trackerSaveWarning;
    block.appendChild(warn);
  }
  const list = document.createElement("div");
  list.id = "send-back-list";
  list.className = summary.sendBack ? "send-back-list" : "note";
  const listTitle = document.createElement("h3");
  listTitle.textContent = "Send back";
  const listHelp = document.createElement("p");
  listHelp.textContent = summary.sendBack
    ? "A card was received from these households, and Card sent is still unchecked."
    : "No received cards are waiting to be sent back.";
  list.append(listTitle, listHelp);
  if (summary.sendBack) {
    const ul = document.createElement("ul");
    summary.sendBackRows.forEach((row) => {
      const li = document.createElement("li");
      const place = [row.street, row.city, row.state, row.zip].filter(Boolean).join(", ");
      li.textContent = place ? `${householdTitle(row)} — ${place}` : householdTitle(row);
      ul.appendChild(li);
    });
    list.appendChild(ul);
  }
  block.appendChild(list);
  const actions = document.createElement("div");
  actions.className = "actions";
  const print = document.createElement("button");
  print.type = "button";
  print.id = "print-checklist";
  print.className = "btn line";
  print.textContent = "Print checklist";
  print.addEventListener("click", () => printChecklist(rows));
  const clear = document.createElement("button");
  clear.type = "button";
  clear.id = "clear-tracker";
  clear.className = "btn line";
  clear.textContent = "Clear tracker";
  clear.addEventListener("click", () => {
    const ok = window.confirm("Clear every saved card sent, card received, and note in this browser? The address list on this page stays. This cannot be undone.");
    if (!ok) return;
    trackerStore = Object.create(null);
    ephemeralTracker.clear();
    persistTracker();
    render();
  });
  actions.append(print, clear);
  block.appendChild(actions);
  return block;
}

function trackerCheckCell(row, entry, kind) {
  const td = document.createElement("td");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.className = "tracker-check";
  box.dataset.tracker = kind;
  box.dataset.trackerKey = trackerHouseholdKey(row);
  box.checked = !!entry[kind];
  const who = row.name || "this household";
  box.setAttribute("aria-label", kind === "sent" ? `Card sent to ${who}` : `Card received from ${who}`);
  box.addEventListener("change", () => {
    writeTracker(row, { [kind]: box.checked });
    const key = trackerHouseholdKey(row);
    render();
    const again = [...document.querySelectorAll(`[data-tracker="${kind}"]`)].find((el) => el.dataset.trackerKey === key);
    if (again) again.focus();
  });
  td.appendChild(box);
  return td;
}

function trackerNoteCell(row, entry) {
  const td = document.createElement("td");
  const input = document.createElement("input");
  input.type = "text";
  input.className = "tracker-note";
  input.maxLength = TRACKER_NOTE_MAX;
  input.value = entry.note;
  input.autocomplete = "off";
  input.placeholder = "Optional";
  input.setAttribute("aria-label", `Note for ${row.name || "this household"}`);
  input.addEventListener("input", () => {
    writeTracker(row, { note: input.value });
  });
  td.appendChild(input);
  return td;
}

function reviewTable(rows) {
  const table = document.createElement("table");
  const head = document.createElement("tr");
  ["Include", "Name", "Card sent", "Card received", "Note", "Street", "Street 2", "City", "State", "ZIP", "Country", "Flags"].forEach((label) => {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    head.appendChild(th);
  });
  const thead = document.createElement("thead");
  thead.appendChild(head);
  const tbody = document.createElement("tbody");
  rows.forEach((row) => tbody.appendChild(reviewRow(row)));
  table.append(thead, tbody);
  const wrap = document.createElement("div");
  wrap.className = "tbl addr-wrap";
  wrap.tabIndex = 0;
  wrap.appendChild(table);
  return wrap;
}

function reviewRow(row) {
  const tr = document.createElement("tr");
  const include = document.createElement("td");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = row.included !== false;
  box.setAttribute("aria-label", `Include ${row.name || "this address"}`);
  box.addEventListener("change", () => {
    allRows = allRows.map((item) => (item.id === row.id ? { ...item, included: box.checked } : item));
    render();
  });
  include.appendChild(box);
  tr.appendChild(include);
  const entry = trackerFor(row);
  if (entry.received && !entry.sent) tr.classList.add("send-back-row");
  ["name", "street", "street2", "city", "state", "zip", "country"].forEach((field) => {
    const td = document.createElement("td");
    const input = document.createElement("input");
    input.type = "text";
    input.value = row[field] || "";
    input.setAttribute("aria-label", `${fieldLabel(field)} for ${row.name || "this row"}`);
    input.addEventListener("change", () => {
      const previousKey = trackerHouseholdKey(row);
      const previous = trackerFor(row);
      allRows = allRows.map((item) => (item.id === row.id ? applyEdit(item, field, input.value) : item));
      const updated = allRows.find((item) => item.id === row.id);
      if (updated) moveTracker(previousKey, previous, updated);
      render();
    });
    td.appendChild(input);
    if (field === "name") {
      if (entry.received && !entry.sent) {
        const tag = document.createElement("span");
        tag.className = "send-back-tag";
        tag.textContent = "Send back";
        td.appendChild(tag);
      }
      if (row.mergedCount) {
        const note = document.createElement("div");
        note.className = "note";
        note.textContent = `Merged ${row.mergedCount + 1} addresses.`;
        const undo = document.createElement("button");
        undo.type = "button";
        undo.className = "btn line";
        undo.textContent = "Undo merge";
        undo.addEventListener("click", () => {
          allRows = undoMerge(allRows, row.id);
          render();
        });
        td.append(note, undo);
      }
      tr.appendChild(td);
      tr.append(
        trackerCheckCell(row, entry, "sent"),
        trackerCheckCell(row, entry, "received"),
        trackerNoteCell(row, entry),
      );
      return;
    }
    tr.appendChild(td);
  });
  const flags = document.createElement("td");
  flags.className = "flags";
  flags.textContent = row.flags.length ? row.flags.join("; ") : "None";
  tr.appendChild(flags);
  return tr;
}

function previewBlock(rows, pro) {
  const block = document.createElement("div");
  const title = document.createElement("h3");
  title.textContent = "Label preview";
  const formatField = document.createElement("div");
  formatField.className = "field";
  const label = document.createElement("label");
  label.htmlFor = "label-format";
  label.textContent = "Sheet to preview";
  const select = document.createElement("select");
  select.id = "label-format";
  Object.values(LABEL_FORMATS).forEach((format) => {
    const option = document.createElement("option");
    option.value = format.id;
    option.textContent = `${format.name} (${format.perSheet} per sheet)`;
    select.appendChild(option);
  });
  select.value = labelFormat;
  select.addEventListener("change", () => {
    labelFormat = select.value;
    render();
  });
  formatField.append(label, select);
  const pages = labelPages(rows, labelFormat);
  const note = document.createElement("p");
  const format = pages.format;
  note.textContent = pages.pages.length
    ? `On-screen preview of the first sheet. ${format.name} holds ${format.perSheet} labels. Included addresses fill ${pages.pages.length} sheet${pages.pages.length === 1 ? "" : "s"}. Dashed lines are only on screen.`
    : "Check at least one row to preview a label.";
  block.append(title, formatField, note);
  if (pages.pages.length) {
    const clip = document.createElement("div");
    clip.className = "preview-clip";
    clip.appendChild(sheetElement(pages.pages[0], labelFormat));
    block.appendChild(clip);
  }
  const tip = document.createElement("p");
  tip.className = "limits";
  tip.textContent = "Print alignment test: in the print dialog choose US Letter, scale 100% (not Fit to page), margins None, and turn headers and footers off. Print one page on plain paper and hold it against a label sheet up to the light before you print on labels.";
  block.appendChild(tip);
  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(
    printButton("Print or save as PDF (Avery 5160 / 8160)", "5160", pro, rows),
    printButton("Print or save as PDF (Avery 5163)", "5163", pro, rows),
  );
  block.appendChild(actions);
  if (!pro) {
    const lock = document.createElement("p");
    lock.className = "note";
    lock.textContent = "Printing and saving as PDF are part of Pro. The preview above stays on screen either way.";
    block.appendChild(lock);
  }
  block.appendChild(returnBlock(pro));
  return block;
}

function returnBlock(pro) {
  const block = document.createElement("div");
  const title = document.createElement("h3");
  title.textContent = "Return address";
  const field = document.createElement("div");
  field.className = "field";
  const label = document.createElement("label");
  label.htmlFor = "return-address";
  label.textContent = "One return address, a line per row. Pro prints it 30 times on Avery 5160.";
  const area = document.createElement("textarea");
  area.id = "return-address";
  area.placeholder = "Ada Lovelace\n1 Example Ave\nBoston, MA 02134";
  area.value = returnText;
  area.addEventListener("input", () => {
    returnText = area.value;
  });
  field.append(label, area);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn line";
  button.textContent = "Print or save return-address sheet";
  button.disabled = !pro;
  button.addEventListener("click", () => {
    if (!isUnlocked(TOOL_ID)) return;
    const lines = returnText.split(/\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) {
      showError("Enter a return address first. Nothing was uploaded.");
      return;
    }
    showError("");
    printPages([Array.from({ length: 30 }, () => lines)], "5160");
  });
  block.append(title, field, button);
  return block;
}

function printButton(text, formatId, pro, rows) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = text;
  button.disabled = !pro;
  button.addEventListener("click", () => {
    if (!isUnlocked(TOOL_ID)) return;
    const pages = labelPages(rows, formatId).pages;
    if (!pages.length) {
      showError("No included addresses to print. Nothing was uploaded.");
      return;
    }
    showError("");
    printPages(pages, formatId);
  });
  return button;
}

function exportBlock(rows, pro) {
  const block = document.createElement("div");
  const title = document.createElement("h3");
  title.textContent = "Download";
  const actions = document.createElement("div");
  actions.className = "actions";
  const mail = document.createElement("button");
  mail.type = "button";
  mail.id = "export-mail-merge";
  mail.className = "btn";
  mail.textContent = "Mail-merge CSV";
  mail.disabled = !pro;
  mail.addEventListener("click", () => {
    if (!isUnlocked(TOOL_ID)) return;
    download("holiday-card-mail-merge.csv", new Blob([toMailMergeCsv(rowsWithTracker(rows))], { type: "text/csv;charset=utf-8" }));
  });
  const flags = document.createElement("button");
  flags.type = "button";
  flags.id = "export-flagged-csv";
  flags.className = "btn line";
  flags.textContent = "CSV with flags";
  flags.disabled = !pro;
  flags.addEventListener("click", () => {
    if (!isUnlocked(TOOL_ID)) return;
    download("holiday-card-addresses.csv", new Blob([toFlaggedCsv(rowsWithTracker(rows))], { type: "text/csv;charset=utf-8" }));
  });
  const xlsx = document.createElement("button");
  xlsx.type = "button";
  xlsx.className = "btn line";
  xlsx.textContent = "Excel with flags (.xlsx)";
  xlsx.disabled = !pro || !globalThis.XLSX;
  xlsx.addEventListener("click", () => {
    if (!isUnlocked(TOOL_ID)) return;
    try {
      download("holiday-card-addresses.xlsx", rowsToXlsx(rowsWithTracker(rows)));
    } catch (error) {
      showError("Excel could not be built in this browser. The CSV with flags still works if Pro is on.");
      console.error(error);
    }
  });
  actions.append(mail, flags, xlsx);
  const columns = document.createElement("p");
  columns.className = "note";
  columns.textContent = "The CSV and Excel files include Sent, Received, and Note columns for the rows on this page. The file is built in this browser.";
  block.append(title, actions, columns);
  if (!pro) {
    const lock = document.createElement("p");
    lock.className = "note";
    lock.textContent = "Mail-merge CSV and the flag export are part of Pro.";
    block.appendChild(lock);
  }
  return block;
}

function sheetElement(lines, formatId) {
  const sheet = document.createElement("section");
  sheet.className = formatId === "5163" ? "sheet sheet-5163" : "sheet sheet-5160";
  lines.forEach((label) => sheet.appendChild(labelElement(label)));
  return sheet;
}

function labelElement(lines) {
  const label = document.createElement("div");
  label.className = "label";
  const inner = document.createElement("div");
  inner.className = "label-inner";
  lines.forEach((line) => {
    const div = document.createElement("div");
    div.textContent = line;
    inner.appendChild(div);
  });
  label.appendChild(inner);
  return label;
}

function printPages(pages, formatId) {
  els.printRoot.replaceChildren();
  pages.forEach((page) => els.printRoot.appendChild(sheetElement(page, formatId)));
  document.body.classList.remove("checklist-print");
  document.body.classList.add("labels-print");
  window.print();
}

function mailingLine(row) {
  const place = [row.city, row.state].filter(Boolean).join(", ");
  const cityLine = [place, row.zip].filter(Boolean).join(" ");
  return [row.street, row.street2, cityLine].filter(Boolean).join(", ");
}

function printChecklist(rows) {
  const tracked = rowsWithTracker(rows);
  const summary = summarizeTracker(tracked, (row) => trackerEntry(row));
  const root = document.createElement("div");
  root.className = "checklist";
  const title = document.createElement("h1");
  title.textContent = "Holiday card checklist";
  const counts = document.createElement("p");
  counts.textContent = `${summary.sent} sent / ${summary.received} received / ${summary.sendBack} received, not sent.`;
  const note = document.createElement("p");
  note.textContent = "Send-back rows are listed first. Marks stay in this browser. New Prospects.";
  const table = document.createElement("table");
  const head = document.createElement("tr");
  ["Name", "Address", "Sent", "Received", "Note", "Send back"].forEach((label) => {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    head.appendChild(th);
  });
  const thead = document.createElement("thead");
  thead.appendChild(head);
  const tbody = document.createElement("tbody");
  const sendBackIds = new Set(summary.sendBackRows.map((row) => row.id));
  const ordered = tracked.filter((row) => sendBackIds.has(row.id)).concat(tracked.filter((row) => !sendBackIds.has(row.id)));
  ordered.forEach((row) => {
    const tr = document.createElement("tr");
    const back = row.cardReceived && !row.cardSent;
    if (back) tr.className = "send-back-row";
    [row.name || "", mailingLine(row), row.cardSent ? "Yes" : "No", row.cardReceived ? "Yes" : "No", row.cardNote || "", back ? "Yes" : ""].forEach((value) => {
      const td = document.createElement("td");
      td.textContent = value;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.append(thead, tbody);
  root.append(title, counts, note, table);
  els.printRoot.replaceChildren(root);
  document.body.classList.remove("labels-print");
  document.body.classList.add("checklist-print");
  window.print();
}

function rowsToXlsx(rows) {
  const XLSX = globalThis.XLSX;
  if (!XLSX) throw new Error("Excel support did not load");
  const sheet = XLSX.utils.aoa_to_sheet(flaggedAoa(rows));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Addresses");
  const out = XLSX.write(book, { bookType: "xlsx", type: "array" });
  return new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

async function handleFile(file, extra) {
  if (file.size > MAX_FILE) {
    showError("That file is over 5 MB. Nothing was uploaded.");
    return;
  }
  const excel = /\.xlsx?$/i.test(file.name) || /spreadsheet|excel/i.test(file.type || "");
  setStatus(extra
    ? "Reading the first file in this browser. Extra files were ignored. It is not uploaded."
    : "Reading the file in this browser. It is not uploaded.");
  try {
    let text;
    let extraSheet = false;
    if (excel) {
      if (!globalThis.XLSX) throw new Error("Excel support did not load. Save the sheet as CSV and try again.");
      const book = globalThis.XLSX.read(await file.arrayBuffer(), { type: "array" });
      const name = book.SheetNames[0];
      if (!name) throw new Error("That workbook has no sheets.");
      text = globalThis.XLSX.utils.sheet_to_csv(book.Sheets[name]);
      extraSheet = book.SheetNames.length > 1;
    } else text = await file.text();
    usingSample = false;
    els.sampleNote.hidden = true;
    els.paste.value = text;
    els.format.value = "auto";
    runParse();
    if (extraSheet && els.status.textContent) els.status.textContent += " Only the first sheet was read.";
  } catch (error) {
    showError(error && error.message ? error.message : "That file could not be read. Nothing was uploaded.");
    setStatus("");
  }
}

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

window.addEventListener("afterprint", () => {
  document.body.classList.remove("labels-print", "checklist-print");
});

function setStatus(text) {
  els.status.textContent = text;
}

function showError(text) {
  els.error.textContent = text;
  els.error.hidden = !text;
}
