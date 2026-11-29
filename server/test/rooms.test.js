const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test, beforeEach, afterEach } = require('node:test');
// Exercise the real client/server protocol using the client's declared dependency.
const { io: connect } = require('../../client/node_modules/socket.io-client');
const { createPokerServer } = require('../index');

let poker;
let url;
let clients;

beforeEach(async () => {
    poker = createPokerServer();
    clients = [];
    poker.server.listen(0, '127.0.0.1');
    await once(poker.server, 'listening');
    url = `http://127.0.0.1:${poker.server.address().port}`;
});

afterEach(async () => {
    const closed = Object.values(poker.io.engine.clients).map((connection) => once(connection, 'close'));
    clients.forEach((socket) => socket.disconnect());
    await Promise.all(closed);
    await new Promise((resolve) => poker.io.close(resolve));
});

async function client(transports = ['websocket']) {
    const socket = connect(url, { transports, reconnection: false, forceNew: true });
    clients.push(socket);
    await once(socket, 'connect');
    return socket;
}

function request(socket, event, data = {}) {
    return new Promise((resolve, reject) => {
        socket.timeout(2000).emit(event, data, (error, response) => error ? reject(error) : resolve(response));
    });
}

function stateWhen(socket, predicate) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off('lobby_state', handler);
            reject(new Error('Expected lobby state was not received'));
        }, 2000);
        function handler(state) {
            if (!predicate(state)) return;
            clearTimeout(timer);
            socket.off('lobby_state', handler);
            resolve(state);
        }
        socket.on('lobby_state', handler);
    });
}

const join = (socket, name, lobby = 'table', money = 100) => request(socket, 'join_lobby', { name, lobby, money });

test('join confirms the full roster and custom starting balances over WebSocket and polling', async () => {
    const alice = await client();
    const bob = await client(['polling']);
    const first = await join(alice, ' Alice ', ' table ', '250');
    assert.equal(first.ok, true);
    assert.deepEqual(first.state.players, ['Alice']);
    assert.deepEqual(first.state.money, [250]);
    const updated = stateWhen(alice, (state) => state.players.length === 2);
    const second = await join(bob, 'Bob');
    assert.deepEqual(second.state.players, ['Alice', 'Bob']);
    assert.deepEqual(second.state.playerIds, [alice.id, bob.id]);
    assert.deepEqual(await updated, second.state);
});

test('repeated joins are idempotent and preserve bets and balances', async () => {
    const alice = await client();
    await join(alice, 'Alice');
    await request(alice, 'submit_bet', { bet: 20 });
    const result = await join(alice, 'Alice', 'table', 999);
    assert.deepEqual(result.state.players, ['Alice']);
    assert.deepEqual(result.state.money, [80]);
    assert.equal(result.state.bets.length, 1);
});

test('leaving removes only that socket and unsubscribes it from future room traffic', async () => {
    const alice = await client();
    const bob = await client();
    const carol = await client();
    await join(alice, 'Alice');
    await join(bob, 'Bob');
    await join(carol, 'Carol', 'other');
    const remaining = stateWhen(alice, (state) => state.players.length === 1);
    assert.equal((await request(bob, 'leave_room', { lobby: 'other', players: [], money: [] })).ok, true);
    assert.deepEqual((await remaining).players, ['Alice']);
    assert.deepEqual(Array.from(poker.lobbies.get('other').members.keys()), [carol.id]);
    assert.equal(poker.io.sockets.sockets.get(bob.id).rooms.has('lobby:table'), false);
    const unexpected = [];
    bob.on('lobby_state', (state) => unexpected.push(state));
    await request(alice, 'submit_bet', { bet: 1 });
    await request(bob, 'leave_room');
    assert.deepEqual(unexpected, []);
    assert.equal((await request(bob, 'submit_bet', { bet: 1 })).ok, false);
    assert.equal((await request(bob, 'dub')).ok, false);
});

test('a middle player leaving keeps every remaining player paired with their balance', async () => {
    const sockets = await Promise.all([client(), client(), client()]);
    await join(sockets[0], 'Alice', 'table', 100);
    await join(sockets[1], 'Bob', 'table', 200);
    await join(sockets[2], 'Carol', 'table', 300);
    const updated = stateWhen(sockets[0], (state) => state.players.length === 2);
    await request(sockets[1], 'leave_room');
    const state = await updated;
    assert.deepEqual(state.players, ['Alice', 'Carol']);
    assert.deepEqual(state.money, [100, 300]);
});

test('switching rooms leaves the old room and cannot broadcast bets into another room', async () => {
    const alice = await client();
    const bob = await client();
    await join(alice, 'Alice');
    await join(bob, 'Bob');
    const updated = stateWhen(bob, (state) => state.players.length === 1);
    await join(alice, 'Alice', 'second');
    await updated;
    assert.equal(poker.io.sockets.sockets.get(alice.id).rooms.has('lobby:table'), false);
    await request(alice, 'submit_bet', { bet: 10, lobby: 'table', moneys: [0] });
    assert.equal(poker.lobbies.get('table').bets.length, 0);
    assert.equal(poker.lobbies.get('second').bets.length, 1);
});

test('transport loss removes ghost players; reconnecting requires a fresh join', async () => {
    const alice = await client();
    const bob = await client();
    await join(alice, 'Alice');
    await join(bob, 'Bob');
    const oldId = bob.id;
    const updated = stateWhen(alice, (state) => state.players.length === 1);
    const disconnected = once(bob, 'disconnect');
    bob.io.engine.close();
    await disconnected;
    assert.deepEqual((await updated).players, ['Alice']);
    const connected = once(bob, 'connect');
    bob.connect();
    await connected;
    assert.notEqual(bob.id, oldId);
    assert.equal((await request(bob, 'submit_bet', { bet: 1 })).ok, false);
    assert.deepEqual((await join(bob, 'Bob')).state.players, ['Alice', 'Bob']);
});

test('empty rooms are deleted on explicit leave and on disconnect', async () => {
    const alice = await client();
    await join(alice, 'Alice');
    await request(alice, 'leave_room');
    assert.equal(poker.lobbies.size, 0);
    await join(alice, 'Alice');
    const serverSocket = poker.io.sockets.sockets.get(alice.id);
    const disconnected = once(serverSocket, 'disconnect');
    alice.disconnect();
    await disconnected;
    assert.equal(poker.lobbies.size, 0);
});

test('duplicate names and invalid join payloads fail without disturbing an existing room', async () => {
    const alice = await client();
    const bob = await client();
    await join(alice, 'Alice');
    await join(bob, 'Bob', 'other');
    assert.equal((await join(bob, 'Alice')).ok, false);
    for (const data of [null, {}, { name: ' ', lobby: 'table', money: 100 }, { name: 'Bob', lobby: 'table', money: -1 }, { name: 'Bob', lobby: 'table', money: 1.5 }, { name: 'Bob', lobby: 'table', money: true }]) {
        assert.equal((await request(bob, 'join_lobby', data)).ok, false);
    }
    assert.equal(poker.lobbies.get('other').members.size, 1);
    assert.equal(poker.lobbies.get('table').members.size, 1);
});

test('new joiners receive the current balance and pot; claims synchronize all clients', async () => {
    const alice = await client();
    const bob = await client();
    await join(alice, 'Alice', 'table', 250);
    await request(alice, 'submit_bet', { bet: 20 });
    const joined = await join(bob, 'Bob');
    assert.deepEqual(joined.state.money, [230, 100]);
    assert.equal(joined.state.bets[0].bet, 20);
    await request(bob, 'submit_bet', { bet: 10 });
    const claimed = stateWhen(alice, (state) => state.bets.length === 0 && state.money[1] === 120);
    assert.equal((await request(bob, 'dub')).ok, true);
    assert.deepEqual((await claimed).money, [230, 120]);
    await request(alice, 'submit_bet', { bet: 1 });
    assert.equal((await join(alice, 'Alice')).state.bets[0].cumulative, 1);
});

test('simultaneous joins and bets do not overwrite another player balance', async () => {
    const alice = await client();
    const bob = await client();
    await Promise.all([join(alice, 'Alice'), join(bob, 'Bob')]);
    await Promise.all([request(alice, 'submit_bet', { bet: 20 }), request(bob, 'submit_bet', { bet: 30 })]);
    const state = (await join(alice, 'Alice')).state;
    assert.equal(state.players.length, 2);
    assert.equal(state.money[state.playerIds.indexOf(alice.id)], 80);
    assert.equal(state.money[state.playerIds.indexOf(bob.id)], 70);
    assert.equal(state.bets.reduce((sum, bet) => sum + bet.bet, 0), 50);
});

test('invalid bets cannot create money or change the room', async () => {
    const alice = await client();
    await join(alice, 'Alice');
    for (const bet of [-1, 0, 1.5, 101, null, '10', Number.MAX_SAFE_INTEGER + 1]) {
        assert.equal((await request(alice, 'submit_bet', { bet })).ok, false);
    }
    assert.deepEqual((await join(alice, 'Alice')).state.money, [100]);
    assert.equal(poker.lobbies.get('table').bets.length, 0);
});

test('room names such as __proto__ are ordinary lobby names', async () => {
    const alice = await client();
    assert.equal((await join(alice, 'Alice', '__proto__')).ok, true);
    assert.equal((await request(alice, 'leave_room')).ok, true);
    assert.equal(poker.lobbies.size, 0);
});
