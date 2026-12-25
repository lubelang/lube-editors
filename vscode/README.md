# Lube for VS Code

Language support for Lube, the general-purpose and systems programming language with value semantics, no garbage collector, native compilation, and explicit `unsafe` systems programming.

## Features

- **Syntax highlighting** for `.lube` files and for ```` ```lube ```` code blocks in Markdown: `imut`/`mut` bindings, `unsafe { ... }` blocks, bitwise operators (`&`, `^`, `~`, `<<`, `>>`, `&=`, `^=`, `<<=`, `>>=`), string interpolation (`"hi {name}"`, including nested strings and braces), `&` parameters, type annotations (`fn scale(by: Number): Bool`), the `#strict` directive, `on` blocks (with `when` highlighted only there), the `|` pipe, ranges, sized integers, classes, and `nil` marked as an error (Lube has no nil).
- **Errors as you type.** Each file is checked by the real `lube --check`, so the errors are exactly the interpreter's: syntax errors, `#strict` rules, and the mistakes it catches before a program starts (changing an `imut`, `return` outside a function, a closure changing a captured variable, and so on). **Your code is never run while you edit.** `lube` reports one error at a time, so the editor shows the first one. Imports that point to a missing file get a warning.
- **Hover** for your functions (with their parameter and return types), variables, parameters and classes, using the `#` comment above a declaration as its documentation, and for every built-in, including bitwise/wrapping/saturating/bit-cast operations, reflection (`fields`, `signature`, ...) and isolates and channels (`spawn`, `send`, `parallel_map`, ...).
- **Plugins** (`fs`, `net`, `audio`, `gfx`, `math`, `cmath`, `statistics`, `random`, `array`, `nn`, `learn`, `llm`, `web`, `mem`, `ffi`, `sys`, `sync`), **Bytes** and **Money**: hover, completion and signature help for what `import mem.*`, `import sys` (then `sys.run(...)`) or `import sync.AtomicInt` bring in, and for methods such as `f.read()`, `sock.send(data)`, `win.draw(img, x, y)`, `buf.get_u32(0)` and `b.pack("u16be", n)`. Also their constants (`math.pi`, `sys.SIGTERM`) and their types' properties (`a.shape`, `S.size`). A method's receiver type isn't known in the editor, so a name several types share (`close`) shows each of them.
- **Completion** for names in scope, imported functions, built-ins, types and keywords. After `.` it offers class methods and fields, and every function you can call method style (`xs.push(4)`, `acct.deposit(50)`).
- **Signature help** while typing arguments, aware that `x.f(a)` and `x | f(a)` pass `x` first.
- **Go to Definition** (F12) for locals, globals, class members and names from imported files. Ctrl/Cmd-click an `import "path"` to open the file.
- **Outline**, breadcrumbs and Go to Symbol: functions, classes with their fields, constructor and methods, `on` blocks, top-level variables, and imports.
- **Run File** (▶ in the editor title bar, or the editor and explorer context menus). It runs `lube` on the file as a VS Code task, so the program can read input, and runtime errors such as `division by zero` show up in the Problems panel.
- **Debug File** (**F5** in a Lube file, or in the ▶ dropdown). Click in the margin to set breakpoints, then press F5. It runs `lube --debug` in a terminal and passes it your breakpoints, including conditions, hit counts and log messages, then runs to the first one. The line where the program is paused is highlighted in the editor. Type debugger commands in the terminal: `n` (next line), `s` (step in), `o` (step out), `c` (continue), `p expr`, `locals`, `bt`, `h` for all of them. Breakpoints you add or remove while paused are passed on. Ctrl-C pauses a running program, `q` quits, and Ctrl-D lets the program run on without the debugger.
- **Run File with Hot Reload** (in the ▶ dropdown) runs `lube --hot`: save an edit and the running program picks it up.
- **Build Executable** (in the ▶ dropdown) runs `lube --build` and writes a standalone program next to the file, named after it. It asks before replacing an existing file.
- **Lube REPL**: *Lube: Start REPL*, and **Shift+Enter** to send the selection (or the current line) to it.
- **Snippets**: `fn`, `fne`, `fnt` (typed), `lambda`, `if`, `ife`, `elif`, `while`, `for`, `fori`, `fork`, `forr`, `try`, `class`, `on`, `onc` (old, new), `onw` (with `when`), `import`, `printi`, `fnref`, `unsafe`.

## Debugging notes

Debug File drives the interpreter's terminal debugger (`lube --debug`); VS Code's own debugging panels (Variables, Watch, Call Stack) need a debug adapter, which `lube` doesn't have yet. Until then:

- A breakpoint can have a condition or a hit count, not both; with both, the condition is kept (the terminal says so).
- A breakpoint in a file whose name has a space in it can't be passed to the debugger (it reads the file name up to the first space); folders with spaces are fine.
- Commands are only sent at the `(lube)` prompt: while the program runs, what you type goes to the program (`input()`).

## Finding `lube`

The extension uses, in this order:

1. the `lube.path` setting;
2. `lube` on your `PATH` (`make install` puts it in `/usr/local/bin`);
3. in a trusted folder only, a `lube` executable in the file's folder or one of its parents up to the workspace folder. So opening the Lube repository after `make` just works.

In a folder you haven't trusted, the extension never runs a `lube` from inside that folder, and it ignores a `lube.path` set in the folder's own settings.

## Settings

| setting | default | |
|---|---|---|
| `lube.path` | `""` | Path to the `lube` executable. |
| `lube.diagnostics.enable` | `true` | Show errors in the editor. |
| `lube.diagnostics.onType` | `true` | Check while typing; when off, only on open and save. |
| `lube.build.flags` | `[]` | Options for Build Executable: `--native`, `--fast`, `--small`. |

## Tasks

The run and build commands use a task of type `lube`, which you can also put in `.vscode/tasks.json`. `mode` is `run` (the default), `hot`, or `build` (with an optional `output`, and `flags` such as `["--small"]`):

```json
{
  "type": "lube",
  "file": "examples/guess.lube",
  "args": ["easy"],
  "problemMatcher": ["$lube"],
  "label": "run guess"
},
{
  "type": "lube",
  "file": "examples/life.lube",
  "mode": "build",
  "output": "dist/life",
  "problemMatcher": ["$lube"],
  "label": "build life"
}
```

## How errors are found without running anything

The extension sends the editor's text to `lube --check -`, which lexes, parses and resolves the program without running it. It exits 0 when the program is fine, or 65 with the error. Unsaved changes and untitled files are checked too. Like `lube` itself, the check covers one file: imported files are checked when you open them.

Older `lube` builds have no `--check`. For those, the extension falls back to sending the text to `lube -` with `throw "__lube_vscode_check__"; ` added in front of the first line. `lube` resolves a whole program before running any of it, so an error is still reported. Otherwise the `throw` is the first statement that runs, so `lube` stops before reaching any of your code. (`throw` is a keyword, so no program can redefine it.) This fallback can't handle `#strict` files, because the directive must come first. Rebuild `lube` to get `--check`.

## Development

```sh
npm install        # test dependencies only (the extension itself has none)
npm test           # analysis, grammar, and the extension against a stand-in vscode API;
                   # also checks real files when ../lube/lube or $LUBE exists
npm run sync       # compare keywords, built-ins, type names and plugins with ../lube/src ($LUBE_SRC)
npm run gen        # regenerate lib/plugins.generated.json from ../lube/src/plugins (and ../lube/lube)
npm run package    # build lube-lang-<version>.vsix
code --install-extension lube-lang-0.8.0.vsix
```

Bump the version in `package.json` for each package you install: VS Code only offers to restart extensions when the version changes, and otherwise keeps running the old copy until the window reloads.

Plugins come from `npm run gen`, which reads every plugin in `../lube/src/plugins` and asks the built `lube` to confirm each type's methods; `lib/builtins.js`'s hand-written `PLUGINS` entries (docs for `fs`, `net`, `audio`, `gfx`) take precedence. A plugin that isn't built yet is read from its sources only. Its methods may then be too many (a type made in a loop gets every method the loop can add), and functions without a doc comment get generic parameter names.

When the language changes, `npm run sync` lists what the extension is missing: keywords, type names, built-ins (`LUBE_BUILTIN`), methods of built-in types (`LUBE_METHOD`), and the plugins' functions, types, constructors and methods, with their numbers of arguments. The lists live in `lib/builtins.js`, and the grammar's built-in function names in `syntaxes/lube.tmLanguage.json` (a test keeps the two in step).

| file | role |
|---|---|
| `extension.js` | VS Code glue: diagnostics, providers, commands, tasks, REPL |
| `lib/analysis.js` | Tokenizer (follows `src/lexer.c`) and scope analysis |
| `debug.js`, `lib/debugcmd.js` | Debug File: the terminal session around `lube --debug`, and turning breakpoints into its commands |
| `tools/gen-plugins.js`, `lib/plugins.generated.json` | What each plugin registers, read from its C sources (functions, types, methods, properties, constants, operators; parameter names and docs from its comments) and confirmed by a built `lube` (`methods(pkg.Type)`) |
| `lib/plugins.js` | What a file's imports bring in from the plugins, and the methods of plugin types and Bytes |
| `lib/packages.js` | Finding packages on disk, and the folder a package file is checked from |
| `lib/check.js` | Checking with `lube --check` (or the prefix fallback) and reading `lube`'s errors |
| `lib/builtins.js` | Keywords, types and built-ins, with their docs and signatures |
| `syntaxes/` | TextMate grammar, and the Markdown code-block injection |
