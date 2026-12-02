import { InboxPage } from './pages/Inbox';
import { DraftsPage } from './pages/Drafts';
import { ContentPage } from './pages/Content';
import { AutomationsPage } from './pages/Automations';
import { ListingChangesPage } from './pages/ListingChanges';
import { DailyPlanPage } from './pages/DailyPlan';
import { LeadsPage } from './pages/Leads';
import { ReportsPage } from './pages/Reports';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { api, ApiError, errorText, setWorkspaceId, type Me } from './api';
import { Announcer, EventStream, SessionContext } from './hooks';
import { Shell } from './Shell';
import { Login, Signup } from './pages/Auth';
import { Welcome } from './pages/Welcome';
import { ListingsPage } from './pages/Listings';
import { ListingDetailPage } from './pages/ListingDetail';
import { RunView } from './pages/Run';
import { ReviewPage } from './pages/Review';
import { ProfilePage } from './pages/Profile';
import { SettingsPage } from './pages/Settings';
import { RunsPage } from './pages/Runs';
import { NotificationsPage } from './pages/Notifications';

function RunPage() {
  const { id } = useParams();
  return <div className="page"><RunView runId={id!} /></div>;
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try { setMe(await api<Me>('/api/me')); setError(null); }
    catch (e) {
      if (e instanceof ApiError && e.status === 401) { setMe(null); setError(null); }
      else setError(errorText(e));
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const workspace = useMemo(() => {
    if (!me?.workspaces.length) return null;
    let saved: string | null = null;
    try { saved = localStorage.getItem('workspace'); } catch { /* storage unavailable */ }
    return me.workspaces.find((w) => w.id === saved) ?? me.workspaces[0];
  }, [me]);
  setWorkspaceId(workspace?.id ?? null);

  if (error && me === undefined) {
    return <main className="center-page"><div className="auth-card"><h1>RealtorOS</h1><div className="note note-red" role="alert"><span>{error}</span><button type="button" className="btn btn-small" onClick={() => void reload()}>Try again</button></div></div></main>;
  }
  if (me === undefined) return <main className="center-page"><p className="muted" role="status">Loading…</p></main>;

  if (me === null) {
    return (
      <Announcer>
        <Routes>
          <Route path="/login" element={<Login onDone={reload} />} />
          <Route path="/signup" element={<Signup onDone={reload} />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Announcer>
    );
  }
  if (!workspace) {
    return (
      <Announcer>
        <Routes>
          <Route path="/welcome" element={<Welcome me={me} onDone={reload} />} />
          <Route path="*" element={<Navigate to="/welcome" replace />} />
        </Routes>
      </Announcer>
    );
  }
  return (
    <SessionContext.Provider value={{ me, workspace, reload }}>
      <Announcer>
        <EventStream workspaceId={workspace.id} />
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<DailyPlanPage />} />
            <Route path="today" element={<DailyPlanPage />} />
            <Route path="chat" element={<DailyPlanPage />} />
            <Route path="listings" element={<ListingsPage />} />
            <Route path="listings/:id" element={<ListingDetailPage />} />
            <Route path="runs" element={<RunsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="runs/:id" element={<RunPage />} />
            <Route path="runs/:id/review" element={<ReviewPage />} />
            <Route path="inbox" element={<InboxPage />} />
            <Route path="drafts" element={<DraftsPage />} />
            <Route path="content" element={<ContentPage />} />
            <Route path="automations" element={<AutomationsPage />} />
            <Route path="listings/changes" element={<ListingChangesPage />} />
            <Route path="leads" element={<LeadsPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="login" element={<Navigate to="/" replace />} />
            <Route path="signup" element={<Navigate to="/" replace />} />
            <Route path="welcome" element={<Navigate to="/" replace />} />
            <Route path="*" element={<div className="page"><h1>Page not found</h1><p className="muted">This address does not match anything in your workspace.</p></div>} />
          </Route>
        </Routes>
      </Announcer>
    </SessionContext.Provider>
  );
}
