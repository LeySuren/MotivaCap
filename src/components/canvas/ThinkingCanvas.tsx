import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CircleOff,
  Crosshair,
  GitBranch,
  Lock,
  Pause,
  Play,
  Plus,
  Shuffle,
  SkipBack,
  SkipForward,
  SquareDashed,
  X,
} from 'lucide-react';
import type { CanvasZone, CanvasZoneTone, ZoneColorId } from '@/types';
import { useRollStore } from '@/store/useRollStore';
import {
  getActiveRollGroup,
  getCardIndex,
  getGraphIndex,
  type ResolvedLinkEdge,
} from '@/core/treeRules';
import {
  CANVAS_CARD_ESTIMATED_HEIGHT,
  CANVAS_CARD_WIDTH,
  computeBezierLinkGeometry,
  computeDraftBezierPath,
  getCardAnchorPoint,
  getCardIdsInsideZone,
  resolveAllCanvasPositions,
  resolveDraggedCardTargetZone,
  snapToGrid,
  type AnchorPoint,
  type AnchorSide,
} from '@/core/canvasLayout';
import { preloadCardEditor } from '@/core/preloaders';
import {
  getCardAccentColorCss,
  getCardZoneMap,
  getUsedZoneColorMap,
  isUnsortedZone,
  MAX_CANVAS_ZONES,
  normalizeZoneTone,
  ZONE_COLOR_PALETTE,
} from '@/core/zoneColors';
import {
  buildCanvasTourQueue,
  computeCardFocusCamera,
  computeTourFlightPlan,
  interpolateTourCamera,
  type CanvasTourMode,
} from '@/core/canvasTour';
import { CanvasZoneNode, type ZoneResizeEdge } from './CanvasZoneNode';
import { CanvasCardNode } from './CanvasCardNode';
import { CanvasLinksLayer } from './CanvasLinksLayer';

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 2.5;
const MIN_ZOOM_PERCENT = Math.round(MIN_ZOOM * 100);
const MAX_ZOOM_PERCENT = Math.round(MAX_ZOOM * 100);
const MIN_ZONE_WIDTH = 264;
const MIN_ZONE_HEIGHT = 180;
const CULL_THRESHOLD = 80;
const CULL_OVERSCAN_PX = 420;
const TOUR_INTERVAL_OPTIONS = [5, 8, 10, 15, 20, 30] as const;

interface Camera {
  x: number;
  y: number;
  zoom: number;
}

const ThinkingCanvasInner: React.FC = () => {
  const cards = useRollStore((s) => s.cards);
  const links = useRollStore((s) => s.links);
  const savedPositions = useRollStore((s) => s.canvasPositions);
  const rawZones = useRollStore((s) => s.canvasZones);
  const rollGroups = useRollStore((s) => s.settings.rollGroups);
  const autoRollSeconds = useRollStore((s) => s.settings.autoRollSeconds);
  const canvasFilter = useRollStore((s) => s.canvasFilter);
  const canvasLocked = useRollStore((s) => s.canvasLocked);
  const canvasFocusCardId = useRollStore((s) => s.canvasFocusCardId);
  const canvasFocusZoneId = useRollStore((s) => s.canvasFocusZoneId);
  const tourPausedByOverlay = useRollStore((s) =>
    Boolean(
      s.readerCardId ||
        s.lightboxUrl ||
        s.editor.open ||
        s.linkModal.open ||
        s.queueModalOpen ||
        s.markdownImport.open ||
        s.trashOpen ||
        s.backupOpen ||
        s.mobileOutlineOpen
    )
  );

  const openCreateEditor = useRollStore((s) => s.openCreateEditor);
  const openReader = useRollStore((s) => s.openReader);
  const openEditEditor = useRollStore((s) => s.openEditEditor);
  const connectCards = useRollStore((s) => s.connectCards);
  const disconnectCards = useRollStore((s) => s.disconnectCards);
  const setCanvasPositions = useRollStore((s) => s.setCanvasPositions);
  const commitCanvasCardMove = useRollStore((s) => s.commitCanvasCardMove);
  const assignCardsToZoneColor = useRollStore((s) => s.assignCardsToZoneColor);
  const createCanvasZone = useRollStore((s) => s.createCanvasZone);
  const updateCanvasZone = useRollStore((s) => s.updateCanvasZone);
  const deleteCanvasZone = useRollStore((s) => s.deleteCanvasZone);
  const clearCanvasFocus = useRollStore((s) => s.clearCanvasFocus);
  const clearCanvasZoneFocus = useRollStore((s) => s.clearCanvasZoneFocus);
  const toggleCanvasLocked = useRollStore((s) => s.toggleCanvasLocked);
  const setCanvasTourPlaying = useRollStore((s) => s.setCanvasTourPlaying);
  const updateSettings = useRollStore((s) => s.updateSettings);
  const notify = useRollStore((s) => s.notify);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const dotBgRef = useRef<HTMLDivElement | null>(null);
  const cardElMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const zoneElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const pathRefs = useRef<
    Map<string, { visible: SVGPathElement | null; hit: SVGPathElement | null }>
  >(new Map());
  const draftPathRef = useRef<SVGPathElement | null>(null);
  const marqueeBoxRef = useRef<HTMLDivElement | null>(null);

  const cameraRef = useRef<Camera>({ x: 40, y: 56, zoom: 0.9 });
  const [zoomPercent, setZoomPercent] = useState(90);
  const [editingZoom, setEditingZoom] = useState(false);
  const [zoomDraft, setZoomDraft] = useState('90');
  const zoomInputRef = useRef<HTMLInputElement | null>(null);
  const [cullTick, setCullTick] = useState(0);
  const [selectedCardIds, setSelectedCardIds] = useState<string[]>([]);
  const selectedCardIdsRef = useRef<string[]>([]);
  selectedCardIdsRef.current = selectedCardIds;
  const selectedCardIdSet = useMemo(() => new Set(selectedCardIds), [selectedCardIds]);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [autoEditZoneId, setAutoEditZoneId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [linkTargetCardId, setLinkTargetCardId] = useState<string | null>(null);
  const [colorPickerCardId, setColorPickerCardId] = useState<string | null>(null);
  const [dragHoverZoneId, setDragHoverZoneId] = useState<string | null>(null);
  const dragHoverZoneIdRef = useRef<string | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const spacePressedRef = useRef(false);
  const suppressContextMenuRef = useRef(false);

  // Canvas Cinematic Auto-Tour state (Prezi-like camera flight + spotlight carousel)
  const [tourActive, setTourActive] = useState(false);
  const [tourPaused, setTourPaused] = useState(false);
  const [tourMode, setTourMode] = useState<CanvasTourMode>('cluster');
  const [tourQueue, setTourQueue] = useState<string[]>([]);
  const [tourIndex, setTourIndex] = useState(0);
  const [tourStepToken, setTourStepToken] = useState(0);
  const tourHistoryRef = useRef<string[]>([]);
  const tourFlightRafRef = useRef<number | null>(null);
  const tourLastFlightDurationRef = useRef(0);
  const tourProgressBarRef = useRef<HTMLDivElement | null>(null);
  const tourActiveRef = useRef(false);
  tourActiveRef.current = tourActive;
  const tourPausedRef = useRef(false);
  tourPausedRef.current = tourPaused;

  const cardIndex = useMemo(() => getCardIndex(cards), [cards]);
  const activeCards = cardIndex.activeCards;
  const activeCardIds = useMemo(() => activeCards.map((c) => c.id), [activeCards]);
  const graphIndex = useMemo(() => getGraphIndex(cards, links), [cards, links]);
  const edgesByCardId = useMemo(() => {
    const map = new Map<string, ResolvedLinkEdge[]>();
    for (let i = 0; i < graphIndex.edges.length; i += 1) {
      const edge = graphIndex.edges[i];
      let listA = map.get(edge.sourceId);
      if (!listA) {
        listA = [];
        map.set(edge.sourceId, listA);
      }
      listA.push(edge);
      let listB = map.get(edge.targetId);
      if (!listB) {
        listB = [];
        map.set(edge.targetId, listB);
      }
      listB.push(edge);
    }
    return map;
  }, [graphIndex.edges]);

  const activeZones = useMemo(
    () => rawZones.filter((z) => z.deletedAt === null),
    [rawZones]
  );
  const coloredZoneCount = useMemo(
    () => activeZones.filter((z) => !isUnsortedZone(z)).length,
    [activeZones]
  );
  const usedZoneByColor = useMemo(() => getUsedZoneColorMap(activeZones), [activeZones]);

  // Resolve canonical positions for every active card (auto-places any card without saved coords)
  const { positionByCardId, newlyPlaced } = useMemo(
    () => resolveAllCanvasPositions(activeCards, links, savedPositions),
    [activeCards, links, savedPositions]
  );
  const resolvedPositionList = useMemo(
    () => Array.from(positionByCardId.values()),
    [positionByCardId]
  );

  // Persist initial coordinates once for cards created outside the canvas so positions stay stable across sessions
  useEffect(() => {
    if (newlyPlaced.length > 0) {
      void setCanvasPositions(newlyPlaced.map((p) => ({ cardId: p.cardId, x: p.x, y: p.y })));
    }
  }, [newlyPlaced, setCanvasPositions]);

  // Measured heights cache (batched in a single rAF read phase -> 0 forced layout thrashing on mount)
  const heightByCardIdRef = useRef<Map<string, number>>(new Map());
  const pendingMeasureIdsRef = useRef<Set<string>>(new Set());
  const measureRafRef = useRef<number | null>(null);
  const [heightRevision, setHeightRevision] = useState(0);

  const registerCardEl = useCallback((cardId: string, el: HTMLElement | null) => {
    if (el) {
      cardElMapRef.current.set(cardId, el);
      pendingMeasureIdsRef.current.add(cardId);
      if (measureRafRef.current === null) {
        measureRafRef.current = requestAnimationFrame(() => {
          measureRafRef.current = null;
          let changed = false;
          for (const id of pendingMeasureIdsRef.current) {
            const node = cardElMapRef.current.get(id);
            if (!node) continue;
            const h = node.offsetHeight;
            if (h > 0) {
              const prev = heightByCardIdRef.current.get(id);
              if (
                prev === undefined
                  ? Math.abs(h - CANVAS_CARD_ESTIMATED_HEIGHT) >= 2
                  : Math.abs(prev - h) >= 2
              ) {
                changed = true;
              }
              heightByCardIdRef.current.set(id, h);
            }
          }
          pendingMeasureIdsRef.current.clear();
          if (changed) {
            setHeightRevision((v) => v + 1);
          }
        });
      }
    } else {
      cardElMapRef.current.delete(cardId);
      pendingMeasureIdsRef.current.delete(cardId);
    }
  }, []);

  const registerZoneEl = useCallback((zoneId: string, el: HTMLDivElement | null) => {
    if (el) zoneElMapRef.current.set(zoneId, el);
    else zoneElMapRef.current.delete(zoneId);
  }, []);

  // Spatial card -> owning thinking zone map (for instant card title accent bar color inheritance)
  const resolvedCardZoneMap = useMemo(() => {
    void heightRevision;
    return getCardZoneMap(
      resolvedPositionList,
      activeZones,
      heightByCardIdRef.current
    );
  }, [resolvedPositionList, activeZones, heightRevision]);

  // Spotlight filter matched card IDs (null = no filter active, show everything brightly)
  const matchedCardIdSet = useMemo<Set<string> | null>(() => {
    if (canvasFilter.type === 'none') return null;
    if (canvasFilter.type === 'zone') {
      const targetZone = activeZones.find((z) => z.id === canvasFilter.zoneId);
      if (!targetZone) return null;
      return new Set(
        getCardIdsInsideZone(
          activeCardIds,
          positionByCardId,
          targetZone,
          heightByCardIdRef.current
        )
      );
    }
    if (canvasFilter.type === 'group') {
      const grp = getActiveRollGroup(rollGroups, canvasFilter.groupId);
      if (!grp) return null;
      return new Set(grp.topicIds);
    }
    const set = new Set<string>();
    for (let i = 0; i < activeCards.length; i += 1) {
      const c = activeCards[i];
      if (c.tags.includes(canvasFilter.tagName)) set.add(c.id);
    }
    return set;
  }, [canvasFilter, activeZones, rollGroups, activeCards, activeCardIds, positionByCardId, heightRevision]);

  // Precompute card counts & spotlight state per visual zone in a single O(N) pass
  const zoneStats = useMemo(() => {
    const counts = new Map<string, number>();
    const matchedZoneIds = new Set<string>();
    for (const [cardId, zone] of resolvedCardZoneMap.entries()) {
      counts.set(zone.id, (counts.get(zone.id) ?? 0) + 1);
      if (matchedCardIdSet && matchedCardIdSet.has(cardId)) {
        matchedZoneIds.add(zone.id);
      }
    }
    const map = new Map<string, { count: number; hasMatched: boolean }>();
    for (let i = 0; i < activeZones.length; i += 1) {
      const zone = activeZones[i];
      const hasMatched =
        canvasFilter.type === 'zone'
          ? zone.id === canvasFilter.zoneId
          : matchedCardIdSet === null || matchedZoneIds.has(zone.id);
      map.set(zone.id, { count: counts.get(zone.id) ?? 0, hasMatched });
    }
    return map;
  }, [resolvedCardZoneMap, activeZones, matchedCardIdSet, canvasFilter]);

  const tourEligibleIds = useMemo(
    () =>
      matchedCardIdSet
        ? activeCardIds.filter((id) => matchedCardIdSet.has(id))
        : activeCardIds,
    [activeCardIds, matchedCardIdSet]
  );

  const tourFocusCardId = tourActive ? (tourQueue[tourIndex] ?? null) : null;
  const tourFocusZone = tourFocusCardId ? (resolvedCardZoneMap.get(tourFocusCardId) ?? null) : null;
  const tourFocusColor = getCardAccentColorCss(tourFocusZone);
  const tourNeighborIdSet = useMemo<ReadonlySet<string>>(() => {
    if (!tourFocusCardId) return new Set<string>();
    const nbs = graphIndex.neighborsByCardId.get(tourFocusCardId) ?? [];
    return new Set(nbs.map((n) => n.card.id));
  }, [tourFocusCardId, graphIndex]);

  const crispSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Settle camera into pure 2D integer-snapped transform with will-change cleared so
  // Chromium & WebKit re-rasterize fonts/borders/SVGs crisply at the exact target zoom scale.
  const settleCameraCrisp = useCallback(() => {
    const world = worldRef.current;
    if (!world) return;
    const cam = cameraRef.current;
    const rx = Math.round(cam.x);
    const ry = Math.round(cam.y);
    cameraRef.current = { x: rx, y: ry, zoom: cam.zoom };
    world.style.transition = 'none';
    world.style.willChange = 'auto';
    world.style.transform = `translate(${rx}px, ${ry}px) scale(${cam.zoom.toFixed(4)})`;
  }, []);

  // Direct DOM camera applier (0 React re-renders during pan/zoom; re-rasterizes crisply on settle)
  const applyCameraDom = useCallback(
    (cam: Camera, animate = false) => {
      cameraRef.current = cam;
      const world = worldRef.current;
      if (world) {
        world.style.willChange = 'transform';
        world.style.transition = animate
          ? 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)'
          : 'none';
        world.style.transform = `translate3d(${cam.x.toFixed(1)}px, ${cam.y.toFixed(1)}px, 0) scale(${cam.zoom.toFixed(4)})`;
      }
      const dotBg = dotBgRef.current;
      if (dotBg) {
        const gridStep = Math.max(12, 24 * cam.zoom);
        dotBg.style.backgroundSize = `${gridStep.toFixed(1)}px ${gridStep.toFixed(1)}px`;
        dotBg.style.backgroundPosition = `${(cam.x % gridStep).toFixed(1)}px ${(cam.y % gridStep).toFixed(1)}px`;
      }
      if (crispSettleTimerRef.current) clearTimeout(crispSettleTimerRef.current);
      crispSettleTimerRef.current = setTimeout(() => {
        crispSettleTimerRef.current = null;
        settleCameraCrisp();
      }, animate ? 310 : 120);
    },
    [settleCameraCrisp]
  );

  const syncZoomBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleCameraStateSync = useCallback(() => {
    if (syncZoomBadgeTimerRef.current) clearTimeout(syncZoomBadgeTimerRef.current);
    syncZoomBadgeTimerRef.current = setTimeout(() => {
      syncZoomBadgeTimerRef.current = null;
      setZoomPercent(Math.round(cameraRef.current.zoom * 100));
      if (activeCards.length > CULL_THRESHOLD) {
        setCullTick((v) => v + 1);
      }
    }, 90);
  }, [activeCards.length]);

  useEffect(() => {
    return () => {
      if (syncZoomBadgeTimerRef.current) clearTimeout(syncZoomBadgeTimerRef.current);
      if (crispSettleTimerRef.current) clearTimeout(crispSettleTimerRef.current);
      if (measureRafRef.current !== null) cancelAnimationFrame(measureRafRef.current);
      if (tourFlightRafRef.current !== null) cancelAnimationFrame(tourFlightRafRef.current);
      setCanvasTourPlaying(false);
    };
  }, [setCanvasTourPlaying]);

  const cancelTourFlight = useCallback(() => {
    if (tourFlightRafRef.current !== null) {
      cancelAnimationFrame(tourFlightRafRef.current);
      tourFlightRafRef.current = null;
    }
  }, []);

  const pauseTourOnManualInteraction = useCallback(() => {
    if (!tourActiveRef.current) return;
    cancelTourFlight();
    if (!tourPausedRef.current) {
      setTourPaused(true);
    }
  }, [cancelTourFlight]);

  // Smooth adaptive Prezi-arc RAF flight to spotlight a target card
  const flyCameraToCard = useCallback(
    (cardId: string): number => {
      cancelTourFlight();
      if (crispSettleTimerRef.current) {
        clearTimeout(crispSettleTimerRef.current);
        crispSettleTimerRef.current = null;
      }

      const container = containerRef.current;
      const pos = positionByCardId.get(cardId);
      if (!container || !pos) return 0;

      const vw = container.clientWidth;
      const vh = container.clientHeight;
      if (vw <= 0 || vh <= 0) return 0;

      const cardH = heightByCardIdRef.current.get(cardId) ?? CANVAS_CARD_ESTIMATED_HEIGHT;
      const fromCam = { ...cameraRef.current };
      const toCam = computeCardFocusCamera(pos, cardH, vw, vh);
      const plan = computeTourFlightPlan(fromCam, toCam, vw, vh);

      const world = worldRef.current;
      const dotBg = dotBgRef.current;
      if (world) {
        world.style.willChange = 'transform';
        world.style.transition = 'none';
      }

      const startAt = performance.now();
      const duration = Math.max(240, plan.durationMs);

      const step = (now: number) => {
        const rawProgress = Math.min(1, (now - startAt) / duration);
        const cur = interpolateTourCamera(fromCam, toCam, rawProgress, vw, vh);
        cameraRef.current = cur;

        if (world) {
          world.style.transform = `translate3d(${cur.x.toFixed(1)}px, ${cur.y.toFixed(1)}px, 0) scale(${cur.zoom.toFixed(4)})`;
        }
        if (dotBg) {
          const gridStep = Math.max(12, 24 * cur.zoom);
          dotBg.style.backgroundSize = `${gridStep.toFixed(1)}px ${gridStep.toFixed(1)}px`;
          dotBg.style.backgroundPosition = `${(cur.x % gridStep).toFixed(1)}px ${(cur.y % gridStep).toFixed(1)}px`;
        }

        if (rawProgress < 1) {
          tourFlightRafRef.current = requestAnimationFrame(step);
        } else {
          tourFlightRafRef.current = null;
          cameraRef.current = toCam;
          settleCameraCrisp();
          setZoomPercent(Math.round(toCam.zoom * 100));
          if (activeCards.length > CULL_THRESHOLD) {
            setCullTick((v) => v + 1);
          }
        }
      };

      tourFlightRafRef.current = requestAnimationFrame(step);
      return duration;
    },
    [cancelTourFlight, positionByCardId, settleCameraCrisp, activeCards.length]
  );

  const startTour = useCallback(
    (explicitMode?: CanvasTourMode) => {
      if (tourEligibleIds.length === 0) {
        notify('当前筛选范围内暂无可轮播的卡片', 'info');
        return;
      }
      const modeToUse = explicitMode ?? tourMode;
      const preferredStart =
        selectedCardIdsRef.current.length === 1 &&
        tourEligibleIds.includes(selectedCardIdsRef.current[0])
          ? selectedCardIdsRef.current[0]
          : null;
      const queue = buildCanvasTourQueue(tourEligibleIds, graphIndex, modeToUse, {
        startCardId: preferredStart,
      });
      tourHistoryRef.current = [];
      setSelectedCardIds([]);
      setSelectedZoneId(null);
      setSelectedEdgeId(null);
      setEditingZoom(false);
      setTourMode(modeToUse);
      setTourQueue(queue);
      setTourIndex(0);
      setTourPaused(false);
      setTourActive(true);
      setTourStepToken((v) => v + 1);
    },
    [tourEligibleIds, tourMode, graphIndex, notify]
  );

  const stopTour = useCallback(() => {
    cancelTourFlight();
    setTourActive(false);
    setTourPaused(false);
    setCanvasTourPlaying(false);
    tourHistoryRef.current = [];
  }, [cancelTourFlight, setCanvasTourPlaying]);

  const stepTour = useCallback(
    (direction: 1 | -1) => {
      if (!tourActive || tourEligibleIds.length === 0) return;

      const currentId = tourQueue[tourIndex] ?? null;
      if (direction === -1) {
        const prevId = tourHistoryRef.current.pop();
        if (prevId && tourEligibleIds.includes(prevId)) {
          const existingIdx = tourQueue.indexOf(prevId);
          if (existingIdx >= 0) {
            setTourIndex(existingIdx);
          } else {
            const rebuilt = buildCanvasTourQueue(tourEligibleIds, graphIndex, tourMode, {
              startCardId: prevId,
            });
            setTourQueue(rebuilt);
            setTourIndex(0);
          }
          setTourStepToken((v) => v + 1);
          return;
        }
        if (tourQueue.length > 1) {
          setTourIndex((tourIndex - 1 + tourQueue.length) % tourQueue.length);
          setTourStepToken((v) => v + 1);
        }
        return;
      }

      if (currentId) {
        tourHistoryRef.current.push(currentId);
        if (tourHistoryRef.current.length > 60) {
          tourHistoryRef.current.shift();
        }
      }

      const nextIdx = tourIndex + 1;
      if (nextIdx < tourQueue.length && tourEligibleIds.includes(tourQueue[nextIdx])) {
        setTourIndex(nextIdx);
        setTourStepToken((v) => v + 1);
      } else {
        // Round finished -> build a fresh reshuffled round avoiding repeating the exact last card
        const nextRound = buildCanvasTourQueue(tourEligibleIds, graphIndex, tourMode, {
          avoidFirstId: currentId,
        });
        setTourQueue(nextRound);
        setTourIndex(0);
        setTourStepToken((v) => v + 1);
      }
    },
    [tourActive, tourEligibleIds, tourQueue, tourIndex, graphIndex, tourMode]
  );

  const toggleTourMode = useCallback(() => {
    const nextMode: CanvasTourMode = tourMode === 'cluster' ? 'random' : 'cluster';
    setTourMode(nextMode);
    if (tourActive && tourEligibleIds.length > 0) {
      const currentId = tourQueue[tourIndex] ?? null;
      const nextQueue = buildCanvasTourQueue(tourEligibleIds, graphIndex, nextMode, {
        startCardId: currentId,
      });
      setTourQueue(nextQueue);
      setTourIndex(0);
    }
    notify(
      nextMode === 'cluster' ? '已切换：脉络漫游（部分有序）' : '已切换：全图随机轮播',
      'info'
    );
  }, [tourMode, tourActive, tourEligibleIds, tourQueue, tourIndex, graphIndex, notify]);

  const cycleTourInterval = useCallback(() => {
    const curIdx = TOUR_INTERVAL_OPTIONS.indexOf(
      autoRollSeconds as (typeof TOUR_INTERVAL_OPTIONS)[number]
    );
    const nextSec =
      TOUR_INTERVAL_OPTIONS[(curIdx + 1 + TOUR_INTERVAL_OPTIONS.length) % TOUR_INTERVAL_OPTIONS.length];
    void updateSettings({ autoRollSeconds: nextSec });
  }, [autoRollSeconds, updateSettings]);

  // Sync Android keep-screen-on state with active unpaused tour
  useEffect(() => {
    setCanvasTourPlaying(tourActive && !tourPaused && !tourPausedByOverlay);
  }, [tourActive, tourPaused, tourPausedByOverlay, setCanvasTourPlaying]);

  // Rebuild tour queue cleanly if the spotlight filter scope changes mid-tour
  const prevTourFilterKeyRef = useRef('');
  useEffect(() => {
    const key =
      canvasFilter.type === 'none'
        ? 'none'
        : canvasFilter.type === 'zone'
          ? `zone:${canvasFilter.zoneId}`
          : canvasFilter.type === 'group'
            ? `group:${canvasFilter.groupId}`
            : `tag:${canvasFilter.tagName}`;
    if (prevTourFilterKeyRef.current === key) return;
    prevTourFilterKeyRef.current = key;
    if (!tourActive) return;

    if (tourEligibleIds.length === 0) {
      stopTour();
      notify('当前筛选范围内没有可轮播的卡片，已退出轮播', 'info');
      return;
    }
    const rebuilt = buildCanvasTourQueue(tourEligibleIds, graphIndex, tourMode);
    tourHistoryRef.current = [];
    setTourQueue(rebuilt);
    setTourIndex(0);
    setTourStepToken((v) => v + 1);
  }, [canvasFilter, tourActive, tourEligibleIds, graphIndex, tourMode, stopTour, notify]);

  // Trigger camera flight whenever the focused tour card changes (or user hits resume)
  useEffect(() => {
    if (!tourActive || !tourFocusCardId) return;
    const duration = flyCameraToCard(tourFocusCardId);
    tourLastFlightDurationRef.current = duration;
  }, [tourActive, tourFocusCardId, tourStepToken, flyCameraToCard]);

  // Auto-advance countdown + GPU-accelerated bottom progress bar while playing
  useEffect(() => {
    const bar = tourProgressBarRef.current;
    if (!tourActive || tourPaused || tourPausedByOverlay || tourEligibleIds.length <= 1) {
      if (bar) {
        bar.style.transition = 'none';
        bar.style.transform = 'scaleX(0)';
      }
      return;
    }

    const flightDelay = Math.max(0, tourLastFlightDurationRef.current);
    const holdMs = Math.max(3, autoRollSeconds) * 1000;
    let raf1 = 0;
    let raf2 = 0;

    if (bar) {
      bar.style.transition = 'none';
      bar.style.transform = 'scaleX(0)';
    }

    const startBarTimer = window.setTimeout(() => {
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          const el = tourProgressBarRef.current;
          if (!el) return;
          el.style.transition = `transform ${holdMs}ms linear`;
          el.style.transform = 'scaleX(1)';
        });
      });
    }, flightDelay);

    const advanceTimer = window.setTimeout(() => {
      stepTour(1);
    }, flightDelay + holdMs);

    return () => {
      window.clearTimeout(startBarTimer);
      window.clearTimeout(advanceTimer);
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [
    tourActive,
    tourPaused,
    tourPausedByOverlay,
    tourEligibleIds.length,
    autoRollSeconds,
    tourStepToken,
    stepTour,
  ]);

  const fitBounds = useCallback(
    (
      cardIdsToFrame: readonly string[],
      includeZones: boolean,
      animate = true,
      explicitZones?: readonly CanvasZone[]
    ) => {
      const container = containerRef.current;
      if (!container) return;
      const vw = container.clientWidth;
      const vh = container.clientHeight;
      if (vw <= 0 || vh <= 0) return;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const id of cardIdsToFrame) {
        const pos = positionByCardId.get(id);
        if (!pos) continue;
        const h = heightByCardIdRef.current.get(id) ?? CANVAS_CARD_ESTIMATED_HEIGHT;
        minX = Math.min(minX, pos.x);
        minY = Math.min(minY, pos.y);
        maxX = Math.max(maxX, pos.x + CANVAS_CARD_WIDTH);
        maxY = Math.max(maxY, pos.y + h);
      }

      const zonesToMeasure = explicitZones ?? (includeZones ? activeZones : []);
      for (const z of zonesToMeasure) {
        minX = Math.min(minX, z.x);
        minY = Math.min(minY, z.y);
        maxX = Math.max(maxX, z.x + z.width);
        maxY = Math.max(maxY, z.y + z.height);
      }

      if (!Number.isFinite(minX)) {
        applyCameraDom({ x: vw / 2 - 200, y: vh / 2 - 140, zoom: 1 }, animate);
        setZoomPercent(100);
        return;
      }

      const padX = vw < 640 ? 28 : 72;
      const padTop = vw < 640 ? 64 : 84;
      const padBottom = vw < 640 ? 84 : 96;
      const contentW = Math.max(200, maxX - minX);
      const contentH = Math.max(160, maxY - minY);
      const scaleX = (vw - padX * 2) / contentW;
      const scaleY = (vh - padTop - padBottom) / contentH;
      const zoom = Math.max(MIN_ZOOM, Math.min(1.05, Math.min(scaleX, scaleY)));
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const x = vw / 2 - cx * zoom;
      const y = (vh + padTop - padBottom) / 2 - cy * zoom;

      applyCameraDom({ x, y, zoom }, animate);
      setZoomPercent(Math.round(zoom * 100));
      if (activeCards.length > CULL_THRESHOLD) setCullTick((v) => v + 1);
    },
    [positionByCardId, activeZones, applyCameraDom, activeCards.length]
  );

  // Initial Fit View once mounted
  const didInitialFitRef = useRef(false);
  useEffect(() => {
    if (didInitialFitRef.current || activeCards.length === 0) return;
    didInitialFitRef.current = true;
    const raf = requestAnimationFrame(() => {
      if (canvasFocusCardId) return;
      fitBounds(activeCardIds, true, false);
    });
    return () => cancelAnimationFrame(raf);
  }, [activeCards.length, activeCardIds, fitBounds, canvasFocusCardId]);

  // Spotlight filter change -> smoothly zoom/center onto matched zone or cluster (skipped while tour controls camera)
  const prevFilterRef = useRef(canvasFilter);
  useEffect(() => {
    if (prevFilterRef.current === canvasFilter) return;
    prevFilterRef.current = canvasFilter;
    if (tourActiveRef.current) return;
    if (canvasFilter.type === 'zone') {
      const targetZone = activeZones.find((z) => z.id === canvasFilter.zoneId);
      if (targetZone) {
        fitBounds(
          matchedCardIdSet ? Array.from(matchedCardIdSet) : [],
          false,
          true,
          [targetZone]
        );
      }
    } else if (matchedCardIdSet && matchedCardIdSet.size > 0) {
      fitBounds(Array.from(matchedCardIdSet), false, true);
    } else if (matchedCardIdSet === null) {
      fitBounds(activeCardIds, true, true);
    }
  }, [canvasFilter, activeZones, matchedCardIdSet, activeCardIds, fitBounds]);

  // One-shot "在画布中定位" focus handler
  useEffect(() => {
    if (!canvasFocusCardId) return;
    const pos = positionByCardId.get(canvasFocusCardId);
    const container = containerRef.current;
    if (pos && container) {
      const vw = container.clientWidth;
      const vh = container.clientHeight;
      const h = heightByCardIdRef.current.get(canvasFocusCardId) ?? CANVAS_CARD_ESTIMATED_HEIGHT;
      const zoom = vw < 640 ? 0.92 : 1.0;
      const x = vw / 2 - (pos.x + CANVAS_CARD_WIDTH / 2) * zoom;
      const y = vh / 2 - (pos.y + h / 2) * zoom;
      applyCameraDom({ x, y, zoom }, true);
      setZoomPercent(Math.round(zoom * 100));
      setSelectedCardIds([canvasFocusCardId]);
      setSelectedEdgeId(null);
      setSelectedZoneId(null);
    }
    clearCanvasFocus();
  }, [canvasFocusCardId, positionByCardId, applyCameraDom, clearCanvasFocus]);

  // One-shot "定位" zone focus handler (triggered from zone assignment toast)
  useEffect(() => {
    if (!canvasFocusZoneId) return;
    const targetZone = activeZones.find((z) => z.id === canvasFocusZoneId);
    if (targetZone) {
      const insideIds = getCardIdsInsideZone(
        activeCardIds,
        positionByCardId,
        targetZone,
        heightByCardIdRef.current
      );
      fitBounds(insideIds, false, true, [targetZone]);
      setSelectedZoneId(targetZone.id);
      setSelectedCardIds([]);
      setSelectedEdgeId(null);
      setColorPickerCardId(null);
    }
    clearCanvasZoneFocus();
  }, [canvasFocusZoneId, activeZones, activeCardIds, positionByCardId, fitBounds, clearCanvasZoneFocus]);

  // Close open card color picker whenever canvas enters locked or tour mode
  useEffect(() => {
    if (canvasLocked || tourActive) {
      setColorPickerCardId(null);
    }
  }, [canvasLocked, tourActive]);

  // Spacebar hold -> temporary pan mode on desktop (Scheme A: left-drag blank = marquee select)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable
      ) {
        return;
      }
      if (tourActiveRef.current) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          stopTour();
          return;
        }
        if (e.code === 'Space') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (tourPausedRef.current) {
            setTourPaused(false);
            setTourStepToken((v) => v + 1);
          } else {
            cancelTourFlight();
            setTourPaused(true);
          }
          return;
        }
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopImmediatePropagation();
          stepTour(1);
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopImmediatePropagation();
          stepTour(-1);
          return;
        }
        return;
      }

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        spacePressedRef.current = true;
        setSpacePressed(true);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !canvasLocked) {
        if (selectedEdgeId) {
          const edge = graphIndex.edgesById.get(selectedEdgeId);
          if (edge) {
            e.preventDefault();
            setSelectedEdgeId(null);
            void disconnectCards(edge.sourceId, edge.targetId);
          }
        } else if (selectedZoneId) {
          e.preventDefault();
          const zid = selectedZoneId;
          setSelectedZoneId(null);
          void deleteCanvasZone(zid);
        }
      } else if (e.key === 'Escape') {
        if (
          colorPickerCardId ||
          selectedEdgeId ||
          selectedCardIdsRef.current.length > 0 ||
          selectedZoneId
        ) {
          e.preventDefault();
          e.stopImmediatePropagation();
          setColorPickerCardId(null);
          setSelectedEdgeId(null);
          setSelectedCardIds([]);
          setSelectedZoneId(null);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spacePressedRef.current = false;
        setSpacePressed(false);
      }
    };
    const onBlur = () => {
      if (spacePressedRef.current) {
        spacePressedRef.current = false;
        setSpacePressed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    canvasLocked,
    colorPickerCardId,
    selectedEdgeId,
    selectedZoneId,
    graphIndex.edgesById,
    disconnectCards,
    deleteCanvasZone,
    stopTour,
    cancelTourFlight,
    stepTour,
  ]);

  const dragOverridesMapRef = useRef<Map<string, { x: number; y: number }>>(new Map());

  const collectAffectedEdges = useCallback(
    (cardIds: readonly string[]): ResolvedLinkEdge[] => {
      if (cardIds.length === 0) return [];
      if (cardIds.length === 1) {
        return edgesByCardId.get(cardIds[0]) ?? [];
      }
      const seen = new Set<string>();
      const list: ResolvedLinkEdge[] = [];
      for (let i = 0; i < cardIds.length; i += 1) {
        const incident = edgesByCardId.get(cardIds[i]);
        if (!incident) continue;
        for (let j = 0; j < incident.length; j += 1) {
          const edge = incident[j];
          if (seen.has(edge.id)) continue;
          seen.add(edge.id);
          list.push(edge);
        }
      }
      return list;
    },
    [edgesByCardId]
  );

  // Direct DOM updater for ONLY edges incident to moving cards: O(deg(card)) at 60/120fps, 0 React re-renders
  const updateConnectedEdgesDom = useCallback(
    (
      overrides: ReadonlyMap<string, { x: number; y: number }>,
      affectedEdges: readonly ResolvedLinkEdge[]
    ) => {
      for (let i = 0; i < affectedEdges.length; i += 1) {
        const edge = affectedEdges[i];
        const entry = pathRefs.current.get(edge.id);
        if (!entry) continue;
        const posA = overrides.get(edge.sourceId) ?? positionByCardId.get(edge.sourceId);
        const posB = overrides.get(edge.targetId) ?? positionByCardId.get(edge.targetId);
        if (!posA || !posB) continue;
        const rectA = {
          x: posA.x,
          y: posA.y,
          width: CANVAS_CARD_WIDTH,
          height: heightByCardIdRef.current.get(edge.sourceId) ?? CANVAS_CARD_ESTIMATED_HEIGHT,
        };
        const rectB = {
          x: posB.x,
          y: posB.y,
          width: CANVAS_CARD_WIDTH,
          height: heightByCardIdRef.current.get(edge.targetId) ?? CANVAS_CARD_ESTIMATED_HEIGHT,
        };
        const { path } = computeBezierLinkGeometry(rectA, rectB);
        if (entry.visible) entry.visible.setAttribute('d', path);
        if (entry.hit) entry.hit.setAttribute('d', path);
      }
    },
    [positionByCardId]
  );

  // Convert client screen coordinates -> canvas world coordinates
  const clientToWorld = useCallback((clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const cam = cameraRef.current;
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - cam.x) / cam.zoom,
      y: (clientY - rect.top - cam.y) / cam.zoom,
    };
  }, []);

  // Desktop wheel zoom & trackpad two-finger pan
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (tourActiveRef.current) {
        pauseTourOnManualInteraction();
      }
      const cam = cameraRef.current;
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;

      // Trackpad pinch sets ctrlKey=true; discrete mouse wheel also zooms cleanly when Shift isn't held
      const isPinchOrMouseWheel = e.ctrlKey || e.metaKey || (e.deltaMode === 0 && Math.abs(e.deltaX) === 0 && Math.abs(e.deltaY) >= 40);
      if (isPinchOrMouseWheel) {
        const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.008 : 0.0018));
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * factor));
        const ratio = nextZoom / cam.zoom;
        const nextX = cursorX - (cursorX - cam.x) * ratio;
        const nextY = cursorY - (cursorY - cam.y) * ratio;
        applyCameraDom({ x: nextX, y: nextY, zoom: nextZoom }, false);
      } else {
        applyCameraDom(
          { x: cam.x - e.deltaX, y: cam.y - e.deltaY, zoom: cam.zoom },
          false
        );
      }
      scheduleCameraStateSync();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyCameraDom, scheduleCameraStateSync, pauseTourOnManualInteraction]);

  // Unified pointer gesture ref (pan, marquee select, pinch-zoom, single/multi card drag, zone drag/resize, link drag)
  const interactionRef = useRef<
    | { mode: 'idle' }
    | {
        mode: 'pan';
        pointerId: number;
        startClientX: number;
        startClientY: number;
        startCamX: number;
        startCamY: number;
        rightButton: boolean;
        moved: boolean;
      }
    | {
        mode: 'marquee';
        pointerId: number;
        startClientX: number;
        startClientY: number;
        startWorldX: number;
        startWorldY: number;
        additive: boolean;
        baseSelectedIds: string[];
        clickedZoneId: string | null;
        moved: boolean;
        lastHitSet: Set<string>;
      }
    | {
        mode: 'card';
        pointerId: number;
        cardId: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        draggedCards: { cardId: string; origX: number; origY: number }[];
        affectedEdges: ResolvedLinkEdge[];
        initialZoneIdByCardId: Map<string, string | null>;
        moved: boolean;
        curDx: number;
        curDy: number;
        collapseToSingleOnClick: boolean;
        toggleDeselectOnClick: boolean;
      }
    | {
        mode: 'zone-drag';
        pointerId: number;
        zoneId: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        carried: { cardId: string; origX: number; origY: number }[];
        affectedEdges: ResolvedLinkEdge[];
        moved: boolean;
        curX: number;
        curY: number;
      }
    | {
        mode: 'zone-resize';
        pointerId: number;
        zoneId: string;
        edge: ZoneResizeEdge;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        origW: number;
        origH: number;
        curX: number;
        curY: number;
        curW: number;
        curH: number;
      }
    | {
        mode: 'link';
        pointerId: number;
        sourceCardId: string;
        startAnchor: AnchorPoint;
        hoveredTargetId: string | null;
      }
  >({ mode: 'idle' });

  // Multi-touch pinch state
  const activeTouchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    cam: Camera;
  } | null>(null);

  const handleBackgroundPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      if (e.pointerType === 'touch') {
        activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouchesRef.current.size === 2) {
          if (tourActiveRef.current) {
            pauseTourOnManualInteraction();
          }
          const pts = Array.from(activeTouchesRef.current.values());
          const rect = containerRef.current?.getBoundingClientRect();
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const midX = (pts[0].x + pts[1].x) / 2 - (rect?.left ?? 0);
          const midY = (pts[0].y + pts[1].y) / 2 - (rect?.top ?? 0);
          pinchStartRef.current = { dist: Math.max(1, dist), midX, midY, cam: { ...cameraRef.current } };
          interactionRef.current = { mode: 'idle' };
          return;
        }
      }

      const isPanGesture =
        tourActiveRef.current ||
        e.pointerType === 'touch' ||
        canvasLocked ||
        spacePressedRef.current ||
        e.button === 1 ||
        e.button === 2;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      if (isPanGesture) {
        if (tourActiveRef.current) {
          pauseTourOnManualInteraction();
        }
        if (e.button === 0 && !spacePressedRef.current && !tourActiveRef.current) {
          setSelectedCardIds([]);
          setSelectedZoneId(null);
          setSelectedEdgeId(null);
          setColorPickerCardId(null);
        }
        interactionRef.current = {
          mode: 'pan',
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startCamX: cameraRef.current.x,
          startCamY: cameraRef.current.y,
          rightButton: e.button === 2,
          moved: false,
        };
        return;
      }

      // Scheme A: desktop unlocked left-drag on blank canvas (or inside zone empty interior) -> Marquee box select
      const targetEl = e.target as HTMLElement | null;
      const clickedZoneEl = targetEl?.closest<HTMLElement>('[data-canvas-zone-id]');
      const clickedZoneId = clickedZoneEl?.getAttribute('data-canvas-zone-id') ?? null;
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      const baseSelectedIds = additive ? [...selectedCardIdsRef.current] : [];
      const startWorld = clientToWorld(e.clientX, e.clientY);

      setSelectedEdgeId(null);
      setColorPickerCardId(null);
      if (!additive) {
        setSelectedCardIds([]);
      }
      setSelectedZoneId(null);

      interactionRef.current = {
        mode: 'marquee',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: startWorld.x,
        startWorldY: startWorld.y,
        additive,
        baseSelectedIds,
        clickedZoneId,
        moved: false,
        lastHitSet: new Set(baseSelectedIds),
      };
    },
    [canvasLocked, clientToWorld, pauseTourOnManualInteraction]
  );

  const handleStartCardDrag = useCallback(
    (cardId: string, e: React.PointerEvent<HTMLElement>) => {
      if (canvasLocked || (e.pointerType === 'mouse' && e.button !== 0)) return;
      // Holding Space while clicking a card pans the canvas instead of dragging the card
      if (spacePressedRef.current) {
        try {
          containerRef.current?.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        interactionRef.current = {
          mode: 'pan',
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startCamX: cameraRef.current.x,
          startCamY: cameraRef.current.y,
          rightButton: false,
          moved: false,
        };
        return;
      }

      const pos = positionByCardId.get(cardId);
      if (!pos) return;
      setSelectedEdgeId(null);
      setSelectedZoneId(null);
      setColorPickerCardId(null);

      const isMultiModifier = e.shiftKey || e.metaKey || e.ctrlKey;
      const prevSelected = selectedCardIdsRef.current;
      const alreadySelected = prevSelected.includes(cardId);

      let activeIds: string[];
      let collapseToSingleOnClick = false;
      let toggleDeselectOnClick = false;

      if (isMultiModifier) {
        if (alreadySelected) {
          // Keep in group while dragging; deselect on pointerup if it was a plain Shift/Cmd-click
          activeIds = prevSelected;
          toggleDeselectOnClick = true;
        } else {
          activeIds = [...prevSelected, cardId];
          setSelectedCardIds(activeIds);
        }
      } else if (alreadySelected && prevSelected.length > 1) {
        // Clicking an already-selected card inside a multi-selection keeps the group for simultaneous drag!
        activeIds = prevSelected;
        collapseToSingleOnClick = true;
      } else {
        activeIds = [cardId];
        setSelectedCardIds(activeIds);
      }

      const draggedCards = activeIds
        .map((id) => {
          const p = positionByCardId.get(id);
          return p ? { cardId: id, origX: p.x, origY: p.y } : null;
        })
        .filter((x): x is { cardId: string; origX: number; origY: number } => x !== null);

      const initialZoneIdByCardId = new Map<string, string | null>();
      for (const item of draggedCards) {
        initialZoneIdByCardId.set(item.cardId, resolvedCardZoneMap.get(item.cardId)?.id ?? null);
      }
      const affectedEdges = collectAffectedEdges(draggedCards.map((d) => d.cardId));

      try {
        containerRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      interactionRef.current = {
        mode: 'card',
        pointerId: e.pointerId,
        cardId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: pos.x,
        origY: pos.y,
        draggedCards,
        affectedEdges,
        initialZoneIdByCardId,
        moved: false,
        curDx: 0,
        curDy: 0,
        collapseToSingleOnClick,
        toggleDeselectOnClick,
      };
    },
    [canvasLocked, positionByCardId, resolvedCardZoneMap, collectAffectedEdges]
  );

  const handleStartZoneDrag = useCallback(
    (zone: CanvasZone, e: React.PointerEvent<HTMLDivElement>) => {
      if (canvasLocked || (e.pointerType === 'mouse' && e.button !== 0)) return;
      setSelectedCardIds([]);
      setSelectedEdgeId(null);
      const insideIds = getCardIdsInsideZone(
        activeCardIds,
        positionByCardId,
        zone,
        heightByCardIdRef.current
      );
      const carried = insideIds
        .map((id) => {
          const p = positionByCardId.get(id);
          return p ? { cardId: id, origX: p.x, origY: p.y } : null;
        })
        .filter((x): x is { cardId: string; origX: number; origY: number } => x !== null);
      const affectedEdges = collectAffectedEdges(carried.map((c) => c.cardId));

      try {
        containerRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      interactionRef.current = {
        mode: 'zone-drag',
        pointerId: e.pointerId,
        zoneId: zone.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: zone.x,
        origY: zone.y,
        carried,
        affectedEdges,
        moved: false,
        curX: zone.x,
        curY: zone.y,
      };
    },
    [canvasLocked, activeCardIds, positionByCardId, collectAffectedEdges]
  );

  const handleStartZoneResize = useCallback(
    (
      zone: CanvasZone,
      edge: ZoneResizeEdge,
      e: React.PointerEvent<HTMLButtonElement>
    ) => {
      if (canvasLocked || (e.pointerType === 'mouse' && e.button !== 0)) return;
      setSelectedCardIds([]);
      setSelectedEdgeId(null);
      try {
        containerRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      interactionRef.current = {
        mode: 'zone-resize',
        pointerId: e.pointerId,
        zoneId: zone.id,
        edge,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: zone.x,
        origY: zone.y,
        origW: zone.width,
        origH: zone.height,
        curX: zone.x,
        curY: zone.y,
        curW: zone.width,
        curH: zone.height,
      };
    },
    [canvasLocked]
  );

  const handleStartLinkDrag = useCallback(
    (cardId: string, side: AnchorSide, e: React.PointerEvent<HTMLButtonElement>) => {
      if (canvasLocked) return;
      const pos = positionByCardId.get(cardId);
      if (!pos) return;
      const h = heightByCardIdRef.current.get(cardId) ?? CANVAS_CARD_ESTIMATED_HEIGHT;
      const startAnchor = getCardAnchorPoint(
        { x: pos.x, y: pos.y, width: CANVAS_CARD_WIDTH, height: h },
        side
      );
      try {
        containerRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      const draftEl = draftPathRef.current;
      if (draftEl) {
        draftEl.style.display = 'block';
        draftEl.setAttribute('d', computeDraftBezierPath(startAnchor, startAnchor.x, startAnchor.y));
      }
      interactionRef.current = {
        mode: 'link',
        pointerId: e.pointerId,
        sourceCardId: cardId,
        startAnchor,
        hoveredTargetId: null,
      };
    },
    [canvasLocked, positionByCardId]
  );

  const handleContainerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      // Multi-touch 2-finger pinch-zoom + pan
      if (e.pointerType === 'touch' && activeTouchesRef.current.has(e.pointerId)) {
        activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouchesRef.current.size === 2 && pinchStartRef.current) {
          const pts = Array.from(activeTouchesRef.current.values());
          const rect = containerRef.current?.getBoundingClientRect();
          const curDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const curMidX = (pts[0].x + pts[1].x) / 2 - (rect?.left ?? 0);
          const curMidY = (pts[0].y + pts[1].y) / 2 - (rect?.top ?? 0);
          const ps = pinchStartRef.current;
          const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, ps.cam.zoom * (curDist / ps.dist)));
          const ratio = nextZoom / ps.cam.zoom;
          const nextX = curMidX - (ps.midX - ps.cam.x) * ratio;
          const nextY = curMidY - (ps.midY - ps.cam.y) * ratio;
          applyCameraDom({ x: nextX, y: nextY, zoom: nextZoom }, false);
          scheduleCameraStateSync();
          return;
        }
      }

      const st = interactionRef.current;
      if (st.mode === 'idle' || st.pointerId !== e.pointerId) return;

      const zoom = cameraRef.current.zoom;
      if (st.mode === 'pan') {
        const dx = e.clientX - st.startClientX;
        const dy = e.clientY - st.startClientY;
        if (!st.moved && Math.hypot(dx, dy) >= 3) {
          st.moved = true;
          if (st.rightButton) suppressContextMenuRef.current = true;
        }
        applyCameraDom(
          { x: st.startCamX + dx, y: st.startCamY + dy, zoom },
          false
        );
        return;
      }

      if (st.mode === 'marquee') {
        const dx = e.clientX - st.startClientX;
        const dy = e.clientY - st.startClientY;
        if (!st.moved && Math.hypot(dx, dy) < 4) return;
        st.moved = true;

        const containerRect = containerRef.current?.getBoundingClientRect();
        const boxEl = marqueeBoxRef.current;
        if (containerRect && boxEl) {
          const left = Math.min(st.startClientX, e.clientX) - containerRect.left;
          const top = Math.min(st.startClientY, e.clientY) - containerRect.top;
          const width = Math.abs(e.clientX - st.startClientX);
          const height = Math.abs(e.clientY - st.startClientY);
          boxEl.style.display = 'block';
          boxEl.style.left = `${left}px`;
          boxEl.style.top = `${top}px`;
          boxEl.style.width = `${width}px`;
          boxEl.style.height = `${height}px`;
        }

        const curWorld = clientToWorld(e.clientX, e.clientY);
        const minX = Math.min(st.startWorldX, curWorld.x);
        const maxX = Math.max(st.startWorldX, curWorld.x);
        const minY = Math.min(st.startWorldY, curWorld.y);
        const maxY = Math.max(st.startWorldY, curWorld.y);

        const nextSet = new Set<string>(st.baseSelectedIds);
        for (let i = 0; i < activeCards.length; i += 1) {
          const card = activeCards[i];
          const pos = positionByCardId.get(card.id);
          if (!pos) continue;
          const h = heightByCardIdRef.current.get(card.id) ?? CANVAS_CARD_ESTIMATED_HEIGHT;
          const intersects = !(
            pos.x + CANVAS_CARD_WIDTH < minX ||
            pos.x > maxX ||
            pos.y + h < minY ||
            pos.y > maxY
          );
          if (intersects) nextSet.add(card.id);
        }

        let selectionChanged = nextSet.size !== st.lastHitSet.size;
        if (!selectionChanged) {
          for (const id of nextSet) {
            if (!st.lastHitSet.has(id)) {
              selectionChanged = true;
              break;
            }
          }
        }
        if (selectionChanged) {
          st.lastHitSet = nextSet;
          setSelectedCardIds(Array.from(nextSet));
        }
        return;
      }

      if (st.mode === 'card') {
        const rawDx = (e.clientX - st.startClientX) / zoom;
        const rawDy = (e.clientY - st.startClientY) / zoom;
        if (!st.moved && Math.hypot(rawDx, rawDy) < 3) return;
        st.moved = true;
        const nx = e.altKey ? Math.round(st.origX + rawDx) : snapToGrid(st.origX + rawDx);
        const ny = e.altKey ? Math.round(st.origY + rawDy) : snapToGrid(st.origY + rawDy);
        const appliedDx = nx - st.origX;
        const appliedDy = ny - st.origY;
        st.curDx = appliedDx;
        st.curDy = appliedDy;

        const overrides = dragOverridesMapRef.current;
        overrides.clear();
        for (let i = 0; i < st.draggedCards.length; i += 1) {
          const item = st.draggedCards[i];
          const el = cardElMapRef.current.get(item.cardId);
          if (el) el.style.transform = `translate3d(${appliedDx}px, ${appliedDy}px, 0)`;
          overrides.set(item.cardId, { x: item.origX + appliedDx, y: item.origY + appliedDy });
        }
        if (st.affectedEdges.length > 0) {
          updateConnectedEdgesDom(overrides, st.affectedEdges);
        }

        // Live drop/stretch target zone highlight (zero re-renders unless target zone ID changes)
        if (activeZones.length > 0) {
          const primaryH =
            heightByCardIdRef.current.get(st.cardId) ?? CANVAS_CARD_ESTIMATED_HEIGHT;
          const hoverZone = resolveDraggedCardTargetZone(
            {
              x: st.origX + appliedDx,
              y: st.origY + appliedDy,
              width: CANVAS_CARD_WIDTH,
              height: primaryH,
            },
            st.initialZoneIdByCardId.get(st.cardId) ?? null,
            activeZones
          );
          const nextHoverId = hoverZone?.id ?? null;
          if (nextHoverId !== dragHoverZoneIdRef.current) {
            dragHoverZoneIdRef.current = nextHoverId;
            setDragHoverZoneId(nextHoverId);
          }
        }
        return;
      }

      if (st.mode === 'zone-drag') {
        const rawDx = (e.clientX - st.startClientX) / zoom;
        const rawDy = (e.clientY - st.startClientY) / zoom;
        if (!st.moved && Math.hypot(rawDx, rawDy) < 3) return;
        st.moved = true;
        const nx = e.altKey ? Math.round(st.origX + rawDx) : snapToGrid(st.origX + rawDx);
        const ny = e.altKey ? Math.round(st.origY + rawDy) : snapToGrid(st.origY + rawDy);
        const appliedDx = nx - st.origX;
        const appliedDy = ny - st.origY;
        st.curX = nx;
        st.curY = ny;

        const zoneEl = zoneElMapRef.current.get(st.zoneId);
        if (zoneEl) zoneEl.style.transform = `translate3d(${appliedDx}px, ${appliedDy}px, 0)`;

        if (st.carried.length > 0) {
          const overrides = dragOverridesMapRef.current;
          overrides.clear();
          for (let i = 0; i < st.carried.length; i += 1) {
            const item = st.carried[i];
            const cardEl = cardElMapRef.current.get(item.cardId);
            if (cardEl) cardEl.style.transform = `translate3d(${appliedDx}px, ${appliedDy}px, 0)`;
            if (st.affectedEdges.length > 0) {
              overrides.set(item.cardId, { x: item.origX + appliedDx, y: item.origY + appliedDy });
            }
          }
          if (st.affectedEdges.length > 0) {
            updateConnectedEdgesDom(overrides, st.affectedEdges);
          }
        }
        return;
      }

      if (st.mode === 'zone-resize') {
        const rawDx = (e.clientX - st.startClientX) / zoom;
        const rawDy = (e.clientY - st.startClientY) / zoom;
        let nx = st.origX;
        let ny = st.origY;
        let nw = st.origW;
        let nh = st.origH;

        if (st.edge.includes('e')) {
          nw = Math.max(MIN_ZONE_WIDTH, snapToGrid(st.origW + rawDx));
        }
        if (st.edge.includes('w')) {
          const right = st.origX + st.origW;
          nx = Math.min(right - MIN_ZONE_WIDTH, snapToGrid(st.origX + rawDx));
          nw = right - nx;
        }
        if (st.edge.includes('s')) {
          nh = Math.max(MIN_ZONE_HEIGHT, snapToGrid(st.origH + rawDy));
        }
        if (st.edge.includes('n')) {
          const bottom = st.origY + st.origH;
          ny = Math.min(bottom - MIN_ZONE_HEIGHT, snapToGrid(st.origY + rawDy));
          nh = bottom - ny;
        }

        st.curX = nx;
        st.curY = ny;
        st.curW = nw;
        st.curH = nh;
        const zoneEl = zoneElMapRef.current.get(st.zoneId);
        if (zoneEl) {
          zoneEl.style.transform = `translate3d(${nx - st.origX}px, ${ny - st.origY}px, 0)`;
          zoneEl.style.width = `${nw}px`;
          zoneEl.style.height = `${nh}px`;
        }
        return;
      }

      if (st.mode === 'link') {
        const worldPt = clientToWorld(e.clientX, e.clientY);
        const draftEl = draftPathRef.current;
        if (draftEl) {
          draftEl.setAttribute(
            'd',
            computeDraftBezierPath(st.startAnchor, worldPt.x, worldPt.y)
          );
        }

        // Hit-test target card under pointer in world coordinates
        let hitId: string | null = null;
        for (const card of activeCards) {
          if (card.id === st.sourceCardId) continue;
          const pos = positionByCardId.get(card.id);
          if (!pos) continue;
          const h = heightByCardIdRef.current.get(card.id) ?? CANVAS_CARD_ESTIMATED_HEIGHT;
          if (
            worldPt.x >= pos.x - 10 &&
            worldPt.x <= pos.x + CANVAS_CARD_WIDTH + 10 &&
            worldPt.y >= pos.y - 10 &&
            worldPt.y <= pos.y + h + 10
          ) {
            hitId = card.id;
            break;
          }
        }
        if (hitId !== st.hoveredTargetId) {
          st.hoveredTargetId = hitId;
          setLinkTargetCardId(hitId);
        }
      }
    },
    [
      applyCameraDom,
      scheduleCameraStateSync,
      updateConnectedEdgesDom,
      clientToWorld,
      activeCards,
      activeZones,
      positionByCardId,
    ]
  );

  const handleContainerPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'touch') {
        activeTouchesRef.current.delete(e.pointerId);
        if (activeTouchesRef.current.size < 2) {
          pinchStartRef.current = null;
        }
      }

      const st = interactionRef.current;
      if (st.mode === 'idle' || st.pointerId !== e.pointerId) return;
      interactionRef.current = { mode: 'idle' };

      try {
        containerRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      if (st.mode === 'pan') {
        scheduleCameraStateSync();
        return;
      }

      if (st.mode === 'marquee') {
        const boxEl = marqueeBoxRef.current;
        if (boxEl) {
          boxEl.style.display = 'none';
          boxEl.style.width = '0px';
          boxEl.style.height = '0px';
        }
        if (!st.moved && st.clickedZoneId && !st.additive) {
          setSelectedZoneId(st.clickedZoneId);
        }
        return;
      }

      if (st.mode === 'card') {
        if (dragHoverZoneIdRef.current !== null) {
          dragHoverZoneIdRef.current = null;
          setDragHoverZoneId(null);
        }
        for (let i = 0; i < st.draggedCards.length; i += 1) {
          const item = st.draggedCards[i];
          const el = cardElMapRef.current.get(item.cardId);
          if (el) {
            el.style.transform = '';
            el.style.left = `${item.origX + st.curDx}px`;
            el.style.top = `${item.origY + st.curDy}px`;
          }
        }
        if (st.moved && (st.curDx !== 0 || st.curDy !== 0)) {
          const updates = st.draggedCards.map((item) => ({
            cardId: item.cardId,
            x: item.origX + st.curDx,
            y: item.origY + st.curDy,
          }));
          void commitCanvasCardMove(updates, {
            initialZoneIdByCardId: st.initialZoneIdByCardId,
            heightByCardId: heightByCardIdRef.current,
          });
        } else if (!st.moved) {
          if (st.toggleDeselectOnClick) {
            setSelectedCardIds((prev) => prev.filter((id) => id !== st.cardId));
          } else if (st.collapseToSingleOnClick) {
            setSelectedCardIds([st.cardId]);
          }
        }
        return;
      }

      if (st.mode === 'zone-drag') {
        const dx = st.curX - st.origX;
        const dy = st.curY - st.origY;
        const zoneEl = zoneElMapRef.current.get(st.zoneId);
        if (zoneEl) {
          zoneEl.style.transform = '';
          zoneEl.style.left = `${st.curX}px`;
          zoneEl.style.top = `${st.curY}px`;
        }
        for (const item of st.carried) {
          const cardEl = cardElMapRef.current.get(item.cardId);
          if (cardEl) {
            cardEl.style.transform = '';
            cardEl.style.left = `${item.origX + dx}px`;
            cardEl.style.top = `${item.origY + dy}px`;
          }
        }
        if (st.moved && (st.curX !== st.origX || st.curY !== st.origY)) {
          const movedCards = st.carried.map((item) => ({
            cardId: item.cardId,
            x: item.origX + dx,
            y: item.origY + dy,
          }));
          void updateCanvasZone(st.zoneId, { x: st.curX, y: st.curY }, movedCards);
        }
        return;
      }

      if (st.mode === 'zone-resize') {
        const zoneEl = zoneElMapRef.current.get(st.zoneId);
        if (zoneEl) {
          zoneEl.style.transform = '';
          zoneEl.style.left = `${st.curX}px`;
          zoneEl.style.top = `${st.curY}px`;
        }
        if (
          st.curX !== st.origX ||
          st.curY !== st.origY ||
          st.curW !== st.origW ||
          st.curH !== st.origH
        ) {
          void updateCanvasZone(st.zoneId, {
            x: st.curX,
            y: st.curY,
            width: st.curW,
            height: st.curH,
          });
        }
        return;
      }

      if (st.mode === 'link') {
        const draftEl = draftPathRef.current;
        if (draftEl) {
          draftEl.style.display = 'none';
          draftEl.setAttribute('d', '');
        }
        const targetId = st.hoveredTargetId;
        setLinkTargetCardId(null);
        if (targetId && targetId !== st.sourceCardId) {
          void connectCards(st.sourceCardId, targetId);
        }
      }
    },
    [scheduleCameraStateSync, commitCanvasCardMove, updateCanvasZone, connectCards]
  );

  // Viewport culling for huge libraries (> 80 cards)
  const visibleCardIds = useMemo<Set<string> | null>(() => {
    void cullTick;
    if (activeCards.length <= CULL_THRESHOLD) return null;
    const container = containerRef.current;
    if (!container) return null;
    const cam = cameraRef.current;
    const minX = (-cam.x - CULL_OVERSCAN_PX) / cam.zoom;
    const minY = (-cam.y - CULL_OVERSCAN_PX) / cam.zoom;
    const maxX = (container.clientWidth - cam.x + CULL_OVERSCAN_PX) / cam.zoom;
    const maxY = (container.clientHeight - cam.y + CULL_OVERSCAN_PX) / cam.zoom;

    const set = new Set<string>();
    for (const c of activeCards) {
      const pos = positionByCardId.get(c.id);
      if (!pos) continue;
      if (
        pos.x + CANVAS_CARD_WIDTH >= minX &&
        pos.x <= maxX &&
        pos.y + CANVAS_CARD_ESTIMATED_HEIGHT >= minY &&
        pos.y <= maxY
      ) {
        set.add(c.id);
      }
    }
    return set;
  }, [activeCards, positionByCardId, cullTick]);

  const renderedCards = useMemo(
    () => (visibleCardIds ? activeCards.filter((c) => visibleCardIds.has(c.id)) : activeCards),
    [activeCards, visibleCardIds]
  );

  const renderedEdges = useMemo(
    () =>
      visibleCardIds
        ? graphIndex.edges.filter(
            (e) => visibleCardIds.has(e.sourceId) || visibleCardIds.has(e.targetId)
          )
        : graphIndex.edges,
    [graphIndex.edges, visibleCardIds]
  );

  const handleCreateCardAtCenter = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) {
      openCreateEditor();
      return;
    }
    const worldCenter = clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
    openCreateEditor({
      canvasPos: {
        x: snapToGrid(worldCenter.x - CANVAS_CARD_WIDTH / 2),
        y: snapToGrid(worldCenter.y - CANVAS_CARD_ESTIMATED_HEIGHT / 2),
      },
    });
  }, [clientToWorld, openCreateEditor]);

  const handleCreateZoneAtCenter = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    const center = rect
      ? clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
      : { x: 400, y: 300 };
    void createCanvasZone({
      title: `思考分区 ${activeZones.length + 1}`,
      x: snapToGrid(center.x - 180),
      y: snapToGrid(center.y - 120),
      width: 360,
      height: 240,
    }).then((z) => {
      if (!z) return;
      setSelectedZoneId(z.id);
      setAutoEditZoneId(z.id);
      setSelectedCardIds([]);
      setSelectedEdgeId(null);
    });
  }, [clientToWorld, createCanvasZone, activeZones.length]);

  const handleAutoEditConsumed = useCallback((zoneId: string) => {
    setAutoEditZoneId((prev) => (prev === zoneId ? null : prev));
  }, []);

  const handleDisconnectEdge = useCallback(
    (edge: ResolvedLinkEdge) => {
      void disconnectCards(edge.sourceId, edge.targetId);
    },
    [disconnectCards]
  );

  const handleZoneRename = useCallback(
    (zoneId: string, title: string) => void updateCanvasZone(zoneId, { title }),
    [updateCanvasZone]
  );
  const handleZoneTone = useCallback(
    (zoneId: string, tone: CanvasZoneTone) => void updateCanvasZone(zoneId, { tone }),
    [updateCanvasZone]
  );
  useEffect(() => {
    if (editingZoom) {
      zoomInputRef.current?.focus();
      zoomInputRef.current?.select();
    }
  }, [editingZoom]);

  const applyZoomPercent = useCallback(
    (rawPercent: number) => {
      if (!Number.isFinite(rawPercent)) return;
      const clampedPercent = Math.max(
        MIN_ZOOM_PERCENT,
        Math.min(MAX_ZOOM_PERCENT, Math.round(rawPercent))
      );
      const nextZoom = clampedPercent / 100;
      const cam = cameraRef.current;
      const container = containerRef.current;
      const cx = container ? container.clientWidth / 2 : 0;
      const cy = container ? container.clientHeight / 2 : 0;
      const ratio = nextZoom / cam.zoom;
      const nextX = cx - (cx - cam.x) * ratio;
      const nextY = cy - (cy - cam.y) * ratio;
      applyCameraDom({ x: nextX, y: nextY, zoom: nextZoom }, true);
      setZoomPercent(clampedPercent);
      if (activeCards.length > CULL_THRESHOLD) {
        setCullTick((v) => v + 1);
      }
    },
    [applyCameraDom, activeCards.length]
  );

  const commitZoomDraft = useCallback(() => {
    setEditingZoom(false);
    const cleaned = zoomDraft.replace(/%/g, '').trim();
    if (!cleaned) {
      setZoomDraft(String(zoomPercent));
      return;
    }
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed > 0) {
      applyZoomPercent(parsed);
    } else {
      setZoomDraft(String(zoomPercent));
    }
  }, [zoomDraft, zoomPercent, applyZoomPercent]);

  const handleFitView = useCallback(() => {
    if (canvasFilter.type === 'zone') {
      const targetZone = activeZones.find((z) => z.id === canvasFilter.zoneId);
      if (targetZone) {
        fitBounds(
          matchedCardIdSet ? Array.from(matchedCardIdSet) : [],
          false,
          true,
          [targetZone]
        );
        return;
      }
    }
    fitBounds(
      matchedCardIdSet ? Array.from(matchedCardIdSet) : activeCardIds,
      !matchedCardIdSet,
      true
    );
  }, [canvasFilter, activeZones, matchedCardIdSet, activeCardIds, fitBounds]);

  const handleToggleCardColorPicker = useCallback((cardId: string) => {
    setColorPickerCardId((prev) => (prev === cardId ? null : cardId));
  }, []);

  const handleAssignSingleCardZoneColor = useCallback(
    (cardId: string, colorId: ZoneColorId | null) => {
      setColorPickerCardId(null);
      void assignCardsToZoneColor([cardId], colorId, {
        heightByCardId: heightByCardIdRef.current,
      });
    },
    [assignCardsToZoneColor]
  );

  const handleAssignMultiCardsZoneColor = useCallback(
    (colorId: ZoneColorId | null) => {
      const ids = [...selectedCardIdsRef.current];
      if (ids.length === 0) return;
      setColorPickerCardId(null);
      setSelectedCardIds([]);
      void assignCardsToZoneColor(ids, colorId, {
        heightByCardId: heightByCardIdRef.current,
      });
    },
    [assignCardsToZoneColor]
  );

  const anySelectedCardInZone = useMemo(
    () => selectedCardIds.some((id) => resolvedCardZoneMap.has(id)),
    [selectedCardIds, resolvedCardZoneMap]
  );

  const handleZoneDelete = useCallback(
    (zoneId: string) => {
      setSelectedZoneId(null);
      void deleteCanvasZone(zoneId);
    },
    [deleteCanvasZone]
  );

  const handleSelectZone = useCallback((id: string) => {
    setSelectedZoneId(id);
    setSelectedCardIds([]);
    setSelectedEdgeId(null);
    setColorPickerCardId(null);
  }, []);

  const handleSelectEdge = useCallback((edgeId: string | null) => {
    setSelectedEdgeId(edgeId);
    if (edgeId) {
      setSelectedCardIds([]);
      setSelectedZoneId(null);
    }
  }, []);

  const handleSelectCard = useCallback((id: string) => {
    setSelectedCardIds([id]);
    setSelectedZoneId(null);
    setSelectedEdgeId(null);
  }, []);

  return (
    <div
      ref={containerRef}
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handleContainerPointerMove}
      onPointerUp={handleContainerPointerUp}
      onPointerCancel={handleContainerPointerUp}
      onContextMenu={(e) => {
        if (suppressContextMenuRef.current) {
          e.preventDefault();
          suppressContextMenuRef.current = false;
        }
      }}
      onDoubleClick={(e) => {
        if (canvasLocked || tourActive) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-canvas-card-id], [data-canvas-zone-id], button')) return;
        const pt = clientToWorld(e.clientX, e.clientY);
        openCreateEditor({
          canvasPos: {
            x: snapToGrid(pt.x - CANVAS_CARD_WIDTH / 2),
            y: snapToGrid(pt.y - CANVAS_CARD_ESTIMATED_HEIGHT / 2),
          },
        });
      }}
      className={`relative h-full w-full touch-none overflow-hidden bg-[var(--bg-canvas)] select-none ${
        spacePressed ? 'cursor-grab active:cursor-grabbing' : ''
      }`}
      data-testid="thinking-canvas"
    >
      {/* Subtle Theme-Aware Milanote Dot Grid */}
      <div
        ref={dotBgRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage: 'radial-gradient(circle, var(--border-strong) 1px, transparent 1px)',
          backgroundSize: '21.6px 21.6px',
        }}
      />

      {/* Transformed Infinite 2D World */}
      <div
        ref={worldRef}
        className="absolute top-0 left-0 origin-top-left"
        style={{
          transform: `translate(${Math.round(cameraRef.current.x)}px, ${Math.round(cameraRef.current.y)}px) scale(${cameraRef.current.zoom})`,
        }}
        data-testid="canvas-world"
      >
        {/* Layer 1: Visual Zones (underneath links & cards) */}
        {activeZones.map((zone) => {
          const stats = zoneStats.get(zone.id);
          const zoneOpacityOverride = tourActive
            ? tourFocusZone?.id === zone.id
              ? 0.78
              : 0.16
            : undefined;
          return (
            <CanvasZoneNode
              key={zone.id}
              zone={zone}
              containedCount={stats?.count ?? 0}
              selected={!tourActive && selectedZoneId === zone.id}
              isDropTarget={!tourActive && dragHoverZoneId === zone.id}
              autoEditTitle={!tourActive && autoEditZoneId === zone.id}
              dimmed={Boolean(matchedCardIdSet && !stats?.hasMatched)}
              opacityOverride={zoneOpacityOverride}
              locked={canvasLocked || tourActive}
              usedZoneByColor={usedZoneByColor}
              registerEl={registerZoneEl}
              onSelect={handleSelectZone}
              onAutoEditConsumed={handleAutoEditConsumed}
              onStartDrag={handleStartZoneDrag}
              onStartResize={handleStartZoneResize}
              onRename={handleZoneRename}
              onChangeTone={handleZoneTone}
              onDelete={handleZoneDelete}
            />
          );
        })}

        {/* Layer 2: SVG Bidirectional Links */}
        <CanvasLinksLayer
          edges={renderedEdges}
          positionByCardId={positionByCardId}
          heightByCardId={heightByCardIdRef.current}
          heightRevision={heightRevision}
          matchedCardIdSet={matchedCardIdSet}
          selectedEdgeId={selectedEdgeId}
          tourFocusCardId={tourFocusCardId}
          tourFocusColor={tourFocusColor}
          locked={canvasLocked || tourActive}
          pathRefs={pathRefs}
          draftPathRef={draftPathRef}
          onSelectEdge={handleSelectEdge}
          onDisconnectEdge={handleDisconnectEdge}
        />

        {/* Layer 3: Milanote Card Nodes */}
        {renderedCards.map((card) => {
          const pos = positionByCardId.get(card.id);
          if (!pos) return null;
          const linkCount = graphIndex.neighborsByCardId.get(card.id)?.length ?? 0;
          const owningZone = resolvedCardZoneMap.get(card.id);
          const isCardSelected = !tourActive && selectedCardIdSet.has(card.id);
          const isTourFocused = tourActive && tourFocusCardId === card.id;
          const cardOpacityOverride = tourActive
            ? isTourFocused
              ? 1
              : tourNeighborIdSet.has(card.id)
                ? 0.65
                : 0.22
            : undefined;
          return (
            <CanvasCardNode
              key={card.id}
              card={card}
              x={pos.x}
              y={pos.y}
              linkCount={linkCount}
              accentColor={getCardAccentColorCss(owningZone)}
              zoneColorId={owningZone && !isUnsortedZone(owningZone) ? normalizeZoneTone(owningZone.tone) : null}
              owningZoneTitle={owningZone?.title ?? null}
              usedZoneByColor={usedZoneByColor}
              colorPickerOpen={!tourActive && !canvasLocked && colorPickerCardId === card.id}
              selected={isCardSelected}
              multiSelected={isCardSelected && selectedCardIds.length > 1}
              isLinkTarget={linkTargetCardId === card.id}
              dimmed={Boolean(matchedCardIdSet && !matchedCardIdSet.has(card.id))}
              opacityOverride={cardOpacityOverride}
              tourFocused={isTourFocused}
              tourActive={tourActive}
              locked={canvasLocked}
              registerEl={registerCardEl}
              onSelect={handleSelectCard}
              onStartDrag={handleStartCardDrag}
              onStartLinkDrag={handleStartLinkDrag}
              onOpenReader={openReader}
              onOpenEdit={openEditEditor}
              onToggleColorPicker={handleToggleCardColorPicker}
              onAssignZoneColor={handleAssignSingleCardZoneColor}
            />
          );
        })}
      </div>

      {/* Live Marquee Box-Selection Overlay (mutated directly via ref -> 0 re-renders) */}
      <div
        ref={marqueeBoxRef}
        aria-hidden="true"
        style={{
          display: 'none',
          backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)',
          borderColor: 'var(--accent)',
        }}
        className="pointer-events-none absolute z-25 rounded-lg border-[1.5px] border-dashed"
        data-testid="canvas-marquee-box"
      />

      {/* Multi-Select Action Pill above Bottom Dock (with 1-click 8-color batch zone assign) */}
      {!tourActive && selectedCardIds.length > 1 && !canvasLocked && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="mc-fade-in pointer-events-auto absolute bottom-16 left-1/2 z-30 flex max-w-[94vw] -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--accent-soft-border)] bg-[var(--bg-card)]/95 px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] shadow-lg sm:bottom-17"
          data-testid="canvas-multi-select-pill"
        >
          <span className="shrink-0 font-semibold text-[var(--accent)] tabular-nums">
            已选 {selectedCardIds.length} 张
          </span>
          <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />
          <div
            className="flex items-center gap-1"
            role="group"
            aria-label="批量归入大类颜色"
          >
            {ZONE_COLOR_PALETTE.map((c) => {
              const owner = usedZoneByColor.get(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  title={
                    owner
                      ? `批量归入「${owner.title}」`
                      : `新建「${c.label}分区」并批量归入`
                  }
                  aria-label={
                    owner
                      ? `批量归入「${owner.title}」`
                      : `新建「${c.label}分区」并批量归入`
                  }
                  onClick={() => handleAssignMultiCardsZoneColor(c.id)}
                  className={`relative flex h-4.5 w-4.5 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-120 active:scale-95 ${
                    owner ? 'ring-1 ring-black/15' : 'opacity-85 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: c.cssVar }}
                  data-zone-exists={owner ? 'true' : 'false'}
                  data-testid={`canvas-multi-zone-dot-${c.id}`}
                >
                  {owner && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-white/85 shadow-2xs"
                    />
                  )}
                </button>
              );
            })}
            <button
              type="button"
              disabled={!anySelectedCardInZone}
              title={anySelectedCardInZone ? '将所选卡片移出大类' : '所选卡片均未归属大类'}
              aria-label="将所选卡片移出大类"
              onClick={() => {
                if (!anySelectedCardInZone) return;
                handleAssignMultiCardsZoneColor(null);
              }}
              className="ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-30"
              data-testid="canvas-multi-zone-clear-btn"
            >
              <CircleOff className="h-3.5 w-3.5" />
            </button>
          </div>
          <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />
          <button
            type="button"
            title="取消多选 (Esc)"
            aria-label="取消多选"
            onClick={() => setSelectedCardIds([])}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
            data-testid="canvas-multi-select-clear-btn"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Bottom Floating Canvas Toolbar (morphs cleanly into Tour Playback Bar when touring) */}
      {tourActive ? (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="mc-fade-in pointer-events-auto absolute bottom-4 left-1/2 z-30 flex max-w-[94vw] -translate-x-1/2 items-center gap-0.5 overflow-hidden rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)]/95 px-1.5 py-1 shadow-xl sm:bottom-5 sm:gap-1"
          data-testid="canvas-tour-dock"
        >
          {/* Smooth GPU countdown progress line along bottom edge */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-3 bottom-0 h-[2px] overflow-hidden rounded-full bg-[var(--border-subtle)]/60"
          >
            <div
              ref={tourProgressBarRef}
              className="h-full w-full origin-left bg-[var(--accent)]"
              style={{ transform: 'scaleX(0)' }}
            />
          </div>

          <button
            type="button"
            title="上一张 (←)"
            aria-label="上一张"
            onClick={() => stepTour(-1)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:scale-95"
            data-testid="canvas-tour-prev-btn"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            title={tourPaused ? '继续自动轮播 (Space)' : '暂停自动轮播 (Space)'}
            aria-label={tourPaused ? '继续自动轮播' : '暂停自动轮播'}
            onClick={() => {
              if (tourPaused) {
                setTourPaused(false);
                setTourStepToken((v) => v + 1);
              } else {
                cancelTourFlight();
                setTourPaused(true);
              }
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-95"
            data-testid="canvas-tour-toggle-btn"
          >
            {tourPaused ? (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>继续</span>
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5 fill-current" />
                <span className="hidden sm:inline">轮播中</span>
              </>
            )}
          </button>

          <button
            type="button"
            title="下一张 (→)"
            aria-label="下一张"
            onClick={() => stepTour(1)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:scale-95"
            data-testid="canvas-tour-next-btn"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>

          <span
            className="hidden shrink-0 px-1 text-[11px] font-medium tabular-nums text-[var(--text-muted)] sm:inline"
            data-testid="canvas-tour-counter"
          >
            {tourQueue.length > 0 ? `${tourIndex + 1}/${tourQueue.length}` : '0/0'}
          </span>

          <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-subtle)]" />

          <button
            type="button"
            title={
              tourMode === 'cluster'
                ? '当前：脉络漫游（沿双链顺藤摸瓜 + 跨簇随机）· 点击切换为全图随机'
                : '当前：全图随机 · 点击切换为脉络漫游（部分有序）'
            }
            onClick={toggleTourMode}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2 text-[11.5px] font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)] active:scale-95"
            data-testid="canvas-tour-mode-btn"
          >
            {tourMode === 'cluster' ? (
              <>
                <GitBranch className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>脉络</span>
              </>
            ) : (
              <>
                <Shuffle className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>随机</span>
              </>
            )}
          </button>

          <button
            type="button"
            title="点击切换每张卡片停留时间（与单卡流共用）"
            onClick={cycleTourInterval}
            className="inline-flex h-8 shrink-0 items-center justify-center rounded-full px-2 text-[11.5px] font-medium tabular-nums text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:scale-95"
            data-testid="canvas-tour-interval-btn"
          >
            {autoRollSeconds}s
          </button>

          <button
            type="button"
            title="退出画布轮播 (Esc)"
            aria-label="退出画布轮播"
            onClick={stopTour}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--danger-soft)] hover:text-[var(--danger-text)] active:scale-95"
            data-testid="canvas-tour-exit-btn"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)]/95 px-1.5 py-1 shadow-xl sm:bottom-5"
          data-testid="canvas-bottom-dock"
        >
          {canvasLocked ? (
            <button
              type="button"
              onClick={toggleCanvasLocked}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-95"
              data-testid="canvas-dock-unlock-btn"
            >
              <Lock className="h-3.5 w-3.5 shrink-0" />
              解锁编辑
            </button>
          ) : (
            <>
              <button
                type="button"
                title="在画布中心新建卡片（也可双击画布空白处）"
                onPointerEnter={preloadCardEditor}
                onPointerDown={preloadCardEditor}
                onClick={handleCreateCardAtCenter}
                className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-95"
                data-testid="canvas-new-card-btn"
              >
                <Plus className="h-3.5 w-3.5 shrink-0 stroke-[2.5]" />
                <span>卡片</span>
              </button>

              <button
                type="button"
                title={
                  coloredZoneCount >= MAX_CANVAS_ZONES
                    ? `已达到 ${MAX_CANVAS_ZONES} 个彩色思考分区上限（每个分区颜色唯一）`
                    : `新建思考分区（自动分配唯一颜色，剩余 ${MAX_CANVAS_ZONES - coloredZoneCount} 色）`
                }
                onClick={handleCreateZoneAtCenter}
                className={`inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition active:scale-95 ${
                  coloredZoneCount >= MAX_CANVAS_ZONES
                    ? 'text-[var(--text-muted)] opacity-55'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]'
                }`}
                data-testid="canvas-new-zone-btn"
              >
                <SquareDashed className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="hidden sm:inline">分区框</span>
              </button>
            </>
          )}

          <button
            type="button"
            title="开启画布自动漫游轮播（自动推近高亮、巡游双链）"
            onClick={() => startTour()}
            disabled={tourEligibleIds.length === 0}
            className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)] active:scale-95 disabled:opacity-40"
            data-testid="canvas-tour-start-btn"
          >
            <Play className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <span className="hidden sm:inline">轮播</span>
          </button>

          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />

          {/* Tightly Grouped Fit-View Icon + Editable Zoom Percentage */}
          <div className="inline-flex items-center">
            <button
              type="button"
              title="缩放并居中适应画布"
              aria-label="居中适应画布"
              onClick={handleFitView}
              className="flex h-8 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:scale-95"
              data-testid="canvas-fit-btn"
            >
              <Crosshair className="h-3.5 w-3.5" />
            </button>

            {editingZoom ? (
              <div className="ml-0.5 inline-flex h-7 items-center rounded-full border border-[var(--accent)] bg-[var(--bg-card-subtle)] px-1.5">
                <input
                  ref={zoomInputRef}
                  type="text"
                  inputMode="numeric"
                  aria-label="输入画布缩放百分比"
                  value={zoomDraft}
                  onChange={(e) => setZoomDraft(e.target.value.replace(/[^\d.]/g, '').slice(0, 4))}
                  onBlur={commitZoomDraft}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitZoomDraft();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setZoomDraft(String(zoomPercent));
                      setEditingZoom(false);
                    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      const base = Number(zoomDraft) || zoomPercent;
                      const step = e.key === 'ArrowUp' ? 5 : -5;
                      const next = Math.max(
                        MIN_ZOOM_PERCENT,
                        Math.min(MAX_ZOOM_PERCENT, Math.round(base + step))
                      );
                      setZoomDraft(String(next));
                      applyZoomPercent(next);
                    }
                  }}
                  className="w-8 bg-transparent text-center text-[11.5px] font-semibold tabular-nums text-[var(--text-primary)] outline-none"
                  data-testid="canvas-zoom-input"
                />
                <span className="text-[11px] font-medium text-[var(--text-muted)]">%</span>
              </div>
            ) : (
              <button
                type="button"
                title={`点击输入缩放比例（${MIN_ZOOM_PERCENT}% ~ ${MAX_ZOOM_PERCENT}%）`}
                onClick={() => {
                  setZoomDraft(String(zoomPercent));
                  setEditingZoom(true);
                }}
                className="inline-flex h-8 items-center justify-center rounded-full pr-2 pl-1 text-[11.5px] font-medium tabular-nums text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:scale-95"
                data-testid="canvas-zoom-btn"
              >
                {zoomPercent}%
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const ThinkingCanvas = memo(ThinkingCanvasInner);
