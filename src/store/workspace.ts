import { create } from "zustand";
import type { HealthCheck, WorkspaceSnapshot } from "../lib/models/workspace";

interface WorkspaceState {
  health: HealthCheck | null;
  snapshot: WorkspaceSnapshot | null;
  isBusy: boolean;
  error: string | null;
  warnings: string[];
  setHealth: (health: HealthCheck) => void;
  setSnapshot: (snapshot: WorkspaceSnapshot) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
  setWarnings: (warnings: string[]) => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  health: null,
  snapshot: null,
  isBusy: false,
  error: null,
  warnings: [],
  setHealth: (health) => set({ health }),
  setSnapshot: (snapshot) => set({ snapshot }),
  setBusy: (isBusy) => set({ isBusy }),
  setError: (error) => set({ error }),
  setWarnings: (warnings) => set({ warnings })
}));
