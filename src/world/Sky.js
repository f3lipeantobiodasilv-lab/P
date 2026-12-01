/**
 * ============================================================
 *  Céu procedimental (gradiente + halo do sol)
 * ============================================================
 *
 * Uma esfera invertida com shader simples: barato, sem texturas e sempre
 * coerente com a direção da luz direcional.
 */

import * as THREE from 'three';

const vertexShader = /* glsl */ `
  varying vec3 vWorldPosition;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  varying vec3 vWorldPosition;

  void main() {
    vec3 dir = normalize(vWorldPosition);

    // gradiente vertical
    float h = clamp(dir.y, -1.0, 1.0);
    vec3 sky = mix(uHorizonColor, uZenithColor, pow(clamp(h, 0.0, 1.0), 0.55));
    sky = mix(uGroundColor, sky, smoothstep(-0.12, 0.02, h));

    // halo do sol
    float sunAmount = max(dot(dir, normalize(uSunDirection)), 0.0);
    sky += uSunColor * pow(sunAmount, 220.0) * 1.4;             // disco
    sky += uSunColor * pow(sunAmount, 6.0) * 0.16;               // brilho amplo

    gl_FragColor = vec4(sky, 1.0);
    #include <colorspace_fragment>
  }
`;

export function createSky({ sunDirection }) {
  const geometry = new THREE.SphereGeometry(1200, 32, 20);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uZenithColor: { value: new THREE.Color('#2a5b9e') },
      uHorizonColor: { value: new THREE.Color('#b9d2ea') },
      uGroundColor: { value: new THREE.Color('#8ea3b4') },
      uSunDirection: { value: sunDirection.clone().normalize() },
      uSunColor: { value: new THREE.Color('#fff4d6') },
    },
    vertexShader,
    fragmentShader,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}
