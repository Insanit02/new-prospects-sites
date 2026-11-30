// Headless check for the Secret Santa page. Not part of `npm test` because
// it needs Chrome. Run: node secret-santa-generator/browser-check.mjs
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { SAMPLE, decodeReveal } from "./draw.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
};

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createNetServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

function startSite() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      let pathname = decodeURIComponent(url.pathname);
      if (pathname.endsWith("/")) pathname += "index.html";
      const file = resolve(root, `.${pathname}`);
      const rootResolved = resolve(root);
      if (file !== rootResolved && !file.startsWith(rootResolved + sep)) {
        res.writeHead(403);
        res.end("no");
        return;
      }
      const body = await readFile(file);
      res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  return new Promise((resolvePort) => {
    server.listen(0, "127.0.0.1", () => resolvePort({ server, port: server.address().port }));
  });
}

function connect(wsUrl, errors) {
  const ws = new WebSocket(wsUrl);
  let next = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve: done, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else done(msg.result);
      return;
    }
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      const text = msg.params.args.map((arg) => arg.value || arg.description || arg.type).join(" ");
      if (!/net::ERR_ABORTED/.test(text)) errors.push(text);
    }
    if (msg.method === "Runtime.exceptionThrown") {
      const details = msg.params.exceptionDetails;
      errors.push(`${details.text} ${details.exception?.description || ""}`.trim());
    }
  });
  const ready = new Promise((resolveReady, reject) => {
    ws.addEventListener("open", resolveReady);
    ws.addEventListener("error", () => reject(new Error("Chrome DevTools socket failed")));
  });
  function send(method, params = {}) {
    const id = next;
    next += 1;
    return new Promise((resolveReady, reject) => {
      pending.set(id, { resolve: resolveReady, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  return { ws, ready, send };
}

async function evaluate(send, expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    throw new Error(details.exception?.description || details.text || "page error");
  }
  return result.result?.value;
}

async function waitForPage(send, expression, timeout = 8000) {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < timeout) {
    try {
      const value = await evaluate(send, `(() => ({ ok: !!(${expression}), href: location.href, title: document.title }))()`);
      if (value && value.ok) return value;
      last = JSON.stringify(value);
    } catch (error) {
      last = error.message;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${expression}. Last: ${last}`);
}

function tokenFromHref(href) {
  const hash = new URL(href).hash;
  assert.equal(hash.startsWith("#r="), true, href);
  return decodeURIComponent(hash.slice(3));
}

function pairsFromLinks(links) {
  return links.map((link) => {
    const reveal = decodeReveal(tokenFromHref(link.href));
    assert.equal(reveal.giver, link.giver);
    assert.equal(hrefHasPlainName(link.href, reveal.receiver), false, link.href);
    assert.equal(hrefHasPlainName(link.href, reveal.giver), false, link.href);
    return reveal;
  });
}

function hrefHasPlainName(href, name) {
  return href.includes(name) || href.includes(encodeURIComponent(name));
}

function assertDerangement(reveals) {
  const givers = new Set(reveals.map((item) => item.giver));
  const receivers = new Set(reveals.map((item) => item.receiver));
  assert.equal(givers.size, reveals.length);
  assert.equal(receivers.size, reveals.length);
  reveals.forEach((item) => {
    assert.notEqual(item.giver, item.receiver);
    assert.equal(givers.has(item.receiver), true);
    assert.equal(item.budget, SAMPLE.budget);
    assert.equal(item.date, SAMPLE.date);
    assert.equal(item.g, SAMPLE.group);
    const person = SAMPLE.people.find((entry) => entry.name === item.receiver);
    assert.equal(item.notes, person.notes);
  });
  const alex = reveals.find((item) => item.giver === "Alex Rivera");
  const jordan = reveals.find((item) => item.giver === "Jordan Lee");
  assert.notEqual(alex.receiver, "Jordan Lee");
  assert.notEqual(jordan.receiver, "Alex Rivera");
}

const errors = [];
const debugPort = await freePort();
const { server } = await startSite();
const profile = await mkdtemp(join(tmpdir(), "santa-chrome-"));
const chrome = spawn("google-chrome", [
  "--headless=new",
  "--disable-gpu",
  "--no-sandbox",
  "--disable-dev-shm-usage",
  "--no-first-run",
  `--user-data-dir=${profile}`,
  `--remote-debugging-port=${debugPort}`,
  "about:blank",
], { stdio: "ignore" });

try {
  const sitePort = server.address().port;
  const pageUrl = `http://127.0.0.1:${sitePort}/secret-santa-generator/`;
  const started = Date.now();
  let version = null;
  while (Date.now() - started < 10000) {
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (response.ok) {
        version = await response.json();
        break;
      }
    } catch {
      /* Chrome is still starting. */
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  if (!version) throw new Error("Chrome did not open a debugging port");
  const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((response) => response.json());
  const page = targets.find((target) => target.type === "page");
  const client = connect(page.webSocketDebuggerUrl, errors);
  await client.ready;
  const { send } = client;
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Log.enable");

  async function open(url, readyExpression) {
    await send("Page.navigate", { url });
    await send("Runtime.enable");
    await send("Page.enable");
    return waitForPage(send, readyExpression);
  }

  await send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await open(pageUrl, `document.querySelectorAll(".person-name").length >= 2 && !!document.querySelector("#unlock h2")`);

  const demo = await evaluate(send, `(() => {
    document.getElementById("sample").click();
    document.getElementById("draw").click();
    const error = document.getElementById("error");
    return {
      sample: document.getElementById("sample-note").hidden === false && document.getElementById("sample-note").textContent,
      names: [...document.querySelectorAll(".person-name")].map((input) => input.value),
      exclusion: document.getElementById("exclusion-list").textContent,
      error: error.hidden ? "" : error.textContent,
      status: document.getElementById("status").textContent,
      secret: document.getElementById("secret-note").textContent,
      labels: [...document.querySelectorAll(".link-label")].map((node) => node.textContent),
      links: [...document.querySelectorAll("a.private-link")].map((link) => ({ giver: link.dataset.giver, text: link.textContent, href: link.href })),
      list: document.getElementById("copy-all").dataset.list,
      revealChecked: document.getElementById("reveal-all").checked,
      printDisabled: document.getElementById("print-cards").disabled,
      csvDisabled: document.getElementById("download-csv").disabled,
      resultHidden: document.getElementById("result").hidden,
    };
  })()`);
  assert.equal(demo.error, "", demo.error);
  assert.match(demo.sample, /Example data/);
  assert.deepEqual(demo.names, SAMPLE.people.map((person) => person.name));
  assert.match(demo.exclusion, /Alex Rivera and Jordan Lee will not draw each other/);
  assert.match(demo.status, /Drew names for 6 people/);
  assert.equal(demo.revealChecked, false);
  assert.match(demo.secret, /Keep it secret is the default/);
  assert.equal(demo.resultHidden, false);
  assert.equal(demo.printDisabled, true);
  assert.equal(demo.csvDisabled, true);
  assert.equal(demo.links.length, 6);
  demo.labels.forEach((label) => assert.equal(label.includes("is buying for"), false, label));
  demo.links.forEach((link) => {
    assert.equal(link.text, `Private link for ${link.giver}`);
    assert.equal(link.href.includes("is buying for"), false);
  });
  assert.equal(demo.list.includes("is buying for"), false);
  SAMPLE.people.forEach((person) => assert.equal(demo.list.includes(person.name), true));
  const reveals = pairsFromLinks(demo.links);
  assertDerangement(reveals);

  const revealed = await evaluate(send, `(() => {
    document.getElementById("reveal-all").click();
    return {
      labels: [...document.querySelectorAll(".link-label")].map((node) => node.textContent),
      list: document.getElementById("copy-all").dataset.list,
      note: document.getElementById("secret-note").textContent,
    };
  })()`);
  assert.match(revealed.note, /visible on this screen/);
  assert.equal(revealed.list.includes("is buying for"), false);
  reveals.forEach((item) => {
    assert.equal(revealed.labels.includes(`${item.giver} is buying for ${item.receiver}`), true);
  });

  const first = demo.links[0];
  const firstReveal = reveals.find((item) => item.giver === first.giver);
  await open(first.href, `document.getElementById("reveal-receiver") && document.getElementById("reveal-receiver").textContent.length > 0`);
  const card = await evaluate(send, `(() => ({
    appHidden: document.getElementById("app").hidden,
    revealHidden: document.getElementById("reveal").hidden,
    cardHidden: document.getElementById("reveal-card").hidden,
    heading: document.getElementById("reveal-heading").textContent,
    forWhom: document.getElementById("reveal-for").textContent,
    group: document.getElementById("reveal-group").textContent,
    budget: document.getElementById("reveal-budget").textContent,
    date: document.getElementById("reveal-date").textContent,
    notes: document.getElementById("reveal-notes").textContent,
    drawVisible: document.getElementById("draw").offsetParent !== null,
  }))()`);
  assert.equal(card.appHidden, true);
  assert.equal(card.revealHidden, false);
  assert.equal(card.cardHidden, false);
  assert.equal(card.drawVisible, false);
  assert.equal(card.heading, `You're buying for: ${firstReveal.receiver}`);
  assert.equal(card.forWhom, `This link is for ${firstReveal.giver}.`);
  assert.equal(card.group, SAMPLE.group);
  assert.equal(card.budget, SAMPLE.budget);
  assert.equal(card.date, "December 18, 2026");
  assert.equal(card.notes, firstReveal.notes);

  await open(`${pageUrl}#r=not-a-valid-token`, `document.getElementById("reveal-error") && document.getElementById("reveal-error").hidden === false`);
  const badLink = await evaluate(send, `(() => ({
    appHidden: document.getElementById("app").hidden,
    error: document.getElementById("reveal-error").textContent,
    cardHidden: document.getElementById("reveal-card").hidden,
  }))()`);
  assert.equal(badLink.appHidden, true);
  assert.equal(badLink.cardHidden, true);
  assert.match(badLink.error, /could not be read/);

  await open(pageUrl, `document.querySelectorAll(".person-name").length >= 2`);
  const limit = await evaluate(send, `(() => {
    document.getElementById("sample").click();
    function add(name) {
      document.getElementById("add-person").click();
      const input = [...document.querySelectorAll(".person-name")].at(-1);
      input.value = name;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    add("Extra One");
    add("Extra Two");
    document.getElementById("draw").click();
    const eight = {
      error: document.getElementById("error").hidden ? "" : document.getElementById("error").textContent,
      status: document.getElementById("status").textContent,
      links: document.querySelectorAll("a.private-link").length,
    };
    add("Extra Three");
    document.getElementById("draw").click();
    return {
      eight,
      nineError: document.getElementById("error").hidden ? "" : document.getElementById("error").textContent,
      nineHidden: document.getElementById("result").hidden,
      count: [...document.querySelectorAll(".person-name")].filter((input) => input.value.trim()).length,
    };
  })()`);
  assert.equal(limit.eight.error, "", limit.eight.error);
  assert.match(limit.eight.status, /Drew names for 8 people/);
  assert.equal(limit.eight.links, 8);
  assert.equal(limit.count, 9);
  assert.match(limit.nineError, /stops at 8/);
  assert.equal(limit.nineHidden, true);

  await open(pageUrl, `document.querySelectorAll(".person-name").length >= 2`);
  const impossible = await evaluate(send, `(() => {
    document.getElementById("clear").click();
    const inputs = [...document.querySelectorAll(".person-name")];
    inputs[0].value = "Ada Lovelace";
    inputs[0].dispatchEvent(new Event("input", { bubbles: true }));
    inputs[1].value = "Grace Hopper";
    inputs[1].dispatchEvent(new Event("input", { bubbles: true }));
    function pick(id, name) {
      const select = document.getElementById(id);
      const option = [...select.options].find((item) => item.textContent === name);
      if (!option) return "missing " + name;
      select.value = option.value;
      return "";
    }
    const missing = pick("exclude-a", "Ada Lovelace") || pick("exclude-b", "Grace Hopper");
    document.getElementById("add-exclusion").click();
    document.getElementById("draw").click();
    return {
      missing,
      exclusion: document.getElementById("exclusion-list").textContent,
      error: document.getElementById("error").hidden ? "" : document.getElementById("error").textContent,
    };
  })()`);
  assert.equal(impossible.missing, "");
  assert.match(impossible.exclusion, /Ada Lovelace and Grace Hopper will not draw each other/);
  assert.match(impossible.error, /nobody left to draw/);

  await open(pageUrl, `!!document.getElementById("secret-santa-generator-license")`);
  await evaluate(send, `(() => {
    const input = document.getElementById("secret-santa-generator-license");
    input.value = "not-a-real-key";
    [...document.querySelectorAll("#unlock button")].find((button) => button.textContent === "Check key").click();
  })()`);
  await waitForPage(send, `document.getElementById("secret-santa-generator-license-status").textContent.includes("doesn't look like a Gumroad license key")`);
  const license = await evaluate(send, `(() => ({
    status: document.getElementById("secret-santa-generator-license-status").textContent,
    pro: document.querySelector("#unlock .unlock").dataset.pro,
    saved: localStorage.getItem("np-unlock:secret-santa-generator"),
  }))()`);
  assert.match(license.status, /doesn't look like a Gumroad license key/);
  assert.equal(license.pro, "no");
  assert.equal(license.saved, null);
  const blockedLastYear = await evaluate(send, `(() => {
    document.getElementById("sample").click();
    const area = document.getElementById("last-year");
    area.value = "Alex Rivera -> Riley Chen";
    area.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("draw").click();
    return document.getElementById("error").hidden ? "" : document.getElementById("error").textContent;
  })()`);
  assert.match(blockedLastYear, /part of Pro/);

  const record = JSON.stringify({
    unlocked: true,
    licenseKey: "AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD",
    verifiedWithGumroad: true,
    source: "gumroad",
    productId: "y-upHnU-Mfm5gUjyN_FdQw==",
    savedAt: "2026-11-30T00:00:00.000Z",
  });
  await evaluate(send, `localStorage.setItem("np-unlock:secret-santa-generator", ${JSON.stringify(record)})`);
  await open(pageUrl, `document.querySelector("#unlock .unlock") && document.querySelector("#unlock .unlock").dataset.pro === "yes"`);
  const proDraws = await evaluate(send, `(() => {
    document.getElementById("sample").click();
    const area = document.getElementById("last-year");
    area.value = "Alex Rivera -> Riley Chen";
    area.dispatchEvent(new Event("input", { bubbles: true }));
    const draws = [];
    for (let i = 0; i < 20; i += 1) {
      document.getElementById("draw").click();
      draws.push({
        error: document.getElementById("error").hidden ? "" : document.getElementById("error").textContent,
        links: [...document.querySelectorAll("a.private-link")].map((link) => ({ giver: link.dataset.giver, href: link.href })),
      });
    }
    window.__printed = false;
    window.print = () => { window.__printed = true; };
    document.getElementById("print-cards").click();
    const outside = [...document.querySelectorAll(".fold-outside .who")].map((node) => node.textContent);
    const inside = [...document.querySelectorAll(".fold-inside .who")].map((node) => node.textContent);
    return {
      note: document.getElementById("last-year-note").textContent,
      draws,
      printed: window.__printed === true,
      outside,
      inside,
      sheets: document.querySelectorAll(".fold-sheet").length,
      csvDisabled: document.getElementById("download-csv").disabled,
      printDisabled: document.getElementById("print-cards").disabled,
    };
  })()`);
  assert.match(proDraws.note, /Alex will not draw Sam/);
  assert.equal(proDraws.printed, true);
  assert.equal(proDraws.sheets, 6);
  assert.equal(proDraws.csvDisabled, false);
  assert.equal(proDraws.printDisabled, false);
  assert.deepEqual(proDraws.outside, SAMPLE.people.map((person) => person.name));
  const lastInside = pairsFromLinks(proDraws.draws.at(-1).links).map((item) => item.receiver);
  assert.deepEqual(proDraws.inside, lastInside);
  proDraws.draws.forEach((draw) => {
    assert.equal(draw.error, "", draw.error);
    const round = pairsFromLinks(draw.links);
    assertDerangement(round);
    const alex = round.find((item) => item.giver === "Alex Rivera");
    assert.notEqual(alex.receiver, "Riley Chen");
    assert.notEqual(alex.receiver, "Jordan Lee");
  });

  await send("Emulation.setDeviceMetricsOverride", {
    width: 375,
    height: 812,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await open(pageUrl, `document.querySelectorAll(".person-name").length >= 2`);
  const mobile = await evaluate(send, `(() => {
    document.getElementById("sample").click();
    document.getElementById("draw").click();
    const root = document.documentElement;
    return {
      overflow: root.scrollWidth - root.clientWidth,
      error: document.getElementById("error").hidden ? "" : document.getElementById("error").textContent,
      links: document.querySelectorAll("a.private-link").length,
      sampleButton: document.getElementById("sample").getBoundingClientRect().width,
    };
  })()`);
  assert.equal(mobile.error, "", mobile.error);
  assert.equal(mobile.links, 6);
  assert.ok(mobile.overflow <= 1, `page is ${mobile.overflow}px wider than the viewport`);
  assert.ok(mobile.sampleButton > 40);

  if (errors.length) {
    throw new Error(`Console errors (${errors.length}):\n${errors.join("\n")}`);
  }
  console.log("secret-santa browser check passed");
  console.log(`Demo draw respected the Alex/Jordan exclusion. Reveal link showed ${firstReveal.receiver}. Free limit blocked 9 people. Invalid key stayed locked. Pro print built ${proDraws.sheets} fold-over cards. Mobile overflow ${mobile.overflow}px. Console errors: 0.`);
} finally {
  chrome.kill();
  await new Promise((resolveClose) => server.close(resolveClose));
}
