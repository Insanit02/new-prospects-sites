import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TOOLS, isPlaceholder } from "../assets/tools-config.js";
import {
  FREE_PARTICIPANT_LIMIT,
  SAMPLE,
  SAMPLE_NOTE,
  assignmentsToCsv,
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

const NAMES = SAMPLE.people.map((person) => person.name);
const MUTUAL = [SAMPLE.exclusion];

function assertDerangement(result, names, mutual = [], directed = []) {
  assert.equal(result.ok, true, result.message);
  assert.equal(result.assignments.length, names.length);
  const givers = new Set();
  const receivers = new Set();
  const ban = new Set();
  mutual.forEach(([a, b]) => {
    ban.add(`${cleanName(a).toLowerCase()}>${cleanName(b).toLowerCase()}`);
    ban.add(`${cleanName(b).toLowerCase()}>${cleanName(a).toLowerCase()}`);
  });
  directed.forEach(([a, b]) => {
    ban.add(`${cleanName(a).toLowerCase()}>${cleanName(b).toLowerCase()}`);
  });
  result.assignments.forEach((pair) => {
    assert.equal(givers.has(pair.giver), false);
    assert.equal(receivers.has(pair.receiver), false);
    assert.notEqual(pair.giver.toLowerCase(), pair.receiver.toLowerCase());
    assert.equal(ban.has(`${pair.giver.toLowerCase()}>${pair.receiver.toLowerCase()}`), false);
    givers.add(pair.giver);
    receivers.add(pair.receiver);
  });
  names.forEach((name) => {
    assert.equal(givers.has(name), true);
    assert.equal(receivers.has(name), true);
  });
}

const originalRandom = crypto.getRandomValues;
let randomCalls = 0;
crypto.getRandomValues = (array) => {
  randomCalls += 1;
  return originalRandom.call(crypto, array);
};
const once = drawNames(NAMES, MUTUAL, []);
assertDerangement(once, NAMES, MUTUAL);
assert.ok(randomCalls > 0, "draw should use crypto.getRandomValues");
crypto.getRandomValues = originalRandom;

const alexReceivers = new Set();
for (let i = 0; i < 200; i += 1) {
  const result = drawNames(NAMES, MUTUAL, []);
  assertDerangement(result, NAMES, MUTUAL);
  const alex = result.assignments.find((pair) => pair.giver === "Alex Rivera");
  assert.notEqual(alex.receiver, "Jordan Lee");
  const jordan = result.assignments.find((pair) => pair.giver === "Jordan Lee");
  assert.notEqual(jordan.receiver, "Alex Rivera");
  alexReceivers.add(alex.receiver);
}
assert.ok(alexReceivers.size >= 2, "shuffled search should not repeat one assignment");

const directed = [["Alex Rivera", "Riley Chen"]];
let reverse = 0;
for (let i = 0; i < 80; i += 1) {
  const result = drawNames(NAMES, MUTUAL, directed);
  assertDerangement(result, NAMES, MUTUAL, directed);
  const alex = result.assignments.find((pair) => pair.giver === "Alex Rivera");
  assert.notEqual(alex.receiver, "Riley Chen");
  const riley = result.assignments.find((pair) => pair.giver === "Riley Chen");
  if (riley.receiver === "Alex Rivera") reverse += 1;
}
assert.ok(reverse > 0, "last year's rule is one direction, so the reverse can still happen");

assert.equal(drawNames(["Only"], [], []).ok, false);
assert.match(drawNames(["Ada Lovelace", "Grace Hopper"], [["Ada Lovelace", "Grace Hopper"]], []).message, /nobody left to draw|cannot all be satisfied/);
assert.match(drawNames(["Ada Lovelace", "Grace Hopper", "Grace Hopper"], [], []).message, /more than once/);

const tight = drawNames(
  ["Ada", "Grace", "Katherine", "Margaret"],
  [["Ada", "Grace"], ["Ada", "Katherine"], ["Grace", "Ada"], ["Grace", "Katherine"]],
  [],
);
assert.equal(tight.ok, false);
assert.match(tight.message, /cannot all be satisfied/);

const blocked = drawNames(
  ["Ada", "Grace", "Katherine"],
  [["Ada", "Grace"], ["Ada", "Katherine"]],
  [],
);
assert.equal(blocked.ok, false);
assert.match(blocked.message, /Ada has nobody left to draw/);

assert.equal(drawNames(["Ada", "Grace"], [], [["Ada", "Grace"], ["Grace", "Ada"]]).ok, false);

for (let i = 0; i < 20; i += 1) {
  const many = Array.from({ length: 15 }, (_, index) => `Person ${index + 1}`);
  assertDerangement(drawNames(many, [["Person 1", "Person 2"]], []), many, [["Person 1", "Person 2"]]);
}

const swap = drawNames(["Ada Lovelace", "Grace Hopper"], [], []);
assert.equal(swap.ok, true);
assert.equal(swap.assignments[0].receiver, "Grace Hopper");
assert.equal(swap.assignments[1].receiver, "Ada Lovelace");

const unicode = drawNames(["José", "李", "Sam"], [], []);
assertDerangement(unicode, ["José", "李", "Sam"]);

assert.equal(participantLimitMessage(8, false), "");
assert.equal(participantLimitMessage(9, false).includes("stops at 8"), true);
assert.equal(participantLimitMessage(12, true), "");
assert.equal(FREE_PARTICIPANT_LIMIT, 8);

assert.deepEqual(parseNameLines("Alex Rivera | cozy socks\n\nJordan Lee").people, [
  { name: "Alex Rivera", notes: "cozy socks" },
  { name: "Jordan Lee", notes: "" },
]);
assert.equal(parseNameLines(" | socks only").errors.length, 1);
assert.deepEqual(duplicateNames(["Alex Rivera", "alex  rivera"]), ["Alex Rivera"]);

const lastYear = parseLastYear("Alex Rivera -> Sam Patel\nJordan Lee => Riley Chen\n");
assert.deepEqual(lastYear.pairs, [
  { giver: "Alex Rivera", receiver: "Sam Patel" },
  { giver: "Jordan Lee", receiver: "Riley Chen" },
]);
assert.equal(parseLastYear("not a pair").errors.length, 1);
assert.match(drawNames(NAMES, [], [["Alex Rivera", "Alex Rivera"]]).message, /both sides/);
assert.match(drawNames(NAMES, [], [["Missing Person", "Sam Patel"]]).message, /not in the list/);

const payload = {
  g: SAMPLE.group,
  giver: "Alex Rivera",
  receiver: "Sam Patel",
  budget: "$25",
  date: "2026-12-18",
  notes: "A board game",
};
const token = encodeReveal(payload);
assert.equal(token.includes("Sam Patel"), false);
assert.equal(token.includes("Alex Rivera"), false);
assert.equal(token.includes("board game"), false);
assert.deepEqual(decodeReveal(token), payload);
assert.throws(() => decodeReveal("@@@"));
assert.throws(() => decodeReveal(encodeReveal({ ...payload, receiver: "" })));
const round = decodeReveal(encodeReveal({ ...payload, giver: "José", receiver: "李", notes: "tea\nor a scarf" }));
assert.equal(round.giver, "José");
assert.equal(round.receiver, "李");
assert.equal(round.notes, "tea\nor a scarf");

assert.equal(formatDate("2026-12-18"), "December 18, 2026");
assert.equal(formatDate("next Friday"), "next Friday");

const csv = assignmentsToCsv(
  [{ giver: "Alex Rivera", receiver: "Sam Patel", notes: "a puzzle, \"large\"" }, { giver: "=cmd", receiver: "Jordan Lee", notes: "" }],
  { group: "Example", budget: "$25", date: "2026-12-18" },
);
assert.match(csv, /Giver,Receiver,Group,Budget,Exchange date,Receiver notes/);
assert.match(csv, /"a puzzle, ""large"""/);
assert.match(csv, /'=cmd/);

const links = formatLinkList("Example office party", [
  { giver: "Alex Rivera", url: "https://example.test/#r=abc" },
  { giver: "Jordan Lee", url: "https://example.test/#r=def" },
]);
assert.match(links, /Alex Rivera\nhttps:\/\/example.test\/#r=abc/);
assert.equal(links.includes("Sam Patel"), false);
assert.match(links, /Secret Santa links for Example office party/);

assert.equal(SAMPLE.people.length, 6);
assert.equal(SAMPLE_NOTE.includes("Example data"), true);
assert.equal(TOOLS["secret-santa-generator"].productId, "y-upHnU-Mfm5gUjyN_FdQw==");
assert.equal(TOOLS["secret-santa-generator"].checkoutUrl, "https://prospectify0.gumroad.com/l/secret-santa-pro");
assert.equal(TOOLS["secret-santa-generator"].priceUsd, 3);
assert.equal(TOOLS["secret-santa-generator"].priceLabel, "$3 one-time");
assert.equal(TOOLS["secret-santa-generator"].perEvent, false);
assert.equal(TOOLS["secret-santa-generator"].name, "Secret Santa Generator");
assert.equal(isPlaceholder(TOOLS["secret-santa-generator"].productId), false);

const page = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const home = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const tools = readFileSync(new URL("../tools/index.html", import.meta.url), "utf8");
const sitemap = readFileSync(new URL("../sitemap.xml", import.meta.url), "utf8");
assert.match(page, /<title>Free Secret Santa Generator with Exclusions — Draw Names Online \| New Prospects<\/title>/);
assert.match(page, /rel="canonical" href="https:\/\/insanit02.github.io\/new-prospects-sites\/secret-santa-generator\/"/);
assert.equal(/<script[^>]+src="https?:/.test(page), false);
assert.equal(/googletagmanager|google-analytics|facebook\.net|doubleclick/i.test(page), false);
assert.match(page, /"@type":"FAQPage"/);
const faq = JSON.parse(page.match(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"FAQPage".*?\})<\/script>/)[1]);
faq.mainEntity.forEach((entry) => {
  assert.equal(page.includes(`<summary>${entry.name}</summary>`), true, entry.name);
  assert.equal(page.includes(entry.acceptedAnswer.text), true, entry.name);
});
assert.match(page, /You're buying for/);
assert.match(home, /href="secret-santa-generator\/"/);
assert.match(tools, /href="\.\.\/secret-santa-generator\/"/);
assert.match(sitemap, /https:\/\/insanit02.github.io\/new-prospects-sites\/secret-santa-generator\//);
assert.match(page, /href="\.\.\/guides\/white-elephant-gift-exchange-rules\/"/);
assert.match(sitemap, /https:\/\/insanit02.github.io\/new-prospects-sites\/guides\/white-elephant-gift-exchange-rules\//);
const santaGuide = readFileSync(new URL("../guides/secret-santa-with-exclusions/index.html", import.meta.url), "utf8");
assert.match(santaGuide, /href="\.\.\/white-elephant-gift-exchange-rules\/"/);

console.log("secret-santa-generator tests passed");
