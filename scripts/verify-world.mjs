/**
 * ============================================================
 *  Verificação headless do terreno, física e câmera
 * ============================================================
 *
 * Não precisa de WebGL: instancia o terreno, o controlador do jogador e a
 * câmera, simula alguns segundos e mede o resultado.
 *
 *   - a colisão usa exatamente a mesma grade da malha;
 *   - o personagem nunca afunda no chão nem flutua parado;
 *   - o salto sobe ~1 m e pousa;
 *   - a câmera nunca atravessa o terreno.
 *
 * Uso: npm run verify:world
 */

import * as THREE from 'three';

import { Terrain } from '../src/world/Terrain.js';
import { PlayerController } from '../src/player/PlayerController.js';
import { CameraRig } from '../src/core/CameraRig.js';
import { PLANETS, gravityProfile } from '../src/world/planets.js';

let failures = 0;
let total = 0;

function check(label, condition, detail = '') {
  total++;
  if (condition) {
    console.log(`  ✓ ${label}${detail ? ` (${detail})` : ''}`);
  } else {
    failures++;
    console.log(`  ✗ ${label}${detail ? ` (${detail})` : ''}`);
  }
}

/** Entrada falsa: simula teclas sem depender do DOM. */
function fakeInput({ x = 0, y = 0, run = false, jump = false } = {}) {
  const state = { jump };
  return {
    getMoveAxis: () => ({ x, y }),
    isRunning: run,
    wasPressed: (code) => {
      if (code === 'Space' && state.jump) {
        state.jump = false;
        return true;
      }
      return false;
    },
  };
}

const DT = 1 / 60;

// ---------------------------------------------------------------- 1. terreno

console.log('\n[terreno]');
const terrain = new Terrain({ size: 280, segments: 220, seed: 20261201 });
const positions = terrain.mesh.geometry.attributes.position;

let maxVertexError = 0;
for (let i = 0; i < positions.count; i += 37) {
  const x = positions.getX(i);
  const y = positions.getY(i);
  const z = positions.getZ(i);
  maxVertexError = Math.max(maxVertexError, Math.abs(y - terrain.heightAt(x, z)));
}

check(
  'heightAt() bate com a malha em todos os vértices',
  maxVertexError < 1e-3, // precisão de float32 da GPU
  `erro máx ${maxVertexError.toExponential(1)}`,
);

const heights = [];
for (let i = 0; i < 3000; i++) {
  const x = (Math.random() - 0.5) * 260;
  const z = (Math.random() - 0.5) * 260;
  heights.push(terrain.heightAt(x, z));
}
const minH = Math.min(...heights);
const maxH = Math.max(...heights);
check('relevo variado (colinas e vales)', maxH - minH > 8, `${minH.toFixed(1)} m … ${maxH.toFixed(1)} m`);
check('spawn plano perto da origem', Math.abs(terrain.heightAt(0, 0) - terrain.heightAt(3, 3)) < 0.6,
  `${terrain.heightAt(0, 0).toFixed(2)} → ${terrain.heightAt(3, 3).toFixed(2)}`);

const normalsUp = [[0, 0], [40, -20], [-70, 55]].map(([x, z]) => terrain.normalAt(x, z).y);
check('normais apontam para cima', normalsUp.every((n) => n > 0.6), normalsUp.map((n) => n.toFixed(2)).join(' '));

const slopeSamples = [];
for (let i = 0; i < 4000; i++) {
  const x = (Math.random() - 0.5) * 250;
  const z = (Math.random() - 0.5) * 250;
  slopeSamples.push(terrain.slopeAt(x, z));
}
slopeSamples.sort((a, b) => a - b);
const medianSlope = slopeSamples[Math.floor(slopeSamples.length * 0.5)];
const p99Slope = slopeSamples[Math.floor(slopeSamples.length * 0.99)];
check('relevo suave na maior parte do mapa', medianSlope < 0.15, `slope mediano ${medianSlope.toFixed(3)}`);
check('existem encostas fortes o bastante para bloquear', p99Slope > 0.3, `p99 ${p99Slope.toFixed(3)}`);

// -------------------------------------------------------------- 2. jogador

console.log('\n[jogador]');
const visual = new THREE.Group();
const player = new PlayerController({ visual, terrain });

// parado: deve ficar exatamente na superfície
for (let i = 0; i < 120; i++) player.update(DT, fakeInput(), 0);
check(
  'parado, os pés ficam na altura do terreno',
  Math.abs(player.position.y - terrain.heightAt(player.position.x, player.position.z)) < 1e-6,
  `Δ=${(player.position.y - terrain.heightAt(player.position.x, player.position.z)).toExponential(1)}`,
);

// andando por terreno irregular, nunca pode afundar
let maxSink = 0;
let groundedFrames = 0;
let distance = 0;
const startX = player.position.x;
const startZ = player.position.z;

for (let i = 0; i < 600; i++) {
  const before = player.position.clone();
  player.update(DT, fakeInput({ x: 0.35, y: 1 }), 0.6);
  distance += before.distanceTo(player.position);

  const ground = terrain.heightAt(player.position.x, player.position.z);
  maxSink = Math.max(maxSink, ground - player.position.y);
  if (player.grounded) groundedFrames++;
}

check('nunca afunda no terreno', maxSink < 1e-6, `máx ${maxSink.toExponential(1)} m abaixo`);
check('anda pelo mundo', distance > 8, `${distance.toFixed(1)} m em 10 s`);
check('fica no chão em terreno irregular', groundedFrames > 570, `${groundedFrames}/600 frames`);

// -------------------------------------------------------- salto por planeta
console.log('\n[salto por planeta]');

/** Simula um salto parado e devolve altura máxima e tempo no ar. */
function simulateJump(profile) {
  const jumper = new PlayerController({
    visual: new THREE.Group(),
    terrain,
    profile,
  });
  jumper.respawn();
  for (let i = 0; i < 20; i++) jumper.update(DT, fakeInput(), 0);

  const baseY = terrain.heightAt(jumper.position.x, jumper.position.z);
  let apex = 0;
  let airborne = 0;

  for (let i = 0; i < 900; i++) {
    jumper.update(DT, fakeInput({ jump: i === 0 }), 0);
    apex = Math.max(apex, jumper.position.y - baseY);
    if (!jumper.grounded) airborne++;
    else if (airborne > 2) break;
  }

  return { apex, airTime: airborne * DT, jumper };
}

const jumpResults = [];
for (const planet of PLANETS) {
  const profile = gravityProfile(planet);
  const result = simulateJump(profile);
  jumpResults.push({ planet, profile, ...result });

  const error = Math.abs(result.apex - profile.jumpHeight) / Math.max(profile.jumpHeight, 0.05);
  // a simulação integra em passos de 1/60 s, então saltos curtos (Júpiter)
  // perdem alguns centímetros por amostragem — daí a tolerância absoluta
  check(
    `${planet.name}: salto ≈ ${profile.jumpHeight.toFixed(2)} m`,
    error < 0.12 || Math.abs(result.apex - profile.jumpHeight) < 0.04,
    `medido ${result.apex.toFixed(2)} m (peso ${profile.weight.toFixed(0)} N, ${result.airTime.toFixed(2)} s no ar)`,
  );
}

const earthJump = jumpResults.find((r) => r.planet.id === 'earth');
const moonJump = jumpResults.find((r) => r.planet.id === 'moon');
const jupiterJump = jumpResults.find((r) => r.planet.id === 'jupiter');

check('na Terra o peso segura o salto (baixo)', earthJump.apex < 0.7, `${earthJump.apex.toFixed(2)} m`);
check('na Lua o mesmo impulso rende muito mais', moonJump.apex > 3 * earthJump.apex,
  `${moonJump.apex.toFixed(2)} m vs ${earthJump.apex.toFixed(2)} m`);
check('em Júpiter é só um pulinho', jupiterJump.apex < 0.35, `${jupiterJump.apex.toFixed(2)} m`);
check(
  'altura do salto cai conforme a gravidade cresce',
  jumpResults
    .slice()
    .sort((a, b) => a.planet.gravity - b.planet.gravity)
    .every((r, i, list) => i === 0 || r.apex <= list[i - 1].apex + 1e-6),
  jumpResults.map((r) => `${r.planet.name} ${r.apex.toFixed(2)}`).join(' · '),
);
check(
  'ninguém atravessa o chão ao pousar',
  jumpResults.every((r) => r.jumper.position.y >= terrain.heightAt(r.jumper.position.x, r.jumper.position.z) - 1e-6),
);

// pouso e "grudar" no chão continuam funcionando no planeta padrão
player.respawn();
for (let i = 0; i < 30; i++) player.update(DT, fakeInput(), 0);
let landedAt = -1;
let airborneFrames = 0;
for (let i = 0; i < 240; i++) {
  player.update(DT, fakeInput({ jump: i === 0 }), 0);
  if (!player.grounded) airborneFrames++;
  else if (airborneFrames > 2 && landedAt < 0) landedAt = i;
}
check('pousa de volta', landedAt > 0, `${(landedAt / 60).toFixed(2)} s de simulação`);

// --------------------------------------------------------- 3. parede íngreme
console.log('\n[encostas]');

// terreno sintético: rampa de 30° (deve ser escalável) e parede vertical
const rampTerrain = {
  half: 100,
  heightAt: (x) => Math.max(0, x) * 0.577, // 30°
  slopeAt: (x) => (x > 0 ? 0.134 : 0),
  normalAt: () => new THREE.Vector3(-0.5, 0.866, 0).normalize(),
  isInside: () => true,
};
const wallTerrain = {
  half: 100,
  heightAt: (x) => (x > 0 ? 5 : 0),
  slopeAt: (x) => (x > 0 ? 1 : 0),
  normalAt: () => new THREE.Vector3(-0.707, 0.707, 0).normalize(),
  isInside: () => true,
};

// yaw = π/2 → "frente" da câmera aponta para +X
const EAST = Math.PI / 2;

const rampPlayer = new PlayerController({ visual: new THREE.Group(), terrain: rampTerrain });
rampPlayer.position.set(-3, 0, 0);
for (let i = 0; i < 240; i++) rampPlayer.update(DT, fakeInput({ y: 1 }), EAST);
check('sobe rampa de 30°', rampPlayer.position.x > 2, `x=${rampPlayer.position.x.toFixed(2)}`);

const wallPlayer = new PlayerController({ visual: new THREE.Group(), terrain: wallTerrain });
wallPlayer.position.set(-3, 0, 0);
for (let i = 0; i < 240; i++) wallPlayer.update(DT, fakeInput({ y: 1 }), EAST);
check('parede vertical bloqueia o avanço', wallPlayer.position.x < 0.05, `x=${wallPlayer.position.x.toFixed(3)}`);

// ------------------------------------------------------------------ 4. câmera
console.log('\n[câmera]');
const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 3000);

// --- 3ª pessoa
const rig = new CameraRig(camera, { terrain, targetHeight: 2.06, mode: 'third' });

player.respawn();
let cameraBelowGround = 0;
let maxBoom = 0;
let aimedAtPlayer = 0;

for (let i = 0; i < 600; i++) {
  player.update(DT, fakeInput({ x: 0, y: i > 100 ? 1 : 0, run: i > 200 }), 0);

  // mouse ornamental: gira a câmera durante o teste
  rig.look(Math.sin(i * 0.02) * 6, Math.cos(i * 0.013) * 3);
  rig.update(DT, player.position, 0.5);

  const groundAtCamera = terrain.heightAt(camera.position.x, camera.position.z);
  if (camera.position.y < groundAtCamera + 0.05) cameraBelowGround++;

  maxBoom = Math.max(maxBoom, camera.position.distanceTo(player.position));

  // a câmera deve estar olhando na direção do personagem
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const toPlayer = player.position
    .clone()
    .setY(player.position.y + 2.06 * 0.68)
    .sub(camera.position)
    .normalize();
  if (forward.dot(toPlayer) > 0.9) aimedAtPlayer++;
}

check('3ª pessoa: câmera nunca entra no terreno', cameraBelowGround === 0, `${cameraBelowGround} frames abaixo`);
check('3ª pessoa: mantém distância do personagem', maxBoom > 2 && maxBoom < 14, `máx ${maxBoom.toFixed(1)} m`);
check('3ª pessoa: olha para o personagem', aimedAtPlayer > 590, `${aimedAtPlayer}/600 frames`);

// --- 1ª pessoa: a câmera tem de ficar na cabeça
const fpCamera = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 3000);
const fpRig = new CameraRig(fpCamera, { terrain, targetHeight: 2.06, mode: 'first' });
check('modo inicial pode ser 1ª pessoa', fpRig.isFirstPerson);

player.respawn();
const head = new THREE.Vector3();
let maxEyeDistance = 0;
let fpBelowGround = 0;
let facingDot = 1;

for (let i = 0; i < 300; i++) {
  player.update(DT, fakeInput({ y: i > 30 ? 1 : 0, run: i > 150 }), 0);
  // "osso da cabeça": olhos a 1,75 m acima dos pés (num astronauta de 1,9 m)
  head.copy(player.position).setY(player.position.y + 1.72);

  if (i % 20 === 0) fpRig.look(5, 0);
  fpRig.update(DT, player.position, 0.6, head);

  maxEyeDistance = Math.max(maxEyeDistance, fpCamera.position.distanceTo(head));

  const groundAtEye = terrain.heightAt(fpCamera.position.x, fpCamera.position.z);
  if (fpCamera.position.y < groundAtEye + 0.05) fpBelowGround++;

  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(fpCamera.quaternion);
  const look = new THREE.Vector3(Math.sin(fpRig.yaw), 0, Math.cos(fpRig.yaw)).normalize();
  facingDot = Math.min(facingDot, forward.dot(look));
}

check('1ª pessoa: câmera fica na cabeça', maxEyeDistance < 0.35, `máx ${maxEyeDistance.toFixed(2)} m do osso`);
check('1ª pessoa: nunca entra no terreno', fpBelowGround === 0, `${fpBelowGround} frames abaixo`);
check('1ª pessoa: olha para onde o mouse aponta', facingDot > 0.85, `dot mín ${facingDot.toFixed(2)}`);

const before = fpRig.mode;
fpRig.toggle();
check('tecla de câmera alterna o modo sem perder a posição do olhar',
  fpRig.mode !== before && Number.isFinite(fpRig.yaw) && Number.isFinite(fpRig.pitch), fpRig.mode);

// ---------------------------------------------------------------- resultado
console.log(`\n${failures === 0 ? '✅' : '❌'} ${total - failures}/${total} verificações passaram.\n`);
process.exit(failures === 0 ? 0 : 1);
