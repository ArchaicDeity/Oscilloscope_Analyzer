export interface TraceData {
  id: string;
  name: string;
  type: "voltage" | "current" | "power" | "auxiliary" | "unknown";
  unit: string;
  color: string;
  visible: boolean;
  data: { time: number; value: number }[];
}

export interface CaptureFile {
  id: string;
  fileName: string;
  fileType: "csv" | "txt";
  parseStatus: "ok" | "warning" | "error";
  channels: string[];
  duration: number;
  sampleCount: number;
  warnings: string[];
}

export interface VoltageAnalysis {
  traceName: string;
  rms: number;
  frequency: number | null;
  peak: number;
  trough: number;
  peakToPeak: number;
  crestFactor: number | null;
  dcOffset: number;
  thd: number | null;
  hysteresisHint: number | null;
  harmonics: { order: number; magnitude: number }[];
}

export interface CurrentAnalysis {
  traceName: string;
  rms: number;
  frequency: number | null;
  peak: number;
  trough: number;
  peakToPeak: number;
  crestFactor: number | null;
  dcOffset: number;
  thd: number | null;
  hysteresisHint: number | null;
  harmonics: { order: number; magnitude: number }[];
  realPower: number | null;
  apparentPower: number | null;
  energy: number | null;
  powerFactor: number | null;
  phaseAngle: number | null;
}

export interface PairedAnalysis {
  voltageTrace: string;
  currentTrace: string;
  powerTrace: string;
  phaseAngle: number | null;
  powerFactor: number | null;
  realPower: number | null;
  apparentPower: number | null;
}

export interface WarningMessage {
  severity: "info" | "warn" | "error";
  message: string;
}
