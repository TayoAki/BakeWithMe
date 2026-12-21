import { today } from '../api/http';
import { go, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { Btn } from '../ui/kit';

const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
const TOPIC: Record<string, string> = { buying_interest: 'Wants to buy', price: 'Price', sizing: 'Sizing', shipping: 'Shipping', order_issue: 'Order problem', complaint: 'Complaint', feedback: 'Feedback', question: 'Question', contest: 'Giveaway', collab: 'Collaboration' };

/** The morning screen: what needs you today, from the real inbox, leads and follow-ups. */
export function Home() {
  const now = useNow();
  const { me } = useBoot();
  const d = useQuery(() => today());
  if (!d) return <div className="page"><div className="boot">Loading…</div></div>;

  const todo = [
    { k: 'buyers', n: d.waiting.buyers, label: d.waiting.buyers === 1 ? 'person who wants to buy is waiting' : 'people who want to buy are waiting', go: '/comments' },
    { k: 'dms', n: d.waiting.conversations, label: d.waiting.conversations === 1 ? 'conversation waiting for a reply' : 'conversations waiting for a reply', go: '/inbox' },
    { k: 'comments', n: d.waiting.comments, label: d.waiting.comments === 1 ? 'comment without an answer' : 'comments without an answer', go: '/comments' },
    { k: 'tasks', n: d.waiting.followUps, label: d.waiting.followUps === 1 ? 'follow-up due today' : 'follow-ups due today', go: '/tasks' },
  ];
  const left = todo.filter((t) => t.n > 0), allDone = left.length === 0, doneCount = todo.length - left.length;
  const hour = new Date(now).getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="page home">
      {!d.connected && (
        <section className="card setup" aria-label="Get set up">
          <header className="row gap-sm"><h2 className="grow">Connect Instagram</h2></header>
          <p className="muted small">Your messages and comments show up here once your Instagram account is connected.</p>
          <a className="btn primary" href="/settings#instagram">Connect in settings</a>
        </section>
      )}
      <section className={`hero ${allDone ? 'is-done' : ''}`}>
        <div className="hero-ring" style={{ ['--p' as string]: `${allDone ? 100 : (doneCount / todo.length) * 100}%` }} role="img" aria-label={`${doneCount} of ${todo.length} cleared`}><span>{allDone ? '✓' : `${doneCount}/${todo.length}`}</span></div>
        <div className="grow">
          <h1>{hello}, {me.name.split(' ')[0]}</h1>
          {allDone ? <p className="hero-sub">You're all caught up. Every message and comment has an answer and no follow-up is due.</p>
            : <p className="hero-sub">{left.length === 1 ? 'One thing' : `${left.length} things`} between you and a clear day.</p>}
        </div>
        <div className="streak" title="Open leads, valued at the product's price or the average for what they asked about"><strong>{usd(d.leads.value)}</strong><span>in open leads</span></div>
      </section>

      {!allDone && (
        <ul className="todo">
          {left.map((t) => <li key={t.k}><button onClick={() => go(t.go)}><strong className="num">{t.n}</strong><span className="grow">{t.label}</span><span aria-hidden>›</span></button></li>)}
        </ul>
      )}

      <h2 className="home-h">This week</h2>
      <div className="wins">
        <div className="win w1"><span>People who wrote in</span><strong>{d.week.people}</strong><em>{d.week.messages} messages and comments</em></div>
        <div className="win w2"><span>Open leads</span><strong>{d.leads.open}</strong><em>{d.leads.fresh} not contacted yet</em></div>
        <div className="win w3"><span>Answered</span><strong>{d.week.answered}</strong><em>replies sent in the last 7 days</em></div>
        <div className="win w4"><span>Won, last 30 days</span><strong>{usd(d.leads.won30)}</strong><em>deals you marked won</em></div>
      </div>

      <div className="rgrid home-grid">
        <section className="card">
          <header><h3>Waiting to buy</h3><Btn size="sm" kind="ghost" onClick={() => go('/comments')}>Comments</Btn></header>
          {d.buyers.length === 0 ? <p className="muted small">Nobody is waiting on an answer about buying.</p> : (
            <ul className="mini-list">
              {d.buyers.map((b) => <li key={b.comment.id}><button className="link" onClick={() => go(`/contacts/${b.contact.id}`)}>@{b.contact.username}</button> <span className="small">{b.comment.text.length > 70 ? `${b.comment.text.slice(0, 67)}…` : b.comment.text}</span></li>)}
            </ul>
          )}
        </section>
        <section className="card">
          <header><h3>What people ask about</h3><Btn size="sm" kind="ghost" onClick={() => { window.location.assign('/insights'); }}>Insights</Btn></header>
          {d.topics.length === 0 ? <p className="muted small">Nothing yet. This fills in as messages and comments arrive.</p> : (
            <ul className="mini-list">
              {d.topics.map((t) => <li key={t.tag} className="row gap-sm"><span className="grow">{TOPIC[t.tag] ?? t.tag}</span><span className="badge muted">{t.n}×</span></li>)}
            </ul>
          )}
          <p className="small muted">Last 30 days.</p>
        </section>
        <section className="card">
          <header><h3>Pipeline</h3><Btn size="sm" kind="ghost" onClick={() => go('/pipeline')}>Open</Btn></header>
          <p><strong className="num">{usd(d.leads.value)}</strong> <span className="muted small">across {d.leads.open} open {d.leads.open === 1 ? 'lead' : 'leads'}</span></p>
          <p className="small muted">Each lead is valued at the price of the product they asked about, or the average for that kind of piece.</p>
        </section>
      </div>
    </div>
  );
}
