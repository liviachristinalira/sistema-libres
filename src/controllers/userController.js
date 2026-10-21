const pool = require("../config/db");

// Cria o usuário no Postgres se ainda não existir, vinculado ao firebase_uid
async function syncUser(req, res) {
  const { uid, email } = req.firebaseUser;
  const { nome, role, profile } = req.body;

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

// Busca um usuário pelo id
async function getUser(req, res) {
  const { id } = req.params;

  try {
    const result = await pool.query("SELECT * FROM users WHERE id = $1", [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao buscar usuário" });
  }
}

// Atualiza nome, role ou profile de um usuário
async function updateUser(req, res) {
  const { id } = req.params;
  const { nome, role, profile } = req.body;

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
      'SELECT * FROM users WHERE firebase_uid = $1',
      [req.firebaseUser.uid]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar usuário' });
  }
}

module.exports = { syncUser, getMe, getUser, updateUser, deleteUser };
