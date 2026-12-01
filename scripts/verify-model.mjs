/**
 * ============================================================
 *  Verificação do modelo 3D (sem navegador)
 * ============================================================
 *
 * O arquivo `public/models/astronaut.glb` usa KHR_draco_mesh_compression:
 * os vértices vêm comprimidos. Este script decodifica a geometria real,
 * monta o esqueleto e os clipes e confere, MEDINDO a malha deformada:
 *
 *   - a decodificação Draco e a montagem dos 3 skins;
 *   - `measureSkinnedBounds()` (é isso que impede o astronauta de flutuar
 *     ou afundar no cenário);
 *   - a classificação do rig (quadril, coluna, membros, cabeça);
 *   - os clipes embutidos: nomes, duração, quantidade de canais;
 *   - a pose de referência (idle): altura, escala e pés em y = 0;
 *   - por clipe: pés no chão, passada, ausência de deriva horizontal e o
 *     levantamento do corpo em `floating`;
 *   - que idle/moon_walk fecham o ciclo (loop sem tranco).
 *
 * Uso: npm run verify:model
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import draco3d from 'draco3d';

import { Rig, measureSkinnedBounds } from '../src/character/AstronautRig.js';
import { AnimationController, trimClip } from '../src/character/AnimationController.js';

let failures = 0;
let total = 0;

function check(label, condition, detail = '') {
  total++;
  console.log(`  ${condition ? '✓' : '✗'} ${label}${detail ? ` (${detail})` : ''}`);
  if (!condition) failures++;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const glbPath = join(__dirname, '..', 'public', 'models', 'astronaut.glb');

// ------------------------------------------------------------------ parsing

const buffer = readFileSync(glbPath);
const jsonLength = buffer.readUInt32LE(12);
const gltf = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
const binary = buffer.subarray(20 + jsonLength + 8);

const jointSet = new Set();
for (const skin of gltf.skins || []) for (const j of skin.joints) jointSet.add(j);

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

/** Lê um accessor float (com suporte a accessor esparso, usado nos clipes). */
function readAccessor(index, components) {
  const accessor = gltf.accessors[index];
  const output = new Float32Array(accessor.count * components);

  if (accessor.bufferView !== undefined) {
    const bufferView = gltf.bufferViews[accessor.bufferView];
    const base = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
    for (let i = 0; i < output.length; i++) output[i] = binary.readFloatLE(base + i * 4);
  }

  if (accessor.sparse) {
    const { count, indices, values } = accessor.sparse;
    const indexView = gltf.bufferViews[indices.bufferView];
    const valueView = gltf.bufferViews[values.bufferView];
    const indexBase = (indexView.byteOffset || 0) + (indices.byteOffset || 0);
    const valueBase = (valueView.byteOffset || 0) + (values.byteOffset || 0);
    const indexSize = indices.componentType === 5123 ? 2 : 4;

    for (let s = 0; s < count; s++) {
      const target =
        indexSize === 2 ? binary.readUInt16LE(indexBase + s * 2) : binary.readUInt32LE(indexBase + s * 4);
      for (let c = 0; c < components; c++) {
        output[target * components + c] = binary.readFloatLE(valueBase + (s * components + c) * 4);
      }
    }
  }

  return output;
}

// ------------------------------------- monta as malhas skinned de verdade

console.log('\n[decodificação draco]');
for (const [meshIndex, mesh] of gltf.meshes.entries()) {
  for (const [primitiveIndex, primitive] of mesh.primitives.entries()) {
    const { readAttribute, points } = decodeAttributes(primitive);
    const positions = readAttribute('POSITION');
    const joints = readAttribute('JOINTS_0');
    const weights = readAttribute('WEIGHTS_0');

    const positionAccessor = gltf.accessors[primitive.attributes.POSITION];
    const weightAccessor = gltf.accessors[primitive.attributes.WEIGHTS_0];
    const normalizedPosition = Boolean(positionAccessor.normalized);
    const normalizedWeight = Boolean(weightAccessor.normalized);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(
        normalizedPosition ? Int16Array.from(positions) : Float32Array.from(positions),
        3,
        normalizedPosition,
      ),
    );
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(Uint8Array.from(joints), 4, false));
    geometry.setAttribute(
      'skinWeight',
      new THREE.BufferAttribute(
        normalizedWeight ? Uint8Array.from(weights) : Float32Array.from(weights),
        4,
        normalizedWeight,
      ),
    );

    const skin = gltf.skins[primitive.skin ?? 0];
    const bones = skin.joints.map((j) => nodeObjects[j]);
    const skeleton = new THREE.Skeleton(bones, readBoneInverses(skin));

    const skinned = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
    skinned.bind(skeleton, new THREE.Matrix4());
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

console.log('\n[medição da malha deformada (bind pose)]');
const bindBounds = measureSkinnedBounds(model);
check('measureSkinnedBounds encontrou a geometria', !!bindBounds);
check('bbox finita', Number.isFinite(bindBounds.min.x) && Number.isFinite(bindBounds.max.y));
check(
  'zoom alto demais seria sinal de atributo desnormalizado errado',
  bindBounds.max.y - bindBounds.min.y > 0.3,
  `altura ${(bindBounds.max.y - bindBounds.min.y).toFixed(2)} m`,
);

console.log('\n[rig]');
const rig = new Rig(model);
check('ossos encontrados', rig.bones.length > 50, `${rig.bones.length} ossos`);
check('quadril, coluna, cabeça', !!rig.joints.hips && rig.joints.spines.length >= 1 && !!rig.joints.head);
check(
  'membros completos (L/R)',
  ['L', 'R'].every(
    (s) => rig.joints.thighs[s] && rig.joints.shins[s] && rig.joints.feet[s] && rig.joints.upperArms[s],
  ),
);
check('classificação com nomes do arquivo', rig.joints.hips?.name === 'Hip81', rig.joints.hips?.name);

// ------------------------------------------------------- clipes embutidos

console.log('\n[clipes embutidos no GLB]');
const clipNames = (gltf.animations || []).map((a) => a.name);
check('4 clipes no arquivo', clipNames.length === 4, clipNames.join(', '));
for (const expected of ['idle', 'moon_walk', 'floating', 'wave']) {
  check(`clipe "${expected}" existe`, clipNames.includes(expected));
}

const clips = (gltf.animations || []).map((animation) => {
  const tracks = [];
  let duration = 0;

  for (const channel of animation.channels) {
    const sampler = animation.samplers[channel.sampler];
    const times = readAccessor(sampler.input, 1);
    const property = { translation: 'position', rotation: 'quaternion', scale: 'scale' }[channel.target.path];
    const components = property === 'quaternion' ? 4 : 3;
    const values = readAccessor(sampler.output, components);
    duration = Math.max(duration, times[times.length - 1]);

    const TrackClass = {
      position: THREE.VectorKeyframeTrack,
      quaternion: THREE.QuaternionKeyframeTrack,
      scale: THREE.VectorKeyframeTrack,
    }[property];

    tracks.push(new TrackClass(`${nodeObjects[channel.target.node].name}.${property}`, times, values));
  }

  return new THREE.AnimationClip(animation.name, duration, tracks);
});

check(
  'cada clipe anima as 90 juntas (translação/rotação/escala)',
  clips.every((clip) => clip.tracks.length === 270),
  clips.map((c) => `${c.name}:${c.tracks.length}`).join(' '),
);
check(
  'durações plausíveis (0,5 s – 12 s)',
  clips.every((clip) => clip.duration > 0.5 && clip.duration < 12),
  clips.map((c) => `${c.name} ${c.duration.toFixed(2)}s`).join(' · '),
);

// ----------------------------- medição por clipe (malha deformada animada)

const mixer = new THREE.AnimationMixer(model);
const actions = new Map(clips.map((clip) => [clip.name, mixer.clipAction(clip)]));

/** Mede a bbox da malha deformada com `clip` no tempo `time`. */
function boundsAt(clipName, time) {
  mixer.stopAllAction();
  const action = actions.get(clipName);
  action.reset().play();
  mixer.setTime(time);
  model.updateMatrixWorld(true);
  return measureSkinnedBounds(model);
}

/** Amostra o clipe em N tempos e devolve as bboxes. */
function sample(clipName, samples = 8) {
  const clip = clips.find((c) => c.name === clipName);
  const out = [];
  for (let i = 0; i <= samples; i++) {
    const time = (clip.duration * i) / samples;
    out.push({ time, box: boundsAt(clipName, time) });
  }
  return out;
}

console.log('\n[pose de referência (idle) → enquadramento]');
const idleSamples = sample('idle', 4);
const reference = idleSamples[0].box;
const height = reference.max.y - reference.min.y;
const width = reference.max.x - reference.min.x;

console.log(
  `  bbox idle: y ${reference.min.y.toFixed(2)} → ${reference.max.y.toFixed(2)} · ` +
    `altura ${height.toFixed(2)} m · largura ${width.toFixed(2)} m`,
);

check('altura de personagem plausível (1,3–2,6 m)', height > 1.3 && height < 2.6, `${height.toFixed(2)} m`);
check('proporção humana (não é um blob)', width > 0.3 && width < height * 1.4, `${width.toFixed(2)} m`);
check('pés da pose idle apoiados em y = 0', Math.abs(reference.min.y) < 0.02, `min y=${reference.min.y.toFixed(3)}`);

const targetHeight = 1.78;
const scale = targetHeight / height;
const feetOffsetY = -reference.min.y * scale;
check('escala automática', Math.abs(height * scale - targetHeight) < 0.01, `escala ${scale.toFixed(2)}x`);
check('pés ficam em y = 0 depois do offset', Math.abs(reference.min.y * scale + feetOffsetY) < 1e-9,
  `offset ${feetOffsetY.toFixed(2)} m`);

console.log('\n[por clipe: pés, passada e deriva]');
const feetRange = (samples) => {
  const values = samples.map((s) => s.box.min.y);
  return { min: Math.min(...values), max: Math.max(...values) };
};
const centerX = (samples) => samples.map((s) => (s.box.min.x + s.box.max.x) / 2);

// idle e wave: parado, pés no chão o tempo todo
for (const name of ['idle', 'wave']) {
  const samples = sample(name);
  const feet = feetRange(samples);
  check(`${name}: pés no chão`, Math.abs(feet.min) < 0.03 && Math.abs(feet.max) < 0.03,
    `y ${feet.min.toFixed(3)} … ${feet.max.toFixed(3)}`);
  const drift = centerX(samples);
  check(`${name}: sem deriva horizontal`, Math.max(...drift) - Math.min(...drift) < 0.4,
    `Δx ${(Math.max(...drift) - Math.min(...drift)).toFixed(2)} m`);
}

// moon_walk: pés alternam (passada) e o corpo não sai andando
{
  const samples = sample('moon_walk', 12);
  const feet = feetRange(samples);
  const drift = centerX(samples);
  check('moon_walk: pés não afundam', feet.min > -0.05, `min y=${feet.min.toFixed(3)}`);
  check('moon_walk: algum passo levanta o pé', feet.max > 0.02, `max y=${feet.max.toFixed(3)}`);
  check('moon_walk: passada sem deriva', Math.max(...drift) - Math.min(...drift) < 0.6,
    `Δx ${(Math.max(...drift) - Math.min(...drift)).toFixed(2)} m`);
  const heights = samples.map((s) => s.box.max.y - s.box.min.y);
  check('moon_walk: altura estável (sem esticar o corpo)', Math.max(...heights) - Math.min(...heights) < 0.35,
    `Δh ${(Math.max(...heights) - Math.min(...heights)).toFixed(2)} m`);
}

// floating: corpo elevado — é o clipe usado no salto/queda
{
  const samples = sample('floating', 6);
  const feet = feetRange(samples);
  check('floating: levanta o corpo do chão', feet.min > 0.25, `min y=${feet.min.toFixed(2)} m`);
  const heights = samples.map((s) => s.box.max.y - s.box.min.y);
  check('floating: pose estável (variação pequena)', Math.max(...heights) - Math.min(...heights) < 0.3,
    `Δh ${(Math.max(...heights) - Math.min(...heights)).toFixed(2)} m`);
}

console.log('\n[loop dos clipes cíclicos]');

/** Pose dos ossos (quaternions) no tempo `time` de um clipe. */
function poseAt(clipName, time) {
  mixer.stopAllAction();
  actions.get(clipName).reset().play();
  mixer.setTime(time);
  model.updateMatrixWorld(true);
  const map = new Map();
  model.traverse((object) => {
    if (object.isBone) map.set(object.uuid, object.quaternion.clone());
  });
  return map;
}

for (const name of ['idle', 'moon_walk']) {
  const clip = clips.find((c) => c.name === name);
  const first = poseAt(name, 0);
  const startBox = measureSkinnedBounds(model);
  const last = poseAt(name, clip.duration);
  const endBox = measureSkinnedBounds(model);

  let maxAngle = 0;
  for (const [id, quat] of first) maxAngle = Math.max(maxAngle, quat.angleTo(last.get(id)));
  const boxDelta = Math.max(
    Math.abs(startBox.min.y - endBox.min.y),
    Math.abs(startBox.max.y - endBox.max.y),
    Math.abs(startBox.min.x - endBox.min.x),
  );

  check(
    `${name}: fecha o ciclo sem tranco`,
    maxAngle < 0.02 && boxDelta < 0.05,
    `Δângulo ${((maxAngle * 180) / Math.PI).toFixed(1)}°, Δbbox ${boxDelta.toFixed(3)} m`,
  );
}

console.log('\n[máquina de estados ligada aos clipes do GLB]');
const rigForAnim = new Rig(model);
const controller = new AnimationController({ root: model, rig: rigForAnim, embedded: clips });

check(
  'todos os estados usam clipes do GLB (nada cai no procedural)',
  ['Idle', 'Walk', 'Run', 'Jump', 'Fall', 'Wave'].every((n) => controller.states.get(n)?.source === 'glb'),
  controller.summary,
);

const stateActions = ['Idle', 'Walk', 'Run', 'Jump', 'Fall', 'Wave'].map((n) => controller.states.get(n).action);
check('cada estado tem uma AnimationAction própria', new Set(stateActions).size === stateActions.length,
  `${new Set(stateActions).size}/${stateActions.length} distintas`);

// Jump e Fall compartilham o clipe "floating": precisam ser actions diferentes
check(
  'Jump e Fall não compartilham a mesma action',
  controller.states.get('Jump').action !== controller.states.get('Fall').action,
);

for (const [state, expected] of [['Walk', 'moon_walk'], ['Run', 'moon_walk'], ['Jump', 'floating'], ['Fall', 'floating']]) {
  check(`${state} → clipe "${expected}"`, controller.states.get(state).clip.name.startsWith(expected),
    controller.states.get(state).clip.name);
}

controller.setState('Walk', { fade: 0 });
controller.update(0.1);
check('setState troca o estado atual', controller.stateName === 'Walk', controller.stateName);
controller.syncLocomotion(5.6);
check('corrida acelera o clipe (timeScale > 1)', controller.states.get('Walk').action.getEffectiveTimeScale() !== 1,
  `${controller.states.get('Walk').action.getEffectiveTimeScale().toFixed(2)}×`);

console.log('\n[salto adaptado (clipe recortado + compensação de altura)]');

const jumpState = controller.states.get('Jump');
const fallState = controller.states.get('Fall');
const idleState = controller.states.get('Idle');

check('o clipe de salto é um recorte curto do floating', jumpState.clip.duration < 2.1 && jumpState.clip.name.includes('trim'),
  `${jumpState.clip.duration.toFixed(2)} s`);
check('o clipe de queda é outro recorte (em loop)', fallState.clip.duration < 3.2, `${fallState.clip.duration.toFixed(2)} s`);
check('idle não tem elevação (referência)', Math.abs(idleState.feetLift) < 0.02, `lift ${idleState.feetLift.toFixed(3)} m`);
check('o salto mede a elevação do corpo (~0,5 m acima do chão)', jumpState.feetLift > 0.3,
  `lift ${jumpState.feetLift.toFixed(2)} m`);

// a compensação deve levar o corpo de volta ao chão
controller.setState('Jump', { fade: 0 });
for (let i = 0; i < 60; i++) controller.update(1 / 60);
check('compensação vertical anula a elevação do clipe',
  Math.abs(controller.bodyOffset + jumpState.feetLift) < 0.02,
  `bodyOffset ${controller.bodyOffset.toFixed(2)} m`);

// voltando ao chão: compensação tem de sumir
controller.setState('Idle', { fade: 0 });
for (let i = 0; i < 90; i++) controller.update(1 / 60);
check('volta a zero ao andar no chão', Math.abs(controller.bodyOffset) < 0.02,
  `bodyOffset ${controller.bodyOffset.toFixed(3)} m`);

console.log('\n[salto composto: mocap no corpo, pernas geradas]');

{
  const j = rigForAnim.joints;
  const jumpClip = jumpState.clip;
  const legBones = new Set([j.thighs.L, j.thighs.R, j.shins.L, j.shins.R].map((b) => b.name));
  const isLegQuat = (trackName) => {
    const [bone, property] = trackName.split('.');
    return property === 'quaternion' && legBones.has(bone);
  };

  // ângulo máximo de rotação local de um osso em relação ao repouso
  const maxDelta = (clip, bone) => {
    const track = clip.tracks.find((t) => t.name === `${bone.name}.quaternion`);
    if (!track) return 0;
    const rest = rigForAnim.rest.get(bone).quat;
    let max = 0;
    for (let i = 0; i < track.values.length; i += 4) {
      const q = new THREE.Quaternion().fromArray(track.values, i);
      max = Math.max(max, 2 * Math.acos(Math.min(1, Math.abs(q.dot(rest)))));
    }
    return max;
  };

  const kneeJump = maxDelta(jumpClip, j.shins.L);
  const kneeFall = maxDelta(fallState.clip, j.shins.L);
  check('o joelho flexiona no salto (recolhe as pernas)', kneeJump > 1.0,
    `${((kneeJump * 180) / Math.PI).toFixed(0)}° (queda em mocap puro: ${((kneeFall * 180) / Math.PI).toFixed(0)}°)`);
  check('a flexão é bem maior que a do mocap de queda', kneeJump > kneeFall * 2.5,
    `${(kneeJump / Math.max(kneeFall, 1e-6)).toFixed(1)}×`);

  // o resto do corpo tem de ser BYTE A BYTE o mocap recortado
  const sourceClip = clips.find((c) => /float/i.test(c.name));
  const trimmed = trimClip(sourceClip, 0.1, 1.9);
  const jumpByTrack = new Map(jumpClip.tracks.map((t) => [t.name, t]));
  let bodyMismatch = 0;
  let bodyTracks = 0;
  let legChanged = 0;
  for (const track of trimmed.tracks) {
    const mine = jumpByTrack.get(track.name);
    if (!mine) { bodyMismatch++; continue; }
    let same = mine.values.length === track.values.length && mine.times.length === track.times.length;
    if (same) {
      for (let i = 0; i < track.values.length; i++) {
        if (Math.abs(track.values[i] - mine.values[i]) > 1e-6) { same = false; break; }
      }
    }
    if (isLegQuat(track.name)) {
      if (!same) legChanged++;
    } else {
      bodyTracks++;
      if (!same) bodyMismatch++;
    }
  }
  check('tronco, braços, cabeça e quadril = mocap original, sem alteração',
    bodyMismatch === 0 && bodyTracks > 200,
    `${bodyTracks - bodyMismatch}/${bodyTracks} trilhas idênticas`);
  check('fêmures e tíbias foram substituídos (2 lados)', legChanged === 4, `${legChanged}/4 trilhas trocadas`);

  const footTrack = jumpClip.tracks.find((t) => t.name === `${j.feet.L.name}.quaternion`);
  check('tornozelos continuam com as trilhas do mocap', Boolean(footTrack) && jumpState.clip.userData?.composite,
    jumpState.clip.userData?.composite || 'sem composição');
}

console.log('\n[gravidade afetando a animação]');
controller.setState('Walk', { fade: 0 });
controller.setGait({ strideScale: 1, airTimeScale: 1 });
controller.syncLocomotion(2.5);
const earthCadence = controller.states.get('Walk').action.getEffectiveTimeScale();

controller.setGait({ strideScale: 1.57, airTimeScale: 0.6 });
controller.syncLocomotion(2.5);
const moonCadence = controller.states.get('Walk').action.getEffectiveTimeScale();

check('na Lua a passada toca mais devagar que na Terra', moonCadence < earthCadence * 0.75,
  `${moonCadence.toFixed(2)}× vs ${earthCadence.toFixed(2)}×`);

controller.setState('Fall', { fade: 0 });
controller.syncLocomotion(0);
check('no ar o ritmo segue a gravidade (Lua = câmera lenta)',
  Math.abs(controller.states.get('Fall').action.getEffectiveTimeScale() - 0.6) < 1e-6,
  `${controller.states.get('Fall').action.getEffectiveTimeScale().toFixed(2)}×`);

// ------------------------------------------------------------------ resumo

console.log(`\n${failures === 0 ? '✅' : '❌'} ${total - failures}/${total} verificações passaram.\n`);
process.exit(failures === 0 ? 0 : 1);
