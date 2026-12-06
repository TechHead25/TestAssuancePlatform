// Stand-in for git / gitleaks in tests. argv[2] is the tool name.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const [tool, ...args] = process.argv.slice(2);
if (tool === 'gitleaks') {
  const out = args[args.indexOf('--report-path') + 1];
  fs.writeFileSync(out, fs.readFileSync(path.join(here, 'gitleaks-report.json')));
}
// git clone: nothing to do (the adapter already created the target dir)
