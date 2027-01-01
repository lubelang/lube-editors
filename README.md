<div align="center">

# Lube Editors

**Official editor integrations for the [Lube](https://github.com/lubelang/lube) programming language.**

<p>
  <img src="https://img.shields.io/badge/VS%20Code-v0.8.2-1D4ED8?style=for-the-badge&labelColor=1E293B&logo=visualstudiocode&logoColor=white" alt="VS Code v0.8.2" />&nbsp;
  <img src="https://img.shields.io/badge/Diagnostics-lube%20----check-047857?style=for-the-badge&labelColor=1E293B" alt="Live lube --check" />&nbsp;
  <img src="https://img.shields.io/badge/Plugins-All%2019%20Supported-6D28D9?style=for-the-badge&labelColor=1E293B" alt="All 19 Plugins" />&nbsp;
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-4338CA?style=for-the-badge&labelColor=1E293B" alt="MIT License" /></a>
</p>

[Lube Language](https://github.com/lubelang/lube) · [VS Code Extension](vscode/README.md) · [Changelog](vscode/CHANGELOG.md) · [License](LICENSE)

</div>

---

## Supported Editors

| Editor | Folder | Highlights |
|---|---|---|
| ![VS Code](https://img.shields.io/badge/VS%20Code-1D4ED8?style=flat&logo=visualstudiocode&logoColor=white) | **[`vscode/`](vscode/)** | TextMate highlighting (`.lube` & Markdown ` ```lube `), live `lube --check` diagnostics as you type, hover docs, completion, signature help, Go to Definition, outline, snippets, tasks (`--hot`, `--build --native`), REPL, and `lube --debug` breakpoint integration. |

---

## Language & Plugin Coverage

The VS Code extension stays automatically synchronized with [lubelang/lube](https://github.com/lubelang/lube) via `npm run sync` (zero drift across all 29 keywords, 147 built-ins, 21 types, and all 19 built-in plugins):

- **Core syntax:** `imut`/`mut`, `unsafe { ... }`, bitwise operators (`&`, `^`, `~`, `<<`, `>>`, `&=`, `^=`, `<<=`, `>>=`), sized integers (`int8..uint64`), type annotations, `#strict`, `on` reactivity, components, classes, pipes (`|`), ranges, string interpolation, `Bytes`, and `Money`.
- **Systems plugins:** [![mem](https://img.shields.io/badge/mem-Raw%20Memory-B91C1C?style=flat&labelColor=1E293B)](https://github.com/lubelang/lube/blob/main/docs/systems.md) &nbsp;[![ffi](https://img.shields.io/badge/ffi-C%20ABI-C2410C?style=flat&labelColor=1E293B)](https://github.com/lubelang/lube/blob/main/docs/systems.md) &nbsp;[![sys](https://img.shields.io/badge/sys-POSIX%20%26%20OS-B45309?style=flat&labelColor=1E293B)](https://github.com/lubelang/lube/blob/main/docs/systems.md) &nbsp;[![sync](https://img.shields.io/badge/sync-Atomics%20%26%20Locks-BE185D?style=flat&labelColor=1E293B)](https://github.com/lubelang/lube/blob/main/docs/systems.md)
- **Standard & AI plugins:** ![fs](https://img.shields.io/badge/fs-1D4ED8?style=flat) &nbsp;![net](https://img.shields.io/badge/net-1E40AF?style=flat) &nbsp;![json](https://img.shields.io/badge/json-0E7490?style=flat) &nbsp;![audio](https://img.shields.io/badge/audio-0369A1?style=flat) &nbsp;![gfx](https://img.shields.io/badge/gfx-0E7490?style=flat) &nbsp;![gfx3d](https://img.shields.io/badge/gfx3d-0284C7?style=flat) &nbsp;![web](https://img.shields.io/badge/web-0F766E?style=flat) &nbsp;![math](https://img.shields.io/badge/math-047857?style=flat) &nbsp;![cmath](https://img.shields.io/badge/cmath-065F46?style=flat) &nbsp;![statistics](https://img.shields.io/badge/statistics-15803D?style=flat) &nbsp;![random](https://img.shields.io/badge/random-166534?style=flat) &nbsp;![array](https://img.shields.io/badge/array-6D28D9?style=flat) &nbsp;![nn](https://img.shields.io/badge/nn-5B21B6?style=flat) &nbsp;![learn](https://img.shields.io/badge/learn-7E22CE?style=flat) &nbsp;![llm](https://img.shields.io/badge/llm-9D174D?style=flat)

---

## Install & Build (VS Code)

```sh
git clone https://github.com/lubelang/lube-editors.git
cd lube-editors/vscode
npm install
npm run package
code --install-extension lube-lang-0.8.2.vsix
```

### Verify & Develop

```sh
cd lube-editors/vscode
npm run gen         # regenerate plugin metadata from ../lube/src or ../../lube/src ($LUBE_SRC)
npm run sync        # verify zero drift against Lube's C sources
npm test            # run grammar, analysis, and end-to-end extension tests (49 tests)
```

See [vscode/README.md](vscode/README.md) for all settings, keyboard shortcuts, debugger notes, and task definitions.

---

## License

Licensed under the [MIT License](LICENSE).
