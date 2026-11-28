import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

const rooms = new Map();

function getRoomsArray() {
  return Array.from(rooms.values());
}

io.on('connection', (socket) => {
  socket.emit('rooms-update', getRoomsArray());

  socket.on('create-room', ({ id, topic, language, level, maxUsers, username, avatar }) => {
    const roomId = id || Date.now().toString();
    const room = {
      id: roomId,
      topic: topic || `${language} Lounge`,
      language: language || 'English',
      level: level || 'Any Level',
      maxUsers: Number(maxUsers) || 6,
      isLocked: false,
      users: [
        {
          id: socket.id,
          name: username || 'Guest',
          avatar: avatar || '',
          isHost: true,
          isSpeaking: false,
          isMuted: false,
        },
      ],
    };

    rooms.set(roomId, room);
    socket.join(roomId);

    socket.emit('room-joined', room);
    io.emit('rooms-update', getRoomsArray());
  });

  socket.on('join-room', ({ roomId, username, avatar }) => {
    const room = rooms.get(roomId);
    if (!room) {
      socket.emit('room-error', 'Room no longer exists.');
      return;
    }
    if (room.isLocked) {
      socket.emit('room-error', 'This room is locked by the host.');
      return;
    }
    if (room.users.length >= room.maxUsers) {
      socket.emit('room-error', 'This room is full.');
      return;
    }

    const alreadyIn = room.users.some((u) => u.id === socket.id);
    if (!alreadyIn) {
      room.users.push({
        id: socket.id,
        name: username || 'Guest',
        avatar: avatar || '',
        isHost: room.users.length === 0,
        isSpeaking: false,
        isMuted: false,
      });
    }

    socket.join(roomId);
    socket.emit('room-joined', room);
    io.to(roomId).emit('room-updated', room);
    socket.to(roomId).emit('user-joined', { peerId: socket.id, username });
    io.emit('rooms-update', getRoomsArray());
  });

  socket.on('webrtc-offer', ({ targetId, offer }) => {
    io.to(targetId).emit('webrtc-offer', { senderId: socket.id, offer });
  });

  socket.on('webrtc-answer', ({ targetId, answer }) => {
    io.to(targetId).emit('webrtc-answer', { senderId: socket.id, answer });
  });

  socket.on('ice-candidate', ({ targetId, candidate }) => {
    io.to(targetId).emit('ice-candidate', { senderId: socket.id, candidate });
  });

  socket.on('toggle-mute', ({ roomId, isMuted }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const user = room.users.find((u) => u.id === socket.id);
    if (user) {
      user.isMuted = isMuted;
      if (isMuted) user.isSpeaking = false;
      io.to(roomId).emit('room-updated', room);
    }
  });

  socket.on('speaking-state', ({ roomId, isSpeaking }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const user = room.users.find((u) => u.id === socket.id);
    if (user && user.isSpeaking !== isSpeaking) {
      user.isSpeaking = isSpeaking;
      io.to(roomId).emit('room-updated', room);
    }
  });

  socket.on('toggle-lock', (roomId) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const requester = room.users.find((u) => u.id === socket.id);
    if (!requester?.isHost) return;
    room.isLocked = !room.isLocked;
    io.to(roomId).emit('room-updated', room);
    io.emit('rooms-update', getRoomsArray());
  });

  socket.on('kick-user', ({ roomId, targetId }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const requester = room.users.find((u) => u.id === socket.id);
    if (!requester?.isHost) return;

    room.users = room.users.filter((u) => u.id !== targetId);
    io.to(targetId).emit('kicked');
    io.to(roomId).emit('user-left', { peerId: targetId });
    io.to(roomId).emit('room-updated', room);
    io.emit('rooms-update', getRoomsArray());
  });

  socket.on('chat-message', ({ roomId, sender, text }) => {
    io.to(roomId).emit('chat-message', { sender, text });
  });

  const handleLeave = (roomId) => {
    const room = rooms.get(roomId);
    if (!room) return;

    const before = room.users.length;
    room.users = room.users.filter((u) => u.id !== socket.id);
    socket.leave(roomId);

    if (room.users.length !== before) {
      socket.to(roomId).emit('user-left', { peerId: socket.id });
      if (room.users.length === 0) {
        rooms.delete(roomId);
      } else {
        if (!room.users.some((u) => u.isHost)) {
          room.users[0].isHost = true;
        }
        io.to(roomId).emit('room-updated', room);
      }
      io.emit('rooms-update', getRoomsArray());
    }
  };

  socket.on('leave-room', (roomId) => handleLeave(roomId));

  socket.on('disconnect', () => {
    for (const roomId of rooms.keys()) {
      handleLeave(roomId);
    }
  });

  socket.on('request-reconnect', ({ targetId }) => {
  if (targetId) {
    io.to(targetId).emit('peer-reconnect', { fromId: socket.id });
  }
  });

});

const distPath = path.join(__dirname, 'chitchat-client', 'dist');
app.use(express.static(distPath));
app.get('/{*splat}', (_req, res) => {
  res.sendFile(path.join(distPath, 'index.html'));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`ChatABit server running on http://localhost:${PORT}`);
});



