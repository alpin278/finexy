import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthPageLayout } from '../components/auth/AuthPageLayout';
import { Button, Input } from '../components/ui';
import { Icon } from '../components/ui/Icon';
import { useAuth } from '../context/useAuth';
import { authErrorMessage } from '../lib/auth';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn } = useAuth();
  const initialEmail = typeof (location.state as { email?: unknown } | null)?.email === 'string'
    ? (location.state as { email: string }).email
    : '';
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');

    if (!emailPattern.test(email.trim())) {
      setError('Enter a valid email address.');
      return;
    }

    if (!password) {
      setError('Enter your password.');
      return;
    }

    setIsSubmitting(true);
    const result = await signIn(email.trim(), password);
    setIsSubmitting(false);

    if (result.error) {
      setError(authErrorMessage(result.error));
      return;
    }

    navigate('/overview', { replace: true });
  };

  return (
    <AuthPageLayout>
      <div className="mb-7">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-secondary">Welcome back</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-[30px]">Sign in to Finexy</h1>
        <p className="mt-2 text-sm leading-relaxed text-secondary">Continue managing your personal finances with your secure account.</p>
      </div>

      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        {error && <p role="alert" className="rounded-2xl border border-danger/25 bg-danger/10 px-4 py-3 text-xs font-semibold leading-relaxed text-danger">{error}</p>}
        <div>
          <label htmlFor="login-email" className="mb-1.5 block text-xs font-semibold text-primary">Email address</label>
          <Input id="login-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" leftIcon={<Icon name="envelope" />} />
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <label htmlFor="login-password" className="block text-xs font-semibold text-primary">Password</label>
            <Link to="/forgot-password" className="text-xs font-semibold text-accent transition-colors hover:text-accent-hover">Forgot password?</Link>
          </div>
          <Input id="login-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" leftIcon={<Icon name="lock" />} />
        </div>
        <Button type="submit" variant="primary" className="w-full" disabled={isSubmitting}>{isSubmitting ? 'Signing in...' : 'Sign in'}</Button>
      </form>

      <p className="mt-6 text-center text-xs text-secondary">New to Finexy? <Link to="/signup" className="font-semibold text-accent hover:text-accent-hover">Create an account</Link></p>
    <p className="mt-4 text-center text-[11px] text-secondary"><Link to="/harga" className="font-semibold text-accent hover:text-accent-hover">Harga</Link> · <Link to="/privasi" className="font-semibold text-accent hover:text-accent-hover">Privasi</Link> · <Link to="/syarat" className="font-semibold text-accent hover:text-accent-hover">Syarat</Link></p>
    </AuthPageLayout>
  );
}

export default LoginPage;
