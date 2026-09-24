'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FieldError, FieldHint, Label } from '@/components/ui/label';
import { signUp } from '@/lib/auth-client';

export default function SignUpPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setPending(true);

    const { error: signUpError } = await signUp.email({ name, email, password });

    setPending(false);
    if (signUpError) {
      setError(signUpError.message ?? 'Could not create the account.');
      return;
    }
    router.replace('/workspaces');
  };

  const tooShort = password.length > 0 && password.length < 8;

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

      <h1 className="mt-6 text-[28px] font-semibold tracking-[-0.026em] lg:mt-0">
        Create an account
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Then create your first workspace. It takes about a minute.
      </p>

      <form onSubmit={handleSubmit} className="mt-8 space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="name">Name</Label>
          <Input
            id="name"
            autoComplete="name"
            placeholder="Ada Lovelace"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            placeholder="••••••••"
            required
            minLength={8}
            aria-invalid={tooShort || undefined}
            aria-describedby="password-hint"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <FieldHint id="password-hint">At least 8 characters.</FieldHint>
        </div>

        {error ? <FieldError>{error}</FieldError> : null}

        <Button type="submit" size="lg" className="w-full" loading={pending}>
          {pending ? 'Creating account' : 'Create account'}
        </Button>

        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{' '}
          <Link
            href="/sign-in"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </p>
      </form>
    </div>
  );
}
