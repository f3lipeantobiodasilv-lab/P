import * as THREE from 'three';
import { CONFIG } from './config.js';
import { createHeightField, createTerrainColoring, ProceduralTerrain } from './terrain.js';
import { createEnvironment } from './environment.js';
import { scatterProps } from './props.js';
import { Input } from './input.js';
import { FollowCamera } from './camera.js';
import { Player } from './player.js';
import { Hud } from './hud.js';

/**
 * Bootstrap da cena: renderer, terreno procedural, ambiente, adereços, jogador,
 * câmera e loop de renderização.
 */
async function main() {
  const hud = new Hud();
  const app = document.getElementById('app');

  // ---- Renderer ----
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 1500);

  // ---- Terreno procedural ----
  hud.setLoading(null, 'Gerando heightmap (ruído simplex)…');
  await nextFrame();
  const { world, colors } = CONFIG;
  const heightAt = createHeightField(world);
  const colorAt = createTerrainColoring(world, colors.terrain, world.seed);
  const terrain = new ProceduralTerrain({ size: world.size, segments: world.segments, heightAt, colorAt });
  scene.add(terrain.mesh);

  // ---- Ambiente (céu, névoa, luzes, água) e adereços ----
  hud.setLoading(null, 'Iluminando a cena…');
  await nextFrame();
  const environment = createEnvironment(scene, CONFIG);
  scene.add(scatterProps(terrain, CONFIG));

  // ---- Entrada, câmera e jogador ----
  const input = new Input();
  const cameraRig = new FollowCamera(camera, renderer.domElement, CONFIG.camera);
  const player = new Player({ scene, terrain, input, cameraRig, config: CONFIG });

  hud.setLoading(null, 'Carregando personagem…');
  const info = await player.load((progress, text) => hud.setLoading(progress, text));
  player.attach();
  hud.setModelInfo(info);

  // Enquadra a câmera imediatamente atrás do personagem.
  cameraRig.snapTo(player.position, terrain);
  hud.setLoading(1, 'Pronto');
  hud.hideLoading();

  // ---- Loop ----
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.05);
    player.update(dt);
    cameraRig.update(dt, player.position, terrain, input.turnAxis);
    environment.update(camera, player.position);
    hud.setStats(player.state, player.speed, player.position, dt);
    renderer.render(scene, camera);
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

main().catch((error) => {
  console.error(error);
  const hud = new Hud();
  hud.showError(`Erro ao iniciar a cena: ${error?.message ?? error}`);
});
