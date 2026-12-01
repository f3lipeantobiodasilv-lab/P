import * as THREE from 'three';
import { mulberry32 } from './noise.js';

/**
 * Espalha pedras e pinheiros low-poly pelo terreno (InstancedMesh).
 * Apenas decoração — não participam da colisão. A colocação usa a mesma altura
 * e normal do terreno, e evita água, encostas íngremes e a área de spawn.
 */
export function scatterProps(terrain, config, { rockCount = 110, treeCount = 90 } = {}) {
  const group = new THREE.Group();
  group.name = 'props';

  const { world, colors } = config;
  const random = mulberry32((world.seed ^ 0x7f4a7c15) >>> 0);
  const limit = world.size / 2 - 6;
  const spawnClear = world.plateau.radius + 8;

  const normal = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();

  /** Sorteia posições até achar uma válida (ou esgotar as tentativas). */
  function* sample(count, accept) {
    let placed = 0;
    let attempts = 0;
    while (placed < count && attempts++ < count * 40) {
      const x = (random() * 2 - 1) * limit;
      const z = (random() * 2 - 1) * limit;
      if (Math.hypot(x, z) < spawnClear) continue;
      const height = terrain.getHeight(x, z);
      const normalY = terrain.getNormal(x, z, normal).y;
      if (!accept(height, normalY)) continue;
      yield { x, z, height, normalY };
      placed++;
    }
  }

  // ---- Pedras ----
  const rockGeometry = new THREE.DodecahedronGeometry(1, 0);
  const rockMaterial = new THREE.MeshStandardMaterial({ color: colors.terrain.rock, roughness: 0.95, flatShading: true });
  const rocks = new THREE.InstancedMesh(rockGeometry, rockMaterial, rockCount);
  rocks.name = 'rocks';
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  let rockPlaced = 0;
  for (const spot of sample(rockCount, (h, ny) => h > world.waterLevel + 0.4 && ny > 0.35)) {
    const s = 0.35 + random() * 1.4;
    scale.set(s * (0.8 + random() * 0.5), s * (0.55 + random() * 0.5), s * (0.8 + random() * 0.5));
    euler.set(random() * Math.PI, random() * Math.PI, random() * Math.PI);
    quaternion.setFromEuler(euler);
    position.set(spot.x, spot.height - scale.y * 0.3, spot.z);
    matrix.compose(position, quaternion, scale);
    rocks.setMatrixAt(rockPlaced, matrix);
    color.setHSL(0.08, 0.06 + random() * 0.06, 0.38 + random() * 0.2);
    rocks.setColorAt(rockPlaced, color);
    rockPlaced++;
  }
  rocks.count = rockPlaced;
  rocks.instanceMatrix.needsUpdate = true;
  if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  group.add(rocks);

  // ---- Pinheiros (tronco + duas camadas de copa) ----
  const trunkGeometry = new THREE.CylinderGeometry(0.1, 0.17, 1.5, 7);
  trunkGeometry.translate(0, 0.75, 0);
  const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.9 });

  const canopyLowerGeometry = new THREE.ConeGeometry(1.0, 2.3, 8);
  canopyLowerGeometry.translate(0, 2.2, 0);
  const canopyUpperGeometry = new THREE.ConeGeometry(0.7, 1.8, 8);
  canopyUpperGeometry.translate(0, 3.5, 0);
  const canopyMaterial = new THREE.MeshStandardMaterial({ color: 0x2f6b3a, roughness: 0.85, flatShading: true });

  const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, treeCount);
  const canopyLower = new THREE.InstancedMesh(canopyLowerGeometry, canopyMaterial, treeCount);
  const canopyUpper = new THREE.InstancedMesh(canopyUpperGeometry, canopyMaterial, treeCount);
  const treeMeshes = [trunks, canopyLower, canopyUpper];
  for (const m of treeMeshes) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  trunks.name = 'tree-trunks';
  canopyLower.name = 'tree-canopy-lower';
  canopyUpper.name = 'tree-canopy-upper';

  let treePlaced = 0;
  for (const spot of sample(
    treeCount,
    (h, ny) => h > world.waterLevel + 1.2 && h < world.snowLine - 2.5 && ny > 0.86,
  )) {
    const s = 0.8 + random() * 0.9;
    scale.set(s, s * (0.9 + random() * 0.3), s);
    euler.set(0, random() * Math.PI * 2, 0);
    quaternion.setFromEuler(euler);
    position.set(spot.x, spot.height - 0.08, spot.z);
    matrix.compose(position, quaternion, scale);
    trunks.setMatrixAt(treePlaced, matrix);
    canopyLower.setMatrixAt(treePlaced, matrix);
    canopyUpper.setMatrixAt(treePlaced, matrix);
    color.setHSL(0.33 + random() * 0.05, 0.38 + random() * 0.15, 0.26 + random() * 0.1);
    canopyLower.setColorAt(treePlaced, color);
    canopyUpper.setColorAt(treePlaced, color.clone().offsetHSL(0, 0, 0.04));
    treePlaced++;
  }
  for (const m of treeMeshes) {
    m.count = treePlaced;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    group.add(m);
  }

  group.userData.counts = { rocks: rockPlaced, trees: treePlaced };
  return group;
}
