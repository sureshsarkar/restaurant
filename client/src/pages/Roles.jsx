import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { RotateCcw, Save } from 'lucide-react';
import { usersApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, ErrorState, Skeleton } from '@/components/ui/card';

const LOCKED = ['owner'];

export default function Roles() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(null);

  const load = useCallback(() => {
    setError(null);
    usersApi.roles().then((d) => { setData(d); setDraft(Object.fromEntries(d.roles.map((r) => [r.key, r.permissions]))); }).catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return <div className="space-y-3"><Skeleton className="h-10 w-64" /><Skeleton className="h-96" /></div>;

  const roles = data.roles.filter((r) => !LOCKED.includes(r.key));
  const toggle = (key, perm) => setDraft((d) => ({ ...d, [key]: d[key].includes(perm) ? d[key].filter((p) => p !== perm) : [...d[key], perm] }));
  const dirty = (r) => JSON.stringify([...(draft[r.key] || [])].sort()) !== JSON.stringify([...r.permissions].sort());

  const save = async (r) => {
    setSaving(r.key);
    try { await usersApi.saveRole(r.key, draft[r.key]); toast.success(`${r.name} permissions saved`); load(); }
    catch (e) { toast.error(errorMessage(e)); } finally { setSaving(null); }
  };
  const reset = async (r) => {
    try { await usersApi.resetRole(r.key); toast.success('Reset to defaults'); load(); } catch (e) { toast.error(errorMessage(e)); }
  };

  const catalog = data.catalog.filter((p) => p !== 'restaurants:manage');

  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">Roles & permissions</h1><p className="text-sm text-neutral-500">Customise what each role can do in your restaurant. Owner permissions are fixed. Changes apply on the user's next request.</p></div>
      <div className="grid gap-5 lg:grid-cols-2">
        {roles.map((r) => (
          <Card key={r.key}>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>{r.name} {r.customized && <Badge tone="brand" className="ml-2">Customised</Badge>}</CardTitle>
              <div className="flex gap-2">
                {r.customized && <Button variant="ghost" size="sm" onClick={() => reset(r)}><RotateCcw className="h-3.5 w-3.5" /> Reset</Button>}
                <Button size="sm" disabled={!dirty(r)} loading={saving === r.key} onClick={() => save(r)}><Save className="h-3.5 w-3.5" /> Save</Button>
              </div>
            </CardHeader>
            <CardContent className="grid max-h-80 grid-cols-1 gap-1 overflow-auto sm:grid-cols-2">
              {catalog.map((p) => (
                <label key={p} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800">
                  <input type="checkbox" className="accent-orange-500" checked={draft[r.key]?.includes(p)} onChange={() => toggle(r.key, p)} /> {p}
                </label>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
