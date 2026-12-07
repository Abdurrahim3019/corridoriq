// Realist okean: güzgü əksi (planar reflection) + Gerstner dalğaları + köpük + işığın səpilməsi.
// three.js Water.js (MIT) əsasında genişləndirilib: dalğa yerdəyişməsi, irəli hərəkət, köpük, SSS.
import * as THREE from "three";

export const SWELL = [
  // istiqamət x, z · diklik · dalğa uzunluğu (m)
  [1.0, 0.3, 0.085, 170], [0.6, 1.0, 0.075, 96], [-0.4, 1.0, 0.06, 52], [1.0, -0.5, 0.045, 29], [-0.9, -0.2, 0.035, 15],
];

export function gerstner(x, z, t, amp = 1) {
  let dx = 0, dy = 0, dz = 0;
  for (const [ax, az, st, L] of SWELL) {
    const len = Math.hypot(ax, az), d0 = ax / len, d1 = az / len;
    const k = (2 * Math.PI) / L, c = Math.sqrt(9.8 / k), a = (st * amp) / k;
    const f = k * (d0 * x + d1 * z - c * t);
    dx += d0 * a * Math.cos(f); dy += a * Math.sin(f); dz += d1 * a * Math.cos(f);
  }
  return [dx, dy, dz];
}

// Kameraya yaxın sıx, üfüqə doğru seyrək polar tor (yaxın dalğalar hamar görünür)
export function polarGrid(rings = 230, segs = 384, rMin = 1.5, rMax = 22000) {
  const pos = [], idx = [];
  pos.push(0, 0, 0);
  const k = Math.pow(rMax / rMin, 1 / (rings - 1));
  for (let i = 0; i < rings; i++) {
    const r = rMin * Math.pow(k, i);
    for (let j = 0; j < segs; j++) { const a = (j / segs) * Math.PI * 2; pos.push(Math.cos(a) * r, Math.sin(a) * r, 0); }
  }
  for (let j = 0; j < segs; j++) idx.push(0, 1 + j, 1 + ((j + 1) % segs));
  for (let i = 0; i < rings - 1; i++) for (let j = 0; j < segs; j++) {
    const a = 1 + i * segs + j, b = 1 + i * segs + ((j + 1) % segs), c = a + segs, d = b + segs;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

export class Ocean extends THREE.Mesh {
  constructor(normals, opts = {}) {
    const geo = opts.geometry || polarGrid();
    super(geo);
    this.rotation.x = -Math.PI / 2;
    this.frustumCulled = false;
    const scope = this;
    const res = opts.textureSize || 1024;
    const mirrorPlane = new THREE.Plane(), normal = new THREE.Vector3(), mirrorWorldPosition = new THREE.Vector3();
    const cameraWorldPosition = new THREE.Vector3(), rotationMatrix = new THREE.Matrix4(), lookAtPosition = new THREE.Vector3(0, 0, -1);
    const clipPlane = new THREE.Vector4(), view = new THREE.Vector3(), target = new THREE.Vector3(), q = new THREE.Vector4();
    const textureMatrix = new THREE.Matrix4();
    const mirrorCamera = new THREE.PerspectiveCamera();
    mirrorCamera.layers.set(0); // körpü interyeri (layer 1) əksdə görünmür
    this.renderTarget = new THREE.WebGLRenderTarget(res, res, { type: THREE.HalfFloatType });
    this.mirrorCamera = mirrorCamera;

    this.material = new THREE.ShaderMaterial({
      name: "OceanShader", lights: true, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, THREE.UniformsLib.lights, {
        normalSampler: { value: null }, mirrorSampler: { value: null }, time: { value: 0 }, size: { value: 1.0 },
        distortionScale: { value: 3.2 }, textureMatrix: { value: new THREE.Matrix4() },
        sunColor: { value: new THREE.Color(0xffffff) }, sunDirection: { value: new THREE.Vector3(0.7, 0.7, 0) },
        eye: { value: new THREE.Vector3() }, waterColor: { value: new THREE.Color(0x00202c) },
        scatterColor: { value: new THREE.Color(0x0b6e7a) }, foamColor: { value: new THREE.Color(0xe4eef0) },
        uW: { value: SWELL.map((w) => new THREE.Vector4(...w)) }, uAmp: { value: 1 }, uOffset: { value: new THREE.Vector2() },
        reflectivity: { value: 1.0 }, foamAmount: { value: 1.0 },
      }]),
      vertexShader: /* glsl */`
        uniform mat4 textureMatrix; uniform float time; uniform float uAmp; uniform vec2 uOffset; uniform vec4 uW[5];
        varying vec4 mirrorCoord; varying vec4 worldPosition; varying float vHeight; varying vec3 vSwellN;
        #include <common>
        #include <fog_pars_vertex>
        #include <shadowmap_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float fade = 1.0 - smoothstep(1400.0, 5200.0, length(wp.xz - cameraPosition.xz));
          vec2 p = wp.xz + uOffset;
          vec3 disp = vec3(0.0); vec3 t = vec3(1.0, 0.0, 0.0); vec3 b = vec3(0.0, 0.0, 1.0);
          for (int i = 0; i < 5; i++) {
            vec2 d = normalize(uW[i].xy); float st = uW[i].z * uAmp; float L = uW[i].w;
            float k = 6.28318 / L; float c = sqrt(9.8 / k); float a = st / k;
            float f = k * (dot(d, p) - c * time);
            disp += vec3(d.x * a * cos(f), a * sin(f), d.y * a * cos(f));
            t += vec3(-d.x * d.x * st * sin(f), d.x * st * cos(f), -d.x * d.y * st * sin(f));
            b += vec3(-d.x * d.y * st * sin(f), d.y * st * cos(f), -d.y * d.y * st * sin(f));
          }
          wp.xyz += disp * fade;
          vHeight = disp.y * fade;
          vSwellN = normalize(mix(vec3(0.0, 1.0, 0.0), normalize(cross(b, t)), fade));
          worldPosition = wp;
          mirrorCoord = textureMatrix * wp;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <beginnormal_vertex>
          #include <defaultnormal_vertex>
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
          #include <shadowmap_vertex>
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D mirrorSampler; uniform float time; uniform float size; uniform float distortionScale;
        uniform sampler2D normalSampler; uniform vec3 sunColor; uniform vec3 sunDirection; uniform vec3 eye;
        uniform vec3 waterColor; uniform vec3 scatterColor; uniform vec3 foamColor; uniform vec2 uOffset; uniform float uAmp;
        uniform float reflectivity; uniform float foamAmount;
        varying vec4 mirrorCoord; varying vec4 worldPosition; varying float vHeight; varying vec3 vSwellN;
        vec4 getNoise(vec2 uv) {
          vec2 uv0 = (uv / 103.0) + vec2(time / 17.0, time / 29.0);
          vec2 uv1 = uv / 107.0 - vec2(time / -19.0, time / 31.0);
          vec2 uv2 = uv / vec2(8907.0, 9803.0) + vec2(time / 101.0, time / 97.0);
          vec2 uv3 = uv / vec2(1091.0, 1027.0) - vec2(time / 109.0, time / -113.0);
          vec4 noise = texture2D(normalSampler, uv0) + texture2D(normalSampler, uv1) + texture2D(normalSampler, uv2) + texture2D(normalSampler, uv3);
          return noise * 0.5 - 1.0;
        }
        #include <common>
        #include <packing>
        #include <bsdfs>
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        #include <lights_pars_begin>
        #include <shadowmap_pars_fragment>
        #include <shadowmask_pars_fragment>
        void main() {
          #include <logdepthbuf_fragment>
          vec2 wpos = worldPosition.xz + uOffset;
          vec3 worldToEye = eye - worldPosition.xyz;
          float dist = length(worldToEye);
          vec3 eyeDirection = normalize(worldToEye);
          vec4 noise = getNoise(wpos * size);
          float detail = 1.0 - smoothstep(600.0, 4500.0, dist);
          vec3 nN = normalize(noise.xzy * vec3(1.5, 1.0, 1.5));
          vec3 N = normalize(vec3(nN.x * mix(0.25, 1.0, detail) + vSwellN.x * 1.6, nN.y + vSwellN.y, nN.z * mix(0.25, 1.0, detail) + vSwellN.z * 1.6));
          vec3 sunDir = normalize(sunDirection);
          vec3 R = normalize(reflect(-sunDir, N));
          float sd = max(0.0, dot(eyeDirection, R));
          vec3 spec = sunColor * (pow(sd, 260.0) * 4.0 + pow(sd, 40.0) * 0.25);
          float diffuse = max(dot(sunDir, N), 0.0);
          vec2 distortion = N.xz * (0.001 + 1.0 / dist) * distortionScale * 6.0;
          vec3 refl = texture2D(mirrorSampler, mirrorCoord.xy / mirrorCoord.w + distortion).rgb;
          float theta = max(dot(eyeDirection, N), 0.0);
          float fres = 0.02 + 0.98 * pow(1.0 - theta, 5.0);
          // işığın dalğa içində səpilməsi (dalğa təpələri günəşə qarşı yaşılımtıl parlayır)
          float sss = pow(max(0.0, dot(eyeDirection, -sunDir) * 0.5 + 0.5), 4.0) * clamp(vHeight / (2.2 * uAmp) + 0.35, 0.0, 1.0);
          vec3 body = waterColor * (0.35 + 0.65 * diffuse) + scatterColor * (sss * 0.9 + 0.12 * clamp(vHeight / (2.5 * uAmp) + 0.5, 0.0, 1.0)) * (0.4 + 0.6 * length(sunColor) / 1.7);
          vec3 col = mix(body * getShadowMask(), refl * reflectivity, clamp(fres * 1.15, 0.0, 1.0)) + spec;
          // köpük: dalğa təpələri + səth səs-küyü
          float n2 = texture2D(normalSampler, wpos / 37.0 + time * 0.012).r;
          float n3 = texture2D(normalSampler, wpos / 11.0 - time * 0.02).g;
          float crest = smoothstep(1.3 * uAmp, 2.7 * uAmp, vHeight + (n2 - 0.5) * 2.2 * uAmp);
          float foam = crest * smoothstep(0.45, 0.7, n3) * detail * foamAmount;
          col = mix(col, foamColor * (0.55 + 0.45 * diffuse), foam * 0.8);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    const U = this.material.uniforms;
    U.mirrorSampler.value = this.renderTarget.texture;
    U.textureMatrix.value = textureMatrix;
    U.normalSampler.value = normals;
    this.uniforms = U;

    this.onBeforeRender = function (renderer, scene, camera) {
      mirrorWorldPosition.setFromMatrixPosition(scope.matrixWorld);
      cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);
      rotationMatrix.extractRotation(scope.matrixWorld);
      normal.set(0, 0, 1).applyMatrix4(rotationMatrix);
      view.subVectors(mirrorWorldPosition, cameraWorldPosition);
      if (view.dot(normal) > 0) return;
      view.reflect(normal).negate().add(mirrorWorldPosition);
      rotationMatrix.extractRotation(camera.matrixWorld);
      lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);
      target.subVectors(mirrorWorldPosition, lookAtPosition).reflect(normal).negate().add(mirrorWorldPosition);
      mirrorCamera.position.copy(view);
      mirrorCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(normal);
      mirrorCamera.lookAt(target);
      mirrorCamera.far = camera.far;
      mirrorCamera.updateMatrixWorld();
      mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);
      textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
      textureMatrix.multiply(mirrorCamera.projectionMatrix).multiply(mirrorCamera.matrixWorldInverse);
      mirrorPlane.setFromNormalAndCoplanarPoint(normal, mirrorWorldPosition).applyMatrix4(mirrorCamera.matrixWorldInverse);
      clipPlane.set(mirrorPlane.normal.x, mirrorPlane.normal.y, mirrorPlane.normal.z, mirrorPlane.constant);
      const pm = mirrorCamera.projectionMatrix;
      q.x = (Math.sign(clipPlane.x) + pm.elements[8]) / pm.elements[0];
      q.y = (Math.sign(clipPlane.y) + pm.elements[9]) / pm.elements[5];
      q.z = -1.0; q.w = (1.0 + pm.elements[10]) / pm.elements[14];
      clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
      pm.elements[2] = clipPlane.x; pm.elements[6] = clipPlane.y; pm.elements[10] = clipPlane.z + 1.0 - 0.6; pm.elements[14] = clipPlane.w;
      U.eye.value.setFromMatrixPosition(camera.matrixWorld);
      const current = renderer.getRenderTarget();
      const shadowAuto = renderer.shadowMap.autoUpdate;
      scope.visible = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(scope.renderTarget);
      renderer.state.buffers.depth.setMask(true);
      if (renderer.autoClear === false) renderer.clear();
      renderer.render(scene, mirrorCamera);
      scope.visible = true;
      renderer.shadowMap.autoUpdate = shadowAuto;
      renderer.setRenderTarget(current);
      if (camera.viewport !== undefined) renderer.state.viewport(camera.viewport);
    };
  }
}
