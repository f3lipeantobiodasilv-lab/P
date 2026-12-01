/**
 * ============================================================
 *  Verificação headless do sistema de animação
 * ============================================================
 *
 * Lê o esqueleto real de public/models/astronaut.glb (sem precisar de WebGL),
 * monta a hierarquia de ossos, roda a classificação do Rig e os clipes
 * procedurais, e confere por medição se as poses fazem sentido:
 *
 *   - braços realmente descem da T-pose;
 *   - coxas balançam para frente e para trás no ciclo de caminhada;
 *   - joelhos flexionam na corrida/pulo;
 *   - os pés não afundam nem flutuam parado.
 *
 * Uso: npm run verify
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { Rig } from '../src/character/AstronautRig.js';
import { createProceduralClips } from '../src/character/proceduralClips.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GLB = join(__dirname, '..', 'public', 'models', 'astronaut.glb');

// --------------------------------------------------------------- utilidades

let failures = 0;
let checks = 0;

function check(label, condition, detail = '') {
  checks++;
  if (condition) {
    console.log(`  ✓ ${label}${detail ? ` (${detail})` : ''}`);
  } else {
    failures++;
    console.log(`  ✗ ${label}${detail ? ` (${detail})` : ''}`);
  }
}

const rad2deg = (rad) => (rad * 180) / Math.PI;

// -------------------------------------------------- 1. lê o esqueleto do GLB

function readGLB(file) {
  const buffer = readFileSync(file);
  const jsonLength = buffer.readUInt32LE(12);
  const json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
  return json;
}

function buildSkeleton(gltf) {
  const jointSet = new Set();
  for (const skin of gltf.skins || []) for (const j of skin.joints) jointSet.add(j);

  const nodes = gltf.nodes.map((node, index) => {
    const object = jointSet.has(index) ? new THREE.Bone() : new THREE.Object3D();
    object.name = node.name ? THREE.PropertyBinding.sanitizeNodeName(node.name) : `node_${index}`;
    if (node.translation) object.position.fromArray(node.translation);
    if (node.rotation) object.quaternion.fromArray(node.rotation);
    if (node.scale) object.scale.fromArray(node.scale);
    return object;
  });

  for (const [parentIndex, node] of gltf.nodes.entries()) {
    for (const child of node.children || []) nodes[parentIndex].add(nodes[child]);
  }

  // todos os roots (a cena do glTF referencia o nó 97)
  const roots = [];
  for (const [index, node] of gltf.nodes.entries()) {
    const isChild = gltf.nodes.some((other) => (other.children || []).includes(index));
    if (!isChild) roots.push(nodes[index]);
    void node;
  }
  if (roots.length === 0) throw new Error('Não encontrei o nó raiz do esqueleto.');

  const root = new THREE.Group();
  roots.forEach((r) => root.add(r));
  root.updateMatrixWorld(true);
  return root;
}

// --------------------------------------------------------- 2. helpers de pose

function setupClip(root, clip) {
  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.play();
  return { mixer, action };
}

function evaluateAt(root, clip, time) {
  const { mixer } = setupClip(root, clip);
  mixer.setTime(time);
  root.updateMatrixWorld(true);
}

function worldPosition(bone) {
  return bone.getWorldPosition(new THREE.Vector3());
}

function direction(from, to) {
  return worldPosition(to).sub(worldPosition(from)).normalize();
}

function angleBetween(a, b) {
  return Math.acos(THREE.MathUtils.clamp(a.dot(b), -1, 1));
}

// -------------------------------------------------------------- 3. execução

const gltf = readGLB(GLB);
console.log(`\nGLB: ${(gltf.animations || []).length} animação(ões) embutida(s).`);

const root = buildSkeleton(gltf);
const rig = new Rig(root);
const J = rig.joints;

console.log('\n[classificação do rig]');
console.log(`  ossos: ${rig.bones.length} · altura: ${rig.height.toFixed(2)} m · pés: ${rig.feetOffsetY.toFixed(3)}`);

check('quadril (Hip81)', J.hips?.name === 'Hip81', J.hips?.name);
check('3 ossos de coluna', J.spines.length === 3, J.spines.map((b) => b.name).join(' > '));
check('cabeça e pescoço', !!J.head && !!J.neck, `${J.neck?.name} / ${J.head?.name}`);
check('coxa esquerda (L_Thigh82)', J.thighs.L?.name === 'L_Thigh82', J.thighs.L?.name);
check('joelho esquerdo (L_Knee83)', J.shins.L?.name === 'L_Knee83', J.shins.L?.name);
check('tornozelo esquerdo (L_Ankle84)', J.feet.L?.name === 'L_Ankle84', J.feet.L?.name);
check('braço esquerdo (L_Arm10)', J.upperArms.L?.name === 'L_Arm10', J.upperArms.L?.name);
check('antebraço esquerdo (L_Elbow11)', J.forearms.L?.name === 'L_Elbow11', J.forearms.L?.name);
check('mão esquerda (L_Wrist12)', J.hands.L?.name === 'L_Wrist12', J.hands.L?.name);
check('lados L e R completos', !!(J.thighs.R && J.upperArms.R && J.shins.R && J.feet.R));

const clips = createProceduralClips(rig);
const byName = new Map(clips.map((c) => [c.name, c]));
console.log(`\n[clipes gerados] ${[...byName.keys()].join(', ')}`);

check('Idle/Walk/Run/Jump/Fall existem', ['Idle', 'Walk', 'Run', 'Jump', 'Fall'].every((n) => byName.has(n)));
check(
  'todos os clipes têm tracks de quaternion',
  clips.every((c) => c.tracks.some((t) => t.name.endsWith('.quaternion'))),
);
check(
  'durações positivas',
  clips.every((c) => c.duration > 0.2),
  clips.map((c) => `${c.name}:${c.duration.toFixed(2)}s`).join(' '),
);

// --- Idle: braços descem da T-pose e os pés ficam plantados
console.log('\n[Idle]');
evaluateAt(root, byName.get('Idle'), 0);
const restFeetY = worldPosition(J.feet.L).y;
const armIdle = direction(J.upperArms.L, J.hands.L);
check('braço esquerdo desceu (T-pose → junto ao corpo)', armIdle.y < -0.8, `dir.y=${armIdle.y.toFixed(2)}`);
check('braço esquerdo não atravessa o corpo', armIdle.x > -0.1, `dir.x=${armIdle.x.toFixed(2)}`);
check('pé não flutua nem afunda', Math.abs(worldPosition(J.feet.L).y - restFeetY) < 0.08,
  `${(worldPosition(J.feet.L).y - restFeetY).toFixed(3)} m`);
check('joelho levemente flexionado (sem travar)', angleBetween(direction(J.thighs.L, J.shins.L), direction(J.shins.L, J.feet.L)) > 0.02);

// --- Walk: coxas balançam para frente e para trás
console.log('\n[Walk]');
const walk = byName.get('Walk');
const walkZ = [];
const walkKnee = [];
for (let i = 0; i < 8; i++) {
  evaluateAt(root, walk, (i / 8) * walk.duration);
  walkZ.push(direction(J.thighs.L, J.shins.L).z);
  walkKnee.push(angleBetween(direction(J.thighs.L, J.shins.L), direction(J.shins.L, J.feet.L)));
}
const walkRange = Math.max(...walkZ) - Math.min(...walkZ);
check('coxa esquerda vai à frente e atrás', Math.max(...walkZ) > 0.15 && Math.min(...walkZ) < -0.15,
  `z: ${Math.min(...walkZ).toFixed(2)} … ${Math.max(...walkZ).toFixed(2)}`);
check('amplitude de passada razoável', walkRange > 0.6 && walkRange < 1.8, `Δz=${walkRange.toFixed(2)}`);
check('joelho flexiona na marcha', Math.max(...walkKnee) > 0.3, `${rad2deg(Math.max(...walkKnee)).toFixed(0)}°`);

// --- Run: passada maior que a caminhada
console.log('\n[Run]');
const run = byName.get('Run');
const runZ = [];
const runKnee = [];
for (let i = 0; i < 8; i++) {
  evaluateAt(root, run, (i / 8) * run.duration);
  runZ.push(direction(J.thighs.L, J.shins.L).z);
  runKnee.push(angleBetween(direction(J.thighs.L, J.shins.L), direction(J.shins.L, J.feet.L)));
}
const runRange = Math.max(...runZ) - Math.min(...runZ);
check('passada da corrida maior que a da caminhada', runRange > walkRange, `${runRange.toFixed(2)} > ${walkRange.toFixed(2)}`);
check('joelho flexiona mais na corrida', Math.max(...runKnee) > Math.max(...walkKnee),
  `${rad2deg(Math.max(...runKnee)).toFixed(0)}° > ${rad2deg(Math.max(...walkKnee)).toFixed(0)}°`);

// --- Jump: recolhe as pernas no fim do clipe
console.log('\n[Jump]');
const jump = byName.get('Jump');
evaluateAt(root, jump, 0);
const jumpKneeStart = angleBetween(direction(J.thighs.L, J.shins.L), direction(J.shins.L, J.feet.L));
evaluateAt(root, jump, jump.duration * 0.99);
const jumpKneeEnd = angleBetween(direction(J.thighs.L, J.shins.L), direction(J.shins.L, J.feet.L));
check('joelho recolhe durante o salto', jumpKneeEnd > jumpKneeStart + 0.5,
  `${rad2deg(jumpKneeStart).toFixed(0)}° → ${rad2deg(jumpKneeEnd).toFixed(0)}°`);

// --- Fall: braços abertos
console.log('\n[Fall]');
evaluateAt(root, byName.get('Fall'), 0.25);
const armFall = direction(J.upperArms.L, J.hands.L);
check('braços abertos na queda', armFall.y > -0.95, `dir.y=${armFall.y.toFixed(2)}`);

// --- Loop perfeito: primeiro e último quadro iguais nos clipes cíclicos
console.log('\n[loop]');
for (const name of ['Idle', 'Walk', 'Run', 'Fall']) {
  const clip = byName.get(name);
  const track = clip.tracks.find((t) => t.name.startsWith(J.thighs.L.name + '.quaternion'));
  const n = track.values.length / 4;
  let maxDiff = 0;
  for (let c = 0; c < 4; c++) {
    maxDiff = Math.max(maxDiff, Math.abs(track.values[c] - track.values[(n - 1) * 4 + c]));
  }
  check(`${name} fecha o ciclo sem tranco`, maxDiff < 1e-4, `Δq=${maxDiff.toExponential(1)}`);
}

// ------------------------------------------------------------------ resultado
console.log(`\n${failures === 0 ? '✅' : '❌'} ${checks - failures}/${checks} verificações passaram.\n`);
process.exit(failures === 0 ? 0 : 1);
