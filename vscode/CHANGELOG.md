# Changelog

## 0.8.2

- Lube 0.1.4: hover, completion and signature help for the new `json` package (`json.parse`, `json.stringify`, `json.null`).

## 0.8.1

- Lube 0.1.3: hover, completion and signature help for `Bytes` methods `number`, `wyhash`, `crc32c` and `clear`, and for `fs.read_into(&bytes, file, n, at?)`.
- `npm run gen` knows plugin functions that change their first argument (`api->changer`).

## 0.8.0

- Updated variable keywords from `let`/`var` to `imut`/`mut` across syntax highlighting, analysis, completion, outline, snippets, and tests.
- Added systems-level programming support: `unsafe` keyword & snippet, bitwise operators (`&`, `^`, `~`, `<<`, `>>`, `&=`, `^=`, `<<=`, `>>=`), and 23 bitwise/wrapping/saturating/bit-cast built-ins (`band`, `bor`, `bxor`, `bnot`, `shl`, `shr`, `rotl`, `rotr`, `clz`, `ctz`, `popcount`, `bswap`, `wrapping_*`, `saturating_*`, `bit_cast_*`).
- Added hover, completion, and signature help for the `mem`, `ffi`, `sys`, `sync`, and `web` plugins (generated and confirmed by `lube`, with curated docs for `mem`, `ffi`, `sys`, and `sync`).

## 0.7.2

- `llm` is now confirmed by a built lube too (its members were already right), so every plugin is: `npm run sync` is clean.

## 0.7.1

- `Money`: the type, `m()`, `Money()`, `currency()`, `add_currency()`, the methods `split`, `allocate`, `to`, `round`, `format`, and the properties `amount`, `units`, `currency`, `symbol`, `decimals`.
- A keyword right after a dot is a name (`np.var`, `o.in`), as in lube's lexer now.
- `learn` is now confirmed by a built lube: each model type lists the methods it really has.

## 0.7.0

- The plugins `math`, `cmath`, `statistics`, `random`, `array`, `nn`, `learn` and `llm`: hover, completion and signature help for their functions, types, methods, properties (`a.shape`) and constants (`math.pi`), generated from the interpreter's sources (`npm run gen`) and confirmed by a built `lube`.
- gfx: game controllers (`pad_buttons()`, `win.pads()`, `win.pad(n)`), `win.set_fullscreen`, `win.is_fullscreen`, `win.show_cursor`.
- The `@` operator (matrix product), and indexes such as `x[i, j]`, `x[2..]`, `x[..3]`.

## 0.6.0

- Plugins `fs`, `net`, `audio` and `gfx`: hover, completion and signature help for their functions, types and constructors, whether imported with `.*`, by name, or as an object (`net.tcp_listen(...)`), and for their types' methods.
- `Bytes` (type, conversion, and the methods `pack`, `unpack`, `decode`, `hex`, `slice`), `now()` and `sleep()`.
- `lube.build.flags` (and a task's `flags`) for `lube --build --native`, `--fast` and `--small`.
- `npm run sync` reads `LUBE_BUILTIN` and `LUBE_METHOD` tables and the plugins' registrations.

## 0.5.1

- `on` blocks that watch fields (`on player.hp`, `on this.hp`) and `on` blocks inside functions and methods: their `(old, new)` parameters, the outline, and highlighting.

## 0.5.0

- Debugging: breakpoints can be set in the margin of Lube files, and **Debug File** (F5) runs `lube --debug` in a terminal with them (conditions, hit counts and log messages included), runs to the first one, highlights the paused line in the editor, and passes on breakpoints changed while paused.

## 0.4.0

- Packages: a file that starts with `package a.b.c` is checked from its package root, so its own package imports are found (no more false "cannot find package"). An error inside an imported package names the file and line, with a link to it.
- Highlighting for `package` lines, `import a.b.Name as X`, `import a.b.*`, and `is pkg.Class`; the package line and package imports in the outline.

## 0.3.0

- Isolates and channels: the `Channel` and `Isolate` types, and hover and signature help for `channel`, `send`, `receive`, `try_receive`, `close`, `take`, `spawn`, `cores` and `parallel_map` (and `join` on an Isolate).
- `npm run sync` also reads native tables without the `&` column (src/isolate.c).

## 0.2.0

- `on` blocks: highlighting (`when` only in their header), `(old, new)` parameters in hover and go to definition, and the blocks in the outline. Snippets `on`, `onc`, `onw`.
- Hover and signature help for the reflection built-ins (`class_of`, `fields`, `signature`, `set_field`, ...) and `hot_reload`.
- Commands: Run File with Hot Reload (`lube --hot`) and Build Executable (`lube --build`), also as `lube` tasks with `"mode": "hot"` or `"build"`.
- `slice`'s start is optional. `npm run sync` now finds built-ins in every source file and compares their arguments.

## 0.1.0

First version: highlighting (including Markdown code blocks, type annotations and `#strict`), errors as you type from `lube --check` (with a fallback for older builds), hover, completion, signature help, go to definition, outline, import links, snippets, Run File, and a REPL.
