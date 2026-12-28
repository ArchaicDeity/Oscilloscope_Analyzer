import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { TraceData } from '@/lib/uiModels';

interface WaveformPaneProps {
  title: string;
  unit: string;
  traces: TraceData[];
  timeRange: [number, number];
  maxPoints: number;
}

interface PaneSize {
  width: number;
  height: number;
}

interface PreparedTrace {
  id: string;
  name: string;
  unit: string;
  color: string;
  sampledPoints: TraceData['data'];
  minValue: number;
  maxValue: number;
}

interface HoverValue {
  traceId: string;
  traceName: string;
  value: number;
  unit: string;
  color: string;
}

interface HoverState {
  x: number;
  time: number;
  values: HoverValue[];
}

const CANVAS_PADDING = {
  top: 12,
  right: 14,
  bottom: 26,
  left: 58,
};
const MIN_CHART_WIDTH = 200;
const MIN_CHART_HEIGHT = 120;
const Y_TICK_COUNT = 5;
const X_TICK_COUNT = 6;

function formatTime(value: number) {
  if (Math.abs(value) < 0.001) return `${(value * 1e6).toFixed(0)}us`;
  if (Math.abs(value) < 1) return `${(value * 1000).toFixed(2)}ms`;
  return `${value.toFixed(4)}s`;
}

function formatValue(value: number, unit: string, range: number) {
  const absoluteRange = Math.abs(range);
  let digits = 3;

  if (unit === 'V' && absoluteRange >= 25) {
    digits = 1;
  } else if (absoluteRange >= 100) {
    digits = 0;
  } else if (absoluteRange >= 10) {
    digits = 1;
  } else if (absoluteRange >= 1) {
    digits = 2;
  }

  return value.toFixed(digits);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function buildTickValues(min: number, max: number, count: number) {
  if (count <= 1 || !Number.isFinite(min) || !Number.isFinite(max)) {
    return [min];
  }

  const span = max - min;
  if (Math.abs(span) < 1e-12) {
    return [min];
  }

  return Array.from({ length: count }, (_, index) => min + (span * index) / (count - 1));
}

function decimatePoints(points: TraceData['data'], targetCount: number) {
  if (points.length <= targetCount) {
    return points;
  }

  const lastIndex = points.length - 1;
  const result: TraceData['data'] = [];

  for (let step = 0; step < targetCount; step += 1) {
    const index = Math.round((step * lastIndex) / (targetCount - 1));
    if (result[result.length - 1] !== points[index]) {
      result.push(points[index]);
    }
  }

  if (result[result.length - 1] !== points[lastIndex]) {
    result.push(points[lastIndex]);
  }

  return result;
}

function lowerBound(points: TraceData['data'], targetTime: number) {
  let low = 0;
  let high = points.length;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid].time < targetTime) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  return low;
}

function slicePointsInRange(points: TraceData['data'], startTime: number, endTime: number) {
  if (points.length === 0) {
    return [];
  }

  const startIndex = Math.max(0, lowerBound(points, startTime) - 1);
  const endIndex = Math.min(points.length, lowerBound(points, endTime) + 1);
  return points.slice(startIndex, endIndex).filter((point) => point.time >= startTime && point.time <= endTime);
}

function valueExtent(points: TraceData['data']) {
  if (points.length === 0) {
    return { min: 0, max: 0 };
  }

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    if (point.value < min) min = point.value;
    if (point.value > max) max = point.value;
  }

  return { min, max };
}

function buildYAxisDomain(traces: PreparedTrace[]) {
  if (traces.length === 0) {
    return { min: -1, max: 1 };
  }

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  for (const trace of traces) {
    if (trace.minValue < min) min = trace.minValue;
    if (trace.maxValue > max) max = trace.maxValue;
  }

  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { min: -1, max: 1 };
  }

  if (Math.abs(max - min) < 1e-9) {
    const padding = Math.abs(max || 1) * 0.1 || 1;
    return { min: min - padding, max: max + padding };
  }

  const padding = (max - min) * 0.08;
  return {
    min: min - padding,
    max: max + padding,
  };
}

function timeToX(time: number, timeRange: [number, number], plotLeft: number, plotWidth: number) {
  const span = timeRange[1] - timeRange[0] || 1;
  return plotLeft + ((time - timeRange[0]) / span) * plotWidth;
}

function valueToY(value: number, min: number, max: number, plotTop: number, plotHeight: number) {
  const span = max - min || 1;
  return plotTop + ((max - value) / span) * plotHeight;
}

function findNearestPoint(points: TraceData['data'], targetTime: number) {
  if (points.length === 0) {
    return null;
  }

  const index = lowerBound(points, targetTime);
  if (index <= 0) {
    return points[0];
  }
  if (index >= points.length) {
    return points[points.length - 1];
  }

  const previous = points[index - 1];
  const next = points[index];
  return Math.abs(previous.time - targetTime) <= Math.abs(next.time - targetTime) ? previous : next;
}

function useElementSize<T extends HTMLElement>(ref: React.RefObject<T | null>) {
  const [size, setSize] = useState<PaneSize>({ width: 0, height: 0 });

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }

    const update = () => {
      const bounds = element.getBoundingClientRect();
      setSize((current) => {
        const next = {
          width: Math.round(bounds.width),
          height: Math.round(bounds.height),
        };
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

function cssHsl(variableName: string, fallback: string) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(variableName).trim();
  return raw ? `hsl(${raw})` : fallback;
}

const WaveformPane: React.FC<WaveformPaneProps> = ({
  title,
  unit,
  traces,
  timeRange,
  maxPoints,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverFrameRef = useRef<number | null>(null);
  const size = useElementSize(containerRef);
  const [hoverState, setHoverState] = useState<HoverState | null>(null);

  const visibleTraces = useMemo(() => traces.filter((trace) => trace.visible), [traces]);

  const preparedTraces = useMemo<PreparedTrace[]>(() => {
    if (visibleTraces.length === 0) {
      return [];
    }

    const pixelBudget = size.width > 0 ? Math.max(240, Math.floor(size.width * 1.5)) : maxPoints;
    const targetCount = Math.max(120, Math.min(maxPoints, pixelBudget));

    return visibleTraces
      .map((trace) => {
        const clipped = slicePointsInRange(trace.data, timeRange[0], timeRange[1]);
        if (clipped.length === 0) {
          return null;
        }

        const extent = valueExtent(clipped);
        return {
          id: trace.id,
          name: trace.name,
          unit: trace.unit,
          color: trace.color,
          sampledPoints: decimatePoints(clipped, targetCount),
          minValue: extent.min,
          maxValue: extent.max,
        };
      })
      .filter((trace): trace is PreparedTrace => trace !== null);
  }, [maxPoints, size.width, timeRange, visibleTraces]);

  const yDomain = useMemo(() => buildYAxisDomain(preparedTraces), [preparedTraces]);
  const valueRange = yDomain.max - yDomain.min;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width < MIN_CHART_WIDTH || size.height < MIN_CHART_HEIGHT) {
      return;
    }

    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }

    const devicePixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * devicePixelRatio);
    canvas.height = Math.round(size.height * devicePixelRatio);

    context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);

    const plotLeft = CANVAS_PADDING.left;
    const plotTop = CANVAS_PADDING.top;
    const plotWidth = Math.max(1, size.width - CANVAS_PADDING.left - CANVAS_PADDING.right);
    const plotHeight = Math.max(1, size.height - CANVAS_PADDING.top - CANVAS_PADDING.bottom);

    const colors = {
      paneBackground: '#ffffff',
      gridLine: cssHsl('--grid-line', '#d6dae2'),
      axisText: cssHsl('--grid-text', '#5f6675'),
      axisLine: cssHsl('--border', '#c7ccd6'),
      cursor: cssHsl('--primary', '#1aa7b8'),
    };

    context.fillStyle = colors.paneBackground;
    context.fillRect(0, 0, size.width, size.height);

    context.fillStyle = '#ffffff';
    context.fillRect(plotLeft, plotTop, plotWidth, plotHeight);

    const xTicks = buildTickValues(timeRange[0], timeRange[1], X_TICK_COUNT);
    const yTicks = buildTickValues(yDomain.min, yDomain.max, Y_TICK_COUNT);

    context.save();
    context.lineWidth = 1;
    context.font = '10px Consolas, "IBM Plex Mono", monospace';
    context.textBaseline = 'middle';

    for (const tick of yTicks) {
      const y = valueToY(tick, yDomain.min, yDomain.max, plotTop, plotHeight);
      context.strokeStyle = colors.gridLine;
      context.beginPath();
      context.moveTo(plotLeft, y);
      context.lineTo(plotLeft + plotWidth, y);
      context.stroke();

      context.fillStyle = colors.axisText;
      context.textAlign = 'right';
      context.fillText(formatValue(tick, unit, valueRange), plotLeft - 8, y);
    }

    for (const tick of xTicks) {
      const x = timeToX(tick, timeRange, plotLeft, plotWidth);
      context.strokeStyle = colors.gridLine;
      context.beginPath();
      context.moveTo(x, plotTop);
      context.lineTo(x, plotTop + plotHeight);
      context.stroke();

      context.fillStyle = colors.axisText;
      context.textAlign = 'center';
      context.textBaseline = 'top';
      context.fillText(formatTime(tick), x, plotTop + plotHeight + 6);
    }

    context.strokeStyle = colors.axisLine;
    context.strokeRect(plotLeft, plotTop, plotWidth, plotHeight);

    context.beginPath();
    context.rect(plotLeft, plotTop, plotWidth, plotHeight);
    context.clip();

    for (const trace of preparedTraces) {
      if (trace.sampledPoints.length === 0) {
        continue;
      }

      context.strokeStyle = trace.color;
      context.lineWidth = 1.35;
      context.beginPath();

      trace.sampledPoints.forEach((point, index) => {
        const x = timeToX(point.time, timeRange, plotLeft, plotWidth);
        const y = valueToY(point.value, yDomain.min, yDomain.max, plotTop, plotHeight);
        if (index === 0) {
          context.moveTo(x, y);
        } else {
          context.lineTo(x, y);
        }
      });

      context.stroke();
    }

    if (hoverState && hoverState.x >= plotLeft && hoverState.x <= plotLeft + plotWidth) {
      context.strokeStyle = colors.cursor;
      context.lineWidth = 1;
      context.setLineDash([4, 4]);
      context.beginPath();
      context.moveTo(hoverState.x, plotTop);
      context.lineTo(hoverState.x, plotTop + plotHeight);
      context.stroke();
      context.setLineDash([]);

      for (const value of hoverState.values) {
        const y = valueToY(value.value, yDomain.min, yDomain.max, plotTop, plotHeight);
        context.fillStyle = value.color;
        context.beginPath();
        context.arc(hoverState.x, y, 2.75, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = '#ffffff';
        context.lineWidth = 1;
        context.stroke();
      }
    }

    context.restore();
  }, [hoverState, preparedTraces, size.height, size.width, timeRange, unit, valueRange, yDomain.max, yDomain.min]);

  useEffect(() => () => {
    if (hoverFrameRef.current !== null) {
      cancelAnimationFrame(hoverFrameRef.current);
    }
  }, []);

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (preparedTraces.length === 0 || size.width < MIN_CHART_WIDTH || size.height < MIN_CHART_HEIGHT) {
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();
    const localX = event.clientX - bounds.left;
    const plotLeft = CANVAS_PADDING.left;
    const plotWidth = Math.max(1, size.width - CANVAS_PADDING.left - CANVAS_PADDING.right);
    const clampedX = clamp(localX, plotLeft, plotLeft + plotWidth);
    const ratio = clamp((clampedX - plotLeft) / plotWidth, 0, 1);
    const hoverTime = timeRange[0] + (timeRange[1] - timeRange[0]) * ratio;

    const values = visibleTraces
      .map((trace) => {
        const nearest = findNearestPoint(trace.data, hoverTime);
        if (!nearest || nearest.time < timeRange[0] || nearest.time > timeRange[1]) {
          return null;
        }
        return {
          traceId: trace.id,
          traceName: trace.name,
          value: nearest.value,
          unit: trace.unit,
          color: trace.color,
        };
      })
      .filter((value): value is HoverValue => value !== null);

    if (hoverFrameRef.current !== null) {
      cancelAnimationFrame(hoverFrameRef.current);
    }

    hoverFrameRef.current = requestAnimationFrame(() => {
      setHoverState({ x: clampedX, time: hoverTime, values });
    });
  };

  const handlePointerLeave = () => {
    if (hoverFrameRef.current !== null) {
      cancelAnimationFrame(hoverFrameRef.current);
      hoverFrameRef.current = null;
    }
    setHoverState(null);
  };

  if (visibleTraces.length === 0) {
    return (
      <div className="relative isolate shrink-0 h-[240px] min-h-[220px] overflow-hidden border-b border-border flex items-center justify-center">
        <span className="text-xs text-muted-foreground">No visible {title.toLowerCase()} traces</span>
      </div>
    );
  }

  return (
    <div className="relative isolate shrink-0 h-[240px] min-h-[220px] overflow-hidden border-b border-border flex flex-col">
      <div className="flex items-center justify-between px-3 py-1 bg-surface-1/50 border-b border-border gap-3">
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</span>
          <span className="text-[10px] font-mono text-muted-foreground">({unit})</span>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto min-w-0">
          {visibleTraces.map((trace) => (
            <div key={trace.id} className="flex items-center gap-1 shrink-0">
              <div className="w-3 h-0.5 rounded" style={{ backgroundColor: trace.color }} />
              <span className="text-[10px] font-mono text-muted-foreground">{trace.name}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-hidden p-1">
        <div
          ref={containerRef}
          className="relative h-full w-full overflow-hidden"
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
        >
          {preparedTraces.length > 0 ? (
            <>
              <canvas ref={canvasRef} className="block h-full w-full rounded-sm border border-border/70 bg-white" />
              {hoverState && hoverState.values.length > 0 && (
                <div className="pointer-events-none absolute right-4 top-4 rounded border border-border bg-surface-1/95 px-3 py-2 shadow-lg backdrop-blur-sm">
                  <div className="text-[10px] font-mono text-muted-foreground">t = {formatTime(hoverState.time)}</div>
                  <div className="mt-1 space-y-1">
                    {hoverState.values.map((value) => (
                      <div key={value.traceId} className="flex items-center gap-2 text-[11px]">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: value.color }} />
                        <span className="text-secondary-foreground">{value.traceName}</span>
                        <span className="font-mono text-foreground">
                          {formatValue(value.value, value.unit, valueRange)} {value.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="h-full flex items-center justify-center rounded-sm border border-border bg-white">
              <span className="text-xs text-muted-foreground">No samples in the selected time range</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default React.memo(WaveformPane);
