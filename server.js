const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Отдаём статику и index.html прямо из корня репозитория
app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

const rooms = {};

function getRoomState(roomId) {
  if (!rooms[roomId]) {
    rooms[roomId] = {
      videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
      isPlaying: false,
      currentTime: 0,
      updatedAt: Date.now(),
      users: {}
    };
  }
  const room = rooms[roomId];
  let actualTime = room.currentTime;
  if (room.isPlaying) {
    actualTime += (Date.now() - room.updatedAt) / 1000;
  }
  return {
    videoUrl: room.videoUrl,
    isPlaying: room.isPlaying,
    currentTime: actualTime
  };
}

io.on('connection', (socket) => {
  let currentRoom = null;

  socket.on('join-room', ({ roomId, user }) => {
    if (!roomId) return;
    const cleanRoom = String(roomId).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!cleanRoom) return;

    if (currentRoom && currentRoom !== cleanRoom) {
      socket.leave(currentRoom);
    }
    currentRoom = cleanRoom;
    socket.join(currentRoom);

    const state = getRoomState(currentRoom);
    const userName = user?.first_name || `Зритель #${socket.id.slice(0, 4)}`;

    rooms[currentRoom].users[socket.id] = {
      id: socket.id,
      name: userName,
      photo: user?.photo_url || null
    };

    socket.emit('room-state', state);

    io.to(currentRoom).emit('users-update', Object.values(rooms[currentRoom].users));
    io.to(currentRoom).emit('chat-message', {
      system: true,
      text: `${userName} присоединился к просмотру`
    });
  });

  socket.on('change-video', ({ roomId, videoUrl }) => {
    if (!roomId || !rooms[roomId] || !videoUrl) return;
    const room = rooms[roomId];
    const cleanUrl = String(videoUrl).trim();
    if (!cleanUrl) return;

    room.videoUrl = cleanUrl;
    room.currentTime = 0;
    room.isPlaying = false;
    room.updatedAt = Date.now();

    io.to(roomId).emit('video-changed', {
      videoUrl: room.videoUrl,
      currentTime: 0,
      isPlaying: false
    });
  });

  socket.on('player-action', ({ roomId, action, currentTime }) => {
    if (!roomId || !rooms[roomId]) return;
    const room = rooms[roomId];

    if (typeof currentTime === 'number' && !Number.isNaN(currentTime) && currentTime >= 0) {
      room.currentTime = currentTime;
    }
    room.updatedAt = Date.now();

    if (action === 'play') room.isPlaying = true;
    if (action === 'pause') room.isPlaying = false;

    socket.to(roomId).emit('sync-player', {
      action,
      currentTime: room.currentTime
    });
  });

  socket.on('time-heartbeat', ({ roomId, currentTime, isPlaying }) => {
    if (!roomId || !rooms[roomId]) return;
    const room = rooms[roomId];
    if (room.isPlaying && isPlaying && typeof currentTime === 'number' && !Number.isNaN(currentTime)) {
      room.currentTime = currentTime;
      room.updatedAt = Date.now();
    }
  });

  socket.on('chat-message', ({ roomId, text, user }) => {
    if (!roomId || !text || !String(text).trim()) return;
    io.to(roomId).emit('chat-message', {
      system: false,
      senderId: socket.id,
      senderName: user?.first_name || 'Зритель',
      text: String(text).trim().slice(0, 500),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    });
  });

  socket.on('disconnect', () => {
    if (currentRoom && rooms[currentRoom]) {
      const leavingUser = rooms[currentRoom].users[socket.id];
      delete rooms[currentRoom].users[socket.id];

      io.to(currentRoom).emit('users-update', Object.values(rooms[currentRoom].users));
      if (leavingUser) {
        io.to(currentRoom).emit('chat-message', {
          system: true,
          text: `${leavingUser.name} вышел из комнаты`
        });
      }

      if (Object.keys(rooms[currentRoom].users).length === 0) {
        delete rooms[currentRoom];
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
