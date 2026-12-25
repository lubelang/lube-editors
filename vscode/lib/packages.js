'use strict';
// Finding Lube packages on disk, the way the interpreter does: a package
// a.b.c is the folder a/b/c, found from the main program's folder and then
// from the folders in LUBE_PATH.

const fs = require('fs');
const path = require('path');

// The folder packages are found from when checking `file`. For a file whose
// first statement is `package a.b.c` and that sits in a matching a/b/c folder,
// that is the folder above `a` (where a program using the package would be);
// otherwise it is the file's own folder.
function packageRoot(file, packageName) {
    const dir = path.dirname(file);
    if (!packageName) return dir;
    const parts = packageName.split('.');
    const dirParts = dir.split(path.sep);
    const n = parts.length;
    if (dirParts.length > n && parts.every((p, i) => dirParts[dirParts.length - n + i] === p)) {
        return dirParts.slice(0, dirParts.length - n).join(path.sep) || path.sep;
    }
    return dir;
}

// Where to look for packages: the root, then LUBE_PATH's folders.
function packageRoots(root, lubePath = process.env.LUBE_PATH || '') {
    const roots = [root];
    for (const p of lubePath.split(':')) if (p && !roots.includes(p)) roots.push(p);
    return roots;
}

const isDir = (p) => {
    try {
        return fs.statSync(p).isDirectory();
    } catch {
        return false;
    }
};

// The folder of package `name` (a.b.c), or null.
function findPackage(roots, name) {
    const rel = path.join(...name.split('.'));
    for (const r of roots) {
        const dir = path.join(r, rel);
        if (isDir(dir)) return dir;
    }
    return null;
}

// The .lube files of a package folder (not its subpackages).
function packageFiles(dir) {
    try {
        return fs.readdirSync(dir).filter((f) => f.endsWith('.lube')).sort().map((f) => path.join(dir, f));
    } catch {
        return [];
    }
}

// What `import a.b.c` refers to: the package a.b.c when that folder exists,
// otherwise the name `c` in package a.b. Returns
//   {kind: 'package', name: 'a.b.c', dir} or {kind: 'name', package: 'a.b', dir, member: 'c'}
// or null when neither exists.
function resolvePackageImport(roots, importPath) {
    const parts = importPath.split('.');
    if (parts[parts.length - 1] === '*') {
        const name = parts.slice(0, -1).join('.');
        const dir = findPackage(roots, name);
        return dir ? { kind: 'star', name, dir } : null;
    }
    const whole = findPackage(roots, importPath);
    if (whole) return { kind: 'package', name: importPath, dir: whole };
    if (parts.length < 2) return null;
    const pkg = parts.slice(0, -1).join('.');
    const dir = findPackage(roots, pkg);
    return dir ? { kind: 'name', package: pkg, dir, member: parts[parts.length - 1] } : null;
}

// Folders under `dir` that are, or contain, packages (they hold .lube files
// somewhere within a few levels), for completing import paths.
function subpackages(dir, depth = 3) {
    const out = [];
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    const hasLube = (d, left) => {
        let es;
        try {
            es = fs.readdirSync(d, { withFileTypes: true });
        } catch {
            return false;
        }
        if (es.some((e) => e.isFile() && e.name.endsWith('.lube'))) return true;
        return left > 0 && es.some((e) => e.isDirectory() && !e.name.startsWith('.') && hasLube(path.join(d, e.name), left - 1));
    };
    for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules' || !/^[A-Za-z_]\w*$/.test(e.name)) continue;
        if (hasLube(path.join(dir, e.name), depth - 1)) out.push(e.name);
    }
    return out.sort();
}

module.exports = { packageRoot, packageRoots, findPackage, packageFiles, resolvePackageImport, subpackages };
