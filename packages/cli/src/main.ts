#!/usr/bin/env node
import { text } from 'node:stream/consumers';
import { readConfigPort } from './config.js';
import { run } from './run.js';

// Let Node exit after flushing piped output.
process.exitCode = await run(process.argv.slice(2), {
  env: process.env,
  stdin: { isTTY: process.stdin.isTTY === true, read: () => text(process.stdin) },
  stdout: (chunk) => void process.stdout.write(chunk),
  stderr: (chunk) => void process.stderr.write(chunk),
  fetch,
  readConfigPort: () => readConfigPort(process.env),
});
