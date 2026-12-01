/**
 * ============================================================
 *  Planetas, gravidade e o astronauta
 * ============================================================
 *
 * A física do jogo não é "número mágico": ela sai de três dados —
 * a gravidade do planeta, a massa do astronauta (traje incluso) e o impulso
 * que as pernas conseguem dar.
 *
 *     peso       = massa × gravidade        (N)
 *     v0         = impulso / massa          (m/s)   ← mesma perna em todo lugar
 *     altura     = v0² / (2 × gravidade)    (m)
 *     tempo no ar= 2 × v0 / gravidade       (s)
 *
 * Consequências que o jogo reproduz:
 *  - na Terra ele mal sai do chão (o peso come o impulso);
 *  - na Lua o mesmo impulso rende um salto de ~2,7 m e muito tempo de voo;
 *  - em Júpiter é um pulinho de 18 cm.
 *
 * A caminhada também muda: em gravidade baixa a passada fica mais longa e
 * mais lenta (strideScale), o atrito do chão cai (ele escorrega) e o corpo
 * "demora" a parar — é isso que vira a sensação de moon walk.
 */

/** Dados fixos do astronauta (usados em qualquer planeta). */
export const ASTRONAUT = {
  mass: 130, // kg — astronauta + traje/PLSS
  legImpulse: 430, // N·s — impulso que as pernas entregam no salto
};

/**
 * Ajustes de "game feel" — a física acima é realista demais para um jogo:
 * com gravidade lunar pura, um salto fica ~3,3 s no ar. Multiplicar a
 * gravidade por 1,25 mantém a sensação de baixa gravidade sem travar o ritmo.
 */
export const GRAVITY_FEEL = {
  gravityScale: 1.25, // gravidade efetiva = gravidade do planeta × isto
  maxJumpHeight: 3.0, // teto de segurança (m) — acima disso o impulso é aparado
};

/** Gravidade de referência (Terra), usada para normalizar ritmo e passada. */
export const EARTH_GRAVITY = 9.81;

/**
 * Corpos disponíveis. `gravity` em m/s² (superfície).
 * Trocar de planeta em jogo: tecla G (cicla na ordem abaixo).
 */
export const PLANETS = [
  { id: 'earth', name: 'Terra', gravity: 9.81, sky: '#b7cfe8', hint: 'o peso domina: pula baixo' },
  { id: 'moon', name: 'Lua', gravity: 1.62, sky: '#0b1020', hint: 'passada longa e flutuante' },
  { id: 'mars', name: 'Marte', gravity: 3.72, sky: '#c98a63', hint: 'salto médio, ar rarefeito' },
  { id: 'jupiter', name: 'Júpiter', gravity: 24.79, sky: '#d9b38c', hint: 'quase não sai do chão' },
  { id: 'titan', name: 'Titã', gravity: 1.35, sky: '#c9b98a', hint: 'atmosfera densa, salto altíssimo' },
];

/**
 * Planeta inicial: Terra — é a referência "pesada" (salto de 0,45 m).
 * A tecla G leva para a Lua, onde o mesmo impulso rende ~2,7 m.
 */
export const DEFAULT_PLANET = 'earth';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Converte um planeta em um perfil de física pronto para o jogo.
 *
 * @param {{id: string, name: string, gravity: number}} planet
 * @returns {object} perfil com velocidades, salto, atrito e fatores de animação
 */
export function gravityProfile(planet) {
  const gravity = planet.gravity * GRAVITY_FEEL.gravityScale;
  const ratio = planet.gravity / EARTH_GRAVITY; // 1 na Terra

  // --- salto: o impulso da perna é dividido pela massa, e a gravidade
  //     define o quanto ele sobe. O teto evita saltos absurdos em Titã.
  const idealVelocity = ASTRONAUT.legImpulse / ASTRONAUT.mass;
  const cappedVelocity = Math.sqrt(2 * gravity * GRAVITY_FEEL.maxJumpHeight);
  const jumpVelocity = Math.min(idealVelocity, cappedVelocity);
  const jumpHeight = (jumpVelocity * jumpVelocity) / (2 * gravity);
  const airTime = (2 * jumpVelocity) / gravity;

  // --- deslocamento: em gravidade baixa a tração é menor, então ele anda
  //     um pouco mais devagar e escorrega muito mais ao frear.
  const speedScale = clamp(ratio ** 0.3, 0.62, 1.12);
  const traction = clamp(ratio, 0.22, 1.0);

  return {
    planet,
    gravity,
    gravityRatio: ratio,

    // salto
    jumpVelocity,
    jumpHeight,
    airTime,
    weight: ASTRONAUT.mass * planet.gravity, // N (peso real, para o HUD)

    // deslocamento
    speedScale,
    walkSpeed: 2.5 * speedScale,
    runSpeed: 5.8 * speedScale,
    groundAcceleration: 30 * (0.45 + 0.55 * traction),
    groundDeceleration: 26 * (0.3 + 0.7 * traction), // baixo → escorrega
    airAcceleration: 9 * (1.15 - 0.15 * traction),
    maxFallSpeed: 45 * clamp(ratio, 0.35, 1.6),
    runThreshold: 3.2 * speedScale,

    // animação: passada mais longa e mais lenta em gravidade baixa;
    // no ar o clipe toca mais devagar (flutua) ou mais rápido (cai seco)
    strideScale: clamp((1 / Math.max(ratio, 0.05)) ** 0.25, 1.0, 1.9),
    airTimeScale: clamp(ratio ** 0.4, 0.6, 1.4),
  };
}

/** Acha um planeta pelo id (ou devolve o padrão). */
export function findPlanet(id) {
  return PLANETS.find((planet) => planet.id === id) || PLANETS.find((p) => p.id === DEFAULT_PLANET) || PLANETS[0];
}

/** Próximo planeta da lista (para a tecla G). */
export function nextPlanet(id) {
  const index = PLANETS.findIndex((planet) => planet.id === id);
  return PLANETS[(index + 1) % PLANETS.length];
}
