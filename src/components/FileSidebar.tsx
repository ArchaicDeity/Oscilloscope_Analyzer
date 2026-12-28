import React from 'react';
import { FileText, FileSpreadsheet, AlertTriangle, CheckCircle, XCircle, Clock } from 'lucide-react';
import type { CaptureFile } from '@/lib/uiModels';
import { cn } from '@/lib/utils';

interface FileSidebarProps {
  captures: CaptureFile[];
  activeId: string | null;
  onSelect: (id: string) => void;
  sessionInfo?: { lastOpened: string; captureCount: number; restored: boolean };
}

const statusIcon = (s: CaptureFile['parseStatus']) => {
  switch (s) {
    case 'ok': return <CheckCircle className="w-3 h-3 text-status-ok" />;
    case 'warning': return <AlertTriangle className="w-3 h-3 text-status-warn" />;
    case 'error': return <XCircle className="w-3 h-3 text-status-error" />;
  }
};

const fileIcon = (t: CaptureFile['fileType']) =>
  t === 'csv'
    ? <FileSpreadsheet className="w-3.5 h-3.5 text-muted-foreground" />
    : <FileText className="w-3.5 h-3.5 text-muted-foreground" />;

const formatDuration = (d: number) => {
  if (d < 0.001) return `${(d * 1e6).toFixed(0)} us`;
  if (d < 1) return `${(d * 1000).toFixed(1)} ms`;
  return `${d.toFixed(2)} s`;
};

const FileSidebar: React.FC<FileSidebarProps> = ({ captures, activeId, onSelect, sessionInfo }) => {
  return (
    <div className="h-full flex flex-col bg-surface-1 overflow-hidden">
      {sessionInfo && (
        <div className="px-3 py-2 border-b border-border">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1">Session</div>
          <div className="flex items-center gap-1.5 text-[11px] text-secondary-foreground">
            <Clock className="w-3 h-3" />
            <span>{sessionInfo.lastOpened}</span>
          </div>
          <div className="flex items-center justify-between mt-1">
            <span className="text-[11px] text-muted-foreground">{sessionInfo.captureCount} captures</span>
            {sessionInfo.restored && (
              <span className="text-[10px] text-status-ok font-mono">restored</span>
            )}
          </div>
        </div>
      )}

      <div className="panel-header">
        <span>Captures</span>
        <span className="text-[10px] font-mono text-muted-foreground">{captures.length}</span>
      </div>

      <div className="flex-1 overflow-y-auto">
        {captures.map((cap) => (
          <button
            key={cap.id}
            onClick={() => onSelect(cap.id)}
            className={cn(
              "w-full text-left px-3 py-2.5 border-b border-border transition-colors duration-100",
              activeId === cap.id
                ? "bg-primary/10 border-l-2 border-l-primary"
                : "hover:bg-surface-2 border-l-2 border-l-transparent"
            )}
          >
            <div className="flex items-center gap-1.5 mb-1">
              {fileIcon(cap.fileType)}
              <span className="text-xs font-medium text-foreground truncate flex-1">
                {cap.fileName}
              </span>
              {statusIcon(cap.parseStatus)}
            </div>
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground font-mono">
              <span>{cap.sampleCount.toLocaleString()} pts</span>
              <span>-</span>
              <span>{formatDuration(cap.duration)}</span>
              <span>-</span>
              <span>{cap.channels.length} ch</span>
            </div>
            {cap.warnings.length > 0 && (
              <div className="mt-1 flex items-center gap-1 text-[10px] text-status-warn">
                <AlertTriangle className="w-2.5 h-2.5" />
                {cap.warnings.length} warning{cap.warnings.length > 1 ? 's' : ''}
              </div>
            )}
          </button>
        ))}
      </div>
    </div>
  );
};

export default React.memo(FileSidebar);

