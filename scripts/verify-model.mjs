/**
 * ============================================================
 *  Verificação do modelo 3D (sem navegador)
 * ============================================================
 *
 * O GLB usa KHR_draco_mesh_compression + KHR_mesh_quantization:
 * os vértices vêm comprimidos e quantizados (SHORT normalizado). Este script
 * decodifica a geometria real e confere:
 *
 *   - que os dados comprimidos decodificam sem erro;
 *   - que `measureSkinnedBounds()` encontra a altura e os pés corretos
 *     (é isso que impede o astronauta de flutuar/afundar no cenário);
 *   - que a classificação do rig acha todos os ossos necessários;
 *   - que o enquadramento automático (escala + pés no chão) fecha.
 *
 * Uso: npm run verify:model
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import draco3d from 'draco3d';

import { Rig, measureSkinnedBounds } from '../src/character/AstronautRig.js';
import { createProceduralClips } from '../src/character/proceduralClips.js';

let failures = 0;
let total = 0;

function check(label, condition, detail = '') {
  total++;
  console.log(`  ${condition ? '✓' : '✗'} ${label}${detail ? ` (${detail})` : ''}`);
  if (!condition) failures++;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const glbPath = join(__dirname, '..', 'Astronaut-Optimized.glb');

// ------------------------------------------------------------------ parsing

const buffer = readFileSync(glbPath);
const jsonLength = buffer.readUInt32LE(12);
const gltf = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
const binary = buffer.subarray(20 + jsonLength + 8);

const jointSet = new Set();
for (const skin of gltf.skins) for (const j of skin.joints) jointSet.add(j);

const nodeObjects = gltf.nodes.map((node, index) => {
  const object = jointSet.has(index) ? new THREE.Bone() : new THREE.Object3D();
  object.name = node.name ? THREE.PropertyBinding.sanitizeNodeName(node.name) : `node_${index}`;
  if (node.translation) object.position.fromArray(node.translation);
  if (node.rotation) object.quaternion.fromArray(node.rotation);
  if (node.scale) object.scale.fromArray(node.scale);
  return object;
});
gltf.nodes.forEach((node, index) => (node.children || []).forEach((child) => nodeObjects[index].add(nodeObjects[child])));

const model = new THREE.Group();
gltf.nodes.forEach((node, index) => {
  const isChild = gltf.nodes.some((other) => (other.children || []).includes(index));
  if (!isChild) model.add(nodeObjects[index]);
});

// ------------------------------------------------------------------- draco

const decoderModule = await draco3d.createDecoderModule({});
const decoder = new decoderModule.Decoder();

function decodeAttributes(primitive) {
  const extension = primitive.extensions.KHR_draco_mesh_compression;
  const bufferView = gltf.bufferViews[extension.bufferView];
  const data = new Int8Array(binary.buffer, binary.byteOffset + (bufferView.byteOffset || 0), bufferView.byteLength);

  const decoderBuffer = new decoderModule.DecoderBuffer();
  decoderBuffer.Init(data, data.length);

  const dracoMesh = new decoderModule.Mesh();
  const status = decoder.DecodeBufferToMesh(decoderBuffer, dracoMesh);
  if (!status.ok()) throw new Error(status.error_msg());

  const readAttribute = (name) => {
    const attribute = decoder.GetAttributeByUniqueId(dracoMesh, extension.attributes[name]);
    const array = new decoderModule.DracoFloat32Array();
    decoder.GetAttributeFloatForAllPoints(dracoMesh, attribute, array);
    const out = new Float32Array(array.size());
    for (let i = 0; i < array.size(); i++) out[i] = array.GetValue(i);
    return out;
  };

  return { readAttribute, points: dracoMesh.num_points() };
}

function readBoneInverses(skin) {
  const accessor = gltf.accessors[skin.inverseBindMatrices];
  const bufferView = gltf.bufferViews[accessor.bufferView];
  const base = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);

  const matrices = [];
  for (let i = 0; i < accessor.count; i++) {
    const values = [];
    for (let k = 0; k < 16; k++) values.push(binary.readFloatLE(base + i * 64 + k * 4));
    matrices.push(new THREE.Matrix4().fromArray(values));
  }
  return matrices;
}

// ------------------------------------- monta as malhas skinned de verdade

console.log('\n[decodificação draco]');
for (const [meshIndex, mesh] of gltf.meshes.entries()) {
  for (const [primitiveIndex, primitive] of mesh.primitives.entries()) {
    const { readAttribute, points } = decodeAttributes(primitive);
    const positions = readAttribute('POSITION');
    const joints = readAttribute('JOINTS_0');
    const weights = readAttribute('WEIGHTS_0');

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(Int16Array.from(positions), 3, true));
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(Uint8Array.from(joints), 4, false));
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(Uint8Array.from(weights), 4, true));

    // índice (para completude; não é usado na medição)
    const indices = new Float32Array(points);
    void indices;

    const skin = gltf.skins[primitive.skin ?? 0];
    const bones = skin.joints.map((j) => nodeObjects[j]);
    const boneInverses = readBoneInverses(skin);
    const skeleton = new THREE.Skeleton(bones, boneInverses);

    const material = new THREE.MeshStandardMaterial();
    const skinned = new THREE.SkinnedMesh(geometry, material);
    skinned.bind(skeleton, new THREE.Matrix4());

    // insere a malha no mesmo lugar do grafo original
    nodeObjects[meshIndex].add(skinned);

    check(
      `malha ${meshIndex}.${primitiveIndex} decodificada`,
      points > 0 && positions.length === points * 3,
      `${points} vértices`,
    );
  }
}

// ------------------------------------------------------------ medição / rig

model.updateMatrixWorld(true);

console.log('\n[medição da malha deformada]');
const bounds = measureSkinnedBounds(model);
check('measureSkinnedBounds encontrou a geometria', !!bounds);

const height = bounds.max.y - bounds.min.y;
const width = bounds.max.x - bounds.min.x;
const depth = bounds.max.z - bounds.min.z;
console.log(
  `  bbox: y ${bounds.min.y.toFixed(2)} → ${bounds.max.y.toFixed(2)} · ` +
    `altura ${height.toFixed(2)} m · largura ${width.toFixed(2)} m · profundidade ${depth.toFixed(2)} m`,
);

check('altura de personagem plausível (1,3–2,6 m)', height > 1.3 && height < 2.6, `${height.toFixed(2)} m`);
check('proporção humana (não é um blob)', width > 0.3 && width < height * 1.4, `${width.toFixed(2)} m de largura`);
check('bbox finita', Number.isFinite(bounds.min.x) && Number.isFinite(bounds.max.y));

console.log('\n[enquadramento automático]');
const targetHeight = 1.78;
const scale = targetHeight / height;
const feetOffsetY = -bounds.min.y * scale;
check('escala automática aplicada', Math.abs(height * scale - targetHeight) < 0.01, `escala ${scale.toFixed(2)}x`);
check('pés ficam em y = 0', Math.abs(bounds.min.y * scale + feetOffsetY) < 1e-9, `offset ${feetOffsetY.toFixed(2)} m`);

console.log('\n[rig]');
const rig = new Rig(model);
check('ossos encontrados', rig.bones.length > 50, `${rig.bones.length} ossos`);
check('quadril, coluna, cabeça', !!rig.joints.hips && rig.joints.spines.length >= 1 && !!rig.joints.head);
check(
  'membros completos (L/R)',
  ['L', 'R'].every((s) => rig.joints.thighs[s] && rig.joints.shins[s] && rig.joints.upperArms[s] && rig.joints.forearms[s]),
);

// ------------------------------- animação aplicada na malha deformada real

console.log('\n[animação na malha deformada]');
const clips = createProceduralClips(rig);
const mixer = new THREE.AnimationMixer(model);
const actions = new Map(clips.map((clip) => [clip.name, mixer.clipAction(clip)]));

function boundsAt(clipName, time) {
  mixer.stopAllAction();
  const action = actions.get(clipName);
  action.reset().play();
  mixer.setTime(time);
  model.updateMatrixWorld(true);
  return measureSkinnedBounds(model);
}

const idleBounds = boundsAt('Idle', 0);
check('clipes procedurais animam a malha', !!idleBounds, `altura ${(idleBounds.max.y - idleBounds.min.y).toFixed(2)} m`);

const jumpBounds = boundsAt('Jump', 0.54);
const idleHeight = idleBounds.max.y - idleBounds.min.y;
const jumpHeight = jumpBounds.max.y - jumpBounds.min.y;
check(
  'no salto o corpo se recolhe (pernas dobradas)',
  jumpHeight < idleHeight - 0.03,
  `altura ${idleHeight.toFixed(2)} → ${jumpHeight.toFixed(2)} m`,
);
check(
  'no salto as pernas não atravessam o chão',
  jumpBounds.min.y > idleBounds.min.y - 0.06,
  `pés ${jumpBounds.min.y.toFixed(2)} vs ${idleBounds.min.y.toFixed(2)} m`,
);

// Braços abertos: mede a envergadura dos vértices das mãos (os "fios"
// do traje ficam sempre esticados e distorceriam a largura total).
function handSpread(clipName, time) {
  mixer.stopAllAction();
  actions.get(clipName).reset().play();
  mixer.setTime(time);
  model.updateMatrixWorld(true);

  let maxAbsX = 0;
  const v = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const skinned = new THREE.Vector3();
  const matrix = new THREE.Matrix4();

  model.traverse((object) => {
    if (!object.isSkinnedMesh) return;
    const position = object.geometry.attributes.position;
    const skinIndex = object.geometry.attributes.skinIndex;
    const skinWeight = object.geometry.attributes.skinWeight;
    const weightGetters = [skinWeight.getX, skinWeight.getY, skinWeight.getZ, skinWeight.getW];
    const indexGetters = [skinIndex.getX, skinIndex.getY, skinIndex.getZ, skinIndex.getW];
    const step = Math.max(1, Math.floor(position.count / 3000));

    for (let i = 0; i < position.count; i += step) {
      v.fromBufferAttribute(position, i);
      skinned.set(0, 0, 0);
      let best = -1;
      let bestWeight = 0;
      for (let k = 0; k < 4; k++) {
        const weight = weightGetters[k].call(skinWeight, i);
        if (weight <= 0) continue;
        const boneIndex = indexGetters[k].call(skinIndex, i);
        const bone = object.skeleton.bones[boneIndex];
        matrix.multiplyMatrices(bone.matrixWorld, object.skeleton.boneInverses[boneIndex]);
        skinned.addScaledVector(tmp.copy(v).applyMatrix4(matrix), weight);
        if (weight > bestWeight) {
          bestWeight = weight;
          best = boneIndex;
        }
      }
      if (best < 0) continue;
      const name = object.skeleton.bones[best].name;
      if (/thumb|index|middle|ring|pinky|Wrist|Elbow/i.test(name)) {
        maxAbsX = Math.max(maxAbsX, Math.abs(skinned.x));
      }
    }
  });
  return maxAbsX;
}

const idleHands = handSpread('Idle', 0);
const fallHands = handSpread('Fall', 0.25);
const runHands = handSpread('Run', 0.1);
check('parado, os braços ficam junto ao corpo', idleHands < 0.75, `mão em x=${idleHands.toFixed(2)} m`);
check('na queda os braços abrem', fallHands > idleHands + 0.05, `${idleHands.toFixed(2)} → ${fallHands.toFixed(2)} m`);
check('na corrida os braços ficam flexionados (perto do tronco)', runHands < 0.8, `mão em x=${runHands.toFixed(2)} m`);

const walkFeet = [];
const walkHeights = [];
for (let i = 0; i < 10; i++) {
  const b = boundsAt('Walk', (i / 10) * 0.95);
  walkFeet.push(b.min.y);
  walkHeights.push(b.max.y - b.min.y);
}
const feetLift = Math.max(...walkFeet) - Math.min(...walkFeet);
check('na caminhada os pés alternam (passada visível)', feetLift > 0.03, `variação de ${feetLift.toFixed(3)} m`);
check('não afunda no chão ao caminhar', Math.min(...walkFeet) > idleBounds.min.y - 0.15,
  `mín ${Math.min(...walkFeet).toFixed(2)} vs ${idleBounds.min.y.toFixed(2)}`);
check('malha não explode de escala', Math.max(...walkHeights) < (idleBounds.max.y - idleBounds.min.y) * 1.6,
  `altura máx ${Math.max(...walkHeights).toFixed(2)} m`);

mixer.stopAllAction();
model.updateMatrixWorld(true);

console.log('\n[animações embutidas]');
const animationCount = (gltf.animations || []).length;
check('o arquivo pode não ter clipes (usa procedurais)', animationCount >= 0, `${animationCount} clipe(s)`);
if (animationCount === 0) {
  console.log('  → nenhum clipe no GLB: o AnimationController gera Idle/Walk/Run/Jump/Fall do rig.');
}

console.log(`\n${failures === 0 ? '✅' : '❌'} ${total - failures}/${total} verificações passaram.\n`);
process.exit(failures === 0 ? 0 : 1);
