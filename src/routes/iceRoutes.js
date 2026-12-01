const express = require("express");
const router = express.Router();
const verifyFirebaseToken = require("../middlewares/authMiddleware");

const FALLBACK_ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];
const CACHE_MS = 60 * 60 * 1000; // as credenciais valem horas; guardamos por 1 hora

let cache = { servers: null, expiresAt: 0 };

// Busca no Metered a lista de servidores STUN e TURN com as credenciais.
// Devolve null se as variáveis de ambiente não estiverem configuradas.
async function fetchMeteredServers() {
  const { METERED_APP_NAME, METERED_API_KEY } = process.env;
  if (!METERED_APP_NAME || !METERED_API_KEY) return null;

  const url = `https://${METERED_APP_NAME}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(METERED_API_KEY)}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Metered respondeu ${response.status}`);

  const servers = await response.json();
  if (!Array.isArray(servers) || servers.length === 0) {
    throw new Error("Resposta inesperada do Metered");
  }
  return servers;
}

router.get("/", verifyFirebaseToken, async (req, res) => {
  if (cache.servers && Date.now() < cache.expiresAt) {
    return res.json({ iceServers: cache.servers });
  }

  try {
    const servers = await fetchMeteredServers();
    if (!servers) return res.json({ iceServers: FALLBACK_ICE_SERVERS });

    cache = { servers, expiresAt: Date.now() + CACHE_MS };
    res.json({ iceServers: servers });
  } catch (err) {
    console.error("Erro ao buscar servidores TURN:", err.message);
    res.json({ iceServers: FALLBACK_ICE_SERVERS });
  }
});

module.exports = router;
