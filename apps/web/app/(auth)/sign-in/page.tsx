'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FieldError, Label } from '@/components/ui/label';
import { signIn } from '@/lib/auth-client';

export default function SignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setPending(true);

    const { error: signInError } = await signIn.email({ email, password });

    setPending(false);
    if (signInError) {
      setError(signInError.message ?? 'Could not sign in.');
      return;
    }
    router.replace('/workspaces');
  };

  return (
    <div>
      <div className="lg:hidden">
        <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground shadow-glow">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden>
            <path d="M12 3 4 7.5l8 4.5 8-4.5L12 3Z" fill="currentColor" fillOpacity="0.95" />
            <path
              d="m4 12 8 4.5 8-4.5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity="0.6"
            />
          </svg>
        </span>
      </div>

      <h1 className="mt-6 text-[28px] font-semibold tracking-[-0.026em] lg:mt-0">Welcome back</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Sign in to your workspace to pick up where your agents left off.
      </p>

      <form onSubmit={handleSubmit} className="mt-8 space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            required
            aria-invalid={error ? true : undefined}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            required
            aria-invalid={error ? true : undefined}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>

        {error ? <FieldError>{error}</FieldError> : null}

        <Button type="submit" size="lg" className="w-full" loading={pending}>
          {pending ? 'Signing in' : 'Sign in'}
        </Button>

        <p className="text-center text-sm text-muted-foreground">
          No account yet?{' '}
          <Link
            href="/sign-up"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Create one
          </Link>
        </p>
      </form>
    </div>
  );
}
