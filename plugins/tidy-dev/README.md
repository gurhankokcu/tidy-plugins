# tidy-dev

A software development team for Claude Code and opencode: one manager you talk to, and specialists who do the work.

You stay in charge. The team works in small steps, stops at every gate unless the loop is on at a Review done gate, reviews its own work blind, and never touches git.

## Install

The agents and skills are written once, and both tools use the same files. Tested in Claude Code 2.1.332 and opencode 2.3.1. In opencode the manager's build and review flow has not had a full run.

### Claude Code

```sh
claude plugin marketplace add gurhankokcu/tidy-plugins     # once
claude plugin install tidy-dev@tidy-plugins
```

### opencode

```sh
opencode plugin add 'github:gurhankokcu/tidy-plugins#main::path:plugins/tidy-dev'
```

It needs opencode V2. The plugin follows the plugin API of opencode 2.3.1. It adds the agents, the skills and a command for each skill when opencode starts, and writes no files.

## Use

Start the manager and talk to it:

| Tool        | Start                                                                                              |
| ----------- | -------------------------------------------------------------------------------------------------- |
| Claude Code | `claude --agent tidy-dev:manager`                                                                  |
| opencode    | Pick the `tidy-dev/manager` agent, or set `"default_agent": "tidy-dev/manager"` in `opencode.json` |

| You say                                        | The manager does                                                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| "plan a login page"                            | Sends the `planner`, shows the plan, waits for go or changes                                                       |
| "go", or "next"                                | Sends the `developer` for the plan or the named steps. Passes on any question                                      |
| "review", "review full", "review only the API" | Sends the `reviewer` and `security` at the same time, plus the `tester` if asked. Runs the debate. Shows the table |
| "fix 1 and 3"                                  | Resumes or starts the `developer` with the numbers, then reviews the whole change again with the checks on         |
| "until clean"                                  | Turns on the loop that fixes what the manager recommends without asking. See Gates                                 |
| "test"                                         | Sends the `tester`                                                                                                 |
| "debug: login fails on Safari"                 | Sends the `tester` to find the cause                                                                               |
| "debug check 2"                                | Sends the `tester` to find the cause of a failing check                                                            |
| A pasted outside review                        | Resumes or starts the `developer` to answer each point                                                             |

| Work           | Flow                                             |
| -------------- | ------------------------------------------------ |
| Feature        | plan → develop → develop → review → fix → review |
| Bug            | debug → fix → review                             |
| Outside review | reply → fix → review                             |

Review words:

| You say                      | Meaning                                              |
| ---------------------------- | ---------------------------------------------------- |
| Nothing more                 | The scope from context, checks off                   |
| "all"                        | Staged and unstaged changes                          |
| Commits, a branch or a range | That range: "last N commits" is `HEAD~N..HEAD`       |
| "project"                    | Every tracked file. A spec file you name is the goal |
| "full"                       | Turns the checks on                                  |
| "e2e"                        | Adds the end-to-end tests                            |
| Any other words              | The focus                                            |

With no scope in your words, the first row of context that holds sets it:

| Context                                           | The scope                   |
| ------------------------------------------------- | --------------------------- |
| The team built or fixed the change in this work   | Staged and unstaged changes |
| You edited by hand, and something is staged       | Staged changes only         |
| Nothing is staged, and unstaged changes are there | Staged and unstaged changes |
| Still unclear                                     | The manager asks you once   |

After a build, the manager reviews staged and unstaged changes with the checks on. When the build holds the plan's end-to-end step, the `tester` first runs the end-to-end tests once. When they fail, the review of the build still runs after you choose Debug or Done, and a fix of them runs them once more before its review. After every fix, it reviews the whole change again with the checks on: with the focus of the last review of the same work and its scope plus unstaged changes, or staged and unstaged changes when there was none or it was a range or project review. A finding that was skipped, by you or by the loop, stays out while the code under it is the same, and so does a point or a risk you settled by name.

### Gates

The manager stops at every gate, unless the loop is on at a Review done gate, see below, and asks you in a dialog. You answer with the arrow keys and Enter, and type only under "Other", or when the manager asks for plan changes in plain text. In opencode, "Other" is called "Type your own answer". Each question explains itself and shows the manager's advice: the "(Recommended)" option first, and with 3 or more options the "(Next best)" option second. Findings, causes and points come one question each, up to 4 at a time.

| Gate                  | You get                                                                                                | You answer                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Plan ready            | Goal, steps, questions                                                                                 | Go, Go and fix until clean, or Change the plan, and the planner's questions                    |
| Developer blocked     | Its question                                                                                           | One of its options                                                                             |
| Review done           | Verdict, real thoughts, checks, findings with results and recommendations, a commit message when clean | Fix or Skip for each finding, and Debug a check or Done when a check failed and none is to fix |
| Outside review pasted | The developer's verdict on each point                                                                  | Fix or Skip for each point                                                                     |
| Bug diagnosed         | The numbered causes with suggested fixes                                                               | Fix or Skip for each cause                                                                     |
| Check failed          | The tester's table, with the failing output                                                            | Debug a check, or Done                                                                         |

Go and fix until clean at Plan ready, or "until clean" at any time, turns on a loop. In each round the manager sends the findings it recommends to `fix` straight to the `developer`, and shows the ones it recommends to `skip` without asking. Said with a Review done gate open, the answers already given stand, and the loop takes the rest. Said at Plan ready, it is Go and fix until clean. Said at any other time, it turns the loop on for the next review. The loop turns off, and the manager asks the gate as usual, with the findings the loop skipped, when:

1. The review is clean.
2. A finding is `disputed`, or its recommendation is `your call`.
3. An `agreed` finding has recommendation `skip`.
4. A check failed.
5. The developer did not fix a point.
6. 5 fix rounds have run since the loop turned on.

A new plan turns the loop off too.

An agent's question pauses the loop, and so does the question of which fix to take when a finding has more than one. Each is asked as usual, and after the answer the loop goes on.

### Active skills

Without the manager, start a plain session and type one active skill at a time. Each skill holds the whole job, so your session does the work the agent would do.

| Claude Code                                | opencode                                   | Does                                                                  |
| ------------------------------------------ | ------------------------------------------ | --------------------------------------------------------------------- |
| `/tidy-dev:plan <feature>`                 | `/tidy-dev/plan <feature>`                 | Splits the feature into small numbered steps. Changes no code         |
| `/tidy-dev:develop [steps] [notes]`        | `/tidy-dev/develop [steps] [notes]`        | Builds the given step with its tests, or the next step not built      |
| `/tidy-dev:review [scope] [focus]`         | `/tidy-dev/review [scope] [focus]`         | Reviews the change in a fresh `reviewer` agent, so it stays blind     |
| `/tidy-dev:security-check [scope] [focus]` | `/tidy-dev/security-check [scope] [focus]` | Reviews the change for security in a fresh `security` agent           |
| `/tidy-dev:reply <pasted review>`          | `/tidy-dev/reply <pasted review>`          | Answers each point of a review with a verdict. Changes no code        |
| `/tidy-dev:fix <numbers>`                  | `/tidy-dev/fix <numbers>`                  | Fixes the picked numbers and touches nothing else                     |
| `/tidy-dev:test [e2e] [app] [focus]`       | `/tidy-dev/test [e2e] [app] [focus]`       | Runs lint, type checks and tests. `app` also starts the app           |
| `/tidy-dev:debug <bug>`                    | `/tidy-dev/debug <bug>`                    | Finds the cause of a bug and reports numbered causes. Changes no code |

| Tool        | How the fresh agent of a review starts    |
| ----------- | ----------------------------------------- |
| Claude Code | The command runs in it                    |
| opencode    | The command asks your session to start it |

The full debate is the manager's job. By hand it is one round at a time.

## How it works

### The team

| Agent       | Job                                                                                                   | Edits code |
| ----------- | ----------------------------------------------------------------------------------------------------- | ---------- |
| `manager`   | The one you talk to. Runs the others, stops at every gate unless the loop is on at a Review done gate | No         |
| `planner`   | Reads the code, judges the approach, splits a feature into small steps                                | No         |
| `developer` | Builds steps with their tests, answers reviews, fixes picked points                                   | Yes        |
| `reviewer`  | The general review: correctness, design, quality. Blind to the developer's reasoning                  | No         |
| `security`  | Reviews the same change for security only. Blind too                                                  | No         |
| `tester`    | Runs the checks, tries the app when asked, finds the cause of bugs                                    | No         |

| Tool        | Model                                              |
| ----------- | -------------------------------------------------- |
| Claude Code | All six run on the model and effort of the session |
| opencode    | All six run on the model of the session            |

This costs tokens: a review runs the reviewer, security and the developer over up to three rounds, plus the tester when the checks are on. Every fix runs a full review with the checks on. In Claude Code, to run the five agents the manager starts on another model than the session's, set both `CLAUDE_CODE_SUBAGENT_MODEL` and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`. That needs Claude Code v2.1.257 or later.

`office.json` gives the team its desks in the `tidy-office` plugin. It does nothing without that plugin, and the office does not read it in opencode.

### The skills

The agent files are thin. The work lives in ten skills: eight active skills, the jobs you can type, and two passive skills, the standards the agents load.

| Skill            | Used by                             | Holds                                                                                |
| ---------------- | ----------------------------------- | ------------------------------------------------------------------------------------ |
| `clean-code`     | `planner`, `developer`, `reviewer`  | The code standards: symmetry, naming, comments, simple design, good tests            |
| `secure-code`    | `planner`, `developer`, `security`  | The security standards: input checks, access checks, secrets, safe defaults          |
| `plan`           | `planner`                           | Read the code, judge the approach, split into small steps                            |
| `develop`        | `developer`                         | Build only the given step, with its tests                                            |
| `fix`            | `developer`                         | Fix only the picked numbers                                                          |
| `reply`          | `developer`, `reviewer`, `security` | Answer a review point or a push back with a verdict and a one-line reason            |
| `review`         | `reviewer`                          | The review method, the kinds of problems to hunt, the verdict and the findings table |
| `security-check` | `security`                          | The security method, one reference file per area, the findings table                 |
| `test`           | `tester`                            | Run the checks for any stack. When asked, start the app and try the change           |
| `debug`          | `tester`                            | Reproduce the bug, narrow it down, find the cause                                    |

`clean-code` and `secure-code` are passive skills: standards, not jobs. They have no `/` command.

In opencode a skill's name starts with `tidy-dev-`, like `tidy-dev-plan`.

### The review debate

The reviewer and security get the plan, your decisions and the diff, never the developer's reasoning.

1. The reviewer gives a verdict (`ship`, `ship after fixes`, `rethink`), real thoughts, and findings. Security gives its findings. Each finding rates its odds, how likely it is to happen, and its impact, how bad it is if it does: `high`, `med` or `low`. It also gives the size of its fix: the files and rough lines.
2. The developer answers each finding: `agree`, `nit` or `push back`.
3. The reviewer and security answer each push back: `accept` or `hold`.
4. The developer answers each held point: `accept` or `hold`.

| Result     | Meaning                                         |
| ---------- | ----------------------------------------------- |
| `agreed`   | The developer agreed, or accepted after a hold  |
| `nit`      | The developer called it a nit                   |
| `dropped`  | The reviewer or security accepted the push back |
| `disputed` | Both held. One line of reason from each side    |

You decide the disputed ones.

The manager adds its recommendation to each finding, from the result, the odds and the impact:

| Recommendation | Meaning                              |
| -------------- | ------------------------------------ |
| `fix`          | Worth fixing before the change ships |
| `skip`         | Not worth fixing                     |
| `your call`    | It turns on a decision that is yours |

A `dropped` row is always `skip`. A row with `high` impact that was not dropped is never `skip`.

## Limits

### Git is yours

The team never stages, commits or stashes. This is a feature.

| Rule                                                                              | Detail                                              |
| --------------------------------------------------------------------------------- | --------------------------------------------------- |
| The team's promise                                                                | A change ready for you to commit                    |
| The developer ends each report with a lowercase one-line commit message           | You commit                                          |
| The manager suggests a commit message for the whole change when a review is clean | You commit                                          |
| It is in the agents' own rules                                                    | It holds with or without `tidy-git-guard` installed |

Why: a commit is your approval. Staged means "seen", unstaged means "new work", and an agent that stages breaks that meaning. Git is the undo.

The cost: you are the slow part, and a long run without you gives one large diff.

### Scope

The team's work ends at the working tree.

| Covered                                    | Not covered                 |
| ------------------------------------------ | --------------------------- |
| Plan, build, review, security review, test | Release, deploy, production |
| Finding the cause of a bug                 | Interface design            |
| Answering a review from somewhere else     | Work in parallel            |
| Docs, when a plan step says so             | Git writes                  |
