/**
 * ============================================================
 *  Máquina de estados de animação
 * ============================================================
 *
 * - Descobre automaticamente clipes embutidos no GLB (idle/moon_walk/…) pelo
 *   nome e, quando existem, eles têm prioridade.
 * - Quando o arquivo não tem um clipe para o estado (ex.: "run"), o estado
 *   pode APONTAR para outro clipe (alias) e ser tocado mais rápido/rápido.
 * - Para o que faltar de verdade, usa os clipes PROCEDURAIS gerados do rig.
 * - Troca de estado com crossfade suave e ajuste de velocidade de reprodução
 *   conforme a velocidade real do personagem (passada sincronizada ao chão).
 */

import * as THREE from 'three';
import { createProceduralClips } from './proceduralClips.js';

/** Estados esperados pelo gameplay e como reconhecê-los num GLB animado. */
const STATE_DEFINITIONS = {
  Idle: { pattern: /idle|breath|stand|rest/i, loop: true, refSpeed: 0 },
  Walk: { pattern: /walk|march/i, loop: true, refSpeed: 2.2 },
  // o GLB do astronauta não tem corrida: reaproveita a caminhada, acelerada
  Run: { pattern: /run|sprint|jog(?!_slow)/i, alias: 'moon_walk', loop: true, refSpeed: 3.6 },
  // e não tem salto: usa a animação de flutuar (o personagem sobe no ar)
  Jump: { pattern: /jump|leap|hop|takeoff/i, alias: 'floating', loop: false, refSpeed: 0 },
  Fall: { pattern: /fall|float|air|drop|landing/i, loop: true, refSpeed: 0 },
  // "acenar" é um extra do arquivo, disparado com a tecla E
  Wave: { pattern: /wave|hello|greet/i, loop: false, refSpeed: 0 },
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

    // Um mesmo clipe pode servir a mais de um estado (Jump e Fall usam
    // "floating"). `mixer.clipAction()` cacheia por clipe, então a segunda vez
    // devolveria a MESMA action — e o crossfade seria consigo mesmo. Clonar o
    // clipe garante uma action independente por estado.
    const usedClips = new Set();

    for (const [name, definition] of Object.entries(STATE_DEFINITIONS)) {
      const embeddedClip = embeddedByName.get(name);
      let clip = embeddedClip || procedural.find((c) => c.name === name);

      if (!clip) {
        this.states.set(name, null);
        continue;
      }

      if (usedClips.has(clip)) {
        clip = clip.clone();
        clip.name = `${clip.name}#${name}`;
      }
      usedClips.add(clip);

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
    const list = clips || [];
    const byName = new Map(list.map((clip) => [clip.name.toLowerCase(), clip]));
    const map = new Map();

    for (const [name, definition] of Object.entries(STATE_DEFINITIONS)) {
      // 1º: um clipe cujo NOME casa com o padrão do estado
      const direct = list.find((clip) => definition.pattern.test(clip.name));
      if (direct) {
        map.set(name, direct);
        continue;
      }
      // 2º: o estado reaproveita outro clipe (ex.: Run → moon_walk)
      if (definition.alias && byName.has(definition.alias.toLowerCase())) {
        map.set(name, byName.get(definition.alias.toLowerCase()));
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
