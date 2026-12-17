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
      ja: 'エージェントがシェルから操作するブラウザ。画面を開き、操作できる要素を番号で受け取り、スクリーンショットを撮れます。',
      en: 'A browser the agent drives from the shell: it opens a page, gets the elements it can act on by number, and takes screenshots.',
    },
    homepage: 'https://github.com/vercel-labs/agent-browser',
    licence: 'Apache-2.0',
    version: '0.45.0',
    install: [
      ARCH,
      'd="$T/agent-browser/0.45.0"; mkdir -p "$d/browsers" "$T/bin" "$HOME/.agent-browser"',
      '[ -x "$d/agent-browser" ] || { curl -fsSL -o "$d/agent-browser.part" "https://github.com/vercel-labs/agent-browser/releases/download/v0.45.0/agent-browser-linux-$a" && chmod +x "$d/agent-browser.part" && mv "$d/agent-browser.part" "$d/agent-browser"; }',
      'ln -sf "$d/agent-browser" "$T/bin/agent-browser"',
      // The browser it downloads goes where the next task finds it.
      '[ -e "$HOME/.agent-browser/browsers" ] || ln -s "$d/browsers" "$HOME/.agent-browser/browsers"',
      // Where it has a browser to download, it downloads one. Where it has none (Linux on arm64), the stages get one: see the briefing.
      '[ -n "$(ls -A "$d/browsers")" ] || "$T/bin/agent-browser" install >/dev/null 2>&1 || true',
    ].join('\n'),
    briefing:
      "`agent-browser` is installed: a browser you drive from the shell, headless. Use it to look at a user interface running and to take screenshots. Before its first use in a task, run `agent-browser skills get core` and follow what it says. Every call you make is another round with the model over the whole conversation, so put the steps of one check into a single command (open the page, act on it, read back what shows that it worked), not one step to a call. It needs a Chrome or Chromium to drive: when `agent-browser doctor` finds none (it downloads none on Linux arm64), get one the way the environment allows (the system's package, or the build Playwright downloads) with the libraries and fonts it needs, point `AGENT_BROWSER_EXECUTABLE_PATH` at it, and write the commands that worked into the recipe's `install`, and the variable into its `env`, so that later tasks start with it.",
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
