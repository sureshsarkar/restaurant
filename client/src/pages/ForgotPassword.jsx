import { useState } from 'react';
import { Link } from 'react-router-dom';
import { authApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import AuthShell from './AuthShell';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState({ loading: false, sent: false, error: null });

  const submit = async (e) => {
    e.preventDefault();
    setState({ loading: true, sent: false, error: null });
    try { await authApi.forgot(email.trim()); setState({ loading: false, sent: true, error: null }); }
    catch (err) { setState({ loading: false, sent: false, error: errorMessage(err) }); }
  };

  return (
    <AuthShell title="Forgot password" subtitle="We'll email you a reset link">
      {state.sent ? (
        <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800 dark:bg-green-900/20 dark:text-green-400">If an account exists for that email, a reset link is on its way. It is valid for one hour.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {state.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
          <Field label="Email" htmlFor="fp-email"><Input id="fp-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Button type="submit" className="w-full" loading={state.loading}>Send reset link</Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm"><Link to="/login" className="text-brand-600 hover:underline">Back to sign in</Link></p>
    </AuthShell>
  );
}
