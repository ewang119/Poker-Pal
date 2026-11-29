const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");

function createPokerServer({ origin = process.env.CLIENT_ORIGIN || "http://localhost:3000" } = {}) {
    const app = express();
    app.use(cors({ origin }));
    const server = http.createServer(app);
    const io = new Server(server, { cors: { origin, methods: ["GET", "POST"] } });
    const lobbies = new Map();
    const roomName = (lobby) => `lobby:${lobby}`;

    const snapshot = (lobby) => {
        const room = lobbies.get(lobby);
        const members = Array.from(room.members.values());
        return {
            lobby,
            playerIds: Array.from(room.members.keys()),
            players: members.map((member) => member.name),
            money: members.map((member) => member.money),
            bets: room.bets
        };
    };

    const broadcast = (lobby) => io.to(roomName(lobby)).emit("lobby_state", snapshot(lobby));
    const respond = (ack, response) => {
        if (typeof ack === "function") ack(response);
    };

    function leaveLobby(socket) {
        const lobby = socket.data.lobby;
        delete socket.data.lobby;
        if (!lobby) return;

        socket.leave(roomName(lobby));
        const room = lobbies.get(lobby);
        if (!room) return;
        room.members.delete(socket.id);
        if (room.members.size === 0) lobbies.delete(lobby);
        else broadcast(lobby);
    }

    io.on("connection", (socket) => {
        socket.on("join_lobby", (data, ack) => {
            const name = typeof data?.name === "string" ? data.name.trim() : "";
            const lobby = typeof data?.lobby === "string" ? data.lobby.trim() : "";
            const money = ["number", "string"].includes(typeof data?.money) ? Number(data.money) : NaN;
            if (!name || !lobby || name.length > 80 || lobby.length > 80 || !Number.isSafeInteger(money) || money <= 0) {
                return respond(ack, { ok: false, error: "Enter a name, lobby, and positive whole starting amount." });
            }

            // Retries must not add another player or reset their balance.
            if (socket.data.lobby === lobby) {
                return respond(ack, { ok: true, state: snapshot(lobby) });
            }
            const destination = lobbies.get(lobby);
            if (destination && Array.from(destination.members.values()).some((member) => member.name === name)) {
                return respond(ack, { ok: false, error: "That name is already in this lobby. Choose another name." });
            }

            // A socket belongs to one poker lobby at a time.
            leaveLobby(socket);
            if (!lobbies.has(lobby)) lobbies.set(lobby, { members: new Map(), bets: [] });
            lobbies.get(lobby).members.set(socket.id, { name, money, cumulative: 0 });
            socket.data.lobby = lobby;
            socket.join(roomName(lobby));
            respond(ack, { ok: true, state: snapshot(lobby) });
            broadcast(lobby);
        });

        socket.on("leave_room", (_data, ack) => {
            // Identify the leaving player from the connection, never a client-supplied roster.
            leaveLobby(socket);
            respond(ack, { ok: true });
        });

        socket.on("submit_bet", (data, ack) => {
            const lobby = socket.data.lobby;
            const room = lobbies.get(lobby);
            const member = room?.members.get(socket.id);
            const bet = typeof data?.bet === "number" ? data.bet : NaN;
            if (!member) return respond(ack, { ok: false, error: "Join a lobby before betting." });
            const pot = room.bets.reduce((total, entry) => total + entry.bet, 0);
            if (!Number.isSafeInteger(bet) || bet <= 0 || bet > member.money || !Number.isSafeInteger(pot + bet)) {
                return respond(ack, { ok: false, error: "Enter a positive whole bet within your balance." });
            }
            member.money -= bet;
            member.cumulative += bet;
            room.bets.push({ playerId: socket.id, name: member.name, bet, cumulative: member.cumulative });
            broadcast(lobby);
            respond(ack, { ok: true });
        });

        socket.on("dub", (_data, ack) => {
            const lobby = socket.data.lobby;
            const room = lobbies.get(lobby);
            const member = room?.members.get(socket.id);
            if (!member) return respond(ack, { ok: false, error: "Join a lobby before claiming the pot." });
            const pot = room.bets.reduce((total, bet) => total + bet.bet, 0);
            if (!Number.isSafeInteger(member.money + pot)) {
                return respond(ack, { ok: false, error: "The resulting balance is too large." });
            }
            member.money += pot;
            room.bets = [];
            room.members.forEach((player) => { player.cumulative = 0; });
            broadcast(lobby);
            respond(ack, { ok: true });
        });

        socket.on("disconnecting", () => leaveLobby(socket));
    });

    return { server, io, lobbies };
}

if (require.main === module) {
    const { server } = createPokerServer();
    server.listen(process.env.PORT || 3001, () => console.log("SERVER RUNNING"));
}

module.exports = { createPokerServer };
