import { useState } from 'react';
import { api } from '../services/api.js';

export default function AskMatchPanel() {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setAnswer('');
    setError('');
    try {
      const result = await api.askMatch('demo', question);
      setAnswer(result.answer);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel ask-panel" id="ask">
      <div className="section-heading"><div><p className="eyebrow">MATCH KNOWLEDGE</p><h2>Ask the match</h2></div><span className="ai-mark">AI</span></div>
      <p className="muted ask-intro">Ask about facts recorded in this match. Answers are based on stored match data.</p>
      <form className="ask-form" onSubmit={submit}><label className="sr-only" htmlFor="match-question">Your question</label><input id="match-question" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="How many runs has India scored?" maxLength="500" minLength="5" required /><button className="button button-primary" disabled={busy}>{busy ? <span className="spinner" /> : 'Ask'}</button></form>
      {answer && <div className="answer-box"><span className="answer-label">MATCH DATA ANSWER</span><p>{answer}</p></div>}
      {error && <p className="inline-message error" role="alert">{error}</p>}
      {!answer && !error && <p className="ask-footnote">If match data cannot answer, the service says so rather than guessing.</p>}
    </section>
  );
}
