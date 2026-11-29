import { basename } from "node:path";

// What a Claude Code tool call does, in a few words.
export function claudeCodeActivity(tool, input = {}) {
  switch (tool) {
    case "Read":
    case "Edit":
    case "Write":
      return `${tool} ${basename(input.file_path ?? "")}`;
    case "Bash":
      return input.description ?? tool;
    case "Grep":
    case "Glob":
      return `${tool} "${input.pattern ?? ""}"`;
    case "Agent":
      return `${tool} ${input.subagent_type ?? ""}`;
    default:
      return tool;
  }
}

// What an opencode tool call does, in a few words.
export function opencodeActivity(tool, input = {}) {
  switch (tool) {
    case "read":
    case "edit":
    case "write":
      return `${tool} ${basename(input.path ?? "")}`;
    case "grep":
    case "glob":
      return `${tool} "${input.pattern ?? ""}"`;
    case "subagent":
      return `${tool} ${input.agent ?? ""}`;
    default:
      return tool;
  }
}
