import { useState } from 'react';
import type { Attachment } from '../api/types';

/** What stands in when Instagram's link to a photo, video or story no longer works. Those links expire after a while. */
function Gone({ what }: { what: string }) {
  return <div className="m-gone"><span className="small muted">{what} is no longer available from Instagram.</span></div>;
}

/** One attachment in a conversation: a photo, a video, a voice message, a shared post, a story or a file. */
export function MediaView({ a, mine }: { a: Attachment; mine: boolean }) {
  const [broken, setBroken] = useState(false);
  if (a.type === 'image') {
    const ratio = Math.min(1.4, Math.max(0.6, (a.height || 5) / (a.width || 4)));
    if (broken || !a.url) return <Gone what="This photo" />;
    return <a href={a.url} target="_blank" rel="noreferrer" className="m-open"><img className="m-img" src={a.url} alt={a.alt || 'Photo'} loading="lazy" referrerPolicy="no-referrer" style={{ aspectRatio: `1 / ${ratio}` }} onError={() => setBroken(true)} /></a>;
  }
  if (a.type === 'video') {
    if (broken || !a.url) return <Gone what="This video" />;
    return <video className="m-img m-video" src={a.url} controls playsInline preload="metadata" onError={() => setBroken(true)} />;
  }
  if (a.type === 'audio') {
    if (broken || !a.url) return <Gone what="This voice message" />;
    return <div className={`m-voice real ${mine ? 'mine' : ''}`}><audio src={a.url} controls preload="none" onError={() => setBroken(true)}><span className="small">Voice message</span></audio></div>;
  }
  if (a.type === 'share') {
    return (
      <div className="m-share">
        <div className="m-share-head"><strong>{a.author ? `@${a.author}` : 'Shared a post'}</strong></div>
        {a.caption && <p className="small">{a.caption}</p>}
        {a.url ? <a className="link small m-share-link" href={a.url} target="_blank" rel="noreferrer">Open on Instagram</a> : <p className="small muted">Open Instagram to see what they shared.</p>}
      </div>
    );
  }
  if (a.type === 'story') {
    return (
      <div className="m-story">
        <span className="small muted">{a.mention ? 'Mentioned you in their story' : 'Replied to your story'}</span>
        {a.url && !broken
          ? (/\.(mp4|mov|webm)(\?|$)/i.test(a.url)
            ? <video className="m-story-img real" src={a.url} controls playsInline preload="metadata" onError={() => setBroken(true)} />
            : <img className="m-story-img real" src={a.url} alt="The story" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />)
          : <div className="m-story-img"><span className="small muted">Stories disappear after 24 hours, so this one can no longer be shown.</span></div>}
      </div>
    );
  }
  if (a.type === 'file') {
    return <div className="m-file">{a.url ? <a className="link small" href={a.url} target="_blank" rel="noreferrer">{a.label || 'Attachment'}</a> : <span className="small muted">Sent {/^[aeiou]/i.test(a.label) ? 'an' : 'a'} {a.label.toLowerCase() || 'attachment'}. Open Instagram to see it.</span>}</div>;
  }
  return null;
}
