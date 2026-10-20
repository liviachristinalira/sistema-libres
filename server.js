require("dotenv").config();
const express = require("express");
const cors = require("cors");
const pool = require("./src/config/db");
const { auth } = require("./src/config/firebase");
 const userRoutes = require('./src/routes/userRoutes'); 

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

app.get("/health", (req, res) => res.json({ status: "ok" }));

app.use("/api/users", userRoutes);

app.get("/db-test", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW()");
    res.json({ now: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});  

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor rodando na porta ${PORT}`));