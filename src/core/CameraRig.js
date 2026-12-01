/**
 * ============================================================
 *  Câmera — 1ª pessoa (dentro do capacete) e 3ª pessoa
 * ============================================================
 *
 * Os dois modos compartilham o mesmo yaw/pitch (o mouse é sempre "olhar") e
 * diferem só em onde a câmera fica:
 *
 *  1ª pessoa (padrão): exatamente no osso da CABEÇA do astronauta, com um
 *      deslocamento mínimo para trás/para cima (olhos dentro do capacete).
 *      A viseira é escondida pelo Game nesse modo, então não há nada entre a
 *      câmera e o mundo. Tem "head bob" leve ao andar e impacto ao pousar.
 *
 *  3ª pessoa: órbita com boom suavizado, colisão com o terreno e FOV que abre
 *      ao correr.
 *
 * A troca é feita com `toggle()` (tecla V no jogo).
 */

import * as THREE from 'three';

export class CameraRig {
  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {object} options
   * @param {import('../world/Terrain.js').Terrain} options.terrain
   * @param {number} [options.targetHeight] altura do personagem (m)
   * @param {'first'|'third'} [options.mode] modo inicial
   */
  constructor(camera, { terrain, targetHeight = 2.2, mode = 'first' }) {
    this.camera = camera;
    this.terrain = terrain;
    this.targetHeight = targetHeight;
    this.mode = mode;

    this.yaw = 0; // 0 = olhando para +Z (mesma direção do modelo)
    this.pitch = 0.22;
    this.distance = 6.4;
    this.minDistance = 2.4;
    this.maxDistance = 13;
    this.sensitivity = 0.0026;
    this.baseFov = { first: 72, third: 58 };

    // --- 3ª pessoa
    this.smoothedTarget = new THREE.Vector3();
    this.smoothedDistance = this.distance;
    this.initialized = false;

    // --- 1ª pessoa
    this.eye = new THREE.Vector3();
    this.eyeInitialized = false;
    this.bobPhase = 0;
    this.bobAmount = 0;

    /** Altura dos olhos acima da base do osso da cabeça (m). */
    this.eyeOffset = new THREE.Vector3(0, 0.12, 0);

    this.landingOffset = 0;
    this.impact = 0; // usado na 1ª pessoa (mergulho ao pousar)

    this._desired = new THREE.Vector3();
    this._cameraPosition = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._lookTarget = new THREE.Vector3();
  }

  /** Alterna 1ª/3ª pessoa e devolve o novo modo. */
  toggle() {
    this.mode = this.mode === 'first' ? 'third' : 'first';
    this.initialized = false;
    this.eyeInitialized = false;
    return this.mode;
  }

  /** @param {'first'|'third'} mode */
  setMode(mode) {
    if (mode === this.mode) return this.mode;
    this.mode = mode;
    this.initialized = false;
    this.eyeInitialized = false;
    return this.mode;
  }

  get isFirstPerson() {
    return this.mode === 'first';
  }

  /** Aplica o movimento do mouse (pointer lock ou arrasto). */
  look(dx, dy) {
    this.yaw -= dx * this.sensitivity;

    // na 1ª pessoa o limite é bem maior (pode olhar para cima/baixo)
    const { min, max } = this.isFirstPerson ? { min: -1.25, max: 1.25 } : { min: -0.32, max: 1.15 };
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * this.sensitivity * 0.85, min, max);

    // mantém o yaw num intervalo pequeno (evita perda de precisão)
    this.yaw = THREE.MathUtils.euclideanModulo(this.yaw + Math.PI, Math.PI * 2) - Math.PI;
  }

  /** Zoom com o scroll (só faz sentido na 3ª pessoa). */
  zoom(steps) {
    if (this.isFirstPerson) return;
    this.distance = THREE.MathUtils.clamp(this.distance + steps * 0.55, this.minDistance, this.maxDistance);
  }

  /** Pequena "batida" de câmera ao aterrissar. */
  addImpact(amount) {
    this.landingOffset = Math.min(0.14, this.landingOffset + amount * 0.14);
    this.impact = Math.min(1, this.impact + amount);
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} playerPosition pés do personagem
   * @param {number} speedRatio 0 (parado) … 1 (correndo)
   * @param {THREE.Vector3} [headPosition] posição mundial do osso da cabeça
   */
  update(dt, playerPosition, speedRatio = 0, headPosition = null) {
    if (this.isFirstPerson) this._updateFirstPerson(dt, playerPosition, speedRatio, headPosition);
    else this._updateThirdPerson(dt, playerPosition, speedRatio);
  }

  // ------------------------------------------------------------ 1ª pessoa

  _updateFirstPerson(dt, playerPosition, speedRatio, headPosition) {
    // olhos = osso da cabeça + deslocamento mínimo (dentro do capacete)
    const base = this._desired.copy(headPosition || playerPosition);
    if (!headPosition) {
      // fallback: altura aproximada dos olhos (sem o esqueleto disponível)
      base.y = playerPosition.y + this.targetHeight * 0.93;
    }

    // leve deslocamento para trás no eixo da visão, para não encostar no osso
    const cosPitch = Math.cos(this.pitch);
    this._forward.set(Math.sin(this.yaw) * cosPitch, -Math.sin(this.pitch), Math.cos(this.yaw) * cosPitch);
    base.addScaledVector(this._forward, -0.03);
    base.y += this.eyeOffset.y;

    if (!this.eyeInitialized) {
      this.eye.copy(base);
      this.eyeInitialized = true;
    } else {
      // acompanha o osso com amortecimento bem curto: só o suficiente para
      // tirar o tremor do esqueleto, sem atrasar a visão (em 1ª pessoa o
      // atraso aparece como "câmera solta" quando se corre)
      this.eye.lerp(base, 1 - Math.exp(-45 * dt));
    }

    // head bob: passos + gravidade (na Lua o passo é mais lento e mais alto)
    const walking = Math.min(1, Math.max(0, speedRatio));
    this.bobAmount += (walking - this.bobAmount) * (1 - Math.exp(-6 * dt));
    this.bobPhase += dt * (5.2 + 3.4 * walking) * Math.max(0.35, this.bobAmount);
    const bobY = Math.sin(this.bobPhase * 2) * 0.022 * this.bobAmount;
    const bobX = Math.cos(this.bobPhase) * 0.016 * this.bobAmount;

    // impacto de aterrissagem (mergulho) decai rápido
    this.impact *= Math.exp(-8 * dt);

    const side = this._dir.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this._cameraPosition
      .copy(this.eye)
      .addScaledVector(side, bobX)
      .setY(this.eye.y + bobY - this.impact * 0.09);

    // não atravessa o terreno
    const groundY = this.terrain.heightAt(this._cameraPosition.x, this._cameraPosition.z) + 0.28;
    if (this._cameraPosition.y < groundY) this._cameraPosition.y = groundY;

    // a câmera gruda no olho: em 1ª pessoa qualquer amortecimento extra vira
    // atraso visível (a cabeça já é amortecida em `this.eye`)
    this.camera.position.copy(this._cameraPosition);
    this.initialized = true;

    this._lookTarget.copy(this.camera.position).addScaledVector(this._forward, 5);
    this.camera.lookAt(this._lookTarget);

    const targetFov = this.baseFov.first + 6 * THREE.MathUtils.clamp(speedRatio, 0, 1);
    this._applyFov(dt, targetFov);
  }

  // ------------------------------------------------------------ 3ª pessoa

  _updateThirdPerson(dt, playerPosition, speedRatio) {
    // ponto de interesse: um pouco acima do peito
    this._desired.set(
      playerPosition.x,
      playerPosition.y + this.targetHeight * 0.68,
      playerPosition.z,
    );

    const firstFrame = !this.initialized;
    if (firstFrame) {
      this.smoothedTarget.copy(this._desired);
      this.smoothedDistance = this.distance;
      this.initialized = true;
    }

    // suavização da posição seguida
    this.smoothedTarget.lerp(this._desired, 1 - Math.exp(-11 * dt));

    // direção do alvo para a câmera
    const cosPitch = Math.cos(this.pitch);
    this._dir.set(-Math.sin(this.yaw) * cosPitch, Math.sin(this.pitch), -Math.cos(this.yaw) * cosPitch);

    // colisão ao longo do boom
    const allowed = this._computeAllowedDistance(this.smoothedTarget, this._dir, this.distance);
    const smoothRate = allowed < this.smoothedDistance ? 26 : 5;
    this.smoothedDistance += (allowed - this.smoothedDistance) * (1 - Math.exp(-smoothRate * dt));

    // impacto de aterrissagem decai rápido
    this.landingOffset *= Math.exp(-9 * dt);

    const cameraPosition = this._cameraPosition
      .copy(this.smoothedTarget)
      .addScaledVector(this._dir, this.smoothedDistance);

    // nunca abaixo do terreno + margem
    const groundY = this.terrain.heightAt(cameraPosition.x, cameraPosition.z) + 0.55;
    if (cameraPosition.y < groundY) cameraPosition.y = groundY;
    cameraPosition.y -= this.landingOffset;

    if (firstFrame) {
      this.camera.position.copy(cameraPosition);
    } else {
      this.camera.position.lerp(cameraPosition, 1 - Math.exp(-18 * dt));
    }
    this.camera.lookAt(
      this.smoothedTarget.x,
      this.smoothedTarget.y + this.landingOffset * 0.4,
      this.smoothedTarget.z,
    );

    const targetFov = this.baseFov.third + 9 * THREE.MathUtils.clamp(speedRatio, 0, 1);
    this._applyFov(dt, targetFov);
  }

  _applyFov(dt, targetFov) {
    if (Math.abs(this.camera.fov - targetFov) > 0.01) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-4 * dt));
      this.camera.updateProjectionMatrix();
    }
  }

  /** Distância máxima do boom antes de bater no terreno. */
  _computeAllowedDistance(target, dir, distance) {
    const steps = 10;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = target.x + dir.x * distance * t;
      const y = target.y + dir.y * distance * t;
      const z = target.z + dir.z * distance * t;
      const ground = this.terrain.heightAt(x, z) + 0.45;

      if (y < ground) {
        return Math.max(this.minDistance, distance * t - 0.45);
      }
    }
    return distance;
  }
}

/** Nome antigo mantido para compatibilidade (3ª pessoa é um modo dele). */
export const ThirdPersonCamera = CameraRig;
