import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { applyBallEvent, rebuildInningsRows } from './live-match-state.js';

function mergeById(existing, incoming) {
  const rows = new Map(existing.map((row) => [row.id, row]));
  for (const row of incoming) rows.set(row.id, row);
  return [...rows.values()].sort((left, right) => new Date(left.createdAt) - new Date(right.createdAt));
}

function overFormat(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function useLiveMatch(matchId = 'demo') {
  const [data, setData] = useState({ match: null, innings: [], balls: [], chat: [], leaderboard: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [chatError, setChatError] = useState('');
  const [leaderboardError, setLeaderboardError] = useState('');
  const [socketStatus, setSocketStatus] = useState('connecting');
  const latestSeq = useRef(0);
  const inningsIds = useRef(new Set());

  async function refreshLeaderboard() {
    try {
      const response = await api.getLeaderboard(matchId);
      setData((current) => ({ ...current, leaderboard: response.leaderboard || [] }));
      setLeaderboardError('');
    } catch {
      // Keep the last successful leaderboard visible if a refresh is unavailable.
      setLeaderboardError('Could not refresh the leaderboard.');
    }
  }

  function addChatMessage(message) {
    setData((current) => ({ ...current, chat: mergeById(current.chat, [message]) }));
  }

  useEffect(() => {
    let active = true;
    let socket;
    let reconnectTimer;
    let retry = 0;
    let scoreboardRefreshPending = false;

    async function refreshInnings() {
      if (scoreboardRefreshPending) return;
      scoreboardRefreshPending = true;
      try {
        const scoreboard = await api.getScoreboard(matchId);
        if (!active) return;
        inningsIds.current = new Set((scoreboard.innings || []).map((inning) => inning.inningsId));
        setData((current) => ({
          ...current,
          match: scoreboard.match,
          innings: rebuildInningsRows(scoreboard.innings || [], current.balls),
        }));
      } catch {
        // A later ball from the new innings can trigger another refresh.
      } finally {
        scoreboardRefreshPending = false;
      }
    }

    function addChat(message) {
      setData((current) => ({ ...current, chat: mergeById(current.chat, [message]) }));
    }

    function addBall(ball) {
      if (!Number.isSafeInteger(ball.seq) || ball.seq <= latestSeq.current) return;
      latestSeq.current = ball.seq;
      const needsInningsRefresh = !inningsIds.current.has(ball.inningsId);
      setData((current) => applyBallEvent(current, ball).data);
      if (needsInningsRefresh || ball.inningsStatus === 'COMPLETED') void refreshInnings();
    }

    function applyCommentary(value) {
      setData((current) => ({
        ...current,
        balls: current.balls.map((ball) => ball.id === value.ballId || ball.seq === value.seq
          ? { ...ball, commentary: value.commentary }
          : ball),
      }));
    }

    async function connect() {
      if (!active) return;
      setSocketStatus(retry === 0 ? 'connecting' : 'reconnecting');
      try {
        const history = await api.getChat(matchId, 50, 0);
        if (!active) return;
        setData((current) => ({ ...current, chat: mergeById(current.chat, history.messages || []) }));
        setChatError('');
      } catch (historyError) {
        setChatError(historyError.message);
      }
      if (!active) return;
      socket = new WebSocket(api.socketUrl(matchId, latestSeq.current));
      socket.onopen = () => {
        if (!active) return;
        retry = 0;
        setSocketStatus('live');
      };
      socket.onmessage = (message) => {
        let event;
        try { event = JSON.parse(message.data); } catch { return; }
        if (event.type === 'ball' && event.matchId === matchId) addBall(event);
        if (event.type === 'commentary' && event.commentary?.matchId === matchId) applyCommentary(event.commentary);
        if (event.type === 'chat' && event.message?.matchId === matchId) addChat(event.message);
      };
      socket.onerror = () => setSocketStatus('reconnecting');
      socket.onclose = () => {
        if (!active) return;
        setSocketStatus('reconnecting');
        retry += 1;
        reconnectTimer = window.setTimeout(connect, Math.min(1000 * (2 ** Math.min(retry, 4)), 15_000));
      };
    }

    async function load() {
      setLoading(true);
      setError('');
      try {
        const [scoreboard, ballResponse] = await Promise.all([api.getScoreboard(matchId), api.getBalls(matchId, 0)]);
        if (!active) return;
        const balls = [...(ballResponse.balls || [])].sort((left, right) => left.seq - right.seq);
        latestSeq.current = balls.reduce((maximum, ball) => Math.max(maximum, ball.seq), 0);
        const innings = rebuildInningsRows(scoreboard.innings || [], balls);
        inningsIds.current = new Set(innings.map((inning) => inning.inningsId));
        setData((current) => ({ ...current, match: scoreboard.match, innings, balls }));
        setLoading(false);
        void connect();
      } catch (loadError) {
        if (active) {
          setError(loadError.message);
          setLoading(false);
          setSocketStatus('offline');
        }
      }
    }

    void load();
    return () => {
      active = false;
      window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [matchId]);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getLeaderboard(matchId).catch((requestError) => ({ leaderboard: [], error: requestError })),
      api.getChat(matchId, 50, 0).catch((requestError) => ({ messages: [], error: requestError })),
    ]).then(([leaderboard, chat]) => {
      if (!active) return;
      setLeaderboardError(leaderboard.error?.message || '');
      setChatError(chat.error?.message || '');
      if (leaderboard.error) setLeaderboardError(leaderboard.error.message);
      else setLeaderboardError('');
      setData((current) => ({ ...current, leaderboard: leaderboard.leaderboard || [], chat: mergeById(current.chat, chat.messages || []) }));
    });
    return () => { active = false; };
  }, [matchId]);

  return { ...data, loading, error, chatError, leaderboardError, socketStatus, refreshLeaderboard, addChatMessage };
}
