import * as THREE from 'three';

const SKY_VERTEX = /* glsl */ `
  varying vec3 vWorldPosition;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uExponent;
  varying vec3 vWorldPosition;

  void main() {
    vec3 dir = normalize(vWorldPosition - cameraPosition);
    float h = dir.y;
    vec3 col = h >= 0.0
      ? mix(uHorizon, uTop, pow(h, uExponent))
      : mix(uHorizon, uGround, pow(-h, uExponent * 0.6));

    float sunDot = max(dot(dir, uSunDir), 0.0);
    col += uSunColor * (pow(sunDot, 350.0) * 1.6 + pow(sunDot, 6.0) * 0.12);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createSkyDome(sky, sunDir) {
  const geometry = new THREE.SphereGeometry(900, 32, 16);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: new THREE.Color(sky.top) },
      uHorizon: { value: new THREE.Color(sky.horizon) },
      uGround: { value: new THREE.Color(sky.ground) },
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color(sky.sun) },
      uExponent: { value: sky.exponent },
    },
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  return mesh;
}

function createWater(config) {
  const geometry = new THREE.PlaneGeometry(2400, 2400);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({
    color: config.colors.terrain.water,
    transparent: true,
    opacity: 0.78,
    roughness: 0.18,
    metalness: 0.05,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'water';
  mesh.position.y = config.world.waterLevel;
  return mesh;
}

/**
 * Céu, névoa, luzes e água. O sol projeta sombras numa área que acompanha o
 * personagem (mantém a resolução da sombra constante perto do jogador).
 */
export function createEnvironment(scene, config) {
  const { sky, fog, hemi, sun } = config.colors;
  const sunDir = new THREE.Vector3(...sun.direction).normalize();

  scene.background = new THREE.Color(sky.horizon);
  scene.fog = new THREE.Fog(new THREE.Color(sky.horizon), fog.near, fog.far);

  const skyMesh = createSkyDome(sky, sunDir);
  scene.add(skyMesh);

  const hemiLight = new THREE.HemisphereLight(hemi.sky, hemi.ground, hemi.intensity);
  hemiLight.name = 'hemi';
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(sun.color, sun.intensity);
  sunLight.name = 'sun';
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  const shadowCam = sunLight.shadow.camera;
  shadowCam.near = 1;
  shadowCam.far = 220;
  shadowCam.left = -sun.shadowExtent;
  shadowCam.right = sun.shadowExtent;
  shadowCam.top = sun.shadowExtent;
  shadowCam.bottom = -sun.shadowExtent;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.03;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const water = createWater(config);
  scene.add(water);

  return {
    skyMesh,
    hemiLight,
    sunLight,
    sunDir,
    water,

    /** Chamado a cada frame: o céu acompanha a câmera e o sol acompanha o foco. */
    update(camera, focus) {
      skyMesh.position.copy(camera.position);
      sunLight.position.copy(focus).addScaledVector(sunDir, 100);
      sunLight.target.position.copy(focus);
      sunLight.target.updateMatrixWorld();
    },
  };
}
