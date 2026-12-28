import React from 'react';
import {
  Upload, RotateCcw, Download, Search, Waves, Crosshair
} from 'lucide-react';
import type { AnalysisMode } from '@/lib/models/workspace';

interface ToolbarProps {
  hasCaptures: boolean;
  activeFileName: string | null;
  onImport: () => void;
  onRestoreSession: () => void;
  onExportSVG: () => void;
  maxPoints: number;
  onMaxPointsChange: (v: number) => void;
  onViewPreset: (preset: string) => void;
  traceFilter: string;
  onTraceFilterChange: (value: string) => void;
  analysisMode: AnalysisMode;
  smoothingWindowPoints: 11 | 31;
  centeringEnabled: boolean;
  onAnalysisModeChange: (mode: AnalysisMode) => void;
  onSmoothingWindowPointsChange: (windowPoints: 11 | 31) => void;
  onCenteringEnabledChange: (enabled: boolean) => void;
  showSmoothingAssist: boolean;
  onOpenSmoothingAssist: () => void;
  showCenteringAssist: boolean;
  onOpenCenteringAssist: () => void;
}

const Toolbar: React.FC<ToolbarProps> = ({
  hasCaptures,
  activeFileName,
  onImport,
  onRestoreSession,
  onExportSVG,
  maxPoints,
  onMaxPointsChange,
  onViewPreset,
  traceFilter,
  onTraceFilterChange,
  analysisMode,
  smoothingWindowPoints,
  centeringEnabled,
  onAnalysisModeChange,
  onSmoothingWindowPointsChange,
  onCenteringEnabledChange,
  showSmoothingAssist,
  onOpenSmoothingAssist,
  showCenteringAssist,
  onOpenCenteringAssist,
}) => {
  return (
    <div className="min-h-10 bg-surface-1 border-b border-border flex flex-wrap items-center px-2 py-1 gap-1 shrink-0">
      <button onClick={onImport} className="toolbar-btn">
        <Upload className="w-3.5 h-3.5" />
        Import Files
      </button>

      <button onClick={onRestoreSession} className="toolbar-btn">
        <RotateCcw className="w-3.5 h-3.5" />
        Restore Session
      </button>

      {hasCaptures && (
        <>
          <div className="w-px h-5 bg-border mx-1 shrink-0 hidden lg:block" />

          <button onClick={onExportSVG} className="toolbar-btn shrink-0">
            <Download className="w-3.5 h-3.5" />
            Export SVG
          </button>

          <div className="w-px h-5 bg-border mx-1 shrink-0 hidden xl:block" />

          <div className="flex items-center gap-0.5 shrink-0 rounded border border-border bg-surface-2 px-1.5 py-1">
            <span className="text-[10px] text-muted-foreground mr-1 uppercase tracking-wide">View</span>
            {['Full', '1st Half', 'Center', '2nd Half'].map((preset) => (
              <button key={preset} onClick={() => onViewPreset(preset)} className="toolbar-btn text-[10px] px-2 py-1 bg-transparent border-transparent hover:border-border">
                {preset}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 shrink-0 rounded border border-border bg-surface-2 px-1.5 py-1">
            <span className="text-[10px] text-muted-foreground uppercase tracking-wide">Signal</span>
            <button
              type="button"
              onClick={() => onAnalysisModeChange('raw')}
              className={`toolbar-btn text-[10px] px-2 py-1 ${analysisMode === 'raw' ? 'bg-surface-3 text-foreground' : 'bg-transparent border-transparent hover:border-border'}`}
            >
              Raw
            </button>
            <button
              type="button"
              onClick={() => onAnalysisModeChange('smoothed')}
              className={`toolbar-btn text-[10px] px-2 py-1 ${analysisMode === 'smoothed' ? 'bg-surface-3 text-foreground' : 'bg-transparent border-transparent hover:border-border'}`}
            >
              Smooth
            </button>
            <select
              value={smoothingWindowPoints}
              onChange={(event) => onSmoothingWindowPointsChange(Number(event.target.value) >= 31 ? 31 : 11)}
              className="toolbar-btn bg-surface-3 text-[10px] px-1.5 py-1 appearance-none cursor-pointer"
              disabled={analysisMode !== 'smoothed'}
            >
              <option value={11}>11 pt</option>
              <option value={31}>31 pt</option>
            </select>
            <button
              type="button"
              onClick={() => onCenteringEnabledChange(!centeringEnabled)}
              className={`toolbar-btn text-[10px] px-2 py-1 ${centeringEnabled ? 'bg-surface-3 text-foreground' : 'bg-transparent border-transparent hover:border-border'}`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              Center
            </button>
            {showSmoothingAssist && (
              <button onClick={onOpenSmoothingAssist} className="toolbar-btn text-[10px] px-2 py-1 shrink-0 bg-transparent border-transparent hover:border-border">
                <Waves className="w-3.5 h-3.5" />
                Smooth Assist
              </button>
            )}
            {showCenteringAssist && (
              <button onClick={onOpenCenteringAssist} className="toolbar-btn text-[10px] px-2 py-1 shrink-0 bg-transparent border-transparent hover:border-border">
                <Crosshair className="w-3.5 h-3.5" />
                Center Assist
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 rounded border border-border bg-surface-2 px-1.5 py-1">
            <span className="text-[10px] text-muted-foreground uppercase tracking-wide">Pts</span>
            <select
              value={maxPoints}
              onChange={(e) => onMaxPointsChange(Number(e.target.value))}
              className="toolbar-btn bg-surface-3 text-[10px] px-1.5 py-1 appearance-none cursor-pointer"
            >
              {[500, 900, 1000, 2000, 5000, 10000].map((n) => (
                <option key={n} value={n}>{n.toLocaleString()}</option>
              ))}
            </select>
          </div>
        </>
      )}

      <div className="flex-1 min-w-3" />

      {hasCaptures && (
        <div className="flex items-center gap-1 bg-surface-2 border border-border rounded px-2 py-1 shrink-0">
          <Search className="w-3 h-3 text-muted-foreground" />
          <input
            type="text"
            value={traceFilter}
            onChange={(e) => onTraceFilterChange(e.target.value)}
            placeholder="Jump to trace..."
            className="bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none w-28"
          />
        </div>
      )}

      {activeFileName && (
        <div className="max-w-[240px] truncate text-[10px] font-mono text-muted-foreground ml-1 shrink-0">
          {activeFileName}
        </div>
      )}
    </div>
  );
};

export default React.memo(Toolbar);
