'use strict';
// A tolerant reading of Lube source for editor features: a tokenizer that
// follows src/lexer.c (string interpolation, where newlines end statements)
// and a scope analysis that finds declarations and what each name refers to.
// It never throws: unfinished code while typing still gives useful results.

const KEYWORDS = new Set(require('./builtins').KEYWORDS);

const OPEN = { '(': ')', '[': ']', '{': '}' };
const CLOSE = { ')': '(', ']': '[', '}': '{' };

const isDigit = (c) => c >= '0' && c <= '9';
const isHex = (c) => isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
const isIdentStart = (c) =>
    (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || (c !== undefined && c.charCodeAt(0) >= 0x80);
const isIdentChar = (c) => isIdentStart(c) || isDigit(c);

/* ---------------------------------------------------------------------------
 * Tokenizer
 * ------------------------------------------------------------------------- */

// Token types: ident, keyword, number, string, punct, comment, newline, invalid.
// Tokens inside a string's {interpolation} have `interp: true`.

function canEndStatement(t) {
    if (!t) return false;
    switch (t.type) {
        case 'ident': case 'number': case 'string': return true;
        case 'keyword': return ['true', 'false', 'nil', 'this', 'return', 'break', 'continue'].includes(t.value);
        case 'punct': return t.value === ')' || t.value === ']' || t.value === '}';
        default: return false;
    }
}

function startsWord(text, p, end, word) {
    return text.startsWith(word, p) && p + word.length <= end && !isIdentChar(text[p + word.length]);
}

// Does the next non-blank line continue the current expression?
function nextLineContinues(text, p, end) {
    for (;;) {
        while (p < end && ' \t\r\n'.includes(text[p])) p++;
        if (p < end && (text[p] === '#' || (text[p] === '/' && text[p + 1] === '/'))) {
            while (p < end && text[p] !== '\n') p++;
            continue;
        }
        break;
    }
    if (p < end && text[p] === '|') return true;  // a pipe, or ||
    if (end - p >= 2) {
        const a = text[p], b = text[p + 1];
        if (a === '&' && b === '&') return true;
        if (a === '.' && b !== '.') return true;
    }
    return startsWord(text, p, end, 'and') || startsWord(text, p, end, 'or');
}

// Given p at an opening quote, the index just past the closing quote, or -1.
function skipString(text, p, end, level = 1) {
    if (level > 32) return -1;
    const q = text[p++];
    let depth = 0;
    while (p < end) {
        const c = text[p];
        if (c === '\\') {
            if (p + 1 >= end) return -1;
            p += 2;
            continue;
        }
        if (q === '"') {
            if (c === '{') { depth++; p++; continue; }
            if (c === '}' && depth > 0) { depth--; p++; continue; }
            if (depth > 0 && (c === '"' || c === "'")) {
                p = skipString(text, p, end, level + 1);
                if (p < 0) return -1;
                continue;
            }
        }
        if (c === q && depth === 0) return p + 1;
        p++;
    }
    return -1;
}

// The {interpolation} regions (without the braces) of a double-quoted string
// spanning [start, stop), where stop is past the closing quote.
function interpolations(text, start, stop, closed) {
    const regions = [];
    const end = closed ? stop - 1 : stop;
    let p = start + 1;
    while (p < end) {
        const c = text[p];
        if (c === '\\') { p += 2; continue; }
        if (c === '{') {
            const begin = p + 1;
            let q = begin, depth = 1;
            while (q < end) {
                const d = text[q];
                if (d === '\\') { q += 2; continue; }
                if (d === '"' || d === "'") {
                    const r = skipString(text, q, end, 2);
                    if (r < 0) { q = end; break; }
                    q = r;
                    continue;
                }
                if (d === '{') depth++;
                else if (d === '}' && --depth === 0) break;
                q++;
            }
            regions.push({ start: begin, end: Math.min(q, end) });
            p = q + 1;
            continue;
        }
        p++;
    }
    return regions;
}

function scanNumber(text, p, end) {
    if (text[p] === '0' && (text[p + 1] === 'x' || text[p + 1] === 'X')) {
        p += 2;
        while (p < end && (isHex(text[p]) || text[p] === '_')) p++;
        return p;
    }
    while (p < end && (isDigit(text[p]) || text[p] === '_')) p++;
    if (text[p] === '.' && isDigit(text[p + 1])) {
        p++;
        while (p < end && (isDigit(text[p]) || text[p] === '_')) p++;
    }
    if (text[p] === 'e' || text[p] === 'E') {
        let q = p + 1;
        if (text[q] === '+' || text[q] === '-') q++;
        if (isDigit(text[q])) {
            p = q;
            while (p < end && isDigit(text[p])) p++;
        }
    }
    return p;
}

const OPERATORS = ['..=', '<<=', '>>=', '..', '**', '+=', '-=', '*=', '/=', '%=', '&=', '^=', '<<', '>>', '==', '=>', '!=', '<=', '>=', '||', '&&'];

function tokenize(text) {
    const out = [];
    lexRange(text, 0, text.length, false, out);
    return out;
}

function lexRange(text, begin, end, inInterp, out) {
    const brackets = [];
    let last = null;
    const push = (type, value, start, stop) => {
        const t = { type, value, start, end: stop };
        if (inInterp) t.interp = true;
        out.push(t);
        if (type !== 'comment') last = t;
        return t;
    };
    let i = begin;
    while (i < end) {
        const c = text[i];
        if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
        if (c === '#' || (c === '/' && text[i + 1] === '/' && i + 1 < end)) {
            let j = i;
            while (j < end && text[j] !== '\n') j++;
            push('comment', text.slice(i, j), i, j);
            i = j;
            continue;
        }
        if (c === '\n') {
            const matters = brackets.length === 0 || brackets[brackets.length - 1] === '{';
            if (!inInterp && matters && canEndStatement(last) && !nextLineContinues(text, i + 1, end)) {
                push('newline', '\n', i, i + 1);
            }
            i++;
            continue;
        }
        if (c === '\\') {
            let j = i + 1;
            while (j < end && (text[j] === ' ' || text[j] === '\t' || text[j] === '\r')) j++;
            if (j < end && text[j] === '\n') { i = j + 1; continue; }
            push('invalid', c, i, i + 1);
            i++;
            continue;
        }
        if (isDigit(c)) {
            const j = scanNumber(text, i, end);
            push('number', text.slice(i, j), i, j);
            i = j;
            continue;
        }
        if (isIdentStart(c)) {
            let j = i + 1;
            while (j < end && isIdentChar(text[j])) j++;
            const word = text.slice(i, j);
            // after '.', a keyword is a name (np.var, o.in), as in src/lexer.c
            const afterDot = last && last.type === 'punct' && last.value === '.';
            push(KEYWORDS.has(word) && !afterDot ? 'keyword' : 'ident', word, i, j);
            i = j;
            continue;
        }
        if (c === '"' || c === "'") {
            let j = skipString(text, i, end);
            const closed = j >= 0;
            if (!closed) {  // unterminated: end it at the end of the line, as the user is probably still typing
                j = text.indexOf('\n', i);
                if (j < 0 || j > end) j = end;
            }
            const tok = push('string', text.slice(i, j), i, j);
            tok.interps = [];
            if (!closed) tok.unterminated = true;
            if (c === '"') {
                for (const r of interpolations(text, i, j, closed)) {
                    tok.interps.push(r);
                    lexRange(text, r.start, r.end, true, out);
                }
            }
            i = j;
            continue;
        }
        const op = OPERATORS.find((o) => text.startsWith(o, i) && i + o.length <= end);
        if (op) {
            push('punct', op, i, i + op.length);
            i += op.length;
            continue;
        }
        if ('()[]{},:;.+-*/%=!<>&|@^~'.includes(c)) {  // @: matrix product; ^, ~: bitwise
            if (OPEN[c]) brackets.push(c);
            else if (CLOSE[c] && brackets.length) brackets.pop();
            push('punct', c, i, i + 1);
            i++;
            continue;
        }
        push('invalid', c, i, i + 1);
        i++;
    }
    if (!inInterp && canEndStatement(last)) push('newline', '', end, end);
}

/* ---------------------------------------------------------------------------
 * Analysis
 * ------------------------------------------------------------------------- */

// Declaration kinds: class, fn, imut, mut, param, loop, catch.
//   className                  for a method, constructor or field: its class
//   name, kind, start/end      the name's offsets
//   scopeStart/scopeEnd        where the name can be used
//   global                     a top-level name, visible everywhere (and to importers)
//   params                     for functions (and imut/mut holding an fn): [{name, ref, mutable, defaultText}]
//   declStart, declEnd         the whole declaration (fn: through its body)
//   owner                      for a param: the function's name (or null for an anonymous fn)

function analyze(text) {
    const all = tokenize(text);
    const toks = all.filter((t) => !t.interp && t.type !== 'comment');
    const n = toks.length;

    // Match brackets; an unmatched opener runs to the end of the file.
    const match = new Array(n).fill(-1);
    const stack = [];
    for (let i = 0; i < n; i++) {
        const t = toks[i];
        if (t.type !== 'punct') continue;
        if (OPEN[t.value]) stack.push(i);
        else if (CLOSE[t.value]) {
            for (let k = stack.length - 1; k >= 0; k--) {
                if (toks[stack[k]].value === CLOSE[t.value]) {
                    match[stack[k]] = i;
                    match[i] = stack[k];
                    stack.length = k;
                    break;
                }
            }
        }
    }
    const closeEnd = (i) => (match[i] >= 0 ? toks[match[i]].end : text.length);

    const blocks = [];
    for (let i = 0; i < n; i++) {
        if (toks[i].value === '{' && toks[i].type === 'punct') blocks.push({ start: toks[i].start, end: closeEnd(i) });
    }
    // The innermost { } block containing an offset (blocks are sorted by start).
    const blockAt = (off) => {
        let best = null;
        for (const b of blocks) {
            if (b.start > off) break;
            if (off < b.end && (!best || b.start >= best.start)) best = b;
        }
        return best;
    };

    const decls = [];
    const imports = [];
    const reactions = [];  // on blocks: {names, start, end, nameStart, nameEnd, params, whenText}
    const packageImports = [];  // import a.b.c [as x] / a.b.*: {path, segments, star, alias, start, end}
    let packageLine = null;  // package a.b.c: {name, start, end, segments}

    // a.b.c (and a trailing .* when `star`) starting at token k: the parts as
    // {name, start, end}, and the index of the token after them.
    const dottedPath = (k, star) => {
        const segments = [{ name: toks[k].value, start: toks[k].start, end: toks[k].end }];
        let j = k + 1;
        while (toks[j] && toks[j].value === '.' && toks[j + 1]) {
            const s = toks[j + 1];
            if (s.type === 'ident' || (star && s.value === '*')) {
                segments.push({ name: s.value, start: s.start, end: s.end });
                j += 2;
                if (s.value === '*') break;
            } else break;
        }
        return { segments, j };
    };
    const skip = new Set();  // tokens already read as parameters

    // Where an `=> expression` body starting at token k ends.
    const arrowEnd = (k) => {
        for (let i = k + 1; i < n; i++) {
            const t = toks[i];
            if (t.type === 'newline') return t.start;
            if (t.type !== 'punct') continue;
            if (OPEN[t.value]) {
                if (match[i] < 0) return text.length;
                i = match[i];
                continue;
            }
            if (CLOSE[t.value] || t.value === ',' || t.value === ';') return t.start;
        }
        return text.length;
    };

    // The body block of `for` / `if`-like headers: the first `{` at depth 0
    // after token k that follows something that can end an expression.
    const bodyBrace = (k) => {
        for (let i = k + 1; i < n; i++) {
            const t = toks[i];
            if (t.type === 'newline') return -1;
            if (t.type !== 'punct') continue;
            if (t.value === '{' && canEndStatement(toks[i - 1]) && i - 1 > k) return i;
            if (OPEN[t.value]) {
                if (match[i] < 0) return -1;
                i = match[i];
            } else if (CLOSE[t.value]) return -1;
        }
        return -1;
    };

    // Parameters between the parens at token p, ending at match[p].
    const readParams = (p, owner, bodyStart, bodyEnd) => {
        const params = [];
        const close = match[p] >= 0 ? match[p] : n;
        let i = p + 1;
        while (i < close) {
            let mutable = false, ref = false;
            if (toks[i].type === 'keyword' && toks[i].value === 'mut') { mutable = true; skip.add(i); i++; }
            if (i < close && toks[i].value === '&') { ref = true; i++; }
            if (i < close && toks[i].type === 'ident') {
                const nameTok = toks[i];
                skip.add(i);
                i++;
                let typeText = null, defaultText = null;
                if (i < close && toks[i].value === ':') {  // name: Type
                    const from = ++i;
                    while (i < close && toks[i].value !== ',' && toks[i].value !== '=') {
                        if (OPEN[toks[i].value] && match[i] >= 0) i = match[i];
                        i++;
                    }
                    if (from < i) typeText = text.slice(toks[from].start, toks[i - 1].end);
                }
                if (i < close && toks[i].value === '=') {
                    const from = i + 1;
                    while (i < close && toks[i].value !== ',') {
                        if (OPEN[toks[i].value] && match[i] >= 0) i = match[i];
                        i++;
                    }
                    if (from < i) defaultText = text.slice(toks[from].start, toks[i - 1].end);
                }
                params.push({ name: nameTok.value, ref, mutable, typeText, defaultText });
                decls.push({
                    name: nameTok.value, kind: 'param', start: nameTok.start, end: nameTok.end,
                    scopeStart: bodyStart, scopeEnd: bodyEnd, global: false, ref, mutable, typeText, owner,
                    declStart: nameTok.start, declEnd: nameTok.end,
                });
            }
            while (i < close && toks[i].value !== ',') {
                if (OPEN[toks[i].value] && match[i] >= 0) i = match[i];
                i++;
            }
            i++;  // past the comma
        }
        return params;
    };

    // Reads `fn name? (params) (: ReturnType)? body` at token i.
    // Returns {params, returnType, bodyStart, bodyEnd}.
    const readFunction = (i, owner) => {
        const p = toks[i + 1] && toks[i + 1].type === 'ident' ? i + 2 : i + 1;
        if (!toks[p] || toks[p].value !== '(') return null;
        const close = match[p];
        let bodyStart = close >= 0 ? toks[close].end : text.length;
        let bodyEnd = text.length;
        let k = close >= 0 ? close + 1 : n;
        let returnType = null;
        if (toks[k] && toks[k].value === ':') {  // a return type: Name, Name[], Map[K, V]
            const from = ++k;
            if (toks[k] && toks[k].type === 'ident') k++;
            while (toks[k] && toks[k].value === '[') k = match[k] >= 0 ? match[k] + 1 : n;
            if (from < k) returnType = text.slice(toks[from].start, toks[k - 1].end);
        }
        const next = toks[k];
        if (next && next.value === '{') {
            bodyStart = next.start;
            bodyEnd = closeEnd(k);
        } else if (next && next.value === '=>') {
            bodyStart = next.end;
            bodyEnd = arrowEnd(k);
        }
        const params = readParams(p, owner, bodyStart, bodyEnd);
        return { params, returnType, bodyStart, bodyEnd };
    };

    // class Name extends Parent { ... }: the body's `{` offset -> class name.
    const classBodies = new Map();
    for (let i = 0; i < n; i++) {
        const t = toks[i];
        if (t.type !== 'keyword' || t.value !== 'class' || !toks[i + 1] || toks[i + 1].type !== 'ident') continue;
        let j = i + 2;
        if (toks[j] && toks[j].value === 'extends' && toks[j + 1] && toks[j + 1].type === 'ident') j += 2;
        if (toks[j] && toks[j].value === '{') classBodies.set(toks[j].start, { name: toks[i + 1].value, brace: j });
    }
    const classOf = (block) => (block && classBodies.has(block.start) ? classBodies.get(block.start).name : null);

    for (let i = 0; i < n; i++) {
        const t = toks[i];
        if (skip.has(i)) continue;
        const next = toks[i + 1];

        // constructor(params) { ... } directly in a class body
        if (t.type === 'ident' && t.value === 'constructor' && next && next.value === '(') {
            const block = blockAt(t.start);
            const className = classOf(block);
            if (!className) continue;
            const fnInfo = readFunction(i, className);
            if (!fnInfo) continue;
            decls.push({
                name: 'constructor', kind: 'fn', start: t.start, end: t.end, scopeStart: t.start, scopeEnd: t.end,
                global: false, params: fnInfo.params, declStart: t.start, declEnd: fnInfo.bodyEnd,
                bodyStart: fnInfo.bodyStart, className, ctor: true,
            });
            continue;
        }
        if (t.type !== 'keyword') continue;

        // on TARGET[, TARGET...] [(old, new)] [when EXPR] { block }
        // A target is a var it watches (a reference, not a declaration): a
        // name, or a field path such as player.hp or this.hp. Top level, or
        // inside a function, where it lasts until the code around it ends.
        const startsTarget = (tok) => tok && (tok.type === 'ident' || (tok.type === 'keyword' && tok.value === 'this'));
        if (t.value === 'on' && startsTarget(next)) {
            const names = [];  // {value: 'player.hp', start, end}
            let j = i + 1;
            for (;;) {
                const first = toks[j];
                let last = first;
                j++;
                while (toks[j] && toks[j].value === '.' && toks[j + 1] && toks[j + 1].type === 'ident') {
                    last = toks[j + 1];
                    j += 2;
                }
                names.push({ value: text.slice(first.start, last.end), start: first.start, end: last.end });
                if (toks[j] && toks[j].value === ',' && startsTarget(toks[j + 1])) j++;
                else break;
            }
            let paramsAt = -1;
            if (toks[j] && toks[j].value === '(') {
                paramsAt = j;
                j = match[j] >= 0 ? match[j] + 1 : n;
            }
            let brace = -1, whenAt = -1;
            if (toks[j] && toks[j].type === 'ident' && toks[j].value === 'when') {
                whenAt = j;
                brace = bodyBrace(j);
            } else if (toks[j] && toks[j].value === '{') {
                brace = j;
            }
            const end = brace >= 0 ? closeEnd(brace) : toks[j] ? toks[j].start : text.length;
            // (old, new) can be used in the `when` condition and in the block
            const scopeStart = paramsAt >= 0 && match[paramsAt] >= 0 ? toks[match[paramsAt]].end : names[names.length - 1].end;
            const label = 'on ' + names.map((x) => x.value).join(', ');
            const params = paramsAt >= 0 ? readParams(paramsAt, label, scopeStart, end) : [];
            reactions.push({
                names: names.map((x) => x.value), start: t.start, end, label, params,
                nameStart: names[0].start, nameEnd: names[names.length - 1].end,
                whenText: whenAt >= 0 && brace > whenAt + 1 ? text.slice(toks[whenAt + 1].start, toks[brace - 1].end) : null,
            });
            continue;
        }

        if (t.value === 'class' && next && next.type === 'ident') {
            const block = blockAt(t.start);
            const body = [...classBodies.values()].find((c) => c.brace > i && c.name === next.value && toks[c.brace].start > next.start);
            const parent = toks[i + 2] && toks[i + 2].value === 'extends' && toks[i + 3] && toks[i + 3].type === 'ident' ? toks[i + 3].value : null;
            decls.push({
                name: next.value, kind: 'class', start: next.start, end: next.end,
                scopeStart: block ? block.start : 0, scopeEnd: block ? block.end : text.length,
                global: !block, parent, declStart: t.start, declEnd: body ? closeEnd(body.brace) : next.end,
            });
            continue;
        }

        if (t.value === 'fn') {
            const named = next && next.type === 'ident' && toks[i + 2] && toks[i + 2].value === '(';
            const fnInfo = readFunction(i, named ? next.value : null);
            if (!fnInfo || !named) continue;
            const block = blockAt(t.start);
            const className = classOf(block);
            decls.push({
                name: next.value, kind: 'fn', start: next.start, end: next.end,
                // a method is reached through its instance (x.name()), not by its bare name
                scopeStart: className ? next.start : block ? block.start : 0,
                scopeEnd: className ? next.end : block ? block.end : text.length,
                global: !block, params: fnInfo.params, returnType: fnInfo.returnType, declStart: t.start, declEnd: fnInfo.bodyEnd,
                bodyStart: fnInfo.bodyStart, className,
            });
            continue;
        }

        if ((t.value === 'imut' || t.value === 'mut') && next && next.type === 'ident') {
            const block = blockAt(t.start);
            const className = classOf(block);
            const d = {
                name: next.value, kind: t.value, start: next.start, end: next.end,
                scopeStart: className ? next.start : block ? next.end : 0,
                scopeEnd: className ? next.end : block ? block.end : text.length,
                global: !block, declStart: t.start, declEnd: next.end, className, field: !!className,
            };
            // `imut f = fn(...)`: remember the parameters for hover and signature help.
            const eq = toks[i + 2], value = toks[i + 3];
            if (eq && eq.value === '=' && value) {
                d.valueStart = value.start;
                if (value.type === 'keyword' && value.value === 'fn' && toks[i + 4] && toks[i + 4].value === '(') {
                    const fnInfo = readFunction(i + 3, next.value);
                    if (fnInfo) {
                        d.params = fnInfo.params;
                        d.returnType = fnInfo.returnType;
                        d.declEnd = fnInfo.bodyEnd;
                    }
                }
            }
            decls.push(d);
            continue;
        }

        if (t.value === 'for' && next && next.type === 'ident') {
            const names = [next];
            let j = i + 2;
            if (toks[j] && toks[j].value === ',' && toks[j + 1] && toks[j + 1].type === 'ident') {
                names.push(toks[j + 1]);
                j += 2;
            }
            if (!toks[j] || toks[j].value !== 'in') continue;
            const b = bodyBrace(j);
            const scopeStart = b >= 0 ? toks[b].start : next.end;
            const scopeEnd = b >= 0 ? closeEnd(b) : next.end;
            for (const nt of names) {
                decls.push({
                    name: nt.value, kind: 'loop', start: nt.start, end: nt.end, scopeStart, scopeEnd,
                    global: false, declStart: t.start, declEnd: nt.end,
                });
            }
            continue;
        }

        if (t.value === 'catch' && next && next.type === 'ident') {
            const b = toks[i + 2] && toks[i + 2].value === '{' ? i + 2 : -1;
            decls.push({
                name: next.value, kind: 'catch', start: next.start, end: next.end,
                scopeStart: b >= 0 ? toks[b].start : next.end, scopeEnd: b >= 0 ? closeEnd(b) : next.end,
                global: false, declStart: t.start, declEnd: next.end,
            });
            continue;
        }

        if (t.value === 'import' && next && next.type === 'string' && !next.unterminated && next.interps.length === 0) {
            imports.push({ path: next.value.slice(1, -1), start: next.start, end: next.end });
            continue;
        }

        // import a.b.Name, import a.b.Name as Alias, import a.b.*, import a.b, import a.b as geo
        if (t.value === 'import' && next && next.type === 'ident') {
            const { segments, j } = dottedPath(i + 1, true);
            const star = segments[segments.length - 1].name === '*';
            let alias = null, end = segments[segments.length - 1].end, k = j;
            if (!star && toks[k] && toks[k].type === 'ident' && toks[k].value === 'as' && toks[k + 1] && toks[k + 1].type === 'ident') {
                alias = { name: toks[k + 1].value, start: toks[k + 1].start, end: toks[k + 1].end };
                end = alias.end;
            }
            const imp = { path: segments.map((s) => s.name).join('.'), segments, star, alias, start: t.start, end };
            packageImports.push(imp);
            if (!star) {
                // the name it binds: the alias, or the path's last part (a package or a name in one)
                const bound = alias || segments[segments.length - 1];
                decls.push({
                    name: bound.name, kind: 'import', start: bound.start, end: bound.end, scopeStart: 0, scopeEnd: text.length,
                    global: true, declStart: t.start, declEnd: end, importPath: imp.path,
                });
            }
            continue;
        }

        // package a.b.c: only as a file's first statement
        if (t.value === 'package' && next && next.type === 'ident' && i === 0) {
            const { segments } = dottedPath(i + 1, false);
            packageLine = { name: segments.map((s) => s.name).join('.'), start: t.start, end: segments[segments.length - 1].end, segments };
        }
    }

    return { text, all, toks, decls, imports, packageImports, packageLine, reactions, blocks, lineStarts: lineStarts(text) };
}

function lineStarts(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
    return starts;
}

function lineOf(a, off) {
    let lo = 0, hi = a.lineStarts.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (a.lineStarts[mid] <= off) lo = mid;
        else hi = mid - 1;
    }
    return lo;
}

function lineText(a, line) {
    const start = a.lineStarts[line];
    const next = line + 1 < a.lineStarts.length ? a.lineStarts[line + 1] - 1 : a.text.length;
    return a.text.slice(start, next).replace(/\r$/, '');
}

/* ---------------------------------------------------------------------------
 * Queries
 * ------------------------------------------------------------------------- */

// 'comment', 'string' (the literal text of a string) or 'code'.
function contextAt(a, off) {
    for (const t of a.all) {
        if (t.start >= off) break;
        if (t.type === 'comment' && off > t.start && off <= t.end) return 'comment';
        if (t.type === 'string' && off > t.start && (off < t.end || (t.unterminated && off === t.end))) {
            if (t.interps.some((r) => off >= r.start && off <= r.end)) continue;
            return 'string';
        }
    }
    return 'code';
}

// What the name at `off` refers to, among this file's declarations.
function findDefinition(a, off, name) {
    let best = null;
    for (const d of a.decls) {
        if (d.name !== name) continue;
        if (off >= d.start && off <= d.end) return d;  // on the declaration itself
        if (off < d.scopeStart || off > d.scopeEnd) continue;
        if (!best) { best = d; continue; }
        const span = d.scopeEnd - d.scopeStart, bestSpan = best.scopeEnd - best.scopeStart;
        if (span < bestSpan || (span === bestSpan && d.start <= off && d.start > best.start)) best = d;
    }
    return best;
}

// Declarations usable at `off`, one per name (the innermost wins).
function visibleDecls(a, off) {
    const byName = new Map();
    for (const d of a.decls) {
        if (off < d.scopeStart || off > d.scopeEnd) continue;
        if (off >= d.start && off <= d.end) continue;  // the name being typed in its own declaration
        const prev = byName.get(d.name);
        if (!prev || d.scopeEnd - d.scopeStart < prev.scopeEnd - prev.scopeStart) byName.set(d.name, d);
    }
    return [...byName.values()];
}

// The identifier around `off`, as {name, start, end}, or null.
function identAt(text, off) {
    let s = off, e = off;
    while (s > 0 && isIdentChar(text[s - 1])) s--;
    while (e < text.length && isIdentChar(text[e])) e++;
    if (s === e || isDigit(text[s])) return null;
    return { name: text.slice(s, e), start: s, end: e };
}

// Is the identifier starting at `start` written after a `.` (a field or a
// method-style call), and is it followed by `(`?
function memberInfo(text, start, end) {
    let p = start - 1;
    while (p >= 0 && (text[p] === ' ' || text[p] === '\t')) p--;
    const member = p >= 0 && text[p] === '.' && text[p - 1] !== '.';
    let q = end;
    while (q < text.length && (text[q] === ' ' || text[q] === '\t')) q++;
    return { member, call: text[q] === '(' };
}

// The call whose argument list contains `off`:
// {name, nameStart, arg, style} where style is 'call', 'method' (x.f(...))
// or 'pipe' (x | f(...)), in which case the first argument is implicit.
function callAt(a, off) {
    const region = (() => {
        for (const t of a.all) {
            if (t.type === 'string' && off > t.start && off < t.end) {
                const r = t.interps.find((r) => off >= r.start && off <= r.end);
                if (r) return r;
            }
        }
        return null;
    })();
    const list = a.all.filter((t) => t.type !== 'comment' && t.type !== 'newline' && t.end <= off &&
        (region ? t.interp && t.start >= region.start && t.end <= region.end : !t.interp));
    let depth = 0, commas = 0;
    for (let i = list.length - 1; i >= 0; i--) {
        const t = list[i];
        if (t.type !== 'punct') continue;
        if (CLOSE[t.value]) depth++;
        else if (OPEN[t.value]) {
            if (depth > 0) { depth--; continue; }
            if (t.value !== '(') return null;
            const callee = list[i - 1];
            if (!callee || callee.type !== 'ident') return null;
            const before = list[i - 2];
            if (before && before.type === 'keyword' && before.value === 'fn') return null;
            const style = before && before.value === '.' ? 'method' : before && before.value === '|' ? 'pipe' : 'call';
            return { name: callee.value, nameStart: callee.start, arg: commas, style };
        } else if (t.value === ',' && depth === 0) commas++;
    }
    return null;
}

// The comment lines directly above a declaration (or a comment at the end of
// its line), without the comment markers.
function docComment(a, d) {
    const line = lineOf(a, d.declStart);
    const lines = [];
    for (let l = line - 1; l >= 0; l--) {
        const s = lineText(a, l).trim();
        if (!/^(#|\/\/)/.test(s) || s.startsWith('#!') || /^#strict$/.test(s)) break;
        lines.unshift(s.replace(/^(#|\/\/)\s?/, ''));
    }
    if (lines.length) return lines.join('\n');
    const end = a.lineStarts[line + 1] !== undefined ? a.lineStarts[line + 1] : a.text.length;
    const trailing = a.all.find((t) => t.type === 'comment' && t.start > d.declStart && t.start < end);
    return trailing ? trailing.value.replace(/^(#|\/\/)\s?/, '') : '';
}

function paramText(p) {
    return (p.mutable ? 'mut ' : '') + (p.ref ? '&' : '') + p.name + (p.typeText ? ': ' + p.typeText : '') +
        (p.defaultText ? ' = ' + p.defaultText : '');
}

// "fn name(a, b = 1)", "imut x = 42", "(parameter) &acct", ...
function declSignature(a, d) {
    switch (d.kind) {
        case 'class':
            return `class ${d.name}${d.parent ? ' extends ' + d.parent : ''}`;
        case 'fn':
            if (d.ctor) return `constructor(${d.params.map(paramText).join(', ')})`;
            return `fn ${d.name}(${d.params.map(paramText).join(', ')})${d.returnType ? ': ' + d.returnType : ''}`;
        case 'imut':
        case 'mut': {
            if (d.params) return `${d.kind} ${d.name} = fn(${d.params.map(paramText).join(', ')})${d.returnType ? ': ' + d.returnType : ''}`;
            const line = lineText(a, lineOf(a, d.declStart));
            const col = d.declStart - a.lineStarts[lineOf(a, d.declStart)];
            let s = line.slice(col).replace(/\s+(#|\/\/).*$/, '').trim();
            if (s.length > 80) s = s.slice(0, 77) + '...';
            return s;
        }
        case 'param':
            return `(parameter) ${d.mutable ? 'mut ' : ''}${d.ref ? '&' : ''}${d.name}${d.typeText ? ': ' + d.typeText : ''}`;
        case 'loop':
            return `(loop variable) ${d.name}`;
        case 'catch':
            return `(caught error) ${d.name}`;
        case 'import':
            return `(import) ${d.importPath}${d.importPath.split('.').pop() !== d.name ? ' as ' + d.name : ''}`;
        default:
            return d.name;
    }
}

module.exports = {
    tokenize, analyze, contextAt, findDefinition, visibleDecls, identAt, memberInfo, callAt,
    docComment, declSignature, paramText, lineOf, lineText,
};
