/**
 * Configuração central da cena. Tudo que é "ajustável" vive aqui.
 * Unidades: metros e segundos. O personagem é normalizado para `player.targetHeight`.
 */
export const CONFIG = {
  world: {
    seed: 20261201,
    size: 320, // lado do terreno (m)
    segments: 320, // subdivisões → células de 1 m
    waterLevel: 0, // nível do mar (m)
    snowLine: 11.5, // altura (m) onde a neve começa a aparecer
    // Planalto plano no centro, onde o personagem nasce (evita spawn na água/penhasco).
    plateau: { height: 3, radius: 12, blend: 40 },
    noise: {
      scale: 0.011, // frequência do relevo principal
      octaves: 5,
      gain: 0.5,
      lacunarity: 2.0,
      amplitude: 12, // amplitude do relevo principal (m)
      broadScale: 0.0035, // grandes colinas
      broadAmplitude: 5,
      detailScale: 0.12, // micro-relevo
      detailAmplitude: 0.22,
    },
  },

  colors: {
    sky: { top: 0x2f6fb5, horizon: 0xbcd7ec, ground: 0x6d8fb3, sun: 0xfff1d0, exponent: 0.55 },
    fog: { near: 60, far: 230 },
    hemi: { sky: 0xcfe3ff, ground: 0x3f5d34, intensity: 0.7 },
    sun: { color: 0xfff2d9, intensity: 2.6, direction: [0.45, 0.8, 0.3], shadowExtent: 45 },
    terrain: {
      sand: 0xc9b17f,
      grass: 0x5c8f3c,
      grassDry: 0x8da24c,
      rock: 0x7b746a,
      snow: 0xf1f4f7,
      water: 0x2b6f9a,
    },
  },

  player: {
    targetHeight: 1.8, // altura (m) para a qual o modelo é normalizado
    yawOffset: 0, // rotação extra (rad) se o modelo não "olha" para +Z
    walkSpeed: 2.4, // m/s
    runSpeed: 6.2, // m/s
    acceleration: 12, // resposta da velocidade ao input
    deceleration: 16,
    turnSpeed: 11, // suavização da rotação (rad/s, aproximação exponencial)
    jumpSpeed: 6.8, // m/s
    gravity: 20, // m/s²
    groundSnap: 0.45, // desce encostas sem "flutuar" até esta distância
    jumpBuffer: 0.15, // s — pulo registrado pouco antes de tocar o chão
    coyoteTime: 0.12, // s — pulo ainda permitido logo após sair da borda
  },

  camera: {
    distance: 6.0,
    minDistance: 3,
    maxDistance: 12,
    pitch: 0.32,
    minPitch: 0.05,
    maxPitch: 1.1,
    height: 1.0, // elevação extra do ponto de órbita
    lookHeight: 1.5, // altura (dos pés) olhada pela câmera
    sensitivity: 0.0045,
    smooth: 9,
    keyboardTurnSpeed: 1.9, // rad/s (Q/E)
    terrainClearance: 0.7, // distância mínima da câmera até o solo
  },

  animation: {
    fade: 0.22, // s — duração do crossfade entre clipes
    landLock: 0.22, // s — tempo mínimo exibindo "land" após aterrissar
  },

  assets: {
    manifest: './models/astronaut/manifest.json',
    draco: './draco/',
  },
};
