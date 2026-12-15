import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ROLE_HOME } from '@rms/shared';
import { useAuth } from '@/hooks/useAuth';
import { Loader2 } from 'lucide-react';

export function FullPageSpinner() {
  return <div className="grid min-h-screen place-items-center"><Loader2 className="h-8 w-8 animate-spin text-brand-500" aria-label="Loading" /></div>;
}

/** Requires login; optionally requires every permission in `need`. */
export function RequireAuth({ need = [] }) {
  const { isAuthed, status, can, user } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageSpinner />;
  if (!isAuthed) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (user.mustChangePassword && location.pathname !== '/profile') return <Navigate to="/profile" replace />;
  if (need.length && !need.every(can)) return <Navigate to="/forbidden" replace />;
  return <Outlet />;
}

export function GuestOnly() {
  const { isAuthed, status, user } = useAuth();
  if (status === 'loading') return <FullPageSpinner />;
  if (isAuthed) return <Navigate to={ROLE_HOME[user.role] || '/'} replace />;
  return <Outlet />;
}
