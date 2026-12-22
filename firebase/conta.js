/* Login com o Google (Firebase Authentication) e lista de acessos (coleção acessos/{e-mail}).

   acessos/{email em minúsculas}  { papel, nome, por, em }
     papel: "admin"      edita, vê tudo e decide quem tem acesso (aba Acessos)
            "editor"     edita e vê tudo
            "cronograma" vê o Painel e a aba Cronograma
   Sem documento = só o Painel, como quem não entrou.

   usuarios/{email}      { nome, foto, ultimo }   quem já entrou alguma vez (gravado pela própria pessoa ao
                                                  abrir o painel logada) — o administrador vê todos na aba Acessos
   solicitacoes/{email}  { papel, motivo, nome, em, status: "pendente" | "aceita" | "recusada",
                           por, respondido, resposta }   pedido de acesso; o administrador aceita ou recusa

   O login usa o botão oficial do Google (Google Identity Services, accounts.google.com): ele entrega
   um token de identidade que o Firebase aceita direto (signInWithCredential). Nada passa por
   otws-csd.firebaseapp.com — domínio que a rede da empresa bloqueia — e não há senha nem e-mail de
   confirmação: a conta Google já vem com o e-mail verificado.

   Isto só decide o que a página MOSTRA. Quem impede leitura e gravação de verdade são as regras do
   Firestore (firestore.rules), que conferem o login e o papel no servidor. */
import { app, db } from "./firebase-init.js";
import { definirAutor } from "./controles.js";
import {
  getAuth, onAuthStateChanged, signInWithCredential, GoogleAuthProvider, signOut,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, serverTimestamp, writeBatch, onSnapshot,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

/** ID do cliente OAuth "Web client (auto created by Google Service)" do projeto otws-csd (público).
    Origens autorizadas no Google Cloud › Google Auth Platform › Clientes. */
export const GOOGLE_CLIENT_ID = "1052837386070-79vm8rdhmf1hadcul1jaqo8rob23ldu4.apps.googleusercontent.com";

export const auth = getAuth(app);
auth.languageCode = "pt-BR";

// três perfis; o Painel Gerencial é uma marcação à parte (acessos/{e-mail}.gerencial), para que ganhar um acesso
// nunca tire outro. Os nomes antigos continuam valendo no banco até a migração (LEGADO).
export const PAPEIS = {
  admin: "Administrador (edita tudo e gerencia acessos)",
  gestao: "Gestão (vê tudo, inclusive a tendência e o planejamento, sem editar)",
  campo: "Produção (lança o que estiver marcado: estacas, armação, concretagem e/ou pré-moldados)",
  fiscal: "Fiscal (vê o executado e as medidas, sem planejamento nem texto interno)",
};
// o que o Campo pode lançar (acessos/{e-mail}.pode); sem a lista, tudo (acessos antigos)
export const LANCAMENTOS = { estacas: "Estacas (apontamentos, interferências, blocos)", armacao: "Armação (tramos)",
  concretagem: "Concretagem (injeção das raiz e concretagem das metálicas, com o volume)",
  premoldados: "Pré-moldados (concretagem das peças na fábrica; não mexe nas estacas)" };
// acesso antigo sem a lista: as três primeiras, como nas regras (pré-moldados só marcando)
const PODE_ANTIGO = ["estacas", "armacao", "concretagem"];
const podeDe = (a) => (normPapel(a?.papel) === "campo" ? (Array.isArray(a.pode) ? a.pode : PODE_ANTIGO) : []);
export const LEGADO = { editor: "admin", cronograma: "gestao", gerente: "gestao", producao: "campo" };
export const normPapel = (p) => LEGADO[p] || (PAPEIS[p] ? p : null);
// quem vê o Painel Gerencial: administradores, os antigos gerentes e quem tem a marcação
export const veGerencial = (d) => !!d && (["admin", "editor", "gerente"].includes(d.papel) || d.gerencial === true);
const norm = (e) => String(e || "").trim().toLowerCase();
const refAcesso = (email) => doc(db, "acessos", norm(email));
const refUsuario = (email) => doc(db, "usuarios", norm(email));
const refPedido = (email) => doc(db, "solicitacoes", norm(email));

/** Usuário já logado neste navegador (o Firebase guarda a sessão), ou null. */
export const usuarioAtual = () => new Promise((ok) => { const fim = onAuthStateChanged(auth, (u) => { fim(); ok(u); }); });

/** {papel, nome} do usuário logado (sem documento ou sem permissão = sem acesso). */
async function acessoDe(u) {
  try { const d = await getDoc(refAcesso(u.email)); if (d.exists()) { const a = d.data(); return { papel: normPapel(a.papel), gerencial: veGerencial(a), pode: podeDe(a), nome: a.nome || null }; } }
  catch (e) { /* sem permissão de ler: trata como sem acesso */ }
  return { papel: null, gerencial: false, pode: [], nome: null };
}

/** Pedido de acesso do próprio usuário (ou null). */
async function pedidoDe(email) {
  try { const d = await getDoc(refPedido(email)); return d.exists() ? d.data() : null; } catch (e) { return null; }
}

/** Registra que a pessoa entrou (lista de usuários do administrador). No máximo uma gravação por hora
    por navegador, para não gastar escrita a cada página aberta. */
const MARCA_REG = "dragagem.registro";
async function registrar(u, email) {
  try { const t = +localStorage.getItem(MARCA_REG + ":" + email) || 0; if (Date.now() - t < 36e5) return; } catch (e) {}
  try {
    await setDoc(refUsuario(email), { nome: (u.displayName || "").slice(0, 120) || null, foto: (u.photoURL || "").slice(0, 500) || null, ultimo: serverTimestamp() });
    try { localStorage.setItem(MARCA_REG + ":" + email, String(Date.now())); } catch (e) {}
  } catch (e) { console.warn("Registro do usuário:", e.code || e); }
}

/** {email, papel, nome, foto, pedido} da sessão atual (email null = ninguém logado). */
export async function sessao() {
  const u = await usuarioAtual();
  if (!u) return { email: null, papel: null, nome: null, foto: null };
  const email = norm(u.email);
  definirAutor(email);
  registrar(u, email);
  const [ac, pedido] = await Promise.all([acessoDe(u), pedidoDe(email)]);
  return { email, foto: u.photoURL || null, ...ac, pedido, nomeGoogle: u.displayName || null };
}

/** Entra no Firebase com o token de identidade devolvido pelo botão do Google. */
export const entrarComGoogle = (idToken) => signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
export const sair = () => signOut(auth);

/** Troca o próprio nome na lista de acessos (as regras só deixam mudar nome, por e em). */
export async function salvarMeuNome(nome) {
  const email = norm(auth.currentUser?.email);
  await updateDoc(refAcesso(email), { nome: String(nome || "").trim().slice(0, 80) || null, por: email, em: serverTimestamp() });
}

/* ---------- pedido de acesso (o próprio usuário) ---------- */
export async function solicitarAcesso(papel, motivo, nome) {
  if (!PAPEIS[papel]) throw new Error("acesso inválido");
  const email = norm(auth.currentUser?.email);
  await setDoc(refPedido(email), { papel, motivo: String(motivo || "").trim().slice(0, 500) || null,
    nome: String(nome || "").trim().slice(0, 80) || null, em: serverTimestamp(), status: "pendente" });
}
export const cancelarPedido = () => deleteDoc(refPedido(auth.currentUser?.email));

/* ---------- gestão de acessos (só admin; as regras recusam os demais) ---------- */
export async function listarUsuarios() {
  return (await getDocs(collection(db, "usuarios"))).docs.map((d) => ({ email: d.id, ...d.data() }));
}
/** Ouve os pedidos de acesso (só admin). cb(lista) a cada mudança; devolve a função para parar. */
export const ouvirPedidos = (cb, erro) => onSnapshot(collection(db, "solicitacoes"),
  (s) => cb(s.docs.map((d) => ({ email: d.id, ...d.data() }))), erro);
/** Aceita (gravando o acesso) ou recusa um pedido. pode = o que a Produção lança (chaves de LANCAMENTOS). */
export async function responderPedido(email, aceitar, papel, nome, resposta, pode = []) {
  const eu = norm(auth.currentUser?.email), b = writeBatch(db);
  if (aceitar) {
    if (!PAPEIS[normPapel(papel)]) throw new Error("papel inválido");
    const lanca = pode.filter((k) => LANCAMENTOS[k]);
    if (normPapel(papel) === "campo" && !lanca.length) throw new Error("marque o que a pessoa pode lançar");
    // merge: aceitar um pedido não tira a marcação do Painel Gerencial de quem já tinha
    b.set(refAcesso(email), { papel: normPapel(papel), nome: nome || null, ...(normPapel(papel) === "campo" ? { pode: lanca } : {}), por: eu, em: serverTimestamp() }, { merge: true });
  }
  b.update(refPedido(email), { status: aceitar ? "aceita" : "recusada", por: eu, respondido: serverTimestamp(),
    resposta: String(resposta || "").trim().slice(0, 300) || null });
  await b.commit();
}
export async function listarAcessos() {
  return (await getDocs(collection(db, "acessos"))).docs.map((d) => ({ email: d.id, ...d.data(), papelBruto: d.data().papel, papel: normPapel(d.data().papel), gerencial: veGerencial(d.data()), pode: podeDe(d.data()) }))
    .sort((a, b) => a.email.localeCompare(b.email));
}
/** Cadastra um e-mail novo; se ele já tem acesso, recusa (sobrescrever tiraria perfil, lançamentos e o Gerencial). */
export async function novoAcesso(email, papel, nome, pode) {
  if (norm(email) && (await getDoc(refAcesso(email))).exists()) throw new Error("este e-mail já tem acesso; altere na linha dele, na lista");
  return salvarAcesso(email, papel, nome, false, pode);
}
export async function salvarAcesso(email, papel, nome, gerencial = false, pode = null) {
  if (!PAPEIS[papel]) throw new Error("papel inválido");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(norm(email))) throw new Error("e-mail inválido");
  await setDoc(refAcesso(email), { papel, nome: nome || null, gerencial: papel === "admin" || !!gerencial,
    ...(papel === "campo" ? { pode: (pode || Object.keys(LANCAMENTOS)).filter((k) => LANCAMENTOS[k]) } : {}), por: norm(auth.currentUser?.email), em: serverTimestamp() });
}
export const removerAcesso = (email) => deleteDoc(refAcesso(email));
