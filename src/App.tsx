import { useEffect, useMemo, useState } from 'react';
import { ensureSeed, repo, type DbState } from './lib/db';
import { AppContext, type AppState } from './store';
import { WoodsPage } from './pages/WoodsPage';
import { StainsPage } from './pages/StainsPage';
import { TrialPage } from './pages/TrialPage';
import { PlansPage } from './pages/PlansPage';
import { OrdersPage } from './pages/OrdersPage';

type Route = 'trial' | 'woods' | 'stains' | 'process' | 'plans' | 'orders';

const NAV: { key: Route; label: string; icon: string }[] = [
  { key: 'trial', label: '试色工作台', icon: '🎨' },
  { key: 'woods', label: '木种库', icon: '🪵' },
  { key: 'stains', label: '染色剂', icon: '🧪' },
  { key: 'process', label: '工序', icon: '📋' },
  { key: 'plans', label: '客户方案', icon: '🗂️' },
  { key: 'orders', label: '打样单', icon: '🧾' },
];

export default function App() {
  const [db, setDb] = useState<DbState | null>(null);
  const [route, setRoute] = useState<Route>('trial');

  useEffect(() => {
    ensureSeed().then(setDb);
  }, []);

  const value: AppState | null = useMemo(() => {
    if (!db) return null;
    return {
      ...db,
      ready: true,
      saveWood: async (w) => { await repo.saveWood(w); setDb({ ...(await ensureSeed()) }); },
      deleteWood: async (id) => { await repo.deleteWood(id); setDb(await ensureSeed()); },
      saveStain: async (s) => { await repo.saveStain(s); setDb(await ensureSeed()); },
      deleteStain: async (id) => { await repo.deleteStain(id); setDb(await ensureSeed()); },
      savePlan: async (p) => { await repo.savePlan(p); setDb(await ensureSeed()); },
      deletePlan: async (id) => { await repo.deletePlan(id); setDb(await ensureSeed()); },
      saveOrder: async (o) => { await repo.saveOrder(o); setDb(await ensureSeed()); },
      deleteOrder: async (id) => { await repo.deleteOrder(id); setDb(await ensureSeed()); },
      resetSeed: async () => setDb(await repo.resetSeed()),
    };
  }, [db]);

  if (!value) return <div style={{ padding: 40 }} className="muted">正在加载 IndexedDB 数据…</div>;

  return (
    <AppContext.Provider value={value}>
      <div className="app">
        <aside className="sidebar">
          <h1>木器染色试色</h1>
          <div className="sub">WebGL2 程序化木纹 · ΔE₂₀₀₀ 配色</div>
          <nav className="nav">
            {NAV.map((n) => (
              <button key={n.key} className={route === n.key ? 'active' : ''} onClick={() => setRoute(n.key)}>
                <span className="ico">{n.icon}</span>{n.label}
              </button>
            ))}
          </nav>
          <div className="foot">
            木种 {value.woods.length} · 染色剂 {value.stains.length}<br />方案 {value.plans.length} · 打样单 {value.orders.length}
          </div>
        </aside>
        <main className="main">
          {route === 'trial' && <TrialPage />}
          {route === 'woods' && <WoodsPage />}
          {route === 'stains' && <StainsPage />}
          {route === 'process' && <StandaloneProcess />}
          {route === 'plans' && <PlansPage />}
          {route === 'orders' && <OrdersPage />}
        </main>
      </div>
    </AppContext.Provider>
  );
}

/** 工序独立页：复用试色页选中的第一个方案 */
function StandaloneProcess() {
  return <TrialPage />;
}
