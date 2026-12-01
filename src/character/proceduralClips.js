/**
 * ============================================================
 *  Biblioteca de animações procedurais
 * ============================================================
 *
 * Cada função abaixo descreve uma POSE em função de `u` (0 → 1) e é
 * amostrada por `buildProceduralClip` para gerar um AnimationClip real
 * do Three.js — que depois é tocado pelo AnimationMixer com crossfade,
 * exatamente como um clipe exportado do Blender.
 *
 * Como o GLB do projeto não tem clipes embutidos, estes clipes são a
 * "locomoção oficial" do astronauta. Se o arquivo passar a ter animações
 * (Idle/Walk/Run/Jump por nome), o AnimationController dá prioridade a elas.
 *
 * Ciclos: para clipes em loop, todas as curvas usam senoides de períodos
 * inteiros (sin(2πu), cos(2π·2u)…) para que o último quadro coincida com o
 * primeiro — sem "tranco" na emenda.
 */

import { buildProceduralClip, armDown, AXIS } from './pose.js';

const TAU = Math.PI * 2;

/** seno de harmônico inteiro: sempre periódico em u = 0..1. */
const wave = (u, harmonic = 1, phase = 0) => Math.sin(TAU * harmonic * u + phase);

/** 0 → 1 suave. */
const easeInOut = (t) => t * t * (3 - 2 * t);

/** 0 → 1 suave, aplicado a uma senoide deslocada (para "picos" de flexão). */
const bump = (u, phase = 0, power = 1.5) => Math.pow(0.5 + 0.5 * Math.sin(TAU * u + phase), power);

/**
 * Cria todos os clipes de locomoção para um rig.
 * @param {import('./AstronautRig.js').Rig} rig
 * @returns {THREE.AnimationClip[]}
 */
export function createProceduralClips(rig) {
  const J = rig.joints;

  return [
    buildProceduralClip({
      name: 'Idle',
      duration: 3.2,
      loop: true,
      rig,
      sample: (pose, u) => idlePose(pose, u, J),
    }),
    buildProceduralClip({
      name: 'Walk',
      duration: 0.95,
      loop: true,
      rig,
      sample: (pose, u) => walkPose(pose, u, J),
    }),
    buildProceduralClip({
      name: 'Run',
      duration: 0.62,
      loop: true,
      rig,
      sample: (pose, u) => runPose(pose, u, J),
    }),
    buildProceduralClip({
      name: 'Jump',
      duration: 0.55,
      loop: false,
      rig,
      sample: (pose, u) => jumpPose(pose, u, J),
    }),
    buildProceduralClip({
      name: 'Fall',
      duration: 1.1,
      loop: true,
      rig,
      sample: (pose, u) => fallPose(pose, u, J),
    }),
  ];
}

// ------------------------------------------------------------------- Idle

/**
 * Respiração + micro-oscilação do peso do corpo.
 * Braços descem da T-pose (pose de repouso do arquivo).
 */
function idlePose(pose, u, J) {
  const breath = 0.5 - 0.5 * Math.cos(TAU * u); // 0 → 1 → 0
  const sway = wave(u, 1);

  // tronco
  pose.lean(J.spines[0], 0.05 + 0.015 * breath);
  pose.lean(J.spines[1], 0.02 + 0.01 * breath);
  pose.lean(J.spines[2], 0.015);
  pose.bend(J.spines[1], 0.015 * sway);

  // cabeça: olha em volta devagar
  pose.lean(J.neck, -0.03 - 0.01 * breath);
  pose.twist(J.head, 0.07 * sway);

  // braços caídos, com leve balanço
  for (const side of ['L', 'R']) {
    armDown(pose, J.upperArms[side], side, 1.18);
    pose.swing(J.upperArms[side], 0.03 * sway * (side === 'L' ? 1 : -1));
    pose.elbow(J.forearms[side], side, 0.16 + 0.04 * breath);
  }

  // pernas: leve flexão para não travar os joelhos
  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    pose.swing(J.thighs[side], 0.02 * sign);
    pose.knee(J.shins[side], 0.07 + 0.02 * breath);
    pose.ankle(J.feet[side], -0.02);
  }

  // quadril sobe/desce com a respiração
  pose.move(J.hips, 0, -0.008 + 0.008 * breath, 0);
  pose.twist(J.hips, 0.015 * sway);
}

// ------------------------------------------------------------------- Walk

/**
 * Marcha: 1 ciclo = 2 passos. Pernas em oposição de fase, braços
 * contralaterais, quadril com duas oscilações verticais por ciclo.
 */
function walkPose(pose, u, J) {
  const phase = TAU * u;
  const swing = Math.sin(phase);

  // --- tronco levemente inclinado, ombros contra-rotacionados ao quadril
  pose.lean(J.spines[0], 0.07);
  pose.lean(J.spines[1], 0.05);
  pose.lean(J.spines[2], 0.03);
  pose.twist(J.spines[1], -0.06 * swing);
  pose.twist(J.spines[2], -0.07 * swing);
  pose.twist(J.head, 0.05 * swing); // estabiliza o olhar
  pose.lean(J.neck, -0.04);

  // --- pernas
  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    const legPhase = phase + (sign === 1 ? 0 : Math.PI);
    const legSwing = Math.sin(legPhase);

    // coxa: vai de ~-31° (atrás) a +31° (à frente)
    pose.swing(J.thighs[side], 0.55 * legSwing);

    // joelho: flexiona principalmente na fase de balanço
    pose.knee(J.shins[side], 0.16 + 0.62 * Math.pow(0.5 + 0.5 * Math.sin(legPhase + 1.0), 1.6));

    // tornozelo acompanha (toe-off / contato)
    pose.ankle(J.feet[side], 0.14 * Math.sin(legPhase + 2.1));

    // ponta do pé empurra o chão no fim do apoio
    pose.rot(J.toes[side], AXIS.RIGHT, -0.30 * Math.max(0, Math.sin(legPhase - 1.9)));
  }

  // --- braços contralaterais
  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    armDown(pose, J.upperArms[side], side, 1.12);
    pose.swing(J.upperArms[side], -0.45 * swing * sign);
    pose.elbow(J.forearms[side], side, 0.36 + 0.12 * bump(u, sign === 1 ? Math.PI : 0, 1.0));
  }

  // --- quadril: 2 oscilações verticais por ciclo + rotação + balanço
  pose.move(J.hips, 0, -0.008 + 0.016 * Math.cos(2 * phase), 0);
  pose.twist(J.hips, 0.10 * swing);
  pose.bend(J.hips, 0.035 * Math.sin(phase + Math.PI / 2));
}

// -------------------------------------------------------------------- Run

/**
 * Corrida: passadas mais longas, joelhos altos, tronco inclinado para
 * frente e braços muito flexionados.
 */
function runPose(pose, u, J) {
  const phase = TAU * u;
  const swing = Math.sin(phase);

  // --- tronco inclinado
  pose.lean(J.spines[0], 0.16);
  pose.lean(J.spines[1], 0.10);
  pose.lean(J.spines[2], 0.06);
  pose.twist(J.spines[1], -0.10 * swing);
  pose.twist(J.spines[2], -0.12 * swing);
  pose.lean(J.neck, -0.22); // olha para frente
  pose.twist(J.head, 0.07 * swing);

  // --- pernas
  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    const legPhase = phase + (sign === 1 ? 0 : Math.PI);
    const legSwing = Math.sin(legPhase);

    pose.swing(J.thighs[side], 0.18 + 0.80 * legSwing);
    pose.knee(J.shins[side], 0.55 + 1.00 * Math.pow(0.5 + 0.5 * Math.sin(legPhase + 1.25), 1.35));
    pose.ankle(J.feet[side], -0.10 + 0.28 * Math.sin(legPhase + 0.4));
  }

  // --- braços dobrados a ~90°, contralaterais
  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    armDown(pose, J.upperArms[side], side, 1.02);
    pose.swing(J.upperArms[side], -0.85 * swing * sign);
    pose.elbow(J.forearms[side], side, 1.05 + 0.25 * bump(u, sign === 1 ? Math.PI : 0, 1.0));
  }

  // --- quadril: sobe no apoio, desce no voo
  pose.move(J.hips, 0, 0.012 + 0.045 * Math.cos(2 * phase), 0);
  pose.twist(J.hips, 0.18 * swing);
  pose.bend(J.hips, 0.05 * Math.sin(phase + Math.PI / 2));
}

// ------------------------------------------------------------------- Jump

/**
 * Impulsão: quadro final com joelhos recolhidos e braços para cima.
 * (clipe toca uma vez e congela até o estado "Fall" assumir)
 */
function jumpPose(pose, u, J) {
  const t = easeInOut(Math.min(1, u * 1.15));

  pose.lean(J.spines[0], 0.10 - 0.06 * t);
  pose.lean(J.spines[1], 0.06 - 0.04 * t);
  pose.lean(J.neck, -0.10);

  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    // braços sobem (a "quantidade de braço caído" diminui)
    armDown(pose, J.upperArms[side], side, 1.10 - 0.62 * t);
    pose.swing(J.upperArms[side], 0.35 + 0.55 * t);
    pose.elbow(J.forearms[side], side, 0.35 + 0.45 * t);

    // pernas recolhem (joelhos sobem na frente do corpo)
    pose.swing(J.thighs[side], (0.30 + 0.60 * t) * (sign === 1 ? 1 : 0.85));
    pose.knee(J.shins[side], 0.25 + 0.85 * t);
    pose.ankle(J.feet[side], -0.22 * t);
  }

  pose.move(J.hips, 0, 0.01 * t, 0);
}

// -------------------------------------------------------------------- Fall

/**
 * Queda: braços abertos, pernas levemente afastadas e oscilação sutil
 * (loop curto para dar sensação de vento).
 */
function fallPose(pose, u, J) {
  const flutter = wave(u, 1);
  const flutter2 = wave(u, 1, Math.PI * 0.5);

  pose.lean(J.spines[0], -0.04);
  pose.lean(J.spines[1], -0.02);
  pose.lean(J.neck, -0.08);
  pose.twist(J.head, 0.04 * flutter2);

  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    armDown(pose, J.upperArms[side], side, 0.55 + 0.06 * flutter);
    pose.swing(J.upperArms[side], 0.30 + 0.12 * flutter * sign);
    pose.elbow(J.forearms[side], side, 0.55 + 0.10 * flutter2);

    pose.swing(J.thighs[side], (0.30 * (sign === 1 ? 1 : -0.5)) + 0.05 * flutter);
    pose.knee(J.shins[side], 0.55 + 0.10 * flutter2);
    pose.ankle(J.feet[side], -0.12);
  }

  pose.bend(J.spines[1], 0.02 * flutter);
}
