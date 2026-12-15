#!/usr/bin/env node
import { main } from '../src/cli.js';

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (err) => {
    process.stderr.write(`ossaihub-doctor crashed: ${err && err.stack ? err.stack : err}\n`);
    process.stderr.write('Please report it: https://github.com/chadcorp/ossaihub-doctor/issues\n');
    process.exitCode = 3;
  },
);
