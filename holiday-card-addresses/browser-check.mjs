// Headless check for the holiday card tracker. Not part of `npm test`
// because it needs Chrome. Run: node holiday-card-addresses/browser-check.mjs
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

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

const errors = [];
const debugPort = await freePort();
const { server } = await startSite();
const profile = await mkdtemp(join(tmpdir(), "holiday-tracker-chrome-"));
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
  const pageUrl = `http://127.0.0.1:${sitePort}/holiday-card-addresses/`;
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
  await send("Log.enable");

  async function open(url, readyExpression) {
    await send("Page.navigate", { url });
    await send("Runtime.enable");
    await send("Page.enable");
    return waitForPage(send, readyExpression);
  }

  await send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await open(pageUrl, `document.querySelector("#unlock h2") && document.getElementById("sample")`);

  const marked = await evaluate(send, `(() => {
    document.getElementById("sample").click();
    const sent = document.querySelector('[aria-label="Card sent to John Smith"]');
    const received = document.querySelector('[aria-label="Card received from Wei Chen"]');
    if (!sent || !received) return {
      missing: true,
      sent: !!sent,
      received: !!received,
      status: document.getElementById("status").textContent,
      error: document.getElementById("error").textContent,
      hidden: document.getElementById("result").hidden,
      review: document.getElementById("review-mount").textContent.slice(0, 400),
    };
    sent.checked = true;
    sent.dispatchEvent(new Event("change", { bubbles: true }));
    const receivedNow = document.querySelector('[aria-label="Card received from Wei Chen"]');
    receivedNow.checked = true;
    receivedNow.dispatchEvent(new Event("change", { bubbles: true }));
    const note = document.querySelector('[aria-label="Note for Wei Chen"]');
    note.value = "tea set";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    const store = JSON.parse(localStorage.getItem("np-holiday-card-tracker") || "{}");
    const keys = Object.keys(store);
    return {
      missing: false,
      sent: document.getElementById("tracker-sent-count").textContent,
      received: document.getElementById("tracker-received-count").textContent,
      sendBack: document.getElementById("tracker-send-back-count").textContent,
      list: document.getElementById("send-back-list").textContent,
      johnSent: document.querySelector('[aria-label="Card sent to John Smith"]').checked,
      weiReceived: document.querySelector('[aria-label="Card received from Wei Chen"]').checked,
      weiSent: document.querySelector('[aria-label="Card sent to Wei Chen"]').checked,
      note: document.querySelector('[aria-label="Note for Wei Chen"]').value,
      csvDisabled: document.getElementById("export-flagged-csv").disabled,
      mailDisabled: document.getElementById("export-mail-merge").disabled,
      checklistDisabled: document.getElementById("print-checklist").disabled,
      rows: document.querySelectorAll("#review-mount tbody tr").length,
      checks: document.querySelectorAll('[data-tracker="sent"]').length,
      keyHit: keys.some((key) => key.includes("john smith") && key.includes("123 main st") && key.includes("02134")),
      weiKey: keys.some((key) => key.includes("wei chen") && key.includes("china")),
    };
  })()`);
  assert.equal(marked.missing, false, JSON.stringify({ marked, errors }));
  assert.equal(marked.sent, "1");
  assert.equal(marked.received, "1");
  assert.equal(marked.sendBack, "1");
  assert.match(marked.list, /Wei Chen/);
  assert.equal(marked.list.includes("John Smith"), false);
  assert.equal(marked.johnSent, true);
  assert.equal(marked.weiReceived, true);
  assert.equal(marked.weiSent, false);
  assert.equal(marked.note, "tea set");
  assert.equal(marked.csvDisabled, true);
  assert.equal(marked.mailDisabled, true);
  assert.equal(marked.checklistDisabled, false);
  assert.equal(marked.rows, 11);
  assert.equal(marked.checks, 11);
  assert.equal(marked.keyHit, true);
  assert.equal(marked.weiKey, true);

  const checklist = await evaluate(send, `(() => {
    window.__printed = 0;
    window.print = () => { window.__printed += 1; };
    document.getElementById("print-checklist").click();
    const root = document.getElementById("print-root");
    const text = root.textContent;
    return {
      printed: window.__printed,
      className: document.body.className,
      text,
      weiBeforeJohn: text.indexOf("Wei Chen") !== -1 && text.indexOf("Wei Chen") < text.indexOf("John Smith"),
    };
  })()`);
  assert.equal(checklist.printed, 1);
  assert.match(checklist.className, /checklist-print/);
  assert.match(checklist.text, /1 sent \/ 1 received \/ 1 received, not sent/);
  assert.match(checklist.text, /tea set/);
  assert.equal(checklist.weiBeforeJohn, true);
  assert.match(checklist.text, /Send back/);

  await open(pageUrl, `document.querySelector("#unlock h2")`);
  const reloaded = await evaluate(send, `(() => {
    document.getElementById("sample").click();
    return {
      sent: document.getElementById("tracker-sent-count").textContent,
      received: document.getElementById("tracker-received-count").textContent,
      sendBack: document.getElementById("tracker-send-back-count").textContent,
      johnSent: document.querySelector('[aria-label="Card sent to John Smith"]').checked,
      weiReceived: document.querySelector('[aria-label="Card received from Wei Chen"]').checked,
      note: document.querySelector('[aria-label="Note for Wei Chen"]').value,
      csvDisabled: document.getElementById("export-flagged-csv").disabled,
    };
  })()`);
  assert.equal(reloaded.sent, "1");
  assert.equal(reloaded.received, "1");
  assert.equal(reloaded.sendBack, "1");
  assert.equal(reloaded.johnSent, true);
  assert.equal(reloaded.weiReceived, true);
  assert.equal(reloaded.note, "tea set");
  assert.equal(reloaded.csvDisabled, true);

  const merged = await evaluate(send, `(() => {
    const button = [...document.querySelectorAll("button")].find((el) => el.textContent.includes("John & Jane Smith"));
    if (!button) return { missing: true };
    button.click();
    const box = document.querySelector('[aria-label="Card sent to John & Jane Smith"]');
    return {
      missing: false,
      label: box ? box.getAttribute("aria-label") : "",
      sent: box ? box.checked : false,
      received: box ? document.querySelector('[aria-label="Card received from John & Jane Smith"]').checked : false,
      rows: document.querySelectorAll("#review-mount tbody tr").length,
      sentCount: document.getElementById("tracker-sent-count").textContent,
      sendBack: document.getElementById("tracker-send-back-count").textContent,
    };
  })()`);
  assert.equal(merged.missing, false, JSON.stringify(merged));
  assert.equal(merged.sent, true);
  assert.equal(merged.received, false);
  assert.equal(merged.rows, 10);
  assert.equal(merged.sentCount, "1");
  assert.equal(merged.sendBack, "1");

  const limited = await evaluate(send, `(() => {
    document.getElementById("clear").click();
    const lines = ["Name,Street,City,State,ZIP"];
    for (let i = 1; i <= 30; i += 1) lines.push("Person " + i + "," + i + " Oak St,Boston,MA,02134");
    document.getElementById("paste").value = lines.join("\\n");
    document.getElementById("input-format").value = "csv";
    document.getElementById("clean").click();
    return {
      rows: document.querySelectorAll("#review-mount tbody tr").length,
      checks: document.querySelectorAll('[data-tracker="sent"]').length,
      text: document.getElementById("review-mount").textContent,
      person26: !!document.querySelector('[aria-label="Card sent to Person 26"]'),
      person25: !!document.querySelector('[aria-label="Card sent to Person 25"]'),
    };
  })()`);
  assert.equal(limited.rows, 25);
  assert.equal(limited.checks, 25);
  assert.equal(limited.person26, false);
  assert.equal(limited.person25, true);
  assert.match(limited.text, /Free includes the first 25 addresses/);
  assert.match(limited.text, /5 more stay/);

  await evaluate(send, `(() => {
    localStorage.setItem("np-unlock:holiday-card-addresses", JSON.stringify({
      unlocked: true,
      licenseKey: "AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD",
      verifiedWithGumroad: true,
      source: "gumroad",
      productId: "Ss5btifrQmWB9vONScShFA==",
      savedAt: "2026-12-07T00:00:00.000Z",
    }));
    return true;
  })()`);
  await open(pageUrl, `document.querySelector("#unlock h2") && document.getElementById("sample")`);
  const exported = await evaluate(send, `(async () => {
    document.getElementById("sample").click();
    const csvButton = document.getElementById("export-flagged-csv");
    const mailButton = document.getElementById("export-mail-merge");
    if (csvButton.disabled || mailButton.disabled) {
      return { disabled: true, csv: csvButton.disabled, mail: mailButton.disabled };
    }
    const files = [];
    const orig = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      files.push(blob);
      return orig(blob);
    };
    csvButton.click();
    mailButton.click();
    const csv = await files[0].text();
    const mail = await files[1].text();
    const john = csv.split(/\\r?\\n/).find((line) => line.startsWith("John Smith,"));
    const wei = csv.split(/\\r?\\n/).find((line) => line.startsWith("Wei Chen,"));
    return {
      disabled: false,
      stillSent: document.querySelector('[aria-label="Card sent to John Smith"]').checked,
      stillNote: document.querySelector('[aria-label="Note for Wei Chen"]').value,
      header: csv.split(/\\r?\\n/)[0],
      mailHeader: mail.split(/\\r?\\n/)[0],
      john,
      wei,
      mailHasWei: mail.includes("tea set"),
    };
  })()`);
  assert.equal(exported.disabled, false, JSON.stringify(exported));
  assert.equal(exported.stillSent, true);
  assert.equal(exported.stillNote, "tea set");
  assert.match(exported.header, /Sent,Received,Note/);
  assert.match(exported.mailHeader, /Sent,Received,Note/);
  assert.match(exported.john, /,yes,no,/);
  assert.match(exported.wei, /no,yes,tea set/);
  assert.equal(exported.mailHasWei, true);

  const cleared = await evaluate(send, `(() => {
    window.__confirmMessage = "";
    window.confirm = (message) => {
      window.__confirmMessage = message;
      return window.__confirmAccept === true;
    };
    window.__confirmAccept = false;
    document.getElementById("clear-tracker").click();
    const afterCancel = document.querySelector('[aria-label="Card sent to John Smith"]').checked;
    window.__confirmAccept = true;
    document.getElementById("clear-tracker").click();
    return {
      message: window.__confirmMessage,
      afterCancel,
      afterAccept: document.querySelector('[aria-label="Card sent to John Smith"]').checked,
      note: document.querySelector('[aria-label="Note for Wei Chen"]').value,
      sent: document.getElementById("tracker-sent-count").textContent,
      store: localStorage.getItem("np-holiday-card-tracker"),
    };
  })()`);
  assert.match(cleared.message, /Clear every saved card sent/);
  assert.equal(cleared.afterCancel, true);
  assert.equal(cleared.afterAccept, false);
  assert.equal(cleared.note, "");
  assert.equal(cleared.sent, "0");
  assert.equal(cleared.store, "{}");

  const unlockedLimit = await evaluate(send, `(() => {
    const lines = ["Name,Street,City,State,ZIP"];
    for (let i = 1; i <= 30; i += 1) lines.push("Person " + i + "," + i + " Oak St,Boston,MA,02134");
    document.getElementById("paste").value = lines.join("\\n");
    document.getElementById("input-format").value = "csv";
    document.getElementById("clean").click();
    return {
      rows: document.querySelectorAll("#review-mount tbody tr").length,
      checks: document.querySelectorAll('[data-tracker="sent"]').length,
      person30: !!document.querySelector('[aria-label="Card sent to Person 30"]'),
    };
  })()`);
  assert.equal(unlockedLimit.rows, 30);
  assert.equal(unlockedLimit.checks, 30);
  assert.equal(unlockedLimit.person30, true);

  await send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  const mobile = await evaluate(send, `(() => {
    const summary = document.getElementById("tracker-summary").getBoundingClientRect();
    const button = document.getElementById("print-checklist").getBoundingClientRect();
    const doc = document.documentElement;
    return {
      summaryWidth: summary.width,
      buttonWidth: button.width,
      buttonLeft: button.left,
      overflow: doc.scrollWidth - doc.clientWidth,
      clientWidth: doc.clientWidth,
    };
  })()`);
  assert.equal(mobile.summaryWidth > 0, true, JSON.stringify(mobile));
  assert.equal(mobile.buttonWidth > 0, true, JSON.stringify(mobile));
  assert.equal(mobile.buttonLeft >= 0, true, JSON.stringify(mobile));
  assert.equal(mobile.buttonLeft + mobile.buttonWidth <= mobile.clientWidth + 1, true, JSON.stringify(mobile));
  assert.equal(mobile.overflow <= 1, true, JSON.stringify(mobile));

  const guide = await fetch(`http://127.0.0.1:${sitePort}/guides/avery-5160-christmas-card-labels-google-contacts/`).then((response) => response.text());
  assert.match(guide, /free <a href="\.\.\/\.\.\/holiday-card-addresses\/">holiday card tracker<\/a>/);

  assert.deepEqual(errors, []);
  console.log("holiday card tracker browser check passed");
  console.log(JSON.stringify({
    sent: marked.sent,
    received: marked.received,
    sendBack: marked.sendBack,
    persisted: reloaded.note,
    freeRows: limited.rows,
    header: exported.header,
    john: exported.john,
    wei: exported.wei,
    cleared: cleared.store,
    proRows: unlockedLimit.rows,
    mobileOverflow: mobile.overflow,
  }));
} finally {
  chrome.kill();
  await new Promise((resolveClose) => server.close(resolveClose));
}
