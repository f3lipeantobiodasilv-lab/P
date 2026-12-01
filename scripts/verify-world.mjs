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
import { ThirdPersonCamera } from '../src/core/CameraRig.js';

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

// ------------------------------------------------------------------- salto
console.log('\n[salto]');
player.respawn();
for (let i = 0; i < 30; i++) player.update(DT, fakeInput(), 0);

const groundY = terrain.heightAt(player.position.x, player.position.z);
let apex = 0;
let landedAt = -1;
let airborneFrames = 0;

for (let i = 0; i < 120; i++) {
  const input = fakeInput({ jump: i === 0 });
  player.update(DT, input, 0);
  apex = Math.max(apex, player.position.y - groundY);
  if (!player.grounded) airborneFrames++;
  else if (airborneFrames > 2 && landedAt < 0) landedAt = i;
}

check('o salto tira o personagem do chão', apex > 0.7, `altura máx ${apex.toFixed(2)} m`);
check('altura do salto é razoável (≈1,15 m)', apex < 1.6, `${apex.toFixed(2)} m`);
check('pousa de volta', landedAt > 0, `${(landedAt / 60).toFixed(2)} s no ar`);
check('não atravessa o chão ao pousar', player.position.y >= terrain.heightAt(player.position.x, player.position.z) - 1e-6);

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
const rig = new ThirdPersonCamera(camera, { terrain, targetHeight: 2.06 });

player.respawn();
let cameraBelowGround = 0;
let maxBoom = 0;

for (let i = 0; i < 600; i++) {
  player.update(DT, fakeInput({ x: 0, y: i > 100 ? 1 : 0, run: i > 200 }), 0);

  // mouse ornamental: gira a câmera durante o teste
  rig.look(Math.sin(i * 0.02) * 6, Math.cos(i * 0.013) * 3);
  rig.update(DT, player.position, 0.5);

  const groundAtCamera = terrain.heightAt(camera.position.x, camera.position.z);
  if (camera.position.y < groundAtCamera + 0.05) cameraBelowGround++;
  maxBoom = Math.max(maxBoom, camera.position.distanceTo(player.position));
}

check('câmera nunca entra no terreno', cameraBelowGround === 0, `${cameraBelowGround} frames abaixo`);
check('câmera mantém distância de terceira pessoa', maxBoom > 2 && maxBoom < 14, `máx ${maxBoom.toFixed(1)} m`);
check('câmera olha para o personagem', camera.position.distanceTo(player.position) > 1.5);

// ---------------------------------------------------------------- resultado
console.log(`\n${failures === 0 ? '✅' : '❌'} ${total - failures}/${total} verificações passaram.\n`);
process.exit(failures === 0 ? 0 : 1);
