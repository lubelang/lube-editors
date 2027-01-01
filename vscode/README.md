<div align="center">

# Lube for VS Code

**Full language support for [Lube](https://github.com/lubelang/lube) — syntax highlighting, live `lube --check` diagnostics, IntelliSense, tasks, REPL, and debugging.**

<p>
  <img src="https://img.shields.io/badge/Version-0.8.2-1D4ED8?style=flat&labelColor=1E293B" alt="Version 0.8.2" />&nbsp;
  <img src="https://img.shields.io/badge/VS%20Code-%5E1.82.0-0E7490?style=flat&labelColor=1E293B&logo=visualstudiocode&logoColor=white" alt="VS Code ^1.82.0" />&nbsp;
  <img src="https://img.shields.io/badge/Plugins-19%20Built--in-6D28D9?style=flat&labelColor=1E293B" alt="19 Plugins" />&nbsp;
  <img src="https://img.shields.io/badge/Tests-49%20Passing-047857?style=flat&labelColor=1E293B" alt="49 Tests Passing" />&nbsp;
  <img src="https://img.shields.io/badge/License-MIT-4338CA?style=flat&labelColor=1E293B" alt="MIT License" />
</p>

</div>

---

## Features

| Feature | Details |
|---|---|
| ![Syntax](https://img.shields.io/badge/Syntax-Highlighting-1D4ED8?style=flat&labelColor=1E293B) | TextMate highlighting for `.lube` files and Markdown ` ```lube ` blocks: `imut`/`mut`, `unsafe { ... }`, bitwise operators (`&`, `^`, `~`, `<<`, `>>`, `&=`, `^=`, `<<=`, `>>=`), string interpolation with nested braces, `&` ref params, type annotations, `#strict`, `on` / `when`, `\|` pipes, ranges, sized integers, classes, and `nil` flagged as illegal. |
| ![Diagnostics](https://img.shields.io/badge/Diagnostics-lube%20----check-047857?style=flat&labelColor=1E293B) | Every open file is checked live by the real `lube --check`—exact interpreter syntax, `#strict`, and static errors (e.g. mutating an `imut`, invalid `return`, closure capture writes) **without ever running your code**. Missing `import` paths get warnings. |
| ![IntelliSense](https://img.shields.io/badge/IntelliSense-Hover%20%26%20Complete-6D28D9?style=flat&labelColor=1E293B) | Hover docs, autocomplete, and signature help (aware of `x.f(a)` and `x \| f(a)` implicit receivers) for user declarations (reading `#` doc comments), all 147 built-ins (including bitwise/wrapping/bit-casts, reflection, isolates), `Bytes`, `Money`, and all **18 plugins** (`fs`, `net`, `audio`, `gfx`, `gfx3d`, `math`, `cmath`, `statistics`, `random`, `array`, `nn`, `learn`, `llm`, `web`, `mem`, `ffi`, `sys`, `sync`). |
| ![Navigation](https://img.shields.io/badge/Navigation-F12%20%26%20Outline-0E7490?style=flat&labelColor=1E293B) | Go to Definition (`F12`) across locals, globals, classes, and imported files; Cmd/Ctrl-click `import "path"` links; Outline, breadcrumbs, and Go to Symbol for functions, classes, `on` blocks, top-level variables, and imports. |
| ![Run & Build](https://img.shields.io/badge/Tooling-Run%20%26%20Build-B45309?style=flat&labelColor=1E293B) | Editor title bar & context menus for **Run File**, **Run File with Hot Reload** (`--hot`), **Build Executable** (`--build`, with `--native`, `--fast`, `--small` flags), and **Lube REPL** (`Shift+Enter` sends selection or line). |
| ![Debug](https://img.shields.io/badge/Debugger-F5%20Breakpoints-B91C1C?style=flat&labelColor=1E293B) | Press `F5` to launch `lube --debug` with your editor margin breakpoints (including conditions, hit counts, and logpoints), pause-line highlighting, live breakpoint edits, and interactive terminal stepping (`n`, `s`, `o`, `c`, `p`, `locals`, `bt`). |

### Snippets

`fn` · `fne` · `fnt` · `lambda` · `fnref` · `if` · `ife` · `elif` · `while` · `for` · `fori` · `fork` · `forr` · `try` · `class` · `on` · `onc` · `onw` · `import` · `printi` · `unsafe`

---

## Finding `lube`

The extension locates `lube` in this order:

1. The `lube.path` setting
2. `lube` on your `PATH` (`make install` puts it in `/usr/local/bin`)
3. *(Trusted workspaces only)* A `lube` binary in the file's directory or a parent directory up to the workspace root—opening the Lube repository after `make` works automatically.

> [!NOTE]
> In untrusted workspaces, the extension never executes a `lube` binary from inside the workspace folder and ignores workspace-scoped `lube.path` settings.

---

## Settings

| Setting | Default | Description |
|---|---|---|
| `lube.path` | `""` | Path to the `lube` executable. |
| `lube.diagnostics.enable` | `true` | Show live diagnostics in the editor (`lube --check`). |
| `lube.diagnostics.onType` | `true` | Check while typing (when `false`, checks on open and save only). |
| `lube.build.flags` | `[]` | Flags for **Build Executable**: `"--native"`, `"--fast"`, `"--small"`. |

---

## Tasks

Run, hot-reload, and build commands use a `lube` task type you can also configure in `.vscode/tasks.json` (`mode`: `"run"`, `"hot"`, or `"build"`):

```json
{
  "type": "lube",
  "file": "examples/life.lube",
  "mode": "build",
  "flags": ["--native", "--fast"],
  "output": "dist/life",
  "problemMatcher": ["$lube"],
  "label": "build life (native)"
}
```

---

## Debugging Notes

**Debug File** (`F5`) drives Lube's built-in terminal debugger (`lube --debug`):

- A breakpoint can have a condition **or** a hit count (if both are set, the condition is kept).
- Breakpoints in files whose filename contains a space cannot be passed to `lube --debug` (spaces in parent folders are fine).
- Debugger commands are sent at the `(lube)` prompt; while the program is running, terminal input goes to `input()`.

---

## Development

```sh
npm install        # test-only dependencies (the packaged extension has zero runtime deps)
npm test           # analysis, TextMate grammar, and stand-in VS Code API tests (49 tests)
npm run sync       # compare keywords, built-ins, types & all 19 plugins with ../lube/src ($LUBE_SRC)
npm run gen        # regenerate lib/plugins.generated.json from ../lube/src/plugins + ../lube/lube
npm run package    # package lube-lang-<version>.vsix
code --install-extension lube-lang-0.8.2.vsix
```

| File | Role |
|---|---|
| `extension.js` | VS Code providers (diagnostics, hover, completion, signatures, definitions, outline), commands, tasks, REPL |
| `lib/analysis.js` | Tolerant tokenizer (mirroring `src/lexer.c`) and scope analyzer |
| `lib/builtins.js` | Keywords, types, built-ins, and curated plugin docs (`fs`, `net`, `audio`, `gfx`, `gfx3d`, `mem`, `ffi`, `sys`, `sync`, `json`) |
| `lib/plugins.js`, `lib/plugins.generated.json` | Plugin import resolution and generated + `lube`-confirmed metadata for all 19 plugins |
| `lib/check.js`, `lib/packages.js` | `lube --check` runner, error range mapping, and package root discovery |
| `debug.js`, `lib/debugcmd.js` | `lube --debug` pseudoterminal session and breakpoint bridge |
| `syntaxes/` | TextMate grammar (`lube.tmLanguage.json`) and Markdown code-block injection |
| `tools/gen-plugins.js` | Plugin metadata generator (`npm run gen`) |
