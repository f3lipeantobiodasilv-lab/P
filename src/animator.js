import * as THREE from 'three';

/**
 * Controlador de animações.
 *
 * Como os nomes dos clipes variam muito entre fontes (Mixamo, Sketchfab, Blender,
 * FBX, glTF…), os clipes são **classificados automaticamente** por palavras-chave
 * nos nomes (inglês e português, sem acentos) e mapeados para estados semânticos:
 * idle, walk, run, jump, fall, land. O `Animator` faz crossfade suave entre eles
 * e trata jump/land como clipes de uma só vez (clampWhenFinished).
 */

export const STATES = {
  idle: {
    label: 'Parado',
    keywords: ['idle', 'stand', 'breath', 'wait', 'rest', 'parado', 'parad', 'reposo'],
    avoid: ['jump', 'walk', 'run', 'attack', 'fall', 'land', 'corr', 'andar', 'pul'],
  },
  walk: {
    label: 'Andar',
    keywords: ['walk', 'march', 'andar', 'andand', 'caminh', 'caminar', 'caminand'],
    avoid: ['run', 'jog', 'sprint', 'back', 'reverse', 'jump', 'idle', 'corr', 'pul'],
    bonus: ['forward', 'fwd'],
  },
  run: {
    label: 'Correr',
    keywords: ['run', 'jog', 'sprint', 'corr'],
    avoid: ['walk', 'idle', 'jump', 'andar', 'andand', 'caminh', 'pul'],
    bonus: ['forward', 'fwd'],
  },
  jump: {
    label: 'Pular',
    keywords: ['jump', 'leap', 'hop', 'pular', 'puland', 'pulo', 'saltar', 'saltand', 'salto'],
    avoid: ['land', 'fall', 'idle'],
    bonus: ['up', 'start', 'launch', 'takeoff', 'air'],
  },
  fall: {
    label: 'Cair',
    keywords: ['fall', 'drop', 'cair', 'caind', 'queda'],
    avoid: ['land', 'idle'],
  },
  land: {
    label: 'Aterrissar',
    keywords: ['land', 'aterriss', 'pouso'],
    avoid: ['idle'],
  },
};

export const STATE_ORDER = ['idle', 'walk', 'run', 'jump', 'fall', 'land'];

/** minúsculas, sem acentos, separadores viram espaço. */
export const normalizeName = (name) =>
  String(name ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function scoreClip(normalized, rule) {
  let score = 0;
  let matched = false;
  for (const kw of rule.keywords) {
    if (normalized.includes(kw)) {
      score += 2;
      matched = true;
    }
  }
  if (!matched) return -Infinity;
  for (const kw of rule.avoid ?? []) if (normalized.includes(kw)) score -= 3;
  for (const kw of rule.bonus ?? []) if (normalized.includes(kw)) score += 1;
  // "Idle" ou "Armature|Idle" (palavra final exata) é mais forte que "IdleSomething"
  if (rule.keywords.some((kw) => normalized === kw || normalized.endsWith(` ${kw}`))) score += 2;
  return score;
}

/**
 * Classifica uma lista de clipes e devolve o melhor clipe por estado.
 * @param {THREE.AnimationClip[]} clips
 * @returns {{mapping: Record<string, string|null>, table: Record<string, {clip: THREE.AnimationClip|null, score: number}>}}
 */
export function classifyClips(clips) {
  const mapping = {};
  const table = {};
  const used = new Set();

  for (const state of STATE_ORDER) {
    let best = null;
    let bestScore = -Infinity;
    clips.forEach((clip) => {
      const s = scoreClip(normalizeName(clip.name), STATES[state]);
      if (s > bestScore) {
        bestScore = s;
        best = clip;
      }
    });
    mapping[state] = best ? best.name : null;
    table[state] = { clip: best, score: bestScore };
    if (best) used.add(best);
  }

  // Rede de segurança: se nada parece "idle", qualquer clipe em loop é melhor que T-pose.
  if (!mapping.idle && clips.length) {
    const first = clips.find((c) => !used.has(c)) ?? clips[0];
    mapping.idle = first.name;
    table.idle = { clip: first, score: 0 };
  }
  return { mapping, table };
}

/**
 * Empacota um `THREE.AnimationMixer` com um mapa estado → clipe e crossfade.
 */
export class Animator {
  /**
   * @param {THREE.Object3D} root objeto que contém os nós animados
   * @param {THREE.AnimationClip[]} clips
   * @param {{fade?: number}} [options]
   */
  constructor(root, clips, { fade = 0.22 } = {}) {
    this.mixer = new THREE.AnimationMixer(root);
    this.clips = clips;
    this.fade = fade;
    this.classification = classifyClips(clips);
    this.mapping = this.classification.mapping;

    /** @type {THREE.AnimationAction[]} um action por clipe, na ordem original (índice = tecla 1–9/0) */
    this.actions = clips.map((clip) => this.mixer.clipAction(clip));
    /** @type {Record<string, THREE.AnimationAction>} */
    this.stateActions = {};
    for (const [state, clip] of Object.entries(this.classification.table)) {
      if (clip?.clip) this.stateActions[state] = this.mixer.clipAction(clip.clip);
    }

    this.current = null;
    this.currentState = null;
  }

  get clipNames() {
    return this.clips.map((c) => c.name || '(sem nome)');
  }

  has(state) {
    return Boolean(this.stateActions[state]);
  }

  /** Duração (s) do clipe associado a um estado, ou 0. */
  duration(state) {
    return this.stateActions[state]?.getClip().duration ?? 0;
  }

  /**
   * Toca o clipe de um estado com crossfade.
   * @param {string} state
   * @param {{fade?: number, once?: boolean, timeScale?: number}} [options]
   * @returns {boolean} true se o estado existe no modelo
   */
  play(state, { fade = this.fade, once = false, timeScale = 1 } = {}) {
    const action = this.stateActions[state];
    if (!action) return false;
    this._crossfade(action, { fade, once, timeScale });
    this.currentState = state;
    return true;
  }

  /**
   * Pré-visualiza o clipe de índice `index` (0 = primeiro clipe). Em loop.
   * @returns {boolean}
   */
  playClipIndex(index, { fade = this.fade } = {}) {
    const action = this.actions[index];
    if (!action) return false;
    this._crossfade(action, { fade, once: false, timeScale: 1 });
    this.currentState = `clip:${index}`;
    return true;
  }

  /** Ajusta a velocidade do clipe atual (sincroniza passos com a velocidade real). */
  setLocomotionTimeScale(scale) {
    if (this.current && !this._currentIsOnce) this.current.setEffectiveTimeScale(scale);
  }

  _crossfade(action, { fade, once, timeScale }) {
    const previous = this.current;
    if (previous === action && !once) {
      previous.setEffectiveTimeScale(timeScale);
      return;
    }
    action
      .reset()
      .setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity)
      .setEffectiveTimeScale(timeScale)
      .setEffectiveWeight(1);
    action.clampWhenFinished = once;
    action.fadeIn(fade);
    if (previous && previous !== action) previous.fadeOut(fade);
    action.play();
    this.current = action;
    this._currentIsOnce = once;
  }

  update(dt) {
    this.mixer.update(dt);
  }
}
