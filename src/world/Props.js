/**
 * ============================================================
 *  Elementos espalhados pelo terreno (pedras e pinheiros)
 * ============================================================
 *
 * Tudo com InstancedMesh: centenas de objetos com um único draw call.
 * A posição respeita a altura e a inclinação do terreno.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, randomRange } from '../utils/random.js';

/**
 * Cria a vegetação/rochas do mundo.
 * @param {import('./Terrain.js').Terrain} terrain
 * @param {object} options
 */
export function createScatter(terrain, { seed = 20260214, rockCount = 160, pineCount = 460 } = {}) {
  const group = new THREE.Group();
  group.name = 'scatter';

  group.add(createRocks(terrain, { seed: seed + 1, count: rockCount }));
  group.add(createPines(terrain, { seed: seed + 2, count: pineCount }));

  return group;
}

// ------------------------------------------------------------------ pedras

function createRocks(terrain, { seed, count }) {
  const rng = mulberry32(seed);

  // Icosaedro com vértices "deformados" → aparência de rocha low-poly
  const geometry = new THREE.IcosahedronGeometry(1, 1);
  const pos = geometry.attributes.position;
  const vertex = new THREE.Vector3();
  const jitterRng = mulberry32(seed ^ 0x9e3779b9);

  for (let i = 0; i < pos.count; i++) {
    vertex.fromBufferAttribute(pos, i);
    const factor = 0.72 + jitterRng() * 0.55;
    vertex.multiplyScalar(factor);
    vertex.y *= 0.85;
    pos.setXYZ(i, vertex.x, vertex.y, vertex.z);
  }
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    color: '#8b8880',
    roughness: 0.92,
    metalness: 0.02,
    flatShading: true,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = 'rocks';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let placed = 0;
  let guard = 0;

  while (placed < count && guard++ < count * 40) {
    const x = randomRange(rng, -terrain.half * 0.94, terrain.half * 0.94);
    const z = randomRange(rng, -terrain.half * 0.94, terrain.half * 0.94);

    if (Math.hypot(x, z) < 10) continue; // mantém o spawn livre
    const slope = terrain.slopeAt(x, z);
    if (slope > 0.6) continue; // encostas muito íngremes

    const y = terrain.heightAt(x, z);
    const scale = Math.pow(rng(), 2.2) * 2.4 + 0.25;

    dummy.position.set(x, y - scale * 0.25, z);
    dummy.rotation.set(randomRange(rng, -0.4, 0.4), rng() * Math.PI * 2, randomRange(rng, -0.4, 0.4));
    dummy.scale.set(scale * randomRange(rng, 0.8, 1.6), scale, scale * randomRange(rng, 0.8, 1.6));
    dummy.updateMatrix();

    mesh.setMatrixAt(placed, dummy.matrix);

    // variação tonal
    const shade = 0.55 + rng() * 0.45;
    color.setRGB(shade, shade * 0.99, shade * 0.95);
    mesh.setColorAt(placed, color);

    placed++;
  }

  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

// --------------------------------------------------------------- pinheiros

function createPines(terrain, { seed, count }) {
  const rng = mulberry32(seed);

  const trunkColor = new THREE.Color('#5a4230');
  const leafColor = new THREE.Color('#2f5c3a');
  const leafColorLight = new THREE.Color('#3f7247');

  const parts = [];

  // tronco
  const trunk = new THREE.CylinderGeometry(0.09, 0.14, 1.1, 5, 1);
  trunk.translate(0, 0.55, 0);
  parts.push(colorize(trunk, trunkColor));

  // três camadas de folhas (cones)
  const coneLayers = [
    { r: 0.85, h: 1.5, y: 1.35, color: leafColor },
    { r: 0.62, h: 1.35, y: 2.3, color: leafColorLight },
    { r: 0.38, h: 1.15, y: 3.15, color: leafColor },
  ];
  for (const layer of coneLayers) {
    const cone = new THREE.ConeGeometry(layer.r, layer.h, 7, 1);
    cone.translate(0, layer.y, 0);
    parts.push(colorize(cone, layer.color));
  }

  const geometry = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
    flatShading: true,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = 'pines';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let placed = 0;
  let guard = 0;

  while (placed < count && guard++ < count * 40) {
    const x = randomRange(rng, -terrain.half * 0.95, terrain.half * 0.95);
    const z = randomRange(rng, -terrain.half * 0.95, terrain.half * 0.95);

    if (Math.hypot(x, z) < 12) continue; // clareira no spawn
    const height = terrain.heightAt(x, z);
    if (height > 16) continue; // acima disso é rocha/neve
    if (terrain.slopeAt(x, z) > 0.34) continue; // árvore não cresce em encosta forte

    // agrupamento: usa outro ruído para formar bosques
    const density = terrain.noise.fbm2D(x * 0.012 + 100, z * 0.012 - 40, 2);
    if (density < -0.1 && rng() > 0.25) continue;

    const scale = randomRange(rng, 0.75, 1.5);
    dummy.position.set(x, height, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();

    mesh.setMatrixAt(placed, dummy.matrix);

    const tint = 0.82 + rng() * 0.3;
    color.setRGB(tint, tint, tint);
    mesh.setColorAt(placed, color);

    placed++;
  }

  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

/** Aplica uma cor por vértice numa geometria (para merge com vertexColors). */
function colorize(geometry, color) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3 + 0] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
