#!/usr/bin/env node
/**
 * Prepara os assets do personagem antes de `vite` (npm run dev / build):
 *
 *  1. Copia o decodificador Draco (que acompanha o pacote `three`) para `public/draco/`,
 *     para que modelos glTF comprimidos com Draco carreguem sem depender de CDN.
 *  2. Se `astronaut.zip` for um ZIP real, extrai para `public/models/astronaut/`
 *     e grava `manifest.json` apontando para o melhor modelo encontrado
 *     (prioridade: scene.gltf > *.gltf > *.glb > *.fbx). Para glTF/GLB, também
 *     lista os nomes das animações no manifesto.
 *  3. Se for apenas o ponteiro do Git LFS (ou estiver ausente), grava um manifesto
 *     "indisponível" — a cena então usa o personagem substituto e explica no HUD.
 *
 * Nunca falha o build por causa do modelo: sempre sai com código 0 quando consegue
 * gravar o manifesto.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let AdmZip = null;
try {
  AdmZip = require('adm-zip');
} catch {
  /* npm install ainda não rodou — só afeta a extração */
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Por padrão usa astronaut.zip da raiz; ASTRONAUT_ZIP=/caminho/outro.zip permite apontar outro arquivo.
const ZIP_PATH = process.env.ASTRONAUT_ZIP
  ? path.resolve(process.cwd(), process.env.ASTRONAUT_ZIP)
  : path.join(ROOT, 'astronaut.zip');
const PUBLIC_DIR = path.join(ROOT, 'public');
const OUT_DIR = path.join(PUBLIC_DIR, 'models', 'astronaut');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json');
const DRACO_OUT = path.join(PUBLIC_DIR, 'draco');

const LFS_POINTER = /^version https:\/\/git-lfs\.github\.com\/spec\/v1/;
const SKIP_TOP_DIRS = new Set(['__MACOSX']);
const DRACO_FILES = ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js'];

// Ordem de prioridade dos formatos (menor índice = melhor).
const CANDIDATES = [
  { test: /(^|\/)scene\.gltf$/i, format: 'gltf' },
  { test: /\.gltf$/i, format: 'gltf' },
  { test: /\.glb$/i, format: 'glb' },
  { test: /\.fbx$/i, format: 'fbx' },
];

const log = (...args) => console.log('[prepare-model]', ...args);
const warn = (...args) => console.warn('[prepare-model] ⚠', ...args);

async function readHead(file, bytes = 512) {
  const handle = await fsp.open(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

const isZip = (head) => head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b;
const isLfsPointer = (head) => !isZip(head) && LFS_POINTER.test(head.toString('utf8'));

function rankCandidate(relativePath) {
  for (let rank = 0; rank < CANDIDATES.length; rank++) {
    if (CANDIDATES[rank].test.test(relativePath)) return { rank, format: CANDIDATES[rank].format };
  }
  return null;
}

function compareScore(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function pickBestModel(files) {
  let best = null;
  for (const rel of files) {
    const candidate = rankCandidate(rel);
    if (!candidate) continue;
    // 1) prioridade do formato  2) menos pastas  3) nome "significativo"  4) caminho mais curto
    const score = [
      candidate.rank,
      rel.split('/').length,
      /astronaut|scene|character|model/i.test(rel) ? 0 : 1,
      rel.length,
    ];
    if (!best || compareScore(score, best.score) < 0) best = { rel, format: candidate.format, score };
  }
  return best;
}

function gltfAnimationNames(json) {
  return (json.animations ?? []).map((animation, index) => animation.name || `animation_${index}`);
}

function readGlbJson(buffer) {
  if (buffer.length < 20 || buffer.readUInt32LE(0) !== 0x46546c67) return null; // 'glTF'
  const jsonLength = buffer.readUInt32LE(12);
  return JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
}

async function copyDraco() {
  let source;
  try {
    // three exporta "." → build/three.*; os decodificadores ficam em examples/jsm/libs/draco/gltf
    source = path.join(path.dirname(require.resolve('three')), '..', 'examples', 'jsm', 'libs', 'draco', 'gltf');
  } catch {
    warn('pacote `three` não instalado — rode `npm install` (Draco é opcional).');
    return;
  }
  try {
    await fsp.access(source);
  } catch {
    warn(`decodificador Draco não encontrado em ${source}`);
    return;
  }
  await fsp.mkdir(DRACO_OUT, { recursive: true });
  for (const file of DRACO_FILES) {
    await fsp.copyFile(path.join(source, file), path.join(DRACO_OUT, file));
  }
  log('decodificador Draco copiado para public/draco/');
}

async function writeManifest(manifest) {
  await fsp.mkdir(OUT_DIR, { recursive: true });
  await fsp.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

async function extractZip(zip) {
  const extracted = [];
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const rel = entry.entryName.replace(/\\/g, '/');
    const parts = rel.split('/');
    // proteção contra "zip slip" e lixo de macOS
    if (rel.startsWith('/') || parts.includes('..') || SKIP_TOP_DIRS.has(parts[0])) continue;
    const target = path.join(OUT_DIR, rel);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, entry.getData());
    extracted.push(rel);
  }
  return extracted;
}

async function prepareModel() {
  const stat = await fsp.stat(ZIP_PATH).catch(() => null);
  if (!stat) {
    return writeManifest({ available: false, reason: 'astronaut.zip não foi encontrado na raiz do repositório.' });
  }

  const head = await readHead(ZIP_PATH);
  if (!isZip(head)) {
    const reason = isLfsPointer(head)
      ? 'astronaut.zip é apenas o ponteiro do Git LFS — o arquivo real (70 MB) ainda não foi baixado.'
      : 'astronaut.zip não é um arquivo ZIP válido.';
    return writeManifest({ available: false, reason, zipSize: stat.size });
  }

  if (!AdmZip) {
    return writeManifest({ available: false, reason: 'Dependência `adm-zip` ausente — rode `npm install`.' });
  }

  // Cache: mesmo tamanho/mtime do zip e arquivo do modelo presente → não reextrai.
  const cached = await fsp.readFile(MANIFEST_PATH, 'utf8').then(JSON.parse).catch(() => null);
  if (
    cached?.available &&
    cached.zipSize === stat.size &&
    cached.zipMtime === stat.mtimeMs &&
    (await fsp.access(path.join(PUBLIC_DIR, cached.file)).then(() => true, () => false))
  ) {
    log(`modelo já extraído (cache): ${cached.file} · ${cached.animations?.length ?? '?'} animações`);
    return cached;
  }

  log(`extraindo astronaut.zip (${(stat.size / 1048576).toFixed(1)} MB) → public/models/astronaut/`);
  await fsp.rm(OUT_DIR, { recursive: true, force: true });
  await fsp.mkdir(OUT_DIR, { recursive: true });

  const files = await extractZip(new AdmZip(ZIP_PATH));
  const best = pickBestModel(files);
  if (!best) {
    return writeManifest({
      available: false,
      reason: `Nenhum modelo .gltf/.glb/.fbx dentro do zip (${files.length} arquivos extraídos).`,
      files: files.slice(0, 60),
      zipSize: stat.size,
      zipMtime: stat.mtimeMs,
    });
  }

  let animations = null;
  if (best.format === 'gltf') {
    animations = gltfAnimationNames(JSON.parse(await fsp.readFile(path.join(OUT_DIR, best.rel), 'utf8')));
  } else if (best.format === 'glb') {
    const json = readGlbJson(await fsp.readFile(path.join(OUT_DIR, best.rel)));
    if (json) animations = gltfAnimationNames(json);
  }

  const manifest = {
    available: true,
    source: 'astronaut.zip',
    file: `models/astronaut/${best.rel}`,
    format: best.format,
    animations,
    fileCount: files.length,
    generatedAt: new Date().toISOString(),
    zipSize: stat.size,
    zipMtime: stat.mtimeMs,
  };
  await writeManifest(manifest);
  log(`modelo selecionado: ${best.rel} (${best.format})`);
  if (animations) log(`animações (${animations.length}): ${animations.join(', ')}`);
  else log('animações: serão listadas em tempo de execução (FBX)');
  return manifest;
}

async function run() {
  await copyDraco();
  const manifest = await prepareModel();
  if (!manifest.available) {
    warn(`${manifest.reason}`);
    warn('A cena usará o personagem substituto. Para usar o modelo real:');
    warn('  git lfs install && git lfs pull   (na raiz do repositório)');
    warn('  depois reinicie: npm run dev');
  }
}

run().catch(async (error) => {
  console.error('[prepare-model] erro inesperado:', error);
  try {
    await writeManifest({ available: false, reason: `Erro ao preparar astronaut.zip: ${error.message}` });
  } catch {
    process.exit(1);
  }
});
