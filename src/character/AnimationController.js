/**
 * ============================================================
 *  Máquina de estados de animação
 * ============================================================
 *
 * - Descobre automaticamente clipes embutidos no GLB (Idle/Walk/Run/Jump…)
 *   pelo nome e, quando existem, eles têm prioridade.
 * - Para o que faltar, usa os clipes PROCEDURAIS gerados a partir do rig.
 * - Troca de estado com crossfade suave e ajuste de velocidade de reprodução
 *   conforme a velocidade real do personagem (passada sincronizada ao chão).
 */

import * as THREE from 'three';
import { createProceduralClips } from './proceduralClips.js';

/** Estados esperados pelo gameplay e como reconhecê-los num GLB animado. */
const STATE_DEFINITIONS = {
  Idle: { pattern: /idle|breath|stand|rest/i, loop: true, refSpeed: 0 },
  Walk: { pattern: /walk|march|jog_slow/i, loop: true, refSpeed: 2.4 },
  Run: { pattern: /run|sprint|jog(?!_slow)/i, loop: true, refSpeed: 5.6 },
  Jump: { pattern: /jump|leap|hop|takeoff/i, loop: false, refSpeed: 0 },
  Fall: { pattern: /fall|air|drop|landing/i, loop: true, refSpeed: 0 },
};

/** Fallback caso um estado não exista nem embutido nem procedural. */
const FALLBACK = {
  Idle: ['Walk'],
  Walk: ['Idle'],
  Run: ['Walk'],
  Jump: ['Idle'],
  Fall: ['Jump', 'Idle'],
};

export class AnimationController {
  /**
   * @param {object} options
   * @param {THREE.Object3D} options.root raiz do modelo (alvo do mixer)
   * @param {import('./AstronautRig.js').Rig} options.rig
   * @param {THREE.AnimationClip[]} [options.embedded] clipes vindos do GLB
   */
  constructor({ root, rig, embedded = [] }) {
    this.mixer = new THREE.AnimationMixer(root);
    this.states = new Map();
    this.current = null;
    this.currentAction = null;

    // 1. clipes procedurais (sempre existem, servem de base)
    const procedural = createProceduralClips(rig);
    this.proceduralCount = procedural.length;

    // 2. clipes embutidos, indexados por estado
    const embeddedByName = this._indexEmbedded(embedded);

    for (const [name, definition] of Object.entries(STATE_DEFINITIONS)) {
      const embeddedClip = embeddedByName.get(name);
      const clip = embeddedClip || procedural.find((c) => c.name === name);

      if (!clip) {
        this.states.set(name, null);
        continue;
      }

      const action = this.mixer.clipAction(clip);
      action.name = name;
      action.clampWhenFinished = !definition.loop;
      action.setLoop(definition.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      action.enabled = true;
      action.setEffectiveWeight(0);

      this.states.set(name, {
        name,
        action,
        clip,
        loop: definition.loop,
        refSpeed: definition.refSpeed,
        timeScale: 1,
        source: embeddedClip ? 'glb' : 'procedural',
      });
    }

    this.currentName = null;
  }

  /**
   * Associa nomes de clipes do GLB aos estados do jogo.
   * @param {THREE.AnimationClip[]} clips
   * @returns {Map<string, THREE.AnimationClip>}
   */
  _indexEmbedded(clips) {
    const map = new Map();
    for (const clip of clips || []) {
      for (const [name, definition] of Object.entries(STATE_DEFINITIONS)) {
        if (!map.has(name) && definition.pattern.test(clip.name)) {
          map.set(name, clip);
        }
      }
    }
    return map;
  }

  /** Nome do estado atual. */
  get stateName() {
    return this.currentName;
  }

  /** Resumo das fontes usadas (para o HUD). */
  get summary() {
    const parts = [];
    for (const [name, state] of this.states) {
      if (state && state.source === 'glb') parts.push(name);
    }
    return parts.length ? `GLB: ${parts.join(', ')}` : `procedural (${this.proceduralCount})`;
  }

  /**
   * Troca de estado com crossfade.
   * @param {string} name
   * @param {object} [options]
   * @param {number} [options.fade] duração do crossfade (s)
   * @param {boolean} [options.restart] reinicia a ação mesmo se já for a atual
   */
  setState(name, { fade = 0.22, restart = false } = {}) {
    let state = this.states.get(name);

    // estado inexistente → usa o fallback mais próximo
    if (!state) {
      for (const fallbackName of FALLBACK[name] || []) {
        state = this.states.get(fallbackName);
        if (state) break;
      }
    }
    if (!state) return;

    const isSame = this.current === state;
    if (isSame && !restart) return;

    const action = state.action;

    if (isSame) {
      // re-disparo (ex.: pular duas vezes) — reinicia do começo
      action.reset();
      action.play();
      return;
    }

    action.reset();
    action.enabled = true;
    action.setEffectiveTimeScale(state.timeScale);
    action.setEffectiveWeight(1);
    action.play();

    if (this.currentAction && fade > 0) {
      action.crossFadeFrom(this.currentAction, fade, false);
    } else if (this.currentAction) {
      this.currentAction.stop();
    }

    this.current = state;
    this.currentAction = action;
    this.currentName = state.name;
  }

  /**
   * Ajusta a velocidade de reprodução do estado atual de acordo com a
   * velocidade de deslocamento (evita "patinar" no chão).
   * @param {number} speed velocidade horizontal em m/s
   */
  syncLocomotion(speed) {
    const state = this.current;
    if (!state || !state.refSpeed) return;

    const ratio = THREE.MathUtils.clamp(speed / state.refSpeed, 0.6, 1.5);
    state.timeScale = ratio;
    state.action.setEffectiveTimeScale(ratio);
  }

  /** Avança o mixer. */
  update(dt) {
    this.mixer.update(dt);
  }
}
