// Screens that are designed but not connected to the backend yet. Each says so plainly, says what it will do,
// and points at the part of the current app that does the nearest thing today.
const SOON: Record<string, { title: string; what: string; today?: { label: string; href: string } }> = {
  automations: { title: 'Automations', what: 'Build multi-step flows on a canvas: a keyword comment sends a message, waits for an answer, saves it and hands off to you.', today: { label: 'Keyword flows and auto-send', href: '/automations' } },
  content: { title: 'Content', what: 'Plan the week, keep a tagged media library, and compose posts, reels and stories in one place.', today: { label: 'Drops, posts and the create studio', href: '/content' } },
  journey: { title: 'Customer journey', what: 'See how people move from a first comment to a paid order, by platform and by way in.', today: { label: 'Community insights', href: '/insights' } },
  quizzes: { title: 'Quiz funnels', what: 'A short quiz that captures an email, gives a personal result and opens a lead.', today: { label: 'Quizzes and pages', href: '/leads?tab=quizzes' } },
  broadcasts: { title: 'Broadcasts', what: 'Message everyone who wrote to you in the last 24 hours, with STOP and START handled for you.' },
  bio: { title: 'Link in bio', what: 'One link with message, form, booking and shop buttons, with taps counted.', today: { label: 'Pages', href: '/leads' } },
  integrations: { title: 'Integrations', what: 'Connect Shopify, Calendly, Slack, Google Sheets, Zapier and your own webhooks.', today: { label: 'Store connection', href: '/store' } },
  reports: { title: 'Reports', what: 'Reply times, leads by source, win rate and return per post.', today: { label: 'Insights and what each post is worth', href: '/insights' } },
  grow: { title: 'Grow followers', what: 'Find the people most likely to follow back and keep a daily list.', today: { label: 'Engage', href: '/engage' } },
};

export function ComingSoon({ screen }: { screen: string }) {
  const s = SOON[screen] ?? { title: 'This screen', what: 'This part of the app is not connected yet.' };
  return (
    <div className="page soon">
      <section className="soon-card">
        <span className="soon-pill">Coming soon</span>
        <h1>{s.title}</h1>
        <p>{s.what}</p>
        {s.today && <p className="muted">Until then, this is in the current app:</p>}
        {s.today && <a className="btn primary" href={s.today.href}>{s.today.label}</a>}
      </section>
    </div>
  );
}

const LINKS: { label: string; note: string; href: string }[] = [
  { label: 'Instagram connection', note: 'Connect or reconnect the account.', href: '/settings#instagram' },
  { label: 'Brand voice and policies', note: 'How replies and captions should sound, and what they may promise.', href: '/settings#brand' },
  { label: 'Products and store', note: 'Your catalogue and the store it comes from.', href: '/listings' },
  { label: 'Reply drafts', note: 'Review what the assistant wrote before it is sent.', href: '/drafts' },
  { label: 'Keyword flows and auto-send', note: 'What is answered without you, and when.', href: '/automations' },
  { label: 'Insights and post value', note: 'What people ask, and what each post is worth.', href: '/insights' },
  { label: 'Team', note: 'Who can see and answer.', href: '/clients/team' },
];
/** Settings live in the current app for now. This lists them so nothing is out of reach from the new shell. */
export function SettingsLinks() {
  return (
    <div className="page">
      <h1>Settings</h1>
      <p className="muted">These open in the current app while the new one is being finished.</p>
      <ul className="soon-links">
        {LINKS.map((l) => <li key={l.href}><a href={l.href}><strong>{l.label}</strong><span className="muted small">{l.note}</span><span aria-hidden>›</span></a></li>)}
      </ul>
      <p className="muted small"><a href="/today?classic=1">Open the current app</a></p>
    </div>
  );
}
