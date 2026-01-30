const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http);
const mongoose = require('mongoose');

// --- DATABASE CONFIGURATION ---
// Use process.env for production, fallback to local for development
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/voxo_db';

mongoose.connect(MONGODB_URI)
    .then(() => console.log('Voxo connected to MongoDB successfully'))
    .catch(err => console.error('MongoDB connection error:', err));

const messageSchema = new mongoose.Schema({
    channel: String,
    user: String,
    text: String,
    timestamp: { type: Date, default: Date.now }
});
const Message = mongoose.model('Message', messageSchema);

// --- STORES ---
const voiceRooms = {}; 
const users = {};      

function updateVoiceSidebar(roomID) {
    const members = (voiceRooms[roomID] || []).map(id => users[id] || "Guest");
    io.emit('update-voice-ui', {
        roomID: roomID,
        users: members
    });
}

app.use(express.static('public'));

io.on('connection', (socket) => {
    
    // --- LOGIN ---
    socket.on('login', async (username) => {
        users[socket.id] = username;
        socket.emit('login-success', username);
        io.emit('update-user-list', Object.values(users));

        const history = await Message.find({ channel: 'general' }).sort({ timestamp: 1 }).limit(50);
        socket.emit('load-history', history);
    });

    // --- TEXT CHAT ---
    socket.on('voxo-message', async (data) => {
        const username = users[socket.id] || "Guest";
        const newMessage = new Message({ channel: data.channel, user: username, text: data.text });
        await newMessage.save();
        io.to(data.channel).emit('new-message', { ...data, user: username });
    });

    // --- MULTI-USER VOICE/VIDEO SIGNALING ---
    socket.on('join-voice', (roomID) => {
        if (!voiceRooms[roomID]) voiceRooms[roomID] = [];
        if (!voiceRooms[roomID].includes(socket.id)) {
            voiceRooms[roomID].push(socket.id);
        }

        const otherUsers = voiceRooms[roomID].filter(id => id !== socket.id);
        socket.emit('all-users-in-room', otherUsers);
        updateVoiceSidebar(roomID);
    });

    // WebRTC Signaling Mesh
    socket.on('sending-signal', payload => {
        io.to(payload.userToSignal).emit('user-joined', {
            signal: payload.signal,
            callerID: payload.callerID
        });
    });

    socket.on('returning-signal', payload => {
        io.to(payload.callerID).emit('receiving-returned-signal', {
            signal: payload.signal,
            id: socket.id
        });
    });

    // --- DISCONNECT ---
    socket.on('disconnect', () => {
        io.emit('user-left-voice', socket.id);
        
        for (const roomID in voiceRooms) {
            if (voiceRooms[roomID].includes(socket.id)) {
                voiceRooms[roomID] = voiceRooms[roomID].filter(id => id !== socket.id);
                updateVoiceSidebar(roomID);
            }
        }
        
        delete users[socket.id];
        io.emit('update-user-list', Object.values(users));
    });
});

// Use the port provided by the host (process.env.PORT) or 3000 locally
const PORT = process.env.PORT || 3000;
http.listen(PORT, () => {
    console.log(`Voxo Pro Live on port ${PORT}`);
});