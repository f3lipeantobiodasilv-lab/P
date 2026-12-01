import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Animator } from './animator.js';

/**
 * Carrega o modelo do personagem a partir do manifesto gerado por
 * `scripts/prepare-model.mjs` (glTF / GLB / FBX), normaliza escala e origem e
 * devolve um `ModelRig` pronto para ser usado pelo `Player`.
 *
 * Normalização: o modelo é escalado para `targetHeight` de altura, centrado em
 * X/Z e com os **pés em y = 0** — assim, posicionar o rig em `terrain.getHeight()`
 * coloca o personagem exatamente sobre o relevo.
 */

/**
 * @typedef {{available: boolean, file?: string, format?: 'gltf'|'glb'|'fbx', animations?: string[]|null}} ModelManifest
 */

/**
 * @param {ModelManifest} manifest
 * @param {{targetHeight:number, yawOffset:number, dracoPath:string, onProgress?:(loaded:number, total:number)=>void}} options
 */
export async function loadCharacter(manifest, { targetHeight, yawOffset, dracoPath, onProgress }) {
  const url = new URL(manifest.file, document.baseURI).href;
  const format = (manifest.format ?? '').toLowerCase();

  let object;
  let clips;
  if (format === 'fbx') {
    const loader = new FBXLoader();
    object = await loader.loadAsync(url, onProgress);
    clips = object.animations ?? [];
  } else {
    const draco = new DRACOLoader();
    draco.setDecoderPath(dracoPath);
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(url, onProgress);
    object = gltf.scene ?? gltf.scenes[0];
    clips = gltf.animations ?? [];
  }

  // Clipes sem nome (comum em exportações glTF) recebem um nome sintético.
  clips = (clips ?? []).map((clip, i) => {
    if (!clip.name) clip.name = `animation_${i}`;
    return clip;
  });

  normalizeCharacter(object, { targetHeight, yawOffset });
  object.name = 'character';

  return { root: object, clips, format: format || 'gltf', file: manifest.file };
}

/** Escala para a altura alvo, aplica o offset de orientação e põe os pés em y = 0, centrado em X/Z. */
export function normalizeCharacter(object, { targetHeight, yawOffset = 0 }) {
  object.rotation.y += yawOffset;
  object.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const reference = size.y > 1e-6 ? size.y : Math.max(size.x, size.z, 1e-6);
  const scale = targetHeight / reference;
  object.scale.multiplyScalar(scale);

  object.updateMatrixWorld(true);
  box.setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  object.position.x -= center.x;
  object.position.z -= center.z;
  object.position.y -= box.min.y;
  object.updateMatrixWorld(true);

  // Sombras + materiais (espaço de cor correto para texturas baseadas em cor).
  object.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    // SkinnedMesh: o bounding da pose de bind pode culhar o personagem da tela.
    if (node.isSkinnedMesh) node.frustumCulled = false;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (material?.map) material.map.colorSpace = THREE.SRGBColorSpace;
    }
  });

  return { scale, box };
}

/**
 * Interface usada pelo `Player` para o modelo real: expõe o mesmo contrato do
 * `PlaceholderRig` (root / play / resolve / has / update).
 */
export class ModelRig {
  /**
   * @param {{root: THREE.Object3D, clips: THREE.AnimationClip[]}} model
   * @param {{fade?: number}} [options]
   */
  constructor(model, { fade = 0.22 } = {}) {
    this.root = model.root;
    this.isPlaceholder = false;
    this.animator = new Animator(model.root, model.clips, { fade });
  }

  get clipNames() {
    return this.animator.clipNames;
  }

  get mapping() {
    return this.animator.mapping;
  }

  has(state) {
    return this.animator.has(state);
  }

  /**
   * Resolve um estado desejado para um estado existente no modelo, com fallbacks
   * (run↔walk, jump↔fall). Devolve null para manter a animação atual.
   */
  resolve(state) {
    if (this.has(state)) return state;
    const fallbacks = { run: ['walk'], walk: ['run'], jump: ['fall'], fall: ['jump'] };
    for (const candidate of fallbacks[state] ?? []) if (this.has(candidate)) return candidate;
    return null;
  }

  play(state, { once = false, timeScale = 1 } = {}) {
    return this.animator.play(state, { once, timeScale });
  }

  setTimeScale(scale) {
    this.animator.setLocomotionTimeScale(scale);
  }

  playClipIndex(index) {
    return this.animator.playClipIndex(index);
  }

  update(dt) {
    this.animator.update(dt);
  }
}
