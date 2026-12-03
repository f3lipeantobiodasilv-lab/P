import * as THREE from 'three';
import { damp } from './utils.js';

const MATERIALS = {
  suit: new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.55, metalness: 0.05 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x2b3340, roughness: 0.35, metalness: 0.5 }),
  accent: new THREE.MeshStandardMaterial({ color: 0xe8792f, roughness: 0.6 }),
  joint: new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.8 }),
};

function shaded(mesh) {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Personagem substituto, construído proceduralmente. É usado quando
 * `astronaut.zip` ainda não foi extraído (ex.: só o ponteiro do Git LFS está
 * presente) ou quando o carregamento falha — a cena continua funcional e o HUD
 * explica o motivo. A "animação" (passos, balanço, respiração, pose aérea) é
 * calculada por procedimento a partir do contexto de movimento.
 *
 * Implementa o mesmo contrato do `ModelRig`.
 */
export class PlaceholderRig {
  constructor() {
    this.isPlaceholder = true;
    this.height = 1.7;
    this.time = 0;
    this.phase = 0;
    this.moveBlend = 0;

    const root = new THREE.Group();
    root.name = 'placeholder-astronaut';

    const body = new THREE.Group();
    root.add(body);

    // tronco e quadril
    const torso = shaded(new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.42, 6, 16), MATERIALS.suit));
    torso.position.y = 1.02;
    body.add(torso);
    const hips = shaded(new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.1, 4, 14), MATERIALS.joint));
    hips.position.y = 0.78;
    body.add(hips);

    // capacete + visor
    const helmet = shaded(new THREE.Mesh(new THREE.SphereGeometry(0.21, 24, 18), MATERIALS.suit));
    helmet.position.y = 1.5;
    body.add(helmet);
    const visor = shaded(new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 18), MATERIALS.dark));
    visor.position.set(0, 1.5, 0.09);
    visor.scale.set(1, 0.78, 0.7);
    body.add(visor);

    // mochila
    const backpack = shaded(new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.18), MATERIALS.suit));
    backpack.position.set(0, 1.05, -0.27);
    body.add(backpack);
    const stripe = shaded(new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.08, 0.19), MATERIALS.accent));
    stripe.position.set(0, 1.2, -0.27);
    body.add(stripe);

    // membros: pivô na articulação, mesh pendurada para baixo
    const limb = (radius, length, material, offsetY) => {
      const pivot = new THREE.Group();
      const mesh = shaded(new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, 4, 12), material));
      mesh.position.y = offsetY;
      pivot.add(mesh);
      return pivot;
    };

    const armL = limb(0.065, 0.36, MATERIALS.suit, -0.22);
    armL.position.set(-0.31, 1.26, 0);
    const armR = limb(0.065, 0.36, MATERIALS.suit, -0.22);
    armR.position.set(0.31, 1.26, 0);
    for (const arm of [armL, armR]) {
      const shoulder = shaded(new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), MATERIALS.joint));
      arm.add(shoulder);
      body.add(arm);
    }

    const legL = limb(0.085, 0.42, MATERIALS.suit, -0.28);
    legL.position.set(-0.12, 0.74, 0);
    const legR = limb(0.085, 0.42, MATERIALS.suit, -0.28);
    legR.position.set(0.12, 0.74, 0);
    for (const leg of [legL, legR]) {
      const boot = shaded(new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.1, 0.26), MATERIALS.dark));
      boot.position.set(0, -0.5, 0.03);
      leg.add(boot);
      body.add(leg);
    }

    Object.assign(this, { root, body, helmet, armL, armR, legL, legR });
  }

  /** Compatível com ModelRig — o substituto "sabe" todos os estados. */
  has() {
    return true;
  }

  resolve(state) {
    return state;
  }

  play(state) {
    this.state = state;
    return true;
  }

  setTimeScale() {}

  playClipIndex() {
    return false;
  }

  get clipNames() {
    return [];
  }

  get mapping() {
    return { idle: '(procedural)', walk: '(procedural)', run: '(procedural)', jump: '(procedural)', fall: '(procedural)', land: '(procedural)' };
  }

  /**
   * @param {number} dt
   * @param {{speed?: number, grounded?: boolean, running?: boolean}} [ctx]
   */
  update(dt, ctx = {}) {
    const { speed = 0, grounded = true, running = false } = ctx;
    this.time += dt;

    const target = speed > 0.1 ? Math.min(1, 0.45 + speed / 6) : 0;
    this.moveBlend = damp(this.moveBlend, target, 10, dt);
    const stepsPerSecond = running ? 3.3 : 2.2;
    this.phase += dt * stepsPerSecond * Math.PI * 2 * (0.25 + 0.75 * this.moveBlend);

    const { body, armL, armR, legL, legR } = this;
    if (grounded) {
      const s = Math.sin(this.phase);
      const c = Math.cos(this.phase);
      const amp = (running ? 0.9 : 0.55) * this.moveBlend;
      legL.rotation.x = s * amp;
      legR.rotation.x = -s * amp;
      armL.rotation.x = -s * amp * 0.8;
      armR.rotation.x = s * amp * 0.8;
      armL.rotation.z = damp(armL.rotation.z, 0.12, 10, dt);
      armR.rotation.z = damp(armR.rotation.z, -0.12, 10, dt);
      body.position.y = Math.abs(c) * 0.05 * this.moveBlend;
      body.rotation.x = (running ? 0.22 : 0.1) * this.moveBlend;
    } else {
      // no ar: pernas recolhidas, braços abertos
      legL.rotation.x = damp(legL.rotation.x, -0.6, 12, dt);
      legR.rotation.x = damp(legR.rotation.x, 0.35, 12, dt);
      armL.rotation.x = damp(armL.rotation.x, -0.4, 12, dt);
      armR.rotation.x = damp(armR.rotation.x, -0.4, 12, dt);
      armL.rotation.z = damp(armL.rotation.z, 1.1, 12, dt);
      armR.rotation.z = damp(armR.rotation.z, -1.1, 12, dt);
      body.rotation.x = damp(body.rotation.x, 0.05, 8, dt);
      body.position.y = damp(body.position.y, 0, 8, dt);
    }

    // respiração sutil quando parado
    const breathe = Math.sin(this.time * 1.6) * 0.5 + 0.5;
    this.helmet.position.y = 1.5 + breathe * 0.008 * (1 - this.moveBlend);
  }
}
