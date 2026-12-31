import React, { memo, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { ResolvedLinkEdge } from '@/core/treeRules';
import {
  CANVAS_CARD_ESTIMATED_HEIGHT,
  CANVAS_CARD_WIDTH,
  computeBezierLinkGeometry,
} from '@/core/canvasLayout';

interface CanvasLinksLayerProps {
  edges: readonly ResolvedLinkEdge[];
  positionByCardId: ReadonlyMap<string, { x: number; y: number }>;
  heightByCardId: ReadonlyMap<string, number>;
  heightRevision?: number;
  matchedCardIdSet: ReadonlySet<string> | null;
  selectedEdgeId: string | null;
  tourFocusCardId?: string | null;
  tourFocusColor?: string | null;
  locked: boolean;
  pathRefs: React.MutableRefObject<Map<string, { visible: SVGPathElement | null; hit: SVGPathElement | null }>>;
  draftPathRef: React.RefObject<SVGPathElement | null>;
  onSelectEdge: (edgeId: string | null) => void;
  onDisconnectEdge: (edge: ResolvedLinkEdge) => void;
}

const CanvasLinksLayerInner: React.FC<CanvasLinksLayerProps> = ({
  edges,
  positionByCardId,
  heightByCardId,
  heightRevision = 0,
  matchedCardIdSet,
  selectedEdgeId,
  tourFocusCardId = null,
  tourFocusColor = null,
  locked,
  pathRefs,
  draftPathRef,
  onSelectEdge,
  onDisconnectEdge,
}) => {
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  useEffect(() => {
    if (locked) setHoveredEdgeId(null);
  }, [locked]);

  const computedEdges = useMemo(() => {
    void heightRevision;
    const items: {
      edge: ResolvedLinkEdge;
      geom: ReturnType<typeof computeBezierLinkGeometry>;
    }[] = [];
    for (let i = 0; i < edges.length; i += 1) {
      const edge = edges[i];
      const posA = positionByCardId.get(edge.sourceId);
      const posB = positionByCardId.get(edge.targetId);
      if (!posA || !posB) continue;
      const rectA = {
        x: posA.x,
        y: posA.y,
        width: CANVAS_CARD_WIDTH,
        height: heightByCardId.get(edge.sourceId) ?? CANVAS_CARD_ESTIMATED_HEIGHT,
      };
      const rectB = {
        x: posB.x,
        y: posB.y,
        width: CANVAS_CARD_WIDTH,
        height: heightByCardId.get(edge.targetId) ?? CANVAS_CARD_ESTIMATED_HEIGHT,
      };
      items.push({ edge, geom: computeBezierLinkGeometry(rectA, rectB) });
    }
    return items;
  }, [edges, positionByCardId, heightByCardId, heightRevision]);

  const selectedEdgeItem = useMemo(
    () =>
      selectedEdgeId
        ? (computedEdges.find((item) => item.edge.id === selectedEdgeId) ?? null)
        : null,
    [computedEdges, selectedEdgeId]
  );

  return (
    <>
      <svg
        className="pointer-events-none absolute top-0 left-0 h-1 w-1 overflow-visible"
        aria-hidden="true"
        data-testid="canvas-links-svg"
      >
        {computedEdges.map(({ edge, geom }) => {
          const isSelected = !locked && !tourFocusCardId && selectedEdgeId === edge.id;
          const isHovered = !locked && !tourFocusCardId && hoveredEdgeId === edge.id;
          const isTourConnected = Boolean(
            tourFocusCardId &&
              (edge.sourceId === tourFocusCardId || edge.targetId === tourFocusCardId)
          );
          const isActive = isSelected || isHovered || isTourConnected;
          const edgeAccent = isTourConnected ? (tourFocusColor ?? 'var(--accent)') : 'var(--accent)';

          let groupOpacity = 1;
          if (tourFocusCardId) {
            groupOpacity = isTourConnected ? 0.92 : 0.14;
          } else if (
            matchedCardIdSet &&
            (!matchedCardIdSet.has(edge.sourceId) || !matchedCardIdSet.has(edge.targetId))
          ) {
            groupOpacity = 0.14;
          }

          return (
            <g key={edge.id} style={{ opacity: groupOpacity, transition: 'opacity 260ms' }}>
              {/* Wide transparent hit path for effortless hovering & clicking */}
              {!locked && !tourFocusCardId && (
                <path
                  ref={(el) => {
                    const entry = pathRefs.current.get(edge.id) ?? { visible: null, hit: null };
                    entry.hit = el;
                    pathRefs.current.set(edge.id, entry);
                  }}
                  d={geom.path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={20}
                  className="pointer-events-auto cursor-pointer"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerEnter={() => setHoveredEdgeId(edge.id)}
                  onPointerLeave={() =>
                    setHoveredEdgeId((prev) => (prev === edge.id ? null : prev))
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectEdge(edge.id);
                  }}
                  data-testid={`canvas-edge-${edge.id}`}
                />
              )}

              {/* Soft glow halo when hovered, selected, or connected to the tour-focused card */}
              {isActive && (
                <path
                  d={geom.path}
                  fill="none"
                  stroke={edgeAccent}
                  strokeWidth={isSelected ? 10 : 7}
                  strokeOpacity={isSelected ? 0.2 : isTourConnected ? 0.16 : 0.12}
                  strokeLinecap="round"
                />
              )}

              {/* Visible smooth cubic Bezier curve */}
              <path
                ref={(el) => {
                  const entry = pathRefs.current.get(edge.id) ?? { visible: null, hit: null };
                  entry.visible = el;
                  pathRefs.current.set(edge.id, entry);
                }}
                d={geom.path}
                fill="none"
                stroke={isActive ? edgeAccent : 'var(--border-strong)'}
                strokeWidth={isSelected ? 2.8 : isTourConnected ? 2.5 : isHovered ? 2.4 : 1.9}
                strokeDasharray={edge.source === 'wiki' ? '5 5' : undefined}
                strokeLinecap="round"
              />

              {/* Endpoint anchor dots when selected so the connected card pair is crystal clear */}
              {isSelected && (
                <>
                  <circle
                    cx={geom.start.x}
                    cy={geom.start.y}
                    r={4}
                    fill="var(--accent)"
                    stroke="var(--bg-card)"
                    strokeWidth={1.8}
                  />
                  <circle
                    cx={geom.end.x}
                    cy={geom.end.y}
                    r={4}
                    fill="var(--accent)"
                    stroke="var(--bg-card)"
                    strokeWidth={1.8}
                  />
                </>
              )}
            </g>
          );
        })}

        {/* Live Elastic Draft Link Path (mutated directly via ref during handle drag -> 0 re-renders) */}
        <path
          ref={draftPathRef}
          d=""
          fill="none"
          stroke="var(--accent)"
          strokeWidth={2.4}
          strokeDasharray="6 4"
          strokeLinecap="round"
          style={{ display: 'none' }}
          data-testid="canvas-draft-link-path"
        />
      </svg>

      {/* Static left/top wrapper isolates centering from inner button hover:scale so it never jumps */}
      {selectedEdgeItem && !locked && !tourFocusCardId && (
        <div
          style={{
            left: `${selectedEdgeItem.geom.midX}px`,
            top: `${selectedEdgeItem.geom.midY}px`,
          }}
          className="absolute z-30 -translate-x-1/2 -translate-y-1/2"
        >
          <button
            type="button"
            title="断开双链 (Delete)"
            aria-label="断开双链"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const target = selectedEdgeItem.edge;
              setHoveredEdgeId(null);
              onSelectEdge(null);
              onDisconnectEdge(target);
            }}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-[var(--danger-border)] bg-[var(--bg-card)] text-[var(--danger-text)] shadow-md transition-[scale,background-color,color,border-color] duration-150 hover:scale-110 hover:border-[var(--danger-text)] hover:bg-[var(--danger-text)] hover:text-white active:scale-95"
            data-testid="canvas-edge-disconnect-btn"
          >
            <X className="h-3.5 w-3.5 stroke-[2.4]" />
          </button>
        </div>
      )}
    </>
  );
};

export const CanvasLinksLayer = memo(CanvasLinksLayerInner);
