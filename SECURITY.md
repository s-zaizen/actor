# Security

## What actor can do, and who can make it

actor runs Claude Code, with your Claude account, on code you point it at, in containers on every node's Docker daemon. Whoever can use the page can therefore run code with that account and on those machines. The design rests on keeping the page and the nodes' listener out of reach of anyone else.

- **The page** listens on `127.0.0.1` by default. Set `ACTOR_ACCESS_TOKEN` before you make it reachable from anywhere else: the page then asks for it, and its API answers nothing without it. Requests from another site through your browser are refused. Without a token, the API answers only requests addressed to the machine itself (`localhost`, `127.0.0.1`): a page elsewhere whose name is pointed at your machine (DNS rebinding) is refused, and so is the page reached through another address or a proxy, which needs the token.
- **The agents' listener** is separate from the page's, also on `127.0.0.1` by default, so that it can be opened to the nodes' network only; `ACTOR_AGENT_ALLOW` limits the addresses it answers. A machine joins with the join token from the settings page and gets a key of its own; the server keeps only a hash of each key. Anyone with the join token can add a node and receive tasks with their credentials, so treat it as a secret and renew it on the settings page when it may have leaked.
- **Credentials** saved on the settings page are kept in `data/secrets.json`, readable by its owner only, and never sent back to the page. A task's node receives the credentials with each job and keeps none of them afterwards.
- **Inside a task**, Claude Code runs without permission prompts (`--dangerously-skip-permissions`): nobody is there to answer them, and the task's environment is the sandbox. The environment holds the repository, its variables and secrets and the Claude token, and it can reach the network. The GitHub token stays outside it: actor clones and pushes on the node, with the token given to each git command and written nowhere. Run actor only with repositories, skills and tools you trust with those. A repository whose tests start containers asks for a privileged container; run such tasks under [Sysbox](https://github.com/nestybox/sysbox) (`ACTOR_TASK_RUNTIME=sysbox-runc`), so that root inside is not root on the node.
- **Skills** are instructions and scripts someone else wrote, and they run beside the repository's code and credentials. actor shows each skill's `SKILL.md` and whether it holds scripts before you add it, and keeps it at the commit you added it at.

## Reporting a vulnerability

Please report a vulnerability privately, through the repository's "Report a vulnerability" button on GitHub (Security → Advisories), not in a public issue. Say what can be done, by whom, and how to reproduce it.
