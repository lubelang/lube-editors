'use strict';
// Turning VS Code breakpoints into `lube --debug` commands, and reading what
// the debugger prints. No vscode dependency, so it can be tested on its own.

const path = require('path');

// How to name a file in `b FILE:LINE`: lube reads FILE up to the first space,
// and a breakpoint matches a loaded file whose path is FILE or ends with
// /FILE. The path relative to the folder the program runs in is an ending of
// every form lube loads it under (rel, ./rel, /abs/.../rel). Returns null
// when every usable ending has a space in it.
function fileArg(file, cwd) {
    let rel = path.relative(cwd, file);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) rel = file;
    const parts = rel.split(/[\\/]/).filter(Boolean);
    const tail = [];
    for (let i = parts.length - 1; i >= 0 && !/\s/.test(parts[i]) && parts[i] !== '..'; i--) tail.unshift(parts[i]);
    if (!tail.length) return null;
    // a whole root-anchored path without spaces keeps its leading /
    const lead = tail.length === parts.length && /^[\\/]/.test(rel) ? '/' : '';
    return lead + tail.join('/');
}

// The command for one breakpoint {file, line (1-based), condition?, hitCondition?, logMessage?}.
// Returns {cmd} or {cmd: null, warning}; `warning` also goes with a command
// that had to leave something out.
function breakpointCommand(bp, cwd) {
    const f = fileArg(bp.file, cwd);
    if (!f) return { cmd: null, warning: `no breakpoint at ${bp.file}:${bp.line}: lube's debugger can't name a file whose name has a space in it` };
    const where = `${f}:${bp.line}`;
    if (bp.logMessage) return { cmd: `log ${where} ${bp.logMessage}` };
    if (bp.condition && bp.hitCondition) {
        return {
            cmd: `b ${where} if ${bp.condition}`,
            warning: `breakpoint at ${where}: lube's debugger takes a condition or a hit count, not both; kept the condition`,
        };
    }
    if (bp.condition) return { cmd: `b ${where} if ${bp.condition}` };
    if (bp.hitCondition) return { cmd: `b ${where} hits ${bp.hitCondition}` };
    return { cmd: `b ${where}` };
}

// The id lube gave the breakpoint it just set ("breakpoint 3 at ..."), or null.
function breakpointId(response) {
    const m = /(?:breakpoint|logpoint) (\d+) at /.exec(response);
    return m ? +m[1] : null;
}

// Where the program is paused, from the debugger's report before a prompt
// ("   at total (shop.lube:4)"): {file, line} or null.
function stopLocation(response) {
    const m = /^ {3}at .* \((.+):(\d+)\)\s*$/m.exec(response);
    return m ? { file: m[1], line: +m[2] } : null;
}

const PROMPT = '(lube) ';

module.exports = { fileArg, breakpointCommand, breakpointId, stopLocation, PROMPT };
