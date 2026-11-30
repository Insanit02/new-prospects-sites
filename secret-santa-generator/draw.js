// Secret Santa draw. Everything here is pure: no DOM, no network.
// A draw is a derangement (nobody gets their own name) that also skips
// exclusions. Mutual exclusions apply in both directions. Directed
// exclusions (last year's pairs) apply giver -> receiver only.
// The search is randomized backtracking. The default randomness is
// crypto.getRandomValues. The link token is lightly scrambled so a hash
// is not readable at a glance. It is not encryption: anyone with the link
// can open that one match.

export const FREE_PARTICIPANT_LIMIT = 8;

export const SAMPLE_NOTE = "Example data. These names are made up.";

export const SAMPLE = {
  group: "Example office party",
  budget: "$25",
  date: "2026-12-18",
  people: [
    { name: "Alex Rivera", notes: "Cozy socks or a puzzle" },
    { name: "Jordan Lee", notes: "Coffee or a novel" },
    { name: "Sam Patel", notes: "A board game" },
    { name: "Riley Chen", notes: "Tea or a scarf" },
    { name: "Morgan Blake", notes: "Art supplies" },
    { name: "Casey Nguyen", notes: "A kitchen gadget" },
  ],
  exclusion: ["Alex Rivera", "Jordan Lee"],
};

const MASK = "np-secret-santa";
const SEARCH_NODE_LIMIT = 200000;

export function cleanName(name) {
  return String(name ?? "").trim().replace(/\s+/g, " ");
}

export function canon(name) {
  return cleanName(name).toLowerCase();
}

export function participantLimitMessage(count, pro) {
  if (pro || count <= FREE_PARTICIPANT_LIMIT) return "";
  const extra = count - FREE_PARTICIPANT_LIMIT;
  const people = extra === 1 ? "person" : "people";
  return `The free generator stops at ${FREE_PARTICIPANT_LIMIT} people. This list has ${count}. Unlock Pro for unlimited people, or remove ${extra} ${people}.`;
}

export function parseNameLines(text) {
  const people = [];
  const errors = [];
  String(text ?? "").split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const pipe = line.indexOf("|");
    const name = cleanName(pipe === -1 ? line : line.slice(0, pipe));
    const notes = pipe === -1 ? "" : line.slice(pipe + 1).trim().replace(/[ \t]+/g, " ");
    if (!name) {
      errors.push(`Line ${index + 1} has a wish list but no name.`);
      return;
    }
    people.push({ name, notes });
  });
  return { people, errors };
}

export function parseLastYear(text) {
  const pairs = [];
  const errors = [];
  String(text ?? "").split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const parts = line.split(/\s*(?:->|→|=>)\s*/);
    if (parts.length !== 2 || !cleanName(parts[0]) || !cleanName(parts[1])) {
      errors.push(`Line ${index + 1} needs a giver and a receiver, like Alex Rivera -> Sam Patel.`);
      return;
    }
    pairs.push({ giver: cleanName(parts[0]), receiver: cleanName(parts[1]) });
  });
  return { pairs, errors };
}

export function duplicateNames(names) {
  const seen = new Map();
  const dupes = [];
  names.forEach((name) => {
    const key = canon(name);
    if (!key) return;
    if (seen.has(key)) {
      if (!dupes.includes(seen.get(key))) dupes.push(seen.get(key));
    } else seen.set(key, cleanName(name));
  });
  return dupes;
}

export function formatDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
  if (!match) return cleanName(value);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const month = months[Number(match[2]) - 1];
  if (!month) return String(value);
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

function listNames(names) {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function randomBelow(max) {
  if (max <= 1) return 0;
  const buf = new Uint32Array(1);
  const span = 0x100000000;
  const limit = span - (span % max);
  let value;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return value % max;
}

function makePick(rng) {
  if (typeof rng !== "function") return randomBelow;
  return (max) => {
    if (max <= 1) return 0;
    const value = rng();
    if (!(value >= 0 && value < 1)) throw new Error("rng must return a number from 0 up to but not including 1");
    return Math.min(max - 1, Math.floor(value * max));
  };
}

function shuffled(list, pick) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = pick(i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function maximumMatching(adj) {
  const n = adj.length;
  const matchR = Array(n).fill(-1);
  function dfs(u, seen) {
    for (const v of adj[u]) {
      if (seen[v]) continue;
      seen[v] = true;
      if (matchR[v] === -1 || dfs(matchR[v], seen)) {
        matchR[v] = u;
        return true;
      }
    }
    return false;
  }
  let matched = 0;
  for (let u = 0; u < n; u += 1) {
    if (dfs(u, Array(n).fill(false))) matched += 1;
  }
  return matched;
}

function solve(allowed, pick) {
  const n = allowed.length;
  const assignment = Array(n).fill(-1);
  const used = Array(n).fill(false);
  let nodes = 0;

  function stillOpen() {
    for (let receiver = 0; receiver < n; receiver += 1) {
      if (used[receiver]) continue;
      let possible = false;
      for (let giver = 0; giver < n; giver += 1) {
        if (assignment[giver] !== -1) continue;
        if (allowed[giver].has(receiver)) {
          possible = true;
          break;
        }
      }
      if (!possible) return false;
    }
    return true;
  }

  function bt() {
    nodes += 1;
    if (nodes > SEARCH_NODE_LIMIT) return false;
    let bestLen = Infinity;
    const candidates = [];
    for (let giver = 0; giver < n; giver += 1) {
      if (assignment[giver] !== -1) continue;
      const open = [];
      allowed[giver].forEach((receiver) => {
        if (!used[receiver]) open.push(receiver);
      });
      if (open.length === 0) return false;
      if (open.length < bestLen) {
        bestLen = open.length;
        candidates.length = 0;
        candidates.push({ giver, open });
      } else if (open.length === bestLen) {
        candidates.push({ giver, open });
      }
    }
    if (!candidates.length) return true;
    const choice = candidates[pick(candidates.length)];
    for (const receiver of shuffled(choice.open, pick)) {
      used[receiver] = true;
      assignment[choice.giver] = receiver;
      if (stillOpen() && bt()) return true;
      used[receiver] = false;
      assignment[choice.giver] = -1;
    }
    return false;
  }

  if (!bt() || nodes > SEARCH_NODE_LIMIT) return null;
  return assignment;
}

function lookup(label, index, kind) {
  const key = canon(label);
  if (!key) return { error: `${kind} is missing a name.` };
  if (!index.has(key)) return { error: `${kind} names ${cleanName(label)}, who is not in the list.` };
  return { at: index.get(key) };
}

export function drawNames(names, mutual = [], directed = [], options = {}) {
  const people = names.map(cleanName);
  if (people.some((name) => !name)) {
    return { ok: false, message: "Every person needs a name." };
  }
  const dupes = duplicateNames(people);
  if (dupes.length) {
    return { ok: false, message: `${listNames(dupes)} ${dupes.length === 1 ? "is listed" : "are listed"} more than once. Use one row per person.` };
  }
  if (people.length < 2) {
    return { ok: false, message: "Add at least 2 people. With fewer than 2, there is nobody else to draw." };
  }
  if (options.rng == null && (!globalThis.crypto || typeof crypto.getRandomValues !== "function")) {
    return { ok: false, message: "This browser cannot draw names because crypto.getRandomValues is missing. Try a current browser." };
  }

  const index = new Map(people.map((name, at) => [canon(name), at]));
  const bans = new Set();
  const addBan = (from, to) => {
    if (from !== to) bans.add(`${from}>${to}`);
  };

  for (const pair of mutual) {
    const left = lookup(pair[0], index, "An exclusion");
    if (left.error) return { ok: false, message: left.error };
    const right = lookup(pair[1], index, "An exclusion");
    if (right.error) return { ok: false, message: right.error };
    if (left.at === right.at) {
      return { ok: false, message: `An exclusion lists ${people[left.at]} twice. Choose two different people.` };
    }
    addBan(left.at, right.at);
    addBan(right.at, left.at);
  }

  for (const pair of directed) {
    const giver = lookup(pair[0], index, "A last-year pair");
    if (giver.error) return { ok: false, message: giver.error };
    const receiver = lookup(pair[1], index, "A last-year pair");
    if (receiver.error) return { ok: false, message: receiver.error };
    if (giver.at === receiver.at) {
      return { ok: false, message: `A last-year pair lists ${people[giver.at]} on both sides. Remove that line.` };
    }
    addBan(giver.at, receiver.at);
  }

  const allowed = people.map((_, giver) => {
    const open = new Set();
    for (let receiver = 0; receiver < people.length; receiver += 1) {
      if (receiver !== giver && !bans.has(`${giver}>${receiver}`)) open.add(receiver);
    }
    return open;
  });

  const noDraw = [];
  const indegree = Array(people.length).fill(0);
  allowed.forEach((open, giver) => {
    if (open.size === 0) noDraw.push(people[giver]);
    open.forEach((receiver) => {
      indegree[receiver] += 1;
    });
  });
  if (noDraw.length) {
    const verb = noDraw.length === 1 ? "has" : "have";
    return {
      ok: false,
      message: `${listNames(noDraw)} ${verb} nobody left to draw. Every other person is excluded for them. Remove an exclusion or add a person.`,
    };
  }
  const nobodyDraws = people.filter((_, at) => indegree[at] === 0);
  if (nobodyDraws.length) {
    return {
      ok: false,
      message: `Nobody can draw ${listNames(nobodyDraws)}. The exclusions block every other person. Remove an exclusion or add a person.`,
    };
  }
  if (maximumMatching(allowed) < people.length) {
    return {
      ok: false,
      message: "These exclusions cannot all be satisfied. There is no way for everyone to get a different person without breaking a rule. Remove an exclusion or add a person.",
    };
  }

  const assignment = solve(allowed, makePick(options.rng));
  if (!assignment) {
    return { ok: false, message: "A valid draw was not found on this try. Draw again, or remove an exclusion if it keeps failing." };
  }

  const seen = new Set();
  const assignments = [];
  for (let giver = 0; giver < people.length; giver += 1) {
    const receiver = assignment[giver];
    if (receiver == null || receiver === giver || seen.has(receiver) || !allowed[giver].has(receiver)) {
      return { ok: false, message: "The draw did not produce a valid result. Try again." };
    }
    seen.add(receiver);
    assignments.push({ giver: people[giver], receiver: people[receiver] });
  }
  return { ok: true, assignments };
}

function xorBytes(bytes) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) out[i] = bytes[i] ^ MASK.charCodeAt(i % MASK.length);
  return out;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(text) {
  const pad = text.length % 4 === 0 ? "" : "=".repeat(4 - (text.length % 4));
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function encodeReveal(payload) {
  const body = {
    g: String(payload.g ?? ""),
    giver: String(payload.giver ?? ""),
    receiver: String(payload.receiver ?? ""),
    budget: String(payload.budget ?? ""),
    date: String(payload.date ?? ""),
    notes: String(payload.notes ?? ""),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  return bytesToBase64Url(xorBytes(bytes));
}

export function decodeReveal(token) {
  const text = String(token ?? "").trim();
  if (!text || text.length > 20000 || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error("bad token");
  const json = new TextDecoder().decode(xorBytes(base64UrlToBytes(text)));
  const data = JSON.parse(json);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("bad payload");
  const read = (key) => {
    if (data[key] == null) return "";
    if (typeof data[key] !== "string") throw new Error("bad field");
    return data[key];
  };
  const reveal = {
    g: read("g"),
    giver: read("giver"),
    receiver: read("receiver"),
    budget: read("budget"),
    date: read("date"),
    notes: read("notes"),
  };
  if (!cleanName(reveal.receiver) || !cleanName(reveal.giver)) throw new Error("missing name");
  return reveal;
}

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[=+@\t]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function assignmentsToCsv(assignments, meta = {}) {
  const lines = [["Giver", "Receiver", "Group", "Budget", "Exchange date", "Receiver notes"].map(csvCell).join(",")];
  assignments.forEach((row) => {
    lines.push([
      row.giver,
      row.receiver,
      meta.group ?? "",
      meta.budget ?? "",
      meta.date ?? "",
      row.notes ?? "",
    ].map(csvCell).join(","));
  });
  return `${lines.join("\r\n")}\r\n`;
}

export function formatLinkList(group, entries) {
  const title = group ? `Secret Santa links for ${group}` : "Secret Santa links";
  const lines = [title, ""];
  entries.forEach((entry) => {
    lines.push(entry.giver, entry.url, "");
  });
  lines.push("Each link is only for the person named above it.");
  return `${lines.join("\n").trimEnd()}\n`;
}
