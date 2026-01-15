import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { createServer } from 'http';
import { SERVER_HOST, SERVER_PORT } from './config.js';
import { ShipRoom } from './rooms/ShipRoom.js';

const httpServer = createServer();

const gameServer = new Server({
  transport: new WebSocketTransport({
    server: httpServer,
  }),
});

// Register the ShipRoom
gameServer.define('ship', ShipRoom);

httpServer.listen(SERVER_PORT, SERVER_HOST, () => {
  console.log(`🏴‍☠️ Colyseus server listening on http://${SERVER_HOST}:${SERVER_PORT}`);
});
