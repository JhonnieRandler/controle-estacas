// Confere os tramos de armação (js/tramos.js), as etapas do bloco e a etapa de cada estaca nele (js/app.js).
// Uso: node ferramentas/testar_tramos.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const le = (f) => readFileSync(new URL(`../js/${f}`, import.meta.url), "utf8").replace(/\r/g, "");
const app = le("app.js"), corta = (a, b) => { const i = app.indexOf(a), j = app.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return app.slice(i, j); };
const el = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => "" : k === "open" ? false : t[k] ?? el(), set: (t, k, v) => (t[k] = v, true), apply: () => el() });
const window = {}; for (const f of ["cadastro", "projetos", "fundo"]) new Function("window", le(`dados/${f}.js`))(window);
const T = new Function("$", "document", "localStorage", "window", `
  const HJ = "2026-12-28", hoje = () => HJ, somaDias = (d) => d, esc = String, fmtData = String, abaAtual = "", CAMPO = true, INTERNO = true, CURA_DIAS = 3, PAL_TEMA = {};
  const nomeSegmento = String, tipoNome = (e) => e.tipo, tipoChave = (e) => e.tipo, estacaPorId = (id) => S.estacas.find((e) => e.id === id), AP = {}, render = () => {}, salvar = () => Promise.resolve(1);
  ${corta("const ETAPAS =", "const etapaCronograma")}${corta("const ETAPAS_BLOCO =", "const NOME_ATIV_RAIZ")}
  const etapasDe = (e) => ETAPAS[e.tipo];
  const S = { armacao: {}, blocos: {}, estacas: [{ id: "01A|B2-2", estaca: "B2-2", tipo: "RAIZ", segmento: "01A", bloco_eixo: "B2" }] }, C = { statusEst: { "01A|B2-2": { concl: new Set() } } };
  ${corta("const PRODUCAO =", "// página aberta de um dia")}${corta("function etapaBloco(", "// o botão vira")}
  ${le("tramos.js").replace("return {lista, abrir, gaiola, texto};", "return {tramosDe, projetoDe, ler, muda, aplica, valor, texto, P: () => P, S, C, arm, etapaBloco};")}
  return AR;`)(el, el(), {}, window);
const id = "01A|B2-2";
assert.deepEqual(["12,5", "9", "", "9.05"].map(T.ler), [12.5, 9, null, 9.05]); assert.ok(["0", "-3", "abc", "120"].every((x) => Number.isNaN(T.ler(x))));
assert.deepEqual([T.arm(id).t, T.arm(id).estado], [[12, 12, 9], "nada"]);
// marcar e desmarcar antes de salvar não deixa pendência
T.muda(id, 0, { m: "2026-12-27" }); T.muda(id, 0, { m: "" }); assert.deepEqual(T.P(), {});
// tramo montado e maior que o projeto; desfazer volta só o que mudou, mesmo que outra pessoa tenha lançado outro tramo
T.muda(id, 0, { m: "2026-12-27" }); T.muda(id, 2, { c: 10.5 });
const volta = T.aplica(id, T.P()[id]);
assert.deepEqual([T.arm(id).t, T.arm(id).np, T.arm(id).estado], [[12, 12, 10.5], 1, "parcial"]);
T.S.armacao[id].t[1].m = "2026-12-28"; T.aplica(id, volta);
assert.deepEqual([T.arm(id).t, T.arm(id).prontos], [[12, 12, 9], [false, true, false]]);
T.aplica(id, { 1: { m: "" } }); assert.equal(T.S.armacao[id], undefined);
// registro antigo, com a data da espera (e): continua lá
T.S.armacao[id] = { t: [{ m: "2026-12-19", e: "2026-12-19" }] }; T.aplica(id, { 1: { m: "2026-12-20" } }); assert.equal(T.S.armacao[id].t[0].e, "2026-12-19");
for (const k of [1, 2]) T.aplica(id, { [k]: { m: "2026-12-20" } }); assert.equal(T.arm(id).estado, "pronta");
// etapas do bloco: travada diz o que falta; liberada tem botão; feita mostra a data
const b = { chave: "01A|B2", n: 10, nExec: 8, liberacao: null, datas: {} }, e = (x, y) => T.etapaBloco({ ...b, ...x }, y);
assert.match(e({}, "ARR"), /Falta injetar 2 estacas/); assert.match(e({ nExec: 10, liberacao: "2026-12-30" }, "ARR"), /em cura até/); assert.match(e({ nExec: 10, liberacao: "2026-12-28" }, "ARR"), /<button.*Informar data/);
assert.match(e({}, "FORMA"), /Depois do arrasamento/); assert.match(e({ datas: { ARR: "2026-12-28" } }, "FORMA"), /<button/); assert.match(e({ datas: { ARR: "2026-12-28" } }, "ARR"), /✓ 2026-12-28/);
// etapa da estaca na tabela do bloco: vale a mais avançada, com a armação ao lado
const etapaMini = new Function("return {" + corta("etapaMini([", "legendaMini(minis){").trimEnd().replace(/,$/, "") + "}.etapaMini")();
const p = (r1, r2, r3, np, r4) => etapaMini([r1, r2, r3, r4].map((x, i) => ({ ok: x === 2, ini: x > 0, ...(i === 2 ? { arm: { np, n: 3 } } : {}) })));
assert.deepEqual([p(0, 0, 0, 0, 0), p(0, 0, 0, 2, 0), p(1, 0, 0, 3, 0), p(2, 0, 0, 0, 0), p(2, 1, 0, 0, 0), p(2, 2, 2, 3, 0), p(2, 2, 2, 3, 2)],
  ["", "Armação 2 de 3 tramos", "Perfurando com camisa, armação 3 de 3 tramos", "Camisa pronta", "Perfurando o folhelho", "Perfurada, armação instalada", ""]);
// armação de projeto: toda estaca do cadastro tem uma folha, e só uma; a sobra (espera e emendas) segue a quantidade de tramos
const PJ = window.ESTACAS_PROJ, cad = window.ESTACAS_SEED_CSV.trim().split("\n").slice(1).map((l) => l.split(";"));
for (const [segmento, estaca, tipo, , bloco_eixo, , , arr, , , pe] of cad) {
  const r = T.tramosDe({ id: segmento + "|" + estaca, segmento, estaca, tipo, bloco_eixo }), sobra = r.t.reduce((a, b) => a + b) - (arr - pe);
  assert.ok(!r.estimado && PJ.liberacao[r.doc.slice(0, 9)], estaca); assert.ok(r.t.length === 3 ? sobra > 4.5 && sobra < 5.2 : sobra > 5.9 && sobra < 6.5, `${segmento} ${estaca} ${sobra}`);
  assert.equal(PJ.tramos.filter((x) => x.seg === segmento && x.estacas?.includes(estaca)).length, tipo === "RAIZ" ? 0 : 1, estaca);
}
// todo bloco de estacas raiz tem a lista de desenhos dele
for (const k of new Set(cad.filter((l) => l[2] === "RAIZ").map((l) => l[0] + "|" + l[4]))) assert.ok(PJ.liberacao[k]?.length, k);
// contorno da laje (ferramentas/gerar_laje.py): cada estaca cai dentro do próprio segmento, com o raio dela
const { E0, N0, laje } = window.FUNDO_CAIS, foraDe = (P, x, y) => { let d = 1e9, dentro = false;
  P.forEach(([x1, y1], i) => { const [x2, y2] = P[(i + 1) % P.length], u = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
    d = Math.min(d, Math.hypot(x - x1 - u * (x2 - x1), y - y1 - u * (y2 - y1))); if ((y1 > y) !== (y2 > y) && x < x1 + (y - y1) * (x2 - x1) / (y2 - y1)) dentro = !dentro; });
  return dentro ? d : -d; };
const folgas = cad.map((l) => [foraDe(laje[l[0]], l[5] - E0, l[6] - N0), l[0] + " " + l[1]]).sort((a, b) => a[0] - b[0]);
if (process.argv[2] === "-v") console.log(folgas.slice(0, 12));
assert.ok(folgas[0][0] > .2, folgas[0].join());
// o Painel Gerencial lê o arquivo como JSON
assert.deepEqual(JSON.parse(le("dados/projetos.js").split("window.ESTACAS_PROJ = ")[1].trim().replace(/;$/, "")), PJ);
// cor por projeto: sem nada publicado; só a cor; com os desenhos
const e49 = { id: "01B|3-A", segmento: "01B", estaca: "3-A", tipo: "METALICA" };
assert.equal(T.projetoDe(e49).sit, "SEM DADO"); window.FB = { cores: { "DWG-00049": "LIBERADO" } }; assert.deepEqual(T.projetoDe(e49), { sit: "LIBERADO", docs: [] });
console.log("ok");
