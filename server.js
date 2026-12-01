require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { auth } = require("./src/config/firebase");
const userRoutes = require("./src/routes/userRoutes");

const http = require("http");
const { Server } = require("socket.io");
const registerSignaling = require("./src/sockets/signaling");
const iceRoutes = require("./src/routes/iceRoutes");

const app = express();

// Atrás do proxy do Render, precisa confiar no proxy para enxergar o IP real.
// Em produção, defina a variável TRUST_PROXY=1. Localmente, deixe sem.
if (process.env.TRUST_PROXY) app.set("trust proxy", 1);

// Cabeçalhos de segurança. O CSP fica desligado por enquanto porque a página
// usa o Firebase por CDN e scripts dentro do HTML.
app.use(helmet({ contentSecurityPolicy: false }));

// CORS restrito: só as origens da lista (separadas por vírgula) em ALLOWED_ORIGINS.
// Requisições sem Origin (a própria página, Insomnia, curl) continuam funcionando.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:3000")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
  }),
);

app.use(express.json({ limit: "10kb" }));
app.use(express.static("public"));

// 1. Primeiro criamos o limitador de requisições
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Muitas requisições. Tente novamente em alguns minutos." },
});

// 2. Depois aplicamos o limitador e registramos as rotas (sem duplicar)
app.use("/api", apiLimiter);
app.use("/api/users", userRoutes);
app.use("/api/ice-servers", iceRoutes);

app.get("/health", (req, res) => res.json({ status: "ok" }));

const server = http.createServer(app);
const io = new Server(server);

registerSignaling(io);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Servidor rodando na porta ${PORT}`));
