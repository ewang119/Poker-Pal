import './App.css';
import io from 'socket.io-client';
import { useEffect, useRef, useState } from 'react';
import Lobby from './Lobby';

const defaultSocket = io(process.env.REACT_APP_SERVER_URL || `${window.location.protocol}//${window.location.hostname}:3001`, {
  autoConnect: false
});

function App({ socket = defaultSocket }) {
  const [name, setName] = useState('');
  const [lobby, setLobby] = useState('');
  const [money, setMoney] = useState(100);
  const [room, setRoom] = useState(null);
  const [connected, setConnected] = useState(socket.connected);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');
  const activeLobby = useRef(null);
  const pendingJoin = useRef(null);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => {
      activeLobby.current = null;
      pendingJoin.current = null;
      setConnected(false);
      setJoining(false);
      setRoom(null);
      setError('Connection lost. Rejoin your lobby when connected.');
    };
    const onConnectError = () => {
      setConnected(false);
      setError('Unable to connect to the server. Retrying…');
    };
    const onState = (state) => {
      if (state.lobby === activeLobby.current) setRoom(state);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('lobby_state', onState);
    socket.connect();
    return () => {
      pendingJoin.current = null;
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('lobby_state', onState);
      socket.disconnect();
    };
  }, [socket]);

  const joinLobby = (event) => {
    event.preventDefault();
    if (!socket.connected || pendingJoin.current) return;
    const startingMoney = Number(money);
    if (!name.trim() || !lobby.trim() || !Number.isSafeInteger(startingMoney) || startingMoney <= 0) {
      setError('Enter a name, lobby, and positive whole starting amount.');
      return;
    }
    const request = {};
    pendingJoin.current = request;
    setJoining(true);
    setError('');
    socket.timeout(5000).emit('join_lobby', { name: name.trim(), lobby: lobby.trim(), money: startingMoney }, (err, response) => {
      if (pendingJoin.current !== request) return;
      pendingJoin.current = null;
      setJoining(false);
      if (err || !response?.ok) {
        // A delayed server may have accepted the join even if its acknowledgement was lost.
        if (err && socket.connected) socket.emit('leave_room', {});
        setError(err ? 'Joining timed out. Please try again.' : response?.error || 'Unable to join the lobby.');
        return;
      }
      activeLobby.current = response.state.lobby;
      setRoom(response.state);
    });
  };

  const onLeave = () => {
    activeLobby.current = null;
    setRoom(null);
    setError('');
  };

  return (
    <div className="App">
      {!room ? (
        <div className="notJoined">
          <h1>Poker Pal</h1>
          <p>Who needs real chips anyways?</p>
          <p>{connected ? 'Connected' : 'Connecting…'}</p>
          <form onSubmit={joinLobby}>
            <h3>Join a lobby:</h3>
            <input aria-label="Display Name" maxLength={80} placeholder="Display Name" value={name} onChange={(event) => setName(event.target.value)} disabled={joining}/><br/>
            <input aria-label="Lobby Name" maxLength={80} placeholder="Lobby Name" value={lobby} onChange={(event) => setLobby(event.target.value)} disabled={joining}/><br/>
            <input aria-label="Starting Money" type="number" min="1" step="1" value={money} onChange={(event) => setMoney(event.target.value)} disabled={joining}/><br/>
            <button disabled={!connected || joining}>{joining ? 'Joining…' : 'Join'}</button>
          </form>
          {error && <p role="alert">{error}</p>}
        </div>
      ) : (
        <div className="lobbyJoined">
          <Lobby socket={socket} state={room} onLeave={onLeave}/>
        </div>
      )}
    </div>
  );
}

export default App;
