'use strict';
// Generates lib/plugins.generated.json: what each plugin in an interpreter
// checkout's src/plugins registers (functions, types, constructors, methods,
// properties, constants and operators), with the parameter names and docs
// its C comments give.
//
//   npm run gen          (LUBE_SRC=/path/to/lube/src, default ../lube/src;
//                         LUBE=/path/to/lube, default ../lube/lube)
//
// The sources say most of it: direct api->...() calls, tables of
// {"name", fn, min, max} registered in a loop, types made in a loop over a
// list of names, and helpers the plugin calls. When a plugin is built, the
// interpreter itself confirms it: methods(pkg.Type) gives each type's exact
// methods (some are added only for some types), and functions it doesn't
// have are dropped. lib/builtins.js's hand-written PLUGINS entries take
// precedence over this file's for docs.

const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const strip = (comment) => comment.split('\n').map((l) => l.replace(/^\s*\*\s?/, '').replace(/^\s*\/\*+\s?/, '').replace(/\s*\*+\/\s*$/, '')).join('\n').trim();

// The `{ ... }` block that starts at text[open] ('{'): its end (index of the matching '}').
function blockEnd(text, open) {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (c === '"' || c === '\'') {  // skip strings and chars
            for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
        } else if (c === '/' && text[i + 1] === '*') {
            i = text.indexOf('*/', i + 2);
            if (i < 0) return text.length;
            i++;
        } else if (c === '/' && text[i + 1] === '/') {
            i = text.indexOf('\n', i);
            if (i < 0) return text.length;
        } else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) return i;
    }
    return text.length;
}

// Splits "a, b, {x: 1, y: 2}, ..." at its top-level commas.
function splitArgs(s) {
    const out = [];
    let depth = 0, cur = '';
    for (const c of s) {
        if ('([{'.includes(c)) depth++;
        if (')]}'.includes(c)) depth--;
        if (c === ',' && depth === 0) {
            out.push(cur.trim());
            cur = '';
        } else cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

// A parameter as written in a comment -> a name for signature help.
function paramName(p, i) {
    p = p.trim();
    if (p === '...' || /^\.\.\.$/.test(p)) return '...more';
    if (/^\.\.\.[A-Za-z_]\w*$/.test(p)) return p;
    if (p.startsWith('{') || /^options\??$/.test(p)) return 'options?';
    let m = /^([A-Za-z_]\w*)\s*(?:=|:)/.exec(p);  // name = default, name: Type
    if (m) return m[1] + '?';
    m = /^&?([A-Za-z_]\w*)(\?)?$/.exec(p);
    if (m) return m[1] + (m[2] || '');
    return `arg${i + 1}`;
}

// Parameter lists for `name` from a comment that starts with signatures,
// such as "log(x), log(x, base): ...", "x.pixel(x, y): ..." or
// "isclose(a, b, {rel_tol: ...}): ...". Returns {lists, doc} or null.
function fromComment(comment, name) {
    const head = comment.split(/\n\s*\n/)[0].replace(/\s+/g, ' ');
    const sigs = [];
    const re = new RegExp(`(?:^|[\\s,(])(?:[A-Za-z_]\\w*\\.)?${name}\\(([^()]*(?:\\([^()]*\\)[^()]*)*)\\)`, 'g');
    let last = 0;
    for (const m of head.matchAll(re)) {
        if (m.index > last + 3 && sigs.length) break;  // only the leading run of signatures
        sigs.push(splitArgs(m[1]).map(paramName));
        last = m.index + m[0].length;
    }
    if (!sigs.length) return null;
    const after = head.slice(last).replace(/^[\s,]*(?:and [^:]*)?/, '');
    const doc = after.startsWith(':') ? after.slice(1).trim() : '';
    return { lists: sigs, doc };
}

// Generic parameter names for min..max arguments (max -1: any number).
function genericParams(min, max) {
    const names = ['x', 'y', 'z', 'a', 'b', 'c', 'd', 'e'];
    const n = max < 0 ? min : max;
    const out = [];
    for (let i = 0; i < n; i++) out.push((names[i] || `arg${i + 1}`) + (i >= min ? '?' : ''));
    if (max < 0) out.push('...more');
    return out;
}

// Makes parameter lists agree with the registered numbers of arguments.
function fitParams(lists, min, max) {
    if (!lists) return [genericParams(min, max)];
    const generic = genericParams(0, Math.max(max, 0));
    // with several forms (log(x), log(x, base)), only the longest is padded
    const longest = lists.reduce((best, ps, i) => (ps.length > lists[best].length ? i : best), 0);
    const fitted = lists.map((ps, k) => {
        let out = ps.map((p, i) => (i >= min && !p.endsWith('?') && !p.startsWith('...') ? p + '?' : p));
        if (max >= 0) {
            out = out.filter((p) => !p.startsWith('...'));  // a fixed number of arguments
            if (out.length > max) return null;               // the comment says more than it takes
            if (k === longest) while (out.length < max) out.push(generic[out.length].replace(/\?*$/, '?'));
        } else if (!out.some((p) => p.startsWith('...'))) out.push('...more');
        return out;
    }).filter(Boolean);
    return fitted.length ? fitted : [genericParams(min, max)];
}

function parsePlugin(name, files) {
    const texts = files.map((f) => fs.readFileSync(f, 'utf8'));
    const all = texts.join('\n');
    const main = texts[0];

    // the plugin's header comment: "name.c - the plugin name: what it is."
    const header = /^\s*\/\*([\s\S]*?)\*\//.exec(main);
    const headerText = header ? strip(header[1]) : '';
    const firstPara = headerText.split(/\n\s*\n/)[0].replace(/\s+/g, ' ');
    const summary = (/the plugin \w+:\s*(.*?)(?:\s{2,}|\s+import\b|$)/.exec(firstPara) || [null, ''])[1].trim();

    // the comment right before each C function
    const comments = {};
    for (const m of all.matchAll(/\/\*((?:(?!\*\/)[\s\S])*)\*\/\s*\n\s*(?:FN\((\w+)\)|(?:static\s+)?LubeValue\s+(\w+)\s*\()/g)) {
        comments[m[2] || m[3]] = strip(m[1]);
    }

    // simple integer #define constants (e.g. #define FFI_MAX_ARGS 8)
    const defines = {};
    for (const m of all.matchAll(/^\s*#define\s+(\w+)\s+(-?\d+)\b/gm)) defines[m[1]] = +m[2];
    const evalInt = (expr) => {
        const s = expr.trim().replace(/\b([A-Za-z_]\w*)\b/g, (w) => (w in defines ? String(defines[w]) : w));
        if (/^-?\d+$/.test(s)) return +s;
        const add = /^(-?\d+)\s*\+\s*(-?\d+)$/.exec(s);
        if (add) return +add[1] + +add[2];
        const sub = /^(-?\d+)\s*-\s*(-?\d+)$/.exec(s);
        if (sub) return +sub[1] - +sub[2];
        return +s;
    };

    // macros that write a table's entry: #define ENTRY(name, min, max) {#name, f_##name, ..., min, max}
    const entryMacros = {};
    for (const m of all.matchAll(/#define\s+(\w+)\((\w+),\s*(\w+),\s*(\w+)\)\s*\{\s*#\2\s*,\s*(\w*)##\2/g)) entryMacros[m[1]] = m[5];

    // tables of {"name", fn, min, max} (or {"name", fn}) and lists of names
    const tables = {}, strings = {};
    for (const m of all.matchAll(/(\w+)\[[^\]]*\]\s*=\s*\{/g)) {
        const open = m.index + m[0].length - 1;
        const body = all.slice(open + 1, blockEnd(all, open));
        // {"name", fn, min, max}, {"name", fn}, or with more functions: {"name", fn, method, min, max}
        const entries = [...body.matchAll(/\{\s*"([^"]+)"\s*((?:,\s*[A-Za-z_]\w*)+)\s*(?:,\s*(-?\d+)\s*,\s*(-?\d+))?\s*\}/g)]
            .map((e) => ({ name: e[1], fn: e[2].split(',').map((x) => x.trim()).filter(Boolean)[0], min: e[3] === undefined ? undefined : +e[3], max: e[4] === undefined ? undefined : +e[4] }));
        for (const [macro, prefix] of Object.entries(entryMacros)) {
            for (const e of body.matchAll(new RegExp(`\\b${macro}\\((\\w+),\\s*(-?\\d+),\\s*(-?\\d+)\\)`, 'g'))) {
                entries.push({ name: e[1], fn: prefix + e[1], min: +e[2], max: +e[3] });
            }
        }
        if (entries.length) tables[m[1]] = entries;
        else if (/^\s*"[^"]*"(\s*,\s*"[^"]*")*\s*,?\s*$/.test(body)) strings[m[1]] = [...body.matchAll(/"([^"]*)"/g)].map((s) => s[1]);
    }

    // bodies of the plugin's own functions, to follow helpers it calls
    const fnBodies = {};
    for (const m of all.matchAll(/^(?:static\s+)?void\s+(\w+)\s*\(([^)]*)\)\s*\{/gm)) {
        const open = m.index + m[0].length - 1;
        fnBodies[m[1]] = { params: m[2].split(',').map((p) => (/(\w+)\s*$/.exec(p) || [])[1]), body: all.slice(open + 1, blockEnd(all, open)) };
    }

    const plugin = { doc: summary, functions: {}, types: {}, constants: {} };
    const methodArity = {};  // method name -> {min, max} seen anywhere
    const type = (t) => (plugin.types[t] ||= { methods: {}, properties: {}, ops: [] });

    const fnEntry = (entryName, fnId, min, max, receiver) => {
        const c = comments[fnId];
        const parsed = c ? fromComment(c, entryName) : null;
        const usage = !parsed && headerText ? fromComment(headerText.replace(/\n/g, ' ').split(new RegExp(`(?=\\b${entryName}\\()`)).slice(1).join(' ') || '', entryName) : null;
        const lists = fitParams((parsed || usage || {}).lists, min - receiver, max < 0 ? -1 : max - receiver);
        const doc = parsed && parsed.doc ? parsed.doc : (c && !parsed ? c.split(/\n\s*\n/)[0].replace(/\s+/g, ' ') : '');
        return [lists.length === 1 ? lists[0] : lists, doc];
    };

    // what the registration code `body` registers; `typeVars` maps C names to type names
    const walk = (body, typeVars, depth = 0) => {
        if (depth > 4) return;
        // loops that make types from a list of names: for (...) { t = api->type(plugin, NAMES[k], ...); ... }
        const loops = [];
        for (const m of body.matchAll(/for\s*\([^)]*\)\s*\{/g)) {
            const open = m.index + m[0].length - 1;
            const end = blockEnd(body, open);
            const inner = body.slice(open + 1, end);
            const tm = /(\w+)(?:\s*=\s*[\w[\]]+)?\s*=\s*(?:api|lube)->type\(plugin,\s*(\w+)\[\w+\]/.exec(inner);
            if (tm && strings[tm[2]]) {
                const names = strings[tm[2]];
                for (const n of names) type(n);
                walk(inner, { ...typeVars, [tm[1]]: names }, depth + 1);
                loops.push([m.index, end]);
            }
        }
        let flat = body;
        for (const [s, e] of loops.reverse()) flat = flat.slice(0, s) + flat.slice(e + 1);

        for (const m of flat.matchAll(/(\w+)\s*=\s*(?:api|lube)->type\(plugin,\s*"(\w+)"/g)) {
            typeVars[m[1]] = [m[2]];
            type(m[2]);
        }
        const typesOf = (v) => typeVars[v.trim()] || [];
        const tableOf = (expr) => (/^(\w+)\[\w+\]\.name$/.exec(expr.trim()) || [])[1];
        // a table's numbers of arguments, plus what the call adds to them (TABLE[i].min + 1)
        const offset = (expr) => +((/\+\s*(\d+)\s*$/.exec(expr) || [0, 0])[1]);

        for (const m of flat.matchAll(/(?:api|lube)->(?:function|changer)\(plugin,\s*("(\w+)"|[^,]+),\s*([\w[\].]+),\s*([^,]+),\s*([^)]+)\)/g)) {
            if (m[2]) plugin.functions[m[2]] = fnEntry(m[2], m[3], evalInt(m[4]), evalInt(m[5]), 0);
            else for (const e of tables[tableOf(m[1])] || []) plugin.functions[e.name] = fnEntry(e.name, e.fn, e.min, e.max, 0);
        }
        for (const m of flat.matchAll(/(?:api|lube)->constructor\(([\w[\]]+),\s*([\w[\]]+),\s*([^,]+),\s*([^)]+)\)/g)) {
            for (const t of typesOf(m[1])) type(t).ctor = fnEntry(t, m[2], evalInt(m[3]), evalInt(m[4]), 0);
        }
        for (const m of flat.matchAll(/(?:api|lube)->method\(([\w[\]]+),\s*("(\w+)"|[^,]+),\s*([\w[\].]+),\s*([^,]+),\s*([^)]+)\)/g)) {
            const add = offset(m[5]);
            const entries = m[3] ? [{ name: m[3], fn: m[4], min: evalInt(m[5]), max: evalInt(m[6]) }]
                : (tables[tableOf(m[2])] || []).map((e) => ({ ...e, min: e.min + add, max: e.max < 0 ? e.max : e.max + add }));
            for (const e of entries) {
                methodArity[e.name] = { fn: e.fn, min: e.min, max: e.max };
                for (const t of typesOf(m[1])) type(t).methods[e.name] = fnEntry(e.name, e.fn, e.min, e.max, 1);
            }
        }
        for (const m of flat.matchAll(/(?:api|lube)->property\(([\w[\]]+),\s*("(\w+)"|[^,]+),\s*([\w[\].]+)\)/g)) {
            const entries = m[3] ? [{ name: m[3], fn: m[4] }] : tables[tableOf(m[2])] || [];
            for (const e of entries) for (const t of typesOf(m[1])) type(t).properties[e.name] = comments[e.fn] ? comments[e.fn].split(/\n\s*\n/)[0].replace(/\s+/g, ' ') : '';
        }
        for (const m of flat.matchAll(/(?:api|lube)->op\(([\w[\]]+),\s*("([^"]+)"|[^,]+),/g)) {
            const ops = m[3] ? [m[3]] : (tables[tableOf(m[2].replace('.op', '.name'))] || []).map((e) => e.name);
            for (const t of typesOf(m[1])) type(t).ops.push(...ops);
        }
        for (const m of flat.matchAll(/(?:api|lube)->constant\(plugin,\s*"(\w+)"/g)) plugin.constants[m[1]] = '';
        // helpers: name(api, Type) or name(plugin)
        for (const m of flat.matchAll(/\b(\w+)\(([^;()]*)\);/g)) {
            const f = fnBodies[m[1]];
            if (!f || !/(?:api|lube)->/.test(f.body)) continue;
            const args = m[2].split(',').map((a) => a.trim());
            const vars = { ...typeVars };
            f.params.forEach((p, i) => { if (p && typeVars[args[i]]) vars[p] = typeVars[args[i]]; });
            walk(f.body, vars, depth + 1);
        }
    };

    const pm = new RegExp(`LUBE_PLUGIN\\(${name}\\)\\s*\\{`).exec(main);
    if (pm) {
        const open = pm.index + pm[0].length - 1;
        walk(main.slice(open + 1, blockEnd(main, open)), {});
    }
    for (const t of Object.values(plugin.types)) t.ops = [...new Set(t.ops)];
    return { plugin, methodArity, comments };
}

// Asks a built plugin which functions and methods it really has.
function confirm(lube, name, plugin, methodArity, comments) {
    const types = Object.keys(plugin.types);
    const fns = Object.keys(plugin.functions);
    const lines = [`import ${name}`];
    for (const t of types) lines.push(`try { print("T ${t} " + repr(methods(${name}.${t}))) } catch e { print("T ${t} ?") }`);
    for (const f of fns) lines.push(`try { imut _ = ${name}.${f}; print("F ${f} 1") } catch e { print("F ${f} 0") }`);
    const r = cp.spawnSync(lube, ['-'], { input: lines.join('\n') + '\n', encoding: 'utf8', timeout: 20000 });
    if (r.status !== 0 || !r.stdout) return false;
    for (const line of r.stdout.split('\n')) {
        let m = /^T (\w+) (\[.*\])$/.exec(line);
        if (m) {
            const t = plugin.types[m[1]];
            const real = JSON.parse(m[2]);
            const before = t.methods;
            t.methods = {};
            for (const n of real) {
                if (before[n]) t.methods[n] = before[n];
                else if (methodArity[n]) {
                    const a = methodArity[n];
                    const c = comments[a.fn];
                    const parsed = c ? fromComment(c, n) : null;
                    t.methods[n] = [fitParams(parsed && parsed.lists, a.min - 1, a.max < 0 ? -1 : a.max - 1)[0], parsed ? parsed.doc : ''];
                } else t.methods[n] = [[], ''];
            }
            continue;
        }
        m = /^F (\w+) 0$/.exec(line);
        if (m) delete plugin.functions[m[1]];
    }
    return true;
}

function generate(src, lube) {
    const dir = path.join(src, 'plugins');
    const out = {};
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.c')).sort()) {
        const name = f.slice(0, -2);
        const text = fs.readFileSync(path.join(dir, f), 'utf8');
        if (!new RegExp(`LUBE_PLUGIN\\(${name}\\)`).test(text)) continue;
        const sub = path.join(dir, name);
        const files = [path.join(dir, f), ...(fs.existsSync(sub) && fs.statSync(sub).isDirectory()
            ? fs.readdirSync(sub).filter((x) => x.endsWith('.c')).sort().map((x) => path.join(sub, x)) : [])];
        const { plugin, methodArity, comments } = parsePlugin(name, files);
        plugin.confirmed = !!(lube && fs.existsSync(lube) && confirm(lube, name, plugin, methodArity, comments));
        out[name] = plugin;
    }
    return out;
}

module.exports = { generate, fromComment, fitParams };

if (require.main === module) {
    const defaultSrc = [path.join(__dirname, '..', '..', 'lube', 'src'), path.join(__dirname, '..', '..', '..', 'lube', 'src')].find((p) => fs.existsSync(p)) || path.join(__dirname, '..', '..', 'lube', 'src');
    const src = process.env.LUBE_SRC || defaultSrc;
    const lube = process.env.LUBE || path.join(src, '..', 'lube');
    const plugins = generate(src, lube);
    const file = path.join(__dirname, '..', 'lib', 'plugins.generated.json');
    fs.writeFileSync(file, JSON.stringify(plugins, null, 1) + '\n');
    for (const [n, p] of Object.entries(plugins)) {
        const methods = Object.values(p.types).reduce((s, t) => s + Object.keys(t.methods).length, 0);
        console.log(`${n.padEnd(11)} ${String(Object.keys(p.functions).length).padStart(4)} functions ${String(Object.keys(p.types).length).padStart(3)} types ${String(methods).padStart(4)} methods ${String(Object.keys(p.constants).length).padStart(2)} constants  ${p.confirmed ? 'confirmed by lube' : 'from the sources only'}`);
    }
    console.log(`wrote ${path.relative(process.cwd(), file)}`);
}
