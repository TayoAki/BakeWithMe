// Print and branding pieces: the things an agent hands over, mails or presents. Each is an original layout drawn
// from the workspace's style, the agent's contact details and, where it has one, a confirmed listing. The wording
// is general guidance written once here; it carries no figures, and nothing in it is legal, tax or lending advice.
import { DateTime } from 'luxon';
import { HttpError } from '../lib/http.js';
import type { Sheet } from './layout.js';
import type { Facts } from './listings.js';
import { clean, money, NUMBERS, pairs, statLine, where, type BrandInfo, type Field } from './templates.js';
import { isFashion } from '../vertical/index.js';
import { detailLine, money as shopMoney, productName } from '../vertical/fashion.js';

export interface PieceCtx { facts: Facts | null; photos: string[]; brand: BrandInfo; inputs: Record<string, unknown>; jobs: string[] }
export interface Piece { id: string; category: string; name: string; about: string; sizes: string[]; fields: Field[]; listing: 'required' | 'optional' | 'none'; minPhotos?: number; usesJobs?: boolean; build: (s: Sheet, c: PieceCtx) => any[] }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const who = (b: BrandInfo) => b.displayName ?? '';
const role = (b: BrandInfo) => b.tagline || (isFashion() ? '' : 'Real estate agent');
const contact = (b: BrandInfo) => [b.phone, b.email, b.website].filter(Boolean) as string[];
const firm = (b: BrandInfo) => [b.brokerage, b.license && `Lic. ${b.license}`].filter(Boolean).join(' · ');
const initials = (b: BrandInfo) => (who(b).match(/\b[A-Za-z]/g) ?? ['R']).slice(0, 2).join('').toUpperCase();
const first = (b: BrandInfo) => who(b).split(' ')[0] || 'your agent';
/** Type scale: a letter page and a slide are read from further away than their width in units suggests. */
const Z = (s: Sheet) => (s.f.id === 'slide' ? 1.3 : s.f.id === 'letter' ? 1.2 : s.w / 1080);
const M = (s: Sheet) => (s.landscape ? 0.062 : 0.085) * s.w;
const WHITE = '#ffffff';

// ---------- page parts shared by guides, checklists, forms and slides ----------
function footer(s: Sheet, c: PieceCtx) {
  const z = Z(s), m = M(s), y = s.h - m;
  s.rect('Rule', m, y - 8 * z, s.w - m * 2, 2 * z, s.t.line);
  const b = c.brand, half = (s.w - m * 2) / 2, fs = 15 * z;
  s.text('Agent', who(b), m, y + 4 * z, half, fs, { weight: 700 }); s.text('Firm', firm(b), m, y + 4 * z + fs * 1.4, half, fs, { color: s.t.soft });
  s.text('Contact', [b.phone, b.email].filter(Boolean).join(' · '), m + half, y + 4 * z, half, fs, { align: 'right', color: s.t.soft }); s.text('Website', b.website ?? '', m + half, y + 4 * z + fs * 1.4, half, fs, { align: 'right', color: s.t.soft });
  return y - 30 * z;
}
function heading(s: Sheet, kicker: string, title: string, sub = '') {
  const z = Z(s), m = M(s), fl = s.flow(m, s.w - m * 2).tag(kicker, 19 * z).gap(10 * z).head('Title', title, 58 * z);
  if (sub) fl.gap(8 * z).text('Subtitle', sub, 23 * z, { color: s.t.soft });
  return fl.gap(22 * z).rule(70 * z, 4 * z).at(m);
}
function cover(s: Sheet, c: PieceCtx, kicker: string, title: string, sub: string) {
  const z = Z(s), m = M(s), b = c.brand;
  const sig = s.flow(m, s.landscape ? s.w * 0.5 - m * 1.5 : s.w - m * 2).text('Agent', who(b), 30 * z, { weight: 700 }).text('Firm', [role(b), firm(b)].filter(Boolean).join(' · '), 20 * z, { color: s.t.soft }).gap(6 * z).text('Contact', contact(b).join(' · '), 20 * z, { color: s.t.soft });
  if (s.landscape) {
    if (c.photos[0]) s.photo(c.photos[0], s.w * 0.5, 0, s.w * 0.5, s.h); else { s.rect('Panel', s.w * 0.5, 0, s.w * 0.5, s.h, s.t.accent); s.head('Mark', initials(b), s.w * 0.5, s.h / 2 - 190 * z, s.w * 0.5, 330 * z, { color: WHITE, align: 'center', opacity: 0.22 }); }
    s.flow(m, s.w * 0.5 - m * 1.5).tag(kicker, 22 * z).gap(18 * z).head('Title', title, 96 * z, { lineHeight: 1.02 }).gap(22 * z).text('Subtitle', sub, 28 * z, { color: s.t.soft, lineHeight: 1.4 }).center(m, s.h - m - sig.height);
  } else {
    const ph = s.h * 0.5;
    if (c.photos[0]) s.photo(c.photos[0], 0, 0, s.w, ph); else { s.rect('Panel', 0, 0, s.w, ph, s.t.accent); s.head('Mark', initials(b), 0, ph / 2 - 150 * z, s.w, 260 * z, { color: WHITE, align: 'center', opacity: 0.22 }); }
    s.flow(m, s.w - m * 2).tag(kicker, 22 * z).gap(16 * z).head('Title', title, 84 * z, { lineHeight: 1.02 }).gap(20 * z).text('Subtitle', sub, 26 * z, { color: s.t.soft, lineHeight: 1.4 }).at(ph + 56 * z);
  }
  sig.up(s.h - m * 0.9);
  return s.page();
}
type Item = { h: string; b?: string; list?: string[] };
/** Headed paragraphs and lists. Given the page's lower limit, spare room is shared out between the items. */
function column(s: Sheet, x: number, w: number, y: number, items: Item[], end = 0) {
  const z = Z(s), build = (gap: number) => {
    const fl = s.flow(x, w);
    for (const i of items) {
      fl.text('Heading', i.h, 25 * z, { weight: 700 }).gap(8 * z);
      if (i.b) fl.text('Text', i.b, 21 * z, { color: s.t.soft, lineHeight: 1.46 });
      if (i.list) fl.gap(4 * z).bullets(i.list, 20.5 * z, { gap: 9 * z });
      fl.gap(gap);
    }
    return fl;
  };
  const tight = build(30 * z), spare = end ? end - y - tight.height : 0;
  return (spare > 0 ? build(30 * z + Math.min(64 * z, spare / items.length)) : tight).at(y);
}
function sections(s: Sheet, c: PieceCtx, kicker: string, title: string, items: Item[], note = '') {
  const z = Z(s), m = M(s), y = heading(s, kicker, title) + 40 * z, end = footer(s, c);
  if (s.landscape) { const half = Math.ceil(items.length / 2), cw = (s.w - m * 2 - 90 * z) / 2; const lim = end - (note ? 70 * z : 10 * z); column(s, m, cw, y, items.slice(0, half), lim); column(s, m + cw + 90 * z, cw, y, items.slice(half), lim); }
  else column(s, m, s.w - m * 2, y, items, end - (note ? 80 * z : 20 * z));
  if (note) s.text('Note', note, m, end - 62 * z, s.w - m * 2, 17 * z, { color: s.t.soft, lineHeight: 1.4 });
  return s.page();
}
type Group = { h: string; items: string[] };
function checklist(s: Sheet, c: PieceCtx, kicker: string, title: string, groups: Group[], note = '') {
  const m = M(s), y = heading(s, kicker, title) + 40 * Z(s), end = footer(s, c), z = Z(s) * (groups.reduce((n, g) => n + g.items.length, 0) > 18 ? 0.86 : 1), cw = (s.w - m * 2 - 60 * z) / 2;
  // Fill the left column to about half the items, then the right.
  const total = groups.reduce((n, g) => n + g.items.length + 1.5, 0); let run = 0, split = groups.length;
  for (let i = 0; i < groups.length; i++) { run += groups[i].items.length + 1.5; if (run >= total / 2) { split = i + 1; break; } }
  [groups.slice(0, split), groups.slice(split)].forEach((col, k) => {
    const build = (gap: number) => { const fl = s.flow(m + k * (cw + 60 * z), cw);
    for (const g of col) fl.box(40 * z, (yy) => { s.rect('Band', m + k * (cw + 60 * z), yy, cw, 36 * z, s.t.line, { corner: 6 * z }); s.text('Group', g.h.toUpperCase(), m + k * (cw + 60 * z) + 14 * z, yy + 8 * z, cw - 28 * z, 16 * z, { weight: 700, letterSpacing: 2.2 * z }); }).gap(18 * z).bullets(g.items, 19 * z, { check: true, gap: 13 * z }).gap(gap);
    return fl; };
    const tight = build(24 * z), spare = end - (note ? 60 * z : 10 * z) - y - tight.height;
    (spare > 0 && col.length ? build(24 * z + Math.min(70 * z, spare / col.length)) : tight).at(y);
  });
  if (note) s.text('Note', note, m, end - 46 * z, s.w - m * 2, 17 * z, { color: s.t.soft, lineHeight: 1.4 });
  return s.page();
}
type Step = { t: string; d: string };
function steps(s: Sheet, c: PieceCtx, kicker: string, title: string, list: Step[]) {
  const z = Z(s), m = M(s), y = heading(s, kicker, title) + 46 * z, end = footer(s, c) - 10 * z;
  const cols = s.landscape ? 5 : 2, rows = Math.ceil(list.length / cols), g = 34 * z, cw = (s.w - m * 2 - g * (cols - 1)) / cols, ch = (end - y) / rows, d = 54 * z;
  list.forEach((st, i) => {
    const x = m + (i % cols) * (cw + g), yy = y + Math.floor(i / cols) * ch;
    s.rect(`Number ${i + 1}`, x, yy, d, d, s.t.accent, { corner: d / 2, caption: { text: String(i + 1), font: s.t.body, size: 24 * z, weight: 800, color: WHITE, align: 'center' } });
    const tx = s.landscape ? x : x + d + 20 * z, tw = s.landscape ? cw : cw - d - 20 * z;
    s.flow(tx, tw).text('Step', st.t, 24 * z, { weight: 700, lineHeight: 1.2 }).gap(6 * z).text('Detail', st.d, (s.landscape ? 17 : 18.5) * z, { color: s.t.soft, lineHeight: 1.4 }).at(s.landscape ? yy + d + 14 * z : yy);
  });
  return s.page();
}
function closing(s: Sheet, c: PieceCtx, title: string, body: string) {
  const z = Z(s), m = M(s), b = c.brand, fl = s.flow(m * 1.4, s.w - m * 2.8).head('Title', title, 84 * z, { color: WHITE, align: 'center' }).gap(26 * z).text('Text', body, 27 * z, { color: WHITE, align: 'center', lineHeight: 1.45, opacity: 0.92 })
    .gap(50 * z).rule(80 * z, 4 * z, 'center', WHITE).gap(40 * z).text('Agent', who(b), 34 * z, { color: WHITE, align: 'center', weight: 700 }).text('Firm', [role(b), firm(b)].filter(Boolean).join(' · '), 22 * z, { color: WHITE, align: 'center', opacity: 0.85 }).gap(14 * z);
  for (const line of contact(b)) fl.text('Contact', line, 26 * z, { color: WHITE, align: 'center' });
  fl.center(0, s.h);
  return s.page(s.t.accent);
}
/** A grid of boxed figures, used for market numbers and a home's facts. */
function figures(s: Sheet, x: number, y: number, w: number, h: number, stats: { value: string; label: string }[], cols: number) {
  const z = Z(s), g = 18 * z, rows = Math.ceil(stats.length / cols), cw = (w - g * (cols - 1)) / cols, ch = Math.min(190 * z, (h - g * (rows - 1)) / rows);
  stats.forEach((st, i) => {
    const cx = x + (i % cols) * (cw + g), cy = y + Math.floor(i / cols) * (ch + g), vs = Math.min(60 * z, ch * 0.34, cw * 1.5 / Math.max(4, st.value.length));
    s.rect(`Cell ${i + 1}`, cx, cy, cw, ch, WHITE, { corner: 14 * z, stroke: s.t.line, strokeWidth: 2 * z });
    s.head(`Number ${i + 1}`, st.value, cx + 10 * z, cy + ch / 2 - vs * 0.95, cw - 20 * z, vs, { weight: 700, align: 'center', lineHeight: 1.05 });
    s.text(`Label ${i + 1}`, st.label.toUpperCase(), cx + 10 * z, cy + ch / 2 + vs * 0.3, cw - 20 * z, Math.min(18 * z, ch * 0.12), { color: s.t.soft, weight: 700, align: 'center', letterSpacing: 1.6 * z });
  });
  return y + rows * ch + (rows - 1) * g;
}
const homeFigures = (f: Facts) => [f.price && { value: money(f.price), label: 'Price' }, f.beds && { value: String(f.beds), label: f.beds === 1 ? 'Bedroom' : 'Bedrooms' }, f.baths && { value: String(f.baths), label: f.baths === 1 ? 'Bathroom' : 'Bathrooms' }, f.sqft && { value: f.sqft.toLocaleString('en-US'), label: 'Square feet' }].filter(Boolean) as { value: string; label: string }[];
/** A round mark with the agent's initials. */
function monogram(s: Sheet, x: number, y: number, d: number, b: BrandInfo, fill: string, ink: string, ring = false) {
  if (ring) s.circle('Ring', x, y, d, fill, { stroke: ink, strokeWidth: d * 0.035 }); else s.circle('Mark', x, y, d, fill);
  s.head('Initials', initials(b), x, y + d * 0.24, d, d * 0.44, { color: ink, align: 'center', lineHeight: 1 });
}

// ---------- wording ----------
const SELL_STEPS: Step[] = [
  { t: 'Meet and set goals', d: 'We talk through your timing, your plans and what the home needs.' }, { t: 'Prepare the home', d: 'Declutter, clean and make the small repairs buyers notice.' },
  { t: 'Photos and video', d: 'Professional images are taken once the home is ready.' }, { t: 'Go to market', d: 'The listing goes live and I promote it online and in person.' },
  { t: 'Showings', d: 'Buyers tour the home. I collect feedback and share it with you.' }, { t: 'Review offers', d: 'I explain each offer: price, terms, timing and risk.' },
  { t: 'Negotiate', d: 'You decide to accept, counter or decline. I handle the back and forth.' }, { t: 'Inspection and appraisal', d: 'The buyer inspects, and their lender has the home appraised.' },
  { t: 'Repairs and paperwork', d: 'We settle any repair requests and keep every deadline.' }, { t: 'Closing', d: 'You sign, hand over the keys and the sale is complete.' }];
const BUY_STEPS: Step[] = [
  { t: 'Talk through your goals', d: 'Where, when and what matters most in your next home.' }, { t: 'Get pre-approved', d: 'A lender reviews your finances and tells you what you can borrow.' },
  { t: 'Tour homes', d: 'We see homes that fit, and I point out what I notice.' }, { t: 'Make an offer', d: 'I prepare the offer and explain each term before you sign.' },
  { t: 'Inspection', d: 'An inspector checks the home so you know its condition.' }, { t: 'Appraisal and loan', d: 'Your lender confirms the value and finishes your loan.' },
  { t: 'Final walk-through', d: 'We check the home is as agreed just before closing.' }, { t: 'Closing', d: 'You sign, the funds move and you get the keys.' }];
const SELLER_PREP: Group[] = [
  { h: 'Outside', items: ['Mow, edge and clear the walkway', 'Wash the front door and replace worn hardware', 'Clean windows inside and out', 'Put away bins, hoses and tools'] },
  { h: 'Every room', items: ['Remove about half of what is on shelves and counters', 'Replace dim or mismatched bulbs', 'Touch up scuffed paint', 'Open blinds and curtains'] },
  { h: 'Kitchen and baths', items: ['Clear counters except one or two items', 'Deep clean appliances, grout and fixtures', 'Fix dripping taps and running toilets', 'Set out fresh towels'] },
  { h: 'Before photos', items: ['Hide pet beds, bowls and litter', 'Put away personal photos and paperwork', 'Park cars away from the front of the home', 'Tell me about anything you would like left out'] }];
const SHOWING: Group[] = [
  { h: 'Outside', items: ['Roof, gutters and siding: anything worn or missing', 'Does water drain away from the house', 'Driveway, paths and fences', 'Noise and traffic at different times of day'] },
  { h: 'Inside', items: ['Stains on ceilings or around windows', 'Floors: level, soft spots, squeaks', 'Do doors and windows open and close easily', 'Storage: closets, pantry, garage'] },
  { h: 'Systems', items: ['Age of the heating and cooling system', 'Age of the water heater', 'Water pressure in taps and showers', 'Electrical panel and number of outlets'] },
  { h: 'Questions to ask', items: ['Why are the owners selling', 'What is included in the sale', 'What have the monthly utility bills been', 'Are there any association rules or fees'] }];

const yearNow = () => DateTime.now().toFormat('yyyy');
const needText = (c: PieceCtx, key: string, what: string, max: number) => { const v = clean(c.inputs[key], max); if (!v) throw new HttpError(422, `Add ${what}.`); return v; };

function postcardBack(s: Sheet, c: PieceCtx, kicker: string, title: string, message: string) {
  const z = Z(s), m = 60 * z, lw = s.w * 0.56, b = c.brand;
  const sig = s.flow(m, lw - m * 1.6).text('Agent', who(b), 28 * z, { weight: 700 }).text('Firm', [role(b), firm(b)].filter(Boolean).join(' · '), 18.5 * z, { color: s.t.soft }).text('Contact', contact(b).join(' · '), 18.5 * z, { color: s.t.soft });
  s.flow(m, lw - m * 1.6).tag(kicker, 18 * z).gap(12 * z).head('Title', title, 50 * z).gap(18 * z).text('Message', message, 26 * z, { color: s.t.soft, lineHeight: 1.45 }).at(m);
  sig.up(s.h - m);
  s.rect('Divider', lw, m, 2 * z, s.h - m * 2, s.t.line);
  s.outline('Stamp', s.w - m - 110 * z, m, 110 * z, 130 * z, s.t.line, 2 * z);
  s.text('Stamp note', 'Place stamp here', s.w - m - 104 * z, m + 46 * z, 98 * z, 13 * z, { color: s.t.soft, align: 'center' });
  for (let i = 0; i < 4; i++) s.rect(`Address line ${i + 1}`, lw + 50 * z, s.h * 0.5 + i * 54 * z, s.w - lw - 50 * z - m, 2 * z, s.t.line);
  return s.page();
}

export const PIECES: Piece[] = [
  // ----- Facebook -----
  { id: 'fb_cover', category: 'Facebook', name: 'Facebook cover', about: 'A cover image for your Facebook page with your name and contact details.', sizes: ['fb_cover'], fields: [], listing: 'optional',
    build: (s, c) => {
      const b = c.brand, lw = c.photos[0] ? s.w * 0.56 : s.w;
      if (c.photos[0]) s.photo(c.photos[0], lw, 0, s.w - lw, s.h);
      s.rect('Bar', 0, 0, 18, s.h, s.t.accent);
      s.flow(110, lw - 180).tag(role(b), 22).gap(14).head('Name', who(b), 104, { lineHeight: 1 }).gap(18).text('Firm', firm(b), 26, { color: s.t.soft }).gap(18).rule(80, 4).gap(20).text('Contact', contact(b).join('  ·  '), 26).center(0, s.h);
      return [s.page()];
    } },
  // ----- Checklists -----
  { id: 'moving_checklist', category: 'Checklists', name: 'Moving checklist', about: 'What to do from two months out to moving day.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => [checklist(s, c, 'Checklist', 'Moving checklist', [
      { h: 'Two months out', items: ['Sort closets, cabinets and drawers', 'Get quotes from movers or reserve a truck', 'Start a folder for moving paperwork', 'Donate or sell what you will not take'] },
      { h: 'One month out', items: ['Buy boxes, tape and labels', 'Tell your utilities your move date', 'Start packing things you rarely use', 'Arrange time off, child care or pet care for moving day'] },
      { h: 'Two weeks out', items: ['File a change of address with the post office', 'Update your address with your bank and insurer', 'Confirm the mover or truck booking', 'Use up food in the freezer and pantry'] },
      { h: 'One week out', items: ['Pack a bag of essentials for the first few days', 'Label every box with its room', 'Clean appliances you are leaving', 'Set aside keys, remotes and manuals for the new owner'] },
      { h: 'Moving day', items: ['Walk through every room, closet and cabinet', 'Take meter readings and photos', 'Give the movers any special instructions', 'Lock windows and doors when you leave'] }])] },
  { id: 'seller_prep_checklist', category: 'Checklists', name: 'Getting ready to sell checklist', about: 'Room by room, what to do before photos and showings.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => [checklist(s, c, 'Checklist', 'Getting your home ready to sell', SELLER_PREP, 'Not sure what is worth doing? Ask me before you spend money on repairs.')] },
  { id: 'buyer_showing_checklist', category: 'Checklists', name: 'Home tour checklist', about: 'What a buyer should look at and ask on a showing.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => [checklist(s, c, 'Checklist', 'What to look at on a home tour', SHOWING, 'This is a guide for a first look. It does not replace a professional home inspection.')] },
  { id: 'open_house_checklist', category: 'Checklists', name: 'Open house checklist', about: 'Getting a home ready for an open house, from the day before to after.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => [checklist(s, c, 'Checklist', 'Open house checklist', [
      { h: 'The day before', items: ['Clean floors, kitchen and bathrooms', 'Mow and sweep the entry', 'Put away valuables, medication and mail', 'Plan where pets will be'] },
      { h: 'The morning of', items: ['Open every blind and turn on every light', 'Set the temperature to comfortable', 'Empty bins and clear the sink', 'Put out fresh towels'] },
      { h: 'During', items: ['Leave the home so buyers can talk freely', 'Take pets with you', 'Keep your phone on in case I need you'] },
      { h: 'After', items: ['I will share how many people came', 'I will pass on what buyers said', 'We decide together on any changes'] }])] },
  // ----- Postcards -----
  { id: 'postcard_listing', category: 'Postcards', name: 'Listing postcard', about: 'A two-sided mailer for a home you just listed or just sold.', sizes: ['postcard_6x4', 'postcard_7x5', 'postcard_11x6'], listing: 'required',
    fields: [{ key: 'kind', label: 'Announcement', kind: 'choice', options: ['Just listed', 'Just sold'], required: true }],
    build: (s, c) => {
      const f = c.facts!, z = Z(s), sold = clean(c.inputs.kind, 20) === 'Just sold', kind = sold ? 'Just sold' : 'Just listed', addr = f.address ?? 'This home';
      s.photo(c.photos[0], 0, 0, s.w, s.h); s.shade(0, s.h * 0.3, s.w, s.h * 0.7);
      const tw = kind.length * 15 * z + 56 * z;
      s.flow(60 * z, s.w - 120 * z).box(46 * z, (y) => { s.rect('Tag', 60 * z, y, tw, 46 * z, '#fffaf2', { corner: 23 * z, caption: { text: kind.toUpperCase(), font: s.t.body, size: 19 * z, weight: 700, color: '#1a1a1a', align: 'center', letterSpacing: 3 * z } }); }).gap(18 * z)
        .head('Address', addr, 72 * z, { color: '#fffaf2' }).gap(6 * z).text('Details', [where(f), sold ? '' : money(f.price), sold ? '' : statLine(f)].filter(Boolean).join(' · '), 26 * z, { color: '#fffaf2' }).up(s.h - 54 * z);
      const front = s.page('#111111');
      const msg = sold ? `I just helped sell ${addr}. If you have thought about selling, I would be glad to talk through what it could look like for you.`
        : `A new home is on the market near you: ${addr}${f.price ? `, offered at ${money(f.price)}` : ''}. Curious what yours could sell for? Call or message me.`;
      return [front, postcardBack(s, c, kind, sold ? 'Your neighbor just sold' : 'New in your neighborhood', msg)];
    } },
  { id: 'postcard_neighbor', category: 'Postcards', name: 'Hello neighbor postcard', about: 'A two-sided mailer that introduces you to a neighborhood.', sizes: ['postcard_6x4', 'postcard_7x5', 'postcard_11x6'], listing: 'none',
    fields: [{ key: 'message', label: 'Your message (optional)', kind: 'long', max: 320, hint: 'Leave empty to use a short introduction.' }],
    build: (s, c) => {
      const z = Z(s), b = c.brand;
      s.flow(80 * z, s.w - 160 * z).tag('A note from your local agent', 20 * z, { color: WHITE, align: 'center' }).gap(22 * z).head('Title', 'Hello, neighbor', 132 * z, { color: WHITE, align: 'center', lineHeight: 1 }).gap(30 * z).rule(80 * z, 4 * z, 'center', WHITE).gap(26 * z).text('Agent', who(b), 30 * z, { color: WHITE, align: 'center', weight: 700 }).center(0, s.h);
      const front = s.page(s.t.accent);
      const msg = clean(c.inputs.message, 320) || `I am ${who(b) || 'a local real estate agent'}, and I work with buyers and sellers in this neighborhood. If you ever wonder what homes nearby are selling for, or what yours might be worth, I am happy to help. No pressure, just answers.`;
      return [front, postcardBack(s, c, 'Hello', 'Good to meet you', msg)];
    } },
  // ----- Newsletters -----
  { id: 'newsletter', category: 'Newsletters', name: 'Monthly newsletter', about: 'One page for clients: a note from you, jobs around the house and a featured listing.', sizes: ['letter'], listing: 'optional', usesJobs: true,
    fields: [{ key: 'month', label: 'Month', kind: 'choice', options: MONTHS }, { key: 'note', label: 'Your note (optional)', kind: 'long', max: 420, hint: 'Leave empty to use a short greeting.' }],
    build: (s, c) => {
      const z = Z(s), m = M(s), b = c.brand, month = clean(c.inputs.month, 12) || DateTime.now().toFormat('LLLL'), top = 226 * z, lw = (s.w - m * 2) * 0.56, rx = m + lw + 56 * z, rw = s.w - m - rx, f = c.facts;
      s.rect('Band', 0, 0, s.w, top, s.t.accent);
      s.flow(m, s.w - m * 2).tag(`Newsletter · ${yearNow()}`, 19 * z, { color: WHITE }).gap(10 * z).head('Month', month, 98 * z, { color: WHITE, lineHeight: 1 }).center(0, top);
      column(s, m, lw, top + 56 * z, [
        { h: `A note from ${first(b)}`, b: clean(c.inputs.note, 420) || 'Thank you for being part of my year. Whether you are settled in or starting to think about a change, I am here for questions big and small. Here are a few things worth doing around the house this month.' },
        { h: 'Around the house this month', list: c.jobs },
        { h: 'Thinking about a move?', b: 'A short conversation now makes the decision easier later. I can walk you through timing, what your home needs, and what similar homes nearby have sold for.' }]);
      if (f && c.photos[0]) {
        s.photo(c.photos[0], rx, top + 56 * z, rw, rw * 0.78);
        s.flow(rx, rw).tag('Featured listing', 17 * z).gap(8 * z).head('Address', f.address ?? '', 34 * z).gap(4 * z).text('Details', [where(f), money(f.price)].filter(Boolean).join(' · '), 20 * z, { color: s.t.soft }).text('Size', statLine(f), 20 * z, { color: s.t.soft }).at(top + 56 * z + rw * 0.78 + 22 * z);
      } else {
        s.rect('Panel', rx, top + 56 * z, rw, 380 * z, s.t.line, { corner: 16 * z });
        s.flow(rx + 28 * z, rw - 56 * z).tag('Ask me', 17 * z).gap(10 * z).head('Question', 'What is my home worth?', 40 * z).gap(12 * z).text('Text', 'I can prepare a short review of recent nearby sales for your address. Call or message me to ask for one.', 20 * z, { color: s.t.soft, lineHeight: 1.45 }).center(top + 56 * z, top + 436 * z);
      }
      footer(s, c);
      return [s.page()];
    } },
  // ----- Door hangers -----
  { id: 'door_hanger', category: 'Door hangers', name: 'Door hanger', about: 'An introduction to leave on doors, with a nearby listing if you choose one.', sizes: ['hanger_large', 'hanger_small'], listing: 'optional',
    fields: [{ key: 'message', label: 'Your message (optional)', kind: 'long', max: 260, hint: 'Leave empty to use a short introduction.' }],
    build: (s, c) => {
      const b = c.brand, f = c.facts, w = s.w, foot = 330;
      s.circle('Cut-out for the door handle', (w - 190) / 2, 70, 190, WHITE, { stroke: s.t.line, strokeWidth: 3 });
      s.rect('Foot', 0, s.h - foot, w, foot, s.t.accent);
      const fl = s.flow(54, w - 108).tag(f ? 'Just listed nearby' : 'From your local agent', 15, { align: 'center' }).gap(14).head('Title', 'Hi, neighbor', 82, { align: 'center', lineHeight: 1 }).gap(26);
      if (f && c.photos[0]) fl.box(300, (y) => { s.photo(c.photos[0], 54, y, w - 108, 300); }).gap(18).head('Address', f.address ?? '', 34, { align: 'center' }).text('Details', [money(f.price), statLine(f)].filter(Boolean).join(' · '), 18, { color: s.t.soft, align: 'center' }).gap(22);
      fl.text('Message', clean(c.inputs.message, 260) || (f ? 'A home near you has just come on the market. If you would like to see it, or want to know what yours might sell for, I am happy to help.' : `I am ${who(b) || 'a local real estate agent'}, and I work with buyers and sellers here. If you have questions about the market or your home, I am happy to help.`), 23, { align: 'center', color: s.t.soft, lineHeight: 1.45 });
      fl.center(300, s.h - foot);
      const sig = s.flow(40, w - 80).text('Agent', who(b), 34, { color: WHITE, align: 'center', weight: 700 }).text('Firm', [role(b), firm(b)].filter(Boolean).join(' · '), 16, { color: WHITE, align: 'center', opacity: 0.85 }).gap(14);
      for (const line of contact(b)) sig.text('Contact', line, 22, { color: WHITE, align: 'center' });
      sig.center(s.h - foot, s.h);
      return [s.page()];
    } },
  // ----- Business branding -----
  { id: 'business_card', category: 'Business branding', name: 'Business card', about: 'Front and back, with your name and contact details.', sizes: ['card'], fields: [], listing: 'none',
    build: (s, c) => {
      const b = c.brand;
      s.rect('Bar', 0, 0, 26, s.h, s.t.accent);
      const fl = s.flow(96, s.w - 192).head('Name', who(b), 76, { lineHeight: 1 }).gap(8).tag(role(b), 20).gap(24).rule(70, 4).gap(22);
      for (const line of contact(b)) fl.text('Contact', line, 28);
      fl.gap(8).text('Firm', firm(b), 21, { color: s.t.soft }).center(0, s.h);
      const front = s.page();
      monogram(s, (s.w - 250) / 2, 110, 250, b, s.t.accent, WHITE, true);
      s.text('Firm', b.brokerage || who(b), 60, 400, s.w - 120, 30, { color: WHITE, align: 'center', weight: 700, letterSpacing: 3 });
      s.text('Role', role(b).toUpperCase(), 60, 450, s.w - 120, 18, { color: WHITE, align: 'center', letterSpacing: 4, opacity: 0.85 });
      return [front, s.page(s.t.accent)];
    } },
  { id: 'digital_card', category: 'Business branding', name: 'Digital business card', about: 'A phone-sized card to text or share after you meet someone.', sizes: ['phone'], fields: [], listing: 'none',
    build: (s, c) => {
      const b = c.brand, lines = contact(b);
      s.rect('Top', 0, 0, s.w, 640, s.t.accent);
      s.circle('Halo', (s.w - 340) / 2, 470, 340, s.t.paper); monogram(s, (s.w - 300) / 2, 490, 300, b, s.t.accent, WHITE);
      const fl = s.flow(110, s.w - 220).head('Name', who(b), 92, { align: 'center', lineHeight: 1.02 }).gap(12).tag(role(b), 26, { align: 'center' }).gap(40).text('Invite', 'Call or message me for a free consultation.', 34, { color: s.t.soft, align: 'center', lineHeight: 1.4 }).gap(46);
      lines.forEach((line, i) => fl.box(96, (y) => { s.rect(`Row ${i + 1}`, 110, y, s.w - 220, 80, WHITE, { corner: 40, stroke: s.t.line, strokeWidth: 2 }); s.text('Contact', line, 130, y + 20, s.w - 260, 32, { align: 'center', weight: 700 }); }));
      fl.gap(26).text('Firm', firm(b), 24, { color: s.t.soft, align: 'center' }).center(850, s.h - 80);
      return [s.page()];
    } },
  { id: 'email_signature', category: 'Business branding', name: 'Email signature', about: 'An image to put at the bottom of your emails.', sizes: ['signature'], fields: [], listing: 'none',
    build: (s, c) => {
      const b = c.brand;
      monogram(s, 60, 80, 240, b, s.t.accent, WHITE); s.rect('Divider', 350, 70, 3, 260, s.t.line);
      s.flow(400, s.w - 460).head('Name', who(b), 62, { lineHeight: 1 }).gap(6).tag(role(b), 20).gap(18).text('Contact', [b.phone, b.email].filter(Boolean).join('  ·  '), 26).text('Website', b.website ?? '', 26).gap(6).text('Firm', firm(b), 20, { color: s.t.soft }).center(0, s.h);
      return [s.page()];
    } },
  { id: 'logo', category: 'Business branding', name: 'Name mark', about: 'A simple mark with your initials and name, on light and on your brand color.', sizes: ['square'], fields: [], listing: 'none',
    build: (s, c) => [false, true].map((dark) => {
      const b = c.brand, ink = dark ? WHITE : s.t.accent, d = 380;
      monogram(s, (s.w - d) / 2, 190, d, b, dark ? s.t.accent : s.t.paper, ink, true);
      s.flow(80, s.w - 160).head('Name', who(b), 88, { color: dark ? WHITE : s.t.ink, align: 'center', lineHeight: 1.02 }).gap(18).tag(role(b), 26, { color: ink, align: 'center' }).at(190 + d + 60);
      return s.page(dark ? s.t.accent : s.t.paper);
    }) },
  { id: 'highlight_covers', category: 'Business branding', name: 'Highlight covers', about: 'Seven matching covers for your Instagram highlights.', sizes: ['phone'], fields: [], listing: 'none',
    build: (s) => (isFashion() ? ['New in', 'Shop', 'Reviews', 'Sizing', 'Care', 'Studio', 'About'] : ['Listings', 'Sold', 'Buyers', 'Sellers', 'Tips', 'Reviews', 'About']).map((label) => {
      const d = 560;
      s.circle('Disc', (s.w - d) / 2, (s.h - d) / 2, d, s.t.accent);
      s.head('Letter', label[0], (s.w - d) / 2, (s.h - d) / 2 + d * 0.2, d, d * 0.5, { color: WHITE, align: 'center', lineHeight: 1 });
      s.text('Label', label.toUpperCase(), 100, (s.h + d) / 2 + 60, s.w - 200, 46, { align: 'center', weight: 700, letterSpacing: 10 });
      return s.page();
    }) },
  // ----- Flyers and forms -----
  { id: 'listing_flyer', category: 'Flyers and forms', name: 'Listing flyer', about: 'A one-page handout for a listing with photos, facts and the description.', sizes: ['letter'], fields: [], listing: 'required',
    build: (s, c) => {
      const f = c.facts!, z = Z(s), m = M(s), ph = s.h * 0.3;
      s.photo(c.photos[0], 0, 0, s.w, ph);
      let y = s.flow(m, s.w - m * 2).tag('For sale', 19 * z).gap(8 * z).head('Address', f.address ?? '', 62 * z).gap(4 * z).text('Place', where(f), 24 * z, { color: s.t.soft }).at(ph + 44 * z) + 26 * z;
      const figs = homeFigures(f);
      if (figs.length) y = figures(s, m, y, s.w - m * 2, 124 * z, figs, figs.length) + 30 * z;
      const end = footer(s, c), extra = c.photos.length >= 3, text = clean(f.description, extra ? 270 : 700);
      if (text) s.text('Description', text, m, y, s.w - m * 2, 21 * z, { color: s.t.soft, lineHeight: 1.5 });
      if (extra) { const pw = (s.w - m * 2 - 20 * z) / 2, py = end - 196 * z; s.photo(c.photos[1], m, py, pw, 180 * z); s.photo(c.photos[2], m + pw + 20 * z, py, pw, 180 * z); }
      return [s.page()];
    } },
  { id: 'closing_timeline', category: 'Flyers and forms', name: 'Under contract timeline', about: 'The dates between an accepted offer and closing, for you to fill in.', sizes: ['letter'], fields: [], listing: 'optional',
    build: (s, c) => {
      const z = Z(s), m = M(s), rows = ['Fully signed contract', 'Earnest money due', 'Send documents to your lender', 'Schedule the home inspection', 'Inspection period ends', 'Repair requests due', 'Appraisal', 'Home insurance in place', 'Final walk-through', 'Closing day'];
      let y = heading(s, 'Congratulations', 'You are under contract', c.facts?.address ? `${c.facts.address}${where(c.facts) ? `, ${where(c.facts)}` : ''}` : '') + 30 * z;
      s.text('Intro', 'These are the dates that matter between now and closing. Write each one in as it is set, and ask me if any are unclear.', m, y, s.w - m * 2, 21 * z, { color: s.t.soft, lineHeight: 1.45 }); y += 96 * z;
      const end = footer(s, c), rh = Math.min(84 * z, (end - y - 60 * z) / rows.length);
      rows.forEach((r, i) => { const yy = y + i * rh; s.rect(`Date line ${i + 1}`, m, yy + 34 * z, 190 * z, 2 * z, s.t.ink); s.circle(`Dot ${i + 1}`, m + 222 * z, yy + 16 * z, 20 * z, s.t.accent); s.text(`Step ${i + 1}`, r, m + 264 * z, yy + 10 * z, s.w - m * 2 - 264 * z, 24 * z, { weight: 700 }); });
      s.text('Note', 'Dates come from your contract. This sheet is a reminder, not a legal document.', m, end - 40 * z, s.w - m * 2, 17 * z, { color: s.t.soft });
      return [s.page()];
    } },
  { id: 'vendor_list', category: 'Flyers and forms', name: 'Trusted vendor list', about: 'A sheet of local trades for clients; fill in the names you recommend.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => {
      const z = Z(s), m = M(s), y = heading(s, 'For my clients', 'Trusted local vendors') + 44 * z, end = footer(s, c) - 50 * z, trades = ['Attorney', 'Lender', 'Insurance', 'Home inspector', 'Electrician', 'Plumber', 'Heating and cooling', 'Roofing', 'Painter', 'Flooring', 'Cleaning', 'Movers'];
      const cols = 3, g = 26 * z, cw = (s.w - m * 2 - g * (cols - 1)) / cols, ch = (end - y) / 4;
      trades.forEach((t, i) => {
        const x = m + (i % cols) * (cw + g), yy = y + Math.floor(i / cols) * ch;
        s.rect(`Cell ${i + 1}`, x, yy, cw, ch - g, WHITE, { corner: 12 * z, stroke: s.t.line, strokeWidth: 2 * z });
        s.text(`Trade ${i + 1}`, t.toUpperCase(), x + 18 * z, yy + 20 * z, cw - 36 * z, 16 * z, { weight: 700, color: s.t.accent, letterSpacing: 2 * z });
        ['Name', 'Phone'].forEach((l, k) => { s.rect(`${l} line ${i + 1}`, x + 18 * z, yy + 82 * z + k * 50 * z, cw - 36 * z, 1.5 * z, s.t.soft); s.text(`${l} label ${i + 1}`, l, x + 18 * z, yy + 87 * z + k * 50 * z, cw - 36 * z, 12 * z, { color: s.t.soft }); });
      });
      s.text('Note', 'These are businesses my clients have used. You are free to choose anyone you like.', m, end + 6 * z, s.w - m * 2, 17 * z, { color: s.t.soft });
      return [s.page()];
    } },
  { id: 'goal_chart', category: 'Flyers and forms', name: 'Sales goal chart', about: 'A chart to colour in as you close sales this year.', sizes: ['letter'], listing: 'none',
    fields: [{ key: 'goal', label: 'Sales goal for the year', kind: 'text', required: true, max: 2, hint: 'A number from 1 to 60' }],
    build: (s, c) => {
      const n = Number(clean(c.inputs.goal, 2));
      if (!Number.isInteger(n) || n < 1 || n > 60) throw new HttpError(422, 'Enter a sales goal from 1 to 60.');
      const z = Z(s), m = M(s), y = heading(s, yearNow(), 'Sales goal', `${n} ${n === 1 ? 'closing' : 'closings'}. Colour one in each time you close.`) + 50 * z, end = footer(s, c) - 150 * z;
      const cols = n <= 12 ? 4 : n <= 30 ? 6 : 8, rows = Math.ceil(n / cols), g = 22 * z, d = Math.min((s.w - m * 2 - g * (cols - 1)) / cols, (end - y - g * (rows - 1)) / rows), x0 = (s.w - (cols * d + (cols - 1) * g)) / 2;
      for (let i = 0; i < n; i++) { const x = x0 + (i % cols) * (d + g), yy = y + Math.floor(i / cols) * (d + g); s.rect(`Sale ${i + 1}`, x, yy, d, d, WHITE, { corner: d * 0.18, stroke: s.t.accent, strokeWidth: 3 * z, caption: { text: String(i + 1), font: s.t.body, size: d * 0.26, weight: 700, color: s.t.line, align: 'center' } }); }
      ['Homes closed', 'Sales volume'].forEach((l, i) => { const x = m + i * (s.w - m * 2) / 2; s.text(l, l.toUpperCase(), x, end + 60 * z, 300 * z, 17 * z, { weight: 700, letterSpacing: 2 * z, color: s.t.soft }); s.rect(`${l} line`, x, end + 130 * z, (s.w - m * 2) / 2 - 40 * z, 2 * z, s.t.ink); });
      return [s.page()];
    } },
  { id: 'local_guide', category: 'Flyers and forms', name: 'Local guide', about: 'Your favorite local places on one page, in your words.', sizes: ['letter'], listing: 'none',
    fields: [{ key: 'area', label: 'Area', kind: 'text', required: true, max: 40, hint: 'For example: Downtown Charleston' },
      { key: 'places', label: 'Places', kind: 'stats', required: true, hint: 'Only recommend places you know.', pair: { a: 'Place', b: 'What to know', aMax: 40, bMax: 90, rows: 8, aHint: 'Second Street Bakery', bHint: 'Best almond croissant in town' } }],
    build: (s, c) => {
      const area = needText(c, 'area', 'the area', 40), places = pairs(c.inputs.places, PIECES.find((p) => p.id === 'local_guide')!.fields[1].pair!, 'Add between one and eight places, each with a short note.');
      const z = Z(s), m = M(s), y = heading(s, area, 'Local guide', `A few places ${first(c.brand)} recommends.`) + 46 * z, end = footer(s, c), rh = Math.min(128 * z, (end - y) / places.length), d = 58 * z;
      places.forEach((p, i) => { const yy = y + i * rh; s.rect(`Number ${i + 1}`, m, yy, d, d, s.t.accent, { corner: d / 2, caption: { text: String(i + 1), font: s.t.body, size: 24 * z, weight: 800, color: WHITE, align: 'center' } }); s.flow(m + d + 26 * z, s.w - m * 2 - d - 26 * z).head(`Place ${i + 1}`, p.value, 34 * z).gap(4 * z).text(`Note ${i + 1}`, p.label, 21 * z, { color: s.t.soft }).at(yy); });
      return [s.page()];
    } },
  { id: 'market_flyer', category: 'Flyers and forms', name: 'Market update flyer', about: 'Your own market numbers on a page to hand out or send.', sizes: ['letter'], listing: 'none',
    fields: [{ key: 'area', label: 'Area', kind: 'text', required: true, max: 40 }, { key: 'stats', label: 'Numbers', kind: 'stats', required: true, pair: NUMBERS, hint: 'Use numbers from your MLS or a source you trust.' },
      { key: 'source', label: 'Where the numbers come from', kind: 'text', required: true, max: 70, hint: 'For example: Charleston Trident MLS, November 2026' }, { key: 'note', label: 'What it means, in your words (optional)', kind: 'long', max: 400 }],
    build: (s, c) => {
      const area = needText(c, 'area', 'the area', 40), source = needText(c, 'source', 'where the numbers come from', 70), stats = pairs(c.inputs.stats, NUMBERS, 'Add between one and six numbers, each with a short label.');
      const z = Z(s), m = M(s), note = clean(c.inputs.note, 400);
      let y = heading(s, DateTime.now().toFormat('LLLL yyyy'), `${area} market update`) + 50 * z;
      y = figures(s, m, y, s.w - m * 2, 350 * z, stats, stats.length <= 4 ? 2 : 3) + 44 * z;
      const fl = s.flow(m, s.w - m * 2);
      if (note) fl.text('Heading', 'What this means', 25 * z, { weight: 700 }).gap(8 * z).text('Text', note, 21 * z, { color: s.t.soft, lineHeight: 1.46 }).gap(30 * z);
      fl.text('Heading', 'Thinking of buying or selling?', 25 * z, { weight: 700 }).gap(8 * z).text('Text', 'Every home and every street is different. Ask me for a review of recent sales near your address.', 21 * z, { color: s.t.soft, lineHeight: 1.46 }).at(y);
      s.text('Source', `Source: ${source}.`, m, footer(s, c) - 40 * z, s.w - m * 2, 17 * z, { color: s.t.soft });
      return [s.page()];
    } },
  { id: 'selling_process', category: 'Flyers and forms', name: 'Home selling process', about: 'The ten steps of a sale on one page.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => [steps(s, c, 'Step by step', 'The home selling process', SELL_STEPS)] },
  { id: 'sign_in_sheet', category: 'Flyers and forms', name: 'Open house sign-in sheet', about: 'A sheet for visitors to leave their details at an open house.', sizes: ['letter'], fields: [], listing: 'optional',
    build: (s, c) => {
      const z = Z(s), m = M(s), y = heading(s, 'Open house', 'Welcome. Please sign in', c.facts?.address ?? '') + 40 * z, end = footer(s, c) - 46 * z, cols = [['Name', 0.27], ['Phone', 0.2], ['Email', 0.31], ['Have an agent?', 0.22]] as const, w = s.w - m * 2, n = 12, rh = (end - y - 44 * z) / n;
      s.rect('Header', m, y, w, 40 * z, s.t.accent, { corner: 6 * z });
      let x = m; for (const [label, part] of cols) { s.text(`Column ${label}`, label.toUpperCase(), x + 12 * z, y + 11 * z, w * part - 16 * z, 14 * z, { color: WHITE, weight: 700, letterSpacing: 1.6 * z }); x += w * part; }
      for (let i = 1; i <= n; i++) s.rect(`Row ${i}`, m, y + 44 * z + i * rh - 2 * z, w, 1.5 * z, s.t.soft);
      x = m; for (const [label, part] of cols.slice(0, 3)) { x += w * part; s.rect(`Divider ${label}`, x - 6 * z, y + 44 * z, 1.5 * z, n * rh, s.t.line); }
      s.text('Note', 'By signing in you agree that I may contact you about this home. Your details are not shared.', m, end + 10 * z, w, 16 * z, { color: s.t.soft });
      return [s.page()];
    } },
  { id: 'yard_sign', category: 'Flyers and forms', name: 'Sign', about: 'A tall sign with your name and number.', sizes: ['sign'], listing: 'none',
    fields: [{ key: 'headline', label: 'Headline', kind: 'choice', options: ['For sale', 'Open house', 'Sold'], required: true }],
    build: (s, c) => {
      const b = c.brand, line = ['For sale', 'Open house', 'Sold'].find((x) => x === clean(c.inputs.headline, 20)) ?? 'For sale', top = 520;
      s.rect('Top', 0, 0, s.w, top, s.t.accent);
      s.head('Headline', line, 40, top / 2 - 130, s.w - 80, line.length > 8 ? 170 : 220, { color: WHITE, align: 'center', lineHeight: 1 });
      s.flow(70, s.w - 140).head('Name', who(b), 112, { align: 'center', lineHeight: 1.02 }).gap(10).tag(role(b), 30, { align: 'center' }).gap(54).rule(120, 6, 'center').gap(54).text('Phone', b.phone ?? '', Math.min(128, (s.w - 140) / (Math.max(8, (b.phone ?? '').length) * 0.66)), { align: 'center', weight: 800, lineHeight: 1.05 }).gap(26).text('Website', b.website ?? b.email ?? '', 44, { align: 'center', color: s.t.soft }).gap(20).text('Firm', firm(b), 32, { align: 'center', color: s.t.soft }).center(top, s.h);
      return [s.page()];
    } },
  // ----- Presentations -----
  { id: 'seller_presentation', category: 'Presentations', name: 'Seller presentation', about: 'Slides for a first meeting with someone thinking of selling.', sizes: ['slide'], fields: [], listing: 'none',
    build: (s, c) => [
      cover(s, c, 'For sellers', 'Selling your home', 'What to expect, what I do, and how we get you to closing.'),
      steps(s, c, 'The path', 'How selling works', SELL_STEPS),
      sections(s, c, 'Marketing', 'How I market your home', [
        { h: 'Presentation first', b: 'Professional photos once the home is ready, with a walkthrough of what to tidy or fix beforehand.' }, { h: 'Everywhere buyers look', b: 'Your listing goes on the MLS and the major home search sites the same day.' },
        { h: 'Instagram launch', b: 'A set of designed posts, a story and a Reel announce your home and keep it in front of local followers.' }, { h: 'In person', b: 'Open houses and private showings, scheduled around your life.' },
        { h: 'You always know', b: 'Regular updates on views, showings and what buyers said.' }, { h: 'Follow-up', b: 'Every enquiry gets an answer, so no interested buyer is left waiting.' }]),
      sections(s, c, 'Pricing', 'Pricing it right', [
        { h: 'We start with evidence', b: 'I bring recent nearby sales and homes currently competing with yours.' }, { h: 'Condition and timing matter', b: 'Updates, layout, season and how many similar homes are for sale all affect the result.' },
        { h: 'The first weeks count', b: 'A new listing gets the most attention early, so the opening price matters.' }, { h: 'You decide', b: 'I recommend a range and explain why. The list price is your decision.' }]),
      sections(s, c, 'Working together', 'What I ask of you', [
        { h: 'Tell me everything', b: 'Known problems, past repairs and anything a buyer should be told. It protects you later.' }, { h: 'Keep it show-ready', b: 'A tidy home on short notice makes every showing count.' },
        { h: 'Be reachable', b: 'Offers and requests often have deadlines measured in hours.' }, { h: 'Ask anything', b: 'There are no small questions when it is your home.' }]),
      closing(s, c, 'Ready when you are', 'The next step is a walk through your home and a look at recent sales nearby. No cost and no obligation.')] },
  { id: 'buyer_presentation', category: 'Presentations', name: 'Buyer presentation', about: 'Slides for a first meeting with someone planning to buy.', sizes: ['slide'], fields: [], listing: 'none',
    build: (s, c) => [
      cover(s, c, 'For buyers', 'Buying a home', 'How the search works, what I do for you, and what to have ready.'),
      steps(s, c, 'The path', 'How buying works', BUY_STEPS),
      sections(s, c, 'My role', 'What I do for you', [
        { h: 'Find the right homes', b: 'I watch for new listings that fit and tell you quickly when one appears.' }, { h: 'Tell you what I see', b: 'On every tour I point out what I notice, good and bad.' },
        { h: 'Explain the numbers', b: 'I show you recent nearby sales so you can judge the asking price.' }, { h: 'Write and negotiate the offer', b: 'I explain each term before you sign, and negotiate on your side.' },
        { h: 'Keep the deadlines', b: 'Inspection, loan and closing dates are tracked so nothing slips.' }, { h: 'Stay after closing', b: 'Questions about your home do not end with the keys. Neither do I.' }]),
      sections(s, c, 'Before we tour', 'What to have ready', [
        { h: 'A pre-approval', b: 'A lender reviews your finances and tells you what you can borrow. Sellers expect to see it with an offer.' }, { h: 'Your must-haves', b: 'The few things you will not compromise on, and the things you could live without.' },
        { h: 'Your timing', b: 'When you need to move, and how flexible that date is.' }, { h: 'Funds for the early costs', b: 'Ask your lender what you will need for the deposit, inspection and closing.' }], 'A licensed loan officer can tell you what you qualify for. I am not a lender and this is not lending advice.'),
      closing(s, c, 'Let us find it', 'The next step is a conversation about what you are looking for. No cost and no obligation.')] },
  { id: 'listing_presentation', category: 'Presentations', name: 'Listing presentation', about: 'Slides about one home: its facts, photos and your plan for it.', sizes: ['slide'], fields: [], listing: 'required', minPhotos: 3,
    build: (s, c) => {
      const f = c.facts!, z = Z(s), m = M(s), figs = homeFigures(f);
      const pages = [cover(s, c, 'Listing presentation', f.address ?? 'Your home', [where(f), statLine(f)].filter(Boolean).join(' · '))];
      const y = heading(s, 'The home', 'At a glance', where(f)) + 46 * z, lw = (s.w - m * 2) * 0.5;
      const yy = figs.length ? figures(s, m, y, lw, 420 * z, figs, 2) + 36 * z : y;
      s.text('Description', clean(f.description, 380), m, yy, lw, 21 * z, { color: s.t.soft, lineHeight: 1.5 });
      s.photo(c.photos[1], m + lw + 70 * z, y, s.w - m * 2 - lw - 70 * z, footer(s, c) - y - 20 * z);
      pages.push(s.page());
      const g = 14 * z; s.photo(c.photos[0], 0, 0, s.w * 0.6, s.h); s.photo(c.photos[1], s.w * 0.6 + g, 0, s.w * 0.4 - g, s.h / 2 - g / 2); s.photo(c.photos[2], s.w * 0.6 + g, s.h / 2 + g / 2, s.w * 0.4 - g, s.h / 2 - g / 2);
      pages.push(s.page('#111111'));
      pages.push(sections(s, c, 'The plan', 'How I will market this home', [
        { h: 'Before launch', b: 'Final prep, professional photos and a listing description checked against the facts.' }, { h: 'Launch day', b: 'Live on the MLS and home search sites, with an Instagram launch of posts, a story and a Reel.' },
        { h: 'First two weeks', b: 'Open house, private showings and follow-up with every enquiry.' }, { h: 'Every week', b: 'A summary for you: views, showings, feedback and what I suggest next.' }]));
      pages.push(closing(s, c, 'Next steps', 'Agree the price and the launch date, sign the listing paperwork, and book the photos.'));
      return pages;
    } },
  // ----- Guides -----
  { id: 'seller_guide', category: 'Guides', name: 'Seller guide', about: 'A short booklet for someone preparing to sell.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => [
      cover(s, c, 'Seller guide', 'Selling your home', 'A plain guide to what happens, in the order it happens.'),
      sections(s, c, 'Part one', 'Before you list', [
        { h: 'Decide on your timing', b: 'Think about when you need to move and where you are going next. If you are buying as well, we plan the two together so you are not left without a home or carrying two.' },
        { h: 'Understand what your home is worth', b: 'I prepare a review of recent nearby sales and the homes you would compete with. Price is set by what buyers have recently paid for similar homes, not by what was spent on the house.' },
        { h: 'Prepare the home', b: 'Cleaning, decluttering and small repairs do more than large renovations. I will tell you which jobs are worth doing and which are not.' },
        { h: 'Gather your paperwork', list: ['Your loan statement and any second loans', 'Property tax and utility bills', 'Warranties, manuals and repair receipts', 'Association rules and fees, if there are any'] }]),
      sections(s, c, 'Part two', 'On the market', [
        { h: 'Photos and launch', b: 'Photos are taken once the home is ready. The listing then goes live on the MLS and the major search sites, and I announce it on Instagram.' },
        { h: 'Showings', b: 'Buyers visit with their agents, usually with some notice. It helps to leave during showings so they can talk freely.' },
        { h: 'Feedback and adjustments', b: 'I share what buyers and agents say. If the same comment keeps coming up, we talk about what to change.' },
        { h: 'Offers', b: 'An offer is more than a price. I explain the deposit, the financing, the conditions and the dates, so you can compare offers fairly.' }]),
      sections(s, c, 'Part three', 'From offer to closing', [
        { h: 'Inspection', b: 'The buyer usually has the home inspected. They may ask for repairs or a credit. You can agree, offer something else or decline.' },
        { h: 'Appraisal', b: 'If the buyer is borrowing, their lender has the home appraised. If the value comes in below the price, there are several ways to resolve it and I will walk you through them.' },
        { h: 'Title and paperwork', b: 'A title or escrow company, or an attorney, prepares the closing documents and confirms what is owed on the home.' },
        { h: 'Closing day', b: 'You sign, the buyer\'s funds arrive, your loan is paid off and the rest is yours. Then you hand over the keys.' }], 'This guide is general information. It is not legal or tax advice; an attorney or tax professional can advise on your situation.'),
      checklist(s, c, 'Checklist', 'Getting your home ready', SELLER_PREP),
      closing(s, c, 'Questions?', 'Every sale is different. Call or message me and I will tell you what applies to yours.')] },
  { id: 'buyer_guide', category: 'Guides', name: 'Buyer guide', about: 'A short booklet for someone planning to buy.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => [
      cover(s, c, 'Buyer guide', 'Buying your home', 'A plain guide from first conversation to getting the keys.'),
      sections(s, c, 'Part one', 'Getting ready', [
        { h: 'Know your budget', b: 'A lender looks at your income, savings and debts and tells you how much you can borrow. Decide for yourself what monthly payment feels comfortable; it may be less than the maximum.' },
        { h: 'Get pre-approved', b: 'A pre-approval letter shows sellers you can complete the purchase. Most expect to see one with an offer.' },
        { h: 'List what matters', b: 'Write down what you must have and what would be nice. The list will change as you see homes, and that is normal.' },
        { h: 'Plan for the early costs', list: ['A deposit when your offer is accepted', 'The home inspection', 'Closing costs and your down payment', 'Moving and the first month in the home'] }], 'Ask a licensed loan officer what you qualify for and what the costs will be. This is not lending advice.'),
      sections(s, c, 'Part two', 'Finding the home', [
        { h: 'Touring', b: 'We see homes that fit your list. I point out what I notice about condition, layout and price, and you tell me what you think.' },
        { h: 'Judging the price', b: 'Before you offer, I show you what similar homes nearby have sold for, so you can decide what this one is worth to you.' },
        { h: 'Making an offer', b: 'An offer sets the price, the deposit, how you are paying, any conditions and the dates. I explain each one before you sign.' },
        { h: 'If it is not accepted', b: 'The seller may counter or choose another offer. We decide together whether to improve yours or move on.' }]),
      sections(s, c, 'Part three', 'From offer to keys', [
        { h: 'Inspection', b: 'A professional inspector checks the home. Depending on what they find, you can ask for repairs, a credit, or in some cases withdraw.' },
        { h: 'Appraisal and loan', b: 'Your lender has the home appraised and finishes reviewing your loan. Avoid new debts or large purchases until you close.' },
        { h: 'Insurance and title', b: 'You arrange home insurance, and a title company or attorney confirms the seller can transfer the home to you.' },
        { h: 'Final walk-through and closing', b: 'Just before closing we check the home is as agreed. Then you sign, the funds move and the keys are yours.' }]),
      checklist(s, c, 'Checklist', 'What to look at on a home tour', SHOWING, 'This is a guide for a first look. It does not replace a professional home inspection.'),
      closing(s, c, 'Questions?', 'Every purchase is different. Call or message me and I will tell you what applies to yours.')] },
  { id: 'fsbo_guide', category: 'Guides', name: 'For sale by owner guide', about: 'What selling without an agent involves, for owners considering it.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => [
      cover(s, c, 'For sale by owner', 'Selling it yourself', 'What it involves, where owners get stuck, and when to ask for help.'),
      sections(s, c, 'Part one', 'What you take on', [
        { h: 'Pricing', b: 'You will need recent sales of similar homes nearby. Online estimates are a starting point, but they cannot see your home\'s condition or your street.' },
        { h: 'Marketing', b: 'Buyers search online first. Good photos, an accurate description and a place on the sites buyers use matter more than a sign in the yard.' },
        { h: 'Showings', b: 'You schedule and host every visit, and follow up with each buyer afterward.' },
        { h: 'Negotiating', b: 'Most buyers have an agent who negotiates for them. You will be responding to offers, counter-offers and repair requests yourself.' }]),
      sections(s, c, 'Part two', 'Paperwork and closing', [
        { h: 'Disclosures', b: 'Sellers are generally required to tell buyers about known problems with a home. The forms and rules differ from state to state.' },
        { h: 'The contract', b: 'The purchase contract sets the price, deadlines and conditions. Mistakes here are the most costly to fix.' },
        { h: 'Deadlines', b: 'Inspection, financing and closing each have dates in the contract. Missing one can let the other side walk away.' },
        { h: 'Closing', b: 'A title or escrow company, or an attorney, handles the funds and records the sale.' }], 'Have a real estate attorney review your disclosures and contract. This guide is general information, not legal advice.'),
      sections(s, c, 'Part three', 'When to ask for help', [
        { h: 'The home is not getting showings', b: 'It is usually the price, the photos or where the listing appears. A second opinion costs nothing.' },
        { h: 'An offer arrives', b: 'This is the point where experience matters most. I am glad to explain an offer even if you are not my client.' },
        { h: 'Something goes wrong', b: 'A low appraisal, a difficult inspection or a buyer who goes quiet. These can usually be solved if they are handled quickly.' },
        { h: 'You run out of time', b: 'Selling a home is a part-time job for a few months. If it is taking over, I can take it from here.' }]),
      closing(s, c, 'Happy to help', 'If you would like a second opinion on price, or want me to look over your plan, call or message me. No obligation.')] },
  { id: 'mortgage_guide', category: 'Guides', name: 'Mortgage basics guide', about: 'The words and steps of a home loan, explained plainly.', sizes: ['letter'], fields: [], listing: 'none',
    build: (s, c) => [
      cover(s, c, 'A plain guide', 'Mortgage basics', 'The words you will hear, and what to ask before you choose a loan.'),
      sections(s, c, 'Part one', 'The words you will hear', [
        { h: 'Pre-approval', b: 'A lender reviews your income, savings, debts and credit and states how much they are prepared to lend you.' },
        { h: 'Down payment', b: 'The part of the price you pay yourself. The rest is the loan. Different loans ask for different amounts.' },
        { h: 'Principal and interest', b: 'Principal is the amount you borrowed. Interest is what the lender charges for lending it. Each payment covers some of both.' },
        { h: 'Escrow', b: 'Many lenders collect property tax and home insurance with your payment and pay those bills for you.' },
        { h: 'Closing costs', b: 'Fees paid when the loan and the purchase are completed. Your lender gives you a written estimate early on.' },
        { h: 'Rate lock', b: 'An agreement that holds your interest rate for a set time while your loan is finished.' }]),
      sections(s, c, 'Part two', 'Before you apply', [
        { h: 'Check your credit', b: 'Look at your credit reports and correct any mistakes before a lender sees them.' },
        { h: 'Gather your documents', list: ['Recent pay stubs and tax returns', 'Bank and investment statements', 'A list of your debts and monthly payments', 'Photo identification'] },
        { h: 'Keep things steady', b: 'Until you close, avoid changing jobs, opening new credit or making large purchases without talking to your lender first.' },
        { h: 'Compare more than one lender', b: 'Rates and fees differ. Ask each lender for a written estimate so you can compare like with like.' }]),
      sections(s, c, 'Part three', 'Questions to ask a lender', [
        { h: 'About the loan', list: ['Which types of loan do I qualify for?', 'Is the rate fixed, or can it change?', 'What will my full monthly payment be?', 'Is there a penalty for paying it off early?'] },
        { h: 'About the costs', list: ['What will I need to bring to closing?', 'Which fees are yours and which are third-party?', 'Are there programs for first-time buyers I should look at?'] },
        { h: 'About the process', list: ['How long will approval take?', 'Who will I deal with day to day?', 'What could delay my closing?'] }], 'This guide is general information, not lending or financial advice. A licensed loan officer can tell you what applies to you. I am not a lender.'),
      closing(s, c, 'Need a lender?', 'I can introduce you to local loan officers my clients have used. You are free to choose anyone you like.')] },
  { id: 'cma', category: 'Guides', name: 'Comparative market analysis', about: 'A price review for a listing, built from the sales you enter.', sizes: ['letter'], listing: 'required',
    fields: [{ key: 'comps', label: 'Recent nearby sales', kind: 'stats', required: true, hint: 'Enter sales from your MLS. Nothing here is filled in for you.', pair: { a: 'Sold price', b: 'Address and details', aMax: 14, bMax: 90, rows: 6, aHint: '$612,000', bHint: '14 Oak St · 3 bed 2 bath · 1,800 sq ft · sold Oct 2026' } },
      { key: 'range', label: 'Your suggested price range', kind: 'text', required: true, max: 40, hint: 'For example: $600,000 to $625,000' }, { key: 'notes', label: 'Your reasoning (optional)', kind: 'long', max: 420 }],
    build: (s, c) => {
      const f = c.facts!, z = Z(s), m = M(s), comps = pairs(c.inputs.comps, PIECES.find((p) => p.id === 'cma')!.fields[0].pair!, 'Add between one and six recent sales, each with its price and details.'), range = needText(c, 'range', 'your suggested price range', 40), notes = clean(c.inputs.notes, 420);
      const pages = [cover(s, c, 'Comparative market analysis', f.address ?? 'Your home', `${where(f)}${where(f) ? ' · ' : ''}Prepared ${DateTime.now().toFormat('LLLL d, yyyy')}`)];
      let y = heading(s, 'The evidence', 'Recent nearby sales', `${f.address ?? 'Your home'} · ${statLine(f)}`) + 40 * z;
      const tight = comps.length > 3, rh = (tight ? 62 : 84) * z, bh = (tight ? 128 : 170) * z;
      comps.forEach((cp, i) => { s.rect(`Row ${i + 1}`, m, y, s.w - m * 2, rh, i % 2 ? s.t.paper : WHITE, { corner: 10 * z, stroke: s.t.line, strokeWidth: 1.5 * z }); s.head(`Price ${i + 1}`, cp.value, m + 22 * z, y + rh / 2 - 20 * z, 250 * z, 32 * z, { weight: 700 }); s.text(`Sale ${i + 1}`, cp.label, m + 280 * z, y + rh / 2 - (cp.label.length > 50 ? 26 : 13) * z, s.w - m * 2 - 300 * z, 19 * z, { color: s.t.soft, lineHeight: 1.3 }); y += rh + 10 * z; });
      y += 20 * z; s.rect('Range band', m, y, s.w - m * 2, bh, s.t.accent, { corner: 16 * z });
      s.text('Range label', 'SUGGESTED LIST PRICE RANGE', m + 30 * z, y + bh * 0.17, s.w - m * 2 - 60 * z, 17 * z, { color: WHITE, weight: 700, letterSpacing: 3 * z, opacity: 0.85 });
      s.head('Range', range, m + 30 * z, y + bh * 0.4, s.w - m * 2 - 60 * z, (tight ? 50 : 62) * z, { color: WHITE, weight: 700 }); y += bh + 30 * z;
      if (notes) s.flow(m, s.w - m * 2).text('Heading', 'How I reached this', 25 * z, { weight: 700 }).gap(8 * z).text('Text', notes, 21 * z, { color: s.t.soft, lineHeight: 1.46 }).at(y);
      s.text('Note', 'This is a real estate licensee\'s opinion of price based on the sales listed, not an appraisal.', m, footer(s, c) - 40 * z, s.w - m * 2, 17 * z, { color: s.t.soft });
      pages.push(s.page(), closing(s, c, 'Let us talk it through', 'Price is your decision. I am glad to walk you through each sale and how your home compares.'));
      return pages;
    } },
];
// ---------- pieces for a store ----------
const SIZE_ROWS: NonNullable<Field['pair']> = { a: 'Size', b: 'Measurements', aMax: 10, bMax: 60, rows: 8, aHint: 'S', bHint: 'Bust 34 in · Waist 27 in · Length 44 in' };
const STORE_PIECES: Piece[] = [
  { id: 'thank_you_card', category: 'Store', name: 'Thank-you card', about: 'A card to put in every parcel, front and back.', sizes: ['postcard_6x4', 'postcard_7x5'], listing: 'none',
    fields: [{ key: 'message', label: 'Your message (optional)', kind: 'long', max: 240, hint: 'Leave empty to use a short thank-you.' }],
    build: (s, c) => {
      const z = Z(s), b = c.brand;
      s.flow(80 * z, s.w - 160 * z).head('Title', 'Thank you', 150 * z, { color: WHITE, align: 'center', lineHeight: 1 }).gap(28 * z).rule(80 * z, 4 * z, 'center', WHITE).gap(24 * z).text('Brand', who(b), 30 * z, { color: WHITE, align: 'center', weight: 700, letterSpacing: 2 * z }).center(0, s.h);
      const front = s.page(s.t.accent);
      const fl = s.flow(110 * z, s.w - 220 * z).tag('From all of us', 18 * z, { align: 'center' }).gap(18 * z)
        .text('Message', clean(c.inputs.message, 240) || 'Thank you for your order. Every piece is packed by hand, and it means a great deal that you chose a small brand. We hope you love it.', 27 * z, { align: 'center', lineHeight: 1.5 })
        .gap(30 * z).rule(60 * z, 3 * z, 'center').gap(22 * z).text('Ask', 'Share how you wear it and tag us.', 22 * z, { align: 'center', color: s.t.soft }).gap(8 * z);
      for (const line of contact(b)) fl.text('Contact', line, 20 * z, { align: 'center', color: s.t.soft });
      fl.center(0, s.h);
      return [front, s.page()];
    } },
  { id: 'discount_card', category: 'Store', name: 'Discount card', about: 'A card with a code you already set up in your store.', sizes: ['postcard_6x4', 'card'], listing: 'none',
    fields: [{ key: 'offer', label: 'The offer', kind: 'text', required: true, max: 40, hint: 'For example: 10% off your next order' }, { key: 'code', label: 'Code', kind: 'text', required: true, max: 20, hint: 'Exactly as it is set up in your store' },
      { key: 'terms', label: 'Terms', kind: 'text', required: true, max: 120, hint: 'For example: One use per customer. Ends March 31, 2027.' }],
    build: (s, c) => {
      const z = Z(s), b = c.brand, offer = clean(c.inputs.offer, 40), code = clean(c.inputs.code, 20).toUpperCase(), terms = clean(c.inputs.terms, 120);
      if (!offer || !code || !terms) throw new HttpError(422, 'Add the offer, the code and its terms.');
      const cw = Math.min(s.w - 200 * z, Math.max(300 * z, code.length * 44 * z + 90 * z));
      s.rect('Bar', 0, 0, s.w, 14 * z, s.t.accent);
      s.flow(80 * z, s.w - 160 * z).tag(`A thank-you from ${who(b)}`, 18 * z, { align: 'center' }).gap(18 * z).head('Offer', offer, 76 * z, { align: 'center', lineHeight: 1.05 }).gap(30 * z)
        .box(96 * z, (y) => { s.outline('Code box', (s.w - cw) / 2, y, cw, 96 * z, s.t.ink, 3 * z, { corner: 12 * z }); s.text('Code', code, (s.w - cw) / 2, y + 26 * z, cw, 40 * z, { align: 'center', weight: 800, letterSpacing: 6 * z }); })
        .gap(26 * z).text('Terms', terms, 18 * z, { align: 'center', color: s.t.soft, lineHeight: 1.4 }).gap(10 * z).text('Website', b.website ?? '', 22 * z, { align: 'center', weight: 700 }).center(14 * z, s.h);
      return [s.page()];
    } },
  { id: 'size_guide_sheet', category: 'Store', name: 'Size guide', about: 'A size chart for a product, from the measurements you enter.', sizes: ['letter', 'post'], listing: 'optional',
    fields: [{ key: 'sizes', label: 'Sizes', kind: 'stats', required: true, pair: SIZE_ROWS, hint: 'Enter your own measurements. Nothing here is filled in for you.' }, { key: 'note', label: 'Fit note (optional)', kind: 'text', max: 120, hint: 'For example: Relaxed fit. Size down for a closer cut.' }],
    build: (s, c) => {
      const z = s.f.id === 'letter' ? 1.2 : 1, m = 0.085 * s.w, rows = pairs(c.inputs.sizes, SIZE_ROWS, 'Add between one and eight sizes, each with its measurements.'), note = clean(c.inputs.note, 120);
      let y = s.flow(m, s.w - m * 2).tag('Size guide', 20 * z).gap(10 * z).head('Title', c.facts ? productName(c.facts) : 'Find your size', 62 * z).gap(note ? 12 * z : 0).text('Note', note, 24 * z, { color: s.t.soft }).gap(22 * z).rule(70 * z, 4 * z).at(m) + 40 * z;
      const rh = Math.min(96 * z, (s.h - m * 1.6 - y) / rows.length);
      rows.forEach((r, i) => { s.rect(`Row ${i + 1}`, m, y, s.w - m * 2, rh - 10 * z, i % 2 ? s.t.paper : WHITE, { corner: 10 * z, stroke: s.t.line, strokeWidth: 1.5 * z }); s.head(`Size ${i + 1}`, r.value, m + 24 * z, y + (rh - 10 * z) / 2 - 22 * z, 150 * z, 36 * z, { weight: 700 }); s.text(`Measurements ${i + 1}`, r.label, m + 190 * z, y + (rh - 10 * z) / 2 - 14 * z, s.w - m * 2 - 214 * z, 22 * z, { color: s.t.soft }); y += rh; });
      s.text('Brand', [who(c.brand), c.brand.website].filter(Boolean).join(' · '), m, s.h - m * 0.9, s.w - m * 2, 18 * z, { color: s.t.soft, weight: 700 });
      return [s.page()];
    } },
  { id: 'product_lookbook', category: 'Store', name: 'Lookbook', about: 'A cover and a page for each photo of a product, with its name and price.', sizes: ['letter', 'slide'], listing: 'required', minPhotos: 2,
    build: (s, c) => {
      const f = c.facts!, name = productName(f), price = shopMoney(f.price), z = Z(s), m = M(s);
      const pages = [cover(s, c, 'Lookbook', name, [price, detailLine(f)].filter(Boolean).join(' · '))];
      c.photos.slice(1, 6).forEach((id, i) => {
        s.photo(id, 0, 0, s.w, s.h); s.shade(0, s.h * 0.55, s.w, s.h * 0.45, 0.7);
        s.flow(m, s.w - m * 2).head('Name', name, 54 * z, { color: '#fffaf2' }).gap(6 * z).text('Details', i === 0 ? [price, f.materials].filter(Boolean).join(' · ') : detailLine(f) || price, 24 * z, { color: '#fffaf2' }).up(s.h - m);
        pages.push(s.page('#111111'));
      });
      pages.push(closing(s, c, 'Shop the piece', f.productUrl ? `Find ${name} at ${f.productUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}` : `Message us to order ${name}.`));
      return pages;
    }, fields: [] },
];

/** Branding pieces suit any business. The printed sales material is written for real estate; a store gets its own set. */
const SHARED = ['Business branding', 'Facebook'];
export const offeredPieces = () => (isFashion() ? [...PIECES.filter((p) => SHARED.includes(p.category)), ...STORE_PIECES] : PIECES);
export const pieceById = (pieceId: string) => offeredPieces().find((p) => p.id === pieceId);
