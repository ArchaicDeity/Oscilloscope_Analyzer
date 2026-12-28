import type { PlotPayload, PlotSeries, TraceRole } from "./models/workspace";

export const plotPalette = {
  voltage: "#d8b26a",
  current: "#7fb39b",
  power: "#c96b4b",
  auxiliary: "#8a8f96",
  unknown: "#a8a29a"
} as const;

export interface ValueRange {
  min: number;
  max: number;
}

export interface PlotScales {
  voltageRange: ValueRange;
  currentRange: ValueRange;
  powerRange: ValueRange;
}

export function extent(values: number[]): ValueRange {
  if (values.length === 0) {
    return { min: -1, max: 1 };
  }

  const range = values.reduce(
    (result, value) => ({ min: Math.min(result.min, value), max: Math.max(result.max, value) }),
    { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY }
  );

  if (range.min === range.max) {
    const padding = Math.abs(range.min || 1) * 0.05;
    return { min: range.min - padding, max: range.max + padding };
  }

  return range;
}

export function buildPlotScales(payload: PlotPayload): PlotScales {
  const voltageValues = payload.series
    .filter((series) => series.role === "voltage" || series.role === "auxiliary" || series.role === "unknown")
    .flatMap((series) => series.points.map((point) => point.value));
  const currentValues = payload.series
    .filter((series) => series.role === "current")
    .flatMap((series) => series.points.map((point) => point.value));
  const powerValues = payload.series
    .filter((series) => series.role === "power")
    .flatMap((series) => series.points.map((point) => point.value));

  return {
    voltageRange: extent(voltageValues),
    currentRange: extent(currentValues),
    powerRange: extent(powerValues)
  };
}

export function colorForSeries(series: PlotSeries, colorOverrides: Record<string, string>) {
  return colorOverrides[series.traceId] ?? plotPalette[series.role];
}

export function valueRangeForRole(role: TraceRole, scales: PlotScales) {
  if (role === "current") {
    return scales.currentRange;
  }
  if (role === "power") {
    return scales.powerRange;
  }
  return scales.voltageRange;
}

export function valueRangeForSeries(series: PlotSeries, scales: PlotScales) {
  return valueRangeForRole(series.role, scales);
}

export function pathForSeries(
  series: PlotSeries,
  width: number,
  height: number,
  minTime: number,
  maxTime: number,
  valueRange: ValueRange
) {
  const timeSpan = Math.max(maxTime - minTime, Number.EPSILON);
  const valueSpan = Math.max(valueRange.max - valueRange.min, Number.EPSILON);

  return series.points
    .map((point, index) => {
      const x = ((point.timeSeconds - minTime) / timeSpan) * width;
      const y = height - ((point.value - valueRange.min) / valueSpan) * height;
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

interface PaneDefinition {
  title: string;
  roles: TraceRole[];
  height: number;
}

const svgPanes: PaneDefinition[] = [
  { title: "Voltage / Auxiliary", roles: ["voltage", "auxiliary", "unknown"], height: 220 },
  { title: "Current", roles: ["current"], height: 220 },
  { title: "Power", roles: ["power"], height: 220 }
];

export function renderPlotSvg(payload: PlotPayload, colorOverrides: Record<string, string> = {}, width = 920) {
  const minTime = payload.timeRange.startSeconds;
  const maxTime = payload.timeRange.endSeconds;
  const scales = buildPlotScales(payload);
  const gridLines = [0.2, 0.4, 0.6, 0.8];
  const paneGap = 20;
  const totalHeight = svgPanes.reduce((sum, pane) => sum + pane.height, 0) + paneGap * (svgPanes.length - 1);

  const panes = svgPanes
    .map((pane, paneIndex) => {
      const yOffset = svgPanes.slice(0, paneIndex).reduce((sum, current) => sum + current.height, 0) + paneGap * paneIndex;
      const paneSeries = payload.series.filter((series) => pane.roles.includes(series.role));
      const range = pane.roles[0] === "current" ? scales.currentRange : pane.roles[0] === "power" ? scales.powerRange : scales.voltageRange;

      const horizontal = gridLines
        .map((ratio) => `<line x1="0" x2="${width}" y1="${(pane.height * ratio + yOffset).toFixed(2)}" y2="${(pane.height * ratio + yOffset).toFixed(2)}" stroke="rgba(48,56,66,0.14)" stroke-width="1"/>`)
        .join("");
      const vertical = gridLines
        .map((ratio) => `<line y1="${yOffset}" y2="${yOffset + pane.height}" x1="${(width * ratio).toFixed(2)}" x2="${(width * ratio).toFixed(2)}" stroke="rgba(48,56,66,0.14)" stroke-width="1"/>`)
        .join("");
      const paths = paneSeries
        .map((series) => {
          const d = pathForSeries(series, width, pane.height, minTime, maxTime, valueRangeForSeries(series, scales));
          return `<path d="${d}" transform="translate(0 ${yOffset})" fill="none" stroke="${colorForSeries(series, colorOverrides)}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
        })
        .join("");

      return `
  <g>
    <rect x="0" y="${yOffset}" width="${width}" height="${pane.height}" fill="#ffffff" stroke="#d7dbe1" stroke-width="1" rx="16"/>
    <text x="18" y="${yOffset + 24}" fill="#4b5563" font-size="14" font-family="Segoe UI, IBM Plex Sans, sans-serif">${pane.title}</text>
    <text x="${width - 18}" y="${yOffset + 24}" fill="#4b5563" font-size="14" text-anchor="end" font-family="Segoe UI, IBM Plex Sans, sans-serif">${range.min.toFixed(pane.roles[0] === "current" ? 6 : 3)} to ${range.max.toFixed(pane.roles[0] === "current" ? 6 : 3)} ${paneSeries[0]?.unit ?? ""}</text>
    ${horizontal}
    ${vertical}
    ${paths}
  </g>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalHeight}" width="${width}" height="${totalHeight}">
  <rect x="0" y="0" width="${width}" height="${totalHeight}" fill="#ffffff"/>
  ${panes}
</svg>`;
}


