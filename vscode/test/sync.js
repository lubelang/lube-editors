'use strict';
// Compares the extension's keyword, type and built-in lists with an
// interpreter checkout, so changes to the language show up here:
//
//   - keywords (src/lexer.c) and type names (src/value.c)
//   - built-in functions: LUBE_BUILTIN(name, fn, min, max[, &]) in every
//     src/*.c (and the older {"name", n_fn, min, max[, &]} tables), with
//     their number of arguments and whether the first is taken with &
//   - methods of built-in types: LUBE_METHOD(...) (Bytes)
//   - the plugins in src/plugins/*.c: api->function, api->type,
//     api->constructor and api->method, with their numbers of arguments
//
//   npm run sync                    (LUBE_SRC=/path/to/lube/src, default ../lube/src)
//
// Syntax (operators, statement shapes) is not compared: see test/run.js.

const fs = require('fs');
const path = require('path');
const { KEYWORDS, TYPES, CONSTANTS, BUILTINS, TYPE_METHODS, PLUGINS } = require('../lib/builtins');

const defaultSrc = [path.join(__dirname, '..', '..', 'lube', 'src'), path.join(__dirname, '..', '..', '..', 'lube', 'src')].find((p) => fs.existsSync(p)) || path.join(__dirname, '..', '..', 'lube', 'src');
const src = process.env.LUBE_SRC || defaultSrc;
const read = (f) => fs.readFileSync(path.join(src, f), 'utf8');
const cFiles = fs.readdirSync(src).filter((f) => f.endsWith('.c'));

let ok = true;

function diff(what, theirs, ours) {
    const a = new Set(theirs), b = new Set(ours);
    const missing = [...a].filter((x) => !b.has(x));
    const extra = [...b].filter((x) => !a.has(x));
    if (!missing.length && !extra.length) {
        console.log(`ok   ${what} (${a.size})`);
        return;
    }
    ok = false;
    console.log(`DIFF ${what}`);
    if (missing.length) console.log(`     in the interpreter, not the extension: ${missing.join(', ')}`);
    if (extra.length) console.log(`     in the extension, not the interpreter: ${extra.join(', ')}`);
}

// Number of arguments the extension's params allow: a parameter ending in ?
// is optional, ...rest takes any number. `receiver` adds the object a method
// is called on (the interpreter counts it).
function arity(paramLists, receiver = 0) {
    const lists = Array.isArray(paramLists[0]) ? paramLists : [paramLists];
    const variadic = lists.some((p) => p.length && p[p.length - 1].startsWith('...'));
    const min = Math.min(...lists.map((p) => p.filter((x) => !x.endsWith('?') && !x.startsWith('...')).length)) + receiver;
    const max = variadic ? -1 : Math.max(...lists.map((p) => p.length)) + receiver;
    return { min, max, variadic, amp: lists[0].length > 0 && lists[0][0].startsWith('&') };
}

const problems = [];
function compareArity(label, n, params, receiver = 0) {
    const a = arity(params, receiver);
    // a variadic built-in may require one value in its rest parameter (min(...values))
    const minOk = n.min === a.min || (a.variadic && n.min === a.min + 1);
    if (!minOk || n.max !== a.max) problems.push(`${label}: interpreter takes ${n.min}..${n.max}, extension says ${a.min}..${a.max}`);
    if (n.changesFirst !== undefined && !receiver && n.changesFirst !== a.amp) {
        problems.push(`${label}: interpreter ${n.changesFirst ? 'changes' : 'does not change'} its first argument (&)`);
    }
}

/* ---------- keywords ---------- */

const lexer = read('lexer.c');
const kwTable = lexer.slice(lexer.indexOf('KEYWORDS[]'), lexer.indexOf('};', lexer.indexOf('KEYWORDS[]')));
diff('keywords (src/lexer.c)', [...kwTable.matchAll(/\{"(\w+)",/g)].map((m) => m[1]), KEYWORDS);

/* ---------- built-in functions and methods ---------- */

const natives = new Map();  // name -> {file, min, max, changesFirst}
const methods = new Map();
for (const f of cFiles) {
    const text = read(f);
    const forms = [
        [/^\s*LUBE_BUILTIN\((\w+),\s*\w+,\s*(-?\d+),\s*(-?\d+)(?:,\s*(\d))?\)/gm, natives],
        [/^\s*LUBE_METHOD\((\w+),\s*\w+,\s*(-?\d+),\s*(-?\d+)(?:,\s*(\d))?\)/gm, methods],
        [/^\s*\{"(\w+)",\s*n_\w+,\s*(-?\d+),\s*(-?\d+)(?:,\s*(\d))?\s*\}/gm, natives],
    ];
    for (const [re, into] of forms) {
        for (const m of text.matchAll(re)) into.set(m[1], { file: f, min: +m[2], max: +m[3], changesFirst: m[4] === '1' || m[4] === '2' });
    }
}
const files = [...new Set([...natives.values()].map((n) => n.file))].sort().join(', ');
diff(`built-in functions (${files})`, [...natives.keys()], Object.keys(BUILTINS));
for (const [name, n] of natives) if (BUILTINS[name]) compareArity(name, n, BUILTINS[name].signatures.map((s) => s.params));

const typeMethods = Object.entries(TYPE_METHODS).flatMap(([t, ms]) => Object.keys(ms).map((m) => [t, m]));
diff(`methods of built-in types (LUBE_METHOD: ${Object.keys(TYPE_METHODS).join(', ')})`, [...methods.keys()], typeMethods.map(([, m]) => m));
for (const [name, n] of methods) {
    for (const [t] of typeMethods.filter(([, m]) => m === name)) compareArity(`${t}.${name}`, { min: n.min, max: n.max }, TYPE_METHODS[t][name][0], 1);
}

const defined = [];
for (const f of cFiles) for (const m of read(f).matchAll(/lube_define\(I, "(\w+)", (?!OBJ_VAL\(n)/g)) defined.push(m[1]);
diff('built-in constants', defined, Object.keys(CONSTANTS));

/* ---------- type names ---------- */

const value = read('value.c');
const tn = /TYPE_NAMES\[TT_COUNT\]\s*=\s*\{([^}]*)\}/.exec(value);
if (tn) diff('type names (src/value.c)', [...new Set([...tn[1].matchAll(/"(\w+)"/g)].map((x) => x[1]))], Object.keys(TYPES));

/* ---------- plugins ---------- */

// lib/plugins.generated.json is what tools/gen-plugins.js reads from the
// plugins' sources (confirmed by a built lube when there is one): regenerate
// it and compare. The hand-written plugins in lib/builtins.js must agree with
// it on names and numbers of arguments.
const { generate } = require('../tools/gen-plugins');
const lubeExe = process.env.LUBE || path.join(src, '..', 'lube');
const fresh = generate(src, lubeExe);
const genFile = path.join(__dirname, '..', 'lib', 'plugins.generated.json');
let committed = {};
try {
    committed = JSON.parse(fs.readFileSync(genFile, 'utf8'));
} catch {
    // none yet
}
const names = (p) => p ? [...Object.keys(p.functions), ...Object.keys(p.constants || {}),
    ...Object.entries(p.types).flatMap(([t, tt]) => [t, ...Object.keys(tt.methods).map((m) => `${t}.${m}`), ...Object.keys(tt.properties || {}).map((m) => `${t}.${m}`)])] : [];
diff(`plugins (src/plugins)`, Object.keys(fresh), Object.keys(committed));
const stale = [];
for (const [n, p] of Object.entries(fresh)) {
    if (JSON.stringify(p) === JSON.stringify(committed[n])) continue;
    const before = new Set(names(committed[n])), after = new Set(names(p));
    const added = [...after].filter((x) => !before.has(x)), removed = [...before].filter((x) => !after.has(x));
    stale.push(`${n}: ${added.length ? `new ${added.slice(0, 8).join(', ')}${added.length > 8 ? ` and ${added.length - 8} more` : ''}` : ''}${added.length && removed.length ? '; ' : ''}${removed.length ? `gone ${removed.slice(0, 8).join(', ')}${removed.length > 8 ? ` and ${removed.length - 8} more` : ''}` : ''}${!added.length && !removed.length ? 'parameters or docs changed' : ''}`);
}
if (stale.length) {
    ok = false;
    console.log(`DIFF lib/plugins.generated.json is out of date (npm run gen):\n     ${stale.join('\n     ')}`);
} else {
    console.log(`ok   lib/plugins.generated.json (${Object.keys(fresh).length} plugins${Object.values(fresh).every((p) => p.confirmed) ? '' : `; ${Object.entries(fresh).filter(([, p]) => !p.confirmed).map(([n]) => n).join(', ')} not built, so from the sources only`})`);
}
for (const [name, ours] of Object.entries(PLUGINS)) {
    const theirs = fresh[name];
    if (!theirs) continue;
    diff(`  ${name} (hand-written): functions`, Object.keys(theirs.functions), Object.keys(ours.functions));
    for (const [fn, [params]] of Object.entries(ours.functions)) {
        if (theirs.functions[fn]) compareArity(`${name}.${fn}`, arity(theirs.functions[fn][0]), params);
    }
    diff(`  ${name} (hand-written): types`, Object.keys(theirs.types), Object.keys(ours.types));
    for (const [t, ot] of Object.entries(ours.types)) {
        const tt = theirs.types[t];
        if (!tt) continue;
        diff(`  ${name}.${t} (hand-written): methods`, Object.keys(tt.methods), Object.keys(ot.methods));
        for (const [m, [params]] of Object.entries(ot.methods)) if (tt.methods[m]) compareArity(`${name}.${t}.${m}`, arity(tt.methods[m][0]), params);
        if (!!tt.ctor !== !!ot.ctor) problems.push(`${name}.${t}: the interpreter ${tt.ctor ? 'has' : 'has no'} constructor`);
        else if (tt.ctor) compareArity(`${name}.${t}(...)`, arity(tt.ctor[0]), ot.ctor[0]);
    }
}

/* ---------- arities ---------- */

if (problems.length) {
    ok = false;
    console.log(`DIFF signatures\n     ${problems.join('\n     ')}`);
} else {
    console.log('ok   signatures (built-ins, Bytes methods, plugin functions, constructors and methods)');
}

process.exit(ok ? 0 : 1);
