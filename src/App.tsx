import React, {
  Suspense,
  lazy,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState
} from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import EmptyState from '@/components/EmptyState';
import ConditioningSuggestionDialog from '@/components/ConditioningSuggestionDialog';
import FileSidebar from '@/components/FileSidebar';
import StatusBar from '@/components/StatusBar';
import Toolbar from '@/components/Toolbar';
import {
  exportPlotSvg,
  getAnalysisPayload,
  getPlotPayload,
  getWorkspaceSnapshot,
  healthCheck,
  importFiles,
} from '@/lib/api/workspace';
import type {
  AnalysisMode,
  AnalysisPayload,
  FileAnalysisSummary,
  InterpretedTraceRole,
  MagneticAnalysisConfig,
  PlotPayload,
  PlotRequest,
  SignalTrace,
  TraceInterpretation,
  TraceRole,
} from '@/lib/models/workspace';
import {
  buildDefaultViewport,
  loadWorkspaceSession,
  saveWorkspaceSession,
  type FileViewportPreference,
  type TraceInterpretationPreference,
} from '@/lib/preferences';
import { plotPalette, renderPlotSvg } from '@/lib/plotSvg';
import type {
  CaptureFile,
  CurrentAnalysis,
  PairedAnalysis,
  TraceData,
  VoltageAnalysis,
  WarningMessage,
} from '@/lib/uiModels';
import { useWorkspaceStore } from '@/store/workspace';

const AnalysisInspector = lazy(() => import('@/components/AnalysisInspector'));
const WaveformWorkspace = lazy(() => import('@/components/WaveformWorkspace'));

type ViewportState = FileViewportPreference;

type SuggestionKind = 'smoothing' | 'centering' | 'magnetic' | null;

const presetMap = {
  Full: 'full',
  '1st Half': 'firstHalf',
  Center: 'centerHalf',
  '2nd Half': 'lastHalf'
} as const;

function buildViewportPreset(start: number, end: number, mode: 'full' | 'firstHalf' | 'lastHalf' | 'centerHalf') {
  const duration = end - start;
  if (duration <= 0) return { start, end };
  if (mode === 'full') return { start, end };
  if (mode === 'firstHalf') return { start, end: start + duration * 0.5 };
  if (mode === 'lastHalf') return { start: end - duration * 0.5, end };

  const span = duration * 0.5;
  const center = start + duration * 0.5;
  return {
    start: center - span * 0.5,
    end: center + span * 0.5
  };
}

function normalizeViewport(
  viewport: ViewportState | undefined,
  traceIds: string[],
  timeRange: { startSeconds: number; endSeconds: number } | null
): ViewportState {
  const base = buildDefaultViewport(
    timeRange ? timeRange.startSeconds.toString() : '',
    timeRange ? timeRange.endSeconds.toString() : '',
    traceIds
  );

  if (!viewport) {
    return base;
  }

  const visibleSet = new Set(traceIds);
  const sanitizedTraceIds = viewport.visibleTraceIds.filter((traceId) => visibleSet.has(traceId));

  return {
    startTimeInput: viewport.startTimeInput,
    endTimeInput: viewport.endTimeInput,
    maxPointsInput: viewport.maxPointsInput || '900',
    visibleTraceIds: sanitizedTraceIds.length > 0 ? sanitizedTraceIds : base.visibleTraceIds,
    hiddenDerivedTraceIds: viewport.hiddenDerivedTraceIds ?? [],
    traceInterpretationsById: Object.fromEntries(
      Object.entries(viewport.traceInterpretationsById ?? {}).map(([traceId, interpretation]) => [
        traceId,
        normalizeTraceInterpretation(interpretation)
      ])
    ),
    analysisMode: viewport.analysisMode === 'smoothed' ? 'smoothed' : 'raw',
    smoothingWindowPoints: viewport.smoothingWindowPoints === 31 ? 31 : 11,
    centeringEnabled: viewport.centeringEnabled ?? false,
    dismissedSmoothingSuggestion: viewport.dismissedSmoothingSuggestion ?? false,
    dismissedCenteringSuggestion: viewport.dismissedCenteringSuggestion ?? false,
    magneticAnalysisEnabled: viewport.magneticAnalysisEnabled ?? false,
    dismissedMagneticSuggestion: viewport.dismissedMagneticSuggestion ?? false,
    magneticConfig: {
      ...base.magneticConfig,
      ...(viewport.magneticConfig ?? {})
    }
  };
}

function colorForRole(role: TraceRole, traceId: string, colorOverrides: Record<string, string>) {
  return colorOverrides[traceId] ?? plotPalette[role];
}

function bhCurveColorKey(currentTraceId: string, voltageTraceId: string) {
  return `derived_bh::${currentTraceId}::${voltageTraceId}`;
}

function mapRole(role: TraceRole): TraceData['type'] {
  return role;
}

function defaultTraceInterpretation(): TraceInterpretationPreference {
  return {
    roleOverride: null,
    scaleFactor: 1
  };
}

function normalizeTraceInterpretation(interpretation: TraceInterpretationPreference | undefined): TraceInterpretationPreference {
  return {
    ...defaultTraceInterpretation(),
    ...(interpretation ?? {})
  };
}

function interpretedUnit(rawUnit: string, roleOverride: InterpretedTraceRole | null) {
  if (roleOverride === 'current') return 'A';
  if (roleOverride === 'voltage') return 'V';
  return rawUnit;
}

function applyTraceInterpretation(trace: SignalTrace, interpretation?: TraceInterpretationPreference): SignalTrace {
  const normalized = normalizeTraceInterpretation(interpretation);
  const scaleFactor = normalized.scaleFactor > 0 ? normalized.scaleFactor : 1;
  return {
    ...trace,
    role: normalized.roleOverride ?? trace.role,
    unit: interpretedUnit(trace.unit, normalized.roleOverride),
    minValue: trace.minValue * scaleFactor,
    maxValue: trace.maxValue * scaleFactor
  };
}

function magneticCandidateTraces<T extends { role: TraceRole }>(traces: T[]) {
  return traces.filter((trace) => trace.role !== 'power');
}

function isActiveSignalTrace(trace: { minValue: number; maxValue: number }) {
  return Math.abs(trace.maxValue - trace.minValue) > 1.0e-9;
}

function chooseDefaultMagneticTraceIds(
  traces: { id: string; role: TraceRole; minValue: number; maxValue: number }[],
  currentTraceId: string | null,
  voltageTraceId: string | null
) {
  const candidates = magneticCandidateTraces(traces);
  const activeCandidates = candidates.filter(isActiveSignalTrace);
  const usableCandidates = activeCandidates.length >= 2 ? activeCandidates : candidates;
  const currentPreferred = usableCandidates.filter((trace) => trace.role === 'current');
  const voltagePreferred = usableCandidates.filter((trace) => trace.role === 'voltage');

  const resolvedCurrentTraceId =
    currentTraceId && usableCandidates.some((trace) => trace.id === currentTraceId)
      ? currentTraceId
      : currentPreferred[0]?.id ?? usableCandidates[0]?.id ?? null;

  const voltagePool = usableCandidates.filter((trace) => trace.id !== resolvedCurrentTraceId);
  const resolvedVoltageTraceId =
    voltageTraceId && voltagePool.some((trace) => trace.id === voltageTraceId)
      ? voltageTraceId
      : voltagePreferred.find((trace) => trace.id !== resolvedCurrentTraceId)?.id
        ?? voltagePool[0]?.id
        ?? null;

  return {
    currentTraceId: resolvedCurrentTraceId,
    voltageTraceId: resolvedVoltageTraceId,
    hasMagneticTraceOptions: usableCandidates.length >= 2
  };
}

function ShellFallback({ label }: { label: string }) {
  return (
    <div className="flex-1 flex items-center justify-center bg-surface-0 text-xs text-muted-foreground">
      {label}
    </div>
  );
}

export function App() {
  const { snapshot, error, warnings, setHealth, setSnapshot, setBusy, setError, setWarnings } = useWorkspaceStore();
  const [colorOverrides, setColorOverrides] = useState<Record<string, string>>({});
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [analysisPayload, setAnalysisPayload] = useState<AnalysisPayload | null>(null);
  const [plotPayload, setPlotPayload] = useState<PlotPayload | null>(null);
  const [viewportsByFile, setViewportsByFile] = useState<Record<string, ViewportState>>({});
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionRestored, setSessionRestored] = useState(false);
  const [traceFilter, setTraceFilter] = useState('');
  const deferredTraceFilter = useDeferredValue(traceFilter);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [openSuggestion, setOpenSuggestion] = useState<SuggestionKind>(null);

  const restoreSavedSession = async (reason: 'startup' | 'manual') => {
    setBusy(true);
    setError(null);

    try {
      const [healthResult, session] = await Promise.all([healthCheck(), loadWorkspaceSession()]);
      setHealth(healthResult);
      setColorOverrides(session.colorOverrides ?? {});

      if (session.sourcePaths.length > 0) {
        const restored = await importFiles(session.sourcePaths);
        setSnapshot(restored.workspace);
        setWarnings(restored.warnings);
        setViewportsByFile(session.viewportsByFile ?? {});
        setSelectedFileId(
          restored.workspace.importedFiles.some((file) => file.id === session.selectedFileId)
            ? session.selectedFileId
            : restored.workspace.importedFiles[0]?.id ?? null
        );
        setSessionRestored(true);
      } else {
        const snapshotResult = await getWorkspaceSnapshot();
        setSnapshot(snapshotResult);
        setWarnings([]);
        setViewportsByFile({});
        setSelectedFileId(snapshotResult.importedFiles[0]?.id ?? null);
        setSessionRestored(false);
        if (reason === 'manual') {
          setExportMessage('No saved session found');
          window.setTimeout(() => setExportMessage(null), 3000);
        }
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Failed to load workspace');
    } finally {
      setSessionReady(true);
      setBusy(false);
    }
  };

  useEffect(() => {
    void restoreSavedSession('startup');
  }, []);

  const files = snapshot?.importedFiles ?? [];
  const traces = snapshot?.traces ?? [];
  const supportedExtensions = snapshot?.supportedExtensions ?? ['csv', 'txt'];

  const effectiveSelectedFileId = useMemo(() => {
    if (selectedFileId && files.some((file) => file.id === selectedFileId)) {
      return selectedFileId;
    }
    return files[0]?.id ?? null;
  }, [files, selectedFileId]);

  const activeFile = useMemo(
    () => files.find((file) => file.id === effectiveSelectedFileId) ?? null,
    [files, effectiveSelectedFileId]
  );

  const fileTraces = useMemo(
    () => traces.filter((trace) => trace.sourceFileId === effectiveSelectedFileId),
    [traces, effectiveSelectedFileId]
  );

  const traceMap = useMemo(() => new Map(traces.map((trace) => [trace.id, trace])), [traces]);

  const defaultViewport = useMemo<ViewportState>(
    () => normalizeViewport(undefined, fileTraces.map((trace) => trace.id), activeFile?.timeRange ?? null),
    [activeFile, fileTraces]
  );

  const currentViewport = useMemo(
    () => effectiveSelectedFileId
      ? normalizeViewport(
        viewportsByFile[effectiveSelectedFileId],
        fileTraces.map((trace) => trace.id),
        activeFile?.timeRange ?? null
      )
      : defaultViewport,
    [activeFile?.timeRange, defaultViewport, effectiveSelectedFileId, fileTraces, viewportsByFile]
  );

  const traceInterpretations = useMemo<TraceInterpretation[]>(
    () =>
      fileTraces.map((trace) => {
        const interpretation = normalizeTraceInterpretation(currentViewport.traceInterpretationsById[trace.id]);
        return {
          traceId: trace.id,
          roleOverride: interpretation.roleOverride,
          scaleFactor: interpretation.scaleFactor
        };
      }),
    [currentViewport.traceInterpretationsById, fileTraces]
  );

  const interpretedFileTraces = useMemo(
    () =>
      fileTraces.map((trace) =>
        applyTraceInterpretation(trace, currentViewport.traceInterpretationsById[trace.id])
      ),
    [currentViewport.traceInterpretationsById, fileTraces]
  );

  const defaultBhSourcePair = useMemo(
    () => chooseDefaultMagneticTraceIds(interpretedFileTraces, null, null),
    [interpretedFileTraces]
  );

  const bhSourceSuggestion = analysisPayload?.bhSourceSuggestion ?? null;

  const effectiveMagneticConfig = useMemo<MagneticAnalysisConfig>(() => {
    const resolved = chooseDefaultMagneticTraceIds(
      interpretedFileTraces,
      currentViewport.magneticConfig.currentTraceId ?? bhSourceSuggestion?.currentTraceId ?? defaultBhSourcePair.currentTraceId,
      currentViewport.magneticConfig.voltageTraceId ?? bhSourceSuggestion?.voltageTraceId ?? defaultBhSourcePair.voltageTraceId
    );

    return {
      ...currentViewport.magneticConfig,
      currentTraceId: resolved.currentTraceId,
      voltageTraceId: resolved.voltageTraceId
    };
  }, [bhSourceSuggestion, currentViewport.magneticConfig, defaultBhSourcePair.currentTraceId, defaultBhSourcePair.voltageTraceId, interpretedFileTraces]);

  const analysisView = useMemo(
    () => ({
      mode: currentViewport.analysisMode,
      smoothingWindowPoints: currentViewport.analysisMode === 'smoothed' ? currentViewport.smoothingWindowPoints : null,
      centeringEnabled: currentViewport.centeringEnabled
    }),
    [currentViewport.analysisMode, currentViewport.centeringEnabled, currentViewport.smoothingWindowPoints]
  );

  const updateViewport = useCallback((updater: (current: ViewportState) => ViewportState) => {
    if (!effectiveSelectedFileId) return;

    startTransition(() => {
      setViewportsByFile((current) => ({
        ...current,
        [effectiveSelectedFileId]: updater(
          normalizeViewport(current[effectiveSelectedFileId], fileTraces.map((trace) => trace.id), activeFile?.timeRange ?? null)
        )
      }));
    });
  }, [activeFile?.timeRange, effectiveSelectedFileId, fileTraces]);

  useEffect(() => {
    if (!sessionReady) return;

    const validFileIds = new Set(files.map((file) => file.id));
    const serializedViewports = Object.fromEntries(
      Object.entries(viewportsByFile)
        .filter(([fileId]) => validFileIds.has(fileId))
        .map(([fileId, viewport]) => {
          const traceIds = traces.filter((trace) => trace.sourceFileId === fileId).map((trace) => trace.id);
          const timeRange = files.find((file) => file.id === fileId)?.timeRange ?? null;
          return [fileId, normalizeViewport(viewport, traceIds, timeRange)];
        })
    );

    const handle = window.setTimeout(() => {
      void saveWorkspaceSession({
        sourcePaths: files.map((file) => file.sourcePath),
        selectedFileId: effectiveSelectedFileId,
        viewportsByFile: serializedViewports,
        colorOverrides
      });
    }, 250);

    return () => window.clearTimeout(handle);
  }, [colorOverrides, effectiveSelectedFileId, files, sessionReady, traces, viewportsByFile]);

  const analysisRequest = useMemo(() => {
    if (!effectiveSelectedFileId) return null;
    return {
      sourceFileId: effectiveSelectedFileId,
      view: analysisView,
      traceInterpretations,
      startTimeSeconds: currentViewport.startTimeInput.trim() === '' ? null : Number(currentViewport.startTimeInput),
      endTimeSeconds: currentViewport.endTimeInput.trim() === '' ? null : Number(currentViewport.endTimeInput),
      magneticConfig: currentViewport.magneticAnalysisEnabled ? effectiveMagneticConfig : null
    };
  }, [
    analysisView,
    currentViewport.endTimeInput,
    currentViewport.magneticAnalysisEnabled,
    currentViewport.startTimeInput,
    effectiveMagneticConfig,
    effectiveSelectedFileId,
    traceInterpretations
  ]);

  useEffect(() => {
    let active = true;

    if (!analysisRequest) {
      setAnalysisPayload(null);
      return;
    }

    const loadAnalysis = async () => {
      try {
        const payload = await getAnalysisPayload(analysisRequest);
        if (!active) return;
        startTransition(() => {
          setAnalysisPayload(payload);
        });
      } catch (loadError) {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : 'Failed to load analysis payload');
        setAnalysisPayload(null);
      }
    };

    void loadAnalysis();
    return () => {
      active = false;
    };
  }, [analysisRequest, setError]);

  useEffect(() => {
    if (!effectiveSelectedFileId) {
      setOpenSuggestion(null);
      return;
    }

    const smoothingRecommendation = analysisPayload?.smoothingRecommendation;
    const centeringRecommendation = analysisPayload?.centeringRecommendation;
    const hasBhSourceOptions = defaultBhSourcePair.hasMagneticTraceOptions;

    const shouldShowSmoothing = Boolean(
      smoothingRecommendation?.shouldSuggest
        && currentViewport.analysisMode !== 'smoothed'
        && !currentViewport.dismissedSmoothingSuggestion
    );

    const shouldShowCentering = Boolean(
      centeringRecommendation?.shouldSuggest
        && !currentViewport.centeringEnabled
        && !currentViewport.dismissedCenteringSuggestion
    );
    const shouldShowMagnetic = Boolean(
      hasBhSourceOptions
        && bhSourceSuggestion
        && !currentViewport.magneticAnalysisEnabled
        && !currentViewport.dismissedMagneticSuggestion
    );

    if (shouldShowSmoothing) {
      setOpenSuggestion('smoothing');
      return;
    }

    if (shouldShowCentering) {
      setOpenSuggestion('centering');
      return;
    }

    if (shouldShowMagnetic) {
      setOpenSuggestion('magnetic');
      return;
    }

    setOpenSuggestion(null);
  }, [
    analysisPayload,
    currentViewport.analysisMode,
    currentViewport.centeringEnabled,
    currentViewport.dismissedCenteringSuggestion,
    currentViewport.dismissedMagneticSuggestion,
    currentViewport.dismissedSmoothingSuggestion,
    currentViewport.magneticAnalysisEnabled,
    defaultBhSourcePair.hasMagneticTraceOptions,
    effectiveSelectedFileId,
    bhSourceSuggestion
  ]);

  const plotRequest = useMemo<PlotRequest | null>(() => {
    if (!effectiveSelectedFileId) return null;

    const parsedMaxPoints = Number.parseInt(currentViewport.maxPointsInput, 10);

    return {
      sourceFileId: effectiveSelectedFileId,
      view: analysisView,
      traceInterpretations,
      visibleTraceIds: currentViewport.visibleTraceIds,
      startTimeSeconds: currentViewport.startTimeInput.trim() === '' ? null : Number(currentViewport.startTimeInput),
      endTimeSeconds: currentViewport.endTimeInput.trim() === '' ? null : Number(currentViewport.endTimeInput),
      maxPoints: Number.isFinite(parsedMaxPoints) && parsedMaxPoints > 31 ? parsedMaxPoints : 900
    };
  }, [analysisView, currentViewport, effectiveSelectedFileId, traceInterpretations]);

  useEffect(() => {
    let active = true;

    if (!plotRequest) {
      setPlotPayload(null);
      return;
    }

    const loadPlot = async () => {
      try {
        const payload = await getPlotPayload(plotRequest);
        if (!active) return;
        startTransition(() => {
          setPlotPayload(payload);
        });
      } catch (loadError) {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : 'Failed to load plot payload');
        setPlotPayload(null);
      }
    };

    void loadPlot();
    return () => {
      active = false;
    };
  }, [plotRequest, setError]);

  const handleImport = async () => {
    setBusy(true);
    setError(null);

    try {
      const selection = await open({
        multiple: true,
        filters: [{ name: 'Oscilloscope Exports', extensions: ['csv', 'txt'] }]
      });

      const selectedPaths = Array.isArray(selection) ? selection : selection ? [selection] : [];
      if (selectedPaths.length === 0) {
        return;
      }

      const result = await importFiles(selectedPaths);
      startTransition(() => {
        setSnapshot(result.workspace);
        setWarnings(result.warnings);
        setSelectedFileId(result.workspace.importedFiles[0]?.id ?? null);
        setViewportsByFile({});
        setSessionRestored(false);
        setTraceFilter('');
        setAnalysisPayload(null);
        setPlotPayload(null);
        setOpenSuggestion(null);
      });
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'Failed to import files');
    } finally {
      setBusy(false);
    }
  };

  const handleExportSVG = async () => {
    if (!plotPayload) return;

    try {
      const targetPath = await save({
        defaultPath: `${activeFile?.displayName?.replace(/\.[^.]+$/, '') ?? 'oscilloscope-plot'}.svg`,
        filters: [{ name: 'SVG', extensions: ['svg'] }]
      });

      if (!targetPath) return;

      await exportPlotSvg(targetPath, renderPlotSvg(plotPayload, colorOverrides));
      setExportMessage('SVG exported successfully');
      window.setTimeout(() => setExportMessage(null), 3000);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'Failed to export SVG');
    }
  };

  const handleViewPreset = useCallback((preset: string) => {
    if (!activeFile?.timeRange) return;
    const mode = presetMap[preset as keyof typeof presetMap];
    if (!mode) return;
    const next = buildViewportPreset(activeFile.timeRange.startSeconds, activeFile.timeRange.endSeconds, mode);
    updateViewport((current) => ({
      ...current,
      startTimeInput: next.start.toString(),
      endTimeInput: next.end.toString()
    }));
  }, [activeFile?.timeRange, updateViewport]);

  const handleAnalysisModeChange = useCallback((mode: AnalysisMode) => {
    updateViewport((current) => ({
      ...current,
      analysisMode: mode
    }));
  }, [updateViewport]);

  const handleSmoothingWindowPointsChange = useCallback((windowPoints: 11 | 31) => {
    updateViewport((current) => ({
      ...current,
      smoothingWindowPoints: windowPoints
    }));
  }, [updateViewport]);

  const handleCenteringEnabledChange = useCallback((enabled: boolean) => {
    updateViewport((current) => ({
      ...current,
      centeringEnabled: enabled,
      dismissedCenteringSuggestion: enabled ? true : current.dismissedCenteringSuggestion
    }));
  }, [updateViewport]);

  const handleTraceInterpretationChange = useCallback((traceId: string, next: TraceInterpretationPreference) => {
    updateViewport((current) => ({
      ...current,
      traceInterpretationsById: {
        ...current.traceInterpretationsById,
        [traceId]: normalizeTraceInterpretation(next)
      }
    }));
  }, [updateViewport]);

  const derivedPowerTraceIds = useMemo(
    () => (plotPayload?.series ?? []).filter((series) => series.role === 'power').map((series) => series.traceId),
    [plotPayload]
  );

  const bhCurveTraceId = analysisPayload?.magneticAnalysis
    ? bhCurveColorKey(
      analysisPayload.magneticAnalysis.currentTraceId,
      analysisPayload.magneticAnalysis.voltageTraceId
    )
    : null;
  const hiddenDerivedTraceIdSet = useMemo(
    () => new Set(currentViewport.hiddenDerivedTraceIds ?? []),
    [currentViewport.hiddenDerivedTraceIds]
  );
  const bhCurveVisible = bhCurveTraceId ? !hiddenDerivedTraceIdSet.has(bhCurveTraceId) : false;
  const bhCurveColor = bhCurveTraceId
    ? colorOverrides[bhCurveTraceId] ?? plotPalette.auxiliary
    : plotPalette.auxiliary;
  const derivedTraceIdSet = useMemo(() => {
    const ids = [...derivedPowerTraceIds];
    if (bhCurveTraceId) {
      ids.push(bhCurveTraceId);
    }
    return new Set(ids);
  }, [bhCurveTraceId, derivedPowerTraceIds]);

  const handleToggleTrace = useCallback((id: string) => {
    if (derivedTraceIdSet.has(id)) {
      updateViewport((current) => {
        const hidden = current.hiddenDerivedTraceIds ?? [];
        return {
          ...current,
          hiddenDerivedTraceIds: hidden.includes(id)
            ? hidden.filter((traceId) => traceId !== id)
            : [...hidden, id]
        };
      });
      return;
    }

    updateViewport((current) => ({
      ...current,
      visibleTraceIds: current.visibleTraceIds.includes(id)
        ? current.visibleTraceIds.filter((traceId) => traceId !== id)
        : [...current.visibleTraceIds, id]
    }));
  }, [derivedTraceIdSet, updateViewport]);

  const baseTraceData = useMemo<TraceData[]>(() => {
    const seriesMap = new Map((plotPayload?.series ?? []).map((series) => [series.traceId, series]));
    return interpretedFileTraces.map((trace) => {
      const payloadSeries = seriesMap.get(trace.id);
      const role = payloadSeries?.role ?? trace.role;

      return {
        id: trace.id,
        name: payloadSeries?.label ?? trace.label,
        type: mapRole(role),
        unit: payloadSeries?.unit ?? trace.unit,
        color: colorForRole(role, trace.id, colorOverrides),
        visible: currentViewport.visibleTraceIds.includes(trace.id),
        data: (payloadSeries?.points ?? []).map((point) => ({
          time: point.timeSeconds,
          value: point.value
        }))
      };
    });
  }, [colorOverrides, currentViewport.visibleTraceIds, interpretedFileTraces, plotPayload]);

  const derivedPowerTraces = useMemo<TraceData[]>(() => {
    return (plotPayload?.series ?? [])
      .filter((series) => series.role === 'power')
      .map((series) => ({
        id: series.traceId,
        name: series.label,
        type: 'power' as const,
        unit: series.unit,
        color: colorForRole('power', series.traceId, colorOverrides),
        visible: !hiddenDerivedTraceIdSet.has(series.traceId),
        data: series.points.map((point) => ({ time: point.timeSeconds, value: point.value }))
      }));
  }, [colorOverrides, hiddenDerivedTraceIdSet, plotPayload]);

  const allWorkspaceTraces = useMemo(() => [...baseTraceData, ...derivedPowerTraces], [baseTraceData, derivedPowerTraces]);

  const bhControlTrace = useMemo<TraceData | null>(() => {
    if (!bhCurveTraceId || !analysisPayload?.magneticAnalysis) {
      return null;
    }

    return {
      id: bhCurveTraceId,
      name: 'B-H Curve',
      type: 'auxiliary',
      unit: 'B-H',
      color: bhCurveColor,
      visible: bhCurveVisible,
      data: []
    };
  }, [analysisPayload?.magneticAnalysis, bhCurveColor, bhCurveTraceId, bhCurveVisible]);

  const controlTraceList = useMemo(
    () => bhControlTrace ? [...allWorkspaceTraces, bhControlTrace] : allWorkspaceTraces,
    [allWorkspaceTraces, bhControlTrace]
  );

  const filteredControlTraces = useMemo(() => {
    const normalized = deferredTraceFilter.trim().toLowerCase();
    if (!normalized) return controlTraceList;
    return controlTraceList.filter((trace) => `${trace.name} ${trace.type} ${trace.unit}`.toLowerCase().includes(normalized));
  }, [controlTraceList, deferredTraceFilter]);

  const captures = useMemo<CaptureFile[]>(() => {
    return files.map((file) => {
      const fileTraceIds = traces.filter((trace) => trace.sourceFileId === file.id).map((trace) => trace.id);
      const fileTimeRange = file.timeRange ?? null;
      const fileViewport = normalizeViewport(viewportsByFile[file.id], fileTraceIds, fileTimeRange);
      const channels = traces
        .filter((trace) => trace.sourceFileId === file.id)
        .map((trace) => {
          const interpreted = applyTraceInterpretation(trace, fileViewport.traceInterpretationsById[trace.id]);
          return `${interpreted.label} [${interpreted.unit}]`;
        });
      const duration = file.timeRange ? file.timeRange.endSeconds - file.timeRange.startSeconds : 0;
      const fileWarnings = file.id === effectiveSelectedFileId ? warnings : [];
      return {
        id: file.id,
        fileName: file.displayName,
        fileType: file.format === 'txt' ? 'txt' : 'csv',
        parseStatus: fileWarnings.length > 0 ? 'warning' : 'ok',
        channels,
        duration,
        sampleCount: file.sampleCount,
        warnings: fileWarnings
      };
    });
  }, [effectiveSelectedFileId, files, traces, viewportsByFile, warnings]);

  const activeCapture = useMemo(
    () => captures.find((capture) => capture.id === effectiveSelectedFileId) ?? null,
    [captures, effectiveSelectedFileId]
  );

  const deferredAnalysisPayload = useDeferredValue(analysisPayload);
  const activeAnalysis = useMemo<FileAnalysisSummary | null>(
    () => deferredAnalysisPayload?.summary ?? null,
    [deferredAnalysisPayload]
  );
  const smoothingRecommendation = deferredAnalysisPayload?.smoothingRecommendation ?? null;
  const centeringRecommendation = deferredAnalysisPayload?.centeringRecommendation ?? null;

  const resolveTraceLabel = useCallback((traceId: string | null) => {
    if (!traceId) return 'Unavailable';
    const trace = traceMap.get(traceId);
    return trace?.label ?? traceId;
  }, [traceMap]);

  const voltageAnalysis = useMemo<VoltageAnalysis[]>(() => {
    return activeAnalysis?.voltageSummaries.map((summary) => ({
      traceName: summary.label,
      rms: summary.rmsVoltage,
      frequency: summary.frequencyHz,
      peak: summary.peakVoltage,
      trough: summary.troughVoltage,
      peakToPeak: summary.peakToPeakVoltage,
      crestFactor: summary.crestFactor,
      dcOffset: summary.dcOffset,
      thd: summary.thdPercent,
      hysteresisHint: summary.hysteresisHintPercent,
      harmonics: summary.harmonicSummaries.map((harmonic) => ({
        order: harmonic.harmonicNumber,
        magnitude: harmonic.percentOfFundamental
      }))
    })) ?? [];
  }, [activeAnalysis]);

  const currentAnalysis = useMemo<CurrentAnalysis[]>(() => {
    return activeAnalysis?.currentSummaries.map((summary) => ({
      traceName: summary.label,
      rms: summary.rmsCurrent,
      frequency: summary.frequencyHz,
      peak: summary.peakCurrent,
      trough: summary.troughCurrent,
      peakToPeak: summary.peakToPeakCurrent,
      crestFactor: summary.crestFactor,
      dcOffset: summary.dcOffset,
      thd: summary.thdPercent,
      hysteresisHint: summary.hysteresisHintPercent,
      harmonics: summary.harmonicSummaries.map((harmonic) => ({
        order: harmonic.harmonicNumber,
        magnitude: harmonic.percentOfFundamental
      })),
      realPower: summary.averagePower,
      apparentPower: summary.apparentPower,
      energy: summary.energyJoules,
      powerFactor: summary.powerFactor,
      phaseAngle: summary.phaseDegrees
    })) ?? [];
  }, [activeAnalysis]);

  const pairedAnalysis = useMemo<PairedAnalysis[]>(() => {
    return activeAnalysis?.currentSummaries
      .filter((summary) => summary.pairedVoltageTraceId !== null)
      .map((summary) => ({
        voltageTrace: resolveTraceLabel(summary.pairedVoltageTraceId),
        currentTrace: summary.label,
        powerTrace: `Derived ${summary.label}`,
        phaseAngle: summary.phaseDegrees,
        powerFactor: summary.powerFactor,
        realPower: summary.averagePower,
        apparentPower: summary.apparentPower
      })) ?? [];
  }, [activeAnalysis, resolveTraceLabel]);

  const warningMessages = useMemo<WarningMessage[]>(() => warnings.map((message) => ({ severity: 'warn', message })), [warnings]);

  const currentRange: [number, number] = plotPayload
    ? [plotPayload.timeRange.startSeconds, plotPayload.timeRange.endSeconds]
    : activeFile?.timeRange
      ? [activeFile.timeRange.startSeconds, activeFile.timeRange.endSeconds]
      : [0, 0.04];

  const visibleTraceCount = allWorkspaceTraces.filter((trace) => trace.visible).length;
  const smoothingAssistAvailable = Boolean(smoothingRecommendation?.shouldSuggest);
  const centeringAssistAvailable = Boolean(centeringRecommendation?.shouldSuggest);

  return (
    <div className="relative h-screen flex flex-col overflow-hidden">
      <Toolbar
        hasCaptures={captures.length > 0}
        activeFileName={activeCapture?.fileName || null}
        onImport={handleImport}
        onRestoreSession={() => void restoreSavedSession('manual')}
        onExportSVG={() => void handleExportSVG()}
        maxPoints={Number.parseInt(currentViewport.maxPointsInput, 10) || 900}
        onMaxPointsChange={(value) => updateViewport((current) => ({ ...current, maxPointsInput: value.toString() }))}
        onViewPreset={handleViewPreset}
        traceFilter={traceFilter}
        onTraceFilterChange={(value) => startTransition(() => setTraceFilter(value))}
        analysisMode={currentViewport.analysisMode}
        smoothingWindowPoints={currentViewport.smoothingWindowPoints}
        centeringEnabled={currentViewport.centeringEnabled}
        onAnalysisModeChange={handleAnalysisModeChange}
        onSmoothingWindowPointsChange={handleSmoothingWindowPointsChange}
        onCenteringEnabledChange={handleCenteringEnabledChange}
        showSmoothingAssist={smoothingAssistAvailable}
        onOpenSmoothingAssist={() => setOpenSuggestion('smoothing')}
        showCenteringAssist={centeringAssistAvailable}
        onOpenCenteringAssist={() => setOpenSuggestion('centering')}
      />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="w-60 shrink-0 border-r border-border overflow-hidden min-h-0">
          <FileSidebar
            captures={captures}
            activeId={effectiveSelectedFileId}
            onSelect={(id) => startTransition(() => setSelectedFileId(id))}
            sessionInfo={
              captures.length > 0
                ? { lastOpened: sessionRestored ? 'Previous session' : 'Current workspace', captureCount: captures.length, restored: sessionRestored }
                : undefined
            }
          />
        </div>

        {captures.length > 0 && effectiveSelectedFileId ? (
          <Suspense fallback={<ShellFallback label="Loading waveform workspace..." />}>
            <WaveformWorkspace
              traces={allWorkspaceTraces}
              controlTraces={filteredControlTraces}
              onToggleTrace={handleToggleTrace}
              onColorChange={(id, color) => {
                startTransition(() => {
                  setColorOverrides((current) => ({
                    ...current,
                    [id]: color
                  }));
                });
              }}
              timeRange={currentRange}
              maxPoints={Number.parseInt(currentViewport.maxPointsInput, 10) || 900}
              magneticAnalysis={deferredAnalysisPayload?.magneticAnalysis ?? null}
            />
          </Suspense>
        ) : (
          <EmptyState onImport={handleImport} supportedExtensions={supportedExtensions} />
        )}

        {captures.length > 0 && (
          <div className="w-72 shrink-0 border-l border-border overflow-hidden min-h-0">
            <Suspense fallback={<ShellFallback label="Loading analysis inspector..." />}>
              <AnalysisInspector
                capture={activeCapture}
                analysisView={activeAnalysis?.analysisView ?? analysisView}
                smoothingRecommendation={smoothingRecommendation}
                centeringRecommendation={centeringRecommendation}
                fileTraces={interpretedFileTraces}
                traceInterpretationsById={currentViewport.traceInterpretationsById}
                magneticAnalysisEnabled={currentViewport.magneticAnalysisEnabled}
                magneticConfig={effectiveMagneticConfig}
                bhSourceSuggestion={bhSourceSuggestion}
                magneticAnalysis={deferredAnalysisPayload?.magneticAnalysis ?? null}
                onMagneticAnalysisEnabledChange={(enabled: boolean) => updateViewport((current) => ({
                  ...current,
                  magneticAnalysisEnabled: enabled,
                  dismissedMagneticSuggestion: enabled ? true : current.dismissedMagneticSuggestion
                }))}
                onTraceInterpretationChange={handleTraceInterpretationChange}
                onMagneticConfigChange={(next) => updateViewport((current) => ({
                  ...current,
                  magneticConfig: next
                }))}
                voltageAnalysis={voltageAnalysis}
                currentAnalysis={currentAnalysis}
                pairedAnalysis={pairedAnalysis}
                warnings={warningMessages}
              />
            </Suspense>
          </div>
        )}
      </div>

      <StatusBar
        capture={activeCapture}
        timeRange={captures.length > 0 ? currentRange : null}
        visibleTraceCount={visibleTraceCount}
        sessionRestored={sessionRestored}
        exportMessage={exportMessage}
        analysisView={activeAnalysis?.analysisView ?? analysisView}
      />

      <ConditioningSuggestionDialog
        open={openSuggestion === 'smoothing' && Boolean(smoothingRecommendation)}
        title="Smoothing recommended"
        rationale={smoothingRecommendation?.rationale ?? ''}
        affectedLabels={smoothingRecommendation?.affectedTraceLabels ?? []}
        whyItHelps="A centered moving average can stabilize low-amplitude noisy captures before RMS, power, phase, and derived power calculations are produced."
        tradeoffs="Smoothing softens peaks and can reduce visible harmonic detail, so it should stay optional when waveform fidelity matters more than measurement stability."
        actions={[
          {
            label: 'Apply 11 pt smoothing',
            description: 'Use a lighter centered moving average for cleaner numbers with less waveform softening.',
            recommended: (smoothingRecommendation?.recommendedWindowPoints ?? 11) === 11,
            onClick: () => {
              updateViewport((current) => ({
                ...current,
                analysisMode: 'smoothed',
                smoothingWindowPoints: 11,
                dismissedSmoothingSuggestion: true
              }));
              setOpenSuggestion(null);
            }
          },
          {
            label: 'Apply 31 pt smoothing',
            description: 'Use a stronger moving average when the current or voltage trace is especially noisy.',
            recommended: (smoothingRecommendation?.recommendedWindowPoints ?? 11) === 31,
            onClick: () => {
              updateViewport((current) => ({
                ...current,
                analysisMode: 'smoothed',
                smoothingWindowPoints: 31,
                dismissedSmoothingSuggestion: true
              }));
              setOpenSuggestion(null);
            }
          }
        ]}
        onClose={() => setOpenSuggestion(null)}
        onKeepCurrent={() => {
          updateViewport((current) => ({
            ...current,
            dismissedSmoothingSuggestion: true,
            analysisMode: 'raw'
          }));
          setOpenSuggestion(null);
        }}
        keepCurrentLabel="Keep raw calculations"
      />

      <ConditioningSuggestionDialog
        open={openSuggestion === 'centering' && Boolean(centeringRecommendation)}
        title="Centering recommended"
        rationale={centeringRecommendation?.rationale ?? ''}
        affectedLabels={centeringRecommendation?.affectedTraceLabels ?? []}
        whyItHelps="Centering removes persistent baseline shift before plotting and analysis. That makes equipment drift or sensor offset easier to separate from the actual AC waveform."
        tradeoffs="Centering removes genuine DC content. If the offset is meaningful to the experiment, keep centering off and interpret the baseline directly from the raw waveform."
        actions={[
          {
            label: 'Enable centering',
            description: 'Subtract each voltage and current trace mean before plotting and downstream calculations.',
            recommended: true,
            onClick: () => {
              updateViewport((current) => ({
                ...current,
                centeringEnabled: true,
                dismissedCenteringSuggestion: true
              }));
              setOpenSuggestion(null);
            }
          }
        ]}
        onClose={() => setOpenSuggestion(null)}
        onKeepCurrent={() => {
          updateViewport((current) => ({
            ...current,
            dismissedCenteringSuggestion: true,
            centeringEnabled: false
          }));
          setOpenSuggestion(null);
        }}
        keepCurrentLabel="Keep original baseline"
      />

      <ConditioningSuggestionDialog
        open={openSuggestion === 'magnetic'}
        title="B-H source pair available"
        rationale={bhSourceSuggestion?.rationale ?? 'A plausible H-source / B-source pair was found for this capture.'}
        affectedLabels={bhSourceSuggestion ? [bhSourceSuggestion.currentTraceLabel, bhSourceSuggestion.voltageTraceLabel] : []}
        whyItHelps="B-H analysis derives an H-axis from one source trace and a B-axis from an integrated pickup trace, so you can inspect loop behavior directly instead of inferring it from time-domain plots."
        tradeoffs="The suggested pair is automatic, not authoritative. If the selected H-source is a shunt or probe output rather than amperes directly, the loop shape can still be useful, but the physical scaling depends on your setup."
        actions={[
          {
            label: 'Enable B-H analysis',
            description: bhSourceSuggestion
              ? `Use ${bhSourceSuggestion.currentTraceLabel} as the H-source and ${bhSourceSuggestion.voltageTraceLabel} as the B-source, then refine the setup in the inspector if needed.`
              : 'Turn on B-H analysis for this file and review the selected source traces in the inspector.',
            recommended: true,
            onClick: () => {
              updateViewport((current) => ({
                ...current,
                magneticAnalysisEnabled: true,
                dismissedMagneticSuggestion: true,
                magneticConfig: {
                  ...effectiveMagneticConfig
                }
              }));
              setOpenSuggestion(null);
            }
          }
        ]}
        onClose={() => setOpenSuggestion(null)}
        onKeepCurrent={() => {
          updateViewport((current) => ({
            ...current,
            dismissedMagneticSuggestion: true,
            magneticAnalysisEnabled: false
          }));
          setOpenSuggestion(null);
        }}
        keepCurrentLabel="Leave B-H analysis off"
      />

      {error && (
        <div className="absolute bottom-8 right-4 z-30 max-w-sm rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-secondary-foreground shadow-lg">
          {error}
        </div>
      )}
    </div>
  );
}

export default App;
