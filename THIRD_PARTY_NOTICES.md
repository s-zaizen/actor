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

## Not included

actor runs these agents and installs them where it runs them, from their publishers, but contains no part of them and does not distribute them:

- Claude Code (`@anthropic-ai/claude-code`), Anthropic's software, not open source: all rights reserved by Anthropic PBC, and its use is subject to [Anthropic's Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms). Each task environment installs it with Anthropic's installer, and the server's image (`Dockerfile`), built on your own machine, from npm.
- pi (`@earendil-works/pi-coding-agent`), MIT-licensed, installed from npm in a task environment at its first call.
