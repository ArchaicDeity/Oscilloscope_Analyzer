import React from 'react';
import { Upload, FileText, FileSpreadsheet } from 'lucide-react';

interface EmptyStateProps {
  onImport: () => void;
  supportedExtensions: string[];
}

const EmptyState: React.FC<EmptyStateProps> = ({ onImport, supportedExtensions }) => {
  return (
    <div className="flex-1 flex items-center justify-center bg-surface-0">
      <div className="max-w-md text-center">
        <div
          onClick={onImport}
          className="border-2 border-dashed border-border rounded-lg p-10 cursor-pointer
                     hover:border-primary/40 hover:bg-primary/5 transition-all duration-200 group"
        >
          <div className="w-12 h-12 mx-auto mb-4 rounded-lg bg-surface-2 border border-border
                          flex items-center justify-center group-hover:border-primary/30 transition-colors">
            <Upload className="w-6 h-6 text-muted-foreground group-hover:text-primary transition-colors" />
          </div>
          <h2 className="text-sm font-semibold text-foreground mb-1">
            Import Oscilloscope Captures
          </h2>
          <p className="text-xs text-muted-foreground mb-4 leading-relaxed">
            Drop exported capture files here or click to browse.
            <br />
            Analyze voltage, current, and power waveforms offline.
          </p>

          <button className="toolbar-btn mx-auto text-xs">
            <Upload className="w-3.5 h-3.5" />
            Import {supportedExtensions.map((extension) => extension.toUpperCase()).join(' / ')} Files
          </button>
        </div>

        <div className="mt-6 flex items-center justify-center gap-4">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>.csv</span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <FileText className="w-3.5 h-3.5" />
            <span>.txt</span>
          </div>
        </div>

        <p className="mt-4 text-[10px] text-muted-foreground/60 leading-relaxed">
          Supported exports: TiePie ASCII and generic delimited oscilloscope tables
        </p>
      </div>
    </div>
  );
};

export default React.memo(EmptyState);

