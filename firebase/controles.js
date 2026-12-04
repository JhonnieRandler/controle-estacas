/* Organização do Firestore para vários controles da obra (genérico — não conhece dragagem).

   controles/{controle}                    documento-resumo do controle (nome, descrição, schema,
                                           atualizado_em e um resumo do que foi publicado)
   controles/{controle}/{colecao}/{id}     dados do controle (ex.: dragagem/ciclos/0042)
   controles/{controle}/registros/{id}     documentos avulsos (ex.: dragagem/registros/afericao)
   controles/{controle}/publicacoes/{auto} histórico de publicações (quando, o quê, quantos)

   Para um novo controle (ex.: "estacas"), use as mesmas funções com outro id. */
import { db } from "./firebase-init.js";
import {
  doc, getDoc, getDocs, setDoc, addDoc, collection, query, orderBy, writeBatch, serverTimestamp, onSnapshot,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

export const RAIZ = "controles";
export { serverTimestamp };

export const refControle = (id) => doc(db, RAIZ, id);
export const refColecao = (id, colecao) => collection(db, RAIZ, id, colecao);
export const refDoc = (id, colecao, docId) => doc(db, RAIZ, id, colecao, docId);

/** Documento-resumo do controle, ou null se ainda não existe. */
export async function lerControle(id) {
  const d = await getDoc(refControle(id));
  return d.exists() ? d.data() : null;
}

/** Um documento de uma coleção do controle, ou null. */
export async function lerDoc(id, colecao, docId) {
  const d = await getDoc(refDoc(id, colecao, docId));
  return d.exists() ? d.data() : null;
}

/** Todos os documentos de uma coleção do controle (com _id), opcionalmente ordenados por um campo. */
export async function lerColecao(id, colecao, campoOrdem) {
  const q = campoOrdem ? query(refColecao(id, colecao), orderBy(campoOrdem)) : refColecao(id, colecao);
  return (await getDocs(q)).docs.map((d) => ({ _id: d.id, ...d.data() }));
}

/* ---------- tempo real: chamam cb na hora com o estado atual e de novo a cada mudança no servidor;
   devolvem a função que para de ouvir ---------- */
export const ouvirControle = (id, cb, erro) =>
  onSnapshot(refControle(id), (d) => cb(d.exists() ? d.data() : null), erro);
export const ouvirDoc = (id, colecao, docId, cb, erro) =>
  onSnapshot(refDoc(id, colecao, docId), (d) => cb(d.exists() ? d.data() : null), erro);
export function ouvirColecao(id, colecao, campoOrdem, cb, erro) {
  const q = campoOrdem ? query(refColecao(id, colecao), orderBy(campoOrdem)) : refColecao(id, colecao);
  return onSnapshot(q, (s) => cb(s.docs.map((d) => ({ _id: d.id, ...d.data() }))), erro);
}

/** Atualiza (merge) o documento-resumo do controle e carimba atualizado_em. */
export async function atualizarControle(id, campos) {
  await setDoc(refControle(id), { ...campos, atualizado_em: serverTimestamp() }, { merge: true });
}

/** Grava um documento de uma coleção do controle (substitui, ou mescla com merge = true). */
export async function gravarDoc(id, colecao, docId, dados, merge = false) {
  await setDoc(refDoc(id, colecao, docId), dados, { merge });
}

/** Deixa a coleção exatamente igual à lista: grava todos os itens (id = chave(item)) e apaga os que
    sumiram. Em lotes de até 450 operações (limite do Firestore: 500 por lote). */
export async function substituirColecao(id, colecao, itens, chave) {
  const novos = new Map(itens.map((x) => [String(chave(x)), x]));
  const atuais = await getDocs(refColecao(id, colecao));
  const remover = atuais.docs.filter((d) => !novos.has(d.id));
  const ops = [
    ...[...novos].map(([k, v]) => (b) => b.set(refDoc(id, colecao, k), v)),
    ...remover.map((d) => (b) => b.delete(d.ref)),
  ];
  for (let i = 0; i < ops.length; i += 450) {
    const b = writeBatch(db);
    ops.slice(i, i + 450).forEach((f) => f(b));
    await b.commit();
  }
  return { gravados: novos.size, removidos: remover.length };
}

/** E-mail de quem está logado (gravado em cada publicação; as regras conferem com o login). */
let AUTOR = null;
export const definirAutor = (email) => { AUTOR = email || null; };

/** Registra uma publicação no histórico do controle. */
export async function registrarPublicacao(id, dados) {
  await addDoc(refColecao(id, "publicacoes"), { ...dados, por: AUTOR, em: serverTimestamp(), pagina: location.pathname });
}

/** Timestamp do Firestore -> Date (ou null). */
export const paraData = (t) => (t && typeof t.toDate === "function" ? t.toDate() : null);
