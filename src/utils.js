/** Utilitários matemáticos escalares compartilhados. */

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const lerp = (a, b, t) => a + (b - a) * t;

/** smoothstep — também funciona com edge0 > edge1 (retorna uma rampa decrescente). */
export const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Aproximação exponencial independente de frame rate (equivale a "damp" do Blender/Godot). */
export const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));

/** Wrap de um ângulo para o intervalo (-π, π]. */
export const wrapAngle = (a) => {
  const tau = Math.PI * 2;
  return ((a + Math.PI) % tau + tau) % tau - Math.PI;
};

/** Como `damp`, mas interpolando pelo caminho angular mais curto. */
export const dampAngle = (current, target, lambda, dt) =>
  current + wrapAngle(target - current) * (1 - Math.exp(-lambda * dt));
