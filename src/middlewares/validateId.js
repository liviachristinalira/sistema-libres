// Garante que o :id da rota é um número inteiro positivo que cabe no integer do Postgres.
// Sem isso, ids como "abc" ou "99999999999" causam erro 500 no banco.
function validateId(req, res, next) {
  const { id } = req.params;

  if (!/^\d{1,10}$/.test(id) || Number(id) < 1 || Number(id) > 2147483647) {
    return res.status(400).json({ error: "Id inválido" });
  }

  next();
}

module.exports = validateId;
