import * as THREE from 'three';
import { ModelRig, loadCharacter } from './model-loader.js';
import { PlaceholderRig } from './placeholder.js';
import { clamp, dampAngle } from './utils.js';

/**
 * Personagem jogável.
 *
 * - Movimento relativo à câmera (WASD/setas), aceleração suave, corrida com Shift.
 * - Pulo com gravidade, buffer de pulo e "coyote time".
 * - A posição Y é sempre a altura exata do terreno nos pés (`terrain.getHeight`),
 *   com colagem ao solo ao descer encostas para não "flutuar".
 * - Máquina de estados simples (idle / walk / run / jump / fall / land) que troca
 *   os clipes do rig com crossfade e sincroniza a velocidade da animação com a
 *   velocidade real de deslocamento.
 */
export class Player {
  /**
   * @param {{scene: THREE.Scene, terrain: import('./terrain.js').ProceduralTerrain, input: import('./input.js').Input, cameraRig: import('./camera.js').FollowCamera, config: object}} deps
   */
  constructor({ scene, terrain, input, cameraRig, config }) {
    this.terrain = terrain;
    this.input = input;
    this.cameraRig = cameraRig;
    this.config = config;
    this.params = config.player;
    this.world = config.world;

    this.root = new THREE.Group();
    this.root.name = 'player';
    scene.add(this.root);

    /** Posição dos pés no mundo. */
    this.position = new THREE.Vector3(0, terrain.getHeight(0, 0), 0);
    this.velocity = new THREE.Vector3(); // horizontal (x, z)
    this.verticalVelocity = 0;
    this.yaw = Math.PI; // olhando para -Z (de costas para a câmera inicial)
    this.grounded = true;
    this.running = false;
    this.speed = 0;
    this.state = 'idle';

    this._landTimer = 0;
    this._jumpBuffer = 0;
    this._coyote = 0;
    this._justJumped = false;
    this._previewTimer = 0;

    /** @type {ModelRig|PlaceholderRig|null} */
    this.rig = null;
    /** Informações para o HUD. */
    this.modelInfo = null;

    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._wish = new THREE.Vector3();
  }

  /**
   * Carrega o modelo (via manifesto) ou cria o substituto. Nunca lança: em caso
   * de falha o personagem substituto entra no lugar e o motivo vai para o HUD.
   * @param {(progress: number|null, text: string) => void} [onProgress]
   */
  async load(onProgress) {
    const manifest = await this._fetchManifest();
    if (manifest?.available) {
      try {
        onProgress?.(null, `Carregando ${manifest.file.split('/').pop()}…`);
        const model = await loadCharacter(manifest, {
          targetHeight: this.params.targetHeight,
          yawOffset: this.params.yawOffset,
          dracoPath: new URL(this.config.assets.draco, document.baseURI).href,
          onProgress: (loaded, total) => onProgress?.(total ? loaded / total : null, null),
        });
        this.rig = new ModelRig(model, { fade: this.config.animation.fade });
        this.modelInfo = {
          placeholder: false,
          file: manifest.file,
          format: model.format,
          clips: this.rig.clipNames,
          mapping: this.rig.mapping,
        };
        return this.modelInfo;
      } catch (error) {
        console.error('[player] Falha ao carregar o modelo — usando personagem substituto.', error);
        this._usePlaceholder(`Falha ao carregar ${manifest.file}: ${error?.message ?? error}`);
        return this.modelInfo;
      }
    }
    this._usePlaceholder(manifest?.reason ?? 'manifest.json ausente — rode `npm run prepare:model`.');
    return this.modelInfo;
  }

  async _fetchManifest() {
    try {
      const response = await fetch(new URL(this.config.assets.manifest, document.baseURI).href, { cache: 'no-store' });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  }

  _usePlaceholder(reason) {
    this.rig = new PlaceholderRig();
    this.modelInfo = { placeholder: true, file: null, format: null, clips: [], mapping: this.rig.mapping, reason };
  }

  /** Chamado pelo main depois de `load()`. */
  attach() {
    this.root.add(this.rig.root);
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yaw;
    this.rig.play('idle', { timeScale: 1 });
  }

  /** Velocidade de referência do clipe usado (para sincronizar a animação). */
  _timeScaleFor(state) {
    const reference = state === 'run' ? this.params.runSpeed : this.params.walkSpeed;
    return clamp(this.speed / reference, 0.75, 1.6);
  }

  update(dt) {
    const { input, params: P, terrain } = this;
    this._updateMovement(dt);
    this._updateVertical(dt, terrain);
    this._updateAnimation(dt);
  }

  _updateMovement(dt) {
    const { input, params: P } = this;
    const axis = input.axis;
    const wantRun = input.run;

    // Direções no plano, relativas ao yaw da câmera.
    const yaw = this.cameraRig.yaw;
    this._forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    this._right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    this._wish.set(0, 0, 0).addScaledVector(this._forward, axis.z).addScaledVector(this._right, axis.x);
    const moving = this._wish.lengthSq() > 0;
    if (moving) this._wish.normalize();

    const maxSpeed = wantRun ? P.runSpeed : P.walkSpeed;
    const k = 1 - Math.exp(-(moving ? P.acceleration : P.deceleration) * dt);
    this.velocity.x += (this._wish.x * maxSpeed - this.velocity.x) * k;
    this.velocity.z += (this._wish.z * maxSpeed - this.velocity.z) * k;
    if (Math.abs(this.velocity.x) < 1e-3) this.velocity.x = 0;
    if (Math.abs(this.velocity.z) < 1e-3) this.velocity.z = 0;

    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.running = wantRun && moving;

    // Limites do mundo
    const limit = this.world.size / 2 - 4;
    this.position.x = clamp(this.position.x + this.velocity.x * dt, -limit, limit);
    this.position.z = clamp(this.position.z + this.velocity.z * dt, -limit, limit);

    // Gira suavemente para a direção do movimento (modelo "olha" para +Z local)
    if (this.speed > 0.3) {
      const targetYaw = Math.atan2(this.velocity.x, this.velocity.z);
      this.yaw = dampAngle(this.yaw, targetYaw, P.turnSpeed, dt);
    }
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yaw;
  }

  _updateVertical(dt, terrain) {
    const { input, params: P } = this;

    // buffer de pulo: registra a intenção e mantém por alguns ms
    if (input.consumeJump()) this._jumpBuffer = P.jumpBuffer;
    else this._jumpBuffer = Math.max(0, this._jumpBuffer - dt);

    const wasGrounded = this.grounded;
    const canJump = wasGrounded || this._coyote > 0;
    if (this._jumpBuffer > 0 && canJump) {
      this.verticalVelocity = P.jumpSpeed;
      this.grounded = false;
      this._coyote = 0;
      this._jumpBuffer = 0;
      this._justJumped = true;
      this._landTimer = 0;
    } else {
      this._justJumped = false;
    }

    this.verticalVelocity -= P.gravity * dt;
    this.position.y += this.verticalVelocity * dt;

    const ground = terrain.getHeight(this.position.x, this.position.z);
    if (this.position.y <= ground) {
      // tocou o chão
      if (!wasGrounded && this.verticalVelocity < -2) this._landTimer = this.config.animation.landLock;
      this.position.y = ground;
      this.verticalVelocity = 0;
      this.grounded = true;
      this._coyote = P.coyoteTime;
    } else if (wasGrounded && !this._justJumped && this.verticalVelocity <= 0 && this.position.y - ground < P.groundSnap) {
      // descendo uma encosta: gruda no solo em vez de "quicar"
      this.position.y = ground;
      this.verticalVelocity = 0;
      this.grounded = true;
      this._coyote = P.coyoteTime;
    } else {
      // no ar
      if (wasGrounded && !this._justJumped) this._coyote = P.coyoteTime;
      this.grounded = false;
      this._coyote = Math.max(0, this._coyote - dt);
    }
    this.root.position.y = this.position.y;
  }

  _updateAnimation(dt) {
    const rig = this.rig;
    if (!rig) return;

    // Pré-visualização de clipes brutos (teclas 1–9, 0 = 10º)
    const digit = this.input.takeDigit();
    if (digit !== null && !rig.isPlaceholder) {
      if (rig.playClipIndex(digit === 0 ? 9 : digit - 1)) {
        this._previewTimer = 4;
        this.state = 'preview';
      }
    }

    if (this._previewTimer > 0) {
      this._previewTimer -= dt;
      rig.update(dt, this._ctx());
      return;
    }

    let desired;
    if (!this.grounded) {
      desired = this.verticalVelocity > 0.5 || this._justJumped ? 'jump' : 'fall';
    } else if (this._landTimer > 0) {
      this._landTimer -= dt;
      desired = 'land';
    } else {
      desired = this.speed > 0.15 ? (this.running ? 'run' : 'walk') : 'idle';
    }

    const resolved = rig.resolve(desired);
    if (!resolved) {
      if (desired === 'land') this._landTimer = 0; // modelo sem clipe de aterrissagem
    } else if (resolved !== this.state) {
      const once = desired === 'jump' || desired === 'land';
      rig.play(resolved, { once, timeScale: once ? 1 : this._timeScaleFor(resolved) });
      this.state = resolved;
    } else if (desired === 'walk' || desired === 'run') {
      rig.setTimeScale(this._timeScaleFor(resolved));
    }

    rig.update(dt, this._ctx());
  }

  _ctx() {
    return { speed: this.speed, grounded: this.grounded, running: this.running };
  }
}
