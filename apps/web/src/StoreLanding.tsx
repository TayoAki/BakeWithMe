// The public landing page of the store product. Every mock-up on it is drawn here, showing made-up people and a made-up brand.
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { product } from './product';
import './store-landing.css';

const ico = (d: ReactNode, size = 20) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  arrow: ico(<path d="M5 12h14M13 6l6 6-6 6" />, 18),
  check: ico(<path d="m5 12.5 4.5 4.5L19 7.5" />, 16),
  chat: ico(<path d="M12 4a8 8 0 1 1-3.600 15.100L4.500 20l.900-3.700A8 8 0 0 1 12 4z" />),
  send: ico(<path d="M20 4 3.5 10.500l6.500 2.500 2.500 6.500z" />),
  bag: ico(<><path d="M5.500 8h13l-1 12h-11z" /><path d="M9 8V6.500a3 3 0 0 1 6 0V8" /></>),
  cal: ico(<><rect x="4" y="5.500" width="16" height="14.500" rx="2.500" /><path d="M4 10h16M8.500 3.500v4M15.500 3.500v4" /></>),
  users: ico(<><circle cx="9" cy="8.500" r="3.200" /><path d="M3 19.500c.600-3.300 3-5 6-5s5.400 1.700 6 5M16 5.700a3.200 3.200 0 0 1 0 5.600M17.500 14.800c1.900.600 3.100 2.200 3.500 4.700" /></>),
  shield: ico(<><path d="M12 3.500 5 6v5.500c0 4.300 2.900 7.600 7 9 4.100-1.400 7-4.700 7-9V6z" /><path d="m9 12 2.200 2.200L15.200 10" /></>),
  key: ico(<><circle cx="8" cy="15" r="3.500" /><path d="m10.500 12.500 8-8M15.500 7.500l2.500 2.500" /></>),
  link: ico(<><path d="M10 14a4.500 4.500 0 0 0 6.400 0l3-3a4.500 4.500 0 0 0-6.400-6.400l-1 1" /><path d="M14 10a4.500 4.500 0 0 0-6.400 0l-3 3a4.500 4.500 0 0 0 6.400 6.400l1-1" /></>),
  spark: ico(<path d="M12 3.500l1.900 5.100 5.100 1.900-5.100 1.900L12 17.500l-1.900-5.100L5 10.500l5.100-1.900z" />),
  store: ico(<><path d="M4 9.500 5.500 4.500h13L20 9.500M5 9.500V20h14V9.500" /><path d="M4 9.500a2.700 2.700 0 0 0 5.300 0 2.700 2.700 0 0 0 5.400 0 2.700 2.700 0 0 0 5.300 0M10 20v-5h4v5" /></>),
  heart: ico(<path d="M12 20s-7.500-4.600-7.500-10A4.300 4.300 0 0 1 12 7.400 4.300 4.300 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z" />, 16),
};

const Cta = ({ children = 'Start free', quiet = false }: { children?: ReactNode; quiet?: boolean }) => <Link to="/signup" className={`sl-btn ${quiet ? 'sl-btn-quiet' : 'sl-btn-solid'}`}>{children}{I.arrow}</Link>;
const Av = ({ n, tone = 0 }: { n: string; tone?: number }) => <span className={`sl-av sl-av-${tone}`} aria-hidden="true">{n}</span>;

/** A comment with the reply that answers it, as it reads under a post. */
function Thread({ who, initials, tone, said, tag, reply, note, alt }: { who: string; initials: string; tone: number; said: string; tag: string; reply?: string; note?: string; alt?: string[] }) {
  return (
    <div className="sl-thread">
      <div className="sl-comment"><Av n={initials} tone={tone} /><div><p className="sl-who">{who}<span className="sl-tag">{tag}</span></p><p>{said}</p></div></div>
      {reply && <div className="sl-comment sl-reply"><Av n="LA" tone={9} /><div><p className="sl-who">lune.atelier<span className={`sl-sent${note ? ' is-wait' : ''}`}>{!note && I.check}{note ?? 'Sent'}</span></p><p>{reply}</p></div></div>}
      {alt && <div className="sl-alts">{alt.map((a, i) => <p key={a} className="sl-alt"><span>Option {i + 2}</span>{a}</p>)}</div>}
    </div>
  );
}

const JOBS: { id: string; tab: string; sub: string; title: string; text: string; points: string[]; mock: ReactNode }[] = [
  {
    id: 'reply', tab: 'Answer comments', sub: 'In your words', title: 'Every question under a post gets a real answer',
    text: 'Each comment is read, sorted by what the person wants, and answered from your own product details: the price, the sizes, what is in stock.',
    points: ['Drafted before you open the app', 'States only what your product page states', 'You send with one tap, or let routine answers go on their own'],
    mock: <><Thread who="sara.mlk" initials="SM" tone={1} said="How much is the linen dress? 😍" tag="Price question" reply="The Marlow Linen Dress is $148. The link is in our bio 🤍" />
      <Thread who="t.okafor" initials="TO" tone={2} said="Does it come in a medium?" tag="Product question" reply="The Marlow Linen Dress comes in XS, S, M, L and XL. Happy to send measurements if that helps!" /></>,
  },
  {
    id: 'dm', tab: 'Comment to DM', sub: 'With the link', title: 'Turn "how much?" into a conversation',
    text: 'A link under a post cannot be tapped. So the answer goes to the commenter as a private message with the product link, and a short note under the post tells them to look.',
    points: ['One private message per comment, as Instagram allows', 'Says which comment it answers, so it never arrives out of nowhere', 'Keyword replies too: comment GUIDE, get the size guide'],
    mock: <div className="sl-dm"><p className="sl-dm-head"><Av n="SM" tone={1} />sara.mlk</p>
      <p className="sl-bubble sl-bubble-out">Hi! You commented "How much is the linen dress?" on our post about the Marlow Linen Dress. It is $148.</p>
      <p className="sl-bubble sl-bubble-out sl-linkcard">{I.link}<span><strong>Marlow Linen Dress</strong><span>lune-atelier.com/marlow-linen-dress</span></span></p>
      <p className="sl-bubble">Perfect, ordering now 🙌</p></div>,
  },
  {
    id: 'inbox', tab: 'One inbox', sub: 'Comments and DMs', title: 'Comments and messages in one place',
    text: 'No more hunting through notifications. Every comment and DM sits in one list, most urgent first, with the product it is about beside it.',
    points: ['Order problems and complaints rise to the top', 'Spam is filtered out of your way', 'Tie any post or reel to a product, so comments on it are answered about that product'],
    mock: <div className="sl-inbox">{[['MD', 3, 'marcus.d', 'My order arrived a size too small, can I exchange it?', 'Needs you', 'red'], ['SM', 1, 'sara.mlk', 'How much is the linen dress? 😍', 'Price question', 'amber'], ['TO', 2, 't.okafor', 'Does it come in a medium?', 'Question', 'amber'], ['AV', 4, 'ava.wears', 'Obsessed with this!!', 'Kind words', 'green']].map(([a, t, w, s, tag, c]) => (
      <div className="sl-row" key={String(w)}><Av n={String(a)} tone={Number(t)} /><div><p className="sl-who">{w}</p><p className="sl-row-text">{s}</p></div><span className={`sl-chip sl-chip-${c}`}>{tag}</span></div>))}</div>,
  },
  {
    id: 'people', tab: 'Customers', sub: 'Built as you go', title: 'Everyone who writes in becomes a customer record',
    text: 'The person who asked about sizing last month and bought this week is one record, with everything they said and what they asked about.',
    points: ['Followers, shoppers, customers and VIPs, sorted as they engage', 'Follow-ups planned so nobody is forgotten', 'No spreadsheet, no copy and paste'],
    mock: <div className="sl-person"><div className="sl-person-head"><Av n="SM" tone={1} /><div><p className="sl-who">Sara M.<span className="sl-chip sl-chip-amber">Shopper</span></p><p className="sl-row-text">@sara.mlk · can be messaged now</p></div></div>
      <ul className="sl-timeline"><li><span />Asked the price of the Marlow Linen Dress<em>Today</em></li><li><span />Got the link by private message<em>Today</em></li><li><span />Commented on the lookbook reel<em>12 days ago</em></li><li><span />Started following<em>3 weeks ago</em></li></ul></div>,
  },
];

const FEATURES: [ReactNode, string, string][] = [
  [I.store, 'Start from your store', 'Connect WooCommerce or Square, or paste your shop address. Products come in with their prices, sizes and photos.'],
  [I.spark, 'Posts drafted for you', 'Pick a product and get a photo post, a carousel and a story, written from its real details and designed in your style.'],
  [I.cal, 'Scheduled, then published', 'Approve the batch once. Each post goes out at its time, and you see when it is live.'],
  [I.chat, 'Replies in draft or on their own', 'Review every reply, or let thank-yous and plain facts send automatically while everything else waits for you.'],
  [I.send, 'Keyword replies', 'Choose a word, write the reply, and pick where it listens: comments, DMs, or both.'],
  [I.shield, 'Guardrails on every reply', 'A draft that promises a discount, a delivery date or anything your details do not say is stopped before it is sent.'],
  [I.bag, 'New in, back in stock, on sale', 'When something changes in your store, the post about it is drafted for you.'],
  [I.users, 'Customers, not just followers', 'Each person who comments or messages is kept, with their history and where they are in the journey.'],
  [I.key, 'You stay in control', 'Nothing goes out until you approve it, unless you switch auto mode on. One switch pauses everything.'],
];

const STEPS: [string, string][] = [
  ['Connect your store and Instagram', 'Read-only access to your products, and the official Instagram connection for posting and replying.'],
  ['Pick a product', 'Its details and photos are confirmed once. From then on they are the only facts a post or reply may state.'],
  ['Approve the posts', 'Read the drafts, change what you like, and schedule them together.'],
  ['Answer from one inbox', 'Comments and messages arrive already drafted. Send them, edit them, or let the routine ones go on their own.'],
];

const FAQ: [string, string][] = [
  ['Will this get my Instagram account restricted?', 'It uses Instagram\'s official connection for businesses, the same one scheduling and inbox tools use. It never logs in as you, never messages people who have not written to you first, and sends at most one private message per comment, which is what Instagram allows.'],
  ['Does it post or reply without asking me?', 'Not unless you say so. By default every post and every reply waits for you. Auto mode is a switch you turn on, separately for posts and for replies, and you can turn it off at any time.'],
  ['What stops the AI from saying something wrong?', 'A reply may only state what your confirmed product details state. A draft that quotes a different price, promises shipping or a discount, says you do not offer something, or links anywhere but your product page is thrown away and replaced with a plain answer that waits for you.'],
  ['Which stores work?', 'WooCommerce and Square can be connected directly. For any other shop, paste a product link or your shop address and the details are read from the page.'],
  ['Do I need a business Instagram account?', 'Yes. Instagram only lets business and creator accounts connect tools like this one. Switching is free and takes a minute in the Instagram app.'],
];

export function StoreLanding() {
  const name = product().name;
  const [job, setJob] = useState(JOBS[0].id);
  const current = JOBS.find((j) => j.id === job)!;
  return (
    <div className="sl">
      <a className="sl-skip" href="#sl-main">Skip to content</a>
      <header className="sl-nav">
        <div className="sl-wrap sl-nav-in">
          <span className="sl-logo"><span className="sl-logo-mark" aria-hidden="true">{name[0]}</span>{name}</span>
          <nav aria-label="Sections"><a href="#how">How it works</a><a href="#features">Features</a><a href="#faq">Questions</a></nav>
          <div className="sl-nav-cta"><Link to="/login" className="sl-login">Sign in</Link><Cta>Start free</Cta></div>
        </div>
      </header>

      <main id="sl-main">
        <section className="sl-hero">
          <div className="sl-wrap">
            <p className="sl-pill"><span>For fashion brands</span>Run your brand from Instagram</p>
            <h1>Your shop posts.<br />Your comments answered.</h1>
            <p className="sl-sub">{name} turns your products into Instagram posts, answers the comments and messages they bring, and keeps every customer on record.</p>
            <div className="sl-hero-cta"><Cta>Start free</Cta><a className="sl-btn sl-btn-quiet" href="#how">See how it works</a></div>
            <p className="sl-fine">Nothing is posted or sent until you approve it.</p>
            <div className="sl-stage" aria-label="An example: a post, the comments on it, and the replies">
              <div className="sl-post"><div className="sl-post-img"><span className="sl-post-tag">New drop</span><p className="sl-post-title">Marlow Linen Dress</p><p className="sl-post-price">$148</p></div>
                <p className="sl-post-cap"><strong>lune.atelier</strong> Washed linen, side pockets, a tie at the back. In ecru and black.</p><p className="sl-post-meta">{I.heart}Published Tuesday, 6:00 pm</p></div>
              <div className="sl-stage-side">
                <Thread who="sara.mlk" initials="SM" tone={1} said="How much is the linen dress? 😍" tag="Price question" reply="The Marlow Linen Dress is $148. The link is in our bio 🤍" />
                <Thread who="t.okafor" initials="TO" tone={2} said="Does it come in a medium?" tag="Product question" reply="The Marlow Linen Dress comes in XS, S, M, L and XL. Happy to send measurements if that helps!" note="Waiting for you" />
              </div>
            </div>
          </div>
        </section>

        <section className="sl-sec" aria-labelledby="jobs-title">
          <div className="sl-wrap">
            <h2 id="jobs-title">What it takes off your plate</h2>
            <p className="sl-lead">Four jobs that eat an evening, done before you open the app.</p>
            <div className="sl-tabs" role="tablist" aria-label="Jobs">
              {JOBS.map((j) => <button key={j.id} type="button" role="tab" aria-selected={job === j.id} className={job === j.id ? 'is-on' : ''} onClick={() => setJob(j.id)}><strong>{j.tab}</strong><span>{j.sub}</span></button>)}
            </div>
            <div className="sl-job" role="tabpanel">
              <div className="sl-job-mock">{current.mock}</div>
              <div className="sl-job-text"><h3>{current.title}</h3><p>{current.text}</p><ul>{current.points.map((p) => <li key={p}>{I.check}{p}</li>)}</ul><Cta>Start free</Cta></div>
            </div>
          </div>
        </section>

        <section className="sl-sec sl-dark" aria-labelledby="why-title">
          <div className="sl-wrap sl-why">
            <div><h2 id="why-title">Selling on Instagram is a second job</h2>
              <ul className="sl-pains"><li>Posts that never get made because the week ran out</li><li>"How much?" sitting unanswered under a post for two days</li><li>Customers you cannot find again once the notification is gone</li></ul></div>
            <div><h2>One app does the routine part</h2><p>Your products are already written up in your store. {name} uses them to draft the posts, answer the questions and remember the people, and hands you only the decisions.</p></div>
          </div>
        </section>

        <section className="sl-sec" id="features" aria-labelledby="feat-title">
          <div className="sl-wrap">
            <h2 id="feat-title">Everything from product to customer</h2>
            <p className="sl-lead">One flow, not five tools.</p>
            <div className="sl-grid">{FEATURES.map(([icon, title, text]) => <article key={title} className="sl-card"><span className="sl-card-ico">{icon}</span><h3>{title}</h3><p>{text}</p></article>)}</div>
          </div>
        </section>

        <section className="sl-sec sl-tint" aria-labelledby="rule-title">
          <div className="sl-wrap sl-rule">
            <div><h2 id="rule-title">You decide what happens on its own</h2><p>Keep every reply for review, let the routine ones go, or answer product questions by private message with the link. Each is its own switch, and each can be turned off in one tap.</p>
              <ul className="sl-checks"><li>{I.check}Thank-yous and plain facts can send automatically</li><li>{I.check}Complaints, refunds and anything sensitive always wait for you</li><li>{I.check}A daily limit on automatic replies, per post</li></ul></div>
            <div className="sl-rulecard" aria-label="An example of an automatic reply rule">
              <p className="sl-rule-row"><span>When</span><strong>someone comments</strong><em>GUIDE</em></p>
              <p className="sl-rule-row"><span>Listen in</span><strong>Comments only</strong></p>
              <p className="sl-rule-row"><span>Then</span><strong>send a private message</strong></p>
              <p className="sl-bubble sl-bubble-out">Here is the size guide you asked for: lune-atelier.com/size-guide</p>
              <p className="sl-rule-foot">Once per person</p>
            </div>
          </div>
        </section>

        <section className="sl-sec" id="how" aria-labelledby="how-title">
          <div className="sl-wrap">
            <h2 id="how-title">How it works</h2>
            <ol className="sl-steps">{STEPS.map(([t, d], i) => <li key={t}><span className="sl-step-n">{i + 1}</span><h3>{t}</h3><p>{d}</p></li>)}</ol>
          </div>
        </section>

        <section className="sl-sec sl-tint" id="faq" aria-labelledby="faq-title">
          <div className="sl-wrap sl-faq">
            <h2 id="faq-title">Questions</h2>
            <div>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
          </div>
        </section>

        <section className="sl-final"><div className="sl-wrap"><h2>Ready for your evenings back?</h2><p>Connect your store, pick a product, and see the first posts drafted in a few minutes.</p><Cta>Start free</Cta></div></section>
      </main>

      <footer className="sl-foot"><div className="sl-wrap"><span className="sl-logo"><span className="sl-logo-mark" aria-hidden="true">{name[0]}</span>{name}</span><span>The people and the brand shown on this page are made up for illustration.</span><Link to="/login">Sign in</Link></div></footer>
    </div>
  );
}
