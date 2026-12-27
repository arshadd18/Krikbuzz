import { useEffect, useState } from 'react';
import { api } from '../services/api.js';

const buckets = [
  { value: '0-5', label: '0–5', hint: 'A quiet over' },
  { value: '6-10', label: '6–10', hint: 'A steady over' },
  { value: '11+', label: '11+', hint: 'A big over' },
];

function nextUnstartedOver(innings, balls) {
  if (!innings) return 1;
  const priorBalls = balls.filter((ball) => ball.inningsId === innings.inningsId);
  return priorBalls.length ? Math.max(...priorBalls.map((ball) => ball.overNumber)) + 1 : 1;
}

export default function PredictionsPanel({ auth, innings, balls, leaderboard, leaderboardError, onLeaderboardChange, onRequestAuth }) {
  const activeInnings = innings.find((row) => row.status === 'IN_PROGRESS') || innings.at(-1);
  const [over, setOver] = useState(1);
  const [bucket, setBucket] = useState('6-10');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageKind, setMessageKind] = useState('');

  useEffect(() => setOver(nextUnstartedOver(activeInnings, balls)), [activeInnings?.inningsId, balls]);

  async function submit(event) {
    event.preventDefault();
    if (!activeInnings) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await api.submitPrediction('demo', { innings: activeInnings.inningsNumber, over: Number(over), bucket });
      setMessage(`Prediction locked: ${result.prediction.bucket} runs for over ${result.prediction.overNumber}.`);
      setMessageKind('success');
      onLeaderboardChange();
    } catch (error) {
      setMessage(error.message);
      setMessageKind(error.status === 409 ? 'warning' : 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel prediction-panel" id="predictions">
      <div className="section-heading"><div><p className="eyebrow">CALL THE OVER</p><h2>Predictions</h2></div><span className="section-icon">↗</span></div>
      {auth?.user ? activeInnings ? (
        <form onSubmit={submit}>
          <div className="prediction-target"><span className="stat-label">TARGET OVER</span><div className="target-input"><span>{activeInnings.battingTeam} · innings {activeInnings.inningsNumber}</span><label><span>OVER</span><input type="number" min="1" value={over} onChange={(event) => setOver(event.target.value)} aria-label="Target over" /></label></div></div>
          <p className="bucket-label">Total team runs in the over</p>
          <div className="bucket-grid" role="group" aria-label="Run prediction bucket">
            {buckets.map((option) => <button type="button" key={option.value} className={`bucket-option ${bucket === option.value ? 'selected' : ''}`} onClick={() => setBucket(option.value)} aria-pressed={bucket === option.value}><strong>{option.label}</strong><small>{option.hint}</small></button>)}
          </div>
          <button className="button button-primary button-full" disabled={busy || !over}>{busy ? 'Submitting…' : 'Lock prediction'}</button>
          {message && <p className={`inline-message ${messageKind}`} role="status">{message}</p>}
        </form>
      ) : <p className="empty-state">Predictions open when innings data is available.</p> : <div className="signed-out-callout"><p>Make your call before the first ball of an over.</p><button className="button button-outline button-full" onClick={onRequestAuth}>Sign in to predict</button></div>}

      <div className="leaderboard">
        <div className="leaderboard-heading"><h3>Leaderboard</h3><span>POINTS</span></div>
        {leaderboard.length ? leaderboard.slice(0, 8).map((row) => <div className="leader-row" key={row.userId}><span className="leader-rank">{String(row.rank).padStart(2, '0')}</span><span className="leader-name">{row.name}</span><strong>{row.totalPoints}</strong></div>) : <p className="empty-small">{leaderboardError || 'No scored predictions yet.'}</p>}
      </div>
    </section>
  );
}
