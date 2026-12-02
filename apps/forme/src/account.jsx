import React, { createContext, useState } from 'react';
import { Modal } from './ui.jsx';

export const AccountContext = createContext({ account: null, openAccount: null });

export async function accountRequest(path, { method = 'GET', account, body } = {}) {
  const headers = {};
  if (account) headers['X-Forme-Account'] = account.id;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/' + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  const data = await response.json().catch(() => { throw new Error('Forme’s account service is unavailable. Try again.'); });
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

export function AccountDialog({ account, authenticate, signOut, close, importBrowser, hasBrowserProjects, unsaved }) {
  const [register, setRegister] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  async function run(action) {
    setPending(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure.message || 'The account service is unavailable. Try again.'); }
    finally { setPending(false); }
  }
  const title = account ? 'Your account' : register ? 'Create an account' : 'Sign in to Forme';
  return <Modal className="account-modal" title={title} close={() => { if (!pending) close(); }}>
    {account ? <div className="account-fields">
      <p className="account-email">{account.email}</p>
      {hasBrowserProjects && <button className="outline" disabled={pending} onClick={() => run(async () => {
        const added = importBrowser();
        setResult(added ? 'Browser workspace imported. Check the save status before closing Forme.' :
          'This account already has the browser projects.');
      })}>Import browser projects</button>}
      {result && <p role="status">{result}</p>}
      {unsaved && <p role="status">Finish saving your projects before signing out.</p>}
      <button className="outline" disabled={pending || unsaved} onClick={() => run(signOut)}>Sign out</button>
    </div> : <form className="account-fields" onSubmit={(event) => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      run(() => authenticate(register ? 'register' : 'sign-in', {
        email: values.get('email'), password: values.get('password'),
      }));
    }}>
      <p>Save projects to your account and use AI design chat.</p>
      <label>Email<input type="email" name="email" autoComplete="email" maxLength={254} required /></label>
      <label>Password<input type="password" name="password" autoComplete={register ? 'new-password' : 'current-password'}
        minLength={12} maxLength={256} required /></label>
      {register && <p>Use at least 12 characters.</p>}
      {unsaved && <p role="status">Finish saving your browser projects before switching workspaces.</p>}
      <button className="primary" type="submit" disabled={pending || unsaved}>{pending ? 'Connecting…' : register ? 'Create account' : 'Sign in'}</button>
      <button className="outline" type="button" disabled={pending} onClick={() => { setRegister(!register); setError(''); }}>
        {register ? 'Use an existing account' : 'Create an account'}
      </button>
    </form>}
    {error && <p className="account-error" role="alert">{error}</p>}
  </Modal>;
}
