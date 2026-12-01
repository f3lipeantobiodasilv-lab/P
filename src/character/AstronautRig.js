/**
 * ============================================================
 *  Carregamento e "introspecção" do rig do astronauta
 * ============================================================
 *
 * O GLB do projeto (public/models/astronaut.glb) é um astronauta riggado
 * (90 ossos, 3 malhas skinned) com 4 clipes embutidos: idle, moon_walk,
 * floating e wave. O sistema também funciona num arquivo SEM clipes — nesse
 * caso o AnimationController gera os clipes procedimentalmente.
 *
 * Esta classe:
 *  1. carrega o modelo (com decoder Draco, pois o arquivo usa
 *     KHR_draco_mesh_compression);
 *  2. descobre e classifica os ossos por nome (quadril, coluna, braços,
 *     pernas, cabeça…);
 *  3. guarda a "pose de repouso" de cada osso (quaternion local e o
 *     quaternion do osso-pai), usada pelo gerador de poses;
 *  4. mede a geometria deformada (não o esqueleto) para escalar o personagem
 *     e apoiar os pés exatamente no chão.
 *
 * Tudo é automático e tolerante a falhas: se um osso não existir, o
 * sistema de animação simplesmente ignora aquele movimento.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

/** Nomes que nunca são ossos "de animação" (dedos, cabos, acessórios). */
const IGNORE = /segment|_spo|wire|thumb|index|middle|ring_|pinky|necklace|handle|accessories|bagpack/i;

/**
 * Cria um loader de GLTF já com o decoder Draco configurado.
 * @param {string} dracoPath pasta com draco_wasm_wrapper.js / draco_decoder.wasm
 * @param {'wasm'|'js'} [decoderType] força o decoder JavaScript (fallback)
 */
export function createGLTFLoader(dracoPath = '/draco/', decoderType = null) {
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath(dracoPath);
  if (decoderType) dracoLoader.setDecoderConfig({ type: decoderType });
  const loader = new GLTFLoader();
  loader.setDRACOLoader(dracoLoader);
  return loader;
}

/**
 * Mede a bounding box REAL do personagem (a malha deformada), e não a do
 * esqueleto: este GLB tem a malha skinned num espaço de bind diferente do
 * dos ossos, então medir a geometria é a única forma confiável de saber
 * onde ficam os pés e qual é a altura — é isso que evita o personagem
 * flutuando ou afundado no terreno.
 *
 * A fórmula replica exatamente o shader do Three.js (bindMode "attached"):
 *   posição = Σ peso · (matrixWorld_osso · inverseBindMatrix) · vértice
 *
 * @param {THREE.Object3D} model
 * @returns {THREE.Box3|null}
 */
export function measureSkinnedBounds(model) {
  model.updateMatrixWorld(true);

  const box = new THREE.Box3();
  const vertex = new THREE.Vector3();
  const skinned = new THREE.Vector3();
  const temp = new THREE.Vector3();
  const boneMatrix = new THREE.Matrix4();
  let samples = 0;

  model.traverse((object) => {
    if (!object.isSkinnedMesh) return;

    const geometry = object.geometry;
    const position = geometry.attributes.position;
    const skinIndex = geometry.attributes.skinIndex;
    const skinWeight = geometry.attributes.skinWeight;
    if (!position || !skinIndex || !skinWeight) return;

    const skeleton = object.skeleton;
    const step = Math.max(1, Math.floor(position.count / 4000));

    // getX/getY/... já desnormalizam atributos quantizados
    // (KHR_mesh_quantization: POSITION SHORT normalizado, WEIGHTS_0 UBYTE).
    const weightComponents = [skinWeight.getX, skinWeight.getY, skinWeight.getZ, skinWeight.getW];
    const indexComponents = [skinIndex.getX, skinIndex.getY, skinIndex.getZ, skinIndex.getW];

    for (let i = 0; i < position.count; i += step) {
      vertex.fromBufferAttribute(position, i);

      skinned.set(0, 0, 0);
      let totalWeight = 0;

      for (let k = 0; k < 4; k++) {
        const weight = weightComponents[k].call(skinWeight, i);
        if (weight <= 0) continue;

        const boneIndex = indexComponents[k].call(skinIndex, i);
        const bone = skeleton.bones[boneIndex];
        if (!bone || !skeleton.boneInverses[boneIndex]) continue;

        boneMatrix.multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[boneIndex]);
        skinned.addScaledVector(temp.copy(vertex).applyMatrix4(boneMatrix), weight);
        totalWeight += weight;
      }

      if (totalWeight > 0) {
        box.expandByPoint(skinned);
        samples++;
      }
    }
  });

  return samples > 0 && Number.isFinite(box.min.x) ? box : null;
}

/**
 * Carrega o astronauta e devolve o modelo pronto para uso (escalado e com os
 * pés apoiados na origem do grupo).
 *
 * @param {string} url caminho do .glb
 * @param {object} options
 * @param {string} options.dracoPath pasta com os decoders do Draco
 * @param {number|null} options.targetHeight se definido, reescala o modelo
 * @param {(loaded:number, total:number)=>void} options.onProgress
 * @returns {Promise<{model: THREE.Object3D, animations: THREE.AnimationClip[],
 *   rig: Rig, scale: number, height: number, feetOffsetY: number, meshHeight: number}>}
 */
export async function loadAstronaut(url, { dracoPath = '/draco/', targetHeight = null, onProgress } = {}) {
  const onLoadProgress = (event) => {
    if (onProgress) onProgress(event.loaded, event.total || 0);
  };

  // 1ª tentativa: decoder WASM (rápido). Se algo falhar, cai para o JS.
  let gltf;
  try {
    gltf = await createGLTFLoader(dracoPath).loadAsync(url, onLoadProgress);
  } catch (error) {
    console.warn('[astronauta] falha ao usar o decoder WASM do Draco, tentando JS…', error);
    gltf = await createGLTFLoader(dracoPath, 'js').loadAsync(url, onLoadProgress);
  }

  const model = gltf.scene;
  model.name = 'astronaut';

  prepareMaterials(model);

  // A pose de repouso precisa ser lida ANTES de qualquer transformação.
  model.updateMatrixWorld(true);
  const rig = new Rig(model);

  // Mede a geometria deformada (não o esqueleto) para achar pés e altura.
  // Com clipes no arquivo, medir a pose de bind seria errado: a animação
  // assenta o personagem em outro nível. Então medimos a pose do clipe de
  // referência (idle) — é ela que o jogador vê.
  const referenceClip = pickReferenceClip(gltf.animations);
  const bounds = measurePosedBounds(model, referenceClip) || measureSkinnedBounds(model);
  const meshHeight = bounds ? bounds.max.y - bounds.min.y : rig.height;

  let scale = 1;
  if (targetHeight && meshHeight > 0.01) {
    scale = targetHeight / meshHeight;
    model.scale.setScalar(scale);
  }

  // "planta" os pés na origem do grupo: qualquer que seja o espaço de bind
  // do arquivo, o personagem fica apoiado em y = 0.
  const feetOffsetY = bounds ? -bounds.min.y * scale : rig.feetOffsetY * scale;
  model.position.y = feetOffsetY;

  return {
    model,
    animations: gltf.animations, // vazio neste modelo; o sistema trata o caso
    rig,
    scale,
    bounds,
    height: meshHeight * scale,
    feetOffsetY,
    meshHeight,
  };
}

/**
 * Escolhe o clipe que representa a pose "neutra" do personagem: o idle, se
 * existir; senão o mais longo (normalmente também é o idle).
 * @param {THREE.AnimationClip[]} clips
 * @returns {THREE.AnimationClip|null}
 */
function pickReferenceClip(clips) {
  const list = clips || [];
  if (!list.length) return null;
  return (
    list.find((clip) => /idle|stand|breath/i.test(clip.name)) ||
    list.reduce((longest, clip) => (clip.duration > longest.duration ? clip : longest))
  );
}

/**
 * Aplica um clipe no tempo 0 e mede a malha deformada resultante.
 * @param {THREE.Object3D} model
 * @param {THREE.AnimationClip|null} clip
 * @returns {THREE.Box3|null}
 */
function measurePosedBounds(model, clip) {
  if (!clip) return null;

  const mixer = new THREE.AnimationMixer(model);
  const action = mixer.clipAction(clip);
  action.play();
  mixer.setTime(0);
  model.updateMatrixWorld(true);

  const box = measureSkinnedBounds(model);

  // o mixer é descartável: a pose fica no esqueleto até o AnimationController
  // do jogo assumir, no primeiro frame
  mixer.stopAllAction();
  mixer.uncacheRoot(model);

  return box;
}

/**
 * Sombras, frustum culling e ajuste de materiais.
 *
 * O GLB original é specular/glossiness; ele é convertido para
 * metallic/roughness no build (scripts/import-model.workflow.yml descreve o
 * pipeline), então aqui só é preciso aparar o que o glTF não expressa:
 *
 *  - o traje tem albedo + normal + AO de verdade → só reforça o ambiente;
 *  - a placa escura da viseira não tem textura → vira vidro escuro
 *    reflexivo, que é o que dá o brilho característico do capacete.
 */
function prepareMaterials(model) {
  model.traverse((object) => {
    if (!object.isMesh) return;

    object.castShadow = true;
    object.receiveShadow = true;

    // Malhas skinned mudam de posição na GPU: o culling por bounding box
    // do bind pose pode "sumir" com o personagem perto da câmera.
    if (object.isSkinnedMesh) {
      object.frustumCulled = false;
    }

    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;

      if (material.isMeshStandardMaterial) {
        if (material.map) {
          // traje: tecido/compósito. metalness/roughness vêm da textura
          // metallicRoughness (metalness já é 0), então não são sobrescritos.
          material.envMapIntensity = 0.9;
          material.aoMapIntensity = 1;
        } else {
          // viseira: superfície lisa e espelhada
          material.metalness = 0.85;
          material.roughness = 0.12;
          material.color.set('#11151c');
          material.envMapIntensity = 1.5;
        }
      }

      if (material.map) material.map.anisotropy = 4;
      if (material.normalMap) material.normalMap.anisotropy = 4;

      // O glTF marca tudo como doubleSided. Num personagem fechado isso é
      // caro e — o que importa aqui — na câmera em 1ª pessoa apareceria a
      // parte INTERNA do capacete tapando a tela. FrontSide resolve os dois.
      material.side = THREE.FrontSide;
      material.shadowSide = THREE.FrontSide;
      material.needsUpdate = true;
    }
  });
}

/**
 * Dados do esqueleto + pose de repouso.
 */
export class Rig {
  constructor(model) {
    this.model = model;
    this.bones = [];
    this.rest = new Map(); // bone -> { quat, pos, parentQuat, parentScale }

    model.traverse((object) => {
      if (object.isBone) this.bones.push(object);
    });

    if (this.bones.length === 0) {
      throw new Error('Nenhum osso encontrado no modelo — o rig não pode ser animado.');
    }

    this.joints = classifyJoints(this.bones);
    this.measure();

    // Guarda a pose de repouso de cada osso
    const parentQuat = new THREE.Quaternion();
    const parentScale = new THREE.Vector3();

    for (const bone of this.bones) {
      if (bone.parent) {
        bone.parent.getWorldQuaternion(parentQuat);
        bone.parent.getWorldScale(parentScale);
      } else {
        parentQuat.identity();
        parentScale.set(1, 1, 1);
      }

      this.rest.set(bone, {
        quat: bone.quaternion.clone(),
        pos: bone.position.clone(),
        parentQuat: parentQuat.clone(),
        parentScale: parentScale.clone(),
      });
    }
  }

  /** Mede altura e deslocamento dos pés a partir dos ossos. */
  measure() {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();

    for (const bone of this.bones) {
      bone.getWorldPosition(v);
      box.expandByPoint(v);
    }

    const meshBox = new THREE.Box3().setFromObject(this.model);
    this.meshBox = meshBox;

    this.height = box.max.y - box.min.y;
    this.width = box.max.x - box.min.x;

    // A ponta dos pés é o ponto mais baixo do esqueleto: usamos isso para
    // "plantar" o personagem no chão.
    this.feetOffsetY = -box.min.y;
    this.boneBox = box;

    // Se a malha tiver uma bbox confiável, ela serve de referência extra.
    if (Number.isFinite(meshBox.min.y) && meshBox.min.y > -1 && meshBox.min.y < box.min.y + 0.5) {
      this.feetOffsetY = -Math.min(box.min.y, Math.max(meshBox.min.y, -0.2));
    }
  }

  /** Volta todos os ossos para a pose de repouso (T-pose do arquivo). */
  resetPose() {
    for (const [bone, data] of this.rest) {
      bone.quaternion.copy(data.quat);
      bone.position.copy(data.pos);
    }
  }

  /** Lista legível dos ossos encontrados (para HUD/log). */
  describe() {
    const j = this.joints;
    const names = [];
    if (j.hips) names.push(`quadril:${j.hips.name}`);
    if (j.spines.length) names.push(`coluna:${j.spines.length}`);
    if (j.neck) names.push('pescoço');
    if (j.head) names.push('cabeça');
    if (j.upperArms.L && j.upperArms.R) names.push('braços');
    if (j.forearms.L && j.forearms.R) names.push('antebraços');
    if (j.thighs.L && j.thighs.R) names.push('coxas');
    if (j.shins.L && j.shins.R) names.push('canelas');
    if (j.feet.L && j.feet.R) names.push('pés');
    return names.join(', ');
  }

  dispose() {
    this.model.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((m) => m && m.dispose());
      }
    });
  }
}

/**
 * Classifica ossos por nome. Tolerante: qualquer osso que não casar com
 * nenhum padrão é simplesmente ignorado.
 */
function classifyJoints(bones) {
  const candidates = bones.filter((bone) => !IGNORE.test(bone.name));

  const byPattern = (regex) => candidates.filter((bone) => regex.test(bone.name));
  const sideOf = (name) => {
    if (/(^|_)L(_|_|\d|$)/i.test(name) || /left/i.test(name)) return 'L';
    if (/(^|_)R(_|_|\d|$)/i.test(name) || /right/i.test(name)) return 'R';
    return null;
  };

  const splitBySide = (list) => {
    const out = { L: null, R: null };
    for (const bone of list) {
      const side = sideOf(bone.name);
      if (side && !out[side]) out[side] = bone;
    }
    return out;
  };

  const worldY = (bone) => bone.getWorldPosition(new THREE.Vector3()).y;

  const spines = byPattern(/spine/i).sort((a, b) => worldY(a) - worldY(b));
  const hips = candidates.find((bone) => /hip|pelvis/i.test(bone.name)) || null;

  return {
    hips,
    spines,
    neck: candidates.find((bone) => /neck/i.test(bone.name)) || null,
    head: candidates.find((bone) => /^head/i.test(bone.name)) || null,
    clavicles: splitBySide(byPattern(/clev|clav|shoulder/i)),
    upperArms: splitBySide(byPattern(/^[LR]_arm/i)),
    forearms: splitBySide(byPattern(/elbow|forearm/i)),
    hands: splitBySide(byPattern(/wrist|hand/i)),
    thighs: splitBySide(byPattern(/thigh|upperleg/i)),
    shins: splitBySide(byPattern(/knee|shin|calf|lowerleg/i)),
    feet: splitBySide(byPattern(/ankle|foot/i)),
    toes: splitBySide(byPattern(/toe(?!_end)/i)),
  };
}
