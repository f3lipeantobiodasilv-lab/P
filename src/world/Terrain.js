/**
 * ============================================================
 *  Terreno procedural
 * ============================================================
 *
 * Gera um heightfield com Simplex Noise + FBM, monta a malha com cores por
 * altura/inclinação e expõe consultas de altura/normal usadas pela física do
 * personagem (colisão com o chão) e pela câmera.
 *
 * A MESMA grade de alturas alimenta a malha e as consultas → o personagem
 * nunca flutua nem atravessa o terreno.
 */

import * as THREE from 'three';
import { SimplexNoise2D } from './noise.js';

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Vetor temporário reutilizado por slopeAt() para evitar alocações. */
const _tmpNormal = new THREE.Vector3();

// Paleta do mundo
const PALETTE = {
  grassDark: new THREE.Color('#3f6b31'),
  grassLight: new THREE.Color('#6f9c46'),
  dirt: new THREE.Color('#7d6244'),
  rock: new THREE.Color('#726f68'),
  rockLight: new THREE.Color('#9a968d'),
  snow: new THREE.Color('#e3eaf3'),
};

export class Terrain {
  /**
   * @param {object} options
   * @param {number} options.size lado do terreno em unidades (metros)
   * @param {number} options.segments subdivisões por eixo
   * @param {number} options.seed semente do ruído
   * @param {number} options.spawnFlattenRadius raio aplainado no centro (spawn)
   */
  constructor({ size = 280, segments = 220, seed = 1337, spawnFlattenRadius = 16 } = {}) {
    this.size = size;
    this.segments = segments;
    this.seed = seed;
    this.half = size / 2;
    this.cell = size / segments;
    this.stride = segments + 1;
    this.spawnFlattenRadius = spawnFlattenRadius;

    this.noise = new SimplexNoise2D(seed);
    this.heights = new Float32Array(this.stride * this.stride);

    this._buildHeightField();
    this.mesh = this._buildMesh();
  }

  // ---------------------------------------------------------------- ruído

  /**
   * Função de altura "crua" (antes de gravar na grade).
   * Combina colinas largas, detalhes finos e cristas suaves.
   */
  _sampleHeight(x, z) {
    const noise = this.noise;

    // 1. colinas amplas (relevo principal)
    let h = noise.fbm2D(x * 0.0055, z * 0.0055, 4) * 21;

    // 2. colinas médias (quebra a monotonia das ondas largas)
    h += noise.fbm2D(x * 0.014, z * 0.014, 3) * 6;

    // 3. cristas: 1 - |noise| gera linhas de morro suaves
    const ridge = 1 - Math.abs(noise.noise2D(x * 0.0062 + 31.7, z * 0.0062 - 12.3));
    h += ridge * ridge * 9;

    // 4. detalhes de superfície (pedras/ondulações)
    h += noise.fbm2D(x * 0.05, z * 0.05, 2) * 1.1;

    // 5. vales baixos: "domos" invertidos de baixa frequência
    const valley = noise.fbm2D(x * 0.0032 - 60, z * 0.0032 + 22, 2);
    h -= smoothstep(0.15, 0.75, valley) * 5;

    // 5. área de spawn quase plana (para o jogador começar confortável)
    const dist = Math.hypot(x, z);
    const flatten = 0.15 + 0.85 * smoothstep(2, this.spawnFlattenRadius, dist);
    h *= flatten;

    return h;
  }

  /** Preenche a grade de alturas usada pela malha e pela colisão. */
  _buildHeightField() {
    const { stride, cell, half } = this;
    for (let j = 0; j < stride; j++) {
      const z = -half + j * cell;
      for (let i = 0; i < stride; i++) {
        const x = -half + i * cell;
        this.heights[j * stride + i] = this._sampleHeight(x, z);
      }
    }
  }

  // ------------------------------------------------------------- consultas

  /** Altura do terreno (m) em coordenadas de mundo. Interpolação bilinear. */
  heightAt(x, z) {
    const { half, cell, stride, heights } = this;

    const gx = clamp((x + half) / cell, 0, stride - 1.0001);
    const gz = clamp((z + half) / cell, 0, stride - 1.0001);

    const i0 = Math.floor(gx);
    const j0 = Math.floor(gz);
    const fx = gx - i0;
    const fz = gz - j0;

    const h00 = heights[j0 * stride + i0];
    const h10 = heights[j0 * stride + i0 + 1];
    const h01 = heights[(j0 + 1) * stride + i0];
    const h11 = heights[(j0 + 1) * stride + i0 + 1];

    const top = h00 + (h10 - h00) * fx;
    const bottom = h01 + (h11 - h01) * fx;
    return top + (bottom - top) * fz;
  }

  /** Normal do terreno em (x, z), por diferenças finitas da grade. */
  normalAt(x, z, target = new THREE.Vector3()) {
    const e = this.cell;
    const hl = this.heightAt(x - e, z);
    const hr = this.heightAt(x + e, z);
    const hd = this.heightAt(x, z - e);
    const hu = this.heightAt(x, z + e);
    return target.set(hl - hr, 2 * e, hd - hu).normalize();
  }

  /** Inclinação 0 (plano) … 1 (parede vertical). */
  slopeAt(x, z) {
    const n = this.normalAt(x, z, _tmpNormal);
    return 1 - n.y;
  }

  isInside(x, z) {
    return Math.abs(x) < this.half - 1 && Math.abs(z) < this.half - 1;
  }

  // ------------------------------------------------------------------ malha

  _buildMesh() {
    const { stride, cell, half, heights, segments } = this;

    const vertexCount = stride * stride;
    const positions = new Float32Array(vertexCount * 3);
    const colors = new Float32Array(vertexCount * 3);
    const indices = new Uint32Array(segments * segments * 6);

    const color = new THREE.Color();
    const tmpNormal = new THREE.Vector3();

    // --- vértices
    for (let j = 0; j < stride; j++) {
      const z = -half + j * cell;
      for (let i = 0; i < stride; i++) {
        const x = -half + i * cell;
        const k = j * stride + i;
        const h = heights[k];

        positions[k * 3 + 0] = x;
        positions[k * 3 + 1] = h;
        positions[k * 3 + 2] = z;

        // inclinação aproximada local (para colorir encostas)
        const hl = heights[j * stride + Math.max(0, i - 1)];
        const hr = heights[j * stride + Math.min(stride - 1, i + 1)];
        const hd = heights[Math.max(0, j - 1) * stride + i];
        const hu = heights[Math.min(stride - 1, j + 1) * stride + i];
        tmpNormal.set(hl - hr, 2 * cell, hd - hu).normalize();
        const slope = 1 - tmpNormal.y;

        this._colorAt(h, slope, x, z, color);

        colors[k * 3 + 0] = color.r;
        colors[k * 3 + 1] = color.g;
        colors[k * 3 + 2] = color.b;
      }
    }

    // --- índices (winding anti-horário visto de cima → normais para +Y)
    let ptr = 0;
    for (let j = 0; j < segments; j++) {
      for (let i = 0; i < segments; i++) {
        const a = j * stride + i;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices[ptr++] = a;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = d;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
      dithering: true,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'terrain';
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  /** Cor por altura + inclinação + variação orgânica. */
  _colorAt(height, slope, x, z, target) {
    const { grassDark, grassLight, dirt, rock, rockLight, snow } = PALETTE;

    // grama varia com a altitude
    const grassT = smoothstep(-14, 14, height);
    target.copy(grassDark).lerp(grassLight, grassT);

    // vales baixos ganham terra
    const valleyT = 1 - smoothstep(-16, -5, height);
    target.lerp(dirt, valleyT * 0.6);

    // encostas viram rocha
    const rockT = smoothstep(0.2, 0.52, slope);
    target.lerp(rock, rockT * 0.92);

    // picos altos ficam claros / com neve
    const highT = smoothstep(14, 22, height);
    target.lerp(rockLight, highT * 0.65);
    const snowT = smoothstep(21, 27, height) * (1 - smoothstep(0.45, 0.72, slope));
    target.lerp(snow, snowT);

    // variação fina para não ficar "plástico"
    const tint = this.noise.noise2D(x * 0.09, z * 0.09) * 0.05;
    target.offsetHSL(0, 0, tint);
    return target;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
