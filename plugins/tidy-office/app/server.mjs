import { execFile, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { closeSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { conversation } from "./conversation.mjs";
import { agentFiles, cut, entries, load, parse, plugins, SETTING_MAX, WORD } from "./files.mjs";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 7542;
const PORT_MIN = 1024;
const PORT_MAX = 65535;
const WHOLE_NUMBER = /^\d+$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const COMMANDS = new Set(["/tidy-office:open", "/tidy-office/open"]);
const [DIR, TARGET, PORT_TEXT, COMMAND] = process.argv.slice(2);
const PORT = port(PORT_TEXT);
const ORIGIN = `http://${HOST}:${PORT}`;
const HOSTS = new Set([`${HOST}:${PORT}`, `localhost:${PORT}`]);
// The process ID and a secret of the server on the port, in an owner-only file of the data folder.
// A server that signs a nonce with the secret runs with the user's own access to the file.
const PID_FILE = `server-${PORT}.pid`;
const NONCE = /^[0-9a-f]{64}$/;
const SESSION = /^[A-Za-z0-9_-]+$/;
const KEY = new RegExp(`^${WORD}$`);
const SHIRT = /^#[0-9a-fA-F]{6}$/;
const SHIRTS = new Map([
  ["red", "#e0524f"],
  ["blue", "#4f8fe8"],
  ["green", "#4cb86a"],
  ["yellow", "#e3c23f"],
  ["purple", "#9b6bdf"],
  ["orange", "#e8893c"],
  ["pink", "#e87fb4"],
  ["cyan", "#3cc4c9"],
]);
const AGENT = { shirt: "#e8e2d6" };
const GUESTS = { title: "Guests", shirt: "#8a8f98" };
const OPENERS = { darwin: ["open"], win32: ["cmd", "/c", "start", ""] };
const IDLE_MS = 30_000;
const POLL_MS = 300;
const SELF = fileURLToPath(import.meta.url);
const VERSION = JSON.parse(readFileSync(join(SELF, "..", "..", "package.json"), "utf8")).version;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function port(text) {
  if (!text) return DEFAULT_PORT;
  const value = Number(text);
  if (!WHOLE_NUMBER.test(text) || value < PORT_MIN || value > PORT_MAX) {
    fail(`The port must be a whole number from ${PORT_MIN} to ${PORT_MAX}.`);
  }
  return value;
}

function sign(secret, nonce) {
  return createHmac("sha256", secret).update(nonce).digest("hex");
}

// The version and process ID of the server on the port, when it is this office: it serves the same data folder,
// names the process ID in the pid file, and signs a fresh nonce with the secret in that file.
async function health() {
  try {
    const nonce = randomBytes(32).toString("hex");
    const response = await fetch(`${ORIGIN}/health?nonce=${nonce}`, { signal: AbortSignal.timeout(500) });
    const { dir, version, pid, proof } = await response.json();
    if (dir !== DIR || typeof version !== "string" || !SEMVER.test(version)) return null;
    const [listed, secret] = readFileSync(join(DIR, PID_FILE), "utf8").split(" ");
    if (!Number.isSafeInteger(pid) || pid < 1 || String(pid) !== listed) return null;
    if (proof !== sign(secret, nonce)) return null;
    return { version, pid };
  } catch {
    return null;
  }
}

// Whether a version of the form x.y.z comes before another, part by part as numbers.
function older(version, than) {
  const parts = version.split(".").map(Number);
  const others = than.split(".").map(Number);
  const index = parts.findIndex((part, at) => part !== others[at]);
  return index !== -1 && parts[index] < others[index];
}

async function waitUntilHealthy() {
  for (let attempt = 0; attempt < 20; attempt++) {
    if ((await health())?.version === VERSION) return true;
    await sleep(150);
  }
  return false;
}

async function free() {
  const probe = createServer().listen(PORT, HOST);
  try {
    await once(probe, "listening");
  } catch {
    return false;
  }
  probe.close();
  await once(probe, "close");
  return true;
}

async function waitUntilFree() {
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await free()) return;
    await sleep(150);
  }
}

function open(url) {
  const [command, ...args] = OPENERS[process.platform] ?? ["xdg-open"];
  execFile(command, [...args, url], () => {});
}

async function launch(session) {
  if (!DIR || !SESSION.test(session ?? "") || !COMMANDS.has(COMMAND)) {
    fail(`Usage: node server.mjs <data-dir> <session-id> <port, or "" for ${DEFAULT_PORT}> <open-command>`);
  }
  const running = await health();
  if (!running || older(running.version, VERSION)) {
    if (running) {
      process.kill(running.pid);
      await waitUntilFree();
    }
    const options = { detached: true, stdio: "ignore", windowsHide: true };
    spawn(process.execPath, [SELF, DIR, "--serve", String(PORT)], options).unref();
    if (!(await waitUntilHealthy())) {
      const other = PORT < PORT_MAX ? PORT + 1 : PORT - 1;
      fail(`Tidy Agent Office could not start on port ${PORT}. Pass another port, like \`${COMMAND} ${other}\`.`);
    }
  }
  const url = `${ORIGIN}/?session=${session}`;
  open(url);
  console.log(url);
}

function send(response, status, type, body) {
  response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(body);
}

function matching(pattern, text, fallback) {
  return typeof text === "string" && pattern.test(text) ? text : fallback;
}

function capitalize(text) {
  return text[0].toUpperCase() + text.slice(1);
}

function desk(defaults, custom) {
  return {
    title: cut(custom?.title, SETTING_MAX) || defaults.title,
    item: matching(KEY, custom?.item, undefined),
    screen: matching(KEY, custom?.screen, undefined),
    shirt: matching(SHIRT, custom?.shirt, defaults.shirt),
  };
}

// The agents of an opencode team, each name with its settings, as the opencode plugin lists them in `teams.json`.
function listedAgents(team) {
  const found = Object.entries(team ?? {}).filter(([agent]) => KEY.test(agent));
  return new Map(found.sort(([a], [b]) => a.localeCompare(b)));
}

function office(name, team, custom) {
  const agents = new Map();
  for (const [agent, each] of team) {
    const shirt = SHIRTS.get(each?.color) ?? matching(SHIRT, each?.color, AGENT.shirt);
    agents.set(agent, desk({ title: capitalize(agent), shirt }, custom?.agents?.[agent]));
  }
  if (agents.size === 0) return null;
  const listed = Object.keys(custom?.agents ?? {}).filter((agent) => agents.has(agent));
  const order = new Set([...listed, ...agents.keys()]);
  return {
    title: cut(custom?.title, SETTING_MAX) || name,
    guests: desk(GUESTS, custom?.guests),
    agents: Object.fromEntries(Array.from(order, (agent) => [agent, agents.get(agent)])),
  };
}

// The teams, each name with its agents and its office file.
// A Claude Code team is an installed plugin. An opencode team is a group of agents in `teams.json`.
function teams() {
  const listed = Object.entries(load(join(DIR, "teams.json")) ?? {}).filter(([name]) => KEY.test(name));
  return [
    ...Array.from(plugins(DIR), ([name, root]) => [
      name,
      agentFiles(join(root, "agents"), ["color"]),
      load(join(root, "office.json")),
    ]),
    ...listed.map(([name, team]) => [name, listedAgents(team), null]),
  ];
}

function offices() {
  const found = new Map();
  for (const [name, team, custom] of teams()) {
    const each = office(name, team, custom);
    if (each) found.set(name, each);
  }
  return Object.fromEntries(found);
}

function folder(lines) {
  for (const line of lines) {
    const cwd = parse(line)?.cwd;
    if (typeof cwd === "string") return cwd;
  }
  return null;
}

function sessions() {
  const list = [];
  for (const name of entries(DIR)) {
    const id = name.endsWith(".jsonl") ? name.slice(0, -6) : "";
    if (!SESSION.test(id)) continue;
    const file = join(DIR, name);
    try {
      const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
      list.push({
        id,
        cwd: folder(lines),
        updated: statSync(file).mtimeMs,
        ended: parse(lines.at(-1))?.event === "SessionEnd",
      });
    } catch {}
  }
  return list.sort((a, b) => b.updated - a.updated);
}

function serve() {
  const page = readFileSync(join(SELF, "..", "index.html"));
  const identity = { dir: DIR, version: VERSION, pid: process.pid };
  const secret = randomBytes(32).toString("hex");
  const clients = new Set();
  let idle;

  function armIdle() {
    clearTimeout(idle);
    if (clients.size === 0) idle = setTimeout(() => process.exit(0), IDLE_MS);
  }

  function stream(request, response, session) {
    const file = join(DIR, `${session}.jsonl`);
    let offset = 0;
    let rest = "";
    let decoder = new StringDecoder("utf8");

    function pump() {
      let size;
      try {
        size = statSync(file).size;
      } catch {
        return;
      }
      if (size < offset) {
        offset = 0;
        rest = "";
        decoder = new StringDecoder("utf8");
      }
      if (size <= offset) return;
      const buffer = Buffer.alloc(size - offset);
      const fd = openSync(file, "r");
      try {
        readSync(fd, buffer, 0, buffer.length, offset);
      } finally {
        closeSync(fd);
      }
      offset = size;
      const lines = (rest + decoder.write(buffer)).split("\n");
      rest = lines.pop();
      for (const line of lines) if (line) response.write(`data: ${line}\n\n`);
    }

    response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    pump();
    const timer = setInterval(pump, POLL_MS);
    clients.add(response);
    armIdle();

    request.on("close", () => {
      clearInterval(timer);
      clients.delete(response);
      armIdle();
    });
  }

  function sendFile(response, name) {
    let body;
    try {
      body = readFileSync(join(DIR, name));
    } catch {
      return send(response, 404, "text/plain", "Not found");
    }
    send(response, 200, "application/json; charset=utf-8", body);
  }

  createServer((request, response) => {
    if (!HOSTS.has(request.headers.host)) return send(response, 403, "text/plain", "Forbidden");
    if (request.method !== "GET") return send(response, 405, "text/plain", "Method not allowed");

    const url = new URL(request.url, ORIGIN);
    if (url.pathname === "/") return send(response, 200, "text/html; charset=utf-8", page);
    if (url.pathname === "/offices.json") {
      return send(response, 200, "application/json; charset=utf-8", JSON.stringify(offices()));
    }
    if (url.pathname === "/limits.json") return sendFile(response, "limits.json");
    if (url.pathname === "/sessions.json") {
      armIdle();
      return send(response, 200, "application/json; charset=utf-8", JSON.stringify(sessions()));
    }
    if (url.pathname === "/health") {
      const nonce = url.searchParams.get("nonce") ?? "";
      if (!NONCE.test(nonce)) return send(response, 400, "text/plain", "Bad nonce");
      const body = JSON.stringify({ ...identity, proof: sign(secret, nonce) });
      return send(response, 200, "application/json; charset=utf-8", body);
    }
    if (url.pathname === "/status.json") {
      const session = url.searchParams.get("session") ?? "";
      if (!SESSION.test(session)) return send(response, 400, "text/plain", "Bad session");
      return sendFile(response, `${session}.status.json`);
    }
    if (url.pathname === "/conversation.json") {
      const session = url.searchParams.get("session") ?? "";
      const agent = url.searchParams.get("agent");
      if (!SESSION.test(session)) return send(response, 400, "text/plain", "Bad session");
      if (agent !== null && !SESSION.test(agent)) return send(response, 400, "text/plain", "Bad agent");
      let blocks;
      // A line in a shape the reader does not expect must not stop the server.
      try {
        blocks = conversation(DIR, session, agent);
      } catch {
        return send(response, 500, "text/plain", "Could not read the conversation");
      }
      if (!blocks) return send(response, 404, "text/plain", "Not found");
      return send(response, 200, "application/json; charset=utf-8", JSON.stringify(blocks));
    }
    if (url.pathname === "/events") {
      const session = url.searchParams.get("session") ?? "";
      if (!SESSION.test(session)) return send(response, 400, "text/plain", "Bad session");
      return stream(request, response, session);
    }
    send(response, 404, "text/plain", "Not found");
  }).listen(PORT, HOST, () => {
    writeFileSync(join(DIR, PID_FILE), `${process.pid} ${secret}`, { mode: 0o600 });
    process.on("exit", () => rmSync(join(DIR, PID_FILE), { force: true }));
    // Node runs no exit handler when a signal it does not handle ends the process.
    process.on("SIGTERM", () => process.exit(0));
  });

  armIdle();
}

if (TARGET === "--serve") serve();
else await launch(TARGET);
