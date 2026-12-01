/**
 * ============================================================
 *  Game — monta e orquestra a cena
 * ============================================================
 *
 * Responsabilidades:
 *  - renderer, cena, câmera, luzes e céu;
 *  - terreno procedural + vegetação;
 *  - carregamento do astronauta, rig e máquina de animação;
 *  - loop principal (input → física → animação → câmera → render);
 *  - planeta atual (gravidade/peso/salto) e modo de câmera (1ª/3ª pessoa).
 */

import * as THREE from 'three';

// O modelo vive em public/models: o Vite serve em dev e copia no build.
const ASTRONAUT_URL = '/models/astronaut.glb';

import { Input } from './Input.js';
import { CameraRig } from './CameraRig.js';
import { Terrain } from '../world/Terrain.js';
import { createSky } from '../world/Sky.js';
import { createScatter } from '../world/Props.js';
import { loadAstronaut } from '../character/AstronautRig.js';
import { AnimationController } from '../character/AnimationController.js';
import { PlayerController, PLAYER_CONFIG } from '../player/PlayerController.js';
import { DEFAULT_PLANET, findPlanet, gravityProfile, nextPlanet } from '../world/planets.js';

// ---------------------------------------------------------------- constantes

const WORLD = {
  size: 280, // lado do terreno (m)
  segments: 220, // subdivisões por eixo
  seed: 20261201, // muda aqui para gerar outro mundo
  characterHeight: 1.78, // altura final do astronauta (m)
};

const SUN_DIRECTION = new THREE.Vector3(0.45, 0.8, 0.36).normalize();
const HORIZON_COLOR = new THREE.Color('#b7cfe8');

export class Game {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('../ui/HUD.js').HUD} hud
   */
  constructor(canvas, hud) {
    this.canvas = canvas;
    this.hud = hud;

    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.emoteTime = 0; // tempo restante do clipe de acenar

    // planeta define gravidade, peso, salto e ritmo da passada
    this.planet = findPlanet(DEFAULT_PLANET);
    this.profile = gravityProfile(this.planet);

    // posição mundial da cabeça (usada pela câmera em 1ª pessoa)
    this._headPosition = new THREE.Vector3();
    this.visorMeshes = [];

    this._fpsFrames = 0;
    this._fpsTime = 0;
    this._fps = 0;
    this._hudTimer = 0;

    this._ready = false;
  }

  // ------------------------------------------------------------------ setup

  async init() {
    this._setupRenderer();
    this._setupScene();

    // --- terreno
    this.hud.setProgress(0.06, 'Esculpindo o terreno…');
    await nextFrame();

    this.terrain = new Terrain({
      size: WORLD.size,
      segments: WORLD.segments,
      seed: WORLD.seed,
    });
    this.scene.add(this.terrain.mesh);

    // --- vegetação e rochas
    this.hud.setProgress(0.22, 'Espalhando pedras e pinheiros…');
    await nextFrame();

    this.scatter = createScatter(this.terrain, { seed: WORLD.seed, rockCount: 150, pineCount: 420 });
    this.scene.add(this.scatter);

    // --- astronauta
    this.hud.setProgress(0.34, 'Baixando o astronauta…');
    await nextFrame();

    const astronaut = await loadAstronaut(ASTRONAUT_URL, {
      dracoPath: '/draco/',
      targetHeight: WORLD.characterHeight,
      onProgress: (loaded, total) => {
        const fraction = total > 0 ? loaded / total : Math.min(0.95, loaded / (3 * 1024 * 1024));
        this.hud.setProgress(0.34 + fraction * 0.6, `Baixando o astronauta… ${Math.round(fraction * 100)}%`);
      },
    });

    this.rig = astronaut.rig;
    this.model = astronaut.model;
    this.characterHeight = astronaut.height;
    this.feetOffsetY = astronaut.feetOffsetY;

    // o modelo já vem escalado e com os pés na origem do grupo (loadAstronaut)
    this.visual = new THREE.Group();
    this.visual.name = 'player';
    this.visual.add(this.model);
    this.scene.add(this.visual);

    // a placa escura da viseira fica na frente dos olhos: some na 1ª pessoa
    this.model.traverse((object) => {
      if (!object.isMesh) return;
      const material = Array.isArray(object.material) ? object.material[0] : object.material;
      const vertices = object.geometry?.getAttribute('position')?.count ?? 0;
      if (!material?.map && vertices > 0 && vertices <= 16) {
        this.visorMeshes.push(object);
        object.userData.isVisor = true;
      }
    });

    // --- animação (usa clipes embutidos se existirem; senão, procedurais)
    this.anim = new AnimationController({
      root: this.model,
      rig: this.rig,
      embedded: astronaut.animations,
    });
    this.anim.setGait({
      strideScale: this.profile.strideScale,
      airTimeScale: this.profile.airTimeScale,
    });

    console.info(
      `[astronauta] ossos=${this.rig.bones.length} · malha=${astronaut.meshHeight.toFixed(2)}m ` +
        `(escala ${astronaut.scale.toFixed(2)}) · altura final=${astronaut.height.toFixed(2)}m · ` +
        `pés y=${astronaut.feetOffsetY.toFixed(2)} · clipes GLB=${astronaut.animations.length} · ` +
        `animação=${this.anim.summary}`,
    );

    // --- jogador + câmera
    this.player = new PlayerController({
      visual: this.visual,
      terrain: this.terrain,
      profile: this.profile,
    });

    // câmera começa em 1ª pessoa, exatamente na cabeça
    this.cameraRig = new CameraRig(this.camera, {
      terrain: this.terrain,
      targetHeight: astronaut.height,
      mode: 'first',
    });
    this._applyCameraMode();

    this.input = new Input(this.canvas);

    this.anim.setState('Idle', { fade: 0 });
    this.anim.update(0);

    // posiciona a câmera já no lugar certo (sem "viagem" no primeiro frame)
    this._updateHeadPosition();
    this.cameraRig.update(0.016, this.player.position, 0, this._headPosition);

    this.hud.setProgress(1, 'Pronto.');
    this.hud.setHint(this._planetHint());

    this.hud.updateStats({
      fps: 0,
      state: 'Idle',
      clips: this.anim.summary,
      speed: 0,
      altitude: this.player.position.y,
      grounded: true,
      model: `${astronaut.height.toFixed(2)} m · ${this.rig.bones.length} ossos`,
    });

    this._ready = true;
    return this;
  }

  _setupRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    window.addEventListener('resize', () => this._onResize());
  }

  _setupScene() {
    this.scene = new THREE.Scene();
    this.scene.background = HORIZON_COLOR.clone();
    this.scene.fog = new THREE.Fog(HORIZON_COLOR.clone(), 65, 300);

    this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 3000);
    this.camera.position.set(0, 6, -8);

    // céu com gradiente + sol
    this.sky = createSky({ sunDirection: SUN_DIRECTION });
    this.scene.add(this.sky);

    // Iluminação indireta: gera um cubemap a partir do próprio céu e o usa
    // como environment map. Sem isso, superfícies metálicas (a viseira do
    // astronauta) ficam pretas, pois não há nada para refletir.
    this._setupEnvironment();

    // luz ambiente (céu/terra)
    this.hemisphere = new THREE.HemisphereLight('#bcd6f2', '#3f4a35', 0.6);
    this.scene.add(this.hemisphere);

    // luz principal com sombras
    this.sun = new THREE.DirectionalLight('#fff3de', 2.5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 220;
    this.sun.shadow.camera.left = -38;
    this.sun.shadow.camera.right = 38;
    this.sun.shadow.camera.top = 38;
    this.sun.shadow.camera.bottom = -38;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.06;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  }

  /** Gera o environment map (IBL) a partir do domo do céu. */
  _setupEnvironment() {
    const skyScene = new THREE.Scene();
    const proxy = this.sky.clone(); // compartilha geometria/material
    skyScene.add(proxy);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileCubemapShader();

    // near/far precisam envolver o domo (raio 1200)
    this.environment = pmrem.fromScene(skyScene, 0.02, 1, 2000).texture;
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.75;

    pmrem.dispose();
  }

  // -------------------------------------------------------------------- loop

  /** Inicia o loop de renderização. */
  start() {
    if (!this._ready) throw new Error('Game.init() deve ser chamado antes de start().');
    this.clock.start();
    this.renderer.setAnimationLoop(this._tick);
    return this;
  }

  stop() {
    this.renderer.setAnimationLoop(null);
  }

  _tick = () => {
    // dt limitado: evita "teleporte" ao voltar de outra aba
    const dt = Math.min(this.clock.getDelta(), 1 / 20);
    this.elapsed += dt;

    this._handleInput(dt);
    this._updatePlayer(dt);
    this._updateAnimation(dt);
    this._updateCamera(dt);
    this._updateSun();
    this._updateHud(dt);

    this.input.endFrame();
    this.renderer.render(this.scene, this.camera);
  };

  _handleInput() {
    const mouse = this.input.takeMouseDelta();
    if (mouse.x !== 0 || mouse.y !== 0) this.cameraRig.look(mouse.x, mouse.y);

    const wheel = this.input.takeWheelDelta();
    if (wheel !== 0) this.cameraRig.zoom(wheel);

    if (this.input.wasPressed('KeyR')) this.player.respawn();
    if (this.input.wasPressed('KeyP')) this.hud.toggleDebug();
    if (this.input.wasPressed('KeyE')) this._startEmote();
    if (this.input.wasPressed('KeyV')) {
      this.cameraRig.toggle();
      this._applyCameraMode();
    }
    if (this.input.wasPressed('KeyG')) this._switchPlanet(nextPlanet(this.planet.id));
  }

  _updatePlayer(dt) {
    // na 1ª pessoa o corpo acompanha a câmera (não gira sozinho para onde anda)
    this.player.lockFacing = this.cameraRig.isFirstPerson;
    this.player.update(dt, this.input, this.cameraRig.yaw);
  }

  /** Ajusta o que depende do modo de câmera (viseira some na 1ª pessoa). */
  _applyCameraMode() {
    const firstPerson = this.cameraRig.isFirstPerson;
    for (const mesh of this.visorMeshes) mesh.visible = !firstPerson;
    this.hud.setCrosshairVisible(firstPerson);
  }

  /** Troca de planeta: recalcula física e ritmo das animações. */
  _switchPlanet(planet) {
    this.planet = planet;
    this.profile = gravityProfile(planet);

    this.player.setProfile(this.profile);
    this.anim.setGait({
      strideScale: this.profile.strideScale,
      airTimeScale: this.profile.airTimeScale,
    });
    if (this.hemisphere) this.hemisphere.color.set(planet.sky);

    this.hud.setHint(this._planetHint());
    return this.profile;
  }

  /** Texto de status do planeta (mostrado na tela). */
  _planetHint() {
    const p = this.profile;
    return (
      `${this.planet.name} · g ${this.planet.gravity.toFixed(2)} m/s² · ` +
      `peso ${p.weight.toFixed(0)} N · salto ${p.jumpHeight.toFixed(2)} m ` +
      `(${p.airTime.toFixed(2)} s no ar) · passada ${p.strideScale.toFixed(2)}×`
    );
  }

  /** Toca o clipe de acenar (tecla E), voltando ao estado natural depois. */
  _startEmote() {
    const wave = this.anim.states.get('Wave');
    if (!wave || this.emoteTime > 0) return;

    // só acena parado; em movimento o estado normal tem prioridade
    if (this.player.horizontalSpeed > 0.4 || !this.player.grounded) return;

    this.emoteTime = wave.clip.duration;
  }

  _updateAnimation(dt) {
    const state = this.player.getAnimationState();

    if (this.emoteTime > 0) {
      this.emoteTime -= dt;
      this.anim.setState('Wave', { fade: 0.15 });
      if (this.player.horizontalSpeed > 0.4 || !this.player.grounded) this.emoteTime = 0;
    } else {
      this.anim.setState(state.name, { fade: state.name === 'Jump' ? 0.1 : 0.2 });
      this.anim.syncLocomotion(state.speed);
    }

    this.anim.update(dt);

    // salto/queda usam o clipe "floating", que mantém o corpo ~0,5 m acima do
    // chão. A compensação devolve o corpo ao chão para o pulo seguir a física.
    this.model.position.y = this.feetOffsetY + this.anim.bodyOffset;
  }

  /** Posição mundial do osso da cabeça (para a câmera em 1ª pessoa). */
  _updateHeadPosition() {
    const head = this.rig?.joints?.head;
    if (head) head.getWorldPosition(this._headPosition);
    else this._headPosition.copy(this.player.position);
  }

  _updateCamera(dt) {
    if (this.player.justLanded) this.cameraRig.addImpact(this.player.landingImpact);
    const speedRatio = this.player.horizontalSpeed / PLAYER_CONFIG.runSpeed;
    this._updateHeadPosition();
    this.cameraRig.update(dt, this.player.position, speedRatio, this._headPosition);

    // o domo do céu acompanha a câmera (fica sempre ao redor do jogador)
    this.sky.position.copy(this.camera.position);
  }

  /** Mantém o volume de sombra do sol em volta do jogador. */
  _updateSun() {
    const p = this.player.position;
    this.sun.position.set(
      p.x + SUN_DIRECTION.x * 85,
      p.y + SUN_DIRECTION.y * 85,
      p.z + SUN_DIRECTION.z * 85,
    );
    this.sun.target.position.copy(p);
    this.sun.target.updateMatrixWorld();
  }

  _updateHud(dt) {
    this._fpsFrames++;
    this._fpsTime += dt;
    if (this._fpsTime >= 0.4) {
      this._fps = this._fpsFrames / this._fpsTime;
      this._fpsFrames = 0;
      this._fpsTime = 0;
    }

    this._hudTimer += dt;
    if (this._hudTimer < 0.15) return;
    this._hudTimer = 0;

    const state = this.player.getAnimationState();
    this.hud.updateStats({
      fps: this._fps,
      state: `${state.name}${this.player.grounded ? '' : ' (ar)'}`,
      clips: this.anim.summary,
      speed: this.player.horizontalSpeed,
      altitude: this.player.position.y,
      grounded: this.player.grounded,
      planet: `${this.planet.name} · ${this.profile.gravity.toFixed(1)} m/s² · ${this.cameraRig.isFirstPerson ? '1ª' : '3ª'} pessoa`,
      model: `${this.characterHeight.toFixed(2)} m · ${this.rig.bones.length} ossos`,
    });
  }

  _onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}

/** Aguarda o próximo frame (para o HUD conseguir repintar durante o load). */
function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}
