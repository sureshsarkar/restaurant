import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { KeyRound, Plus, Search, UserX, UserCheck, Users } from 'lucide-react';
import { PERMISSIONS as P, ROLE_LABELS, ROLE_RANK, STAFF_ROLES, ROLES } from '@rms/shared';
import { branchesApi, usersApi } from '@/services/api';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';

function CreateDialog({ open, onClose, onDone, allowedRoles }) {
  const empty = { name: '', email: '', phone: '', role: allowedRoles[0] || 'waiter', branchId: '' };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [branches, setBranches] = useState([]);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    branchesApi.list().then((b) => { setBranches(b); setF({ ...empty, role: allowedRoles[0] || 'waiter', branchId: b[0]?._id || '' }); }).catch((e) => toast.error(errorMessage(e)));
  }, [open]); // eslint-disable-line

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const branches = f.branchId ? [f.branchId.trim()] : [];
      const body = { name: f.name, email: f.email, role: f.role, branches, ...(f.phone && { phone: f.phone }) };
      const res = await usersApi.create(body);
      setResult(res);
      onDone();
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} title={result ? 'Account created' : 'Add staff member'}>
      {result ? (
        <div className="space-y-3 text-sm">
          <p><strong>{result.user.name}</strong> can now sign in with <strong>{result.user.email}</strong>.</p>
          {result.tempPassword && (
            <div className="rounded-lg bg-amber-50 p-3 dark:bg-amber-900/20">
              <p className="text-xs text-amber-800 dark:text-amber-300">Temporary password (shown once - they must change it at first login):</p>
              <code className="mt-1 block select-all text-base font-semibold">{result.tempPassword}</code>
            </div>
          )}
          <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Full name" htmlFor="s-name"><Input id="s-name" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Email" htmlFor="s-email"><Input id="s-email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Phone (optional)" htmlFor="s-phone"><Input id="s-phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Role" htmlFor="s-role">
            <Select id="s-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
              {allowedRoles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </Select>
          </Field>
          {f.role !== ROLES.OWNER && (
            <Field label="Branch" htmlFor="s-branch">
              <Select id="s-branch" required value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>
                {branches.map((b) => <option key={b._id} value={b._id}>{b.name} ({b.code})</option>)}
              </Select>
            </Field>
          )}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Create account</Button></div>
        </form>
      )}
    </Dialog>
  );
}

export default function Staff() {
  const { user, can } = useAuth();
  const [q, setQ] = useState({ search: '', role: '', page: 1 });
  const [data, setData] = useState({ items: null, meta: null });
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const canManage = can(P.USERS_MANAGE);
  const allowedRoles = STAFF_ROLES.filter((r) => user.role === ROLES.SUPER_ADMIN || ROLE_RANK[user.role] > ROLE_RANK[r]);

  const load = useCallback(() => {
    setError(null);
    usersApi.list({ ...(q.search && { search: q.search }), ...(q.role && { role: q.role }), page: q.page, limit: 10 })
      .then((r) => setData({ items: r.data, meta: r.meta }))
      .catch((e) => setError(errorMessage(e)));
  }, [q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const toggleActive = async (u) => {
    try { await usersApi.update(u.id, { isActive: !u.isActive }); toast.success(u.isActive ? 'Account deactivated' : 'Account activated'); load(); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const resetPw = async (u) => {
    if (!window.confirm(`Reset password for ${u.name}? They will be signed out everywhere.`)) return;
    try { const r = await usersApi.resetPassword(u.id); window.prompt('Temporary password (copy it now - shown once):', r.tempPassword); toast.success('Password reset'); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const manageable = (u) => canManage && u.id !== user.id && (user.role === ROLES.SUPER_ADMIN || ROLE_RANK[user.role] > ROLE_RANK[u.role]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold">Staff accounts</h1><p className="text-sm text-neutral-500">Create and manage employee logins and their roles.</p></div>
        {canManage && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> Add staff</Button>}
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative min-w-52 flex-1">
          <Search className="absolute left-3 top-3 h-4 w-4 text-neutral-400" aria-hidden />
          <Input className="pl-9" placeholder="Search name or email" aria-label="Search staff" value={q.search} onChange={(e) => setQ({ ...q, search: e.target.value, page: 1 })} />
        </div>
        <Select className="w-48" aria-label="Filter by role" value={q.role} onChange={(e) => setQ({ ...q, role: e.target.value, page: 1 })}>
          <option value="">All roles</option>
          {STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </Select>
      </div>

      <Card className="overflow-hidden">
        {error ? <ErrorState message={error} onRetry={load} /> : !data.items ? (
          <div className="space-y-3 p-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={Users} title="No staff found" description="Try a different search, or add your first team member." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-neutral-50 text-xs uppercase text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
                <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Last login</th><th className="px-4 py-3 text-right">Actions</th></tr>
              </thead>
              <tbody>
                {data.items.map((u) => (
                  <tr key={u.id} className="border-b last:border-0 dark:border-neutral-800">
                    <td className="px-4 py-3"><p className="font-medium">{u.name}</p><p className="text-xs text-neutral-500">{u.email}</p></td>
                    <td className="px-4 py-3"><Badge tone="brand">{ROLE_LABELS[u.role]}</Badge></td>
                    <td className="px-4 py-3"><Badge tone={u.isActive ? 'green' : 'red'}>{u.isActive ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="px-4 py-3 text-neutral-500">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}</td>
                    <td className="px-4 py-3">
                      {manageable(u) && (
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="icon" title="Reset password" aria-label={`Reset password for ${u.name}`} onClick={() => resetPw(u)}><KeyRound className="h-4 w-4" /></Button>
                          <Button variant="ghost" size="icon" title={u.isActive ? 'Deactivate' : 'Activate'} aria-label={`${u.isActive ? 'Deactivate' : 'Activate'} ${u.name}`} onClick={() => toggleActive(u)}>
                            {u.isActive ? <UserX className="h-4 w-4 text-red-500" /> : <UserCheck className="h-4 w-4 text-green-600" />}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {data.meta && data.meta.pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-neutral-500">Page {data.meta.page} of {data.meta.pages} · {data.meta.total} people</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={q.page <= 1} onClick={() => setQ({ ...q, page: q.page - 1 })}>Previous</Button>
            <Button variant="outline" size="sm" disabled={q.page >= data.meta.pages} onClick={() => setQ({ ...q, page: q.page + 1 })}>Next</Button>
          </div>
        </div>
      )}
      <CreateDialog open={creating} onClose={() => setCreating(false)} onDone={load} allowedRoles={allowedRoles} />
    </div>
  );
}
