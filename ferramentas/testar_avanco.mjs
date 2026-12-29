// Confere o avanço físico das estacas (js/app.js): realizado e previsto com os mesmos pesos do cronograma.
// Uso: node ferramentas/testar_avanco.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// app.js é um script de página: aproveita só os trechos do cálculo
const js = readFileSync(new URL("../js/app.js", import.meta.url), "utf8").replace(/\r/g, "");
const corta = (a, b) => { const i = js.indexOf(a), j = js.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return js.slice(i, j); };
const trecho = corta("const pesoAvanco =", "function renderPainel()") + corta("function previstoPond(", "// planta em SVG");
const G = { arrasamento: { id: "ARR", peso: 60, c: 0 }, extras: [{ id: "PC", peso: 40, c: 0 }] };
const S = { estacas: ["a", "b"].map((id) => ({ id })), itensGrupo: {} }, C = { statusEst: {}, blocos: {} };
const PESO = new Map(S.estacas.map((e) => [e.id, { grupo: "g", pesoAv: 50 }])), GRUPOS = new Map([["g", G]]);
const frac = (l) => l.reduce((s, o) => s + o.peso * o.c, 0) / l.reduce((s, o) => s + o.peso, 0);
const { avancoPond, previstoPond } = new Function("S", "C", "PESO", "GRUPOS", "fracAtividades", "tipoChave", "difDias", `${trecho}; return { avancoPond, previstoPond };`)(S, C, PESO, GRUPOS, frac, () => "", () => 0);
const estado = (a, b, pc) => { C.statusEst = { a: { arrConcl: a, pct: 6 / 7 }, b: { arrConcl: b, pct: 6 / 7 } }; S.itensGrupo = pc ? { PC: { data: "2026-12-01" } } : {}; return avancoPond(S.estacas); };
const igual = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, `${x} ≠ ${y}`);
igual(estado(false, false, false), 0);       // 6 de 7 etapas sem arrasar: ainda não conta
igual(estado(true, false, false), 0.3);      // uma de duas arrasada: metade do peso do arrasamento
igual(estado(true, true, false), 0.6);
igual(estado(true, true, true), 1);          // com a prova de carga: o grupo inteiro
// atividades iguais no P6 dão previsto igual ao realizado
G.arrasamento.c = 0.5; igual(previstoPond(S.estacas, "", "bl"), estado(true, false, false));
G.arrasamento.c = 1; G.extras[0].c = 1; igual(previstoPond(S.estacas, "", "bl"), estado(true, true, true));

// produtividade: quem não informou horário não entra na divisão
const { produtividade } = new Function(`${corta("function produtividade(", "/* ===================== PLANTA")}; return { produtividade };`)();
const p = produtividade([{ id: 1, estacaId: "a", concluida: true }, { id: 2, estacaId: "b", concluida: true }],
  { 1: { metros: 11.7, horas: 10 }, 2: { metros: 12, horas: null } });
igual(p.mh, 1.17); igual(p.metros, 23.7); igual(p.hEstaca, 10); assert.equal(p.nHora, 1);
assert.equal(produtividade([{ id: 2, estacaId: "b" }], { 2: { metros: 12, horas: null } }).mh, null);
// conclusão lançada sem horário fecha o dia da etapa: o trabalho da manhã continua valendo
const { emOrdem } = new Function(`${corta("const ETAPAS =", "const etapaCronograma")}${corta("const ordemEt =", "// metros, horas e produtividade de cada")}; return { emOrdem };`)();
const ap = (id, etapa, hi, criadoEm, concluida, data = "2026-12-20") => ({ id, etapa, hi, criadoEm, concluida, data }), ordem = (...l) => emOrdem(l).map((a) => a.id).join("");
assert.equal(ordem(ap("t", "M1", "", "2", true), ap("m", "M1", "08:00", "1")), "mt");
assert.equal(ordem(ap("t", "M1", "", "1", true), ap("m", "M1", "08:00", "2")), "mt");                       // manhã lançada depois
assert.equal(ordem(ap("p", "M3", "14:00", "3"), ap("t", "M1", "", "2", true), ap("m", "M1", "08:00", "1")), "mtp");   // a etapa seguinte continua depois
assert.equal(ordem(ap("b", "M1", "", "2"), ap("a", "M1", "08:00", "1"), ap("c", "M1", "13:00", "3")), "abc");
assert.equal(ordem(ap("b", "M1", "", "1", true), ap("a", "M1", "23:00", "2", false, "2026-12-19")), "ab");
// projeção do plano de ataque: só as metálicas fora do plano ainda não concretadas, e nunca antes de hoje
const projetar = (hj) => new Function(`${corta("const diaUtil =", "// Cronograma: estacas")}${corta("function janelasPlanoAtaque(", "// Janelas de execução por estaca")}
  const dia = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10), somaDias = dia, difDias = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const segundaDe = (d) => dia(d, -((new Date(d).getUTCDay() + 6) % 7)), hoje = () => "${hj}", janelaSemana = () => ["2026-11-02", "2026-11-07"];
  const produtividadePlano = () => ({ porN: {}, ultima: 1, ultimaN: 1, taxa: () => 6 }), ordNome = (a, b) => a.id < b.id ? -1 : 1, ordSeg = () => 0;
  const S = { planoAtaque: { inicio: "2026-11-02", itens: [{ id: "A", semana: "1" }] }, estacas: ["A", "B", "C"].map((id) => ({ id, tipo: "METALICA" })) };
  const C = { statusEst: { B: { dataExec: "2026-11-10" } } };
  return janelasPlanoAtaque(new Map());`)();
assert.deepEqual([...projetar("2026-12-28").keys()], ["A", "C"]);
assert.deepEqual([projetar("2026-12-28").get("C").ini, projetar("2026-12-28").get("C").sem], ["2027-01-04", "10"]);
assert.deepEqual([projetar("2026-11-05").get("C").ini, projetar("2026-11-05").get("C").sem], ["2026-11-09", "2"]);
console.log("ok");
