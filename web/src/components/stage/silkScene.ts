import * as THREE from "three";
import type { LightVector, VaultPulseKind } from "@/lib/ui/lightBus";

export interface SilkSceneOptions {
  still?: boolean;
  reducedMotion?: boolean;
  onContextLost?: () => void;
}

export interface SilkSceneController {
  start: () => void;
  stop: () => void;
  resize: () => void;
  setPointer: (v: LightVector) => void;
  pulse: (kind: VaultPulseKind) => void;
  dispose: () => void;
}

const INITIAL_PHASE = 7.3;

export function createSilkScene(
  canvas: HTMLCanvasElement,
  opts: SilkSceneOptions = {},
): SilkSceneController {
  const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
    failIfMajorPerformanceCaveat: !opts.still,
  });

  const dpr = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 1.75);
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  renderer.setSize(width, height, false);

  const camera = new THREE.PerspectiveCamera(28, width / height, 0.1, 60);
  const baseCamPos = new THREE.Vector3(0.2, 0.55, 7.6);
  camera.position.copy(baseCamPos);
  camera.lookAt(0.4, -0.1, 0);

  // Jewel-grade Swiss central-bank emerald lighting (hue 155-166 deg, zero olive mud)
  const keyLight = new THREE.DirectionalLight("#FFF1D6", 1.5);
  const baseKeyPos = new THREE.Vector3(-1.8, 4.6, 5.4);
  keyLight.position.copy(baseKeyPos);
  scene.add(keyLight);

  const fillLight = new THREE.HemisphereLight("#3FC79E", "#04261E", 1.15);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight("#5E8BFF", 0.9);
  rimLight.position.set(5.5, 2.8, 2.2);
  scene.add(rimLight);

  const brassAccent = new THREE.PointLight("#E6BE68", 0.45, 14, 1.6);
  brassAccent.position.set(2.8, 0.8, 3.6);
  scene.add(brassAccent);

  const segX = isMobile ? 140 : 240;
  const segY = isMobile ? 80 : 130;
  const geom = new THREE.PlaneGeometry(16, 9, segX, segY);

  const uniforms = {
    uTime: { value: INITIAL_PHASE },
    uSweep: { value: 0 },
    uAlert: { value: 0 },
  };

  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#0B5A45"),
    roughness: 0.44,
    metalness: 0.22,
    sheen: 0.35,
    sheenColor: new THREE.Color("#8CEBC4"),
    sheenRoughness: 0.42,
    clearcoat: 0.16,
    clearcoatRoughness: 0.38,
    transparent: true,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uSweep = uniforms.uSweep;
    shader.uniforms.uAlert = uniforms.uAlert;

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `
        #include <common>
        uniform float uTime;
        varying vec2 vUvSilk;
        varying float vCrest;
        float silkWave(vec2 p, float t) {
          float w1 = sin(p.x * 0.56 + p.y * 0.38 + t * 0.42) * 0.36;
          float w2 = cos(p.x * 0.94 - p.y * 0.64 - t * 0.29) * 0.24;
          float w3 = sin((p.x - p.y * 0.75) * 1.65 + t * 0.20) * 0.09;
          return w1 + w2 + w3;
        }
        `,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `
        #include <beginnormal_vertex>
        vUvSilk = uv;
        float eps = 0.035;
        float h0 = silkWave(position.xy, uTime);
        float hx = silkWave(position.xy + vec2(eps, 0.0), uTime);
        float hy = silkWave(position.xy + vec2(0.0, eps), uTime);
        vCrest = smoothstep(-0.2, 0.8, h0);
        objectNormal = normalize(vec3((h0 - hx) / eps, (h0 - hy) / eps, 1.0));
        `,
      )
      .replace(
        "#include <begin_vertex>",
        `
        #include <begin_vertex>
        transformed.z += h0;
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `
        #include <common>
        uniform float uSweep;
        uniform float uAlert;
        varying vec2 vUvSilk;
        varying float vCrest;
        `,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `
        #include <normal_fragment_maps>
        // Engraved Swiss guilloche normal ridges (fwidth anti-aliased to prevent video shimmer)
        vec2 gCenter = vec2(0.73, 0.50);
        vec2 d = (vUvSilk - gCenter) * vec2(1.75, 1.0);
        float r = length(d);
        float ang = atan(d.y, d.x);
        float phase = r * 72.0 + sin(ang * 12.0) * 1.5;
        float aa = max(fwidth(phase), 0.14);
        float guil = (sin(phase) / max(1.0, aa * 1.6)) * smoothstep(0.74, 0.08, r);
        float ridgeMask = smoothstep(0.28, 0.60, vUvSilk.x);
        normal = normalize(normal + vec3(guil * 0.095 * ridgeMask, guil * 0.08 * ridgeMask, 0.0));
        `,
      )
      .replace(
        "#include <dithering_fragment>",
        `
        // Calm deep emerald reading zone on left + crisp teal-mint silk crests behind bill card
        float leftCalm = mix(0.48, 1.05, smoothstep(0.08, 0.62, vUvSilk.x));
        vec3 mintCrest = vec3(0.18, 0.64, 0.48) * pow(vCrest, 2.1) * 0.18 * smoothstep(0.30, 0.76, vUvSilk.x);
        // Subtle gold confirmation sweep & subtle vermilion edge glint
        float sweepBand = exp(-pow((vUvSilk.x - uSweep) * 6.0, 2.0)) * step(0.01, uSweep) * step(uSweep, 1.15);
        vec3 sweepGlow = vec3(0.95, 0.82, 0.48) * sweepBand * 0.18;
        vec3 alertGlow = vec3(0.80, 0.22, 0.16) * uAlert * 0.14 * smoothstep(0.50, 0.92, vUvSilk.x);
        gl_FragColor.rgb = gl_FragColor.rgb * leftCalm + mintCrest + sweepGlow + alertGlow;
        // Seamless blend into CSS #07382E + 8-bit dither to prevent YouTube gradient banding
        float edgeV = smoothstep(0.0, 0.18, vUvSilk.y) * smoothstep(1.0, 0.82, vUvSilk.y);
        float edgeH = smoothstep(0.0, 0.06, vUvSilk.x) * smoothstep(1.0, 0.94, vUvSilk.x);
        float noise = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        gl_FragColor.rgb += noise;
        gl_FragColor.a = edgeV * edgeH;
        #include <dithering_fragment>
        `,
      );
  };

  const silkMesh = new THREE.Mesh(geom, mat);
  silkMesh.rotation.x = -0.34;
  silkMesh.position.set(0, -0.1, 0);
  scene.add(silkMesh);

  // Two sculpted metallic contour ribbons sweeping calmly behind the bill specimen
  const mkRibbon = (pts: THREE.Vector3[], radius: number, color: string, opacity: number) => {
    const curve = new THREE.CatmullRomCurve3(pts);
    const tGeom = new THREE.TubeGeometry(curve, isMobile ? 80 : 130, radius, 12, false);
    const tMat = new THREE.MeshPhysicalMaterial({
      color,
      metalness: 0.88,
      roughness: 0.18,
      clearcoat: 0.8,
      transparent: true,
      opacity,
    });
    return { mesh: new THREE.Mesh(tGeom, tMat), geom: tGeom, mat: tMat };
  };

  const ribbon1 = mkRibbon(
    [
      new THREE.Vector3(-4.4, -2.1, 0.35),
      new THREE.Vector3(-0.8, -0.85, 0.85),
      new THREE.Vector3(2.2, 0.55, 0.65),
      new THREE.Vector3(5.8, 1.85, 0.25),
    ],
    0.022,
    "#E8CA7E",
    0.62,
  );
  const ribbon2 = mkRibbon(
    [
      new THREE.Vector3(-3.8, -2.5, 0.2),
      new THREE.Vector3(0.0, -1.15, 0.7),
      new THREE.Vector3(3.1, 0.15, 0.55),
      new THREE.Vector3(6.2, 1.25, 0.1),
    ],
    0.014,
    "#7CE6BA",
    0.4,
  );
  scene.add(ribbon1.mesh);
  scene.add(ribbon2.mesh);

  let rafId = 0;
  let running = false;
  let disposed = false;
  let lastFrameMs = 0;
  const minFrameMs = isMobile ? 1000 / 30 : 0;

  let targetNx = -0.25;
  let targetNy = -0.2;
  let curNx = -0.25;
  let curNy = -0.2;
  let sweepActive = false;
  let alertDecay = 0;

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    running = false;
    cancelAnimationFrame(rafId);
    opts.onContextLost?.();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost, false);

  function renderOneFrame(deltaSec: number) {
    if (!opts.still && !opts.reducedMotion) {
      uniforms.uTime.value += deltaSec * 0.55;
      curNx += (targetNx - curNx) * 0.04;
      curNy += (targetNy - curNy) * 0.04;
      camera.position.x = baseCamPos.x + curNx * 0.15;
      camera.position.y = baseCamPos.y - curNy * 0.1;
      camera.lookAt(0.4, -0.1, 0);
      keyLight.position.x = baseKeyPos.x + curNx * 0.9;
      keyLight.position.y = baseKeyPos.y - curNy * 0.55;
    }

    if (sweepActive) {
      uniforms.uSweep.value += deltaSec * 0.78;
      if (uniforms.uSweep.value > 1.25) {
        uniforms.uSweep.value = 0;
        sweepActive = false;
      }
    }
    if (alertDecay > 0) {
      alertDecay = Math.max(0, alertDecay - deltaSec * 1.15);
      uniforms.uAlert.value = alertDecay;
    }

    renderer.render(scene, camera);
  }

  function loop(nowMs: number) {
    if (!running || disposed) return;
    rafId = requestAnimationFrame(loop);
    if (minFrameMs > 0 && nowMs - lastFrameMs < minFrameMs) return;
    const deltaSec = lastFrameMs ? Math.min(0.05, (nowMs - lastFrameMs) / 1000) : 0.016;
    lastFrameMs = nowMs;
    renderOneFrame(deltaSec);
  }

  // Render deterministic Frame 0 immediately so canvas matches SSR poster seamlessly
  renderer.render(scene, camera);
  canvas.dataset.webglReady = "1";

  return {
    start() {
      if (disposed || opts.still || opts.reducedMotion || running) return;
      running = true;
      lastFrameMs = 0;
      rafId = requestAnimationFrame(loop);
    },
    stop() {
      running = false;
      cancelAnimationFrame(rafId);
    },
    resize() {
      if (disposed) return;
      const w = Math.max(1, canvas.clientWidth);
      const h = Math.max(1, canvas.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      renderer.render(scene, camera);
    },
    setPointer(v: LightVector) {
      targetNx = v.nx;
      targetNy = v.ny;
    },
    pulse(kind: VaultPulseKind) {
      if (opts.reducedMotion || opts.still) return;
      if (kind === "dishonor" || kind === "revert") {
        alertDecay = 1;
      } else {
        sweepActive = true;
        uniforms.uSweep.value = 0.02;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      running = false;
      cancelAnimationFrame(rafId);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      geom.dispose();
      mat.dispose();
      ribbon1.geom.dispose();
      ribbon1.mat.dispose();
      ribbon2.geom.dispose();
      ribbon2.mat.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
