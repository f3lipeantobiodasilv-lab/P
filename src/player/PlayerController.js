/**
 * ============================================================
 *  Controlador do jogador (movimento + colisão com o terreno)
 * ============================================================
 *
 * - Movimento relativo à câmera (WASD/setas), com aceleração/desaceleração.
 * - Salto com gravidade, "coyote time" e buffer de comando (game feel).
 * - Toda a física (gravidade, velocidade, impulso do salto, atrito) vem de um
 *   PERFIL DE PLANETA (src/world/planets.js): trocar de planeta muda o salto,
 *   o peso e a sensação de caminhada sem tocar neste arquivo.
 * - O personagem é mantido sempre na superfície: a altura do terreno é
 *   consultada na mesma grade usada para gerar a malha, então ele não
 *   atravessa o chão nem flutua.
 * - Encostas muito íngremes funcionam como parede.
 */

import * as THREE from 'three';

const TAU = Math.PI * 2;

export const PLAYER_CONFIG = {
  walkSpeed: 2.5, // m/s
  runSpeed: 5.8, // m/s
  groundAcceleration: 30, // m/s²
  groundDeceleration: 26, // m/s² (freada no chão; baixo = escorrega)
  airAcceleration: 9, // m/s²
  jumpSpeed: 6.8, // m/s (≈1,15 m de altura)
  gravity: 20, // m/s²
  maxFallSpeed: 45, // m/s
  turnSpeed: 14, // suavização da rotação do modelo
  coyoteTime: 0.12, // s de tolerância após sair do chão
  jumpBufferTime: 0.16, // s de antecedência aceita no comando de pulo
  groundSnap: 0.34, // m de "cola" no chão ao descer encostas
  stepHeight: 0.45, // m de degrau/altura máxima subida de uma vez
  slopeBlock: 0.55, // 1 - normal.y (≈63°) acima disso = parede
  runThreshold: 3.2, // m/s a partir do qual a animação vira "Run"
};

export class PlayerController {
  /**
   * @param {object} options
   * @param {THREE.Object3D} options.visual grupo que contém o modelo do astronauta
   * @param {import('../world/Terrain.js').Terrain} options.terrain
   */
  constructor({ visual, terrain, profile = null }) {
    this.visual = visual;
    this.terrain = terrain;
    this.config = { ...PLAYER_CONFIG };
    this.profile = null;
    if (profile) this.setProfile(profile);

    this.position = new THREE.Vector3(0, terrain.heightAt(0, 0), 0);
    this.velocity = new THREE.Vector3();
    this.facing = 0; // radianos (modelo olha para +Z)

    this.grounded = true;
    this.coyoteTimer = this.config.coyoteTime;
    this.jumpBufferTimer = 0;

    this.justLanded = false;
    this.landingImpact = 0;
    this.justJumped = false;

    this._normal = new THREE.Vector3();
    this._syncVisual();
  }

  /**
   * Aplica um perfil de planeta (gravidade, salto, velocidades, atrito).
   * @param {ReturnType<import('../world/planets.js').gravityProfile>} profile
   */
  setProfile(profile) {
    this.profile = profile;
    Object.assign(this.config, {
      gravity: profile.gravity,
      jumpSpeed: profile.jumpVelocity,
      walkSpeed: profile.walkSpeed,
      runSpeed: profile.runSpeed,
      groundAcceleration: profile.groundAcceleration,
      groundDeceleration: profile.groundDeceleration,
      airAcceleration: profile.airAcceleration,
      maxFallSpeed: profile.maxFallSpeed,
      runThreshold: profile.runThreshold,
    });
    return this;
  }

  /** Força o personagem a olhar para um ângulo (usado na 1ª pessoa). */
  faceDirection(yaw) {
    this.facing = yaw;
    this.visual.rotation.y = yaw;
  }

  /** Velocidade horizontal (m/s). */
  get horizontalSpeed() {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  get isMoving() {
    return this.horizontalSpeed > 0.15;
  }

  /** Volta ao centro do mapa. */
  respawn() {
    this.position.set(0, this.terrain.heightAt(0, 0), 0);
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.facing = 0;
    this._syncVisual();
  }

  /**
   * Um passo de simulação.
   * @param {number} dt delta em segundos
   * @param {import('../core/Input.js').Input} input
   * @param {number} cameraYaw orientação horizontal da câmera (rad)
   */
  update(dt, input, cameraYaw) {
    const config = this.config;
    this.justLanded = false;
    this.justJumped = false;

    // ---------------------------------------------------- direção desejada
    const axis = input.getMoveAxis();
    const forwardX = Math.sin(cameraYaw);
    const forwardZ = Math.cos(cameraYaw);
    const rightX = -Math.cos(cameraYaw);
    const rightZ = Math.sin(cameraYaw);

    let dirX = forwardX * axis.y + rightX * axis.x;
    let dirZ = forwardZ * axis.y + rightZ * axis.x;
    const dirLength = Math.hypot(dirX, dirZ);
    if (dirLength > 1) {
      dirX /= dirLength;
      dirZ /= dirLength;
    }

    const targetSpeed = (input.isRunning ? config.runSpeed : config.walkSpeed) * Math.min(1, dirLength);
    const targetX = dirX * targetSpeed;
    const targetZ = dirZ * targetSpeed;

    // ------------------------------------------------- aceleração horizontal
    const wantsToMove = dirLength > 0.01;
    const acceleration = this.grounded
      ? wantsToMove
        ? config.groundAcceleration
        : config.groundDeceleration
      : config.airAcceleration;
    const diffX = targetX - this.velocity.x;
    const diffZ = targetZ - this.velocity.z;
    const diffLength = Math.hypot(diffX, diffZ);
    const maxDelta = acceleration * dt;

    if (diffLength > 1e-5) {
      const k = Math.min(1, maxDelta / diffLength);
      this.velocity.x += diffX * k;
      this.velocity.z += diffZ * k;
    } else {
      this.velocity.x = targetX;
      this.velocity.z = targetZ;
    }

    // --------------------------------------------------------------- salto
    if (input.wasPressed('Space')) this.jumpBufferTimer = config.jumpBufferTime;
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);

    if (this.jumpBufferTimer > 0 && (this.grounded || this.coyoteTimer > 0)) {
      this.velocity.y = config.jumpSpeed;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.justJumped = true;
    }

    // ------------------------------------------------- movimento horizontal
    this._moveHorizontal(dt);

    // -------------------------------------------------------- vertical/gravidade
    this.velocity.y = Math.max(this.velocity.y - config.gravity * dt, -config.maxFallSpeed);
    this.position.y += this.velocity.y * dt;

    this._resolveGround(dt);

    // ------------------------------------------------------------- rotação
    // Na 1ª pessoa o Game trava o corpo na direção da câmera (faceDirection),
    // então aqui a rotação automática é desligada.
    if (this.lockFacing) {
      this.facing = cameraYaw;
    } else if (this.horizontalSpeed > 0.2) {
      const targetFacing = Math.atan2(this.velocity.x, this.velocity.z);
      const delta = ((targetFacing - this.facing + Math.PI) % TAU) - Math.PI;
      const smoothing = 1 - Math.exp(-config.turnSpeed * dt);
      this.facing += (delta < -Math.PI ? delta + TAU : delta) * smoothing;
    }

    this._syncVisual();

    // limites do mundo
    const limit = this.terrain.half - 3;
    this.position.x = THREE.MathUtils.clamp(this.position.x, -limit, limit);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -limit, limit);
  }

  /**
   * Anda no plano, respeitando paredes e encostas acima do limite.
   * Quando o caminho é íngreme demais, o personagem ESCORREGA pela encosta
   * (remove a componente "morro acima") em vez de travar no lugar.
   */
  _moveHorizontal(dt) {
    const { terrain, config } = this;
    if (this.velocity.x === 0 && this.velocity.z === 0) return;

    const nextX = this.position.x + this.velocity.x * dt;
    const nextZ = this.position.z + this.velocity.z * dt;

    const currentGround = terrain.heightAt(this.position.x, this.position.z);
    const nextGround = terrain.heightAt(nextX, nextZ);
    const climb = nextGround - Math.max(currentGround, this.position.y);

    const blocked =
      this.grounded &&
      climb > 0.005 &&
      (climb > config.stepHeight || terrain.slopeAt(nextX, nextZ) > config.slopeBlock);

    if (!blocked) {
      this.position.x = nextX;
      this.position.z = nextZ;
      return;
    }

    // --- deslizamento: anula a componente da velocidade que sobe o morro
    const normal = terrain.normalAt(nextX, nextZ, this._normal);
    const upX = -normal.x;
    const upZ = -normal.z;
    const upLength = Math.hypot(upX, upZ);

    if (upLength > 1e-4) {
      const ux = upX / upLength;
      const uz = upZ / upLength;
      const along = this.velocity.x * ux + this.velocity.z * uz;
      if (along > 0) {
        this.velocity.x -= ux * along;
        this.velocity.z -= uz * along;
      }
    }

    // tenta o movimento residual (transversal à encosta), revalidando
    const slideX = this.position.x + this.velocity.x * dt;
    const slideZ = this.position.z + this.velocity.z * dt;
    const slideClimb = terrain.heightAt(slideX, slideZ) - Math.max(currentGround, this.position.y);

    if (slideClimb <= config.stepHeight && terrain.slopeAt(slideX, slideZ) <= config.slopeBlock) {
      this.position.x = slideX;
      this.position.z = slideZ;
    } else {
      // canto sem saída: perde velocidade
      this.velocity.x *= 0.2;
      this.velocity.z *= 0.2;
    }
  }

  /** Mantém os pés na altura do terreno (pouso + "cola" no chão). */
  _resolveGround(dt) {
    const { terrain, config } = this;
    const ground = terrain.heightAt(this.position.x, this.position.z);

    if (this.position.y <= ground) {
      if (!this.grounded) {
        this.justLanded = true;
        this.landingImpact = THREE.MathUtils.clamp(-this.velocity.y / 14, 0, 1);
      }
      this.position.y = ground;
      this.velocity.y = 0;
      this.grounded = true;
      this.coyoteTimer = config.coyoteTime;
      return;
    }

    if (this.grounded && this.velocity.y <= 0 && this.position.y - ground <= config.groundSnap) {
      // descendo uma encosta suave: gruda no chão em vez de "voar"
      this.position.y = ground;
      this.velocity.y = 0;
      this.coyoteTimer = config.coyoteTime;
      return;
    }

    this.grounded = false;
    this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
  }

  /** Aplica posição/rotação no grupo visual. */
  _syncVisual() {
    this.visual.position.copy(this.position);
    this.visual.rotation.y = this.facing;
  }

  /**
   * Estado de animação desejado para o frame atual.
   * @returns {{name: string, speed: number}}
   */
  getAnimationState() {
    const speed = this.horizontalSpeed;

    if (!this.grounded) {
      return {
        name: this.velocity.y > 0.8 ? 'Jump' : 'Fall',
        speed,
      };
    }

    if (speed < 0.25) return { name: 'Idle', speed };
    if (speed < this.config.runThreshold) return { name: 'Walk', speed };
    return { name: 'Run', speed };
  }
}
