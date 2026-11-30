// 全局应用状态：木种 / 染色剂 / 方案 / 打样单，与 IndexedDB 同步
import { createContext, useContext } from 'react';
import type { Plan, SampleOrder, Stain, WoodSpecies } from './types';
import { repo } from './lib/db';

export interface AppState {
  woods: WoodSpecies[];
  stains: Stain[];
  plans: Plan[];
  orders: SampleOrder[];
  ready: boolean;
  // 木种
  saveWood: (w: WoodSpecies) => Promise<void>;
  deleteWood: (id: string) => Promise<void>;
  // 染色剂
  saveStain: (s: Stain) => Promise<void>;
  deleteStain: (id: string) => Promise<void>;
  // 方案
  savePlan: (p: Plan) => Promise<void>;
  deletePlan: (id: string) => Promise<void>;
  // 打样单
  saveOrder: (o: SampleOrder) => Promise<void>;
  deleteOrder: (id: string) => Promise<void>;
  resetSeed: () => Promise<void>;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('AppContext 未初始化');
  return ctx;
}

export const dbRepo = repo;
