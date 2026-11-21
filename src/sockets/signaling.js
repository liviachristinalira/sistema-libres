const { auth } = require("../config/firebase");
const pool = require("../config/db");

const WAIT_TIMEOUT_MS = 30000; // tempo de espera antes de avisar "ninguém encontrado"
const ROLES = ["professor", "aluno"];
const PROFILES = ["ouvinte", "surdo"];

// Regras de denúncia e moderação
const REPORT_REASONS = [
  "assedio",
  "conteudo_improprio",
  "nudez",
  "discurso_odio",
  "outro",
];
const REPORTS_TO_BLOCK = 3; // mínimo: denúncias de pessoas diferentes para bloquear
const REPORT_WINDOW_DAYS = 7; // janela de contagem das denúncias
const BLOCK_DAYS = 7; // duração de cada bloqueio
const MAX_BLOCKS = 3; // acima disso (4º bloqueio), a conta vai para análise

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

    socket.on("join-queue", async (payload) => {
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

      // Contas banidas, em análise ou bloqueadas não entram na fila
      try {
        const result = await pool.query(
          `SELECT account_status, blocked_until, blocked_until > NOW() AS blocked
           FROM users WHERE id = $1`,
          [socket.user.id],
        );
        const row = result.rows[0];
        if (row) {
          if (row.account_status === "banned") {
            socket.emit("banned");
            return;
          }
          if (row.account_status === "under_review") {
            socket.emit("under-review");
            return;
          }
          if (row.blocked) {
            socket.emit("blocked", { until: row.blocked_until });
            return;
          }
        }
      } catch (err) {
        console.error("Erro ao verificar situação da conta:", err.message);
        socket.emit("server-error");
        return;
      }

      if (socket.roomId) return; // pareou enquanto verificava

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

    // Denúncia: sempre contra o parceiro atual da chamada (definido pelo servidor)
    socket.on("report", async (payload) => {
      const { reason, details } = payload || {};

      if (!socket.partnerId) {
        socket.emit("report-error", "Você não está em uma chamada.");
        return;
      }
      if (!REPORT_REASONS.includes(reason)) {
        socket.emit("report-error", "Escolha um motivo válido.");
        return;
      }
      const partner = io.sockets.sockets.get(socket.partnerId);
      if (!partner || !partner.user) {
        socket.emit("report-error", "O outro usuário já saiu da chamada.");
        return;
      }

      const reportedId = partner.user.id;
      const cleanDetails =
        typeof details === "string" ? details.trim().slice(0, 500) : "";

      try {
        await pool.query(
          `INSERT INTO reports (reporter_id, reported_id, reason, details)
           VALUES ($1, $2, $3, $4)`,
          [socket.user.id, reportedId, reason, cleanDetails || null],
        );

        // Conta pessoas diferentes que denunciaram dentro da janela
        const count = await pool.query(
          `SELECT COUNT(DISTINCT reporter_id) AS total
           FROM reports
           WHERE reported_id = $1
             AND created_at > NOW() - ($2::int * INTERVAL '1 day')`,
          [reportedId, REPORT_WINDOW_DAYS],
        );

        if (Number(count.rows[0].total) >= REPORTS_TO_BLOCK) {
          // Um único UPDATE decide: bloqueio de 7 dias, ou análise a partir do 4º bloqueio.
          // Só age em conta ativa e que não esteja bloqueada no momento.
          const result = await pool.query(
            `UPDATE users
             SET block_count = block_count + 1,
                 account_status = CASE WHEN block_count + 1 > $2
                                       THEN 'under_review' ELSE account_status END,
                 blocked_until = CASE WHEN block_count + 1 > $2
                                      THEN blocked_until
                                      ELSE NOW() + ($3::int * INTERVAL '1 day') END
             WHERE id = $1
               AND account_status = 'active'
               AND (blocked_until IS NULL OR blocked_until < NOW())
             RETURNING email, block_count, account_status, blocked_until`,
            [reportedId, MAX_BLOCKS, BLOCK_DAYS],
          );

          if (result.rows.length > 0) {
            const r = result.rows[0];
            if (r.account_status === "under_review") {
              console.log(
                "Conta em ANÁLISE por denúncias recorrentes:",
                r.email,
                "| bloqueios:",
                r.block_count,
              );
            } else {
              console.log(
                "Usuário bloqueado por",
                BLOCK_DAYS,
                "dias:",
                r.email,
                "| bloqueio nº",
                r.block_count,
              );
            }
          }
        }

        console.log(
          "Denúncia registrada:",
          socket.user.email,
          "->",
          partner.user.email,
          reason,
        );

        leaveRoom(); // encerra a chamada para os dois
        socket.emit("report-sent");
      } catch (err) {
        console.error("Erro ao registrar denúncia:", err.message);
        socket.emit(
          "report-error",
          "Não foi possível registrar a denúncia. Tente novamente.",
        );
      }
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
