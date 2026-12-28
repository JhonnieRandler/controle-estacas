// Confere a gravação (firebase/estacas.js) e a escuta (controles/firebase/controles.js) com um Firestore de mentira.
// Uso: node ferramentas/testar_gravacao.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
globalThis.fs = { commits: [], ouvintes: [] };
const falso = `
export class FieldPath { constructor(...p) { this.p = p; } }
const ref = (...p) => ({ path: p.filter((x) => typeof x === "string").join("/") });
export const doc = (a, ...p) => ref(a?.path, ...p), collection = doc;
export const writeBatch = () => { const ops = []; const f = (t) => (r, a, b) => ops.push([t, r.path, a?.p?.join(".") ?? a, b]);
  return { set: f("set"), update: f("update"), delete: f("delete"), commit: () => new Promise((ok, falha) => fs.commits.push({ ops, ok, falha })) }; };
export const onSnapshot = (r, o, cb, erro) => { fs.ouvintes.push({ cb, erro }); return () => {}; };
export const snapshotEqual = (a, b) => a === b;
const nada = () => null;
export const getApps = () => [];
export { nada as deleteField, nada as serverTimestamp, nada as getDocs, nada as query, nada as where, nada as getDoc, nada as setDoc, nada as addDoc,
  nada as orderBy, nada as runTransaction, nada as limit, nada as deleteDoc, nada as updateDoc, nada as initializeFirestore, nada as getFirestore, nada as initializeApp, nada as getAuth, nada as Timestamp };`;
registerHooks({
  resolve: (e, c, prox) => (e.startsWith("https://www.gstatic.com/") ? { url: "data:text/javascript," + encodeURIComponent(falso), shortCircuit: true } : prox(e, c)),
  load: (u, c, prox) => (/\/firebase\/[\w-]+\.js$/.test(u) ? prox(u, { ...c, format: "module" }) : prox(u, c)),
});
const el = { style: {}, setAttribute() {} };
globalThis.document = { getElementById: () => el, createElement: () => el, body: { appendChild() {} } };
globalThis.location = { pathname: "/" };
const alvo = new EventTarget();
globalThis.addEventListener = alvo.addEventListener.bind(alvo); globalThis.dispatchEvent = alvo.dispatchEvent.bind(alvo);

const { criarSync, vigiar } = await import("../firebase/estacas.js");
const { ouvir } = await import("../../controles/firebase/controles.js");

// 1. segundo lançamento feito enquanto o primeiro ainda não foi confirmado: sai na hora e não se perde
const ap = (id) => ({ id, estacaId: "02|E1", etapa: "ESC", data: "2026-12-20" });
const vazio = { estacas: [], apontamentos: [], blocos: {}, ensaios: {}, itensGrupo: {}, interferencias: {}, equipamentos: {}, armacao: {} };
const sync = criarSync(vazio, { nivel: "campo" });
const p1 = sync.salvar({ ...vazio, apontamentos: [ap("a")] });
const p2 = sync.salvar({ ...vazio, apontamentos: [ap("a"), ap("b")] });
const grava = (c) => c.ops.filter((o) => o[0] === "update").map((o) => o[2]);
assert.deepEqual(fs.commits.map(grava), [["itens.a"], ["itens.b"]]);
sync.receber({ apontamentos: [ap("a"), ap("b")] });
assert.equal(await sync.salvar({ ...vazio, apontamentos: [ap("a"), ap("b")] }), 0);
fs.commits.forEach((c) => c.ok()); await p1; await p2;

// 2. recusado pelo servidor: avisa, e com o estado devolvido pelo ouvinte o lançamento pode ser refeito
const p3 = sync.salvar({ ...vazio, apontamentos: [ap("a"), ap("b"), ap("c")] });
fs.commits.at(-1).falha(new Error("recusado")); await assert.rejects(p3, /recusado/);
sync.receber({ apontamentos: [ap("a"), ap("b")] });
const p4 = sync.salvar({ ...vazio, apontamentos: [ap("a"), ap("b"), ap("c")] });
assert.deepEqual(grava(fs.commits.at(-1)), ["itens.c"]); fs.commits.at(-1).ok(); await p4;

// texto interno: grava no documento do segmento e, ao mudar um antigo, tira do documento único
const comObs = (o) => ({ ...vazio, apontamentos: [{ ...ap("a"), obs: o }] }), s2 = criarSync(vazio, { nivel: "campo" });
const interno = () => fs.commits.at(-1).ops.filter((o) => o[0] === "update" && o[1].includes("/interno/")).map((o) => [o[1].split("/").at(-1), o[2], !!o[3]]);
for (const [o, esperado] of [["x", [["apontamentos-02", "itens.a", true]]], ["y", [["apontamentos-02", "itens.a", true], ["apontamentos", "itens.a", false]]]]) {
  const pr = s2.salvar(comObs(o)); assert.deepEqual(interno(), esperado); fs.commits.at(-1).ok(); await pr;
}

// a leitura junta o documento antigo com os dos segmentos (o do segmento vale)
{ const n = fs.ouvintes.length, lido = vigiar({ interno: true });
  const doc_ = (id, d) => ({ id, exists: () => true, data: () => d, metadata: {} }), col_ = (...docs) => ({ metadata: {}, docs, empty: !docs.length });
  const [controle, cadastro, apont, campo, interno_] = fs.ouvintes.slice(n).map((o) => o.cb);
  controle(doc_("estacas", {})); cadastro(col_()); campo(col_());
  apont(col_(doc_("02", { itens: { a: ap("a"), b: ap("b") } })));
  interno_(col_(doc_("apontamentos", { itens: { a: { obs: "velha" }, b: { obs: "antiga" } } }), doc_("apontamentos-02", { itens: { a: { obs: "nova" } } })));
  assert.deepEqual((await lido).estado.apontamentos.map((x) => x.obs), ["nova", "antiga"]); }

// 3. sem conexão, "vazio" do cache não é repassado; a resposta do servidor é
let recebidos = 0, avisos = 0; addEventListener("sem-conexao", () => avisos++);
ouvir({}, () => recebidos++);
const { cb } = fs.ouvintes.at(-1), col = (n, fromCache) => ({ metadata: { fromCache }, docs: Array(n), empty: !n, docChanges: () => Array(n) });
cb(col(0, true)); assert.deepEqual([recebidos, avisos], [0, 1]); assert.match(el.textContent, /Sem conexão/);
cb(col(2, false)); assert.equal(recebidos, 1); assert.equal(el.hidden, true);
cb(col(0, true)); assert.equal(recebidos, 1);                 // só mudou o estado da conexão
console.log("ok");
