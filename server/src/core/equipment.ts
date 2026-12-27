import { readFileSync } from 'node:fs'
import type { Localized } from './i18n.ts'

/**
 * What a task's environment is given besides the repository: skills, which are folders of instructions Claude
 * Code reads when a task calls for them, and tools, which are programs installed in the environment. Skills come
 * from public GitHub repositories, kept at the commit they were taken at; tools are the few listed here. The
 * operator turns each on or off on the settings page, and a task gets the ones that are on.
 */

/** A skill as actor keeps it. Its files are in the data folder, not in this list. */
export interface Skill {
  /** The folder's name, which is how Claude Code names the skill. */
  name: string
  /** What the skill says of itself in its `SKILL.md`. */
  description: string
  /** Where it came from: `owner/repo`, the folder in it, and the commit. */
  github: string
  path: string
  sha: string
  enabled: boolean
  /** How many files it has, and whether any is something to run rather than to read. */
  files: number
  scripts: boolean
}

/** A skill as a job carries it: its files whole, in base64. */
export interface SkillFiles {
  name: string
  sha: string
  files: { path: string; data: string }[]
}

/** A program actor can install in a task's environment. */
export interface Tool {
  id: string
  title: string
  description: Localized
  homepage: string
  licence: string
  version: string
  /**
   * Installs it: a bash script, run in the environment on every run of a task, so it has to end at once when
   * there is nothing to do. `$T` is the folder the tools are kept in (shared by the repository's tasks on a node
   * where the environment could be given the cache) and `$T/bin` is on Claude Code's `PATH`.
   */
  install: string
  /** What Claude Code is told about it, in every stage. */
  briefing: string
  /**
   * A key of the server's own that the tool cannot work without: the variable the server has it under, and the
   * name a task's environment is given it by. While the key is not set, no task gets the tool.
   */
  key?: { server: string; env: string }
}

/** Where tools are kept in an environment: a cache of the repository, so a later task finds them installed. */
export const TOOLS_DIR = '/opt/actor-tools'

/** Where they are kept when the environment was made before any tool was on, and so has no such cache. */
export const TOOLS_FALLBACK = '$HOME/.actor-tools'

const ARCH = 'case "$(uname -m)" in aarch64|arm64) a=arm64; r=aarch64;; x86_64|amd64) a=x64; r=x86_64;; *) echo "no build for $(uname -m)" >&2; exit 1;; esac'

/** The tools there are. A release is named by its version, so what runs does not change until this list does. */
export const TOOLS: Tool[] = [
  {
    id: 'agent-browser',
    title: 'agent-browser',
    description: {
      ja: 'エージェントがシェルからブラウザを操作するための道具。画面を開き、操作できる要素を番号で受け取り、スクリーンショットを撮れます。動かすのは、環境に入っている Chromium です。',
      en: "Drives a browser from the shell for the agent: it opens a page, gets the elements it can act on by number, and takes screenshots. The browser it drives is the environment's own Chromium.",
    },
    homepage: 'https://github.com/vercel-labs/agent-browser',
    licence: 'Apache-2.0',
    version: '0.45.0',
    install: [
      ARCH,
      'd="$T/agent-browser/0.45.0"; mkdir -p "$d" "$T/bin"',
      '[ -x "$d/agent-browser" ] || { curl -fsSL -o "$d/agent-browser.part" "https://github.com/vercel-labs/agent-browser/releases/download/v0.45.0/agent-browser-linux-$a" && chmod +x "$d/agent-browser.part" && mv "$d/agent-browser.part" "$d/agent-browser"; }',
      // The driver alone. The browser it could fetch for itself is Google's build of Chrome, at whatever release is
      // current and under Google's terms; the one it drives here is the environment's own Chromium: see the briefing.
      'ln -sf "$d/agent-browser" "$T/bin/agent-browser"',
    ].join('\n'),
    briefing:
      "`agent-browser` is installed: with it you drive a browser from the shell, headless. Use it to look at a user interface running and to take screenshots. Before its first use in a task, run `agent-browser skills get core` and follow what it says. Every call you make is another round with the model over the whole conversation, so put the steps of one check into a single command (open the page, act on it, read back what shows that it worked), not one step to a call. It brings no browser: it drives the Chromium of the environment. When `agent-browser doctor` finds none, install Chromium, the open-source browser, the way the environment allows (the system's package, or the build Playwright downloads), with the libraries and fonts it needs. Do not install Google Chrome, and do not run `agent-browser install`, which fetches Google's build of it: both come under Google's own terms. See that the Chromium is found, as `chromium` on the `PATH` or by pointing `AGENT_BROWSER_EXECUTABLE_PATH` at it, and write the commands that worked into the recipe's `install`, and the variable into its `env`, so that later tasks start with it.",
  },
  {
    id: 'rtk',
    title: 'rtk (OSS edition)',
    description: {
      ja: 'コマンドの出力を、エージェントが読む前に短くします（テストは失敗だけ、など）。費用が下がるかはタスクによるので、オンとオフで比べてから使ってください。',
      en: 'Shortens the output of commands before the agent reads it (only the failing tests, and so on). Whether that lowers the cost depends on the task: compare runs with it on and off before relying on it.',
    },
    homepage: 'https://github.com/rtk-ai/rtk',
    licence: 'Apache-2.0',
    version: '1.3.0',
    install: [
      ARCH,
      'd="$T/rtk/1.3.0"; mkdir -p "$d" "$T/bin"; f="rtk-oss-$r-unknown-linux-musl.tar.gz"; u="https://github.com/rtk-ai/rtk/releases/download/v1.3.0"',
      // The release lists its archives' checksums; an archive that does not match is not unpacked.
      '[ -x "$d/rtk" ] || { curl -fsSL -o "$d/$f" "$u/$f" && curl -fsSL -o "$d/checksums.txt" "$u/checksums.txt" && (cd "$d" && grep " $f\\$" checksums.txt | sha256sum -c - >/dev/null) && tar -xzf "$d/$f" -C "$d" rtk && rm -f "$d/$f"; }',
      'ln -sf "$d/rtk" "$T/bin/rtk"',
      '"$T/bin/rtk" init -g --hook-only --auto-patch >/dev/null',
    ].join('\n'),
    briefing:
      "A hook named rtk shortens the output of common commands before you read it. When you need a command's output whole, run it as `rtk bypass <command>`.",
  },
  {
    id: 'higgsfield',
    title: 'Higgsfield',
    description: {
      ja: '画面を作る前に、そのページ全体の絵を画像モデルに描かせて見本にします。Higgsfield の API の鍵（サーバーの ACTOR_HIGGSFIELD_KEY）と前払いの残高が要り、1 枚ごとに費用がかかります。費用はタスクの費用に入ります。環境に Node.js が要ります。',
      en: "Has an image model draw a whole page before a screen is built, to design from. It needs a key of Higgsfield's API (the server's ACTOR_HIGGSFIELD_KEY) and a prepaid balance there; each picture is paid for, and counted into the task's cost. The environment needs Node.js.",
    },
    homepage: 'https://github.com/higgsfield-ai/higgsfield-js',
    licence: 'MIT',
    version: '0.2.6',
    key: { server: 'ACTOR_HIGGSFIELD_KEY', env: 'HF_CREDENTIALS' },
    install: [
      'd="$T/higgsfield/0.2.6"; mkdir -p "$d" "$T/bin"',
      'command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 || { echo "the environment has no Node.js and npm, which Higgsfield\'s client needs" >&2; exit 1; }',
      // The client at one version, without the scripts a package may bring; the command beside it, so that it finds it.
      '[ -f "$d/node_modules/@higgsfield/client/package.json" ] || (cd "$d" && npm install --no-audit --no-fund --no-save --ignore-scripts --prefix "$d" @higgsfield/client@0.2.6 >/dev/null)',
      `cat > "$d/picture.mjs" <<'ACTOR_PICTURE_END'\n${readFileSync(new URL('./picture.mjs', import.meta.url), 'utf8')}ACTOR_PICTURE_END`,
      'printf \'#!/bin/sh\\nexec node "%s/picture.mjs" "$@"\\n\' "$d" > "$T/bin/picture"; chmod +x "$T/bin/picture"',
    ].join('\n'),
    briefing:
      '`picture` is installed: it has an image model draw one picture and keeps it as a file in the repository, so that a page can be seen whole before it is built. `picture --out docs/design/<page>.png --ratio 16:9 "<what the page shows>"`; `picture --help` has the rest. Say in the prompt what kind of page it is, who uses it and what it holds: the figures, the lists, what can be done there, and the words that stand on it, in the language of the screens. Say nothing of how it is to look (where things stand, the colours, the type, how flat or how deep): the picture is asked for so that the image model decides that, and a prompt that describes a look gets that look drawn back. After it ran, open the file and look at it. A second page is made with `--like <the first picture\'s file>`, so that the two share a look: say in its prompt that the picture given is there for its look alone (its colours, its type, the frame around the page), and that the page to draw is another one, the one the prompt goes on to describe. Every picture is paid for and a task makes few: make the ones the request asks for and no others, and never one to decorate a screen.',
  },
]

/** Everything of this kind a job carries: the skills that are on, with their files, and the tools that are on. */
export interface Equipment {
  skills: SkillFiles[]
  tools: Tool[]
}

/** A skill the settings page offers to add: one the project knows to be useful to a factory. */
export const SUGGESTED_SKILLS: { github: string; path: string; why: Localized }[] = [
  {
    github: 'GoogleChrome/modern-web-guidance',
    path: 'skills/modern-web-guidance',
    why: {
      ja: 'Web の画面やクライアント側のコードを書く前に、今の書き方の手引きを引きます。',
      en: 'Looks up current practice before writing a web page or client-side code.',
    },
  },
]
