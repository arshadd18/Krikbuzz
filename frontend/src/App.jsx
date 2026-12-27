import { useEffect, useState } from 'react';
import TopBar from './components/TopBar.jsx';
import AuthDialog from './components/AuthDialog.jsx';
import Scoreboard from './components/Scoreboard.jsx';
import BallFeed from './components/BallFeed.jsx';
import PredictionsPanel from './components/PredictionsPanel.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import AskMatchPanel from './components/AskMatchPanel.jsx';
import { clearAuth, readSavedAuth } from './services/api.js';
import { useLiveMatch } from './hooks/useLiveMatch.js';
import './styles.css';

export default function App() {
  const [auth, setAuth] = useState(() => readSavedAuth());
  const [authOpen, setAuthOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState('');
  const live = useLiveMatch('demo');

  useEffect(() => {
    function handleExpired() {
      clearAuth();
      setAuth(null);
      setAuthOpen(true);
      setAuthNotice('Your session has expired. Sign in again to continue.');
    }
    window.addEventListener('krikbuzz:auth-expired', handleExpired);
    return () => window.removeEventListener('krikbuzz:auth-expired', handleExpired);
  }, []);

  function handleLogout() {
    clearAuth();
    setAuth(null);
    setAuthNotice('You have signed out.');
  }

  function handleAuthSuccess(value) {
    setAuth(value);
    setAuthNotice('');
  }

  return (
    <div className="app-shell" id="top">
      <TopBar auth={auth} socketStatus={live.socketStatus} onOpenAuth={() => setAuthOpen(true)} onLogout={handleLogout} />
      <main className="page-wrap">
        <div className="match-intro">
          <div><p className="eyebrow">THE GAME, AS IT HAPPENS</p><h1>Match centre<span>.</span></h1></div>
          <p className="intro-copy">Live score, every delivery, and the voice of the fans.</p>
        </div>
        {authNotice && <div className="notice-banner" role="status">{authNotice}<button onClick={() => setAuthNotice('')} aria-label="Dismiss notice">×</button></div>}
        {live.error && <div className="error-banner" role="alert"><strong>Match data unavailable.</strong> {live.error}</div>}
        {live.loading && <div className="loading-line"><span className="spinner" /> Connecting to the live scorebook…</div>}
        <Scoreboard match={live.match} innings={live.innings} />
        <div className="content-grid">
          <div className="main-column">
            <BallFeed balls={live.balls} loading={live.loading} />
            <AskMatchPanel />
          </div>
          <aside className="side-column">
            <PredictionsPanel auth={auth} innings={live.innings} balls={live.balls} leaderboard={live.leaderboard} leaderboardError={live.leaderboardError} onLeaderboardChange={live.refreshLeaderboard} onRequestAuth={() => setAuthOpen(true)} />
            <ChatPanel auth={auth} messages={live.chat} historyError={live.chatError} onMessage={live.addChatMessage} onRequestAuth={() => setAuthOpen(true)} />
          </aside>
        </div>
      </main>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        <a href="#score"><span>◉</span>Score</a><a href="#feed"><span>▤</span>Feed</a><a href="#predictions"><span>↗</span>Predict</a><a href="#chat"><span>☷</span>Chat</a>
      </nav>
      <footer className="site-footer"><span>KRiKBUZZ / LIVE</span><span>Cricket, in the moment.</span><a href="#top">BACK TO TOP ↑</a></footer>
      {authOpen && <AuthDialog onClose={() => setAuthOpen(false)} onSuccess={handleAuthSuccess} />}
    </div>
  );
}
