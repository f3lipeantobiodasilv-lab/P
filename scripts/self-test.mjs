#!/usr/bin/env node
/**
 * Teste de sanidade (sem navegador) das partes críticas da cena:
 *   1. Terreno: `getHeight` coincide com os vértices amostrados e com o plano
 *      baricêntrico dentro de cada triângulo; estatísticas do relevo.
 *   2. Classificação de clipes por heurística (Mixamo, Blender, Sketchfab, PT).
 *   3. Animator: crossfade troca o clipe atual e respeita `once`.
 * Executa com `npm test`.
 */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';
import { createHeightField, createTerrainColoring, ProceduralTerrain } from '../src/terrain.js';
import { Animator, classifyClips } from '../src/animator.js';
import { Player } from '../src/player.js';
import { PlaceholderRig } from '../src/placeholder.js';

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}\n    ${error.message}`);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
console.log('\n[terreno]');
const heightAt = createHeightField(CONFIG.world);
const colorAt = createTerrainColoring(CONFIG.world, CONFIG.colors.terrain, CONFIG.world.seed);
const terrain = new ProceduralTerrain({
  size: CONFIG.world.size,
  segments: CONFIG.world.segments,
  heightAt,
  colorAt,
});

check('getHeight nos vértices da grade == heightmap amostrado', () => {
  for (const [i, j] of [
    [0, 0],
    [10, 37],
    [160, 160],
    [200, 5],
    [319, 319],
  ]) {
    const x = -terrain.half + i * terrain.cell;
    const z = -terrain.half + j * terrain.cell;
    assert.ok(Math.abs(terrain.getHeight(x, z) - terrain.heights[j * terrain.n1 + i]) < 1e-9, `vértice (${i},${j})`);
  }
  // última linha/coluna: o clamp mantém o ponto dentro da última célula (erro ≤ 1e-6 da célula)
  const edge = terrain.getHeight(terrain.half, terrain.half);
  assert.ok(Math.abs(edge - terrain.heights[terrain.n1 * terrain.n1 - 1]) < 1e-3);
});

check('getHeight é exato no plano do triângulo certo (pontos internos de cada metade)', () => {
  // célula (100, 100): amostra pontos em ambas as metades e compara com a fórmula baricêntrica esperada
  const i = 100;
  const j = 100;
  const n1 = terrain.n1;
  const h00 = terrain.heights[j * n1 + i];
  const h01 = terrain.heights[(j + 1) * n1 + i];
  const h10 = terrain.heights[j * n1 + i + 1];
  const h11 = terrain.heights[(j + 1) * n1 + i + 1];
  const sample = (u, v) => terrain.getHeight(-terrain.half + (i + u) * terrain.cell, -terrain.half + (j + v) * terrain.cell);
  assert.ok(Math.abs(sample(0.2, 0.7) - (h00 + 0.2 * (h11 - h01) + 0.7 * (h01 - h00))) < 1e-9, 'metade u<v');
  assert.ok(Math.abs(sample(0.8, 0.3) - (h00 + 0.8 * (h10 - h00) + 0.3 * (h11 - h10))) < 1e-9, 'metade u>v');
  // na diagonal ambos os planos coincidem
  assert.ok(Math.abs(sample(0.5, 0.5) - (h00 + 0.5 * (h11 - h00))) < 1e-9, 'diagonal');
});

check('altura no meio da célula fica entre os 4 cantos (plano do triângulo)', () => {
  const rand = (() => {
    let s = 12345;
    return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  })();
  for (let n = 0; n < 2000; n++) {
    const x = (rand() * 2 - 1) * (terrain.half - 2);
    const z = (rand() * 2 - 1) * (terrain.half - 2);
    const h = terrain.getHeight(x, z);
    const i = Math.floor((x + terrain.half) / terrain.cell);
    const j = Math.floor((z + terrain.half) / terrain.cell);
    const corners = [terrain.heights[j * terrain.n1 + i], terrain.heights[(j + 1) * terrain.n1 + i], terrain.heights[j * terrain.n1 + i + 1], terrain.heights[(j + 1) * terrain.n1 + i + 1]];
    assert.ok(h >= Math.min(...corners) - 1e-9 && h <= Math.max(...corners) + 1e-9, `(${x.toFixed(1)}, ${z.toFixed(1)}) → ${h}`);
  }
});

check('continuidade: altura não "pula" ao cruzar bordas de células', () => {
  const eps = 1e-4;
  for (let n = 0; n < 500; n++) {
    const x = (n * 7.31) % (terrain.size - 4) - terrain.half + 2;
    const z = (n * 3.17) % (terrain.size - 4) - terrain.half + 2;
    const dx = Math.abs(terrain.getHeight(x + eps, z) - terrain.getHeight(x - eps, z));
    const dz = Math.abs(terrain.getHeight(x, z + eps) - terrain.getHeight(x, z - eps));
    assert.ok(dx < 1e-3 && dz < 1e-3, `descontinuidade em (${x}, ${z}): ${dx}, ${dz}`);
  }
});

check('fora dos limites, getHeight é finito (clamp na borda)', () => {
  assert.ok(Number.isFinite(terrain.getHeight(1e6, -1e6)));
  assert.ok(Number.isFinite(terrain.getHeight(-5000, 5000)));
});

{
  let min = Infinity;
  let max = -Infinity;
  let under = 0;
  let steep = 0;
  const total = terrain.heights.length;
  for (let k = 0; k < total; k++) {
    const h = terrain.heights[k];
    if (h < min) min = h;
    if (h > max) max = h;
    if (h < CONFIG.world.waterLevel) under++;
  }
  for (let n = 0; n < 4000; n++) {
    const x = (Math.random() * 2 - 1) * (terrain.half - 2);
    const z = (Math.random() * 2 - 1) * (terrain.half - 2);
    if (terrain.getNormalY(x, z) < 0.7) steep++;
  }
  console.log(
    `  · relevo: min ${min.toFixed(1)} m, máx ${max.toFixed(1)} m, ${((under / total) * 100).toFixed(1)}% submerso, ${((steep / 4000) * 100).toFixed(1)}% íngreme`,
  );
  console.log(`  · spawn (0,0): ${terrain.getHeight(0, 0).toFixed(2)} m · ${terrain.mesh.geometry.getAttribute('position').count.toLocaleString('pt-BR')} vértices`);
  check('spawn fica acima da água e plano', () => {
    assert.ok(terrain.getHeight(0, 0) > CONFIG.world.waterLevel + 1);
    assert.ok(terrain.getNormalY(0, 0) > 0.999);
  });
}

// ---------------------------------------------------------------------------
console.log('\n[classificação de clipes]');

check('Mixamo (Idle / Walking / Running / Jump / Land)', () => {
  const clips = ['mixamo.com', 'Idle', 'Walking', 'Running', 'Jump', 'Land'].map((name) => new THREE.AnimationClip(name, 1, []));
  const { mapping } = classifyClips(clips);
  assert.equal(mapping.idle, 'Idle');
  assert.equal(mapping.walk, 'Walking');
  assert.equal(mapping.run, 'Running');
  assert.equal(mapping.jump, 'Jump');
  assert.equal(mapping.land, 'Land');
});

check('Blender (Armature|…)', () => {
  const clips = ['Armature|astronaut_idle.001', 'Armature|WalkCycle', 'Armature|Run_Cycle', 'Armature|Jump_Up', 'Armature|Falling', 'Armature|Hard_Landing'].map(
    (name) => new THREE.AnimationClip(name, 1, []),
  );
  const { mapping } = classifyClips(clips);
  assert.equal(mapping.idle, 'Armature|astronaut_idle.001');
  assert.equal(mapping.walk, 'Armature|WalkCycle');
  assert.equal(mapping.run, 'Armature|Run_Cycle');
  assert.equal(mapping.jump, 'Armature|Jump_Up');
  assert.equal(mapping.fall, 'Armature|Falling');
  assert.equal(mapping.land, 'Armature|Hard_Landing');
});

check('Português (Parado / Andar / Correr / Pular / Caindo / Aterrissagem)', () => {
  const clips = ['Parado', 'Andando', 'Corrida', 'Pulo', 'Caindo', 'Aterrissagem'].map((name) => new THREE.AnimationClip(name, 1, []));
  const { mapping } = classifyClips(clips);
  assert.equal(mapping.idle, 'Parado');
  assert.equal(mapping.walk, 'Andando');
  assert.equal(mapping.run, 'Corrida');
  assert.equal(mapping.jump, 'Pulo');
  assert.equal(mapping.fall, 'Caindo');
  assert.equal(mapping.land, 'Aterrissagem');
});

check('Só um clipe sem nome → vira idle (rede de segurança)', () => {
  const clips = [new THREE.AnimationClip('', 1, [])];
  const { mapping } = classifyClips(clips);
  assert.equal(mapping.idle, '');
  assert.equal(mapping.walk, null);
});

check('walk com "backwards" perde para walk normal', () => {
  const clips = ['Walking_Backwards', 'Walk Forward', 'Run'].map((name) => new THREE.AnimationClip(name, 1, []));
  const { mapping } = classifyClips(clips);
  assert.equal(mapping.walk, 'Walk Forward');
});

// ---------------------------------------------------------------------------
console.log('\n[Animator]');

function makeClip(name, property) {
  const times = [0, 0.5, 1];
  const values = property === '.position' ? [0, 0, 0, 0, 1, 0, 0, 0, 0] : [0, 1, 2];
  const track =
    property === '.position'
      ? new THREE.VectorKeyframeTrack(`root${property}`, times, values)
      : new THREE.QuaternionKeyframeTrack(`root${property}`, times, [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  return new THREE.AnimationClip(name, 1, [track]);
}

check('play() troca o clipe com crossfade e expõe o estado', () => {
  const root = new THREE.Group();
  root.name = 'root';
  const animator = new Animator(root, [makeClip('Idle', '.position'), makeClip('Walk', '.position'), makeClip('Jump', '.position')], { fade: 0.1 });
  assert.ok(animator.has('idle') && animator.has('walk') && animator.has('jump'));
  assert.equal(animator.play('idle'), true);
  animator.update(0.05);
  assert.equal(animator.currentState, 'idle');
  assert.equal(animator.play('walk'), true);
  animator.update(0.05);
  assert.equal(animator.currentState, 'walk');
  assert.ok(animator.current.getClip().name === 'Walk');
  assert.equal(animator.play('fly'), false, 'estado inexistente deve retornar false');
});

check('jump é "once" e congela no último quadro (clampWhenFinished)', () => {
  const root = new THREE.Group();
  root.name = 'root';
  const animator = new Animator(root, [makeClip('Idle', '.position'), makeClip('Jump', '.position')], { fade: 0.05 });
  animator.play('jump', { once: true });
  animator.update(2); // além da duração (1 s)
  assert.ok(animator.current.isRunning() === false, 'clipe once deve ter terminado');
  root.position.set(0, 0, 0);
});

// ---------------------------------------------------------------------------
console.log('\n[player · simulação de input]');

/** Input falso: propriedades controladas manualmente pelo teste. */
const fakeInput = {
  axis: { x: 0, z: 0 },
  run: false,
  turnAxis: 0,
  _jump: false,
  consumeJump() {
    const j = this._jump;
    this._jump = false;
    return j;
  },
  takeDigit() {
    return null;
  },
};
const cameraRig = { yaw: 0 };
const player = new Player({ scene: new THREE.Scene(), terrain, input: fakeInput, cameraRig, config: CONFIG });
player.rig = new PlaceholderRig();
player.attach();
const DT = 1 / 60;
const step = (frames) => {
  for (let i = 0; i < frames; i++) player.update(DT);
};
const feetOnGround = () => Math.abs(player.position.y - terrain.getHeight(player.position.x, player.position.z)) < 1e-9;

check('parado → estado idle com os pés exatamente no relevo', () => {
  step(60);
  assert.equal(player.state, 'idle');
  assert.ok(feetOnGround(), `y=${player.position.y} vs solo=${terrain.getHeight(player.position.x, player.position.z)}`);
  assert.equal(player.speed, 0);
});

check('W por 1 s → anda para -Z (frente da câmera), estado walk, continua no solo', () => {
  fakeInput.axis.z = 1;
  step(60);
  assert.equal(player.state, 'walk');
  assert.ok(player.position.z < -1.5, `z=${player.position.z}`);
  assert.ok(Math.abs(player.position.x) < 1e-6, 'não deve desviar em X');
  assert.ok(Math.abs(player.speed - CONFIG.player.walkSpeed) < 0.1, `speed=${player.speed}`);
  assert.ok(feetOnGround());
  assert.ok(Math.abs(player.yaw - Math.PI) < 0.05, `yaw=${player.yaw} (deve olhar para -Z)`);
});

check('Shift+W → corre (run) mais rápido que a caminhada', () => {
  fakeInput.run = true;
  step(60);
  assert.equal(player.state, 'run');
  assert.ok(player.speed > CONFIG.player.walkSpeed + 1.5, `speed=${player.speed}`);
});

check('12 s andando por encostas: nunca "flutua" (grounded ≥ 99%)', () => {
  fakeInput.run = false;
  let airborne = 0;
  for (let i = 0; i < 60 * 12; i++) {
    player.update(DT);
    if (!player.grounded) airborne++;
  }
  assert.ok(airborne / (60 * 12) < 0.01, `frames no ar: ${airborne}`);
  assert.ok(feetOnGround());
});

check('D → move para +X (direita da câmera) e o yaw segue o movimento', () => {
  fakeInput.axis.z = 0;
  fakeInput.axis.x = 1;
  const x0 = player.position.x;
  step(90);
  assert.ok(player.position.x > x0 + 1, `dx=${player.position.x - x0}`);
  assert.ok(Math.abs(player.yaw - Math.PI / 2) < 0.05, `yaw=${player.yaw} (deve olhar para +X)`);
  fakeInput.axis.x = 0;
  step(30);
});

check('Espaço → jump (no ar) → fall → land ao tocar o chão → idle', () => {
  const seen = new Set();
  fakeInput._jump = true;
  let maxY = player.position.y;
  for (let i = 0; i < 60 * 3; i++) {
    player.update(DT);
    seen.add(player.state);
    maxY = Math.max(maxY, player.position.y);
  }
  for (const expected of ['jump', 'land', 'idle']) assert.ok(seen.has(expected), `estados vistos: ${[...seen].join(', ')} (faltou ${expected})`);
  assert.ok(maxY - player.position.y > 0.8, `altura do pulo ≈ ${(maxY - player.position.y).toFixed(2)} m`);
  assert.equal(player.state, 'idle');
  assert.ok(feetOnGround());
});

check('limite do mundo: o jogador não sai do terreno', () => {
  fakeInput.axis.z = 1;
  fakeInput.run = true;
  step(60 * 60); // 1 minuto correndo em uma direção
  const limit = CONFIG.world.size / 2 - 4;
  assert.ok(Math.abs(player.position.z) <= limit + 1e-9, `z=${player.position.z}`);
  assert.ok(feetOnGround());
});

console.log(`\n${passed} verificações passaram${process.exitCode ? ' — com falhas!' : ''}.\n`);
