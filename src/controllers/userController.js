const pool = require("../config/db");

const ROLES = ["professor", "aluno"];
const PROFILES = ["ouvinte", "surdo"];

// Confere os campos enviados no corpo. Campos ausentes são aceitos;
// campos presentes precisam ser válidos. Devolve a mensagem de erro ou null.
function validateProfileData({ nome, role, profile }) {
  if (
    nome !== undefined &&
    (typeof nome !== "string" || nome.trim() === "" || nome.length > 100)
  ) {
    return "Nome inválido";
  }
  if (role !== undefined && !ROLES.includes(role)) return "Papel inválido";
  if (profile !== undefined && !PROFILES.includes(profile)) {
    return "Perfil inválido";
  }
  return null;
}

// Cria o usuário no Postgres se ainda não existir, vinculado ao firebase_uid
async function syncUser(req, res) {
  const { uid, email } = req.firebaseUser;
  const body = req.body || {};
  const { role, profile } = body;

  const validationError = validateProfileData(body);
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }
  const nome = typeof body.nome === "string" ? body.nome.trim() : body.nome;

  try {
    const existing = await pool.query(
      "SELECT * FROM users WHERE firebase_uid = $1",
      [uid],
    );

    if (existing.rows.length > 0) {
      return res.json(existing.rows[0]);
    }

    const result = await pool.query(
      `INSERT INTO users (firebase_uid, email, nome, role, profile)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [uid, email, nome, role, profile],
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao sincronizar usuário" });
  }
}

// Busca um usuário pelo id.
// O próprio usuário recebe o perfil completo; outras pessoas só recebem os dados públicos.
async function getUser(req, res) {
  const { id } = req.params;

  try {
    const result = await pool.query("SELECT * FROM users WHERE id = $1", [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }

    const user = result.rows[0];

    if (user.firebase_uid === req.firebaseUser.uid) {
      return res.json(user);
    }

    res.json({
      id: user.id,
      nome: user.nome,
      role: user.role,
      profile: user.profile,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao buscar usuário" });
  }
}

// Atualiza nome, role ou profile de um usuário
async function updateUser(req, res) {
  const { id } = req.params;
  const body = req.body || {};
  const { role, profile } = body;

  const validationError = validateProfileData(body);
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }
  const nome = typeof body.nome === "string" ? body.nome.trim() : body.nome;

  try {
    const existing = await pool.query("SELECT * FROM users WHERE id = $1", [
      id,
    ]);

    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }

    // Garante que o usuário só edita o próprio perfil
    if (existing.rows[0].firebase_uid !== req.firebaseUser.uid) {
      return res
        .status(403)
        .json({ error: "Sem permissão para editar este usuário" });
    }

    const result = await pool.query(
      `UPDATE users
       SET nome = COALESCE($1, nome),
           role = COALESCE($2, role),
           profile = COALESCE($3, profile),
           updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [nome, role, profile, id],
    );

    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao atualizar usuário" });
  }
}

// Remove um usuário
async function deleteUser(req, res) {
  const { id } = req.params;

  try {
    const existing = await pool.query("SELECT * FROM users WHERE id = $1", [
      id,
    ]);

    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }

    if (existing.rows[0].firebase_uid !== req.firebaseUser.uid) {
      return res
        .status(403)
        .json({ error: "Sem permissão para deletar este usuário" });
    }

    await pool.query("DELETE FROM users WHERE id = $1", [id]);
    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao deletar usuário" });
  }
}

// Busca o usuário logado pelo firebase_uid do token
async function getMe(req, res) {
  try {
    const result = await pool.query(
      "SELECT * FROM users WHERE firebase_uid = $1",
      [req.firebaseUser.uid],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao buscar usuário" });
  }
}

module.exports = { syncUser, getMe, getUser, updateUser, deleteUser };
