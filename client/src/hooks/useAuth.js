import { useSelector } from 'react-redux';
import { hasPermission } from '@rms/shared';

export function useAuth() {
  const { user, permissions, status, accessToken } = useSelector((s) => s.auth);
  return { user, permissions, status, accessToken, isAuthed: Boolean(user), can: (p) => hasPermission(permissions, p) };
}
