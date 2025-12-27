const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 8080;

app.use(express.static(path.join(__dirname, 'public')));

let clients = new Map(); // id -> ws

function generateId() {
    return Math.random().toString(36).substr(2, 9);
}

wss.on('connection', ws => {
    const id = generateId();
    ws.id = id;
    clients.set(id, ws);

    // Send ID to client
    ws.send(JSON.stringify({ type: 'init', id }));

    // Notify others
    broadcast({
        type: 'peer-joined',
        id
    }, id);

    ws.on('message', msg => {
        const data = JSON.parse(msg.toString());

        if (data.to && clients.has(data.to)) {
            clients.get(data.to).send(JSON.stringify(data));
        }
    });

    ws.on('close', () => {
        clients.delete(id);
        broadcast({ type: 'peer-left', id });
    });
});

function broadcast(message, exceptId = null) {
    for (const [id, client] of clients) {
        if (id !== exceptId && client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify(message));
        }
    }
}

server.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
