#!/usr/bin/env node
// TooManyTerminals hook relay. Claude Code runs this for lifecycle events; it forwards
// the event JSON to the TooManyTerminals daemon and prints nothing (so it never adds
// context or alters Claude's behaviour).
'use strict';
const http = require('http');

const port = process.env.TMT_PORT;
const token = process.env.TMT_TOKEN || '';
const sid = process.env.TMT_SESSION;
if (!port || !sid) process.exit(0);

let input = '';
let sent = false;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', send);
process.stdin.on('error', send);
setTimeout(send, 2000).unref();
setTimeout(() => process.exit(0), 4000).unref();

function send() {
  if (sent) return;
  sent = true;
  const body = input && input.trim() ? input : '{}';
  const req = http.request(
    {
      host: '127.0.0.1',
      port: Number(port),
      path: '/hook/' + encodeURIComponent(sid),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'x-tmt-token': token,
      },
      timeout: 2500,
    },
    (res) => {
      res.resume();
      res.on('end', () => process.exit(0));
    }
  );
  req.on('error', () => process.exit(0));
  req.on('timeout', () => {
    req.destroy();
    process.exit(0);
  });
  req.end(body);
}
