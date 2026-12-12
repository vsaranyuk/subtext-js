import { readdirSync, renameSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../dist/cjs', import.meta.url));

for (const entry of readdirSync(dir)) {
  const full = join(dir, entry);
  if (entry.endsWith('.js')) {
    let code = readFileSync(full, 'utf8');
    code = code.replace(/require\((['"])(\.[^'"]+)\.js\1\)/g, 'require($1$2.cjs$1)');
    code = code.replace(/sourceMappingURL=(.+)\.js\.map/g, 'sourceMappingURL=$1.cjs.map');
    writeFileSync(full, code, 'utf8');
    renameSync(full, full.replace(/\.js$/, '.cjs'));
  } else if (entry.endsWith('.d.ts')) {
    let dts = readFileSync(full, 'utf8');
    dts = dts.replace(/from (['"])(\.[^'"]+)\.js\1/g, 'from $1$2.cjs$1');
    writeFileSync(full, dts, 'utf8');
    renameSync(full, full.replace(/\.d\.ts$/, '.d.cts'));
  }
}
for (const entry of readdirSync(dir)) {
  if (!entry.endsWith('.js.map')) continue;
  const full = join(dir, entry);
  renameSync(full, full.replace(/\.js\.map$/, '.cjs.map'));
}
