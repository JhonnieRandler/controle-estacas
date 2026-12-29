// Confere a tela de apontamentos (js/lancar.js): números, dias seguidos, gravação, desfazer e leitura de mensagens.
// Uso: node ferramentas/testar_lancar.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const le = (f) => readFileSync(new URL(`../js/${f}`, import.meta.url), "utf8").replace(/\r/g, "");
const app = le("app.js"), corta = (a, b) => { const i = app.indexOf(a), j = app.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return app.slice(i, j); };
// página de mentira: qualquer elemento aceita qualquer coisa
const el = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => "" : k === "open" || k === "hidden" ? false : t[k] ?? el(), set: (t, k, v) => (t[k] = v, true), apply: () => el() });
const monta = (perm) => new Function("$", "document", "matchMedia", "requestAnimationFrame", "localStorage", "perm", `
  const HJ = "2026-12-28", hoje = () => HJ, somaDias = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10), CURA_DIAS = 3;
  const minutos = (a, b) => { if (!a || !b) return null; const m = (t) => +t.slice(0, 2) * 60 + +t.slice(3), d = m(b) - m(a); return d < 0 ? d + 1440 : d; };
  let n = 0; const uid = () => "n" + ++n, esc = String, abaAtual = "";
  const ET_CONC = new Set(["R4", "M5"]), CAMPO = perm === "campo", CONCRETA = perm !== "nada", podeEt = (k) => CAMPO || CONCRETA && ET_CONC.has(k);
  ${corta("const ETAPAS =", "const etapaCronograma")}${corta("const ETAPA_PLANO =", "// Associação estaca")}
  const etapasDe = (e) => ETAPAS[e.tipo], estacaPorId = (id) => S.estacas.find((e) => e.id === id), nomeEquip = (a) => S.equipamentos[a.equipamentoId]?.nome || a.equipamento || "", VX = {}, abrirFicha = () => {};
  const est = (estaca, tipo) => ({ id: "01A|" + estaca, estaca, tipo, segmento: "01A", cota_arrasamento_m: tipo === "RAIZ" ? 1.4 : 1.7, cota_pe_camisa_m: tipo === "RAIZ" ? -15 : -19.9, cota_pe_pino_m: -27, vol_total: 3.05, diametro_mm: 1016 });
  const S = { equipamentos: { p1: { nome: "Perfuratriz 01", tipo: "RAIZ" }, b: { nome: "Bartira", tipo: "METALICA" } }, interferencias: {}, apontamentos: [
    { id: "x1", estacaId: "01A|B1-7", etapa: "R1", data: "2026-12-16", cota: -14.18, concluida: true, equipamentoId: "p1", equipe: "A", obs: "antiga", criadoEm: "1" }],
    estacas: [est("B1-7", "RAIZ"), est("B2-1", "RAIZ"), est("B2-2", "RAIZ"), est("0-A", "METALICA")] };
  ${corta("function produtividade(", "/* ===================== PLANTA")}${corta("const ordemEt =", "function calcular(")}
  const calc = () => ({ res: Object.assign({}, ...S.estacas.map((e) => contasEstaca(e, emOrdem(S.apontamentos.filter((a) => a.estacaId === e.id))))),
    statusEst: Object.fromEntries(S.estacas.map((e) => { const l = S.apontamentos.filter((a) => a.estacaId === e.id); return [e.id, { concl: new Set(l.filter((a) => a.concluida).map((a) => a.etapa)), iniciadas: new Set(l.map((a) => a.etapa)) }]; })) });
  let C = calc(); const render = () => { C = calc(); }, salvar = () => Promise.resolve(1);
  ${le("lancar.js").replace("return {lista, abrir, bloco, aviso, fundo};", "return {ler, txt, vazio, maisUmDia, registros, grava, lerMensagem, confere, bloco, comoAp, S, C: () => C};")}
  return AP;`)(el, el(), () => ({ matches: false }), () => {}, {}, perm);
const T = monta("campo"), R = "01A|B2-2", M = "01A|0-A";

// números
assert.deepEqual(["1418", "-14,18", "−14,18", "+150", "1,7", "9", ""].map((x) => T.ler("cota", x)), [-14.18, -14.18, -14.18, 1.5, -1.7, -9, null]);
assert.deepEqual([T.ler("volume", "5,5"), T.ler("volume", "7")], [5.5, 7]);
assert.ok([T.ler("volume", "-2"), T.ler("cota", "1,2,3"), T.ler("cota", "abc")].every(Number.isNaN));
assert.deepEqual([T.txt("cota", -14.18), T.txt("cota", 1.5), T.txt("volume", 7)], ["−14,18", "+1,50", "7,0"]);

// dois dias na mesma etapa: o segundo parte da cota do primeiro e só ele conclui
let f = T.vazio(M, "2026-12-28"), l = f.ln[0]; Object.assign(l, { s: "c", v: "1000" }); T.maisUmDia(f.ln, 0); f.ln[1].v = "1990";
assert.deepEqual(f.ln.slice(0, 2).map((x) => [x.k, x.s, x.dt]), [["M1", "p", "2026-12-27"], ["M1", "c", "2026-12-28"]]);
let r = T.registros(f), g = T.grava(r.novos, r.trocados, []);
assert.deepEqual(r.novos.map((a) => [a.cota, a.concluida, a.equipamentoId, a.volume]), [[-10, false, "", null], [-19.9, true, "", null]].map(([c, ok, , v]) => [c, ok, undefined, v]));
assert.deepEqual(r.novos.map((a) => T.C().res[a.id].metros), [11.7, 9.9]);
assert.equal(new Set(r.novos.map((a) => a.id)).size, 2);
// desfazer tira só o que entrou: o que outra pessoa lançou nesse meio-tempo fica
T.S.apontamentos.push({ id: "outro", estacaId: R, etapa: "R1", data: "2026-12-28", concluida: false }); g.desfaz();
assert.deepEqual(T.S.apontamentos.map((a) => a.id), ["x1", "outro"]);

// editar muda só o que foi mexido: equipamento, equipe e observação antigos ficam
f = T.vazio("01A|B1-7", "2026-12-28"); f.ln = [{ u: "x1", k: "R1", s: "c", dt: "2026-12-16", v: "1500", hi: "", hf: "", ci: "" }];
r = T.registros(f); assert.deepEqual([r.novos.length, r.trocados[0][1].cota, r.trocados[0][1].equipe, r.trocados[0][1].obs, r.trocados[0][1].equipamentoId, r.trocados[0][1].criadoEm], [0, -15, "A", "antiga", "p1", "1"]);
g = T.grava([], r.trocados, []); assert.equal(T.S.apontamentos[0].cota, -15); g.desfaz(); assert.equal(T.S.apontamentos[0].cota, -14.18);
// etapa concluída por outra pessoa enquanto o rascunho esperava: sai do rascunho e avisa
f = T.vazio(R, "2026-12-28"); f.ln[0].s = "c"; T.S.apontamentos[1].concluida = true; T.grava([], [], []); assert.equal(T.confere(f), false); assert.ok(!f.ln.some((x) => x.k === "R1"));
T.S.apontamentos.pop(); T.grava([], [], []);

// permissões: quem só lança concretagem recebe só ela; quem só consulta não recebe botões
assert.deepEqual(monta("conc").vazio(R, "2026-12-28").ln.map((x) => x.k), ["R4"]);
assert.ok(!monta("nada").bloco("01A|B1-7").includes("<button")); assert.ok(T.bloco("01A|B1-7").includes('data-ed="x1"'));

// mensagens
const msg = (t) => { const { r, msg } = T.lerMensagem(t); return [r.map((f) => f.e.slice(4) + ":" + f.ln.filter((x) => x.s).map((x) => x.k + x.s + (x.v && "=" + x.v)).join(" ")).join(" | "), msg.join(" ")]; };
assert.equal(msg("Injeção da B2-2 5,5m3")[0], "B2-2:R1c R2c R3c R4c=5,5");
assert.equal(msg("27/12\nB2-2 camisa 14,18 folhelho 26,58\nB2-1 terminou a camisa em 14,05")[0], "B2-2:R1c=−14,18 R2c=−26,58 | B2-1:R1c=−14,05");
assert.match(msg("Falta a injeção da B2-2")[1], /ainda falta/); assert.equal(msg("Iniciou camisa da B2-2")[0], "B2-2:R1p");
assert.equal(msg("Camisa da B1-7")[0], ""); assert.match(msg("Camisa da B1-7")[1], /já lançada em 16\/12/);
assert.equal(msg("0-A cravação 19,90")[0], "0-A:M1c=−19,90"); assert.match(msg("bom dia")[1], /Não achei/); assert.match(msg("B9-9 injeção")[1], /não existe/);
console.log("ok");
