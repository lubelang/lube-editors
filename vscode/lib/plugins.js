'use strict';
// What a file can use from Lube's plugins, given its imports, and the
// methods and properties of built-in and plugin types. No vscode dependency.
//
// The plugins' contents come from lib/plugins.generated.json (npm run gen:
// read from the interpreter's sources and confirmed by a built lube), with
// lib/builtins.js's hand-written PLUGINS on top: their docs and parameter
// names win.

const { PLUGINS: CURATED, TYPE_METHODS, TYPE_PROPERTIES, signature } = require('./builtins');

let GENERATED = {};
try {
    GENERATED = require('./plugins.generated.json');
} catch {
    // not generated: the hand-written plugins only
}

// Every plugin: {doc, functions: {name: [params, doc]}, types: {name: {doc,
// ctor?, methods, properties, ops}}, constants: {name: doc}}. A params entry
// is a list of names, or a list of such lists (several forms).
const PLUGINS = {};
for (const name of new Set([...Object.keys(GENERATED), ...Object.keys(CURATED)])) {
    const g = GENERATED[name] || {}, c = CURATED[name] || {};
    const types = {};
    for (const t of new Set([...Object.keys(g.types || {}), ...Object.keys(c.types || {})])) {
        const gt = (g.types || {})[t] || {}, ct = (c.types || {})[t] || {};
        types[t] = {
            doc: ct.doc || gt.doc || '',
            ctor: ct.ctor || gt.ctor,
            methods: { ...(gt.methods || {}), ...(ct.methods || {}) },
            properties: { ...(gt.properties || {}), ...(ct.properties || {}) },
            ops: gt.ops || [],
        };
    }
    PLUGINS[name] = {
        doc: c.doc || g.doc || '',
        functions: { ...(g.functions || {}), ...(c.functions || {}) },
        types,
        constants: { ...(g.constants || {}), ...(c.constants || {}) },
    };
}

const forms = (params) => (Array.isArray(params[0]) ? params : [params]);

// A plugin member: {plugin, name, kind: 'function' | 'type' | 'constant', params?, doc, ctor?, methods?, properties?, ops?}.
function member(plugin, name) {
    const p = PLUGINS[plugin];
    if (!p) return null;
    if (p.functions[name]) {
        const [params, doc] = p.functions[name];
        return { plugin, name, kind: 'function', params, doc };
    }
    if (p.types[name]) return { plugin, name, kind: 'type', ...p.types[name] };
    if (name in p.constants) return { plugin, name, kind: 'constant', doc: p.constants[name] };
    return null;
}

function members(plugin) {
    const p = PLUGINS[plugin];
    return p ? [...Object.keys(p.functions), ...Object.keys(p.types), ...Object.keys(p.constants)].map((n) => member(plugin, n)) : [];
}

// What the file's package imports bring in from the plugins:
//   bare:    name -> member        (import fs.*, import fs.open, import gfx.rgb as color3)
//   objects: binding -> plugin     (import fs, import audio as sfx)
//   used:    the plugins imported in any form
function pluginScope(analysis) {
    const bare = new Map(), objects = new Map(), used = new Set();
    for (const imp of analysis.packageImports || []) {
        const parts = imp.segments.map((s) => s.name);
        if (!PLUGINS[parts[0]]) continue;
        const plugin = parts[0];
        used.add(plugin);
        if (parts.length === 1) {
            objects.set(imp.alias ? imp.alias.name : plugin, plugin);
        } else if (parts.length === 2 && imp.star) {
            for (const m of members(plugin)) bare.set(m.name, m);
        } else if (parts.length === 2) {
            const m = member(plugin, parts[1]);
            if (m) bare.set(imp.alias ? imp.alias.name : m.name, m);
        }
    }
    return { bare, objects, used };
}

// The methods called `name` on a value of unknown type: those of the built-in
// types (Bytes, Money), and of the plugins' types in use. [{owner, plugin?, name, params, doc}]
function methodsNamed(name, used) {
    const out = [];
    for (const [tname, methods] of Object.entries(TYPE_METHODS)) {
        if (methods[name]) out.push({ owner: tname, name, params: methods[name][0], doc: methods[name][1] });
    }
    for (const plugin of used) {
        for (const [tname, t] of Object.entries(PLUGINS[plugin].types)) {
            if (t.methods[name]) out.push({ owner: tname, plugin, name, params: t.methods[name][0], doc: t.methods[name][1] });
        }
    }
    return out;
}

// The properties called `name` (x.name, read-only) of the built-in types and
// of the plugins' types in use.
function propertiesNamed(name, used) {
    const out = [];
    for (const [tname, props] of Object.entries(TYPE_PROPERTIES)) {
        if (name in props) out.push({ owner: tname, name, doc: props[name], property: true });
    }
    for (const plugin of used) {
        for (const [tname, t] of Object.entries(PLUGINS[plugin].types)) {
            if (name in t.properties) out.push({ owner: tname, plugin, name, doc: t.properties[name], property: true });
        }
    }
    return out;
}

// Every method and property of those types, for completion after a dot.
function allMembers(used) {
    const out = [];
    for (const [tname, methods] of Object.entries(TYPE_METHODS)) {
        for (const [n, [params, doc]] of Object.entries(methods)) out.push({ owner: tname, name: n, params, doc });
    }
    for (const [tname, props] of Object.entries(TYPE_PROPERTIES)) {
        for (const [n, doc] of Object.entries(props)) out.push({ owner: tname, name: n, doc, property: true });
    }
    for (const plugin of used) {
        for (const [tname, t] of Object.entries(PLUGINS[plugin].types)) {
            for (const [n, [params, doc]] of Object.entries(t.methods)) out.push({ owner: tname, plugin, name: n, params, doc });
            for (const [n, doc] of Object.entries(t.properties)) out.push({ owner: tname, plugin, name: n, doc, property: true });
        }
    }
    return out;
}

// The signatures to show for a member: a function's, a type's constructor, or
// a method's (labelled with its type). A list: some have several forms.
function memberSignatures(m) {
    if (m.kind === 'type') return forms(m.ctor ? m.ctor[0] : []).map((p) => signature(m.name, p));
    if (m.kind === 'constant' || m.property) return [];
    const label = m.owner ? `${m.owner}.${m.name}` : m.name;
    return forms(m.params).map((p) => signature(label, p));
}

module.exports = { PLUGINS, member, members, pluginScope, methodsNamed, propertiesNamed, allMembers, memberSignatures };
