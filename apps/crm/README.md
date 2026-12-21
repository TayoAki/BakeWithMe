# The new app shell

This is the front end the product is moving to. It is served under `/crm/` beside the current app (`apps/web`),
and a store's home address opens it.

- **Live on the real backend:** Today, Inbox (one thread per person), Contacts, Pipeline, Comments and Follow-ups.
  They call `/api/shell/*` through `src/api/http.ts`.
- **Coming soon:** Automations, Content, Journey, Quiz funnels, Broadcasts, Link in bio, Integrations and Reports.
  Their screens are kept in `src/screens/later/`, out of the build, and the app shows a "Coming soon" page
  (`src/screens/Soon.tsx`) that points at the nearest thing in the current app.
- `src/api/mock.ts` and `src/data/fixtures.json` are the sample-data implementation the screens were designed
  against. Nothing in the build uses them; they document the shape each screen expects.

    npm run -w apps/crm build     # type-check and build into apps/crm/dist

The notes below are the original design notes for the sample-data prototype.

---

# igcrm frontend (simulated data)

Vite + React + TypeScript. Every screen runs on `src/data/fixtures.json`, whose tables and
columns mirror the backend plan's Postgres model (orgs, users, ig_accounts, contacts, threads,
messages, posts, comments, pipeline_stages, deals, tasks, automations, automation_runs, webhook_events).

    npm install
    npm run dev                       # http://localhost:5173
    python3 scripts/make_fixtures.py  # regenerate the JSON
    npm run build && npx vite preview --port 4173 && node scripts/walk.mjs walk   # click-through test, 39 screenshots

## Swapping in the real backend
- `src/api/crm.ts` is the only interface the screens use (`CrmApi`). `src/api/mock.ts` implements it in memory.
- Write `HttpCrm implements CrmApi` that calls the backend, and push a change event from a websocket/SSE
  into `subscribe()` so lists refresh. Export it as `crm` instead of the mock.
- `src/api/rules.ts` holds Instagram's messaging rules (24h window, human agent tag up to 7 days,
  one private reply per comment within 7 days). The backend should enforce the same rules.
- The `Simulator` part of the mock (Simulate button) stands in for webhooks: message.received,
  message.sent (crm / native_app), message.failed, comment.received.

## v2 additions
- Media: `messages.attachments` (image, audio, share, story_mention). Photos can be sent from the composer.
- AI: `ai_settings` (agent on/off, knowledge answers, handoff words, suggestions). `suggestReplies()` and the agent are keyword-based in the mock; the real backend should call Claude.
- Multi-step automations: actions include `ask` (waits, validates, saves to a contact field), `send_message`, `handoff`, and any step can carry `if: { contains, negate }`. Runtime state lives in `flow_runs`.
- Triggers: `story.mention`, `ad.click` (with `ad_ref` on the thread).
- Reports: `report(days)` computes reply times, leads by source, win rate, missed windows; `pipeline_snapshots` feeds the chart.
- Saved replies, custom field definitions, CSV import/export, multiple `ig_accounts`, roles (owner/admin/agent; agents only see their own and unassigned conversations).
- Tests: `node scripts/walk.mjs walk` (39 steps) and `node scripts/walk2.mjs walk2` (27 steps).

## v3 additions (flow builder, broadcasts, integrations, link in bio)
- Visual flows: `automations.graph` = nodes (trigger, message, private_reply, ask, condition, tag, deal, task, wait, handoff, booking_link, integration) and edges from ports (next, yes/no, answered/timeout). `src/api/flow.ts` holds ports, validation (one trigger, no loops, Instagram's private-reply rule, unconnected steps, disconnected apps) and the dry-run used by Test run. `flow_runs` park on `node_id` waiting for an answer or a time; `tick()` wakes them.
- Broadcasts: audience filters (tags, stages, sources, account); only contacts inside the 24h window and not unsubscribed get it. STOP / START replies unsubscribe and resubscribe. Scheduled sends go out on `tick()`.
- Integrations: Shopify (orders in the lead panel), Calendly (booking link, meetings), Slack, Google Sheets, Zapier, Make (simulated connect), outgoing webhooks with signed secret, delivery log and retry (a URL containing "fail" returns 500), API keys shown once.
- Link in bio: `bio_pages` with DM, form, booking, shop and link buttons. Forms create or update contacts (source `link_in_bio`), deals and follow-ups; the DM button opens a thread with a ref that fires `bio.dm` flows. `bio_daily` rolls up views and taps.

## v4 additions (Kommo gaps)
- Stage triggers (`stage.entered`) fire whenever a deal is created in or moved to a stage; every move is recorded in `stage_events`. Time triggers: `window.closing` (they wrote last) and `no_reply` (you wrote last, X hours, window still open).
- New leads column: `contacts.triage` pending / accepted / declined, with accept, decline (reason) and link to an existing contact (merges conversations, comments, deals, fields).
- Round robin: `assign_settings` (members, skip away, on accept or on arrival); `users.away`.
- Saved segments for broadcasts with live counts; stage drop-off report (`dropOff(days)`).
- Tests: `walk3.mjs` (v3) and `walk4.mjs` (v4), alongside walk and walk2.

## v5 additions (the rest of the Kommo list)
- Duplicates: `findDuplicates()` matches by email, phone and similar name; `mergeContacts(keep, drop, picks)` lets you choose the value per field; `dismissDuplicate`. `crm_settings.auto_link_duplicates` makes forms and bookings join an existing contact on the same email or phone.
- Website: embed snippet, website form (`submitBioForm(..., 'website')`), chat button (`websiteChat`, source `website`) and a booking page (`bookingSlots`, `createBooking`) that creates the lead, deal, meeting and prep follow-up.
- Flows: `date.field` trigger (X days before or after a date field, once per contact and date), follower condition, `assign` (round robin or a person) and `set_field` steps.
- AI agent rules: `ai_settings.rules` (When they share an email / mention a wedding / ask the price / want to book / sound upset, Do fill a field / tag / move the deal / send the booking link / hand off). Every action is written to `activity` and shown in the conversation.
- Copilot: `copilotSuggest` reads the chat and proposes field values with the quote; nothing changes until `copilotApply`.
- Goals (`goals`, progress against month pace) and ROI per post and ad (`roi()`, first touch, editable `ad_spend`, return = won / spend). Attribution in the lead panel and profile (`attribution`).
- Activity log for owners and admins (`listActivity`, filter by person, automations or AI). Round robin weights (1x to 3x).
- Tests: `walk5.mjs` (28 checks), alongside walk to walk4.

## v6: First 1000 followers (the ig-first-1000-kit, built in)
- New screen `#/grow` ("First 1000" in the side nav), with tabs: Today's list, Audience, Source brands, Follow-backs, Settings.
- `src/api/growth.ts` ports the kit's logic: the 0-100 score and A/B/C/D tiers (`lib/score.mjs`), exclusions with reasons (own account, source brands, suppressed, already tracked, verified, business, shop/agency names, spam comments), the follow tracker statuses and follow-back report by source, tier and signal (`lib/tracker.mjs`), and the spend estimates at treg list prices (`lib/mine.mjs`, `track.mjs`).
- `src/api/growthMock.ts` implements `GrowthApi` (`crm.growth`) in memory with simulated collection, similar brands and follower checks, plus 12 days of seeded history. The backend should call the data provider the kit uses, behind the same gates.
- Gates kept from the kit: a one-time data notice (third-party Instagram data, not the official API), owner/admin only for paid steps, an estimate and a second click before every spend, a per-run spend cap that stops a run early, a daily follow cap (25), retention purge of comment snippets (30 days), and a never-list (suppression) list. The app never follows, likes or messages anyone; the person follows by hand in Instagram and ticks them off.
- CRM tie-in: follow-backs set `contacts.follows_you`; Simulate > "A follow-back messages you" opens a DM tagged `first-1000`, linked from the Follow-backs tab.
- Tests: `walk6.mjs` (30 checks), alongside walk to walk5.

## v7: Content studio, customer journey and Today (from the Steph "digital home" walkthrough)
- `#/home` (Today): a morning screen with what still needs you (unread DMs, new leads, follow-ups, drafts), a progress ring, posting streak, this week's wins, what's going out today, the top question from DMs and the best converting platform. When everything is cleared it says so.
- `#/journey` (Customer journey): engaged -> in the DMs -> gave email -> booked -> paid for 30 or 90 days; a flow chart from platform to way in (comment keyword, link in bio, story reply, ad, DM) to outcome; tables by platform and by way in; an A/B test of the first DM after a keyword comment (two-proportion z test, sample size hint); and "See what they see", phone frames built from the live automations, which flags keywords with no flow.
- `#/content` (Content), tabs:
  - Planner: week calendar, drafts, results per post (views, shares, follows, leads), sort by newest or most views.
  - Media library: files from a watched cloud folder, tagged by AI for activity, shot type, content type, people, place and shape; free-text search plus filters; used and unused; edit any tag. "Check the inbox folder" simulates new files arriving and being tagged.
  - Composer (`#/content/compose/<id|new>`): post, carousel, reel or story to Instagram accounts (post, reel, trial reel, reel and trial reel, story), Facebook Page (post, reel, both, story), TikTok (sent to the TikTok inbox, since TikTok only lets audited apps post directly), YouTube Shorts (title) and Pinterest. Hashtag suggestions, hashtags in a comment, first comment plus up to two timed comments, user tags, up to 3 collaborators, best time from your own history or a set time. Keywords in the caption or first comment are matched to comment automations, and missing ones are flagged.
  - Batch trial reels: clips x hooks (two lines, the second at 3s), every hook on every clip or one clip per hook, spread at N a day from 9 AM to 9 PM UTC with the same hook never twice a day, scheduled as trial reels (plus TikTok inbox if wanted).
  - Ideas from your DMs: questions from IG and FB DMs and comments plus TikTok comments grouped into themes with counts, trend, quotes and content ideas; carousel ideas open the carousel maker (4:5 slides, photo per slide, reorder) which hands off to the composer.
- Code: `src/api/studio.ts` (pure logic: search, keyword check, best time, batch spread, research, journey), `src/api/studioMock.ts` (StudioApi, seeded data; `crm.studio`), screens `Home.tsx`, `Content.tsx`, `Journey.tsx`, shared bits in `src/ui/studio.tsx`.
- Backend notes: tagging should call a vision model on upload; publishing runs at the scheduled time through each platform's API (Instagram has no native scheduling), first and timed comments are posted by the backend after publish, and a published post with a keyword should be attached to the matching comment flow. The A/B split needs a split step in the flow engine.
- Tests: `node scripts/walk7.mjs walk7` (31 checks), alongside walk to walk6.

## v8: Quiz funnels (`#/quizzes`, public page `#/q/<slug>`)
- Landing page -> 5 to 8 questions -> email screen -> personalized result -> follow-up emails. `src/api/quiz.ts` holds the model, scoring (each answer gives points to results), the written diagnosis (quotes their answers back using each answer's "result page says" line; answers with a tag like `hot-date` always make the cut), validation before publishing, funnel stats and the brief-to-draft templates (Product match, Diagnosis / scorecard, Lead qualifier). The real backend writes the draft and the diagnosis with Claude from the same inputs.
- `src/api/quizMock.ts` implements `QuizApi` (`crm.quizzes`). Public endpoints `view`, `start`, `answer`, `complete`, `ctaClick` take no login and validate everything. `complete()` goes through the CRM host: match the contact by Instagram username, then email or phone (no duplicates), save answers to mapped fields (e.g. budget), tag (quiz tag + result tag + answer tags), create a deal sized by the result, round robin, a follow-up (1 hour for hot answers), Slack, and fire `quiz.completed`.
- New flow trigger `quiz.completed` (filter by quiz and result). New lead source `quiz`; attribution shows "Quiz: <name>".
- Builder tabs: Landing & questions (points grid per result, field mapping, per-answer insight and tag), Results (headline, summary, next steps, button: booking / DM / link, tag, deal value), Lead capture & CRM, Follow-up emails (delay, per-result targeting, preview with placeholders), Share (per-channel tracked links, add to link in bio, comment-keyword flow, embed). Phone preview on the right jumps to whatever you edit.
- Dashboard: funnel with step conversion, per-question drop-off, results mix with won value, channels, daily chart, email performance, answer breakdown. Leads: filter by result, CSV export, detail with the result they saw, answers and email status. Contacts show a Quiz result card.
- New quiz: pick a format, brief it in a few words, and the draft uses CRM signals (what people DM about most, where leads come from, average won deal, best post hook) and lists why.
- Simulator: "Someone takes the live quiz". Test: `node scripts/walk8.mjs walk8` (31 checks, 21 screenshots).

## v9: usability fixes from the 1,000-user flow simulation
- Phone navigation: the tab bar shows labels (Today, Inbox, Contacts, Pipeline, More). More opens a sheet with every other screen, so Settings, Comments, Automations, Link in bio, Broadcasts, Quizzes, Reports, Integrations and First 1000 are reachable on a phone again (Settings had dropped out of the phone bar in v7). Settings sections have their own routes (`#/settings/ai`, `#/settings/team`, ...).
- Today: a "Get set up" checklist (connect Instagram, comment keyword auto-DM, link in bio, AI suggestions, invite team) with one button per step to the exact screen. It hides itself when everything is done, or with Hide.
- Flow builder: a "+" under every open output (one per branch for Answered / No answer and Yes / No) adds the next step already joined, so building a flow no longer needs dragging between dots. Below a private reply in a comment flow, message steps are disabled up front, with the reason, instead of failing on save.
- Quizzes: each answer has one "Points to" dropdown by default. The points grid is still there under Advanced scoring, and opens by itself for questions whose answers already split points.
- Broadcasts: pick who first, then see "8 of 19 can get this right now" with why the others can't (24h window, STOP, never messaged), then write the message.
- Composer: the usual format per platform is pre-picked and shown as text. "Change how it posts" reveals the per-platform selects.
- Plain-language help where people stalled: New leads column (Accept / Link / Decline), likely duplicates first in the Link picker, Comments (private reply rule), trial reels, A/B verdict on Journey, ROI and attribution on Reports, round robin "Assign when", and one-tap popular AI rules.
- Tests: `walk9.mjs` (24 checks), alongside walk to walk8, all passing.

## v10: the remaining hard spots
- Flow builder, Condition step: quick picks (They said yes / no, Budget over $800, No email yet, Follows you, Tagged "hot") and a live sentence that says when the flow takes Yes. The canvas tip now points to "+".
- Quizzes: while a quiz isn't live, the builder lists everything that blocks publishing as you edit, each with "Go there" (opens the right tab) and, where the answer is obvious, "Fix it for me" (`autoFix()` in `src/api/quiz.ts`: point a free answer at a result nobody can reach, make the link from the name, use the name as headline, switch off an incomplete email).
- Grow followers (was "First 1000" in the nav): a four-step guide until today's list exists (data notice, add brands, collect, build the list), and the Source brands tab is in that order. The data notice and the two-step spend confirm are unchanged on purpose.
- Link in bio: a booking or shop button with Calendly or Shopify not connected shows a paste-your-link Connect box right in the button editor.
- Tests: `walk10.mjs` (11 checks), alongside walk to walk9, all passing.

## v11: last friction in quizzes, round robin and flows
- Quizzes: "What gets saved to the contact" on the Lead capture tab lists every question with its contact field, suggests a field from the wording (`suggestField()` in `src/api/quiz.ts`: budget, email, phone, dates, event type, or a custom field named in the question) and applies all suggestions in one tap. The question editor offers the same suggestion inline.
- Round robin ("Share new leads"): a plain summary of who gets leads and who's next, one button to split new leads evenly between everyone, and the extras (when to assign, bigger shares, skip away) under More options. Invite roles say what they mean.
- Flow builder: a blank flow opens on the trigger; Checks has "Fix it", "Connect it" and "Remove it"; Test run has quick scenarios (They answer "yes" / "no" / never answer).
- walk10 grows to 19 checks; walk4 and walk5 follow the round robin wording.

## v11.1: Grow followers hidden behind a feature flag
- `src/lib/features.ts` holds feature flags. `growFollowers` is off by default because the feature relies on paid, unofficial third-party Instagram data. While it's off, Grow followers is left out of the desktop nav and the phone More sheet, `#/grow` falls back to Today, and the "A follow-back messages you" simulation is hidden. The code, data and API are unchanged.
- Turn it back on for everyone by setting `growFollowers: true` in `src/lib/features.ts`, or for one browser with `localStorage.setItem('igcrm.feature.growFollowers', '1')`. `walk6.mjs` does the latter, so the feature stays tested.
