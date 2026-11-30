# tidy-dev

A software development team for Claude Code and opencode: one manager you talk to, and specialists who do the work.

You stay in charge. The team works in small steps, stops at every gate unless fix until clean is on at a Verify gate, reviews its own work blind, and never touches git.

## Install

The agents and skills are written once, and both tools use the same files. Tested in Claude Code 2.1.332 and opencode 2.3.1. In opencode the manager's develop and verify flow has not had a full run.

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

Tell it what you want, like "I want to limit login to 5 tries a minute" or "the cart total is wrong after a refund". The manager picks the flow and runs it whole:

| Stage   | The manager does                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan    | Sends the `planner`, shows the plan, and passes on its questions. The `planner` plans again with your answers and changes until you approve |
| Develop | Sends the `developer` to build the plan. Passes on its questions                                                                            |
| Verify  | Sends the `reviewer`, `security` and the `tester` at the same time. Runs the debate. Shows the findings, the checks and its advice          |
| Debug   | Sends the `tester` to find the causes of a bug, or of a failed check you picked                                                             |
| Reply   | Sends the `developer` to answer each point of a review from somewhere else                                                                  |
| Fix     | Sends the `developer` the findings, the causes or the points you picked, then verifies the whole change again                               |

| Work           | Flow                                   |
| -------------- | -------------------------------------- |
| Feature        | plan → develop → verify → fix → verify |
| Bug            | debug → fix → verify → fix → verify    |
| Outside review | reply → fix → verify → fix → verify    |
| Review         | verify → fix → verify                  |

1. A feature is work to build: new behavior, a refactor, an upgrade, a migration, tests, config, CI or docs.
2. A bug is what goes wrong: a bug report, a failed check, a flaky test or a slow page.
3. An outside review is a review or a security report from somewhere else.
4. A review is a change to review, like the one to commit next.

The manager answers a question itself and starts no flow. A spike to throw away is not the team's work: its work ends in a change ready to commit.

The `reviewer` and `security` review the staged and unstaged changes, with the goal of the flow: the plan and your answers to the `developer`'s questions, the bug and the causes you picked, or the points you picked. In a Review flow the goal is your words, and the scope is the one you name. The `tester` runs lint, type checks and tests, and the end-to-end tests when the plan has the end-to-end step or you ask for them. A verify follows the build and every fix. A finding you skipped stays out of the next verify while the code under it is the same.

### Gates

The manager stops at every gate, unless fix until clean is on at a Verify gate, see below, and asks you in a dialog. You answer with the arrow keys and Enter, and type only under "Other", or when the manager asks for plan changes in plain text. In opencode, "Other" is called "Type your own answer". Each question explains itself and shows the manager's advice: the "(Recommended)" option first, and with 3 or more options the "(Next best)" option second. Findings, causes and points come one question each, up to 4 at a time.

| Gate      | You get                                                                                                | You answer                                                       |
| --------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Questions | The questions of the `planner`, the `developer` or the `tester`                                        | One of the options of each                                       |
| Plan      | Push back, goal, steps                                                                                 | Go, Go and fix until clean, or Change the plan                   |
| Verify    | Verdict, real thoughts, checks, findings with results and recommendations, a commit message when clean | Fix with the picked findings, Debug with a failed check, or Done |
| Debug     | Bug, reproduced, causes, notes                                                                         | Fix with the picked causes, or Done                              |
| Reply     | Verdicts, reasons and recommendations                                                                  | Fix with the picked points, or Done                              |

The first gate of a flow with no Plan gate takes more answers:

| Work           | Gate   | More answers             |
| -------------- | ------ | ------------------------ |
| Bug            | Debug  | Fix until clean, or Plan |
| Outside review | Reply  | Fix until clean          |
| Review         | Verify | Fix until clean          |

Plan is for causes too big to fix at once: the manager runs the Feature flow with them.

Go and fix until clean at the Plan gate, or Fix until clean at a gate that takes more answers, turns fix until clean on, to the end of the flow. In each round the manager sends the findings it recommends to `fix` straight to the `developer`, and shows the ones it recommends to `skip` without asking. It asks the Verify gate as usual when:

1. The change is clean.
2. A finding is `unresolved`, or its recommendation is `your call`.
3. An `agreed` finding has recommendation `skip`.
4. A check failed.
5. The developer could not fix a finding in the last fix.
6. 5 fix rounds have run.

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

The scope of a typed review or security check:

| You type                     | The scope                              |
| ---------------------------- | -------------------------------------- |
| Nothing                      | Staged changes                         |
| `all`                        | Staged and unstaged changes            |
| Commits, a branch or a range | That range: `last N` is `HEAD~N..HEAD` |
| `project`                    | Every tracked file                     |
| Any other words              | The focus: the part that gets findings |

The full debate is the manager's job. By hand it is one round at a time.

## How it works

### The team

| Agent       | Job                                                                                                     | Edits code |
| ----------- | ------------------------------------------------------------------------------------------------------- | ---------- |
| `manager`   | The one you talk to. Runs the others, stops at every gate unless fix until clean is on at a Verify gate | No         |
| `planner`   | Reads the code, judges the approach, splits a feature into small steps                                  | No         |
| `developer` | Builds a plan with its tests, answers reviews, fixes picked findings, causes and points                 | Yes        |
| `reviewer`  | The general review: correctness, design, quality. Blind to the developer's reasoning                    | No         |
| `security`  | Reviews the same change for security only. Blind too                                                    | No         |
| `tester`    | Runs the checks, finds the causes of a bug or a failed check                                            | No         |

| Tool        | Model                                              |
| ----------- | -------------------------------------------------- |
| Claude Code | All six run on the model and effort of the session |
| opencode    | All six run on the model of the session            |

This costs tokens: a verify runs the reviewer, security and the tester, then the developer, the reviewer and security over up to three rounds of debate. Every fix runs a full verify. In Claude Code, to run the five agents the manager starts on another model than the session's, set both `CLAUDE_CODE_SUBAGENT_MODEL` and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`. That needs Claude Code v2.1.257 or later.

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
| `security-check` | `security`                          | The security method, one reference file per area, the verdict and the findings table |
| `test`           | `tester`                            | Run the checks for any stack. When asked, start the app and try the change           |
| `debug`          | `tester`                            | Reproduce the bug, narrow it down, find the cause                                    |

`clean-code` and `secure-code` are passive skills: standards, not jobs. They have no `/` command.

In opencode a skill's name starts with `tidy-dev-`, like `tidy-dev-plan`.

### The review debate

The reviewer and security get the goal, your answers to the developer's questions and the diff, never the developer's reasoning.

1. The reviewer and security each give a verdict (`ship`, `ship after fixes`, `rethink`), real thoughts, and findings. The manager joins the two reports into one: the worse of the two verdicts, the real thoughts of both, and one numbered table of findings.
2. The developer answers each finding: `agree` or `push back`.
3. The reviewer and security answer each push back: `accept` or `hold`.
4. The developer answers each held finding: `accept` or `hold`.

A finding holds its kind, its place, its problem and the ways to fix it. It also rates:

| Rating | Says                          | Values                                                     |
| ------ | ----------------------------- | ---------------------------------------------------------- |
| Odds   | How likely the problem is     | `almost certain`, `likely`, `possible`, `unlikely`, `rare` |
| Impact | How bad it is when it happens | `critical`, `major`, `moderate`, `minor`, `trivial`        |
| Size   | How big the first fix is      | The rough lines and the files, like `5 lines in 1 file`    |

| Result       | Meaning                                         |
| ------------ | ----------------------------------------------- |
| `agreed`     | The developer agreed, or accepted after a hold  |
| `dropped`    | The reviewer or security accepted the push back |
| `unresolved` | Both held. One line of reason from each side    |

You decide the unresolved ones.

The manager adds its recommendation to each finding, from the result, the odds and the impact:

| Recommendation | Meaning                              |
| -------------- | ------------------------------------ |
| `fix`          | Worth fixing before the change ships |
| `skip`         | Not worth fixing                     |
| `your call`    | It turns on a decision that is yours |

A `dropped` finding is always `skip`. A finding with `critical` or `major` impact that was not dropped is never `skip`.

## Limits

### Git is yours

The team never stages, commits or stashes. This is a feature.

| Rule                                                                                                       | Detail                                              |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| The team's promise                                                                                         | A change ready for you to commit                    |
| The developer ends each report with a lowercase one-line commit message                                    | You commit                                          |
| The manager suggests a commit message for the whole change when it is clean, or when you skip what is left | You commit                                          |
| It is in the agents' own rules                                                                             | It holds with or without `tidy-git-guard` installed |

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
| Refactors, upgrades, migrations, config    | Spikes                      |
