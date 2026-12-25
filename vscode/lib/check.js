'use strict';
// Finding errors without running the program.
//
// `lube --check -` lexes, parses and resolves the program on standard input
// without running it: it exits 0 when the program is fine, or 65 with the
// error on stderr.
//
// Older lube builds have no --check (they say "unknown option" and exit 64).
// For those the extension sends the buffer to `lube -` with a `throw` put in
// front of the first line instead: lube resolves the whole program before
// running any of it, so an error is reported with status 65, and otherwise
// the throw is the first thing that runs (status 70 with the sentinel
// message), before any of the user's code. `throw` is a keyword, so no
// program can redefine it.

const SENTINEL = '__lube_vscode_check__';
const PREFIX = `throw "${SENTINEL}"; `;
const PREFIX_BYTES = Buffer.byteLength(PREFIX);

// The arguments and standard input for each way of checking.
const MODES = {
    check: { args: ['--check', '-'], input: (text) => text, prefixBytes: 0 },
    prefix: { args: ['-'], input: (text) => PREFIX + text, prefixBytes: PREFIX_BYTES },
};

// Reads lube's output: {status: 'ok' | 'error' | 'unsupported' | 'unknown', error?, related?}.
// An error is {line, col (0 when lube gave none), kind, message}, 1-based.
// `related` are errors lube found in other files first (an imported
// package's), each with its `path` as lube printed it.
function parseCheckOutput(stderr, code, mode = 'check') {
    if (code === 65) {
        const related = [];
        for (const line of stderr.split(/\r?\n/)) {
            const m = /^<stdin>:(\d+)(?::(\d+))?: ([a-z ]+?): (.*)$/.exec(line);
            if (m) return { status: 'error', error: { line: +m[1], col: m[2] ? +m[2] : 0, kind: m[3], message: m[4] }, related };
            const o = /^((?:[A-Za-z]:)?[^\s<:][^:]*\.lube):(\d+)(?::(\d+))?: ([a-z ]+?): (.*)$/.exec(line);
            if (o) related.push({ path: o[1], line: +o[2], col: o[3] ? +o[3] : 0, kind: o[4], message: o[5] });
        }
        return { status: 'unknown' };
    }
    if (mode === 'check') {
        if (code === 0) return { status: 'ok' };
        if (code === 64 && /unknown option/.test(stderr)) return { status: 'unsupported' };
        return { status: 'unknown' };
    }
    if (code === 70 && stderr.includes(SENTINEL)) return { status: 'ok' };
    return { status: 'unknown' };
}

// The message to show for an error. "package x has errors (see above)" points
// at output an editor doesn't show, so it names the first of those errors.
function errorMessage(result) {
    const { error, related = [] } = result;
    if (!related.length || !/\(see above\)$/.test(error.message)) return error.message;
    const r = related[0];
    const where = r.path.replace(/^\.\//, '');
    return `${error.message.replace(/\s*\(see above\)$/, '')}: ${where}:${r.line}: ${r.message}`;
}

// lube counts columns in bytes of UTF-8; editors count UTF-16 code units.
function byteColumnToIndex(text, bytes) {
    let b = 0, i = 0;
    while (i < text.length && b < bytes) {
        const cp = text.codePointAt(i);
        b += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
        i += cp > 0xffff ? 2 : 1;
    }
    return i;
}

const isWordChar = (c) => c !== undefined && /[A-Za-z0-9_\u0080-￿]/.test(c);
const OPERATOR_CHARS = '=<>!|&.+-*/%^~';

// Where to underline an error, as 0-based {line, start, end} over `lines`
// (the checked text split into lines). `prefixBytes` is the length of
// anything put in front of line 1 (the prefix mode).
function errorRange(lines, err, prefixBytes = 0) {
    const line = Math.max(0, Math.min(err.line - 1, lines.length - 1));
    const text = lines[line] || '';

    if (err.col > 0) {
        const bytes = err.col - 1 - (err.line === 1 ? prefixBytes : 0);
        const start = byteColumnToIndex(text, Math.max(0, bytes));
        // lube may point just past the name the message is about
        // (`parameter 'a' needs a type` points where `: Type` would go)
        if (!isWordChar(text[start])) {
            for (const m of err.message.matchAll(/'([^']+)'/g)) {
                const name = m[1];
                if (start >= name.length && text.slice(start - name.length, start) === name && !isWordChar(text[start - name.length - 1])) {
                    return { line, start: start - name.length, end: start };
                }
            }
        }
        if (start >= text.trimEnd().length) return endOfCode(lines, line);
        let end = start + 1;
        if (isWordChar(text[start])) while (isWordChar(text[end])) end++;
        else if (text[start] === '"' || text[start] === "'") end = text.trimEnd().length;
        else if (OPERATOR_CHARS.includes(text[start])) while (OPERATOR_CHARS.includes(text[end]) && text[end] !== undefined) end++;
        return { line, start, end };
    }

    // No column (resolver errors): underline the name the message quotes, if
    // it is on that line; otherwise the line's code.
    for (const m of err.message.matchAll(/'([^']+)'/g)) {
        const re = new RegExp(`(?<![A-Za-z0-9_\\u0080-\\uffff])${m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_\\u0080-\\uffff])`);
        const found = re.exec(text);
        if (found) return { line, start: found.index, end: found.index + m[1].length };
    }
    const first = text.search(/\S/);
    if (first < 0) return endOfCode(lines, line);
    return { line, start: first, end: text.trimEnd().length };
}

// An error at the end of a line or of the file: underline the last character
// of code at or before that line.
function endOfCode(lines, line) {
    let l = line;
    while (l > 0 && (lines[l] || '').trim() === '') l--;
    const len = (lines[l] || '').trimEnd().length;
    return len > 0 ? { line: l, start: len - 1, end: len } : { line: l, start: 0, end: 0 };
}

module.exports = { SENTINEL, PREFIX, MODES, parseCheckOutput, errorMessage, byteColumnToIndex, errorRange };
