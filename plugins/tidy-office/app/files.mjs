import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const WORD = "[A-Za-z0-9_-][A-Za-z0-9._-]*";
export const SETTING_MAX = 40;
const FILE = new RegExp(`^(${WORD})\\.md$`);
const PLUGIN = new RegExp(`^(${WORD})@`);

export function entries(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export function load(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export function cut(text, max) {
  if (typeof text !== "string") return undefined;
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

// The installed plugins, each name with its root folder. The plugins root is two folders above a plugin's data folder.
export function plugins(dataDir) {
  const found = new Map();
  const installed = load(join(dataDir, "..", "..", "installed_plugins.json"))?.plugins;
  for (const [id, installs] of Object.entries(installed ?? {})) {
    const name = id.match(PLUGIN)?.[1];
    const root = Array.isArray(installs) ? installs[0]?.installPath : undefined;
    if (name && typeof root === "string" && !found.has(name)) found.set(name, root);
  }
  return found;
}

// Returns a reader of the frontmatter fields of an agent file, or null when the file cannot be read.
function frontmatter(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  return (key) => cut(front.match(new RegExp(`^${key}:[ \\t]*(\\S.*)$`, "m"))?.[1].replace(/^["']|["']$/g, ""), SETTING_MAX);
}

// The agent files of a folder, each name with the given frontmatter fields.
export function agentFiles(dir, keys) {
  const found = new Map();
  for (const file of entries(dir).sort()) {
    const name = file.match(FILE)?.[1];
    const field = name && frontmatter(join(dir, file));
    if (field) found.set(name, Object.fromEntries(keys.map((key) => [key, field(key)])));
  }
  return found;
}
