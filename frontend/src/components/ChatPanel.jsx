import { useState } from 'react';
import { api } from '../services/api.js';

function timeLabel(value) {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export default function ChatPanel({ auth, messages, historyError, onMessage, onRequestAuth }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [errorKind, setErrorKind] = useState('error');
  const [notice, setNotice] = useState('');

  async function submit(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result = await api.sendChat('demo', text);
      onMessage(result.message);
      if (result.message.moderationMode === 'rule-based-fallback') {
        setNotice('Message sent. AI moderation was unavailable or returned no usable decision; local rule-based moderation was used (not AI moderation).');
      }
      setText('');
    } catch (requestError) {
      setError(requestError.message);
      setErrorKind(requestError.status === 429 || requestError.status === 422 ? 'warning' : 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel chat-panel" id="chat">
      <div className="section-heading"><div><p className="eyebrow">THE STANDS</p><h2>Fan chat</h2></div><span className="chat-live"><i /> MATCH CHAT</span></div>
      <div className="chat-list" aria-live="polite">
        {messages.length ? messages.slice(-40).map((message) => <article className="chat-message" key={message.id}><span className="chat-avatar">{message.sender?.name?.slice(0, 1).toUpperCase() || '?'}</span><div className="chat-message-content"><div className="chat-meta"><strong>{message.sender?.name || 'Fan'}</strong><time>{timeLabel(message.createdAt)}</time></div><p>{message.text}</p></div></article>) : <div className="empty-state chat-empty">{historyError || 'The stands are quiet. Start the conversation.'}</div>}
      </div>
      {auth?.user ? <form className="chat-compose" onSubmit={submit}><label className="sr-only" htmlFor="chat-text">Write a message</label><input id="chat-text" value={text} onChange={(event) => setText(event.target.value)} placeholder="Say something about the match…" maxLength="500" /><button className="send-button" disabled={busy || !text.trim()} aria-label="Send message">{busy ? '…' : '↑'}</button></form> : <button className="button button-outline button-full chat-signin" onClick={onRequestAuth}>Sign in to join the chat</button>}
      {error && <p className={`inline-message ${errorKind}`} role="alert">{error}</p>}
      {notice && <p className="inline-message warning" role="status">{notice}</p>}
      <p className="chat-note">Keep it respectful. Messages are moderated and limited to 5 per 10 seconds.</p>
    </section>
  );
}
