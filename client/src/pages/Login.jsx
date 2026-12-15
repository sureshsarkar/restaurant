import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { ROLE_HOME } from '@rms/shared';
import { login } from '@/features/auth/authSlice';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import AuthShell from './AuthShell';

const DEMO = [
  ['Owner', 'owner@spicegarden.local'], ['Manager', 'manager@spicegarden.local'], ['Chef', 'chef@spicegarden.local'],
  ['Waiter', 'waiter@spicegarden.local'], ['Cashier', 'cashier@spicegarden.local'],
];

export default function Login() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const error = useSelector((s) => s.auth.error);
  const [form, setForm] = useState({ email: '', password: '' });
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    const res = await dispatch(login({ email: form.email.trim(), password: form.password }));
    setLoading(false);
    if (login.fulfilled.match(res)) navigate(location.state?.from || ROLE_HOME[res.payload.user.role] || '/', { replace: true });
  };

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to manage your restaurant">
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400">{error}</p>}
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="username" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input id="password" type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Button type="submit" className="w-full" loading={loading}>Sign in</Button>
        <div className="text-center text-sm"><Link to="/forgot-password" className="text-brand-600 hover:underline">Forgot password?</Link></div>
      </form>
      {import.meta.env.DEV && (
        <div className="mt-6 border-t border-dashed pt-4 text-xs text-neutral-500 dark:border-neutral-700">
          <p className="mb-2">Dev only - sample accounts (run <code>npm run seed</code>), password <code>Password@123</code>:</p>
          <div className="flex flex-wrap gap-2">
            {DEMO.map(([l, em]) => (
              <button key={em} type="button" className="rounded-md border px-2 py-1 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                onClick={() => setForm({ email: em, password: 'Password@123' })}>{l}</button>
            ))}
          </div>
        </div>
      )}
    </AuthShell>
  );
}
