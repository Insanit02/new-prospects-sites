import { isUnlocked, mountLicenseBox } from "../assets/unlock.js";
import {
  SAMPLE,
  SAMPLE_NOTE,
  assignmentsToCsv,
  canon,
  cleanName,
  decodeReveal,
  drawNames,
  duplicateNames,
  encodeReveal,
  formatDate,
  formatLinkList,
  parseLastYear,
  parseNameLines,
  participantLimitMessage,
} from "./draw.js";

const TOOL_ID = "secret-santa-generator";
const PAGE_TITLE = document.title;

const els = {
  app: document.getElementById("app"),
  reveal: document.getElementById("reveal"),
  revealCard: document.getElementById("reveal-card"),
  revealError: document.getElementById("reveal-error"),
  revealHeading: document.getElementById("reveal-heading"),
  revealGroup: document.getElementById("reveal-group"),
  revealFor: document.getElementById("reveal-for"),
  revealReceiver: document.getElementById("reveal-receiver"),
  revealBudget: document.getElementById("reveal-budget"),
  revealDate: document.getElementById("reveal-date"),
  revealNotes: document.getElementById("reveal-notes"),
  group: document.getElementById("group-name"),
  budget: document.getElementById("budget"),
  date: document.getElementById("exchange-date"),
  people: document.getElementById("people"),
  paste: document.getElementById("paste-names"),
  addPasted: document.getElementById("add-pasted"),
  addPerson: document.getElementById("add-person"),
  sample: document.getElementById("sample"),
  clear: document.getElementById("clear"),
  draw: document.getElementById("draw"),
  sampleNote: document.getElementById("sample-note"),
  excludeA: document.getElementById("exclude-a"),
  excludeB: document.getElementById("exclude-b"),
  addExclusion: document.getElementById("add-exclusion"),
  exclusionList: document.getElementById("exclusion-list"),
  lastYear: document.getElementById("last-year"),
  lastYearNote: document.getElementById("last-year-note"),
  status: document.getElementById("status"),
  error: document.getElementById("error"),
  result: document.getElementById("result"),
  heading: document.getElementById("result-heading"),
  resultMount: document.getElementById("result-mount"),
  printRoot: document.getElementById("print-root"),
};

const state = {
  people: [],
  exclusions: [],
  draw: null,
  revealAll: false,
  usingSample: false,
};

let seq = 0;

mountLicenseBox(document.getElementById("unlock"), {
  toolId: TOOL_ID,
  onChange() {
    refreshPro();
    if (state.draw) renderResult();
  },
});

els.addPerson.addEventListener("click", () => {
  addPerson();
});
els.addPasted.addEventListener("click", addPasted);
els.sample.addEventListener("click", loadSample);
els.clear.addEventListener("click", clearAll);
els.draw.addEventListener("click", onDraw);
els.addExclusion.addEventListener("click", addExclusion);
[els.group, els.budget, els.date, els.lastYear].forEach((input) => {
  input.addEventListener("input", () => {
    if (input !== els.lastYear) markEdited();
    invalidateDraw();
  });
});

window.addEventListener("afterprint", () => document.body.classList.remove("santa-print"));
window.addEventListener("hashchange", syncMode);

addPerson({ focus: false });
addPerson({ focus: false });
renderExclusions();
refreshPro();
if (revealToken() == null && new URLSearchParams(location.search).get("demo") === "1") loadSample();
syncMode();

function nextId(prefix) {
  seq += 1;
  return `${prefix}${seq}`;
}

function pro() {
  return isUnlocked(TOOL_ID);
}

function personById(id) {
  return state.people.find((person) => person.id === id) || null;
}

function displayName(person) {
  if (!person) return "someone who was removed";
  return cleanName(person.name) || "someone with no name yet";
}

function namedPeople() {
  return state.people
    .map((person) => ({ ...person, name: cleanName(person.name), notes: person.notes.trim() }))
    .filter((person) => person.name);
}

function setStatus(text) {
  els.status.textContent = text;
}

function showError(text) {
  els.error.textContent = text;
  els.error.hidden = !text;
}

function markEdited() {
  if (!state.usingSample) return;
  state.usingSample = false;
  els.sampleNote.hidden = true;
  if (els.status.textContent === SAMPLE_NOTE) setStatus("");
}

function invalidateDraw() {
  if (!state.draw) return;
  state.draw = null;
  renderResult();
  setStatus("The list changed, so the last draw was cleared. Draw again before you copy links.");
}

function fail(message) {
  state.draw = null;
  renderResult();
  showError(message);
  setStatus("");
}

function refreshPro() {
  const on = pro();
  els.lastYearNote.textContent = on
    ? "One pair per line: the giver, then the receiver, like Alex Rivera -> Sam Patel. Alex will not draw Sam. Sam can still draw Alex. This is separate from the both-ways list above."
    : "Pro ($3 one time) uses these pairs so a giver does not get the same person as last year. The rule is one way. You can type them now, but Draw will not run until you unlock Pro or clear this box.";
}

function addPerson(options = {}) {
  const person = {
    id: nextId("p"),
    name: options.name || "",
    notes: options.notes || "",
  };
  state.people.push(person);
  markEdited();
  renderPeople(options.focus === false ? null : person.id);
  invalidateDraw();
  return person;
}

function renderPeople(focusId) {
  els.people.replaceChildren();
  if (!state.people.length) {
    const empty = document.createElement("p");
    empty.className = "note";
    empty.textContent = "No one is on the list yet. Add a person, or paste names below.";
    els.people.appendChild(empty);
  }
  state.people.forEach((person, index) => {
    const row = document.createElement("div");
    row.className = "person-row";

    const name = document.createElement("input");
    name.type = "text";
    name.className = "person-name";
    name.autocomplete = "off";
    name.spellcheck = false;
    name.value = person.name;
    name.addEventListener("input", () => {
      person.name = name.value;
      remove.setAttribute("aria-label", cleanName(person.name) ? `Remove ${cleanName(person.name)}` : `Remove person ${index + 1}`);
      markEdited();
      refreshNameChoices();
      renderExclusions();
      invalidateDraw();
    });

    const notes = document.createElement("input");
    notes.type = "text";
    notes.autocomplete = "off";
    notes.value = person.notes;
    notes.addEventListener("input", () => {
      person.notes = notes.value;
      markEdited();
      invalidateDraw();
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn line";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", cleanName(person.name) ? `Remove ${cleanName(person.name)}` : `Remove person ${index + 1}`);
    remove.addEventListener("click", () => {
      const before = state.exclusions.length;
      state.people = state.people.filter((item) => item !== person);
      state.exclusions = state.exclusions.filter((item) => item.a !== person.id && item.b !== person.id);
      markEdited();
      renderPeople();
      renderExclusions();
      invalidateDraw();
      if (before !== state.exclusions.length) setStatus("Removed an exclusion that used that person.");
    });

    row.append(
      labeledField(`person-name-${person.id}`, `Name ${index + 1}`, name),
      labeledField(`person-notes-${person.id}`, "Wish list or notes (optional)", notes),
      remove,
    );
    els.people.appendChild(row);
    if (focusId === person.id) name.focus();
  });
  refreshNameChoices();
}

function labeledField(id, text, control) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const label = document.createElement("label");
  label.htmlFor = id;
  label.textContent = text;
  control.id = id;
  wrap.append(label, control);
  return wrap;
}

function refreshNameChoices() {
  [els.excludeA, els.excludeB].forEach((select) => {
    const current = select.value;
    select.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a person";
    select.appendChild(placeholder);
    state.people.forEach((person, index) => {
      const name = cleanName(person.name);
      if (!name) return;
      const option = document.createElement("option");
      option.value = person.id;
      option.textContent = name || `Person ${index + 1}`;
      select.appendChild(option);
    });
    if ([...select.options].some((option) => option.value === current)) select.value = current;
  });
}

function renderExclusions() {
  els.exclusionList.replaceChildren();
  if (!state.exclusions.length) {
    const empty = document.createElement("li");
    empty.textContent = "No exclusions yet. Add a couple, or anyone else who should not buy for each other.";
    els.exclusionList.appendChild(empty);
    return;
  }
  state.exclusions.forEach((item) => {
    const li = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${displayName(personById(item.a))} and ${displayName(personById(item.b))} will not draw each other.`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn line";
    remove.textContent = "Remove exclusion";
    remove.addEventListener("click", () => {
      state.exclusions = state.exclusions.filter((other) => other !== item);
      markEdited();
      renderExclusions();
      invalidateDraw();
    });
    li.append(text, remove);
    els.exclusionList.appendChild(li);
  });
}

function addExclusion() {
  const a = els.excludeA.value;
  const b = els.excludeB.value;
  if (!a || !b) {
    showError("Choose two people to exclude.");
    return;
  }
  if (a === b) {
    showError("Choose two different people. A person is already kept from drawing their own name.");
    return;
  }
  const left = personById(a);
  const right = personById(b);
  const exists = state.exclusions.some((item) => (item.a === a && item.b === b) || (item.a === b && item.b === a));
  if (exists) {
    showError(`${displayName(left)} and ${displayName(right)} are already excluded.`);
    return;
  }
  state.exclusions.push({ id: nextId("e"), a, b });
  markEdited();
  showError("");
  renderExclusions();
  invalidateDraw();
  setStatus(`${displayName(left)} and ${displayName(right)} will not draw each other.`);
}

function addPasted() {
  const parsed = parseNameLines(els.paste.value);
  if (parsed.errors.length) {
    showError(parsed.errors[0]);
    return;
  }
  if (!parsed.people.length) {
    showError("Add at least one name. Put one person on each line.");
    return;
  }
  state.people = state.people.filter((person) => cleanName(person.name) || person.notes.trim());
  const existing = new Set(state.people.map((person) => canon(person.name)).filter(Boolean));
  const skipped = [];
  let added = 0;
  parsed.people.forEach((person) => {
    const key = canon(person.name);
    if (existing.has(key)) {
      skipped.push(person.name);
      return;
    }
    existing.add(key);
    state.people.push({ id: nextId("p"), name: person.name, notes: person.notes });
    added += 1;
  });
  markEdited();
  els.paste.value = "";
  renderPeople();
  renderExclusions();
  invalidateDraw();
  showError("");
  setStatus(skipped.length
    ? `Added ${added}. Skipped ${skipped.join(", ")} because that name is already in the list. Nothing was uploaded.`
    : `Added ${added} ${added === 1 ? "person" : "people"}. Nothing was uploaded.`);
}

function loadSample() {
  state.usingSample = true;
  state.revealAll = false;
  state.draw = null;
  state.people = SAMPLE.people.map((person) => ({ id: nextId("p"), name: person.name, notes: person.notes }));
  state.exclusions = [{ id: nextId("e"), a: state.people[0].id, b: state.people[1].id }];
  els.group.value = SAMPLE.group;
  els.budget.value = SAMPLE.budget;
  els.date.value = SAMPLE.date;
  els.paste.value = "";
  els.lastYear.value = "";
  els.sampleNote.hidden = false;
  showError("");
  renderPeople();
  renderExclusions();
  renderResult();
  setStatus(SAMPLE_NOTE);
}

function clearAll() {
  state.people = [];
  state.exclusions = [];
  state.draw = null;
  state.revealAll = false;
  state.usingSample = false;
  els.group.value = "";
  els.budget.value = "";
  els.date.value = "";
  els.paste.value = "";
  els.lastYear.value = "";
  els.sampleNote.hidden = true;
  addPerson({ focus: false });
  addPerson({ focus: false });
  renderExclusions();
  renderResult();
  showError("");
  setStatus("Cleared. Names are no longer held in this tab.");
}

function onDraw() {
  const people = namedPeople();
  const dupes = duplicateNames(people.map((person) => person.name));
  if (dupes.length) {
    fail(`${dupes.join(", ")} ${dupes.length === 1 ? "is listed" : "are listed"} more than once. Use one row per person.`);
    return;
  }
  if (people.length < 2) {
    fail("Add at least 2 people. With fewer than 2, there is nobody else to draw.");
    return;
  }
  const limit = participantLimitMessage(people.length, pro());
  if (limit) {
    fail(limit);
    return;
  }
  const lastYearText = els.lastYear.value.trim();
  if (lastYearText && !pro()) {
    fail("Last year's pairs are part of Pro, and that box is not empty. Unlock Pro to apply them, or clear the box to draw without them.");
    return;
  }
  let directed = [];
  if (pro() && lastYearText) {
    const parsed = parseLastYear(els.lastYear.value);
    if (parsed.errors.length) {
      fail(parsed.errors[0]);
      return;
    }
    directed = parsed.pairs.map((pair) => [pair.giver, pair.receiver]);
  }
  const mutual = [];
  for (const item of state.exclusions) {
    const left = personById(item.a);
    const right = personById(item.b);
    if (!left || !right) continue;
    if (!cleanName(left.name) || !cleanName(right.name)) {
      fail("An exclusion points at a row with no name. Add the name or remove the exclusion.");
      return;
    }
    mutual.push([cleanName(left.name), cleanName(right.name)]);
  }
  const result = drawNames(people.map((person) => person.name), mutual, directed);
  if (!result.ok) {
    fail(result.message);
    return;
  }
  const notesFor = new Map(people.map((person) => [canon(person.name), person.notes]));
  state.draw = {
    group: els.group.value.trim(),
    budget: els.budget.value.trim(),
    date: els.date.value,
    assignments: result.assignments.map((pair) => ({
      giver: pair.giver,
      receiver: pair.receiver,
      notes: notesFor.get(canon(pair.receiver)) || "",
    })),
  };
  showError("");
  const sampleBit = state.usingSample ? ` ${SAMPLE_NOTE}` : "";
  setStatus(`Drew names for ${people.length} people in this browser. Nothing was uploaded.${sampleBit}`);
  renderResult();
  els.heading.focus();
}

function assignmentUrl(row) {
  const token = encodeReveal({
    g: state.draw.group,
    giver: row.giver,
    receiver: row.receiver,
    budget: state.draw.budget,
    date: state.draw.date,
    notes: row.notes,
  });
  const url = new URL(location.href);
  url.search = "";
  url.hash = `r=${token}`;
  return url.toString();
}

function renderResult() {
  els.resultMount.replaceChildren();
  if (!state.draw) {
    els.result.hidden = true;
    return;
  }
  els.result.hidden = false;
  const on = pro();
  const entries = state.draw.assignments.map((row) => ({ ...row, url: assignmentUrl(row) }));

  const secret = document.createElement("div");
  secret.className = "check";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.id = "reveal-all";
  box.checked = state.revealAll;
  const boxLabel = document.createElement("label");
  boxLabel.htmlFor = "reveal-all";
  boxLabel.textContent = "Reveal all assignments on this screen";
  secret.append(box, boxLabel);
  box.addEventListener("change", () => {
    state.revealAll = box.checked;
    renderResult();
    const next = document.getElementById("reveal-all");
    if (next) next.focus();
  });

  const secretNote = document.createElement("p");
  secretNote.className = "note";
  secretNote.id = "secret-note";
  secretNote.textContent = state.revealAll
    ? "Assignments are visible on this screen. Anyone looking at this page can see them. Copy all links still labels each line with the giver only."
    : "Keep it secret is the default. The organizer does not see who is buying for whom. Each link still opens that person's match.";

  const list = document.createElement("ul");
  list.className = "pair-list";
  list.id = "link-list";
  entries.forEach((entry) => {
    const li = document.createElement("li");
    const text = document.createElement("span");
    text.className = "link-label";
    text.textContent = state.revealAll ? `${entry.giver} is buying for ${entry.receiver}` : entry.giver;
    const link = document.createElement("a");
    link.className = "private-link";
    link.href = entry.url;
    link.dataset.giver = entry.giver;
    link.textContent = `Private link for ${entry.giver}`;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn line copy-link";
    button.textContent = "Copy link";
    button.setAttribute("aria-label", `Copy private link for ${entry.giver}`);
    const fallback = document.createElement("input");
    fallback.type = "text";
    fallback.readOnly = true;
    fallback.hidden = true;
    fallback.setAttribute("aria-label", `Private link for ${entry.giver}`);
    button.addEventListener("click", async () => {
      const copied = await copyText(entry.url);
      button.textContent = copied ? "Copied" : "Copy failed";
      if (!copied) {
        fallback.hidden = false;
        fallback.value = entry.url;
        fallback.focus();
        fallback.select();
      }
    });
    const actions = document.createElement("div");
    actions.className = "link-actions";
    actions.append(link, button);
    li.append(text, actions, fallback);
    if (entry.url.length > 6000) {
      const long = document.createElement("p");
      long.className = "note";
      long.textContent = "This link is very long because the wish list is long. A shorter note is easier to send.";
      li.appendChild(long);
    }
    list.appendChild(li);
  });

  const actions = document.createElement("div");
  actions.className = "actions";
  const copyAll = document.createElement("button");
  copyAll.type = "button";
  copyAll.className = "btn";
  copyAll.id = "copy-all";
  copyAll.textContent = "Copy all links";
  const allText = formatLinkList(state.draw.group, entries.map((entry) => ({ giver: entry.giver, url: entry.url })));
  copyAll.dataset.list = allText;
  copyAll.addEventListener("click", async () => {
    const copied = await copyText(allText);
    copyAll.textContent = copied ? "Copied the list" : "Copy failed";
    if (!copied) setStatus("Copy failed in this browser. Use each private link instead.");
  });
  const printBtn = document.createElement("button");
  printBtn.type = "button";
  printBtn.className = "btn";
  printBtn.id = "print-cards";
  printBtn.textContent = "Print fold-over cards";
  printBtn.disabled = !on;
  printBtn.addEventListener("click", printCards);
  const csvBtn = document.createElement("button");
  csvBtn.type = "button";
  csvBtn.className = "btn line";
  csvBtn.id = "download-csv";
  csvBtn.textContent = "Download CSV of the draw";
  csvBtn.disabled = !on;
  csvBtn.addEventListener("click", downloadCsv);
  actions.append(copyAll, printBtn, csvBtn);

  const proNote = document.createElement("p");
  proNote.className = "note";
  proNote.textContent = on
    ? "Printing and the CSV list every match. On paper, fold each page on the dashed line so the giver's name is outside and the match is inside. In the print dialog use letter paper, scale 100 percent, and turn headers and footers off. The file is built in this browser. Draw again after you change the list. A link you already copied keeps the older match."
    : "Printable fold-over cards and CSV export are part of Pro. The reveal links above are included for free. Draw again after you change the list. A link you already copied keeps the older match.";

  els.resultMount.append(secret, secretNote, list, actions, proNote);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* The fallback below covers browsers that block the clipboard. */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function detailLine(className, text) {
  const p = document.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

function shownBudget(value) {
  return String(value ?? "").trim() || "Not set";
}

function shownDate(value) {
  const text = String(value ?? "").trim();
  return text ? formatDate(text) : "Not set";
}

function shownNotes(value) {
  return String(value ?? "").trim() || "None entered";
}

function printCards() {
  if (!pro() || !state.draw) return;
  els.printRoot.replaceChildren();
  state.draw.assignments.forEach((row) => {
    const sheet = document.createElement("section");
    sheet.className = "fold-sheet";
    const inside = document.createElement("div");
    inside.className = "fold-inside";
    inside.append(
      detailLine("kicker", "You're buying for"),
      detailLine("who", row.receiver),
      detailLine("detail", `Budget: ${shownBudget(state.draw.budget)}`),
      detailLine("detail", `Exchange date: ${shownDate(state.draw.date)}`),
      detailLine("detail", `Wish list: ${shownNotes(row.notes)}`),
    );
    if (state.draw.group) inside.append(detailLine("detail", state.draw.group));
    const rule = document.createElement("div");
    rule.className = "fold-line";
    rule.setAttribute("aria-hidden", "true");
    const outside = document.createElement("div");
    outside.className = "fold-outside";
    outside.append(
      detailLine("kicker", state.draw.group || "Secret Santa"),
      detailLine("who", row.giver),
      detailLine("detail", "Fold on the dashed line. This name is the outside."),
    );
    sheet.append(inside, rule, outside);
    els.printRoot.appendChild(sheet);
  });
  document.body.classList.add("santa-print");
  window.print();
}

function downloadCsv() {
  if (!pro() || !state.draw) return;
  const csv = assignmentsToCsv(state.draw.assignments, {
    group: state.draw.group,
    budget: state.draw.budget,
    date: state.draw.date,
  });
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "secret-santa.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function revealToken() {
  const raw = location.hash || "";
  if (!raw.startsWith("#r=")) return null;
  const token = raw.slice(3);
  try {
    return decodeURIComponent(token);
  } catch {
    return token;
  }
}

function showReveal(token) {
  let data = null;
  try {
    data = decodeReveal(token);
  } catch {
    data = null;
  }
  els.app.hidden = true;
  els.reveal.hidden = false;
  if (!data) {
    els.revealCard.hidden = true;
    els.revealError.hidden = false;
    document.title = `Reveal link | Secret Santa | New Prospects`;
    els.revealError.focus?.();
    return;
  }
  els.revealCard.hidden = false;
  els.revealError.hidden = true;
  els.revealReceiver.textContent = data.receiver;
  els.revealFor.textContent = `This link is for ${data.giver}.`;
  if (data.g.trim()) {
    els.revealGroup.hidden = false;
    els.revealGroup.textContent = data.g;
  } else {
    els.revealGroup.hidden = true;
    els.revealGroup.textContent = "";
  }
  els.revealBudget.textContent = shownBudget(data.budget);
  els.revealDate.textContent = shownDate(data.date);
  els.revealNotes.textContent = shownNotes(data.notes);
  document.title = `You're buying for: ${data.receiver} | Secret Santa`;
  els.revealHeading.focus();
}

function syncMode() {
  const token = revealToken();
  if (token == null) {
    els.reveal.hidden = true;
    els.app.hidden = false;
    document.title = PAGE_TITLE;
    return;
  }
  showReveal(token);
}
