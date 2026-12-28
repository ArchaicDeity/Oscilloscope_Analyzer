import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BhPoint } from '@/lib/models/workspace';

interface BhCurvePaneProps {
  points: BhPoint[];
  currentTraceLabel: string;
  voltageTraceLabel: string;
  color: string;
}

interface PaneSize {
  width: number;
  height: number;
}

interface ProjectedPoint {
  x: number;
  y: number;
  hAmpPerMeter: number;
  bTesla: number;
}

interface HoverState {
  x: number;
  y: number;
  hAmpPerMeter: number;
  bTesla: number;
}

const PADDING = { top: 16, right: 18, bottom: 34, left: 62 };
const MIN_WIDTH = 220;
const MIN_HEIGHT = 220;

function useElementSize<T extends HTMLElement>(ref: React.RefObject<T | null>) {
  const [size, setSize] = useState<PaneSize>({ width: 0, height: 0 });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const update = () => {
      const bounds = element.getBoundingClientRect();
      setSize((current) => {
        const next = { width: Math.round(bounds.width), height: Math.round(bounds.height) };
        return current.width === next.width && current.height === next.height ? current : next;
      });
    };

    update();
    const observer = new ResizeObserver(() => update());
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}

function formatValue(value: number) {
  const absolute = Math.abs(value);
  if (absolute >= 1000) return value.toFixed(0);
  if (absolute >= 100) return value.toFixed(1);
  if (absolute >= 10) return value.toFixed(2);
  return value.toFixed(4);
}

function buildExtent(points: BhPoint[], axis: 'hAmpPerMeter' | 'bTesla') {
  if (points.length === 0) return { min: -1, max: 1 };

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    const value = point[axis];
    if (value < min) min = value;
    if (value > max) max = value;
  }

  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { min: -1, max: 1 };
  }

  if (Math.abs(max - min) < 1e-9) {
    const padding = Math.abs(max || 1) * 0.1 || 1;
    return { min: Math.min(min - padding, 0), max: Math.max(max + padding, 0) };
  }

  const padding = (max - min) * 0.08;
  return {
    min: Math.min(min - padding, 0),
    max: Math.max(max + padding, 0)
  };
}

function ticks(min: number, max: number, count: number) {
  return Array.from({ length: count }, (_, index) => min + ((max - min) * index) / (count - 1));
}

function projectX(value: number, min: number, max: number, left: number, width: number) {
  return left + ((value - min) / (max - min || 1)) * width;
}

function projectY(value: number, min: number, max: number, top: number, height: number) {
  return top + ((max - value) / (max - min || 1)) * height;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

const BhCurvePane: React.FC<BhCurvePaneProps> = ({
  points,
  currentTraceLabel,
  voltageTraceLabel,
  color
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverFrameRef = useRef<number | null>(null);
  const size = useElementSize(containerRef);
  const [hoverState, setHoverState] = useState<HoverState | null>(null);

  const extents = useMemo(
    () => ({
      h: buildExtent(points, 'hAmpPerMeter'),
      b: buildExtent(points, 'bTesla'),
    }),
    [points]
  );

  const projectedPoints = useMemo<ProjectedPoint[]>(() => {
    if (size.width < MIN_WIDTH || size.height < MIN_HEIGHT || points.length === 0) {
      return [];
    }

    const plotLeft = PADDING.left;
    const plotTop = PADDING.top;
    const plotWidth = Math.max(1, size.width - PADDING.left - PADDING.right);
    const plotHeight = Math.max(1, size.height - PADDING.top - PADDING.bottom);

    return points.map((point) => ({
      ...point,
      x: projectX(point.hAmpPerMeter, extents.h.min, extents.h.max, plotLeft, plotWidth),
      y: projectY(point.bTesla, extents.b.min, extents.b.max, plotTop, plotHeight)
    }));
  }, [extents.b.max, extents.b.min, extents.h.max, extents.h.min, points, size.height, size.width]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width < MIN_WIDTH || size.height < MIN_HEIGHT || points.length === 0) return;

    const context = canvas.getContext('2d');
    if (!context) return;

    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);

    const plotLeft = PADDING.left;
    const plotTop = PADDING.top;
    const plotWidth = Math.max(1, size.width - PADDING.left - PADDING.right);
    const plotHeight = Math.max(1, size.height - PADDING.top - PADDING.bottom);
    const xTicks = ticks(extents.h.min, extents.h.max, 5);
    const yTicks = ticks(extents.b.min, extents.b.max, 5);
    const axisColor = '#c7ccd6';
    const gridColor = '#d6dae2';
    const textColor = '#5f6675';
    const cursorColor = '#2c8b95';

    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size.width, size.height);

    context.font = '10px Consolas, "IBM Plex Mono", monospace';
    context.lineWidth = 1;
    context.textAlign = 'right';
    context.textBaseline = 'middle';

    for (const tick of yTicks) {
      const y = projectY(tick, extents.b.min, extents.b.max, plotTop, plotHeight);
      context.strokeStyle = gridColor;
      context.beginPath();
      context.moveTo(plotLeft, y);
      context.lineTo(plotLeft + plotWidth, y);
      context.stroke();
      context.fillStyle = textColor;
      context.fillText(formatValue(tick), plotLeft - 8, y);
    }

    context.textAlign = 'center';
    context.textBaseline = 'top';
    for (const tick of xTicks) {
      const x = projectX(tick, extents.h.min, extents.h.max, plotLeft, plotWidth);
      context.strokeStyle = gridColor;
      context.beginPath();
      context.moveTo(x, plotTop);
      context.lineTo(x, plotTop + plotHeight);
      context.stroke();
      context.fillStyle = textColor;
      context.fillText(formatValue(tick), x, plotTop + plotHeight + 6);
    }

    const zeroX = projectX(0, extents.h.min, extents.h.max, plotLeft, plotWidth);
    const zeroY = projectY(0, extents.b.min, extents.b.max, plotTop, plotHeight);
    context.strokeStyle = axisColor;
    context.strokeRect(plotLeft, plotTop, plotWidth, plotHeight);
    context.beginPath();
    context.moveTo(zeroX, plotTop);
    context.lineTo(zeroX, plotTop + plotHeight);
    context.moveTo(plotLeft, zeroY);
    context.lineTo(plotLeft + plotWidth, zeroY);
    context.stroke();

    context.save();
    context.beginPath();
    context.rect(plotLeft, plotTop, plotWidth, plotHeight);
    context.clip();

    context.strokeStyle = color;
    context.lineWidth = 1.5;
    context.beginPath();
    projectedPoints.forEach((point, index) => {
      if (index === 0) context.moveTo(point.x, point.y);
      else context.lineTo(point.x, point.y);
    });
    context.stroke();

    if (hoverState) {
      context.strokeStyle = cursorColor;
      context.setLineDash([4, 4]);
      context.beginPath();
      context.moveTo(hoverState.x, plotTop);
      context.lineTo(hoverState.x, plotTop + plotHeight);
      context.moveTo(plotLeft, hoverState.y);
      context.lineTo(plotLeft + plotWidth, hoverState.y);
      context.stroke();
      context.setLineDash([]);

      context.fillStyle = color;
      context.beginPath();
      context.arc(hoverState.x, hoverState.y, 3.25, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = '#ffffff';
      context.lineWidth = 1;
      context.stroke();
    }

    context.restore();

    context.fillStyle = textColor;
    context.textAlign = 'center';
    context.textBaseline = 'bottom';
    context.fillText('H (A/m)', plotLeft + plotWidth / 2, size.height - 4);
    context.save();
    context.translate(14, plotTop + plotHeight / 2);
    context.rotate(-Math.PI / 2);
    context.textBaseline = 'top';
    context.fillText('B (T)', 0, 0);
    context.restore();
  }, [color, extents.b.max, extents.b.min, extents.h.max, extents.h.min, hoverState, points.length, projectedPoints, size.height, size.width]);

  useEffect(() => () => {
    if (hoverFrameRef.current !== null) {
      cancelAnimationFrame(hoverFrameRef.current);
    }
  }, []);

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (projectedPoints.length === 0) {
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();
    const localX = event.clientX - bounds.left;
    const localY = event.clientY - bounds.top;
    const plotLeft = PADDING.left;
    const plotTop = PADDING.top;
    const plotWidth = Math.max(1, size.width - PADDING.left - PADDING.right);
    const plotHeight = Math.max(1, size.height - PADDING.top - PADDING.bottom);

    const clampedX = clamp(localX, plotLeft, plotLeft + plotWidth);
    const clampedY = clamp(localY, plotTop, plotTop + plotHeight);

    let bestPoint = projectedPoints[0];
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const point of projectedPoints) {
      const dx = point.x - clampedX;
      const dy = point.y - clampedY;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestPoint = point;
      }
    }

    if (hoverFrameRef.current !== null) {
      cancelAnimationFrame(hoverFrameRef.current);
    }

    hoverFrameRef.current = requestAnimationFrame(() => {
      setHoverState({
        x: bestPoint.x,
        y: bestPoint.y,
        hAmpPerMeter: bestPoint.hAmpPerMeter,
        bTesla: bestPoint.bTesla
      });
    });
  };

  const handlePointerLeave = () => {
    if (hoverFrameRef.current !== null) {
      cancelAnimationFrame(hoverFrameRef.current);
      hoverFrameRef.current = null;
    }
    setHoverState(null);
  };

  return (
    <div className="relative isolate shrink-0 overflow-hidden border-t border-border bg-surface-0">
      <div className="flex items-center justify-between px-3 py-1 bg-surface-1/50 border-b border-border gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">B-H Curve</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] font-mono text-muted-foreground">
            <span className="truncate">X = H from {currentTraceLabel} (A/m)</span>
            <span className="truncate">Y = B from integrated {voltageTraceLabel} (T)</span>
          </div>
        </div>
      </div>
      <div className="px-2 py-2">
        <div
          ref={containerRef}
          className="relative h-[320px] w-full overflow-hidden"
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
        >
          {points.length > 0 ? (
            <>
              <canvas ref={canvasRef} className="block h-full w-full rounded-sm border border-border/70 bg-white" />
              {hoverState && (
                <div className="pointer-events-none absolute right-4 top-4 rounded border border-border bg-surface-1/95 px-3 py-2 shadow-lg backdrop-blur-sm">
                  <div className="text-[10px] font-mono text-muted-foreground">B-H sample</div>
                  <div className="mt-1 space-y-1 text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                      <span className="text-secondary-foreground">X = H</span>
                      <span className="font-mono text-foreground">{formatValue(hoverState.hAmpPerMeter)} A/m</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                      <span className="text-secondary-foreground">Y = B</span>
                      <span className="font-mono text-foreground">{formatValue(hoverState.bTesla)} T</span>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="h-full flex items-center justify-center rounded-sm border border-border bg-white">
              <span className="text-xs text-muted-foreground">No B-H loop points available</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default React.memo(BhCurvePane);
