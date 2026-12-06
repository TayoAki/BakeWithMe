import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type Me } from '../api';
import { useAction } from '../hooks';
import { ErrorNote, Field, ZoneSelect } from '../ui';
import { product } from '../product';

export const DEFAULT_COLOR = '#1a1a1a';

export function Welcome({ me, onDone }: { me: Me; onDone: () => Promise<void> }) {
  const navigate = useNavigate();
  const [name, setName] = useState(`${me.user.name.split(' ')[0]}'s workspace`);
  const [timezone, setTimezone] = useState(() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'; } catch { return 'America/New_York'; } });
  const [displayName, setDisplayName] = useState(me.user.name);
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [tagline, setTagline] = useState('');
  const act = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run('create', async () => {
      const brand: Record<string, string> = { color };
      if (displayName.trim()) brand.displayName = displayName.trim();
      if (tagline.trim()) brand.tagline = tagline.trim();
      await api('/api/workspaces', { body: { name: name.trim(), timezone, brand } });
      await onDone();
      navigate('/', { replace: true });
    });
  };
  const logout = async () => { try { await api('/api/auth/logout', { method: 'POST' }); } finally { await onDone(); } };
  return (
    <main className="center-page">
      <div className="auth-card auth-card-wide">
        <p className="wordmark">{product().name}</p>
        <h1>Set up your workspace</h1>
        <p className="muted">Five details and you are in. Everything here can be changed later in Settings.</p>
        <form onSubmit={submit} className="stack">
          <Field label="Workspace name">{(id) => <input id={id} type="text" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="Time zone" hint="Posts are scheduled in this time zone.">{(id) => <ZoneSelect id={id} value={timezone} onChange={setTimezone} />}</Field>
          <Field label="Name shown on your posts" hint="Usually your name or your team's name.">{(id, hint) => <input id={id} type="text" maxLength={80} aria-describedby={hint} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />}</Field>
          <div className="grid-2">
            <Field label="Brand color">{(id) => (
              <div className="color-row">
                <input id={id} type="color" value={color} onChange={(e) => setColor(e.target.value)} />
                <span className="mono">{color}</span>
              </div>
            )}</Field>
            <Field label="Tagline (optional)">{(id) => <input id={id} type="text" maxLength={120} placeholder="Homes on the east side" value={tagline} onChange={(e) => setTagline(e.target.value)} />}</Field>
          </div>
          <ErrorNote error={act.error} />
          <button type="submit" className="btn btn-primary btn-block" disabled={!!act.busy}>{act.busy ? 'Creating workspace…' : 'Create workspace'}</button>
        </form>
        <p className="auth-alt">Signed in as {me.user.email}. <button type="button" className="link-btn" onClick={() => void logout()}>Sign out</button></p>
      </div>
    </main>
  );
}
