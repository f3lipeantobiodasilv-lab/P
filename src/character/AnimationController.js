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
 * - O ritmo da passada e do ar é ajustado pela GRAVIDADE do planeta
 *   (`setGait`): na Lua o clipe toca devagar (passada longa e flutuante), em
 *   Júpiter toca rápido.
 * - `floating` é usado como salto/queda, mas o corpo nele fica ~0,5 m acima do
 *   chão. Aqui essa elevação é MEDIDA nos pés e devolvida em `bodyOffset` para
 *   o Game compensar — assim o pulo obedece à física em vez de levitar.
 */

import * as THREE from 'three';
import { createProceduralClips } from './proceduralClips.js';
import { buildProceduralClip } from './pose.js';

/** Estados esperados pelo gameplay e como reconhecê-los num GLB animado. */
const STATE_DEFINITIONS = {
  Idle: { pattern: /idle|breath|stand|rest/i, loop: true, refSpeed: 0 },
  Walk: { pattern: /walk|march/i, loop: true, refSpeed: 2.2 },
  // o GLB do astronauta não tem corrida: reaproveita a caminhada, acelerada
  Run: { pattern: /run|sprint|jog(?!_slow)/i, alias: 'moon_walk', loop: true, refSpeed: 3.6 },
  // e não tem salto: usa a animação de flutuar, RECORTADA num trecho curto
  // (perna estendida logo após o impulso) para ler como pulo, não como levitar
  Jump: { pattern: /jump|leap|hop|takeoff/i, alias: 'floating', loop: false, refSpeed: 0, trim: [0.1, 1.9] },
  Fall: { pattern: /fall|float|air|drop|landing/i, loop: true, refSpeed: 0, trim: [1.9, 4.4] },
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
    this.root = root;
    this.rig = rig;
    this.states = new Map();
    this.current = null;
    this.currentAction = null;

    // ritmo ajustado pela gravidade (1 = Terra)
    this.gait = { strideScale: 1, airTimeScale: 1 };

    // compensação vertical do estado atual (em unidades do mundo, pós-escala)
    this.bodyOffset = 0;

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

      // recorte opcional do clipe (usado para o salto curto)
      if (definition.trim && !clip.name.includes('#trim')) {
        clip = trimClip(clip, definition.trim[0], definition.trim[1]);
        clip.name = `${clip.name}#trim`;
      }

      // O mocap de "floating" é um corpo humano em queda com as pernas
      // penduradas. Como salto, isso lê como "boneco pendurado". Aqui o corpo
      // continua sendo o mocap (tronco, braços, cabeça, quadril) e SÓ as
      // pernas recebem uma flexão gerada e cronometrada ao salto.
      const aliased = Boolean(definition.alias) && embeddedClip && !definition.pattern.test(embeddedClip.name);
      if (name === 'Jump' && aliased) {
        clip = withJumpLegs(clip, rig);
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
        feetLift: 0, // preenchido em _measureFeetLifts()
      });
    }

    this.currentName = null;
    this._measureFeetLifts();
  }

  /**
   * Mede, para cada estado, quanto os pés ficam acima/abaixo do idle.
   * É medido nos OSSOS dos pés (barato) e não na malha: a diferença entre
   * clipes é o que importa. `floating`, por exemplo, fica ~0,5 m acima.
   */
  _measureFeetLifts() {
    const feet = this._feetBones();
    if (!feet.length || !this.root) return;

    const idle = this.states.get('Idle');
    const reference = idle ? this._sampleFootY(idle.clip) : 0;

    for (const state of this.states.values()) {
      if (!state) continue;
      state.feetLift = this._sampleFootY(state.clip) - reference;
    }

    // deixa o esqueleto limpo para o primeiro frame do jogo
    this.mixer.stopAllAction();
    this.root.updateMatrixWorld(true);
  }

  /**
   * Ossos que representam o apoio no chão (tornozelos + dedos).
   * Quanto mais perto da sola, melhor a estimativa da altura do corpo.
   */
  _feetBones() {
    const joints = this.rig?.joints;
    if (!joints) return [];
    return [joints.feet?.L, joints.feet?.R, joints.toes?.L, joints.toes?.R].filter(Boolean);
  }

  /** Menor altura (y) dos ossos dos pés ao longo de um clipe. */
  _sampleFootY(clip, samples = 6) {
    const feet = this._feetBones();
    if (!clip || !feet.length) return 0;

    // as actions dos estados nascem com peso 0 (para não aparecerem no
    // primeiro frame): sem devolver o peso para 1, o mixer não escreve nada
    // nos ossos e a medição leria a bind pose em todos os clipes
    const action = this.mixer.clipAction(clip);
    action.reset();
    action.setEffectiveWeight(1);
    action.play();

    const point = new THREE.Vector3();
    let lowest = Infinity;
    for (let i = 0; i <= samples; i++) {
      this.mixer.setTime((clip.duration * i) / samples);
      this.root.updateMatrixWorld(true);
      for (const bone of feet) lowest = Math.min(lowest, bone.getWorldPosition(point).y);
    }

    action.setEffectiveWeight(0);
    action.stop();
    return Number.isFinite(lowest) ? lowest : 0;
  }

  /**
   * Ajusta o ritmo das animações à gravidade do planeta.
   * @param {object} gait
   * @param {number} gait.strideScale passada mais longa (e lenta) em gravidade baixa
   * @param {number} gait.airTimeScale ritmo do clipe no ar
   */
  setGait({ strideScale = 1, airTimeScale = 1 } = {}) {
    this.gait.strideScale = strideScale;
    this.gait.airTimeScale = airTimeScale;
    if (this.current) this.syncLocomotion(this.lastSpeed || 0);
    return this;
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
    if (!state) return;

    this.lastSpeed = speed;

    let timeScale = 1;

    if (state.refSpeed > 0) {
      // passada: em gravidade baixa o clipe é mais lento (strideScale > 1)
      timeScale = THREE.MathUtils.clamp(speed / (state.refSpeed * this.gait.strideScale), 0.45, 1.6);
    } else if (state.name === 'Jump' || state.name === 'Fall') {
      // no ar: Lua toca devagar (flutua), Júpiter toca rápido (cai seco)
      timeScale = this.gait.airTimeScale;
    }

    state.timeScale = timeScale;
    state.action.setEffectiveTimeScale(timeScale);
  }

  /**
   * Avança o mixer e atualiza a compensação vertical do corpo.
   * @param {number} dt
   */
  update(dt) {
    this.mixer.update(dt);

    // estados "no ar" (floating) deixam os pés ~0,5 m acima do chão: aqui essa
    // diferença é desfeita para o salto seguir a física, não o clipe.
    const target = this.current ? -this.current.feetLift : 0;
    const smoothing = 1 - Math.exp(-16 * Math.max(dt, 0));
    this.bodyOffset += (target - this.bodyOffset) * smoothing;
  }
}

/**
 * Valor (interpolado linearmente) de uma trilha num instante.
 * @param {THREE.KeyframeTrack} track
 * @param {number} time
 * @returns {number[]}
 */
function sampleTrackValue(track, time) {
  const size = track.getValueSize();
  const times = track.times;
  const out = new Array(size);

  if (times.length === 0) return out.fill(0);
  if (time <= times[0]) {
    for (let k = 0; k < size; k++) out[k] = track.values[k];
    return out;
  }

  const last = times.length - 1;
  if (time >= times[last]) {
    for (let k = 0; k < size; k++) out[k] = track.values[last * size + k];
    return out;
  }

  let index = 0;
  while (index < last - 1 && times[index + 1] < time) index++;

  const t0 = times[index];
  const t1 = times[index + 1];
  const alpha = t1 > t0 ? (time - t0) / (t1 - t0) : 0;

  for (let k = 0; k < size; k++) {
    const a = track.values[index * size + k];
    const b = track.values[(index + 1) * size + k];
    out[k] = a + (b - a) * alpha;
  }
  return out;
}

/**
 * Recorta um clipe entre dois tempos (s) e reindexa as trilhas para começar
 * em zero. Usado para transformar `floating` num salto curto.
 *
 * Trilhas que ficam sem chaves na janela (o otimizador do GLB deixa muitas
 * trilhas constantes com só 2 chaves) são reconstruídas com o valor
 * interpolado nos extremos da janela — nunca com chaves fora de ordem.
 *
 * @param {THREE.AnimationClip} clip
 * @param {number} start
 * @param {number} end
 * @returns {THREE.AnimationClip}
 */
/**
 * ============================================================
 *  Salto = mocap do corpo + pernas geradas
 * ============================================================
 *
 * O clipe `floating` do GLB (captura de movimento real) descreve um corpo em
 * queda: as pernas ficam soltas, sem impulso nem aterrissagem. Para ler como
 * SALTO, este híbrido mantém as trilhas do mocap (quadril, tronco, braços,
 * cabeça) e troca apenas as DOIS pares de pernas por uma curva gerada:
 *
 *   impulso   → joelho estende (u≈0,05)
 *   subida    → joelho flexiona (pico em u≈0,40)  ← "tuck"
 *   descida   → perna abre de novo (u≈0,85)
 *   pouso     → leve flexão de absorção (u≈0,95)
 *
 * A curva é uma gaussiana: começa e termina suave, sem tranco no loop do
 * crossfade. Só as trilhas de fêmur e tíbia são substituídas — tornozelos e
 * dedos continuam com o mocap, que já os anima bem.
 */
export function withJumpLegs(clip, rig) {
  const J = rig?.joints;
  if (!J?.thighs || !J?.shins) return clip;

  const legBones = [];
  for (const side of ['L', 'R']) {
    const thigh = J.thighs[side];
    const shin = J.shins[side];
    if (thigh) legBones.push(thigh);
    if (shin) legBones.push(shin);
  }
  if (!legBones.length) return clip;
  const legNames = new Set(legBones.map((bone) => bone.name));

  const bell = (u, center, width) => Math.exp(-Math.pow((u - center) / width, 2));

  const overlay = buildProceduralClip({
    name: `${clip.name}-legs`,
    duration: clip.duration,
    loop: false,
    rig,
    sample: (pose, u) => {
      const tuck = bell(u, 0.40, 0.26);   // pernas recolhidas no ar
      const absorb = bell(u, 0.95, 0.08); // flexão curta de aterrissagem
      for (const side of ['L', 'R']) {
        if (J.thighs?.[side]) pose.swing(J.thighs[side], 0.62 * tuck);
        if (J.shins?.[side]) pose.knee(J.shins[side], 0.10 + 1.15 * tuck + 0.30 * absorb);
      }
    },
  });

  // A troca é cirúrgica: SÓ as rotações de fêmur/tíbia. Posição e escala
  // desses ossos (constantes no mocap) são preservadas — se fossem descartadas,
  // as pernas voltariam para a posição de repouso e desmontariam do quadril.
  const legTracks = overlay.tracks.filter((track) => {
    const [bone, property] = track.name.split('.');
    return property === 'quaternion' && legNames.has(bone);
  });
  const bodyTracks = clip.tracks.filter((track) => {
    const [bone, property] = track.name.split('.');
    return !(property === 'quaternion' && legNames.has(bone));
  });

  const merged = new THREE.AnimationClip(clip.name, clip.duration, [...bodyTracks, ...legTracks]);
  merged.userData = { ...clip.userData, composite: 'mocap (corpo) + pernas geradas' };
  return merged;
}

export function trimClip(clip, start, end) {
  const duration = Math.max(end - start, 1e-3);
  const tracks = [];

  for (const track of clip.tracks) {
    const size = track.getValueSize();
    const times = [];
    const values = [];

    for (let i = 0; i < track.times.length; i++) {
      const time = track.times[i];
      if (time < start || time > end) continue;

      const shifted = time - start;
      // chaves fora de ordem (ou duplicadas) quebram o interpolador
      if (times.length > 0 && shifted <= times[times.length - 1]) continue;

      times.push(shifted);
      for (let k = 0; k < size; k++) values.push(track.values[i * size + k]);
    }

    if (times.length < 2) {
      const first = sampleTrackValue(track, start);
      const last = sampleTrackValue(track, end);

      times.length = 0;
      values.length = 0;
      times.push(0, duration);
      for (let k = 0; k < size; k++) values.push(first[k]); // chave 0
      for (let k = 0; k < size; k++) values.push(last[k]); // chave 1
    }

    tracks.push(new track.constructor(track.name, times, values));
  }

  return new THREE.AnimationClip(clip.name, duration, tracks);
}
