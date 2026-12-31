# Third-party notices

actor is licensed under [Apache-2.0](LICENSE). It contains code from the project below, and its built page bundles the fonts listed after it.

## shadcn/ui

The components under `web/src/components/ui/` come from [shadcn/ui](https://github.com/shadcn-ui/ui) or follow its patterns.

```
MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

```

## Fonts

The page is built with Geist, Azeret Mono and DotGothic16, each under the SIL Open Font License 1.1, from the `@fontsource` packages named in `web/package.json`. Each package carries its licence.

## Trademarks

The settings page shows two services' marks beside their names, to say that actor connects to them. They are their owners' trademarks, not under actor's licence, and are shown as their owners publish them, unchanged, under the owners' rules. They are not actor's marks, and showing them says nothing of the owners endorsing actor.

- GitHub's Invertocat, `web/public/brands/github/` (`GitHub_Invertocat_Black.svg`, `GitHub_Invertocat_White.svg`), from the logo files at [GitHub's logo page](https://brand.github.com/foundations/logo), which allows a permitted logo to be used "to inform others that your project integrates with GitHub". GitHub and the Invertocat are trademarks of GitHub, Inc.
- OpenRouter's glyph, `web/public/brands/openrouter/` (`glyph-grape.svg`, `glyph-volt.svg`), from [OpenRouter's brand page](https://openrouter.ai/brand), which asks that the marks not be stretched, recoloured or remixed. OpenRouter's name and marks are OpenRouter's.

Anthropic allows its marks, Claude's among them, only in materials it has approved beforehand ([trademark guidelines](https://www.anthropic.com/legal/trademark-guidelines)), so actor shows none of them: Claude Code, the local model and the harness have icons of actor's own (`web/src/features/factory/connection-icons.tsx`), which take nothing from any of these marks. Codex is shown by braces of actor's own as well, nothing of OpenAI's marks. pi's logo is published without terms for its use, and is not shown either: the harness choice shows pi by a letter π of actor's own drawing, which takes nothing from that logo.

## Not included

actor runs these agents and installs them where it runs them, from their publishers, but contains no part of them and does not distribute them:

- Claude Code (`@anthropic-ai/claude-code`), Anthropic's software, not open source: all rights reserved by Anthropic PBC, and its use is subject to [Anthropic's Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms). Each task environment installs it with Anthropic's installer, and the server's image (`Dockerfile`), built on your own machine, from npm.
- pi (`@earendil-works/pi-coding-agent`), MIT-licensed, installed from npm in a task environment at its first call.
- Codex (`openai/codex`), OpenAI's coding agent, Apache-2.0, fetched from its GitHub release into a task environment at its first call, where the operator chose it for OpenRouter.

The same holds for what a check stage runs a repository's CI with, where a recipe has it do so: act (`nektos/act`), MIT-licensed, fetched from its GitHub release into the container the run happens in; Docker's own image with a daemon in it (`docker`, from Docker Hub), which that container is; and the image act takes for GitHub's Ubuntu runners (`catthehacker/ubuntu`, from Docker Hub), which the jobs run in unless the recipe names another.
