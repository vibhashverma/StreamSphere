'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import { ErrorBox, Field } from '@/components/ui';
import { api, deviceInput, signedIn } from '@/services/api';

export const loginSchema = z.object({ email: z.email('Enter a valid e-mail address'), password: z.string().min(1, 'Enter your password') });
export const registerSchema = loginSchema.extend({ password: z.string().min(10, 'Use at least 10 characters'), displayName: z.string().trim().min(1, 'Enter your name').max(80) });

export function LoginForm() {
  const router = useRouter();
  const client = useQueryClient();
  const [registering, setRegistering] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const parsed = (registering ? registerSchema : loginSchema).safeParse(values);
    setFailure(null);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      signedIn(await api(registering ? '/auth/register' : '/auth/login', { method: 'POST', body: { ...parsed.data, device: deviceInput() } }));
      client.clear();
      router.replace('/');
    } catch (error) {
      setFailure(error as Error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto mt-16 max-w-sm space-y-5 px-4">
      <h1 className="text-center text-3xl font-bold text-sky-400">StreamSphere</h1>
      <p className="text-center text-sm text-slate-400">Educational demo. Synthetic accounts, test media and sandbox payments only.</p>
      <form onSubmit={submit} noValidate className="card space-y-4">
        <h2 className="font-semibold">{registering ? 'Create an account' : 'Sign in'}</h2>
        {registering && (
          <Field label="Name" error={errors.displayName}>
            {(id) => <input id={id} name="displayName" className="input" autoComplete="name" />}
          </Field>
        )}
        <Field label="E-mail" error={errors.email}>
          {(id) => <input id={id} name="email" type="email" className="input" autoComplete="username" />}
        </Field>
        <Field label="Password" error={errors.password}>
          {(id) => <input id={id} name="password" type="password" className="input" autoComplete={registering ? 'new-password' : 'current-password'} />}
        </Field>
        <ErrorBox error={failure} />
        <button className="btn w-full" disabled={busy}>
          {busy ? 'Please wait…' : registering ? 'Create account' : 'Sign in'}
        </button>
        <button type="button" className="w-full text-sm text-sky-400 underline" onClick={() => (setRegistering(!registering), setErrors({}), setFailure(null))}>
          {registering ? 'I already have an account' : 'Create a new account'}
        </button>
      </form>
    </main>
  );
}
