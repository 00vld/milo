import {tmpdir} from 'node:os';
import {statSync} from 'node:fs';
try {
  if (Date.now() - statSync(tmpdir()+'/botphone.ready').mtimeMs > 45000) process.exitCode = 1;
} catch { process.exitCode = 1; }
