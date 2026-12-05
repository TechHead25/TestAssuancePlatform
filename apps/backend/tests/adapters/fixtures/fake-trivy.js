// Stand-in for the trivy binary in tests: prints the saved JSON report.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const mode = process.env.FAKE_TRIVY_MODE ?? 'ok';
if (mode === 'hang') {
  fs.writeFileSync(process.env.FAKE_TRIVY_PIDFILE, String(process.pid));
  setInterval(() => {}, 1000);
} else if (mode === 'fail') {
  process.stderr.write('FATAL: remote repository error: i/o timeout\n');
  process.exit(1);
} else {
  process.stdout.write(fs.readFileSync(path.join(here, 'trivy-report.json')));
}
