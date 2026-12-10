// Shebly's hands. Every action on a screen is a request to this app's own API, so the assistant works through the
// same requests, as the same person, with the same permission checks and the same validation. Reads and reversible
// changes run straight away; anything that publishes, sends to a person or deletes is proposed and waits for a yes.
import { z } from 'zod';
import { emit, many, one, withWorkspace } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { recordUsage } from '../lib/usage.js';
import { isFashion, pack } from '../vertical/index.js';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
interface Tool { name: string; about: string; method: Method; path: string; body?: string; query?: string; confirm?: string; doing?: string }
const t = (name: string, method: Method, path: string, about: string, extra: Partial<Tool> = {}): Tool => ({ name, method, path, about, ...extra });

/** The catalogue. `confirm` is the question put to the person before the request is made. */
export const TOOLS: Tool[] = [
  // listings
  t('listings_list', 'GET', '/api/listings', 'All listings with status and photo counts.', { doing: 'Looking at your listings' }),
  t('listing_get', 'GET', '/api/listings/:id', 'One listing: facts, version, photos (with ids and alt text), missing fields.'),
  t('listing_create', 'POST', '/api/listings', 'Add a listing by hand, or import one from its public page.', { body: '{address, city, state, zip, price, beds, baths, sqft, description} or {url}', doing: 'Adding the listing' }),
  t('listing_update_facts', 'PATCH', '/api/listings/:id', 'Change listing facts. Get the listing first for its current version. Changing facts stops posts already scheduled from the old facts.', { body: '{expectedVersion:number, facts:{address?, city?, state?, zip?, price?, beds?, baths?, sqft?, description?}}', doing: 'Updating the listing facts' }),
  t('listing_confirm', 'POST', '/api/listings/:id/verify', 'Confirm the facts are right and the photos may be used. Only the person can attest to this.', { body: '{rightsConfirmed:true}', confirm: 'Confirm that these listing facts are correct and that you have the right to use its photos?' }),
  t('listing_check_changes', 'POST', '/api/listings/:id/check', 'Re-read the listing page now and report price or status changes.'),
  t('listing_monitor', 'PUT', '/api/listings/:id/monitor', 'Turn hourly change monitoring on or off for a listing.', { body: '{monitor:boolean}' }),
  t('photo_alt_text', 'PATCH', '/api/photos/:id', 'Set a photo\'s alt text.', { body: '{altText}' }),
  t('photo_order', 'POST', '/api/listings/:id/photos/order', 'Reorder a listing\'s photos; the first is the cover.', { body: '{ids:[photoId,...]}' }),
  t('photo_delete', 'DELETE', '/api/photos/:id', 'Remove a photo from a listing.', { confirm: 'Delete this photo from the listing?' }),
  // launches and posts
  t('runs_list', 'GET', '/api/runs', 'All launches (runs) with status, paused flag, posts published and next publish time.', { doing: 'Checking your launches' }),
  t('run_get', 'GET', '/api/runs/:id', 'One launch: campaignId, every post (id, slot, version, kind, caption, delivery with status, time, live link and engagement numbers) and proposedSlots (suggested local times by slot).', { doing: 'Opening the launch' }),
  t('run_launch', 'POST', '/api/runs', 'Start a launch for a confirmed listing: drafts three posts and a story.', { body: '{listingId}', doing: 'Starting the launch' }),
  t('run_pause', 'POST', '/api/runs/:id/pause', 'Pause a launch. Nothing new publishes until it is resumed.', { doing: 'Pausing' }),
  t('run_resume', 'POST', '/api/runs/:id/resume', 'Resume a paused launch.', { doing: 'Resuming' }),
  t('run_retry', 'POST', '/api/runs/:id/retry', 'Retry a failed drafting or rendering step.'),
  t('run_cancel', 'POST', '/api/runs/:id/cancel', 'Cancel a launch and stop its scheduled posts. Published posts stay up.', { confirm: 'Cancel this launch and stop its scheduled posts?' }),
  t('post_edit', 'PATCH', '/api/posts/:id', 'Change a drafted post: caption, image headline, subline or alt text. Use the post\'s current version. Editing an approved post withdraws its approval. Captions may only state facts on the confirmed listing.', { body: '{expectedVersion:number, caption?, headline?, sub?, altText?}', doing: 'Updating the post' }),
  t('posts_approve', 'POST', '/api/campaigns/:id/approve', 'Approve posts and schedule them to publish on Instagram. :id is the campaignId from run_get. Include every post not yet scheduled. Times are local to `zone` and must be in the future.', { body: '{connectionId, zone, items:[{postVersionId, version, scheduledLocal:"YYYY-MM-DDTHH:mm"}]}', confirm: 'Approve these posts and schedule them to publish on Instagram?' }),
  t('reel_remove', 'DELETE', '/api/posts/:id', 'Remove the Reel from a launch (only the Reel can be removed).', { confirm: 'Remove the Reel from this launch?' }),
  t('delivery_cancel', 'POST', '/api/deliveries/:id/cancel', 'Cancel one scheduled post. The delivery id is on the post in run_get.', { confirm: 'Cancel this scheduled post?' }),
  t('delivery_retry', 'POST', '/api/deliveries/:id/retry', 'Retry one post that needs attention. Instagram is checked first so it cannot go out twice.'),
  t('delivery_mark_removed', 'POST', '/api/deliveries/:id/mark-removed', 'Record that a published post was deleted on Instagram. It leaves the published numbers and comments waiting on it are closed. Posts cannot be deleted from Instagram from here; the person deletes it in the Instagram app.', { doing: 'Marking the post as removed' }),
  t('delivery_mark_published', 'POST', '/api/deliveries/:id/mark-published', 'Record that a post is already live, with its Instagram link.', { body: '{permalink}' }),
  t('showing_rules_get', 'GET', '/api/listings/:id/showing-rules', 'When a listing can be shown (windows by weekday, showing length, travel time to leave around it, notice needed) and its next open times.'),
  t('showing_rules_set', 'PUT', '/api/listings/:id/showing-rules', 'Set when a listing can be shown. Days are 1 (Monday) to 7 (Sunday); times are 24-hour HH:MM in the workspace time zone. Only use times the person gave you.', { body: '{windows:[{days:[6,7],start:"10:00",end:"16:00"}], minutes:30, travel:30, noticeHours:12}', doing: 'Saving showing availability' }),
  t('stores_list', 'GET', '/api/stores', 'The online stores connected to this workspace (WooCommerce, Square), with their ids.'),
  t('store_products', 'GET', '/api/stores/:id/products', 'Products in a connected store. `search` narrows by name. Each has externalId, name, price, availability and listingId when it is already in the workspace.', { query: 'search' }),
  t('store_product_use', 'POST', '/api/stores/:id/use', 'Bring one store product into the workspace with its photos. If the store is set to draft on pick, its drop starts straight away and runId is returned; otherwise the person confirms its details first.', { body: '{externalId}', doing: 'Bringing the product in' }),
  t('products_import_latest', 'POST', '/api/listings/import-latest', 'Bring in the newest products from a shop website by its address (the shop page or the home page). Reads up to `count` product pages (default 6, at most 12) with their photos; products already here are skipped.', { body: '{url, count}', doing: 'Reading the shop for its latest products' }),
  t('store_check', 'POST', '/api/stores/:id/sync', 'Check a connected store now for new products, price drops and stock changes, and draft whatever its automation is set to.', { doing: 'Checking your store' }),
  t('templates_list', 'GET', '/api/templates', 'Everything that can be made from a template. `templates` are Instagram posts and stories (open house, new price, sold, tip, market update, client review and more); `pieces` are things to download and print or share (postcards, flyers, checklists, door hangers, business card, newsletter, presentations, guides). Each lists the inputs and sizes it takes.'),
  t('design_make', 'POST', '/api/designs', 'Make a downloadable design: any of `pieces`, or one of `templates` as a Facebook image. It is saved under Content, Templates, where it can be edited and downloaded as a PDF or PNG. Numbers, places, reviews and sale prices must come from the person, never from you.', { body: '{template, listingId?, size?, inputs:{...the template\'s fields}}', doing: 'Making the design' }),
  t('designs_list', 'GET', '/api/designs', 'Designs already made and saved for download.'),
  t('design_delete', 'DELETE', '/api/designs/:id', 'Delete a saved design.', { confirm: 'Delete this saved design?' }),
  t('post_from_template', 'POST', '/api/listings/:id/templates/:template', 'Make one post from a template for a confirmed listing; it lands in that listing\'s review. `template` is a template id from templates_list. Numbers in market_update and did_you_know must come from the agent, never from you.', { body: '{inputs:{...the template\'s fields}, size?: "post" | "story"}', doing: 'Making the post' }),
  t('profile', 'GET', '/api/profile', 'The Instagram grid and calendar: published and planned posts.'),
  t('published_content', 'GET', '/api/content/published', 'Published posts with engagement numbers, plus 7 and 30 day totals.', { doing: 'Reading your post numbers' }),
  t('stats_refresh', 'POST', '/api/stats/refresh', 'Read fresh engagement numbers from Instagram now.'),
  // instagram account
  t('connections_list', 'GET', '/api/connections', 'Connected Instagram accounts and what each may do.'),
  t('connection_verify', 'POST', '/api/connections/:id/verify', 'Check that an Instagram connection still works.'),
  t('connection_disconnect', 'DELETE', '/api/connections/:id', 'Disconnect an Instagram account.', { confirm: 'Disconnect this Instagram account? Scheduled posts will not publish until one is connected again.' }),
  // inbox
  t('inbox_list', 'GET', '/api/inbox', 'Instagram messages and comments with intent, status and the drafted reply.', { query: 'filter=open|done|all', doing: 'Checking your inbox' }),
  t('instagram_posts', 'GET', '/api/inbox/posts', 'The account\'s recent Instagram posts with their ref, caption, and the product each is tied to (madeHere posts already belong to a product).'),
  t('instagram_post_link', 'PUT', '/api/inbox/posts/:id/product', 'Tie an Instagram post that was not made here to a confirmed product, so comments on it are answered about that product. :id is the post ref. listingId null unties it.', { body: '{listingId}', doing: 'Tying the post to the product' }),
  t('contact_timeline', 'GET', '/api/contacts/:id/timeline', 'Everything that happened with one person, newest first (their messages and comments, replies sent, stage changes, follow-ups), plus the notes and tasks on their record.'),
  t('contact_note_add', 'POST', '/api/contacts/:id/notes', 'Add a note to a person\'s record.', { body: '{body}', doing: 'Adding the note' }),
  t('contact_task_add', 'POST', '/api/contacts/:id/tasks', 'Add something to do for a person, with an optional due date (YYYY-MM-DD).', { body: '{title, dueOn?}', doing: 'Adding the task' }),
  t('contact_task_done', 'PATCH', '/api/contact-tasks/:id', 'Mark a task done or not done.', { body: '{done:true}', doing: 'Updating the task' }),
  t('contact_tasks_open', 'GET', '/api/contact-tasks', 'Open tasks across all people, soonest due first.'),
  t('contact_duplicates', 'GET', '/api/contact-duplicates', 'Records that look like the same person (same Instagram handle, email or phone).'),
  t('carousel_concepts', 'POST', '/api/create/carousel/concepts', 'Five carousel ideas for a confirmed product: each has a format, a hook (first-slide headline) with two alternatives, and what the slides cover.', { body: '{listingId, angle?, format?}', doing: 'Thinking of carousel ideas' }),
  t('carousel_script', 'POST', '/api/create/carousel/script', 'Write the slides and caption for a chosen carousel idea, with a list of what to fix.', { body: '{listingId, format, hook, close?, arc?}', doing: 'Writing the slides' }),
  t('carousel_to_review', 'POST', '/api/create/carousel/review', 'Draw the slides over the product\'s photos and put the carousel in that product\'s review, ready to schedule.', { body: '{listingId, format, slides:[{role:"hook"|"body"|"close", headline, text}], caption}', doing: 'Making the carousel' }),
  t('video_plan', 'POST', '/api/create/video/plan', 'A timed script, shot list and caption for a short vertical video about a confirmed product, for real people to film.', { body: '{listingId, format:"talking_head"|"hook_demo"|"wall_of_text"|"transformation", speaker:"owner"|"creator", seconds:10|15|20|25, angle?}', doing: 'Writing the video plan' }),
  t('post_match', 'POST', '/api/inbox/posts/:ref/match', 'Look at one Instagram post (caption and picture) and find the catalogue product it shows. A confident match ties the post to the product; otherwise a suggestion is saved for the owner.', { doing: 'Matching a post to a product' }),
  t('post_value', 'GET', '/api/community/post-value', 'What each Instagram post is worth: per post, the product it is about, how many people showed buying interest, an estimate of sales (interest times price times the expected share who buy) and real orders from the connected store that came from Instagram.', { doing: 'Working out what each post is worth' }),
  t('engage_list', 'GET', '/api/engage', 'Other people\'s posts worth a comment from the brand today (its own community first), each with why and a drafted comment, and "trending": posts going viral in the brand\'s niche with how far ahead they are (lift), an idea for the brand\'s own post (take) and a note asking to share (ask), plus what was done this week. The person posts comments themselves in Instagram; the app cannot.', { doing: 'Looking at where to engage' }),
  t('engage_refresh', 'POST', '/api/engage/refresh', 'Look for new posts worth a comment, from the brand\'s topics, the accounts it follows and people who wrote to it.', { doing: 'Finding posts worth a comment' }),
  t('inbox_hide', 'POST', '/api/inbox/:id/hide', 'Hide a comment on Instagram so others no longer see it, or show it again. Only for spam or abuse, and only when the person asks.', { body: '{hidden:true}', doing: 'Hiding the comment' }),
  t('inbox_insights', 'GET', '/api/community/insights', 'Community numbers for the last N days: messages and comments received, share answered, typical time to reply, buying-interest count, busiest hours, tags and mood.', { query: 'days' }),
  t('inbox_sync', 'POST', '/api/inbox/sync', 'Fetch new Instagram messages and comments now.'),
  t('inbox_draft', 'POST', '/api/inbox/:id/draft', 'Draft or redraft a reply for an inbox item. Optional tone.', { body: '{tone?:"shorter"|"warmer"}', doing: 'Drafting a reply' }),
  t('inbox_save_draft', 'PATCH', '/api/inbox/:id', 'Save your own wording as the draft reply.', { body: '{draftReply}' }),
  t('inbox_reply', 'POST', '/api/inbox/:id/reply', 'Send a reply to the person on Instagram. A comment is answered in public unless via is "dm", which sends one private message to the commenter (only when the inbox says the connection can).', { body: '{text, via?:"public"|"dm"}', confirm: 'Send this reply on Instagram?' }),
  t('inbox_dismiss', 'POST', '/api/inbox/:id/dismiss', 'Mark an inbox item as not needing a reply.'),
  t('inbox_to_lead', 'POST', '/api/inbox/:id/lead', 'Save the person behind an inbox item as a lead.'),
  t('inbox_to_contact', 'POST', '/api/inbox/:id/contact', 'Add the person behind an inbox item to the CRM.'),
  t('inbox_mode', 'PUT', '/api/inbox/mode', 'Turn reply drafting on or off for the workspace.', { body: '{mode:"off"|"draft"}' }),
  // auto-send
  t('automations_get', 'GET', '/api/automations', 'Auto-send settings and templates (ids, trigger words, replies).'),
  t('automations_set', 'PUT', '/api/automations', 'Change auto-send settings. Turning it on lets matching messages be answered without review.', { body: '{enabled?, matching?:"exact"|"contains", frequency?:"once"|"always", draftOthers?}' }),
  t('automation_template', 'PATCH', '/api/automations/templates/:id', 'Change one auto-send template.', { body: '{enabled?, keywords?, reply?, pageId?}' }),
  t('automation_test', 'POST', '/api/automations/templates/:id/test', 'Check whether a sample message would set off a template.', { body: '{message}' }),
  // leads and lead capture pages
  t('leads_list', 'GET', '/api/leads', 'Leads with status, source, notes and follow-up.', { doing: 'Looking at your leads' }),
  t('lead_create', 'POST', '/api/leads', 'Add a lead by hand.', { body: '{name, email?, phone?, handle?, message?, listingId?}' }),
  t('lead_update', 'PATCH', '/api/leads/:id', 'Change a lead\'s status, notes or follow-up.', { body: '{status?:"new"|"contacted"|"qualified"|"won"|"lost", notes?, followUpAt?:ISO datetime|null, followUpDraft?}' }),
  t('lead_follow_up', 'POST', '/api/leads/:id/follow-up', 'Draft a follow-up message for a lead (a draft only; nothing is sent).', { doing: 'Drafting a follow-up' }),
  t('lead_delete', 'DELETE', '/api/leads/:id', 'Delete a lead.', { confirm: 'Delete this lead?' }),
  t('pages_list', 'GET', '/api/pages', 'Link-in-bio, listing pages, quizzes and guides, with links, views and plan limits.'),
  t('page_get', 'GET', '/api/pages/:id', 'One page with its content.'),
  t('page_create', 'POST', '/api/pages', 'Create a page. Quizzes and guides count against the plan.', { body: '{kind:"bio"|"listing"|"quiz"|"guide", listingId? (for listing), topic?}', doing: 'Building the page' }),
  t('page_update', 'PATCH', '/api/pages/:id', 'Rename a page, change its web address, publish or unpublish it. A guide is published with guide_publish instead.', { body: '{title?, slug?, published?}' }),
  t('guide_publish', 'POST', '/api/guides/:id/publish', 'Draw a guide\'s pages and publish it.', { doing: 'Drawing the guide pages' }),
  t('page_delete', 'DELETE', '/api/pages/:id', 'Delete a page. Its public link stops working.', { confirm: 'Delete this page? Its public link will stop working.' }),
  // planning, recurring content, changes, reports
  t('daily_plan', 'GET', '/api/plan', 'Today\'s priorities and agenda.', { doing: 'Reading today\'s plan' }),
  t('plan_tick', 'POST', '/api/plan/done', 'Tick a daily plan item done or not done.', { body: '{key, done:boolean}' }),
  t('today', 'GET', '/api/today', 'What needs the person, what is running, upcoming posts and setup state.'),
  t('recurring_list', 'GET', '/api/recurring', 'Recurring content series and their next drafts.'),
  t('recurring_save', 'PUT', '/api/listings/:id/recurring', 'Create or change the recurring series for a listing. weekday 1 is Monday.', { body: '{name?, cadence:"weekly"|"biweekly"|"monthly", weekday:1-7, hour:0-23, leadDays?:0-7, active:boolean}' }),
  t('recurring_delete', 'DELETE', '/api/recurring/:id', 'Delete a recurring series. Posts it drafted are kept.', { confirm: 'Delete this recurring series?' }),
  t('listing_changes', 'GET', '/api/listing-changes', 'Listing changes found (price, status) waiting for review.'),
  t('listing_change_redraft', 'POST', '/api/listing-changes/:id/redraft', 'Accept a listing change and draft fresh posts from the new facts.'),
  t('listing_change_dismiss', 'POST', '/api/listing-changes/:id/dismiss', 'Dismiss a listing change without changing anything.'),
  t('reports_list', 'GET', '/api/reports', 'Weekly reports.'),
  t('report_write', 'POST', '/api/reports', 'Write or update the weekly report.', { body: '{weekStart?:"YYYY-MM-DD" (a Monday)}', doing: 'Writing the report' }),
  t('usage', 'GET', '/api/usage', 'This month\'s usage and running cost.'),
  t('activity', 'GET', '/api/activity', 'Recent activity log.'),
  t('notifications_list', 'GET', '/api/notifications', 'Notifications.'),
  t('notifications_read_all', 'POST', '/api/notifications/read-all', 'Mark every notification read.'),
  // clients
  t('clients_overview', 'GET', '/api/clients/overview', 'Counts and what is due across contacts, showings and transactions.'),
  t('contacts_list', 'GET', '/api/contacts', 'CRM contacts with stage, sequence and next follow-up, plus the available sequences (ids).', { doing: 'Looking at your contacts' }),
  t('contact_create', 'POST', '/api/contacts', 'Add a contact. Stages: buyer_lead, seller_lead, active_buyer, active_seller, under_contract, past_client.', { body: '{name, igHandle?, email?, phone?, stage?, address?, listingId?, sequenceId?}' }),
  t('contact_update', 'PATCH', '/api/contacts/:id', 'Change a contact.', { body: '{name?, igHandle?, email?, phone?, stage?, address?, sequenceId?}' }),
  t('contact_activity', 'GET', '/api/contacts/:id/activity', 'A contact\'s history of follow-ups.'),
  t('contact_delete', 'DELETE', '/api/contacts/:id', 'Delete a contact and its follow-ups.', { confirm: 'Delete this contact and its follow-ups?' }),
  t('touch_draft', 'POST', '/api/touches/:id/draft', 'Draft the message for a follow-up (the touch id is the contact\'s `next`).', { doing: 'Drafting the follow-up' }),
  t('touch_edit', 'PATCH', '/api/touches/:id', 'Change a follow-up\'s wording, channel or due time.', { body: '{body?, subject?, channel?:"dm"|"email", dueAt?:ISO datetime, label?}' }),
  t('touch_send', 'POST', '/api/touches/:id/send', 'Send a follow-up to the contact by Instagram DM or email. Outside Instagram\'s 24-hour window it is handed back to the person to send by hand.', { confirm: 'Send this follow-up to the contact?' }),
  t('touch_log', 'POST', '/api/touches/:id/log', 'Record a follow-up as done by hand.'),
  t('touch_snooze', 'POST', '/api/touches/:id/snooze', 'Push a follow-up back.'),
  t('touch_skip', 'POST', '/api/touches/:id/skip', 'Skip a follow-up.'),
  t('touch_done', 'POST', '/api/touches/:id/done', 'Mark a hand-sent follow-up as sent.'),
  t('post_close_list', 'GET', '/api/post-close', 'Past clients and their care plans.'),
  t('post_close_add', 'POST', '/api/post-close', 'Add a past client and start their care plan.', { body: '{closedOn:"YYYY-MM-DD", contactId? or name, igHandle?, email?, address?}' }),
  t('showings_list', 'GET', '/api/showings', 'Buyer showings and the tour for a buyer and day, with the share link token.', { query: 'buyer=<contactId>&date=YYYY-MM-DD' }),
  t('showing_create', 'POST', '/api/showings', 'Schedule a showing for a buyer, at one of your listings or any address.', { body: '{contactId or buyer:{name, igHandle?, email?}, listingId or address (+ place, price?), startLocal:"YYYY-MM-DDTHH:mm", minutes?, notes?}' }),
  t('showing_update', 'PATCH', '/api/showings/:id', 'Confirm, complete or cancel a showing, or add notes and feedback.', { body: '{status?:"requested"|"confirmed"|"completed"|"cancelled", notes?, feedback?}' }),
  t('transactions_list', 'GET', '/api/transactions', 'Transactions under contract.'),
  t('transaction_get', 'GET', '/api/transactions/:id', 'One transaction with its tasks, people and documents.'),
  t('transaction_create', 'POST', '/api/transactions', 'Open a transaction. A standard task list is added.', { body: '{listingId or title, side:"buyer"|"seller", contactId? or clientName, contractOn?:"YYYY-MM-DD", closingLocal?:"YYYY-MM-DDTHH:mm", closingLocation?}' }),
  t('transaction_update', 'PATCH', '/api/transactions/:id', 'Change closing details or people. To mark it closed or cancelled use transaction_close.', { body: '{closingLocal?, closingLocation?, people?:[{name, role}]}' }),
  t('transaction_close', 'PATCH', '/api/transactions/:id', 'Mark a transaction closed (this starts the client\'s post-close care plan) or cancelled.', { body: '{status:"closed"|"cancelled"}', confirm: 'Change this transaction\'s status? Closing it starts the client\'s care plan.' }),
  t('task_add', 'POST', '/api/transactions/:id/tasks', 'Add a task to a transaction.', { body: '{title, owner?, dueOn?:"YYYY-MM-DD", status?}' }),
  t('task_update', 'PATCH', '/api/transactions/:id/tasks/:taskId', 'Change a task or mark it done.', { body: '{title?, owner?, dueOn?, status?:"pending"|"scheduled"|"waiting"|"to_schedule"|"done"}' }),
  t('task_delete', 'DELETE', '/api/transactions/:id/tasks/:taskId', 'Delete a task.', { confirm: 'Delete this task?' }),
  t('packs_list', 'GET', '/api/packs', 'Seller packs.'),
  t('pack_get', 'GET', '/api/packs/:id', 'One seller pack: comparables, price range and marketing plan.'),
  t('pack_create', 'POST', '/api/packs', 'Start a seller pack for a listing.', { body: '{listingId, preparedFor?, contactId?}' }),
  t('pack_update', 'PATCH', '/api/packs/:id', 'Change a pack\'s headline, who it is for, its range, or which comparables are used.', { body: '{preparedFor?, headline?, range?:{low, high}|null, comps?:[{id, selected}]}' }),
  t('pack_add_comp', 'POST', '/api/packs/:id/comps', 'Add a comparable home by its facts or from a link. Never invent comparables.', { body: '{address, price, beds?, baths?, sqft?, status?:"Sold"|"Active"|"Pending"} or {url}' }),
  t('pack_remove_comp', 'DELETE', '/api/packs/:id/comps/:compId', 'Remove a comparable.', { confirm: 'Remove this comparable from the pack?' }),
  t('pack_plan', 'POST', '/api/packs/:id/plan', 'Write the pack\'s marketing plan.', { doing: 'Writing the marketing plan' }),
  // team and settings
  t('team_list', 'GET', '/api/team', 'Team members, roles, permissions and pending invites.'),
  t('team_invite', 'POST', '/api/team/invites', 'Invite a teammate. Titles: team_lead, agent, coordinator, marketing.', { body: '{email, title, access?:"all"|"assigned"}', confirm: 'Invite this person to your workspace?' }),
  t('team_invite_cancel', 'DELETE', '/api/team/invites/:id', 'Withdraw an invite.', { confirm: 'Withdraw this invite?' }),
  t('team_member_update', 'PATCH', '/api/team/members/:id', 'Change a teammate\'s title, access, permissions or suspend them.', { body: '{title?, access?, permissions?:{view_transactions?, manage_tasks?, upload_documents?, manage_contacts?, approve_posts?, manage_team?}, status?:"active"|"suspended"}', confirm: 'Change this teammate\'s access?' }),
  t('workspace_get', 'GET', '/api/workspace', 'Workspace name, time zone, brand, publishing policy and your notification settings.'),
  t('workspace_update', 'PATCH', '/api/workspace', 'Change the workspace name, time zone or brand (display name, colour, tagline).', { body: '{name?, timezone?, brand?:{displayName?, color?:"#rrggbb", tagline?}}' }),
  t('notification_settings', 'PATCH', '/api/workspace/notifications', 'Change the daily digest and quiet hours (all four fields are required).', { body: '{digestOptIn:boolean, digestHour:0-23, quietStart:0-23, quietEnd:0-23}' }),
  t('publishing_policy', 'PATCH', '/api/workspace/policy', 'Pause or resume all publishing for the workspace, or change the launch mode.', { body: '{paused?:boolean, mode?:"off"|"draft"|"approve"}' }),
  t('styles_list', 'GET', '/api/presets', 'Post design styles and which one is active.'),
  t('style_use', 'PUT', '/api/presets/active', 'Switch the design style used for new posts.', { body: '{presetId}' }),
  t('mailbox_get', 'GET', '/api/mailbox', 'Your connected email account, if any.'),
  t('mailbox_disconnect', 'DELETE', '/api/mailbox', 'Disconnect your email account.', { confirm: 'Disconnect your email account?' }),
  t('subscription_plan', 'PUT', '/api/plan', 'Change the workspace plan (owner only).', { body: '{plan:"starter"|"growth"|"pro"}', confirm: 'Change your plan?' }),
  t('privacy_requests', 'GET', '/api/privacy/requests', 'Data export and deletion requests.'),
  t('privacy_request', 'POST', '/api/privacy/requests', 'Ask for an export of the workspace\'s data, or for its deletion.', { body: '{kind:"export"|"delete"}', confirm: 'Send this privacy request to the RealtorOS team?' }),
];
const BY_NAME = new Map(TOOLS.map((x) => [x.name, x]));

/** Things that need a file, a sign-in on another site or the design canvas: said plainly, with where to do them. */
const NOT_IN_CHAT = 'Uploading photos, videos, documents or screenshots; connecting Instagram or an email account (they sign in on that service); editing a design on the canvas; making a style from a reference image; reporting a bug with a screenshot (the flag button). For these, say where to do it and give the page in "open".';

/** The screens a reply may point at. Anything else the model suggests is dropped. */
const SCREENS = [
  { to: '/today', label: 'Daily plan' }, { to: '/listings', label: 'Listings' }, { to: '/listings/changes', label: 'Listing changes' }, { to: '/runs', label: 'the launch' }, { to: '/inbox', label: 'Inbox' }, { to: '/drafts', label: 'Reply drafts' },
  { to: '/leads', label: 'Lead capture' }, { to: '/content', label: 'Content' }, { to: '/reports', label: 'Weekly report' }, { to: '/automations', label: 'Auto-send' }, { to: '/profile', label: 'Profile' },
  { to: '/clients', label: 'Clients' }, { to: '/clients/nurture', label: 'CRM nurture' }, { to: '/clients/post-close', label: 'Post-close' }, { to: '/clients/showings', label: 'Buyer showings' }, { to: '/clients/transactions', label: 'Contract to close' },
  { to: '/clients/packs', label: 'Seller packs' }, { to: '/clients/team', label: 'Team & roles' }, { to: '/settings', label: 'Settings' }, { to: '/notifications', label: 'Notifications' },
];

type Transport = (userId: string, ws: string, method: Method, url: string, body?: unknown) => Promise<{ status: number; json: any }>;
let transport: Transport | null = null;
export const setAgentTransport = (fn: Transport) => { transport = fn; };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DROP = new Set(['image', 'images', 'cover', 'media', 'video', 'design', 'doc', 'events', 'steps', 'screenshot', 'photoUrl', 'cover_key', 'object_key', 'content_hash', 'token_enc', 'shareToken']);
/** Trims a response to what is useful to reason over: no signed links, no designs, no long lists or essays. */
export function compact(v: any, depth = 0): any {
  if (typeof v === 'string') return v.length > 400 ? `${v.slice(0, 400)}…` : v;
  if (Array.isArray(v)) return depth > 4 ? `[${v.length} items]` : v.slice(0, 30).map((x) => compact(x, depth + 1)).concat(v.length > 30 ? [`…and ${v.length - 30} more`] : []);
  if (v && typeof v === 'object') return depth > 5 ? '{…}' : Object.fromEntries(Object.entries(v).filter(([k, x]) => !DROP.has(k) && x !== null && x !== '').map(([k, x]) => [k, compact(x, depth + 1)]));
  return v;
}

interface Call { tool: string; params?: Record<string, string> | null; body?: unknown; query?: Record<string, string> | null }
function buildRequest(call: Call): { tool: Tool; url: string; body: unknown } | { error: string } {
  const tool = BY_NAME.get(call.tool);
  if (!tool) return { error: `There is no tool called ${call.tool}.` };
  let bad: string | null = null;
  const path = tool.path.replace(/:(\w+)/g, (_m, key: string) => {
    const v = String(call.params?.[key] ?? '');
    if (key === 'template') { if (!/^[a-z_]{2,30}$/.test(v)) bad = `${tool.name} needs "template" in params: a template id from templates_list.`; }
    else if (!UUID.test(v)) bad = `${tool.name} needs "${key}" in params: an id copied from an earlier result, never a name or a guess.`;
    return v;
  });
  if (bad) return { error: bad };
  const q = tool.method === 'GET' && call.query ? Object.entries(call.query).filter(([k, v]) => /^[a-zA-Z]{1,20}$/.test(k) && typeof v === 'string' && v.length < 80) : [];
  return { tool, url: q.length ? `${path}?${new URLSearchParams(q as [string, string][])}` : path, body: tool.method === 'GET' || tool.method === 'DELETE' ? undefined : call.body ?? {} };
}

/** Carries out one action from the catalogue as a person, through the app's own API. Used by assistants outside the app. */
export async function runTool(ws: string, userId: string, call: Call): Promise<{ status: number; json: any } | { error: string }> {
  const req = buildRequest(call);
  if ('error' in req) return req;
  if (!transport) return { error: 'The assistant is not connected to the app.' };
  return transport(userId, ws, req.tool.method, req.url, req.body);
}

const systemPrompt = () => `You are ${pack().assistant}, the assistant inside ${pack().name}, a workspace for ${pack().persona}. They built their business on Instagram. ${isFashion() ? 'In this product a "listing" is a product in their store and a "launch" is a product drop: use the words product and drop when you talk to them, and the listing tools to work with products. Showings, transactions and seller packs do not exist here. Contacts are the people who follow, ask and buy.' : ''} You can do what the app's screens can do, by calling tools one at a time.
Each turn, reply with JSON: either {"tool":"name","params":{...},"body":{...},"query":{...}} to act, or {"reply":"..."} to finish.
How to work:
- Look before you act: ids come only from results you have already seen (the workspace summary or a tool result). Never guess an id; list or get first.
- Do what was asked, fully. "All" means every matching item: call the tool once per item. Do not stop to ask permission for things you can just do; if the request is genuinely ambiguous (which listing? which person?) finish with a short question and "suggest" options.
- Tools marked CONFIRM are not carried out when you call them: the app shows the agent exactly what will happen and waits for their yes. Call the tool with the full, final details; do not ask "shall I?" yourself first. You can propose only one such action per turn, as your last step.
- If a tool result is an error, read it: fix the request and try again once, or explain plainly what blocks it and what the agent can do.
- Times you send are local to the workspace time zone, written YYYY-MM-DDTHH:mm, and you describe them to the agent in that zone.
- Finishing: {"reply": 1 to 4 short plain sentences saying what you did or found, with the real specifics; "suggest": up to 3 {label, message} follow-ups; "open": one in-app screen worth opening, only when it helps and only from this list: /today, /listings, /listings/<listingId>, /listings/changes, /runs/<runId>, /runs/<runId>/review, /inbox, /drafts, /leads?tab=leads, /leads?tab=quizzes, /leads?tab=guides, /leads/quiz/<pageId>, /leads/guide/<pageId>, /content, /content?tab=performance, /content?tab=calendar, /content?tab=recurring, /reports, /automations, /profile, /clients, /clients/nurture, /clients/post-close, /clients/showings, /clients/transactions/<id>, /clients/packs/<id>, /clients/team, /settings, /settings#instagram. A public page's address is /p/<slug>; give it in the reply text, not in "open"; "runId" or "listingId" when the answer is about one}.
- Not possible from chat: ${NOT_IN_CHAT}
Rules: never invent facts, prices, comparables, features, schools or neighbourhood claims; never describe the kind of person who should live in a home (fair housing). Write messages to clients in the agent's voice, short and specific. If the data does not hold the answer, say so. You only know this workspace. No emoji, no markdown.`;

const stepSchema = z.object({
  tool: z.string().max(60).nullish(), params: z.record(z.string()).nullish(), body: z.unknown().optional(), query: z.record(z.string()).nullish(),
  reply: z.string().nullish(), open: z.string().max(200).nullish(), runId: z.string().nullish(), listingId: z.string().nullish(),
  suggest: z.array(z.object({ label: z.string(), message: z.string() })).nullish(),
});
export type AgentStep = z.infer<typeof stepSchema>;
export type AgentModel = (input: { message: string; conversation: unknown; pageOpen: string | null; workspace: unknown; done: unknown[] }) => Promise<{ data: AgentStep; tier?: string; inTokens?: number; outTokens?: number; costUsd?: number } | null>;

const catalogue = TOOLS.map((x) => `${x.name}${x.confirm ? ' [CONFIRM]' : ''}: ${x.about}${x.path.includes(':') ? ` params: ${[...x.path.matchAll(/:(\w+)/g)].map((m) => m[1]).join(', ')}.` : ''}${x.body ? ` body: ${x.body}` : ''}${x.query ? ` query: ${x.query}` : ''}`).join('\n');
const defaultModel: AgentModel = (input) => completeJson({
  tier: 'escalation', system: `${systemPrompt()}\n\nTools:\n${catalogue}`,
  task: 'Decide the next step. Reply with one JSON object: a tool call, or the final reply.',
  data: input, schema: stepSchema, maxTokens: 1500,
});

type Card = Record<string, unknown> | null;
export interface AgentOut { reply: string; card: Card; runId: string | null }
const MAX_STEPS = 10;

/** One line per field of what will be sent, so the person approves the real request and not a paraphrase of it. */
function spell(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const line = (k: string, v: unknown): string => {
    if (Array.isArray(v)) return `${k}: ${v.map((x) => (x && typeof x === 'object' ? Object.entries(x).filter(([kk]) => !/id$/i.test(kk) && kk !== 'version').map(([, vv]) => String(vv)).join(' ') : String(x))).join('; ')}`;
    if (v && typeof v === 'object') return `${k}: ${Object.entries(v).map(([kk, vv]) => `${kk} ${String(vv)}`).join(', ')}`;
    return `${k}: ${String(v)}`;
  };
  return Object.entries(body as Record<string, unknown>).filter(([k, v]) => v !== null && v !== undefined && !/Id$/.test(k) && k !== 'expectedVersion').map(([k, v]) => line(k, v).slice(0, 600)).join('\n');
}

export async function agentTurn(ws: string, userId: string, threadId: string, text: string, ctx: { path: string | null; snapshot: unknown; history: unknown }, model: AgentModel = defaultModel): Promise<AgentOut> {
  if (!transport) return { reply: 'I can\'t reach the workspace right now. Try again in a moment.', card: null, runId: null };
  const done: { tool: string; params?: unknown; body?: unknown; status: number | string; result: unknown }[] = [];
  let runId: string | null = null, said = '';
  const progress = (line: string) => { if (line === said) return Promise.resolve(); said = line; return withWorkspace(ws, (db) => emit(db, ws, 'assistant.progress', { text: line }, { threadId })); };
  for (let i = 0; i < MAX_STEPS; i++) {
    const r = await model({ message: text, conversation: ctx.history, pageOpen: ctx.path, workspace: ctx.snapshot, done });
    if (r?.tier) await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'chat_turn', kind: `model_${r.tier}`, units: (r.inTokens ?? 0) + (r.outTokens ?? 0), costUsd: r.costUsd ?? 0 }));
    if (!r) break;
    const s = r.data;
    if (!s.tool) {
      if (!s.reply) break;
      const suggest = (s.suggest ?? []).filter((x) => x.label && x.message).slice(0, 3).map((x) => ({ label: x.label.slice(0, 40), message: x.message.slice(0, 160) }));
      const open = typeof s.open === 'string' && /^\/[a-zA-Z0-9/_?=&#%.-]*$/.test(s.open) && SCREENS.some((x) => s.open === x.to || s.open!.startsWith(`${x.to}/`) || s.open!.startsWith(`${x.to}?`) || s.open!.startsWith(`${x.to}#`)) ? s.open : null;
      const where = open ? SCREENS.filter((x) => open.startsWith(x.to)).sort((a, b) => b.to.length - a.to.length)[0] : null;
      const run = s.runId && UUID.test(s.runId) ? s.runId : runId;
      const card: Card = open ? { type: 'link', to: open, label: `Open ${where?.label ?? 'it'}`, ...(suggest.length ? { options: suggest } : {}) }
        : run ? { type: 'run', runId: run }
        : s.listingId && UUID.test(s.listingId) ? { type: 'listing', listingId: s.listingId, suggest }
        : suggest.length ? { type: 'choices', options: suggest } : null;
      return { reply: s.reply.slice(0, 1800), card, runId: run };
    }
    const req = buildRequest({ tool: s.tool, params: s.params, body: s.body, query: s.query });
    if ('error' in req) { done.push({ tool: s.tool, params: s.params, status: 'refused', result: req.error }); continue; }
    if (req.tool.confirm) {
      // Proposed, not done. The summary is built from the request itself.
      const details = spell(req.body);
      const summary = `${req.tool.confirm}${details ? `\n${details}` : ''}`;
      const a = await withWorkspace(ws, (db) => one(db, 'insert into agent_actions(workspace_id, thread_id, user_id, tool, request, summary) values ($1,$2,$3,$4,$5,$6) returning id', [ws, threadId, userId, req.tool.name, { method: req.tool.method, url: req.url, body: req.body ?? null }, summary]));
      const ref = String(a.id).slice(0, 8);
      return { reply: summary, card: { type: 'choices', options: [{ label: 'Yes, go ahead', message: `Yes, go ahead · ${ref}` }, { label: 'No, leave it', message: `No, leave it · ${ref}` }] }, runId };
    }
    await progress(req.tool.doing ?? 'Working on it');
    const res = await transport(userId, ws, req.tool.method, req.url, req.body);
    const m = req.url.match(/^\/api\/runs\/([0-9a-f-]{36})/); if (m) runId = m[1]; else if (req.tool.name === 'run_launch' && res.json?.runId) runId = res.json.runId;
    done.push({ tool: s.tool, params: s.params ?? undefined, body: req.body, status: res.status, result: res.status < 400 ? compact(res.json) : { error: res.json?.error ?? `Request failed (${res.status})`, fields: res.json?.fields, errors: res.json?.errors } });
  }
  const last = done.filter((d) => typeof d.status === 'number' && d.status < 400).length;
  return { reply: last ? 'I did part of that but could not finish. Tell me what to pick up, or ask "what did you do?".' : 'Sorry, I could not work that out. Could you say it another way?', card: null, runId };
}

/** A yes or no to something Shebly proposed in this chat. Returns null when the message is not about a proposal. */
export async function settleProposal(ws: string, userId: string, threadId: string, text: string): Promise<AgentOut | null> {
  const ref = text.match(/·\s*([0-9a-f]{8})\s*$/)?.[1];
  const yes = /^\s*(yes|yep|yeah|confirm|confirmed|go ahead|do it|approve|send it|ok(ay)?)\b/i.test(text), no = /^\s*(no|nope|don'?t|cancel that|leave it|never ?mind|stop)\b/i.test(text);
  if (!ref && !yes && !no) return null;
  const a = await withWorkspace(ws, async (db) => {
    const rows = await many(db, `select * from agent_actions where thread_id = $1 and user_id = $2 and created_at > now() - interval '1 hour' order by created_at desc limit 5`, [threadId, userId]);
    const hit = ref ? rows.find((r) => String(r.id).startsWith(ref)) : rows[0];
    if (!hit || hit.status !== 'pending') return hit && ref ? { stale: true as const } : null;
    // A typed "yes" only answers a proposal if it was the last thing Shebly said.
    if (!ref) { const lastSaid = await one(db, `select created_at from messages where thread_id = $1 and role = 'assistant' order by created_at desc limit 1`, [threadId]); if (lastSaid && new Date(lastSaid.created_at).getTime() - new Date(hit.created_at).getTime() > 5000) return null; }
    const going = yes || (!!ref && !no);
    const claimed = await one(db, `update agent_actions set status = $2, settled_at = now() where id = $1 and status = 'pending' returning id`, [hit.id, going ? 'done' : 'declined']);
    return claimed ? { row: hit, going } : { stale: true as const };
  });
  if (!a) return null;
  if ('stale' in a) return { reply: 'That one was already answered. Ask me again if you still want it done.', card: null, runId: null };
  if (!a.going) return { reply: 'Left as it is.', card: null, runId: null };
  if (!transport) return { reply: 'I can\'t reach the workspace right now. Try again in a moment.', card: null, runId: null };
  const { method, url, body } = a.row.request as { method: Method; url: string; body: unknown };
  const res = await transport(userId, ws, method, url, body ?? undefined);
  const runId = url.match(/^\/api\/runs\/([0-9a-f-]{36})/)?.[1] ?? null;
  if (res.status >= 400) {
    await withWorkspace(ws, (db) => db.query(`update agent_actions set status = 'failed' where id = $1`, [a.row.id]));
    const errs = res.json?.errors && typeof res.json.errors === 'object' ? ` ${Object.values(res.json.errors).join(' ')}` : '';
    return { reply: `That did not go through: ${res.json?.error ?? `the request failed (${res.status})`}${errs}`, card: null, runId };
  }
  const tool = BY_NAME.get(a.row.tool);
  const what = tool?.name === 'posts_approve' ? `Approved. ${res.json?.scheduled?.length ?? 'The'} ${res.json?.scheduled?.length === 1 ? 'post is' : 'posts are'} scheduled and will publish at the times shown.`
    : tool?.name === 'inbox_reply' ? 'Sent.' : tool?.name === 'touch_send' ? (res.json?.sent ? 'Sent.' : `Instagram will not deliver this one for you: ${res.json?.manual?.reason ?? 'the person has not messaged you in the last 24 hours'}. It is ready for you to send by hand in CRM nurture.`)
    : 'Done.';
  const link = tool?.name === 'touch_send' && !res.json?.sent ? { type: 'link', to: '/clients/nurture', label: 'Open CRM nurture' } : null;
  return { reply: what, card: runId ? { type: 'run', runId } : link, runId };
}
