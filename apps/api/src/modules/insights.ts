// Community insights: what came in, what was answered and how fast, when people write, and what they write about.
import { many, one, type Db } from '../db.js';

export async function communityInsights(db: Db, ws: string, days: number) {
  const zone = (await one(db, 'select timezone from workspaces where id = $1', [ws]))?.timezone ?? 'UTC';
  const since = `now() - interval '${Math.max(1, Math.min(90, Math.floor(days)))} days'`;
  const real = `i.received_at > ${since} and i.intent is distinct from 'spam'`;
  const t = await one(db, `select count(*)::int as received, count(*) filter (where i.kind = 'comment')::int as comments, count(*) filter (where i.kind = 'dm')::int as messages,
      count(*) filter (where i.status = 'replied')::int as replied, count(*) filter (where i.status = 'replied' and i.auto_replied)::int as automatic,
      count(*) filter (where i.status in ('new','drafted','failed'))::int as waiting, count(*) filter (where 'buying_interest' = any(i.tags))::int as buying,
      count(*) filter (where 'buying_interest' = any(i.tags) and i.status in ('new','drafted','failed'))::int as "buyingWaiting",
      count(distinct lower(i.from_handle))::int as people,
      percentile_cont(0.5) within group (order by extract(epoch from (i.replied_at - i.received_at))) filter (where i.status = 'replied' and i.replied_at is not null) as "medianSeconds"
    from inbox_items i where ${real}`);
  const spam = await one(db, `select count(*)::int as n, count(*) filter (where hidden_at is not null)::int as hidden from inbox_items i where i.received_at > ${since} and i.intent = 'spam'`);
  const byHour = await many(db, `select extract(hour from i.received_at at time zone $1)::int as hour, count(*)::int as n from inbox_items i where ${real} group by 1 order by 1`, [zone]);
  const byDay = await many(db, `select to_char(date_trunc('day', i.received_at at time zone $1), 'YYYY-MM-DD') as day, count(*)::int as received, count(*) filter (where i.status = 'replied')::int as replied
    from inbox_items i where ${real} group by 1 order by 1`, [zone]);
  const byTag = await many(db, `select tag, count(*)::int as n from inbox_items i, unnest(i.tags) tag where ${real} group by 1 order by 2 desc limit 12`);
  const mood = await many(db, `select coalesce(i.sentiment, 'neutral') as sentiment, count(*)::int as n from inbox_items i where ${real} group by 1`);
  const posts = await many(db, `select i.external_ref as ref, max(i.context) as caption, max(l.title) as product, count(*)::int as comments, count(*) filter (where 'buying_interest' = any(i.tags))::int as buying
    from inbox_items i left join listings l on l.id = i.listing_id where ${real} and i.kind = 'comment' and i.external_ref is not null group by 1 order by 4 desc limit 5`);
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, n: byHour.find((r) => r.hour === h)?.n ?? 0 }));
  return { days, zone, totals: { ...t, medianSeconds: t.medianSeconds === null ? null : Math.round(Number(t.medianSeconds)), spam: spam.n, spamHidden: spam.hidden }, hours, byDay, byTag,
    sentiment: { positive: mood.find((m) => m.sentiment === 'positive')?.n ?? 0, neutral: mood.find((m) => m.sentiment === 'neutral')?.n ?? 0, negative: mood.find((m) => m.sentiment === 'negative')?.n ?? 0 }, posts };
}
