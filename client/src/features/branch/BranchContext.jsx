import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { branchesApi } from '@/services/api';
import { useAuth } from '@/hooks/useAuth';

const Ctx = createContext({ branches: [], branch: null, setBranchId: () => {}, reload: () => {}, loading: true });
export const useBranch = () => useContext(Ctx);

export function BranchProvider({ children }) {
  const { isAuthed } = useAuth();
  const [branches, setBranches] = useState([]);
  const [id, setId] = useState(() => localStorage.getItem('rms-branch'));
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!isAuthed) return;
    try { setBranches(await branchesApi.list(true)); } finally { setLoading(false); }
  }, [isAuthed]);
  useEffect(() => { reload(); }, [reload]);

  const active = branches.filter((b) => b.isActive);
  const branch = useMemo(() => active.find((b) => b._id === id) || active[0] || null, [active, id]);
  const setBranchId = (v) => { localStorage.setItem('rms-branch', v); setId(v); };

  return <Ctx.Provider value={{ branches, activeBranches: active, branch, setBranchId, reload, loading }}>{children}</Ctx.Provider>;
}
