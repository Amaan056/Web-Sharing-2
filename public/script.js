/* ================= ELEMENTS ================= */
const connectButton = document.getElementById('connect-button');
const disconnectButton = document.getElementById('disconnect-button');
const sendFileButton = document.getElementById('send-file-button');
const sendMessageButton = document.getElementById('send-message-button');

const connectionStatus = document.getElementById('connection-status');
const fileInput = document.getElementById('file-input');
const messageInput = document.getElementById('message-input');

const receivedFilesList = document.getElementById('received-files-list');
const receivedMessagesList = document.getElementById('received-messages-list');

/* ================= STATE ================= */
const peers = {}; // peerId -> { pc, dc }
let socket;
let myId;

let selectedFile = null;

// receiving state
let incomingFiles = {}; // peerId -> { buffers, name, size, received }

const CHUNK_SIZE = 16 * 1024;

const config = {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};

/* ================= UI ================= */
function updateStatus(text, connected = false) {
    connectionStatus.textContent = text;
    connectionStatus.className = `status ${connected ? 'connected' : 'disconnected'}`;
    sendFileButton.disabled = !connected;
    sendMessageButton.disabled = !connected;
    disconnectButton.disabled = !connected;
}

/* ================= SIGNALING ================= */
function initSocket() {
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocket(`${protocol}://${location.host}`);

    socket.onmessage = async e => {
        const data = JSON.parse(e.data);

        if (data.type === 'init') {
            myId = data.id;
            updateStatus('Waiting for peers...');
        }

        if (data.type === 'peer-joined' && !peers[data.id]) {
            createPeer(data.id, true);
        }

        if (data.type === 'offer') await handleOffer(data);
        if (data.type === 'answer') await peers[data.from].pc.setRemoteDescription(data.answer);
        if (data.type === 'candidate') await peers[data.from].pc.addIceCandidate(data.candidate);
    };
}

/* ================= PEER HANDLING ================= */
function createPeer(peerId, isInitiator) {
    if (peers[peerId]) return;

    const pc = new RTCPeerConnection(config);
    peers[peerId] = { pc, dc: null };

    pc.onicecandidate = e => {
        if (e.candidate) {
            socket.send(JSON.stringify({
                type: 'candidate',
                to: peerId,
                from: myId,
                candidate: e.candidate
            }));
        }
    };

    pc.ondatachannel = e => {
        peers[peerId].dc = e.channel;
        setupDC(peerId);
    };

    if (isInitiator) {
        const dc = pc.createDataChannel('data');
        peers[peerId].dc = dc;
        setupDC(peerId);

        pc.createOffer().then(offer => {
            pc.setLocalDescription(offer);
            socket.send(JSON.stringify({
                type: 'offer',
                to: peerId,
                from: myId,
                offer
            }));
        });
    }
}

async function handleOffer(data) {
    createPeer(data.from, false);
    const pc = peers[data.from].pc;

    await pc.setRemoteDescription(data.offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    socket.send(JSON.stringify({
        type: 'answer',
        to: data.from,
        from: myId,
        answer
    }));
}

/* ================= DATA CHANNEL ================= */
function setupDC(peerId) {
    const dc = peers[peerId].dc;

    dc.onopen = () => updateStatus('Connected', true);

    dc.onmessage = e => {
        if (typeof e.data === 'string') {
            const msg = JSON.parse(e.data);

            if (msg.type === 'file-start') {
                incomingFiles[peerId] = {
                    name: msg.name,
                    size: msg.size,
                    buffers: [],
                    received: 0
                };
            }

            else if (msg.type === 'file-end') {
                const file = incomingFiles[peerId];
                const blob = new Blob(file.buffers);
                const url = URL.createObjectURL(blob);

                const li = document.createElement('li');
                const a = document.createElement('a');
                a.href = url;
                a.download = file.name;
                a.textContent = file.name;
                li.appendChild(a);
                receivedFilesList.appendChild(li);

                delete incomingFiles[peerId];
            }

            else if (msg.type === 'text') {
                const li = document.createElement('li');
                li.textContent = `Peer: ${msg.text}`;
                receivedMessagesList.appendChild(li);
            }
        } else {
            const file = incomingFiles[peerId];
            file.buffers.push(e.data);
            file.received += e.data.byteLength;
        }
    };
}

/* ================= CONNECT ================= */
connectButton.onclick = () => {
    connectButton.disabled = true;
    updateStatus('Connecting...');
    initSocket();
};

/* ================= DISCONNECT ================= */
disconnectButton.onclick = () => {
    Object.values(peers).forEach(p => p.pc.close());
    socket.close();
    for (const id in peers) delete peers[id];
    updateStatus('Disconnected');
    connectButton.disabled = false;
};

/* ================= FILE ================= */
fileInput.onchange = () => {
    selectedFile = fileInput.files[0];
    if (!selectedFile) return;

    // Show on sender side
    const li = document.createElement('li');
    li.textContent = `📁 ${selectedFile.name}`;
    receivedFilesList.appendChild(li);
};

sendFileButton.onclick = async () => {
    if (!selectedFile) return;

    for (const peer of Object.values(peers)) {
        const dc = peer.dc;

        dc.send(JSON.stringify({
            type: 'file-start',
            name: selectedFile.name,
            size: selectedFile.size
        }));

        let offset = 0;
        while (offset < selectedFile.size) {
            const slice = selectedFile.slice(offset, offset + CHUNK_SIZE);
            const buffer = await slice.arrayBuffer();
            dc.send(buffer);
            offset += buffer.byteLength;
        }

        dc.send(JSON.stringify({ type: 'file-end' }));
    }

    selectedFile = null;
    fileInput.value = '';
};

/* ================= MESSAGE ================= */
sendMessageButton.onclick = () => {
    const msg = messageInput.value.trim();
    if (!msg) return;

    for (const peer of Object.values(peers)) {
        peer.dc?.send(JSON.stringify({ type: 'text', text: msg }));
    }

    const li = document.createElement('li');
    li.textContent = `You: ${msg}`;
    receivedMessagesList.appendChild(li);
    messageInput.value = '';
};

/* ================= INIT ================= */
updateStatus('Disconnected');
