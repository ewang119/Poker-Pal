import React, { useEffect, useRef, useState } from 'react';
import './App.css';

function Lobby({ socket, state, onLeave }) {
    const [currentBet, setCurrentBet] = useState(0);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const requestPending = useRef(false);
    const mounted = useRef(false);
    const position = state.playerIds.indexOf(socket.id);
    const userMoney = state.money[position] ?? 0;
    const name = state.players[position];
    const pot = state.bets.reduce((total, bet) => total + bet.bet, 0);
    const ownBets = state.bets.filter((bet) => bet.playerId === socket.id);
    const cumulative = ownBets.reduce((total, bet) => total + bet.bet, 0);
    const call = Math.max(0, ...state.bets.map((bet) => bet.cumulative)) - cumulative;

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    const send = (event, data, onSuccess) => {
        if (requestPending.current) return;
        if (!socket.connected) {
            setError('Connection lost. Rejoin your lobby when connected.');
            return;
        }
        requestPending.current = true;
        setPending(true);
        setError('');
        socket.timeout(5000).emit(event, data, (err, response) => {
            if (!mounted.current) return;
            requestPending.current = false;
            setPending(false);
            if (err || !response?.ok) {
                setError(err ? 'The server did not confirm the action. Check the lobby before trying again.' : response?.error || 'Unable to complete the action.');
                return;
            }
            if (onSuccess) onSuccess();
        });
    };

    const submitBet = (amount) => {
        const bet = Number(amount);
        if (!Number.isSafeInteger(bet) || bet <= 0 || bet > userMoney) {
            setError('Enter a positive whole bet within your balance.');
            return;
        }
        send('submit_bet', { bet }, () => setCurrentBet(0));
    };

    return (
        <div className="lobby">
            <div className="header">
                <p>Lobby Name: {state.lobby}</p>
                <p>Your name: {name}</p>
                <p>Your money: {userMoney}</p>
                <button className="leaveRoom" disabled={pending} onClick={() => send('leave_room', {}, onLeave)}>Leave Room</button>
            </div>
            {error && <p role="alert">{error}</p>}
            <table>
                <tbody>
                    <tr><th>Players</th>{state.players.map((player, index) => <td key={state.playerIds[index]}>{player}</td>)}</tr>
                    <tr><th>Money</th>{state.money.map((balance, index) => <td key={state.playerIds[index]}>{balance}</td>)}</tr>
                </tbody>
            </table>
            <div className="body">
                <h3>Total Pot: {pot}</h3>
                <button className="dub" disabled={pending || pot === 0} onClick={() => send('dub', {})}>Claim Dub</button>
            </div>
            <div className="bets">
                {[1, 2, 5, 10, 15, 20].map((amount) => (
                    <button key={amount} className="betsNum" disabled={pending || amount > userMoney} onClick={() => submitBet(amount)}>{amount}</button>
                ))}<br/>
                <button className="betsNaN" disabled={pending || call <= 0 || call > userMoney} onClick={() => submitBet(call)}>Call</button>
                <button className="betsNaN" disabled={pending || userMoney === 0} onClick={() => submitBet(userMoney)}>All In</button><br/>
                <p>or enter a custom bet:</p>
                <input aria-label="Custom bet" type="number" min="1" step="1" value={currentBet} disabled={pending} onChange={(event) => setCurrentBet(event.target.value)}/>
                <button className="submitBet" disabled={pending} onClick={() => submitBet(currentBet)}>Submit Bet</button>
                {state.bets.map((bet, index) => (
                    <div key={index}><p>{bet.name} has bet {bet.bet}. This round, {bet.name} has bet a total of {bet.cumulative}.</p></div>
                ))}
            </div>
        </div>
    );
}

export default Lobby;
