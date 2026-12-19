// Fingerprint of the daemon's code: its compiled files and the hook scripts it installs.
// The daemon computes it at startup (the code it is running); the UI build embeds it (the code
// on disk). When they differ, the UI offers to restart the daemon.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function buildId(root) {
  const h = crypto.createHash('sha1');
  for (const dir of ['dist/daemon', 'dist/shared', 'hook']) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(root, dir)).filter((n) => /\.(c?js)$/.test(n)).sort();
    } catch {}
    for (const n of names) {
      h.update(`${dir}/${n}\0`);
      h.update(fs.readFileSync(path.join(root, dir, n)));
    }
  }
  return h.digest('hex').slice(0, 12);
};
