import { InboxPage } from './pages/Inbox';
import { InsightsPage } from './pages/Insights';
import { CreatePage } from './pages/Create';
import { EngagePage } from './pages/Engage';
import { PostDetailPage } from './pages/PostDetail';
import { QuizBuilderPage } from './pages/QuizBuilder';
import { GuideBuilderPage } from './pages/GuideBuilder';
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
import { Login, ResetPassword, Signup } from './pages/Auth';
import { AdminApp } from './admin/AdminApp';
import { Landing } from './Landing';
import { StoreLanding } from './StoreLanding';
import { Welcome } from './pages/Welcome';
import { ListingsPage } from './pages/Listings';
import { ListingDetailPage } from './pages/ListingDetail';
import { RunView } from './pages/Run';
import { ReviewPage } from './pages/Review';
import { ProfilePage } from './pages/Profile';
import { SettingsPage } from './pages/Settings';
import { RunsPage } from './pages/Runs';
import { NotificationsPage } from './pages/Notifications';
import { ClientsOverviewPage } from './pages/clients/Overview';
import { NurturePage } from './pages/clients/Nurture';
import { PostClosePage } from './pages/clients/PostClose';
import { ShowingsPage } from './pages/clients/Showings';
import { TransactionPage, TransactionsPage } from './pages/clients/Transactions';
import { PackPage, PacksPage } from './pages/clients/Packs';
import { TeamPage } from './pages/clients/Team';
import { isStore, product } from './product';

// An invitation link is remembered across sign-in or sign-up, then accepted once an account is signed in.
const invited = location.pathname.match(/^\/invite\/([\w-]{10,})/);
if (invited) { try { sessionStorage.setItem('invite', invited[1]); } catch { /* storage unavailable */ } }
const pendingInvite = () => { try { return sessionStorage.getItem('invite'); } catch { return null; } };

function RunPage() {
  const { id } = useParams();
  return <div className="page"><RunView runId={id!} /></div>;
}

/** A store's home is the new app shell, served under /crm/. Every other address still opens the screens here. */
function NewShell() {
  useEffect(() => { window.location.replace('/crm/'); }, []);
  return null;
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
  const [inviteNote, setInviteNote] = useState<string | null>(null);
  const signedIn = Boolean(me);
  useEffect(() => {
    const token = pendingInvite();
    if (!signedIn || !token) return;
    try { sessionStorage.removeItem('invite'); } catch { /* storage unavailable */ }
    api<{ workspaceId: string }>('/api/invites/accept', { body: { token } }).then(
      (r) => { try { localStorage.setItem('workspace', r.workspaceId); } catch { /* storage unavailable */ } window.location.replace('/clients/team'); },
      (e) => { setInviteNote(errorText(e)); window.history.replaceState(null, '', '/'); },
    );
  }, [signedIn]);

  const workspace = useMemo(() => {
    if (!me?.workspaces.length) return null;
    let saved: string | null = null;
    try { saved = localStorage.getItem('workspace'); } catch { /* storage unavailable */ }
    return me.workspaces.find((w) => w.id === saved) ?? me.workspaces[0];
  }, [me]);
  setWorkspaceId(workspace?.id ?? null);

  if (error && me === undefined) {
    return <main className="center-page"><div className="auth-card"><h1>{product().name}</h1><div className="note note-red" role="alert"><span>{error}</span><button type="button" className="btn btn-small" onClick={() => void reload()}>Try again</button></div></div></main>;
  }
  if (me === undefined) return <main className="center-page"><p className="muted" role="status">Loading…</p></main>;

  if (me === null) {
    return (
      <Announcer>
        {pendingInvite() && <p className="note note-green invite-note" role="status">You have been invited to a workspace. Sign in, or create an account, with the email address the invitation was sent to.</p>}
        <Routes>
          <Route path="/login" element={<Login onDone={reload} />} />
          <Route path="/signup" element={<Signup onDone={reload} />} />
          <Route path="/reset" element={<ResetPassword />} />
          <Route path="/" element={pendingInvite() ? <Navigate to="/login" replace /> : isStore() ? <StoreLanding /> : <Landing />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Announcer>
    );
  }
  if (!workspace) {
    return (
      <Announcer>
        <Routes>
          {me.admin && <Route path="/admin" element={<AdminApp />} />}
          <Route path="/reset" element={<ResetPassword />} />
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
        {inviteNote && <p className="note note-red invite-note" role="alert"><span>{inviteNote}</span><button type="button" className="btn btn-small" onClick={() => setInviteNote(null)}>Dismiss</button></p>}
        <Routes>
          {me.admin && <Route path="/admin" element={<AdminApp />} />}
          <Route path="/reset" element={<ResetPassword />} />
          <Route element={<Shell />}>
            <Route index element={isStore() ? <NewShell /> : <DailyPlanPage />} />
            <Route path="today" element={<DailyPlanPage />} />
            <Route path="chat" element={<DailyPlanPage />} />
            <Route path="listings" element={<ListingsPage />} />
            <Route path="listings/:id" element={<ListingDetailPage />} />
            <Route path="runs" element={<RunsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="runs/:id" element={<RunPage />} />
            <Route path="runs/:id/review" element={<ReviewPage />} />
            <Route path="clients" element={<ClientsOverviewPage />} />
            <Route path="clients/nurture" element={<NurturePage />} />
            <Route path="clients/post-close" element={<PostClosePage />} />
            <Route path="clients/showings" element={<ShowingsPage />} />
            <Route path="clients/transactions" element={<TransactionsPage />} />
            <Route path="clients/transactions/:id" element={<TransactionPage />} />
            <Route path="clients/packs" element={<PacksPage />} />
            <Route path="clients/packs/:id" element={<PackPage />} />
            <Route path="clients/team" element={<TeamPage />} />
            <Route path="invite/:token" element={<Navigate to="/" replace />} />
            <Route path="leads/quiz/:id" element={<QuizBuilderPage />} />
            <Route path="leads/guide/:id" element={<GuideBuilderPage />} />
            <Route path="inbox" element={<InboxPage />} />
            <Route path="insights" element={<InsightsPage />} />
            <Route path="insights/post/:ref" element={<PostDetailPage />} />
            <Route path="create" element={<CreatePage />} />
            <Route path="engage" element={<EngagePage />} />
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
