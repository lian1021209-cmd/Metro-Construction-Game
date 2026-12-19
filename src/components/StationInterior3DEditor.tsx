import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type {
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
  buildFreeformStationGroup,
  createInfiniteGridMesh,
  disposeObjectTree,
  type StationCutawayMode,
} from '../utils/station3dBuilder';
import {
  buildSwitchCurves,
  buildTrackCurve,
  findBestSwitchCandidate,
  getFloorY,
  polygonAreaSqm,
  uid,
} from '../utils/stationInteriorFreeform';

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
  | 'delete';

export interface SelectedStationEntity {
  id: string;
  type: 'slab' | 'track' | 'switch' | 'fixture';
}

interface StationInterior3DEditorProps {
  layout: FreeformStationLayout;
  activeFloor: StationFloorId;
  servingLines: MetroLine[];
  cutawayMode: StationCutawayMode;
  activeTool: Station3DTool;
  selectedLineId: string;
  toolRotation: number;
  selectedEntity: SelectedStationEntity | null;
  enforceBudget: boolean;
  availableBudgetYi: number;
  baselineCostYi: number;
  currentCostYi: number;
  resetCameraSignal?: number;
  onSelectEntity: (entity: SelectedStationEntity | null) => void;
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
  servingLines,
  cutawayMode,
  activeTool,
  selectedLineId,
  toolRotation,
  selectedEntity,
  enforceBudget,
  availableBudgetYi,
  baselineCostYi,
  currentCostYi,
  resetCameraSignal = 0,
  onSelectEntity,
  onCommitLayout,
  onNotify,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const gridRef = useRef<THREE.Mesh | null>(null);
  const modelRef = useRef<THREE.Group | null>(null);
  const previewRef = useRef<THREE.Group | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);
  const maxAnisoRef = useRef<number>(4);

  const [draftPoints, setDraftPoints] = useState<StationVec2[]>([]);
  const [hoverPoint, setHoverPoint] = useState<StationVec2 | null>(null);
  const [budgetWarning, setBudgetWarning] = useState<string | null>(null);

  // keep latest props/state inside pointer listeners without re-creating WebGL context
  const stateRef = useRef({
    layout,
    activeFloor,
    servingLines,
    cutawayMode,
    activeTool,
    selectedLineId,
    toolRotation,
    selectedEntity,
    enforceBudget,
    availableBudgetYi,
    baselineCostYi,
    currentCostYi,
    draftPoints,
    hoverPoint,
    onSelectEntity,
    onCommitLayout,
    onNotify,
  });
  stateRef.current = {
    layout,
    activeFloor,
    servingLines,
    cutawayMode,
    activeTool,
    selectedLineId,
    toolRotation,
    selectedEntity,
    enforceBudget,
    availableBudgetYi,
    baselineCostYi,
    currentCostYi,
    draftPoints,
    hoverPoint,
    onSelectEntity,
    onCommitLayout,
    onNotify,
  };

  // reset draft points when switching tool or floor
  useEffect(() => {
    setDraftPoints([]);
    setBudgetWarning(null);
  }, [activeTool, activeFloor]);

  // helper: check affordability for a planned action
  const checkAffordable = (extraCostYi: number): boolean => {
    const s = stateRef.current;
    if (!s.enforceBudget) return true;
    const totalDelta = Math.max(0, s.currentCostYi - s.baselineCostYi) + extraCostYi;
    return totalDelta <= s.availableBudgetYi + 0.005;
  };

  // helper: commit polygon slab draft
  const commitSlabDraft = (pts: StationVec2[]) => {
    const s = stateRef.current;
    if (pts.length < 3) {
      setDraftPoints([]);
      return;
    }
    const estCost = polygonAreaSqm(pts) * 0.00052;
    if (!checkAffordable(estCost)) {
      s.onNotify?.('經費不足，無法擴建該樓板面積（可切換規劃/沙盒模式）');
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
    };
    s.onCommitLayout((prev) => ({
      ...prev,
      slabs: [...prev.slabs, nextSlab],
    }));
    setDraftPoints([]);
    s.onSelectEntity({ id: nextSlab.id, type: 'slab' });
  };

  // helper: commit spline track draft
  const commitTrackDraft = (pts: StationVec2[]) => {
    const s = stateRef.current;
    if (pts.length < 2) {
      setDraftPoints([]);
      return;
    }
    const estCost = buildTrackCurve(pts).getLength() * 0.0038;
    if (!checkAffordable(estCost)) {
      s.onNotify?.('經費不足，無法鋪設該段軌道');
      return;
    }
    const nextTrack: FreeformTrack = {
      id: uid('tr'),
      floor: s.activeFloor,
      lineId: s.selectedLineId,
      points: pts,
      direction: 'forward',
      hasStartPortal: true,
      hasEndPortal: true,
    };
    s.onCommitLayout((prev) => ({
      ...prev,
      tracks: [...prev.tracks, nextTrack],
    }));
    setDraftPoints([]);
    s.onSelectEntity({ id: nextTrack.id, type: 'track' });
  };

  // keyboard shortcuts (Enter to finish polygon/track, Esc to cancel draft)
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
      } else if (e.key === 'Escape' && s.draftPoints.length > 0) {
        e.stopPropagation();
        setDraftPoints([]);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Initialize Three.js WebGL scene ONCE
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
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
    scene.background = new THREE.Color('#eaeef2');
    scene.fog = new THREE.Fog('#eaeef2', 110, 320);
    sceneRef.current = scene;

    // Bright architectural studio PMREM environment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.68;
    pmrem.dispose();

    // Infinite Architectural Drafting Grid Shader
    const gridMesh = createInfiniteGridMesh();
    scene.add(gridMesh);
    gridRef.current = gridMesh;

    // Elevated architectural isometric-ish perspective camera
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.5, 520);
    camera.position.set(36, 36, 52);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, -3.5, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 10;
    controls.maxDistance = 185;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();
    controlsRef.current = controls;

    // Studio daylight lighting rig (soft warm key + cool sky hemisphere + fill)
    const hemi = new THREE.HemisphereLight('#f8fafc', '#cbd5e1', 1.0);
    hemi.position.set(0, 80, 0);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fffaf2', 1.4);
    keyLight.position.set(42, 68, 38);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 220;
      const d = 64;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.05;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#dbeafe', 0.55);
    fillLight.position.set(-40, 28, -32);
    scene.add(fillLight);

    // Ghost preview group
    const previewGroup = new THREE.Group();
    previewGroup.renderOrder = 6;
    scene.add(previewGroup);
    previewRef.current = previewGroup;

    // Coalesced on-demand rendering loop
    let rafId = 0;
    let disposed = false;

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

    const renderFrame = () => {
      rafId = 0;
      if (disposed) return;
      if (controls.enableDamping && controls.update()) {
        requestRender();
      }
      if (gridRef.current) {
        const mat = gridRef.current.material as THREE.ShaderMaterial;
        mat.uniforms.uCenter.value.copy(controls.target);
      }
      renderer.render(scene, camera);
      afterDraw();
    };

    const requestRender = () => {
      if (disposed || rafId) return;
      rafId = requestAnimationFrame(renderFrame);
    };
    requestRenderRef.current = requestRender;

    controls.addEventListener('change', requestRender);

    // Raycasting helpers
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();

    const getPlanePoint = (clientX: number, clientY: number, shift: boolean): StationVec2 | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const fy = getFloorY(stateRef.current.activeFloor);
      floorPlane.constant = -fy;
      if (!raycaster.ray.intersectPlane(floorPlane, hitPoint)) return null;
      return { x: snapValue(hitPoint.x, shift), z: snapValue(hitPoint.z, shift) };
    };

    const pickEntity = (clientX: number, clientY: number): SelectedStationEntity | null => {
      if (!modelRef.current) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(modelRef.current, true);
      for (const hit of hits) {
        const id = hit.object.userData.entityId as string | undefined;
        const type = hit.object.userData.entityType as SelectedStationEntity['type'] | undefined;
        if (id && type) return { id, type };
      }
      return null;
    };

    // distinguish short clicks (<5px) from OrbitControls drags
    let downX = 0;
    let downY = 0;
    let downButton = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
      downButton = e.button;
    };

    const onPointerMove = (e: PointerEvent) => {
      const pt = getPlanePoint(e.clientX, e.clientY, e.shiftKey);
      if (pt) {
        setHoverPoint(pt);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist > 5) return; // was an orbit/pan drag
      if (downButton === 2) {
        // right-click cancels current polygon/track/linear draft
        if (stateRef.current.draftPoints.length > 0) {
          setDraftPoints([]);
        }
        return;
      }
      if (downButton !== 0) return;

      const s = stateRef.current;
      const pt = getPlanePoint(e.clientX, e.clientY, e.shiftKey);

      if (s.activeTool === 'select') {
        const picked = pickEntity(e.clientX, e.clientY);
        s.onSelectEntity(picked);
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
              ? prev.switches.filter(
                  (x) => x.trackAId !== picked.id && x.trackBId !== picked.id
                )
              : prev.switches,
          fixtures:
            picked.type === 'fixture' ? prev.fixtures.filter((x) => x.id !== picked.id) : prev.fixtures,
        }));
        if (s.selectedEntity?.id === picked.id) s.onSelectEntity(null);
        return;
      }

      if (!pt) return;

      // Polygon slab tracing
      if (s.activeTool.startsWith('slab-')) {
        const first = s.draftPoints[0];
        if (first && s.draftPoints.length >= 3 && Math.hypot(pt.x - first.x, pt.z - first.z) < 2.2) {
          commitSlabDraft(s.draftPoints);
          return;
        }
        setDraftPoints((prev) => [...prev, pt]);
        return;
      }

      // Free spline track drawing
      if (s.activeTool === 'track') {
        setDraftPoints((prev) => [...prev, pt]);
        return;
      }

      // Real crossover/switch auto-snapping between nearby tracks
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
          s.onNotify?.('請將游標移動至兩條相鄰軌道之間以預覽並建立渡線／道岔');
          return;
        }
        if (!checkAffordable(0.14)) {
          s.onNotify?.('經費不足，無法增設渡線／道岔');
          return;
        }
        const nextSw: FreeformSwitch = { ...cand, id: uid('sw') };
        s.onCommitLayout((prev) => ({
          ...prev,
          switches: [...prev.switches, nextSw],
        }));
        s.onSelectEntity({ id: nextSw.id, type: 'switch' });
        return;
      }

      // Angled linear fixtures: click start -> click end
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
        if (!checkAffordable(estCost)) {
          s.onNotify?.('經費不足，無法建造該長度構件');
          setDraftPoints([]);
          return;
        }
        const angleDeg = Number(((Math.atan2(pt.z - start.z, pt.x - start.x) * 180) / Math.PI).toFixed(1));
        const nextFx: FreeformFixture = {
          id: uid('fx'),
          floor: s.activeFloor,
          kind: s.activeTool,
          x: (start.x + pt.x) * 0.5,
          z: (start.z + pt.z) * 0.5,
          rotation: angleDeg,
          length: Number(len.toFixed(1)),
          ...(s.activeTool === 'psd' ? { lineId: s.selectedLineId } : {}),
        };
        s.onCommitLayout((prev) => ({
          ...prev,
          fixtures: [...prev.fixtures, nextFx],
        }));
        setDraftPoints([]);
        s.onSelectEntity({ id: nextFx.id, type: 'fixture' });
        return;
      }

      // Point-placed fixtures (escalator / stairs / elevator / exit)
      const estCost = estimateSingleActionCostYi(s.activeTool, [], pt);
      if (!checkAffordable(estCost)) {
        s.onNotify?.('經費不足，無法增設該設施');
        return;
      }
      const nextFx: FreeformFixture = {
        id: uid('fx'),
        floor: s.activeFloor,
        kind: s.activeTool as FreeformFixture['kind'],
        x: pt.x,
        z: pt.z,
        rotation: s.toolRotation,
        connectsDown: s.activeFloor !== 'B3',
        ...(s.activeTool === 'exit' ? { label: 'A' } : {}),
      };
      s.onCommitLayout((prev) => ({
        ...prev,
        fixtures: [...prev.fixtures, nextFx],
      }));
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

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('dblclick', onDoubleClick);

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
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      if (modelRef.current) {
        scene.remove(modelRef.current);
        disposeObjectTree(modelRef.current);
        modelRef.current = null;
      }
      if (previewRef.current) {
        disposeObjectTree(previewRef.current);
      }
      if (gridRef.current) {
        scene.remove(gridRef.current);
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

  // Move infinite drafting grid plane to active floor Y
  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.position.y = getFloorY(activeFloor) - 0.01;
      requestRenderRef.current?.();
    }
  }, [activeFloor]);

  // Rebuild station 3D model group on data/view change
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (modelRef.current) {
      scene.remove(modelRef.current);
      disposeObjectTree(modelRef.current);
      modelRef.current = null;
    }

    const nextGroup = buildFreeformStationGroup({
      layout,
      activeFloor,
      servingLines,
      cutawayMode,
      selectedId: selectedEntity?.id ?? null,
      maxAniso: maxAnisoRef.current,
    });
    scene.add(nextGroup);
    modelRef.current = nextGroup;
    requestRenderRef.current?.();
  }, [layout, activeFloor, servingLines, cutawayMode, selectedEntity]);

  // Build real-time 3D ghost preview for active tool + budget affordability indicator
  useEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;
    while (preview.children.length > 0) {
      const child = preview.children[0];
      preview.remove(child);
      disposeObjectTree(child);
    }

    const extraCost = estimateSingleActionCostYi(activeTool, draftPoints, hoverPoint);
    const affordable =
      !enforceBudget ||
      Math.max(0, currentCostYi - baselineCostYi) + extraCost <= availableBudgetYi + 0.005;

    setBudgetWarning(!affordable && activeTool !== 'select' && activeTool !== 'delete' ? '經費不足' : null);

    if (!hoverPoint || activeTool === 'select' || activeTool === 'delete') {
      requestRenderRef.current?.();
      return;
    }

    const fy = getFloorY(activeFloor);
    const ghostColor = affordable ? 0x0284c7 : 0xef4444;
    const ghostMat = new THREE.MeshBasicMaterial({
      color: ghostColor,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const lineMat = new THREE.LineBasicMaterial({ color: ghostColor });

    // Polygon slab live preview
    if (activeTool.startsWith('slab-')) {
      const pts = [...draftPoints, hoverPoint];
      const linePts = pts.map((p) => new THREE.Vector3(p.x, fy + 0.12, p.z));
      if (pts.length >= 3) linePts.push(new THREE.Vector3(pts[0].x, fy + 0.12, pts[0].z));
      const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
      preview.add(new THREE.Line(lineGeo, lineMat));

      const dotGeo = new THREE.SphereGeometry(0.42, 10, 10);
      for (const p of pts) {
        const dot = new THREE.Mesh(dotGeo, ghostMat);
        dot.position.set(p.x, fy + 0.16, p.z);
        preview.add(dot);
      }

      if (pts.length >= 3) {
        const sh = new THREE.Shape();
        sh.moveTo(pts[0].x, -pts[0].z);
        for (let i = 1; i < pts.length; i += 1) sh.lineTo(pts[i].x, -pts[i].z);
        sh.closePath();
        const fillGeo = new THREE.ShapeGeometry(sh);
        fillGeo.rotateX(-Math.PI / 2);
        fillGeo.translate(0, fy + 0.08, 0);
        preview.add(new THREE.Mesh(fillGeo, ghostMat));
      }
    } else if (activeTool === 'track') {
      const pts = [...draftPoints, hoverPoint];
      if (pts.length >= 2) {
        const curve = buildTrackCurve(pts);
        const tubePts = curve.getPoints(Math.max(16, pts.length * 14)).map(
          (v) => new THREE.Vector3(v.x, fy - 0.5, v.z)
        );
        preview.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(tubePts), lineMat));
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
          const pts = c.getPoints(24).map((v) => new THREE.Vector3(v.x, fy - 0.45, v.z));
          const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.35, 6, false);
          preview.add(new THREE.Mesh(tube, ghostMat));
        }
      }
    } else if (activeTool === 'wall' || activeTool === 'psd' || activeTool === 'gate') {
      if (draftPoints.length === 1) {
        const s = draftPoints[0];
        const len = Math.max(0.5, Math.hypot(hoverPoint.x - s.x, hoverPoint.z - s.z));
        const ang = -Math.atan2(hoverPoint.z - s.z, hoverPoint.x - s.x);
        const h = activeTool === 'gate' ? 1.05 : 2.35;
        const box = new THREE.Mesh(new THREE.BoxGeometry(len, h, activeTool === 'gate' ? 1.4 : 0.35), ghostMat);
        box.position.set((s.x + hoverPoint.x) * 0.5, fy + h * 0.5, (s.z + hoverPoint.z) * 0.5);
        box.rotation.y = ang;
        preview.add(box);
      } else {
        const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.14, 16), ghostMat);
        ring.position.set(hoverPoint.x, fy + 0.08, hoverPoint.z);
        preview.add(ring);
      }
    } else {
      // point fixture ghost (escalator / stairs / elevator / exit)
      const g = new THREE.Group();
      g.position.set(hoverPoint.x, fy, hoverPoint.z);
      g.rotation.y = (-toolRotation * Math.PI) / 180;
      const box =
        activeTool === 'exit'
          ? new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.8, 4.6), ghostMat)
          : activeTool === 'elevator'
          ? new THREE.Mesh(new THREE.BoxGeometry(2.6, 5.2, 2.6), ghostMat)
          : new THREE.Mesh(new THREE.BoxGeometry(8.6, 1.4, 2.0), ghostMat);
      box.position.y = activeTool === 'elevator' ? 0.5 : activeTool === 'exit' ? 1.4 : -1.0;
      g.add(box);
      preview.add(g);
    }

    requestRenderRef.current?.();
  }, [
    activeTool,
    activeFloor,
    draftPoints,
    hoverPoint,
    toolRotation,
    layout,
    enforceBudget,
    availableBudgetYi,
    baselineCostYi,
    currentCostYi,
  ]);

  // Reset camera on request
  useEffect(() => {
    if (resetCameraSignal === 0) return;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    camera.position.set(36, 36, 52);
    controls.target.set(0, -3.5, 0);
    controls.update();
    requestRenderRef.current?.();
  }, [resetCameraSignal]);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full select-none overflow-hidden bg-[#eaeef2]"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* 實色簡潔操作提示膠囊（絕不在 WebGL 上使用 backdrop-blur） */}
      {(draftPoints.length > 0 || budgetWarning) && (
        <div className="pointer-events-none absolute top-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-[11px] font-semibold shadow-md">
          {budgetWarning ? (
            <span className="text-rose-600">
              {budgetWarning} · 超出可用資金 ¥{Math.max(0, availableBudgetYi).toFixed(2)} 億
            </span>
          ) : activeTool.startsWith('slab-') ? (
            <span className="text-slate-700">
              已選 {draftPoints.length} 個頂點 · 點擊起點／雙擊／Enter 封閉多邊形 · 右鍵取消
            </span>
          ) : activeTool === 'track' ? (
            <span className="text-slate-700">
              已設 {draftPoints.length} 個控制點 · 雙擊／Enter 完成樣條軌道 · 右鍵取消
            </span>
          ) : (
            <span className="text-slate-700">
              移動滑鼠決定長度與角度 · 左鍵完成放置 · 右鍵取消
            </span>
          )}
        </div>
      )}
    </div>
  );
};
