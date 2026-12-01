/**
 * ============================================================
 *  Sistema de poses + gerador de AnimationClips
 * ============================================================
 *
 * O modelo não traz clipes prontos, então as animações são GERADAS em
 * runtime a partir de funções de pose. Para que isso funcione em qualquer
 * rig (sem depender dos eixos locais de cada osso), todas as rotações são
 * descritas em eixos do PERSONAGEM (+X = esquerda, +Y = cima, +Z = frente)
 * e convertidas para o espaço local de cada osso usando a pose de repouso:
 *
 *     L_novo = conj(P_repouso) · R · P_repouso · L_repouso
 *
 * onde P_repouso é o quaternion mundial do osso-pai e L_repouso o quaternion
 * local do osso, ambos na pose de repouso.
 *
 * Convenção de composição: as chamadas de `rot` são combinadas de DENTRO
 * para FORA (a última chamada é a mais externa), o que deixa o código
 * legível: "primeiro abaixa o braço, depois balança o braço".
 */

import * as THREE from 'three';

// Eixos no espaço do personagem (o modelo olha para +Z, com +X à esquerda)
export const AXIS = {
  RIGHT: new THREE.Vector3(-1, 0, 0), // rotação em torno da lateral
  UP: new THREE.Vector3(0, 1, 0), // guinada (yaw)
  FORWARD: new THREE.Vector3(0, 0, 1), // rolagem (roll)
  PITCH: new THREE.Vector3(1, 0, 0), // usado por coluna/pescoço
  ELBOW_L: new THREE.Vector3(0, -1, 0),
  ELBOW_R: new THREE.Vector3(0, 1, 0),
};

const _q = new THREE.Quaternion();

/**
 * Acumulador de pose: cada osso recebe rotações (e, opcionalmente, um
 * deslocamento em metros no espaço do personagem).
 */
export class Pose {
  constructor() {
    this.entries = new Map();
  }

  clear() {
    this.entries.clear();
    return this;
  }

  _entry(bone) {
    let entry = this.entries.get(bone);
    if (!entry) {
      entry = { rot: new THREE.Quaternion(), pos: null };
      this.entries.set(bone, entry);
    }
    return entry;
  }

  /**
   * Rotação (em eixos do personagem) aplicada ao osso.
   * @param {THREE.Bone|null} bone
   * @param {THREE.Vector3} axis eixo unitário no espaço do personagem
   * @param {number} angle radianos
   */
  rot(bone, axis, angle) {
    if (!bone || !angle) return this;
    const entry = this._entry(bone);
    _q.setFromAxisAngle(axis, angle);
    entry.rot.premultiply(_q); // fora (última chamada) = mais externa
    return this;
  }

  /** Ossos pendurados (braços/pernas): + = para frente. */
  swing(bone, angle) {
    return this.rot(bone, AXIS.RIGHT, angle);
  }

  /** Ossos verticais (coluna/pescoço/cabeça): + = inclinar para frente. */
  lean(bone, angle) {
    return this.rot(bone, AXIS.PITCH, angle);
  }

  /** + = virar para a esquerda. */
  twist(bone, angle) {
    return this.rot(bone, AXIS.UP, angle);
  }

  /** + = inclinar para a direita. */
  bend(bone, angle) {
    return this.rot(bone, AXIS.FORWARD, angle);
  }

  /** Joelho: + = dobrar (calcanhar para trás). */
  knee(bone, angle) {
    return this.rot(bone, AXIS.PITCH, angle);
  }

  /** Cotovelo: + = dobrar (mão para frente). */
  elbow(bone, side, angle) {
    return this.rot(bone, side === 'L' ? AXIS.ELBOW_L : AXIS.ELBOW_R, angle);
  }

  /** Tornozelo: + = ponta do pé para cima. */
  ankle(bone, angle) {
    return this.rot(bone, AXIS.RIGHT, angle);
  }

  /** Deslocamento do osso (metros, espaço do personagem). */
  move(bone, dx, dy, dz) {
    if (!bone) return this;
    const entry = this._entry(bone);
    if (!entry.pos) entry.pos = new THREE.Vector3();
    entry.pos.x += dx;
    entry.pos.y += dy;
    entry.pos.z += dz;
    return this;
  }
}

// `armDown` precisa do osso, então é implementado como função utilitária.
/**
 * Abaixa um braço da T-pose para a posição de descanso.
 * @param {Pose} pose
 * @param {THREE.Bone|null} arm osso do braço (upper arm)
 * @param {'L'|'R'} side
 * @param {number} amount radianos (0 = T-pose, ~1.25 = braço caído)
 */
export function armDown(pose, arm, side, amount) {
  return pose.rot(arm, AXIS.FORWARD, side === 'L' ? -amount : amount);
}

/**
 * Gera um AnimationClip amostrando uma função de pose.
 *
 * @param {object} options
 * @param {string} options.name nome do clipe (Idle, Walk…)
 * @param {number} options.duration duração em segundos
 * @param {boolean} [options.loop] se o clipe é cíclico
 * @param {import('./AstronautRig.js').Rig} options.rig
 * @param {(pose: Pose, u: number) => void} options.sample função que descreve a pose
 *   (u vai de 0 a 1; para clipes cíclicos deve ser periódica em u)
 * @param {number} [options.sampleRate] quadros-chave por segundo
 */
export function buildProceduralClip({ name, duration, loop = true, rig, sample, sampleRate = 30 }) {
  const frames = Math.max(2, Math.round(duration * sampleRate));
  const times = new Array(frames + 1);
  for (let f = 0; f <= frames; f++) times[f] = (f / frames) * duration;

  const tracks = new Map(); // bone -> { q: Float32Array, p: Float32Array|null }
  const pose = new Pose();
  const localQuat = new THREE.Quaternion();
  const conjugated = new THREE.Quaternion();
  const frameCount = frames + 1;

  for (let f = 0; f < frameCount; f++) {
    const u = f / frames;
    pose.clear();
    sample(pose, u);

    // O quadril sempre recebe um track de posição: assim todos os clipes
    // animam a mesma propriedade e o crossfade fica consistente.
    if (rig.joints.hips && (!pose.entries.has(rig.joints.hips) || !pose.entries.get(rig.joints.hips).pos)) {
      pose.move(rig.joints.hips, 0, 0, 0);
    }

    for (const [bone, entry] of pose.entries) {
      const rest = rig.rest.get(bone);
      if (!rest) continue;

      let track = tracks.get(bone);
      if (!track) {
        // arrays inicializados com a pose de repouso: quadros nos quais o
        // osso não for tocado permanecem neutros automaticamente.
        track = { q: filledQuatArray(frameCount, rest.quat), p: null };
        tracks.set(bone, track);
      }
      if (entry.pos && !track.p) {
        track.p = filledVecArray(frameCount, rest.pos);
      }

      // L_novo = conj(P) · R · P · L
      conjugated.copy(rest.parentQuat).invert().multiply(entry.rot).multiply(rest.parentQuat);
      localQuat.copy(conjugated).multiply(rest.quat).normalize();

      track.q[f * 4 + 0] = localQuat.x;
      track.q[f * 4 + 1] = localQuat.y;
      track.q[f * 4 + 2] = localQuat.z;
      track.q[f * 4 + 3] = localQuat.w;

      if (track.p) {
        const scale = rest.parentScale.x || 1;
        const delta = entry.pos || ZERO;
        track.p[f * 3 + 0] = rest.pos.x + delta.x / scale;
        track.p[f * 3 + 1] = rest.pos.y + delta.y / scale;
        track.p[f * 3 + 2] = rest.pos.z + delta.z / scale;
      }
    }
  }

  const animationTracks = [];
  for (const [bone, track] of tracks) {
    animationTracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, Array.from(track.q)));
    if (track.p) {
      animationTracks.push(new THREE.VectorKeyframeTrack(`${bone.name}.position`, times, Array.from(track.p)));
    }
  }

  const clip = new THREE.AnimationClip(name, duration, animationTracks);
  clip.userData = { source: 'procedural', loop };
  return clip;
}

const ZERO = new THREE.Vector3();

/** Array de quaternions preenchido com um valor constante. */
function filledQuatArray(frameCount, quat) {
  const array = new Float32Array(frameCount * 4);
  for (let i = 0; i < frameCount; i++) {
    array[i * 4 + 0] = quat.x;
    array[i * 4 + 1] = quat.y;
    array[i * 4 + 2] = quat.z;
    array[i * 4 + 3] = quat.w;
  }
  return array;
}

/** Array de vetores preenchido com um valor constante. */
function filledVecArray(frameCount, vec) {
  const array = new Float32Array(frameCount * 3);
  for (let i = 0; i < frameCount; i++) {
    array[i * 3 + 0] = vec.x;
    array[i * 3 + 1] = vec.y;
    array[i * 3 + 2] = vec.z;
  }
  return array;
}
