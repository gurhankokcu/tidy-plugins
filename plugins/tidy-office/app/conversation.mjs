import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { claudeCodeActivity, opencodeActivity } from "./activity.mjs";
import { parse } from "./files.mjs";

const DATABASE = join(homedir(), ".local", "share", "opencode", "opencode.db");
const TEXT_MAX = 2000;
const CUT = `\n[cut at ${TEXT_MAX} characters]`;
// The start of each kind of text that a tool adds to the conversation on its own.
const NOTES = [
  ["<system-reminder>", "reminder"],
  ["<local-command-caveat>", "reminder"],
  ["<task-notification>", "task notification"],
  ["<local-command-stdout>", "command output"],
  ["<bash-stdout>", "command output"],
  ["Base directory for this skill", "skill text"],
];
const COMMAND = /^<command-(name|message)>/;
const COMMAND_NAME = /<command-name>([\s\S]*?)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;
const SHELL = /^<bash-input>([\s\S]*?)<\/bash-input>/;
const PASTE_START = /<pasted_content id="([^"]+)">/g;
const PASTE_END = /<\/pasted_content id="([^"]+)">/g;

function readLines(file) {
  try {
    return readFileSync(file, "utf8").split("\n").filter(Boolean).map(parse);
  } catch {
    return null;
  }
}

function readMessages(session) {
  let database;
  try {
    database = new DatabaseSync(DATABASE, { readOnly: true });
    return database.prepare("SELECT type, data FROM session_message WHERE session_id = ? ORDER BY seq").all(session);
  } catch {
    return null;
  } finally {
    database?.close();
  }
}

// A character takes at most two UTF-16 units, so the slice holds more than TEXT_MAX characters whenever the text does.
function clip(text) {
  const chars = Array.from(text.slice(0, (TEXT_MAX + 1) * 2));
  return chars.length > TEXT_MAX ? `${chars.slice(0, TEXT_MAX).join("")}${CUT}` : text;
}

function block(type, text) {
  return { type, text: clip(text) };
}

function note(kind, text) {
  return { type: "note", kind, text: clip(text) };
}

function noteKind(text) {
  return NOTES.find(([start]) => text.trimStart().startsWith(start))?.[1];
}

function inputText(input) {
  return Object.entries(input)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n");
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((item) => item?.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n");
}

function toolBlock(name, input, activity) {
  const tool = typeof name === "string" ? name : "";
  const fields = input !== null && typeof input === "object" ? input : {};
  return {
    type: "tool",
    tool: clip(tool),
    summary: clip(activity(tool, fields)),
    input: clip(inputText(fields)),
    result: null,
    error: false,
  };
}

function claudeCodeNoteKind(line, text) {
  if (line.isCompactSummary) return "summary of earlier messages";
  if (line.origin?.kind === "task-notification") return "task notification";
  return noteKind(text);
}

// A paste ends at the first end tag with its own ID after its start tag. A start tag inside a paste is part of its text.
// Each ID keeps a pointer that only moves forward over its end tags, so the time grows with the length of the text.
function unwrapPastes(text) {
  const ends = Map.groupBy(text.matchAll(PASTE_END), (end) => end[1]);
  const next = new Map();
  let result = "";
  let rest = 0;
  for (const start of text.matchAll(PASTE_START)) {
    if (start.index < rest) continue;
    const content = start.index + start[0].length;
    const list = ends.get(start[1]) ?? [];
    let index = next.get(start[1]) ?? 0;
    while (index < list.length && list[index].index < content) index++;
    next.set(start[1], index);
    const end = list[index];
    if (!end) continue;
    result += text.slice(rest, start.index) + text.slice(content, end.index);
    rest = end.index + end[0].length;
  }
  return result + text.slice(rest);
}

function claudeCodeText(line, text) {
  const kind = claudeCodeNoteKind(line, text);
  if (kind) return note(kind, text);
  if (line.origin?.kind === "coordinator") return block("you", unwrapPastes(text));
  const start = text.trimStart();
  if (COMMAND.test(start)) {
    if (line.isMeta) return note("skill text", text);
    return block("command", `${start.match(COMMAND_NAME)?.[1] ?? ""} ${start.match(COMMAND_ARGS)?.[1] ?? ""}`.trim());
  }
  const shell = start.match(SHELL)?.[1];
  if (shell !== undefined) return block("command", `! ${shell}`);
  return line.isMeta ? note("injected text", text) : block("you", unwrapPastes(text));
}

function claudeCodeUserBlocks(line, item, calls) {
  switch (item?.type) {
    case "text":
      return typeof item.text === "string" ? [claudeCodeText(line, item.text)] : [];
    case "tool_result": {
      const call = calls.get(item.tool_use_id);
      const target = call ?? toolBlock("", {}, claudeCodeActivity);
      target.result = clip(resultText(item.content));
      target.error = item.is_error === true;
      return call ? [] : [target];
    }
    default:
      return [];
  }
}

function claudeCodeAgentBlocks(item, calls) {
  switch (item?.type) {
    case "text":
      return typeof item.text === "string" ? [block("agent", item.text)] : [];
    case "tool_use": {
      const call = toolBlock(item.name, item.input, claudeCodeActivity);
      calls.set(item.id, call);
      return [call];
    }
    default:
      return [];
  }
}

function claudeCodeBlocks(line, calls) {
  const content = line?.message?.content;
  const items = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
  switch (line?.type) {
    case "user":
      return items.flatMap((item) => claudeCodeUserBlocks(line, item, calls));
    case "assistant":
      return items.flatMap((item) => claudeCodeAgentBlocks(item, calls));
    default:
      return [];
  }
}

// Each tool result comes in a later line than its call, and is put on the call with the same ID.
function fromClaudeCode(file) {
  const lines = readLines(file);
  const calls = new Map();
  return lines && lines.flatMap((line) => claudeCodeBlocks(line, calls));
}

function opencodeAgentBlocks(item) {
  switch (item?.type) {
    case "text":
      return typeof item.text === "string" ? [block("agent", item.text)] : [];
    case "tool": {
      const call = toolBlock(item.name, item.state?.input, opencodeActivity);
      if (Array.isArray(item.state?.content)) call.result = clip(resultText(item.state.content));
      call.error = item.state?.status === "error";
      return [call];
    }
    default:
      return [];
  }
}

function opencodeBlocks({ type, data }) {
  const message = parse(data);
  switch (type) {
    case "user":
      return typeof message?.text === "string" ? [block("you", message.text)] : [];
    case "synthetic":
      return typeof message?.text === "string" ? [note(noteKind(message.text) ?? "injected text", message.text)] : [];
    case "assistant":
      return (Array.isArray(message?.content) ? message.content : []).flatMap(opencodeAgentBlocks);
    default:
      return [];
  }
}

function fromOpencode(session) {
  const messages = readMessages(session);
  return messages && messages.flatMap(opencodeBlocks);
}

// The conversation of the main agent of a session, or of one of its agents, as blocks of text.
// Only Claude Code records a conversation file. An opencode agent's conversation is the session it runs in.
export function conversation(dir, session, agent) {
  const lines = readLines(join(dir, `${session}.jsonl`));
  if (!lines || (agent && !lines.some((line) => line?.agentId === agent))) return null;
  const transcript = lines.findLast((line) => typeof line?.transcript === "string")?.transcript;
  if (!transcript) return fromOpencode(agent ?? session);
  if (!isAbsolute(transcript) || basename(transcript) !== `${session}.jsonl`) return null;
  return fromClaudeCode(agent ? join(dirname(transcript), session, "subagents", `agent-${agent}.jsonl`) : transcript);
}
