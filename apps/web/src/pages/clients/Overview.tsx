import { Link } from 'react-router-dom';
import { useQuery, useSession } from '../../hooks';
import { Icon, PageHeader, PageState } from '../../ui';
import { ClientNav, dueLabel, shortDate } from './shared';
import { hidden, w } from '../../product';

interface Data {
  zone: string; today: string; counts: { contacts: number; transactions: number; packs: number; pastClients: number }; canSeeTransactions: boolean;
  due: { id: string; context: string; label: string; dueAt: string; contactId: string; name: string }[];
  showings: { id: string; address: string; startAt: string; status: string; contactId: string; name: string }[];
  deadlines: { id: string; title: string; dueOn: string; owner: string; transactionId: string; property: string }[];
}

export function ClientsOverviewPage() {
  const { me } = useSession();
  const q = useQuery<Data>('/api/clients/overview', ['contact.updated', 'showing.updated', 'transaction.updated']);
  return (
    <div className="page page-xl">
      <ClientNav />
      <PageHeader title="Overview"><p className="muted lead-line">{me.user.name.split(' ')[0]}{w(', here is your client work for the week.')}</p></PageHeader>
      <PageState q={q}>{(d) => {
        const tile = (to: string, icon: string, n: number, label: string) => <Link to={to} className="card kpi2 kpi2-link"><span className="kpi2-icon" aria-hidden="true"><Icon name={icon} size={24} /></span><div><p className="kpi2-label">{label}</p><p className="kpi2-row"><strong>{n}</strong></p></div></Link>;
        const when = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: d.zone, weekday: 'short', hour: 'numeric', minute: '2-digit' });
        return (
          <>
            <div className="kpi2-grid">
              {tile('/clients/nurture', 'leads', d.counts.contacts, 'Contacts')}
              {!hidden('transactions') && tile('/clients/transactions', 'content', d.counts.transactions, 'Under contract')}
              {!hidden('packs') && tile('/clients/packs', 'doc', d.counts.packs, 'Seller packs')}
              {!hidden('post-close') && tile('/clients/post-close', 'review', d.counts.pastClients, w('Past clients'))}
            </div>
            <div className="ov-grid">
              <section className="card" aria-labelledby="ov-due"><header className="card-title-row"><h2 id="ov-due">Follow-ups due</h2><Link to="/clients/nurture">Open CRM</Link></header>
                {d.due.length === 0 ? <p className="muted">Nothing is due in the next seven days.</p> : <ul className="ov-list">{d.due.map((t) => { const due = dueLabel(t.dueAt); return <li key={t.id}><Link to={t.context === 'post_close' ? `/clients/post-close?touch=${t.id}` : `/clients/nurture?contact=${t.contactId}`}><span><strong>{t.name}</strong><span className="muted small">{t.label}{t.context === 'post_close' ? ' · Post-close' : ''}</span></span><span className={due.hot ? 'due-hot' : 'muted'}>{due.text}</span></Link></li>; })}</ul>}</section>
              {!hidden('showings') && <section className="card" aria-labelledby="ov-show"><header className="card-title-row"><h2 id="ov-show">Showings this week</h2><Link to="/clients/showings">Open showings</Link></header>
                {d.showings.length === 0 ? <p className="muted">No showings are scheduled.</p> : <ul className="ov-list">{d.showings.map((s) => <li key={s.id}><Link to={`/clients/showings?buyer=${s.contactId}`}><span><strong>{s.address}</strong><span className="muted small">{s.name} · {when(s.startAt)}</span></span><span className={`pill ${s.status === 'confirmed' ? 'pill-green' : 'pill-warm'}`}>{s.status === 'confirmed' ? 'Confirmed' : 'Requested'}</span></Link></li>)}</ul>}</section>}
              {!hidden('transactions') && <section className="card" aria-labelledby="ov-dl"><header className="card-title-row"><h2 id="ov-dl">Transaction deadlines</h2>{d.canSeeTransactions && <Link to="/clients/transactions">Open transactions</Link>}</header>
                {!d.canSeeTransactions ? <p className="muted">Your role does not include transactions.</p> : d.deadlines.length === 0 ? <p className="muted">No deadlines in the next seven days.</p> : <ul className="ov-list">{d.deadlines.map((k) => { const due = dueLabel(`${k.dueOn}T12:00:00`); return <li key={k.id}><Link to={`/clients/transactions/${k.transactionId}`}><span><strong>{k.title}</strong><span className="muted small">{k.property}{k.owner ? ` · ${k.owner}` : ''}</span></span><span className={due.hot ? 'due-hot' : 'muted'}>{due.hot ? due.text : shortDate(k.dueOn)}</span></Link></li>; })}</ul>}</section>}
            </div>
          </>
        );
      }}</PageState>
    </div>
  );
}
