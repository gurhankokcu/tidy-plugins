# tidy-office

A pixel office in the browser for Claude Code and opencode. Each agent sits at its desk while it works and stays in its seat when it stops.

It works for any team of agents, with no setup.

## Install

It needs Node.js 24 or later, for both tools. Tested in Claude Code 2.1.332 and opencode 2.3.1.

### Claude Code

```sh
claude plugin marketplace add gurhankokcu/tidy-plugins     # once
claude plugin install tidy-office@tidy-plugins
```

### opencode

```sh
opencode plugin add 'github:gurhankokcu/tidy-plugins#main::path:plugins/tidy-office'
```

It needs opencode V2. The plugin follows the plugin API of opencode 2.3.1.

## Use

In a session, type:

| Tool        | Command                    |
| ----------- | -------------------------- |
| Claude Code | `/tidy-office:open [port]` |
| opencode    | `/tidy-office/open [port]` |

It starts the server, or reuses it, and opens the page for this session. A server of an older version, as after a plugin update, is stopped and replaced, and open tabs need a reload. Add a port to run the office on it, like `/tidy-office:open 7600`.

The office comes from the main agent's name:

| Main agent         | Claude Code                       | opencode                     | Office                                                                            |
| ------------------ | --------------------------------- | ---------------------------- | --------------------------------------------------------------------------------- |
| An agent of a team | `claude --agent tidy-dev:manager` | The `tidy-dev/manager` agent | The `tidy-dev` office, with a desk for each agent of the team                     |
| Any other agent    | Plain `claude`                    | The `build` agent            | A default office with an "Agent" desk, and a "Guests" desk once a subagent starts |

## How it works

| Part             | File                                                           | Job                                                                                          |
| ---------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Recorder         | `hooks/journal.mjs`                                            | Writes one line per event to the file of its session                                         |
| Claude Code side | `skills/open/SKILL.md`, `hooks/hooks.json`, `hooks/record.mjs` | The `/tidy-office:open` skill, and seven hooks that feed the recorder                        |
| opencode side    | `index.js`, `package.json`                                     | The `/tidy-office/open` command, and the session events and tool hook that feed the recorder |
| App              | `app/server.mjs`, `app/index.html`                             | Serves the page and streams the events to it                                                 |
| Conversation     | `app/conversation.mjs`                                         | Reads an agent's conversation for the page                                                   |
| Activity         | `app/activity.mjs`                                             | Sums up what a tool call does, for the bubble and the conversation                           |
| Files            | `app/files.mjs`                                                | Reads the installed Claude Code plugins and their agent files                                |
| Status line      | `statusline.mjs`                                               | The status line. Copied to the data folder when a session starts                             |

### What gets recorded

One line per event goes to a file on your machine. Nothing leaves it.

| Recorded                  | Detail                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Events                    | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `SubagentStart`, `SubagentStop`, `Stop`, `SessionEnd`                  |
| The session's folder      | The full path, on session start                                                                                          |
| The conversation file     | In Claude Code, the full path of the main agent's conversation file, on session start                                    |
| Each agent                | Its ID, type, model and effort                                                                                           |
| Each tool call            | The tool name and a summary of up to 80 characters: a file name, a search pattern, or a shell command's description      |
| Each agent's last message | The first 280 characters                                                                                                 |

The text of your prompts and of shell commands is not recorded. In Claude Code a shell command shows as its description, or as its tool name when it has none. In opencode it shows as `shell`.

| Point       | Claude Code                                                                                                              | opencode                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Source      | Seven hooks, one per event                                                                                               | Session events and a hook before each tool call, written under the same seven names    |
| Subagents   | Their own start and stop hooks                                                                                           | Each runs in a child session. Its events go to the file of the session that started it |
| Agent files | The model and effort of every agent file, from `~/.claude/agents`, the project's `.claude/agents`, and installed plugins | Not read. The model and its variant come with the events                               |
| Where       | `~/.claude/plugins/data/tidy-office-tidy-plugins/<session>.jsonl`                                                        | `~/.local/share/tidy-office/<session>.jsonl`                                           |
| Speed       | The hooks run in the background, so they never slow a session down                                                       | One small write per event, inside opencode                                             |

Session files older than a day, `<session>.jsonl` and `<session>.status.json`, are deleted when a session starts.

### The server

| Point    | Detail                                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Address  | `127.0.0.1` only, on port 7542. Add a port from 1024 to 65535 to the command to change it                                                            |
| Port use | One office per port. With an office open in each tool, the second one needs another port, like `/tidy-office/open 7543`. The error shows the command |
| Requests | GET only, with a check of the `Host` header                                                                                                          |
| Stops    | 30 seconds after its last tab closes                                                                                                                 |
| Updates  | On open, a server of an older version for the same data folder is stopped and replaced, and a newer one is reused. Open tabs need a reload           |
| PID file | Kept in `server-<port>.pid` in the data folder, owner-only, while it runs: its process ID and a secret that `/health` never shows                    |
| Trust    | Open reuses or stops only a server that names that process ID and signs a fresh nonce with that secret                                               |
| Code     | Node built-ins only                                                                                                                                  |

### Desks

| Rule               | Behavior                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Layout             | The main agent's desk on top, the rest below                                                                         |
| Desks              | One per agent of the team: the name as the title, the agent's `color` as the shirt                                   |
| Guests             | Agents from outside the team sit at the guest desk, labelled with their type. The desk shows once the first one sits |
| Same agent at once | The desk grows to 3 seats. More show as a `+N` badge                                                                 |
| Full desk          | With 3 seats taken, a new agent takes the seat of the first stopped one                                              |
| Name plate         | The seat name, and under it the model and effort                                                                     |
| Bubble             | What the agent is doing while it works. Its last message when it stops                                               |
| Stopped agent      | Stays in its seat, dimmed, with a dark screen and a faded bubble                                                     |
| Resumed agent      | Works again in its seat. If a full desk gave the seat away, it sits again                                            |
| Session end        | Every agent stops in its seat, the main agent too                                                                    |

| Point         | Claude Code                                     | opencode                                                                |
| ------------- | ----------------------------------------------- | ----------------------------------------------------------------------- |
| A team        | An installed plugin with agent files            | The agents with an ID of the form `team/agent`                          |
| Shirt         | The `color` name of the agent file, like `blue` | The agent's `color`, when it is a hex value like `#4f8fe8`              |
| `office.json` | Read from the root of the team's plugin         | Not read, so the titles are the agent names and the desks have no items |

A team plugin can add an `office.json` at its root to set titles and give each desk an item:

```json
{
  "title": "Software development",
  "guests": { "title": "Contractors" },
  "agents": {
    "manager": { "title": "Manager", "item": "phone" },
    "tester": { "title": "Tester", "item": "signal", "screen": "tests" }
  }
}
```

An agent takes `title`, `item`, `screen` and `shirt`, a color like `#4f8fe8`. The agents sit in the order of the file.

| Key      | Values                                                                                                                                                                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `item`   | `phone`, `pinboard`, `coffee`, `clipboard`, `shield`, `safe`, `signal`, `books`, `magnifier`, `chart`, `megaphone`, `palette`, `camera`, `notebook`, `lamp`, `plant`, `clapperboard`, `globe`, `reel`, `seal`, `bubbles`. One per desk |
| `screen` | `tests` shows red and green lines while the agent works                                                                                                                            |

A desk with no `item` is empty, and so is one with a value the office does not know.

### The conversation

Click an agent at its desk, the main agent or a subagent, working or stopped. An outline shows around the person under the pointer or in focus. A modal opens over the office with the agent's conversation. Close it with ×, Esc, or a click on the backdrop.

| Point      | Detail                                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header     | The agent's name and type                                                                                                                                                                    |
| Shows      | One message per turn: "You" with a bar in the name plate color, and the agent under its name with a bar in its shirt color. Thinking is left out                                             |
| You        | What you typed, with each paste as its plain text, and a slash command as `/name args` or shell mode as `! command`. For a subagent, its prompt and each message from the agent that runs it |
| Agent      | The agent's text and its tool calls                                                                                                                                                          |
| Tool calls | One line with the tool and what it does, like `Bash · Run the tests`, and a red ✕ when it failed. Click it for the input, one `key: value` line per field, and the result                    |
| Notes      | Text a tool adds on its own, folded to one line that names it: skill text, reminder, task notification, command output, summary of earlier messages, or injected text                        |
| Length     | The full history, first message to last. Each block is cut at 2,000 characters, with a mark                                                                                                  |
| Loads      | Once per click. Click the agent again to see newer messages                                                                                                                                  |
| Text       | Shown as plain text, never as HTML                                                                                                                                                           |
| Access     | Like the other requests: `127.0.0.1` only, with the `Host` check. A conversation can hold secrets that an agent read                                                                         |

| Point    | Claude Code                                                      | opencode                                                                            |
| -------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Source   | Its own files, read on each click                                | Its database, `~/.local/share/opencode/opencode.db`, opened read-only on each click |
| Main     | The recorded file                                                | The messages of the session                                                         |
| Subagent | `<session>/subagents/agent-<id>.jsonl`, beside the recorded file | The messages of the subagent's child session                                        |

### The limits bar

In Claude Code, the header can show your 5h and 7d usage limits. A plugin cannot read them; only a status line can. The bar stays hidden until a status line writes the data. In opencode it stays hidden.

The plugin ships a status line, `statusline.mjs`. A plugin cannot turn a status line on, so add it to `~/.claude/settings.json` yourself:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.claude/plugins/data/tidy-office-tidy-plugins/statusline.mjs"
  }
}
```

The script is copied to the data folder each time a session starts, so the path stays the same across plugin updates. Start one session with the plugin before you add the line.

Remove the line when you uninstall or disable the plugin. An uninstall deletes the script, so the status line goes blank. A disabled plugin leaves the last copy running.

| Shown   | Detail                                                       |
| ------- | ------------------------------------------------------------ |
| Project | The project folder and the git branch                        |
| Model   | The model, the effort, and whether thinking and fast are on  |
| Session | The context size, the model time, the session time, the cost |
| Limits  | The 5h and 7d limits, each with the time left                |

It also writes `limits.json` for the bar, and `<session>.status.json`, which gives the page the session's model and effort for the name plates.

## Limits

| Limit                     | Tool        | Detail                                                                                                                                   |
| ------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| A view, not a control     | Both        | The page only shows. It cannot stop or steer an agent                                                                                    |
| Agents it cannot find     | Claude Code | A plugin loaded with `--plugin-dir`, agents in a subfolder, and agents listed in a manifest's `agents` field. They sit at the guest desk |
| Agents it cannot find     | opencode    | An agent whose ID is not of the form `team/agent`. It sits at the guest desk                                                             |
| An agent stopped with Esc | Claude Code | It never reports that it stopped. It shows as stopped when the next prompt is sent                                                       |
| A run with `claude -p`    | Claude Code | It exits before the hook of its last `Stop` is done, so that `Stop` is not recorded                                                      |
| The limits bar            | Claude Code | It only changes while a session runs its status line                                                                                     |
| The data folder path      | Claude Code | Another plugins root (`CLAUDE_CODE_PLUGIN_CACHE_DIR`) moves it, and the status line command must follow                                  |
| A `+N` agent              | Both        | It sits in the badge, not at a seat, so it cannot be clicked                                                                             |
| The conversation's lag    | Claude Code | Claude Code writes its file a little after the live conversation, so the newest messages can be missing                                  |
| The conversation's format | Claude Code | The file format is internal to Claude Code and can change. The modal then shows less, or nothing                                         |
| The conversation's format | opencode    | The database schema is internal to opencode and can change. The modal then shows less, or nothing                                        |
