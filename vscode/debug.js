'use strict';
// Debugging with `lube --debug` in a terminal the extension drives.
//
// The extension runs the debugger behind a pseudoterminal: it passes the
// breakpoints set in the editor (with their conditions, hit counts and log
// messages) to the debugger at its prompt, and keeps passing changes made
// while the program is paused. You type debugger commands (n, s, p expr,
// locals, bt, ...) in the terminal, and the line where the program is paused
// is highlighted in the editor.
//
// Commands are only sent at a `(lube) ` prompt: while the program runs, its
// standard input is the program's (input() reads what you type).

const vscode = require('vscode');
const cp = require('child_process');
const path = require('path');
const D = require('./lib/debugcmd');

const DIM = (s) => `\x1b[2m${s}\x1b[0m`;

let stopDecoration;

class DebugSession {
    constructor({ exe, file, args = [], cwd, name, log = () => {} }) {
        this.exe = exe;
        this.file = file;
        this.args = args;
        this.cwd = cwd;
        this.log = log;
        this.writeEmitter = new vscode.EventEmitter();
        this.closeEmitter = new vscode.EventEmitter();
        this.queue = [];        // [{cmd, onDone}] waiting for a prompt
        this.pending = null;    // onDone of the command just sent
        this.atPrompt = false;
        this.buffer = '';       // output since the last prompt
        this.line = '';         // what the user is typing
        this.ids = new Map();   // VS Code breakpoint id -> lube breakpoint id
        this.exited = false;
        this.disposables = [];
        this.terminal = vscode.window.createTerminal({
            name,
            pty: {
                onDidWrite: this.writeEmitter.event,
                onDidClose: this.closeEmitter.event,
                open: () => this.open(),
                close: () => this.close(),
                handleInput: (data) => this.input(data),
            },
        });
    }

    write(text) {
        this.writeEmitter.fire(text.replace(/\r?\n/g, '\r\n'));
    }

    open() {
        try {
            this.child = cp.spawn(this.exe, ['--debug', this.file, ...this.args], { cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
        } catch (err) {
            this.write(`could not start ${this.exe}: ${err.message}\n`);
            return;
        }
        this.child.stdout.on('data', (d) => this.output(d.toString()));
        this.child.stderr.on('data', (d) => this.output(d.toString()));
        this.child.stdin.on('error', () => {});
        this.child.on('error', (err) => this.write(`could not run ${this.exe}: ${err.message}\n`));
        this.child.on('close', (code) => {
            this.exited = true;
            highlight(null);
            this.write(`\n${DIM(`[lube exited${code === null ? '' : ` with status ${code}`}: press any key to close]`)}\n`);
            for (const d of this.disposables) d.dispose();
        });

        // the editor's breakpoints, then run to the first one (without any,
        // stay on the first line so you can step from there)
        const bps = vscode.debug.breakpoints.filter(isLubeBreakpoint);
        for (const bp of bps) this.addBreakpoint(bp);
        if (bps.length) this.send('c');
        this.disposables.push(vscode.debug.onDidChangeBreakpoints((e) => {
            for (const bp of [...e.removed, ...e.changed]) this.removeBreakpoint(bp);
            for (const bp of [...e.added, ...e.changed]) if (isLubeBreakpoint(bp)) this.addBreakpoint(bp);
        }));
    }

    close() {
        highlight(null);
        if (this.child && !this.exited) this.child.kill();
        for (const d of this.disposables) d.dispose();
    }

    // Queues a debugger command; it goes out at the next prompt.
    send(cmd, onDone) {
        this.queue.push({ cmd, onDone });
        this.flush();
    }

    flush() {
        if (!this.atPrompt || !this.queue.length || this.line) return;
        const { cmd, onDone } = this.queue.shift();
        this.write(DIM(cmd) + '\n');
        this.pending = onDone || null;
        this.atPrompt = false;
        if (/^(c|n|s|o|continue|next|step|out)$/.test(cmd)) highlight(null);
        this.child.stdin.write(cmd + '\n');
    }

    addBreakpoint(bp) {
        const loc = bp.location;
        const { cmd, warning } = D.breakpointCommand({
            file: loc.uri.fsPath, line: loc.range.start.line + 1,
            condition: bp.condition, hitCondition: bp.hitCondition, logMessage: bp.logMessage,
        }, this.cwd);
        if (warning) this.write(DIM(`(${warning})`) + '\n');
        if (!cmd || !bp.enabled) return;
        this.send(cmd, (response) => {
            const id = D.breakpointId(response);
            if (id !== null) this.ids.set(bp.id, id);
        });
    }

    removeBreakpoint(bp) {
        const id = this.ids.get(bp.id);
        if (id === undefined) return;
        this.ids.delete(bp.id);
        this.send(`d ${id}`);
    }

    output(text) {
        this.write(text);
        this.buffer += text;
        if (!this.buffer.endsWith(D.PROMPT)) {
            if (this.buffer.length > 65536) this.buffer = this.buffer.slice(-4096);
            return;
        }
        const response = this.buffer.slice(0, -D.PROMPT.length);
        this.buffer = '';
        this.atPrompt = true;
        const stop = D.stopLocation(response);
        if (stop) highlight(path.resolve(this.cwd, stop.file), stop.line);
        const done = this.pending;
        this.pending = null;
        if (done) done(response);
        this.flush();
    }

    input(data) {
        if (this.exited) {
            this.closeEmitter.fire();
            return;
        }
        if (data.startsWith('\x1b')) return;  // arrow keys and the like
        for (const ch of data) {
            if (ch === '\r' || ch === '\n') {
                const line = this.line;
                this.line = '';
                this.write('\n');
                this.atPrompt = false;
                this.pending = null;
                if (/^(c|n|s|o|continue|next|step|out)$/.test(line.trim())) highlight(null);
                this.child.stdin.write(line + '\n');
            } else if (ch === '\x7f' || ch === '\b') {
                if (this.line) {
                    this.line = this.line.slice(0, -1);
                    this.writeEmitter.fire('\b \b');
                }
            } else if (ch === '\x03') {  // Ctrl-C: pause the running program
                if (this.child && !this.exited) this.child.kill('SIGINT');
            } else if (ch === '\x04') {  // Ctrl-D: leave the debugger, the program runs on
                if (!this.line) this.child.stdin.end();
            } else if (ch >= ' ') {
                this.line += ch;
                this.writeEmitter.fire(ch);
            }
        }
        if (!this.line) this.flush();
    }
}

function isLubeBreakpoint(bp) {
    return bp instanceof vscode.SourceBreakpoint && bp.location.uri.scheme === 'file' && bp.location.uri.fsPath.endsWith('.lube');
}

// Highlights the line the program is paused at (file null: none).
async function highlight(file, line) {
    if (!stopDecoration) {
        stopDecoration = vscode.window.createTextEditorDecorationType({
            isWholeLine: true,
            backgroundColor: new vscode.ThemeColor('editor.stackFrameHighlightBackground'),
            overviewRulerColor: new vscode.ThemeColor('editor.stackFrameHighlightBackground'),
        });
    }
    for (const editor of vscode.window.visibleTextEditors) editor.setDecorations(stopDecoration, []);
    if (!file) return;
    try {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
        const editor = await vscode.window.showTextDocument(doc, { preserveFocus: true, preview: false });
        const range = new vscode.Range(line - 1, 0, line - 1, 0);
        editor.setDecorations(stopDecoration, [range]);
        editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    } catch {
        // a file the editor can't open: the terminal still shows where it is
    }
}

module.exports = { DebugSession };
