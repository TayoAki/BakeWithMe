import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { ErrorNote, Field } from '../ui';

function AuthFrame({ title, lead, children }: { title: string; lead: string; children: React.ReactNode }) {
  return (
    <main className="center-page">
      <div className="auth-card">
        <p className="wordmark">RealtorOS</p>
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
  const act = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run('signup', async () => { await api('/api/auth/signup', { body: { name, email, password } }); await onDone(); });
  };
  return (
    <AuthFrame title="Create your account" lead="A workspace for one agent: listings in, scheduled Instagram posts out.">
      <form onSubmit={submit} className="stack">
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
