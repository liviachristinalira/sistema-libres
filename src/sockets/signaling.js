const waitingQueue = [];

function removeFromQueue(socketId) {
  const index = waitingQueue.findIndex((s) => s.id === socketId);
  if (index !== -1) waitingQueue.splice(index, 1);
}

function registerSignaling(io) {
  io.on("connection", (socket) => {
    console.log("Usuário conectado:", socket.id);

    function leaveRoom() {
      removeFromQueue(socket.id);
      if (!socket.roomId) return;

      const partner = io.sockets.sockets.get(socket.partnerId);
      if (partner) {
        partner.emit("partner-left");
        partner.leave(socket.roomId);
        partner.roomId = null;
        partner.partnerId = null;
      }

      socket.leave(socket.roomId);
      socket.roomId = null;
      socket.partnerId = null;
    }

    socket.on("join-queue", () => {
      if (socket.roomId) return; // já está em uma chamada
      removeFromQueue(socket.id); // evita entrar na fila duas vezes

      const partner = waitingQueue.shift();

      if (!partner) {
        waitingQueue.push(socket);
        socket.emit("waiting");
        return;
      }

      const roomId = `room-${partner.id}-${socket.id}`;
      partner.join(roomId);
      socket.join(roomId);
      partner.roomId = roomId;
      socket.roomId = roomId;
      partner.partnerId = socket.id;
      socket.partnerId = partner.id;

      console.log("Pareados:", partner.id, "<->", socket.id);

      // Quem estava esperando inicia a chamada (cria a oferta)
      partner.emit("matched", { roomId, initiator: true });
      socket.emit("matched", { roomId, initiator: false });
    });

    // A sinalização agora só chega ao parceiro da sala
    socket.on("offer", (offer) => {
      if (socket.roomId) socket.to(socket.roomId).emit("offer", offer);
    });
    socket.on("answer", (answer) => {
      if (socket.roomId) socket.to(socket.roomId).emit("answer", answer);
    });
    socket.on("ice-candidate", (candidate) => {
      if (socket.roomId)
        socket.to(socket.roomId).emit("ice-candidate", candidate);
    });

    socket.on("leave", leaveRoom);

    socket.on("disconnect", () => {
      console.log("Usuário desconectado:", socket.id);
      leaveRoom();
    });
  });
}

module.exports = registerSignaling;
