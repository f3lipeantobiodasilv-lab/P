/**
 * Copia o decoder Draco (usado pelo modelo .glb comprimido) de node_modules
 * para public/draco, de onde o DRACOLoader o carrega em runtime.
 *
 * Roda automaticamente no postinstall / predev / prebuild.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

const source = join(root, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'draco', 'gltf');
const target = join(root, 'public', 'draco');

const files = ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js'];

if (!existsSync(source)) {
  console.warn('[draco] node_modules/three não encontrado — rode `npm install` primeiro.');
  process.exit(0);
}

mkdirSync(target, { recursive: true });

for (const file of files) {
  const from = join(source, file);
  const to = join(target, file);
  if (existsSync(from)) {
    copyFileSync(from, to);
    console.log(`[draco] ${file} -> public/draco/`);
  } else {
    console.warn(`[draco] arquivo ausente: ${from}`);
  }
}
