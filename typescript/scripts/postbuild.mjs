// Runs after both tsc builds: marks dist/cjs as CommonJS (the package itself is
// "type": "module") and makes the CLI executable.
import { chmodSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

writeFileSync(`${dist}cjs/package.json`, `${JSON.stringify({ type: 'commonjs' }, null, 2)}\n`);
chmodSync(`${dist}esm/cli.js`, 0o755);
