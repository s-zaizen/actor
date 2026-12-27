# Testing

What the tests cover, how they are laid out, and how to write one.

```sh
npm run check                                   # at the root: types, lint, every test, the format
npm test                                        # in server/ or in web/: its tests
node --test test/factory/run.test.ts            # in server/: one file
node --test --test-name-pattern='sent back' test/factory/review.test.ts
node --import ./test/support/page.ts --test test/format.test.ts   # in web/: one file
```

The tests need Node.js 22.19 or newer, git and a shell. They need no Docker, no Claude token and no network, and they leave the checkout's `data/` alone: each test file runs in a process of its own, with a folder of its own under the system's temporary folder that goes when the process ends.

## The three kinds

| Where | What it tests | How |
| --- | --- | --- |
| `server/test/core/`, `control/`, `node/` | One module at a time: the definition, recipes and report forms, the database and its migrations, the figures, the nodes' protocol, where a task is placed, the node's helpers | The module's own functions, in the test's process |
| `server/test/factory/` | The factory as a whole: a request becomes a task, a node prepares its environment, the stages run, the operator reviews, a pull request is opened | The real server, agent and workers as processes; what is outside actor is stood in for |
| `web/test/` | What the page computes without drawing: a record's items, a diff, times and sizes, a task's steps, how the viewer sizes a picture, the API client, and that both languages say the same things | The page's modules, loaded by Node |

The folders under `server/test/` mirror `server/src/`. A test file is named after the module, or after what it follows through the factory.

## One module at a time

Anything that keeps or reads what actor knows (the database, the saved definition, recipes, credentials, `nodes.json`) settles where its data is when it is loaded. A test of it therefore has this as its first import, before anything of `src`:

```ts
import '../support/data.ts'
```

It gives the test's process a data folder and a home of its own, and takes the developer's settings and tokens out of its environment. Loaded too late, it stops the test and says so. A module that reads a setting from the environment as it is loaded (`ACTOR_ACCESS_TOKEN`, …) is loaded with `await import(…)` after the test set the variable.

Where time decides (a node counted as away after a minute, an answer kept for half a minute), the test moves the clock with `mock.timers` of `node:test` and waits for nothing. `server/test/support/agent.ts` stands in for a node's agent in the server's own process, for the tests of the nodes and of placement.

## The factory as a whole

`server/test/support/factory.ts` starts a factory of the test's own: `src/main.ts` as it is deployed, with its agent and the workers the agent starts, in the test's folder and on ports of its own. The test asks the API what the page asks, and reads what was done.

What a factory needs from outside is stood in for by the commands in `server/test/support/standins/`, which are put first on the server's `PATH`:

| In place of | The stand-in |
| --- | --- |
| `docker` | Runs nothing. Containers, volumes, images and networks are entries in a file, and the machine has the CPUs, memory and disk the test gives it. |
| `devcontainer` | `up` reads the configuration actor wrote and notes a container. `exec` runs the command on this machine in the task's clone, with a home per container, only the variables the configuration and the call give it, and a `PATH` of a few plain tools. |
| `claude` | Reads the prompt and the flags as Claude Code does, does what the test's script says for that call (write files, say things, call tools, answer the report form, fail, die, wait) and prints the stream Claude Code prints. With nothing scripted it fills in the form it was given and changes no file. |
| `gh` | Answers from the test's GitHub, and keeps the pull requests it is asked to open. |
| A repository's application | What a preview starts when the recipe's command is `standin-app`: a real server on a port of the machine, which the stand-in for `docker` joins a preview's connections to. It says back what it was asked, so a test sees what reached it. |
| GitHub | A folder of bare repositories. git itself is the real one, told that every `https://github.com/…` leads to that folder. |
| The network | The server's processes are started so that nothing leaves the machine. What actor asks of the outside is answered by the test: whether a node reaches GitHub, and what OpenRouter has (`factory.openrouter({...})`: its key, its models, the providers that serve one, what a model answers). |

Each stand-in notes every call it gets, and one that is asked something it does not know fails and notes that too. The files of `test/factory/` end by checking that this did not happen (all but `access.test.ts` and `improve.test.ts`), so a new call actor learns shows up as a failing test: teach the stand-in the call as actor uses it.

A test reads like what the operator does:

```ts
const factory = await Factory.start({ repositories: { 'acme/app': { 'greet.js': '…' } } })

// What Claude Code does in the stage `implement`; the other stages just fill in their forms.
factory.claude([{ stage: 'implement', write: { 'greet.js': '…!' } }])

let task = await factory.request('app', 'Add an exclamation mark.')
task = await factory.until(task.id, 'review')
await factory.act(task, 'approve')
task = await factory.until(task.id, 'done')

assert.equal(factory.pulls()[0].head, task.branch)
assert.equal(factory.remote('acme/app').read(task.branch!, 'greet.js'), '…!')
```

What `test/factory/` follows:

| File | What |
| --- | --- |
| `run.test.ts` | One task from the request to the pull request, and what the repository's next task finds ready |
| `review.test.ts` | Sent back, held after a stage, a gate, a stage that is skipped, words said while a stage runs |
| `failure.test.ts` | Claude Code fails or dies, the operator stops it, the environment does not start, the pull request cannot be opened, a task is discarded |
| `account.test.ts` | A place that refuses calls for its account: the tasks that ask there wait and are not failed, one is let through to try, and all go on when calls are answered again |
| `long-request.test.ts` | A request longer than a command line can hold, which reaches the agent on its input |
| `environment.test.ts`, `recipe.test.ts`, `equipment.test.ts` | Which environment a repository gets and what is saved of it; services, setup, variables and secrets of a recipe, and a recipe that does not start; skills, tools and pictures |
| `repeat.test.ts` | A request run again from its starting commit, the comparison, and attachments |
| `message-files.test.ts` | Files sent with a send-back or with words said while a stage runs |
| `question.test.ts` | A question to a task that waits for review, answered from its record |
| `preview.test.ts` | A preview of a task under review, the whole way to the stand-in application and back: what reaches the application and what comes back, who is answered, how it ends, a recipe that does not say how |
| `nodes.test.ts`, `restart.test.ts` | Joining, where a task goes among several nodes, what the operator sets of a node; the server restarting while a node works on |
| `improve.test.ts` | The scorers and Self Improvement, through the server's own Claude Code call |
| `goal.test.ts` | A goal carried through by the factory: its own runs, tasks side by side and in their order, merges, a base branch that moved, what is handed to the operator, and where a goal stops |
| `improve-own.test.ts` | Self Improvement where the factory carries goals through: one repository's instructions changed without an approval, and taken out again when judged to do harm |
| `local-model.test.ts` | The operator's own model: setting it, and a task that pi runs on it in place of Claude Code (`factory.pi([...])` scripts the stand-in for pi) |
| `openrouter.test.ts` | OpenRouter: its key and the models offered from it, the provider chosen for one, a task that pi runs on one of them, and what that cost |
| `api.test.ts`, `access.test.ts` | The rest of what the page asks; the access token, requests from another site, the agents' listener |
| `logs.test.ts` | actor's own log while a task runs: its lines, the journal in it, a job followed from the server to its node, and that no credential or variable's value is in it |

`factory.node(name)` starts another machine: an agent of its own with its own Docker, as on another host. `factory.restart()` stops the server and starts it again on what it kept. `factory.standins.break(…)` tells a stand-in to fail at something.

### A factory to look at

```sh
npm run demo
```

starts such a factory to keep, gives it tasks in the states a real one has (at work, held after a stage, waiting for review, failed, discarded, with its pull request open), and prints its address. It is for work on the page without Docker or a Claude token: it listens where the page's development server looks for the API, when that port is free. Nothing of it stays once it is stopped.

## The page

`web/test/support/page.ts` is loaded before the page's tests (`--import`, in the `test` script). It lets Node load a module of `web/src` as it is, by resolving `@/…` and names without an extension the way the bundler does, and stands in for the little of a browser those modules touch as they load. A `.tsx` file cannot be loaded: what a component computes is testable once it lives in a `.ts` file beside it.

`locales.test.ts` keeps the two languages in step: the same keys, the same `{{placeholders}}`, nothing empty.

## What the tests do not reach

- **The real Docker, devcontainer CLI, Claude Code, pi, GitHub and OpenRouter.** The stand-ins hold how actor uses them today. A change in one of those is found only by a real task: before a release, run one, and say in a pull request that touches a task's run how you checked it.
- **The page as it is drawn.** No test renders a component or drives a browser.
- **What takes minutes end to end**: the containers of a task that waited for review being stopped, the state of a pull request being asked of GitHub, a task failed because its node never came back. The parts that decide them are tested with the clock moved; the rounds themselves are not run.

## Writing a test

- `node:test` and `node:assert/strict`, in TypeScript run as it is: only syntax that can be erased, imports with their `.ts` extension.
- `describe` names the function or the thing, `it` says what it does, in plain words: `it('gives each run its share of what a continued session reports in all')`. No "should", no "works correctly".
- Test what the code promises: its comments say what that is. A test that repeats the implementation line by line is worth nothing.
- Small helpers at the top of the file build the inputs. Tests of one file share a process, a data folder and the modules' state: give each its own task IDs and node names.
- Nothing waits. A test that would need to sleep moves the clock, or waits for a state with `factory.until` and `factory.eventually`.
- Nothing depends on how fast the machine is. The checks also run on shared machines several times slower than a developer's: a wait of `factory.until` gives up after half a minute, and after two minutes where `CI` is set, and what a test expects must hold whether a node has had the time to sample a task's memory (every twenty seconds) or not. To see whether a test depends on its speed, run it slowed down (on macOS, `taskpolicy -b node --test …`), or with the wait it could depend on shortened in the source for one run.
- A change in behaviour comes with a test that fails without it.
