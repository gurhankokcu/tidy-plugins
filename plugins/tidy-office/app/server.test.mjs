import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("server.mjs", import.meta.url));
const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const [MAJOR, MINOR, PATCH] = VERSION.split(".").map(Number);
const HOST = "127.0.0.1";
const ROOT = mkdtempSync(join(tmpdir(), "tidy-office-"));
const HOME = join(ROOT, "home");
const BIN = join(ROOT, "bin");
const DATABASE = join(HOME, ".local", "share", "opencode", "opencode.db");
const TEAM = join(ROOT, "team");
const PLAIN = join(ROOT, "plain");
const PLUGINS = join(ROOT, "plugins");
const DIR = join(PLUGINS, "data", "tidy-office");
const PROJECTS = join(ROOT, "projects");
const GUESTS = { title: "Guests", shirt: "#8a8f98" };
const START = { time: 1, event: "SessionStart", cwd: "/work/project", agentType: "team:manager" };
const STOP = { time: 2, event: "Stop", message: "Done." };
const LIMITS = { five_hour: { used_percentage: 40, resets_at: 1 } };
const NONCE = "ab".repeat(32);
const SECRET = "test-secret";
// A stand-in for a server on a port. It answers every request with the given fields, with its own process ID unless they name one,
// and with the request's nonce signed with the given secret.
const STAND_IN = `
const { createHmac } = require("node:crypto");
const { createServer } = require("node:http");
const [port, fields, secret] = process.argv.slice(1);
createServer((request, response) => {
  const nonce = new URL(request.url, "http://127.0.0.1").searchParams.get("nonce");
  const proof = createHmac("sha256", secret).update(nonce).digest("hex");
  response.end(JSON.stringify({ pid: process.pid, proof, ...JSON.parse(fields) }));
}).listen(Number(port), "127.0.0.1", () => console.log("ready"));
`;

function writeAgent(root, name, color) {
  const fields = [`name: ${name}`, ...(color ? [`color: ${color}`] : [])];
  mkdirSync(join(root, "agents"), { recursive: true });
  writeFileSync(join(root, "agents", `${name}.md`), `---\n${fields.join("\n")}\n---\n`);
}

writeAgent(TEAM, "manager", "purple");
writeAgent(TEAM, "tester", "cyan");
writeAgent(PLAIN, "solo");
writeFileSync(
  join(TEAM, "office.json"),
  JSON.stringify({ title: "Test team", agents: { tester: { title: "QA", item: "signal" } } }),
);
mkdirSync(DIR, { recursive: true });
writeFileSync(
  join(PLUGINS, "installed_plugins.json"),
  JSON.stringify({ plugins: { "team@market": [{ installPath: TEAM }], "plain@market": [{ installPath: PLAIN }] } }),
);
writeFileSync(join(DIR, "main.jsonl"), `${JSON.stringify(START)}\n${JSON.stringify(STOP)}\n`);
// Browser openers that open nothing, put first on the path of the open command.
mkdirSync(BIN);
for (const opener of ["open", "xdg-open"]) writeFileSync(join(BIN, opener), "#!/bin/sh\n", { mode: 0o755 });

function writeLines(file, lines) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n") + "\n");
}

// Writes the journal of a session that starts one agent. A Claude Code session records its conversation file.
function writeJournal(session, transcript, agentId) {
  writeLines(join(DIR, `${session}.jsonl`), [
    { time: 1, event: "SessionStart", transcript },
    { time: 2, event: "SubagentStart", agentId, agentType: "team:tester" },
  ]);
}

function prompt(text, marks = {}) {
  return { type: "user", ...marks, message: { role: "user", content: text } };
}

function reply(...content) {
  return { type: "assistant", message: { role: "assistant", content } };
}

function toolUse(id, name, input) {
  return { type: "tool_use", id, name, input };
}

function result(id, content, is_error) {
  return { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } };
}

function call(tool, summary, input, result, error = false) {
  return { type: "tool", tool, summary, input, result, error };
}

// Writes the messages of an opencode session to its database, each as [seq, type, data].
function writeMessages(session, messages) {
  mkdirSync(dirname(DATABASE), { recursive: true });
  const database = new DatabaseSync(DATABASE);
  database.exec(
    "CREATE TABLE IF NOT EXISTS session_message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL)",
  );
  const insert = database.prepare("INSERT INTO session_message (id, session_id, type, seq, data) VALUES (?, ?, ?, ?, ?)");
  for (const [seq, type, data] of messages) insert.run(`${session}-${seq}`, session, type, seq, JSON.stringify(data));
  database.close();
}

async function freePort() {
  const probe = createServer().listen(0, HOST);
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

const PORT = await freePort();
const ORIGIN = `http://${HOST}:${PORT}`;

function request(path, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const call = httpRequest({ hostname: HOST, port: PORT, path, method, headers, agent: false }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => resolve({ status: response.statusCode, body }));
    });
    call.on("error", reject);
    call.end();
  });
}

async function json(path) {
  const { status, body } = await request(path);
  assert.equal(status, 200);
  return JSON.parse(body);
}

// Reads the first events of a stream that never ends.
async function events(session, count) {
  const response = await fetch(`${ORIGIN}/events?session=${session}`);
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of response.body) {
    text += decoder.decode(chunk, { stream: true });
    if (text.split("\n\n").length > count) break;
  }
  return text
    .split("\n\n")
    .slice(0, count)
    .map((event) => JSON.parse(event.slice("data: ".length)));
}

async function started() {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      return await request("/health");
    } catch {
      await sleep(100);
    }
  }
  throw new Error("The server did not start.");
}

function pidFile(port) {
  return join(DIR, `server-${port}.pid`);
}

// Starts the server on a port, and waits for its pid file.
async function startServer(port) {
  const child = spawn(process.execPath, [SERVER, DIR, "--serve", String(port)], { stdio: "ignore" });
  const exited = once(child, "exit");
  for (let attempt = 0; attempt < 50 && !existsSync(pidFile(port)); attempt++) await sleep(100);
  return { child, exited };
}

// Starts a stand-in on a port, in a process of its own that the open command may stop.
async function standInOn(port, fields, secret) {
  const args = ["-e", STAND_IN, String(port), JSON.stringify(fields), secret];
  const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "ignore"] });
  const exited = once(child, "exit");
  await once(child.stdout, "data");
  return { child, exited };
}

// Starts a stand-in on a free port, signing with the given secret.
// When listed, the pid file of the port names the process ID that the stand-in answers with, and the test secret.
async function standIn(fields, { listed = true, secret = SECRET } = {}) {
  const port = await freePort();
  const { child, exited } = await standInOn(port, fields, secret);
  if (listed) writeFileSync(pidFile(port), `${fields.pid ?? child.pid} ${SECRET}`);
  return { child, port, exited };
}

function launch(port) {
  const env = { ...process.env, PATH: `${BIN}${delimiter}${process.env.PATH}` };
  return spawnSync(process.execPath, [SERVER, DIR, "main", String(port), "/tidy-office:open"], { encoding: "utf8", env });
}

// The answer of the server on a port, without its proof.
async function health(port) {
  const { proof, ...answer } = await (await fetch(`http://${HOST}:${port}/health?nonce=${NONCE}`)).json();
  return answer;
}

describe("server", () => {
  let server;

  before(async () => {
    const env = { ...process.env, HOME, USERPROFILE: HOME };
    server = spawn(process.execPath, [SERVER, DIR, "--serve", String(PORT)], { env, stdio: "ignore" });
    await started();
  });

  after(() => {
    server.kill();
    rmSync(ROOT, { recursive: true });
  });

  test("names its data folder, version and process ID, and signs the nonce with the secret of its pid file", async () => {
    const { status, body } = await request(`/health?nonce=${NONCE}`);
    const [, secret] = readFileSync(pidFile(PORT), "utf8").split(" ");
    const proof = createHmac("sha256", secret).update(NONCE).digest("hex");
    assert.equal(status, 200);
    assert.deepEqual(JSON.parse(body), { dir: DIR, version: VERSION, pid: server.pid, proof });
  });

  test("keeps its process ID and a secret in an owner-only pid file while it runs", async () => {
    const port = await freePort();
    const file = pidFile(port);
    const { child, exited } = await startServer(port);
    const [listed, secret] = readFileSync(file, "utf8").split(" ");
    assert.equal(listed, String(child.pid));
    assert.match(secret, /^[0-9a-f]{64}$/);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    child.kill();
    await exited;
    assert.equal(existsSync(file), false);
  });

  test("serves the page", async () => {
    const { status, body } = await request("/");
    assert.equal(status, 200);
    assert.ok(body.startsWith("<!doctype html>"));
  });

  test("refuses another host", async () => {
    const { status } = await request("/health", { headers: { Host: "evil.example" } });
    assert.equal(status, 403);
  });

  test("refuses another method", async () => {
    const { status } = await request("/health", { method: "POST" });
    assert.equal(status, 405);
  });

  test("refuses a session ID that is not a plain word", async () => {
    assert.equal((await request("/events?session=a.b")).status, 400);
    assert.equal((await request("/status.json?session=../main")).status, 400);
    assert.equal((await request("/conversation.json?session=../main")).status, 400);
  });

  test("refuses an agent ID that is not a plain word", async () => {
    for (const agent of ["", "a.b", "../a1", "a1/b"]) {
      const { status } = await request(`/conversation.json?session=main&agent=${encodeURIComponent(agent)}`);
      assert.equal(status, 400, agent);
    }
  });

  test("refuses a nonce that is not 64 lowercase hex characters", async () => {
    for (const nonce of ["", "a".repeat(63), "a".repeat(65), "g".repeat(64), "A".repeat(64)]) {
      assert.equal((await request(`/health?nonce=${nonce}`)).status, 400, nonce);
    }
  });

  test("refuses a path it does not know", async () => {
    assert.equal((await request("/installed_plugins.json")).status, 404);
  });

  test("lists each session with its folder", async () => {
    const sessions = await json("/sessions.json");
    assert.deepEqual(
      sessions.map(({ updated, ...session }) => session),
      [{ id: "main", cwd: "/work/project", ended: false }],
    );
  });

  test("streams the events of a session", async () => {
    assert.deepEqual(await events("main", 2), [START, STOP]);
  });

  test("builds an office from the agent files of each team", async () => {
    const offices = await json("/offices.json");
    assert.deepEqual(offices, {
      team: {
        title: "Test team",
        guests: GUESTS,
        agents: {
          tester: { title: "QA", item: "signal", shirt: "#3cc4c9" },
          manager: { title: "Manager", shirt: "#9b6bdf" },
        },
      },
      plain: { title: "plain", guests: GUESTS, agents: { solo: { title: "Solo", shirt: "#e8e2d6" } } },
    });
    assert.deepEqual(Object.keys(offices.team.agents), ["tester", "manager"]);
  });

  test("builds an office from each team of opencode", async () => {
    const crew = { tester: { color: "blue" }, builder: { color: "#a1b2c3" }, "bad key": { color: "red" } };
    writeFileSync(join(DIR, "teams.json"), JSON.stringify({ crew }));
    const offices = await json("/offices.json");
    assert.deepEqual(offices.crew, {
      title: "crew",
      guests: GUESTS,
      agents: {
        builder: { title: "Builder", shirt: "#a1b2c3" },
        tester: { title: "Tester", shirt: "#4f8fe8" },
      },
    });
    assert.deepEqual(Object.keys(offices.crew.agents), ["builder", "tester"]);
  });

  test("serves the limits only when there is data", async () => {
    assert.equal((await request("/limits.json")).status, 404);
    writeFileSync(join(DIR, "limits.json"), JSON.stringify(LIMITS));
    assert.deepEqual(await json("/limits.json"), LIMITS);
  });

  test("reads the conversation of the main agent from its recorded file", async () => {
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), [
      prompt("Run the tests", { origin: { kind: "human" } }),
      reply({ type: "text", text: "Running them." }, toolUse("t1", "Bash", { command: "npm test", description: "Run the tests" })),
      result("t1", [
        { type: "text", text: "line one" },
        { type: "text", text: "line two" },
      ]),
      reply({ type: "text", text: "Both pass." }),
    ]);
    assert.deepEqual(await json("/conversation.json?session=talk"), [
      { type: "you", text: "Run the tests" },
      { type: "agent", text: "Running them." },
      call("Bash", "Run the tests", "command: npm test\ndescription: Run the tests", "line one\nline two"),
      { type: "agent", text: "Both pass." },
    ]);
  });

  test("names who each line of a Claude Code conversation comes from", async () => {
    const skill = "Base directory for this skill: /plugins/office/skills/open\n\n# Open";
    const cases = [
      [prompt("Plan a login page"), { type: "you", text: "Plan a login page" }],
      [
        prompt("<command-message>open</command-message>\n<command-name>/tidy-office:open</command-name>\n<command-args>7600</command-args>"),
        { type: "command", text: "/tidy-office:open 7600" },
      ],
      [
        prompt("<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>"),
        { type: "command", text: "/clear" },
      ],
      [prompt([{ type: "text", text: skill }], { isMeta: true }), { type: "note", kind: "skill text", text: skill }],
      [prompt("<bash-input>git status</bash-input>"), { type: "command", text: "! git status" }],
      [
        prompt("<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>"),
        { type: "note", kind: "command output", text: "<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>" },
      ],
      [
        prompt("<local-command-stdout>Set model</local-command-stdout>"),
        { type: "note", kind: "command output", text: "<local-command-stdout>Set model</local-command-stdout>" },
      ],
      [
        prompt("<system-reminder>Be brief</system-reminder>", { isMeta: true }),
        { type: "note", kind: "reminder", text: "<system-reminder>Be brief</system-reminder>" },
      ],
      [
        prompt("<local-command-caveat>Do not answer</local-command-caveat>", { isMeta: true }),
        { type: "note", kind: "reminder", text: "<local-command-caveat>Do not answer</local-command-caveat>" },
      ],
      [
        prompt("<task-notification><status>completed</status></task-notification>", { origin: { kind: "task-notification" } }),
        { type: "note", kind: "task notification", text: "<task-notification><status>completed</status></task-notification>" },
      ],
      [
        prompt("This session is continued", { isCompactSummary: true }),
        { type: "note", kind: "summary of earlier messages", text: "This session is continued" },
      ],
      [prompt("Fix point 1", { isMeta: true, origin: { kind: "coordinator" } }), { type: "you", text: "Fix point 1" }],
      [
        prompt("<command-message>team:style</command-message>\n<command-name>team:style</command-name>", { isMeta: true }),
        { type: "note", kind: "skill text", text: "<command-message>team:style</command-message>\n<command-name>team:style</command-name>" },
      ],
      [prompt("[Image: source: /tmp/a.png]", { isMeta: true }), { type: "note", kind: "injected text", text: "[Image: source: /tmp/a.png]" }],
    ];
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), cases.map(([line]) => line));
    assert.deepEqual(await json("/conversation.json?session=talk"), cases.map(([, block]) => block));
  });

  test("shows each paste in a Claude Code prompt as its plain text, in place", async () => {
    const cases = [
      [
        prompt('Fix this:\n<pasted_content id="1">TypeError: x is undefined</pasted_content id="1">\nThanks'),
        "Fix this:\nTypeError: x is undefined\nThanks",
      ],
      [
        prompt('<pasted_content id="1">first</pasted_content id="1"> and <pasted_content id="2">second</pasted_content id="2">'),
        "first and second",
      ],
      [prompt('<pasted_content id="1">a</pasted_content id="2">b</pasted_content id="1">'), 'a</pasted_content id="2">b'],
      [prompt('Look <pasted_content id="1">open'), 'Look <pasted_content id="1">open'],
      [prompt('<pasted_content id="1">text</pasted_content id="2">'), '<pasted_content id="1">text</pasted_content id="2">'],
      [prompt("<div>Hello</div>"), "<div>Hello</div>"],
      [prompt(`<pasted_content id="1">${"p".repeat(2000)}</pasted_content id="1">`), "p".repeat(2000)],
      [prompt('Fix <pasted_content id="1">this</pasted_content id="1">', { isMeta: true, origin: { kind: "coordinator" } }), "Fix this"],
    ];
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), cases.map(([line]) => line));
    assert.deepEqual(await json("/conversation.json?session=talk"), cases.map(([, text]) => ({ type: "you", text })));
  });

  test("leaves a large prompt of start tags with no end tags as it is, in time that grows with its length", { timeout: 5000 }, async () => {
    const text = Array.from({ length: 100_000 }, (_, n) => `<pasted_content id="a${n}">`).join("");
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), [prompt(text)]);
    assert.deepEqual(await json("/conversation.json?session=talk"), [
      { type: "you", text: `${text.slice(0, 2000)}\n[cut at 2000 characters]` },
    ]);
  });

  test("pairs each tool result with its call by ID, flags a failed one, and keeps a result with no call", async () => {
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), [
      reply(
        toolUse("t1", "Read", { file_path: "/work/app.js" }),
        toolUse("t2", "Bash", { command: "npm test" }),
        toolUse("t3", "Grep", { pattern: "TODO" }),
      ),
      result("t2", "1 failed", true),
      result("t1", "const app = 1;"),
      result("t9", "A lost result"),
    ]);
    assert.deepEqual(await json("/conversation.json?session=talk"), [
      call("Read", "Read app.js", "file_path: /work/app.js", "const app = 1;"),
      call("Bash", "Bash", "command: npm test", "1 failed", true),
      call("Grep", 'Grep "TODO"', "pattern: TODO", null),
      call("", "", "", "A lost result"),
    ]);
  });

  test("writes a tool's input as one line per key, with each text as it is", async () => {
    const input = { command: "npm test\nnpm run lint", timeout: 60000, flags: ["--watch"], options: { bail: true } };
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), [reply(toolUse("t1", "Bash", input))]);
    const [block] = await json("/conversation.json?session=talk");
    assert.equal(block.input, 'command: npm test\nnpm run lint\ntimeout: 60000\nflags: ["--watch"]\noptions: {"bail":true}');
  });

  test("reads the conversation of an agent from the subagents folder beside the session's file", async () => {
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk", "subagents", "agent-a1.jsonl"), [
      prompt("Check the login page"),
      reply({ type: "text", text: "All checks pass." }),
    ]);
    assert.deepEqual(await json("/conversation.json?session=talk&agent=a1"), [
      { type: "you", text: "Check the login page" },
      { type: "agent", text: "All checks pass." },
    ]);
  });

  test("keeps only the lines of the conversation", async () => {
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), [
      { type: "summary", summary: "A summary" },
      { type: "system", content: "A system note" },
      { type: "attachment", attachment: { type: "file" } },
      { type: "api-request-blob", message: { role: "user", content: [{ type: "text", text: "A request" }] } },
      "not json",
      prompt("Hello"),
    ]);
    assert.deepEqual(await json("/conversation.json?session=talk"), [{ type: "you", text: "Hello" }]);
  });

  test("leaves thinking out", async () => {
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), [
      reply(
        { type: "thinking", thinking: "A plan", signature: "test-signature" },
        { type: "redacted_thinking", data: "test-data" },
        { type: "text", text: "Done." },
      ),
    ]);
    assert.deepEqual(await json("/conversation.json?session=talk"), [{ type: "agent", text: "Done." }]);
  });

  test("cuts each block at 2,000 characters with a cut mark and keeps its line breaks", async () => {
    const lines = "line\n".repeat(400);
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), [
      prompt("p".repeat(2000)),
      reply({ type: "text", text: `${lines}x` }, toolUse("t1", "Write", { content: "c".repeat(3000) })),
      result("t1", "r".repeat(5000)),
    ]);
    assert.deepEqual(await json("/conversation.json?session=talk"), [
      { type: "you", text: "p".repeat(2000) },
      { type: "agent", text: `${lines}\n[cut at 2000 characters]` },
      call(
        "Write",
        "Write ",
        `content: ${"c".repeat(1991)}\n[cut at 2000 characters]`,
        `${"r".repeat(2000)}\n[cut at 2000 characters]`,
      ),
    ]);
  });

  test("answers 500 to a line it cannot read, and keeps running", async () => {
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), [reply(toolUse("t1", "Read", { file_path: 5 }))]);
    assert.equal((await request("/conversation.json?session=talk")).status, 500);
    assert.equal((await request(`/health?nonce=${NONCE}`)).status, 200);
  });

  test("refuses an agent that the session did not start", async () => {
    writeJournal("talk", join(PROJECTS, "talk.jsonl"), "a1");
    writeJournal("other", join(PROJECTS, "other.jsonl"), "b1");
    writeLines(join(PROJECTS, "talk", "subagents", "agent-b1.jsonl"), [prompt("Hello")]);
    assert.equal((await request("/conversation.json?session=talk&agent=b1")).status, 404);
  });

  test("refuses a recorded file that is not named after the session", async () => {
    writeJournal("moved", join(PROJECTS, "talk.jsonl"), "a1");
    writeLines(join(PROJECTS, "talk.jsonl"), [prompt("Hello")]);
    assert.equal((await request("/conversation.json?session=moved")).status, 404);
  });

  test("reads the conversation of an opencode main agent from the database, in order and without reasoning", async () => {
    const read = { status: "completed", input: { path: "/work/app.js" }, content: [{ type: "text", text: "r".repeat(2500) }] };
    const shell = { status: "error", input: { command: "npm test" }, content: [{ type: "text", text: "1 failed" }] };
    const grep = { status: "running", input: { pattern: "TODO" } };
    writeJournal("ses_root", undefined, "ses_child");
    writeMessages("ses_root", [
      [4, "idle", { outcome: "succeeded" }],
      [
        3,
        "assistant",
        {
          content: [
            { type: "reasoning", text: "A plan" },
            { type: "text", text: "Reading it." },
            { type: "tool", name: "read", state: read },
            { type: "tool", name: "shell", state: shell },
            { type: "tool", name: "grep", state: grep },
          ],
        },
      ],
      [2, "synthetic", { text: "<system-reminder>The user opened app.js</system-reminder>" }],
      [1, "user", { text: "Plan a login page" }],
    ]);
    writeMessages("ses_other", [[1, "user", { text: "Another session" }]]);
    assert.deepEqual(await json("/conversation.json?session=ses_root"), [
      { type: "you", text: "Plan a login page" },
      { type: "note", kind: "reminder", text: "<system-reminder>The user opened app.js</system-reminder>" },
      { type: "agent", text: "Reading it." },
      call("read", "read app.js", "path: /work/app.js", `${"r".repeat(2000)}\n[cut at 2000 characters]`),
      call("shell", "shell", "command: npm test", "1 failed", true),
      call("grep", 'grep "TODO"', "pattern: TODO", null),
    ]);
  });

  test("reads the conversation of an opencode agent from its child session", async () => {
    writeJournal("ses_parent", undefined, "ses_helper");
    writeMessages("ses_helper", [
      [1, "user", { text: "Check the login page" }],
      [2, "assistant", { content: [{ type: "text", text: "All checks pass." }] }],
    ]);
    assert.deepEqual(await json("/conversation.json?session=ses_parent&agent=ses_helper"), [
      { type: "you", text: "Check the login page" },
      { type: "agent", text: "All checks pass." },
    ]);
  });

  test("refuses an opencode agent that the session did not start", async () => {
    writeJournal("ses_first", undefined, "ses_one");
    writeJournal("ses_second", undefined, "ses_two");
    writeMessages("ses_two", [[1, "user", { text: "Hello" }]]);
    assert.equal((await request("/conversation.json?session=ses_first&agent=ses_two")).status, 404);
  });

  test("does not reuse a server of another data folder, and names another port in the tool's command", () => {
    const other = join(ROOT, "other");
    const next = PORT < 65535 ? PORT + 1 : 65534;
    for (const command of ["/tidy-office:open", "/tidy-office/open"]) {
      const args = [SERVER, other, "main", String(PORT), command];
      const { status, stderr } = spawnSync(process.execPath, args, { encoding: "utf8" });
      assert.equal(status, 1);
      assert.equal(
        stderr,
        `Tidy Agent Office could not start on port ${PORT}. Pass another port, like \`${command} ${next}\`.\n`,
      );
    }
  });

  test("stops a server of an older version and starts this one", async () => {
    for (const version of ["0.0.0", `${MAJOR - 1}.${MINOR + 10}.${PATCH + 10}`]) {
      const { child, port, exited } = await standIn({ dir: DIR, version });
      const { status, stdout } = launch(port);
      const answer = await health(port);
      process.kill(answer.pid);
      assert.equal(status, 0, version);
      assert.equal(stdout, `http://${HOST}:${port}/?session=main\n`, version);
      assert.deepEqual(answer, { dir: DIR, version: VERSION, pid: answer.pid }, version);
      assert.notEqual(answer.pid, child.pid, version);
      assert.deepEqual(await exited, [null, "SIGTERM"], version);
    }
  });

  test("reuses a server of the same or a newer version", async () => {
    for (const version of [VERSION, `${MAJOR}.${MINOR}.${PATCH + 1}`, `${MAJOR}.${MINOR + 10}.0`, `${MAJOR + 1}.0.0`]) {
      const { child, port } = await standIn({ dir: DIR, version });
      const { status, stdout } = launch(port);
      const answer = await health(port);
      child.kill();
      assert.equal(status, 0, version);
      assert.equal(stdout, `http://${HOST}:${port}/?session=main\n`, version);
      assert.deepEqual(answer, { dir: DIR, version, pid: child.pid }, version);
    }
  });

  test("stops nothing and reuses nothing when the answer is not this office's", async () => {
    const older = { dir: DIR, version: "0.0.0" };
    const cases = [
      [{ ...older, dir: join(ROOT, "other") }, {}],
      ...[0, -1, "1", 1.5].map((pid) => [{ ...older, pid }, {}]),
      [{ dir: DIR }, {}],
      [{ dir: DIR, version: 1 }, {}],
      [{ dir: DIR, version: ["0.0.0"] }, {}],
      [{ dir: DIR, version: "1.3" }, {}],
      [older, { listed: false }],
      [{ dir: DIR, version: VERSION }, { listed: false }],
      [older, { secret: "other-secret" }],
      [{ dir: DIR, version: VERSION }, { secret: "other-secret" }],
    ];
    for (const [fields, options] of cases) {
      const { child, port } = await standIn(fields, options);
      const next = port < 65535 ? port + 1 : 65534;
      const { status, stderr } = launch(port);
      const answer = await health(port);
      child.kill();
      const label = JSON.stringify([fields, options]);
      assert.equal(status, 1, label);
      assert.equal(
        stderr,
        `Tidy Agent Office could not start on port ${port}. Pass another port, like \`/tidy-office:open ${next}\`.\n`,
        label,
      );
      assert.deepEqual(answer, { pid: child.pid, ...fields }, label);
    }
  });

  test("trusts no server on the port of a server that died without removing its pid file", async () => {
    const port = await freePort();
    const next = port < 65535 ? port + 1 : 65534;
    const dead = await startServer(port);
    dead.child.kill("SIGKILL");
    await dead.exited;
    assert.ok(existsSync(pidFile(port)));
    for (const version of ["0.0.0", VERSION]) {
      const fields = { dir: DIR, version, pid: dead.child.pid };
      const { child, exited } = await standInOn(port, fields, SECRET);
      const { status, stderr } = launch(port);
      const answer = await health(port);
      child.kill();
      await exited;
      assert.equal(status, 1, version);
      assert.equal(
        stderr,
        `Tidy Agent Office could not start on port ${port}. Pass another port, like \`/tidy-office:open ${next}\`.\n`,
        version,
      );
      assert.deepEqual(answer, fields, version);
    }
  });

  test("refuses a port that is not a whole number from 1024 to 65535", () => {
    for (const port of ["1023", "65536", "0", "-8000", "7600x", "7.5", "1e4"]) {
      const args = [SERVER, DIR, "main", port, "/tidy-office:open"];
      const { status, stderr } = spawnSync(process.execPath, args, { encoding: "utf8" });
      assert.equal(status, 1, port);
      assert.equal(stderr, "The port must be a whole number from 1024 to 65535.\n", port);
    }
  });

  test("refuses an open command it does not know", () => {
    const { status, stderr } = spawnSync(process.execPath, [SERVER, DIR, "main", "", "/other"], { encoding: "utf8" });
    assert.equal(status, 1);
    assert.equal(stderr, 'Usage: node server.mjs <data-dir> <session-id> <port, or "" for 7542> <open-command>\n');
  });
});
