/**
 * ============================================================
 *  Câmera em terceira pessoa
 * ============================================================
 *
 * - Órbita com mouse (yaw/pitch) e zoom com scroll.
 * - Segue o personagem com amortecimento (não é "cola" dura).
 * - Colide com o terreno: se o boom bater numa encosta, a câmera se
 *   aproxima em vez de atravessar o chão.
 * - FOV abre levemente ao correr (sensação de velocidade).
 */

import * as THREE from 'three';

export class ThirdPersonCamera {
  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {object} options
   * @param {import('../world/Terrain.js').Terrain} options.terrain
   * @param {number} [options.targetHeight] altura do personagem (m)
   */
  constructor(camera, { terrain, targetHeight = 2.2 }) {
    this.camera = camera;
    this.terrain = terrain;
    this.targetHeight = targetHeight;

    this.yaw = 0; // 0 = olhando para +Z (mesma direção do modelo)
    this.pitch = 0.22;
    this.distance = 6.4;
    this.minDistance = 2.4;
    this.maxDistance = 13;
    this.sensitivity = 0.0026;
    this.baseFov = 58;

    this.smoothedTarget = new THREE.Vector3();
    this.smoothedDistance = this.distance;
    this.landingOffset = 0;
    this.initialized = false;

    this._desired = new THREE.Vector3();
    this._cameraPosition = new THREE.Vector3();
    this._dir = new THREE.Vector3();
  }

  /** Aplica o movimento do mouse (pointer lock ou arrasto). */
  look(dx, dy) {
    this.yaw -= dx * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * this.sensitivity * 0.85, -0.32, 1.15);

    // mantém o yaw num intervalo pequeno (evita perda de precisão)
    this.yaw = THREE.MathUtils.euclideanModulo(this.yaw + Math.PI, Math.PI * 2) - Math.PI;
  }

  /** Zoom com o scroll. */
  zoom(steps) {
    this.distance = THREE.MathUtils.clamp(this.distance + steps * 0.55, this.minDistance, this.maxDistance);
  }

  /** Pequena "batida" de câmera ao aterrissar. */
  addImpact(amount) {
    this.landingOffset = Math.min(0.14, this.landingOffset + amount * 0.14);
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} playerPosition pés do personagem
   * @param {number} speedRatio 0 (parado) … 1 (correndo)
   */
  update(dt, playerPosition, speedRatio = 0) {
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

    // FOV dinâmico
    const targetFov = this.baseFov + 9 * THREE.MathUtils.clamp(speedRatio, 0, 1);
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
