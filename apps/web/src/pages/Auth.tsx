import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { ErrorNote, Field } from '../ui';
import { product } from '../product';

function AuthFrame({ title, lead, children }: { title: string; lead: string; children: React.ReactNode }) {
  return (
    <main className="center-page">
      <div className="auth-card">
        <p className="wordmark">{product().name}</p>
        <h1>{title}</h1>
        <p className="muted">{lead}</p>
        {children}
      </div>
    </main>
  );
}

export function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const act = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run('login', async () => { await api('/api/auth/login', { body: { email, password } }); await onDone(); });
  };
  return (
    <AuthFrame title="Sign in" lead="Pick up where Shebly left off.">
      <form onSubmit={submit} className="stack">
        <Field label="Email">{(id) => <input id={id} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Password">{(id) => <input id={id} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <ErrorNote error={act.error} />
        <button type="submit" className="btn btn-primary btn-block" disabled={!!act.busy}>{act.busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="auth-alt">New here? <Link to="/signup">Create an account</Link></p>
    </AuthFrame>
  );
}

export function Signup({ onDone }: { onDone: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(() => new URLSearchParams(window.location.search).get('code') ?? '');
  const [mode, setMode] = useState<'open' | 'invite' | 'closed'>('open');
  useEffect(() => { api<{ mode: 'open' | 'invite' | 'closed' }>('/api/auth/signup-mode').then((r) => setMode(r.mode), () => {}); }, []);
  const act = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run('signup', async () => { await api('/api/auth/signup', { body: { name, email, password, ...(mode === 'invite' ? { inviteCode } : {}) } }); await onDone(); });
  };
  if (mode === 'closed') return <AuthFrame title="Sign-up is closed" lead="We are not taking new accounts right now."><p className="auth-alt">Already have an account? <Link to="/login">Sign in</Link></p></AuthFrame>;
  return (
    <AuthFrame title="Create your account" lead={product().tagline}>
      <form onSubmit={submit} className="stack">
        {mode === 'invite' && <Field label="Invite code" hint={`${product().name} is in a closed beta. Use the code you were sent.`}>{(id, hint) => <input id={id} type="text" required maxLength={60} autoCapitalize="characters" aria-describedby={hint} value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} />}</Field>}
        <Field label="Your name">{(id) => <input id={id} type="text" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="Email">{(id) => <input id={id} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Password" hint="At least 8 characters.">{(id, hint) => <input id={id} type="password" autoComplete="new-password" required minLength={8} aria-describedby={hint} value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <ErrorNote error={act.error} />
        <button type="submit" className="btn btn-primary btn-block" disabled={!!act.busy}>{act.busy ? 'Creating account…' : 'Create account'}</button>
      </form>
      <p className="auth-alt">Already have an account? <Link to="/login">Sign in</Link></p>
    </AuthFrame>
  );
}

/** Where a reset link from the team lands: choose a new password, then sign in with it. */
export function ResetPassword() {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const act = useAction();
  const submit = (e: FormEvent) => { e.preventDefault(); void act.run('reset', async () => { await api('/api/auth/reset', { body: { token, password } }); setDone(true); }); };
  if (done) return <AuthFrame title="Password changed" lead="You have been signed out everywhere. Sign in with your new password."><a className="btn btn-primary btn-block" href="/login">Sign in</a></AuthFrame>;
  if (!token) return <AuthFrame title="This link is incomplete" lead="Open the reset link exactly as it was sent to you."><p className="auth-alt"><Link to="/login">Back to sign in</Link></p></AuthFrame>;
  return (
    <AuthFrame title="Choose a new password" lead="This link works once.">
      <form onSubmit={submit} className="stack">
        <Field label="New password" hint="At least 8 characters.">{(id, hint) => <input id={id} type="password" autoComplete="new-password" required minLength={8} aria-describedby={hint} value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <ErrorNote error={act.error} />
        <button type="submit" className="btn btn-primary btn-block" disabled={!!act.busy}>{act.busy ? 'Saving…' : 'Save new password'}</button>
      </form>
    </AuthFrame>
  );
}
