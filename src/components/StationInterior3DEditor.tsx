import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type {
  FloorDisplayState,
  FreeformFixture,
  FreeformSlab,
  FreeformSlabKind,
  FreeformStationLayout,
  FreeformSwitch,
  FreeformSwitchKind,
  FreeformTrack,
  MetroLine,
  StationFloorId,
  StationVec2,
} from '../types/metro';
import {
  RENDER_PALETTE,
  STATION_CONSTANTS,
  type TrainFormationPreset,
} from '../utils/stationConstants';
import {
  buildFormationRulerGroup,
  buildFreeformStationGroup,
  buildSlabEditHandlesGroup,
  buildTerrainGroup,
  createInfiniteGridMesh,
  disposeObjectTree,
} from '../utils/station3dBuilder';
import {
  buildSwitchCurves,
  buildTrackCurve,
  clampExitToConcourse,
  estimateTrackCurveMetrics,
  findBestSwitchCandidate,
  findNearestTrackSnapNode,
  getFloorY,
  getStationOrigin,
  polygonAreaSqm,
  resolveGateClearance,
  uid,
  worldToStationLocal,
  type TrackCurveMetrics,
  type TrackSnapNodeResult,
} from '../utils/stationInteriorFreeform';
import type { ContextInspectorState } from './StationContextInspector';

export type Station3DTool =
  | 'select'
  | 'slab-concourse'
  | 'slab-paid'
  | 'slab-platform'
  | 'track'
  | 'switch-single'
  | 'switch-scissors'
  | 'switch-turnout'
  | 'escalator'
  | 'stairs'
  | 'elevator'
  | 'gate'
  | 'exit'
  | 'psd'
  | 'wall'
  | 'tvm'
  | 'service-desk'
  | 'signage'
  | 'ad-box'
  | 'equipment-room'
  | 'hydrant'
  | 'measure'
  | 'delete';

export interface SelectedStationEntity {
  id: string;
  type: 'slab' | 'track' | 'switch' | 'fixture';
}

interface MeasurePoint3D {
  x: number;
  y: number;
  z: number;
}

interface StationInterior3DEditorProps {
  layout: FreeformStationLayout;
  activeFloor: StationFloorId;
  floorStates: Record<StationFloorId, FloorDisplayState>;
  servingLines: MetroLine[];
  activeTool: Station3DTool;
  selectedLineId: string;
  toolRotation: number;
  selectedEntity: SelectedStationEntity | null;
  enforceBudget: boolean;
  availableBudgetYi: number;
  baselineCostYi: number;
  currentCostYi: number;
  nodeSnapEnabled?: boolean;
  tangentSnapEnabled?: boolean;
  orthoLock?: boolean;
  angleStepDeg?: number;
  formationRuler?: TrainFormationPreset;
  resetCameraSignal?: number;
  fitCameraSignal?: number;
  terrainOverviewSignal?: number;
  onRotateByDelta: (deltaDeg: number) => void;
  onSelectEntity: (entity: SelectedStationEntity | null) => void;
  onContextInspect?: (ctx: ContextInspectorState | null) => void;
  onUpdateLayoutLive?: (updater: (prev: FreeformStationLayout) => FreeformStationLayout) => void;
  onCommitLayout: (updater: (prev: FreeformStationLayout) => FreeformStationLayout) => void;
  onNotify?: (msg: string) => void;
}

function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const str = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '');
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(str);
    }
  } catch {
    // ignore
  }
  return false;
}

function snapValue(val: number, shift: boolean): number {
  return shift ? Math.round(val / 2) * 2 : Number(val.toFixed(2));
}

function applyOrthoConstraint(anchor: StationVec2 | undefined, pt: StationVec2, ortho: boolean): StationVec2 {
  if (!ortho || !anchor) return pt;
  const dx = Math.abs(pt.x - anchor.x);
  const dz = Math.abs(pt.z - anchor.z);
  return dx >= dz ? { x: pt.x, z: anchor.z } : { x: anchor.x, z: pt.z };
}

function estimateSingleActionCostYi(
  tool: Station3DTool,
  draftPts: StationVec2[],
  cursor: StationVec2 | null
): number {
  if (tool.startsWith('slab-')) {
    const pts = cursor ? [...draftPts, cursor] : draftPts;
    if (pts.length < 3) return 0;
    return polygonAreaSqm(pts) * 0.00052;
  }
  if (tool === 'track') {
    const pts = cursor ? [...draftPts, cursor] : draftPts;
    if (pts.length < 2) return 0;
    return buildTrackCurve(pts).getLength() * 0.0038;
  }
  if (tool.startsWith('switch-')) return 0.14;
  if (tool === 'escalator') return 0.05;
  if (tool === 'stairs') return 0.02;
  if (tool === 'elevator') return 0.08;
  if (tool === 'exit') return 0.18;
  if (tool === 'tvm') return 0.024;
  if (tool === 'service-desk') return 0.025;
  if (tool === 'signage') return 0.004;
  if (tool === 'ad-box') return 0.003;
  if (tool === 'equipment-room') return 0.045;
  if (tool === 'hydrant') return 0.002;
  if (tool === 'wall' || tool === 'psd' || tool === 'gate') {
    if (draftPts.length === 1 && cursor) {
      const len = Math.hypot(cursor.x - draftPts[0].x, cursor.z - draftPts[0].z);
      if (tool === 'wall') return len * 0.0018;
      if (tool === 'psd') return len * 0.0035;
      return Math.max(1, Math.round(len / 2.2)) * 0.015;
    }
    return 0.02;
  }
  return 0;
}

export const StationInterior3DEditor: React.FC<StationInterior3DEditorProps> = ({
  layout,
  activeFloor,
  floorStates,
  servingLines,
  activeTool,
  selectedLineId,
  toolRotation,
  selectedEntity,
  enforceBudget,
  availableBudgetYi,
  baselineCostYi,
  currentCostYi,
  nodeSnapEnabled = true,
  tangentSnapEnabled = true,
  orthoLock = false,
  angleStepDeg = 1,
  formationRuler = 'off',
  resetCameraSignal = 0,
  fitCameraSignal = 0,
  terrainOverviewSignal = 0,
  onRotateByDelta,
  onSelectEntity,
  onContextInspect,
  onUpdateLayoutLive,
  onCommitLayout,
  onNotify,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const gridRef = useRef<THREE.Mesh | null>(null);
  const modelRef = useRef<THREE.Group | null>(null);
  const terrainRef = useRef<THREE.Group | null>(null);
  const previewRef = useRef<THREE.Group | null>(null);
  const handlesRef = useRef<THREE.Group | null>(null);
  const rulerRef = useRef<THREE.Group | null>(null);
  const measureGroupRef = useRef<THREE.Group | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);
  const maxAnisoRef = useRef<number>(4);
  const fitGoalRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);

  const [draftPoints, setDraftPoints] = useState<StationVec2[]>([]);
  const [hoverPoint, setHoverPoint] = useState<StationVec2 | null>(null);
  const [snapNode, setSnapNode] = useState<TrackSnapNodeResult | null>(null);
  const [trackPreviewMetrics, setTrackPreviewMetrics] = useState<TrackCurveMetrics | null>(null);
  const [measurePts, setMeasurePts] = useState<MeasurePoint3D[]>([]);
  const [budgetShortfallWan, setBudgetShortfallWan] = useState<number>(0);

  const stateRef = useRef({
    layout,
    activeFloor,
    floorStates,
    servingLines,
    activeTool,
    selectedLineId,
    toolRotation,
    selectedEntity,
    enforceBudget,
    availableBudgetYi,
    baselineCostYi,
    currentCostYi,
    nodeSnapEnabled,
    tangentSnapEnabled,
    orthoLock,
    angleStepDeg,
    draftPoints,
    hoverPoint,
    snapNode,
    measurePts,
    onRotateByDelta,
    onSelectEntity,
    onContextInspect,
    onUpdateLayoutLive,
    onCommitLayout,
    onNotify,
  });
  stateRef.current = {
    layout,
    activeFloor,
    floorStates,
    servingLines,
    activeTool,
    selectedLineId,
    toolRotation,
    selectedEntity,
    enforceBudget,
    availableBudgetYi,
    baselineCostYi,
    currentCostYi,
    nodeSnapEnabled,
    tangentSnapEnabled,
    orthoLock,
    angleStepDeg,
    draftPoints,
    hoverPoint,
    snapNode,
    measurePts,
    onRotateByDelta,
    onSelectEntity,
    onContextInspect,
    onUpdateLayoutLive,
    onCommitLayout,
    onNotify,
  };

  useEffect(() => {
    setDraftPoints([]);
    setSnapNode(null);
    setTrackPreviewMetrics(null);
    setBudgetShortfallWan(0);
    if (activeTool !== 'measure') setMeasurePts([]);
  }, [activeTool, activeFloor]);

  const checkAffordable = (extraCostYi: number): { ok: boolean; shortfallWan: number } => {
    const s = stateRef.current;
    if (!s.enforceBudget) return { ok: true, shortfallWan: 0 };
    const totalDelta = Math.max(0, s.currentCostYi - s.baselineCostYi) + extraCostYi;
    const diff = totalDelta - s.availableBudgetYi;
    return { ok: diff <= 0.005, shortfallWan: diff > 0 ? Math.max(1, Math.round(diff * 10000)) : 0 };
  };

  const commitSlabDraft = (pts: StationVec2[]) => {
    const s = stateRef.current;
    if (pts.length < 3) {
      setDraftPoints([]);
      return;
    }
    const estCost = polygonAreaSqm(pts) * 0.00052;
    const aff = checkAffordable(estCost);
    if (!aff.ok) {
      s.onNotify?.(`經費不足（缺口 ¥${aff.shortfallWan} 萬）`);
      return;
    }
    const kind: FreeformSlabKind =
      s.activeTool === 'slab-concourse'
        ? 'concourse'
        : s.activeTool === 'slab-paid'
        ? 'paid'
        : 'platform';
    const nextSlab: FreeformSlab = {
      id: uid('sl'),
      floor: s.activeFloor,
      kind,
      points: pts,
      cornerRadius: kind === 'paid' ? 0.6 : 1.0,
      thickness: STATION_CONSTANTS.SLAB_THICKNESS,
      tactileStyle: 'yellow',
    };
    s.onCommitLayout((prev) => ({ ...prev, slabs: [...prev.slabs, nextSlab] }));
    setDraftPoints([]);
    s.onSelectEntity({ id: nextSlab.id, type: 'slab' });
  };

  const commitTrackDraft = (pts: StationVec2[]) => {
    const s = stateRef.current;
    if (pts.length < 2) {
      setDraftPoints([]);
      return;
    }
    const estCost = buildTrackCurve(pts).getLength() * 0.0038;
    const aff = checkAffordable(estCost);
    if (!aff.ok) {
      s.onNotify?.(`經費不足（缺口 ¥${aff.shortfallWan} 萬）`);
      return;
    }
    const startPt = pts[0];
    const endPt = pts[pts.length - 1];
    const isNearCurve = (p: StationVec2, tr: FreeformTrack): boolean => {
      const c = buildTrackCurve(tr.points);
      for (let i = 0; i <= 24; i += 1) {
        const cp = c.getPointAt(i / 24);
        if (Math.hypot(cp.x - p.x, cp.z - p.z) < 3.0) return true;
      }
      return false;
    };
    const floorTracks = s.layout.tracks.filter((t) => t.floor === s.activeFloor && t.points.length >= 2);
    const startConnected = floorTracks.some((t) => isNearCurve(startPt, t));
    const endConnected = floorTracks.some((t) => isNearCurve(endPt, t));

    const nextTrack: FreeformTrack = {
      id: uid('tr'),
      floor: s.activeFloor,
      lineId: s.selectedLineId,
      points: pts,
      direction: 'forward',
      hasStartPortal: !startConnected,
      hasEndPortal: !endConnected,
      ballastType: 'slab',
    };
    s.onCommitLayout((prev) => {
      const updatedTracks = prev.tracks.map((t) => {
        if (t.floor !== s.activeFloor || t.points.length < 2) return t;
        const tp0 = t.points[0];
        const tp1 = t.points[t.points.length - 1];
        const clearStart =
          t.hasStartPortal &&
          (Math.hypot(tp0.x - startPt.x, tp0.z - startPt.z) < 3.0 ||
            Math.hypot(tp0.x - endPt.x, tp0.z - endPt.z) < 3.0);
        const clearEnd =
          t.hasEndPortal &&
          (Math.hypot(tp1.x - startPt.x, tp1.z - startPt.z) < 3.0 ||
            Math.hypot(tp1.x - endPt.x, tp1.z - endPt.z) < 3.0);
        if (!clearStart && !clearEnd) return t;
        return {
          ...t,
          ...(clearStart ? { hasStartPortal: false } : {}),
          ...(clearEnd ? { hasEndPortal: false } : {}),
        };
      });
      return { ...prev, tracks: [...updatedTracks, nextTrack] };
    });
    setDraftPoints([]);
    setSnapNode(null);
    setTrackPreviewMetrics(null);
    s.onSelectEntity({ id: nextTrack.id, type: 'track' });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = stateRef.current;
      if (e.key === 'Enter' && s.draftPoints.length > 0) {
        if (s.activeTool.startsWith('slab-')) {
          e.preventDefault();
          commitSlabDraft(s.draftPoints);
        } else if (s.activeTool === 'track') {
          e.preventDefault();
          commitTrackDraft(s.draftPoints);
        }
      } else if (e.key === 'Escape' && (s.draftPoints.length > 0 || s.measurePts.length > 0)) {
        e.stopPropagation();
        setDraftPoints([]);
        setMeasurePts([]);
        setSnapNode(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Initialize Three.js WebGL scene ONCE (§6.2 exact renderer, fog & soft three-point lighting)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      logarithmicDepthBuffer: false,
      powerPreference: 'high-performance',
    });
    const isSoftwareGl = detectSoftwareWebGL(renderer);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    maxAnisoRef.current = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(RENDER_PALETTE.background);
    scene.fog = new THREE.FogExp2(RENDER_PALETTE.background, 0.0018);
    sceneRef.current = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.52;
    pmrem.dispose();

    const infiniteGridGroup = new THREE.Group();
    infiniteGridGroup.name = 'infiniteGridGroup';
    const gridMesh = createInfiniteGridMesh();
    infiniteGridGroup.add(gridMesh);
    scene.add(infiniteGridGroup);
    gridRef.current = gridMesh;

    // 緊緻近遠裁切面（0.6 ~ 1400），搭配明確 Y 層差消除 24-bit 深度緩衝撕裂
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.6, 1400);
    camera.position.set(42, 38, 56);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, -4.0, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 8;
    controls.maxDistance = 320;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();
    controlsRef.current = controls;

    // §6.2 柔光三點布光（lightsGroup）
    const lightsGroup = new THREE.Group();
    lightsGroup.name = 'lightsGroup';
    const hemi = new THREE.HemisphereLight('#fdfcf9', '#d8dfe8', 0.9);
    hemi.position.set(0, 90, 0);
    lightsGroup.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff6e8', 0.75);
    keyLight.position.set(48, 76, 44);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 260;
      const d = 76;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    lightsGroup.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#dce5f2', 0.3);
    fillLight.position.set(-46, 32, -38);
    lightsGroup.add(fillLight);
    scene.add(lightsGroup);

    const previewGroup = new THREE.Group();
    previewGroup.renderOrder = 6;
    scene.add(previewGroup);
    previewRef.current = previewGroup;

    const measureGroup = new THREE.Group();
    measureGroup.renderOrder = 8;
    scene.add(measureGroup);
    measureGroupRef.current = measureGroup;

    const cancelFit = () => {
      fitGoalRef.current = null;
    };
    controls.addEventListener('start', cancelFit);

    let rafId = 0;
    let disposed = false;
    let lastTime = performance.now();

    const afterDraw = () => {
      if (!isSoftwareGl) return;
      const gl = renderer.getContext();
      if (gl && 'fenceSync' in gl && typeof gl.fenceSync === 'function') {
        const sync = (gl as WebGL2RenderingContext).fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (sync) {
          (gl as WebGL2RenderingContext).flush();
          (gl as WebGL2RenderingContext).deleteSync(sync);
        }
      }
    };

    const renderFrame = (now: number) => {
      rafId = 0;
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      let needsMore = false;
      if (fitGoalRef.current) {
        const g = fitGoalRef.current;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, g.pos.x, 7, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, g.pos.y, 7, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, g.pos.z, 7, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, g.target.x, 7, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, g.target.y, 7, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, g.target.z, 7, dt);
        if (camera.position.distanceTo(g.pos) < 0.25 && controls.target.distanceTo(g.target) < 0.25) {
          camera.position.copy(g.pos);
          controls.target.copy(g.target);
          fitGoalRef.current = null;
        } else {
          needsMore = true;
        }
      }

      if (controls.enableDamping && controls.update()) needsMore = true;
      else if (!controls.enableDamping) controls.update();

      if (gridRef.current) {
        const mat = gridRef.current.material as THREE.ShaderMaterial;
        mat.uniforms.uCenter.value.copy(controls.target);
      }
      renderer.render(scene, camera);
      afterDraw();
      if (needsMore) requestRender();
    };

    const requestRender = () => {
      if (disposed || rafId) return;
      rafId = requestAnimationFrame(renderFrame);
    };
    requestRenderRef.current = requestRender;
    controls.addEventListener('change', requestRender);

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();

    const getLocalPlanePoint = (clientX: number, clientY: number, shift: boolean): StationVec2 | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const origin = getStationOrigin(stateRef.current.layout);
      const fy = origin.y + getFloorY(stateRef.current.activeFloor);
      floorPlane.constant = -fy;
      if (!raycaster.ray.intersectPlane(floorPlane, hitPoint)) return null;
      const local = worldToStationLocal(hitPoint.x, hitPoint.z, origin);
      const base = { x: snapValue(local.x, shift), z: snapValue(local.z, shift) };
      const s = stateRef.current;
      const last = s.draftPoints[s.draftPoints.length - 1];
      return applyOrthoConstraint(last, base, s.orthoLock && !s.activeTool.startsWith('switch-'));
    };

    const pickHandle = (clientX: number, clientY: number): THREE.Object3D | null => {
      if (!handlesRef.current) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(handlesRef.current, true);
      return hits[0]?.object ?? null;
    };

    const pickEntity = (clientX: number, clientY: number): SelectedStationEntity | null => {
      if (!modelRef.current) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(modelRef.current, true);
      for (const hit of hits) {
        if (hit.object.userData.nonPickable) continue;
        const id = hit.object.userData.entityId as string | undefined;
        const type = hit.object.userData.entityType as SelectedStationEntity['type'] | undefined;
        if (id && type) return { id, type };
      }
      return null;
    };

    let downX = 0;
    let downY = 0;
    let downButton = 0;
    let downTime = 0;
    let draggingVertex: { slabId: string; vertexIndex: number } | null = null;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
      downButton = e.button;
      downTime = performance.now();

      if (e.button === 0 && stateRef.current.activeTool === 'select') {
        const handle = pickHandle(e.clientX, e.clientY);
        if (handle?.userData.handleType === 'slab-vertex') {
          draggingVertex = {
            slabId: handle.userData.slabId as string,
            vertexIndex: handle.userData.vertexIndex as number,
          };
          controls.enabled = false;
        } else if (handle?.userData.handleType === 'slab-midpoint') {
          const slabId = handle.userData.slabId as string;
          const afterIdx = handle.userData.afterIndex as number;
          const pt = getLocalPlanePoint(e.clientX, e.clientY, e.shiftKey);
          if (pt) {
            stateRef.current.onCommitLayout((prev) => ({
              ...prev,
              slabs: prev.slabs.map((sl) => {
                if (sl.id !== slabId) return sl;
                const nextPts = [...sl.points];
                nextPts.splice(afterIdx + 1, 0, pt);
                return { ...sl, points: nextPts };
              }),
            }));
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const pt = getLocalPlanePoint(e.clientX, e.clientY, e.shiftKey);
      if (!pt) return;

      if (draggingVertex) {
        const { slabId, vertexIndex } = draggingVertex;
        const updater = (prev: FreeformStationLayout): FreeformStationLayout => ({
          ...prev,
          slabs: prev.slabs.map((sl) => {
            if (sl.id !== slabId) return sl;
            const nextPts = sl.points.map((v, i) => (i === vertexIndex ? { ...v, x: pt.x, z: pt.z } : v));
            return { ...sl, points: nextPts };
          }),
        });
        if (stateRef.current.onUpdateLayoutLive) stateRef.current.onUpdateLayoutLive(updater);
        else stateRef.current.onCommitLayout(updater);
        return;
      }

      const s = stateRef.current;
      if (s.activeTool === 'track') {
        const snap = findNearestTrackSnapNode(
          s.layout,
          s.activeFloor,
          pt.x,
          pt.z,
          STATION_CONSTANTS.SNAP_RADIUS_M,
          s.nodeSnapEnabled,
          s.tangentSnapEnabled
        );
        setSnapNode(snap);
        const effPt = snap ? snap.point : pt;
        setHoverPoint(effPt);
        if (s.draftPoints.length >= 1) {
          setTrackPreviewMetrics(estimateTrackCurveMetrics([...s.draftPoints, effPt], s.layout, s.activeFloor));
        } else {
          setTrackPreviewMetrics(null);
        }
        return;
      }

      setSnapNode(null);
      setTrackPreviewMetrics(null);
      setHoverPoint(pt);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (draggingVertex) {
        draggingVertex = null;
        controls.enabled = true;
        return;
      }

      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      const elapsed = performance.now() - downTime;

      // §2.2 右鍵短按（< 5px 且 < 250ms）彈出毛玻璃 Context Inspector；拖曳則保留平移／旋轉
      if (downButton === 2) {
        if (dist < 5 && elapsed < 250) {
          const s = stateRef.current;
          if (s.draftPoints.length > 0) {
            setDraftPoints([]);
            setSnapNode(null);
            return;
          }
          const picked = pickEntity(e.clientX, e.clientY);
          const localPt = getLocalPlanePoint(e.clientX, e.clientY, false) ?? { x: 0, z: 0 };
          if (picked) s.onSelectEntity(picked);
          s.onContextInspect?.({
            screenX: e.clientX,
            screenY: e.clientY,
            entity: picked,
            localPt,
            floor: s.activeFloor,
          });
        }
        return;
      }

      if (dist > 5 || downButton !== 0) return;

      const s = stateRef.current;
      s.onContextInspect?.(null);
      const rawPt = getLocalPlanePoint(e.clientX, e.clientY, e.shiftKey);
      const pt = s.activeTool === 'track' && s.snapNode ? s.snapNode.point : rawPt;

      if (s.activeTool === 'measure') {
        if (!rawPt) return;
        const mPt: MeasurePoint3D = { x: rawPt.x, y: getFloorY(s.activeFloor), z: rawPt.z };
        setMeasurePts((prev) => (prev.length >= 2 ? [mPt] : [...prev, mPt]));
        return;
      }

      if (s.activeTool === 'select') {
        s.onSelectEntity(pickEntity(e.clientX, e.clientY));
        return;
      }

      if (s.activeTool === 'delete') {
        const picked = pickEntity(e.clientX, e.clientY);
        if (!picked) return;
        s.onCommitLayout((prev) => ({
          ...prev,
          slabs: picked.type === 'slab' ? prev.slabs.filter((x) => x.id !== picked.id) : prev.slabs,
          tracks: picked.type === 'track' ? prev.tracks.filter((x) => x.id !== picked.id) : prev.tracks,
          switches:
            picked.type === 'switch'
              ? prev.switches.filter((x) => x.id !== picked.id)
              : picked.type === 'track'
              ? prev.switches.filter((x) => x.trackAId !== picked.id && x.trackBId !== picked.id)
              : prev.switches,
          fixtures: picked.type === 'fixture' ? prev.fixtures.filter((x) => x.id !== picked.id) : prev.fixtures,
        }));
        if (s.selectedEntity?.id === picked.id) s.onSelectEntity(null);
        return;
      }

      if (!pt) return;

      if (s.activeTool.startsWith('slab-')) {
        const first = s.draftPoints[0];
        if (first && s.draftPoints.length >= 3 && Math.hypot(pt.x - first.x, pt.z - first.z) < 2.2) {
          commitSlabDraft(s.draftPoints);
          return;
        }
        setDraftPoints((prev) => [...prev, pt]);
        return;
      }

      if (s.activeTool === 'track') {
        setDraftPoints((prev) => [...prev, pt]);
        return;
      }

      if (
        s.activeTool === 'switch-single' ||
        s.activeTool === 'switch-scissors' ||
        s.activeTool === 'switch-turnout'
      ) {
        const swKind: FreeformSwitchKind =
          s.activeTool === 'switch-scissors'
            ? 'scissors'
            : s.activeTool === 'switch-turnout'
            ? 'turnout'
            : 'single-crossover';
        const cand = findBestSwitchCandidate(s.layout, s.activeFloor, pt.x, pt.z, swKind);
        if (!cand) {
          s.onNotify?.('請移至兩條相鄰軌道之間以貼合渡線／道岔');
          return;
        }
        const aff = checkAffordable(0.14);
        if (!aff.ok) {
          s.onNotify?.(`經費不足（缺口 ¥${aff.shortfallWan} 萬）`);
          return;
        }
        const nextSw: FreeformSwitch = { ...cand, id: uid('sw'), turnoutNumber: 12 };
        s.onCommitLayout((prev) => ({ ...prev, switches: [...prev.switches, nextSw] }));
        s.onSelectEntity({ id: nextSw.id, type: 'switch' });
        return;
      }

      if (s.activeTool === 'wall' || s.activeTool === 'psd' || s.activeTool === 'gate') {
        if (s.draftPoints.length === 0) {
          setDraftPoints([pt]);
          return;
        }
        const start = s.draftPoints[0];
        const len = Math.hypot(pt.x - start.x, pt.z - start.z);
        if (len < 1.2) {
          setDraftPoints([]);
          return;
        }
        const estCost = estimateSingleActionCostYi(s.activeTool, [start], pt);
        const aff = checkAffordable(estCost);
        if (!aff.ok) {
          s.onNotify?.(`經費不足（缺口 ¥${aff.shortfallWan} 萬）`);
          setDraftPoints([]);
          return;
        }
        const angleDeg = Number(((Math.atan2(pt.z - start.z, pt.x - start.x) * 180) / Math.PI).toFixed(1));
        const rawGate: FreeformFixture = {
          id: uid('fx'),
          floor: s.activeFloor,
          kind: s.activeTool,
          x: (start.x + pt.x) * 0.5,
          z: (start.z + pt.z) * 0.5,
          rotation: angleDeg,
          length: Number(len.toFixed(1)),
          ...(s.activeTool === 'psd'
            ? { lineId: s.selectedLineId, psdMode: 'full', ledStripEnabled: true }
            : {}),
        };
        const resolved =
          s.activeTool === 'gate'
            ? resolveGateClearance(s.layout, rawGate)
            : { fixture: rawGate, shifted: false };
        if (resolved.shifted) {
          s.onNotify?.('閘機組已自動避開扶梯／樓梯井道（保留 2.5m 淨空）');
        }
        const nextFx = resolved.fixture;
        s.onCommitLayout((prev) => ({ ...prev, fixtures: [...prev.fixtures, nextFx] }));
        setDraftPoints([]);
        s.onSelectEntity({ id: nextFx.id, type: 'fixture' });
        return;
      }

      const estCost = estimateSingleActionCostYi(s.activeTool, [], pt);
      const aff = checkAffordable(estCost);
      if (!aff.ok) {
        s.onNotify?.(`經費不足（缺口 ¥${aff.shortfallWan} 萬）`);
        return;
      }
      let placeX = pt.x;
      let placeZ = pt.z;
      if (s.activeTool === 'exit') {
        const clamped = clampExitToConcourse(s.layout, pt.x, pt.z);
        placeX = clamped.point.x;
        placeZ = clamped.point.z;
        if (clamped.clamped) {
          s.onNotify?.('出入口已夾制在站廳允許接駁範圍內，並自動補建地下連通通道');
        }
      }
      const nextFx: FreeformFixture = {
        id: uid('fx'),
        floor: s.activeFloor,
        kind: s.activeTool as FreeformFixture['kind'],
        x: placeX,
        z: placeZ,
        rotation: s.toolRotation,
        connectsDown: s.activeFloor !== 'B3',
        ...(s.activeTool === 'exit' ? { label: 'A', lineId: s.selectedLineId } : {}),
        ...(s.activeTool === 'signage' ? { label: '往月台 / 出口', lineId: s.selectedLineId, length: 4.2 } : {}),
        ...(s.activeTool === 'tvm' ? { length: 4.2 } : {}),
      };
      s.onCommitLayout((prev) => ({ ...prev, fixtures: [...prev.fixtures, nextFx] }));
      s.onSelectEntity({ id: nextFx.id, type: 'fixture' });
    };

    const onDoubleClick = () => {
      const s = stateRef.current;
      if (s.activeTool.startsWith('slab-') && s.draftPoints.length >= 3) {
        commitSlabDraft(s.draftPoints);
      } else if (s.activeTool === 'track' && s.draftPoints.length >= 2) {
        commitTrackDraft(s.draftPoints);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey || e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 15 : stateRef.current.angleStepDeg || 1;
        stateRef.current.onRotateByDelta(e.deltaY > 0 ? step : -step);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('dblclick', onDoubleClick);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false, capture: true });

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !container) return;
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    requestRender();

    return () => {
      disposed = true;
      requestRenderRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('dblclick', onDoubleClick);
      renderer.domElement.removeEventListener('wheel', onWheel, true);
      controls.removeEventListener('start', cancelFit);
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      [modelRef, terrainRef, previewRef, handlesRef, rulerRef, measureGroupRef].forEach((r) => {
        if (r.current) {
          scene.remove(r.current);
          disposeObjectTree(r.current);
          r.current = null;
        }
      });
      if (gridRef.current) {
        infiniteGridGroup.remove(gridRef.current);
        gridRef.current.geometry.dispose();
        (gridRef.current.material as THREE.Material).dispose();
      }
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync infinite drafting grid height to activeFloor
  useEffect(() => {
    if (gridRef.current) {
      const origin = getStationOrigin(layout);
      gridRef.current.position.y = origin.y + getFloorY(activeFloor) - 0.02;
      requestRenderRef.current?.();
    }
  }, [activeFloor, layout]);

  // Rebuild single stationGroup
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (modelRef.current) {
      scene.remove(modelRef.current);
      disposeObjectTree(modelRef.current);
      modelRef.current = null;
    }
    try {
      const stationGroup = buildFreeformStationGroup({
        layout,
        floorStates,
        servingLines,
        selectedId: selectedEntity?.id ?? null,
        maxAniso: maxAnisoRef.current,
      });
      scene.add(stationGroup);
      modelRef.current = stationGroup;
    } catch (err) {
      console.error('[Station3D] rebuildStationScene failed:', err);
    }
    requestRenderRef.current?.();
  }, [layout, floorStates, servingLines, selectedEntity]);

  // §2.3 Rebuild 3D slab vertex & midpoint edit handles inside stationOrigin frame
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (handlesRef.current) {
      scene.remove(handlesRef.current);
      disposeObjectTree(handlesRef.current);
      handlesRef.current = null;
    }
    if (activeTool === 'select' && selectedEntity?.type === 'slab') {
      const slab = layout.slabs.find((s) => s.id === selectedEntity.id);
      if (slab) {
        const origin = getStationOrigin(layout);
        const hg = buildSlabEditHandlesGroup(slab);
        hg.position.set(origin.x, origin.y, origin.z);
        hg.rotation.y = (-origin.yaw * Math.PI) / 180;
        scene.add(hg);
        handlesRef.current = hg;
      }
    }
    requestRenderRef.current?.();
  }, [activeTool, selectedEntity, layout]);

  // §4.2 Formation Ruler (6B / 8B / 6A / 8A)
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (rulerRef.current) {
      scene.remove(rulerRef.current);
      disposeObjectTree(rulerRef.current);
      rulerRef.current = null;
    }
    const rg = buildFormationRulerGroup(layout, formationRuler);
    if (rg) {
      const origin = getStationOrigin(layout);
      rg.position.set(origin.x, origin.y, origin.z);
      rg.rotation.y = (-origin.yaw * Math.PI) / 180;
      scene.add(rg);
      rulerRef.current = rg;
    }
    requestRenderRef.current?.();
  }, [layout, formationRuler]);

  // §4.3 3D CAD Measure Ruler visualization
  useEffect(() => {
    const mg = measureGroupRef.current;
    if (!mg) return;
    while (mg.children.length > 0) {
      const c = mg.children[0];
      mg.remove(c);
      disposeObjectTree(c);
    }
    const origin = getStationOrigin(layout);
    mg.position.set(origin.x, origin.y, origin.z);
    mg.rotation.y = (-origin.yaw * Math.PI) / 180;
    if (measurePts.length > 0) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x06b6d4 });
      const sGeo = new THREE.SphereGeometry(0.42, 12, 12);
      for (const p of measurePts) {
        const m = new THREE.Mesh(sGeo, mat);
        m.position.set(p.x, p.y + 0.25, p.z);
        mg.add(m);
      }
      if (measurePts.length === 2) {
        const a = measurePts[0];
        const b = measurePts[1];
        const lGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(a.x, a.y + 0.25, a.z),
          new THREE.Vector3(b.x, b.y + 0.25, b.z),
        ]);
        mg.add(new THREE.Line(lGeo, new THREE.LineBasicMaterial({ color: 0x06b6d4 })));
      }
    }
    requestRenderRef.current?.();
  }, [measurePts, layout]);

  // Rebuild independent terrain layer
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (terrainRef.current) {
      scene.remove(terrainRef.current);
      disposeObjectTree(terrainRef.current);
      terrainRef.current = null;
    }
    const terrainGroup = buildTerrainGroup(layout);
    if (terrainGroup) {
      scene.add(terrainGroup);
      terrainRef.current = terrainGroup;
    }
    requestRenderRef.current?.();
  }, [layout]);

  // Ghost preview + cyan node/tangent snap ring + red over-budget warning preview
  useEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;
    while (preview.children.length > 0) {
      const child = preview.children[0];
      preview.remove(child);
      disposeObjectTree(child);
    }

    const origin = getStationOrigin(layout);
    preview.position.set(origin.x, origin.y, origin.z);
    preview.rotation.y = (-origin.yaw * Math.PI) / 180;

    const extraCost = estimateSingleActionCostYi(activeTool, draftPoints, hoverPoint);
    const shortfallRaw = enforceBudget
      ? Math.max(0, currentCostYi - baselineCostYi) + extraCost - availableBudgetYi
      : 0;
    const affordable = shortfallRaw <= 0.005;
    setBudgetShortfallWan(
      !affordable && activeTool !== 'select' && activeTool !== 'delete' && activeTool !== 'measure'
        ? Math.max(1, Math.round(shortfallRaw * 10000))
        : 0
    );

    if (!hoverPoint || activeTool === 'select' || activeTool === 'delete' || activeTool === 'measure') {
      requestRenderRef.current?.();
      return;
    }

    const fy = getFloorY(activeFloor);
    const ghostColor = affordable ? 0x0284c7 : 0xef4444;
    const ghostMat = new THREE.MeshBasicMaterial({
      color: ghostColor,
      transparent: true,
      opacity: affordable ? 0.42 : 0.45,
      depthWrite: false,
    });
    const lineMat = new THREE.LineBasicMaterial({ color: ghostColor });

    // §3.2 節點／切線青藍色發光吸附圓環與切線箭頭
    if (snapNode && activeTool === 'track') {
      const ringGeo = new THREE.RingGeometry(0.65, 1.05, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color: 0x06b6d4, side: THREE.DoubleSide })
      );
      ring.position.set(snapNode.point.x, fy + 0.25, snapNode.point.z);
      preview.add(ring);

      const dir = new THREE.Vector3(snapNode.tangent.x, 0, snapNode.tangent.z).normalize();
      const arrow = new THREE.ArrowHelper(
        dir,
        new THREE.Vector3(snapNode.point.x, fy + 0.35, snapNode.point.z),
        4.2,
        0x06b6d4,
        1.1,
        0.7
      );
      preview.add(arrow);
    }

    if (activeTool.startsWith('slab-')) {
      const pts = [...draftPoints, hoverPoint];
      const linePts = pts.map((p) => new THREE.Vector3(p.x, fy + 0.14, p.z));
      if (pts.length >= 3) linePts.push(new THREE.Vector3(pts[0].x, fy + 0.14, pts[0].z));
      preview.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(linePts), lineMat));
      const dotGeo = new THREE.SphereGeometry(0.42, 10, 10);
      for (const p of pts) {
        const dot = new THREE.Mesh(dotGeo, ghostMat);
        dot.position.set(p.x, fy + 0.18, p.z);
        preview.add(dot);
      }
      if (pts.length >= 3) {
        const sh = new THREE.Shape();
        sh.moveTo(pts[0].x, -pts[0].z);
        for (let i = 1; i < pts.length; i += 1) sh.lineTo(pts[i].x, -pts[i].z);
        sh.closePath();
        const fillGeo = new THREE.ShapeGeometry(sh);
        fillGeo.rotateX(-Math.PI / 2);
        fillGeo.translate(0, fy + 0.09, 0);
        preview.add(new THREE.Mesh(fillGeo, ghostMat));
      }
    } else if (activeTool === 'track') {
      const pts = [...draftPoints, hoverPoint];
      if (pts.length >= 2) {
        const curve = buildTrackCurve(pts);
        const linePts = curve
          .getPoints(Math.max(16, pts.length * 14))
          .map((v) => new THREE.Vector3(v.x, fy - 0.55, v.z));
        preview.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(linePts), lineMat));
      }
      const dotGeo = new THREE.SphereGeometry(0.45, 10, 10);
      for (const p of pts) {
        const dot = new THREE.Mesh(dotGeo, ghostMat);
        dot.position.set(p.x, fy + 0.12, p.z);
        preview.add(dot);
      }
    } else if (
      activeTool === 'switch-single' ||
      activeTool === 'switch-scissors' ||
      activeTool === 'switch-turnout'
    ) {
      const swKind: FreeformSwitchKind =
        activeTool === 'switch-scissors'
          ? 'scissors'
          : activeTool === 'switch-turnout'
          ? 'turnout'
          : 'single-crossover';
      const cand = findBestSwitchCandidate(layout, activeFloor, hoverPoint.x, hoverPoint.z, swKind);
      if (cand) {
        const curves = buildSwitchCurves(cand, layout.tracks);
        for (const c of curves) {
          const pts = c.getPoints(24).map((v) => new THREE.Vector3(v.x, fy - 0.5, v.z));
          const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.35, 6, false);
          preview.add(new THREE.Mesh(tube, ghostMat));
        }
      }
    } else if (activeTool === 'wall' || activeTool === 'psd' || activeTool === 'gate') {
      if (draftPoints.length === 1) {
        const s = draftPoints[0];
        const len = Math.max(0.5, Math.hypot(hoverPoint.x - s.x, hoverPoint.z - s.z));
        const ang = -Math.atan2(hoverPoint.z - s.z, hoverPoint.x - s.x);
        const h = activeTool === 'gate' ? 1.05 : STATION_CONSTANTS.PSD_HEIGHT_FULL;
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(len, h, activeTool === 'gate' ? 1.45 : 0.36),
          ghostMat
        );
        box.position.set((s.x + hoverPoint.x) * 0.5, fy + h * 0.5, (s.z + hoverPoint.z) * 0.5);
        box.rotation.y = ang;
        preview.add(box);
      } else {
        const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.14, 16), ghostMat);
        ring.position.set(hoverPoint.x, fy + 0.08, hoverPoint.z);
        preview.add(ring);
      }
    } else {
      const g = new THREE.Group();
      g.position.set(hoverPoint.x, fy, hoverPoint.z);
      g.rotation.y = (-toolRotation * Math.PI) / 180;
      const box =
        activeTool === 'exit'
          ? new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.8, 4.6), ghostMat)
          : activeTool === 'elevator'
          ? new THREE.Mesh(new THREE.BoxGeometry(2.65, 5.2, 2.65), ghostMat)
          : activeTool === 'service-desk'
          ? new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 2.0, 16), ghostMat)
          : activeTool === 'equipment-room'
          ? new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.2, 3.8), ghostMat)
          : activeTool === 'tvm'
          ? new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.0, 0.8), ghostMat)
          : activeTool === 'signage'
          ? new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.72, 0.25), ghostMat)
          : new THREE.Mesh(new THREE.BoxGeometry(9.2, 1.4, 2.0), ghostMat);
      box.position.y = activeTool === 'elevator' ? 0.5 : activeTool === 'signage' ? 3.2 : activeTool === 'escalator' || activeTool === 'stairs' ? -1.0 : 1.2;
      g.add(box);
      preview.add(g);
    }

    requestRenderRef.current?.();
  }, [
    activeTool,
    activeFloor,
    draftPoints,
    hoverPoint,
    snapNode,
    toolRotation,
    layout,
    enforceBudget,
    availableBudgetYi,
    baselineCostYi,
    currentCostYi,
  ]);

  useEffect(() => {
    if (resetCameraSignal === 0) return;
    const o = getStationOrigin(layout);
    fitGoalRef.current = {
      pos: new THREE.Vector3(o.x + 42, o.y + 38, o.z + 56),
      target: new THREE.Vector3(o.x, o.y - 4.0, o.z),
    };
    requestRenderRef.current?.();
  }, [resetCameraSignal, layout]);

  // §2.2 F 鍵平滑置中並適配整座車站包圍盒
  useEffect(() => {
    if (fitCameraSignal === 0 || !modelRef.current || !cameraRef.current) return;
    const box = new THREE.Box3().setFromObject(modelRef.current);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 24);
    const dist = maxDim * 1.15;
    fitGoalRef.current = {
      pos: new THREE.Vector3(center.x + dist * 0.65, center.y + dist * 0.55, center.z + dist * 0.8),
      target: center,
    };
    requestRenderRef.current?.();
  }, [fitCameraSignal]);

  useEffect(() => {
    if (terrainOverviewSignal === 0) return;
    const o = getStationOrigin(layout);
    fitGoalRef.current = {
      pos: new THREE.Vector3(o.x + 92, o.y + 84, o.z + 112),
      target: new THREE.Vector3(o.x, o.y + 2, o.z),
    };
    requestRenderRef.current?.();
  }, [terrainOverviewSignal, layout]);

  const measureReport =
    measurePts.length === 2
      ? (() => {
          const [a, b] = measurePts;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dz = b.z - a.z;
          const horiz = Math.hypot(dx, dz);
          const dist3d = Math.hypot(horiz, dy);
          const gradePct = horiz > 0.1 ? (Math.abs(dy) / horiz) * 100 : 0;
          return {
            dist3d: dist3d.toFixed(2),
            horiz: horiz.toFixed(2),
            dy: dy.toFixed(2),
            gradePct: gradePct.toFixed(1),
          };
        })()
      : null;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full select-none overflow-hidden bg-[#eef1f5]"
      onContextMenu={(e) => e.preventDefault()}
    >
      {(draftPoints.length > 0 || budgetShortfallWan > 0 || trackPreviewMetrics || activeTool === 'measure') && (
        <div className="pointer-events-none absolute top-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-slate-300 bg-white/95 px-3.5 py-1.5 text-[11px] font-semibold shadow-md">
          {budgetShortfallWan > 0 ? (
            <span className="text-rose-600">
              經費不足（缺口 ¥{budgetShortfallWan} 萬）
            </span>
          ) : activeTool === 'measure' ? (
            measureReport ? (
              <span className="font-mono text-cyan-800">
                3D {measureReport.dist3d}m · 水平 {measureReport.horiz}m · ΔY {measureReport.dy}m · 坡度 {measureReport.gradePct}%
              </span>
            ) : (
              <span className="text-slate-700">
                量測尺：請依序點擊兩點（已選 {measurePts.length}/2）
              </span>
            )
          ) : activeTool === 'track' && trackPreviewMetrics ? (
            <span
              className={`font-mono ${
                trackPreviewMetrics.level === 'error'
                  ? 'text-rose-600'
                  : trackPreviewMetrics.level === 'warn'
                  ? 'text-amber-600'
                  : 'text-emerald-700'
              }`}
            >
              長 {trackPreviewMetrics.lengthM}m · R={trackPreviewMetrics.minRadiusM ?? '∞'}m · g={trackPreviewMetrics.maxGradePermille}‰
              {snapNode ? ' · 已吸附' : ''}
            </span>
          ) : activeTool.startsWith('slab-') ? (
            <span className="text-slate-700">
              已選 {draftPoints.length} 個頂點（{draftPoints.length >= 3 ? `${Math.round(polygonAreaSqm([...draftPoints, ...(hoverPoint ? [hoverPoint] : [])]))}m²` : '繪製中'}）· 點擊起點／雙擊／Enter 封閉
            </span>
          ) : activeTool === 'track' ? (
            <span className="text-slate-700">
              樣條軌道 · 點擊設控制點（靠近端點自動吸附）· 雙擊／Enter 完成
            </span>
          ) : (
            <span className="text-slate-700">
              移動滑鼠決定長度與角度 · 左鍵放置 · 右鍵取消
            </span>
          )}
        </div>
      )}
    </div>
  );
};
