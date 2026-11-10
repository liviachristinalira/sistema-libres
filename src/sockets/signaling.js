const { auth } = require("../config/firebase");
const pool = require("../config/db");

const WAIT_TIMEOUT_MS = 30000; // tempo de espera antes de avisar "ninguém encontrado"
const ROLES = ["professor", "aluno"];
const PROFILES = ["ouvinte", "surdo"];

const waitingQueue = []; // itens: { socket, me, want, timer }

function removeFromQueue(socketId) {
  const index = waitingQueue.findIndex((e) => e.socket.id === socketId);
  if (index !== -1) {
    clearTimeout(waitingQueue[index].timer);
    waitingQueue.splice(index, 1);
  }
}

function isValid(value, allowed, allowAny = false) {
  return allowed.includes(value) || (allowAny && value === "qualquer");
}

// "want" combina com "me"?
function matches(want, me) {
  return (
    (want.role === "qualquer" || want.role === me.role) &&
    (want.profile === "qualquer" || want.profile === me.profile)
  );
}

// Pessoas diferentes, e os dois combinam com o que o outro procura
function areCompatible(a, b) {
  return (
    a.socket.user.id !== b.socket.user.id &&
    matches(a.want, b.me) &&
    matches(b.want, a.me)
  );
}

// Dados do parceiro que podem ser mostrados na chamada (nunca o e-mail)
function publicInfo(user) {
  return {
    nome: user.nome || "Usuário",
    role: user.role,
    profile: user.profile,
  };
}

function registerSignaling(io) {
  // Só entra quem apresentar um token válido do Firebase e já estiver cadastrado
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      if (!token) return next(new Error("Token ausente"));

      const decoded = await auth.verifyIdToken(token);
      const result = await pool.query(
        "SELECT * FROM users WHERE firebase_uid = $1",
        [decoded.uid],
      );
      if (result.rows.length === 0)
        return next(new Error("Usuário não cadastrado"));

      socket.user = result.rows[0];
      next();
    } catch (err) {
      console.error("Falha na autenticação do socket:", err.message);
      next(new Error("Token inválido"));
    }
  });

  io.on("connection", (socket) => {
    console.log("Usuário conectado:", socket.user.email, socket.id);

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

    socket.on("join-queue", (payload) => {
      if (socket.roomId) return; // já está em uma chamada

      // "Eu sou" vem do cadastro, não da página
      const { role, profile } = socket.user;
      if (!role || !profile) {
        socket.emit("profile-incomplete");
        return;
      }
      const me = { role, profile };

      // Só o "procuro" vem da página
      const want = (payload && payload.want) || {};
      if (
        !isValid(want.role, ROLES, true) ||
        !isValid(want.profile, PROFILES, true)
      ) {
        socket.emit("invalid-filters");
        return;
      }

      removeFromQueue(socket.id); // evita entrar na fila duas vezes
      const entry = { socket, me, want };

      const index = waitingQueue.findIndex((e) => areCompatible(entry, e));

      // Ninguém compatível agora: espera, e avisa se passar do tempo
      if (index === -1) {
        entry.timer = setTimeout(() => {
          removeFromQueue(socket.id);
          socket.emit("no-match");
        }, WAIT_TIMEOUT_MS);
        waitingQueue.push(entry);
        socket.emit("waiting");
        return;
      }

      // Achou alguém compatível
      const [partnerEntry] = waitingQueue.splice(index, 1);
      clearTimeout(partnerEntry.timer);
      const partner = partnerEntry.socket;

      const roomId = `room-${partner.id}-${socket.id}`;
      partner.join(roomId);
      socket.join(roomId);
      partner.roomId = roomId;
      socket.roomId = roomId;
      partner.partnerId = socket.id;
      socket.partnerId = partner.id;

      console.log("Pareados:", partner.user.email, "<->", socket.user.email);

      // Quem estava esperando inicia a chamada (cria a oferta)
      partner.emit("matched", {
        roomId,
        initiator: true,
        partner: publicInfo(socket.user),
      });
      socket.emit("matched", {
        roomId,
        initiator: false,
        partner: publicInfo(partner.user),
      });
    });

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
      console.log("Usuário desconectado:", socket.user.email, socket.id);
      leaveRoom();
    });
  });
}

module.exports = registerSignaling;
