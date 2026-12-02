// The public landing page. Every product image on it is the real app, showing a demo workspace with made-up people.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import './landing.css';

const A = (name: string) => `/landing/${name}.webp`;
const ico = (d: ReactNode, size = 22) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  arrow: ico(<path d="M5 12h14M13 6l6 6-6 6" />, 18),
  check: ico(<path d="m5 12.500 4.500 4.500L19 7.500" />, 16),
  play: <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.500v15l13-7.500z" /></svg>,
  link: ico(<><path d="M10 14a4.500 4.500 0 0 0 6.400 0l3-3a4.500 4.500 0 0 0-6.400-6.400l-1 1" /><path d="M14 10a4.500 4.500 0 0 0-6.400 0l-3 3a4.500 4.500 0 0 0 6.400 6.400l1-1" /></>, 18),
  spark: ico(<path d="M12 3.500l1.900 5.100 5.100 1.900-5.100 1.900L12 17.500l-1.900-5.100L5 10.500l5.100-1.900zM18.500 15.500l.8 2.200 2.200.8-2.200.8-.8 2.200-.8-2.200-2.200-.8 2.200-.8z" />),
  chat: ico(<path d="M12 4a8 8 0 1 1-3.600 15.100L4.500 20l.900-3.700A8 8 0 0 1 12 4z" />),
  users: ico(<><circle cx="9" cy="8.500" r="3.200" /><path d="M3 19.500c.600-3.300 3-5 6-5s5.400 1.700 6 5M16 5.700a3.200 3.200 0 0 1 0 5.600M17.500 14.800c1.900.600 3.100 2.200 3.500 4.700" /></>),
  cal: ico(<><rect x="4" y="5.500" width="16" height="14.500" rx="2.500" /><path d="M4 10h16M8.500 3.500v4M15.500 3.500v4" /></>),
  key: ico(<><circle cx="8" cy="15" r="3.500" /><path d="m10.500 12.500 8-8M15.500 7.500l2.500 2.500" /></>),
  heart: ico(<path d="M12 20s-7.500-4.600-7.500-10A4.300 4.300 0 0 1 12 7.400 4.300 4.300 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z" />),
  doc: ico(<><path d="M7 3.500h7l4 4V20.500H7z" /><path d="M14 3.500v4h4M10 12.500h5M10 16h5" /></>),
  chart: ico(<path d="M4.500 19.500h15M7.500 16v-5M12 16V7M16.500 16v-8" />),
  repeat: ico(<><path d="M5 9.500a7 7 0 0 1 12.500-3l1.500 1.500M19 14.500a7 7 0 0 1-12.500 3L5 16" /><path d="M19 4.500v3.500h-3.500M5 19.500V16h3.500" /></>),
  eye: ico(<><path d="M2.500 12s3.500-6.500 9.500-6.500 9.500 6.500 9.500 6.500-3.500 6.500-9.500 6.500S2.500 12 2.500 12z" /><circle cx="12" cy="12" r="2.800" /></>),
  shield: ico(<><path d="M12 3.500 5 6v5.500c0 4.300 2.900 7.600 7 9 4.100-1.400 7-4.700 7-9V6z" /><path d="m9 12 2.200 2.200L15.200 10" /></>),
};

/** Fades a block up the first time it scrolls into view. Without motion, it is simply there. */
function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.classList.add('is-in'); return; }
    const io = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { el.classList.add('is-in'); io.disconnect(); } }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} className={`lp-reveal ${className}`} style={delay ? { transitionDelay: `${delay}ms` } : undefined}>{children}</div>;
}

const Logo = () => <span className="lp-logo"><span className="lp-logo-mark" aria-hidden="true">R</span>RealtorOS</span>;
const Cta = ({ children = 'Start free', quiet = false }: { children?: ReactNode; quiet?: boolean }) => <Link to="/signup" className={`lp-btn ${quiet ? 'lp-btn-quiet' : 'lp-btn-solid'}`}>{children}{I.arrow}</Link>;

function Demo({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="lp-demo" aria-label="Product demo video" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <video src="/landing/demo.mp4" poster="/landing/demo-poster.jpg" controls autoPlay playsInline />
      <button type="button" className="lp-demo-close" onClick={() => ref.current?.close()}>Close</button>
    </dialog>
  );
}

const STEPS = [
  { n: '1', title: 'Paste the listing', text: 'Shebly reads the page and brings in the facts and photos. You confirm they are right.' },
  { n: '2', title: 'Approve once', text: 'Three posts and a story, designed in your style, with times already picked. Change anything, then approve the batch.' },
  { n: '3', title: 'Say yes to replies', text: 'Comments and DMs arrive sorted, each with a reply drafted from the listing facts. Send with one tap.' },
];
const MORE = [
  { icon: I.users, title: 'CRM nurture', text: 'Instagram-first follow-ups that respect the 24-hour messaging rule, with email as the fallback.' },
  { icon: I.key, title: 'Buyer showings', text: 'Build a tour, confirm each stop and share one itinerary link with your buyer.' },
  { icon: I.doc, title: 'Contract to close', text: 'Every deadline, task and document for a deal in one place.' },
  { icon: I.heart, title: 'Post-close care', text: 'Closing a deal starts a care plan, so past clients keep hearing from you.' },
  { icon: I.chart, title: 'Seller packs', text: 'Comparables you choose, a price range and a marketing plan to bring to the listing appointment.' },
  { icon: I.repeat, title: 'Recurring series', text: 'A weekly spotlight drafts itself and waits for your review.' },
  { icon: I.eye, title: 'Listing watch', text: 'A price or status change on the source page stops old posts and offers fresh ones.' },
  { icon: I.cal, title: 'Weekly report', text: 'Reach, likes, saves, conversations and leads, every Monday.' },
];
const FAQ: [string, string][] = [
  ['Does anything post without me?', 'No. Posts publish only after you approve the exact captions, images and times. If you edit a post after approving it, that approval is withdrawn until you approve again.'],
  ['Will it answer DMs on its own?', 'Only the ones you choose. By default every reply is a draft waiting for your tap. You can turn on auto-send for simple, specific messages, like sending your guide link when someone comments a keyword.'],
  ['What do I need to start?', 'An Instagram professional account (business or creator) and one listing. Paste the listing link, or type the facts in yourself.'],
  ['Where do the captions come from?', 'From the listing facts you confirmed, and nothing else. Shebly will not invent a price, a feature or a neighbourhood claim, and it will not describe who should live in a home.'],
  ['Can my team use it?', 'Yes. Invite teammates with roles such as agent, transaction coordinator or marketing, and choose what each can see and approve.'],
  ['What does it cost?', 'RealtorOS is free while it is in beta. No card is needed to start.'],
];

export function Landing() {
  const [stuck, setStuck] = useState(false);
  const [demo, setDemo] = useState(false);
  const [open, setOpen] = useState<number | null>(0);
  useEffect(() => {
    document.title = 'RealtorOS · Every listing posted, every lead answered';
    const onScroll = () => setStuck(window.scrollY > 560);
    onScroll(); window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const nav = <><a href="#how">How it works</a><a href="#product">Product</a><a href="#shebly">Shebly</a><a href="#faq">FAQ</a></>;

  return (
    <div className="lp">
      <a className="lp-skip" href="#lp-main">Skip to content</a>
      <header className={`lp-float ${stuck ? 'is-on' : ''}`} aria-hidden={!stuck}>
        <Logo /><nav aria-label="Sections">{nav}</nav><Link to="/signup" className="lp-btn lp-btn-ink lp-btn-s" tabIndex={stuck ? 0 : -1}>Start free{I.arrow}</Link>
      </header>

      <main id="lp-main">
        <section className="lp-hero">
          <div className="lp-hero-top"><Logo /><nav aria-label="Sections">{nav}</nav><Link to="/login" className="lp-btn lp-btn-white lp-btn-s">Sign in{I.arrow}</Link></div>
          <p className="lp-eyebrow lp-eyebrow-light">For agents who built their business on Instagram</p>
          <h1>Every listing, <em>posted.</em><br />Every lead, <em>answered.</em></h1>
          <p className="lp-sub">Paste a listing link. Shebly drafts the posts, publishes them on schedule and drafts a reply to every message they bring in. <strong>You approve. It does the rest.</strong></p>
          <div className="lp-cta-row"><Cta /><button type="button" className="lp-btn lp-btn-ghost" onClick={() => setDemo(true)}><span className="lp-play">{I.play}</span>Watch the demo</button></div>
          <ul className="lp-checks"><li>{I.check}Free while in beta</li><li>{I.check}No card required</li><li>{I.check}Nothing goes out without your yes</li></ul>

          <div className="lp-stage" aria-label="One listing link becomes three posts and a story, and brings in leads">
            <div className="lp-chip-link">{I.link}<span>harborlinehomes.com/listing/2418-juniper-lane</span></div>
            <div className="lp-fan">
              <figure className="lp-card lp-card-1"><img src={A('post-2')} alt="A designed Instagram post showing the kitchen of 2418 Juniper Lane" width="720" height="900" /><figcaption><i />Fri · 12:30 PM</figcaption></figure>
              <figure className="lp-card lp-card-2"><img src={A('post-1')} alt="A designed Just listed post for 2418 Juniper Lane" width="720" height="900" /><figcaption><i />Thu · 9:00 AM</figcaption></figure>
              <figure className="lp-card lp-card-3"><img src={A('post-3c')} alt="A slide from the home tour carousel showing the kitchen" width="720" height="900" /><figcaption><i />Sat · 6:00 PM</figcaption></figure>
              <figure className="lp-card lp-card-story"><img src={A('story')} alt="A designed Instagram story for the same listing" width="720" height="1280" /><figcaption><i />Story</figcaption></figure>
            </div>
            <div className="lp-toast lp-toast-a"><span className="lp-av">MK</span><span><strong>New lead · Maya</strong><small>Took your quiz · First-time buyer</small></span></div>
            <div className="lp-toast lp-toast-b"><span className="lp-dot" /><span><strong>Reply drafted</strong><small>“Is there a garage?” · ready to send</small></span></div>
          </div>
        </section>

        <section className="lp-sec lp-outputs" aria-labelledby="out-h">
          <Reveal><p className="lp-eyebrow">What one listing becomes</p><h2 id="out-h">One link in. A week of Instagram out.</h2><p className="lp-lead">Not ideas. Finished, designed posts with captions and times, waiting for one approval.</p></Reveal>
          <Reveal className="lp-out-grid" delay={80}>
            <figure><img src={A('post-1')} alt="" loading="lazy" /><figcaption><strong>Just listed</strong>Photo post</figcaption></figure>
            <figure><img src={A('post-2')} alt="" loading="lazy" /><figcaption><strong>Inside the home</strong>Photo post</figcaption></figure>
            <figure><img src={A('post-3c')} alt="" loading="lazy" /><figcaption><strong>Home tour</strong>Carousel · 5 slides</figcaption></figure>
            <figure className="is-tall"><img src={A('story')} alt="" loading="lazy" /><figcaption><strong>Story</strong>24 hours</figcaption></figure>
            <figure className="is-phone"><img src={A('phone-bio')} alt="" loading="lazy" /><figcaption><strong>Link in bio</strong>Your listings and lead magnets</figcaption></figure>
          </Reveal>
          <Reveal delay={120}><p className="lp-note">Have a walkthrough video? Upload it and it goes out as a Reel with a caption drafted from the same facts.</p></Reveal>
        </section>

        <section className="lp-sec lp-film" aria-labelledby="film-h">
          <Reveal><p className="lp-eyebrow">See it work</p><h2 id="film-h">The whole thing in 47 seconds.</h2></Reveal>
          <Reveal className="lp-film-frame" delay={80}>
            <video src="/landing/demo.mp4" poster="/landing/demo-poster.jpg" controls playsInline preload="none" aria-label="Product demo: paste a listing, approve posts, capture leads, answer messages" />
          </Reveal>
          <Reveal delay={120}><p className="lp-note">No sound needed. The people and homes in it are made up.</p></Reveal>
        </section>

        <section className="lp-sec lp-how" id="how" aria-labelledby="how-h">
          <Reveal><p className="lp-eyebrow">How it works</p><h2 id="how-h">Three steps. Then back to your clients.</h2></Reveal>
          <ol className="lp-steps">
            {STEPS.map((s, k) => <li key={s.n}><Reveal delay={k * 90}><span className="lp-step-n">{s.n}</span><h3>{s.title}</h3><p>{s.text}</p></Reveal></li>)}
          </ol>
        </section>

        <section className="lp-sec lp-product" id="product" aria-label="The product">
          <Reveal className="lp-row">
            <div className="lp-row-text">
              <p className="lp-eyebrow">Posts on autopilot</p>
              <h2>Launched before lunch.</h2>
              <p className="lp-lead">Shebly designs each post in your style and writes the caption from the facts you confirmed. You review them side by side and approve the batch once.</p>
              <ul className="lp-points">
                <li>{I.check}<span><strong>Your look, every time.</strong> Pick a style or make one from a post you like.</span></li>
                <li>{I.check}<span><strong>Edit anything.</strong> Captions, headlines, times, or the design itself on a canvas.</span></li>
                <li>{I.check}<span><strong>See what worked.</strong> Views, reach, likes, saves and shares on every post.</span></li>
              </ul>
            </div>
            <div className="lp-shot lp-shot-app"><img src={A('review')} alt="The review screen: a designed post, its caption and its publish time" loading="lazy" width="1354" height="1400" /></div>
          </Reveal>

          <Reveal className="lp-row lp-row-flip">
            <div className="lp-row-text">
              <p className="lp-eyebrow">Lead magnets in your bio</p>
              <h2>Give followers a reason to raise their hand.</h2>
              <p className="lp-lead">Build a buyer quiz or a home guide in minutes and put one link in your bio. Every person who finishes lands in your leads with their answers and the result they got.</p>
              <ul className="lp-points">
                <li>{I.check}<span><strong>Quizzes with results.</strong> Speak to a first-time buyer differently from a move-up buyer.</span></li>
                <li>{I.check}<span><strong>Designed guides.</strong> Share the first pages; ask for a handle to unlock the rest.</span></li>
                <li>{I.check}<span><strong>Comment a keyword.</strong> Have the link sent by DM to anyone who asks for it.</span></li>
              </ul>
            </div>
            <div className="lp-phones"><img src={A('phone-quiz-1')} alt="A buyer quiz on a phone" loading="lazy" /><img src={A('phone-quiz-result')} alt="The quiz result with matching homes" loading="lazy" /></div>
          </Reveal>

          <Reveal className="lp-row">
            <div className="lp-row-text">
              <p className="lp-eyebrow">Leads handled with AI</p>
              <h2>Nobody waits three days for a reply.</h2>
              <p className="lp-lead">Messages and comments arrive sorted by what the person wants. Each one has a reply drafted from the listing, so answering takes a tap, not a search through your camera roll.</p>
              <ul className="lp-points">
                <li>{I.check}<span><strong>Showing requests first.</strong> Spam and small talk are set aside.</span></li>
                <li>{I.check}<span><strong>Auto-send what is simple.</strong> You choose exactly which messages may go without review.</span></li>
                <li>{I.check}<span><strong>Follow-ups that happen.</strong> A nurture plan drafts the next message when it is due.</span></li>
              </ul>
            </div>
            <div className="lp-shot lp-shot-app lp-shot-wide"><img src={A('drafts')} alt="Reply drafts: a buyer's question about bedrooms and a garage with a reply ready to send" loading="lazy" width="1800" height="1920" /></div>
          </Reveal>
        </section>

        <section className="lp-dark" id="shebly" aria-labelledby="sh-h">
          <div className="lp-dark-in">
            <Reveal><p className="lp-eyebrow lp-eyebrow-light">Shebly</p><h2 id="sh-h">Ask. It gets done.</h2><p className="lp-lead">Shebly can do what the screens do. Tell it what you need in your own words. Anything that publishes, sends or deletes waits for your yes.</p></Reveal>
            <Reveal className="lp-chat" delay={100}>
              <p className="lp-me">Who is waiting on a reply from me?</p>
              <div className="lp-bot"><span className="lp-bot-mark">{I.spark}</span><div><p>Two people. <strong>@d.okafor</strong> asked how many bedrooms 2418 Juniper Lane has and whether there is a garage. <strong>@maya.keller</strong> asked to see it Saturday morning.</p></div></div>
              <p className="lp-me">Tell Maya Saturday at 11 works</p>
              <div className="lp-bot"><span className="lp-bot-mark">{I.spark}</span><div><p>Send this reply on Instagram?</p><blockquote>Hi Maya, yes, it is still available. Saturday at 11:00 AM works for a showing. See you then.</blockquote><p className="lp-bot-actions"><span className="lp-yes">Yes, go ahead</span><span className="lp-no">No, leave it</span></p></div></div>
              <ul className="lp-asks" aria-label="Other things to ask"><li>Pause everything this weekend</li><li>Make post 2 shorter</li><li>Book a showing for Jordan on Sunday at 2</li><li>How did last week's posts do?</li></ul>
            </Reveal>
          </div>
        </section>

        <section className="lp-sec lp-more" aria-labelledby="more-h">
          <Reveal><p className="lp-eyebrow">After the DM</p><h2 id="more-h">The rest of the job is in here too.</h2><p className="lp-lead">From the first follow-up to the closing table and the year after.</p></Reveal>
          <ul className="lp-grid">{MORE.map((m, k) => <li key={m.title}><Reveal delay={(k % 4) * 60}><span className="lp-tile">{m.icon}</span><h3>{m.title}</h3><p>{m.text}</p></Reveal></li>)}</ul>
        </section>

        <section className="lp-sec lp-guard" aria-labelledby="g-h">
          <Reveal className="lp-guard-in">
            <div><span className="lp-tile lp-tile-ink">{I.shield}</span><h2 id="g-h">You stay the licensed professional.</h2><p className="lp-lead">Your name is on every post and message, so the controls are yours.</p></div>
            <ul>
              <li><strong>Approval covers exactly what you saw.</strong> The account, the captions, the images and the times.</li>
              <li><strong>Facts come from the listing.</strong> A caption with a price that does not match the confirmed listing is refused.</li>
              <li><strong>Written with fair housing in mind.</strong> Copy describes the home, never who should live in it.</li>
              <li><strong>Pause in one tap.</strong> Stop one launch or all publishing, from any screen or by asking Shebly.</li>
            </ul>
          </Reveal>
        </section>

        <section className="lp-sec lp-faq" id="faq" aria-labelledby="faq-h">
          <Reveal><p className="lp-eyebrow">FAQ</p><h2 id="faq-h">Questions.</h2></Reveal>
          <div className="lp-faq-list">
            {FAQ.map(([q, a], k) => (
              <div key={q} className={`lp-q ${open === k ? 'is-open' : ''}`}>
                <h3><button type="button" aria-expanded={open === k} aria-controls={`lp-a-${k}`} onClick={() => setOpen(open === k ? null : k)}>{q}<span aria-hidden="true">+</span></button></h3>
                <div id={`lp-a-${k}`} hidden={open !== k}><p>{a}</p></div>
              </div>
            ))}
          </div>
        </section>

        <section className="lp-final" aria-labelledby="fin-h">
          <h2 id="fin-h">Every listing, <em>posted.</em> Every lead, <em>answered.</em></h2>
          <p>Paste your next listing and see the posts in a few minutes.</p>
          <div className="lp-cta-row"><Cta /><button type="button" className="lp-btn lp-btn-ghost" onClick={() => setDemo(true)}><span className="lp-play">{I.play}</span>Watch the demo</button></div>
        </section>
      </main>

      <footer className="lp-foot">
        <Logo />
        <p>Product images show a demo workspace. The people, homes and numbers in them are made up.</p>
        <p className="lp-foot-links"><Link to="/login">Sign in</Link><Link to="/signup">Start free</Link><span>Equal Housing Opportunity</span></p>
      </footer>
      {demo && <Demo onClose={() => setDemo(false)} />}
    </div>
  );
}
