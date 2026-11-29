# Poker Pal

Join an online lobby and track the poker game you are playing with your friends! Who still uses real chips in the 21st century? Supports various betting options including All In and Call. 

Built with React.js and Socket.io. 


## Features

* Custom lobby creation
* Lobby joining with custom starting amounts
* Custom poker betting options
* Easy access buttons for common bets
* In-round bet tracking logs


## Launching the Application

From your command line:
```bash
# Clone this repository
$ git clone https://github.com/ewang119/Poker-Pal

# Go into the client repository
$ cd Poker-Pal/client

# Install dependencies
$ npm ci

# Run the app
$ npm start
```

Open another terminal window and navigate into the Poker-Pal repository

```bash
# Go into the server repository
$ cd server

# Install dependencies
$ npm ci

# Run the app
$ npm start
```

Use `npm run dev` in `server` for automatic restarts while developing.

## Room behavior

Joining waits for server confirmation and loads the current players, balances,
and round's bets. Each connection belongs to one lobby; repeated join requests
do not add duplicate players. Display names must be unique within a lobby.

Leaving, closing a tab, refreshing, or losing the connection removes that player
when the server detects the disconnect. The other players and their balances
stay paired correctly. A disconnected client returns to the join form and must
join again with a starting balance after reconnecting. It does not automatically
restore a previous seat or balance. Existing bets remain in the pot while anyone
is still in the lobby. Empty lobbies are deleted. All state is in memory and is
cleared when the server restarts.

The server owns membership, balances, and bets. Clients receive a `lobby_state`
snapshot after each change. Deploy the updated client and server together.

By default the client connects to the browser's hostname on port 3001. Set
`REACT_APP_SERVER_URL` in the client's environment for a different server URL
(before starting or building the client). The server accepts `PORT` and
`CLIENT_ORIGIN`, defaulting to `3001` and `http://localhost:3000`.

## Tests

Install both client and server dependencies first. From the repository root:

```bash
npm test --prefix server
CI=true npm test --prefix client -- --watchAll=false --runInBand
npm run build --prefix client
```

The server tests use Node's built-in test runner and real Socket.IO clients over
WebSocket and HTTP polling. The client tests cover confirmed joins and leaves,
disconnects, delayed acknowledgements, and listener cleanup in React Strict Mode.


## Sample Lobby Room
![alt text](https://github.com/ewang119/Poker-Pal/blob/master/wager.png?raw=true)

