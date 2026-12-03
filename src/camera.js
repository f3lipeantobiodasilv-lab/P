import * as THREE from 'three';
import { clamp } from './utils.js';

/**
 * Câmera orbital em terceira pessoa que segue um alvo (pés do personagem).
 *
 * Convenções: a câmera orbita em torno do alvo com `yaw`/`pitch`; com yaw = 0
 * ela fica atrás do personagem (em +Z) olhando para -Z. O movimento do jogador
 * é relativo a `yaw` (ver `Player`). A câmera nunca penetra o terreno: a
 * posição desejada é erguida até `terrainClearance` acima da superfície.
 */
export class FollowCamera {
  constructor(camera, domElement, config) {
    this.camera = camera;
    this.config = config;
    this.yaw = 0;
    this.pitch = config.pitch;
    this.distance = config.distance;

    this._target = new THREE.Vector3();
    this._lookAt = new THREE.Vector3();
    this._desired = new THREE.Vector3();
    this._lookTarget = new THREE.Vector3();
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;

    this._bind(domElement);
  }

  _bind(dom) {
    dom.addEventListener('pointerdown', (e) => {
      this._dragging = true;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      if (dom.setPointerCapture) dom.setPointerCapture(e.pointerId);
    });
    dom.addEventListener('pointermove', (e) => {
      if (!this._dragging) return;
      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      // arrastar para a direita → a vista gira para a direita
      this.yaw -= dx * this.config.sensitivity;
      this.pitch = clamp(this.pitch + dy * this.config.sensitivity, this.config.minPitch, this.config.maxPitch);
    });
    const end = () => {
      this._dragging = false;
    };
    dom.addEventListener('pointerup', end);
    dom.addEventListener('pointercancel', end);
    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.distance = clamp(this.distance + e.deltaY * 0.004, this.config.minDistance, this.config.maxDistance);
      },
      { passive: false },
    );
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Posiciona a câmera imediatamente (sem suavização) — usado na inicialização. */
  snapTo(target, terrain) {
    this._target.copy(target);
    this._computeDesired(terrain);
    this.camera.position.copy(this._desired);
    this._computeLook();
    this._lookAt.copy(this._lookTarget);
    this.camera.lookAt(this._lookAt);
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} target posição dos pés do personagem
   * @param {ProceduralTerrain} terrain
   * @param {number} [turnAxis] -1/0/+1 para girar via teclado (Q/E)
   */
  update(dt, target, terrain, turnAxis = 0) {
    if (turnAxis) this.yaw -= turnAxis * this.config.keyboardTurnSpeed * dt;

    const k = 1 - Math.exp(-this.config.smooth * dt);
    this._target.lerp(target, k);

    this._computeDesired(terrain);
    const minY = terrain.getHeight(this._desired.x, this._desired.z) + this.config.terrainClearance;
    if (this._desired.y < minY) this._desired.y = minY;

    this.camera.position.lerp(this._desired, k);

    this._computeLook();
    this._lookAt.lerp(this._lookTarget, k);
    this.camera.lookAt(this._lookAt);
  }

  _computeDesired(terrain) {
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    this._desired.set(
      this._target.x + Math.sin(this.yaw) * cp * this.distance,
      this._target.y + sp * this.distance + this.config.height,
      this._target.z + Math.cos(this.yaw) * cp * this.distance,
    );
  }

  _computeLook() {
    this._lookTarget.set(this._target.x, this._target.y + this.config.lookHeight, this._target.z);
  }
}
