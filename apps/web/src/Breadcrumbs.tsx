// Where you are in the app, with each level a link back. Shown above every page deeper than a top-level screen.
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from './api';
import { product, w } from './product';

interface Crumb { label: string; to?: string }
const TOP: Record<string, string> = {
  listings: w('Listings'), runs: 'Runs', clients: w('Clients'), leads: w('Lead capture'), inbox: 'Inbox', drafts: 'Reply drafts', content: 'Content',
  automations: 'Auto-send', reports: 'Weekly report', profile: 'Profile', settings: 'Settings', notifications: 'Notifications',
};
const CLIENTS: Record<string, string> = { nurture: w('CRM nurture'), 'post-close': 'Post-close follow-up', showings: 'Buyer showings', transactions: 'Contract to close', packs: 'Seller packs', team: 'Team & roles' };
const TABS: Record<string, Record<string, string>> = {
  content: { performance: 'Performance', recurring: 'Recurring', calendar: 'Calendar', media: 'My media' }, leads: { leads: w('Leads'), quizzes: 'Quizzes', guides: 'Guides' },
};
const isId = (s?: string) => !!s && /^[0-9a-f-]{36}$/.test(s);

/** The record a deep page is about, so the trail can name it. */
function useName(kind: string | null, id: string | null) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    setName(null);
    if (!kind || !id) return;
    let live = true;
    const path = kind === 'listing' ? `/api/listings/${id}` : kind === 'run' ? `/api/runs/${id}` : kind === 'transaction' ? `/api/transactions/${id}` : kind === 'pack' ? `/api/packs/${id}` : `/api/pages/${id}`;
    api<any>(path).then((d) => { if (live) setName(d?.run?.listing_title ?? d?.title ?? d?.listing?.title ?? d?.transaction?.title ?? d?.pack?.title ?? d?.listingTitle ?? null); }).catch(() => {});
    return () => { live = false; };
  }, [kind, id]);
  return name;
}

export function Breadcrumbs() {
  const { pathname, search } = useLocation();
  const p = pathname.split('/').filter(Boolean);
  const tab = new URLSearchParams(search).get('tab');
  const kind = p[0] === 'listings' && isId(p[1]) ? 'listing' : p[0] === 'runs' && isId(p[1]) ? 'run' : p[0] === 'clients' && p[1] === 'transactions' && isId(p[2]) ? 'transaction'
    : p[0] === 'clients' && p[1] === 'packs' && isId(p[2]) ? 'pack' : p[0] === 'leads' && isId(p[2]) ? 'page' : null;
  const id = kind === 'listing' || kind === 'run' ? p[1] : kind ? p[2] : null;
  const name = useName(kind, id ?? null);

  const trail: Crumb[] = [];
  if (TOP[p[0]]) {
    trail.push({ label: TOP[p[0]], to: `/${p[0]}` });
    if (p[0] === 'listings' && p[1] === 'changes') trail.push({ label: w('Listing changes') });
    else if (kind === 'listing') trail.push({ label: name ?? 'Listing' });
    else if (kind === 'run') { trail.push({ label: name ? `${name} ${product().launch.noun}` : 'Launch', to: `/runs/${p[1]}` }); if (p[2] === 'review') trail.push({ label: 'Review posts' }); }
    else if (p[0] === 'clients' && CLIENTS[p[1]]) { trail.push({ label: CLIENTS[p[1]], to: `/clients/${p[1]}` }); if (kind) trail.push({ label: name ?? (kind === 'pack' ? 'Seller pack' : 'Transaction') }); }
    else if (p[0] === 'leads' && (p[1] === 'quiz' || p[1] === 'guide')) { trail.push({ label: p[1] === 'quiz' ? 'Quizzes' : 'Guides', to: `/leads?tab=${p[1] === 'quiz' ? 'quizzes' : 'guides'}` }); trail.push({ label: name ?? (p[1] === 'quiz' ? 'Quiz' : 'Guide') }); }
    else if (tab && TABS[p[0]]?.[tab]) trail.push({ label: TABS[p[0]][tab] });
  }
  if (!trail.length) return null; // the daily plan is home
  delete trail[trail.length - 1].to;
  return (
    <nav className="trail" aria-label="Breadcrumb">
      <ol>
        <li><Link to="/today">Daily plan</Link></li>
        {trail.map((c, n) => <li key={n}>{c.to ? <Link to={c.to}>{w(c.label)}</Link> : <span aria-current="page">{w(c.label)}</span>}</li>)}
      </ol>
    </nav>
  );
}
