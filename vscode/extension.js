'use strict';
// Lube for VS Code: errors as you type (`lube --check`, never run), hover,
// completion, signature help, go to definition, outline, import links, and
// commands to run a file or use the REPL.

const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('./lib/analysis');
const { KEYWORDS, TYPES, CONSTANTS, BUILTINS, signature } = require('./lib/builtins');
const { MODES, parseCheckOutput, errorMessage, errorRange } = require('./lib/check');
const P = require('./lib/packages');
const { DebugSession } = require('./debug');
const PL = require('./lib/plugins');
const { PLUGINS } = PL;

const LANG = 'lube';
const SELECTOR = { language: LANG };
const KEYWORD_SET = new Set(KEYWORDS);

let output;
let diagnostics;

function log(message) {
    output.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
}

/* ---------------------------------------------------------------------------
 * Finding the lube executable
 * ------------------------------------------------------------------------- */

function isExecutable(p) {
    try {
        if (!fs.statSync(p).isFile()) return false;
        if (process.platform !== 'win32') fs.accessSync(p, fs.constants.X_OK);
        return true;
    } catch {
        return false;
    }
}

function onPath(name) {
    const names = process.platform === 'win32' && !path.extname(name) ? [name + '.exe', name + '.cmd', name] : [name];
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
        if (!dir) continue;
        for (const n of names) {
            const p = path.join(dir, n);
            if (isExecutable(p)) return p;
        }
    }
    return null;
}

// The lube to use for a file: the lube.path setting; else lube on the PATH;
// else, in a trusted workspace only, a lube executable in the file's folder or
// a parent folder, up to the workspace folder (the repository's own build).
function findLube(fileUri) {
    const folder = fileUri && vscode.workspace.getWorkspaceFolder(fileUri);
    let setting = (vscode.workspace.getConfiguration('lube', fileUri).get('path') || '').trim();
    if (setting) {
        setting = setting.replace(/^~(?=$|[\\/])/, os.homedir());
        if (folder) setting = setting.replace(/\$\{workspaceFolder\}/g, folder.uri.fsPath);
        if (path.isAbsolute(setting)) return isExecutable(setting) ? setting : null;
        if (!/[\\/]/.test(setting)) return onPath(setting);
        if (!folder || !vscode.workspace.isTrusted) return null;
        const p = path.join(folder.uri.fsPath, setting);
        return isExecutable(p) ? p : null;
    }
    const found = onPath('lube');
    if (found) return found;
    if (vscode.workspace.isTrusted && fileUri && fileUri.scheme === 'file') {
        const exe = process.platform === 'win32' ? 'lube.exe' : 'lube';
        let dir = path.dirname(fileUri.fsPath);
        const stop = folder ? folder.uri.fsPath : dir;
        for (;;) {
            const p = path.join(dir, exe);
            if (isExecutable(p)) return p;
            const parent = path.dirname(dir);
            if (dir === stop || parent === dir) break;
            dir = parent;
        }
    }
    return null;
}

// A file to look for lube from when there is no Lube editor open.
function contextUri() {
    const editor = vscode.window.activeTextEditor;
    if (editor && editor.document.languageId === LANG) return editor.document.uri;
    const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
    return folder ? vscode.Uri.joinPath(folder.uri, 'main.lube') : undefined;
}

let missingShown = false;
function reportMissing(always) {
    if (missingShown && !always) return;
    missingShown = true;
    const message = vscode.workspace.isTrusted
        ? 'Lube: cannot find the lube executable. Put it on your PATH or set "lube.path".'
        : 'Lube: cannot find lube on your PATH. In a folder you haven\'t trusted, the extension won\'t run a lube from inside the folder: trust the folder, or set "lube.path" in your user settings.';
    vscode.window.showWarningMessage(message, 'Open Settings').then((choice) => {
        if (choice) vscode.commands.executeCommand('workbench.action.openSettings', 'lube.path');
    });
}

/* ---------------------------------------------------------------------------
 * Analysis cache and imports
 * ------------------------------------------------------------------------- */

const docCache = new Map();   // uri -> {version, a}
const diskCache = new Map();  // path -> {mtime, size, a}

function analysisOf(doc) {
    const key = doc.uri.toString();
    const cached = docCache.get(key);
    if (cached && cached.version === doc.version) return cached.a;
    const a = A.analyze(doc.getText());
    docCache.set(key, { version: doc.version, a });
    return a;
}

function analysisOfFile(file) {
    const open = vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && d.uri.fsPath === file);
    if (open) return analysisOf(open);
    let stat;
    try {
        stat = fs.statSync(file);
        if (!stat.isFile()) return null;
    } catch {
        return null;
    }
    const cached = diskCache.get(file);
    if (cached && cached.mtime === stat.mtimeMs && cached.size === stat.size) return cached.a;
    let text;
    try {
        text = fs.readFileSync(file, 'utf8');
    } catch {
        return null;
    }
    const a = A.analyze(text);
    diskCache.set(file, { mtime: stat.mtimeMs, size: stat.size, a });
    return a;
}

// Where `import "rel"` in `fromFile` looks, as the interpreter does it:
// relative to the importing file, adding .lube when the last part has no dot.
function resolveImport(fromFile, rel) {
    let p = rel.startsWith('/') ? rel : path.join(path.dirname(fromFile), rel);
    if (!path.basename(rel).includes('.')) p += '.lube';
    return p;
}

// Declarations of the files a document imports, and theirs: the top-level
// ones, plus class members when `members` is set.
function importedGlobals(doc, members = false) {
    if (doc.uri.scheme !== 'file') return [];
    const out = [];
    const seen = new Set([doc.uri.fsPath]);
    const visit = (file, a, depth) => {
        if (depth > 8) return;
        for (const imp of a.imports) {
            const target = resolveImport(file, imp.path);
            if (seen.has(target)) continue;
            seen.add(target);
            const ia = analysisOfFile(target);
            if (!ia) continue;
            for (const d of ia.decls) {
                if (d.global || (members && d.className)) out.push({ decl: d, a: ia, uri: vscode.Uri.file(target) });
            }
            visit(target, ia, depth + 1);
        }
    };
    visit(doc.uri.fsPath, analysisOf(doc), 0);
    return out;
}

const isCallable = (d) => d.kind === 'fn' || !!d.params;
const isMethod = (d) => d.kind === 'fn' && d.className && !d.ctor;
const hasDocComment = (d) => d.kind === 'class' || d.kind === 'fn' || d.kind === 'imut' || d.kind === 'mut';

// Functions that can be called method style (x.f()), and class methods and fields.
function memberCandidates(doc) {
    const a = analysisOf(doc);
    const here = a.decls.filter((d) => (d.global && isCallable(d)) || isMethod(d) || d.field).map((d) => ({ decl: d, a, uri: doc.uri }));
    const there = importedGlobals(doc, true).filter((g) => isCallable(g.decl) ? !g.decl.ctor : g.decl.field)
        .map((g) => ({ ...g, imported: true }));
    return [...here, ...there];
}

// The identifier before the dot in front of `start` (`fs` in fs.open), or null.
function receiverName(text, start) {
    let p = start - 1;
    while (p >= 0 && (text[p] === ' ' || text[p] === '\t')) p--;
    if (text[p] !== '.' || text[p - 1] === '.') return null;
    p--;
    while (p >= 0 && (text[p] === ' ' || text[p] === '\t')) p--;
    const id = A.identAt(text, p);
    return id && id.end === p + 1 ? id.name : null;
}

// What the identifier refers to: {decl, a, uri}, {builtin}, {type}, {constant},
// {plugin: member}, {pluginObject: name}, {methods, builtin?} or null.
function resolveName(doc, ident) {
    const a = analysisOf(doc);
    const scope = PL.pluginScope(a);
    const { member, call } = A.memberInfo(a.text, ident.start, ident.end);
    if (member) {
        // fs.open, net.Socket: a member of a plugin imported as an object
        const recv = receiverName(a.text, ident.start);
        const recvDecl = recv && A.findDefinition(a, ident.start, recv);
        if (recv && scope.objects.has(recv) && (!recvDecl || recvDecl.kind === 'import')) {  // not shadowed by a local
            const m = PL.member(scope.objects.get(recv), ident.name);
            return m ? { plugin: m, viaObject: true } : null;
        }
        const named = memberCandidates(doc).filter((m) => m.decl.name === ident.name);
        if (call) {
            // x.f(...): a class method, or a function called method style with x first
            const m = named.find((m) => isMethod(m.decl)) || named.find((m) => isCallable(m.decl));
            if (m) return m;
            // a method of Bytes or of a plugin's type, or a built-in called method style
            const methods = PL.methodsNamed(ident.name, scope.used);
            if (methods.length) return { methods, builtin: BUILTINS[ident.name] };
            return BUILTINS[ident.name] ? { builtin: BUILTINS[ident.name] } : null;
        }
        const field = named.find((m) => m.decl.field);  // x.name: a class field (object fields are unknown)
        if (field) return field;
        const props = PL.propertiesNamed(ident.name, scope.used);  // or a plugin type's property: a.shape
        return props.length ? { methods: props } : null;
    }
    const d = A.findDefinition(a, ident.start, ident.name);
    if (d && d.kind === 'import') {
        if (scope.objects.has(d.name) && d.importPath.split('.')[0] === scope.objects.get(d.name)) return { pluginObject: scope.objects.get(d.name), decl: d, a, uri: doc.uri };
        if (scope.bare.has(d.name)) return { plugin: scope.bare.get(d.name) };
    }
    if (d) return { decl: d, a, uri: doc.uri };
    const g = importedGlobals(doc).find((g) => g.decl.name === ident.name);
    if (g) return g;
    if (scope.bare.has(ident.name)) return { plugin: scope.bare.get(ident.name) };
    if (BUILTINS[ident.name]) return { builtin: BUILTINS[ident.name] };
    if (TYPES[ident.name]) return { type: ident.name };
    if (CONSTANTS[ident.name]) return { constant: ident.name };
    return null;
}

function positionIn(a, off) {
    const line = A.lineOf(a, off);
    return new vscode.Position(line, off - a.lineStarts[line]);
}

function rangeIn(a, start, end) {
    return new vscode.Range(positionIn(a, start), positionIn(a, end));
}

function identUnder(doc, pos) {
    const a = analysisOf(doc);
    const off = doc.offsetAt(pos);
    if (A.contextAt(a, off) !== 'code') return null;
    const ident = A.identAt(a.text, off);
    if (!ident || KEYWORD_SET.has(ident.name)) return null;
    return ident;
}

/* ---------------------------------------------------------------------------
 * Diagnostics
 * ------------------------------------------------------------------------- */

const checks = new Map();  // uri -> {timer, child, gen}

function checkState(key) {
    let s = checks.get(key);
    if (!s) checks.set(key, (s = { gen: 0 }));
    return s;
}

function scheduleCheck(doc, delay) {
    if (doc.languageId !== LANG) return;
    const st = checkState(doc.uri.toString());
    clearTimeout(st.timer);
    st.timer = setTimeout(() => {
        st.timer = undefined;
        runCheck(doc);
    }, delay);
}

function checkAllOpen() {
    for (const doc of vscode.workspace.textDocuments) scheduleCheck(doc, 0);
}

function importDiagnostics(doc) {
    if (doc.uri.scheme !== 'file') return [];
    const a = analysisOf(doc);
    const out = [];
    for (const imp of a.imports) {
        const target = resolveImport(doc.uri.fsPath, imp.path);
        if (fs.existsSync(target)) continue;
        const d = new vscode.Diagnostic(
            rangeIn(a, imp.start, imp.end),
            `cannot import '${imp.path}': ${path.basename(target)} not found next to this file`,
            vscode.DiagnosticSeverity.Warning,
        );
        d.source = 'lube';
        out.push(d);
    }
    return out;
}

// The folder packages are found from for a document (see lib/packages.js).
function packageRootOf(doc) {
    const pkg = analysisOf(doc).packageLine;
    return P.packageRoot(doc.uri.fsPath, pkg && pkg.name);
}

// Executables known to lack `--check` (older builds), with their mtime so a
// rebuilt lube is tried again.
const noCheckFlag = new Map();

function checkMode(exe) {
    let mtime = 0;
    try {
        mtime = fs.statSync(exe).mtimeMs;
    } catch {
        // checked again when it runs
    }
    return noCheckFlag.get(exe) === mtime ? 'prefix' : 'check';
}

function rememberNoCheckFlag(exe) {
    try {
        noCheckFlag.set(exe, fs.statSync(exe).mtimeMs);
    } catch {
        noCheckFlag.set(exe, 0);
    }
}

function runCheck(doc) {
    if (doc.isClosed) return;
    const key = doc.uri.toString();
    const st = checkState(key);
    if (!vscode.workspace.getConfiguration('lube', doc.uri).get('diagnostics.enable', true)) {
        diagnostics.delete(doc.uri);
        return;
    }
    const fromImports = importDiagnostics(doc);
    const exe = findLube(doc.uri);
    if (!exe) {
        diagnostics.set(doc.uri, fromImports);
        reportMissing(false);
        return;
    }
    const gen = ++st.gen;
    if (st.child) st.child.kill();
    const text = doc.getText();
    // lube --check - finds packages from its working directory: the package
    // root for a file in a package, else the file's own folder
    const cwd = doc.uri.scheme === 'file' ? packageRootOf(doc) : os.homedir();
    const mode = checkMode(exe);
    let child;
    try {
        child = cp.spawn(exe, MODES[mode].args, { cwd, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    } catch (err) {
        log(`could not start ${exe}: ${err.message}`);
        return;
    }
    st.child = child;
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
        if (stderr.length < 65536) stderr += chunk;
    });
    const timer = setTimeout(() => {
        log(`checking ${doc.uri.fsPath} took more than 5 seconds; stopped it`);
        child.kill();
    }, 5000);
    child.on('error', (err) => log(`could not run ${exe}: ${err.message}`));
    child.on('close', (code) => {
        clearTimeout(timer);
        if (st.child === child) st.child = undefined;
        if (gen !== st.gen || doc.isClosed) return;  // a newer check replaced this one
        const result = parseCheckOutput(stderr, code, mode);
        if (result.status === 'unsupported') {
            log(`${exe} has no --check option (an older build); checking with the prefix method instead`);
            rememberNoCheckFlag(exe);
            runCheck(doc);
            return;
        }
        if (result.status === 'unknown') {
            if (code !== null) log(`unexpected result from ${exe} (exit ${code}):\n${stderr.trim()}`);
            return;
        }
        const list = [...fromImports];
        if (result.status === 'error') {
            const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
            const r = errorRange(lines, result.error, MODES[mode].prefixBytes);
            const d = new vscode.Diagnostic(
                new vscode.Range(r.line, r.start, r.line, r.end),
                errorMessage(result),
                vscode.DiagnosticSeverity.Error,
            );
            d.source = 'lube';
            if (result.error.kind !== 'error') d.code = result.error.kind;
            // errors lube found first in other files (an imported package's)
            d.relatedInformation = result.related.map((e) => {
                const at = new vscode.Position(Math.max(0, e.line - 1), Math.max(0, e.col - 1));
                return new vscode.DiagnosticRelatedInformation(
                    new vscode.Location(vscode.Uri.file(path.resolve(cwd, e.path)), new vscode.Range(at, at)), e.message);
            });
            list.unshift(d);
        }
        diagnostics.set(doc.uri, list);
    });
    child.stdin.on('error', () => {});  // lube may exit before reading everything
    child.stdin.end(MODES[mode].input(text));
}

function forgetDocument(doc) {
    const key = doc.uri.toString();
    const st = checks.get(key);
    if (st) {
        clearTimeout(st.timer);
        if (st.child) st.child.kill();
        checks.delete(key);
    }
    docCache.delete(key);
    diagnostics.delete(doc.uri);
}

/* ---------------------------------------------------------------------------
 * Hover, definition, completion, signature help
 * ------------------------------------------------------------------------- */

function declMarkdown(md, r, fromDoc) {
    const d = r.decl;
    md.appendCodeblock(A.declSignature(r.a, d), 'lube');
    if (d.kind === 'param' && d.owner) {
        md.appendMarkdown(`Parameter of \`${d.owner}\`${d.ref ? ': changes the caller\'s variable (`&`).' : '.'}\n\n`);
    }
    if (d.className) {
        const what = d.ctor ? 'Constructor' : d.field ? 'Field' : 'Method';
        md.appendMarkdown(`${what} of class \`${d.className}\`.\n\n`);
    }
    if (hasDocComment(d)) {
        const comment = A.docComment(r.a, d);
        if (comment) md.appendMarkdown(comment);
    }
    if (fromDoc && r.uri.toString() !== fromDoc.uri.toString()) {
        md.appendMarkdown(`\n\n*Imported from ${path.basename(r.uri.fsPath)}*`);
    }
}

function builtinMarkdown(md, b) {
    md.appendCodeblock(b.signatures.map((s) => s.label).join('\n'), 'lube');
    md.appendMarkdown(b.doc);
    if (TYPES[b.name]) md.appendMarkdown('\n\n' + TYPES[b.name]);
    if (b.signatures[0].params.length && b.signatures[0].params[0].startsWith('&')) {
        md.appendMarkdown(`\n\nMethod style passes the first argument automatically: \`x.${b.name}(...)\`.`);
    }
}

const codeList = (names) => names.map((n) => `\`${n}\``).join(', ');

function pluginMarkdown(md, m) {
    if (m.kind === 'function') {
        md.appendCodeblock(PL.memberSignatures(m).map((s) => s.label).join('\n'), 'lube');
        md.appendMarkdown(m.doc || PLUGINS[m.plugin].doc);
    } else if (m.kind === 'constant') {
        md.appendCodeblock(`(constant) ${m.plugin}.${m.name}`, 'lube');
        if (m.doc) md.appendMarkdown(m.doc);
    } else {
        md.appendCodeblock([`class ${m.name}`, ...(m.ctor ? PL.memberSignatures(m).map((s) => s.label) : [])].join('\n'), 'lube');
        md.appendMarkdown([m.doc, m.ctor && m.ctor[1]].filter(Boolean).join('\n\n'));
        const methods = Object.keys(m.methods), props = Object.keys(m.properties || {});
        if (methods.length) md.appendMarkdown(`\n\nMethods: ${codeList(methods)}.`);
        if (props.length) md.appendMarkdown(`\n\nProperties: ${codeList(props)}.`);
        if (m.ops && m.ops.length) md.appendMarkdown(`\n\nOperators: ${codeList(m.ops)}.`);
    }
    md.appendMarkdown(`\n\n*From the plugin \`${m.plugin}\`*`);
}

function hoverFor(r, doc) {
    const md = new vscode.MarkdownString();
    if (r.plugin) pluginMarkdown(md, r.plugin);
    else if (r.pluginObject) {
        const p = PLUGINS[r.pluginObject];
        md.appendCodeblock(`(plugin) ${r.pluginObject}`, 'lube');
        md.appendMarkdown(p.doc);
        for (const [what, names] of [['Functions', Object.keys(p.functions)], ['Types', Object.keys(p.types)], ['Constants', Object.keys(p.constants)]]) {
            if (names.length) md.appendMarkdown(`\n\n${what}: ${codeList(names)}.`);
        }
    } else if (r.methods) {
        // a method on a value whose type isn't known here: every one by that name
        const sigs = r.methods.flatMap((m) => (m.property ? [`${m.owner}.${m.name}  (property)`] : PL.memberSignatures(m).map((s) => s.label)));
        if (r.builtin) sigs.push(...r.builtin.signatures.map((s) => s.label));
        md.appendCodeblock(sigs.join('\n'), 'lube');
        md.appendMarkdown(r.methods.map((m) => `**${m.owner}**${m.plugin ? ` (plugin \`${m.plugin}\`)` : ''}${m.doc ? ': ' + m.doc : ''}`).join('\n\n'));
        if (r.builtin) md.appendMarkdown(`\n\n**Built-in** \`${r.builtin.name}\`: ${r.builtin.doc}`);
    } else if (r.decl) declMarkdown(md, r, doc);
    else if (r.builtin) builtinMarkdown(md, r.builtin);
    else if (r.type) {
        md.appendCodeblock(`${r.type}  (type)`, 'lube');
        md.appendMarkdown(TYPES[r.type]);
    } else if (r.constant) {
        md.appendCodeblock(r.constant, 'lube');
        md.appendMarkdown(CONSTANTS[r.constant].doc);
    }
    return md;
}

const hoverProvider = {
    provideHover(doc, pos) {
        const ident = identUnder(doc, pos);
        if (!ident) return null;
        const r = resolveName(doc, ident);
        if (!r) return null;
        const a = analysisOf(doc);
        return new vscode.Hover(hoverFor(r, doc), rangeIn(a, ident.start, ident.end));
    },
};

const definitionProvider = {
    provideDefinition(doc, pos) {
        const a = analysisOf(doc);
        const off = doc.offsetAt(pos);
        // on an import's path: the imported file
        const imp = a.imports.find((i) => off > i.start && off < i.end);
        if (imp && doc.uri.scheme === 'file') {
            const target = resolveImport(doc.uri.fsPath, imp.path);
            return fs.existsSync(target) ? new vscode.Location(vscode.Uri.file(target), new vscode.Position(0, 0)) : null;
        }
        const ident = identUnder(doc, pos);
        if (!ident) return null;
        const r = resolveName(doc, ident);
        if (!r || !r.decl) return null;
        return new vscode.Location(r.uri, rangeIn(r.a, r.decl.start, r.decl.end));
    },
};

const linkProvider = {
    provideDocumentLinks(doc) {
        if (doc.uri.scheme !== 'file') return [];
        const a = analysisOf(doc);
        const links = [];
        for (const imp of a.imports) {
            const target = resolveImport(doc.uri.fsPath, imp.path);
            if (!fs.existsSync(target)) continue;
            const link = new vscode.DocumentLink(rangeIn(a, imp.start + 1, imp.end - 1), vscode.Uri.file(target));
            link.tooltip = `Open ${path.basename(target)}`;
            links.push(link);
        }
        return links;
    },
};

function declKind(d, method) {
    const K = vscode.CompletionItemKind;
    if (d.kind === 'class') return K.Class;
    if (d.field) return K.Field;
    if (isCallable(d)) return method || d.className ? K.Method : K.Function;
    return d.kind === 'imut' ? K.Constant : K.Variable;
}

function declItem(r, method) {
    const item = new vscode.CompletionItem(r.decl.name, declKind(r.decl, method));
    item.detail = A.declSignature(r.a, r.decl) + (r.decl.className ? `  (${r.decl.className})` : '');
    const md = new vscode.MarkdownString();
    const comment = hasDocComment(r.decl) ? A.docComment(r.a, r.decl) : '';
    if (comment) md.appendMarkdown(comment);
    if (r.imported) md.appendMarkdown(`${comment ? '\n\n' : ''}*Imported from ${path.basename(r.uri.fsPath)}*`);
    if (md.value) item.documentation = md;
    item.sortText = '0' + r.decl.name;
    return item;
}

function pluginItem(m) {
    const K = vscode.CompletionItemKind;
    const item = new vscode.CompletionItem(m.name, m.kind === 'type' ? K.Class : m.kind === 'constant' ? K.Constant : K.Function);
    item.detail = m.kind === 'type' ? `class ${m.name} (plugin ${m.plugin})` : m.kind === 'constant' ? `${m.plugin}.${m.name}`
        : `${PL.memberSignatures(m)[0].label}  (plugin ${m.plugin})`;
    if (m.doc) item.documentation = new vscode.MarkdownString(m.doc);
    item.sortText = '0' + m.name;
    return item;
}

function methodItem(m) {
    const item = new vscode.CompletionItem(m.name, m.property ? vscode.CompletionItemKind.Property : vscode.CompletionItemKind.Method);
    item.detail = m.property ? `${m.owner}.${m.name}  (property)` : PL.memberSignatures(m)[0].label;
    if (m.doc) item.documentation = new vscode.MarkdownString(m.doc);
    item.sortText = '0' + m.name;
    return item;
}

function builtinItem(b, kind) {
    const item = new vscode.CompletionItem(b.name, kind);
    item.detail = b.signatures.map((s) => s.label).join('  |  ');
    item.documentation = new vscode.MarkdownString(b.doc);
    item.sortText = '1' + b.name;
    return item;
}

const completionProvider = {
    provideCompletionItems(doc, pos) {
        const a = analysisOf(doc);
        const off = doc.offsetAt(pos);
        if (A.contextAt(a, off) !== 'code') return undefined;
        const text = a.text;
        let s = off;
        while (s > 0 && /[A-Za-z0-9_\u0080-￿]/.test(text[s - 1])) s--;
        if (s < off && /[0-9]/.test(text[s])) return undefined;  // in a number
        let p = s - 1;
        while (p >= 0 && (text[p] === ' ' || text[p] === '\t')) p--;
        const member = p >= 0 && text[p] === '.' && text[p - 1] !== '.';

        const K = vscode.CompletionItemKind;
        const items = [];
        const seen = new Set();
        const add = (item) => {
            const label = typeof item.label === 'string' ? item.label : item.label.label;
            if (seen.has(label)) return;
            seen.add(label);
            items.push(item);
        };
        const imported = importedGlobals(doc).map((g) => ({ ...g, imported: true }));

        const scope = PL.pluginScope(a);
        if (member) {
            // fs.: the members of a plugin imported as an object
            const recv = receiverName(text, s);
            const recvDecl = recv && A.findDefinition(a, s, recv);
            if (recv && scope.objects.has(recv) && (!recvDecl || recvDecl.kind === 'import')) {
                for (const m of PL.members(scope.objects.get(recv))) add(pluginItem(m));
                return items;
            }
            // class methods and fields, methods of Bytes and of plugin types,
            // and functions (x.f(...) calls f(x, ...))
            for (const m of memberCandidates(doc)) add(declItem(m, true));
            for (const m of PL.allMembers(scope.used)) add(methodItem(m));
            for (const b of Object.values(BUILTINS)) if (!TYPES[b.name]) add(builtinItem(b, K.Method));
            return items;
        }

        for (const d of A.visibleDecls(a, off)) add(declItem({ decl: d, a, uri: doc.uri }, false));
        for (const g of imported) add(declItem(g, false));
        for (const m of scope.bare.values()) add(pluginItem(m));
        for (const [binding, plugin] of scope.objects) {
            const item = new vscode.CompletionItem(binding, K.Module);
            item.detail = `plugin ${plugin}`;
            item.documentation = new vscode.MarkdownString(PLUGINS[plugin].doc);
            add(item);
        }
        for (const b of Object.values(BUILTINS)) if (!TYPES[b.name]) add(builtinItem(b, K.Function));
        for (const [name, c] of Object.entries(CONSTANTS)) {
            const item = new vscode.CompletionItem(name, c.kind === 'constant' ? K.Constant : K.Variable);
            item.documentation = new vscode.MarkdownString(c.doc);
            item.sortText = '1' + name;
            add(item);
        }
        for (const [name, docText] of Object.entries(TYPES)) {
            const item = new vscode.CompletionItem(name, K.Class);
            item.detail = BUILTINS[name] ? BUILTINS[name].signatures[0].label : 'type';
            item.documentation = new vscode.MarkdownString(docText);
            item.sortText = '2' + name;
            add(item);
        }
        for (const k of KEYWORDS) {
            if (k === 'nil') continue;  // reserved only to explain that Lube has no nil
            const item = new vscode.CompletionItem(k, K.Keyword);
            item.sortText = '2' + k;
            add(item);
        }
        return items;
    },
};

const signatureProvider = {
    provideSignatureHelp(doc, pos) {
        const a = analysisOf(doc);
        const off = doc.offsetAt(pos);
        if (A.contextAt(a, off) !== 'code') return null;
        const call = A.callAt(a, off);
        if (!call) return null;
        const r = resolveName(doc, { name: call.name, start: call.nameStart, end: call.nameStart + call.name.length });
        if (!r) return null;
        let sigs;
        // how many arguments the call passes before the ones written: x.f(a)
        // and x | f(a) pass x first, except a plugin object's member (fs.open)
        // and a method's own receiver
        const implicit = call.style === 'call' || r.viaObject ? 0 : 1;
        if (r.plugin) {
            if (r.plugin.kind === 'constant') return null;
            const doc = r.plugin.kind === 'type' && r.plugin.ctor ? r.plugin.ctor[1] : r.plugin.doc;
            sigs = PL.memberSignatures(r.plugin).map((s) => ({ ...s, doc, skip: r.viaObject ? 0 : implicit }));
        } else if (r.methods) {
            sigs = r.methods.filter((m) => !m.property).flatMap((m) => PL.memberSignatures(m).map((s) => ({ ...s, doc: `**${m.owner}**${m.doc ? ': ' + m.doc : ''}`, skip: 0 })));
            if (r.builtin) sigs.push(...r.builtin.signatures.map((s) => ({ ...s, doc: r.builtin.doc, skip: implicit })));
        } else if (r.decl && r.decl.kind === 'class') {
            // Dog(...) calls the constructor (with no constructor: no arguments)
            const ctor = r.a.decls.find((d) => d.ctor && d.className === r.decl.name);
            const s = signature(r.decl.name, ctor ? ctor.params.map(A.paramText) : []);
            sigs = [{ ...s, doc: A.docComment(r.a, r.decl) }];
        } else if (r.decl && r.decl.params) {
            const s = signature(r.decl.name, r.decl.params.map(A.paramText), r.decl.returnType);
            const comment = r.decl.kind !== 'param' ? A.docComment(r.a, r.decl) : '';
            sigs = [{ ...s, doc: comment }];
        } else if (r.builtin) {
            sigs = r.builtin.signatures.map((s) => ({ ...s, doc: r.builtin.doc }));
        } else {
            return null;
        }
        if (!sigs.length) return null;
        const argOf = (s) => call.arg + (s.skip === undefined ? implicit : s.skip);
        const paramOf = (s) => (s.variadic ? Math.min(argOf(s), s.params.length - 1) : argOf(s));
        const help = new vscode.SignatureHelp();
        help.signatures = sigs.map((s) => {
            const info = new vscode.SignatureInformation(s.label, s.doc ? new vscode.MarkdownString(s.doc) : undefined);
            info.parameters = s.offsets.map((o) => new vscode.ParameterInformation(o));
            info.activeParameter = paramOf(s);
            return info;
        });
        let active = sigs.findIndex((s) => s.variadic || argOf(s) < s.params.length);
        if (active < 0) active = sigs.length - 1;
        help.activeSignature = active;
        help.activeParameter = paramOf(sigs[active]);
        return help;
    },
};

/* ---------------------------------------------------------------------------
 * Outline
 * ------------------------------------------------------------------------- */

const symbolProvider = {
    provideDocumentSymbols(doc) {
        const a = analysisOf(doc);
        const S = vscode.SymbolKind;
        const entries = [];
        for (const d of a.decls) {
            const callable = isCallable(d);
            const container = callable || d.kind === 'class';
            const shown = d.kind === 'class' || d.kind === 'fn' || d.field ||
                ((d.kind === 'imut' || d.kind === 'mut') && (d.global || callable));
            if (!shown) continue;
            let end = d.declEnd;
            if (!container) end = doc.lineAt(positionIn(a, d.declStart).line).range.end;
            const range = new vscode.Range(positionIn(a, d.declStart), end instanceof vscode.Position ? end : positionIn(a, end));
            let detail = callable ? `(${d.params.map(A.paramText).join(', ')})${d.returnType ? ': ' + d.returnType : ''}` : d.kind;
            let kind = callable ? S.Function : d.kind === 'imut' ? S.Constant : S.Variable;
            if (d.kind === 'class') { kind = S.Class; detail = d.parent ? `extends ${d.parent}` : ''; }
            else if (d.ctor) kind = S.Constructor;
            else if (isMethod(d)) kind = S.Method;
            else if (d.field) kind = S.Field;
            const sym = new vscode.DocumentSymbol(d.name, detail, kind, range, rangeIn(a, d.start, d.end));
            entries.push({ start: d.declStart, end: container ? d.declEnd : d.end, callable: container, sym });
        }
        for (const imp of a.imports) {
            const r = rangeIn(a, imp.start, imp.end);
            entries.push({ start: imp.start, end: imp.end, callable: false, sym: new vscode.DocumentSymbol(imp.path, 'import', S.Module, r, r) });
        }
        if (a.packageLine) {
            const r = rangeIn(a, a.packageLine.start, a.packageLine.end);
            entries.push({ start: a.packageLine.start, end: a.packageLine.end, callable: false, sym: new vscode.DocumentSymbol(a.packageLine.name, 'package', S.Package, r, r) });
        }
        for (const imp of a.packageImports) {
            const r = rangeIn(a, imp.start, imp.end);
            const name = imp.path + (imp.alias ? ` as ${imp.alias.name}` : '');
            entries.push({ start: imp.start, end: imp.end, callable: false, sym: new vscode.DocumentSymbol(name, 'import', S.Module, r, r) });
        }
        for (const on of a.reactions) {
            const params = on.params.length ? `(${on.params.map(A.paramText).join(', ')})` : '';
            const detail = [params, on.whenText ? `when ${on.whenText}` : ''].filter(Boolean).join(' ');
            const sym = new vscode.DocumentSymbol(on.label, detail, S.Event, rangeIn(a, on.start, on.end), rangeIn(a, on.nameStart, on.nameEnd));
            entries.push({ start: on.start, end: on.end, callable: true, sym });
        }
        entries.sort((x, y) => x.start - y.start);
        const roots = [];
        const open = [];  // enclosing functions
        for (const e of entries) {
            while (open.length && e.start >= open[open.length - 1].end) open.pop();
            (open.length ? open[open.length - 1].sym.children : roots).push(e.sym);
            if (e.callable) open.push(e);
        }
        return roots;
    },
};

/* ---------------------------------------------------------------------------
 * Running
 * ------------------------------------------------------------------------- */

function makeTask(definition, scope, name, exe, args, cwd) {
    const task = new vscode.Task(definition, scope, name, 'lube', new vscode.ProcessExecution(exe, args, { cwd }), ['$lube']);
    task.presentationOptions = {
        reveal: vscode.TaskRevealKind.Always,
        focus: true,  // so the program can read input
        clear: true,
        panel: vscode.TaskPanelKind.Dedicated,
        showReuseMessage: false,
    };
    return task;
}

function shellQuote(s) {
    if (/^[\w@%+=:,./-]+$/.test(s)) return s;
    if (process.platform === 'win32') return `"${s.replace(/"/g, '""')}"`;
    return `'${s.replace(/'/g, `'\\''`)}'`;
}

let runTerminal;

// lube's arguments for each mode: run a file, run it with hot reload
// (`lube --hot`), or build it into a standalone executable (`lube --build`).
function lubeArgs(mode, file, args = [], output, flags = []) {
    if (mode === 'hot') return ['--hot', file, ...args];
    if (mode === 'build') return ['--build', ...flags, file, '-o', output];
    return [file, ...args];
}

// Where Build Executable writes: next to the source, named after it.
function buildOutput(file) {
    return path.join(path.dirname(file), path.basename(file, '.lube') + (process.platform === 'win32' ? '.exe' : ''));
}

const approvedOutputs = new Set();  // existing files the user agreed to replace this session

async function runFile(uri, mode = 'run') {
    let doc;
    if (uri instanceof vscode.Uri) doc = await vscode.workspace.openTextDocument(uri);
    else doc = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
    if (!doc || doc.languageId !== LANG) {
        vscode.window.showWarningMessage(`Lube: open a .lube file to ${mode === 'build' ? 'build' : 'run'} it.`);
        return;
    }
    if (mode !== 'run' && doc.uri.scheme !== 'file') {
        vscode.window.showWarningMessage(`Lube: save the file first (${mode === 'hot' ? 'hot reload watches it on disk' : 'a build reads it from disk'}).`);
        return;
    }
    const exe = findLube(doc.uri);
    if (!exe) {
        reportMissing(true);
        return;
    }
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const shown = (cwd, p) => {
        const rel = path.relative(cwd, p);
        return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : p;
    };
    let args, cwd, name, output;
    if (doc.uri.scheme === 'file') {
        if (doc.isDirty && !(await doc.save())) return;
        cwd = folder ? folder.uri.fsPath : path.dirname(doc.uri.fsPath);
        name = path.basename(doc.uri.fsPath) + (mode === 'hot' ? ' (hot reload)' : mode === 'build' ? ' (build)' : '');
        if (mode === 'build') {
            output = buildOutput(doc.uri.fsPath);
            if (fs.existsSync(output) && !approvedOutputs.has(output)) {
                const choice = await vscode.window.showWarningMessage(
                    `Lube: ${shown(cwd, output)} already exists. Replace it with the built program?`, { modal: true }, 'Replace');
                if (choice !== 'Replace') return;
                approvedOutputs.add(output);
            }
        }
        const flags = vscode.workspace.getConfiguration('lube', doc.uri).get('build.flags', []);
        args = lubeArgs(mode, shown(cwd, doc.uri.fsPath), [], output && shown(cwd, output), flags);
    } else {
        cwd = folder ? folder.uri.fsPath : os.homedir();
        args = ['-e', doc.getText()];
        name = 'untitled';
    }

    if (folder) {
        const def = { type: 'lube', file: mode === 'run' ? args[0] : args[args.indexOf('-o') > 0 ? args.indexOf('-o') - 1 : 1] };
        if (mode !== 'run') def.mode = mode;
        if (output) def.output = output;
        await vscode.tasks.executeTask(makeTask(def, folder, name, exe, args, cwd));
        return;
    }
    // No workspace folder (tasks need one): run it in a terminal instead.
    if (!runTerminal || runTerminal.exitStatus !== undefined) {
        runTerminal = vscode.window.createTerminal({ name: 'Lube', cwd });
    }
    runTerminal.show(false);
    runTerminal.sendText([exe, ...args].map(shellQuote).join(' '));
}

// Debug File: `lube --debug` in a terminal, with the editor's breakpoints.
async function debugFile(uri) {
    let doc;
    if (uri instanceof vscode.Uri) doc = await vscode.workspace.openTextDocument(uri);
    else doc = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
    if (!doc || doc.languageId !== LANG) {
        vscode.window.showWarningMessage('Lube: open a .lube file to debug it.');
        return undefined;
    }
    if (doc.uri.scheme !== 'file') {
        vscode.window.showWarningMessage('Lube: save the file first (the debugger reads it from disk).');
        return undefined;
    }
    if (doc.isDirty && !(await doc.save())) return undefined;
    const exe = findLube(doc.uri);
    if (!exe) {
        reportMissing(true);
        return undefined;
    }
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const cwd = folder ? folder.uri.fsPath : path.dirname(doc.uri.fsPath);
    const rel = path.relative(cwd, doc.uri.fsPath);
    const file = rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : doc.uri.fsPath;
    const session = new DebugSession({ exe, file, cwd, name: `Lube Debug: ${path.basename(doc.uri.fsPath)}`, log });
    session.terminal.show();
    return session;
}

// After a successful build, say where the program is.
function onTaskEnd(e) {
    const def = e.execution.task.definition;
    if (def.type !== 'lube' || def.mode !== 'build' || e.exitCode !== 0 || !def.output) return;
    vscode.window.showInformationMessage(`Lube: built ${def.output}`, 'Reveal').then((choice) => {
        if (choice) vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(def.output));
    });
}

const taskProvider = {
    provideTasks() {
        return [];
    },
    resolveTask(task) {
        const def = task.definition;
        const folder = task.scope && typeof task.scope === 'object' ? task.scope : undefined;
        if (!def.file || !folder) return undefined;
        const file = path.isAbsolute(def.file) ? def.file : path.join(folder.uri.fsPath, def.file);
        const exe = findLube(vscode.Uri.file(file)) || 'lube';
        const mode = def.mode === 'hot' || def.mode === 'build' ? def.mode : 'run';
        const output = def.output || buildOutput(def.file);
        return makeTask(def, folder, task.name, exe, lubeArgs(mode, def.file, def.args || [], output, def.flags || []), folder.uri.fsPath);
    },
};

/* ---------------------------------------------------------------------------
 * REPL
 * ------------------------------------------------------------------------- */

let repl;

function startRepl(focus = true) {
    if (repl && repl.exitStatus === undefined) {
        repl.show(!focus);
        return repl;
    }
    const uri = contextUri();
    const exe = findLube(uri);
    if (!exe) {
        reportMissing(true);
        return undefined;
    }
    const folder = uri && vscode.workspace.getWorkspaceFolder(uri);
    const cwd = folder ? folder.uri.fsPath : uri && uri.scheme === 'file' ? path.dirname(uri.fsPath) : os.homedir();
    repl = vscode.window.createTerminal({ name: 'Lube REPL', shellPath: exe, cwd, iconPath: new vscode.ThemeIcon('terminal') });
    repl.show(!focus);
    return repl;
}

function sendToRepl() {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== LANG) return;
    const sel = editor.selection;
    const text = sel.isEmpty ? editor.document.lineAt(sel.active.line).text : editor.document.getText(sel);
    const terminal = startRepl(false);
    if (!terminal) return;
    terminal.sendText(text.replace(/\r\n/g, '\n'), true);
    if (sel.isEmpty) {
        // like a notebook: move on to the next line
        const next = Math.min(sel.active.line + 1, editor.document.lineCount - 1);
        const p = new vscode.Position(next, editor.document.lineAt(next).firstNonWhitespaceCharacterIndex);
        editor.selection = new vscode.Selection(p, p);
        editor.revealRange(new vscode.Range(p, p));
    }
}

/* ---------------------------------------------------------------------------
 * Activation
 * ------------------------------------------------------------------------- */

function activate(context) {
    output = vscode.window.createOutputChannel('Lube');
    diagnostics = vscode.languages.createDiagnosticCollection('lube');
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.lube', false, true, false);

    context.subscriptions.push(
        output,
        diagnostics,
        watcher,
        vscode.languages.registerHoverProvider(SELECTOR, hoverProvider),
        vscode.languages.registerDefinitionProvider(SELECTOR, definitionProvider),
        vscode.languages.registerDocumentLinkProvider(SELECTOR, linkProvider),
        vscode.languages.registerCompletionItemProvider(SELECTOR, completionProvider, '.'),
        vscode.languages.registerSignatureHelpProvider(SELECTOR, signatureProvider, '(', ','),
        vscode.languages.registerDocumentSymbolProvider(SELECTOR, symbolProvider),
        vscode.tasks.registerTaskProvider('lube', taskProvider),
        vscode.commands.registerCommand('lube.runFile', (uri) => runFile(uri, 'run')),
        vscode.commands.registerCommand('lube.runFileHot', (uri) => runFile(uri, 'hot')),
        vscode.commands.registerCommand('lube.buildFile', (uri) => runFile(uri, 'build')),
        vscode.commands.registerCommand('lube.debugFile', debugFile),
        vscode.tasks.onDidEndTaskProcess(onTaskEnd),
        vscode.commands.registerCommand('lube.startRepl', () => startRepl(true)),
        vscode.commands.registerCommand('lube.sendToRepl', sendToRepl),
        vscode.workspace.onDidOpenTextDocument((doc) => scheduleCheck(doc, 0)),
        vscode.workspace.onDidChangeTextDocument((e) => {
            if (e.contentChanges.length === 0) return;
            const onType = vscode.workspace.getConfiguration('lube', e.document.uri).get('diagnostics.onType', true);
            if (onType) scheduleCheck(e.document, 300);
        }),
        vscode.workspace.onDidSaveTextDocument((doc) => scheduleCheck(doc, 0)),
        vscode.workspace.onDidCloseTextDocument(forgetDocument),
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (!e.affectsConfiguration('lube')) return;
            missingShown = false;
            checkAllOpen();
        }),
        vscode.workspace.onDidGrantWorkspaceTrust(() => {
            missingShown = false;
            checkAllOpen();
        }),
        watcher.onDidCreate(checkAllOpen),
        watcher.onDidDelete(checkAllOpen),
        vscode.window.onDidCloseTerminal((t) => {
            if (t === repl) repl = undefined;
            if (t === runTerminal) runTerminal = undefined;
        }),
    );
    checkAllOpen();
}

function deactivate() {
    for (const st of checks.values()) {
        clearTimeout(st.timer);
        if (st.child) st.child.kill();
    }
    checks.clear();
}

module.exports = { activate, deactivate };
