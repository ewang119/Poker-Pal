import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from './App';

jest.mock('socket.io-client', () => jest.fn(() => ({})));

function fakeSocket() {
  const handlers = new Map();
  const socket = {
    id: 'alice-socket',
    connected: false,
    on: jest.fn((event, callback) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(callback);
      return socket;
    }),
    off: jest.fn((event, callback) => { handlers.get(event)?.delete(callback); return socket; }),
    receive: (event, data) => handlers.get(event)?.forEach((callback) => callback(data)),
    count: (event) => handlers.get(event)?.size || 0,
    connect: jest.fn(() => { socket.connected = true; socket.receive('connect'); }),
    disconnect: jest.fn(() => { socket.connected = false; socket.receive('disconnect'); }),
    timeout: jest.fn(() => socket),
    emit: jest.fn()
  };
  return socket;
}

const state = (overrides = {}) => ({ lobby: 'table', players: ['Alice'], playerIds: ['alice-socket'], money: [250], bets: [], ...overrides });
const calls = (socket, event) => socket.emit.mock.calls.filter(([name]) => name === event);
const confirm = (socket, event, response = { ok: true }) => act(() => calls(socket, event).slice(-1)[0][2](null, response));

function submitJoin() {
  fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: 'Alice' } });
  fireEvent.change(screen.getByLabelText('Lobby Name'), { target: { value: 'table' } });
  fireEvent.change(screen.getByLabelText('Starting Money'), { target: { value: '250' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join' }));
}

function enter(socket, initial = state()) {
  submitJoin();
  confirm(socket, 'join_lobby', { ok: true, state: initial });
}

test('waits for the join acknowledgement and displays its initial roster and starting balance', () => {
  const socket = fakeSocket();
  render(<App socket={socket}/>);
  submitJoin();
  expect(screen.queryByText('Lobby Name: table')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Joining…' })).toBeDisabled();
  fireEvent.submit(screen.getByRole('button', { name: 'Joining…' }).closest('form'));
  expect(calls(socket, 'join_lobby')).toHaveLength(1);
  confirm(socket, 'join_lobby', { ok: true, state: state() });
  expect(screen.getByText('Your money: 250')).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: 'Alice' })).toBeInTheDocument();
});

test('leaving sends no client roster and waits for server confirmation', () => {
  const socket = fakeSocket();
  render(<App socket={socket}/>);
  enter(socket);
  fireEvent.click(screen.getByRole('button', { name: 'Leave Room' }));
  expect(calls(socket, 'leave_room')[0][1]).toEqual({});
  expect(screen.getByText('Lobby Name: table')).toBeInTheDocument();
  confirm(socket, 'leave_room');
  expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument();
});

test('repeated room visits and Strict Mode keep one listener and clean up only owned handlers', () => {
  const socket = fakeSocket();
  const external = jest.fn();
  socket.on('lobby_state', external);
  const view = render(<React.StrictMode><App socket={socket}/></React.StrictMode>);
  for (let visit = 0; visit < 3; visit += 1) {
    enter(socket);
    expect(socket.count('lobby_state')).toBe(2);
    expect(socket.count('disconnect')).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Leave Room' }));
    confirm(socket, 'leave_room');
  }
  view.unmount();
  expect(socket.count('lobby_state')).toBe(1);
  expect(socket.count('disconnect')).toBe(0);
});

test('disconnect clears the lobby; reconnect does not leave a phantom joined screen', () => {
  const socket = fakeSocket();
  render(<App socket={socket}/>);
  enter(socket);
  act(() => socket.disconnect());
  expect(screen.queryByText('Lobby Name: table')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Join' })).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Connection lost');
  act(() => socket.connect());
  expect(screen.getByRole('button', { name: 'Join' })).toBeEnabled();
  enter(socket);
  expect(screen.getByText('Lobby Name: table')).toBeInTheDocument();
});

test('an old join acknowledgement cannot reopen a lobby after disconnect', () => {
  const socket = fakeSocket();
  render(<App socket={socket}/>);
  submitJoin();
  act(() => socket.disconnect());
  confirm(socket, 'join_lobby', { ok: true, state: state() });
  expect(screen.queryByText('Lobby Name: table')).not.toBeInTheDocument();
});

test('join rejection and timeout stay on the form and allow another attempt', () => {
  const socket = fakeSocket();
  render(<App socket={socket}/>);
  submitJoin();
  confirm(socket, 'join_lobby', { ok: false, error: 'That name is already in this lobby.' });
  expect(screen.getByRole('alert')).toHaveTextContent('That name is already');
  submitJoin();
  act(() => calls(socket, 'join_lobby').slice(-1)[0][2](new Error('timeout')));
  expect(screen.getByRole('alert')).toHaveTextContent('Joining timed out');
  expect(calls(socket, 'leave_room')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Join' })).toBeEnabled();
});

test('room updates synchronize balances and bets, and stale updates from another room are ignored', () => {
  const socket = fakeSocket();
  render(<App socket={socket}/>);
  enter(socket);
  act(() => socket.receive('lobby_state', state({ lobby: 'other', money: [999] })));
  expect(screen.getByText('Your money: 250')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '10' }));
  expect(calls(socket, 'submit_bet')[0][1]).toEqual({ bet: 10 });
  expect(screen.getByText('Your money: 250')).toBeInTheDocument();
  act(() => socket.receive('lobby_state', state({ money: [240], bets: [{ playerId: socket.id, name: 'Alice', bet: 10, cumulative: 10 }] })));
  confirm(socket, 'submit_bet');
  expect(screen.getByText('Your money: 240')).toBeInTheDocument();
  expect(screen.getByText('Total Pot: 10')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Claim Dub' }));
  act(() => socket.receive('lobby_state', state()));
  confirm(socket, 'dub');
  expect(screen.getByText('Total Pot: 0')).toBeInTheDocument();
});

test('a delayed leave acknowledgement cannot close a newly joined lobby', () => {
  const socket = fakeSocket();
  render(<App socket={socket}/>);
  enter(socket);
  fireEvent.click(screen.getByRole('button', { name: 'Leave Room' }));
  act(() => { socket.disconnect(); socket.connect(); });
  enter(socket);
  confirm(socket, 'leave_room');
  expect(screen.getByText('Lobby Name: table')).toBeInTheDocument();
});

test('negative bets are rejected without emitting and a failed leave keeps the lobby visible', () => {
  const socket = fakeSocket();
  render(<App socket={socket}/>);
  enter(socket);
  fireEvent.change(screen.getByLabelText('Custom bet'), { target: { value: '-10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit Bet' }));
  expect(calls(socket, 'submit_bet')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Leave Room' }));
  act(() => calls(socket, 'leave_room')[0][2](new Error('timeout')));
  expect(screen.getByText('Lobby Name: table')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('did not confirm');
  expect(screen.getByRole('button', { name: 'Leave Room' })).toBeEnabled();
});
