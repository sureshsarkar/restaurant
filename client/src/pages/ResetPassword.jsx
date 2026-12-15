import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { authApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import AuthShell from './AuthShell';

export default function ResetPassword() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [state, setState] = useState({ loading: false, error: null });

  const submit = async (e) => {
    e.preventDefault();
    if (pw !== confirm) return setState({ loading: false, error: 'Passwords do not match' });
    setState({ loading: true, error: null });
    try {
      await authApi.reset(token, pw);
      toast.success('Password updated. Please sign in.');
      navigate('/login');
    } catch (err) { setState({ loading: false, error: errorMessage(err) }); }
  };

  return (
    <AuthShell title="Set a new password">
      <form onSubmit={submit} className="space-y-4">
        {state.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
        <Field label="New password" htmlFor="np" hint="At least 8 characters, with a letter and a number">
          <Input id="np" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        <Field label="Confirm password" htmlFor="cp"><Input id="cp" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
        <Button type="submit" className="w-full" loading={state.loading}>Update password</Button>
      </form>
      <p className="mt-4 text-center text-sm"><Link to="/login" className="text-brand-600 hover:underline">Back to sign in</Link></p>
    </AuthShell>
  );
}
