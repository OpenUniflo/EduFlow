import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(new URL('../../../package.json', import.meta.url));
const { build } = createRequire(require.resolve('@vercel/node/package.json'))('esbuild');
const output = process.argv[2];
if (!output) throw new Error('Pass the AWS release directory as the output argument');
const directory = resolve(output);
await mkdir(directory,{recursive:true});
const options = { absWorkingDir: repository, bundle: true, platform: 'node', target: 'node22' };
await build({
  ...options, entryPoints: ['build/local-api-vite-plugin.ts'],
  outfile: join(directory, 'api-bundle.mjs'), format: 'esm', packages: 'external',
});
const workerBundle = join(directory, 'assistant-bundle.cjs');
await build({
  ...options, entryPoints: ['build/assistant-worker-entry.ts'],
  outfile: workerBundle, format: 'cjs',
  mainFields: ['module', 'main'],
  minifySyntax: true,
  minifyWhitespace: true,
});
for (const name of ['turn-runner.cjs','turn-runner.mjs','api-server.mjs']) {
  await copyFile(join(repository,'scripts/aws/resources',name),join(directory,name));
}

// Workers terminate on an idle timeout. Populate the release's bytecode cache
// in a short-lived process that exits normally, before serving any requests.
const cacheDirectory = join(directory, 'node-compile-cache');
await mkdir(cacheDirectory, { recursive: true, mode: 0o700 });
execFileSync(process.execPath, ['--input-type=commonjs', '--eval', 'require(process.argv[1])', workerBundle], {
  env: { NODE_COMPILE_CACHE: cacheDirectory }, stdio: 'inherit',
});
