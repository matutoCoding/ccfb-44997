// IndexedDB 持久化
import type { Plan, SampleOrder, Stain, WoodSpecies } from '../types';
import { SEED_STAINS, SEED_WOODS } from './seed';

const DB_NAME = 'wood-stain-studio';
const DB_VERSION = 1;

export type StoreName = 'woods' | 'stains' | 'plans' | 'orders' | 'meta';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('woods')) db.createObjectStore('woods', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('stains')) db.createObjectStore('stains', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('plans')) db.createObjectStore('plans', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('orders')) db.createObjectStore('orders', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

async function getAll<T>(store: StoreName): Promise<T[]> {
  return tx(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}
async function put<T>(store: StoreName, value: T): Promise<IDBValidKey> {
  return tx(store, 'readwrite', (s) => s.put(value));
}
async function del(store: StoreName, id: string): Promise<undefined> {
  return tx(store, 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
}
async function getMeta<T>(key: string): Promise<T | undefined> {
  return tx('meta', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
}
async function setMeta(key: string, value: unknown): Promise<IDBValidKey> {
  return tx('meta', 'readwrite', (s) => s.put(value, key));
}

export interface DbState {
  woods: WoodSpecies[];
  stains: Stain[];
  plans: Plan[];
  orders: SampleOrder[];
}

export async function loadAll(): Promise<DbState> {
  const [woods, stains, plans, orders] = await Promise.all([
    getAll<WoodSpecies>('woods'),
    getAll<Stain>('stains'),
    getAll<Plan>('plans'),
    getAll<SampleOrder>('orders'),
  ]);
  return { woods, stains, plans, orders };
}

/** 首次启动写入种子数据；之后不覆盖用户修改 */
export async function ensureSeed(): Promise<DbState> {
  const seeded = await getMeta<boolean>('seeded');
  if (!seeded) {
    await Promise.all([
      ...SEED_WOODS.map((w) => put('woods', w)),
      ...SEED_STAINS.map((s) => put('stains', s)),
    ]);
    await setMeta('seeded', true);
  }
  return loadAll();
}

export const repo = {
  // 木种
  listWoods: () => getAll<WoodSpecies>('woods'),
  saveWood: (w: WoodSpecies) => put('woods', w),
  deleteWood: (id: string) => del('woods', id),
  // 染色剂
  listStains: () => getAll<Stain>('stains'),
  saveStain: (s: Stain) => put('stains', s),
  deleteStain: (id: string) => del('stains', id),
  // 方案
  listPlans: () => getAll<Plan>('plans'),
  savePlan: (p: Plan) => put('plans', p),
  deletePlan: (id: string) => del('plans', id),
  // 打样单
  listOrders: () => getAll<SampleOrder>('orders'),
  saveOrder: (o: SampleOrder) => put('orders', o),
  deleteOrder: (id: string) => del('orders', id),
  // 维护
  async resetSeed(): Promise<DbState> {
    const db = await openDb();
    await Promise.all(
      (['woods', 'stains', 'plans', 'orders'] as StoreName[]).map(
        (name) =>
          new Promise<void>((resolve, reject) => {
            const t = db.transaction(name, 'readwrite');
            const req = t.objectStore(name).clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
          }),
      ),
    );
    await Promise.all([
      ...SEED_WOODS.map((w) => put('woods', w)),
      ...SEED_STAINS.map((s) => put('stains', s)),
    ]);
    await setMeta('seeded', true);
    return loadAll();
  },
};
