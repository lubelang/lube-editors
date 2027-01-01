'use strict';
// Drives extension.js against a small stand-in for the `vscode` API: hover,
// definition, completion, signature help, outline, links, and the diagnostics
// path end to end with a real lube (when one is found).
//
//   node test/extension.test.js        (LUBE=/path/to/lube to choose the executable)

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

/* ---------------- a minimal vscode ---------------- */

class Position {
    constructor(line, character) { this.line = line; this.character = character; }
}
class Range {
    constructor(a, b, c, d) {
        if (a instanceof Position) { this.start = a; this.end = b; }
        else { this.start = new Position(a, b); this.end = new Position(c, d); }
    }
}
class Selection extends Range {
    constructor(a, b) { super(a, b); this.active = b; this.isEmpty = a.line === b.line && a.character === b.character; }
}
class MarkdownString {
    constructor(v = '') { this.value = v; }
    appendMarkdown(s) { this.value += s; return this; }
    appendCodeblock(s, lang) { this.value += '\n```' + lang + '\n' + s + '\n```\n'; return this; }
}
const enumOf = () => new Proxy({}, { get: (_, k) => k });
const disposable = { dispose() {} };
const event = () => disposable;

const providers = {};
const commands = {};
const decorations = [];  // [file, line] of each stop highlighted
class EventEmitter {
    constructor() { this.listeners = []; this.event = (fn) => { this.listeners.push(fn); return { dispose: () => { this.listeners = this.listeners.filter((l) => l !== fn); } }; }; }
    fire(v) { for (const l of [...this.listeners]) l(v); }
}
const breakpointsChanged = new EventEmitter();
const diagnosticsSet = new Map();
const config = { 'diagnostics.enable': true, 'diagnostics.onType': true, path: process.env.LUBE || '' };
let warnings = [];

const vscode = {
    Position, Range, Selection, MarkdownString,
    Location: class { constructor(uri, range) { this.uri = uri; this.range = range; } },
    Hover: class { constructor(contents, range) { this.contents = contents; this.range = range; } },
    CompletionItem: class { constructor(label, kind) { this.label = label; this.kind = kind; } },
    SignatureHelp: class { constructor() { this.signatures = []; } },
    SignatureInformation: class { constructor(label, doc) { this.label = label; this.documentation = doc; this.parameters = []; } },
    ParameterInformation: class { constructor(label) { this.label = label; } },
    DocumentSymbol: class {
        constructor(name, detail, kind, range, selectionRange) {
            Object.assign(this, { name, detail, kind, range, selectionRange, children: [] });
        }
    },
    Diagnostic: class { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } },
    DiagnosticRelatedInformation: class { constructor(location, message) { this.location = location; this.message = message; } },
    DocumentLink: class { constructor(range, target) { this.range = range; this.target = target; } },
    ThemeIcon: class { constructor(id) { this.id = id; } },
    ThemeColor: class { constructor(id) { this.id = id; } },
    EventEmitter,
    SourceBreakpoint: class {
        constructor(location, enabled = true, condition, hitCondition, logMessage) {
            Object.assign(this, { location, enabled, condition, hitCondition, logMessage, id: String(Math.random()) });
        }
    },
    TextEditorRevealType: enumOf(),
    debug: { breakpoints: [], onDidChangeBreakpoints: breakpointsChanged.event },
    Task: class { constructor(...args) { this.args = args; } },
    ProcessExecution: class { constructor(...args) { this.args = args; } },
    CompletionItemKind: enumOf(), SymbolKind: enumOf(), DiagnosticSeverity: enumOf(),
    TaskRevealKind: enumOf(), TaskPanelKind: enumOf(), TaskScope: enumOf(),
    Uri: class Uri {
        static file(p) { return Object.assign(new Uri(), { scheme: 'file', fsPath: p, path: p, toString: () => 'file://' + p }); }
        static joinPath(u, ...parts) { return Uri.file(path.join(u.fsPath, ...parts)); }
    },
    workspace: {
        isTrusted: true,
        workspaceFolders: undefined,
        textDocuments: [],
        getConfiguration: () => ({ get: (k, d) => (k in config ? config[k] : d) }),
        getWorkspaceFolder: () => undefined,
        createFileSystemWatcher: () => ({ onDidCreate: event, onDidDelete: event, dispose() {} }),
        onDidOpenTextDocument: event, onDidChangeTextDocument: event, onDidSaveTextDocument: event,
        onDidCloseTextDocument: event, onDidChangeConfiguration: event, onDidGrantWorkspaceTrust: event,
        openTextDocument: async (uri) => ({ uri }),
    },
    languages: {
        createDiagnosticCollection: () => ({
            set: (uri, list) => diagnosticsSet.set(uri.toString(), list),
            delete: (uri) => diagnosticsSet.delete(uri.toString()),
            dispose() {},
        }),
        registerHoverProvider: (_, p) => ((providers.hover = p), disposable),
        registerDefinitionProvider: (_, p) => ((providers.definition = p), disposable),
        registerDocumentLinkProvider: (_, p) => ((providers.links = p), disposable),
        registerCompletionItemProvider: (_, p) => ((providers.completion = p), disposable),
        registerSignatureHelpProvider: (_, p) => ((providers.signature = p), disposable),
        registerDocumentSymbolProvider: (_, p) => ((providers.symbols = p), disposable),
    },
    window: {
        createOutputChannel: () => ({ appendLine: (s) => process.env.VERBOSE && console.log('  [log]', s), dispose() {} }),
        showWarningMessage: (m) => { warnings.push(m); return Promise.resolve(undefined); },
        onDidCloseTerminal: event,
        activeTextEditor: undefined,
        visibleTextEditors: [],
        createTerminal: (opts) => ({ ...opts, show() {} }),
        createTextEditorDecorationType: () => ({}),
        showTextDocument: async (doc) => ({
            setDecorations: (_, ranges) => { if (ranges.length) decorations.push([doc.uri.fsPath, ranges[0].start.line + 1]); },
            revealRange() {},
        }),
    },
    commands: { registerCommand: (id, fn) => ((commands[id] = fn), disposable), executeCommand: () => Promise.resolve() },
    tasks: { registerTaskProvider: (_, p) => ((providers.task = p), disposable), onDidEndTaskProcess: event },
};

const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
    return request === 'vscode' ? 'vscode' : resolve.call(this, request, ...rest);
};
require.cache.vscode = { id: 'vscode', filename: 'vscode', loaded: true, exports: vscode };

function makeDoc(file, text) {
    const lines = text.split('\n');
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
    const doc = {
        uri: vscode.Uri.file(file), languageId: 'lube', version: 1, isClosed: false, isDirty: false,
        lineCount: lines.length,
        getText: () => text,
        offsetAt: (p) => starts[p.line] + p.character,
        positionAt: (off) => {
            let l = 0;
            while (l + 1 < starts.length && starts[l + 1] <= off) l++;
            return new Position(l, off - starts[l]);
        },
        lineAt: (l) => ({
            text: lines[l], range: new Range(l, 0, l, lines[l].length),
            firstNonWhitespaceCharacterIndex: lines[l].search(/\S|$/),
        }),
    };
    return doc;
}

/* ---------------- fixtures ---------------- */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lube-ext-'));
fs.writeFileSync(path.join(dir, 'vector.lube'), '# A 2D vector.\nfn vec(x, y) => {x: x, y: y}\nfn vec_len(&v) => sqrt(v.x * v.x + v.y * v.y)\n');
const MAIN = `import "vector"
import "missing"

# Greets someone.
fn greet(name, greeting = "Hello") {
  imut message = "{greeting}, {name}!"
  return message
}

class Dog extends Animal {
  mut sound = "woof"
  constructor(name) { this.name = name }
  fn speak(times) => this.sound
}

imut v = vec(3, 4)
print(greet("ada"), v.vec_len(), len("x"))
imut d = Dog("rex")
d.speak(2)
mut level = 1
on level (old, new) when new > old { print(old, new) }
xs.push(
`;
const mainFile = path.join(dir, 'main.lube');
fs.writeFileSync(mainFile, MAIN);
const doc = makeDoc(mainFile, MAIN);
const posOf = (needle, delta = 0, nth = 0) => {
    let i = -1;
    for (let k = 0; k <= nth; k++) i = MAIN.indexOf(needle, i + 1);
    assert.ok(i >= 0, `no '${needle}'`);
    return doc.positionAt(i + delta);
};

/* ---------------- tests ---------------- */

const ext = require('../extension.js');
const context = { subscriptions: [] };
ext.activate(context);

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('hover: user function with doc comment', () => {
    const h = providers.hover.provideHover(doc, posOf('greet("ada")', 1));
    assert.ok(h.contents.value.includes('fn greet(name, greeting = "Hello")'), h.contents.value);
    assert.ok(h.contents.value.includes('Greets someone.'), h.contents.value);
});

test('hover: built-in, imported function, method, local, nothing in strings', () => {
    let h = providers.hover.provideHover(doc, posOf('len("x")', 1));
    assert.ok(h.contents.value.includes('len(x)'), h.contents.value);
    h = providers.hover.provideHover(doc, posOf('vec(3', 1));
    assert.ok(h.contents.value.includes('fn vec(x, y)') && h.contents.value.includes('Imported from vector.lube'), h.contents.value);
    h = providers.hover.provideHover(doc, posOf('vec_len()', 2));
    assert.ok(h.contents.value.includes('fn vec_len(&v)'), h.contents.value);
    h = providers.hover.provideHover(doc, posOf('speak(2)', 1));
    assert.ok(h.contents.value.includes('Method of class `Dog`'), h.contents.value);
    h = providers.hover.provideHover(doc, posOf('return message', 8));
    assert.ok(h.contents.value.includes('imut message = "{greeting}, {name}!"'), h.contents.value);
    h = providers.hover.provideHover(doc, posOf('{name}!', 2));
    assert.ok(h.contents.value.includes('(parameter) name'), h.contents.value);
    assert.strictEqual(providers.hover.provideHover(doc, posOf('Greets', 2)), null);
    assert.strictEqual(providers.hover.provideHover(doc, posOf(', {name}', 0)), null);
});

test('definition: local, imported, import path', () => {
    let loc = providers.definition.provideDefinition(doc, posOf('greet("ada")', 1));
    assert.strictEqual(loc.uri.fsPath, mainFile);
    assert.deepStrictEqual(loc.range.start, posOf('greet(name', 0));
    loc = providers.definition.provideDefinition(doc, posOf('vec(3', 0));
    assert.strictEqual(loc.uri.fsPath, path.join(dir, 'vector.lube'));
    assert.deepStrictEqual(loc.range.start, new Position(1, 3));
    loc = providers.definition.provideDefinition(doc, posOf('"vector"', 2));
    assert.strictEqual(loc.uri.fsPath, path.join(dir, 'vector.lube'));
    loc = providers.definition.provideDefinition(doc, posOf('Dog("rex")', 1));
    assert.deepStrictEqual(loc.range.start, posOf('Dog extends'));
});

test('completion: plain and member', () => {
    const plain = providers.completion.provideCompletionItems(doc, posOf('print(greet', 0)).map((i) => i.label);
    for (const n of ['greet', 'v', 'vec', 'vec_len', 'Dog', 'print', 'while', 'String', 'PI']) assert.ok(plain.includes(n), `missing ${n}`);
    assert.ok(!plain.includes('message'), 'a local leaked out of its function');
    assert.ok(!plain.includes('nil'));
    const member = providers.completion.provideCompletionItems(doc, posOf('vec_len()', 0)).map((i) => i.label);
    for (const n of ['vec_len', 'speak', 'sound', 'push', 'upper', 'greet']) assert.ok(member.includes(n), `missing member ${n}`);
    assert.ok(!member.includes('while') && !member.includes('constructor'));
    assert.strictEqual(providers.completion.provideCompletionItems(doc, posOf('Greets', 3)), undefined);
});

test('signature help: user function, constructor, method style built-in', () => {
    let s = providers.signature.provideSignatureHelp(doc, posOf('"ada")', 0));
    assert.strictEqual(s.signatures[0].label, 'greet(name, greeting = "Hello")');
    assert.strictEqual(s.activeParameter, 0);
    s = providers.signature.provideSignatureHelp(doc, posOf('"rex"', 0));
    assert.strictEqual(s.signatures[0].label, 'Dog(name)');
    s = providers.signature.provideSignatureHelp(doc, doc.positionAt(MAIN.length - 1));
    assert.strictEqual(s.signatures[0].label, 'push(&xs, ...items)');
    assert.strictEqual(s.activeParameter, 1);  // xs is passed by the method call
});

test('outline', () => {
    const syms = providers.symbols.provideDocumentSymbols(doc);
    const show = (list) => list.map((s) => s.name + (s.children.length ? `(${show(s.children)})` : '')).join(' ');
    assert.strictEqual(show(syms), 'vector missing greet Dog(sound constructor speak) v d level on level');
    const on = syms.find((s) => s.name === 'on level');
    assert.deepStrictEqual([on.kind, on.detail], ['Event', '(old, new) when new > old']);
    const dog = syms.find((s) => s.name === 'Dog');
    assert.deepStrictEqual([dog.kind, dog.children.map((c) => c.kind).join(' ')], ['Class', 'Field Constructor Method']);
});

test('hover: on block parameters', () => {
    let h = providers.hover.provideHover(doc, posOf('old, new) when', 1));
    assert.ok(h.contents.value.includes('(parameter) old') && h.contents.value.includes('Parameter of `on level`'), h.contents.value);
    h = providers.hover.provideHover(doc, posOf('new > old', 1));
    assert.ok(h.contents.value.includes('(parameter) new'), h.contents.value);
});

test('tasks: run, hot reload and build', () => {
    const folder = { uri: vscode.Uri.file(dir), name: 'w' };
    const resolve = (def) => providers.task.resolveTask({ definition: { type: 'lube', ...def }, scope: folder, name: 't' });
    const argsOf = (t) => t.args[4].args[1];  // Task(def, scope, name, source, ProcessExecution(exe, args, opts))
    const extExe = process.platform === 'win32' ? '.exe' : '';
    assert.deepStrictEqual(argsOf(resolve({ file: 'main.lube', args: ['a'] })), ['main.lube', 'a']);
    assert.deepStrictEqual(argsOf(resolve({ file: 'main.lube', mode: 'hot' })), ['--hot', 'main.lube']);
    assert.deepStrictEqual(argsOf(resolve({ file: 'sub/main.lube', mode: 'build' })), ['--build', 'sub/main.lube', '-o', path.join('sub', 'main' + extExe)]);
    assert.deepStrictEqual(argsOf(resolve({ file: 'main.lube', mode: 'build', output: 'out/app' })), ['--build', 'main.lube', '-o', 'out/app']);
    assert.deepStrictEqual(argsOf(resolve({ file: 'main.lube', mode: 'build', flags: ['--small'] })), ['--build', '--small', 'main.lube', '-o', 'main' + extExe]);
    assert.strictEqual(resolve({ mode: 'hot' }), undefined);
});

test('plugins and Bytes: hover, completion, signature help', () => {
    const src = 'import fs.*\nimport net\nimport audio as sfx\nimport gfx.*\n' +
        'imut f = open("save.bin", "w")\nimut s = net.tcp_listen(7777)\nimut jump = sfx.Sound("jump.wav")\njump.play(0.5)\n' +
        'imut win = window(320, 180)\nwin.draw(img, 1, 2)\nmut b = Bytes()\nb.pack("u8", 7)\nf.close()\nnet.\n';
    const pdoc = makeDoc(path.join(dir, 'plug.lube'), src);
    const at = (needle, delta = 0) => pdoc.positionAt(src.indexOf(needle) + delta);
    const hover = (needle, delta) => providers.hover.provideHover(pdoc, at(needle, delta)).contents.value;
    let h = hover('open(', 1);
    assert.ok(h.includes('open(path, mode?)') && h.includes('plugin `fs`'), h);
    h = hover('tcp_listen', 1);
    assert.ok(h.includes('tcp_listen(port, host?)'), h);
    h = hover('sfx.Sound', 1);
    assert.ok(h.includes('(plugin) audio'), h);
    h = hover('Sound(', 1);
    assert.ok(h.includes('class Sound') && h.includes('Sound(source?, rate?, channels?)'), h);
    h = hover('play(', 1);
    assert.ok(h.includes('Sound.play(volume?, pan?)'), h);
    h = hover('close()', 1);
    assert.ok(['File.close()', 'Socket.close()', 'Window.close()', 'close(ch)'].every((x) => h.includes(x)), h);
    h = hover('pack(', 1);
    assert.ok(h.includes('Bytes.pack(format, value, pos?)'), h);

    const labels = (needle, delta) => providers.completion.provideCompletionItems(pdoc, at(needle, delta)).map((i) => i.label);
    const afterNet = labels('net.\n', 4);
    assert.ok(afterNet.includes('tcp_listen') && afterNet.includes('Socket') && !afterNet.includes('print'), afterNet.join(' '));
    const plain = labels('imut f', 0);
    for (const n of ['open', 'File', 'window', 'rgb', 'net', 'sfx']) assert.ok(plain.includes(n), `missing ${n}`);
    assert.ok(!plain.includes('tcp_listen'), 'net was imported as an object, not with .*');
    const afterDot = labels('win.draw', 4);
    for (const n of ['draw', 'present', 'play', 'pack', 'read_line', 'send']) assert.ok(afterDot.includes(n), `missing method ${n}`);

    const sig = (needle, delta) => providers.signature.provideSignatureHelp(pdoc, at(needle, delta));
    let sh = sig('"save.bin"', 0);
    assert.deepStrictEqual([sh.signatures[0].label, sh.activeParameter], ['open(path, mode?)', 0]);
    sh = sig('7777', 0);
    assert.deepStrictEqual([sh.signatures[0].label, sh.activeParameter], ['tcp_listen(port, host?)', 0]);  // net. passes nothing
    sh = sig('1, 2)', 0);  // win's type isn't known here: an Image's draw or a Window's
    assert.deepStrictEqual(sh.signatures.map((x) => x.label), ['Image.draw(img, x, y, options?)', 'Window.draw(img, x, y, options?)']);
    assert.strictEqual(sh.activeParameter, 1);
    sh = sig('"u8", 7', 6);
    assert.deepStrictEqual([sh.signatures[sh.activeSignature].label, sh.activeParameter], ['Bytes.pack(format, value, pos?)', 1]);
    sh = sig('"jump.wav"', 0);
    assert.strictEqual(sh.signatures[0].label, 'Sound(source?, rate?, channels?)');
});

test('generated plugins: constants, properties, several forms', () => {
    const src = 'import math\nimport array as np\nimport statistics.*\nimut r = math.log(8, 2)\nimut a = np.zeros([2, 2])\nprint(math.pi, a.shape, median([1, 2]))\n';
    const pdoc = makeDoc(path.join(dir, 'sci.lube'), src);
    const at = (needle, delta = 0) => pdoc.positionAt(src.indexOf(needle) + delta);
    const hover = (needle, delta) => providers.hover.provideHover(pdoc, at(needle, delta)).contents.value;
    assert.ok(hover('pi,', 0).includes('(constant) math.pi'), hover('pi,', 0));
    let h = hover('shape', 1);
    assert.ok(h.includes('Array.shape  (property)'), h);
    h = hover('log(8', 1);
    assert.ok(h.includes('log(x)') && h.includes('log(x, base?)'), h);
    h = hover('median', 1);
    assert.ok(h.includes('median(') && h.includes('plugin `statistics`'), h);
    const sh = providers.signature.provideSignatureHelp(pdoc, at('2)\nimut a', 0));
    assert.deepStrictEqual(sh.signatures.map((s) => s.label), ['log(x)', 'log(x, base?)']);
    assert.strictEqual(sh.activeSignature, 1);
    const afterNp = providers.completion.provideCompletionItems(pdoc, at('zeros', 0)).map((i) => i.label);
    assert.ok(afterNp.includes('zeros') && afterNp.includes('Array') && afterNp.includes('pi'), afterNp.slice(0, 10).join(' '));
    const afterDot = providers.completion.provideCompletionItems(pdoc, at('shape', 0)).map((i) => i.label);
    assert.ok(afterDot.includes('shape') && afterDot.includes('reshape'), 'Array members after a dot');
});

test('systems plugins: mem, ffi, sys, sync hover, completion and signature help', () => {
    const src = 'import mem\nimport ffi\nimport sys\nimport sync\nimut p = unsafe { mem.calloc(1, 16) }\nimut a = sync.AtomicInt(0)\nprint(sys.SIGTERM, a.cas(0, 1), wrapping_add(uint8(1), 2))\n';
    const sdoc = makeDoc(path.join(dir, 'sys.lube'), src);
    const at = (needle, delta = 0) => sdoc.positionAt(src.indexOf(needle) + delta);
    const hover = (needle, delta) => providers.hover.provideHover(sdoc, at(needle, delta)).contents.value;
    assert.ok(hover('calloc', 1).includes('calloc(count, size)'), hover('calloc', 1));
    assert.ok(hover('AtomicInt', 1).includes('AtomicInt(init?)'), hover('AtomicInt', 1));
    assert.ok(hover('SIGTERM', 1).includes('(constant) sys.SIGTERM'), hover('SIGTERM', 1));
    assert.ok(hover('cas(', 1).includes('AtomicInt.cas(expected, desired)'), hover('cas(', 1));
    assert.ok(hover('wrapping_add', 1).includes('wrapping_add(a, b)'), hover('wrapping_add', 1));
    const afterMem = providers.completion.provideCompletionItems(sdoc, at('calloc', 0)).map((i) => i.label);
    for (const n of ['alloc', 'calloc', 'Buffer', 'Arena', 'Struct', 'Ptr']) assert.ok(afterMem.includes(n), `missing mem.${n}`);
});

test('json: hover and completion', () => {
    const src = 'import json\nimut user = json.parse("[1]", {comments: true})\nprint(json.stringify(user, 2), user == json.null())\n';
    const jdoc = makeDoc(path.join(dir, 'js.lube'), src);
    const at = (needle, delta = 0) => jdoc.positionAt(src.indexOf(needle) + delta);
    const hover = (needle) => providers.hover.provideHover(jdoc, at(needle, 1)).contents.value;
    assert.ok(hover('parse').includes('parse(text, options?)'), hover('parse'));
    assert.ok(hover('stringify').includes('stringify(value, indent?)'), hover('stringify'));
    assert.ok(hover('null').includes('json.null()'), hover('null'));
    const names = providers.completion.provideCompletionItems(jdoc, at('parse', 0)).map((i) => i.label);
    for (const n of ['parse', 'stringify', 'null']) assert.ok(names.includes(n), `missing json.${n}`);
});

test('Money: builtins, methods and properties', () => {
    const src = 'imut price = m(19.99, "EUR")\nimut parts = price.split(3)\nprint(price.amount, price.format({code: true}))\n';
    const mdoc = makeDoc(path.join(dir, 'money.lube'), src);
    const at = (needle, delta = 0) => mdoc.positionAt(src.indexOf(needle) + delta);
    const hover = (needle, delta) => providers.hover.provideHover(mdoc, at(needle, delta)).contents.value;
    let h = hover('m(19', 0);
    assert.ok(h.includes('m(amount?, currency?)'), h);
    h = hover('split', 1);
    assert.ok(h.includes('Money.split(n)') && h.includes('split(s, sep?)'), h);  // Money's, or the built-in for text
    h = hover('amount', 1);
    assert.ok(h.includes('Money.amount  (property)'), h);
    const sh = providers.signature.provideSignatureHelp(mdoc, at('{code', 0));
    assert.ok(sh.signatures.some((s) => s.label === 'Money.format(options?)'), sh.signatures.map((s) => s.label).join(' | '));
    const afterDot = providers.completion.provideCompletionItems(mdoc, at('amount', 0)).map((i) => i.label);
    for (const n of ['amount', 'units', 'currency', 'allocate', 'to', 'format']) assert.ok(afterDot.includes(n), `missing ${n}`);
});

test('links: only imports that exist', () => {
    const links = providers.links.provideDocumentLinks(doc);
    assert.strictEqual(links.length, 1);
    assert.strictEqual(links[0].target.fsPath, path.join(dir, 'vector.lube'));
});

function findLube() {
    if (process.env.LUBE) return process.env.LUBE;
    for (const p of [path.join(__dirname, '..', '..', 'lube', 'lube'), path.join(__dirname, '..', '..', '..', 'lube', 'lube')]) if (fs.existsSync(p)) return p;
    return null;
}

let version = 1;
async function diagnose(file, text) {
    const d = makeDoc(file, text);
    d.version = ++version;  // a new version, as an edit would give
    diagnosticsSet.delete(d.uri.toString());
    vscode.workspace.textDocuments = [d];
    ext.activate({ subscriptions: [] });  // activation checks every open document
    for (let i = 0; i < 100 && !diagnosticsSet.has(d.uri.toString()); i++) await new Promise((r) => setTimeout(r, 20));
    return diagnosticsSet.get(d.uri.toString());
}

test('diagnostics: errors from lube, missing imports, and nothing runs', async () => {
    const lube = findLube();
    if (!lube) {
        console.log('  (skipped: no lube executable; set LUBE=/path/to/lube)');
        return;
    }
    config.path = lube;
    const marker = path.join(dir, 'ran.txt').replace(/\\/g, '/');
    let list = await diagnose(mainFile, `import "missing"\nwrite_file("${marker}", "x")\nimut a = 1\na = 2\n`);
    assert.ok(list, 'no diagnostics were published');
    assert.deepStrictEqual(list.map((d) => [d.severity, d.range.start.line]), [['Error', 3], ['Warning', 0]]);
    assert.ok(list[0].message.startsWith("cannot change 'a'"), list[0].message);
    assert.deepStrictEqual([list[0].range.start.character, list[0].range.end.character], [0, 1]);
    assert.ok(!fs.existsSync(marker), 'the checked file ran');

    list = await diagnose(path.join(dir, 'ok.lube'), 'print("fine")\n');
    assert.deepStrictEqual(list, []);

    list = await diagnose(path.join(dir, 'bad.lube'), 'imut x = (1 +\n');
    assert.strictEqual(list.length, 1);
    assert.deepStrictEqual([list[0].range.start.line, list[0].range.start.character], [0, 12]);
    assert.strictEqual(list[0].code, 'syntax error');
});

test('diagnostics: #strict files are checked correctly', async () => {
    const lube = findLube();
    if (!lube) return;
    config.path = lube;
    let list = await diagnose(path.join(dir, 'strict.lube'), '#strict\nfn area(w: Number, h: Number): Number => w * h\n');
    assert.deepStrictEqual(list, []);
    list = await diagnose(path.join(dir, 'strict.lube'), '#strict\nfn area(w, h: Number): Number => w * h\n');
    assert.strictEqual(list.length, 1);
    assert.deepStrictEqual([list[0].range.start.line, list[0].range.start.character, list[0].range.end.character], [1, 8, 9]);
});

test('diagnostics: falls back to the prefix method for a lube without --check', async () => {
    const lube = findLube();
    if (!lube || process.platform === 'win32') return;
    const old = path.join(dir, 'old-lube');
    fs.writeFileSync(old, `#!/bin/sh\nif [ "$1" = "--check" ]; then echo "lube: unknown option '--check'" >&2; exit 64; fi\nexec "${lube}" "$@"\n`);
    fs.chmodSync(old, 0o755);
    config.path = old;
    let list = await diagnose(path.join(dir, 'old.lube'), 'imut 5 = 3\n');
    assert.strictEqual(list.length, 1, JSON.stringify(list));
    assert.deepStrictEqual([list[0].range.start.line, list[0].range.start.character, list[0].range.end.character], [0, 5, 6]);
    list = await diagnose(path.join(dir, 'old.lube'), 'print(1)\n');
    assert.deepStrictEqual(list, []);
});

test('diagnostics: package files are checked from the package root', async () => {
    const lube = findLube();
    if (!lube) return;
    config.path = lube;
    const root = path.join(dir, 'proj');
    fs.mkdirSync(path.join(root, 'shapes', 'extra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'shapes', 'point.lube'), 'package shapes\nclass Point {\n  mut x = 0\n}\n');
    const label = 'package shapes.extra\nimport shapes.Point\nfn label(p: Point): str => "({p.x})"\n';
    fs.writeFileSync(path.join(root, 'shapes', 'extra', 'label.lube'), label);
    // a file in package shapes.extra imports shapes: found from proj/, not from proj/shapes/extra/
    let list = await diagnose(path.join(root, 'shapes', 'extra', 'label.lube'), label);
    assert.deepStrictEqual(list.map((d) => d.message), []);
    // a program next to the package
    list = await diagnose(path.join(root, 'main.lube'), 'import shapes.Point\nimport shapes.extra.*\nprint(label(Point()))\n');
    assert.deepStrictEqual(list.map((d) => d.message), []);
    // an error inside the package: named in the message, linked as related information
    fs.writeFileSync(path.join(root, 'shapes', 'broken.lube'), 'package shapes\nimut x = (1 +\n');
    list = await diagnose(path.join(root, 'main.lube'), 'import shapes.Point\nprint(Point())\n');
    assert.strictEqual(list.length, 1);
    assert.ok(/^package shapes has errors: shapes\/broken\.lube:3: /.test(list[0].message), list[0].message);
    assert.strictEqual(list[0].range.start.line, 0);
    assert.strictEqual(list[0].relatedInformation[0].location.uri.fsPath, path.join(root, 'shapes', 'broken.lube'));
    fs.unlinkSync(path.join(root, 'shapes', 'broken.lube'));
});

test('debugging: editor breakpoints go to lube --debug, stops are highlighted', async () => {
    const lube = findLube();
    if (!lube) return;
    config.path = lube;
    const shop = path.join(dir, 'shop.lube');
    const text = 'fn total(items) {\n  mut sum = 0\n  for item in items {\n    sum += item.price * item.qty\n  }\n  return sum\n}\n' +
        'imut cart = [{name: "pen", price: 2, qty: 3}, {name: "book", price: 12, qty: 1}]\nprint("total:", total(cart))\n';
    fs.writeFileSync(shop, text);
    const at = (line) => new vscode.Location(vscode.Uri.file(shop), new Range(line - 1, 0, line - 1, 0));
    vscode.debug.breakpoints = [
        new vscode.SourceBreakpoint(at(4), true, 'item.name == "book"'),
        new vscode.SourceBreakpoint(at(2), false),  // disabled: not sent
    ];
    vscode.window.activeTextEditor = { document: { ...makeDoc(shop, text), isDirty: false } };
    decorations.length = 0;

    const session = await commands['lube.debugFile']();
    let out = '';
    session.terminal.pty.onDidWrite((s) => { out += s; });
    session.terminal.pty.open();
    const waitFor = async (re, what) => {
        for (let i = 0; i < 200 && !re.test(out); i++) await new Promise((r) => setTimeout(r, 10));
        assert.ok(re.test(out), `${what}: ${JSON.stringify(out.slice(-400))}`);
    };
    const type = (s) => session.terminal.pty.handleInput(s);

    // the breakpoint is set, then it runs to it
    await waitFor(/breakpoint 1 at shop\.lube:4 if item\.name == "book"/, 'breakpoint set');
    await waitFor(/at total \(shop\.lube:4\)[\s\S]*\(lube\) $/, 'stopped at line 4');
    assert.ok(!/shop\.lube:2/.test(out), 'the disabled breakpoint was sent');
    await new Promise((r) => setTimeout(r, 30));
    assert.deepStrictEqual(decorations[decorations.length - 1], [shop, 4]);

    // commands typed in the terminal
    type('locals\r');
    await waitFor(/item = \{name: "book", price: 12, qty: 1\}/, 'locals');

    // a breakpoint added while paused is passed on
    const added = new vscode.SourceBreakpoint(at(6), true);
    vscode.debug.breakpoints.push(added);
    breakpointsChanged.fire({ added: [added], removed: [], changed: [] });
    await waitFor(/breakpoint 2 at shop\.lube:6/, 'breakpoint added while paused');
    type('c\r');
    await waitFor(/at total \(shop\.lube:6\)/, 'stopped at line 6');
    type('c\r');
    await waitFor(/total: 18[\s\S]*lube exited with status 0/, 'the program finished');
    vscode.debug.breakpoints = [];
    vscode.window.activeTextEditor = undefined;
});

test('missing lube: one warning, no crash', async () => {
    config.path = '/nonexistent/lube';
    warnings = [];
    const list = await diagnose(path.join(dir, 'x.lube'), 'print(1)\n');
    assert.deepStrictEqual(list, []);
    assert.strictEqual(warnings.length, 1);
});

(async () => {
    let passed = 0, failed = 0;
    for (const { name, fn } of tests) {
        try {
            await fn();
            passed++;
            console.log(`ok   ${name}`);
        } catch (err) {
            failed++;
            console.log(`FAIL ${name}\n     ${String(err.stack || err.message).split("\n").slice(0, 30).join('\n     ')}`);
        }
    }
    ext.deactivate();
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})();
