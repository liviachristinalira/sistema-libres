import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  setPersistence,
  browserSessionPersistence,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { firebaseConfig } from "/firebase-config.js";

const firebaseAuth = getAuth(initializeApp(firebaseConfig));

// Cada aba guarda a própria sessão. Sem isso, entrar com outra conta em uma segunda aba
// do mesmo navegador troca o usuário da primeira aba também.
const persistenceReady = setPersistence(
  firebaseAuth,
  browserSessionPersistence,
).catch(() => {});

const socket = io({ autoConnect: false });

const $ = (id) => document.getElementById(id);

// ---------- Elementos ----------

const screens = {
  login: $("loginScreen"),
  signup: $("signupScreen"),
  call: $("callScreen"),
};

const loginMessage = $("loginMessage");
const signupMessage = $("signupMessage");
const loginBtn = $("loginBtn");
const signupBtn = $("signupBtn");

const statusEl = $("status");
const stateLabel = $("stateLabel");
const partnerInfo = $("partnerInfo");
const localVideo = $("localVideo");
const remoteVideo = $("remoteVideo");
const startBtn = $("startBtn");
const findBtn = $("findBtn");
const nextBtn = $("nextBtn");
const leaveBtn = $("leaveBtn");
const logoutBtn = $("logoutBtn");
const wantRole = $("wantRole");
const wantProfile = $("wantProfile");

const profileBtn = $("profileBtn");
const profilePanel = $("profilePanel");
const saveProfileBtn = $("saveProfileBtn");
const profileStatus = $("profileStatus");

const reportBtn = $("reportBtn");
const reportPanel = $("reportPanel");
const sendReportBtn = $("sendReportBtn");
const reportStatus = $("reportStatus");
const reportReason = $("reportReason");
const reportDetails = $("reportDetails");
const MIN_OTHER_DETAILS = 5; // mínimo de caracteres nos detalhes quando o motivo é "Outro"

let localStream = null;
let pc = null;
let pendingCandidates = [];
let state = "noCamera";
let me = null; // dados do usuário logado
let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }]; // substituído pela lista do servidor

// ---------- Utilitários de tela ----------

// Mostra ou esconde uma mensagem. type: 'error', 'success' ou 'info'
function showMessage(el, text, type = "error") {
  el.textContent = text || "";
  el.hidden = !text;
  el.classList.remove("alert-error", "alert-success", "alert-info");
  if (text) el.classList.add(`alert-${type}`);
}

const setStatus = (text) => (statusEl.textContent = text);

function showScreen(name) {
  Object.entries(screens).forEach(([key, el]) => (el.hidden = key !== name));
  document.body.classList.toggle("auth-mode", name !== "call");
  const focusId = { login: "loginEmail", signup: "signupNome" }[name];
  if (focusId) $(focusId).focus();
}

// Desativa o botão e troca o texto enquanto uma ação está em andamento
function setBusy(button, busy, busyText) {
  if (!button.dataset.label) button.dataset.label = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? busyText : button.dataset.label;
}

// ---------- Mensagens de erro amigáveis ----------

// Cria um erro cuja mensagem já está pronta para ser mostrada à pessoa
function friendlyError(message) {
  const e = new Error(message);
  e.friendly = message;
  return e;
}

// Traduz os códigos de erro do Firebase para frases claras
function friendlyAuthError(err) {
  switch (err.code) {
    case "auth/invalid-email":
      return "O e-mail informado não é válido.";
    case "auth/missing-password":
      return "Digite sua senha.";
    case "auth/weak-password":
      return "A senha precisa ter pelo menos 6 caracteres.";
    case "auth/email-already-in-use":
      return "Este e-mail já tem cadastro. Use “Entrar” ou “Esqueci minha senha”.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "E-mail ou senha incorretos.";
    case "auth/too-many-requests":
      return "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
    case "auth/network-request-failed":
      return "Sem conexão com a internet. Confira sua rede e tente de novo.";
    case "auth/user-disabled":
      return "Esta conta foi desativada.";
    default:
      return "Algo deu errado. Tente novamente em instantes.";
  }
}

// ---------- Estados da sala de chamada ----------

// find/next/leave/report: quais botões ficam ativos; lock: trava os menus de filtro;
// edit: permite abrir e editar o perfil
const STATES = {
  noCamera: {
    label: "Câmera desligada",
    find: false,
    next: false,
    leave: false,
    report: false,
    lock: false,
    edit: true,
  },
  idle: {
    label: "Pronto",
    find: true,
    next: false,
    leave: false,
    report: false,
    lock: false,
    edit: true,
  },
  searching: {
    label: "Procurando",
    find: false,
    next: false,
    leave: true,
    report: false,
    lock: true,
    edit: false,
  },
  connecting: {
    label: "Conectando",
    find: false,
    next: true,
    leave: true,
    report: true,
    lock: true,
    edit: false,
  },
  inCall: {
    label: "Em chamada",
    find: false,
    next: true,
    leave: true,
    report: true,
    lock: true,
    edit: false,
  },
  ended: {
    label: "Chamada encerrada",
    find: true,
    next: false,
    leave: false,
    report: false,
    lock: false,
    edit: true,
  },
};

function setState(name, message) {
  const s = STATES[name];
  state = name;
  stateLabel.textContent = s.label;
  findBtn.disabled = !s.find;
  nextBtn.disabled = !s.next;
  leaveBtn.disabled = !s.leave;
  reportBtn.disabled = !s.report;
  wantRole.disabled = s.lock;
  wantProfile.disabled = s.lock;
  profileBtn.disabled = !s.edit;
  if (!s.edit) profilePanel.hidden = true;
  if (!s.report) {
    reportPanel.hidden = true;
    sendReportBtn.disabled = false;
  }
  if (message !== undefined) setStatus(message);
  if (name !== "connecting" && name !== "inCall") partnerInfo.textContent = "";
  applyReportLock();
}

// ---------- Login, cadastro e saída ----------

function showUserInfo() {
  $("userInfo").textContent =
    `Você entrou como ${me.nome || me.email} (${me.role}, ${me.profile})`;
}

// Busca a lista de servidores STUN e TURN. Se falhar, mantém o STUN padrão.
async function loadIceServers(token) {
  try {
    const res = await fetch('/api/ice-servers', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      iceServers = data.iceServers;
    }
  } catch (err) {
    // mantém o STUN padrão
  }
}

// Carrega o perfil no servidor e abre a sala de chamada. messageEl: onde mostrar erros
async function enterApp(user, messageEl) {
  const token = await user.getIdToken();
  const res = await fetch("/api/users/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    showMessage(
      messageEl,
      res.status === 429
        ? "Muitas tentativas. Aguarde alguns minutos e tente de novo."
        : "Seu perfil não foi encontrado. Use “Criar conta” com o mesmo e-mail e senha para completar o cadastro.",
    );
    return;
  }
  me = await res.json();
  showUserInfo();
  await loadIceServers(token);

  socket.auth = { token };
  socket.connect();

  showMessage(loginMessage, "");
  showMessage(signupMessage, "");
  $("loginPassword").value = "";
  $("signupPassword").value = "";
  showScreen("call");
}

$("goSignup").addEventListener("click", () => {
  showMessage(loginMessage, "");
  $("signupEmail").value = $("loginEmail").value;
  showScreen("signup");
});

$("goLogin").addEventListener("click", () => {
  showMessage(signupMessage, "");
  $("loginEmail").value = $("signupEmail").value;
  showScreen("login");
});

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  showMessage(loginMessage, "");

  const email = $("loginEmail").value.trim();
  const password = $("loginPassword").value;
  if (!email) {
    showMessage(loginMessage, "Digite seu e-mail.");
    $("loginEmail").focus();
    return;
  }
  if (!password) {
    showMessage(loginMessage, "Digite sua senha.");
    $("loginPassword").focus();
    return;
  }

  setBusy(loginBtn, true, "Entrando...");
  try {
    await persistenceReady;
    const cred = await signInWithEmailAndPassword(
      firebaseAuth,
      email,
      password,
    );
    await enterApp(cred.user, loginMessage);
  } catch (err) {
    showMessage(loginMessage, friendlyAuthError(err));
  } finally {
    setBusy(loginBtn, false);
  }
});

// Recuperação de senha: o Firebase envia o e-mail com o link para criar uma nova senha
$("resetBtn").addEventListener("click", async () => {
  const email = $("loginEmail").value.trim();
  if (!email) {
    showMessage(
      loginMessage,
      "Digite seu e-mail e clique em “Esqueci minha senha”.",
    );
    $("loginEmail").focus();
    return;
  }

  // Mesma mensagem exista o e-mail ou não, para não revelar quem tem cadastro
  const neutral =
    "Se este e-mail tiver cadastro, enviamos um link para criar uma nova senha. Confira também a caixa de spam.";
  try {
    await sendPasswordResetEmail(firebaseAuth, email);
    showMessage(loginMessage, neutral, "success");
  } catch (err) {
    if (err.code === "auth/user-not-found")
      showMessage(loginMessage, neutral, "success");
    else showMessage(loginMessage, friendlyAuthError(err));
  }
});

$("signupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  showMessage(signupMessage, "");

  const nome = $("signupNome").value.trim();
  const email = $("signupEmail").value.trim();
  const password = $("signupPassword").value;

  if (!nome) {
    showMessage(signupMessage, "Informe seu nome para se cadastrar.");
    $("signupNome").focus();
    return;
  }
  if (!email) {
    showMessage(signupMessage, "Digite seu e-mail.");
    $("signupEmail").focus();
    return;
  }
  if (password.length < 6) {
    showMessage(signupMessage, "A senha precisa ter pelo menos 6 caracteres.");
    $("signupPassword").focus();
    return;
  }
  if (!$("acceptTerms").checked) {
    showMessage(
      signupMessage,
      "Para se cadastrar, confirme que você tem 16 anos ou mais e aceita os termos.",
    );
    return;
  }

  const role = document.querySelector('input[name="signupRole"]:checked').value;
  const profile = document.querySelector(
    'input[name="signupProfile"]:checked',
  ).value;

  setBusy(signupBtn, true, "Criando conta...");
  try {
    await persistenceReady;
    let cred;
    try {
      cred = await createUserWithEmailAndPassword(
        firebaseAuth,
        email,
        password,
      );
    } catch (err) {
      // Conta já existe no Firebase (ex.: cadastro anterior que não salvou o perfil):
      // entra com a mesma senha e completa o perfil no servidor
      if (err.code !== "auth/email-already-in-use") throw err;
      try {
        cred = await signInWithEmailAndPassword(firebaseAuth, email, password);
      } catch (err2) {
        if (
          err2.code === "auth/invalid-credential" ||
          err2.code === "auth/wrong-password"
        ) {
          throw friendlyError(
            "Este e-mail já tem cadastro, mas a senha não confere. Use “Entrar” ou “Esqueci minha senha”.",
          );
        }
        throw err2;
      }
    }

    const token = await cred.user.getIdToken();
    const res = await fetch("/api/users/sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ nome, role, profile }),
    });
    if (!res.ok)
      throw friendlyError(
        "Não foi possível salvar seu perfil. Tente novamente.",
      );
    await enterApp(cred.user, signupMessage);
  } catch (err) {
    showMessage(signupMessage, err.friendly || friendlyAuthError(err));
  } finally {
    setBusy(signupBtn, false);
  }
});

logoutBtn.addEventListener("click", async () => {
  socket.disconnect();
  closeConnection();
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop()); // libera a câmera
    localStream = null;
    localVideo.srcObject = null;
  }
  await signOut(firebaseAuth);
  me = null;
  profilePanel.hidden = true;
  startBtn.disabled = false;
  setState("noCamera", "Ligue a câmera para começar.");
  showScreen("login");
});

socket.on("connect_error", () => {
  showScreen("login");
  showMessage(
    loginMessage,
    "Não foi possível conectar ao servidor. Entre novamente.",
  );
});

socket.on("disconnect", (reason) => {
  if (reason === "io client disconnect") return; // saída voluntária
  closeConnection();
  if (localStream)
    setState(
      "ended",
      "Você foi desconectado do servidor. Recarregue a página para tentar de novo.",
    );
});

// ---------- Perfil ----------

profileBtn.addEventListener("click", () => {
  profilePanel.hidden = !profilePanel.hidden;
  if (profilePanel.hidden) return;
  $("profileEmail").textContent = me.email;
  $("editNome").value = me.nome || "";
  $("editRole").value = me.role;
  $("editProfile").value = me.profile;
  showMessage(profileStatus, "");
});

$("cancelProfileBtn").addEventListener("click", () => {
  profilePanel.hidden = true;
});

saveProfileBtn.addEventListener("click", async () => {
  const nome = $("editNome").value.trim();
  if (!nome) {
    showMessage(profileStatus, "Informe seu nome.");
    return;
  }

  saveProfileBtn.disabled = true;
  showMessage(profileStatus, "Salvando...", "info");
  try {
    const current = firebaseAuth.currentUser;
    if (!current || current.uid !== me.firebase_uid) {
      showMessage(
        profileStatus,
        "Sua sessão mudou em outra aba. Recarregue a página e entre de novo.",
      );
      return;
    }
    const token = await current.getIdToken();
    const res = await fetch(`/api/users/${me.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        nome,
        role: $("editRole").value,
        profile: $("editProfile").value,
      }),
    });
    if (!res.ok) {
      const messages = {
        400: "Os dados informados não são válidos.",
        401: "Sua sessão expirou. Entre novamente.",
        403: "Sem permissão para editar este perfil. Recarregue a página e entre de novo.",
        429: "Muitas tentativas. Aguarde alguns minutos e tente de novo.",
      };
      showMessage(
        profileStatus,
        messages[res.status] || "Não foi possível salvar. Tente novamente.",
      );
      return;
    }

    me = await res.json();
    showUserInfo();

    // Reconecta o socket para o servidor enxergar o perfil atualizado
    socket.disconnect();
    socket.auth = { token };
    socket.connect();

    showMessage(profileStatus, "Perfil atualizado.", "success");
  } catch (err) {
    showMessage(
      profileStatus,
      "Não foi possível salvar. Confira sua conexão e tente novamente.",
    );
  } finally {
    saveProfileBtn.disabled = false;
  }
});

// ---------- Chamada ----------

function closeConnection() {
  if (pc) {
    // remove os ouvintes para eventos antigos não mudarem o estado da tela
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    pc.close();
    pc = null;
  }
  pendingCandidates = [];
  remoteVideo.srcObject = null;
}

function createPeerConnection() {
  closeConnection();

  // ?relay=1 na URL força a chamada a passar pelo servidor TURN (serve para testar o TURN)
  const forceRelay = new URLSearchParams(location.search).get("relay") === "1";
  pc = new RTCPeerConnection({
    iceServers,
    iceTransportPolicy: forceRelay ? "relay" : "all",
  });

  pc.onicecandidate = (e) => {
    if (e.candidate) socket.emit("ice-candidate", e.candidate);
  };

  pc.ontrack = (e) => {
    remoteVideo.srcObject = e.streams[0];
  };

  pc.onconnectionstatechange = () => {
    if (!pc) return;
    const s = pc.connectionState;
    if (s === "connected") {
      setState("inCall", "Conectado!");
    } else if (s === "disconnected") {
      setStatus("Conexão instável... aguardando reconexão.");
    } else if (s === "failed") {
      socket.emit("leave");
      closeConnection();
      setState(
        "ended",
        "A conexão caiu. Clique em “Procurar parceiro” para tentar de novo.",
      );
    }
  };

  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
}

async function flushCandidates() {
  for (const c of pendingCandidates) await pc.addIceCandidate(c);
  pendingCandidates = [];
}

function searchPartner() {
  socket.emit("join-queue", {
    want: { role: wantRole.value, profile: wantProfile.value },
  });
  setState("searching", "Procurando alguém com o perfil escolhido...");
}

startBtn.addEventListener("click", async () => {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });
    localVideo.srcObject = localStream;
    startBtn.disabled = true;
    setState(
      "idle",
      "Câmera ligada. Escolha o filtro e clique em “Procurar parceiro”.",
    );
  } catch (err) {
    alert(
      "Não foi possível acessar a câmera. Verifique a permissão do navegador e se outro programa não está usando a câmera.",
    );
  }
});

findBtn.addEventListener("click", searchPartner);

// Próximo: encerra a chamada atual e já procura outra pessoa, com os mesmos filtros
nextBtn.addEventListener("click", () => {
  socket.emit("leave");
  closeConnection();
  searchPartner();
});

// Encerrar: sai da chamada (ou cancela a busca) e para
leaveBtn.addEventListener("click", () => {
  const wasSearching = state === "searching";
  socket.emit("leave");
  closeConnection();
  setState("ended", wasSearching ? "Busca cancelada." : "Chamada encerrada.");
});

// ---------- Denúncia ----------

// Quando o motivo é "Outro", os detalhes são obrigatórios
function updateReportHint() {
  const isOther = reportReason.value === "outro";
  reportDetails.placeholder = isOther
    ? `Detalhes (obrigatório para “Outro”, mínimo ${MIN_OTHER_DETAILS} caracteres)`
    : "Detalhes (opcional)";
  showMessage(reportStatus, "");
}

// Enquanto o painel de denúncia está aberto, não dá para sair da chamada
function applyReportLock() {
  const open = !reportPanel.hidden;
  if (open) {
    nextBtn.disabled = true;
    leaveBtn.disabled = true;
  }
  logoutBtn.disabled = open;
}

function openReportPanel() {
  reportPanel.hidden = false;
  updateReportHint();
  applyReportLock();
}

function closeReportPanel() {
  reportPanel.hidden = true;
  showMessage(reportStatus, "");
  setState(state); // devolve os botões ao estado normal
}

reportBtn.addEventListener("click", () => {
  if (reportPanel.hidden) openReportPanel();
  else closeReportPanel();
});

reportReason.addEventListener("change", updateReportHint);
$("cancelReportBtn").addEventListener("click", closeReportPanel);

sendReportBtn.addEventListener("click", () => {
  const details = reportDetails.value.trim();
  if (reportReason.value === "outro" && details.length < MIN_OTHER_DETAILS) {
    showMessage(
      reportStatus,
      `Para o motivo “Outro”, descreva o que aconteceu (mínimo ${MIN_OTHER_DETAILS} caracteres).`,
    );
    reportDetails.focus();
    return;
  }
  showMessage(reportStatus, "");
  sendReportBtn.disabled = true; // evita enviar duas vezes
  socket.emit("report", { reason: reportReason.value, details });
});

socket.on("report-sent", () => {
  closeConnection();
  reportDetails.value = "";
  setState(
    "ended",
    "Denúncia enviada e chamada encerrada. Agradecemos por ajudar a manter o Libres seguro.",
  );
});

socket.on("report-error", (message) => {
  sendReportBtn.disabled = false;
  showMessage(reportStatus, message);
});

// ---------- Eventos do servidor ----------

socket.on("waiting", () =>
  setStatus("Aguardando alguém com o perfil procurado..."),
);

socket.on("no-match", () => {
  setState(
    "idle",
    "Não encontramos ninguém com o perfil procurado. Escolha outro filtro e tente novamente.",
  );
});

socket.on("invalid-filters", () => {
  setState("idle", "Filtros inválidos. Confira as opções escolhidas.");
});

socket.on("profile-incomplete", () => {
  setState(
    "idle",
    "Seu perfil está sem papel ou perfil auditivo. Complete o cadastro.",
  );
});

socket.on("blocked", ({ until }) => {
  const quando = new Date(until).toLocaleString("pt-BR");
  setState(
    "idle",
    `Sua conta está temporariamente impedida de procurar parceiros até ${quando}, por denúncias de outros usuários.`,
  );
});

socket.on("under-review", () => {
  setState(
    "idle",
    "Sua conta está em análise por denúncias recorrentes. Você não pode procurar parceiros até a conclusão da análise.",
  );
});

socket.on("banned", () => {
  setState("idle", "Sua conta foi banida por violar as regras do Libres.");
});

socket.on("server-error", () => {
  setState(
    "idle",
    "Ocorreu um erro no servidor. Tente novamente em instantes.",
  );
});

socket.on("matched", async ({ initiator, partner }) => {
  setState("connecting", "Parceiro encontrado! Conectando...");
  partnerInfo.textContent = `Parceiro: ${partner.nome} (${partner.role}, ${partner.profile})`;
  if (initiator) {
    createPeerConnection();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit("offer", offer);
  }
});

socket.on("offer", async (offer) => {
  createPeerConnection();
  await pc.setRemoteDescription(offer);
  await flushCandidates();
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit("answer", answer);
});

socket.on("answer", async (answer) => {
  if (!pc) return;
  await pc.setRemoteDescription(answer);
  await flushCandidates();
});

socket.on("ice-candidate", async (candidate) => {
  if (!pc) return; // chamada já encerrada: ignora candidatos atrasados
  if (pc.remoteDescription) await pc.addIceCandidate(candidate);
  else pendingCandidates.push(candidate);
});

socket.on("partner-left", () => {
  closeConnection();
  setState("ended", "O outro usuário saiu da chamada.");
});

// ---------- Início ----------

showScreen("login");
