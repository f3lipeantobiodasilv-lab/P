import * as THREE from 'three';
import { createNoise2D, fbm2D } from './noise.js';
import { clamp, lerp, smoothstep } from './utils.js';

/**
 * Cria a função de altura analítica do mundo: h(x, z) em metros.
 * fBm de ruído simplex (relevo principal) + colinas largas + micro-relevo,
 * com um planalto plano no centro onde o personagem nasce.
 */
export function createHeightField(world) {
  const base = createNoise2D(world.seed);
  const broad = createNoise2D((world.seed ^ 0x5bd1e995) >>> 0);
  const detail = createNoise2D((world.seed ^ 0x9e3779b9) >>> 0);
  const { scale, octaves, gain, lacunarity, amplitude, broadScale, broadAmplitude, detailScale, detailAmplitude } =
    world.noise;
  const { height: plateauHeight, radius: plateauRadius, blend: plateauBlend } = world.plateau;

  return function heightAt(x, z) {
    const rolling = fbm2D(base, x * scale, z * scale, { octaves, gain, lacunarity }) * amplitude;
    const hills = broad(x * broadScale + 31.7, z * broadScale - 17.3) * broadAmplitude;
    let h = plateauHeight + rolling + hills;

    // Mistura suave entre o planalto (centro) e o relevo livre.
    const t = smoothstep(plateauRadius, plateauRadius + plateauBlend, Math.hypot(x, z));
    h = lerp(plateauHeight, h, t);
    h += detail(x * detailScale, z * detailScale) * detailAmplitude * t;
    return h;
  };
}

/**
 * Cor por vértice em função da altura, da inclinação (normal.y) e de um ruído de variação.
 * Areia perto da água → grama → rocha em encostas → neve no alto.
 */
export function createTerrainColoring(world, palette, seed) {
  const noise = createNoise2D((seed ^ 0x51ed27) >>> 0);
  const cSand = new THREE.Color(palette.sand);
  const cGrass = new THREE.Color(palette.grass);
  const cDry = new THREE.Color(palette.grassDry);
  const cRock = new THREE.Color(palette.rock);
  const cSnow = new THREE.Color(palette.snow);

  return function colorAt(height, normalY, x, z, out) {
    const n = noise(x * 0.045, z * 0.045) * 0.5 + 0.5; // 0..1

    // grama com manchas mais secas
    out.copy(cGrass).lerp(cDry, smoothstep(0.4, 0.85, n) * 0.7);

    // praia / leito do lago
    const beach = 1 - smoothstep(world.waterLevel + 0.3, world.waterLevel + 1.8, height);
    out.lerp(cSand, beach);

    // rocha em encostas íngremes (normal.y pequeno)
    const rock = smoothstep(0.82, 0.6, normalY);
    out.lerp(cRock, rock * (0.8 + 0.2 * n));

    // neve no alto, com a linha irregular
    const jitter = n * 2.2;
    const snow = smoothstep(world.snowLine - 2.5 + jitter, world.snowLine + 0.5 + jitter, height);
    out.lerp(cSnow, snow * (1 - rock * 0.5));

    // leve escurecimento nos vales para dar leitura de profundidade
    const shade = 0.86 + 0.14 * smoothstep(world.waterLevel - 2, world.waterLevel + 8, height);
    out.multiplyScalar(shade);
    return out;
  };
}

/**
 * Terreno procedural.
 *
 * A malha é construída manualmente (posições + índices) a partir de um heightmap
 * amostrado da função analítica. `getHeight(x, z)` interpola **nos mesmos
 * triângulos que são renderizados** (coordenadas baricêntricas), então a altura
 * usada para posicionar o personagem coincide exatamente com a superfície visível.
 */
export class ProceduralTerrain {
  /**
   * @param {{size:number, segments:number, heightAt:(x:number,z:number)=>number, colorAt?:Function}} opts
   */
  constructor({ size, segments, heightAt, colorAt }) {
    this.size = size;
    this.segments = segments;
    this.heightAt = heightAt;
    this.half = size / 2;
    this.cell = size / segments;
    this.n1 = segments + 1;

    // Amostragem do heightmap nos vértices da grade.
    this.heights = new Float32Array(this.n1 * this.n1);
    for (let j = 0; j < this.n1; j++) {
      for (let i = 0; i < this.n1; i++) {
        this.heights[j * this.n1 + i] = heightAt(this._x(i), this._z(j));
      }
    }

    this.geometry = this._buildGeometry(colorAt);
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'terrain';
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = true;
  }

  _x(i) {
    return -this.half + i * this.cell;
  }
  _z(j) {
    return -this.half + j * this.cell;
  }

  _buildGeometry(colorAt) {
    const n1 = this.n1;
    const N = this.segments;

    const positions = new Float32Array(n1 * n1 * 3);
    for (let j = 0; j < n1; j++) {
      for (let i = 0; i < n1; i++) {
        const k = j * n1 + i;
        positions[k * 3] = this._x(i);
        positions[k * 3 + 1] = this.heights[k];
        positions[k * 3 + 2] = this._z(j);
      }
    }

    // Duas faces por célula, winding CCW visto de cima (normal +Y):
    //   P00=(i,j)  P01=(i,j+1)  P10=(i+1,j)  P11=(i+1,j+1)
    //   triângulos: (P00, P01, P11) e (P00, P11, P10)  — diagonal P00→P11
    const indices = new Uint32Array(N * N * 6);
    let p = 0;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const p00 = j * n1 + i;
        const p01 = (j + 1) * n1 + i;
        const p10 = j * n1 + i + 1;
        const p11 = (j + 1) * n1 + i + 1;
        indices[p++] = p00;
        indices[p++] = p01;
        indices[p++] = p11;
        indices[p++] = p00;
        indices[p++] = p11;
        indices[p++] = p10;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeVertexNormals();

    if (colorAt) {
      const normals = geometry.getAttribute('normal');
      const colors = new Float32Array(n1 * n1 * 3);
      const tmp = new THREE.Color();
      for (let k = 0; k < n1 * n1; k++) {
        colorAt(positions[k * 3 + 1], normals.getY(k), positions[k * 3], positions[k * 3 + 2], tmp);
        colors[k * 3] = tmp.r;
        colors[k * 3 + 1] = tmp.g;
        colors[k * 3 + 2] = tmp.b;
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }

    geometry.computeBoundingSphere();
    return geometry;
  }

  /**
   * Altura exata da superfície renderizada em (x, z).
   * Fora dos limites do terreno, usa a célula da borda mais próxima.
   */
  getHeight(x, z) {
    const N = this.segments;
    const n1 = this.n1;
    const fx = clamp((x + this.half) / this.cell, 0, N - 1e-6);
    const fz = clamp((z + this.half) / this.cell, 0, N - 1e-6);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;

    const h00 = this.heights[j * n1 + i];
    const h01 = this.heights[(j + 1) * n1 + i];
    const h10 = this.heights[j * n1 + i + 1];
    const h11 = this.heights[(j + 1) * n1 + i + 1];

    // A diagonal da célula é P00→P11 (u = v): pontos com u ≤ v pertencem ao
    // triângulo (P00, P01, P11); pontos com u > v, ao triângulo (P00, P11, P10).
    if (u <= v) {
      // triângulo (P00, P01, P11): h = h00 + u·(h11 − h01) + v·(h01 − h00)
      return h00 + u * (h11 - h01) + v * (h01 - h00);
    }
    // triângulo (P00, P11, P10): h = h00 + u·(h10 − h00) + v·(h11 − h10)
    return h00 + u * (h10 - h00) + v * (h11 - h10);
  }

  /** Normal da superfície em (x, z) (diferenças finitas sobre `getHeight`). */
  getNormal(x, z, out = new THREE.Vector3()) {
    const e = this.cell * 0.5;
    const hx = this.getHeight(x + e, z) - this.getHeight(x - e, z);
    const hz = this.getHeight(x, z + e) - this.getHeight(x, z - e);
    return out.set(-hx, 2 * e, -hz).normalize();
  }

  /** Componente Y da normal (1 = plano, 0 = vertical). */
  getNormalY(x, z) {
    return this.getNormal(x, z, _tmpNormal).y;
  }

  /** Mantém um ponto dentro do terreno com uma margem. */
  clampToBounds(x, z, margin = 4, out = { x, z }) {
    const limit = this.half - margin;
    out.x = clamp(x, -limit, limit);
    out.z = clamp(z, -limit, limit);
    return out;
  }
}

const _tmpNormal = new THREE.Vector3();
