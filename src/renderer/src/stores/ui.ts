import { create } from 'zustand';
import { addMonths, currentMonth } from '@shared/dates';

interface UiState {
  month: string;
  setMonth: (month: string) => void;
  shiftMonth: (delta: number) => void;
  accountFilter: number | null;
  setAccountFilter: (id: number | null) => void;
}

export const useUiStore = create<UiState>((set) => ({
  month: currentMonth(),
  setMonth: (month) => set({ month }),
  shiftMonth: (delta) => set((s) => ({ month: addMonths(s.month, delta) })),
  accountFilter: null,
  setAccountFilter: (id) => set({ accountFilter: id }),
}));
