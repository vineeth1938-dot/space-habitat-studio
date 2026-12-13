import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Lock,
  Maximize2,
  PenTool,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Route,
  Trash2,
  Undo2,
  Unlock,
  Wind,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { EvaluationReport, MissionConfig, Point2D, ZoneNode, ZoneType } from '../types/habitat';
import { getZoneEffectiveCatalog, ZONE_CATALOG } from '../data/zoneCatalog';
import {
  clampZoneToHull,
  getHullBounds,
  getHullCornerRadius,
  getRectOverlapArea,
  getResolvedFootprint,
  getVerticalTransferShaft,
  isPointInsideHull,
  isRectInsideHull,
  snapToGrid,
} from '../engine/hullMath';
import { buildSvgPath, validateAndOffsetFootprint } from '../engine/polygonGeometry';
import { evaluateCrewScheduleAtHour } from '../engine/crewSchedule';
import {
  formatDeckLabel,
  resolveActiveWalkRoute,
  useHabitatStore,
} from '../store/habitatStore';
import { CrewScheduleBar } from './CrewScheduleBar';
import type { CrewEyePoseEvent } from './Viewport3D';

interface Floorplan2DProps {
  missionOverride?: MissionConfig;
  zonesOverride?: ZoneNode[];
  reportOverride?: EvaluationReport;
  deckOverride?: number;
  readonly?: boolean;
  compact?: boolean;
}

type InteractionState =
  | null
  | {
      mode: 'pan';
      pointerId: number;
      pointerType: string;
      startX: number;
      startY: number;
      origPanX: number;
      origPanY: number;
      dragged: boolean;
    }
  | {
      mode: 'move';
      pointerId: number;
      pointerType: string;
      zoneId: string;
      startClientX: number;
      startClientY: number;
      offsetX: number;
      offsetY: number;
      recorded: boolean;
    }
  | {
      mode: 'resize';
      pointerId: number;
      zoneId: string;
      startMeterX: number;
      startMeterY: number;
      origW: number;
      origH: number;
      recorded: boolean;
    }
  | {
      mode: 'outline_vertex';
      pointerId: number;
      kind: 'outer' | 'hole';
      holeIdx: number;
      vertexIdx: number;
    };

const PX_PER_M = 56;

const PASTEL_PALETTE: Record<
  ZoneType,
  { fill: string; selectedFill: string; border: string; accent: string }
> = {
  crew_quarters: {
    fill: '#E4EEFF',
    selectedFill: '#D4E4FF',
    border: '#3B82F6',
    accent: '#2563EB',
  },
  galley: {
    fill: '#FEF2DC',
    selectedFill: '#FDE6BD',
    border: '#D97706',
    accent: '#B45309',
  },
  hygiene: {
    fill: '#DCF6F1',
    selectedFill: '#C6EFE7',
    border: '#0D9488',
    accent: '#0F766E',
  },
  exercise: {
    fill: '#FFE5EA',
    selectedFill: '#FFD3DC',
    border: '#E11D48',
    accent: '#BE123C',
  },
  eclss: {
    fill: '#EFE9FE',
    selectedFill: '#E2D7FE',
    border: '#7C3AED',
    accent: '#6D28D9',
  },
  medical: {
    fill: '#E0FAEC',
    selectedFill: '#C9F5DD',
    border: '#059669',
    accent: '#047857',
  },
  airlock: {
    fill: '#DFF4FB',
    selectedFill: '#C9ECFA',
    border: '#0284C7',
    accent: '#0369A1',
  },
  storm_shelter: {
    fill: '#DCEBFE',
    selectedFill: '#C7E0FE',
    border: '#0369A1',
    accent: '#075985',
  },
  work: { fill: '#e0e7ff', selectedFill: '#c7d2fe', border: '#6366f1', accent: '#4338ca' },
  storage: {
    fill: '#E8EEF5',
    selectedFill: '#DAE4F0',
    border: '#64748B',
    accent: '#475569',
  },
  custom: {
    fill: '#EEF2FF',
    selectedFill: '#E0E7FF',
    border: '#6366F1',
    accent: '#4F46E5',
  },
};

function formatCadModuleLabel(z: ZoneNode, wPx: number, shortLabel: string): string {
  if (wPx < 66) return shortLabel;
  const raw = z.label.replace(/\s*\(\d+\s*Bunks?\)/i, '').trim();

  if (wPx >= 136 && raw.length <= 22) return raw;

  switch (z.type) {
    case 'crew_quarters': {
      const match = raw.match(/Crew Quarters\s*([A-Z0-9#]+)?/i);
      const suffix = match?.[1] ? ` ${match[1]}` : '';
      return wPx < 96 ? `Sleep${suffix}` : `Crew Quarters${suffix}`;
    }
    case 'hygiene':
      return wPx < 92 ? 'Hygiene' : 'Hygiene (UWMS)';
    case 'storm_shelter':
      return wPx < 96 ? 'Shelter' : 'Storm Shelter';
    case 'airlock':
      return wPx < 92 ? 'Airlock' : 'Airlock Hatch';
    case 'eclss':
      return wPx < 92 ? 'ECLSS' : 'ECLSS & Water';
    case 'medical':
      return wPx < 96 ? 'Med Lab' : 'Medical & Lab';
    case 'work':
      return wPx < 92 ? 'Work' : 'Workstation';
    case 'storage':
      return wPx < 92 ? 'Storage' : 'Storage & H₂O';
    case 'galley':
      return wPx < 105 ? 'Galley / Mess' : 'Galley & Wardroom';
    case 'exercise':
      return wPx < 100 ? 'Exercise' : 'Exercise & ARED';
    default:
      return raw.length > 16 ? shortLabel : raw;
  }
}

export const Floorplan2D: React.FC<Floorplan2DProps> = ({
  missionOverride,
  zonesOverride,
  reportOverride,
  deckOverride,
  readonly = false,
  compact = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const store = useHabitatStore();
  const mission = missionOverride ?? store.mission;
  const zones = zonesOverride ?? store.zones;
  const report = reportOverride ?? store.report;
  const activeDeck = deckOverride ?? store.activeDeck;

  const { hull } = mission;
  const { width: hullW, depth: hullD, wall } = getHullBounds(hull);
  const cornerR = getHullCornerRadius(hull);
  const resolvedFootprint = useMemo(() => getResolvedFootprint(hull), [hull]);
  const isPlanarCustom =
    (hull.footprintPreset !== undefined && hull.footprintPreset !== 'legacy_hull') ||
    resolvedFootprint.holes.length > 0;
  const previewFootprint = useMemo(
    () => (store.pendingHullPreview ? getResolvedFootprint(store.pendingHullPreview.proposedHull) : null),
    [store.pendingHullPreview]
  );

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [interaction, setInteraction] = useState<InteractionState>(null);
  const [dragPreview, setDragPreview] = useState<{
    zoneId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [vertexDragPreview, setVertexDragPreview] = useState<{
    kind: 'outer' | 'hole';
    holeIdx: number;
    vertexIdx: number;
    pt: Point2D;
  } | null>(null);
  const [crewEyePose, setCrewEyePose] = useState<CrewEyePoseEvent | null>(null);

  useEffect(() => {
    if (readonly || compact) return;
    const onCrewEye = (e: Event) => {
      const detail = (e as CustomEvent<CrewEyePoseEvent>).detail;
      if (!detail || !detail.active) {
        setCrewEyePose(null);
      } else {
        setCrewEyePose(detail);
      }
    };
    window.addEventListener('habitat:creweye', onCrewEye);
    return () => window.removeEventListener('habitat:creweye', onCrewEye);
  }, [readonly, compact]);

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const interactionRef = useRef(interaction);
  const dragPreviewRef = useRef(dragPreview);
  const vertexDragPreviewRef = useRef(vertexDragPreview);
  zoomRef.current = zoom;
  panRef.current = pan;
  interactionRef.current = interaction;
  dragPreviewRef.current = dragPreview;
  vertexDragPreviewRef.current = vertexDragPreview;

  const editorOuter = useMemo(() => {
    if (!store.outlineEditor.active) return resolvedFootprint.outer;
    return store.outlineEditor.outer.map((v, i) =>
      vertexDragPreview?.kind === 'outer' && vertexDragPreview.vertexIdx === i
        ? vertexDragPreview.pt
        : v
    );
  }, [store.outlineEditor.active, store.outlineEditor.outer, resolvedFootprint.outer, vertexDragPreview]);

  const editorHoles = useMemo(() => {
    if (!store.outlineEditor.active) return resolvedFootprint.holes;
    return store.outlineEditor.holes.map((h, hi) =>
      h.map((v, vi) =>
        vertexDragPreview?.kind === 'hole' &&
        vertexDragPreview.holeIdx === hi &&
        vertexDragPreview.vertexIdx === vi
          ? vertexDragPreview.pt
          : v
      )
    );
  }, [store.outlineEditor.active, store.outlineEditor.holes, resolvedFootprint.holes, vertexDragPreview]);

  const editorValidation = useMemo(() => {
    if (!store.outlineEditor.active) return null;
    return validateAndOffsetFootprint(
      editorOuter,
      editorHoles,
      hull.wallThickness,
      'custom_polygon',
      true
    );
  }, [store.outlineEditor.active, editorOuter, editorHoles, hull.wallThickness]);

  useEffect(() => {
    if (!store.outlineEditor.active || readonly || compact) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const st = useHabitatStore.getState();
      if (!st.outlineEditor.active) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        st.closeOutlineEditor();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (
          (st.outlineEditor.mode === 'draw_outer' || st.outlineEditor.mode === 'draw_hole') &&
          st.outlineEditor.draftPoints.length >= 3
        ) {
          st.finishOutlineDraftPolygon();
        } else if (st.outlineEditor.mode === 'edit_vertices' || st.outlineEditor.mode === 'edit_holes') {
          st.applyOutlineEditor();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redoOutlineEdit();
        else if (st.outlineEditor.draftPoints.length > 0) st.undoOutlineDraftPoint();
        else st.undoOutlineEdit();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redoOutlineEdit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [store.outlineEditor.active, readonly, compact]);

  // Generous architectural drafting padding around the hull
  const padM = compact ? 0.9 : 1.7;
  const vbWidth = (hullW + padM * 2) * PX_PER_M;
  const vbHeight = (hullD + padM * 2) * PX_PER_M;
  const toPx = (m: number) => (m + padM) * PX_PER_M;

  const deckZones = useMemo(
    () =>
      zones
        .filter((z) => z.deck === activeDeck)
        .map((z) =>
          dragPreview && dragPreview.zoneId === z.id
            ? {
                ...z,
                x: dragPreview.x,
                y: dragPreview.y,
                width: dragPreview.width,
                height: dragPreview.height,
              }
            : z
        ),
    [zones, activeDeck, dragPreview]
  );

  const otherDeckZones = useMemo(
    () => (hull.decks > 1 ? zones.filter((z) => z.deck !== activeDeck) : []),
    [zones, activeDeck, hull.decks]
  );

  const dragCollides = useMemo(() => {
    if (!dragPreview) return false;
    const active = deckZones.find((z) => z.id === dragPreview.zoneId);
    if (!active) return false;
    return deckZones.some(
      (other) => other.id !== active.id && getRectOverlapArea(active, other) > 0.05
    );
  }, [deckZones, dragPreview]);

  useEffect(() => {
    if (readonly || store.focusPulseTick === 0 || store.highlightedZoneIds.length === 0) return;
    const target = zones.find((z) => z.id === store.highlightedZoneIds[0]);
    if (!target || target.deck !== activeDeck) return;
    if (zoomRef.current > 1.15) {
      const targetSvgX = (target.x + target.width / 2 + padM) * PX_PER_M;
      const targetSvgY = (target.y + target.height / 2 + padM) * PX_PER_M;
      setPan({
        x: vbWidth / 2 - targetSvgX,
        y: vbHeight / 2 - targetSvgY,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.focusPulseTick]);

  const getSvgScale = (currentZoom: number) => {
    const svg = svgRef.current;
    if (!svg) return 1;
    const rect = svg.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    return Math.max(vbWidth / currentZoom / w, vbHeight / currentZoom / h);
  };

  const clientToMeters = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const curZoom = zoomRef.current;
    const curPan = panRef.current;
    const scale = Math.max(vbWidth / curZoom / w, vbHeight / curZoom / h);
    const renderedW = w * scale;
    const renderedH = h * scale;
    const originX = (vbWidth - renderedW) / 2 - curPan.x;
    const originY = (vbHeight - renderedH) / 2 - curPan.y;

    const svgX = originX + (clientX - rect.left) * scale;
    const svgY = originY + (clientY - rect.top) * scale;
    return {
      x: svgX / PX_PER_M - padM,
      y: svgY / PX_PER_M - padM,
    };
  };

  const hasActiveInteraction = interaction !== null;

  useEffect(() => {
    if (!hasActiveInteraction || readonly) return;

    const updatePointerPreview = (e: PointerEvent) => {
      const active = interactionRef.current;
      if (!active || e.pointerId !== active.pointerId) return;

      if (active.mode === 'pan') {
        const slop = Math.hypot(e.clientX - active.startX, e.clientY - active.startY);
        const minPanSlop = active.pointerType === 'touch' ? 9 : 5;
        if (!active.dragged && slop < minPanSlop) return;
        const scale = getSvgScale(zoomRef.current);
        const dx = (e.clientX - active.startX) * scale;
        const dy = (e.clientY - active.startY) * scale;
        if (!active.dragged) {
          const updated: InteractionState = { ...active, dragged: true };
          interactionRef.current = updated;
          setInteraction(updated);
        }
        setPan({
          x: active.origPanX + dx,
          y: active.origPanY + dy,
        });
        return;
      }

      if (active.mode === 'move') {
        const slop = Math.hypot(
          e.clientX - active.startClientX,
          e.clientY - active.startClientY
        );
        const minMoveSlop = active.pointerType === 'touch' ? 8 : 3;
        if (!active.recorded && slop < minMoveSlop) return;
        const pt = clientToMeters(e.clientX, e.clientY);
        const st = useHabitatStore.getState();
        const target = st.zones.find((z) => z.id === active.zoneId);
        if (!target || target.locked) return;

        // Smooth 0.05m visual tracking during 60fps drag (snaps strictly to 0.25m grid on pointerup)
        const rawX = Math.round((pt.x - active.offsetX) * 20) / 20;
        const rawY = Math.round((pt.y - active.offsetY) * 20) / 20;
        const clamped = clampZoneToHull({ ...target, x: rawX, y: rawY }, st.mission.hull);
        const nextPreview = {
          zoneId: active.zoneId,
          x: rawX >= clamped.x - 0.12 && rawX <= clamped.x + 0.12 ? rawX : clamped.x,
          y: rawY >= clamped.y - 0.12 && rawY <= clamped.y + 0.12 ? rawY : clamped.y,
          width: target.width,
          height: target.height,
        };
        dragPreviewRef.current = nextPreview;
        setDragPreview(nextPreview);

        if (!active.recorded) {
          const updated: InteractionState = { ...active, recorded: true };
          interactionRef.current = updated;
          setInteraction(updated);
        }
        return;
      }

      if (active.mode === 'resize') {
        const pt = clientToMeters(e.clientX, e.clientY);
        const dw = pt.x - active.startMeterX;
        const dh = pt.y - active.startMeterY;
        const st = useHabitatStore.getState();
        const target = st.zones.find((z) => z.id === active.zoneId);
        if (!target || target.locked) return;
        const cat = ZONE_CATALOG[target.type] ?? ZONE_CATALOG.storage;
        const nw = Math.max(cat.minWidth, snapToGrid(active.origW + dw));
        const nh = Math.max(cat.minHeight, snapToGrid(active.origH + dh));
        const clamped = clampZoneToHull(
          { ...target, width: nw, height: nh },
          st.mission.hull
        );
        const nextPreview = {
          zoneId: active.zoneId,
          x: clamped.x,
          y: clamped.y,
          width: clamped.width,
          height: clamped.height,
        };
        dragPreviewRef.current = nextPreview;
        setDragPreview(nextPreview);

        if (!active.recorded) {
          const updated: InteractionState = { ...active, recorded: true };
          interactionRef.current = updated;
          setInteraction(updated);
        }
        return;
      }

      if (active.mode === 'outline_vertex') {
        const pt = clientToMeters(e.clientX, e.clientY);
        const st = useHabitatStore.getState();
        const snapM = st.outlineEditor.gridSnapM;
        const snapped =
          snapM > 0
            ? {
                x: Number((Math.round(pt.x / snapM) * snapM).toFixed(3)),
                y: Number((Math.round(pt.y / snapM) * snapM).toFixed(3)),
              }
            : { x: Number(pt.x.toFixed(3)), y: Number(pt.y.toFixed(3)) };
        const nextV = {
          kind: active.kind,
          holeIdx: active.holeIdx,
          vertexIdx: active.vertexIdx,
          pt: snapped,
        };
        vertexDragPreviewRef.current = nextV;
        setVertexDragPreview(nextV);
      }
    };

    let frame: number | null = null;
    let pendingPointer: PointerEvent | null = null;
    const flushPointer = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      const pointer = pendingPointer;
      pendingPointer = null;
      if (pointer) updatePointerPreview(pointer);
    };
    const onWindowPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== interactionRef.current?.pointerId) return;
      pendingPointer = event;
      if (frame === null) frame = requestAnimationFrame(flushPointer);
    };

    const stopInteraction = (e?: PointerEvent) => {
      const active = interactionRef.current;
      if (e && active && e.pointerId !== active.pointerId) return;

      if (e?.type === 'pointerup') {
        flushPointer();
      } else {
        pendingPointer = null;
        flushPointer();
      }

      // Commit lightweight 60fps drag/resize preview once on pointerup (triggers A* & 3D rebuild once)
      const pendingPreview = dragPreviewRef.current;
      if (pendingPreview && e?.type !== 'pointercancel') {
        useHabitatStore
          .getState()
          .commitZoneFrame(
            pendingPreview.zoneId,
            pendingPreview.x,
            pendingPreview.y,
            pendingPreview.width,
            pendingPreview.height
          );
      }
      if (pendingPreview) {
        dragPreviewRef.current = null;
        setDragPreview(null);
      }

      const pendingVertex = vertexDragPreviewRef.current;
      if (pendingVertex && e?.type !== 'pointercancel') {
        useHabitatStore
          .getState()
          .moveOutlineVertex(
            pendingVertex.kind,
            pendingVertex.holeIdx,
            pendingVertex.vertexIdx,
            pendingVertex.pt
          );
      }
      if (pendingVertex) {
        vertexDragPreviewRef.current = null;
        setVertexDragPreview(null);
      }

      // Left-click without drag on empty walkable interior floor drops Coral "B (Destination)" pin
      if (
        e &&
        e.type === 'pointerup' &&
        active &&
        active.mode === 'pan' &&
        !active.dragged &&
        !compact &&
        !useHabitatStore.getState().outlineEditor.active
      ) {
        const pt = clientToMeters(e.clientX, e.clientY);
        const st = useHabitatStore.getState();
        const curDeckZones = st.zones.filter((z) => z.deck === st.activeDeck);
        const hitsZone = curDeckZones.some(
          (z) => pt.x >= z.x && pt.x <= z.x + z.width && pt.y >= z.y && pt.y <= z.y + z.height
        );
        if (!hitsZone && isPointInsideHull(pt.x, pt.y, st.mission.hull)) {
          st.setWalkPointB(pt.x, pt.y);
        }
      }

      interactionRef.current = null;
      setInteraction(null);
    };

    const onWindowBlur = () => {
      pendingPointer = null;
      flushPointer();
      dragPreviewRef.current = null;
      setDragPreview(null);
      vertexDragPreviewRef.current = null;
      setVertexDragPreview(null);
      interactionRef.current = null;
      setInteraction(null);
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
    window.addEventListener('pointerup', stopInteraction);
    window.addEventListener('pointercancel', stopInteraction);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', stopInteraction);
      window.removeEventListener('pointercancel', stopInteraction);
      window.removeEventListener('blur', onWindowBlur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActiveInteraction, readonly]);

  const handleWheel = (e: React.WheelEvent) => {
    if (readonly) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(0.55, Math.min(2.8, Number((z * factor).toFixed(2)))));
  };

  const handleBackgroundPointerDown = (e: React.PointerEvent) => {
    if (readonly) return;
    const oe = store.outlineEditor;
    if (
      oe.active &&
      !compact &&
      !e.altKey &&
      (e.pointerType !== 'mouse' || e.button === 0) &&
      (oe.mode === 'draw_outer' || oe.mode === 'draw_hole')
    ) {
      e.stopPropagation();
      const pt = clientToMeters(e.clientX, e.clientY);
      store.addOutlineDraftVertex(pt);
      return;
    }
    if (e.button === 2 && !compact && !oe.active) {
      const pt = clientToMeters(e.clientX, e.clientY);
      if (isPointInsideHull(pt.x, pt.y, hull)) {
        store.setWalkPointA(pt.x, pt.y);
      }
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    store.selectZone(null);
    const next: InteractionState = {
      mode: 'pan',
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      dragged: false,
    };
    interactionRef.current = next;
    setInteraction(next);
  };

  // Right-click inside hull drops Green "A (Start)" pin (preventing browser context menu)
  const handleContextMenu = (e: React.MouseEvent) => {
    if (readonly || compact) return;
    e.preventDefault();
    if (store.outlineEditor.active) return;
    const pt = clientToMeters(e.clientX, e.clientY);
    if (isPointInsideHull(pt.x, pt.y, hull)) {
      store.setWalkPointA(pt.x, pt.y);
    }
  };

  const handleZonePointerDown = (e: React.PointerEvent, z: ZoneNode) => {
    if (readonly) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    store.selectZone(z.id);
    if (z.locked) return;
    const pt = clientToMeters(e.clientX, e.clientY);
    const next: InteractionState = {
      mode: 'move',
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      zoneId: z.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      offsetX: pt.x - z.x,
      offsetY: pt.y - z.y,
      recorded: false,
    };
    interactionRef.current = next;
    setInteraction(next);
  };

  const handleResizePointerDown = (e: React.PointerEvent, z: ZoneNode) => {
    if (readonly) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    store.selectZone(z.id);
    if (z.locked) return;
    const pt = clientToMeters(e.clientX, e.clientY);
    const next: InteractionState = {
      mode: 'resize',
      pointerId: e.pointerId,
      zoneId: z.id,
      startMeterX: pt.x,
      startMeterY: pt.y,
      origW: z.width,
      origH: z.height,
      recorded: false,
    };
    interactionRef.current = next;
    setInteraction(next);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (readonly) return;
    e.preventDefault();
    const pt = clientToMeters(e.clientX, e.clientY);
    const customTplId = e.dataTransfer.getData('application/x-habitat-custom-tpl');
    if (customTplId) {
      const tpl = store.customTemplates.find((t) => t.id === customTplId);
      if (tpl) {
        store.addCustomTemplateZone(
          customTplId,
          snapToGrid(pt.x - tpl.width / 2),
          snapToGrid(pt.y - tpl.height / 2)
        );
      }
      return;
    }
    const type = e.dataTransfer.getData('application/x-habitat-zone') as ZoneType;
    if (!type || !ZONE_CATALOG[type]) return;
    const cat = ZONE_CATALOG[type];
    store.addZone(
      type,
      snapToGrid(pt.x - cat.defaultWidth / 2),
      snapToGrid(pt.y - cat.defaultHeight / 2)
    );
  };

  const selectedZone = !readonly
    ? deckZones.find((z) => z.id === store.selectedZoneId) ?? null
    : null;
  const selectedCat = selectedZone ? getZoneEffectiveCatalog(selectedZone) : null;

  const zoneSeverityMap = useMemo(() => {
    const map = new Map<string, 'CRITICAL' | 'WARNING'>();
    for (const v of report.violations) {
      if (v.severity === 'PASS') continue;
      for (const id of v.affectedZoneIds) {
        const cur = map.get(id);
        if (!cur || v.severity === 'CRITICAL') {
          map.set(id, v.severity);
        }
      }
    }
    return map;
  }, [report.violations]);

  const deckAirlockPaths = report.egress.airlockPaths.filter(
    (p) => p.deck === activeDeck && p.reachable && p.points.length >= 2
  );
  const deckShelterPaths = report.egress.shelterPaths.filter(
    (p) => p.deck === activeDeck && p.reachable && p.points.length >= 2
  );
  const deckBottlenecks = report.egress.bottleneckPoints.filter((b) => b.deck === activeDeck);
  const deckAirflowLinks = (report.airflowLinks ?? []).filter(
    (a) => a.deck === activeDeck && a.points.length >= 2
  );
  const waterShieldSet = useMemo(
    () => new Set(report.waterWall?.contributingZoneIds ?? []),
    [report.waterWall]
  );
  const stagnantSet = useMemo(
    () => new Set(report.stagnantZoneIds ?? []),
    [report.stagnantZoneIds]
  );

  const sealedRects = useMemo(
    () =>
      !readonly && store.activeDrill === 'hull_breach' && store.breachRect
        ? [store.breachRect]
        : [],
    [readonly, store.activeDrill, store.breachRect]
  );

  const verticalShaft = useMemo(() => getVerticalTransferShaft(hull), [hull]);

  const activeRoute = useMemo(
    () =>
      readonly || compact
        ? {
            isCustom: false,
            pointA: { x: 0, y: 0 },
            pointB: { x: 0, y: 0 },
            reachable: true,
            points: [],
            distanceM: 0,
          }
        : resolveActiveWalkRoute(
            mission,
            zones,
            report,
            activeDeck,
            store.walkPointA,
            store.walkPointB,
            sealedRects
          ),
    [mission, zones, report, activeDeck, readonly, compact, store.walkPointA, store.walkPointB, sealedRects]
  );

  const scheduleFrame = useMemo(
    () =>
      !readonly && !compact && store.crewScheduleOpen
        ? evaluateCrewScheduleAtHour(
            hull,
            zones,
            report,
            store.crewScheduleHour,
            activeDeck,
            sealedRects
          )
        : null,
    [readonly, compact, store.crewScheduleOpen, hull, zones, report, store.crewScheduleHour, activeDeck, sealedRects]
  );

  const viewBox = `${(vbWidth - vbWidth / zoom) / 2 - pan.x} ${(vbHeight - vbHeight / zoom) / 2 - pan.y} ${vbWidth / zoom} ${vbHeight / zoom}`;

  const getChevronPoints = (rot: 0 | 90 | 180 | 270) => {
    if (rot === 90) return '4,0 -3,-4 -3,4';
    if (rot === 180) return '0,4 -4,-3 4,-3';
    if (rot === 270) return '-4,0 3,-4 3,4';
    return '0,-4 -4,3 4,3';
  };

  return (
    <div className="relative w-full h-full bg-[#F4F7FA] overflow-hidden select-none">
      {/* Interactive SVG CAD Canvas */}
      <svg
        ref={svgRef}
        viewBox={viewBox}
        onWheel={handleWheel}
        onPointerDown={handleBackgroundPointerDown}
        onContextMenu={handleContextMenu}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        style={{ touchAction: readonly ? 'pan-y' : 'none' }}
        className={`w-full h-full ${readonly ? 'cursor-default' : 'cursor-crosshair'}`}
      >
        <defs>
          <pattern
            id={`grid-minor-${uid}`}
            width={PX_PER_M * 0.25}
            height={PX_PER_M * 0.25}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${PX_PER_M * 0.25} 0 L 0 0 0 ${PX_PER_M * 0.25}`}
              fill="none"
              stroke="#E4EBF2"
              strokeWidth="0.65"
            />
          </pattern>
          <pattern
            id={`grid-major-${uid}`}
            width={PX_PER_M}
            height={PX_PER_M}
            patternUnits="userSpaceOnUse"
          >
            <rect width={PX_PER_M} height={PX_PER_M} fill={`url(#grid-minor-${uid})`} />
            <path
              d={`M ${PX_PER_M} 0 L 0 0 0 ${PX_PER_M}`}
              fill="none"
              stroke="#D3DDE9"
              strokeWidth="0.95"
            />
          </pattern>

          <filter id={`hull-shadow-${uid}`} x="-8%" y="-8%" width="116%" height="120%">
            <feDropShadow dx="0" dy="6" stdDeviation="10" floodColor="#0F172A" floodOpacity="0.07" />
          </filter>

          <pattern
            id={`breach-hatch-${uid}`}
            width="10"
            height="10"
            patternTransform="rotate(45 0 0)"
            patternUnits="userSpaceOnUse"
          >
            <rect width="10" height="10" fill="#FEE2E2" fillOpacity="0.82" />
            <line x1="0" y1="0" x2="0" y2="10" stroke="#E11D48" strokeWidth="3.2" strokeOpacity="0.65" />
          </pattern>

          <pattern
            id={`hole-hatch-${uid}`}
            width="12"
            height="12"
            patternTransform="rotate(45 0 0)"
            patternUnits="userSpaceOnUse"
          >
            <rect width="12" height="12" fill="#E2E8F0" fillOpacity="0.72" />
            <line x1="0" y1="0" x2="0" y2="12" stroke="#94A3B8" strokeWidth="2.2" strokeOpacity="0.55" />
          </pattern>

          {deckZones.map((z) => (
            <clipPath key={`clip-${z.id}`} id={`clip-${uid}-${z.id}`}>
              <rect
                x={toPx(z.x) + 3}
                y={toPx(z.y) + 3}
                width={Math.max(4, z.width * PX_PER_M - 6)}
                height={Math.max(4, z.height * PX_PER_M - 6)}
                rx="4"
              />
            </clipPath>
          ))}
        </defs>

        {/* Cool-Silver Fine Hairline 0.25m Engineering Grid */}
        <rect
          x={-vbWidth}
          y={-vbHeight}
          width={vbWidth * 3}
          height={vbHeight * 3}
          fill={`url(#grid-major-${uid})`}
        />

        {/* Pressure Hull Outer Composite Shell & Clean White Cabin Floor */}
        {isPlanarCustom ? (
          <g filter={`url(#hull-shadow-${uid})`}>
            <path
              d={buildSvgPath(resolvedFootprint.outer, resolvedFootprint.holes, toPx)}
              fillRule="evenodd"
              fill="#DCE5F0"
              stroke={hull.type === 'inflatable' ? '#7C3AED' : '#64748B'}
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            {resolvedFootprint.usableOuter.length >= 3 && (
              <path
                d={buildSvgPath(resolvedFootprint.usableOuter, resolvedFootprint.usableHoles, toPx)}
                fillRule="evenodd"
                fill="#F9FBFD"
                stroke="#94A3B8"
                strokeWidth="1.2"
                strokeDasharray="6 4"
                strokeLinejoin="round"
              />
            )}
            {resolvedFootprint.holes.map((hole, hIdx) => {
              const hx = hole.reduce((acc, p) => acc + p.x, 0) / Math.max(1, hole.length);
              const hy = hole.reduce((acc, p) => acc + p.y, 0) / Math.max(1, hole.length);
              const pts = hole.map((p) => `${toPx(p.x)},${toPx(p.y)}`).join(' ');
              return (
                <g key={`hole-${hIdx}`} pointerEvents="none">
                  <polygon
                    points={pts}
                    fill={`url(#hole-hatch-${uid})`}
                    stroke="#64748B"
                    strokeWidth="1.4"
                  />
                  {!compact && (
                    <text
                      x={toPx(hx)}
                      y={toPx(hy) + 3}
                      textAnchor="middle"
                      fill="#475569"
                      fontSize="9"
                      fontWeight="700"
                      className="font-mono-telemetry"
                    >
                      EXCLUDED
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        ) : hull.type === 'surface_dome' ? (
          <g filter={`url(#hull-shadow-${uid})`}>
            <circle
              cx={toPx(hullW / 2)}
              cy={toPx(hullD / 2)}
              r={(hullW / 2) * PX_PER_M}
              fill="#DCE5F0"
              stroke="#64748B"
              strokeWidth="2.5"
            />
            <circle
              cx={toPx(hullW / 2)}
              cy={toPx(hullD / 2)}
              r={(hullW / 2 - wall) * PX_PER_M}
              fill="#F9FBFD"
              stroke="#94A3B8"
              strokeWidth="1.25"
              strokeDasharray="6 4"
            />
          </g>
        ) : (
          <g filter={`url(#hull-shadow-${uid})`}>
            <rect
              x={toPx(0)}
              y={toPx(0)}
              width={hullW * PX_PER_M}
              height={hullD * PX_PER_M}
              rx={cornerR * PX_PER_M}
              ry={cornerR * PX_PER_M}
              fill="#DCE5F0"
              stroke={hull.type === 'inflatable' ? '#7C3AED' : '#64748B'}
              strokeWidth="2.5"
            />
            <rect
              x={toPx(wall)}
              y={toPx(wall)}
              width={(hullW - wall * 2) * PX_PER_M}
              height={(hullD - wall * 2) * PX_PER_M}
              rx={Math.max(0, cornerR - wall) * PX_PER_M}
              ry={Math.max(0, cornerR - wall) * PX_PER_M}
              fill="#F9FBFD"
              stroke="#94A3B8"
              strokeWidth="1.2"
              strokeDasharray="6 4"
            />
          </g>
        )}

        {/* Non-Destructive Pending Hull Preview Dashed Outline */}
        {!readonly && !compact && previewFootprint && (
          <g pointerEvents="none">
            <path
              d={buildSvgPath(previewFootprint.outer, previewFootprint.holes, toPx)}
              fillRule="evenodd"
              fill="#0284C7"
              fillOpacity="0.07"
              stroke="#0284C7"
              strokeWidth="2.2"
              strokeDasharray="7 4"
            />
            {previewFootprint.usableOuter.length >= 3 && (
              <path
                d={buildSvgPath(previewFootprint.usableOuter, previewFootprint.usableHoles, toPx)}
                fillRule="evenodd"
                fill="none"
                stroke="#0EA5E9"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />
            )}
          </g>
        )}

        {/* Dimension Rulers (Charcoal Slate >= 5:1 on #EAEFF4) */}
        {!compact && (
          <g className="font-mono-telemetry" fill="#526277" fontSize="10" pointerEvents="none">
            {Array.from({ length: Math.floor(hullW) + 1 }).map((_, m) => (
              <text key={`rx-${m}`} x={toPx(m)} y={toPx(-0.3)} textAnchor="middle">
                {m}m
              </text>
            ))}
            {Array.from({ length: Math.floor(hullD) + 1 }).map((_, m) => (
              <text key={`ry-${m}`} x={toPx(-0.38)} y={toPx(m) + 3.5} textAnchor="end">
                {m}m
              </text>
            ))}
          </g>
        )}

        {/* Empty Deck State */}
        {deckZones.length === 0 && !readonly && (
          <text
            x={toPx(hullW / 2)}
            y={toPx(hullD / 2)}
            textAnchor="middle"
            fill="#475569"
            fontSize="12.5"
            fontWeight="500"
            pointerEvents="none"
          >
            Deck {activeDeck + 1} empty — drag or add zones from the left panel
          </text>
        )}

        {/* Background Acoustic Hazard Aura Circles */}
        {(store.showHazardOverlay || readonly) && (
          <g pointerEvents="none">
            {report.acousticPairs
              .filter((p) => p.violates)
              .map((p) => {
                const src = deckZones.find((z) => z.id === p.sourceId);
                if (!src) return null;
                const sx = toPx(src.x + src.width / 2);
                const sy = toPx(src.y + src.height / 2);
                return (
                  <circle
                    key={`ac-aura-${p.sourceId}-${p.targetId}`}
                    cx={sx}
                    cy={sy}
                    r={2.2 * PX_PER_M}
                    fill="#F43F5E"
                    fillOpacity="0.06"
                    stroke="#E11D48"
                    strokeWidth="1"
                    strokeDasharray="4 4"
                    strokeOpacity="0.35"
                  />
                );
              })}
          </g>
        )}

        {/* Corridor Layer: ISS IMV Ventilation / CO2 Airflow Overlay */}
        {store.showAirflowOverlay && !readonly && (
          <g pointerEvents="none">
            {deckAirflowLinks.map((af) => (
              <polyline
                key={`af-${af.fromEclssId}-${af.toZoneId}`}
                points={af.points.map((pt) => `${toPx(pt.x)},${toPx(pt.y)}`).join(' ')}
                fill="none"
                stroke={af.stagnantRisk ? '#E11D48' : '#0284C7'}
                strokeWidth={af.stagnantRisk ? '2.2' : '1.75'}
                strokeOpacity="0.78"
                strokeDasharray="5 5"
                className="animate-egress-flow"
              />
            ))}
          </g>
        )}

        {/* Corridor Layer: A* Emergency Egress Paths Overlay */}
        {(store.showEgressOverlay || readonly) && (
          <g pointerEvents="none" opacity={dragPreview ? 0.3 : 1}>
            {deckShelterPaths.map((p) => (
              <polyline
                key={`sh-${p.fromZoneId}`}
                points={p.points.map((pt) => `${toPx(pt.x)},${toPx(pt.y)}`).join(' ')}
                fill="none"
                stroke="#0284C7"
                strokeWidth="1.9"
                strokeOpacity="0.55"
                strokeDasharray="6 6"
                className="animate-egress-flow"
              />
            ))}

            {deckAirlockPaths.map((p) => (
              <polyline
                key={`al-${p.fromZoneId}`}
                points={p.points.map((pt) => `${toPx(pt.x)},${toPx(pt.y)}`).join(' ')}
                fill="none"
                stroke="#059669"
                strokeWidth="2.4"
                strokeOpacity={activeRoute.isCustom ? '0.35' : '0.88'}
                strokeDasharray="8 6"
                className="animate-egress-flow"
              />
            ))}
          </g>
        )}

        {/* Active Custom Point A → Point B Obstacle-Avoiding A* Walkthrough Path */}
        {!readonly && !compact && activeRoute.isCustom && activeRoute.points.length >= 2 && (
          <g pointerEvents="none" opacity={dragPreview ? 0.35 : 1}>
            <polyline
              points={activeRoute.points.map((pt) => `${toPx(pt.x)},${toPx(pt.y)}`).join(' ')}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="5.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity="0.85"
            />
            <polyline
              points={activeRoute.points.map((pt) => `${toPx(pt.x)},${toPx(pt.y)}`).join(' ')}
              fill="none"
              stroke={activeRoute.reachable ? '#059669' : '#E11D48'}
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={activeRoute.reachable ? '9 5' : '4 4'}
              className={activeRoute.reachable ? 'animate-egress-flow' : ''}
            />
          </g>
        )}

        {/* Faint Dashed Reference Ghost Outlines of Modules on Other Decks */}
        {hull.decks > 1 && !compact && otherDeckZones.length > 0 && (
          <g pointerEvents="none">
            {otherDeckZones.map((oz) => {
              const oCat = ZONE_CATALOG[oz.type] ?? ZONE_CATALOG.storage;
              const ox = toPx(oz.x);
              const oy = toPx(oz.y);
              const ow = oz.width * PX_PER_M;
              const oh = oz.height * PX_PER_M;
              return (
                <g key={`ghost-${oz.id}`}>
                  <rect
                    x={ox}
                    y={oy}
                    width={ow}
                    height={oh}
                    rx="5"
                    fill="#E2E8F0"
                    fillOpacity="0.2"
                    stroke="#94A3B8"
                    strokeWidth="1.1"
                    strokeDasharray="4 4"
                    strokeOpacity="0.48"
                  />
                  {ow >= 64 && oh >= 36 && (
                    <text
                      x={ox + 7}
                      y={oy + 13}
                      fill="#64748B"
                      fillOpacity="0.58"
                      fontSize="8.5"
                      className="font-mono-telemetry"
                    >
                      D{oz.deck + 1}: {oCat.shortLabel}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* 0.25m Grid Drop-Target Outline During Smooth 60fps Drag */}
        {dragPreview && (
          <rect
            pointerEvents="none"
            x={toPx(snapToGrid(dragPreview.x))}
            y={toPx(snapToGrid(dragPreview.y))}
            width={snapToGrid(dragPreview.width) * PX_PER_M}
            height={snapToGrid(dragPreview.height) * PX_PER_M}
            rx="5"
            fill="none"
            stroke={dragCollides ? '#E11D48' : '#0284C7'}
            strokeWidth="1.4"
            strokeDasharray="4 3"
            strokeOpacity="0.65"
          />
        )}

        {/* Multi-Deck Snapped Vertical Transfer Hatch / Ladder Alignment Indicator */}
        {hull.decks > 1 && !compact && (
          <g
            pointerEvents="none"
            transform={`translate(${toPx(verticalShaft.x)}, ${toPx(verticalShaft.y)})`}
          >
            <circle
              r={verticalShaft.radiusM * PX_PER_M}
              fill="#E0F2FE"
              fillOpacity="0.55"
              stroke="#0284C7"
              strokeWidth="1.4"
              strokeDasharray="4 3"
            />
            <circle
              r={verticalShaft.radiusM * PX_PER_M * 0.55}
              fill="#FFFFFF"
              stroke="#0284C7"
              strokeWidth="1.2"
            />
            <line x1="-18" y1="0" x2="18" y2="0" stroke="#0284C7" strokeWidth="0.9" strokeOpacity="0.5" />
            <line x1="0" y1="-18" x2="0" y2="18" stroke="#0284C7" strokeWidth="0.9" strokeOpacity="0.5" />
            <text
              y="3"
              textAnchor="middle"
              fill="#0369A1"
              fontSize="7.5"
              fontWeight="800"
              className="font-mono-telemetry"
            >
              ⇅D1–{hull.decks}
            </text>
          </g>
        )}

        {/* Placed Habitat Zones (Active Deck at 100% Full Opacity) */}
        {deckZones.map((z) => {
          const cat = getZoneEffectiveCatalog(z);
          const basePastel = PASTEL_PALETTE[z.type] ?? PASTEL_PALETTE.storage;
          const pastel =
            z.type === 'custom' && z.customSpec?.color
              ? {
                  fill: `${z.customSpec.color}1C`,
                  selectedFill: `${z.customSpec.color}30`,
                  border: z.customSpec.color,
                  accent: z.customSpec.color,
                }
              : basePastel;
          const isSelected = !readonly && store.selectedZoneId === z.id;
          const isHighlighted = !readonly && store.highlightedZoneIds.includes(z.id);
          const isBeingDragged = dragPreview?.zoneId === z.id;
          const sev = zoneSeverityMap.get(z.id);
          const isWaterContributor = waterShieldSet.has(z.id);
          const isStagnant = stagnantSet.has(z.id);
          const area = (z.width * z.height).toFixed(1);
          const vol = (z.width * z.height * z.zHeight).toFixed(1);

          const xPx = toPx(z.x);
          const yPx = toPx(z.y);
          const wPx = z.width * PX_PER_M;
          const hPx = z.height * PX_PER_M;

          const isPreviewInvalid =
            !readonly && Boolean(store.pendingHullPreview?.invalidZoneIds.includes(z.id));
          const isOutsideCurrentHull = !isRectInsideHull(z.x, z.y, z.width, z.height, hull);

          const strokeColor =
            (isBeingDragged && dragCollides) || isPreviewInvalid || isOutsideCurrentHull
              ? '#E11D48'
              : isSelected
                ? '#0284C7'
                : isHighlighted
                  ? '#D97706'
                  : sev === 'CRITICAL'
                    ? '#E11D48'
                    : sev === 'WARNING'
                      ? '#D97706'
                      : pastel.border;

          const displayLabel = formatCadModuleLabel(z, wPx, cat.shortLabel);

          return (
            <g
              key={z.id}
              data-zone-id={z.id}
              onPointerDown={(e) => handleZonePointerDown(e, z)}
              className={readonly ? '' : z.locked ? 'cursor-pointer' : 'cursor-move'}
            >
              {/* Water-Wall / Storm Shelter Buffer Halo */}
              {(z.type === 'storm_shelter' || isWaterContributor) && (
                <rect
                  x={xPx - 3}
                  y={yPx - 3}
                  width={wPx + 6}
                  height={hPx + 6}
                  rx="7"
                  fill="none"
                  stroke="#0284C7"
                  strokeWidth={z.type === 'storm_shelter' ? '2' : '1.4'}
                  strokeOpacity={z.type === 'storm_shelter' ? '0.45' : '0.3'}
                  strokeDasharray="4 3"
                />
              )}

              {/* Selection Ring */}
              {isSelected && (
                <rect
                  x={xPx - 2.5}
                  y={yPx - 2.5}
                  width={wPx + 5}
                  height={hPx + 5}
                  rx="7"
                  fill="none"
                  stroke="#0284C7"
                  strokeWidth="1.5"
                  strokeOpacity="0.35"
                />
              )}

              {/* Architectural Pastel Module Card */}
              <rect
                x={xPx}
                y={yPx}
                width={wPx}
                height={hPx}
                rx="5"
                fill={isSelected ? pastel.selectedFill : pastel.fill}
                stroke={strokeColor}
                strokeWidth={isSelected || isHighlighted ? 2.4 : sev ? 2 : 1.35}
              />

              {/* Subtle Top Architectural Trim Bar */}
              <rect
                x={xPx + 1}
                y={yPx + 1}
                width={Math.max(0, wPx - 2)}
                height="3.5"
                rx="2"
                fill={pastel.accent}
                fillOpacity="0.72"
              />

              {/* Clipped Dark Charcoal Labels + Telemetry */}
              <g clipPath={`url(#clip-${uid}-${z.id})`} pointerEvents="none">
                {z.locked && !compact && (
                  <g transform={`translate(${xPx + 7}, ${yPx + 9})`}>
                    <rect
                      width="34"
                      height="12"
                      rx="3"
                      fill="#FFFFFF"
                      stroke="#94A3B8"
                      strokeWidth="0.9"
                    />
                    <text
                      x="17"
                      y="8.5"
                      textAnchor="middle"
                      fill="#334155"
                      fontSize="7.5"
                      className="font-mono-telemetry font-bold"
                    >
                      PINNED
                    </text>
                  </g>
                )}

                {!compact && wPx >= 72 && hPx >= 56 && (
                  <g transform={`translate(${xPx + wPx - 12}, ${yPx + 13})`}>
                    <polygon
                      points={getChevronPoints(z.rotation)}
                      fill={mission.gravity === '0g' && z.rotation !== 0 ? '#D97706' : '#475569'}
                      fillOpacity="0.85"
                    />
                  </g>
                )}

                <text
                  x={xPx + wPx / 2}
                  y={hPx >= 64 ? yPx + hPx / 2 - 2.5 : yPx + hPx / 2 + 4}
                  textAnchor="middle"
                  fill="#0F172A"
                  fontSize={wPx < 98 ? '9.5' : '10.5'}
                  fontWeight="650"
                >
                  {displayLabel}
                </text>

                {hPx >= 64 && wPx >= 76 && (
                  <text
                    x={xPx + wPx / 2}
                    y={yPx + hPx / 2 + 12}
                    textAnchor="middle"
                    fill="#475569"
                    fontSize="9"
                    className="font-mono-telemetry"
                  >
                    {compact ? `${area}m²` : `${area}m² • ${vol}m³`}
                  </text>
                )}

                {store.showAirflowOverlay && isStagnant && !compact && (
                  <g transform={`translate(${xPx + 6}, ${yPx + hPx - 18})`}>
                    <rect
                      width="52"
                      height="13"
                      rx="3"
                      fill="#FFF1F2"
                      stroke="#E11D48"
                      strokeWidth="0.9"
                    />
                    <text
                      x="26"
                      y="9.5"
                      textAnchor="middle"
                      fill="#BE123C"
                      fontSize="8"
                      className="font-mono-telemetry font-bold"
                    >
                      CO₂ RISK
                    </text>
                  </g>
                )}
              </g>

              {/* Subtle SE Resize Handle (24x24 touch-friendly hit target) */}
              {!readonly && !z.locked && (
                <g
                  className="cursor-nwse-resize"
                  onPointerDown={(e) => handleResizePointerDown(e, z)}
                >
                  <rect
                    x={xPx + wPx - 22}
                    y={yPx + hPx - 22}
                    width="24"
                    height="24"
                    fill="transparent"
                  />
                  <rect
                    x={xPx + wPx - 10}
                    y={yPx + hPx - 10}
                    width="8"
                    height="8"
                    rx="2"
                    fill={isSelected ? '#0284C7' : '#64748B'}
                    fillOpacity={isSelected ? 0.9 : 0.45}
                  />
                </g>
              )}
            </g>
          );
        })}

        {/* Top Annotation Layer: Clean Light-Studio Hazard Callout Pills */}
        {(store.showHazardOverlay || readonly) && (
          <g pointerEvents="none">
            {report.acousticPairs
              .filter((p) => p.violates)
              .map((p) => {
                const src = deckZones.find((z) => z.id === p.sourceId);
                const tgt = deckZones.find((z) => z.id === p.targetId);
                if (!src || !tgt) return null;
                const sx = toPx(src.x + src.width / 2);
                const sy = toPx(src.y + src.height / 2);
                const tx = toPx(tgt.x + tgt.width / 2);
                const ty = toPx(tgt.y + tgt.height / 2);
                const mx = (sx + tx) / 2;
                const my = (sy + ty) / 2;
                const badgeY = Math.abs(sy - ty) < 28 ? my - 27 : my - 8;
                return (
                  <g key={`ac-fg-${p.sourceId}-${p.targetId}`}>
                    <line
                      x1={sx}
                      y1={sy}
                      x2={tx}
                      y2={ty}
                      stroke="#E11D48"
                      strokeWidth="1.6"
                      strokeDasharray="5 3"
                      strokeOpacity="0.65"
                    />
                    {!compact && (
                      <>
                        <rect
                          x={mx - 27}
                          y={badgeY}
                          width="54"
                          height="16"
                          rx="4"
                          fill="#FFF1F2"
                          stroke="#FB7185"
                          strokeWidth="1"
                        />
                        <text
                          x={mx}
                          y={badgeY + 11}
                          textAnchor="middle"
                          fill="#9F1239"
                          fontSize="8.5"
                          className="font-mono-telemetry font-bold"
                        >
                          {p.receivedDba} dBA
                        </text>
                      </>
                    )}
                  </g>
                );
              })}

            {report.contaminationPairs
              .filter((p) => p.violates)
              .map((p) => {
                const hyg = deckZones.find((z) => z.id === p.hygieneId);
                const tgt = deckZones.find((z) => z.id === p.targetId);
                if (!hyg || !tgt) return null;
                const hx = toPx(hyg.x + hyg.width / 2);
                const hy = toPx(hyg.y + hyg.height / 2);
                const tx = toPx(tgt.x + tgt.width / 2);
                const ty = toPx(tgt.y + tgt.height / 2);
                const mx = (hx + tx) / 2;
                const my = (hy + ty) / 2;
                const badgeY = Math.abs(hy - ty) < 28 ? my + 17 : my - 8;
                return (
                  <g key={`ct-fg-${p.hygieneId}-${p.targetId}`}>
                    <line
                      x1={hx}
                      y1={hy}
                      x2={tx}
                      y2={ty}
                      stroke="#D97706"
                      strokeWidth="1.6"
                      strokeDasharray="4 3"
                      strokeOpacity="0.7"
                    />
                    {!compact && (
                      <>
                        <rect
                          x={mx - 25}
                          y={badgeY}
                          width="50"
                          height="16"
                          rx="4"
                          fill="#FFFBEB"
                          stroke="#FBBF24"
                          strokeWidth="1"
                        />
                        <text
                          x={mx}
                          y={badgeY + 11}
                          textAnchor="middle"
                          fill="#92400E"
                          fontSize="8.5"
                          className="font-mono-telemetry font-bold"
                        >
                          {p.distanceM.toFixed(1)}m!
                        </text>
                      </>
                    )}
                  </g>
                );
              })}

            {!compact &&
              mission.gravity === '0g' &&
              deckZones
                .filter((z) => z.rotation !== 0 && getZoneEffectiveCatalog(z).isOccupied)
                .map((z) => {
                  const zx = toPx(z.x) + 6;
                  const zy = toPx(z.y) + 8;
                  return (
                    <g key={`oc-badge-${z.id}`} transform={`translate(${zx}, ${zy})`}>
                      <rect
                        width="46"
                        height="13"
                        rx="3"
                        fill="#FAF5FF"
                        stroke="#C084FC"
                        strokeWidth="0.9"
                      />
                      <text
                        x="23"
                        y="9.5"
                        textAnchor="middle"
                        fill="#6B21A8"
                        fontSize="8"
                        className="font-mono-telemetry font-bold"
                      >
                        Δ{z.rotation}° 0g
                      </text>
                    </g>
                  );
                })}
          </g>
        )}

        {/* Interactive Drill Overlay: Micrometeorite Hull Breach (Red Hazard Hatching) */}
        {!readonly &&
          store.activeDrill === 'hull_breach' &&
          store.breachRect &&
          store.breachRect.deck === activeDeck && (
            <g pointerEvents="none">
              <rect
                x={toPx(store.breachRect.x)}
                y={toPx(store.breachRect.y)}
                width={store.breachRect.width * PX_PER_M}
                height={store.breachRect.height * PX_PER_M}
                rx="6"
                fill={`url(#breach-hatch-${uid})`}
                stroke="#E11D48"
                strokeWidth="2.5"
              />
              <g
                transform={`translate(${toPx(store.breachRect.x + store.breachRect.width / 2)}, ${toPx(store.breachRect.y + store.breachRect.height / 2)})`}
              >
                <rect
                  x="-54"
                  y="-9"
                  width="108"
                  height="18"
                  rx="4"
                  fill="#BE123C"
                  stroke="#FFFFFF"
                  strokeWidth="1.2"
                />
                <text
                  y="3.5"
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="8.5"
                  className="font-mono-telemetry font-bold"
                >
                  SEALED HULL BREACH
                </text>
              </g>
            </g>
          )}

        {/* Interactive Drill Overlay: ECLSS Fan Failure Amber Dead-Air Pockets */}
        {!readonly && store.activeDrill === 'eclss_failure' && (
          <g pointerEvents="none">
            {deckZones
              .filter((z) => stagnantSet.has(z.id))
              .map((z) => {
                const zx = toPx(z.x);
                const zy = toPx(z.y);
                const zw = z.width * PX_PER_M;
                const zh = z.height * PX_PER_M;
                return (
                  <g key={`fan-fail-${z.id}`}>
                    <rect
                      x={zx - 2}
                      y={zy - 2}
                      width={zw + 4}
                      height={zh + 4}
                      rx="6"
                      fill="#FEF3C7"
                      fillOpacity="0.42"
                      stroke="#D97706"
                      strokeWidth="2.2"
                      strokeDasharray="5 3"
                    />
                    <rect
                      x={zx + zw / 2 - 48}
                      y={zy + zh - 17}
                      width="96"
                      height="14"
                      rx="3"
                      fill="#B45309"
                    />
                    <text
                      x={zx + zw / 2}
                      y={zy + zh - 7}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="8"
                      className="font-mono-telemetry font-bold"
                    >
                      DEAD-AIR POCKET
                    </text>
                  </g>
                );
              })}
          </g>
        )}

        {/* 24-Hour Crew Day-in-the-Life Animated Avatars & A* Transit Trails */}
        {!readonly && !compact && store.crewScheduleOpen && scheduleFrame && (
          <g pointerEvents="none">
            {scheduleFrame.avatars
              .filter((av) => av.deck === activeDeck)
              .map((av) => (
                <g key={`crew-av-${av.id}`}>
                  {av.inTransit && av.transitTrail.length >= 2 && (
                    <polyline
                      points={av.transitTrail
                        .map((pt) => `${toPx(pt.x)},${toPx(pt.y)}`)
                        .join(' ')}
                      fill="none"
                      stroke={av.color}
                      strokeWidth="2"
                      strokeDasharray="4 4"
                      strokeOpacity="0.65"
                    />
                  )}
                  <g transform={`translate(${toPx(av.x)}, ${toPx(av.y)})`}>
                    <circle
                      r="11.5"
                      fill={av.color}
                      fillOpacity="0.18"
                      stroke={av.color}
                      strokeWidth="1"
                      strokeOpacity="0.45"
                    />
                    <circle r="8" fill={av.color} stroke="#FFFFFF" strokeWidth="1.8" />
                    <text
                      y="3"
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="8.5"
                      fontWeight="800"
                      className="font-mono-telemetry"
                    >
                      {av.callsign}
                    </text>
                  </g>
                </g>
              ))}
          </g>
        )}

        {/* Perimeter Doorway Hatch Nodes & Bottleneck Pinch-Points */}
        {(store.showEgressOverlay || readonly) && (
          <g pointerEvents="none">
            {!compact &&
              deckAirlockPaths.map((p) => {
                const startPt = p.points[0];
                const endPt = p.points[p.points.length - 1];
                return (
                  <g key={`door-${p.fromZoneId}`}>
                    <circle
                      cx={toPx(startPt.x)}
                      cy={toPx(startPt.y)}
                      r="3"
                      fill="#10B981"
                      stroke="#FFFFFF"
                      strokeWidth="1.2"
                    />
                    <circle
                      cx={toPx(endPt.x)}
                      cy={toPx(endPt.y)}
                      r="3.5"
                      fill="#059669"
                      stroke="#FFFFFF"
                      strokeWidth="1.2"
                    />
                  </g>
                );
              })}

            {!compact &&
              deckBottlenecks.map((b, i) => (
                <g key={`bn-${i}`} transform={`translate(${toPx(b.x)}, ${toPx(b.y)})`}>
                  <polygon
                    points="0,-8 8,0 0,8 -8,0"
                    fill="#F59E0B"
                    stroke="#FFFFFF"
                    strokeWidth="1.4"
                  />
                  <text y="3.5" textAnchor="middle" fill="#FFFFFF" fontSize="9.5" fontWeight="800">
                    !
                  </text>
                </g>
              ))}
          </g>
        )}

        {/* Green "A (Start)" & Coral "B (Destination)" Walkthrough Pins */}
        {!readonly && !compact && (
          <g pointerEvents="none">
            {/* Green A (Start) Pin */}
            <g transform={`translate(${toPx(activeRoute.pointA.x)}, ${toPx(activeRoute.pointA.y)})`}>
              {store.walkPointA !== null && (
                <circle
                  r="12"
                  fill="#10B981"
                  fillOpacity="0.16"
                  stroke="#059669"
                  strokeWidth="1"
                  strokeOpacity="0.45"
                />
              )}
              <circle r="8.5" fill="#059669" stroke="#FFFFFF" strokeWidth="2" />
              <text
                y="3.3"
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize="9.5"
                fontWeight="800"
                className="font-mono-telemetry"
              >
                A
              </text>
            </g>

            {/* Coral B (Destination) Pin */}
            <g transform={`translate(${toPx(activeRoute.pointB.x)}, ${toPx(activeRoute.pointB.y)})`}>
              {store.walkPointB !== null && (
                <circle
                  r="12"
                  fill="#F43F5E"
                  fillOpacity="0.16"
                  stroke="#E11D48"
                  strokeWidth="1"
                  strokeOpacity="0.45"
                />
              )}
              <circle r="8.5" fill="#F43F5E" stroke="#FFFFFF" strokeWidth="2" />
              <text
                y="3.3"
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize="9.5"
                fontWeight="800"
                className="font-mono-telemetry"
              >
                B
              </text>
            </g>
          </g>
        )}

        {/* Live Synchronized 2D Astronaut Crew-Eye Position & 64° FOV Radar Cone */}
        {crewEyePose && crewEyePose.active && crewEyePose.deck === activeDeck && !compact && (
          <g
            pointerEvents="none"
            transform={`translate(${toPx(crewEyePose.x)}, ${toPx(crewEyePose.y)}) rotate(${crewEyePose.angleDeg})`}
          >
            <polygon
              points="0,0 56,-32 56,32"
              fill="#0284C7"
              fillOpacity="0.18"
              stroke="#0284C7"
              strokeWidth="1"
              strokeOpacity="0.5"
            />
            <circle r="6" fill="#0284C7" stroke="#FFFFFF" strokeWidth="2" />
            <circle cx="3" cy="0" r="1.8" fill="#FFFFFF" />
          </g>
        )}
        {/* Interactive Custom Outline & Exclusion Hole Editor Overlay */}
        {store.outlineEditor.active && !readonly && !compact && (
          <g>
            {/* Preview Offset Outer & Usable Footprints */}
            {editorOuter.length >= 3 && (
              <path
                d={buildSvgPath(editorOuter, editorHoles, toPx)}
                fillRule="evenodd"
                fill={editorValidation?.valid ? '#0EA5E9' : '#F43F5E'}
                fillOpacity="0.08"
                stroke={editorValidation?.valid ? '#0284C7' : '#E11D48'}
                strokeWidth="2.2"
                strokeDasharray="6 3"
              />
            )}
            {editorValidation && editorValidation.usableOuter.length >= 3 && (
              <path
                d={buildSvgPath(editorValidation.usableOuter, editorValidation.usableHoles, toPx)}
                fillRule="evenodd"
                fill="none"
                stroke="#0F766E"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
            )}

            {/* Editable Rings (Outer + Holes) in edit modes */}
            {(store.outlineEditor.mode === 'edit_vertices' ||
              store.outlineEditor.mode === 'edit_holes') && (
              <g>
                {[
                  { kind: 'outer' as const, holeIdx: -1, ring: editorOuter },
                  ...editorHoles.map((ring, hi) => ({
                    kind: 'hole' as const,
                    holeIdx: hi,
                    ring,
                  })),
                ].map(({ kind, holeIdx, ring }) =>
                  ring.map((pt, vi) => {
                    const nextPt = ring[(vi + 1) % ring.length];
                    const midX = (pt.x + nextPt.x) / 2;
                    const midY = (pt.y + nextPt.y) / 2;
                    const segLen = Math.hypot(nextPt.x - pt.x, nextPt.y - pt.y);
                    const strokeAccent = kind === 'outer' ? '#0284C7' : '#D97706';
                    return (
                      <g key={`${kind}-${holeIdx}-${vi}`}>
                        {/* Edge Segment Length Label */}
                        {segLen >= 0.35 && (
                          <g
                            pointerEvents="none"
                            transform={`translate(${toPx(midX)}, ${toPx(midY) - 10})`}
                          >
                            <rect
                              x="-16"
                              y="-7"
                              width="32"
                              height="12"
                              rx="3"
                              fill="#FFFFFF"
                              fillOpacity="0.9"
                              stroke="#CBD5E1"
                              strokeWidth="0.6"
                            />
                            <text
                              y="2"
                              textAnchor="middle"
                              fill="#0F172A"
                              fontSize="8"
                              fontWeight="700"
                              className="font-mono-telemetry"
                            >
                              {segLen.toFixed(2)}m
                            </text>
                          </g>
                        )}

                        {/* Midpoint "+" Insert Vertex Handle */}
                        <circle
                          cx={toPx(midX)}
                          cy={toPx(midY)}
                          r="5"
                          fill="#FFFFFF"
                          stroke={strokeAccent}
                          strokeWidth="1.2"
                          className="cursor-pointer opacity-80 hover:opacity-100"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            store.insertOutlineVertex(kind, holeIdx, vi, { x: midX, y: midY });
                          }}
                        />

                        {/* Draggable Vertex Handle (Right-Click deletes vertex if > 3) */}
                        <circle
                          cx={toPx(pt.x)}
                          cy={toPx(pt.y)}
                          r="7"
                          fill={strokeAccent}
                          stroke="#FFFFFF"
                          strokeWidth="2"
                          className="cursor-grab active:cursor-grabbing"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            if (e.button === 2) {
                              store.deleteOutlineVertex(kind, holeIdx, vi);
                              return;
                            }
                            const next: InteractionState = {
                              mode: 'outline_vertex',
                              pointerId: e.pointerId,
                              kind,
                              holeIdx,
                              vertexIdx: vi,
                            };
                            interactionRef.current = next;
                            setInteraction(next);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            store.deleteOutlineVertex(kind, holeIdx, vi);
                          }}
                        />
                      </g>
                    );
                  })
                )}
              </g>
            )}

            {/* Freehand Click-to-Place Draft Polygon Points (Draw Outer / Draw Hole) */}
            {(store.outlineEditor.mode === 'draw_outer' ||
              store.outlineEditor.mode === 'draw_hole') &&
              store.outlineEditor.draftPoints.length > 0 && (
                <g>
                  <polyline
                    points={store.outlineEditor.draftPoints
                      .map((p) => `${toPx(p.x)},${toPx(p.y)}`)
                      .join(' ')}
                    fill="none"
                    stroke={store.outlineEditor.mode === 'draw_hole' ? '#D97706' : '#0284C7'}
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                  />
                  {store.outlineEditor.draftPoints.length >= 3 && (
                    <line
                      x1={toPx(
                        store.outlineEditor.draftPoints[store.outlineEditor.draftPoints.length - 1].x
                      )}
                      y1={toPx(
                        store.outlineEditor.draftPoints[store.outlineEditor.draftPoints.length - 1].y
                      )}
                      x2={toPx(store.outlineEditor.draftPoints[0].x)}
                      y2={toPx(store.outlineEditor.draftPoints[0].y)}
                      stroke={store.outlineEditor.mode === 'draw_hole' ? '#D97706' : '#0284C7'}
                      strokeWidth="1.6"
                      strokeDasharray="4 4"
                    />
                  )}
                  {store.outlineEditor.draftPoints.map((pt, idx) => {
                    const prev =
                      idx > 0 ? store.outlineEditor.draftPoints[idx - 1] : null;
                    const len = prev ? Math.hypot(pt.x - prev.x, pt.y - prev.y) : 0;
                    const isCloseTarget = idx === 0 && store.outlineEditor.draftPoints.length >= 3;
                    return (
                      <g key={`draft-${idx}`}>
                        {prev && len >= 0.25 && (
                          <text
                            x={toPx((prev.x + pt.x) / 2)}
                            y={toPx((prev.y + pt.y) / 2) - 6}
                            textAnchor="middle"
                            fill="#0F172A"
                            fontSize="8.5"
                            fontWeight="700"
                            className="font-mono-telemetry"
                            pointerEvents="none"
                          >
                            {len.toFixed(2)}m
                          </text>
                        )}
                        <circle
                          cx={toPx(pt.x)}
                          cy={toPx(pt.y)}
                          r={isCloseTarget ? 9 : 6}
                          fill={isCloseTarget ? '#10B981' : '#0284C7'}
                          stroke="#FFFFFF"
                          strokeWidth="2"
                          className={isCloseTarget ? 'cursor-pointer' : 'pointer-events-none'}
                          onPointerDown={(e) => {
                            if (!isCloseTarget) return;
                            e.stopPropagation();
                            store.finishOutlineDraftPolygon();
                          }}
                        />
                      </g>
                    );
                  })}
                </g>
              )}
          </g>
        )}
      </svg>

      {/* Non-Destructive Pending Hull Preview Action Pill */}
      {!compact && !readonly && store.pendingHullPreview && (
        <div
          role="dialog"
          aria-label="Preview Hull Boundary Changes"
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 frosted-pill rounded-2xl px-3.5 py-2 flex flex-wrap items-center gap-2.5 text-xs shadow-lg max-w-[94vw] border-sky-400 bg-white/95"
        >
          <div className="min-w-0">
            <div className="font-semibold text-slate-900">
              Boundary Change Preview ({store.pendingHullPreview.invalidZoneIds.length} zone
              {store.pendingHullPreview.invalidZoneIds.length === 1 ? '' : 's'} affected
              {store.pendingHullPreview.lockedInvalidZoneIds.length > 0
                ? `, ${store.pendingHullPreview.lockedInvalidZoneIds.length} locked`
                : ''}
              )
            </div>
            <div className="text-[10.5px] font-mono-telemetry text-[var(--text-secondary)]">
              Usable Area: {store.pendingHullPreview.beforeAreaM2.toFixed(1)} →{' '}
              {store.pendingHullPreview.afterAreaM2.toFixed(1)} m² • Locked rooms stay fixed
            </div>
          </div>

          <div className="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              onClick={store.cancelHullPreview}
              className="px-2.5 py-1 rounded-full bg-white hover:bg-slate-100 border border-[var(--border-subtle)] text-[11px] font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => store.confirmHullChange('relocate_unlocked')}
              className="px-2.5 py-1 rounded-full bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold cursor-pointer"
            >
              Relocate Unlocked
            </button>
            <button
              type="button"
              onClick={() => store.confirmHullChange('keep_flagged')}
              className="px-2.5 py-1 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold cursor-pointer"
            >
              Keep &amp; Flag
            </button>
          </div>
        </div>
      )}

      {/* Interactive Custom Outline Editor Toolbar */}
      {!compact && !readonly && store.outlineEditor.active && (
        <div
          role="region"
          aria-label="Custom Outline Editor Controls"
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 frosted-pill rounded-2xl px-3 py-2 flex flex-wrap items-center gap-1.5 text-xs shadow-lg max-w-[95vw] bg-white/95 border-sky-400"
        >
          <span className="font-semibold text-sky-900 inline-flex items-center gap-1 pr-1">
            <PenTool className="w-3.5 h-3.5" />
            Outline Editor
          </span>

          <button
            type="button"
            onClick={() => store.setOutlineEditorMode('draw_outer')}
            className={`px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer ${
              store.outlineEditor.mode === 'draw_outer'
                ? 'bg-sky-600 text-white font-semibold'
                : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
            }`}
          >
            Draw Outer
          </button>
          <button
            type="button"
            onClick={() => store.setOutlineEditorMode('edit_vertices')}
            className={`px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer ${
              store.outlineEditor.mode === 'edit_vertices' ||
              store.outlineEditor.mode === 'edit_holes'
                ? 'bg-sky-600 text-white font-semibold'
                : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
            }`}
          >
            Edit Vertices
          </button>
          <button
            type="button"
            onClick={() => store.setOutlineEditorMode('draw_hole')}
            className={`px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer ${
              store.outlineEditor.mode === 'draw_hole'
                ? 'bg-amber-600 text-white font-semibold'
                : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
            }`}
          >
            + Add Hole
          </button>

          <button
            type="button"
            onClick={() =>
              store.setOutlineGridSnap(store.outlineEditor.gridSnapM > 0 ? 0 : 0.25)
            }
            className={`px-2 py-0.5 rounded-full text-[10.5px] font-mono-telemetry border cursor-pointer ${
              store.outlineEditor.gridSnapM > 0
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : 'bg-white border-[var(--border-subtle)] text-[var(--text-muted)]'
            }`}
          >
            Snap {store.outlineEditor.gridSnapM > 0 ? `${store.outlineEditor.gridSnapM}m` : 'Off'}
          </button>

          <button
            type="button"
            onClick={() =>
              store.outlineEditor.draftPoints.length > 0
                ? store.undoOutlineDraftPoint()
                : store.undoOutlineEdit()
            }
            disabled={
              store.outlineEditor.draftPoints.length === 0 &&
              store.outlineEditor.past.length === 0
            }
            aria-label="Undo Outline Edit"
            className="p-1 rounded-full bg-white border border-[var(--border-subtle)] disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={store.redoOutlineEdit}
            disabled={store.outlineEditor.future.length === 0}
            aria-label="Redo Outline Edit"
            className="p-1 rounded-full bg-white border border-[var(--border-subtle)] disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="w-3 h-3" />
          </button>

          {editorValidation && (
            <span
              className={`px-2 py-0.5 rounded-full text-[10.5px] font-mono-telemetry ${
                editorValidation.valid
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-rose-50 text-rose-800 font-semibold'
              }`}
              title={editorValidation.errors.join('; ')}
            >
              {editorValidation.valid
                ? `Area ${editorValidation.grossFootprintAreaM2.toFixed(1)}m² (Usable ${editorValidation.usableFootprintAreaM2.toFixed(1)}m²)`
                : editorValidation.errors[0] || 'Invalid outline'}
            </span>
          )}

          {(store.outlineEditor.mode === 'draw_outer' ||
            store.outlineEditor.mode === 'draw_hole') && (
            <button
              type="button"
              disabled={store.outlineEditor.draftPoints.length < 3}
              onClick={store.finishOutlineDraftPolygon}
              className="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Check className="w-3 h-3" /> Close Polygon ({store.outlineEditor.draftPoints.length})
            </button>
          )}

          <button
            type="button"
            disabled={!editorValidation?.valid}
            onClick={store.applyOutlineEditor}
            className="px-2.5 py-1 rounded-full bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" /> Apply Outline
          </button>
          <button
            type="button"
            onClick={store.closeOutlineEditor}
            className="p-1 rounded-full bg-white hover:bg-rose-50 text-rose-700 border border-[var(--border-subtle)] cursor-pointer"
            aria-label="Cancel Outline Editor"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Subtle Top-Left A/B Pin Interaction Hint */}
      {!selectedZone &&
        hull.decks <= 1 &&
        !readonly &&
        !compact &&
        !store.outlineEditor.active &&
        !store.pendingHullPreview && (
        <div className="hidden xl:inline-flex absolute top-3 left-3 z-10 frosted-pill rounded-full px-2.5 py-1 items-center gap-1.5 text-[10.5px] text-[var(--text-secondary)] pointer-events-none">
          <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-emerald-600 text-white text-[8.5px] font-bold font-mono-telemetry">
            A
          </span>
          <span>Right-click start</span>
          <span className="text-[var(--border-strong)]">•</span>
          <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-rose-500 text-white text-[8.5px] font-bold font-mono-telemetry">
            B
          </span>
          <span>Click floor dest</span>
        </div>
      )}

      {/* Multi-Deck 2D Canvas Header Switcher ("Deck 1 (Lower) | Deck 2 (Mid) | Deck 3 (Upper)") */}
      {hull.decks > 1 &&
        !readonly &&
        !compact &&
        !store.outlineEditor.active &&
        !store.pendingHullPreview && (
        <div
          role="tablist"
          aria-label="2D Habitat Deck Switcher"
          className="absolute top-12 lg:top-3 left-1/2 -translate-x-1/2 z-20 frosted-pill rounded-full p-1 flex items-center gap-1 text-xs whitespace-nowrap max-w-[95vw]"
        >
          {Array.from({ length: hull.decks }).map((_, d) => {
            const countOnDeck = zones.filter((z) => z.deck === d).length;
            const isAct = activeDeck === d;
            return (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={isAct}
                onClick={() => store.setActiveDeck(d)}
                className={`px-3 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  isAct
                    ? 'bg-sky-600 text-white font-semibold shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <span>{formatDeckLabel(d, hull.decks)}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono-telemetry ${
                    isAct ? 'bg-white/22 text-white' : 'bg-slate-200/85 text-slate-700'
                  }`}
                >
                  {countOnDeck}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Top-Center Contextual Selected Module Frosted Pill (+ Deck 1/2/3 Mover) */}
      {selectedZone && selectedCat && !readonly && !compact && (
        <div
          className={`absolute ${
            store.activeDrill !== 'none'
              ? hull.decks > 1
                ? 'top-28 lg:top-20'
                : 'top-24 lg:top-17'
              : hull.decks > 1
                ? 'top-24 lg:top-13'
                : 'top-12 lg:top-3'
          } left-1/2 -translate-x-1/2 z-20 frosted-pill rounded-full px-3 py-1 flex items-center gap-2 text-xs whitespace-nowrap max-w-[95vw] overflow-x-auto`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: selectedCat.color }}
            />
            <span className="font-semibold text-[var(--text-primary)] truncate max-w-[130px]">
              {selectedZone.label}
            </span>
            <span className="hidden sm:inline text-[11px] font-mono-telemetry text-[var(--text-muted)]">
              ({selectedZone.x.toFixed(2)}, {selectedZone.y.toFixed(2)}) •{' '}
              {selectedZone.width.toFixed(2)}×{selectedZone.height.toFixed(2)}m •{' '}
              {selectedZone.rotation}°
            </span>
          </div>

          <div className="h-3.5 w-px bg-[var(--border-subtle)] shrink-0" />

          {hull.decks > 1 && (
            <>
              <div
                role="group"
                aria-label="Move Selected Room to Deck"
                className="inline-flex items-center gap-0.5 bg-slate-900/6 rounded-full px-1.5 py-0.5 shrink-0"
              >
                <span className="text-[10.5px] font-medium text-[var(--text-muted)] px-1">
                  Deck:
                </span>
                {Array.from({ length: hull.decks }).map((_, d) => (
                  <button
                    key={d}
                    type="button"
                    disabled={Boolean(selectedZone.locked)}
                    onClick={() => store.moveZoneToDeck(selectedZone.id, d)}
                    title={`Move ${selectedZone.label} to ${formatDeckLabel(d, hull.decks)}`}
                    className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-mono-telemetry font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
                      selectedZone.deck === d
                        ? 'bg-sky-600 text-white'
                        : 'text-[var(--text-secondary)] hover:bg-white hover:text-sky-700'
                    }`}
                  >
                    {d + 1}
                  </button>
                ))}
              </div>
              <div className="h-3.5 w-px bg-[var(--border-subtle)] shrink-0" />
            </>
          )}

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => store.toggleZoneLock(selectedZone.id)}
              aria-pressed={Boolean(selectedZone.locked)}
              title={selectedZone.locked ? 'Unlock module' : 'Pin module position'}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                selectedZone.locked
                  ? 'bg-sky-100 text-sky-900'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              {selectedZone.locked ? (
                <>
                  <Lock className="w-3 h-3" />
                  <span>Pinned</span>
                </>
              ) : (
                <>
                  <Unlock className="w-3 h-3" />
                  <span>Pin</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={Boolean(selectedZone.locked)}
              onClick={() => store.rotateZone(selectedZone.id)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer transition-colors"
              title="Rotate 90° (R)"
            >
              <RotateCw className="w-3 h-3" />
              <span>90°</span>
            </button>

            <button
              type="button"
              onClick={() => store.duplicateZone(selectedZone.id)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
              title="Duplicate Module"
            >
              <Copy className="w-3 h-3" />
              <span className="hidden md:inline">Duplicate</span>
            </button>

            <button
              type="button"
              disabled={Boolean(selectedZone.locked)}
              onClick={() => store.deleteZone(selectedZone.id)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-35 cursor-pointer transition-colors"
              title="Delete Module (Del)"
            >
              <Trash2 className="w-3 h-3" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}

      {/* Active "What-If" Emergency Drill Telemetry Banner + Prominent "End Drill" Pill */}
      {!compact && !readonly && store.activeDrill !== 'none' && (
        <div
          role="status"
          className="absolute top-12 lg:top-3 right-3 z-20 frosted-pill rounded-2xl px-3 py-2 flex items-center gap-2.5 text-xs border-rose-300 bg-rose-50/95 shadow-md max-w-[92vw]"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-rose-900">
              {store.activeDrill === 'hull_breach'
                ? 'DRILL: Micrometeorite Hull Breach (Click any bay to seal)'
                : store.activeDrill === 'eclss_failure'
                  ? `DRILL: ECLSS Fan Failure (${report.stagnantZoneIds.length} dead-air pockets)`
                  : `DRILL: Solar Particle Event • Shelter Sprint ${
                      report.egress.shelterReachable
                        ? `${report.egress.worstShelterTimeSec}s (${report.egress.worstShelterDistanceM.toFixed(1)}m)`
                        : 'UNREACHABLE'
                    }`}
            </div>
            <div className="text-[10.5px] font-mono-telemetry text-rose-800">
              {store.activeDrill === 'hull_breach'
                ? report.egress.overallReachable
                  ? `A* Rerouted • Max Airlock Egress ${report.egress.worstCaseDistanceM.toFixed(1)}m (${report.egress.worstCaseTimeSec}s)`
                  : 'WARNING: Sealed breach blocks corridor egress!'
                : store.activeDrill === 'eclss_failure'
                  ? 'IMV ventilation span degraded to 3.2m — amber zones indicate ppCO₂ rise'
                  : `3D Red Alert Active • Shielded Dose ${store.stormStress.shieldedDoseMsv} mSv / ${store.stormStress.acuteLimitMsv} mSv`}
            </div>
          </div>

          <button
            type="button"
            onClick={store.endDrill}
            className="px-2.5 py-1 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>End Drill</span>
          </button>
        </div>
      )}

      {!compact && !readonly && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-col items-start gap-2">
          {scheduleFrame && <CrewScheduleBar frame={scheduleFrame} />}

          {/* Floating "Reset A/B • Default Egress" Chip when Custom Walkthrough Points are Active */}
          {activeRoute.isCustom && !store.crewScheduleOpen && (
            <div className="pointer-events-auto frosted-pill rounded-full px-2.5 py-1 flex items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 font-mono-telemetry font-semibold text-emerald-800">
                <span>A→B</span>
                <span>{activeRoute.distanceM.toFixed(1)}m</span>
              </span>
              <span className="h-3 w-px bg-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={store.resetWalkPoints}
                className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:text-sky-700 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset A/B • Default Egress</span>
              </button>
            </div>
          )}

          {/* Unified Responsive Bottom Pill Row (Zoom + Schedule + Deck + Overlays wrap cleanly without overlapping PiP) */}
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            <div className="hidden sm:flex items-center gap-1.5">
              <div className="frosted-pill rounded-full px-1.5 py-1 flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.55, Number((z * 0.85).toFixed(2))))}
                  className="p-1 rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                  title="Zoom Out"
                  aria-label="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="px-1.5 py-0.5 rounded-full text-[10px] font-mono-telemetry font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                  title="Reset Zoom & Pan"
                  aria-label="Reset View"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.8, Number((z * 1.15).toFixed(2))))}
                  className="p-1 rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                  title="Zoom In"
                  aria-label="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="p-1 rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                  title="Fit Hull to Screen"
                  aria-label="Fit Hull"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
              </div>

            </div>

            <div className="frosted-pill rounded-full px-1.5 py-1 flex items-center gap-0.5 sm:gap-1">
              {hull.decks > 1 && (
                <>
                  <div role="group" aria-label="Deck Selector" className="flex items-center gap-0.5">
                    {Array.from({ length: hull.decks }).map((_, d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => store.setActiveDeck(d)}
                        className={`px-2 py-0.5 rounded-full text-[11px] font-mono-telemetry transition-colors cursor-pointer ${
                          activeDeck === d
                            ? 'bg-sky-600 text-white font-semibold'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        D{d + 1}
                      </button>
                    ))}
                  </div>
                  <div className="h-3.5 w-px bg-[var(--border-subtle)] mx-0.5" />
                </>
              )}

              <button
                type="button"
                aria-pressed={store.showEgressOverlay}
                onClick={store.toggleEgressOverlay}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                  store.showEgressOverlay
                    ? 'bg-emerald-600/12 text-emerald-800 font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <Route className="w-3 h-3" />
                <span>Egress</span>
              </button>

              <button
                type="button"
                aria-pressed={store.showAirflowOverlay}
                onClick={store.toggleAirflowOverlay}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                  store.showAirflowOverlay
                    ? 'bg-sky-600/12 text-sky-800 font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <Wind className="w-3 h-3" />
                <span>Airflow</span>
              </button>

              <button
                type="button"
                aria-pressed={store.showHazardOverlay}
                onClick={store.toggleHazardOverlay}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                  store.showHazardOverlay
                    ? 'bg-rose-600/12 text-rose-800 font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <AlertTriangle className="w-3 h-3" />
                <span>Hazards</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
