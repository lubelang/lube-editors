# Lube Editors

Editor integrations and syntax highlighting for the [Lube](https://github.com/lubelang/lube) programming language.

## Editors

- **[VS Code](vscode/)** (`vscode/`): Syntax highlighting (`.lube` and Markdown code blocks), diagnostics via `lube --check` as you type, hover docs, completion, signature help, Go to Definition, outline, snippets, tasks, REPL, and `lube --debug` integration. Supports `imut`/`mut`, `unsafe { ... }`, bitwise operators, sized integers, and all 17 built-in plugins (`fs`, `net`, `audio`, `gfx`, `math`, `cmath`, `statistics`, `random`, `array`, `nn`, `learn`, `llm`, `web`, `mem`, `ffi`, `sys`, `sync`).

## Building the VS Code Extension

```sh
cd vscode
npm install
npm run sync      # verify against ../lube/src or ../../lube/src ($LUBE_SRC)
npm test          # run grammar, analysis, and extension tests
npm run package   # build lube-lang-<version>.vsix
```
