import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { toast } from 'sonner';
import { Laptop } from 'lucide-react';
import { authApi } from '@/services/api';
import { logout } from '@/features/auth/authSlice';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import SelfService from '@/features/staff/SelfService';

export default function Profile() {
  const { user } = useAuth();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '' });
  const [saving, setSaving] = useState(false);
  const [sessions, setSessions] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(() => {
    setLoadError(null);
    authApi.sessions().then(setSessions).catch((e) => setLoadError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);

  const change = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await authApi.changePassword(form);
      toast.success('Password changed. Please sign in again.');
      await dispatch(logout());
      navigate('/login');
    } catch (err) { toast.error(errorMessage(err)); } finally { setSaving(false); }
  };

  const revoke = async (id) => {
    try { await authApi.revokeSession(id); toast.success('Session signed out'); load(); } catch (err) { toast.error(errorMessage(err)); }
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Profile & security</h1>
      {user.mustChangePassword && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">You are using a temporary password. Please set a new one to continue.</p>
      )}
      <Card>
        <CardHeader><CardTitle>{user.name}</CardTitle><p className="text-sm text-neutral-500">{user.email}</p></CardHeader>
      </Card>
      {user.role !== 'super_admin' && <SelfService />}
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Change password</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={change} className="space-y-4">
              <Field label="Current password" htmlFor="cur"><Input id="cur" type="password" autoComplete="current-password" required value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} /></Field>
              <Field label="New password" htmlFor="new" hint="At least 8 characters, with a letter and a number"><Input id="new" type="password" autoComplete="new-password" required value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} /></Field>
              <Button type="submit" loading={saving}>Update password</Button>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Active sessions</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {loadError && <ErrorState message={loadError} onRetry={load} />}
            {!sessions && !loadError && <><Skeleton className="h-12" /><Skeleton className="h-12" /></>}
            {sessions?.map((s) => (
              <div key={s._id} className="flex items-center gap-3 rounded-lg border p-3 text-sm dark:border-neutral-800">
                <Laptop className="h-5 w-5 shrink-0 text-neutral-400" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate">{s.userAgent || 'Unknown device'}</p>
                  <p className="text-xs text-neutral-500">{s.ip} · last active {new Date(s.lastUsedAt || s.createdAt).toLocaleString()}</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => revoke(s._id)}>Sign out</Button>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
