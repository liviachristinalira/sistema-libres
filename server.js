require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { auth } = require("./src/config/firebase");
const userRoutes = require("./src/routes/userRoutes");

const http = require("http");
const { Server } = require("socket.io");
const registerSignaling = require("./src/sockets/signaling");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

app.get("/health", (req, res) => res.json({ status: "ok" }));

app.use("/api/users", userRoutes);


const server = http.createServer(app);
const io = new Server(server);

registerSignaling(io);


const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Servidor rodando na porta ${PORT}`));