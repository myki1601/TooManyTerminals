#!/usr/bin/env node
// TooManyTerminals status-line relay. Claude Code runs this as its status line command;
// it forwards the session's context and quota figures to the TooManyTerminals daemon.
// If you had your own status line command, it runs that too and prints its output.
'use strict';
const http = require('http');
const { spawn } = require('child_process');

const port = process.env.TMT_PORT;
const token = process.env.TMT_TOKEN || '';
const sid = process.env.TMT_SESSION;
const userCmd = process.env.TMT_USER_STATUSLINE || '';

let input = '';
let pending = (port && sid ? 1 : 0) + (userCmd ? 1 : 0);
const done = () => --pending <= 0 && process.exit(0);
if (!pending) process.exit(0);
setTimeout(() => process.exit(0), 4000).unref();

process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', run);
process.stdin.on('error', run);

function run() {
  if (port && sid) relay();
  if (userCmd) passThrough();
}

function relay() {
  const body = input && input.trim() ? input : '{}';
  const req = http.request(
    {
      host: '127.0.0.1',
      port: Number(port),
      path: '/status/' + encodeURIComponent(sid),
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-tmt-token': token },
      timeout: 2500,
    },
    (res) => {
      res.resume();
      res.on('end', done);
    }
  );
  req.on('error', done);
  req.on('timeout', () => {
    req.destroy();
    done();
  });
  req.end(body);
}

function passThrough() {
  const child = spawn(userCmd, { shell: true, stdio: ['pipe', 'inherit', 'ignore'], windowsHide: true });
  child.on('error', done);
  child.on('exit', done);
  child.stdin.on('error', () => {});
  child.stdin.end(input);
}
