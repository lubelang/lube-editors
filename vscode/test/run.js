'use strict';
// Tests for the parts that don't need VS Code: the analysis, reading lube's
// error output, the grammar (tokenized with VS Code's TextMate engine), and,
// when a lube executable is found, checking real files end to end.
//
//   npm test                       (LUBE=/path/to/lube to choose the executable)

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const A = require('../lib/analysis');
const { BUILTINS, TYPES } = require('../lib/builtins');
const { PREFIX, MODES, parseCheckOutput, errorMessage, errorRange, byteColumnToIndex } = require('../lib/check');
const P = require('../lib/packages');
const DC = require('../lib/debugcmd');
const PL = require('../lib/plugins');
const GEN = require('../tools/gen-plugins');

let passed = 0, failed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

/* ---------------- analysis ---------------- */

const SAMPLE = `# Adds two numbers.
fn add(a, b = 1) {
  imut total = a + b
  return total
}

imut twice = fn(f, x) => f(f(x))
mut count = 0

fn deposit(&acct, amount) { acct.balance += amount }

for i, item in [1, 2] {
  print("{i}: {item.upper()}")
}

try { risky() } catch err { print(err) }
import "vector"
imut s = "not {a} code # here"
`;

test('tokenizer: interpolation tokens are marked and comments found', () => {
    const toks = A.tokenize('print("x {a + "q{b}"} y") # c\n');
    const interp = toks.filter((t) => t.interp).map((t) => t.value);
    assert.deepStrictEqual(interp, ['a', '+', '"q{b}"', 'b']);
    assert.ok(toks.some((t) => t.type === 'comment' && t.value === '# c'));
});

test('tokenizer: newlines end statements only where lube says', () => {
    const kinds = (src) => A.tokenize(src).filter((t) => t.type === 'newline').length;
    assert.strictEqual(kinds('imut a = 1\nimut b = 2\n'), 2);
    assert.strictEqual(kinds('imut a = [1,\n 2]\n'), 1);           // inside [ ]
    assert.strictEqual(kinds('imut a = xs\n  .map(f)\n'), 1);      // continued by .
    assert.strictEqual(kinds('imut a = xs\n  | f()\n'), 1);        // continued by a pipe
    assert.strictEqual(kinds('imut a = x\n  || y\n'), 1);          // continued by ||
    assert.strictEqual(kinds('imut a = x\n  and y\n'), 1);         // continued by and
    assert.strictEqual(kinds('imut a = 1 +\n 2\n'), 1);            // + can't end a statement
    assert.strictEqual(kinds('imut a = 0..10\n'), 1);
});

test('tokenizer: @ and open ranges in brackets', () => {
    const vals = A.tokenize('a @ b\nx[2.., ..3]\n').filter((t) => t.type === 'punct').map((t) => t.value);
    assert.deepStrictEqual(vals, ['@', '[', '..', ',', '..', ']']);
});

test('tokenizer: a keyword after a dot is a name, and can end a line', () => {
    const toks = A.tokenize('imut v = np.mut\nimut x = o.in\nprint(v)\n');
    assert.deepStrictEqual(toks.filter((t) => t.value === 'mut' || t.value === 'in').map((t) => t.type), ['ident', 'ident']);
    assert.strictEqual(toks.filter((t) => t.type === 'newline' && t.value === '\n').length, 3);
});

test('tokenizer: numbers, ranges and operators', () => {
    const vals = A.tokenize('0..10 1_000 0xff 1e-3 2.5 a ..= b | c ** d || e << 2 >> 1 ^ ~x <<= 1 >>= 1 &= 3 ^= 4').map((t) => t.value);
    assert.deepStrictEqual(vals.slice(0, 7), ['0', '..', '10', '1_000', '0xff', '1e-3', '2.5']);
    for (const op of ['..=', '|', '**', '||', '<<', '>>', '^', '~', '<<=', '>>=', '&=', '^=']) {
        assert.ok(vals.includes(op), `missing ${op}`);
    }
});

test('analysis: declarations and scopes', () => {
    const a = A.analyze(SAMPLE);
    const names = a.decls.map((d) => `${d.kind}:${d.name}`);
    for (const n of ['fn:add', 'param:a', 'param:b', 'imut:total', 'imut:twice', 'param:f', 'param:x', 'mut:count',
        'fn:deposit', 'param:acct', 'param:amount', 'loop:i', 'loop:item', 'catch:err', 'imut:s']) {
        assert.ok(names.includes(n), `missing ${n} in ${names.join(' ')}`);
    }
    const add = a.decls.find((d) => d.name === 'add');
    assert.strictEqual(add.global, true);
    assert.deepStrictEqual(add.params.map(A.paramText), ['a', 'b = 1']);
    assert.strictEqual(a.decls.find((d) => d.name === 'total').global, false);
    assert.strictEqual(a.decls.find((d) => d.name === 'acct').ref, true);
    assert.deepStrictEqual(a.decls.find((d) => d.name === 'twice').params.map((p) => p.name), ['f', 'x']);
    assert.deepStrictEqual(a.imports.map((i) => i.path), ['vector']);
});

test('analysis: findDefinition respects scopes', () => {
    const a = A.analyze(SAMPLE);
    const at = (needle, nth = 0) => {
        let i = -1;
        for (let k = 0; k <= nth; k++) i = SAMPLE.indexOf(needle, i + 1);
        return i;
    };
    // `total` in `return total` -> the imut in add
    const ret = at('return total') + 'return '.length;
    assert.strictEqual(A.findDefinition(a, ret, 'total').kind, 'imut');
    // `a` in `a + b` -> parameter
    assert.strictEqual(A.findDefinition(a, at('a + b'), 'a').kind, 'param');
    // `item` inside the interpolation -> loop variable
    assert.strictEqual(A.findDefinition(a, at('item.upper'), 'item').kind, 'loop');
    // `err` in print(err) -> catch
    assert.strictEqual(A.findDefinition(a, at('print(err)') + 6, 'err').kind, 'catch');
    // `total` outside add -> nothing
    assert.strictEqual(A.findDefinition(a, SAMPLE.length - 1, 'total'), null);
    // `f` in the arrow body -> parameter of twice's fn
    assert.strictEqual(A.findDefinition(a, at('f(f(x))'), 'f').kind, 'param');
    // a global function is visible before its declaration
    assert.strictEqual(A.findDefinition(a, 0, 'deposit').kind, 'fn');
});

test('analysis: contextAt tells code, comment and string apart', () => {
    const a = A.analyze(SAMPLE);
    assert.strictEqual(A.contextAt(a, SAMPLE.indexOf('Adds')), 'comment');
    assert.strictEqual(A.contextAt(a, SAMPLE.indexOf('not {a}') + 1), 'string');
    assert.strictEqual(A.contextAt(a, SAMPLE.indexOf('{a}') + 1), 'code');
    assert.strictEqual(A.contextAt(a, SAMPLE.indexOf('# here') + 2), 'string');
    assert.strictEqual(A.contextAt(a, SAMPLE.indexOf('imut twice')), 'code');
});

test('analysis: callAt finds the call and argument', () => {
    const src = 'add(1, foo(2, 3), \nxs.push(4, 5\nnames | join(", "';
    const a = A.analyze(src);
    let c = A.callAt(a, src.indexOf('2, 3') + 3);
    assert.deepStrictEqual([c.name, c.arg, c.style], ['foo', 1, 'call']);
    c = A.callAt(a, src.indexOf('foo(2, 3)') + 'foo(2, 3), '.length);
    assert.deepStrictEqual([c.name, c.arg], ['add', 2]);
    c = A.callAt(a, src.indexOf('5'));
    assert.deepStrictEqual([c.name, c.arg, c.style], ['push', 1, 'method']);
    c = A.callAt(a, src.length);
    assert.deepStrictEqual([c.name, c.arg, c.style], ['join', 0, 'pipe']);
    assert.strictEqual(A.callAt(A.analyze('fn add(a, '), 10), null);  // a declaration, not a call
});

test('analysis: doc comments and signatures', () => {
    const a = A.analyze(SAMPLE);
    const add = a.decls.find((d) => d.name === 'add');
    assert.strictEqual(A.docComment(a, add), 'Adds two numbers.');
    assert.strictEqual(A.declSignature(a, add), 'fn add(a, b = 1)');
    assert.strictEqual(A.declSignature(a, a.decls.find((d) => d.name === 'count')), 'mut count = 0');
    assert.strictEqual(A.declSignature(a, a.decls.find((d) => d.name === 'acct')), '(parameter) &acct');
});

const CLASS_SAMPLE = `# A dog.
class Dog extends Animal {
  mut sound = "woof"
  constructor(name, &log) { this.name = name }
  fn speak(times = 1) => this.sound * times
}
imut d = Dog("rex")
d.speak()
`;

test('analysis: classes, constructors, methods and fields', () => {
    const a = A.analyze(CLASS_SAMPLE);
    const get = (name) => a.decls.find((d) => d.name === name);
    const dog = get('Dog');
    assert.strictEqual(dog.kind, 'class');
    assert.strictEqual(dog.parent, 'Animal');
    assert.strictEqual(dog.global, true);
    assert.strictEqual(A.declSignature(a, dog), 'class Dog extends Animal');
    assert.strictEqual(A.docComment(a, dog), 'A dog.');
    const ctor = get('constructor');
    assert.deepStrictEqual([ctor.ctor, ctor.className, ctor.params.map(A.paramText).join(', ')], [true, 'Dog', 'name, &log']);
    const speak = get('speak');
    assert.deepStrictEqual([speak.kind, speak.className], ['fn', 'Dog']);
    assert.strictEqual(get('sound').field, true);
    // methods and fields are not visible by bare name outside their declaration
    assert.strictEqual(A.findDefinition(a, CLASS_SAMPLE.indexOf('d.speak') + 2, 'speak'), null);
    // `name` inside the constructor is its parameter
    assert.strictEqual(A.findDefinition(a, CLASS_SAMPLE.indexOf('= name') + 2, 'name').kind, 'param');
    // `this` can end a statement
    assert.ok(A.tokenize('imut x = this\n').some((t) => t.type === 'newline' && t.value === '\n'));
});

test('analysis: typed parameters and return types; #strict is not a doc comment', () => {
    const src = '#strict\nfn scale(by: Number, &xs: Number[], mut n: int32 = 1): Bool { return true }\n' +
        'imut g = fn(x: Number): Number => x * 2\nfn m(k: Map[str, Number]): Map[str, Number] => k\n';
    const a = A.analyze(src);
    const get = (name) => a.decls.find((d) => d.name === name);
    const scale = get('scale');
    assert.deepStrictEqual(scale.params.map(A.paramText), ['by: Number', '&xs: Number[]', 'mut n: int32 = 1']);
    assert.strictEqual(scale.returnType, 'Bool');
    assert.strictEqual(A.declSignature(a, scale), 'fn scale(by: Number, &xs: Number[], mut n: int32 = 1): Bool');
    assert.strictEqual(src.slice(scale.bodyStart, scale.declEnd), '{ return true }');
    assert.strictEqual(A.docComment(a, scale), '');
    assert.strictEqual(A.declSignature(a, get('g')), 'imut g = fn(x: Number): Number');
    assert.strictEqual(A.declSignature(a, get('by')), '(parameter) by: Number');
    const m = get('m');
    assert.deepStrictEqual([m.params.map(A.paramText).join(), m.returnType], ['k: Map[str, Number]', 'Map[str, Number]']);
    // the parameter is in scope in the arrow body
    assert.strictEqual(A.findDefinition(a, src.lastIndexOf('k'), 'k').kind, 'param');
});

test('analysis: on blocks', () => {
    const src = 'mut x = 1\nmut y = 2\non x (old: Number, new: Number) when new > old {\n  imut d = new - old\n}\non x, y { print(x) }\nmut when = 3\n';
    const a = A.analyze(src);
    assert.deepStrictEqual(a.reactions.map((r) => [r.label, r.params.map(A.paramText).join(', '), r.whenText]),
        [['on x', 'old: Number, new: Number', 'new > old'], ['on x, y', '', null]]);
    // old and new are visible in the `when` condition and the block, not after it
    assert.strictEqual(A.findDefinition(a, src.indexOf('new > old'), 'new').kind, 'param');
    assert.strictEqual(A.findDefinition(a, src.indexOf('new - old'), 'new').kind, 'param');
    assert.strictEqual(A.findDefinition(a, src.indexOf('on x, y'), 'new'), null);
    // the watched names are the global variables
    assert.strictEqual(A.findDefinition(a, src.indexOf('on x (') + 3, 'x').kind, 'mut');
    // `when` is only a word in an on block's header
    assert.ok(a.decls.some((d) => d.name === 'when' && d.kind === 'mut'));
    const block = a.reactions[0];
    assert.strictEqual(src.slice(block.start, block.end), 'on x (old: Number, new: Number) when new > old {\n  imut d = new - old\n}');
});

test('analysis: package line and package imports', () => {
    const src = 'package shapes.extra\nimport shapes.Point\nimport shapes.area as size\nimport shapes.extra.*\nimport shapes\nimport "file"\nmut as = 1\n';
    const a = A.analyze(src);
    assert.deepStrictEqual(a.packageLine && a.packageLine.name, 'shapes.extra');
    assert.deepStrictEqual(a.packageImports.map((i) => [i.path, i.star, i.alias && i.alias.name]),
        [['shapes.Point', false, null], ['shapes.area', false, 'size'], ['shapes.extra.*', true, null], ['shapes', false, null]]);
    assert.deepStrictEqual(a.imports.map((i) => i.path), ['file']);
    const bound = a.decls.filter((d) => d.kind === 'import').map((d) => d.name);
    assert.deepStrictEqual(bound, ['Point', 'size', 'shapes']);
    assert.strictEqual(A.declSignature(a, a.decls.find((d) => d.name === 'size')), '(import) shapes.area as size');
    assert.strictEqual(A.declSignature(a, a.decls.find((d) => d.name === 'Point')), '(import) shapes.Point');
    assert.ok(a.decls.some((d) => d.name === 'as' && d.kind === 'mut'));
    // a package line after code is not the file's package
    assert.strictEqual(A.analyze('print(1)\npackage a.b\n').packageLine, null);
});

test('analysis: on blocks watching fields, and inside methods', () => {
    const src = 'mut player = {hp: 3}\non player.hp (old, new) when new <= 0 { print(old) }\n' +
        'class P {\n  mut hp = 10\n  fn fight() {\n    mut hits = 0\n    on this.hp (old, new) when new <= 0 { print(hits, new) }\n    on hits, this.hp { }\n  }\n}\n';
    const a = A.analyze(src);
    assert.deepStrictEqual(a.reactions.map((r) => [r.label, r.params.map((p) => p.name).join(','), r.whenText]),
        [['on player.hp', 'old,new', 'new <= 0'], ['on this.hp', 'old,new', 'new <= 0'], ['on hits, this.hp', '', null]]);
    assert.strictEqual(A.findDefinition(a, src.indexOf('print(old)') + 6, 'old').kind, 'param');
    // inside the method: `hits` in the block is the method's local
    assert.strictEqual(A.findDefinition(a, src.indexOf('print(hits') + 6, 'hits').kind, 'mut');
    assert.strictEqual(A.findDefinition(a, src.indexOf('hits, new)') + 6, 'new').kind, 'param');
});

test('analysis: unfinished code does not throw', () => {
    for (const src of ['fn (', 'imut', 'for x in', '"abc {', 'fn f(a = (1, ', '}}}', '{{{', 'catch', "'", 'x.', 'unsafe {']) {
        const a = A.analyze(src);
        A.contextAt(a, src.length);
        A.callAt(a, src.length);
        A.visibleDecls(a, src.length);
    }
});

/* ---------------- check output ---------------- */

test('check: parses lube output', () => {
    // lube --check
    assert.deepStrictEqual(parseCheckOutput('', 0), { status: 'ok' });
    assert.deepStrictEqual(parseCheckOutput("lube: unknown option '--check'\n\nusage: ...", 64), { status: 'unsupported' });
    assert.deepStrictEqual(parseCheckOutput('<stdin>:1: error: __lube_vscode_check__', 70), { status: 'unknown' });
    // the prefix method, for older lube builds
    assert.deepStrictEqual(parseCheckOutput('<stdin>:1: error: __lube_vscode_check__\n    1 | ...', 70, 'prefix'), { status: 'ok' });
    assert.deepStrictEqual(parseCheckOutput('', 0, 'prefix'), { status: 'unknown' });
    const r = parseCheckOutput('<stdin>:3:9: syntax error: unterminated string\n    3 | imut s = "abc\n', 65);
    assert.deepStrictEqual(r, { status: 'error', error: { line: 3, col: 9, kind: 'syntax error', message: 'unterminated string' }, related: [] });
    const r2 = parseCheckOutput("<stdin>:2: error: cannot change 'name': it was declared with imut\n", 65);
    assert.deepStrictEqual(r2.error, { line: 2, col: 0, kind: 'error', message: "cannot change 'name': it was declared with imut" });
    assert.deepStrictEqual(parseCheckOutput('lube: cannot open file', 66), { status: 'unknown' });
});

test('check: errors in other files (packages)', () => {
    const out = './geo/shapes/box.lube:8:1: syntax error: expected an expression but found end of file\n    8 | \n      | ^\n' +
        '<stdin>:1: error: package geo.shapes has errors (see above)\n    1 | import geo.shapes.Box\n';
    const r = parseCheckOutput(out, 65);
    assert.strictEqual(r.status, 'error');
    assert.deepStrictEqual(r.related, [{ path: './geo/shapes/box.lube', line: 8, col: 1, kind: 'syntax error', message: 'expected an expression but found end of file' }]);
    assert.strictEqual(errorMessage(r), 'package geo.shapes has errors: geo/shapes/box.lube:8: expected an expression but found end of file');
    // an ordinary error keeps its message
    assert.strictEqual(errorMessage(parseCheckOutput("<stdin>:1: error: package shapes has no 'nothing'\n", 65)), "package shapes has no 'nothing'");
});

test('packages: the root a package file is checked from', () => {
    const j = (...p) => path.join(path.sep, ...p);
    assert.strictEqual(P.packageRoot(j('w', 'tests', 'shapes', 'extra', 'label.lube'), 'shapes.extra'), j('w', 'tests'));
    assert.strictEqual(P.packageRoot(j('w', 'tests', 'shapes', 'point.lube'), 'shapes'), j('w', 'tests'));
    assert.strictEqual(P.packageRoot(j('w', 'tests', 'main.lube'), null), j('w', 'tests'));
    // a package line that doesn't match the folders: the file's own folder
    assert.strictEqual(P.packageRoot(j('w', 'other', 'x.lube'), 'shapes'), j('w', 'other'));
    assert.deepStrictEqual(P.packageRoots('/r', '/a:/b::/a'), ['/r', '/a', '/b']);
});

test('debugger: breakpoints become lube --debug commands', () => {
    const cwd = path.join(path.sep, 'w', 'proj');
    const f = (...p) => path.join(cwd, ...p);
    assert.strictEqual(DC.fileArg(f('examples', 'shop.lube'), cwd), 'examples/shop.lube');
    assert.strictEqual(DC.fileArg(path.join(path.sep, 'my dir', 'proj', 'a.lube'), path.join(path.sep, 'my dir', 'proj')), 'a.lube');
    assert.strictEqual(DC.fileArg(f('my lib', 'util.lube'), cwd), 'util.lube');
    assert.strictEqual(DC.fileArg(f('a b.lube'), cwd), null);
    assert.strictEqual(DC.fileArg(path.join(path.sep, 'elsewhere', 'x.lube'), cwd), path.join(path.sep, 'elsewhere', 'x.lube').split(path.sep).join('/'));
    const bp = (o) => DC.breakpointCommand({ file: f('shop.lube'), line: 4, ...o }, cwd);
    assert.deepStrictEqual(bp({}), { cmd: 'b shop.lube:4' });
    assert.deepStrictEqual(bp({ condition: 'x > 1' }), { cmd: 'b shop.lube:4 if x > 1' });
    assert.deepStrictEqual(bp({ hitCondition: '>= 5' }), { cmd: 'b shop.lube:4 hits >= 5' });
    assert.deepStrictEqual(bp({ logMessage: 'sum is {sum}' }), { cmd: 'log shop.lube:4 sum is {sum}' });
    const both = bp({ condition: 'x > 1', hitCondition: '2' });
    assert.strictEqual(both.cmd, 'b shop.lube:4 if x > 1');
    assert.ok(/condition or a hit count/.test(both.warning));
    assert.strictEqual(DC.breakpointCommand({ file: f('a b.lube'), line: 1 }, cwd).cmd, null);
    assert.strictEqual(DC.breakpointId('breakpoint 3 at shop.lube:4\n'), 3);
    assert.strictEqual(DC.breakpointId('logpoint 7 at shop.lube:6\n'), 7);
    assert.deepStrictEqual(DC.stopLocation('breakpoint 1\n   at total (examples/shop.lube:4)\n    4 |     sum += 1\n'), { file: 'examples/shop.lube', line: 4 });
    assert.strictEqual(DC.stopLocation('item = 1\n'), null);
});

test('plugins: what imports bring in', () => {
    const a = A.analyze('import fs.*\nimport net\nimport audio as sfx\nimport gfx.rgb as color3\nimport gfx.Image\nimport shapes.Point\n');
    const sc = PL.pluginScope(a);
    assert.deepStrictEqual([...sc.used].sort(), ['audio', 'fs', 'gfx', 'net']);
    assert.deepStrictEqual([...sc.objects], [['net', 'net'], ['sfx', 'audio']]);
    assert.ok(sc.bare.has('open') && sc.bare.has('File') && sc.bare.has('color3') && sc.bare.has('Image'));
    assert.strictEqual(sc.bare.get('color3').name, 'rgb');
    assert.ok(!sc.bare.has('Point') && !sc.bare.has('tcp_listen'));
    assert.strictEqual(PL.member('net', 'tcp_listen').kind, 'function');
    assert.strictEqual(PL.memberSignatures(PL.member('audio', 'Sound'))[0].label, 'Sound(source?, rate?, channels?)');
    // .close() could be a File's, a Socket's or a Window's, depending on the plugins in use
    assert.deepStrictEqual(PL.methodsNamed('close', sc.used).map((m) => m.owner).sort(), ['File', 'Socket', 'Window']);
    assert.deepStrictEqual(PL.methodsNamed('pack', new Set()).map((m) => PL.memberSignatures(m)[0].label), ['Bytes.pack(format, value, pos?)']);
    assert.deepStrictEqual(PL.methodsNamed('play', new Set(['fs'])), []);
});

test('plugin generator: parameters from comments, fitted to the numbers of arguments', () => {
    assert.deepStrictEqual(GEN.fromComment('log(x), log(x, base)', 'log'), { lists: [['x'], ['x', 'base']], doc: '' });
    assert.deepStrictEqual(GEN.fromComment('isclose(a, b, {rel_tol: 1e-9, abs_tol: 0}): within either tolerance', 'isclose'),
        { lists: [['a', 'b', 'options?']], doc: 'within either tolerance' });
    assert.deepStrictEqual(GEN.fromComment('x.pixel(x, y): its color (transparent outside).', 'pixel').lists, [['x', 'y']]);
    assert.deepStrictEqual(GEN.fromComment('hypot(x, y, ...): the length', 'hypot').lists, [['x', 'y', '...more']]);
    assert.strictEqual(GEN.fromComment('something else entirely', 'f'), null);
    assert.deepStrictEqual(GEN.fitParams([['x', 'base']], 1, 2), [['x', 'base?']]);
    assert.deepStrictEqual(GEN.fitParams([['x'], ['x', 'base']], 1, 2), [['x'], ['x', 'base?']]);
    assert.deepStrictEqual(GEN.fitParams(null, 1, 3), [['x', 'y?', 'z?']]);
    assert.deepStrictEqual(GEN.fitParams(null, 0, -1), [['...more']]);
    assert.deepStrictEqual(GEN.fitParams([['a', 'b', 'c']], 1, 2), [['x', 'y?']]);  // more than it takes: generic names
});

test('plugins: generated contents (math, array, nn, random, mem, ffi, sys, sync)', () => {
    const P = PL.PLUGINS;
    for (const n of ['math', 'cmath', 'statistics', 'random', 'array', 'nn', 'fs', 'net', 'audio', 'gfx', 'web', 'mem', 'ffi', 'sys', 'sync', 'json']) assert.ok(P[n], `no plugin ${n}`);
    assert.deepStrictEqual(P.math.functions.isclose[0], ['a', 'b', 'options?']);
    assert.ok('pi' in P.math.constants && 'tau' in P.math.constants);
    assert.ok(P.array.types.Array && 'shape' in P.array.types.Array.properties && P.array.types.Array.ops.includes('@'));
    assert.ok(P.random.functions.randint && P.random.types.Random.methods.randint);
    assert.ok(P.nn.types.Linear && P.nn.types.Linear.methods.forward);
    assert.ok(P.mem.types.Buffer && P.mem.types.Struct && 'size' in P.mem.types.Struct.properties);
    assert.ok(P.ffi.functions.open && P.ffi.types.CFn && P.ffi.types.CFn.methods.call);
    assert.ok(P.sys.functions.run && 'SIGTERM' in P.sys.constants && P.sys.types.Mmap);
    assert.ok(P.sync.types.AtomicInt && P.sync.types.SharedBuf && P.sync.functions.fence);
    // the hand-written docs win
    assert.ok(/WAV/.test(P.audio.types.Sound.ctor[1]));
    assert.ok(P.gfx.types.Window.methods.set_fullscreen);
});

test('check: error ranges', () => {
    const lines = ['imut a = 1', 'a = 2', 'imut s = "héllo @', ''];
    // resolver error without a column: the quoted name
    assert.deepStrictEqual(errorRange(lines, { line: 2, col: 0, message: "cannot change 'a': it was declared with imut" }), { line: 1, start: 0, end: 1 });
    // a column on line 1 includes the prefix
    assert.deepStrictEqual(errorRange(lines, { line: 1, col: PREFIX.length + 6, message: 'x' }, MODES.prefix.prefixBytes), { line: 0, start: 5, end: 6 });
    assert.deepStrictEqual(errorRange(lines, { line: 1, col: 6, message: 'x' }), { line: 0, start: 5, end: 6 });
    // pointing just past the quoted name: underline the name
    assert.deepStrictEqual(errorRange(['fn f(ab, c)'], { line: 1, col: 8, message: "#strict: parameter 'ab' needs a type" }), { line: 0, start: 5, end: 7 });
    // an operator is underlined whole
    assert.deepStrictEqual(errorRange(['fn f() => 1'], { line: 1, col: 8, message: 'needs a return type' }), { line: 0, start: 7, end: 9 });
    // columns are bytes: é is 2 bytes in UTF-8
    assert.strictEqual(byteColumnToIndex('"héllo @', 8), 7);
    assert.deepStrictEqual(errorRange(lines, { line: 3, col: 18, message: "unexpected character '@'" }), { line: 2, start: 16, end: 17 });
    // end of file: the last character of code
    assert.deepStrictEqual(errorRange(lines, { line: 4, col: 1, message: 'expected an expression but found end of file' }), { line: 2, start: 16, end: 17 });
});

/* ---------------- builtins and grammar agree ---------------- */

const grammarPath = path.join(__dirname, '..', 'syntaxes', 'lube.tmLanguage.json');
const grammarJson = JSON.parse(fs.readFileSync(grammarPath, 'utf8'));

test('grammar lists the same built-in functions as lib/builtins.js', () => {
    const m = /\\b\(([^)]*)\)\\b/.exec(grammarJson.repository['builtin-functions'].match);
    const inGrammar = m[1].split('|').sort();
    const expected = Object.keys(BUILTINS).filter((n) => !TYPES[n]).sort();
    assert.deepStrictEqual(inGrammar, expected);
});

/* ---------------- grammar ---------------- */

async function loadGrammar() {
    let vsctm, oniguruma;
    try {
        vsctm = require('vscode-textmate');
        oniguruma = require('vscode-oniguruma');
    } catch {
        return null;
    }
    const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')).buffer;
    await oniguruma.loadWASM(wasm);
    const registry = new vsctm.Registry({
        onigLib: Promise.resolve({ createOnigScanner: (p) => new oniguruma.OnigScanner(p), createOnigString: (s) => new oniguruma.OnigString(s) }),
        loadGrammar: async (scope) => (scope === 'source.lube' ? vsctm.parseRawGrammar(fs.readFileSync(grammarPath, 'utf8'), grammarPath) : null),
    });
    const grammar = await registry.loadGrammar('source.lube');
    return { grammar, vsctm };
}

function tokenizeLines(g, src) {
    let state = g.vsctm.INITIAL;
    const out = [];
    for (const line of src.split('\n')) {
        const r = g.grammar.tokenizeLine(line, state);
        for (const t of r.tokens) out.push({ text: line.slice(t.startIndex, t.endIndex), scopes: t.scopes });
        state = r.ruleStack;
    }
    return out;
}

// The scopes of the first token whose text is `text` (after `after` tokens of that text).
function scopesOf(tokens, text, nth = 0) {
    const found = tokens.filter((t) => t.text === text)[nth];
    assert.ok(found, `no token '${text}'`);
    return found.scopes.join(' ');
}

const GRAMMAR_SAMPLE = `#!/usr/bin/env lube
// comment
fn greet(name, mut n = 2, &acct) => "hi {name.upper()} and {{a: 1}.a}!"
imut xs = int32[1, 0xff, 1_000, 2.5e3]
for i, w in 0..=10 { print(w | len() || x |> y) }
mut s = 'no {interp} \\n'
user.email = nil
if not ok and x >= 2 { throw "bad" } else { xs.push(4) }
imut big = String(3) + str(1)
fn multi(
  a,
  b = f(1, 2)
) { return a }
class Dog extends Animal {
  constructor(who) { super(who) }
  fn bark() => this.sound
}
if pet is Dog { pet.bark() }
fn scale(by: Number, &items: Map[str, Number], mut n: int32 = 1): Bool { return true }
imut h = fn(q: Dog): Number => q
`;

test('grammar: scopes', async () => {
    const g = await loadGrammar();
    if (!g) {
        console.log('  (skipped: run npm install to test the grammar)');
        return;
    }
    const t = tokenizeLines(g, GRAMMAR_SAMPLE);
    const has = (text, scope, nth = 0) => {
        const s = scopesOf(t, text, nth);
        assert.ok(s.includes(scope), `'${text}' has ${s}, expected ${scope}`);
    };
    has('!/usr/bin/env lube', 'comment.line');
    has(' comment', 'comment.line.double-slash');
    has('fn', 'storage.type.function');
    has('greet', 'entity.name.function.lube');
    has('name', 'variable.parameter');
    has('mut', 'storage.modifier');
    has('n', 'variable.parameter');
    has('&', 'storage.modifier.reference');
    has('acct', 'variable.parameter');
    has('=>', 'storage.type.function.arrow');
    has('{', 'punctuation.definition.template-expression.begin');
    has('upper', 'entity.name.function.member');
    has('a', 'meta.object-literal.key');
    has('xs', 'variable.other.readwrite.declaration');
    has('int32', 'support.type');
    has('0xff', 'constant.numeric.hex');
    has('1_000', 'constant.numeric.decimal');
    has('2.5e3', 'constant.numeric.decimal');
    has('0', 'constant.numeric.decimal');
    has('10', 'constant.numeric.decimal');
    has('..=', 'keyword.operator.range');
    has('|', 'keyword.operator.pipe');
    has('||', 'keyword.operator.logical');
    has('|>', 'invalid.illegal');
    has('len', 'support.function.builtin');
    has('print', 'support.function.builtin');
    has('no {interp} ', 'string.quoted.single');
    has('\\n', 'constant.character.escape');
    has('email', 'variable.other.property');
    has('nil', 'invalid.illegal');
    has('not', 'keyword.operator.logical');
    has('and', 'keyword.operator.logical');
    has('throw', 'keyword.control.flow');
    has('push', 'entity.name.function.member');
    has('String', 'support.type');
    has('str', 'support.type');
    has('multi', 'entity.name.function.lube');
    has('b', 'variable.parameter', 0);
    has('f', 'entity.name.function.call');
    has('return', 'keyword.control.flow');
    has('class', 'storage.type.class');
    has('Dog', 'entity.name.type.class');
    has('extends', 'storage.modifier.extends');
    has('Animal', 'entity.other.inherited-class');
    has('constructor', 'entity.name.function.constructor');
    has('who', 'variable.parameter');
    has('super', 'variable.language.super');
    has('this', 'variable.language.this');
    has('bark', 'entity.name.function.lube');
    has('is', 'keyword.operator.expression.is');
    has('scale', 'entity.name.function.lube');
    has('by', 'variable.parameter');
    has('Number', 'entity.name.type', 0);
    has('items', 'variable.parameter');
    has('Map', 'entity.name.type');
    has('Bool', 'entity.name.type');
    has('q', 'variable.parameter');
    const on = tokenizeLines(g, 'on score (old: Number, new) when new > old { print(new) }\non a, b {\nmut when = 1\n');
    const onHas = (text, scope, nth = 0) => {
        const sc = scopesOf(on, text, nth);
        assert.ok(sc.includes(scope), `'${text}' has ${sc}, expected ${scope}`);
    };
    onHas('on', 'keyword.control.on');
    onHas('score', 'variable.other.readwrite.watched');
    onHas('old', 'variable.parameter');
    onHas('Number', 'entity.name.type');
    onHas('new', 'variable.parameter');
    onHas('when', 'keyword.control.conditional.when');
    onHas('>', 'keyword.operator.comparison');
    onHas('print', 'support.function.builtin');
    onHas('b', 'variable.other.readwrite.watched');
    assert.ok(!scopesOf(on, 'when', 1).includes('keyword'), 'when outside an on header: ' + scopesOf(on, 'when', 1));
    const onf = tokenizeLines(g, 'on player.hp (old, new) { }\n    on this.hp when this.hp < 0 { }\n');
    assert.ok(scopesOf(onf, 'player').includes('variable.other.readwrite.watched'), scopesOf(onf, 'player'));
    assert.ok(scopesOf(onf, 'hp').includes('variable.other.property'), scopesOf(onf, 'hp'));
    assert.ok(scopesOf(onf, 'this').includes('variable.language.this'), scopesOf(onf, 'this'));
    assert.ok(scopesOf(onf, 'old').includes('variable.parameter'), scopesOf(onf, 'old'));
    const conc = tokenizeLines(g, 'fn work(ch: Channel) { ch.send(1) }\nimut iso = spawn(work, Channel(2))\nif iso is Isolate { iso.join() }\n');
    assert.ok(scopesOf(conc, 'Channel', 1).includes('support.type'), scopesOf(conc, 'Channel', 1));
    assert.ok(scopesOf(conc, 'Isolate').includes('support.type'), scopesOf(conc, 'Isolate'));
    assert.ok(scopesOf(conc, 'spawn').includes('support.function.builtin'), scopesOf(conc, 'spawn'));
    const pk = tokenizeLines(g, 'package shapes.extra\nimport shapes.Point\nimport shapes.area as size\nimport shapes.extra.*\nimport "file"\nif p is shapes.Point { }\nmut as = 1\n');
    const pkHas = (text, scope, nth = 0) => {
        const sc = scopesOf(pk, text, nth);
        assert.ok(sc.includes(scope), `'${text}' has ${sc}, expected ${scope}`);
    };
    pkHas('package', 'keyword.other.package');
    pkHas('shapes.extra', 'entity.name.namespace');
    pkHas('shapes.Point', 'entity.name.namespace');
    pkHas('as', 'keyword.control.as');
    pkHas('size', 'variable.other.readwrite.alias');
    pkHas('shapes.extra.*', 'entity.name.namespace');
    pkHas('file', 'string.quoted.double');
    pkHas('shapes.', 'entity.name.namespace');
    pkHas('Point', 'entity.name.type');
    assert.ok(!scopesOf(pk, 'as', 1).includes('keyword'), 'as outside an import: ' + scopesOf(pk, 'as', 1));
    const by = tokenizeLines(g, 'mut b = Bytes("hi")\nsleep(now())\n');
    assert.ok(scopesOf(by, 'Bytes').includes('support.type'), scopesOf(by, 'Bytes'));
    assert.ok(scopesOf(by, 'sleep').includes('support.function.builtin') && scopesOf(by, 'now').includes('support.function.builtin'));
    const mat = tokenizeLines(g, 'imut c = a @ b\n');
    assert.ok(scopesOf(mat, '@').includes('keyword.operator.arithmetic'), scopesOf(mat, '@'));
    const mo = tokenizeLines(g, 'fn f(p: Money) { }\nimut x = Money\nimut y = m(1)\n');
    assert.ok(scopesOf(mo, 'Money', 1).includes('support.type'), scopesOf(mo, 'Money', 1));
    assert.ok(scopesOf(mo, 'm').includes('support.function.builtin'), scopesOf(mo, 'm'));
    const sys = tokenizeLines(g, 'imut p = unsafe { mem.alloc(8) }\nmut k = (~uint32(1) << 2) ^ uint32(3)\nk <<= 1; print(bor(k, 1), wrapping_add(k, 1))\n');
    assert.ok(scopesOf(sys, 'unsafe').includes('keyword.control.unsafe'), scopesOf(sys, 'unsafe'));
    assert.ok(scopesOf(sys, '~').includes('keyword.operator.bitwise'), scopesOf(sys, '~'));
    assert.ok(scopesOf(sys, '<<').includes('keyword.operator.bitwise'), scopesOf(sys, '<<'));
    assert.ok(scopesOf(sys, '^').includes('keyword.operator.bitwise'), scopesOf(sys, '^'));
    assert.ok(scopesOf(sys, '<<=').includes('keyword.operator.assignment.compound'), scopesOf(sys, '<<='));
    assert.ok(scopesOf(sys, 'bor').includes('support.function.builtin'), scopesOf(sys, 'bor'));
    assert.ok(scopesOf(sys, 'wrapping_add').includes('support.function.builtin'), scopesOf(sys, 'wrapping_add'));
    const strict = tokenizeLines(g, '#strict\n# #strict in a comment\n');
    assert.ok(scopesOf(strict, '#strict').includes('keyword.control.directive.strict'), scopesOf(strict, '#strict'));
});

test('grammar: interpolation braces nest and strings end where they should', async () => {
    const g = await loadGrammar();
    if (!g) return;
    const t = tokenizeLines(g, 'imut a = "x {f({k: "}"})} y" + 1\n');
    // the `+ 1` after the string is code, not string
    const plus = t.find((x) => x.text.trim() === '+');
    assert.ok(!plus.scopes.join(' ').includes('string'), plus.scopes.join(' '));
    has1(t, '1', 'constant.numeric');
});

function has1(t, text, scope) {
    const s = scopesOf(t, text);
    assert.ok(s.includes(scope), `'${text}' has ${s}, expected ${scope}`);
}

/* ---------------- end to end with lube ---------------- */

function findLube() {
    if (process.env.LUBE) return process.env.LUBE;
    for (const p of [path.join(__dirname, '..', '..', 'lube', 'lube'), path.join(__dirname, '..', '..', '..', 'lube', 'lube')]) if (fs.existsSync(p)) return p;
    return null;
}

function check(lube, text, mode = 'check') {
    const r = cp.spawnSync(lube, MODES[mode].args, { input: MODES[mode].input(text), encoding: 'utf8', timeout: 5000 });
    return parseCheckOutput(r.stderr || '', r.status, mode);
}

test('lube: a clean program is not run, errors come back', () => {
    const lube = findLube();
    if (!lube) {
        console.log('  (skipped: no lube executable; set LUBE=/path/to/lube)');
        return;
    }
    const marker = path.join(require('os').tmpdir(), `lube-vscode-test-${process.pid}`).replace(/\\/g, '/');
    const clean = check(lube, `write_file("${marker}", "ran")\nprint("hello")\n`);
    assert.deepStrictEqual(clean, { status: 'ok' });
    assert.ok(!fs.existsSync(marker), 'the checked program ran');

    const cases = [
        ['imut name = "a"\nname = "b"\n', 2, 'name'],
        ['print(1)\nimut s = "abc\n', 2, '"abc'],
        ['imut 5 = 3\n', 1, '5'],
        ['print(1)\nmut x = nil\n', 2, 'nil'],
        ['fn f() {\n  break\n}\n', 2, 'break'],
        ['print([1] |> len())\n', 1, '|>'],
        ['#strict\nfn f(a) { return a }\n', 2, 'a'],
        ['#strict\nfn f(a: Number) => a\n', 2, '=>'],
        ['print(1)\n#strict\n', 2, '#'],
        ['mut a = 1\nmut b = 2\non a, b (o, n) { }\n', 3, '('],
        ['imut x = 1\non x { print(x) }\n', 2, 'on'],
        ['imut i = Isolate\n', 1, 'Isolate'],
    ];
    for (const [src, line, underlined] of cases) {
        const r = check(lube, src);
        assert.strictEqual(r.status, 'error', `${JSON.stringify(src)} -> ${JSON.stringify(r)}`);
        assert.strictEqual(r.error.line, line, JSON.stringify(r.error));
        const lines = src.split('\n');
        const range = errorRange(lines, r.error);
        assert.strictEqual(lines[range.line].slice(range.start, range.end), underlined, `${JSON.stringify(src)}: ${JSON.stringify(r.error)}`);
    }

    // a #strict file with types, and typed functions in general, are fine
    assert.deepStrictEqual(check(lube, 'mut x = 1\non x (old, new) when new > old { print(old, new) }\nx = 2\n'), { status: 'ok' });
    assert.deepStrictEqual(check(lube, 'fn work(ch: Channel, n: Number) { ch.send(n * n) }\nimut ch = Channel(4)\nimut isos = Isolate[spawn(work, ch, 3)]\nfor iso in isos { iso.join() }\nprint(ch.receive(), parallel_map([1, 2], fn(x) => x), cores())\n'), { status: 'ok' });
    assert.deepStrictEqual(check(lube, 'import fs.*\nimport net\nimport audio as sfx\nimport gfx.*\nmut b = Bytes("hi")\nb.pack("u16be", 7)\nprint(exists("x"), b.hex(), now(), net.Socket, sfx.Sound(), rgb(1, 2, 3))\nsleep(0)\n'), { status: 'ok' });
    assert.deepStrictEqual(check(lube, 'import math\nimport array as np\nimut a = np.zeros([2, 2])\nimut b = a @ a\nprint(math.pi, b[0, 1], a[.., 0], a[1.., ..1], a.shape)\n'), { status: 'ok' });
    assert.deepStrictEqual(check(lube, 'import array as np\nimut v = np.var\nimut price = m(19.99)\nimut shares = price.split(3)\nfn total(p: Money): Money => p * 3\nprint(price.amount, Money, total(price).format({code: true}), currency())\n'), { status: 'ok' });
    assert.deepStrictEqual(check(lube, 'import mem\nimport ffi\nimport sys\nimport sync\nimut p = unsafe { mem.calloc(1, 8) }\nmut k = uint32(1) << 4\nk ^= uint32(3)\nprint(bor(k, 1), wrapping_add(k, 2), sys.pid(), sync.AtomicInt(0).load(), ffi.sizeof("i64"))\n'), { status: 'ok' });
    assert.deepStrictEqual(check(lube, '#strict\nfn scale(by: Number, &xs: Number[], mut n: int32 = 1): Bool { return true }\nimut g = fn(x: Number): Number => x * 2\n'), { status: 'ok' });
});

test('lube: the prefix method still works (for builds without --check)', () => {
    const lube = findLube();
    if (!lube) return;
    assert.deepStrictEqual(check(lube, 'print("hello")\n', 'prefix'), { status: 'ok' });
    const r = check(lube, 'imut 5 = 3\n', 'prefix');
    const range = errorRange(['imut 5 = 3'], r.error, MODES.prefix.prefixBytes);
    assert.deepStrictEqual(range, { line: 0, start: 5, end: 6 });
});

test('lube: the example programs check without errors', () => {
    const lube = findLube();
    if (!lube) return;
    const root = path.join(path.dirname(lube));
    const files = [];
    for (const dir of ['examples', 'examples/modules']) {
        const d = path.join(root, dir);
        if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) if (f.endsWith('.lube')) files.push(path.join(d, f));
    }
    for (const f of files) {
        const text = fs.readFileSync(f, 'utf8');
        const r = check(lube, text);
        assert.strictEqual(r.status, 'ok', `${f}: ${JSON.stringify(r)}`);
        A.analyze(text);  // and the analysis copes with it
    }
});

/* ---------------- run ---------------- */

(async () => {
    for (const { name, fn } of tests) {
        try {
            await fn();
            passed++;
            console.log(`ok   ${name}`);
        } catch (err) {
            failed++;
            console.log(`FAIL ${name}\n     ${err.message.split('\n').join('\n     ')}`);
        }
    }
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})();
