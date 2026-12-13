import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Camera,
  Check,
  Compass,
  Eye,
  Layers,
  Maximize2,
  Moon,
  Play,
  RotateCcw,
  Siren,
  SplitSquareVertical,
  Sun,
  Video,
  XCircle,
} from 'lucide-react';
import { EvaluationReport, LightingMode, MissionConfig, Point2D, ZoneNode } from '../types/habitat';
import { HULL_MATERIALS } from '../data/materialCatalog';
import { getZoneEffectiveCatalog } from '../data/zoneCatalog';
import {
  clampFinite,
  getHullBounds,
  getResolvedFootprint,
  getVerticalTransferShaft,
  isPointInsideHull,
} from '../engine/hullMath';
import { resolveActiveWalkRoute, useHabitatStore } from '../store/habitatStore';
import { estimateBunkCapacity } from '../engine/ruleEngine';

interface Viewport3DProps {
  missionOverride?: MissionConfig;
  zonesOverride?: ZoneNode[];
  reportOverride?: EvaluationReport;
  readonly?: boolean;
  fullScreenWalk?: boolean;
  pipMode?: boolean;
}

export type CameraPreset = 'perspective' | 'top' | 'cutaway' | 'first_person';

export interface CrewEyePoseEvent {
  active: boolean;
  x: number;
  y: number;
  angleDeg: number;
  deck: number;
}

const FP_PIVOT_DIST = 0.15;
const CUTAWAY_DIRECTION = new THREE.Vector3(0.66, 0.48, 1).normalize();

function createCompositeWallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Smooth SpaceX Dragon / Haven-1 matte-white composite base
  ctx.fillStyle = '#F3F6FA';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle architectural panel grid seams
  ctx.strokeStyle = '#DCE4EE';
  ctx.lineWidth = 2;
  for (let x = 0; x <= 512; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  for (let y = 0; y <= 512; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Micro flush-fastener indents at panel corners
  ctx.fillStyle = '#CBD5E1';
  for (let x = 0; x < 512; x += 128) {
    for (let y = 0; y < 512; y += 128) {
      for (const [ox, oy] of [
        [10, 10],
        [118, 10],
        [10, 118],
        [118, 118],
      ]) {
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDeckFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#2B3545';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#384559';
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, 252, 252);
  ctx.beginPath();
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 256);
  ctx.moveTo(0, 128);
  ctx.lineTo(256, 128);
  ctx.stroke();

  // Subtle anti-skid micro-dots
  ctx.fillStyle = '#334054';
  for (let x = 16; x < 256; x += 32) {
    for (let y = 16; y < 256; y += 32) {
      ctx.fillRect(x - 1, y - 1, 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWallSignTexture(
  title: string,
  subtitle: string,
  accentHex: string,
  severity?: 'CRITICAL' | 'WARNING'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 144;
  const ctx = canvas.getContext('2d')!;

  // Clean anodized silver-white architectural placard
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, 512, 144);

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 140);

  // Left vertical color bar
  ctx.fillStyle =
    severity === 'CRITICAL' ? '#E11D48' : severity === 'WARNING' ? '#D97706' : accentHex;
  ctx.fillRect(0, 0, 20, 144);

  // Crisp charcoal module title
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 34px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';
  const cleanTitle = title.replace(/\s*\(\d+\s*Bunks?\)/i, '').toUpperCase();
  ctx.fillText(cleanTitle.slice(0, 22), 40, 54);

  // Monospace engineering telemetry line
  ctx.fillStyle = '#475569';
  ctx.font = '600 23px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(subtitle, 40, 102);

  if (severity) {
    ctx.fillStyle = severity === 'CRITICAL' ? '#FFE4E6' : '#FEF3C7';
    ctx.fillRect(386, 26, 104, 38);
    ctx.fillStyle = severity === 'CRITICAL' ? '#BE123C' : '#B45309';
    ctx.font = '700 20px ui-monospace, monospace';
    ctx.fillText(severity === 'CRITICAL' ? 'ALERT' : 'WARN', 408, 46);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const Viewport3D: React.FC<Viewport3DProps> = ({
  missionOverride,
  zonesOverride,
  reportOverride,
  readonly = false,
  fullScreenWalk = false,
  pipMode = false,
}) => {
  const store = useHabitatStore();
  const mission = missionOverride ?? store.mission;
  const zones = zonesOverride ?? store.zones;
  const report = reportOverride ?? store.report;
  const lightingMode: LightingMode = readonly ? 'day' : store.lightingMode;

  const sealedRects = useMemo(
    () =>
      !readonly && store.activeDrill === 'hull_breach' && store.breachRect
        ? [store.breachRect]
        : [],
    [readonly, store.activeDrill, store.breachRect]
  );

  const activeRoute = useMemo(
    () =>
      resolveActiveWalkRoute(
        mission,
        zones,
        report,
        readonly ? 0 : store.activeDeck,
        readonly ? null : store.walkPointA,
        readonly ? null : store.walkPointB,
        sealedRects
      ),
    [
      mission,
      zones,
      report,
      readonly,
      store.activeDeck,
      store.walkPointA,
      store.walkPointB,
      sealedRects,
    ]
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>(
    readonly ? 'cutaway' : fullScreenWalk || pipMode ? 'first_person' : 'perspective'
  );
  const [webglError, setWebglError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [walkingEgress, setWalkingEgress] = useState(false);
  const [snapToast, setSnapToast] = useState(false);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const refitCameraRef = useRef<(() => void) | null>(null);
  const dynamicGroupRef = useRef<THREE.Group | null>(null);

  const ambientLightRef = useRef<THREE.AmbientLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const aftFillLightRef = useRef<THREE.DirectionalLight | null>(null);
  const ledStripMaterialsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const egressStripMaterialsRef = useRef<THREE.MeshStandardMaterial[]>([]);

  const pickableMeshesRef = useRef<THREE.Mesh[]>([]);
  const floorMeshesRef = useRef<THREE.Mesh[]>([]);
  const sharedWallTexRef = useRef<THREE.CanvasTexture | null>(null);
  const sharedFloorTexRef = useRef<THREE.CanvasTexture | null>(null);
  const signTextureCacheRef = useRef<Map<string, THREE.CanvasTexture>>(new Map());

  const lightingModeRef = useRef<LightingMode>(lightingMode);
  const cameraPresetRef = useRef<CameraPreset>(cameraPreset);
  const walkProgressRef = useRef<{ active: boolean; pts: THREE.Vector3[]; t: number }>({
    active: false,
    pts: [],
    t: 0,
  });
  const keepWalkOnPresetSwitchRef = useRef(false);
  const pressedKeysRef = useRef<Set<string>>(new Set());

  lightingModeRef.current = lightingMode;
  cameraPresetRef.current = cameraPreset;

  // Automatically enter realistic first-person walkthrough when switching into "3D Walk"
  useEffect(() => {
    if (fullScreenWalk) {
      setCameraPreset('first_person');
    }
  }, [fullScreenWalk]);

  const getCrewEyeY = () => {
    const { deckHeight } = getHullBounds(mission.hull);
    const activeDeck = readonly ? 0 : store.activeDeck;
    const base = activeDeck * deckHeight;
    const localEye = mission.gravity === '0g' ? 1.22 : 1.65;
    return base + Math.min(localEye, deckHeight - 0.25);
  };

  // Initialize Three.js PBR renderer & realistic studio environment once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'default',
        preserveDrawingBuffer: true,
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL context unavailable');
      return;
    }

    rendererRef.current = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pipMode ? 1.5 : 2));
    renderer.setSize(container.clientWidth || 320, container.clientHeight || 200);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.touchAction = readonly ? 'pan-y' : 'none';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(readonly ? 0x182638 : 0xdce5f0);
    sceneRef.current = scene;

    // Realistic PBR specular reflections for brushed aluminum handrails & composite panels
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.55;
    roomEnv.dispose();
    pmremGenerator.dispose();

    sharedWallTexRef.current = createCompositeWallTexture();
    sharedFloorTexRef.current = createDeckFloorTexture();

    const camera = new THREE.PerspectiveCamera(
      52,
      (container.clientWidth || 400) / Math.max(1, container.clientHeight || 300),
      0.08,
      200
    );
    camera.position.set(11, 10, 13);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = 42;
    controls.minDistance = 0.25;
    controlsRef.current = controls;

    // Lightweight Cabin Lighting Rig: Ambient + Hemisphere + Dual Axial Directionals (Zero PointLights)
    const ambient = new THREE.AmbientLight(0xf8fafc, 0.9);
    scene.add(ambient);
    ambientLightRef.current = ambient;

    const hemi = new THREE.HemisphereLight(0xffffff, 0x94a3b8, 0.72);
    hemi.position.set(0, 12, 0);
    scene.add(hemi);
    hemiLightRef.current = hemi;

    const dirLight = new THREE.DirectionalLight(0xfffbeb, 0.95);
    dirLight.position.set(14, 18, 8);
    scene.add(dirLight);
    keyLightRef.current = dirLight;

    const aftFill = new THREE.DirectionalLight(0xfff8e7, 0.68);
    aftFill.position.set(-14, 8, -6);
    scene.add(aftFill);
    aftFillLightRef.current = aftFill;

    const dynamicGroup = new THREE.Group();
    scene.add(dynamicGroup);
    dynamicGroupRef.current = dynamicGroup;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (readonly) return;
      const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (moved > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      if (cameraPresetRef.current === 'first_person') {
        const floorHits = raycaster.intersectObjects(floorMeshesRef.current, false);
        if (floorHits.length > 0) {
          const hitPt = floorHits[0].point;
          const forward = new THREE.Vector3()
            .subVectors(controls.target, camera.position)
            .setY(0)
            .normalize();
          if (forward.lengthSq() < 0.01) forward.set(1, 0, 0);
          const eyeY = camera.position.y;
          camera.position.set(hitPt.x, eyeY, hitPt.z);
          controls.target.set(
            hitPt.x + forward.x * FP_PIVOT_DIST,
            eyeY,
            hitPt.z + forward.z * FP_PIVOT_DIST
          );
          controls.update();
          return;
        }
      }

      const hits = raycaster.intersectObjects(pickableMeshesRef.current, false);
      if (hits.length > 0) {
        const zoneId = hits[0].object.userData.zoneId as string | undefined;
        if (zoneId) useHabitatStore.getState().selectZone(zoneId);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onKeyDown = (e: KeyboardEvent) => {
      if (cameraPresetRef.current !== 'first_person' || readonly) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        pressedKeysRef.current.add(k);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      pressedKeysRef.current.delete(e.key.toLowerCase());
    };
    const onWindowBlur = () => {
      pressedKeysRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        refitCameraRef.current?.();
      }
    });
    resizeObserver.observe(container);

    const targetBg = new THREE.Color();
    const targetAmbient = new THREE.Color();
    const targetKey = new THREE.Color();
    const targetLed = new THREE.Color();

    let lastFrameTime = performance.now();
    let lastPoseEmitTime = 0;
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
      lastFrameTime = now;

      // Smooth WASD / Arrow first-person translation
      if (cameraPresetRef.current === 'first_person' && pressedKeysRef.current.size > 0) {
        const state = useHabitatStore.getState();
        const { width, depth, wall } = getHullBounds(state.mission.hull);
        const halfW = Math.max(0.5, width / 2 - wall - 0.4);
        const halfD = Math.max(0.5, depth / 2 - wall - 0.4);
        const speed = 3.2 * dt;

        const forward = new THREE.Vector3()
          .subVectors(controls.target, camera.position)
          .setY(0)
          .normalize();
        if (forward.lengthSq() < 0.01) forward.set(1, 0, 0);
        const right = new THREE.Vector3(-forward.z, 0, forward.x);

        const delta = new THREE.Vector3();
        const keys = pressedKeysRef.current;
        if (keys.has('w') || keys.has('arrowup')) delta.addScaledVector(forward, speed);
        if (keys.has('s') || keys.has('arrowdown')) delta.addScaledVector(forward, -speed);
        if (keys.has('d') || keys.has('arrowright')) delta.addScaledVector(right, speed);
        if (keys.has('a') || keys.has('arrowleft')) delta.addScaledVector(right, -speed);

        if (delta.lengthSq() > 0) {
          const nx = clampFinite(camera.position.x + delta.x, -halfW, halfW);
          const nz = clampFinite(camera.position.z + delta.z, -halfD, halfD);
          camera.position.x = nx;
          camera.position.z = nz;
          controls.target.set(
            nx + forward.x * FP_PIVOT_DIST,
            camera.position.y,
            nz + forward.z * FP_PIVOT_DIST
          );
        }
      }

      // Smooth A* Egress Walkthrough along the glowing emerald floor strip
      const walk = walkProgressRef.current;
      if (walk.active && walk.pts.length >= 2) {
        walk.t += dt * 0.3;
        if (walk.t >= 1) {
          walk.active = false;
          setWalkingEgress(false);
          const endPt = walk.pts[walk.pts.length - 1];
          const toCenter = new THREE.Vector3(-endPt.x, 0, -endPt.z * 0.5).normalize();
          if (toCenter.lengthSq() < 0.01) toCenter.set(-1, 0, 0);
          camera.position.copy(endPt);
          controls.target.set(
            endPt.x + toCenter.x * FP_PIVOT_DIST,
            endPt.y,
            endPt.z + toCenter.z * FP_PIVOT_DIST
          );
        } else {
          const maxSeg = walk.pts.length - 1;
          const scaled = walk.t * maxSeg;
          const idx = Math.min(maxSeg - 1, Math.floor(scaled));
          const frac = scaled - idx;
          const curPt = new THREE.Vector3().lerpVectors(walk.pts[idx], walk.pts[idx + 1], frac);
          const lookIdx = Math.min(maxSeg, idx + 3);
          const rawAhead = new THREE.Vector3().subVectors(walk.pts[lookIdx], curPt).setY(0);
          if (rawAhead.lengthSq() < 0.005) {
            rawAhead.subVectors(walk.pts[maxSeg], walk.pts[0]).setY(0);
          }
          rawAhead.normalize();

          if (walk.t > 0.82) {
            const turnBlend = (walk.t - 0.82) / 0.18;
            const inward = new THREE.Vector3(-curPt.x, 0, -curPt.z * 0.5).normalize();
            rawAhead.lerp(inward, turnBlend * 0.85).normalize();
          }

          camera.position.copy(curPt);
          const desiredTarget = new THREE.Vector3(
            curPt.x + rawAhead.x * FP_PIVOT_DIST,
            curPt.y,
            curPt.z + rawAhead.z * FP_PIVOT_DIST
          );
          controls.target.lerp(desiredTarget, 0.35);
        }
      }

      controls.update();

      // Smoothly transition Day / Sleep / Alert cabin lighting
      const lm = lightingModeRef.current;
      const isFP = cameraPresetRef.current === 'first_person';
      const lerpAlpha = Math.min(1, dt * 4.5);
      const t = now * 0.0025;
      const alertPulse = 0.75 + 0.25 * Math.sin(t * 4.2);

      let desiredAmbientInt = 0.88;
      let desiredHemiInt = 0.65;
      let desiredKeyInt = 0.95;
      let desiredPointInt = 1.15;
      let desiredEnvInt = 0.55;
      let desiredLedInt = 1.65;

      if (lm === 'sleep') {
        targetBg.setHex(isFP ? 0x0f172a : 0xc5d0de);
        targetAmbient.setHex(0xfdba74);
        targetKey.setHex(0xf59e0b);
        targetLed.setHex(0xff9e2c);
        desiredAmbientInt = 0.22;
        desiredHemiInt = 0.08;
        desiredKeyInt = 0.3;
        desiredPointInt = 0.88;
        desiredEnvInt = 0.06;
        desiredLedInt = 1.6;
      } else if (lm === 'emergency') {
        targetBg.setHex(isFP ? 0x1a070d : 0xd2c2cb);
        targetAmbient.setHex(0xfda4af);
        targetKey.setHex(0xf43f5e);
        targetLed.setHex(0xff2e55);
        desiredAmbientInt = 0.24;
        desiredHemiInt = 0.08;
        desiredKeyInt = 0.35;
        desiredPointInt = 1.35 * alertPulse;
        desiredEnvInt = 0.07;
        desiredLedInt = 2.4 * alertPulse;
      } else {
        targetBg.setHex(readonly ? 0x182638 : isFP ? 0xdbe4ef : 0xe4ebf2);
        targetAmbient.setHex(0xf8fafc);
        targetKey.setHex(0xfffbeb);
        targetLed.setHex(0xfff8e7);
        desiredAmbientInt = 0.9;
        desiredHemiInt = 0.65;
        desiredKeyInt = 0.96;
        desiredPointInt = 1.15;
        desiredEnvInt = 0.56;
        desiredLedInt = 1.75;
      }

      if (scene.background instanceof THREE.Color) {
        scene.background.lerp(targetBg, lerpAlpha);
      }
      scene.environmentIntensity += (desiredEnvInt - scene.environmentIntensity) * lerpAlpha;

      if (ambientLightRef.current) {
        ambientLightRef.current.color.lerp(targetAmbient, lerpAlpha);
        ambientLightRef.current.intensity +=
          (desiredAmbientInt - ambientLightRef.current.intensity) * lerpAlpha;
      }
      if (hemiLightRef.current) {
        hemiLightRef.current.color.lerp(targetAmbient, lerpAlpha);
        hemiLightRef.current.intensity +=
          (desiredHemiInt - hemiLightRef.current.intensity) * lerpAlpha;
      }
      if (keyLightRef.current) {
        keyLightRef.current.color.lerp(targetKey, lerpAlpha);
        keyLightRef.current.intensity +=
          (desiredKeyInt - keyLightRef.current.intensity) * lerpAlpha;
      }
      if (aftFillLightRef.current) {
        aftFillLightRef.current.color.lerp(targetLed, lerpAlpha);
        aftFillLightRef.current.intensity +=
          (desiredPointInt * 0.62 - aftFillLightRef.current.intensity) * lerpAlpha;
      }

      for (const ledMat of ledStripMaterialsRef.current) {
        ledMat.emissive.lerp(targetLed, lerpAlpha);
        ledMat.emissiveIntensity += (desiredLedInt - ledMat.emissiveIntensity) * lerpAlpha;
      }

      const egressGlow = 0.95 + 0.35 * Math.sin(t * 2.4);
      for (const egMat of egressStripMaterialsRef.current) {
        egMat.emissiveIntensity = egressGlow;
      }

      // Broadcast live 2D Crew-Eye position for synchronized 2D radar cone (avoid duplicate emit from PiP)
      if (!readonly && !pipMode && isFP && now - lastPoseEmitTime > 32) {
        lastPoseEmitTime = now;
        const st = useHabitatStore.getState();
        const { width: hw, depth: hd } = getHullBounds(st.mission.hull);
        const look = new THREE.Vector3().subVectors(controls.target, camera.position);
        const angleDeg = (Math.atan2(look.z, look.x) * 180) / Math.PI;
        const detail: CrewEyePoseEvent = {
          active: true,
          x: Number((camera.position.x + hw / 2).toFixed(2)),
          y: Number((camera.position.z + hd / 2).toFixed(2)),
          angleDeg: Number(angleDeg.toFixed(1)),
          deck: st.activeDeck,
        };
        window.dispatchEvent(new CustomEvent('habitat:creweye', { detail }));
      }

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      envRT.dispose();
      sharedWallTexRef.current?.dispose();
      sharedFloorTexRef.current?.dispose();
      const cachedSigns = new Set(signTextureCacheRef.current.values());

      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) {
          (obj as THREE.Mesh).geometry.dispose();
        }
        const mat = (obj as THREE.Mesh).material;
        const disposeMat = (m: THREE.Material) => {
          const std = m as THREE.MeshStandardMaterial;
          if (
            std.map &&
            std.map !== sharedWallTexRef.current &&
            std.map !== sharedFloorTexRef.current &&
            !cachedSigns.has(std.map as THREE.CanvasTexture)
          ) {
            std.map.dispose();
          }
          m.dispose();
        };
        if (Array.isArray(mat)) mat.forEach(disposeMat);
        else if (mat) disposeMat(mat);
      });
      cachedSigns.forEach((tex) => tex.dispose());
      signTextureCacheRef.current.clear();

      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const alignCameraFromPointAToB = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const { width, depth } = getHullBounds(mission.hull);
    const cx = width / 2;
    const cz = depth / 2;
    const eyeY = getCrewEyeY();

    let start = activeRoute.pointA;
    let lookTargetPt = activeRoute.points[1] ?? activeRoute.pointB;
    // Choose a clear opening view on the current deck. A→B playback still starts at A.
    if (fullScreenWalk && !activeRoute.isCustom && store.activeDrill === 'none') {
      const rooms = zones.filter((zone) => zone.deck === store.activeDeck);
      const shaft = mission.hull.decks > 1 ? getVerticalTransferShaft(mission.hull) : null;
      const clear = (x: number, y: number) =>
        isPointInsideHull(x, y, mission.hull, 0.18) &&
        (!shaft || Math.hypot(x - shaft.x, y - shaft.y) > shaft.radiusM + 0.22) &&
        rooms.every((room) => x < room.x - 0.1 || x > room.x + room.width + 0.1 ||
          y < room.y - 0.1 || y > room.y + room.height + 0.1);
      let bestDistance = 0;
      for (const fx of [0.15, 0.32, 0.5, 0.68, 0.85]) {
        for (const fy of [0.18, 0.34, 0.5, 0.66, 0.82]) {
          const x = width * fx;
          const y = depth * fy;
          if (!clear(x, y)) continue;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            let distance = 0.25;
            while (distance < 7 && clear(x + dx * distance, y + dy * distance)) distance += 0.25;
            if (distance <= Math.max(1, bestDistance)) continue;
            bestDistance = distance;
            start = { x, y };
            lookTargetPt = { x: x + dx, y: y + dy };
          }
        }
      }
    }

    const ax = start.x - cx;
    const az = start.y - cz;
    const dir = new THREE.Vector3(lookTargetPt.x - cx - ax, 0, lookTargetPt.y - cz - az);
    if (dir.lengthSq() < 0.001) {
      dir.set(activeRoute.pointB.x - cx - ax, 0, activeRoute.pointB.y - cz - az);
    }
    if (dir.lengthSq() < 0.001) {
      dir.set(1, 0, 0);
    }
    dir.normalize();

    cam.position.set(ax, eyeY, az);
    ctrl.target.set(ax + dir.x * FP_PIVOT_DIST, eyeY, az + dir.z * FP_PIVOT_DIST);
    ctrl.update();
  };

  // Apply camera presets & clear stuck keys on exit
  useEffect(() => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;

    const preserveWalk = keepWalkOnPresetSwitchRef.current && cameraPreset === 'first_person';
    keepWalkOnPresetSwitchRef.current = false;

    if (!preserveWalk) {
      walkProgressRef.current.active = false;
      setWalkingEgress(false);
    }

    if (cameraPreset !== 'first_person') {
      pressedKeysRef.current.clear();
      if (!readonly && !pipMode) {
        const detail: CrewEyePoseEvent = { active: false, x: 0, y: 0, angleDeg: 0, deck: 0 };
        window.dispatchEvent(new CustomEvent('habitat:creweye', { detail }));
      }
    }

    const { width, depth, deckHeight } = getHullBounds(mission.hull);
    const totalH = mission.hull.decks * deckHeight;
    const span = Math.max(width, depth);
    refitCameraRef.current = null;

    if (cameraPreset === 'first_person') {
      cam.fov = pipMode ? 65 : 62;
      cam.updateProjectionMatrix();
      ctrl.minDistance = 0.08;
      ctrl.maxDistance = 0.22;
      ctrl.enableZoom = false;
      ctrl.enablePan = false;
      ctrl.rotateSpeed = -0.55;
      if (!preserveWalk) {
        alignCameraFromPointAToB();
      }
    } else {
      cam.fov = 44;
      cam.updateProjectionMatrix();
      ctrl.minDistance = 1.5;
      ctrl.maxDistance = 42;
      ctrl.enableZoom = true;
      ctrl.enablePan = true;
      ctrl.rotateSpeed = 0.95;
      ctrl.target.set(0, totalH * 0.38, 0);
      if (cameraPreset === 'top') {
        cam.position.set(0, span * 1.38, 0.01);
      } else if (cameraPreset === 'cutaway') {
        const right = new THREE.Vector3().crossVectors(cam.up, CUTAWAY_DIRECTION).normalize();
        const up = new THREE.Vector3().crossVectors(CUTAWAY_DIRECTION, right);
        const cylinderRadius = Math.max(depth / 2, totalH / 2 + 0.35);
        const hasPlanarFootprint = mission.hull.footprintPreset && mission.hull.footprintPreset !== 'legacy_hull';
        const halfHeight = hasPlanarFootprint ? totalH / 2 : cylinderRadius;
        const halfDepth = hasPlanarFootprint ? depth / 2 : cylinderRadius;
        refitCameraRef.current = () => {
          const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
          const tanH = tanV * cam.aspect;
          let distance = 0;
          for (const x of [-width / 2, width / 2]) {
            for (const y of [-halfHeight, halfHeight]) {
              for (const z of [-halfDepth, halfDepth]) {
                const corner = new THREE.Vector3(x, y, z);
                const clearance = Math.max(Math.abs(corner.dot(right)) / tanH, Math.abs(corner.dot(up)) / tanV);
                distance = Math.max(distance, corner.dot(CUTAWAY_DIRECTION) + clearance * 1.13);
              }
            }
          }
          ctrl.target.set(0, totalH / 2, 0);
          ctrl.maxDistance = Math.max(42, distance * 1.5);
          cam.position.copy(ctrl.target).addScaledVector(CUTAWAY_DIRECTION, distance);
          ctrl.update();
        };
        refitCameraRef.current();
      } else {
        cam.position.set(span * 0.68, span * 0.64, span * 0.82);
      }
      ctrl.update();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cameraPreset,
    mission.hull.diameter,
    mission.hull.length,
    mission.hull.decks,
    mission.hull.deckHeight,
    mission.hull.footprintPreset,
    mission.hull.type,
    mission.gravity,
    store.activeDeck,
  ]);

  // Re-aim live 3D camera from Point A toward Point B whenever custom A/B pins change (or in PiP on layout updates)
  useEffect(() => {
    if (readonly || cameraPreset !== 'first_person' || walkProgressRef.current.active) return;
    alignCameraFromPointAToB();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    store.walkRouteTick,
    pipMode ? activeRoute.pointA.x : 0,
    pipMode ? activeRoute.pointA.y : 0,
    pipMode ? activeRoute.pointB.x : 0,
    pipMode ? activeRoute.pointB.y : 0,
  ]);

  useEffect(() => {
    if (readonly || store.focusPulseTick === 0 || store.highlightedZoneIds.length === 0) return;
    const ctrl = controlsRef.current;
    if (!ctrl || cameraPreset === 'first_person') return;
    const z = zones.find((item) => item.id === store.highlightedZoneIds[0]);
    if (!z) return;
    const { width: hullW, depth: hullD, deckHeight } = getHullBounds(mission.hull);
    ctrl.target.set(
      z.x + z.width / 2 - hullW / 2,
      z.deck * deckHeight + z.zHeight * 0.5,
      z.y + z.height / 2 - hullD / 2
    );
    ctrl.update();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.focusPulseTick]);

  const turnCrewEye180 = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    if (cameraPreset !== 'first_person') {
      setCameraPreset('first_person');
      return;
    }
    const forward = new THREE.Vector3().subVectors(ctrl.target, cam.position);
    ctrl.target.set(cam.position.x - forward.x, cam.position.y, cam.position.z - forward.z);
    ctrl.update();
  };

  const startEgressWalkthrough = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    if (cameraPreset !== 'first_person') {
      keepWalkOnPresetSwitchRef.current = true;
      setCameraPreset('first_person');
    }
    const { width: hullW, depth: hullD, wall } = getHullBounds(mission.hull);
    const cx = hullW / 2;
    const cz = hullD / 2;
    const eyeY = getCrewEyeY();

    if (activeRoute.points.length >= 2) {
      const corridorPts =
        !activeRoute.isCustom && activeRoute.points.length > 3
          ? activeRoute.points.slice(0, -1)
          : activeRoute.points;
      const vecs = corridorPts.map((pt) => new THREE.Vector3(pt.x - cx, eyeY, pt.y - cz));
      walkProgressRef.current = { active: true, pts: vecs, t: 0 };
      setWalkingEgress(true);
    } else {
      const vecs = [
        new THREE.Vector3(-cx + wall + 0.9, eyeY, 0),
        new THREE.Vector3(0, eyeY, 0),
        new THREE.Vector3(cx - wall - 1.4, eyeY, 0),
      ];
      walkProgressRef.current = { active: true, pts: vecs, t: 0 };
      setWalkingEgress(true);
    }
  };

  const handleSnapshot = () => {
    store.saveSnapshot();
    setSnapToast(true);
    setTimeout(() => setSnapToast(false), 1800);
  };

  // Rebuild realistic ISS / SpaceX Dragon-inspired cabin architecture
  useEffect(() => {
    const group = dynamicGroupRef.current;
    if (!group) return;

    const cachedSignSet = new Set(signTextureCacheRef.current.values());
    const getCachedSignTex = (
      title: string,
      subtitle: string,
      accentHex: string,
      severity?: 'CRITICAL' | 'WARNING'
    ): THREE.CanvasTexture => {
      const key = `${title}|${subtitle}|${accentHex}|${severity ?? 'OK'}`;
      const hit = signTextureCacheRef.current.get(key);
      if (hit) return hit;
      const created = createWallSignTexture(title, subtitle, accentHex, severity);
      signTextureCacheRef.current.set(key, created);
      return created;
    };

    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        const disposeMat = (m: THREE.Material) => {
          const std = m as THREE.MeshStandardMaterial;
          if (
            std.map &&
            std.map !== sharedWallTexRef.current &&
            std.map !== sharedFloorTexRef.current &&
            !cachedSignSet.has(std.map as THREE.CanvasTexture)
          ) {
            std.map.dispose();
          }
          m.dispose();
        };
        if (Array.isArray(mat)) mat.forEach(disposeMat);
        else if (mat) disposeMat(mat);
      });
    }

    ledStripMaterialsRef.current = [];
    egressStripMaterialsRef.current = [];
    pickableMeshesRef.current = [];
    floorMeshesRef.current = [];

    const { hull } = mission;
    const { width: hullW, depth: hullD, deckHeight } = getHullBounds(hull);
    const resolvedFootprint = getResolvedFootprint(hull);
    const isPlanarCustom =
      (hull.footprintPreset !== undefined && hull.footprintPreset !== 'legacy_hull') ||
      resolvedFootprint.holes.length > 0;
    const cx = hullW / 2;
    const cz = hullD / 2;
    const totalHeight = hull.decks * deckHeight;
    const isFP = cameraPreset === 'first_person';
    const isTop = cameraPreset === 'top';
    const openSection = !isFP && !isTop;

    const ringToShapeVec2 = (ring: Point2D[], wantCW: boolean): THREE.Vector2[] => {
      const pts = ring.map((p) => new THREE.Vector2(p.x - cx, p.y - cz));
      if (pts.length >= 3 && THREE.ShapeUtils.isClockWise(pts) !== wantCW) {
        pts.reverse();
      }
      return pts;
    };

    const normalizeExtrudedXZUvs = (geo: THREE.BufferGeometry) => {
      const uvAttr = geo.attributes.uv;
      const posAttr = geo.attributes.position;
      if (uvAttr && posAttr) {
        for (let i = 0; i < uvAttr.count; i++) {
          const wx = posAttr.getX(i);
          const wz = posAttr.getZ(i);
          uvAttr.setXY(
            i,
            (wx + cx) / Math.max(1, hullW),
            (wz + cz) / Math.max(1, hullD)
          );
        }
        uvAttr.needsUpdate = true;
      }
    };

    const hullMatSpec = mission.materials
      ? HULL_MATERIALS[mission.materials.hullMaterial]
      : undefined;
    const shellColorHex = hullMatSpec ? new THREE.Color(hullMatSpec.colorHex).getHex() : 0xf4f7fb;
    const shellRoughness = hullMatSpec ? hullMatSpec.roughness : 0.54;
    const shellMetalness = hullMatSpec ? hullMatSpec.metalness : 0.06;

    // Shared architectural materials (disposed per rebuild cleanly via traverse)
    const compositeWallMat = new THREE.MeshStandardMaterial({
      color: shellColorHex,
      map: sharedWallTexRef.current,
      roughness: shellRoughness,
      metalness: shellMetalness,
      side: THREE.DoubleSide,
    });

    const brushedMetalMat = new THREE.MeshStandardMaterial({
      color: 0xd5dee9,
      roughness: 0.24,
      metalness: 0.8,
    });

    const handrailPostMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.3,
      metalness: 0.65,
    });

    const ledMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfff8e7),
      emissiveIntensity: 1.7,
      roughness: 0.2,
    });
    ledStripMaterialsRef.current.push(ledMat);

    // 1. Matte-White Composite Hull Shell, Custom Extruded Walls & Structural Framing
    if (isPlanarCustom && resolvedFootprint.outer.length >= 3) {
      const wallH = isFP ? totalHeight : 0.24;

      const wallMat = new THREE.MeshStandardMaterial({
        color: hullMatSpec ? shellColorHex : 0xeef3f9,
        map: sharedWallTexRef.current,
        roughness: shellRoughness,
        metalness: shellMetalness,
        transparent: !isFP,
        opacity: isFP ? 1.0 : cameraPreset === 'cutaway' ? 0.62 : 0.72,
      });

      const outerPts = ringToShapeVec2(resolvedFootprint.outer, false);
      const wallShape = new THREE.Shape(outerPts);
      if (resolvedFootprint.usableOuter.length >= 3) {
        const innerPts = ringToShapeVec2(resolvedFootprint.usableOuter, true);
        const holePath = new THREE.Path();
        holePath.setFromPoints(innerPts);
        wallShape.holes.push(holePath);
      }

      const outerWallGeo = new THREE.ExtrudeGeometry(wallShape, {
        depth: wallH,
        bevelEnabled: false,
        curveSegments: 24,
      });
      outerWallGeo.rotateX(Math.PI / 2);
      const outerWallMesh = new THREE.Mesh(outerWallGeo, wallMat);
      outerWallMesh.position.set(0, wallH, 0);
      group.add(outerWallMesh);

      if (openSection) {
        // Open the camera-facing side and retain the opposite pressure skin and deck frames.
        const skin = new THREE.MeshStandardMaterial({ color: shellColorHex, roughness: 0.52, metalness: 0.25 });
        const frame = new THREE.MeshStandardMaterial({ color: 0x8499ae, roughness: 0.46, metalness: 0.45 });
        const edge = new THREE.MeshStandardMaterial({ color: 0x47a5bd, roughness: 0.43, metalness: 0.35 });
        for (let i = 0; i < outerPts.length; i++) {
          const a = outerPts[i];
          const b = outerPts[(i + 1) % outerPts.length];
          const dx = b.x - a.x;
          const dz = b.y - a.y;
          const length = Math.hypot(dx, dz);
          if (length < 0.025) continue;
          const nx = dz / length;
          const nz = -dx / length;
          const rear = nx * CUTAWAY_DIRECTION.x + nz * CUTAWAY_DIRECTION.z < -0.12;
          const thickness = Math.min(0.22, hull.wallThickness);
          const x = (a.x + b.x) / 2 - nx * thickness / 2;
          const z = (a.y + b.y) / 2 - nz * thickness / 2;
          const angle = -Math.atan2(dz, dx);

          if (rear) {
            const panel = new THREE.Mesh(new THREE.BoxGeometry(length + 0.025, totalHeight, thickness), skin);
            panel.position.set(x, totalHeight / 2, z);
            panel.rotation.y = angle;
            group.add(panel);
          }

          for (let deck = 0; deck <= hull.decks; deck++) {
            if (deck === hull.decks && !rear) continue;
            const band = new THREE.Mesh(new THREE.BoxGeometry(length + 0.025, 0.13, thickness + 0.05), rear ? frame : edge);
            band.position.set(x, deck * deckHeight + (deck === 0 ? 0.1 : 0), z);
            band.rotation.y = angle;
            group.add(band);
          }

          if (rear && length > 1.4) {
            const upright = new THREE.BoxGeometry(0.13, totalHeight, thickness + 0.075);
            for (let offset = 1; offset < length; offset += 1.8) {
              const rib = new THREE.Mesh(upright, frame);
              rib.position.set(x + (offset / length - 0.5) * dx, totalHeight / 2, z + (offset / length - 0.5) * dz);
              rib.rotation.y = angle;
              group.add(rib);
            }
          }
        }
      }

      // Extrude walls framing any internal exclusion holes / courtyards
      resolvedFootprint.holes.forEach((rawHole, hIdx) => {
        const usableHole = resolvedFootprint.usableHoles[hIdx];
        if (rawHole.length >= 3 && usableHole && usableHole.length >= 3) {
          const uPts = ringToShapeVec2(usableHole, false);
          const hPts = ringToShapeVec2(rawHole, true);
          const holeWallShape = new THREE.Shape(uPts);
          const cutout = new THREE.Path();
          cutout.setFromPoints(hPts);
          holeWallShape.holes.push(cutout);

          const hWallGeo = new THREE.ExtrudeGeometry(holeWallShape, {
            depth: wallH,
            bevelEnabled: false,
            curveSegments: 24,
          });
          hWallGeo.rotateX(Math.PI / 2);
          const hWallMesh = new THREE.Mesh(hWallGeo, wallMat);
          hWallMesh.position.set(0, wallH, 0);
          group.add(hWallMesh);
        }
      });

      // Roof / overhead bulkhead closure in First-Person walkthrough mode (with courtyard cutouts preserved)
      if (isFP) {
        const roofShape = new THREE.Shape(ringToShapeVec2(resolvedFootprint.outer, false));
        resolvedFootprint.holes.forEach((rawHole) => {
          if (rawHole.length >= 3) {
            const hPath = new THREE.Path();
            hPath.setFromPoints(ringToShapeVec2(rawHole, true));
            roofShape.holes.push(hPath);
          }
        });
        const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
          depth: 0.08,
          bevelEnabled: false,
        });
        roofGeo.rotateX(Math.PI / 2);
        const roofMesh = new THREE.Mesh(roofGeo, compositeWallMat);
        roofMesh.position.set(0, totalHeight + 0.08, 0);
        group.add(roofMesh);
      }
    } else if (hull.type === 'surface_dome') {
      const domeRadius = hull.diameter / 2;
      const domeGeo = new THREE.SphereGeometry(
        domeRadius,
        40,
        24,
        0,
        isFP ? Math.PI * 2 : Math.PI * 1.4,
        0,
        isTop ? Math.PI * 0.22 : Math.PI / 2
      );
      const domeShellMat = new THREE.MeshPhysicalMaterial({
        color: hullMatSpec ? shellColorHex : 0xf1f5f9,
        map: sharedWallTexRef.current,
        roughness: shellRoughness,
        metalness: shellMetalness,
        transparent: !isFP,
        opacity: isFP ? 1.0 : 0.32,
        side: THREE.DoubleSide,
      });
      const domeMesh = new THREE.Mesh(domeGeo, domeShellMat);
      domeMesh.position.set(0, 0.1, 0);
      group.add(domeMesh);

      // Overhead circular zenith cupola ring + LED halo
      const cupolaRingGeo = new THREE.TorusGeometry(domeRadius * 0.28, 0.06, 12, 48);
      cupolaRingGeo.rotateX(Math.PI / 2);
      const cupolaRing = new THREE.Mesh(cupolaRingGeo, brushedMetalMat);
      cupolaRing.position.set(0, Math.min(domeRadius * 0.88, totalHeight + 0.6), 0);
      group.add(cupolaRing);

      const haloGeo = new THREE.TorusGeometry(domeRadius * 0.52, 0.035, 10, 48);
      haloGeo.rotateX(Math.PI / 2);
      const halo = new THREE.Mesh(haloGeo, ledMat);
      halo.position.set(0, Math.min(domeRadius * 0.72, totalHeight + 0.15), 0);
      group.add(halo);
    } else {
      const radius = Math.max(hull.diameter / 2, totalHeight / 2 + 0.35);

      if (isFP) {
        // Full enclosed curved matte-white SpaceX Dragon / ISS cabin shell
        const cabinShellGeo = new THREE.CylinderGeometry(
          radius,
          radius,
          hull.length,
          44,
          1,
          true
        );
        cabinShellGeo.rotateZ(Math.PI / 2);
        const cabinShell = new THREE.Mesh(cabinShellGeo, compositeWallMat);
        cabinShell.position.set(0, totalHeight / 2, 0);
        group.add(cabinShell);
      } else {
        // Architectural cutaway cradle shell for Orbit / Top / Cutaway views
        const arcStart = cameraPreset === 'cutaway' ? Math.PI * 0.42 : Math.PI * 0.28;
        const arcLen = isTop ? Math.PI * 0.85 : Math.PI * 1.25;
        const cradleGeo = new THREE.CylinderGeometry(
          radius,
          radius,
          hull.length,
          40,
          1,
          true,
          arcStart,
          arcLen
        );
        cradleGeo.rotateZ(Math.PI / 2);
        const cradleMat = new THREE.MeshStandardMaterial({
          color: 0xeef3f9,
          map: sharedWallTexRef.current,
          roughness: 0.5,
          metalness: 0.1,
          side: THREE.DoubleSide,
        });
        const cradleMesh = new THREE.Mesh(cradleGeo, cradleMat);
        cradleMesh.position.set(0, totalHeight / 2, 0);
        group.add(cradleMesh);
      }

      // Brushed-aluminum structural ring frames flush around hull circumference
      const ribCount = Math.max(5, Math.floor(hull.length / 2.0));
      for (let i = 0; i <= ribCount; i++) {
        const rx = -hull.length / 2 + (i / ribCount) * hull.length;
        const ringGeo = new THREE.TorusGeometry(
          radius - 0.025,
          0.036,
          10,
          48,
          isTop ? Math.PI : isFP ? Math.PI * 2 : Math.PI * 1.25
        );
        ringGeo.rotateY(Math.PI / 2);
        if (!isFP) ringGeo.rotateX(isTop ? Math.PI : Math.PI * 0.88);
        const ring = new THREE.Mesh(ringGeo, brushedMetalMat);
        ring.position.set(rx, totalHeight / 2, 0);
        group.add(ring);
      }

      // Port & Starboard Circular Pressure Bulkheads + Sculpted Airlock / Orbital Viewport Hatches
      for (const endSign of [-1, 1] as const) {
        const endX = endSign * (hull.length / 2 - 0.03);
        const bulkheadGroup = new THREE.Group();
        bulkheadGroup.position.set(endX, totalHeight / 2, 0);
        bulkheadGroup.rotation.y = endSign === 1 ? -Math.PI / 2 : Math.PI / 2;

        // Matte-white circular composite pressure bulkhead with central viewport cutout look
        const bulkheadDiskGeo = new THREE.CircleGeometry(radius - 0.02, 44);
        const bulkheadDisk = new THREE.Mesh(bulkheadDiskGeo, compositeWallMat);
        bulkheadGroup.add(bulkheadDisk);

        // Outer CBM / IDSS Brushed-Aluminum Docking Collar
        const outerHatchR = Math.min(1.05, radius * 0.44);
        const collarGeo = new THREE.TorusGeometry(outerHatchR, 0.075, 14, 44);
        const collar = new THREE.Mesh(collarGeo, brushedMetalMat);
        collar.position.z = 0.04;
        bulkheadGroup.add(collar);

        // Inner Beveled Hatch Door Plate
        const hatchDoorGeo = new THREE.CylinderGeometry(
          outerHatchR - 0.06,
          outerHatchR - 0.06,
          0.06,
          36
        );
        hatchDoorGeo.rotateX(Math.PI / 2);
        const hatchDoorMat = new THREE.MeshStandardMaterial({
          color: 0xe6edf5,
          roughness: 0.36,
          metalness: 0.35,
        });
        const hatchDoor = new THREE.Mesh(hatchDoorGeo, hatchDoorMat);
        hatchDoor.position.z = 0.03;
        bulkheadGroup.add(hatchDoor);

        // 8 Radial Metallic Hatch Latching Dogs + Grab Bar
        const dogGeo = new THREE.BoxGeometry(0.06, 0.14, 0.05);
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2;
          const dog = new THREE.Mesh(dogGeo, brushedMetalMat);
          dog.position.set(
            Math.cos(ang) * (outerHatchR - 0.02),
            Math.sin(ang) * (outerHatchR - 0.02),
            0.075
          );
          dog.rotation.z = ang + Math.PI / 2;
          bulkheadGroup.add(dog);
        }

        // Central Deep-Space Orbital Viewport Window (Fused silica glass + Earthshine blue glow)
        const vpRadius = outerHatchR * 0.38;
        const vpRimGeo = new THREE.TorusGeometry(vpRadius, 0.035, 12, 32);
        const vpRim = new THREE.Mesh(vpRimGeo, brushedMetalMat);
        vpRim.position.z = 0.075;
        bulkheadGroup.add(vpRim);

        const spaceBackdropGeo = new THREE.CircleGeometry(vpRadius - 0.02, 32);
        const spaceBackdropMat = new THREE.MeshBasicMaterial({
          color: endSign === 1 ? 0x0b192e : 0x0f2942,
        });
        const spaceBackdrop = new THREE.Mesh(spaceBackdropGeo, spaceBackdropMat);
        spaceBackdrop.position.z = 0.068;
        bulkheadGroup.add(spaceBackdrop);

        const vpGlassGeo = new THREE.CircleGeometry(vpRadius - 0.015, 32);
        const vpGlassMat = new THREE.MeshPhysicalMaterial({
          color: 0x38bdf8,
          roughness: 0.06,
          metalness: 0.1,
          transmission: 0.55,
          transparent: true,
          opacity: 0.45,
          reflectivity: 0.9,
        });
        const vpGlass = new THREE.Mesh(vpGlassGeo, vpGlassMat);
        vpGlass.position.z = 0.078;
        bulkheadGroup.add(vpGlass);

        // Illuminated Hatch Placard above the circular hatch
        const hatchSignTex = getCachedSignTex(
          endSign === 1 ? 'AIRLOCK // EGRESS' : 'FORWARD NODE HATCH',
          endSign === 1 ? 'PRIMARY EVA & ESCAPE PORT' : 'IDSS DOCKING ADAPTER',
          endSign === 1 ? '#059669' : '#0284C7'
        );
        const signGeo = new THREE.PlaneGeometry(1.15, 0.32);
        const signMat = new THREE.MeshStandardMaterial({
          map: hatchSignTex,
          roughness: 0.35,
        });
        const signMesh = new THREE.Mesh(signGeo, signMat);
        signMesh.position.set(0, outerHatchR + 0.32, 0.05);
        bulkheadGroup.add(signMesh);

        group.add(bulkheadGroup);
      }
    }

    // 2. Cabin Decks, Open Inter-Deck Transfer Hatch Cutouts, Active-Deck Rim & Recessed LED Strips
    const showOrientation = readonly ? true : store.showOrientationCues;
    const curActiveDeck = readonly ? 0 : store.activeDeck;
    const transferShaft = hull.decks > 1 ? getVerticalTransferShaft(hull) : null;
    const shaftX = transferShaft ? transferShaft.x - cx : 0;
    const shaftZ = transferShaft ? transferShaft.y - cz : 0;
    const hatchRadius = transferShaft ? transferShaft.radiusM + 0.05 : 0.55;

    const createUpperDeckSlabWithHatch = (
      spanX: number,
      spanZ: number,
      hx: number,
      hz: number,
      hr: number
    ): THREE.BufferGeometry => {
      const shape = new THREE.Shape();
      if (hull.type === 'surface_dome') {
        const domeR = Math.max(1.2, hull.diameter / 2 - hull.wallThickness);
        shape.absarc(0, 0, domeR, 0, Math.PI * 2, false);
      } else {
        const hw = spanX / 2;
        const hd = spanZ / 2;
        shape.moveTo(-hw, -hd);
        shape.lineTo(hw, -hd);
        shape.lineTo(hw, hd);
        shape.lineTo(-hw, hd);
        shape.closePath();
      }

      // Cut physical circular inter-deck crew transfer hatch opening centered at (hx, hz)
      const hole = new THREE.Path();
      hole.absarc(hx, hz, hr, 0, Math.PI * 2, true);
      shape.holes.push(hole);

      const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.08,
        bevelEnabled: false,
        curveSegments: 32,
      });
      // Rotate +90° around X so (sx, sy, sz in [0..0.08]) -> world (sx, -sz in [-0.08..0], sy)
      extrudeGeo.rotateX(Math.PI / 2);

      // Normalize planar UVs so sharedFloorTex tiles at the same scale as BoxGeometry
      const uvAttr = extrudeGeo.attributes.uv;
      const posAttr = extrudeGeo.attributes.position;
      if (uvAttr && posAttr) {
        for (let i = 0; i < uvAttr.count; i++) {
          const wx = posAttr.getX(i);
          const wz = posAttr.getZ(i);
          uvAttr.setXY(i, (wx + spanX / 2) / Math.max(1, spanX), (wz + spanZ / 2) / Math.max(1, spanZ));
        }
        uvAttr.needsUpdate = true;
      }
      return extrudeGeo;
    };

    for (let d = 0; d < hull.decks; d++) {
      // In overhead Top view on multi-deck hulls, hide upper decks above activeDeck so activeDeck is unobstructed
      if (isTop && hull.decks > 1 && d > curActiveDeck) continue;

      const yDeck = d * deckHeight;
      const floorSpanX = hullW - hull.wallThickness * 2;
      const floorSpanZ = hullD - hull.wallThickness * 2;
      const isCurrentDeck = d === curActiveDeck;
      const hasHatchOpening = hull.decks > 1 && d > 0;

      const isExtrudedFloor = (isPlanarCustom && resolvedFootprint.usableOuter.length >= 3) || hasHatchOpening;
      let floorGeo: THREE.BufferGeometry;
      if (isPlanarCustom && resolvedFootprint.usableOuter.length >= 3) {
        const floorShape = new THREE.Shape(ringToShapeVec2(resolvedFootprint.usableOuter, false));
        resolvedFootprint.usableHoles.forEach((usableHole) => {
          if (usableHole.length >= 3) {
            const holePath = new THREE.Path();
            holePath.setFromPoints(ringToShapeVec2(usableHole, true));
            floorShape.holes.push(holePath);
          }
        });
        if (hasHatchOpening && transferShaft) {
          const hatchHole = new THREE.Path();
          hatchHole.absarc(shaftX, shaftZ, hatchRadius, 0, Math.PI * 2, true);
          floorShape.holes.push(hatchHole);
        }
        floorGeo = new THREE.ExtrudeGeometry(floorShape, {
          depth: 0.08,
          bevelEnabled: false,
          curveSegments: 24,
        });
        floorGeo.rotateX(Math.PI / 2);
        normalizeExtrudedXZUvs(floorGeo);
      } else {
        floorGeo = hasHatchOpening
          ? createUpperDeckSlabWithHatch(floorSpanX, floorSpanZ, shaftX, shaftZ, hatchRadius)
          : hull.type === 'surface_dome'
            ? new THREE.CylinderGeometry(
                hull.diameter / 2 - hull.wallThickness,
                hull.diameter / 2 - hull.wallThickness,
                0.08,
                44
              )
            : new THREE.BoxGeometry(floorSpanX, 0.08, floorSpanZ);
      }

      const makeSemiTranslucent = !isFP && !readonly && hull.decks > 1 && !isCurrentDeck;
      const floorMat = new THREE.MeshStandardMaterial({
        color: isCurrentDeck && hull.decks > 1 ? 0x899db2 : 0x798da3,
        map: sharedFloorTexRef.current,
        roughness: 0.58,
        metalness: 0.24,
        transparent: makeSemiTranslucent,
        opacity: makeSemiTranslucent ? 0.68 : 1.0,
      });
      const floor = new THREE.Mesh(floorGeo, floorMat);
      // ExtrudeGeometry spans y in [-0.08..0] from yDeck; Box/Cylinder spans [-0.04..+0.04] around yDeck - 0.04
      floor.position.set(0, isExtrudedFloor ? yDeck : yDeck - 0.04, 0);
      group.add(floor);
      if (isCurrentDeck) {
        floorMeshesRef.current.push(floor);
      }

      // Engineered Brushed-Aluminum Transfer Hatch Coaming Collar & Safety LED Ring around upper-deck openings
      if (hasHatchOpening && !isTop) {
        const hatchRingMat = new THREE.MeshStandardMaterial({
          color: 0x0ea5e9,
          emissive: new THREE.Color(0x0284c7),
          emissiveIntensity: 0.85,
          roughness: 0.3,
        });

        // Cylindrical sleeve lining the open hatch wall
        const sleeveGeo = new THREE.CylinderGeometry(
          hatchRadius + 0.012,
          hatchRadius + 0.012,
          0.095,
          36,
          1,
          true
        );
        const sleeveMat = new THREE.MeshStandardMaterial({
          color: 0xcbd5e1,
          roughness: 0.32,
          metalness: 0.68,
          side: THREE.DoubleSide,
        });
        const sleeve = new THREE.Mesh(sleeveGeo, sleeveMat);
        sleeve.position.set(shaftX, yDeck - 0.04, shaftZ);
        group.add(sleeve);

        // Upper floor coaming rim & lower ceiling coaming rim
        for (const rimOffsetY of [0.006, -0.082]) {
          const coamingGeo = new THREE.TorusGeometry(hatchRadius + 0.022, 0.022, 10, 36);
          coamingGeo.rotateX(Math.PI / 2);
          const coaming = new THREE.Mesh(coamingGeo, brushedMetalMat);
          coaming.position.set(shaftX, yDeck + rimOffsetY, shaftZ);
          group.add(coaming);

          const safetyLedGeo = new THREE.TorusGeometry(hatchRadius + 0.052, 0.01, 8, 36);
          safetyLedGeo.rotateX(Math.PI / 2);
          const safetyLed = new THREE.Mesh(safetyLedGeo, hatchRingMat);
          safetyLed.position.set(shaftX, yDeck + (rimOffsetY > 0 ? 0.014 : -0.088), shaftZ);
          group.add(safetyLed);
        }
      } else if (hull.decks > 1 && d === 0 && !isTop) {
        // Subtle Deck 1 base anchor ring at bottom of transfer ladder
        const baseRingGeo = new THREE.TorusGeometry(hatchRadius + 0.02, 0.018, 10, 36);
        baseRingGeo.rotateX(Math.PI / 2);
        const baseRing = new THREE.Mesh(baseRingGeo, brushedMetalMat);
        baseRing.position.set(shaftX, 0.012, shaftZ);
        group.add(baseRing);
      }

      // Active-Deck Sky-Blue Perimeter Highlight Trim on Multi-Deck Habitats
      if (hull.decks > 1 && isCurrentDeck) {
        const activeRimMat = new THREE.MeshStandardMaterial({
          color: 0x0284c7,
          emissive: new THREE.Color(0x0ea5e9),
          emissiveIntensity: 0.85,
          roughness: 0.3,
        });
        if (isPlanarCustom && resolvedFootprint.usableOuter.length >= 3) {
          const uRing = resolvedFootprint.usableOuter;
          for (let i = 0; i < uRing.length; i++) {
            const a = uRing[i];
            const b = uRing[(i + 1) % uRing.length];
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            if (len < 0.2) continue;
            const segGeo = new THREE.BoxGeometry(len, 0.025, 0.045);
            const seg = new THREE.Mesh(segGeo, activeRimMat);
            seg.position.set((a.x + b.x) / 2 - cx, yDeck + 0.015, (a.y + b.y) / 2 - cz);
            seg.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x);
            group.add(seg);
          }
        } else if (hull.type === 'surface_dome') {
          const rimGeo = new THREE.TorusGeometry(
            hull.diameter / 2 - hull.wallThickness - 0.04,
            0.032,
            10,
            48
          );
          rimGeo.rotateX(Math.PI / 2);
          const rim = new THREE.Mesh(rimGeo, activeRimMat);
          rim.position.set(0, yDeck + 0.015, 0);
          group.add(rim);
        } else {
          const zBarGeo = new THREE.BoxGeometry(floorSpanX, 0.03, 0.055);
          for (const sz of [-floorSpanZ / 2 + 0.03, floorSpanZ / 2 - 0.03]) {
            const bar = new THREE.Mesh(zBarGeo, activeRimMat);
            bar.position.set(0, yDeck + 0.015, sz);
            group.add(bar);
          }
        }
      }

      // Subtle ISS/Skylab 0g Nadir Reference Guide along central corridor (trimmed clear of hatch opening)
      if (showOrientation && !isPlanarCustom) {
        const nadirMat = new THREE.MeshStandardMaterial({
          color: 0x0284c7,
          roughness: 0.4,
          metalness: 0.2,
        });
        if (hasHatchOpening && Math.abs(shaftZ) < 0.45) {
          const segStart = Math.min(floorSpanX * 0.45, shaftX + hatchRadius + 0.14);
          const segEnd = floorSpanX * 0.45;
          if (segEnd - segStart > 0.35) {
            const nadirGeo = new THREE.BoxGeometry(segEnd - segStart, 0.008, 0.16);
            const nadirStripe = new THREE.Mesh(nadirGeo, nadirMat);
            nadirStripe.position.set((segStart + segEnd) / 2, yDeck + 0.005, 0);
            group.add(nadirStripe);
          }
        } else {
          const nadirGeo = new THREE.BoxGeometry(floorSpanX * 0.9, 0.008, 0.16);
          const nadirStripe = new THREE.Mesh(nadirGeo, nadirMat);
          nadirStripe.position.set(0, yDeck + 0.005, 0);
          group.add(nadirStripe);
        }
      }

      // Recessed Warm-White Indirect LED Ceiling Cove Strips + Overhead Handrail (trimmed clear of hatch)
      if (!isTop) {
        if (isPlanarCustom && resolvedFootprint.usableOuter.length >= 3) {
          const uRing = resolvedFootprint.usableOuter;
          for (let i = 0; i < uRing.length; i++) {
            const a = uRing[i];
            const b = uRing[(i + 1) % uRing.length];
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            if (len < 1.2) continue;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            const nx = -(b.y - a.y) / len;
            const ny = (b.x - a.x) / len;
            const candPlus = { x: mx + nx * 0.14, y: my + ny * 0.14 };
            const candMinus = { x: mx - nx * 0.14, y: my - ny * 0.14 };
            const innerPt = isPointInsideHull(candPlus.x, candPlus.y, hull)
              ? candPlus
              : isPointInsideHull(candMinus.x, candMinus.y, hull)
                ? candMinus
                : null;
            if (!innerPt) continue;
            const ledLen = Math.max(0.5, len - 0.55);
            const isFarWall = (hullW / 2 - mx) * CUTAWAY_DIRECTION.x + (hullD / 2 - my) * CUTAWAY_DIRECTION.z > 0;
            if (openSection && !isFarWall) continue;
            const ledBarGeo = new THREE.BoxGeometry(ledLen, 0.028, 0.055);
            const ledBar = new THREE.Mesh(ledBarGeo, ledMat);
            ledBar.position.set(innerPt.x - cx, yDeck + deckHeight - 0.07, innerPt.y - cz);
            ledBar.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x);
            group.add(ledBar);
            const railGeo = new THREE.CylinderGeometry(0.024, 0.024, ledLen, 10);
            railGeo.rotateZ(Math.PI / 2);
            const rail = new THREE.Mesh(railGeo, handrailPostMat);
            rail.position.copy(ledBar.position);
            rail.position.y -= 0.19;
            rail.rotation.y = ledBar.rotation.y;
            group.add(rail);

            if (len >= 3.2) {
              const radius = Math.min(0.39, deckHeight * 0.17);
              const housing = new THREE.Group();
              housing.position.set(innerPt.x - cx, yDeck + deckHeight * 0.62, innerPt.y - cz);
              housing.rotation.y = Math.atan2(innerPt.x - mx, innerPt.y - my);
              const recess = new THREE.Mesh(
                new THREE.CircleGeometry(radius, 32),
                new THREE.MeshBasicMaterial({ color: 0x225371 })
              );
              housing.add(recess);
              const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.075, 12, 40), brushedMetalMat);
              rim.position.z = 0.012;
              housing.add(rim);
              const boltGeo = new THREE.SphereGeometry(0.025, 8, 6);
              for (let bolt = 0; bolt < 8; bolt++) {
                const theta = bolt * Math.PI / 4;
                const fastener = new THREE.Mesh(boltGeo, handrailPostMat);
                fastener.position.set(radius * Math.cos(theta), radius * Math.sin(theta), 0.08);
                housing.add(fastener);
              }
              group.add(housing);
            }
          }
        } else {
          for (const sideZ of [-0.66, 0.66]) {
            const stripGeo = new THREE.BoxGeometry(floorSpanX * 0.88, 0.032, 0.075);
            const strip = new THREE.Mesh(stripGeo, ledMat);
            strip.position.set(0, yDeck + deckHeight - 0.07, sideZ);
            group.add(strip);

            // Brushed-aluminum diffuser bezel beside each LED strip
            const bezelGeo = new THREE.BoxGeometry(floorSpanX * 0.89, 0.042, 0.11);
            const bezel = new THREE.Mesh(bezelGeo, brushedMetalMat);
            bezel.position.set(0, yDeck + deckHeight - 0.048, sideZ);
            group.add(bezel);
          }

          // Overhead longitudinal crew translation handrail — stop short of upper hatch opening
          const hasCeilingHatchAbove = hull.decks > 1 && d < hull.decks - 1 && Math.abs(shaftZ) < 0.5;
          if (hasCeilingHatchAbove) {
            const railStart = Math.min(floorSpanX * 0.42, shaftX + hatchRadius + 0.22);
            const railEnd = floorSpanX * 0.42;
            if (railEnd - railStart > 0.4) {
              const ceilingRailGeo = new THREE.CylinderGeometry(
                0.016,
                0.016,
                railEnd - railStart,
                12
              );
              ceilingRailGeo.rotateZ(Math.PI / 2);
              const ceilingRail = new THREE.Mesh(ceilingRailGeo, brushedMetalMat);
              ceilingRail.position.set((railStart + railEnd) / 2, yDeck + deckHeight - 0.14, 0);
              group.add(ceilingRail);
            }
          } else {
            const ceilingRailGeo = new THREE.CylinderGeometry(0.016, 0.016, floorSpanX * 0.84, 12);
            ceilingRailGeo.rotateZ(Math.PI / 2);
            const ceilingRail = new THREE.Mesh(ceilingRailGeo, brushedMetalMat);
            ceilingRail.position.set(0, yDeck + deckHeight - 0.14, 0);
            group.add(ceilingRail);
          }
        }
      }
    }

    // Inter-Deck Crew Translation Ladder & Hatch Shaft aligned cleanly through open hatches across Decks 1..3
    if (hull.decks > 1 && !isTop) {
      const shaftTopY = (hull.decks - 1) * deckHeight + Math.min(1.15, deckHeight * 0.48);
      const shaftH = Math.max(1.8, shaftTopY - 0.04);
      for (const railZ of [-0.24, 0.24]) {
        const uprightGeo = new THREE.CylinderGeometry(0.018, 0.018, shaftH, 10);
        const upright = new THREE.Mesh(uprightGeo, brushedMetalMat);
        upright.position.set(shaftX, shaftH / 2 + 0.04, shaftZ + railZ);
        group.add(upright);
      }
      const rungCount = Math.floor((shaftH - 0.15) / 0.34);
      const rungGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.48, 10);
      rungGeo.rotateX(Math.PI / 2);
      for (let r = 1; r <= rungCount; r++) {
        const rung = new THREE.Mesh(rungGeo, handrailPostMat);
        rung.position.set(shaftX, r * 0.34, shaftZ);
        group.add(rung);
      }
    }

    // 3. Architectural Modular Room Partitions, Wall Labels, Grab Handrails & Interior Furnishings
    const sevMap = new Map<string, 'CRITICAL' | 'WARNING'>();
    for (const v of report.violations) {
      if (v.severity === 'PASS') continue;
      for (const id of v.affectedZoneIds) {
        if (!sevMap.has(id) || v.severity === 'CRITICAL') sevMap.set(id, v.severity);
      }
    }

    for (const z of zones) {
      if (isTop && hull.decks > 1 && z.deck > curActiveDeck) continue;
      const isOnActiveDeck = z.deck === curActiveDeck;
      const cat = getZoneEffectiveCatalog(z);
      const yBase = z.deck * deckHeight;
      const fullH = Math.min(z.zHeight, deckHeight - 0.12);
      const wallH = isFP ? fullH : isTop || cameraPreset === 'cutaway' ? fullH * 0.55 : fullH * 0.78;
      const wallT = 0.055;

      const isSelected = !readonly && store.selectedZoneId === z.id;
      const isHighlighted = !readonly && store.highlightedZoneIds.includes(z.id);
      const sev = sevMap.get(z.id);

      const centerX = z.x + z.width / 2 - cx;
      const centerZ = z.y + z.height / 2 - cz;
      // Corridor-facing side faces toward z=0 centerline
      const doorOnPositiveZ = centerZ < 0;
      const corridorZ = doorOnPositiveZ ? z.height / 2 : -z.height / 2;
      const backZ = -corridorZ;

      const bayGroup = new THREE.Group();
      bayGroup.position.set(centerX, yBase, centerZ);

      // Invisible pickable bounding volume so clicking any part of the bay selects it cleanly
      const hitGeo = new THREE.BoxGeometry(z.width, wallH, z.height);
      const hitMat = new THREE.MeshBasicMaterial({ visible: false });
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.position.y = wallH / 2;
      hitMesh.userData.zoneId = z.id;
      bayGroup.add(hitMesh);
      pickableMeshesRef.current.push(hitMesh);

      // Subtle interior floor pad tinted gently by module role
      const padGeo = new THREE.BoxGeometry(z.width - 0.06, 0.022, z.height - 0.06);
      const padColor = new THREE.Color(cat.color).lerp(new THREE.Color(0xf8fafc), 0.72);
      const padMat = new THREE.MeshStandardMaterial({
        color: padColor,
        roughness: 0.65,
        metalness: 0.05,
      });
      const padMesh = new THREE.Mesh(padGeo, padMat);
      padMesh.position.y = 0.012;
      bayGroup.add(padMesh);

      // Partition Walls: Airlock uses axial (-X/+X) walk-through vestibule framing the endcap viewport!
      const partitionMat = new THREE.MeshStandardMaterial({
        color: isSelected
          ? 0xe6f4fe
          : isHighlighted
            ? 0xfef3c7
            : isOnActiveDeck
              ? 0xf6f9fc
              : 0xe6edf6,
        map: sharedWallTexRef.current,
        roughness: 0.5,
        metalness: 0.08,
      });

      const accentHex = isSelected
        ? '#0284C7'
        : sev === 'CRITICAL'
          ? '#E11D48'
          : sev === 'WARNING'
            ? '#D97706'
            : cat.color;
      const trimMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(accentHex),
        roughness: 0.35,
        metalness: 0.25,
      });

      const area = (z.width * z.height).toFixed(1);
      const vol = (z.width * z.height * z.zHeight).toFixed(1);
      const signTex = getCachedSignTex(
        z.label,
        `${area}m² • ${vol}m³ • ${cat.illuminanceLux} LX`,
        cat.color,
        sev
      );
      const signMat = new THREE.MeshStandardMaterial({
        map: signTex,
        roughness: 0.35,
        metalness: 0.05,
      });

      if (z.type === 'airlock') {
        // Port/Starboard longitudinal side walls leaving -X/+X open so the circular hatch viewport shines down the corridor
        const sideLenGeo = new THREE.BoxGeometry(z.width, wallH, wallT);
        for (const sz of [-z.height / 2 + wallT / 2, z.height / 2 - wallT / 2]) {
          const sw = new THREE.Mesh(sideLenGeo, partitionMat);
          sw.position.set(0, wallH / 2, sz);
          bayGroup.add(sw);
        }

        const faceX = centerX >= 0 ? -z.width / 2 : z.width / 2;
        const doorW = Math.min(1.05, z.height * 0.58);
        const doorH = Math.min(wallH - 0.28, 1.9);
        const jambD = Math.max(0.12, (z.height - doorW) / 2);

        for (const sideSign of [-1, 1] as const) {
          const jambGeo = new THREE.BoxGeometry(wallT, wallH, jambD);
          const jamb = new THREE.Mesh(jambGeo, partitionMat);
          jamb.position.set(faceX, wallH / 2, sideSign * (z.height / 2 - jambD / 2));
          bayGroup.add(jamb);
        }

        if (wallH > doorH + 0.05) {
          const lintelH = wallH - doorH;
          const lintelGeo = new THREE.BoxGeometry(wallT, lintelH, doorW);
          const lintel = new THREE.Mesh(lintelGeo, partitionMat);
          lintel.position.set(faceX, doorH + lintelH / 2, 0);
          bayGroup.add(lintel);
        }

        const postGeo = new THREE.BoxGeometry(wallT + 0.02, doorH, 0.04);
        for (const sideSign of [-1, 1] as const) {
          const post = new THREE.Mesh(postGeo, brushedMetalMat);
          post.position.set(faceX, doorH / 2, sideSign * (doorW / 2));
          bayGroup.add(post);
        }

        const topTrimGeo = new THREE.BoxGeometry(wallT + 0.02, 0.05, z.height + 0.01);
        const topTrim = new THREE.Mesh(topTrimGeo, trimMat);
        topTrim.position.set(faceX, wallH - 0.025, 0);
        bayGroup.add(topTrim);

        const signW = Math.min(0.95, doorW * 0.92);
        const signH = signW * 0.28;
        const wallSignGeo = new THREE.PlaneGeometry(signW, signH);
        const wallSign = new THREE.Mesh(wallSignGeo, signMat);
        wallSign.position.set(
          faceX + (centerX >= 0 ? -wallT / 2 - 0.01 : wallT / 2 + 0.01),
          Math.min(wallH - signH / 2 - 0.06, doorH + 0.14),
          0
        );
        wallSign.rotation.y = centerX >= 0 ? -Math.PI / 2 : Math.PI / 2;
        bayGroup.add(wallSign);
        if (isPlanarCustom) {
          const radius = Math.min(doorW * 0.49, doorH * 0.43);
          const collar = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.045, 10, 32), brushedMetalMat);
          collar.rotation.y = Math.PI / 2;
          collar.position.set(faceX, doorH / 2, 0);
          bayGroup.add(collar);
        }
      } else {
        const backWallGeo = new THREE.BoxGeometry(z.width, wallH, wallT);
        const backWall = new THREE.Mesh(backWallGeo, partitionMat);
        backWall.position.set(0, wallH / 2, backZ);
        bayGroup.add(backWall);

        const sideWallGeo = new THREE.BoxGeometry(wallT, wallH, z.height);
        for (const sx of [-z.width / 2 + wallT / 2, z.width / 2 - wallT / 2]) {
          const sideWall = new THREE.Mesh(sideWallGeo, partitionMat);
          sideWall.position.set(sx, wallH / 2, 0);
          bayGroup.add(sideWall);
        }

        // Corridor-facing Wall with Framed Crew Doorway Opening (0.85m wide)
        const doorW = Math.min(0.85, z.width * 0.48);
        const doorH = Math.min(wallH - 0.34, 1.76);
        const jambW = Math.max(0.12, (z.width - doorW) / 2);

        for (const sideSign of [-1, 1] as const) {
          const jambGeo = new THREE.BoxGeometry(jambW, wallH, wallT);
          const jamb = new THREE.Mesh(jambGeo, partitionMat);
          jamb.position.set(sideSign * (z.width / 2 - jambW / 2), wallH / 2, corridorZ);
          bayGroup.add(jamb);
        }

        if (wallH > doorH + 0.05) {
          const lintelH = wallH - doorH;
          const lintelGeo = new THREE.BoxGeometry(doorW, lintelH, wallT);
          const lintel = new THREE.Mesh(lintelGeo, partitionMat);
          lintel.position.set(0, doorH + lintelH / 2, corridorZ);
          bayGroup.add(lintel);
        }

        // Brushed-Aluminum Doorway Frame Trim
        const framePostGeo = new THREE.BoxGeometry(0.035, doorH, wallT + 0.02);
        for (const sideSign of [-1, 1] as const) {
          const post = new THREE.Mesh(framePostGeo, brushedMetalMat);
          post.position.set(sideSign * (doorW / 2), doorH / 2, corridorZ);
          bayGroup.add(post);
        }

        const topTrimGeo = new THREE.BoxGeometry(z.width + 0.01, 0.05, wallT + 0.018);
        const topTrim = new THREE.Mesh(topTrimGeo, trimMat);
        topTrim.position.set(0, wallH - 0.025, corridorZ);
        bayGroup.add(topTrim);

        // ISS / Dragon Brushed-Metal Grab Handrail mounted on corridor face
        const railSpan = Math.min(0.65, jambW - 0.08);
        if (railSpan >= 0.22) {
          const railOffsetZ = corridorZ + (doorOnPositiveZ ? 0.055 : -0.055);
          const railCenterX = z.width / 2 - jambW / 2;
          const railGeo = new THREE.CylinderGeometry(0.013, 0.013, railSpan, 10);
          railGeo.rotateZ(Math.PI / 2);
          const rail = new THREE.Mesh(railGeo, brushedMetalMat);
          rail.position.set(railCenterX, Math.min(1.05, wallH * 0.55), railOffsetZ);
          bayGroup.add(rail);

          for (const endS of [-1, 1] as const) {
            const postGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.05, 8);
            postGeo.rotateX(Math.PI / 2);
            const standoff = new THREE.Mesh(postGeo, handrailPostMat);
            standoff.position.set(
              railCenterX + endS * (railSpan * 0.42),
              Math.min(1.05, wallH * 0.55),
              corridorZ + (doorOnPositiveZ ? 0.03 : -0.03)
            );
            bayGroup.add(standoff);
          }
        }

        const lintelSpan = wallH - doorH;
        const mountOnLintel = lintelSpan >= 0.28;
        const signW = mountOnLintel
          ? Math.min(0.84, z.width * 0.56)
          : Math.min(0.68, Math.max(0.3, jambW - 0.08));
        const signH = signW * 0.28;
        const wallSignGeo = new THREE.PlaneGeometry(signW, signH);
        const wallSign = new THREE.Mesh(wallSignGeo, signMat);
        wallSign.position.set(
          mountOnLintel ? 0 : -z.width / 2 + jambW / 2,
          mountOnLintel
            ? doorH + (lintelSpan - 0.05) * 0.48
            : Math.min(wallH - signH / 2 - 0.08, 1.25),
          corridorZ + (doorOnPositiveZ ? wallT / 2 + 0.008 : -wallT / 2 - 0.008)
        );
        if (!doorOnPositiveZ) wallSign.rotation.y = Math.PI;
        bayGroup.add(wallSign);
      }

      // Horizontal top-readable placard inside bay for Orbit / Top camera clarity
      if (!isFP) {
        const roofSignGeo = new THREE.PlaneGeometry(
          Math.min(z.width * 0.82, 1.45),
          Math.min(z.width * 0.82, 1.45) * 0.28
        );
        const roofSign = new THREE.Mesh(roofSignGeo, signMat);
        roofSign.rotation.x = -Math.PI / 2;
        roofSign.position.set(0, 0.03, 0);
        bayGroup.add(roofSign);
      }

      // Cabin equipment remains inside the modeled zone and follows local gravity.
      if (z.type === 'crew_quarters' && mission.gravity === '0g') {
        const berthCount = Math.min(2, estimateBunkCapacity(z));
        const berthHeight = Math.min(1.74, fullH - 0.1, wallH + 0.16);
        const berthWidth = Math.min(0.64, (z.width - 0.2) / berthCount);
        const bagMat = new THREE.MeshStandardMaterial({ color: 0x426484, roughness: 0.83 });
        const frameGeo = new THREE.BoxGeometry(berthWidth, berthHeight, 0.17);
        const bagRadius = berthWidth * 0.34;
        const bagGeo = new THREE.CapsuleGeometry(bagRadius, Math.max(0.05, berthHeight - bagRadius * 2 - 0.11), 5, 12);
        bagGeo.scale(1, 1, 0.27);
        const restraintGeo = new THREE.BoxGeometry(berthWidth * 0.78, 0.035, 0.025);
        const front = backZ > 0 ? -1 : 1;
        for (let berth = 0; berth < berthCount; berth++) {
          const x = (berth - (berthCount - 1) / 2) * (berthWidth + 0.08);
          const frame = new THREE.Mesh(frameGeo, brushedMetalMat);
          frame.position.set(x, berthHeight / 2 + 0.06, backZ + front * 0.14);
          bayGroup.add(frame);
          const bag = new THREE.Mesh(bagGeo, bagMat);
          bag.position.copy(frame.position);
          bag.position.z += front * 0.11;
          bayGroup.add(bag);
          for (const fraction of [0.36, 0.65]) {
            const restraint = new THREE.Mesh(restraintGeo, trimMat);
            restraint.position.set(x, berthHeight * fraction + 0.06, bag.position.z + front * 0.065);
            bayGroup.add(restraint);
          }
        }
      } else if (z.type === 'crew_quarters') {
        const bunkGeo = new THREE.BoxGeometry(
          Math.min(1.65, z.width - 0.35),
          0.32,
          Math.min(0.75, z.height * 0.45)
        );
        const bunkMat = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.75 });
        const bunk = new THREE.Mesh(bunkGeo, bunkMat);
        bunk.position.set(0, 0.38, backZ * 0.52);
        bayGroup.add(bunk);
      } else if (z.type === 'galley' && mission.gravity === '0g') {
        const rackW = Math.min(1.45, z.width - 0.15);
        const rackH = Math.min(1.58, wallH + 0.08);
        const front = backZ > 0 ? -1 : 1;
        const rack = new THREE.Mesh(new THREE.BoxGeometry(rackW, rackH, 0.36), brushedMetalMat);
        rack.position.set(0, rackH / 2 + 0.03, backZ + front * 0.24);
        bayGroup.add(rack);
        const panelMat = new THREE.MeshStandardMaterial({ color: 0x263b50, roughness: 0.55 });
        const panelGeo = new THREE.BoxGeometry(rackW * 0.83, rackH * 0.2, 0.025);
        const gripGeo = new THREE.BoxGeometry(rackW * 0.23, 0.034, 0.045);
        for (const fraction of [0.19, 0.44, 0.72]) {
          const panel = new THREE.Mesh(panelGeo, panelMat);
          panel.position.set(0, rackH * fraction, rack.position.z + front * 0.19);
          bayGroup.add(panel);
          const grip = new THREE.Mesh(gripGeo, trimMat);
          grip.position.copy(panel.position);
          grip.position.z += front * 0.025;
          bayGroup.add(grip);
        }
      } else if (z.type === 'galley') {
        const tableTopGeo = new THREE.CylinderGeometry(
          Math.min(0.55, z.width * 0.28),
          Math.min(0.55, z.width * 0.28),
          0.04,
          24
        );
        const tableTop = new THREE.Mesh(tableTopGeo, brushedMetalMat);
        tableTop.position.set(0, 0.82, 0);
        bayGroup.add(tableTop);

        const pedGeo = new THREE.CylinderGeometry(0.06, 0.14, 0.8, 16);
        const ped = new THREE.Mesh(pedGeo, brushedMetalMat);
        ped.position.set(0, 0.4, 0);
        bayGroup.add(ped);
      } else if (z.type === 'work') {
        const desk = new THREE.Mesh(
          new THREE.BoxGeometry(z.width * 0.7, 0.07, z.height * 0.36),
          brushedMetalMat
        );
        desk.position.set(0, 0.78, backZ * 0.45);
        bayGroup.add(desk);

        const consoleScreen = new THREE.Mesh(
          new THREE.BoxGeometry(z.width * 0.42, 0.32, 0.04),
          new THREE.MeshStandardMaterial({ color: 0x312e81, roughness: 0.55 })
        );
        consoleScreen.position.set(0, 1.02, backZ * 0.63);
        bayGroup.add(consoleScreen);
      } else if (z.type === 'storage' || z.type === 'eclss') {
        // Stacked white CTB cargo / water-wall transfer bags on ISPR rack shelves
        const bagMat = new THREE.MeshStandardMaterial({ color: 0xeef2f6, roughness: 0.65 });
        for (let row = 0; row < 2; row++) {
          for (const bx of [-0.32, 0.32]) {
            if (Math.abs(bx) + 0.28 > z.width / 2) continue;
            const bagGeo = new THREE.BoxGeometry(0.46, 0.34, Math.min(0.55, z.height * 0.4));
            const bag = new THREE.Mesh(bagGeo, bagMat);
            bag.position.set(bx, 0.28 + row * 0.42, backZ * 0.48);
            bayGroup.add(bag);
          }
        }
      } else if (z.type === 'exercise') {
        const deckPadGeo = new THREE.BoxGeometry(
          Math.min(1.25, z.width - 0.35),
          0.12,
          Math.min(0.8, z.height * 0.5)
        );
        const deckPadMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5 });
        const deckPad = new THREE.Mesh(deckPadGeo, deckPadMat);
        deckPad.position.set(0, 0.08, backZ * 0.35);
        bayGroup.add(deckPad);

        const barGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.95, 12);
        barGeo.rotateZ(Math.PI / 2);
        const bar = new THREE.Mesh(barGeo, brushedMetalMat);
        bar.position.set(0, 1.15, backZ * 0.35);
        bayGroup.add(bar);
      } else if (z.type === 'medical' || z.type === 'storm_shelter' || z.type === 'custom') {
        const couchGeo = new THREE.BoxGeometry(
          Math.min(1.45, z.width - 0.35),
          z.type === 'custom' ? 0.85 : 0.42,
          Math.min(0.68, z.height * 0.44)
        );
        const couchMat = new THREE.MeshStandardMaterial({
          color:
            z.type === 'custom'
              ? new THREE.Color(cat.color).lerp(new THREE.Color(0xe2e8f0), 0.55)
              : z.type === 'storm_shelter'
                ? 0xcbd5e1
                : 0xe0f2fe,
          roughness: 0.52,
          metalness: z.type === 'custom' ? 0.22 : 0.05,
        });
        const couch = new THREE.Mesh(couchGeo, couchMat);
        couch.position.set(0, z.type === 'custom' ? 0.45 : 0.24, backZ * 0.45);
        bayGroup.add(couch);
      }

      group.add(bayGroup);
    }

    // 3b. Micrometeorite Hull Breach 3D Red Containment Barrier when Drill Active
    if (!readonly && store.activeDrill === 'hull_breach' && store.breachRect) {
      const br = store.breachRect;
      const brGeo = new THREE.BoxGeometry(br.width, deckHeight * 0.88, br.height);
      const brMat = new THREE.MeshStandardMaterial({
        color: 0xe11d48,
        emissive: new THREE.Color(0xbe123c),
        emissiveIntensity: 0.55,
        transparent: true,
        opacity: 0.32,
        roughness: 0.4,
      });
      const brMesh = new THREE.Mesh(brGeo, brMat);
      brMesh.position.set(
        br.x + br.width / 2 - cx,
        br.deck * deckHeight + deckHeight * 0.44,
        br.y + br.height / 2 - cz
      );
      group.add(brMesh);
    }

    // 4. Subtle Glowing Emerald Floor Guide along Active A->B Path (+ Start A / Destination B Rings)
    const activeDeckIdx = readonly ? 0 : store.activeDeck;
    if (activeRoute.reachable && activeRoute.points.length >= 2) {
      const egressMat = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: new THREE.Color(0x10b981),
        emissiveIntensity: 1.15,
        roughness: 0.25,
      });
      egressStripMaterialsRef.current.push(egressMat);

      const yPos = activeDeckIdx * deckHeight + 0.018;
      for (let i = 0; i < activeRoute.points.length - 1; i++) {
        const a = activeRoute.points[i];
        const b = activeRoute.points[i + 1];
        const dx = b.x - a.x;
        const dz = b.y - a.y;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.02) continue;

        const segGeo = new THREE.BoxGeometry(segLen + 0.04, 0.012, 0.065);
        const segMesh = new THREE.Mesh(segGeo, egressMat);
        segMesh.position.set((a.x + b.x) / 2 - cx, yPos, (a.y + b.y) / 2 - cz);
        segMesh.rotation.y = -Math.atan2(dz, dx);
        group.add(segMesh);
      }

      // Subtle Start A (Green) and Destination B (Coral) floor target rings
      const ringGeoA = new THREE.RingGeometry(0.14, 0.22, 28);
      ringGeoA.rotateX(-Math.PI / 2);
      const ringMatA = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: new THREE.Color(0x10b981),
        emissiveIntensity: 0.9,
        side: THREE.DoubleSide,
      });
      const ringA = new THREE.Mesh(ringGeoA, ringMatA);
      ringA.position.set(activeRoute.pointA.x - cx, yPos + 0.004, activeRoute.pointA.y - cz);
      group.add(ringA);

      const ringGeoB = new THREE.RingGeometry(0.15, 0.24, 28);
      ringGeoB.rotateX(-Math.PI / 2);
      const ringMatB = new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        emissive: new THREE.Color(0xf43f5e),
        emissiveIntensity: 1.1,
        side: THREE.DoubleSide,
      });
      const ringB = new THREE.Mesh(ringGeoB, ringMatB);
      ringB.position.set(activeRoute.pointB.x - cx, yPos + 0.004, activeRoute.pointB.y - cz);
      group.add(ringB);
    }

    // Secondary Egress Guides when in default non-custom mode
    if (!activeRoute.isCustom && (store.showEgressOverlay || readonly)) {
      const secondaryMat = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: new THREE.Color(0x10b981),
        emissiveIntensity: 0.75,
        roughness: 0.3,
      });
      egressStripMaterialsRef.current.push(secondaryMat);

      for (const p of report.egress.airlockPaths) {
        if (!p.reachable || p.points.length < 2) continue;
        const yPos = p.deck * deckHeight + 0.014;
        for (let i = 0; i < p.points.length - 1; i++) {
          const a = p.points[i];
          const b = p.points[i + 1];
          const dx = b.x - a.x;
          const dz = b.y - a.y;
          const segLen = Math.hypot(dx, dz);
          if (segLen < 0.02) continue;

          const segGeo = new THREE.BoxGeometry(segLen + 0.03, 0.009, 0.042);
          const segMesh = new THREE.Mesh(segGeo, secondaryMat);
          segMesh.position.set((a.x + b.x) / 2 - cx, yPos, (a.y + b.y) / 2 - cz);
          segMesh.rotation.y = -Math.atan2(dz, dx);
          group.add(segMesh);
        }
      }

      // 3D Storm Shelter Egress Ribbons (Parity with backup-v1 + Solar Particle Event Drill)
      const shelterMat = new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        emissive: new THREE.Color(0x38bdf8),
        emissiveIntensity: 0.7,
        roughness: 0.3,
      });
      egressStripMaterialsRef.current.push(shelterMat);
      for (const p of report.egress.shelterPaths) {
        if (!p.reachable || p.points.length < 2) continue;
        const yPos = p.deck * deckHeight + 0.011;
        for (let i = 0; i < p.points.length - 1; i++) {
          const a = p.points[i];
          const b = p.points[i + 1];
          const dx = b.x - a.x;
          const dz = b.y - a.y;
          const segLen = Math.hypot(dx, dz);
          if (segLen < 0.02) continue;

          const segGeo = new THREE.BoxGeometry(segLen + 0.02, 0.008, 0.032);
          const segMesh = new THREE.Mesh(segGeo, shelterMat);
          segMesh.position.set((a.x + b.x) / 2 - cx, yPos, (a.y + b.y) / 2 - cz);
          segMesh.rotation.y = -Math.atan2(dz, dx);
          group.add(segMesh);
        }
      }
    }

    // 5. 3D Overhead IMV Ventilation / CO2 Airflow Duct Ribbons (Parity with backup-v1)
    if (!readonly && store.showAirflowOverlay) {
      for (const af of report.airflowLinks ?? []) {
        if (af.points.length < 2) continue;
        const yPos = af.deck * deckHeight + deckHeight - 0.24;
        const vecs = af.points.map((pt) => new THREE.Vector3(pt.x - cx, yPos, pt.y - cz));
        const lineGeo = new THREE.BufferGeometry().setFromPoints(vecs);
        const lineMat = new THREE.LineBasicMaterial({
          color: af.stagnantRisk ? 0xe11d48 : 0x0284c7,
          transparent: true,
          opacity: 0.8,
        });
        const line = new THREE.Line(lineGeo, lineMat);
        group.add(line);
      }
    }
  }, [
    mission,
    zones,
    report,
    activeRoute,
    cameraPreset,
    readonly,
    fullScreenWalk,
    pipMode,
    store.activeDeck,
    store.activeDrill,
    store.breachRect,
    store.selectedZoneId,
    store.highlightedZoneIds,
    store.showEgressOverlay,
    store.showAirflowOverlay,
    store.showOrientationCues,
  ]);

  if (webglError) {
    return (
      <div className="w-full h-full bg-[var(--surface-canvas)] flex flex-col items-center justify-center p-6 text-center">
        <Video className="w-7 h-7 text-[var(--text-muted)] mb-2" />
        <div className="text-xs font-semibold text-[var(--text-primary)]">
          3D WebGL Viewport Unavailable
        </div>
        <div className="text-[11px] text-[var(--text-muted)] mt-1">{webglError}</div>
      </div>
    );
  }

  const score = report.score;
  const readinessBadge =
    score >= 85
      ? { text: `${score}/100 Modeled layout score`, cls: 'bg-emerald-500/15 text-emerald-900 border-emerald-500/30' }
      : score >= 60
        ? { text: `${score}/100 Modeled layout score`, cls: 'bg-amber-500/15 text-amber-900 border-amber-500/30' }
        : { text: `${score}/100 Modeled layout score`, cls: 'bg-rose-500/15 text-rose-900 border-rose-500/30' };

  return (
    <div className="relative w-full h-full bg-[#DCE5F0] overflow-hidden select-none">
      {/* WebGL Canvas */}
      <div ref={containerRef} className="w-full h-full" />

      {contextLost && (
        <div className="absolute inset-0 z-30 bg-white/85 backdrop-blur-md flex items-center justify-center text-xs text-slate-800 font-mono-telemetry">
          WebGL Context Paused — Restoring GPU Surface…
        </div>
      )}

      {/* Picture-in-Picture (PiP) Corner Preview Overlay */}
      {pipMode && !readonly && (
        <>
          <div className="absolute top-2 left-2 z-20 frosted-pill rounded-full px-2 py-0.5 flex items-center gap-1.5 text-[10px] font-medium text-slate-800 pointer-events-none">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>A</span>
            <span className="text-slate-400">→</span>
            <span className="w-2 h-2 rounded-full bg-rose-500" />
            <span>B</span>
            {activeRoute.reachable && (
              <span className="font-mono-telemetry text-slate-600">
                • {activeRoute.distanceM.toFixed(1)}m
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => store.setViewportMode('3d')}
            className="absolute top-2 right-2 z-20 frosted-pill hover:bg-white rounded-full px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-900 cursor-pointer transition-colors"
            title="Expand to Full-Screen 3D Cabin Walkthrough"
          >
            <Maximize2 className="w-3 h-3 text-sky-700" />
            <span>Expand 3D</span>
          </button>

          <button
            type="button"
            onClick={startEgressWalkthrough}
            className="absolute bottom-2 left-2 z-20 rounded-full px-2 py-0.5 bg-emerald-600/90 hover:bg-emerald-700 text-white text-[10px] font-semibold inline-flex items-center gap-1 shadow-xs cursor-pointer transition-colors"
            title="Preview Walk A→B Path"
          >
            <Play className="w-2.5 h-2.5 fill-current" />
            <span>{walkingEgress ? 'Walking…' : 'Walk A→B'}</span>
          </button>
        </>
      )}

      {/* Full-Screen "3D Walk" Ultra-Minimal Frosted-Glass Pill HUD */}
      {fullScreenWalk && !pipMode && !readonly && (
        <>
          {/* 1. Centered Top Pill: "Space Habitat Studio", "2D | 3D" toggle, modeled layout score badge */}
          <div className="absolute top-3.5 left-1/2 -translate-x-1/2 z-20 frosted-pill rounded-full px-3 py-1.5 flex items-center gap-2.5 text-xs max-w-[94vw]">
            <span className="font-semibold text-slate-900 tracking-tight whitespace-nowrap hidden sm:inline">
              Space Habitat Studio
            </span>

            <div
              role="group"
              aria-label="Switch 2D or 3D"
              className="flex items-center bg-slate-900/8 rounded-full p-0.5 gap-0.5"
            >
              <button
                type="button"
                onClick={() => store.setViewportMode('2d')}
                className="px-2.5 py-0.5 rounded-full text-xs font-medium text-slate-700 hover:text-slate-950 transition-colors cursor-pointer"
              >
                2D
              </button>
              <button
                type="button"
                aria-pressed="true"
                onClick={() => setCameraPreset('first_person')}
                className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white text-slate-950 shadow-xs cursor-pointer"
              >
                3D
              </button>
              <button
                type="button"
                onClick={() => store.setViewportMode('split')}
                title="Split 2D + 3D View"
                className="p-1 rounded-full text-slate-600 hover:text-slate-950 transition-colors cursor-pointer"
              >
                <SplitSquareVertical className="w-3.5 h-3.5" />
              </button>
            </div>

            <span
              className={`px-2.5 py-0.5 rounded-full border text-[11px] font-mono-telemetry font-semibold whitespace-nowrap ${readinessBadge.cls}`}
            >
              {readinessBadge.text}
            </span>

            {store.activeDrill !== 'none' && (
              <button
                type="button"
                onClick={store.endDrill}
                className="px-2.5 py-0.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <XCircle className="w-3 h-3" />
                <span>End Drill</span>
              </button>
            )}
          </div>

          {/* 2. Top-Right Pill: "Orbit | Top | Cutaway | Snapshot" */}
          <div className="absolute top-3.5 right-3.5 z-20 frosted-pill rounded-full px-1.5 py-1 flex items-center gap-0.5 text-xs">
            {(
              [
                { id: 'perspective', label: 'Orbit', icon: <Video className="w-3 h-3" /> },
                { id: 'top', label: 'Top', icon: <Layers className="w-3 h-3" /> },
                { id: 'cutaway', label: 'Cutaway', icon: <Eye className="w-3 h-3" /> },
              ] as const
            ).map((btn) => {
              const active = cameraPreset === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCameraPreset(active ? 'first_person' : btn.id)}
                  title={active ? 'Return to First-Person Cabin Walk' : `${btn.label} Camera`}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-700 hover:text-slate-950 hover:bg-slate-900/6'
                  }`}
                >
                  {btn.icon}
                  <span className="hidden md:inline">{btn.label}</span>
                </button>
              );
            })}

            <div className="h-3.5 w-px bg-slate-300/80 mx-0.5" />

            <button
              type="button"
              onClick={handleSnapshot}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium text-slate-700 hover:text-slate-950 hover:bg-slate-900/6 transition-colors cursor-pointer"
              title="Save Layout Snapshot"
            >
              {snapToast ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  <span className="text-emerald-700 font-semibold">Saved</span>
                </>
              ) : (
                <>
                  <Camera className="w-3 h-3" />
                  <span className="hidden md:inline">Snapshot</span>
                </>
              )}
            </button>
          </div>
        </>
      )}

      {/* Compact Top-Right Camera + Snapshot Pill when in Split Mode */}
      {!fullScreenWalk && !pipMode && !readonly && (
        <div className="absolute top-2.5 right-2.5 z-20 frosted-pill rounded-full px-1.5 py-0.5 flex items-center gap-0.5">
          {(
            [
              { id: 'first_person', label: 'Crew Eye' },
              { id: 'perspective', label: 'Orbit' },
              { id: 'top', label: 'Top' },
              { id: 'cutaway', label: 'Cutaway' },
            ] as const
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              aria-pressed={cameraPreset === btn.id}
              onClick={() => setCameraPreset(btn.id)}
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                cameraPreset === btn.id
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-700 hover:text-slate-950 hover:bg-slate-900/6'
              }`}
            >
              {btn.label}
            </button>
          ))}
          <div className="h-3 w-px bg-slate-300/80 mx-0.5" />
          <button
            type="button"
            onClick={handleSnapshot}
            title="Save Layout Snapshot"
            className="px-2 py-0.5 rounded-full text-[11px] font-medium text-slate-700 hover:text-slate-950 hover:bg-slate-900/6 inline-flex items-center gap-1 cursor-pointer"
          >
            {snapToast ? (
              <Check className="w-3 h-3 text-emerald-600" />
            ) : (
              <Camera className="w-3 h-3" />
            )}
            <span className="hidden sm:inline">{snapToast ? 'Saved' : 'Snapshot'}</span>
          </button>
        </div>
      )}

      {/* Bottom HUD: Fullscreen uses left + centered pills; Split stacks cleanly so lighting & walk never collide */}
      {!pipMode && !readonly && (
        <div
          className={
            fullScreenWalk
              ? ''
              : 'absolute bottom-2.5 left-2.5 right-2.5 z-20 flex flex-col items-start gap-1.5 pointer-events-none'
          }
        >
          {/* 3. Lighting & 0G Ref Pill */}
          <div
            className={`${
              fullScreenWalk
                ? 'absolute bottom-3.5 left-3.5 z-20'
                : 'pointer-events-auto max-w-full overflow-x-auto'
            } frosted-pill rounded-full px-1.5 py-1 flex items-center gap-1 text-xs`}
          >
            <div role="group" aria-label="Cabin Lighting" className="flex items-center gap-0.5 shrink-0">
              {(
                [
                  { id: 'day', label: 'Day', icon: <Sun className="w-3 h-3" /> },
                  { id: 'sleep', label: 'Sleep', icon: <Moon className="w-3 h-3" /> },
                  { id: 'emergency', label: 'Alert', icon: <Siren className="w-3 h-3" /> },
                ] as const
              ).map((lm) => {
                const active = lightingMode === lm.id;
                return (
                  <button
                    key={lm.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => store.setLightingMode(lm.id)}
                    className={`flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? lm.id === 'emergency'
                          ? 'bg-rose-600 text-white'
                          : lm.id === 'sleep'
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:text-slate-950 hover:bg-slate-900/6'
                    }`}
                  >
                    {lm.icon}
                    <span>{lm.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="h-3.5 w-px bg-slate-300/80 mx-0.5 shrink-0" />

            <button
              type="button"
              aria-pressed={store.showOrientationCues}
              onClick={store.toggleOrientationCues}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                store.showOrientationCues
                  ? 'bg-sky-600/15 text-sky-900 font-semibold'
                  : 'text-slate-700 hover:text-slate-950 hover:bg-slate-900/6'
              }`}
              title="Toggle 0G Local-Vertical Reference Stripe"
            >
              <Compass className="w-3 h-3" />
              <span>0G Ref</span>
            </button>

            {mission.hull.decks > 1 && (
              <>
                <div className="h-3.5 w-px bg-slate-300/80 mx-0.5 shrink-0" />
                <div role="group" aria-label="3D Deck Switcher" className="flex items-center gap-0.5 shrink-0">
                  {Array.from({ length: mission.hull.decks }).map((_, d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => store.setActiveDeck(d)}
                      className={`px-2 py-0.5 rounded-full text-[11px] font-mono-telemetry transition-colors cursor-pointer ${
                        store.activeDeck === d
                          ? 'bg-sky-600 text-white font-semibold'
                          : 'text-slate-700 hover:text-slate-950 hover:bg-slate-900/6'
                      }`}
                    >
                      D{d + 1}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* 4. Walk Controls Pill: "WASD to Float • Walk A→B Path • Turn 180°" */}
          <div
            className={`${
              fullScreenWalk
                ? 'absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20'
                : 'pointer-events-auto'
            } frosted-pill rounded-full px-3 py-1 flex items-center gap-2 text-[11px] whitespace-nowrap max-w-full overflow-x-auto`}
          >
            <button
              type="button"
              onClick={() => setCameraPreset('first_person')}
              className={`font-medium transition-colors cursor-pointer ${
                cameraPreset === 'first_person'
                  ? 'text-slate-800'
                  : 'text-sky-700 hover:text-sky-900 font-semibold'
              }`}
              title="Enter First-Person Cabin Walk"
            >
              WASD to Float
            </button>

            <span className="text-slate-300">•</span>

            <button
              type="button"
              onClick={startEgressWalkthrough}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-colors cursor-pointer"
            >
              <Play className="w-2.5 h-2.5 fill-current" />
              <span>{walkingEgress ? 'Walking A→B…' : 'Walk A→B Path'}</span>
            </button>

            <span className="text-slate-300">•</span>

            <button
              type="button"
              onClick={turnCrewEye180}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-slate-700 hover:text-slate-950 hover:bg-slate-900/6 font-medium transition-colors cursor-pointer"
              title="Turn Astronaut View 180°"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Turn 180°</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
