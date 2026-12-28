import React from 'react';
import { CheckCircle, AlertTriangle, Eye, Clock, Waves } from 'lucide-react';
import type { AnalysisView } from '@/lib/models/workspace';
import type { CaptureFile } from '@/lib/uiModels';

interface StatusBarProps {
  capture: CaptureFile | null;
  timeRange: [number, number] | null;
  visibleTraceCount: number;
  sessionRestored: boolean;
  exportMessage: string | null;
  analysisView: AnalysisView | null;
}

const formatTime = (t: number) => {
  if (t < 0.001) return `${(t * 1e6).toFixed(0)}us`;
  if (t < 1) return `${(t * 1000).toFixed(2)}ms`;
  return `${t.toFixed(4)}s`;
};

const formatAnalysisMode = (analysisView: AnalysisView | null) => {
  if (!analysisView) {
    return 'Raw';
  }

  const parts = [
    analysisView.mode === 'raw'
      ? 'Raw'
      : `Smooth ${analysisView.smoothingWindowPoints ?? 11}pt`
  ];

  if (analysisView.centeringEnabled) {
    parts.push('Centered');
  }

  return parts.join(' + ');
};

const StatusBar: React.FC<StatusBarProps> = ({
  capture,
  timeRange,
  visibleTraceCount,
  sessionRestored,
  exportMessage,
  analysisView,
}) => {
  return (
    <div className="h-6 bg-surface-1 border-t border-border flex items-center px-3 gap-4 text-[10px] shrink-0 overflow-x-auto">
      <div className="status-indicator shrink-0">
        {capture ? (
          capture.parseStatus === 'ok' ? (
            <><CheckCircle className="w-3 h-3 text-status-ok" /><span className="text-status-ok">Parsed OK</span></>
          ) : (
            <><AlertTriangle className="w-3 h-3 text-status-warn" /><span className="text-status-warn">Warnings</span></>
          )
        ) : (
          <span className="text-muted-foreground">No file loaded</span>
        )}
      </div>

      {capture && (
        <span className="font-mono text-secondary-foreground truncate max-w-[200px] shrink-0">
          {capture.fileName}
        </span>
      )}

      {timeRange && (
        <span className="font-mono text-muted-foreground shrink-0">
          {formatTime(timeRange[0])}{' -> '}{formatTime(timeRange[1])}
        </span>
      )}

      <div className="status-indicator shrink-0">
        <Eye className="w-3 h-3 text-muted-foreground" />
        <span className="text-muted-foreground">{visibleTraceCount} traces</span>
      </div>

      {capture && (
        <div className="status-indicator shrink-0">
          <Waves className="w-3 h-3 text-status-info" />
          <span className="text-status-info">{formatAnalysisMode(analysisView)}</span>
        </div>
      )}

      <div className="flex-1" />

      {exportMessage && (
        <span className="text-status-ok font-mono shrink-0">{exportMessage}</span>
      )}

      {sessionRestored && (
        <div className="status-indicator shrink-0">
          <Clock className="w-3 h-3 text-status-info" />
          <span className="text-status-info">Session restored</span>
        </div>
      )}
    </div>
  );
};

export default React.memo(StatusBar);
