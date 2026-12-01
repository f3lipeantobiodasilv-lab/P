/**
 * Utilidades de aleatoriedade determinística.
 * Usadas para que o mundo (terreno, pedras, árvores) seja sempre o mesmo
 * para uma dada semente — bom para depurar e para "speedrun" de cenário.
 */

/** PRNG rápido e determinístico (mulberry32). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Número aleatório no intervalo [min, max). */
export function randomRange(rng, min, max) {
  return min + rng() * (max - min);
}
