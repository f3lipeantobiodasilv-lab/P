/**
 * ============================================================
 *  Verificação de CONTRATO entre módulos (sem navegador)
 * ============================================================
 *
 * Existe porque é fácil adicionar `this.anim.setGait(...)` no Game e só
 * depois implementar o método — ou renomear algo e esquecer uma chamada.
 * Esse erro só aparece em execução, dentro do navegador, na tela de erro.
 *
 * Este script lê o `src/core/Game.js`, extrai cada chamada do tipo
 * `this.<campo>.<método>(...)` e confere se o método existe de fato na
 * classe correspondente (mapa explícito de campo → classe).
 *
 * Uso: npm run verify:contract
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AnimationController } from '../src/character/AnimationController.js';
import { CameraRig } from '../src/core/CameraRig.js';
import { Input } from '../src/core/Input.js';
import { PlayerController } from '../src/player/PlayerController.js';
import { HUD } from '../src/ui/HUD.js';
import { Terrain } from '../src/world/Terrain.js';
import { Rig } from '../src/character/AstronautRig.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

let failures = 0;
let total = 0;

function check(label, condition, detail = '') {
  total++;
  console.log(`  ${condition ? '✓' : '✗'} ${label}${detail ? ` (${detail})` : ''}`);
  if (!condition) failures++;
}

/** campo do Game → classe que deve ter o método */
const FIELD_CLASSES = {
  anim: AnimationController,
  cameraRig: CameraRig,
  input: Input,
  player: PlayerController,
  hud: HUD,
  terrain: Terrain,
  rig: Rig,
};

const source = readFileSync(join(__dirname, '..', 'src', 'core', 'Game.js'), 'utf8');
const lineOf = (index) => source.slice(0, index).split('\n').length;

// ---------------------------------------------------------- chamadas de método

const calls = new Map(); // "campo.metodo" → [linhas]
const callPattern = /this\.([a-zA-Z_$][\w$]*)\.([a-zA-Z_$][\w$]*)/g;

for (const match of source.matchAll(callPattern)) {
  const [whole, field, member] = match;
  if (!FIELD_CLASSES[field]) continue;

  // é chamada se logo depois (ignorando espaços) vem um parêntese
  const next = source.slice(match.index + whole.length).trimStart();
  if (!next.startsWith('(')) continue;

  const key = `${field}.${member}`;
  if (!calls.has(key)) calls.set(key, []);
  calls.get(key).push(lineOf(match.index));
}

console.log('\n[métodos chamados pelo Game]');
check('o Game chama métodos de vários módulos', calls.size >= 12, `${calls.size} chamadas distintas`);

for (const [key, lines] of [...calls].sort()) {
  const [field, member] = key.split('.');
  const Target = FIELD_CLASSES[field];
  const exists = typeof Target.prototype[member] === 'function';
  check(`${key}() existe`, exists, exists ? `linha ${lines.join(', ')}` : 'MÉTODO AUSENTE');
}

// ------------------------------------------- contrato que quebrou no passado

console.log('\n[contrato de gravidade, salto e câmera]');
check(
  'AnimationController.setGait() existe',
  typeof AnimationController.prototype.setGait === 'function',
);
check(
  'AnimationController.setState/syncLocomotion/update existem',
  ['setState', 'syncLocomotion', 'update'].every((m) => typeof AnimationController.prototype[m] === 'function'),
);
check(
  'CameraRig expõe toggle/isFirstPerson/update/look/zoom/addImpact',
  ['toggle', 'update', 'look', 'zoom', 'addImpact'].every((m) => typeof CameraRig.prototype[m] === 'function') &&
    typeof Object.getOwnPropertyDescriptor(CameraRig.prototype, 'isFirstPerson')?.get === 'function',
);
check(
  'PlayerController expõe setProfile/faceDirection/getAnimationState/respawn',
  ['setProfile', 'faceDirection', 'getAnimationState', 'respawn'].every(
    (m) => typeof PlayerController.prototype[m] === 'function',
  ),
);
check(
  'HUD expõe setCrosshairVisible/updateStats/setHint/setProgress/toggleDebug',
  ['setCrosshairVisible', 'updateStats', 'setHint', 'setProgress', 'toggleDebug'].every(
    (m) => typeof HUD.prototype[m] === 'function',
  ),
);

// ------------------------------------------- módulos que o Game importa

console.log('\n[imports do Game]');
const imports = [...source.matchAll(/^import\s+(.+?)\s+from\s+'([^']+)';/gm)].map((m) => ({
  clause: m[1].trim(),
  path: m[2],
}));

check('o Game importa módulos próprios', imports.filter((i) => i.path.startsWith('.')).length >= 6,
  imports.map((i) => i.path).join(', '));

for (const entry of imports.filter((i) => i.path.startsWith('.'))) {
  const resolved = join(__dirname, '..', 'src', 'core', entry.path);
  let modules;
  try {
    modules = await import(resolved);
  } catch (error) {
    check(`import ${entry.path} resolve`, false, error.message);
    continue;
  }

  const names = [...entry.clause.matchAll(/[A-Za-z_$][\w$]*/g)]
    .map((m) => m[0])
    .filter((name) => name !== 'as');

  const missing = names.filter((name) => !(name in modules));
  check(`import ${entry.path} exporta ${names.join(', ')}`, missing.length === 0,
    missing.length ? `faltam: ${missing.join(', ')}` : 'ok');
}

console.log(`\n${failures === 0 ? '✅' : '❌'} ${total - failures}/${total} verificações passaram.\n`);
process.exit(failures === 0 ? 0 : 1);
