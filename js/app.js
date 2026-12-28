"use strict";
/* Controle de Estacas — lógica do app. Os dados chegam do Firebase por js/iniciar.js (window.FB_DADOS) e as
   gravações vão para lá pela função salvar() (firebase/estacas.js grava só o que mudou). */
const FBD = window.FB_DADOS || {};
// modo de acesso (definido em js/iniciar.js pelo papel do usuário; quem barra de verdade são as regras do Firestore)
const MODO = document.body.dataset.modo || "leitura";
const EDITOR = MODO === "edicao";          // administrador: edita tudo (cadastro, planos, equipamentos, backup)
const VE_CRON = EDITOR || MODO === "cronograma";   // gestão: vê a tendência e o planejamento
const CAMPO = document.body.dataset.lancaEst === "1";   // lança apontamentos, interferências, blocos e contraventamento
const ET_CONC = new Set(["R4", "M5"]);                    // injeção de argamassa e concretagem
// quem tem só a marcação Concretagem lança e corrige apenas essas etapas
const CONCRETA = CAMPO || document.body.dataset.lancaConc === "1";
const podeEt = et => CAMPO || (CONCRETA && ET_CONC.has(et));
const INTERNO = MODO !== "leitura";        // qualquer perfil com login: vê observações e equipe
/* ===================== CONFIGURAÇÃO ===================== */
// Etapas de execução por tipo de estaca. Edite aqui se a sequência da obra for diferente.
// medida: 'cota' (registra cota atingida -> metros), 'volume' (m³), 'nenhuma'
// A etapa marcada com "cronograma:true" é a que o cronograma usa para creditar o peso (Arrasamento das metálicas).
// Estacas raiz: a estaca termina na injeção de argamassa (R4); o arrasamento é feito no BLOCO inteiro (ETAPAS_BLOCO).
const ETAPAS = {
  RAIZ: [
    {id:"R1", nome:"Perfuração revestida (camisa Ø410)", medida:"cota", ref:"arrasamento", alvo:"cota_pe_camisa_m"},
    {id:"R2", nome:"Perfuração no folhelho (Ø350)",      medida:"cota", ref:"pe_camisa",   alvo:"cota_pe_pino_m"},
    {id:"R3", nome:"Instalação da armação",               medida:"nenhuma"},
    {id:"R4", nome:"Injeção de argamassa (concretagem)", medida:"volume", alvo:"vol_total"}
  ],
  METALICA: [
    {id:"M1", nome:"Transporte e cravação da camisa",    medida:"cota", ref:"arrasamento", alvo:"cota_pe_camisa_m"},
    {id:"MC", nome:"Instalação do contraventamento",      medida:"nenhuma"},
    {id:"M2", nome:"Escavação interna da camisa",        medida:"cota", ref:"arrasamento", alvo:"cota_pe_camisa_m"},
    {id:"M3", nome:"Execução do pino em rocha",          medida:"cota", ref:"pe_camisa",   alvo:"cota_pe_pino_m"},
    {id:"M4", nome:"Instalação da armação",               medida:"nenhuma"},
    {id:"M5", nome:"Concretagem (estaca + pino)",         medida:"volume", alvo:"vol_total"},
    {id:"MA", nome:"Arrasamento",                         medida:"nenhuma", cronograma:true}
  ]
};
const etapaCronograma = tipo => ETAPAS[tipo].find(t=>t.cronograma);
// Campanha de provas de carga (DWG-00273 a 00276, rev. 00): tag -> estaca. Não pesa no avanço; o peso das
// provas segue nas atividades do cronograma (P6), lançadas à parte.
const ENSAIOS = Object.entries({
  "01A": {PCE1:"0-D2", PDA01:"2-G", PDA01Rz:"B2-6"},
  "01B": {PDA02:"6-B", PDA03:"6-F", PDA04:"10-C", PDA05:"10-G", PDA06:"15-B", PDA07:"15-F", PDA08:"20-C", PDA09:"20-G"},
  "02": {PCE2:"39-D", PDA10:"25-B", PDA11:"25-F", PDA12:"30-B", PDA13:"30-G", PDA14:"35-C", PDA15:"35-F", PDA16:"39-B",
    PDA17:"39-G", PDA18:"43-C", PDA19:"43-G", PDA20:"46-D", PDA21:"46-G"},
  "03": {PDA22:"49-C", PDA23:"49-F", PDA24:"53-E"},
}).flatMap(([sg, m])=>Object.entries(m).map(([tag, est])=>({tag, estacaId: sg+"|"+est, segmento: sg,
  tipo: tag.startsWith("PCE") ? "PCE" : "PDA", doc: {"01A":"DWG-00273","01B":"DWG-00274","02":"DWG-00275","03":"DWG-00276"}[sg]})));
const ENSAIO_NOME = {PDA: "Prova de carga dinâmica", PCE: "Prova de carga estática"};
const ensaiosDe = id => ENSAIOS.filter(x=>x.estacaId===id);
// o ensaio só é feito com a estaca concretada (injeção R4 ou concretagem M5 concluída) e depois da cura
// (procedimento Arcos: mínimo de 10 dias, sugere 14); a data não pode ser anterior à concretagem
const concretadaEm = id => S.apontamentos.filter(a=>a.estacaId===id && ET_CONC.has(a.etapa) && a.concluida).map(a=>a.data).sort()[0] || null;
const inpEnsaio = x => { const c = concretadaEm(x.estacaId), v = S.ensaios[x.tag]?.data || "";
  return `<input type="date" data-ensaio="${x.tag}" value="${esc(v)}" ${c ? `min="${esc(c)}"` : ""} ${CAMPO && (c || v) ? "" : "disabled"}
    title="${c ? `Estaca concretada em ${fmtData(c)}; o ensaio pede cura mínima de 10 dias` : "Libera depois da concretagem da estaca"}">`; };
// Cura automática: CURA_DIAS dias após a conclusão da injeção da estaca e da concretagem do bloco
const CURA_DIAS = 3;
// Etapas do bloco das estacas raiz, lançadas por bloco (aba Estacas). Pesos: atividades do grupo no cronograma.
const ETAPAS_BLOCO = [
  {id:"ARR",        nome:"Arrasamento e ensaios"},
  {id:"FORMA",      nome:"Aplicação da forma"},
  {id:"ARMCONC",    nome:"Armadura e concretagem"},
  {id:"CURA_BLOCO", nome:`Cura do concreto do bloco (${CURA_DIAS} dias, automática)`, auto:true}];
const NOME_ATIV_RAIZ = {EXEC:"Perfuração, armadura e injeção das estacas", CURA_EST:`Cura da argamassa das estacas (${CURA_DIAS} dias)`,
  ARR:"Arrasamento e ensaios", FORMA:"Aplicação da forma do bloco", ARMCONC:"Armadura e concretagem do bloco", CURA_BLOCO:"Cura do concreto do bloco"};
// Diâmetro do pino/trecho no folhelho (mm) por diâmetro da camisa — usado no 3D
const DIAM_PINO = {410:350, 1016:900, 1219:1100};
const STORE_KEY = "avanco_estacas_v1";
const SEED_VERSAO = 4;
// Plano de ação (sequência de execução das estacas raiz por equipamento). Substituível pela aba Dados.
const PLANO_SEED = null;           // planos ficam no Firebase (restritos a quem vê o cronograma)
// Plano de ataque das metálicas (semanas), extraído do PDF WSF3_PLANO_ATAQUE_REV00. Substituível pela aba Simulação.
const PLANO_ATAQUE_SEED = FBD.planoAtaqueRev00 || null;   // plano de ataque original (PDF REV00), no Firebase
const ETAPA_PLANO = {RAIZ: "R4", METALICA: "M5"};   // etapa que caracteriza a estaca "executada" no plano
// Associação estaca × cronograma (extrato 14-11-2026). Gerado a partir do cronograma; ver dados/analise_cronograma_estacas.xlsx
const CRONO = FBD.crono || null;   // cronograma completo (quem vê o cronograma) ou resumo público — vem do Firebase
// Cadastro: 01A = projeto executivo (DWG-00008-A); 01B, 02, 03, 04 = projeto básico (DWG-00006 a 00009),
// com coordenadas extraídas da planta e cotas estimadas a partir das estacas típicas do 01A.
const SEED_CSV = window.ESTACAS_SEED_CSV || "segmento;estaca\n";   // js/dados/cadastro.js

/* ===================== UTILITÁRIOS ===================== */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const num = v => { if (v === "" || v == null) return null; const n = Number(String(v).replace(",", ".").replace(/^\s*[−–]/, "-")); return Number.isFinite(n) ? n : null; };
const fmt = (v, d = 2) => v == null || !Number.isFinite(v) ? "–" : v.toLocaleString("pt-BR", {minimumFractionDigits:d, maximumFractionDigits:d});
// vai para innerHTML: o texto vem do banco e é tratado aqui
const fmtData = s => s ? esc(String(s).split("-").reverse().join("/")) : "";
const hoje = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset()*6e4).toISOString().slice(0,10); };
function toast(msg){ const t=$("#toast"); (document.querySelector("dialog[open]") || document.body).append(t); t.textContent=msg; t.classList.add("on"); clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove("on"),2400); }
function download(name, blob){ const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=name; document.body.appendChild(a); a.click(); setTimeout(()=>{URL.revokeObjectURL(a.href); a.remove();},500); }
function minutos(hi, hf){
  if(!hi || !hf) return null;
  const [a,b]=hi.split(":").map(Number), [c,d]=hf.split(":").map(Number);
  let m=(c*60+d)-(a*60+b); if(m<0) m+=1440; return m;
}
const ordSeg = (a,b) => a.localeCompare(b, "pt-BR", {numeric:true});

/* ===================== ESTADO ===================== */
function parseCSV(text, segmentoPadrao, docPadrao){
  const lines = text.replace(/\r/g,"").replace(/^﻿/,"").split("\n").filter(l=>l.trim());
  const head = lines[0].split(";").map(h=>h.trim());
  if (!head.includes("estaca")) throw new Error("coluna 'estaca' não encontrada");
  return lines.slice(1).map(l=>{
    const c=l.split(";"); const o={}; head.forEach((h,i)=>o[h]=(c[i]??"").trim());
    const seg = o.segmento || segmentoPadrao;
    if (!seg) throw new Error("segmento não informado para "+o.estaca);
    const tipo = (o.tipo||"").toUpperCase().startsWith("RAIZ") || o.diametro_mm==="410" ? "RAIZ" : "METALICA";
    const e = {
      id: seg+"|"+o.estaca, segmento: seg, estaca: o.estaca, tipo, diametro_mm: num(o.diametro_mm),
      bloco_eixo: o.bloco_eixo, coord_E: num(o.coord_E), coord_S: num(o.coord_S),
      cota_arrasamento_m: num(o.cota_arrasamento_m), cota_pe_camisa_m: num(o.cota_pe_camisa_m),
      cota_inicio_folhelho_m: num(o.cota_inicio_folhelho_m), cota_pe_pino_m: num(o.cota_pe_pino_m),
      comp_camisa_m: num(o.comp_camisa_m), comp_trecho_folhelho_m: num(o.comp_trecho_folhelho_m),
      volume_m3: num(o.volume_m3), volume_pino_m3: num(o.volume_pino_m3), comp_pino_m: num(o.comp_pino_m),
      carga_trabalho_kN: num(o.carga_trabalho_kN), documento: o.documento || docPadrao || "",
      fase_projeto: o.fase_projeto || "Executivo"
    };
    e.vol_total = +((e.volume_m3||0) + (e.volume_pino_m3||0)).toFixed(2);
    e.comp_total_m = e.cota_arrasamento_m!=null && e.cota_pe_pino_m!=null ? +(e.cota_arrasamento_m - e.cota_pe_pino_m).toFixed(2) : null;
    return e;
  });
}
const seedEstacas = () => parseCSV(SEED_CSV);
function novoEstado(){ return {versao:1, seedVersao: SEED_VERSAO, estacas: seedEstacas(), apontamentos: [], itensGrupo: {},
  plano: PLANO_SEED ? {...PLANO_SEED, importadoEm: new Date().toISOString()} : null}; }
// Estado: o que está no Firebase; sem cadastro publicado ainda, usa o cadastro original (js/dados/cadastro.js)
let S = FBD.estado ? {...FBD.estado} : novoEstado();
if (!S.estacas || !S.estacas.length) S.estacas = seedEstacas();
S.seedVersao = SEED_VERSAO;
S.apontamentos ||= []; S.armacao ||= {};
// Migração: estaca ainda de projeto básico no Firebase que já tem versão executiva no cadastro do arquivo
// (js/dados/cadastro.js) passa a usar a executiva. Os apontamentos ficam como estão (são ligados pelo id).
// Quem edita grava a troca no Firebase; para os demais ela vale só na tela até alguém que edita abrir o app.
{
  const basico = e => String(e.fase_projeto||"").startsWith("Básico");
  const exec = new Map(seedEstacas().filter(e=>!basico(e)).map(e=>[e.id, e]));
  let n = 0;
  // só as de projeto básico: a revisão executiva que está no Firebase (importada por CSV) prevalece sobre a do arquivo
  S.estacas = S.estacas.map(e=>{ const x = exec.get(e.id); if (x && basico(e)){ n++; return x; } return e; });
  if (n && EDITOR) setTimeout(()=>{ salvar(); toast(`Cadastro atualizado: ${n} estacas de projeto básico passaram para o executivo`); }, 600);
}
S.equipamentos ||= {};   // equipamentos cadastrados (aba Dados): {id: {nome, tipo, ativo}}
S.itensGrupo ||= {};   // provas de carga das metálicas: {atividadeId: {data}}
S.ensaios ||= {};      // provas de carga da campanha: {tag: {data}}
S.blocos ||= {};       // etapas dos blocos das estacas raiz: {"seg|bloco": {ARR, FORMA, ARMCONC}} (datas de conclusão)
{ // migração: arrasamento lançado por estaca raiz (RA) passa a ser do bloco
  const raizBloco = new Map(S.estacas.filter(e=>e.tipo==="RAIZ").map(e=>[e.id, e.segmento+"|"+e.bloco_eixo]));
  const ra = S.apontamentos.filter(a=>a.etapa==="RA" && raizBloco.has(a.estacaId));
  if (ra.length){
    const porBloco = new Map();
    for (const a of ra) if (a.concluida){ const k = raizBloco.get(a.estacaId); (porBloco.get(k) || porBloco.set(k, new Map()).get(k)).set(a.estacaId, a.data); }
    for (const [k, m] of porBloco){ const n = [...raizBloco.values()].filter(x=>x===k).length;
      if (m.size===n) (S.blocos[k] ||= {}).ARR ||= [...m.values()].sort().pop(); }
    S.apontamentos = S.apontamentos.filter(a=>!(a.etapa==="RA" && raizBloco.has(a.estacaId)));
  }
}
if (!S.plano && PLANO_SEED) S.plano = {...PLANO_SEED, importadoEm: new Date().toISOString()};

/* ===== Extrato do cronograma importado: substitui datas (e pesos, se houver) do extrato embutido, pelo ID da atividade ===== */
let CRONO_REF = FBD.cronoRef || "14/11";
// atividades do cronograma usadas pelas estacas (execução, arrasamento, extras e etapas dos blocos)
function idsCrono(){
  const s = new Set();
  for (const g of CRONO?.grupos || []) for (const o of [g.execucao, g.arrasamento, ...(g.extras||[]), ...(g.etapas||[])]) if (o?.id) s.add(o.id);
  return s;
}
// Cronograma comum do Painel Gerencial (P6 da semana) no formato do extrato importado, só com as atividades das estacas
function extratoP6(){
  const P = FBD.p6; if (!P?.ativ || !CRONO) return null;
  const ids = idsCrono(), ativ = {};
  for (const id of ids){ const a = P.ativ[id]; if (a) ativ[id] = {bi: a[0], bf: a[1], ti: a[2], tf: a[3], peso: a[4], cp: P.cp?.[id], ct: P.ct?.[id]}; }
  const n = Object.keys(ativ).length;
  return n ? {fonte: P.fonte, importadoEm: new Date(FBD.p6Em || Date.now()).toISOString(), dataRef: P.dataRef, temPeso: true, n, faltando: ids.size - n, ativ, p6: true} : null;
}
// só o cronograma compartilhado (não há mais importação de extrato aqui)
const EXTRATO = extratoP6();
function aplicarExtrato(){
  const X = EXTRATO; if (!X?.ativ || !CRONO) return;
  const A = X.ativ;
  const upd = (o, comInicio) => { const a = o && A[o.id]; if (!a) return false;
    if (comInicio && a.bi) o.bl_ini = a.bi; if (a.bf) o.bl_fim = a.bf;
    if (comInicio && a.ti) o.tend_ini = a.ti; if (a.tf) o.tend_fim = a.tf;
    if (a.cp) o.cp = a.cp; if (a.ct) o.ct = a.ct; return true; };
  const minD = l => l.filter(Boolean).sort()[0], maxD = l => l.filter(Boolean).sort().pop();
  for (const g of CRONO.grupos){
    const ex = g.execucao, ar = g.arrasamento, xs = g.extras || [];
    const mudou = [upd(ex, true), upd(ar, true), ...xs.map(x=>upd(x, false))].some(Boolean);
    if (mudou){
      g.bl_ini = minD([ex?.bl_ini, ar?.bl_ini]) || g.bl_ini;   g.tend_ini = minD([ex?.tend_ini, ar?.tend_ini]) || g.tend_ini;
      g.bl_fim = maxD([ex?.bl_fim, ar?.bl_fim, ...xs.map(x=>x.bl_fim)]) || g.bl_fim;
      g.tend_fim = maxD([ex?.tend_fim, ar?.tend_fim, ...xs.map(x=>x.tend_fim)]) || g.tend_fim;
    }
    // pesos: mantém a redistribuição feita para os grupos sem estacas (Expansão), escalando pelo novo peso original
    if (X.temPeso && g.peso_total > 0){
      const novo = (A[ar?.id]?.peso ?? ar.peso * (g.peso_original||g.peso_total)/g.peso_total) + xs.reduce((s, x)=>s + (A[x.id]?.peso ?? x.peso * (g.peso_original||g.peso_total)/g.peso_total), 0);
      const velho = (ar.peso + xs.reduce((s, x)=>s + x.peso, 0)) * (g.peso_original||g.peso_total)/g.peso_total;
      if (velho > 0 && Math.abs(novo - velho) > 0.5){ const k = novo/velho;
        g.peso_total *= k; ar.peso *= k; xs.forEach(x=>x.peso *= k); if (g.peso_original) g.peso_original *= k;
        (g.etapas||[]).forEach(et=>{ if (et.chave!=="ARR" && et.chave!=="CURA_BLOCO") et.peso *= k; }); }
    }
    // atividades dos blocos raiz (execução, curas, arrasamento, forma, armadura/concretagem)
    for (const et of g.etapas || []){
      upd(et, true);
      if (et.chave==="ARR"){ et.peso = ar.peso; et.bl_ini = ar.bl_ini; et.bl_fim = ar.bl_fim; et.tend_ini = ar.tend_ini; et.tend_fim = ar.tend_fim; }
      if (et.chave==="CURA_BLOCO"){ const x = xs.find(y=>y.id===et.id); if (x){ et.peso = x.peso; et.bl_fim = x.bl_fim; et.tend_fim = x.tend_fim; } }
      if (et.chave==="EXEC" && ex){ et.bl_ini = ex.bl_ini; et.bl_fim = ex.bl_fim; et.tend_ini = ex.tend_ini; et.tend_fim = ex.tend_fim; }
    }
  }
  CRONO_REF = X.dataRef ? fmtData(X.dataRef).slice(0, 5) : "importado";
}
aplicarExtrato();
const ROTULO_TD = `Tendência (cronograma ${CRONO_REF})`;

/* ===== Pesos do cronograma ===== */
const PESO = new Map();      // estacaId -> {grupo, peso, blIni, blFim, tdIni, tdFim, atividade}
const EXTRAS = [];           // itens de grupo medidos à parte
const GRUPOS = new Map();
let PESO_TOTAL = 0;
if (CRONO){
  for (const g of CRONO.grupos){
    GRUPOS.set(g.grupo, g);
    PESO_TOTAL += g.peso_total;
    const ex = g.execucao || {};
    // pesoAv: peso total do grupo no cronograma (estacas + cura do bloco / provas de carga) dividido igualmente
    // entre as estacas do grupo — é o peso usado no avanço físico do painel.
    // Só as estacas do tipo do grupo levam peso: no grupo 1470 (Ø1016 no P6) a 1-H passou a Ø1219 no executivo, e
    // o avanço do Ø1016 precisa ter o peso inteiro do grupo para bater com a curva do P6.
    const tp = id => { const e = S.estacas.find(x=>x.id===id); return e ? (e.tipo==="RAIZ" ? "RAIZ" : String(e.diametro_mm)) : null; };
    const cont = new Map(); for (const id of g.estacas) cont.set(tp(id), (cont.get(tp(id)) || 0) + 1);
    const tipoG = [...cont].sort((x, y)=>y[1]-x[1])[0]?.[0], n = cont.get(tipoG) || 0;
    for (const id of g.estacas){ const k = tp(id)===tipoG ? 1 : 0;
      PESO.set(id, {grupo: g.grupo, peso: n ? k*g.arrasamento.peso/n : 0, pesoAv: n ? k*g.peso_total/n : 0, atividade: g.arrasamento.id,
      blIni: g.arrasamento.bl_ini, blFim: g.arrasamento.bl_fim, tdIni: g.arrasamento.tend_ini, tdFim: g.arrasamento.tend_fim,
      // janela de execução das estacas do grupo: raiz = perfuração, armadura e injeção (a estaca termina na injeção);
      // metálicas = início da cravação até o arrasamento
      exBl: g.etapas && ex.bl_fim ? [ex.bl_ini, ex.bl_fim] : [ex.bl_ini || g.bl_ini, g.arrasamento.bl_fim],
      exTd: g.etapas && ex.tend_fim ? [ex.tend_ini, ex.tend_fim] : [ex.tend_ini || g.tend_ini, g.arrasamento.tend_fim]}); }
    if (!g.etapas) for (const x of g.extras) if (x.peso > 0) EXTRAS.push({...x, grupo: g.grupo, grupoNome: g.nome, segmento: (g.estacas[0]||"").split("|")[0],
      tipoItem: /prova/i.test(x.nome) ? "Prova de carga" : "Concretagem do bloco"});
  }
}
const segDoGrupo = g => (GRUPOS.get(g)?.estacas[0]||"").split("|")[0];
// migração: concretagem de bloco marcada antes como item de grupo (cura do bloco) passa para as etapas do bloco
if (CRONO) for (const g of CRONO.grupos){ const cb = (g.etapas||[]).find(x=>x.chave==="CURA_BLOCO");
  if (!cb || !S.itensGrupo[cb.id] || !g.estacas[0]) continue;
  const e0 = S.estacas.find(e=>e.id===g.estacas[0]), dt0 = S.itensGrupo[cb.id].data;
  if (e0){ const r = S.blocos[e0.segmento+"|"+e0.bloco_eixo] ||= {}; r.ARR ||= dt0; r.FORMA ||= dt0; r.ARMCONC ||= dt0; }
  delete S.itensGrupo[cb.id]; }
// Blocos das estacas raiz: "seg|bloco" -> {chave, segmento, nome, ids, grupo do cronograma}
const BLOCOS = new Map();
function montarBlocos(){
  BLOCOS.clear();
  for (const e of S.estacas){ if (e.tipo!=="RAIZ") continue; const k = e.segmento+"|"+e.bloco_eixo;
    const b = BLOCOS.get(k) || BLOCOS.set(k, {chave:k, segmento:e.segmento, nome:e.bloco_eixo, ids:[], grupo:null}).get(k);
    b.ids.push(e.id); const p = PESO.get(e.id); if (p && !b.grupo) b.grupo = GRUPOS.get(p.grupo); }
}

/* ===== Plano de ação ===== */
let PLANO = new Map(), PLANO_AVISOS = [];
const ehDiaUtil = iso => { const d = new Date(iso+"T12:00").getDay(); return d!==0 && d!==6; };
function processarPlano(){
  PLANO = new Map(); PLANO_AVISOS = [];
  if (!S.plano?.linhas?.length) return;
  const porNome = new Map();
  for (const e of S.estacas) if (e.tipo==="RAIZ" || e.tipo==="METALICA") (porNome.get(e.estaca) || porNome.set(e.estaca, []).get(e.estaca)).push(e);
  const norm = s => String(s).trim().toUpperCase().replace(/^(B\d+)-0*(\d+)$/, "$1-$2");
  const acha = nome => { const l = porNome.get(norm(nome)) || porNome.get(String(nome).trim()); return l && l.length===1 ? l[0] : (l||[]).find(e=>e.tipo==="RAIZ"); };
  const eqs = [...new Set(S.plano.linhas.map(l=>l.eq))];
  // 1ª passada: ocorrências por equipamento, com continuação em dias úteis sem estaca
  const ocorr = [];   // {eq, equipamento, nome, ini, fim}
  for (const eq of eqs){
    const ls = S.plano.linhas.filter(l=>l.eq===eq).sort((a,b)=>a.data.localeCompare(b.data));
    const ultimaComEstaca = ls.map(l=>!!l.estaca).lastIndexOf(true);
    let cur = null, parado = false;
    for (const [i, l] of ls.entries()){
      if (i > ultimaComEstaca) break;   // dias em branco depois da última estaca não estendem a última
      if (l.estaca){
        parado = false;
        if (cur && norm(cur.nome)===norm(l.estaca)) { cur.fim = l.data; continue; }
        cur = {eq, equipamento: l.equipamento, nome: l.estaca, ini: l.data, fim: l.data, obs: l.obs};
        ocorr.push(cur);
      } else if (l.obs && !/conclus/i.test(l.obs)) parado = true;   // feriado/parada: interrompe até a próxima estaca
      else if (cur && !parado && ehDiaUtil(l.data)) cur.fim = l.data;
    }
  }
  // 2ª passada: atribuição; repetição não consecutiva vira a estaca faltante do mesmo bloco (se houver só uma)
  const listadas = new Set(ocorr.map(o=>norm(o.nome)));
  let ordem = {};
  for (const o of ocorr){
    let e = acha(o.nome);
    if (!e){ PLANO_AVISOS.push(`${o.nome} (${fmtData(o.ini)}): estaca não encontrada no cadastro`); continue; }
    if (PLANO.has(e.id)){
      const bloco = e.bloco_eixo, falt = S.estacas.filter(x=>x.tipo==="RAIZ" && x.segmento===e.segmento && x.bloco_eixo===bloco && !listadas.has(norm(x.estaca)));
      if (falt.length===1){ PLANO_AVISOS.push(`${o.nome} repetida em ${fmtData(o.ini)}; assumida ${falt[0].estaca} (única estaca do bloco ${bloco} ausente do plano)`); e = falt[0]; listadas.add(norm(e.estaca)); }
      else { PLANO_AVISOS.push(`${o.nome} repetida em ${fmtData(o.ini)} (mantida a 1ª data)`); continue; }
    }
    ordem[o.eq] = (ordem[o.eq]||0) + 1;
    PLANO.set(e.id, {eq:o.eq, equipamento:o.equipamento, ordem:ordem[o.eq], ini:o.ini, fim:o.fim});
  }
  const raizSem = S.estacas.filter(e=>e.tipo==="RAIZ" && !PLANO.has(e.id)).map(e=>`${e.segmento}:${e.estaca}`);
  if (raizSem.length) PLANO_AVISOS.push(`Estacas raiz sem data no plano: ${raizSem.join(", ")}`);
}
// Grava no Firebase só o que mudou (firebase/estacas.js). Devolve a promessa da gravação.
function salvar(){
  if (!window.FB_SYNC){ toast("Sem acesso de edição: nada foi gravado."); return Promise.resolve(0); }
  const p = window.FB_SYNC.salvar(S);
  p.then(n=>{ if (n) toast("Gravado no Firebase"); })
   .catch(e=>{ console.error(e); alert("Não foi possível gravar no Firebase" + (e.code==="permission-denied" ? ": sem permissão de edição." : ": " + (e.message || e)) + "\nRecarregue a página antes de continuar."); });
  return p;
}
// alguém gravou no Firebase (ou outra aba): atualiza a tela ao vivo
window.aoAtualizarDados = novo => {
  Object.assign(S, novo); S.itensGrupo ||= {}; S.blocos ||= {}; S.ensaios ||= {}; S.apontamentos ||= []; S.equipamentos ||= {}; S.armacao ||= {};
  render();
  if (!$("#rel").hidden) renderRelatorio();
};

const tipoChave = e => e.tipo==="RAIZ" ? "RAIZ" : String(e.diametro_mm);
const tipoNome = e => e.tipo==="RAIZ" ? "Raiz Ø410" : "Metálica Ø"+e.diametro_mm;
const tipoCor = e => e.tipo==="RAIZ" ? "var(--raiz)" : e.diametro_mm===1219 ? "var(--m1219)" : "var(--m1016)";
const ehBasico = e => (e.fase_projeto||"").startsWith("Básico");
const etapasDe = e => ETAPAS[e.tipo];
let IDX = new Map();
const estacaPorId = id => IDX.get(id);
const segmentos = () => [...new Set(S.estacas.map(e=>e.segmento))].sort(ordSeg);

/* ===================== CÁLCULOS ===================== */
// Interferências: {estacaId: [{id, data, obs, criadoEm}]}. Cada uma fica ativa (estaca em pausa, vermelha) até o
// primeiro apontamento lançado depois dela com data igual ou posterior: esse apontamento a encerra.
function interferenciasDe(id, aps){
  return (S.interferencias?.[id] || []).map(i=>{
    const fim = aps.find(a=>a.data >= i.data && (a.criadoEm||"") > (i.criadoEm||""));
    return {...i, fim: fim ? fim.data : null};
  }).sort((a, b)=>a.data.localeCompare(b.data));
}
const COR_INTERF = "#d93025";
/** Apontamentos de UMA estaca na ordem em que aconteceram. Sem horário, entra depois dos da mesma etapa lançados antes
    dele no dia; a conclusão sem horário fecha o dia da etapa (senão anularia o trabalho da manhã). */
function emOrdem(aps){
  const chave = a => {
    const antes = a.hi ? [] : aps.filter(x=>x.hi && x.etapa===a.etapa && x.data===a.data && (a.concluida || (x.criadoEm||"") < (a.criadoEm||"")));
    return [a.data, a.hi || antes.map(x=>x.hi).sort().pop() || "", a.hi ? 0 : a.concluida ? 2 : 1, a.criadoEm||""].join("|");
  };
  return aps.map(a=>[chave(a), a]).sort((x, y)=>x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0).map(x=>x[1]);
}
function calcular(ref = hoje()){   // ref: data de posição (cura dos blocos e atraso do plano)
  IDX = new Map(S.estacas.map(e=>[e.id,e]));
  processarPlano();
  const porEstaca = {};
  S.apontamentos.forEach(a => (porEstaca[a.estacaId] ||= []).push(a));
  const res = {}, statusEst = {};
  for (const e of S.estacas){
    const aps = emOrdem(porEstaca[e.id]||[]);
    const ets = etapasDe(e);
    const ultimaCota = {}, jaConcluida = {};
    for (const a of aps){
      const et = ets.find(t=>t.id===a.etapa);
      const dur = minutos(a.hi, a.hf);
      // apontamento lançado depois que a etapa já foi concluída: não conta (nem metros, nem volume, nem horas)
      if (jaConcluida[a.etapa]){ res[a.id] = {invalido:true, cotaIni:null, metros:null, horas:null, prod:null, prodVol:null}; continue; }
      if (a.concluida) jaConcluida[a.etapa] = true;
      let cotaIni = null, metros = null;
      if (et && et.medida==="cota" && a.cota!=null){
        if (a.cotaIni!=null) cotaIni = a.cotaIni;
        else if (ultimaCota[et.id]!=null) cotaIni = ultimaCota[et.id];
        else if (et.ref==="arrasamento") cotaIni = e.cota_arrasamento_m;
        else cotaIni = ultimaCota[ets[0].id] ?? e.cota_pe_camisa_m;
        metros = cotaIni!=null ? +(cotaIni - a.cota).toFixed(2) : null;
        ultimaCota[et.id] = a.cota;
      }
      const horas = dur!=null ? dur/60 : null;
      res[a.id] = {cotaIni, metros, horas, prod: metros!=null && horas ? metros/horas : null,
                   prodVol: a.volume!=null && horas ? a.volume/horas : null};
    }
    const concl = new Set(aps.filter(a=>a.concluida).map(a=>a.etapa));
    const iniciadas = new Set(aps.map(a=>a.etapa));
    const nConcl = ets.filter(t=>concl.has(t.id)).length;
    const etP = ETAPA_PLANO[e.tipo];
    // "Concretada" = etapa que executa a estaca (injeção R4 / concretagem M5). O arrasamento das metálicas fica
    // fora da contagem por decisão da obra; ele só entra no avanço físico.
    const dataExec = concl.has(etP) ? aps.filter(a=>a.etapa===etP && a.concluida).map(a=>a.data).sort().pop() : null;
    const ints = interferenciasDe(e.id, aps), intAtiva = dataExec ? null : ints.find(i=>!i.fim) || null;
    const status = dataExec ? "Concretada" : intAtiva ? "Interferência" : aps.length ? "Em execução" : "Não iniciada";
    const datas = aps.map(a=>a.data).filter(Boolean).sort();
    const finalDe = id => { const l = aps.filter(a=>a.etapa===id && a.cota!=null && !res[a.id]?.invalido); return l.length ? l[l.length-1].cota : null; };
    const camisaId = ets[0].id, pinoId = ets.find(t=>t.alvo==="cota_pe_pino_m").id;
    const vol = aps.filter(a=>a.volume!=null && !res[a.id]?.invalido).reduce((s,a)=>s+a.volume,0);
    const etC = etapaCronograma(e.tipo);   // raiz: não há (o arrasamento é do bloco)
    const dataArr = etC && concl.has(etC.id) ? aps.filter(a=>a.etapa===etC.id && a.concluida).map(a=>a.data).sort().pop() : null;
    const pw = PESO.get(e.id);
    const pl = PLANO.get(e.id);
    statusEst[e.id] = {
      plano: pl || null, dataExec,
      atrasoPlano: pl ? (dataExec ? Math.round((new Date(dataExec)-new Date(pl.fim))/864e5) : (ref>pl.fim ? Math.round((new Date(ref)-new Date(pl.fim))/864e5) : null)) : null,
      arrConcl: !!dataArr, dataArr, peso: pw ? pw.peso : 0,
      status, ints, intAtiva, nConcl, nEtapas: ets.length, pct: nConcl/ets.length, concl, iniciadas,
      dataIni: datas[0]||null,
      dataFim: nConcl===ets.length ? aps.filter(a=>a.concluida).map(a=>a.data).sort().pop() : null,
      ultima: datas[datas.length-1]||null,
      cotaCamisa: finalDe(camisaId), cotaPino: finalDe(pinoId), volReal: vol || null,
      proxEtapa: ets.find(t=>!concl.has(t.id)) || null,
      // cura da argamassa (raiz): automática, CURA_DIAS dias após a injeção concluída
      curaFim: e.tipo==="RAIZ" && dataExec ? somaDias(dataExec, CURA_DIAS) : null
    };
    statusEst[e.id].curado = !!statusEst[e.id].curaFim && ref >= statusEst[e.id].curaFim;
  }
  // blocos das estacas raiz
  montarBlocos();
  const blocos = {};
  for (const b of BLOCOS.values()){
    const sts = b.ids.map(id=>statusEst[id]), n = sts.length;
    const nExec = sts.filter(s=>s.nConcl===s.nEtapas).length, nCurado = sts.filter(s=>s.curado).length;
    const liberacao = nExec===n ? sts.map(s=>s.curaFim).sort().pop() : null;   // fim da cura da última estaca
    const reg = S.blocos[b.chave] || {};
    // sequência obrigatória: estacas injetadas → arrasamento → forma → armadura/concretagem → cura do bloco
    const ARR = liberacao && reg.ARR ? reg.ARR : null, FORMA = ARR && reg.FORMA ? reg.FORMA : null, ARMCONC = FORMA && reg.ARMCONC ? reg.ARMCONC : null;
    const curaBlocoFim = ARMCONC ? somaDias(ARMCONC, CURA_DIAS) : null;
    const datas = {ARR, FORMA, ARMCONC, CURA_BLOCO: curaBlocoFim && ref >= curaBlocoFim ? curaBlocoFim : null};
    const frac = {EXEC: sts.reduce((s, x)=>s + x.pct, 0)/n, CURA_EST: nCurado/n, ARR: ARR?1:0, FORMA: FORMA?1:0, ARMCONC: ARMCONC?1:0, CURA_BLOCO: datas.CURA_BLOCO?1:0};
    const ets = b.grupo?.etapas || [];
    const peso = ets.reduce((s, x)=>s + x.peso, 0), ganho = ets.reduce((s, x)=>s + x.peso*(frac[x.chave]||0), 0);
    const status = datas.CURA_BLOCO ? "Concluído" : ARMCONC ? "Bloco em cura" : FORMA ? "Forma aplicada" : ARR ? "Arrasado"
      : liberacao ? (ref >= liberacao ? "Liberado para arrasamento" : "Estacas em cura")
      : sts.some(s=>s.status!=="Não iniciada") ? "Estacas em execução" : "Não iniciado";
    const ignorado = ["ARR","FORMA","ARMCONC"].filter(k=>reg[k] && !({ARR, FORMA, ARMCONC})[k]);
    blocos[b.chave] = {...b, n, nExec, nCurado, liberacao, datas, curaBlocoFim, frac, peso, ganho, status, ignorado};
    for (const s of sts){ s.bloco = b.chave; s.dataArr = ARR; s.arrConcl = !!ARR; }
  }
  return {res, statusEst, blocos};
}

/* ===================== NAVEGAÇÃO ===================== */
let abaAtual = "painel";
// Planejamento = Programação semanal + Simulação (alternância no topo das duas seções)
function irAba(nome){
  abaAtual = nome;
  const grupo = ["semana","sim"].includes(nome) ? "plan" : null;
  document.querySelectorAll("#nav button").forEach(x=>x.classList.toggle("on", x.dataset.tab===nome || (!!grupo && x.dataset.grupo===grupo)));
  document.querySelectorAll(".plan-modo button").forEach(x=>x.classList.toggle("on", x.dataset.ir===nome));
  document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("on", t.id==="tab-"+abaAtual));
  render();
}
$("#nav").addEventListener("click", ev=>{ const b = ev.target.closest("button"); if (b) irAba(b.dataset.tab); });
document.querySelectorAll(".plan-modo").forEach(g=>g.addEventListener("click", ev=>{ const b = ev.target.closest("[data-ir]"); if (b) irAba(b.dataset.ir); }));

/* ===================== RENDER ===================== */
let C;
// só a aba aberta é desenhada; as outras, quando a pessoa entra nelas (irAba chama render)
// Apontamentos também usa renderPainel: a tabela de produtividade de lá sai do mesmo recorte
const POR_ABA = {painel: [renderPainel], estacas: [renderEstacas, renderBlocos, renderEnsaios, renderItens], lanc: [renderPainel, renderLanc],
  dados: [renderDados], admin: [renderDados], arm: [renderArm], semana: [renderSemana], sim: [()=>renderSim()]};
// linha de status no cabeçalho (como no Controle de Dragagem): última atualização e totais.
// Última atualização = o último lançamento de campo: apontamento de estaca (lançado/editado), etapa de bloco ou prova de carga.
function renderFonte(){
  const datas = S.apontamentos.map(a=>new Date(a.alteradoEm || a.criadoEm || NaN));
  if (S.campoEm) datas.push(new Date(S.campoEm));
  const quando = datas.filter(d=>!isNaN(d)).reduce((a, b)=>b > a ? b : a, null);
  const txt = [quando ? `Última atualização: ${quando.toLocaleDateString("pt-BR")} às ${quando.toLocaleTimeString("pt-BR", {hour:"2-digit", minute:"2-digit"})}` : "",
    FBD.temCadastro ? "" : "Cadastro original (nada publicado no Firebase)",
    `${S.estacas.length} estacas`, `${S.apontamentos.length} apontamentos`].filter(Boolean).join(" · ");
  $("#fonte").textContent = txt;
}
// tema claro/escuro: a mesma preferência do Controle de Dragagem (mesma chave, mesmo endereço)
$("#btnTema").onclick = () => {
  const el = document.documentElement, escuro = el.dataset.theme ? el.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  el.dataset.theme = escuro ? "light" : "dark";
  try { localStorage.setItem("dragagem.tema", el.dataset.theme); } catch(e){}
};
function render(){
  C = calcular();
  preencherSegmentos();
  renderFonte();
  if (abaAtual!=="sim") pararSim();
  for (const f of POR_ABA[abaAtual] || []) f();
}
function preencherSegmentos(){
  const segs = segmentos();
  document.querySelectorAll(".sel-seg").forEach(sel=>{
    const atual = sel.value;
    sel.innerHTML = `<option value="">Todos os segmentos</option>` + segs.map(s=>`<option ${s===atual?"selected":""}>${esc(s)}</option>`).join("");
  });
  const on = segsSel().split(",").filter(Boolean);
  $("#p-seg").innerHTML = `<button data-v="" class="${on.length ? "" : "on"}">Todos</button>` + segs.map(s=>`<button data-v="${esc(s)}" class="${on.includes(s) ? "on" : ""}">${esc(s)}</button>`).join("");
}

/* ===== Filtros (área e disciplina) ===== */
const AREA = {conv: e=>e.segmento!=="04", exp: e=>e.segmento==="04"};
const AREA_NOME = {"":"Toda a laje", conv:"Laje convencional", exp:"Expansão da laje"};
const DISC_NOME = {"":"Todas as estacas", RAIZ:"Estaca raiz Ø410", "1016":"Metálica Ø1016", "1219":"Metálica Ø1219"};
const valorSeg = id => document.querySelector(`#${id} button.on`)?.dataset.v || "";
// seg: um segmento ou vários separados por vírgula ("01A,04")
const filtraEstacas = (area, disc, seg) => { const sg = seg ? seg.split(",") : null;
  return S.estacas.filter(e=>(!area || AREA[area](e)) && (!disc || tipoChave(e)===disc) && (!sg || sg.includes(e.segmento))); };
const segsSel = () => [...document.querySelectorAll("#p-seg button.on")].map(b=>b.dataset.v).filter(Boolean).join(",");
const nomeSegs = seg => seg ? (seg.includes(",") ? "Segmentos " + seg.split(",").join(", ") : "Segmento " + nomeSegmento(seg)) : "";
// filtros conectados: área → disciplina → segmentos; opção que não teria estaca fica desativada e sai da seleção
function conectarFiltros(){
  const area = valorSeg("p-area"); let disc = valorSeg("p-disc");
  document.querySelectorAll("#p-disc button").forEach(b=>{ b.disabled = !!b.dataset.v && !filtraEstacas(area, b.dataset.v, "").length; });
  if (disc && !filtraEstacas(area, disc, "").length){ relSeg("p-disc", ""); disc = ""; }
  document.querySelectorAll("#p-seg button").forEach(b=>{ b.disabled = !!b.dataset.v && !filtraEstacas(area, disc, b.dataset.v).length; if (b.disabled) b.classList.remove("on"); });
  if (!document.querySelector("#p-seg button.on")) document.querySelector('#p-seg button[data-v=""]')?.classList.add("on");
}
const nomeSegmento = sg => sg==="04" ? "04 · Expansão" : sg;
document.querySelectorAll(".seg-group").forEach(g=>g.addEventListener("click", ev=>{
  const b = ev.target.closest("button"); if(!b) return;
  if (g.classList.contains("multi") && b.dataset.v){   // vários segmentos: cada botão liga/desliga; nenhum = todos
    b.classList.toggle("on"); const algum = g.querySelector("button.on[data-v]:not([data-v=''])");
    g.querySelector('button[data-v=""]').classList.toggle("on", !algum);
  } else g.querySelectorAll("button").forEach(x=>x.classList.toggle("on", x===b));
  if (g.id.startsWith("p-")) renderPainel(); else if (g.id.startsWith("sim-")) { pararSim(); renderSim(); } else renderSemana();
}));

// peso de avanço da estaca = peso total do seu grupo no cronograma / nº de estacas do grupo
// (estaca sem grupo no cronograma: média dos pesos das estacas do mesmo tipo e segmento)
const pesoAvanco = e => { const p = PESO.get(e.id); if (p) return p.pesoAv;
  const pares = S.estacas.filter(x=>x!==e && PESO.has(x.id) && x.segmento===e.segmento && tipoChave(x)===tipoChave(e));
  return pares.length ? pares.reduce((s,x)=>s+PESO.get(x.id).pesoAv,0)/pares.length : 0; };
// peso e ganho de cada estaca no avanço:
//  - raiz: o peso do bloco (todas as atividades do grupo no cronograma) dividido pelas estacas do bloco, e o ganho
//    pelas atividades concluídas (execução, cura, arrasamento, forma, armadura/concretagem, cura do bloco);
//  - metálicas: peso do grupo / estacas; ganha a parte do arrasamento quando a estaca é arrasada e a dos itens do grupo
//    (provas de carga, concretagem do bloco) quando cada um é concluído: os mesmos pesos do previsto (previstoPond)
const ganhoEstaca = e => { const s = C.statusEst[e.id], b = s.bloco && C.blocos[s.bloco];
  if (b && b.peso > 0){ const w = b.peso / b.n; return {w, g: w * b.ganho / b.peso}; }
  const w = pesoAvanco(e), g = GRUPOS.get(PESO.get(e.id)?.grupo), arr = s.arrConcl ? 1 : 0;
  if (!g) return {w, g: w * arr};
  let P = 0, G = 0;
  for (const o of [g.arrasamento, ...(g.extras||[])]) if (o.peso > 0){ P += o.peso; G += o.peso * (o===g.arrasamento ? arr : S.itensGrupo[o.id] ? 1 : 0); }
  return {w, g: P ? w * G/P : 0}; };
const avancoPond = es => { let W = 0, A = 0;
  for (const e of es){ const x = ganhoEstaca(e); W += x.w; A += x.g; }
  return W ? A/W : 0; };
function renderPainel(){
  conectarFiltros();
  const area = valorSeg("p-area"), disc = valorSeg("p-disc"), seg = segsSel();
  const lista = filtraEstacas(area, disc, seg);
  const st = lista.map(e=>C.statusEst[e.id]);
  const tot = st.length, ok = st.filter(s=>s.status==="Concretada").length, run = st.filter(s=>s.status==="Em execução").length;
  const intf = st.filter(s=>s.status==="Interferência").length;
  const pctEt = avancoPond(lista);
  // previstas até hoje pela baseline: estacas cuja data prevista (curva da execução no P6) já passou
  const hj = hoje(), DT = datasPorEstaca(), prevN = lista.filter(e=>{ const f = DT.get(e.id)?.bl; return f && f <= hj; }).length;
  const dif = (v, casas, suf) => `<b style="color:${v < 0 ? "var(--bad)" : "var(--ok)"}">${v >= 0 ? "+" : ""}${fmt(v, casas)}${suf}</b>`;
  const ids = new Set(lista.map(e=>e.id));
  // estaca parada por interferência: o que foi feito nela fica fora da produção até ser retomada
  const apsF = S.apontamentos.filter(a=>ids.has(a.estacaId) && !C.statusEst[a.estacaId]?.intAtiva);
  const dias = new Set(apsF.map(a=>a.data)).size;
  const mTot = apsF.reduce((s,a)=>s+(C.res[a.id]?.metros>0?C.res[a.id].metros:0),0);
  // estacas concretadas é o número principal; o avanço físico ponderado só anda no arrasamento (metálicas) e no
  // bloco (raiz), então fica como número secundário, com a explicação na dica
  $("#kpis").innerHTML = [
    ["Estacas concretadas", `${ok} / ${tot}`, `${fmt(ok/(tot||1)*100,1)}% · previstas até hoje: <b>${prevN}</b> (${dif(ok - prevN, 0, "")})`],
    ["Em execução", run, (intf ? `<span style="color:${COR_INTERF};font-weight:600">+ ${intf} parada${intf>1?"s":""} por interferência</span> · ` : "") + `${tot-ok-run-intf} não iniciadas`],
    ["Metros executados", fmt(mTot,1)+" m", `${dias} dia${dias===1?"":"s"} com produção`],
    ["Avanço físico", fmt(pctEt*100,2)+"%", "ponderado pelo cronograma", "sec", "Pesos do P6: nas metálicas o avanço conta no arrasamento e nas provas de carga; nas raiz, no bloco. Por isso fica abaixo da contagem de estacas."]
  ].map(([l,v,s,c,dica])=>`<div class="card kpi"${dica ? ` title="${esc(dica)}"` : ""}><div class="l">${l}${dica ? " ⓘ" : ""}</div><div class="v ${c||""}">${v}</div><div class="l">${s}</div></div>`).join("");

  const contar = es => [es.filter(e=>C.statusEst[e.id].status==="Concretada").length, es.filter(e=>C.statusEst[e.id].status==="Em execução").length];

  // uma tabela só: segmentos, depois disciplinas, e o total do recorte
  const linhaAv = (rot, es, cls) => { const [o,r] = contar(es), av = avancoPond(es);
    return `<tr${cls ? ` class="${cls}"` : ""}><td>${rot}</td><td class="num">${o} / ${es.length}<span class="mini"><i style="width:${o/(es.length||1)*100}%"></i></span></td><td class="num">${r}</td><td class="num">${fmt(av*100,2)}%</td></tr>`; };
  const segs = [...new Set(lista.map(e=>e.segmento))].sort(ordSeg);
  const grupos = [["RAIZ","Estaca raiz Ø410","var(--raiz)"],["1016","Metálica Ø1016","var(--m1016)"],["1219","Metálica Ø1219","var(--m1219)"]];
  $("#prog-seg").innerHTML = lista.length ? `<table class="t-av"><thead><tr><th></th><th class="num">Concretadas</th><th class="num">Em execução</th><th class="num" title="Ponderado pelos pesos do cronograma">Avanço físico</th></tr></thead><tbody>
    <tr class="grp"><td colspan="4">Por segmento</td></tr>${segs.map(sg=>linhaAv(esc(nomeSegmento(sg)), lista.filter(e=>e.segmento===sg))).join("")}
    <tr class="grp"><td colspan="4">Por disciplina</td></tr>${grupos.map(([k,n,cor])=>{ const es = lista.filter(e=>tipoChave(e)===k);
      return es.length ? linhaAv(`<span class="tipo-dot" style="background:${cor}"></span>${n}`, es) : ""; }).join("")}
    ${linhaAv("Total do recorte", lista, "tot")}</tbody></table>` : '<p class="muted">Nenhuma estaca no recorte.</p>';

  let h = "";
  for (const tipo of ["RAIZ","METALICA"]){
    const es = lista.filter(e=>e.tipo===tipo); if(!es.length) continue;
    h += `<div class="muted" style="font-size:12px;font-weight:600;margin-top:6px">${tipo==="RAIZ"?"ESTACAS RAIZ":"ESTACAS METÁLICAS"}</div>`;
    const linhaEt = (nome, o, t) => `<div class="row-prog"><div class="t"><span>${nome}</span><span>${o} / ${t}</span></div><div class="bar"><i style="width:${o/t*100}%;background:var(--brand)"></i></div></div>`;
    for (const et of ETAPAS[tipo]) h += linhaEt(et.nome, es.filter(e=>C.statusEst[e.id].concl.has(et.id)).length, es.length);
    if (tipo==="RAIZ"){
      h += linhaEt(`Cura da argamassa (${CURA_DIAS} dias, automática)`, es.filter(e=>C.statusEst[e.id].curado).length, es.length);
      const bl = [...new Set(es.map(e=>C.statusEst[e.id].bloco).filter(Boolean))].map(k=>C.blocos[k]);
      if (bl.length){
        h += `<div class="muted" style="font-size:12px;font-weight:600;margin-top:10px">BLOCOS DAS ESTACAS RAIZ</div>`;
        for (const et of ETAPAS_BLOCO) h += linhaEt(et.nome, bl.filter(b=>b.datas[et.id]).length, bl.length);
      }
    }
  }
  $("#prog-etapa").innerHTML = h || '<p class="muted">Nenhuma estaca no recorte.</p>';

  const linhas = [];
  for (const tipo of ["RAIZ","METALICA"]) for (const et of ETAPAS[tipo]){
    if (!lista.some(e=>e.tipo===tipo)) continue;
    const aps = apsF.filter(a=>a.etapa===et.id && !C.res[a.id]?.invalido);
    if(!aps.length) { linhas.push({tipo, et, n:0}); continue; }
    const concl = new Set(aps.filter(a=>a.concluida).map(a=>a.estacaId)).size;
    const diasEt = new Set(aps.map(a=>a.data)).size;
    linhas.push({tipo, et, n:aps.length, concl, diasEt, ...produtividade(aps, C.res)});
  }
  $("#produt").innerHTML = `<table><thead><tr><th>Tipo</th><th>Etapa</th><th class="num">Apont.</th><th class="num">Estacas concl.</th><th class="num" title="Só dos apontamentos com horário">Horas</th><th class="num">Metros</th><th class="num" title="Só dos apontamentos com horário">m/h</th><th class="num">Volume (m³)</th><th class="num" title="Só dos apontamentos com horário">m³/h</th><th class="num" title="Só das estacas com horário em todos os apontamentos da etapa">h/estaca</th><th class="num">Estacas/dia</th></tr></thead><tbody>${
    linhas.map(l=>`<tr><td>${l.tipo==="RAIZ"?"Raiz":"Metálica"}</td><td>${l.et.nome}</td><td class="num">${l.n}${l.n && l.nHora < l.n ? `<br><span class="muted">${l.nHora} com horário</span>` : ""}</td>${
      l.n ? `<td class="num">${l.concl}</td><td class="num">${fmt(l.horas,1)}</td><td class="num">${l.et.medida==="cota"?fmt(l.metros,1):"–"}</td><td class="num">${l.et.medida==="cota"&&l.mh!=null?fmt(l.mh,2):"–"}</td><td class="num">${l.et.medida==="volume"?fmt(l.vol,2):"–"}</td><td class="num">${l.et.medida==="volume"&&l.m3h!=null?fmt(l.m3h,2):"–"}</td><td class="num">${l.hEstaca!=null?fmt(l.hEstaca,1):"–"}</td><td class="num">${l.diasEt?fmt(l.concl/l.diasEt,2):"–"}</td>`
      : `<td colspan="8" class="muted">sem apontamentos</td>`}</tr>`).join("")
  }</tbody></table>`;

  renderMapa(ids, {area, disc, seg, tot, ok, run, intf});
  renderArmResumo(ids);
}

/* Produtividade de uma etapa. Nas divisões por hora só entra o que tem horário: sem isso, os metros de quem não
   informou o horário inflam o m/h. h/estaca: só estacas concluídas com horário em todos os apontamentos da etapa. */
function produtividade(aps, res){
  const soma = (l, f) => l.reduce((s, x) => s + (f(x) || 0), 0), com = aps.filter(a=>res[a.id].horas > 0);
  const m = a => Math.max(0, res[a.id].metros || 0), v = a => a.volume, h = a => res[a.id].horas;
  const semHora = new Set(aps.filter(a=>!(h(a) > 0)).map(a=>a.estacaId));
  const inteiras = new Set(aps.filter(a=>a.concluida && !semHora.has(a.estacaId)).map(a=>a.estacaId));
  const horas = soma(com, h);
  return {nHora: com.length, horas, metros: soma(aps, m), vol: soma(aps, v), mh: horas ? soma(com, m)/horas : null, m3h: horas ? soma(com, v)/horas : null,
    hEstaca: inteiras.size ? soma(com.filter(a=>inteiras.has(a.estacaId)), h)/inteiras.size : null};
}

/* ===================== PLANTA (estilo folha de projeto) ===================== */
// Ângulo do eixo principal do cais (para desenhar a planta "deitada", como nos desenhos)
function anguloCais(){
  const es = S.estacas.filter(e=>e.coord_E!=null);
  const mx = es.reduce((s,e)=>s+e.coord_E,0)/es.length, my = es.reduce((s,e)=>s+e.coord_S,0)/es.length;
  // direção das linhas (A, B, C...) das metálicas da laje convencional: covariância de cada linha em torno da
  // própria média, somada. Assim as linhas ficam na horizontal; a diagonal das raiz e a expansão não entram.
  const linhas = new Map();
  for (const e of es){ const L = e.tipo!=="RAIZ" && e.segmento!=="04" && /-([A-Z])\d*$/.exec(e.estaca)?.[1];
    if (L) (linhas.get(L) || linhas.set(L, []).get(L)).push(e); }
  let sxx=0, syy=0, sxy=0;
  for (const l of linhas.values()){ if (l.length < 3) continue;
    const lx = l.reduce((s,e)=>s+e.coord_E,0)/l.length, ly = l.reduce((s,e)=>s+e.coord_S,0)/l.length;
    l.forEach(e=>{ const dx=e.coord_E-lx, dy=e.coord_S-ly; sxx+=dx*dx; syy+=dy*dy; sxy+=dx*dy; }); }
  return {th: 0.5*Math.atan2(2*sxy, sxx-syy), mx, my};
}
// Ajuste linear simples y = a + b·x
function ajuste(pts){
  const n = pts.length, sx = pts.reduce((s,p)=>s+p[0],0), sy = pts.reduce((s,p)=>s+p[1],0);
  const sxx = pts.reduce((s,p)=>s+p[0]*p[0],0), sxy = pts.reduce((s,p)=>s+p[0]*p[1],0);
  const d = n*sxx - sx*sx; const b = Math.abs(d) < 1e-9 ? 0 : (n*sxy - sx*sy)/d;
  return {a: (sy - b*sx)/n, b};
}
const MAPA = {vb:null, base:null, baseKey:"", rot:0, geos:new Map()};
try { MAPA.rot = ((+localStorage.getItem("avanco_estacas_rot") || 0) % 360 + 360) % 360; } catch(e){}
// Planta girada: as coordenadas (estacas, malha, caixas) giram em torno do centro do cais; os textos são
// desenhados depois, em pé, nas posições giradas — por isso continuam legíveis em qualquer ângulo.
function geometriaPlanta(rot = MAPA.rot){
  const base = geometriaBase(), chave = base.chave + "|" + rot;
  if (MAPA.geos.has(chave)) return MAPA.geos.get(chave);
  const a = rot*Math.PI/180, ca = Math.cos(a), sa = Math.sin(a);
  const R = q => rot ? {x: q.x*ca - q.y*sa, y: q.x*sa + q.y*ca} : q;
  const P = new Map(); for (const [k, q] of base.P) P.set(k, R(q));
  const dE = R(base.dE), dL = R(base.dL), det = dL.x*dE.y - dE.x*dL.y;
  const paraAB = q => ({a: (q.x*dE.y - dE.x*q.y)/det, b: (dL.x*q.y - q.x*dL.y)/det});
  const deAB = (a2, b2) => ({x: a2*dL.x + b2*dE.x, y: a2*dL.y + b2*dE.y});
  const G = {...base, chave, rot, P, dE, dL, paraAB, deAB, norte: R({x: base.s_, y: -base.c})};
  if (MAPA.geos.size > 12) MAPA.geos.clear();
  MAPA.geos.set(chave, G);
  return G;
}
// posições de todas as estacas no sistema da planta (cais "deitado"), sem rotação; calculado uma vez
function geometriaBase(){
  const chave = S.estacas.length + "|" + S.estacas.map(e=>e.id).join(",").length;
  if (MAPA.geo && MAPA.geo.chave===chave) return MAPA.geo;
  MAPA.geos.clear();
  const {th, mx, my} = anguloCais(), c = Math.cos(th), s_ = Math.sin(th);   // mx, my: origem do sistema da planta (UTM)
  const P = new Map();
  for (const e of S.estacas){ if (e.coord_E==null) continue;
    const u = (e.coord_E-mx)*c + (e.coord_S-my)*s_, v = -(e.coord_E-mx)*s_ + (e.coord_S-my)*c;
    P.set(e.id, {x:u, y:-v}); }
  // direções da malha (comuns a toda a planta): dE ao longo dos eixos numerados, dL ao longo das linhas (letras)
  const direcao = idx => { let sxx = 0, sxy = 0, syy = 0; const gr = new Map();
    for (const e of S.estacas){ const m = /^(\d+)-([A-N])$/.exec(e.estaca), q = P.get(e.id); if (!m || e.tipo!=="METALICA" || !q) continue;
      const k = e.segmento + "|" + m[idx]; (gr.get(k) || gr.set(k, []).get(k)).push(q); }
    for (const l of gr.values()){ if (l.length < 3) continue; const mx_ = l.reduce((s, q)=>s+q.x, 0)/l.length, my_ = l.reduce((s, q)=>s+q.y, 0)/l.length;
      for (const q of l){ const dx = q.x-mx_, dy = q.y-my_; sxx += dx*dx; sxy += dx*dy; syy += dy*dy; } }
    const a = 0.5*Math.atan2(2*sxy, sxx-syy); return {x: Math.cos(a), y: Math.sin(a)}; };
  let dE = direcao(1), dL = direcao(2);
  if (Math.abs(dE.y) < 0.3) dE = {x: 0, y: 1}; if (Math.abs(dL.x) < 0.3) dL = {x: 1, y: 0};   // sem malha suficiente
  if (dE.y < 0) dE = {x: -dE.x, y: -dE.y}; if (dL.x < 0) dL = {x: -dL.x, y: -dL.y};
  const det = dL.x*dE.y - dE.x*dL.y;
  const paraAB = q => ({a: (q.x*dE.y - dE.x*q.y)/det, b: (dL.x*q.y - q.x*dL.y)/det});
  const deAB = (a, b) => ({x: a*dL.x + b*dE.x, y: a*dL.y + b*dE.y});
  MAPA.geo = {chave, P, th, c, s_, mx, my, dE, dL, paraAB, deAB};
  return MAPA.geo;
}
// malha, contornos e blocos montados só com as estacas do recorte
function estruturaPlanta(es, P, G = geometriaPlanta()){
  const eixos = {}, linhas = {}, segBox = {}, blocos = {}, segAB = {}, blocosAB = {}, segPts = {};
  const caixaAB = (o, q) => { const r = G.paraAB(q); o.a0 = Math.min(o.a0,r.a); o.a1 = Math.max(o.a1,r.a); o.b0 = Math.min(o.b0,r.b); o.b1 = Math.max(o.b1,r.b); };
  const novaAB = extra => ({a0:1e9, a1:-1e9, b0:1e9, b1:-1e9, ...extra});
  const caixa = (o, p) => { o.x0 = Math.min(o.x0,p.x); o.x1 = Math.max(o.x1,p.x); o.y0 = Math.min(o.y0,p.y); o.y1 = Math.max(o.y1,p.y); };
  const nova = extra => ({x0:1e9, x1:-1e9, y0:1e9, y1:-1e9, ...extra});
  for (const e of es){
    const p = P.get(e.id); if (!p) continue;
    caixa(segBox[e.segmento] ||= nova(), p); caixaAB(segAB[e.segmento] ||= novaAB(), p); (segPts[e.segmento] ||= []).push({...G.paraAB(p), col: e.tipo==="METALICA" ? /^(\d+)-/.exec(e.estaca)?.[1] : null});
    const m = /^(\d+)-([A-N])$/.exec(e.estaca);
    if (m && e.tipo==="METALICA"){ (eixos[m[1]] ||= []).push(p); (linhas[m[2]] ||= []).push(p); }
    if (e.tipo==="RAIZ"){ caixa(blocos[e.segmento+"|"+e.bloco_eixo] ||= nova({nome:e.bloco_eixo}), p); caixaAB(blocosAB[e.segmento+"|"+e.bloco_eixo] ||= novaAB({nome:e.bloco_eixo, pts: []}), p); blocosAB[e.segmento+"|"+e.bloco_eixo].pts.push(G.paraAB(p)); }
  }
  for (const e of S.estacas) if (segBox[e.segmento] && P.has(e.id)) caixa(segBox[e.segmento], P.get(e.id));
  const ext = nova(); Object.values(segBox).forEach(b=>{ caixa(ext,{x:b.x0,y:b.y0}); caixa(ext,{x:b.x1,y:b.y1}); });
  return {eixos, linhas, segBox, blocos, segAB, blocosAB, segPts, ext, G};
}
// desenho comum das plantas (painel e simulação): lajes, malha, nomes dos segmentos, blocos das raiz
// Paletas da planta. No Painel e na Simulação as cores vêm do tema (variáveis --pl-* em css/app.css, claras ou
// escuras); no Relatório (folha 16:9, PNG/PDF) a paleta é fixa e clara, porque a imagem não enxerga o tema.
const PAL_CLARO = {papel:"#fdfdfb", seg:"#eef2f7", segL:"#8a9bb4", exp:"#f4efe4", expL:"#b89b62", malha:"#9aa7bb",
  rotFundo:"#ffffff", rotLinha:"#55627a", tinta:"#2b3647", nomeSeg:"#0b1d51", nomeExp:"#7a5d22",
  bloco:"#3b7dd8", blocoTxt:"#2c5fa8", arr:"#fff0c2", conc:"#d9efe1", cura:"#bfe3cc", naoIni:"#c5ccd6"};
const PAL_TEMA = Object.fromEntries(Object.keys(PAL_CLARO).map(k=>[k, `var(--pl-${k})`]));
// estilo inline (aceita var(); atributo de apresentação nem sempre aceita)
const pinta = (fill, stroke) => `style="fill:${fill}${stroke ? ";stroke:" + stroke : ""}"`;
// forma do bloco (DWG-00046): paralelogramo com topo e base na direção das linhas e laterais na diagonal das estacas.
// pts: posições {a, b} das estacas do bloco no sistema da malha; devolve os 4 cantos [a, b] e o k da diagonal
function paraleloBloco(pts){
  const n = pts.length, ma = pts.reduce((s, q)=>s + q.a, 0)/n, mb = pts.reduce((s, q)=>s + q.b, 0)/n,
    sbb = pts.reduce((s, q)=>s + (q.b - mb)**2, 0), k = sbb ? pts.reduce((s, q)=>s + (q.b - mb)*(q.a - ma), 0)/sbb : 0,
    u = pts.map(q=>q.a - k*q.b), u0 = Math.min(...u) - 1, u1 = Math.max(...u) + 1,
    y0 = Math.min(...pts.map(q=>q.b)) - 1, y1 = Math.max(...pts.map(q=>q.b)) + 1;
  return {cantos: [[u0 + k*y0, y0], [u1 + k*y0, y0], [u1 + k*y1, y1], [u0 + k*y1, y1]], k, u1, y0, y1};
}
// desenho comum das plantas (painel, simulação e relatório): lajes, malha, nomes dos segmentos, blocos das raiz
// ate: só considera as etapas dos blocos feitas até essa data (filme da planta)
function desenhoEstrutura(E, ext, temMalha, pal = PAL_TEMA, ate = null){
  const f = n => n.toFixed(2);
  let o = "";
  // lajes (contorno por segmento presente no recorte)
  const nomesSeg = {"01A":"SEGMENTO 01A","01B":"SEGMENTO 01B","02":"SEGMENTO 02","03":"SEGMENTO 03","04":"EXPANSÃO DA LAJE (SEG. 04)"};
  // posição de um eixo/linha = média do maior grupo de estacas alinhadas (tolerância de 30 cm): as estacas
  // deslocadas da malha (ex.: 1-C a 251 cm e 1-H a 505 cm do eixo 1) não puxam a linha
  const G = E.G, mediana = l => { const s = l.slice().sort((x, y)=>x-y); let best = [], cur = [];
    for (const v of s){ if (cur.length && v - cur[0] > 0.3){ if (cur.length > best.length) best = cur; cur = []; } cur.push(v); }
    if (cur.length > best.length) best = cur; return best.length ? best.reduce((a, b)=>a+b, 0)/best.length : 0; };
  const poli = (a0, a1, b0, b1) => [G.deAB(a0,b0), G.deAB(a1,b0), G.deAB(a1,b1), G.deAB(a0,b1)].map(q=>`${f(q.x)},${f(q.y)}`).join(" ");
  // divisas entre segmentos vizinhos da laje convencional: metade do vão entre o último eixo de um e o primeiro do outro
  // contornos sempre do segmento completo, qualquer que seja o filtro de tipo de estaca
  const EF = estruturaPlanta(S.estacas.filter(e=>G.P.has(e.id)), G.P, G);
  const lims = {}, faixa = sg => { const m = new Map(); for (const q of EF.segPts[sg] || []) if (q.col != null) (m.get(q.col) || m.set(q.col, []).get(q.col)).push(q.a);
    const med = [...m.values()].map(l=>l.reduce((s, v)=>s+v, 0)/l.length); return med.length ? [Math.min(...med), Math.max(...med)] : null; };
  const conv = Object.keys(EF.segAB).filter(sg=>sg!=="04").sort(ordSeg);
  conv.forEach((sg, i)=>{ const nx = conv[i+1], A = faixa(sg), B = nx && faixa(nx); if (!A || !B || B[0] - A[1] > 14) return;
    const m = (A[1] + B[0])/2; (lims[sg] ||= {}).a1 = m; (lims[nx] ||= {}).a0 = m; });
  // base da laje convencional = divisa com a expansão, no meio do vão entre os blocos B6 e B7
  const B6 = EF.blocosAB["01A|B6"], B7 = EF.blocosAB["04|B7"], bDiv = B6 && B7 ? (B6.b1 + B7.b0)/2 : null;
  if (bDiv != null) conv.forEach(sg=>{ (lims[sg] ||= {}).b1 = bDiv; });
  const pad = 2.6, polis = {};
  for (const sg of conv) polis[sg] = contornoSeg(EF.segPts[sg], pad, lims[sg]);
  if (EF.segPts["04"]) polis["04"] = contornoExp(EF.segPts["04"], pad, polis["01A"], bDiv);
  for (const sg of Object.keys(E.segAB).sort(ordSeg)){
    const exp = sg==="04";
    o += `<polygon class="seg" points="${polis[sg].map(([a, b])=>G.deAB(a, b)).map(q=>`${f(q.x)},${f(q.y)}`).join(" ")}" stroke-linejoin="round" ${pinta(exp ? pal.exp : pal.seg, exp ? pal.expL : pal.segL)} stroke-width="0.35"/>`;
  }
  // malha: eixos (números no topo) e linhas (letras à esquerda), todos com a mesma inclinação
  const linhaMalha = (p1, p2, pl, rot) => `<line x1="${f(p1.x)}" y1="${f(p1.y)}" x2="${f(p2.x)}" y2="${f(p2.y)}" ${pinta("none", pal.malha)} stroke-width="0.18" stroke-dasharray="1.6 0.8 0.3 0.8"/>`
    + `<circle cx="${f(pl.x)}" cy="${f(pl.y)}" r="1.9" ${pinta(pal.rotFundo, pal.rotLinha)} stroke-width="0.22"/><text x="${f(pl.x)}" y="${f(pl.y+0.75)}" font-size="2.1" text-anchor="middle" ${pinta(pal.tinta)}>${rot}</text>`;
  // os rótulos ficam alinhados numa mesma faixa (topo para os eixos, esquerda para as linhas)
  const todosAB = [...Object.values(E.eixos), ...Object.values(E.linhas)].flat().map(G.paraAB);
  const caixas = Object.values(E.segAB);
  const bTopo = Math.min(...todosAB.map(r=>r.b), ...caixas.map(c=>c.b0)), aEsq = Math.min(...todosAB.map(r=>r.a), ...caixas.map(c=>c.a0));
  for (const [k, pts] of Object.entries(E.eixos)){
    const ab = pts.map(G.paraAB), am = mediana(ab.map(r=>r.a)), b1 = Math.max(...ab.map(r=>r.b));
    o += linhaMalha(G.deAB(am, bTopo-4.5), G.deAB(am, b1+3), G.deAB(am, bTopo-6.9), k);
  }
  for (const [r, pts] of Object.entries(E.linhas)){
    const ab = pts.map(G.paraAB), bm = mediana(ab.map(q=>q.b)), a1 = Math.max(...ab.map(q=>q.a));
    o += linhaMalha(G.deAB(aEsq-5.5, bm), G.deAB(a1+3, bm), G.deAB(aEsq-7.9, bm), r);
  }
  // nomes dos segmentos
  for (const [sg,b] of Object.entries(E.segBox)){
    const exp = sg==="04" && Object.keys(E.segBox).length > 1;
    const y = exp ? b.y1+8 : ext.y0-(temMalha?15.5:6), x = (b.x0+b.x1)/2;
    o += `<text x="${f(x)}" y="${f(y)}" font-size="2.8" font-weight="700" text-anchor="middle" ${pinta(sg==="04" ? pal.nomeExp : pal.nomeSeg)} letter-spacing="0.3">${esc(nomesSeg[sg]||sg)}</text>`;
  }
  // blocos das estacas raiz (cor conforme a etapa do bloco)
  for (const [kb, b] of Object.entries(E.blocosAB)){
    const cb = C?.blocos?.[kb], fb = !cb ? "none" : (d => d("CURA_BLOCO") ? pal.cura : d("ARMCONC") ? pal.conc : d("ARR") ? pal.arr : "none")(k => cb.datas[k] && (!ate || cb.datas[k] <= ate));
    const {cantos, k, u1, y0, y1} = paraleloBloco(b.pts);
    const pg = cantos.map(([a, bb])=>G.deAB(a, bb)).map(q=>`${f(q.x)},${f(q.y)}`).join(" ");
    o += `<polygon class="blk" data-bloco="${esc(kb)}" points="${pg}" stroke-linejoin="round" ${pinta(fb, pal.bloco)} stroke-width="0.2" stroke-dasharray="0.6 0.4"><title>Bloco ${esc(b.nome)}${cb ? " · " + esc(cb.status) : ""}</title></polygon>`;
    // nome à direita do bloco, no meio da altura, para não cair em cima do bloco vizinho
    const ym = (y0 + y1)/2, t = G.deAB(u1 + k*ym + 0.6, ym);
    o += `<text x="${f(t.x)}" y="${f(t.y)}" font-size="1.5" font-weight="700" dominant-baseline="middle" ${pinta(pal.blocoTxt)}>${esc(b.nome)}</text>`;
  }
  return o;
}
// Contorno de um segmento que acompanha as estacas. Só metálicas: uma coluna por eixo; o topo e a base ligam a
// primeira e a última estaca de cada eixo em linha reta e viram degrau onde o eixo é mais curto (dente).
// Com estacas raiz (segmentos de arranque, 01A e 04): envoltória de todas as estacas, afastada de pad.
// lim: {a0, a1} divisas com os segmentos vizinhos (metade do vão entre os eixos), para encostarem sem vão nem sobreposição
// expansão: retângulo na malha, com a lateral esquerda na mesma reta da diagonal das raiz do 01A (quando ele existe)
function contornoExp(Q, pad, p01A, bDiv = null){
  const a0 = Math.min(...Q.map(q=>q.a)) - pad, a1 = Math.max(...Q.map(q=>q.a)) + pad, b1 = Math.max(...Q.map(q=>q.b)) + pad;
  let b0 = Math.min(...Q.map(q=>q.b)) - pad;
  // diagonal do 01A: a aresta mais comprida que anda nos dois sentidos
  const dg = p01A && p01A.map((p, i)=>[p, p01A[(i+1) % p01A.length]]).filter(([p, q])=>Math.abs(q[0]-p[0]) > 3 && Math.abs(q[1]-p[1]) > 3)
    .sort((x, y)=>Math.hypot(y[1][0]-y[0][0], y[1][1]-y[0][1]) - Math.hypot(x[1][0]-x[0][0], x[1][1]-x[0][1]))[0];
  if (!dg) return [[a0, b0], [a1, b0], [a1, b1], [a0, b1]];
  b0 = bDiv ?? Math.min(b0, Math.max(...p01A.map(q=>q[1])));   // topo na divisa com a laje convencional
  const [p, q] = dg, k = (q[0]-p[0])/(q[1]-p[1]);
  // reta a = c + k·b; c recua se alguma estaca da expansão ficaria de fora
  const c = Math.min(p[0] - k*p[1], ...Q.map(e=>e.a - pad - k*e.b));
  return [[c + k*b0, b0], [a1, b0], [a1, b1], [c + k*b1, b1]];
}
function contornoSeg(pts, pad, lim = {}){
  if (pts.some(q=>q.col == null)){
    // cada estaca vira um quadrado na malha: bordas retas e cantos em esquadro, como nos outros segmentos
    const P = pts.flatMap(q=>[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j])=>[q.a + i*pad, q.b + j*pad])).sort((x, y)=>x[0]-y[0] || x[1]-y[1]);
    const giro = (o, a, b) => (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0]);
    const meia = l => { const h = []; for (const q of l){ while (h.length > 1 && giro(h[h.length-2], h[h.length-1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
    let h = [...meia(P), ...meia(P.slice().reverse())];
    // borda encostada no vizinho: os vértices da ponta vão até a divisa
    const aMin = Math.min(...h.map(q=>q[0])), aMax = Math.max(...h.map(q=>q[0]));
    // até meio vão (4 m) da ponta: pega os dois cantos do último eixo mesmo com o eixo levemente inclinado
    h = h.map(([a, b])=>[lim.a0 != null && a < aMin + 4 ? lim.a0 : lim.a1 != null && a > aMax - 4 ? lim.a1 : a, b]);
    // lado das raiz numa reta só: do vértice mais à esquerda (T) ao mais baixo (B), afastada para fora até cobrir o
    // que havia no meio; as pontas ficam na altura de T e de B (o topo e a base continuam retos)
    { const n = h.length, iT = h.reduce((m, q, i)=>q[0] < h[m][0] - 1e-6 || (Math.abs(q[0] - h[m][0]) < 1e-6 && q[1] < h[m][1]) ? i : m, 0),
        iB = h.reduce((m, q, i)=>q[1] > h[m][1] + 1e-6 || (Math.abs(q[1] - h[m][1]) < 1e-6 && q[0] < h[m][0]) ? i : m, 0);
      const arco = (i, j) => { const o = []; for (let k = (i+1) % n; k !== j; k = (k+1) % n) o.push(k); return o; };
      const aMaxI = h.reduce((m, q, i)=>q[0] > h[m][0] ? i : m, 0), ida = arco(iT, iB), volta = arco(iB, iT);
      const meio = ida.includes(aMaxI) ? volta : ida, T = h[iT], B = h[iB], db = B[1] - T[1];
      if (iT !== iB && Math.abs(db) > 1e-6){
        const dx = B[0] - T[0], L = Math.hypot(dx, db), cx = h.reduce((s, q)=>s + q[0], 0)/n, cy = h.reduce((s, q)=>s + q[1], 0)/n;
        let nx = db/L, ny = -dx/L; if ((T[0] - cx)*nx + (T[1] - cy)*ny < 0){ nx = -nx; ny = -ny; }
        const d = Math.max(0, ...meio.map(k=>(h[k][0] - T[0])*nx + (h[k][1] - T[1])*ny));
        const T2 = [T[0] + d*nx - d*ny*dx/db, T[1]], B2 = [B[0] + d*nx - d*ny*dx/db, B[1]];
        const fora = new Set([...meio, iT, iB]), novo = [];
        h.forEach((q, k)=>{ if (k === iT) novo.push(...(ida.includes(aMaxI) ? [B2, T2] : [T2, B2])); else if (!fora.has(k)) novo.push(q); });
        h = novo; } }
    // diagonal grande de topo/base no sentido contrário ao das raiz vira degrau (ex.: dente do cais entre as linhas A e B do 01A)
    const ca = h.reduce((s, q)=>s + q[0], 0)/h.length, cb = h.reduce((s, q)=>s + q[1], 0)/h.length, o = [];
    h.forEach((p, i)=>{ const q = h[(i+1) % h.length], da = q[0]-p[0], db = q[1]-p[1]; o.push(p);
      if (Math.abs(da) > 3*pad && Math.abs(db) > 3*pad && da*db < 0){
        const c1 = [p[0], q[1]], c2 = [q[0], p[1]], d = c => Math.hypot(c[0]-ca, c[1]-cb);
        o.push(d(c1) < d(c2) ? c1 : c2); } });
    // base e lado direito retos: o que ficou perto deles (desalinho dos eixos, degrau) vai para a reta
    const met = pts.filter(q=>q.col != null), aMx = Math.max(...o.map(q=>q[0]));
    const bMx = lim.b1 ?? (met.length ? Math.max(...met.map(q=>q.b)) + pad : Math.max(...o.map(q=>q[1])));
    return o.map(([a, b], i)=>{ if (b <= bMx - 3) return [a > aMx - 4 ? aMx : a, b];
      // vértice da diagonal: sobe deslizando por ela, para a reta não entortar
      const vz = [o[(i + o.length - 1) % o.length], o[(i+1) % o.length]].find(q=>Math.abs(q[0]-a) > 3 && Math.abs(q[1]-b) > 3);
      const a2 = vz ? a + (bMx - b)*(vz[0]-a)/(vz[1]-b) : a;
      return [a2 > aMx - 4 ? aMx : a2, bMx]; });
  }
  const g = new Map(); for (const q of pts) (g.get(q.col) || g.set(q.col, []).get(q.col)).push(q);
  const col = [...g.values()].sort((x, y)=>x[0].a - y[0].a);
  const ext = col.map(c=>{ const t = c.reduce((m, q)=>q.b < m.b ? q : m), u = c.reduce((m, q)=>q.b > m.b ? q : m); return {t: {...t}, u: {...u}}; });
  // eixos das pontas com estacas desalinhadas (ex.: eixo 0 do 01A): a borda corre paralela à reta t–u e passa por fora de todas
  for (const [i, s] of [[0, -1], [col.length-1, 1]]){ const {t, u} = ext[i], k = (u.a - t.a)/((u.b - t.b) || 1);
    const d = Math.max(0, ...col[i].map(q=>s*(q.a - (t.a + k*(q.b - t.b))))); t.a += s*d; u.a += s*d;
    const l = s < 0 ? lim.a0 : lim.a1; if (l != null){ t.a = u.a = l - s*pad; } }
  const cadeia = (k, s) => { const o = []; ext.forEach((x, i)=>{ const q = x[k], ant = ext[i-1]?.[k];
      if (ant && Math.abs(q.b - ant.b) > 2){ const m = (ant.a + q.a)/2; o.push([m, ant.b + s*pad], [m, q.b + s*pad]); }
      o.push([q.a, q.b + s*pad]); });
    o.unshift([o[0][0] - pad, o[0][1]]); o.push([o[o.length-1][0] + pad, o[o.length-1][1]]); return o; };
  const r = [...cadeia("t", -1), ...cadeia("u", 1).reverse()];
  return lim.b1 == null ? r : r.map(([a, b])=>[a, b > lim.b1 - 3 ? lim.b1 : b]);
}
console.assert(contornoSeg([{a:0,b:0,col:1},{a:0,b:8,col:1},{a:8,b:8,col:2},{a:8,b:16,col:2},{a:16,b:0,col:3},{a:16,b:16,col:3}], 1).length === 16, "contornoSeg: degraus");
function desenhoNorteEscala(G, ext, temMalha, pal = PAL_TEMA){
  const f = n => n.toFixed(2); let o = "";
  // norte e escala
  const nx = G.norte ? G.norte.x : G.s_, ny = G.norte ? G.norte.y : -G.c, ax = ext.x0-(temMalha?9:3), ay = ext.y1+5, L = 7;
  o += `<g><line x1="${f(ax-nx*L/2)}" y1="${f(ay-ny*L/2)}" x2="${f(ax+nx*L/2)}" y2="${f(ay+ny*L/2)}" ${pinta("none", pal.tinta)} stroke-width="0.35"/><circle cx="${f(ax+nx*L/2)}" cy="${f(ay+ny*L/2)}" r="0.8" ${pinta(pal.tinta)}/><text x="${f(ax+nx*L/2+1.6)}" y="${f(ay+ny*L/2+0.9)}" font-size="2.4" font-weight="700" ${pinta(pal.tinta)}>N</text></g>`;
  const sx = ext.x0+4, sy = ext.y1+(temMalha?11:9);
  o += `<g font-size="1.8"><rect x="${f(sx)}" y="${f(sy)}" width="10" height="1" ${pinta(pal.tinta)}/><rect x="${f(sx+10)}" y="${f(sy)}" width="10" height="1" ${pinta(pal.papel, pal.tinta)} stroke-width="0.15"/><text x="${f(sx)}" y="${f(sy+3.2)}" ${pinta(pal.tinta)}>0</text><text x="${f(sx+9.3)}" y="${f(sy+3.2)}" ${pinta(pal.tinta)}>10</text><text x="${f(sx+19)}" y="${f(sy+3.2)}" ${pinta(pal.tinta)}>20 m</text></g>`;
  return o;
}
// caixa de enquadramento do recorte (antes de ajustar à proporção do quadro)
// planta girada: os rótulos da malha podem ficar em qualquer lado, então a margem é igual nos quatro
function caixaRecorte(ext, temMalha, rot = 0){ let mL = temMalha ? 16 : 8, mT = temMalha ? 22 : 12, mR = 8, mB = 14;
  if (rot % 360){ mL = mT = mR = temMalha ? 22 : 12; mB = Math.max(mR, 16); }
  return {x: ext.x0-mL, y: ext.y0-mT, w: Math.max(40, (ext.x1-ext.x0)+mL+mR), h: Math.max(30, (ext.y1-ext.y0)+mT+mB)}; }
function renderMapa(sel, info){
  const G = geometriaPlanta(), P = G.P, f = n => n.toFixed(2);
  const es = S.estacas.filter(e=>sel.has(e.id) && P.has(e.id));
  if (!es.length){ $("#mapa-svg").innerHTML = '<div class="muted" style="height:clamp(340px,48vh,580px);display:flex;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:6px">Nenhuma estaca no recorte selecionado.</div>'; return; }
  MAPA.ultimo = {sel, info};
  const E = estruturaPlanta(es, P, G), ext = E.ext;
  const temMalha = Object.keys(E.eixos).length > 0;
  const base = caixaRecorte(ext, temMalha, G.rot);
  MAPA.recorte = base;   // caixa do recorte; o enquadramento final depende da proporção do quadro (enquadrarPlanta)
  // filme: status de cada estaca na data do controle deslizante (mesma regra da Simulação)
  const t = MAPA.t, stEm = s => { if (!t) return s.status;
    const w = s.dataIni ? {ini: s.dataIni, fim: s.dataExec || null, ints: s.ints.length ? s.ints : null} : s.ints.length ? {ini: s.ints[0].data, fim: null, ints: s.ints} : null;
    return {exe:"Em execução", ok:"Concretada", int:"Interferência"}[estadoSim(w, t)] || "Não iniciada"; };
  if (t){ const c = st => es.filter(e=>stEm(C.statusEst[e.id])===st).length;
    info = {...info, tot: es.length, ok: c("Concretada"), run: c("Em execução"), intf: c("Interferência")}; }
  let o = ($("#mapa-fundo").checked ? desenhoFundo(G) : "") + desenhoEstrutura(E, ext, temMalha, PAL_TEMA, t);
  // estacas do recorte
  const corSt = {"Não iniciada":PAL_TEMA.naoIni,"Em execução":"#f0b400","Concretada":"#2e8b57","Interferência":COR_INTERF};
  const corTp = {RAIZ:"#3b7dd8","1016":"#e08a3c","1219":"#6b4fbb"};
  const raio = {RAIZ:0.45, "1016":0.95, "1219":1.1};
  const modoArm = VE_ARM && $("#mapa-modo").value === "arm", corArm = ARM_COR();
  for (const e of es){
    const p = P.get(e.id), s = C.statusEst[e.id], k = tipoChave(e), stE = stEm(s), ar = modoArm ? armacaoDe(e, s) : null;
    o += `<g class="est" data-id="${esc(e.id)}"><title>${esc(nomeSegmento(e.segmento))} · ${esc(e.estaca)} · ${tipoNome(e)} · ${stE}${!t && s.intAtiva ? " desde " + fmtData(s.intAtiva.data) + (s.intAtiva.obs ? " – " + esc(s.intAtiva.obs) : "") : ""} (${s.nConcl}/${s.nEtapas} etapas)${ar ? ` · armação: ${ARM_NOME[ar.estado]} (${ar.np}/${ar.n} tramos)` : ""}</title><circle cx="${f(p.x)}" cy="${f(p.y)}" r="${raio[k]}" style="fill:${ar ? corArm[ar.estado] : corSt[stE]}" stroke="${corTp[k]}" stroke-width="${k==="RAIZ"?0.16:0.28}"/></g>`;
  }
  if ($("#mapa-ensaios").checked) for (const x of ENSAIOS){ const p = P.get(x.estacaId), e = es.find(y=>y.id===x.estacaId); if (!p || !e) continue;
    const r = raio[tipoChave(e)] * 2.2, c = x.tipo==="PCE" ? "#d63cc8" : "#e0413a", feito = !!S.ensaios[x.tag];
    o += `<g class="ensaio" pointer-events="none"><circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(r)}" fill="${feito ? c : "none"}" fill-opacity=".22" stroke="${c}" stroke-width=".22" ${feito ? "" : 'stroke-dasharray=".6 .4"'}/>
      <text x="${f(e.tipo==="RAIZ" ? p.x - r - .3 : p.x + r*.75)}" y="${f(e.tipo==="RAIZ" ? p.y + .4 : p.y - r*.75)}" text-anchor="${e.tipo==="RAIZ" ? "end" : "start"}"
        font-size="1.1" font-weight="700" fill="${c}" stroke="${PAL_TEMA.papel}" stroke-width=".35" paint-order="stroke">${x.tag}</text></g>`; }
  o += desenhoNorteEscala(G, ext, temMalha);
  const vb = MAPA.vb || base;
  const recorte = [AREA_NOME[info.area], DISC_NOME[info.disc], nomeSegs(info.seg)].filter(Boolean).join(" · ");
  $("#mapa-svg").innerHTML = `<svg id="planta" tabindex="0" data-setas=".est" aria-label="Planta das estacas: setas andam entre as estacas, Enter abre" viewBox="${f(vb.x)} ${f(vb.y)} ${f(vb.w)} ${f(vb.h)}" font-family="Segoe UI,Arial,sans-serif" preserveAspectRatio="xMidYMid meet">${o}</svg>
    <div class="carimbo">
      <div class="cb-tit"><b>PLANTA DE ESTAQUEAMENTO – ${modoArm ? "ARMAÇÃO" : "AVANÇO"}</b><span>Laje estaqueada · Terminal de contêineres</span></div>
      <div class="cb-cel"><span>Recorte</span><b>${esc(recorte)}</b></div>
      ${modoArm ? `<div class="cb-cel"><span>Armação</span><b>${["pronta","parcial","inst"].map(k=>`${es.filter(e=>armacaoDe(e).estado===k).length} ${ARM_NOME[k].toLowerCase()}`).join(" · ")}</b></div>` : ""}
      <div class="cb-cel"${modoArm ? ' style="display:none"' : ""}><span>Estacas</span><b>${info.ok} concretadas · ${info.run} em execução${info.intf ? ` · ${info.intf} com interferência` : ""} · ${info.tot-info.ok-info.run-info.intf} não iniciadas</b></div>
      <div class="cb-cel"><span>Posição em</span><b>${fmtData(t || hoje())}</b></div>
      <div class="cb-leg">
        ${modoArm ? ["nada","parcial","pronta","inst"].map(k=>`<span><i class="lg" style="background:${corArm[k]}"></i>${ARM_NOME[k]}</span>`).join("") : `<span><i class="lg" style="background:#c5ccd6"></i>Não iniciada</span><span><i class="lg" style="background:#f0b400"></i>Em execução</span><span><i class="lg" style="background:#2e8b57"></i>Concretada</span><span><i class="lg" style="background:${COR_INTERF}"></i>Interferência</span>`}
        <span><i class="lg anel" style="border-color:#3b7dd8"></i>Raiz Ø410</span><span><i class="lg anel" style="border-color:#e08a3c"></i>Ø1016</span><span><i class="lg anel" style="border-color:#6b4fbb"></i>Ø1219</span>
        <span><i class="lg" style="border-radius:2px;background:#fff0c2;border:1px dashed #3b7dd8"></i>Bloco arrasado</span><span><i class="lg" style="border-radius:2px;background:#bfe3cc;border:1px dashed #3b7dd8"></i>Bloco concretado</span>
      </div>
    </div>`;
  enquadrarPlanta(false);
  ligarZoomPlanta();
  prepararFilme();
}
// Fundo apagado (cais e terminal existente) em UTM, levado ao sistema da planta por uma matriz SVG: UTM → planta → giro
// cor: o relatório usa cor fixa (a imagem PNG não enxerga o tema)
function desenhoFundo(G, cor = "var(--muted)"){
  const F = window.FUNDO_CAIS; if (!F) return "";
  const {c, s_, mx, my} = G, a = G.rot*Math.PI/180, ca = Math.cos(a), sa = Math.sin(a);
  const tx = (F.E0-mx)*c + (F.N0-my)*s_, ty = (F.E0-mx)*s_ - (F.N0-my)*c;   // planta: x = c·dE + s·dN, y = s·dE − c·dN
  const m = [ca*c - sa*s_, sa*c + ca*s_, ca*s_ + sa*c, sa*s_ - ca*c, ca*tx - sa*ty, sa*tx + ca*ty].map(v=>+v.toFixed(6));
  return `<path class="fundo" transform="matrix(${m.join(" ")})" d="${F.d}" fill="none" stroke="${cor}" stroke-width="0.6" vector-effect="non-scaling-stroke" opacity="0.45" pointer-events="none"/>`
    // península (dragagem): contorno bem leve, só de referência
    + (F.pen ? `<path class="fundo" transform="matrix(${m.join(" ")})" d="${F.pen}" fill="none" stroke="${cor}" stroke-width="0.5" vector-effect="non-scaling-stroke" opacity="0.25" pointer-events="none"/>` : "");
}
$("#mapa-modo").onchange = () => { if (MAPA.ultimo) renderMapa(MAPA.ultimo.sel, MAPA.ultimo.info); };
$("#mapa-fundo").onchange = $("#mapa-ensaios").onchange = () => { if (MAPA.ultimo) renderMapa(MAPA.ultimo.sel, MAPA.ultimo.info); };
// ---- filme da planta (como o "Reproduzir" do Controle de Dragagem): um dia por passo, do 1º apontamento até hoje ----
function prepararFilme(){
  const sl = $("#mapa-slider"), ini = S.apontamentos.map(a=>a.data).filter(Boolean).sort()[0];
  MAPA.t0 = ini || hoje(); const n = Math.max(0, Math.round((new Date(hoje()+"T12:00") - new Date(MAPA.t0+"T12:00")) / 864e5));
  sl.max = n; sl.value = MAPA.t ? Math.min(n, Math.round((new Date(MAPA.t+"T12:00") - new Date(MAPA.t0+"T12:00")) / 864e5)) : n;
  $("#mapa-lbl").textContent = MAPA.t ? "Até " + fmtData(MAPA.t) : "Hoje";
}
const irFilme = v => { const sl = $("#mapa-slider"); MAPA.t = +v >= +sl.max ? null : somaDias(MAPA.t0, +v);
  if (MAPA.ultimo) renderMapa(MAPA.ultimo.sel, MAPA.ultimo.info); };
const pararFilme = () => { clearInterval(MAPA.timer); MAPA.timer = null; $("#mapa-play").textContent = "▶ Reproduzir"; };
$("#mapa-slider").oninput = ev => { pararFilme(); irFilme(ev.target.value); };
$("#mapa-play").onclick = () => {
  if (MAPA.timer) return pararFilme();
  const sl = $("#mapa-slider"); if (+sl.value >= +sl.max) irFilme(0);
  $("#mapa-play").textContent = "❚❚ Pausar";
  MAPA.timer = setInterval(() => { const v = +sl.value + 1; irFilme(v); if (v >= +sl.max) pararFilme(); }, 450);
};
// Ajusta a caixa do recorte à proporção do quadro (altura fixa), centralizada; repõe a vista quando o recorte muda
function enquadrarPlanta(forcar){
  const svg = $("#planta"), r = MAPA.recorte; if (!svg || !r) return;
  const box = svg.getBoundingClientRect();
  const ar = box.width > 0 && box.height > 0 ? box.width / box.height : 3;
  let {x, y, w, h} = r;
  if (w / h < ar){ const nw = h * ar; x -= (nw - w) / 2; w = nw; } else { const nh = w / ar; y -= (nh - h) / 2; h = nh; }
  const base = {x, y, w, h}, chave = JSON.stringify(r) + "|" + ar.toFixed(3);
  if (MAPA.manterVista && MAPA.vb && !forcar){ MAPA.baseKey = chave; }   // giro com zoom: a vista já foi girada junto
  else if (forcar || !MAPA.vb || MAPA.baseKey !== chave){
    // recorte novo: enquadra; só mudou o tamanho do quadro: mantém o centro e o zoom relativo
    const mesmoRecorte = MAPA.baseKey && MAPA.baseKey.split("|")[0] === JSON.stringify(r) && MAPA.vb && !forcar;
    if (mesmoRecorte){ const z = MAPA.vb.w / MAPA.base.w, cx = MAPA.vb.x + MAPA.vb.w/2, cy = MAPA.vb.y + MAPA.vb.h/2;
      MAPA.vb = {w: base.w*z, h: base.h*z, x: cx - base.w*z/2, y: cy - base.h*z/2}; }
    else MAPA.vb = {...base};
    MAPA.baseKey = chave;
  }
  MAPA.base = base;
  svg.setAttribute("viewBox", `${MAPA.vb.x} ${MAPA.vb.y} ${MAPA.vb.w} ${MAPA.vb.h}`);
}
window.addEventListener("resize", ()=>{ if (abaAtual==="painel") enquadrarPlanta(false); });
// Zoom e arrasto das plantas (painel e simulação): roda do mouse, arrastar com um dedo/mouse e pinça com dois dedos.
// est: {get(): viewBox atual, set(vb), base(): viewBox enquadrado, aplica(), alvo: seletor da estaca clicável}
function ligarGestos(svg, est){
  const ponto = (cx, cy, v) => { const r = svg.getBoundingClientRect(), k = Math.max(v.w/r.width, v.h/r.height);
    const ox = (r.width - v.w/k)/2, oy = (r.height - v.h/k)/2;
    return {x: v.x + (cx - r.left - ox)*k, y: v.y + (cy - r.top - oy)*k, k, ox, oy, r}; };
  const limita = w => { const b = est.base(); return Math.min(b.w*1.2, Math.max(b.w/40, w)); };
  svg.addEventListener("wheel", ev=>{
    ev.preventDefault();
    const v = est.get(), p = ponto(ev.clientX, ev.clientY, v), w = limita(v.w*(ev.deltaY < 0 ? 0.8 : 1.25)), h = w*(v.h/v.w);
    est.set({x: p.x - (p.x - v.x)*(w/v.w), y: p.y - (p.y - v.y)*(h/v.h), w, h}); est.aplica();
  }, {passive:false});
  const dedos = new Map();
  let arr = null, pin = null;
  const meio = () => { const [a, b] = [...dedos.values()]; return {x: (a.x + b.x)/2, y: (a.y + b.y)/2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1}; };
  svg.addEventListener("pointerdown", ev=>{
    if (ev.pointerType==="mouse" && ev.button !== 0) return;
    ev.preventDefault(); window.getSelection()?.removeAllRanges();
    dedos.set(ev.pointerId, {x: ev.clientX, y: ev.clientY});
    if (dedos.size===1){ arr = {x: ev.clientX, y: ev.clientY, vb: {...est.get()}, k: ponto(ev.clientX, ev.clientY, est.get()).k, moveu: false}; return; }
    // segundo dedo: começa a pinça (o arrasto de um dedo para)
    arr = null;
    const m = meio(), v = est.get();
    pin = {d0: m.d, v0: {...v}, p: ponto(m.x, m.y, v)};
    for (const id of dedos.keys()) try { svg.setPointerCapture(id); } catch(e){}
    svg.classList.add("arrastando");
  });
  svg.addEventListener("selectstart", ev=>ev.preventDefault());
  svg.addEventListener("pointermove", ev=>{
    if (!dedos.has(ev.pointerId)) return;
    dedos.set(ev.pointerId, {x: ev.clientX, y: ev.clientY});
    if (pin){
      if (dedos.size < 2) return;
      const m = meio(), v0 = pin.v0, w = limita(v0.w*pin.d0/m.d), h = w*(v0.h/v0.w), k = pin.p.k*w/v0.w;
      // o ponto da planta que estava entre os dedos acompanha os dedos (zoom + arrasto juntos)
      est.set({x: pin.p.x - (m.x - pin.p.r.left - pin.p.ox)*k, y: pin.p.y - (m.y - pin.p.r.top - pin.p.oy)*k, w, h}); est.aplica();
      return;
    }
    if (!arr) return; const dx = ev.clientX - arr.x, dy = ev.clientY - arr.y;
    if (!arr.moveu && Math.hypot(dx, dy) < (ev.pointerType==="mouse" ? 4 : 8)) return;
    if (!arr.moveu){ arr.moveu = true; try { svg.setPointerCapture(ev.pointerId); } catch(e){} svg.classList.add("arrastando"); }
    est.set({...arr.vb, x: arr.vb.x - dx*arr.k, y: arr.vb.y - dy*arr.k}); est.aplica();
  });
  const solta = (ev, abrir) => {
    dedos.delete(ev.pointerId);
    if (pin){ if (!dedos.size){ pin = null; svg.classList.remove("arrastando"); } arr = null; return; }   // fim da pinça: não abre ficha
    if (abrir && arr && !arr.moveu){ const g = ev.target.closest(est.alvo), bl = est.bloco && ev.target.closest(".blk");
      if (g) abrirEstaca(g.dataset.id); else if (bl) est.bloco(bl.dataset.bloco, bl); }
    arr = null; svg.classList.remove("arrastando");
  };
  svg.addEventListener("pointerup", ev=>solta(ev, true));
  svg.addEventListener("pointercancel", ev=>solta(ev, false));
  svg.addEventListener("click", ev=>{ const g = !ev.detail && ev.target.closest(est.alvo); if (g) abrirEstaca(g.dataset.id); });   // detail 0: veio do teclado
}
function ligarZoomPlanta(){
  const svg = $("#planta"); if(!svg) return;
  ligarGestos(svg, {get: () => MAPA.vb, set: v => { MAPA.vb = v; }, base: () => MAPA.base, alvo: ".est", bloco: focarBloco,
    aplica: () => { const v = MAPA.vb; svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`); }});
}
$("#mapa-reset").onclick = () => { fecharCartaoBloco(); enquadrarPlanta(true); };
// toque num bloco de estacas raiz: a planta aproxima até o bloco (as estacas ficam fáceis de tocar) e mostra o cartão dele
function focarBloco(kb, el){
  const b = C.blocos[kb], svg = $("#planta"); if (!b || !svg || !MAPA.vb) return;
  const bb = el.getBBox(), r = MAPA.vb.h/MAPA.vb.w, cx = bb.x + bb.width/2, cy = bb.y + bb.height/2;
  const w = Math.max(bb.width/0.4, bb.height/0.4/r, MAPA.base.w/40), h = w*r, de = {...MAPA.vb}, para = {x: cx - w/2, y: cy - h/2, w, h};
  const t0 = performance.now(), dur = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450;
  const passo = agora => { const u = dur ? Math.min(1, (agora - t0)/dur) : 1, s = u<.5 ? 2*u*u : 1 - (-2*u + 2)**2/2;
    MAPA.vb = Object.fromEntries(["x","y","w","h"].map(k=>[k, de[k] + (para[k] - de[k])*s]));
    if (svg.isConnected) svg.setAttribute("viewBox", `${MAPA.vb.x} ${MAPA.vb.y} ${MAPA.vb.w} ${MAPA.vb.h}`);
    if (u < 1) requestAnimationFrame(passo); };
  requestAnimationFrame(passo);
  MAPA.blocoFoco = kb;
  const c = $("#bloco-card");
  c.innerHTML = `<b>Bloco ${esc(b.nome)}</b><span class="muted">Segmento ${esc(nomeSegmento(b.segmento))} · ${b.nExec}/${b.n} estacas injetadas · ${esc(b.status)}${b.curaBlocoFim ? ` · cura ${b.datas.CURA_BLOCO ? "concluída em" : "até"} ${fmtData(b.curaBlocoFim)}` : ""}</span>
    <span class="muted">Toque numa estaca para abrir a vista dela.</span>
    <span class="bc-acoes"><button type="button" class="btn sm" id="bc-abrir">Abrir bloco</button><button type="button" class="btn sec sm" id="bc-fechar" title="Voltar à planta inteira">Ver tudo</button></span>`;
  c.hidden = false;
  $("#bc-abrir").onclick = () => VX.abrirBloco(kb);
  $("#bc-fechar").onclick = () => { fecharCartaoBloco(); enquadrarPlanta(true); };
}
function fecharCartaoBloco(){ MAPA.blocoFoco = null; const c = $("#bloco-card"); if (c) c.hidden = true; }
// Girar: botão direito + arrastar (gruda nos múltiplos de 90°) ou botões de 90°
function girarPlanta(novo, manter){
  novo = ((Math.round(novo*10)/10 % 360) + 360) % 360;
  const d = (novo - MAPA.rot)*Math.PI/180;
  if (manter && MAPA.vb){   // com zoom: o ponto no centro da tela continua no centro
    const cx = MAPA.vb.x + MAPA.vb.w/2, cy = MAPA.vb.y + MAPA.vb.h/2, ca = Math.cos(d), sa = Math.sin(d);
    MAPA.vb = {...MAPA.vb, x: cx*ca - cy*sa - MAPA.vb.w/2, y: cx*sa + cy*ca - MAPA.vb.h/2};
  }
  MAPA.rot = novo; MAPA.manterVista = !!manter;
  try { localStorage.setItem("avanco_estacas_rot", String(novo)); } catch(e){}
  $("#mapa-rot").textContent = `${Math.round(novo)}°`;
  if (MAPA.ultimo) renderMapa(MAPA.ultimo.sel, MAPA.ultimo.info);
  MAPA.manterVista = false;
}
const comZoom = () => MAPA.vb && MAPA.base && MAPA.vb.w < MAPA.base.w*0.98;
$("#mapa-rot").textContent = `${Math.round(MAPA.rot)}°`;
$("#mapa-esq").onclick = () => girarPlanta(Math.round((MAPA.rot - 90)/90)*90, comZoom());
$("#mapa-dir").onclick = () => girarPlanta(Math.round((MAPA.rot + 90)/90)*90, comZoom());
$("#mapa-zero").onclick = () => girarPlanta(0, false);
$("#mapa-svg").addEventListener("contextmenu", ev=>{ if (ev.target.closest("svg")) ev.preventDefault(); });
$("#mapa-svg").addEventListener("pointerdown", ev=>{
  if (ev.button !== 2 || !ev.target.closest("svg")) return;
  ev.preventDefault();
  const r = ev.target.closest("svg").getBoundingClientRect(), cx = r.left + r.width/2, cy = r.top + r.height/2;
  const ang = e2 => Math.atan2(e2.clientY - cy, e2.clientX - cx)*180/Math.PI;
  const g = {a0: ang(ev), rot0: MAPA.rot, zoom: comZoom(), pend: null};
  document.body.style.cursor = "grabbing";
  const mover = e2 => {
    let alvo = g.rot0 + (ang(e2) - g.a0); const m = Math.round(alvo/90)*90; if (Math.abs(alvo - m) < 5) alvo = m;
    if (g.pend == null) requestAnimationFrame(()=>{ girarPlanta(g.pend, g.zoom); g.pend = null; });
    g.pend = alvo;
  };
  const soltar = () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); document.body.style.cursor = ""; };
  window.addEventListener("pointermove", mover); window.addEventListener("pointerup", soltar);
});

function renderEstacas(){
  const q = $("#f-busca").value.trim().toLowerCase(), ft = $("#f-tipo").value, fst = $("#f-status").value, fsg = $("#f-seg").value;
  const lista = S.estacas.filter(e=>{
    const s = C.statusEst[e.id];
    return (!q || e.estaca.toLowerCase().includes(q) || String(e.bloco_eixo).toLowerCase()===q) && (!ft || tipoChave(e)===ft) && (!fst || s.status===fst)
      && (!fsg || e.segmento===fsg);
  }).sort((a,b)=>ordSeg(a.segmento,b.segmento) || ordSeg(a.estaca,b.estaca));
  $("#f-count").textContent = `${lista.length} estacas`;
  const pill = s => `<span class="pill ${s==="Concretada"?"ok":s==="Em execução"?"run":s==="Interferência"?"bad":"todo"}">${s}</span>`;
  // volume real por estaca: soma dos apontamentos de injeção/concretagem
  const volReal = new Map();
  for (const a of S.apontamentos) if (ET_CONC.has(a.etapa) && a.volume && !C.res[a.id]?.invalido) volReal.set(a.estacaId, (volReal.get(a.estacaId) || 0) + a.volume);
  const vol = e => { const r = volReal.get(e.id); if (!r) return `${fmt(e.vol_total)} / –`;
    const d = e.vol_total ? r / e.vol_total - 1 : 0;
    return `${fmt(e.vol_total)} / <b>${fmt(r)}</b>${e.vol_total ? ` <span class="${Math.abs(d) > .1 ? (d > 0 ? "neg" : "pos") : "muted"}">${d > 0 ? "+" : ""}${fmt(d*100, 0)}%</span>` : ""}`; };
  $("#t-estacas").innerHTML = `<thead><tr><th>Seg.</th><th>Estaca</th><th>Tipo</th><th>Bloco/Eixo</th><th>Status</th><th>Etapas</th><th>Próxima etapa</th><th class="num">Arras. (m)</th><th class="num">Pé camisa proj./real</th><th class="num">Pé pino proj./real</th><th class="num" title="Argamassa (raiz) ou concreto (metálicas): projeto / real e a diferença">Concreto proj./real (m³)</th><th>Execução baseline</th>${VE_CRON ? "<th>Execução tendência</th>" : ""}<th>Último apont.</th></tr></thead><tbody>${
    lista.map(e=>{ const s = C.statusEst[e.id], p = PESO.get(e.id); return `<tr tabindex="0" class="click" data-id="${esc(e.id)}">
      <td>${esc(nomeSegmento(e.segmento))}</td><td><b>${esc(e.estaca)}</b></td><td><span class="tipo-dot" style="background:${tipoCor(e)}"></span>${tipoNome(e)}</td><td>${esc(e.bloco_eixo)}</td>
      <td>${pill(s.status)}</td><td><div class="bar" style="width:90px;display:inline-flex;vertical-align:middle"><i style="width:${s.pct*100}%;background:var(--ok)"></i></div> ${s.nConcl}/${s.nEtapas}</td>
      <td>${s.proxEtapa?esc(s.proxEtapa.nome):"—"}</td><td class="num">${fmt(e.cota_arrasamento_m)}</td>
      <td class="num">${fmt(e.cota_pe_camisa_m)} / <b>${fmt(s.cotaCamisa)}</b></td><td class="num">${fmt(e.cota_pe_pino_m)} / <b>${fmt(s.cotaPino)}</b></td><td class="num">${vol(e)}</td>
      <td>${p?`${fmtData(p.exBl[0])} – ${fmtData(p.exBl[1])}`:""}</td>${VE_CRON ? `<td>${p?`${fmtData(p.exTd[0])} – ${fmtData(p.exTd[1])}`:""}</td>` : ""}<td>${fmtData(s.ultima)}</td></tr>`; }).join("")
  }</tbody>`;
}
const inpBloco = (b, et, min, hab) => `<input type="date" data-bloco="${esc(b.chave)}" data-et="${et}" value="${esc(S.blocos[b.chave]?.[et] || "")}" ${min ? `min="${esc(min)}"` : ""} ${hab && CAMPO ? "" : "disabled"}>`;
function renderBlocos(){
  const fsg = $("#f-seg").value;
  const lista = Object.values(C.blocos).filter(b=>!fsg || b.segmento===fsg).sort((a, b)=>ordSeg(a.segmento, b.segmento) || ordSeg(a.nome, b.nome));
  const inp = inpBloco;
  const pill = st => `<span class="pill ${st==="Concluído" ? "ok" : st==="Não iniciado" ? "todo" : "run"}">${esc(st)}</span>`;
  $("#t-blocos").innerHTML = `<thead><tr><th>Bloco</th><th>Seg.</th><th>Estacas</th><th>Liberação p/ arrasamento</th><th>Arrasamento e ensaios</th><th>Forma</th><th>Armadura e concretagem</th><th>Cura do bloco</th><th>Situação</th><th class="num">Avanço do bloco</th><th class="num">Peso no total</th></tr></thead><tbody>${
    lista.map(b=>`<tr><td><b>${esc(b.nome)}</b></td><td>${esc(nomeSegmento(b.segmento))}</td>
      <td>${b.nExec}/${b.n} injetadas · ${b.nCurado} curadas</td>
      <td>${b.liberacao ? (hoje() >= b.liberacao ? "desde " : "a partir de ") + fmtData(b.liberacao) : '<span class="muted">aguardando estacas</span>'}</td>
      <td>${inp(b, "ARR", b.liberacao, !!b.liberacao)}</td><td>${inp(b, "FORMA", b.datas.ARR, !!b.datas.ARR)}</td><td>${inp(b, "ARMCONC", b.datas.FORMA, !!b.datas.FORMA)}</td>
      <td>${b.curaBlocoFim ? (b.datas.CURA_BLOCO ? "concluída em " : "em cura até ") + fmtData(b.curaBlocoFim) : '<span class="muted">após a concretagem</span>'}</td>
      <td>${pill(b.status)}${b.ignorado.length ? ` <span class="ap-inv" title="Datas lançadas que não valem porque uma etapa anterior deixou de estar concluída">⚠ ${b.ignorado.length} data(s) ignorada(s)</span>` : ""}</td>
      <td class="num">${fmt(b.peso ? b.ganho/b.peso*100 : 0, 2)}%</td><td class="num">${fmt(b.peso/PESO_TOTAL*100, 2)}%</td></tr>`).join("") || '<tr><td colspan="11" class="muted">Nenhum bloco de estacas raiz no segmento.</td></tr>'
  }</tbody>`;
}
// quem digita a data no teclado passa por 0002, 0020, 0202 antes de 2026
const anoIncompleto = v => !!v && v < "2020";
function mudarDataBloco(ev){
  const i = ev.target.closest("input[data-bloco][data-et]"); if (!i || anoIncompleto(i.value)) return;
  const k = i.dataset.bloco, et = i.dataset.et, b = C.blocos[k], reg = S.blocos[k] ||= {};
  const ordem = ["ARR", "FORMA", "ARMCONC"], idx = ordem.indexOf(et), nome = ETAPAS_BLOCO.find(x=>x.id===et).nome;
  const volta = () => { i.value = reg[et] || ""; if (!Object.keys(reg).length) delete S.blocos[k]; };
  if (i.value){
    const min = et==="ARR" ? b.liberacao : reg[ordem[idx-1]];
    if (!min){ alert(et==="ARR" ? "O bloco só pode ser arrasado depois que todas as estacas forem injetadas." : "Conclua antes a etapa anterior do bloco."); return volta(); }
    if (i.value < min){ alert(`${nome}: a data não pode ser anterior a ${fmtData(min)} (${et==="ARR" ? `fim da cura de ${CURA_DIAS} dias da última estaca do bloco` : "conclusão da etapa anterior"}).`); return volta(); }
    if (i.value > hoje()){ alert(`${nome}: ${fmtData(i.value)} é uma data futura. Informe só o que já foi feito.`); return volta(); }
    const depois = ordem.slice(idx+1).filter(x=>reg[x] && reg[x] < i.value);
    if (depois.length){ alert("Há etapas seguintes do bloco com data anterior a esta. Corrija-as primeiro."); return volta(); }
    reg[et] = i.value;
  } else {
    const depois = ordem.slice(idx+1).filter(x=>reg[x]);
    if (depois.length && !confirm("Remover esta data também remove as datas das etapas seguintes do bloco. Continuar?")) return volta();
    delete reg[et]; depois.forEach(x=>delete reg[x]);
  }
  if (!Object.keys(reg).length) delete S.blocos[k];
  salvar(); render(); toast(i.value ? `${b.nome}: ${nome} em ${fmtData(i.value)}` : `${b.nome}: ${nome} removido`);
  if (VX.bloco === k && $("#dlg").open) VX.abrirBloco(k, true);
}
$("#t-blocos").addEventListener("change", mudarDataBloco);
$("#dlg-b").addEventListener("change", mudarDataBloco);
function renderEnsaios(){
  const fsg = $("#f-seg").value, lista = ENSAIOS.filter(x=>!fsg || x.segmento===fsg);
  const feitos = lista.filter(x=>S.ensaios[x.tag]).length;
  $("#ens-res").textContent = `${feitos} de ${lista.length} executadas`;
  $("#t-ensaios").innerHTML = `<thead><tr><th>Ensaio</th><th>Tipo</th><th>Seg.</th><th>Estaca</th><th>Situação da estaca</th><th>Projeto</th><th>Executada em</th></tr></thead><tbody>${
    lista.map(x=>{ const e = estacaPorId(x.estacaId), s = e && C.statusEst[e.id];
      return `<tr><td><b class="tag-${x.tipo}">${x.tag}</b></td><td>${ENSAIO_NOME[x.tipo]}</td><td>${esc(nomeSegmento(x.segmento))}</td>
      <td>${e ? `<a href="#" data-est="${esc(e.id)}">${esc(e.estaca)}</a>` : esc(x.estacaId.split("|")[1]) + ' <span class="muted">(fora do cadastro)</span>'}</td>
      <td>${s ? esc(s.status) : "–"}</td><td>${x.doc}</td>
      <td>${inpEnsaio(x)}</td></tr>`; }).join("")
  }</tbody>`;
}
const mudarEnsaio = ev=>{
  const i = ev.target.closest("[data-ensaio]"); if (!i || anoIncompleto(i.value)) return;
  const x = ENSAIOS.find(y=>y.tag===i.dataset.ensaio), c = concretadaEm(x.estacaId);
  if (i.value > hoje()){ toast("A data não pode ser futura"); i.value = S.ensaios[x.tag]?.data || ""; return; }
  if (i.value && (!c || i.value < c)){ toast(c ? `A data não pode ser antes da concretagem (${fmtData(c)})` : "A estaca ainda não foi concretada"); i.value = S.ensaios[x.tag]?.data || ""; return; }
  if (i.value) S.ensaios[i.dataset.ensaio] = {data: i.value}; else delete S.ensaios[i.dataset.ensaio];
  salvar(); render(); toast(i.value ? `${i.dataset.ensaio} executada em ${fmtData(i.value)}` : `${i.dataset.ensaio}: data removida`);
};
$("#t-ensaios").addEventListener("change", mudarEnsaio);
$("#dlg-b").addEventListener("change", ev=>{ const i = ev.target.closest("[data-ensaio]"); if (i){ mudarEnsaio(ev); abrirFicha(ENSAIOS.find(y=>y.tag===i.dataset.ensaio).estacaId); } });
$("#t-ensaios").addEventListener("click", ev=>{ const a = ev.target.closest("[data-est]"); if (a){ ev.preventDefault(); abrirEstaca(a.dataset.est); } });
function renderItens(){
  const fsg = $("#f-seg").value;
  const lista = EXTRAS.filter(x=>!fsg || x.segmento===fsg);
  $("#t-itens").innerHTML = `<thead><tr><th>Seg.</th><th>Item</th><th>Grupo do cronograma</th><th>Atividade</th><th class="num">Peso</th><th class="num">% total</th><th>Baseline</th><th>Tendência</th><th>Concluído em</th></tr></thead><tbody>${
    lista.map(x=>`<tr><td>${esc(x.segmento)}</td><td>${esc(x.tipoItem)}</td><td>${esc(x.grupoNome)}</td><td>${esc(x.id)}</td>
      <td class="num">${fmt(x.peso,0)}</td><td class="num">${fmt(x.peso/PESO_TOTAL*100,2)}%</td><td>${fmtData(x.bl_fim)}</td><td>${fmtData(x.tend_fim)}</td>
      <td><input type="date" data-item="${esc(x.id)}" value="${esc(S.itensGrupo[x.id]?.data||"")}" ${EDITOR ? "" : "disabled"}></td></tr>`).join("") || '<tr><td colspan="9" class="muted">Nenhum item.</td></tr>'
  }</tbody>`;
}
$("#t-itens").addEventListener("change", ev=>{
  const i = ev.target.closest("[data-item]"); if (!i || anoIncompleto(i.value)) return;
  if (i.value > hoje()){ toast("A data não pode ser futura"); i.value = S.itensGrupo[i.dataset.item]?.data || ""; return; }
  if (i.value) S.itensGrupo[i.dataset.item] = {data: i.value}; else delete S.itensGrupo[i.dataset.item];
  salvar(); C = calcular(); toast(i.value ? "Item concluído" : "Conclusão removida");
});
["#f-busca","#f-tipo","#f-status"].forEach(s=>$(s).addEventListener("input", renderEstacas));
$("#f-seg").addEventListener("input", ()=>{ renderEstacas(); renderBlocos(); renderEnsaios(); renderItens(); });
$("#t-estacas").addEventListener("click", ev=>{ const tr = ev.target.closest("tr[data-id]"); if(tr) abrirEstaca(tr.dataset.id); });

function nomeEtapa(id){ for(const t in ETAPAS){ const x = ETAPAS[t].find(e=>e.id===id); if(x) return x.nome; } return id; }
function linhaApont(a, comEstaca){
  const e = estacaPorId(a.estacaId), r = C.res[a.id] || {};
  return `<tr><td>${fmtData(a.data)}</td>${comEstaca?`<td><b>${esc(e?e.estaca:"?")}</b> <span class="muted">${esc(e?nomeSegmento(e.segmento):"")}</span></td>`:""}<td>${esc(nomeEtapa(a.etapa))}${r.invalido?'<br><span class="ap-inv">após a conclusão da etapa – não contabilizado</span>':""}</td>
    <td>${esc(a.hi||"")}–${esc(a.hf||"")}</td><td class="num">${fmt(r.horas,2)}</td><td class="num">${fmt(r.cotaIni)}</td><td class="num">${fmt(a.cota)}</td><td class="num">${fmt(r.metros)}</td>
    <td class="num">${fmt(r.prod)}</td><td class="num">${fmt(a.volume)}</td><td>${esc(nomeEquip(a))}</td><td>${esc(a.equipe||"")}</td><td>${a.concluida?"✔":""}</td>
    <td style="white-space:normal;min-width:140px">${esc(a.obs||"")}</td>
    <td>${podeEt(a.etapa) ? `<button class="btn sec sm" data-edit="${esc(a.id)}">Editar</button> <button class="btn danger sm" data-del="${esc(a.id)}">Excluir</button>` : ""}</td></tr>`;
}
const MAX_LINHAS = 300;                       // a tabela inteira trava a busca quando há milhares de apontamentos
const cabApont = comEstaca => `<thead><tr><th>Data</th>${comEstaca?"<th>Estaca</th>":""}<th>Etapa</th><th>Horário</th><th class="num">Horas</th><th class="num">Cota ini.</th><th class="num">Cota fim</th><th class="num">Metros</th><th class="num">m/h</th><th class="num">Vol. m³</th><th>Equipamento</th><th>Equipe</th><th>Concl.</th><th>Obs.</th><th></th></tr></thead>`;

function renderLanc(){
  const de = $("#l-de").value, ate = $("#l-ate").value, q = $("#l-busca").value.trim().toLowerCase();
  const lista = S.apontamentos.filter(a=>{
    const e = estacaPorId(a.estacaId);
    return (!de || a.data>=de) && (!ate || a.data<=ate) && (!q || [e?.estaca, e?.segmento, nomeEquip(a), a.equipe, a.obs, nomeEtapa(a.etapa)].join(" ").toLowerCase().includes(q));
  }).sort((x,y)=>(y.data+(y.hi||"")).localeCompare(x.data+(x.hi||"")));
  $("#l-count").textContent = `${lista.length} apontamentos` + (lista.length > MAX_LINHAS ? ` · mostrando os ${MAX_LINHAS} mais recentes; use a busca ou as datas para ver os outros` : "");
  $("#t-lanc").innerHTML = cabApont(true) + `<tbody>${lista.slice(0, MAX_LINHAS).map(a=>linhaApont(a,true)).join("") || '<tr><td colspan="15" class="muted">Nenhum apontamento. Toque numa estaca da planta ou da aba Estacas para lançar.</td></tr>'}</tbody>`;
}
["#l-de","#l-ate","#l-busca"].forEach(s=>$(s).addEventListener("input", renderLanc));
document.addEventListener("click", ev=>{
  const ed = ev.target.closest("[data-edit]"), dl = ev.target.closest("[data-del]");
  if (ed){ const a = S.apontamentos.find(x=>x.id===ed.dataset.edit); if(a) abrirFicha(a.estacaId, a); }
  if (dl){
    const a = S.apontamentos.find(x=>x.id===dl.dataset.del); if(!a) return;
    const e = estacaPorId(a.estacaId);
    if (confirm(`Excluir o apontamento de ${e?e.estaca:""} – ${nomeEtapa(a.etapa)} em ${fmtData(a.data)}?`)){
      S.apontamentos = S.apontamentos.filter(x=>x.id!==a.id); salvar(); render();
      if ($("#dlg").open && e) abrirFicha(e.id); toast("Apontamento excluído");
    }
  }
});

/* ===================== PROGRAMAÇÃO SEMANAL ===================== */
const isoDe = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const somaDias = (iso, n) => { const d = new Date(iso+"T12:00"); d.setDate(d.getDate()+n); return isoDe(d); };
const segundaDe = iso => { const d = new Date(iso+"T12:00"); const w = (d.getDay()+6)%7; d.setDate(d.getDate()-w); return isoDe(d); };
let SEMANA = null;
const difDias = (a, b) => Math.round((new Date(b+"T12:00") - new Date(a+"T12:00"))/864e5);
/* Curvas diárias do P6 (recurso ponderador), publicadas pelo Painel Gerencial: c = [primeiroDiaISO, v0, v1, ...].
   Avanço de uma atividade na data = acumulado até a data / total. cp = linha de base, ct = tendência. */
const CURVA = {bl: "cp", td: "ct"};
function fracCurva(c, iso){
  if (!c || c.length < 2) return null;
  const n = difDias(c[0], iso); let a = 0, t = 0;
  for (let i = 1; i < c.length; i++){ t += c[i]; if (i - 1 <= n) a += c[i]; }
  return t ? a/t : null;
}
// primeiro dia em que a curva atinge a fração q (0–1) do total
function diaDaFracao(c, q){
  let t = 0; for (let i = 1; i < c.length; i++) t += c[i];
  let a = 0; for (let i = 1; i < c.length; i++){ a += c[i]; if (a >= q*t - 1e-9 && c[i] > 0) return somaDias(c[0], i - 1); }
  return somaDias(c[0], c.length - 2);
}
// avanço previsto de um conjunto de atividades na data, ponderado pelo peso de cada uma (null se faltar curva)
function fracAtividades(ativs, iso, campo){
  let W = 0, A = 0;
  for (const o of ativs){ if (!o || !(o.peso > 0)) continue; const f = fracCurva(o[CURVA[campo]], iso); if (f == null) return null; W += o.peso; A += o.peso*f; }
  return W ? A/W : null;
}
// curva da execução das estacas do grupo (perfuração/cravação), usada para distribuir as estacas no tempo
const curvaExec = (grupo, k) => GRUPOS.get(grupo)?.execucao?.[CURVA[k]] || null;
const ordNome = (a, b) => a.estaca.localeCompare(b.estaca, "pt-BR", {numeric:true});
// Uma data por estaca e por fonte, para que cada estaca entre em uma única semana:
//  - baseline / tendência: as estacas do grupo do cronograma seguem a curva diária da execução do grupo no P6
//    (perfuração/cravação); sem a curva, distribuídas uniformemente entre o início da execução e o arrasamento;
//  - plano de ação (estacas raiz): data de início da estaca no plano;
//  - realizado: data em que a execução foi concluída (injeção de argamassa / concretagem).
function datasPorEstaca(){
  const D = new Map(S.estacas.map(e=>[e.id, {}]));
  const membros = new Map();
  for (const e of S.estacas){ const p = PESO.get(e.id); if (p) (membros.get(p.grupo) || membros.set(p.grupo, []).get(p.grupo)).push(e); }
  for (const lista of membros.values()){
    lista.sort(ordNome);
    const p = PESO.get(lista[0].id), n = lista.length;
    for (const [k, j] of [["bl", p.exBl], ["td", p.exTd]]){
      if (!j[0] || !j[1]) continue;
      const dur = Math.max(0, difDias(j[0], j[1])), c = curvaExec(p.grupo, k);
      lista.forEach((e, i)=>{ D.get(e.id)[k] = c ? diaDaFracao(c, (i + 0.5) / n) : somaDias(j[0], Math.floor((i + 0.5) / n * (dur + 1))); D.get(e.id)["jan_"+k] = j; });
    }
  }
  for (const e of S.estacas){
    const pl = PLANO.get(e.id); if (e.tipo==="RAIZ" && pl) D.get(e.id).pl = pl.ini;
    const s = C.statusEst[e.id]; if (s.dataExec) D.get(e.id).real = s.dataExec;
  }
  return D;
}
function renderSemana(){
  const area = valorSeg("s-area"), disc = valorSeg("s-disc");
  const lista = filtraEstacas(area, disc, "");
  const DT = datasPorEstaca();
  const fontes = ["bl", "td", "pl", "real"];
  const temPlano = lista.some(e=>e.tipo==="RAIZ");
  const usadas = temPlano ? fontes : ["bl", "td", "real"];
  // contagem: uma vez por estaca e fonte, na semana da sua data
  const porSemana = new Map();
  for (const e of lista){ const d = DT.get(e.id);
    for (const k of usadas){ if (!d[k]) continue; const w = segundaDe(d[k]);
      const c = porSemana.get(w) || porSemana.set(w, {bl:[], td:[], pl:[], real:[]}).get(w); c[k].push(e); } }
  const hj = segundaDe(hoje());
  if (!SEMANA) SEMANA = hj;
  if (!porSemana.size){ $("#t-semanas").innerHTML = '<tr><td class="muted">Sem datas para o recorte.</td></tr>'; $("#sem-det").innerHTML = ""; return; }
  const semanas = [...porSemana.keys()].sort();
  const tot = Object.fromEntries(usadas.map(k=>[k, 0]));
  const linhas = semanas.map(w=>{ const c = porSemana.get(w); usadas.forEach(k=>tot[k] += c[k].length);
    return `<tr tabindex="0" class="click ${w===SEMANA?"sel":""}" data-sem="${w}"><td>${fmtData(w).slice(0,5)} – ${fmtData(somaDias(w,6))}${w===hj?' <span class="pill run">atual</span>':""}</td>
      ${usadas.map(k=>`<td class="num">${c[k].length||""}</td>`).join("")}</tr>`; }).join("");
  $("#t-semanas").innerHTML = `<thead><tr><th>Semana</th><th class="num">Baseline</th><th class="num">Tendência</th>${temPlano?'<th class="num">Plano (raiz)</th>':""}<th class="num">Realizado</th></tr></thead>
    <tbody>${linhas}</tbody>
    <tfoot><tr><th>Total (${lista.length} estacas no recorte)</th>${usadas.map(k=>`<th class="num">${tot[k]}</th>`).join("")}</tr></tfoot>`;
  const sw = SEMANA, sf = somaDias(sw, 6), c = porSemana.get(sw) || {bl:[], td:[], pl:[], real:[]};
  $("#sem-tit").textContent = `Semana de ${fmtData(sw)} a ${fmtData(sf)}`;
  const chip = (e, d) => { const s = C.statusEst[e.id], cls = s.status==="Concretada"?"ok":s.status==="Em execução"?"run":s.status==="Interferência"?"bad":"";
    return `<span class="chip ${cls}" role="button" tabindex="0" data-id="${esc(e.id)}" title="${esc(nomeSegmento(e.segmento))} · ${esc(e.estaca)} · ${tipoNome(e)} · ${s.status}${d?` · ${fmtData(d)}`:""}">${esc(e.estaca)}${d?` <span class="muted">${fmtData(d).slice(0,5)}</span>`:""}</span>`; };
  const coluna = (titulo, k, grupoDe, nomeGrupo) => {
    const es = c[k].slice().sort((a,b)=>(DT.get(a.id)[k]).localeCompare(DT.get(b.id)[k]) || ordNome(a,b));
    const grp = new Map();
    es.forEach(e=>{ const g = grupoDe(e); (grp.get(g) || grp.set(g, []).get(g)).push(e); });
    const corpo = [...grp.entries()].map(([g, l])=>`<div class="sem-grp">${nomeGrupo(g, l)}</div><div class="chips">${l.map(e=>chip(e, DT.get(e.id)[k])).join("")}</div>`).join("");
    return `<div class="sem-col"><h3><span>${titulo}</span><span class="muted">${es.length} estacas</span></h3>${corpo || '<p class="muted" style="margin:4px 0">Nenhuma estaca na semana.</p>'}</div>`;
  };
  const grupoCrono = e => PESO.get(e.id)?.grupo;
  const nomeCrono = k => (g, l) => { const j = DT.get(l[0].id)["jan_"+k];
    return `${esc(nomeSegmento(l[0].segmento))} · ${esc(GRUPOS.get(g)?.nome || "")}${j?` <span class="muted">· grupo de ${fmtData(j[0]).slice(0,5)} a ${fmtData(j[1]).slice(0,5)}</span>`:""}`; };
  const colunas = [
    coluna("Baseline", "bl", grupoCrono, nomeCrono("bl")),
    coluna(ROTULO_TD, "td", grupoCrono, nomeCrono("td"))
  ];
  if (temPlano) colunas.push(coluna("Plano de ação (estacas raiz)", "pl", e=>PLANO.get(e.id)?.equipamento || "", g=>esc(g)));
  colunas.push(coluna("Realizado (concretadas)", "real", e=>nomeSegmento(e.segmento), g=>esc(g)));
  $("#sem-det").innerHTML = `<div class="sem-cols">${colunas.join("")}</div>
    <p class="muted" style="font-size:12px;margin:10px 0 0">Cada estaca aparece em uma única semana. Baseline e tendência: as estacas de cada grupo do cronograma seguem a curva diária da execução do grupo no P6 (perfuração/cravação). Plano: data da estaca. Realizado: data de conclusão da injeção (raiz) ou da concretagem (metálicas). Cor: cinza = não iniciada · amarelo = em execução · verde = concluída.</p>`;
}
$("#t-semanas").addEventListener("click", ev=>{ const tr = ev.target.closest("tr[data-sem]"); if (tr){ SEMANA = tr.dataset.sem; renderSemana(); } });
$("#sem-ant").onclick = () => { SEMANA = somaDias(SEMANA || segundaDe(hoje()), -7); renderSemana(); };
$("#sem-prox").onclick = () => { SEMANA = somaDias(SEMANA || segundaDe(hoje()), 7); renderSemana(); };
$("#sem-hoje").onclick = () => { SEMANA = segundaDe(hoje()); renderSemana(); const tr = document.querySelector(`#t-semanas tr[data-sem="${SEMANA}"]`); if (tr) tr.scrollIntoView({block:"center"}); };
$("#sem-det").addEventListener("click", ev=>{ const c = ev.target.closest("[data-id]"); if (c) abrirEstaca(c.dataset.id); });

/* ===================== DETALHE / FORMULÁRIO ===================== */
// clique numa estaca (planta, listas, 3D): vista explodida para todos; a ficha de apontamentos abre pelo botão dela
function abrirEstaca(id){ VX.abrir(id); }
// histórico de uma estaca (só o administrador): quem lançou, alterou ou excluiu, com o antes e o depois.
// Exclusão de apontamento pode ser desfeita por quem lança estacas (volta o apontamento como era).
const NOME_HIST = { apontamento: "apontamento", armacao: "armação", interferencia: "interferência", blocos: "bloco", ensaio: "prova de carga" };
const ACAO_HIST = { criar: "lançou", alterar: "alterou", excluir: "excluiu" };
async function mostrarHistorico(id){
  const el = $("#hist-l"); if (!el) return;
  let l; try { l = await window.FB.E.historicoDe(id); } catch(e){ el.textContent = "Não foi possível ler o histórico: " + (e.code || e.message); return; }
  const js = s => { try { return s ? JSON.parse(s) : null; } catch(e){ return null; } };
  el.innerHTML = l.length ? `<table class="t-hist"><tbody>${l.map(h=>{
    const d = js(h.depois) || js(h.antes) || {};
    const oque = h.tipo === "apontamento" ? `${esc(d.etapa || "")} ${d.data ? "de " + fmtData(d.data) : ""}` : h.tipo === "armacao" ? (d.t || []).map((x,i)=>x?.m ? "T"+(i+1) : "").filter(Boolean).join(", ") + " montado(s)" : "";
    const desfaz = CAMPO && h.tipo === "apontamento" && h.acao === "excluir" && h.antes && !S.apontamentos.some(a=>a.id===h.item)
      ? ` <button type="button" class="btn sec sm" data-restaura="${esc(h.id)}">Restaurar</button>` : "";
    return `<tr><td>${h.em ? h.em.toLocaleDateString("pt-BR") + " " + h.em.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}) : ""}</td><td><b>${esc(h.porNome || h.por || "—")}</b></td>
      <td>${ACAO_HIST[h.acao] || esc(h.acao)} ${NOME_HIST[h.tipo] || esc(h.tipo)} ${oque}${h.migracao ? ' <span class="muted">(atribuído na migração)</span>' : ""}${desfaz}</td></tr>`; }).join("")}</tbody></table>`
    : "Nenhuma alteração registrada ainda.";
  el.querySelectorAll("[data-restaura]").forEach(b=>b.onclick = () => {
    const h = l.find(x=>x.id===b.dataset.restaura), a = js(h.antes); if (!a) return;
    if (!confirm(`Restaurar o apontamento ${a.etapa} de ${fmtData(a.data)}?`)) return;
    S.apontamentos.push(a); salvar(); render(); abrirFicha(id); toast("Apontamento restaurado");
  });
}
function abrirFicha(id, editar, lancar){
  if (!INTERNO){ VX.abrir(id); return; }   // público: só a vista explodida
  C = calcular();
  const e = estacaPorId(id); if(!e) return;
  const s = C.statusEst[id];
  const aps = emOrdem(S.apontamentos.filter(a=>a.estacaId===id));
  const ets = etapasDe(e);
  // etapas já concluídas (por outro apontamento que não o que está sendo editado) ficam bloqueadas
  const conclPor = {};
  aps.forEach(x=>{ if (x.concluida && !conclPor[x.etapa]) conclPor[x.etapa] = x; });
  // bloqueada: já existe apontamento de conclusão; só é liberada ao editar um apontamento válido da própria etapa
  const bloqueada = t => !!conclPor[t] && !(editar && editar.etapa===t && !C.res[editar.id]?.invalido);
  const livres = ets.filter(t=>!bloqueada(t.id) && podeEt(t.id));
  const a = editar || {data: hoje(), etapa: (livres.find(t=>t.id===s.proxEtapa?.id) || livres[0] || ets[0]).id};
  const tipoE = e.tipo==="RAIZ" ? "RAIZ" : "METALICA";
  const ultimoEquip = [...S.apontamentos].reverse().find(x=>x.etapa===a.etapa && S.equipamentos[x.equipamentoId] && S.equipamentos[x.equipamentoId].ativo!==false && (S.estacas.find(y=>y.id===x.estacaId)?.tipo==="RAIZ") === (tipoE==="RAIZ"));
  // lista por ID: equipamentos ativos do tipo da estaca; o do próprio apontamento entra mesmo se inativo,
  // e um nome antigo digitado (sem cadastro) aparece como "txt:<nome>" para não se perder ao editar
  const eqAtual = editar ? (a.equipamentoId || (a.equipamento ? "txt:" + a.equipamento : "")) : ultimoEquip?.equipamentoId || "";
  const eqOpts = Object.entries(S.equipamentos).filter(([id, q])=>id===eqAtual || (q.ativo!==false && (!q.tipo || q.tipo===tipoE)))
    .map(([id, q])=>[id, q.nome]).sort((x, y)=>x[1].localeCompare(y[1], "pt-BR", {numeric: true}));
  if (eqAtual.startsWith("txt:")) eqOpts.push([eqAtual, eqAtual.slice(4) + " (sem cadastro)"]);
  $("#dlg-t").innerHTML = `${esc(e.estaca)} <span class="muted" style="font-weight:400">· ${tipoNome(e)} · Segmento ${esc(nomeSegmento(e.segmento))} · ${esc(e.bloco_eixo)}</span>`;
  const sp = (l,v) => `<div><span>${l}</span>${v}</div>`;
  const semForm = !CONCRETA || (editar ? !podeEt(editar.etapa) : !livres.length);
  $("#dlg-b").innerHTML = `
    <div style="text-align:right;margin:-4px 0 8px"><button type="button" class="btn sec sm" id="ficha-vx">Vista explodida 3D</button></div>
    <div class="specs">
      ${sp("Coordenadas E / S", `${fmt(e.coord_E,2)} / ${fmt(e.coord_S,2)}`)}
      ${sp("Cota de arrasamento", `EL. ${fmt(e.cota_arrasamento_m)} m`)}
      ${sp("Pé da camisa (projeto)", `EL. ${fmt(e.cota_pe_camisa_m)} m`)}
      ${sp("Pé do pino (projeto)", `EL. ${fmt(e.cota_pe_pino_m)} m`)}
      ${sp("Comprimento camisa", `${fmt(e.comp_camisa_m)} m`)}
      ${sp(e.tipo==="RAIZ"?"Trecho no folhelho Ø350":"Comprimento do pino", `${fmt(e.tipo==="RAIZ"?e.comp_trecho_folhelho_m:e.comp_pino_m)} m`)}
      ${sp(e.tipo==="RAIZ"?"Volume argamassa":"Volume concreto (estaca + pino)", `${fmt(e.vol_total)} m³`)}
      ${sp("Carga de trabalho", e.carga_trabalho_kN!=null?`${fmt(e.carga_trabalho_kN,0)} kN`:"–")}
      ${ensaiosDe(e.id).map(x=>sp(`${x.tag} · ${ENSAIO_NOME[x.tipo]}`, CAMPO && (concretadaEm(x.estacaId) || S.ensaios[x.tag]) ? `executada em ${inpEnsaio(x)}` : S.ensaios[x.tag] ? `executada em ${fmtData(S.ensaios[x.tag].data)}` : `programada${concretadaEm(x.estacaId) ? "" : " · libera depois da concretagem"}`)).join("")}
      ${sp("Documento", esc(e.documento||"–"))}
    </div>
    ${(()=>{ const p = PESO.get(e.id); if(!p) return "";
      const g = GRUPOS.get(p.grupo);
      return `<div class="info"><b>Cronograma:</b> ${esc(g.nome || "grupo " + g.grupo)}<br>Execução prevista: baseline <b>${fmtData(p.exBl[0])} a ${fmtData(p.exBl[1])}</b> ${VE_CRON ? ` · tendência <b>${fmtData(p.exTd[0])} a ${fmtData(p.exTd[1])}</b>` : ""}${s.dataArr?` · arrasada em <b>${fmtData(s.dataArr)}</b>`:""}</div>`; })()}
    <div class="stages">${ets.map(t=>`<div class="stage ${s.concl.has(t.id)?"ok":s.iniciadas.has(t.id)?"run":""}"><b>${t.id}</b> ${esc(t.nome)}<br><span class="muted">${s.concl.has(t.id)?"Concluída"+(conclPor[t.id]?" em "+fmtData(conclPor[t.id].data):""):s.iniciadas.has(t.id)?"Em execução":"Pendente"}</span></div>`).join("")}${
      e.tipo==="RAIZ" ? `<div class="stage ${s.curado?"ok":s.curaFim?"run":""}"><b>CURA</b> Cura da argamassa (${CURA_DIAS} dias, automática)<br><span class="muted">${s.curaFim ? (s.curado ? "Concluída em " : "Em cura até ") + fmtData(s.curaFim) : "Começa após a injeção"}</span></div>` : ""}</div>
    ${e.tipo==="RAIZ" && s.bloco ? (()=>{ const b = C.blocos[s.bloco];
      return `<div class="info"><b>Bloco ${esc(b.nome)}:</b> ${b.nExec}/${b.n} estacas injetadas · ${b.nCurado} curadas · situação: <b>${esc(b.status)}</b>${b.datas.ARR ? ` · arrasado em ${fmtData(b.datas.ARR)}` : ""}${b.datas.ARMCONC ? ` · concretado em ${fmtData(b.datas.ARMCONC)}` : ""}<br><span class="muted">Arrasamento, forma, armadura/concretagem e cura do bloco são lançados por bloco, na aba Estacas.</span></div>`; })() : ""}
    ${(()=>{ const at = s.intAtiva, enc = s.ints.filter(i=>i.fim); let h = "";
      if (at) h += `<div class="info interf"><b>Interferência desde ${fmtData(at.data)}</b>${at.obs ? ` – ${esc(at.obs)}` : ""}<br>
        <span class="muted">Estaca em pausa: aparece em vermelho e fica fora da produção. O próximo apontamento lançado nela encerra a interferência.</span>
        ${CAMPO ? `<br><button type="button" class="btn sec sm" id="int-rem" style="margin-top:6px">Remover (lançada por engano)</button>` : ""}</div>`;
      if (enc.length) h += `<div class="muted" style="font-size:12px;margin:4px 0 8px">Interferências encerradas: ${enc.map(i=>`${fmtData(i.data)} a ${fmtData(i.fim)}${i.obs ? ` (${esc(i.obs)})` : ""}`).join(" · ")}</div>`;
      if (CAMPO && !at && s.status!=="Concretada") h += `<details class="int-nova"><summary>Registrar interferência</summary>
        <form id="frm-int" class="form"><label>Data da ocorrência<input type="date" name="data" value="${hoje()}" required></label>
        <label class="full">O que foi encontrado<input name="obs" placeholder="ex.: obstrução a −8 m; equipe passou para a próxima estaca"></label>
        <div class="actions"><button class="btn bad" type="submit">Registrar interferência</button></div></form></details>`;
      return h; })()}
    <h3 style="font-size:14px;margin:6px 0">Apontamentos</h3>
    <div style="overflow:auto"><table>${cabApont(false)}<tbody>${aps.map(x=>linhaApont(x,false)).join("") || '<tr><td colspan="14" class="muted">Nenhum apontamento ainda.</td></tr>'}</tbody></table></div>
    ${EDITOR ? `<details class="hist" id="hist"><summary>Histórico de alterações (quem lançou e alterou)</summary><div id="hist-l" class="muted">Carregando…</div></details>` : ""}
    ${semForm && CAMPO ? '<div class="info" style="margin-top:14px"><b>Todas as etapas desta estaca estão concluídas.</b> Para corrigir algo, use Editar no apontamento correspondente.</div>' : ""}
    <h3 style="font-size:14px;margin:14px 0 0;${semForm?"display:none":""}">${editar?"Editar apontamento":"Novo apontamento"}</h3>
    <form class="form" id="frm" style="${semForm?"display:none":""}">
      <label>Etapa<select name="etapa">${ets.map(t=>`<option value="${t.id}" ${t.id===a.etapa?"selected":""} ${bloqueada(t.id)||!podeEt(t.id)?"disabled":""}>${t.id} – ${esc(t.nome)}${bloqueada(t.id)?" (concluída)":!podeEt(t.id)?" (sem permissão)":""}</option>`).join("")}</select></label>
      <label>Data<input type="date" name="data" value="${esc(a.data||"")}" required></label>
      <label>Hora início<input type="time" name="hi" value="${esc(a.hi||"")}"></label>
      <label>Hora fim<input type="time" name="hf" value="${esc(a.hf||"")}"></label>
      <label data-m="cota">Cota inicial (m) <small>opcional</small><input name="cotaIni" inputmode="decimal" value="${esc(a.cotaIni??"")}" placeholder="auto"></label>
      <label data-m="cota">Cota atingida (m)<input name="cota" inputmode="decimal" value="${esc(a.cota??"")}" placeholder="ex.: -19,90"></label>
      <label data-m="volume">Volume (m³)<input name="volume" inputmode="decimal" value="${esc(a.volume??"")}"></label>
      <label>Equipamento<select name="equipamento"><option value="">${eqOpts.length ? "— sem equipamento —" : "— cadastre na aba Dados —"}</option>${eqOpts.map(([v, n])=>`<option value="${esc(v)}" ${v===eqAtual?"selected":""}>${esc(n)}</option>`).join("")}</select></label>
      <label>Equipe / encarregado<input name="equipe" list="dl-equipe" value="${esc(a.equipe ?? (editar?"":ultimoEquip?.equipe||""))}"></label>
      <label class="full">Observações / ocorrências<textarea name="obs" rows="2">${esc(a.obs||"")}</textarea></label>
      <label class="chk full"><input type="checkbox" name="concluida" ${a.concluida?"checked":""}> Etapa concluída nesta estaca</label>
      ${editar ? "" : (()=>{ // contraventamento é feito por conjunto de camisas: o mesmo apontamento vale para as vizinhas marcadas
        const p0 = {x: e.coord_E, y: e.coord_S};
        const viz = S.estacas.filter(x=>x.id!==id && x.tipo==="METALICA" && x.segmento===e.segmento && x.coord_E!=null && !C.statusEst[x.id]?.concl.has("MC"))
          .map(x=>({x, d: Math.hypot(x.coord_E - p0.x, x.coord_S - p0.y)})).filter(v=>v.d < 13).sort((a, b)=>a.d - b.d).slice(0, 8);
        return viz.length ? `<div class="full conj" data-m="conj"><span class="muted">Contraventamento feito em conjunto: lançar também nas vizinhas</span>
          <div class="conj-l">${viz.map(v=>`<label class="chk"><input type="checkbox" name="conj" value="${esc(v.x.id)}"> ${esc(v.x.estaca)} <small class="muted">${fmt(v.d, 1)} m</small></label>`).join("")}</div></div>` : ""; })()}
      <div class="full muted" id="frm-info" style="font-size:12px"></div>
      <div class="actions">${editar?'<button type="button" class="btn sec" id="frm-cancel">Cancelar edição</button>':""}<button class="btn" type="submit">${editar?"Salvar alterações":"Lançar apontamento"}</button></div>
    </form>
    <datalist id="dl-equipe">${[...new Set(S.apontamentos.map(x=>x.equipe).filter(Boolean))].map(v=>`<option value="${esc(v)}">`).join("")}</datalist>`;
  $("#ficha-vx").onclick = () => VX.abrir(id);
  const frm = $("#frm");
  const ajusta = () => {
    const et = ets.find(t=>t.id===frm.etapa.value);
    frm.querySelectorAll("[data-m]").forEach(l=>l.style.display = l.dataset.m===et.medida || (l.dataset.m==="conj" && et.id==="MC") ? "" : "none");
    let info = "";
    if (et.medida==="cota") info = `Cota de projeto para esta etapa: EL. ${fmt(e[et.alvo])} m. Metros = cota inicial − cota atingida (cota inicial automática: ${et.ref==="arrasamento"?"arrasamento ou última cota lançada":"pé real da camisa ou última cota lançada"}).`;
    if (et.medida==="volume") info = `Volume de projeto: ${fmt(e.vol_total)} m³.`;
    $("#frm-info").textContent = info;
  };
  frm.etapa.addEventListener("change", ajusta); ajusta();
  const fInt = $("#frm-int");
  if (fInt) fInt.onsubmit = ev => {
    ev.preventDefault();
    const f = new FormData(fInt), data = f.get("data"); if (!data) return alert("Informe a data da ocorrência.");
    if (data > hoje()) return alert(`${fmtData(data)} é uma data futura. Corrija a data da ocorrência.`);
    S.interferencias ||= {};
    S.interferencias[id] = [...(S.interferencias[id] || []), {id: uid(), data, obs: f.get("obs").trim(), criadoEm: new Date().toISOString()}];
    salvar(); render(); abrirFicha(id); toast("Interferência registrada: estaca em pausa");
  };
  if ($("#int-rem")) $("#int-rem").onclick = () => {
    if (!confirm("Remover esta interferência? Use só se ela foi lançada por engano.")) return;
    const resto = (S.interferencias[id] || []).filter(i=>i.id!==s.intAtiva.id);
    if (resto.length) S.interferencias[id] = resto; else delete S.interferencias[id];
    salvar(); render(); abrirFicha(id); toast("Interferência removida");
  };
  if (editar) $("#frm-cancel").onclick = () => abrirFicha(id);
  frm.onsubmit = ev => {
    ev.preventDefault();
    const f = new FormData(frm), et = ets.find(t=>t.id===f.get("etapa"));
    const reg = {
      id: editar ? editar.id : uid(), estacaId: id, etapa: et.id, data: f.get("data"),
      hi: f.get("hi")||"", hf: f.get("hf")||"",
      cotaIni: et.medida==="cota" ? num(f.get("cotaIni")) : null,
      cota: et.medida==="cota" ? num(f.get("cota")) : null,
      volume: et.medida==="volume" ? num(f.get("volume")) : null,
      ...(v => v.startsWith("txt:") ? {equipamento: v.slice(4)} : v ? {equipamentoId: v} : {})(f.get("equipamento")),
      equipe: f.get("equipe").trim(), obs: f.get("obs").trim(),
      concluida: f.get("concluida")==="on", criadoEm: editar?.criadoEm || new Date().toISOString(), alteradoEm: new Date().toISOString()
    };
    if (!reg.data) return alert("Informe a data.");
    if (reg.data > hoje()) return alert(`${fmtData(reg.data)} é uma data futura. Corrija a data do apontamento.`);
    for (const [k, nome] of et.medida==="cota" ? [["cotaIni", "Cota inicial"], ["cota", "Cota atingida"]] : et.medida==="volume" ? [["volume", "Volume"]] : [])
      if (f.get(k).trim() && reg[k]==null) return alert(`${nome}: "${f.get(k).trim()}" não é um número. Escreva só o valor, ex.: ${k==="volume" ? "33,5" : "-19,90"}.`);
    if (reg.volume!=null && reg.volume <= 0) return alert("O volume tem de ser maior que zero.");
    if (bloqueada(et.id)) return alert(`A etapa "${et.nome}" já foi concluída nesta estaca em ${fmtData(conclPor[et.id].data)}. Para corrigir, edite aquele apontamento.`);
    if (editar && editar.concluida && !reg.concluida && aps.some(x=>x.id!==editar.id && x.etapa===et.id && (x.data+(x.hi||"")) > (editar.data+(editar.hi||"")))
        && !confirm("Ao desmarcar a conclusão, os apontamentos posteriores desta etapa voltam a ser contabilizados. Continuar?")) return;
    // possível, mas fora do comum: pede confirmação
    const conf = [], horas = (minutos(reg.hi, reg.hf) || 0) / 60, faltam = ets.slice(0, ets.indexOf(et)).filter(t=>!conclPor[t.id]).map(t=>t.nome);
    if (reg.cota!=null && reg.cota > (e.cota_arrasamento_m ?? 99)) conf.push("A cota atingida está acima da cota de arrasamento.");
    if (reg.cota!=null && e[et.alvo]!=null && reg.cota < e[et.alvo] - 3) conf.push(`A cota atingida (${fmt(reg.cota)} m) está mais de 3 m abaixo da de projeto (${fmt(e[et.alvo])} m).`);
    if (reg.volume!=null && e.vol_total && reg.volume > 2*e.vol_total) conf.push(`O volume (${fmt(reg.volume)} m³) é mais que o dobro do de projeto (${fmt(e.vol_total)} m³).`);
    if (horas > 14) conf.push(`O horário dá ${fmt(horas, 1)} horas de trabalho (${reg.hi} a ${reg.hf}).`);
    if (reg.concluida && faltam.length && (et.id===ETAPA_PLANO[e.tipo] || et.cronograma)) conf.push(`Ainda sem conclusão nesta estaca: ${faltam.join(", ")}.`);
    if (conf.length && !confirm(conf.join("\n") + "\n\nConfirmar mesmo assim?")) return;
    const pos = editar ? S.apontamentos.findIndex(x=>x.id===editar.id) : -1;
    if (editar && pos < 0) return alert("Este apontamento foi excluído por outra pessoa enquanto você editava. Nada foi gravado: lance de novo se ele ainda valer.");
    if (editar) S.apontamentos[pos] = reg; else S.apontamentos.push(reg);
    const conj = et.id==="MC" && !editar ? f.getAll("conj") : [];
    for (const vid of conj) S.apontamentos.push({...reg, id: uid(), estacaId: vid});
    const nomes = conj.map(v=>estacaPorId(v)?.estaca).join(", ");
    salvar(); render(); abrirFicha(id); toast(editar ? "Apontamento atualizado" : conj.length ? `Contraventamento lançado em ${e.estaca} e ${nomes}` : s.intAtiva && reg.data >= s.intAtiva.data ? "Apontamento lançado · interferência encerrada" : "Apontamento lançado");
  };
  if (!$("#dlg").open) $("#dlg").showModal();
  $("#hist")?.addEventListener("toggle", ev=>{ if (ev.target.open) mostrarHistorico(id); }, {once:true});
  // vindo do botão "Lançar apontamento" da vista: vai direto ao formulário, já na próxima etapa
  if (lancar && !semForm) requestAnimationFrame(()=>{ frm.scrollIntoView({block:"start", behavior:"smooth"}); frm.querySelector("[name=data]")?.focus({preventScroll:true}); });
}
$("#dlg-x").onclick = () => $("#dlg").close();

/* ===================== ARMAÇÃO: TRAMOS ===================== */
// A armação de cada estaca é montada em tramos (barras de até 12 m, emendados por traspasse na instalação).
// A produção aponta, estaca por estaca, cada tramo montado e a espera dele (S.armacao: {estacaId: {t: [{m, e}]}},
// m = data da montagem, e = data da espera).
// Só quem tem o papel "produção" ou edita vê e lança (por enquanto).
const PRODUCAO = document.body.dataset.lancaArm === "1";   // aponta os tramos de armação
// quem vê a planta pintada pela armação e o resumo do Painel: produção, editores e gerentes
const VE_ARM = INTERNO;
if (VE_ARM) document.body.dataset.vearm = "1";
// tramos de projeto (m, de cima para baixo) lidos dos desenhos de armação; as demais estacas são estimadas
const TRAMOS_PROJ = [
  {seg:"01A", tipo:"RAIZ", blocos:["B1","B2","B3","B4","B5"], t:[12, 12, 9], doc:"DWG-00014-A2", nome:"Raiz, blocos B1 a B5"},
  {seg:"01A", tipo:"RAIZ", blocos:["B6"], t:[12, 12, 9.05], doc:"DWG-00014-A2", nome:"Raiz, bloco B6"},
  {seg:"04", tipo:"RAIZ", t:[12, 7.25, 10.8], doc:"DWG-00201-0", nome:"Raiz, blocos B7 a B9"},
  {seg:"01A", estacas:["1-A","1-B","2-A","2-B","2-C","2-D","2-E"], t:[12, 12, 11.27], doc:"DWG-00012-B", nome:"Ø1219: 1-A, 1-B, 2-A a 2-E"},
  {seg:"01A", estacas:["1-H","2-H"], t:[12, 12, 8.51], doc:"DWG-00012-B", nome:"Ø1219: 1-H e 2-H"},
  {seg:"01A", estacas:["0-A","0-B","1-C","2-F","2-G"], t:[12, 12, 6.95, 6.95], doc:"DWG-00013-B", nome:"0-A, 0-B, 1-C, 2-F, 2-G"},
  {seg:"01A", estacas:["0-C1","0-C2","0-D1","0-D2","1-E1","1-E2","1-F1","1-F2","1-G1","1-G2"], t:[12, 11.85, 6.48, 6.48], doc:"DWG-00013-B", nome:"0-C1 a 1-G2 (10 estacas)"}];
const _tramos = new Map();
function tramosDe(e){
  if (_tramos.has(e.id)) return _tramos.get(e.id);
  const i = TRAMOS_PROJ.findIndex(r=>r.seg===e.segmento && (r.estacas ? r.estacas.includes(e.estaca) : r.tipo===e.tipo && (!r.blocos || r.blocos.includes(e.bloco_eixo))));
  let r;
  if (i >= 0){ const p = TRAMOS_PROJ[i]; r = {t: p.t, doc: p.doc, estimado: false, grupo: "p" + i, nomeGrupo: `${nomeSegmento(p.seg)} · ${p.nome}`}; }
  else {   // estimado: nos desenhos, a soma dos tramos fica perto do comprimento da estaca + 3 m (espera e emendas)
    const tot = (e.cota_arrasamento_m - e.cota_pe_pino_m) + 3, n = Math.ceil(tot/12);
    const t = [...Array(n - 1).fill(12), +(tot - 12*(n - 1)).toFixed(1)];
    if (n > 1 && t[n-1] < 4) t[n-2] = t[n-1] = +((12 + t[n-1])/2).toFixed(1);   // sem tramo curto demais no pé
    // agrupado por segmento, tipo e quantidade de tramos (os comprimentos estimados variam pouco)
    r = {t, doc: null, estimado: true, grupo: `e|${e.segmento}|${tipoChave(e)}|${n}`, nomeGrupo: `${nomeSegmento(e.segmento)} · ${tipoNome(e)} · ${n} tramos (estimado)`};
  }
  _tramos.set(e.id, r); return r;
}
console.assert(tramosDe({id:"t|x", segmento:"02", tipo:"METALICA", estaca:"x", diametro_mm:1219, cota_arrasamento_m:1.75, cota_pe_pino_m:-28}).t.length === 3, "tramosDe: estimativa");
const ARM_NOME = {nada:"Nenhum tramo pronto", parcial:"Tramos em montagem", pronta:"Pronta para instalar", inst:"Instalada"};
const ARM_COR = () => ({nada: PAL_TEMA.naoIni, parcial:"#f0b400", pronta:"#2a9df4", inst:"#2e8b57"});
const etapaArm = e => etapasDe(e).find(t=>/armação/i.test(t.nome));
function armacaoDe(e, s = C.statusEst[e.id]){
  const tr = tramosDe(e), reg = S.armacao?.[e.id]?.t || [], et = etapaArm(e), inst = !!et && s.concl.has(et.id);
  const prontos = tr.t.map((_, k)=>inst || !!reg[k]?.m), np = prontos.filter(Boolean).length, n = tr.t.length;
  return {...tr, reg, prontos, np, n, estado: inst ? "inst" : np === n ? "pronta" : np ? "parcial" : "nada"};
}
console.assert((()=>{ const r = {t: [12, 12]}; return r.t.map((_, k)=>!![{m:"x"}][k]?.m).join() === "true,false"; })(), "armacaoDe: tramos");
function renderArm(){
  if (!PRODUCAO) return;
  const seg = $("#a-seg").value, tipo = $("#a-tipo").value, q = $("#a-busca").value.trim().toLowerCase(), so = $("#a-pend").checked;
  const l = S.estacas.filter(e=>(!seg || e.segmento===seg) && (!tipo || tipoChave(e)===tipo) && (!q || e.estaca.toLowerCase().includes(q)))
    .map(e=>({e, a: armacaoDe(e)})).filter(x=>!so || x.a.estado==="nada" || x.a.estado==="parcial");
  const cor = ARM_COR(), bt = (e, k, campo, nome, d) => `<button type="button" class="tb ${d ? "ok" : ""}" data-id="${esc(e.id)}" data-k="${k}" data-c="${campo}" title="${d ? `${nome} em ${fmtData(d)} (clique para desfazer)` : "Marcar o tramo como montado"}"${armEditar ? "" : " disabled"}>${nome}${d ? ` <small>${fmtData(d).slice(0, 5)}</small>` : ""}</button>`;
  $("#a-count").textContent = `${l.length} estacas`;
  $("#t-arm").innerHTML = `<thead><tr><th>Estaca</th><th>Situação</th><th>Tramos (de cima para baixo)</th><th>Fonte</th></tr></thead><tbody>${l.slice(0, 300).map(({e, a})=>`<tr>
    <td><b>${esc(e.estaca)}</b><div class="muted" style="font-size:11px">${esc(nomeSegmento(e.segmento))} · ${tipoNome(e)}</div></td>
    <td><i class="lg" style="background:${cor[a.estado]}"></i> ${ARM_NOME[a.estado]}</td>
    <td><div class="tramos">${a.t.map((m, k)=>`<span class="tramo"><b>T${k+1}</b> ${fmt(m)} m ${a.estado==="inst" ? "" : bt(e, k, "m", "Montado", a.reg[k]?.m)}</span>`).join("")}</div></td>
    <td class="muted" style="font-size:11px">${a.estimado ? "estimado (sem desenho)" : esc(a.doc)}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">Nenhuma estaca neste filtro.</td></tr>'}</tbody>`;
}
["#a-seg","#a-tipo","#a-pend"].forEach(s=>$(s).addEventListener("change", renderArm));
$("#a-busca").addEventListener("input", renderArm);
$("#am-data").value = hoje();
// página aberta de um dia para o outro: as datas que ainda estavam em "hoje" acompanham o dia novo
let diaAberto = hoje();
const virarDia = () => { const hj = hoje(); if (hj === diaAberto) return;
  if ($("#am-data").value === diaAberto) $("#am-data").value = hj;
  if (VX.armData === diaAberto) VX.armData = null;
  const c = $("#vx-arm-data"); if (c?.value === diaAberto) c.value = hj;
  diaAberto = hj; render(); };
setInterval(virarDia, 60000);
document.addEventListener("visibilitychange", virarDia);
let armEditar = false;   // evita marcar um tramo sem querer: só com "Apontar" ligado
function modoArmEditar(sim){ armEditar = sim; $("#a-editar").classList.toggle("on", sim); $("#a-editar").textContent = sim ? "Concluir apontamento" : "Apontar tramos"; document.body.classList.toggle("arm-editando", sim); renderArm(); }
$("#a-editar").addEventListener("click", () => modoArmEditar(!armEditar));
document.addEventListener("click", ev=>{ if (armEditar && ev.target.closest("#nav button") && !ev.target.closest('[data-tab="arm"]')) modoArmEditar(false); });
// marca ou desfaz (com confirmação) a montagem do tramo k da estaca; usado pela aba Armação e pela vista explodida
function marcarTramo(id, k, data){
  if (data > hoje()){ toast("A data não pode ser futura"); return false; }
  const e = S.estacas.find(x=>x.id===id), n = tramosDe(e).t.length;
  const r = S.armacao[id] ? structuredClone(S.armacao[id]) : {t: []};
  while (r.t.length < n) r.t.push({});
  if (r.t[k].m){ if (!confirm(`Desfazer a montagem do tramo T${k+1} da estaca ${e.estaca}?`)) return false; delete r.t[k].m; }
  else r.t[k].m = data || hoje();
  r.t = r.t.map(x=>x || {});
  if (r.t.every(x=>!x.m)) delete S.armacao[id]; else S.armacao[id] = {...r, em: new Date().toISOString()};
  salvar(); render(); return true;
}
$("#t-arm").addEventListener("click", ev=>{
  const b = ev.target.closest("button.tb[data-id]"); if (!b || !armEditar) return;
  marcarTramo(b.dataset.id, +b.dataset.k, $("#am-data").value);
});
$("#arm-resumo").addEventListener("click", ev=>{ const c = ev.target.closest(".chip[data-id]"); if (c) abrirEstaca(c.dataset.id); });
// resumo no Painel (mesmo recorte da planta)
function renderArmResumo(ids){
  if (!VE_ARM) return;
  const l = S.estacas.filter(e=>ids.has(e.id)).map(e=>({e, a: armacaoDe(e)})), c = k => l.filter(x=>x.a.estado===k).length;
  const prontas = l.filter(x=>x.a.estado==="pronta"), cor = ARM_COR();
  $("#arm-resumo").innerHTML = `<div class="arm-kp">${["pronta","parcial","nada","inst"].map(k=>`<span><i class="lg" style="background:${cor[k]}"></i>${ARM_NOME[k]}: <b>${c(k)}</b></span>`).join("")}</div>
    ${prontas.length ? `<div class="muted" style="font-size:12px;margin:8px 0 4px">Prontas aguardando instalação:</div><div class="chips">${prontas.map(x=>`<span class="chip click" role="button" tabindex="0" data-id="${esc(x.e.id)}">${esc(x.e.estaca)}</span>`).join("")}</div>` : ""}`;
}

/* ===================== VISTA EXPLODIDA DA ESTACA ===================== */
// Público (sem login) e logados: a estaca em 3D separada nas peças de cada etapa, com datas e quantidades.
// Mostra só dados de execução; observações, horários e equipe ficam de fora.
const CURTO = {R1:"Camisa Ø410", R2:"Pino Ø350", R3:"Armação", R4:"Argamassa", M1:"Camisa", MC:"Contraventamento",
  M2:"Escavação", M3:"Pino em rocha", M4:"Armação", M5:"Concreto", MA:"Arrasamento"};
const VX = {
  r: null, aberto: false, t: 1, alvo: 1, armEditar: false,
  pecasDe(e, s, aps){
    const ets = etapasDe(e), valid = aps.filter(a=>!C.res[a.id]?.invalido);
    const ultCota = id => { const l = valid.filter(a=>a.etapa===id && a.cota!=null); return l.length ? l[l.length-1].cota : null; };
    // cota real só depois da etapa concluída; em andamento a peça mantém o tamanho de projeto e pinta só o trecho feito
    const real = (alvo, v, proj) => s.concl.has(ets.find(x=>x.alvo===alvo && x.medida==="cota")?.id) ? v ?? proj : proj;
    const arr = e.cota_arrasamento_m, peC = real("cota_pe_camisa_m", s.cotaCamisa, e.cota_pe_camisa_m), peP = real("cota_pe_pino_m", s.cotaPino, e.cota_pe_pino_m);
    const dC = e.diametro_mm/1000, dP = (DIAM_PINO[e.diametro_mm] || e.diametro_mm*0.85)/1000;
    // extensão de projeto de cada peça (cotas reais quando já medidas) e diâmetro relativo à camisa
    const ext = {R1:[arr, peC, 1, "tubo"], R2:[peC, peP, dP/dC], R3:[arr, peP, 0.62, "espiral"], R4:[arr, peP, 0.8],
      M1:[arr, peC, 1, "tubo"], MC:[arr, arr-0.8, 1, "vigas"], M2:[arr, peC, 0.93, "solo"], M3:[peC, peP, dP/dC],
      M4:[arr, peP, 0.7, "espiral"], M5:[arr, peP, 0.86], MA:[arr+0.15, arr-0.25, 1.05, "anel"]};
    return ets.map(t=>{
      const [topo, base, k, forma] = ext[t.id];
      const ok = s.concl.has(t.id), ini = s.iniciadas.has(t.id);
      const ap = valid.filter(a=>a.etapa===t.id);
      const fim = ok ? ap.filter(a=>a.concluida).map(a=>a.data).sort().pop() : null;
      // até onde chegou: etapa por cota em andamento mostra só o trecho já executado
      const ating = t.medida==="cota" && !ok ? ultCota(t.id) : null;
      const metros = ap.reduce((m, a)=>m + (C.res[a.id]?.metros || 0), 0);
      const vol = ap.reduce((v, a)=>v + (a.volume || 0), 0);
      const equip = [...new Set(ap.map(a=>S.equipamentos[a.equipamentoId]?.nome || a.equipamento).filter(Boolean))];
      const sit = ok ? "ok" : ini ? (s.status==="Interferência" ? "bad" : "run") : "todo";
      let qtd = "–";
      const proj = t.ref==="arrasamento" ? e.cota_arrasamento_m - e.cota_pe_camisa_m : e.cota_pe_camisa_m - e.cota_pe_pino_m;
      if (t.medida==="cota") qtd = `${metros ? fmt(metros) : ini ? "–" : "0"} / ${fmt(proj)} m` + ((ok && metros) || ating!=null ? ` · pé EL. ${fmt(ok ? base : ating)}` : "");
      if (t.medida==="volume") qtd = `${vol ? fmt(vol) : ini ? "–" : "0"} / ${fmt(e.vol_total)} m³`;
      const arm = forma==="espiral" ? armacaoDe(e, s) : null;
      if (arm) qtd = `${arm.n} tramos (${arm.t.map(m=>fmt(m)).join(" + ")} m)` + (!ok && arm.estado !== "inst" ? ` · ${arm.np}/${arm.n} montados` : "");
      return {t, topo, base, k, forma, ok, ini, fim, ating, qtd, equip, sit, arm};
    });
  },
  abrir(id, manter){
    if (!manter) this.armEditar = false;
    this.modo = "estaca"; this.bloco = null;
    C = calcular();
    const e = estacaPorId(id); if (!e) return;
    const s = C.statusEst[id];
    const aps = emOrdem(S.apontamentos.filter(a=>a.estacaId===id));
    const pecas = this.pecasDe(e, s, aps);
    const SIT = {ok:"Concluída", run:"Em andamento", bad:"Parada (interferência)", todo:"Não iniciada"};
    const b = e.tipo==="RAIZ" && s.bloco ? C.blocos[s.bloco] : null;
    const pillS = `<span class="pill ${s.status==="Concretada"?"ok":s.status==="Em execução"?"run":s.status==="Interferência"?"bad":"todo"}">${s.status}</span>`;
    $("#dlg-t").innerHTML = `${esc(e.estaca)} <span class="muted" style="font-weight:400">· ${tipoNome(e)} · Segmento ${esc(nomeSegmento(e.segmento))} · ${esc(e.bloco_eixo)}</span>`;
    $("#dlg-b").innerHTML = `
      <div class="vx-topo">${pillS}
        <span>Início <b>${s.dataIni ? fmtData(s.dataIni) : "–"}</b></span>
        <span>Concretada em <b>${s.dataExec ? fmtData(s.dataExec) : "–"}</b></span>
        ${s.curaFim ? `<span>Cura ${s.curado ? "concluída em" : "até"} <b>${fmtData(s.curaFim)}</b></span>` : ""}
        ${s.intAtiva ? `<span class="neg">Interferência desde <b>${fmtData(s.intAtiva.data)}</b></span>` : ""}
        ${ensaiosDe(id).map(x=>`<span>${x.tag} (${x.tipo}) <b>${S.ensaios[x.tag] ? "executada em " + fmtData(S.ensaios[x.tag].data) : "programada"}</b></span>`).join("")}
        ${b ? `<span>Bloco ${esc(b.nome)}: <b>${esc(b.status)}</b></span>` : ""}
        <span class="vx-acoes">${b ? `<button type="button" class="btn sec sm" id="vx-bloco">Ver bloco ${esc(b.nome)}</button>` : ""}<button type="button" class="btn sec sm" id="vx-exp">Montar</button>${INTERNO ? `<button type="button" class="btn ${CONCRETA ? "sec " : ""}sm" id="vx-ficha">Abrir ficha</button>` : ""}${CONCRETA ? '<button type="button" class="btn sm" id="vx-lanc">Lançar apontamento</button>' : ""}</span></div>
      <div class="vx-wrap" id="vx-wrap"><div class="vx-msg" id="vx-msg">A vista 3D não carregou neste navegador.</div></div>
      <div class="muted" style="font-size:11px;margin:4px 0 10px">Arraste para girar · role ou use dois dedos para aproximar · diâmetros ampliados para leitura; comprimentos e cotas reais.</div>
      <div style="overflow:auto"><table class="vx-tab"><thead><tr><th>Etapa</th><th>Situação</th><th>Executado / projeto</th><th>Equipamento</th></tr></thead><tbody>
      ${pecas.map(p=>`<tr><td><span class="vx-dot ${p.sit}"></span><b>${p.t.id}</b> ${esc(p.t.nome)}</td>
        <td>${p.ok ? "Concluída em " + fmtData(p.fim) : SIT[p.sit]}</td><td>${p.qtd}</td><td>${esc(p.equip.join(", ") || "–")}</td></tr>`).join("")}
      </tbody></table></div>
      ${(()=>{ const a = pecas.find(p=>p.arm)?.arm;   // produção: apontar tramos montados sem sair da vista
        if (!PRODUCAO || !a || a.estado==="inst") return "";
        return `<div class="vx-arm${this.armEditar ? " on" : ""}"><b>Armação</b> · ${a.np}/${a.n} tramos montados
          <button type="button" class="btn sm" id="vx-arm-ed">${this.armEditar ? "Concluir apontamento" : "Apontar tramos"}</button>
          ${this.armEditar ? `<label class="muted">Data <input type="date" id="vx-arm-data" value="${this.armData || hoje()}"></label>
          <div class="tramos">${a.t.map((m, k)=>`<button type="button" class="tb ${a.reg[k]?.m ? "ok" : ""}" data-k="${k}">T${k+1} ${fmt(m)} m${a.reg[k]?.m ? ` <small>${fmtData(a.reg[k].m).slice(0, 5)}</small>` : ""}</button>`).join("")}</div>` : ""}</div>`; })()}
      <div class="muted" style="font-size:11px;margin-top:8px">Projeto: arrasamento EL. ${fmt(e.cota_arrasamento_m)} · pé da camisa EL. ${fmt(e.cota_pe_camisa_m)} · pé do pino EL. ${fmt(e.cota_pe_pino_m)} m · ${esc(e.documento || "")}</div>`;
    if (!$("#dlg").open) $("#dlg").showModal();
    $("#vx-exp").onclick = () => { this.alvo = this.alvo ? 0 : 1; $("#vx-exp").textContent = this.alvo ? "Montar" : "Separar"; };
    if (INTERNO) $("#vx-ficha").onclick = () => abrirFicha(id);
    if (CONCRETA) $("#vx-lanc").onclick = () => abrirFicha(id, null, true);
    if (b) $("#vx-bloco").onclick = () => this.abrirBloco(s.bloco);
    const ed = $("#vx-arm-ed"); if (ed) ed.onclick = () => { this.armEditar = !this.armEditar; this.abrir(id, true); };
    $("#dlg-b").querySelectorAll(".vx-arm .tb[data-k]").forEach(b=>b.onclick = () => {
      this.armData = $("#vx-arm-data").value;
      if (marcarTramo(id, +b.dataset.k, this.armData)) this.abrir(id, true);
    });
    this.montar(e, pecas, manter);
  },
  // vista do bloco de estacas raiz: o bloco (paralelogramo) sobe e separa das estacas; tocar numa estaca abre a vista dela
  abrirBloco(kb, manter){
    C = calcular();
    const b = C.blocos[kb]; if (!b) return;
    this.modo = "bloco"; this.bloco = kb;
    const es = S.estacas.filter(e=>C.statusEst[e.id]?.bloco===kb).sort((x, y)=>ordSeg(x.estaca, y.estaca));
    const pill = st => `<span class="pill ${st==="Concluído" ? "ok" : st==="Não iniciado" ? "todo" : "run"}">${esc(st)}</span>`;
    const pillE = s => `<span class="pill ${s.status==="Concretada"?"ok":s.status==="Em execução"?"run":s.status==="Interferência"?"bad":"todo"}">${s.status}</span>`;
    const min = {ARR: b.liberacao, FORMA: b.datas.ARR, ARMCONC: b.datas.FORMA};
    $("#dlg-t").innerHTML = `Bloco ${esc(b.nome)} <span class="muted" style="font-weight:400">· Estacas raiz · Segmento ${esc(nomeSegmento(b.segmento))} · ${b.n} estacas</span>`;
    $("#dlg-b").innerHTML = `
      <div class="vx-topo">${pill(b.status)}
        <span>Estacas injetadas <b>${b.nExec}/${b.n}</b></span><span>Curadas <b>${b.nCurado}/${b.n}</b></span>
        ${b.liberacao ? `<span>Liberação p/ arrasamento <b>${fmtData(b.liberacao)}</b></span>` : ""}
        ${b.curaBlocoFim ? `<span>Cura do bloco ${b.datas.CURA_BLOCO ? "concluída em" : "até"} <b>${fmtData(b.curaBlocoFim)}</b></span>` : ""}
        <span class="vx-acoes"><button type="button" class="btn sec sm" id="vx-exp">Montar</button></span></div>
      <div class="vx-wrap" id="vx-wrap"><div class="vx-msg" id="vx-msg">A vista 3D não carregou neste navegador.</div></div>
      <div class="muted" style="font-size:11px;margin:4px 0 10px">Toque numa estaca para abrir a vista dela · arraste para girar · role ou use dois dedos para aproximar · estacas encurtadas e espessura do bloco ilustrativa (cotas reais na tabela de cada estaca).</div>
      <div style="overflow:auto"><table class="vx-tab"><thead><tr><th>Etapa do bloco</th><th>Data</th></tr></thead><tbody>
        ${ETAPAS_BLOCO.filter(x=>!x.auto).map(x=>`<tr><td>${esc(x.nome)}</td><td>${CAMPO ? inpBloco(b, x.id, min[x.id], !!min[x.id]) : b.datas[x.id] ? fmtData(b.datas[x.id]) : "–"}</td></tr>`).join("")}
        <tr><td>Cura do concreto do bloco (${CURA_DIAS} dias)</td><td>${b.curaBlocoFim ? (b.datas.CURA_BLOCO ? "concluída em " : "até ") + fmtData(b.curaBlocoFim) : '<span class="muted">após a concretagem</span>'}</td></tr>
      </tbody></table></div>
      <div style="overflow:auto;margin-top:10px"><table class="vx-tab"><thead><tr><th>Estaca</th><th>Situação</th><th>Término</th><th>Cura</th></tr></thead><tbody>
        ${es.map(e=>{ const s = C.statusEst[e.id]; return `<tr tabindex="0" class="click" data-id="${esc(e.id)}"><td><b>${esc(e.estaca)}</b></td><td>${pillE(s)}</td><td>${s.dataFim ? fmtData(s.dataFim) : "–"}</td><td>${s.curaFim ? (s.curado ? "concluída em " : "até ") + fmtData(s.curaFim) : "–"}</td></tr>`; }).join("")}
      </tbody></table></div>`;
    if (!$("#dlg").open) $("#dlg").showModal();
    $("#dlg-b").querySelectorAll("tr.click[data-id]").forEach(tr=>tr.onclick = () => this.abrir(tr.dataset.id));
    $("#vx-exp").onclick = () => { this.alvo = this.alvo ? 0 : 1; $("#vx-exp").textContent = this.alvo ? "Montar" : "Separar"; };
    if (!this.iniciar()) return this.esperar3D(()=>this.abrirBloco(kb));
    const wrap = $("#vx-wrap"); wrap.appendChild(this.r.domElement);
    while (this.g.children.length){ const m = this.g.children.pop(); m.geometry.dispose(); m.material.dispose(); }
    // posições reais (planta sem rotação), centradas no bloco
    const G = geometriaPlanta(0), pts = es.map(e=>G.P.get(e.id)).filter(Boolean);
    const {cantos} = paraleloBloco(pts.map(G.paraAB)), cxy = cantos.map(([a, bb])=>G.deAB(a, bb));
    const cx = cxy.reduce((s, q)=>s + q.x, 0)/4, cz = cxy.reduce((s, q)=>s + q.y, 0)/4;
    const COR = {ok:0x2e8b57, run:0xe0a100, bad:0xd93025, todo:0x9aa6b2};
    const arr = Math.max(...es.map(e=>e.cota_arrasamento_m)), pe = Math.min(...es.map(e=>e.cota_pe_pino_m));
    // estacas encurtadas no desenho (têm ~28 m e o bloco ~7 m): o arranjo do bloco fica legível; as cotas reais estão na tabela
    const diag = Math.max(...cxy.map(q=>Math.hypot(q.x - cx, q.y - cz)))*2, sv = Math.min(1, diag*0.8/(arr - pe));
    const esp = 1.6, base = arr - 0.3, L = esp + (arr - pe)*sv, sobe = esp*2.2;   // espessura ilustrativa; o bloco sobe ao separar
    const corB = b.status==="Concluído" ? COR.ok : b.datas.ARR ? COR.run : COR.todo, opB = b.datas.ARR ? 0.92 : 0.35;
    const forma = new THREE.Shape(cxy.map(q=>new THREE.Vector2(q.x - cx, -(q.y - cz))));
    const geoB = new THREE.ExtrudeGeometry(forma, {depth: esp, bevelEnabled: false}); geoB.rotateX(-Math.PI/2);
    const mB = new THREE.Mesh(geoB, new THREE.MeshLambertMaterial({color: corB, transparent: opB<1, opacity: opB, depthWrite: opB>=1}));
    mB.userData = {py: base - arr, dy: sobe}; this.g.add(mB);
    this.tags = [];
    const tag = (txt, sit, p, dy) => { const el = document.createElement("div"); el.className = "vx-tag " + sit; el.textContent = txt; wrap.appendChild(el); this.tags.push({el, p, dy}); };
    tag(`Bloco ${b.nome}`, b.status==="Concluído" ? "ok" : b.datas.ARR ? "run" : "todo", {x: 0, y: esp + 0.2, z: 0}, sobe);
    es.forEach(e=>{ const q = G.P.get(e.id); if (!q) return;
      const s = C.statusEst[e.id], sit = s.status==="Concretada" ? "ok" : s.status==="Em execução" ? "run" : s.status==="Interferência" ? "bad" : "todo";
      const h = (e.cota_arrasamento_m - e.cota_pe_pino_m)*sv, r = Math.max(0.2, e.diametro_mm/2000*1.4);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), new THREE.MeshLambertMaterial({color: COR[sit], transparent: sit==="todo", opacity: sit==="todo" ? 0.4 : 1, depthWrite: sit!=="todo"}));
      m.position.set(q.x - cx, 0, q.y - cz); m.userData = {py: (e.cota_arrasamento_m - arr)*sv - h/2, estaca: e.id}; this.g.add(m);
      tag(e.estaca, sit, {x: q.x - cx, y: (e.cota_arrasamento_m - arr)*sv - h - 0.4, z: q.y - cz}, 0);
    });
    $("#vx-exp").textContent = this.alvo ? "Montar" : "Separar";
    this.tamanho();
    if (manter) return;
    this.t = 0; this.alvo = 1; $("#vx-exp").textContent = "Montar";
    // de cima, em ângulo: aparece o arranjo das estacas sob o bloco
    const tg = Math.tan(this.cam.fov*Math.PI/360), cy = (esp + sobe - (L - esp))/2;
    const dist = Math.max((L + sobe)*1.3, diag*1.15/this.cam.aspect)/(2*tg);
    // de frente para o lado comprido do bloco (perpendicular às linhas), um pouco de lado e de cima
    const ux = cxy[1].x - cxy[0].x, uz = cxy[1].y - cxy[0].y, ul = Math.hypot(ux, uz) || 1, nx = -uz/ul, nz = ux/ul;
    this.ctl.target.set(0, cy, 0); this.cam.position.set((nx + ux/ul*0.35)*dist*0.85, cy + dist*0.42, (nz + uz/ul*0.35)*dist*0.85); this.ctl.update();
  },
  // toque (sem arrastar) numa estaca da vista do bloco
  tocar(ev){
    if (this.modo !== "bloco") return;
    const c = this.r.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera({x: (ev.clientX - c.left)/c.width*2 - 1, y: -(ev.clientY - c.top)/c.height*2 + 1}, this.cam);
    const hit = ray.intersectObjects(this.g.children).find(h=>h.object.userData.estaca);
    if (hit) this.abrir(hit.object.userData.estaca);
  },
  iniciar(){
    if (this.r !== null) return !!this.r;
    if (typeof THREE === "undefined" || !THREE.OrbitControls) return false;
    const r = this.r = new THREE.WebGLRenderer({antialias:true, alpha:true});
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.sc = new THREE.Scene();
    this.sc.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.9));
    const dl = new THREE.DirectionalLight(0xffffff, 0.55); dl.position.set(30, 40, 50); this.sc.add(dl);
    this.cam = new THREE.PerspectiveCamera(35, 1, 0.1, 2000);
    this.ctl = new THREE.OrbitControls(this.cam, r.domElement);
    this.ctl.enableDamping = true; this.ctl.dampingFactor = 0.12; this.ctl.screenSpacePanning = true;
    this.g = new THREE.Group(); this.sc.add(this.g);
    new ResizeObserver(()=>this.tamanho()).observe(r.domElement);
    let p0 = null;
    r.domElement.addEventListener("pointerdown", ev=>{ p0 = {x: ev.clientX, y: ev.clientY}; });
    r.domElement.addEventListener("pointerup", ev=>{ if (p0 && Math.hypot(ev.clientX - p0.x, ev.clientY - p0.y) < 6) this.tocar(ev); p0 = null; });
    const loop = () => {
      requestAnimationFrame(loop);
      if (!$("#dlg").open || !r.domElement.isConnected) return;
      this.t += (this.alvo - this.t) * 0.12;
      for (const m of this.g.children){ const u = m.userData;
        if (u.py != null) m.position.y = u.py + (u.dy || 0)*this.t; else m.position.x = u.x * this.t; }
      this.ctl.update(); r.render(this.sc, this.cam); this.etiquetas();
    };
    loop();
    return true;
  },
  // a biblioteca 3D ainda está baixando: avisa e refaz quando chegar, se a mesma ficha continuar aberta
  esperar3D(refazer){
    const msg = $("#vx-msg"), txt = msg.textContent;
    msg.style.display = "flex"; msg.textContent = "Carregando a vista 3D…";
    carregar3D().then(()=>{ if (msg.isConnected && $("#dlg").open){ msg.style.display = "none"; msg.textContent = txt; refazer(); } }, ()=>{ msg.textContent = txt; });
  },
  tamanho(){
    const c = this.r && this.r.domElement.parentElement; if (!c) return;
    const w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
    this.r.setSize(w, h, false); this.cam.aspect = w/h; this.cam.updateProjectionMatrix();
  },
  montar(e, pecas, manter){
    if (!this.iniciar()) return this.esperar3D(()=>this.montar(e, pecas, manter));
    const wrap = $("#vx-wrap"); wrap.appendChild(this.r.domElement);
    while (this.g.children.length){ const m = this.g.children.pop(); m.geometry.dispose(); m.material.dispose(); }
    const COR = {ok:0x2e8b57, run:0xe0a100, bad:0xd93025, todo:0x9aa6b2};
    const L = Math.max(...pecas.map(p=>p.topo)) - Math.min(...pecas.map(p=>p.base));
    const R = L/22, gap = R*4.6;   // raio de desenho da camisa (diâmetro ampliado) e espaço entre as peças separadas
    const topoMax = Math.max(...pecas.map(p=>p.topo)), y0 = topoMax - L/2;
    this.tags = [];
    pecas.forEach((p, i)=>{
      const x = (i - (pecas.length-1)/2) * gap;
      const add = (topo, base, cor, opac) => {
        if (!(topo > base)) return;
        const r = R*p.k, h = topo - base, cheio = !p.forma || p.forma==="solo" || p.forma==="anel";
        const geo = p.forma==="gaiola" ? new THREE.CylinderGeometry(r, r, h, 8, Math.max(2, Math.round(h/1.5)), true)
          : new THREE.CylinderGeometry(r, r, h, 28, 1, !cheio);
        const mat = p.forma==="gaiola" ? new THREE.MeshBasicMaterial({color: cor, wireframe: true, transparent: opac<1, opacity: opac})
          : new THREE.MeshLambertMaterial({color: cor, transparent: opac<1, opacity: opac, depthWrite: opac>=1, side: p.forma==="tubo" ? THREE.DoubleSide : THREE.FrontSide});
        const m = new THREE.Mesh(geo, mat); m.position.y = (topo+base)/2 - y0; m.userData.x = x; this.g.add(m);
      };
      // armação (raiz e metálicas): barras longitudinais com estribo em espiral, como nos desenhos de armação
      const espiral = (topo, base, cor, opac) => {
        if (!(topo > base)) return;
        const r = R*p.k, h = topo - base, passo = h/22, voltas = h/passo, mid = (topo+base)/2 - y0;
        const curva = new THREE.Curve(); curva.getPoint = (u, alvo = new THREE.Vector3()) => alvo.set(r*Math.cos(u*voltas*2*Math.PI), h/2 - u*h, r*Math.sin(u*voltas*2*Math.PI));
        const mat = () => new THREE.MeshLambertMaterial({color: cor, transparent: opac<1, opacity: opac, depthWrite: opac>=1});
        const peca = (geo, px, pz) => { const m = new THREE.Mesh(geo, mat()); m.position.set(0, mid, 0); m.geometry.translate(px, 0, pz); m.userData.x = x; this.g.add(m); };
        peca(new THREE.TubeGeometry(curva, Math.ceil(voltas*16), r*0.09, 6, false), 0, 0);
        for (let k = 0; k < 4; k++) peca(new THREE.CylinderGeometry(r*0.07, r*0.07, h, 6), r*0.82*Math.cos(k*Math.PI/2), r*0.82*Math.sin(k*Math.PI/2));
      };
      // contraventamento ilustrativo, sem desenho desta obra: "copo guia" do Terminal GNL Bahia (dissertação UFRJ 2021,
      // fig. 3.9, em 05. ESTUDOS) — colar na camisa com consoles e perfis "I" em grade, dois em cada direção
      const vigas = (topo, base, cor, opac) => {
        if (!(topo > base)) return;
        const r = R*p.k, h = topo - base, mid = (topo+base)/2 - y0, L2 = r*5.2, bf = r*0.42, tf = h*0.12, tw = r*0.06;
        const mat = () => new THREE.MeshLambertMaterial({color: cor, transparent: opac<1, opacity: opac, depthWrite: opac>=1});
        const box = (w, hh, d, px, py, pz) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat()); m.geometry.translate(px, py, pz); m.position.y = mid; m.userData.x = x; this.g.add(m); };
        for (const s of [-1, 1]){
          const o = s*(r*1.12 + bf/2);
          // perfil I ao longo de x (em z = o) e ao longo de z (em x = o): mesas em cima e embaixo, alma no meio
          for (const yy of [h/2 - tf/2, -h/2 + tf/2]){ box(L2*2, tf, bf, 0, yy, o); box(bf, tf, L2*2, o, yy, 0); }
          box(L2*2, h, tw, 0, 0, o); box(tw, h, L2*2, o, 0, 0);
        }
        // colar em volta da camisa e consoles (chapas triangulares) por baixo
        const c = new THREE.Mesh(new THREE.CylinderGeometry(r*1.12, r*1.12, h*0.55, 28, 1, true), mat()); c.material.side = THREE.DoubleSide;
        c.position.y = mid + h*0.1; c.userData.x = x; this.g.add(c);
        for (let k = 0; k < 4; k++){ const a = k*Math.PI/2 + Math.PI/4, g = new THREE.Mesh(new THREE.CylinderGeometry(r*0.5, 0.001, h*0.9, 3), mat());
          g.geometry.translate(Math.cos(a)*r*1.25, -h*0.85, Math.sin(a)*r*1.25); g.position.y = mid; g.userData.x = x; this.g.add(g); }
      };
      const desenha = p.forma==="espiral" ? espiral : p.forma==="vigas" ? vigas : add;
      if (p.arm && (p.ok || !p.ini)){
        // armação em tramos: instalada em verde; antes disso, montados em azul (produção) e os que faltam em fantasma
        const fx = (p.topo - p.base)/(p.arm.t.reduce((s, m)=>s + m, 0) + L/45*(p.arm.t.length - 1));   // cabe na altura da peça
        let topo = p.topo;
        p.arm.t.forEach((m0, j)=>{ const m = m0*fx, base = topo - m;
          desenha(topo, base, p.ok ? COR.ok : p.arm.prontos[j] ? 0x2a9df4 : COR.todo, p.ok || p.arm.prontos[j] ? 1 : 0.22);
          topo = base - L/45; });   // vista explodida: tramos separados por um vão (na obra se sobrepõem no traspasse)
      } else if (p.ok) desenha(p.topo, p.base, COR.ok, 1);
      else {
        desenha(p.topo, p.base, COR.todo, 0.22);                               // projeto, em fantasma
        if (p.ini) desenha(p.topo, p.ating ?? (p.t.medida==="cota" ? p.topo - 0.4 : p.base), COR[p.sit], 1);
      }
      const el = document.createElement("div"); el.className = "vx-tag " + p.sit; el.innerHTML = `${p.t.id}<span> ${CURTO[p.t.id] || ""}</span>`;
      // etiquetas alternadas em duas alturas para não encavalar
      wrap.appendChild(el); this.tags.push({el, x, y: p.topo - y0 + R*(i%2 ? 3.2 : 0.8)});
    });
    $("#vx-exp").textContent = this.alvo ? "Montar" : "Separar";
    this.tamanho();
    if (manter) return;   // redesenho depois de apontar: mantém a câmera e a separação
    this.t = 0; this.alvo = 1; $("#vx-exp").textContent = "Montar";
    // câmera de frente, um pouco acima, enquadrando as peças separadas
    const larg = pecas.length * gap, tg = Math.tan(this.cam.fov*Math.PI/360);
    const dist = Math.max(L*1.45, larg*1.15/this.cam.aspect) / (2*tg) + R*2;
    this.ctl.target.set(0, R*1.2, 0); this.cam.position.set(dist*0.22, L*0.1, dist); this.ctl.update();
  },
  etiquetas(){
    const c = this.r.domElement, w = c.clientWidth, h = c.clientHeight, v = new THREE.Vector3();
    for (const tg of this.tags || []){
      if (tg.p) v.set(tg.p.x, tg.p.y + (tg.dy || 0)*this.t, tg.p.z).project(this.cam); else v.set(tg.x * this.t, tg.y, 0).project(this.cam);
      tg.el.style.transform = `translate(${(v.x+1)/2*w}px, ${(1-v.y)/2*h}px) translate(-50%, -100%)`;
      tg.el.style.opacity = tg.p || this.t > 0.6 ? 1 : 0;
    }
  }
};


/* ===================== DADOS ===================== */
function renderDados(){
  renderEquipamentos();
  const segs = segmentos();
  const datas = S.apontamentos.map(a=>a.data).sort();
  const nBas = S.estacas.filter(ehBasico).length;
  $("#plano-info").innerHTML = S.plano ? `Atual: <b>${esc(S.plano.fonte)}</b> (${PLANO.size} estacas com data${S.plano.documentos?.length?` · ${S.plano.documentos.map(esc).join(", ")}`:""})` : "Nenhum plano carregado.";
  $("#resumo-dados").innerHTML = `${S.estacas.length} estacas cadastradas (${S.estacas.length-nBas} de projeto executivo, ${nBas} de projeto básico)<br>Segmentos: ${segs.map(s=>`${esc(s)} (${S.estacas.filter(e=>e.segmento===s).length})`).join(", ")}<br>${S.apontamentos.length} apontamentos${datas.length?` de ${fmtData(datas[0])} a ${fmtData(datas[datas.length-1])}`:""}`;
}

/* ===== Equipamentos (aba Dados) ===== */
// o apontamento guarda equipamentoId; "equipamento" (nome digitado) só sobra em lançamentos antigos sem cadastro
function nomeEquip(a){ return S.equipamentos[a.equipamentoId]?.nome || a.equipamento || ""; }
// lançamentos antigos com nome digitado igual ao de um equipamento cadastrado passam a apontar para o ID
function vincularEquip(){ const porNome = new Map(Object.entries(S.equipamentos).map(([id, q])=>[q.nome.trim().toLowerCase(), id])); let n = 0;
  for (const a of S.apontamentos){ const id = !a.equipamentoId && a.equipamento && porNome.get(a.equipamento.trim().toLowerCase());
    if (id){ a.equipamentoId = id; delete a.equipamento; n++; } }
  return n; }
if (EDITOR && vincularEquip()) setTimeout(()=>salvar(), 600);
const TIPO_EQ = {RAIZ: "Estacas raiz", METALICA: "Estacas metálicas", "": "Todas"};
function renderEquipamentos(){
  const usos = id => S.apontamentos.filter(a=>a.equipamentoId===id).length;
  const eqs = Object.entries(S.equipamentos).sort(([, x], [, y])=>x.nome.localeCompare(y.nome, "pt-BR", {numeric: true}));
  $("#eq-lista").innerHTML = eqs.length ? `<table><thead><tr><th>Equipamento</th><th>Usado em</th><th class="num">Apontamentos</th><th></th></tr></thead><tbody>${eqs.map(([id, q])=>{ const n = usos(id);
    return `<tr${q.ativo===false ? ' class="muted"' : ""}><td>${esc(q.nome)}${q.ativo===false ? " (inativo)" : ""}</td><td>${TIPO_EQ[q.tipo||""]}</td><td class="num">${n}</td><td>${EDITOR ? `<button class="btn sec sm" data-eq-nome="${esc(id)}">Renomear</button> <button class="btn sec sm" data-eq-ativo="${esc(id)}">${q.ativo===false ? "Reativar" : "Desativar"}</button>${n ? "" : ` <button class="btn danger sm" data-eq-del="${esc(id)}">Excluir</button>`}` : ""}</td></tr>`; }).join("")}</tbody></table>`
    : '<p class="muted">Nenhum equipamento cadastrado.</p>';
  const sel = $("#eq-massa [name=eq]"), v = sel.value;
  sel.innerHTML = eqs.filter(([, q])=>q.ativo!==false).map(([id, q])=>`<option value="${esc(id)}">${esc(q.nome)}</option>`).join(""); if (v) sel.value = v;
  if (!$("#eq-massa [name=ate]").value) $("#eq-massa [name=ate]").value = hoje();
}
$("#eq-novo").onsubmit = ev => { ev.preventDefault(); const f = new FormData(ev.target), nome = f.get("nome").trim(); if (!nome) return;
  if (Object.values(S.equipamentos).some(q=>q.nome.toLowerCase()===nome.toLowerCase())) return alert("Já existe um equipamento com esse nome.");
  S.equipamentos[uid()] = {nome, tipo: f.get("tipo"), ativo: true}; ev.target.reset(); vincularEquip(); salvar(); render(); };
$("#eq-lista").onclick = ev => { const b = ev.target.closest("button"); if (!b) return;
  if (b.dataset.eqDel){ if (!confirm(`Excluir ${S.equipamentos[b.dataset.eqDel].nome}?`)) return; delete S.equipamentos[b.dataset.eqDel]; }
  else if (b.dataset.eqAtivo){ const q = S.equipamentos[b.dataset.eqAtivo]; q.ativo = q.ativo===false; }
  else if (b.dataset.eqNome){ const q = S.equipamentos[b.dataset.eqNome], novo = prompt("Novo nome do equipamento:", q.nome)?.trim();
    if (!novo || novo===q.nome) return;
    if (Object.entries(S.equipamentos).some(([id, x])=>id!==b.dataset.eqNome && x.nome.toLowerCase()===novo.toLowerCase())) return alert("Já existe um equipamento com esse nome.");
    q.nome = novo; }   // os apontamentos guardam o ID: todos passam a mostrar o nome novo
  salvar(); render(); };
// atribuição em massa: ex.: todas as raiz lançadas até hoje foram da Perfuratriz 1
const alvosEquip = f => { const tipo = f.get("tipo"), de = f.get("de"), ate = f.get("ate"), so = f.get("soVazios")==="on";
  const tp = new Map(S.estacas.map(e=>[e.id, e.tipo==="RAIZ" ? "RAIZ" : "METALICA"]));
  return S.apontamentos.filter(a=>(!tipo || tp.get(a.estacaId)===tipo) && (!de || a.data >= de) && (!ate || a.data <= ate) && (!so || !nomeEquip(a))); };
$("#eq-massa").oninput = ev => { const l = alvosEquip(new FormData(ev.currentTarget)); $("#eq-massa-info").textContent = `${l.length} apontamento(s) nesse filtro.`; };
$("#eq-massa").onsubmit = ev => { ev.preventDefault(); const f = new FormData(ev.target), eqId = f.get("eq"), nome = S.equipamentos[eqId]?.nome, l = alvosEquip(f);
  if (!nome) return alert("Cadastre o equipamento antes.");
  if (!l.length) return alert("Nenhum apontamento nesse filtro.");
  const troca = l.filter(a=>nomeEquip(a) && a.equipamentoId!==eqId).length;
  if (!confirm(`Marcar ${l.length} apontamento(s) com o equipamento "${nome}"?${troca ? `\n${troca} deles já têm outro equipamento, que será substituído.` : ""}`)) return;
  const agora = new Date().toISOString(); l.forEach(a=>{ a.equipamentoId = eqId; delete a.equipamento; a.alteradoEm = agora; });
  salvar(); render(); $("#eq-massa-info").textContent = `${l.length} apontamento(s) marcados com "${nome}".`; };
function tabelas(){
  C = calcular();
  // datas em horário local ao meio-dia: evita deslocamento de fuso ao gravar no Excel
  const d = s => { if(!s) return null; const [y,m,dd] = s.split("-").map(Number); return new Date(y,m-1,dd,12); };
  const dEstacas = S.estacas.map(e=>{ const s = C.statusEst[e.id]; return {
    EstacaID: e.id, Segmento: e.segmento, Estaca: e.estaca, Tipo: e.tipo==="RAIZ"?"Raiz":"Metálica", TipoDiametro: tipoNome(e), Diametro_mm: e.diametro_mm,
    BlocoEixo: e.bloco_eixo, FaseProjeto: ehBasico(e)?"Básico":"Executivo", Coord_E: e.coord_E, Coord_S: e.coord_S,
    CotaArrasamento_m: e.cota_arrasamento_m, CotaPeCamisaProjeto_m: e.cota_pe_camisa_m, CotaPePinoProjeto_m: e.cota_pe_pino_m,
    CompCamisa_m: e.comp_camisa_m, CompPinoOuFolhelho_m: e.tipo==="RAIZ"?e.comp_trecho_folhelho_m:e.comp_pino_m, CompTotal_m: e.comp_total_m,
    VolumeProjeto_m3: e.vol_total, CargaTrabalho_kN: e.carga_trabalho_kN, Documento: e.documento,
    Status: s.status, EtapasConcluidas: s.nConcl, EtapasTotal: s.nEtapas, PercAvanco: +s.pct.toFixed(4), Concluida: s.nConcl===s.nEtapas?1:0,
    DataInicio: d(s.dataIni), DataConclusao: d(s.dataFim), DiasExecucao: s.dataIni&&s.dataFim ? Math.round((d(s.dataFim)-d(s.dataIni))/864e5)+1 : null,
    CotaPeCamisaReal_m: s.cotaCamisa, DesvioCamisa_m: s.cotaCamisa!=null ? +(s.cotaCamisa - e.cota_pe_camisa_m).toFixed(2) : null,
    CotaPePinoReal_m: s.cotaPino, DesvioPino_m: s.cotaPino!=null ? +(s.cotaPino - e.cota_pe_pino_m).toFixed(2) : null,
    VolumeReal_m3: s.volReal, Sobreconsumo_perc: s.volReal && e.vol_total ? +((s.volReal/e.vol_total)-1).toFixed(4) : null,
    CronoGrupo: PESO.get(e.id)?.grupo ?? null, CronoAtividade: PESO.get(e.id)?.atividade ?? null,
    PesoCrono: PESO.has(e.id) ? +PESO.get(e.id).peso.toFixed(2) : 0, PesoCrono_perc: PESO.has(e.id) ? +(PESO.get(e.id).peso/PESO_TOTAL).toFixed(6) : 0,
    ArrasamentoBL_Inicio: d(PESO.get(e.id)?.blIni), ArrasamentoBL_Fim: d(PESO.get(e.id)?.blFim),
    ArrasamentoTend_Inicio: d(PESO.get(e.id)?.tdIni), ArrasamentoTend_Fim: d(PESO.get(e.id)?.tdFim),
    PesoAvanco: +ganhoEstaca(e).w.toFixed(2), PesoAvanco_perc: +(ganhoEstaca(e).w/PESO_TOTAL).toFixed(6),
    PesoAvancoGanho: +ganhoEstaca(e).g.toFixed(2), CuraFim: d(s.curaFim), Bloco: s.bloco ? C.blocos[s.bloco].nome : null, SituacaoBloco: s.bloco ? C.blocos[s.bloco].status : null,
    ArrasamentoReal: d(s.dataArr), PesoGanho: s.arrConcl && PESO.has(e.id) ? +PESO.get(e.id).peso.toFixed(2) : 0,
    PlanoEquipamento: s.plano?.equipamento ?? null, PlanoOrdem: s.plano?.ordem ?? null, PlanoInicio: d(s.plano?.ini), PlanoFim: d(s.plano?.fim),
    ExecutadaEm: d(s.dataExec), AtrasoPlano_dias: s.atrasoPlano
  };});
  // grupos do cronograma (uma linha por grupo/WBS)
  const dCronograma = CRONO ? CRONO.grupos.map(g=>({
    Grupo: g.grupo, Categoria: g.categoria, WBS: g.wbs, Nome: g.nome, Segmento: segDoGrupo(g.grupo), PesoTotal: g.peso_total,
    AtividadeArrasamento: g.arrasamento.id, PesoArrasamento: g.arrasamento.peso, PesoItensGrupo: g.extras.reduce((s,x)=>s+x.peso,0),
    NumEstacas: g.estacas.length, BL_Inicio: d(g.bl_ini), BL_Fim: d(g.bl_fim), Tend_Inicio: d(g.tend_ini), Tend_Fim: d(g.tend_fim),
    EstacasConcluidas: g.estacas.filter(id=>C.statusEst[id]?.nConcl===C.statusEst[id]?.nEtapas && C.statusEst[id]).length, Observacao: g.nota || null
  })) : [];
  const fItensGrupo = EXTRAS.map(x=>({AtividadeID: x.id, Grupo: x.grupo, Segmento: x.segmento, Item: x.tipoItem, Nome: x.nome, Peso: x.peso,
    Peso_perc: +(x.peso/PESO_TOTAL).toFixed(6), BL_Fim: d(x.bl_fim), Tend_Fim: d(x.tend_fim), Realizado: d(S.itensGrupo[x.id]?.data), Concluido: S.itensGrupo[x.id]?1:0}));
  // curvas em formato longo (Baseline / Tendência / Realizado) — base da curva S no Power BI
  // blocos das estacas raiz: uma linha por bloco e atividade do cronograma
  const realBloco = (b, ch) => ({EXEC: b.nExec===b.n ? b.ids.map(id=>C.statusEst[id].dataExec).sort().pop() : null,
    CURA_EST: b.nCurado===b.n ? b.liberacao : null, ARR: b.datas.ARR, FORMA: b.datas.FORMA, ARMCONC: b.datas.ARMCONC, CURA_BLOCO: b.datas.CURA_BLOCO})[ch];
  const fBlocosRaiz = [];
  for (const b of Object.values(C.blocos)) for (const et of b.grupo?.etapas || []) fBlocosRaiz.push({
    Bloco: b.nome, Segmento: b.segmento, Grupo: b.grupo.grupo, Etapa: NOME_ATIV_RAIZ[et.chave], EtapaChave: et.chave, AtividadeID: et.id, Atividade: et.nome,
    Peso: +et.peso.toFixed(2), Peso_perc: +(et.peso/PESO_TOTAL).toFixed(6), BL_Inicio: d(et.bl_ini), BL_Fim: d(et.bl_fim), Tend_Inicio: d(et.tend_ini), Tend_Fim: d(et.tend_fim),
    Realizado: d(realBloco(b, et.chave)), Fracao: +(b.frac[et.chave]||0).toFixed(4), PesoGanho: +(et.peso*(b.frac[et.chave]||0)).toFixed(2), SituacaoBloco: b.status});
  const fCurvas = [];
  for (const b of Object.values(C.blocos)) for (const et of b.grupo?.etapas || []){
    const base = {Origem:"Bloco raiz", Referencia:`${b.chave}|${et.chave}`, Segmento:b.segmento, TipoDiametro:"Raiz Ø410", Grupo:b.grupo.grupo, Peso:+et.peso.toFixed(2), Peso_perc:+(et.peso/PESO_TOTAL).toFixed(6)};
    if (et.bl_fim) fCurvas.push({...base, Curva:"Baseline", Data:d(et.bl_fim)});
    if (et.tend_fim) fCurvas.push({...base, Curva:"Tendência", Data:d(et.tend_fim)});
    const r = realBloco(b, et.chave); if (r) fCurvas.push({...base, Curva:"Realizado", Data:d(r)});
  }
  for (const e of S.estacas){ const p = PESO.get(e.id); if(!p) continue; const s = C.statusEst[e.id];
    if (s.bloco && C.blocos[s.bloco].grupo?.etapas) continue;   // raiz: já entra pelas atividades do bloco
    const base = {Origem:"Estaca", Referencia:e.id, Segmento:e.segmento, TipoDiametro:tipoNome(e), Grupo:p.grupo, Peso:+p.peso.toFixed(2), Peso_perc:+(p.peso/PESO_TOTAL).toFixed(6)};
    if (p.blFim) fCurvas.push({...base, Curva:"Baseline", Data:d(p.blFim)});
    if (p.tdFim) fCurvas.push({...base, Curva:"Tendência", Data:d(p.tdFim)});
    if (s.dataArr) fCurvas.push({...base, Curva:"Realizado", Data:d(s.dataArr)});
    if (s.plano) fCurvas.push({...base, Curva:"Plano de ação", Data:d(s.plano.fim)});
  }
  for (const x of EXTRAS){
    const base = {Origem:x.tipoItem, Referencia:x.id, Segmento:x.segmento, TipoDiametro:null, Grupo:x.grupo, Peso:x.peso, Peso_perc:+(x.peso/PESO_TOTAL).toFixed(6)};
    if (x.bl_fim) fCurvas.push({...base, Curva:"Baseline", Data:d(x.bl_fim)});
    if (x.tend_fim) fCurvas.push({...base, Curva:"Tendência", Data:d(x.tend_fim)});
    if (S.itensGrupo[x.id]) fCurvas.push({...base, Curva:"Realizado", Data:d(S.itensGrupo[x.id].data)});
  }
  const fApontamentos = S.apontamentos.slice().sort((x,y)=>(x.data+(x.hi||"")).localeCompare(y.data+(y.hi||""))).map(a=>{
    const e = estacaPorId(a.estacaId) || {}; const r = C.res[a.id] || {};
    const et = (ETAPAS[e.tipo]||[]).find(t=>t.id===a.etapa) || {};
    return {
      ApontamentoID: a.id, EstacaID: a.estacaId, Segmento: e.segmento, Estaca: e.estaca, TipoDiametro: e.tipo?tipoNome(e):"",
      EtapaID: a.etapa, Etapa: et.nome||a.etapa, EtapaOrdem: (ETAPAS[e.tipo]||[]).indexOf(et)+1,
      Data: d(a.data), HoraInicio: a.hi||null, HoraFim: a.hf||null, Duracao_h: r.horas!=null?+r.horas.toFixed(3):null,
      CotaInicial_m: r.cotaIni, CotaAtingida_m: a.cota, Metros: r.metros, Produtividade_m_h: r.prod!=null?+r.prod.toFixed(3):null,
      Volume_m3: a.volume, Produtividade_m3_h: r.prodVol!=null?+r.prodVol.toFixed(3):null,
      Equipamento: nomeEquip(a)||null, Equipe: a.equipe||null, EtapaConcluida: a.concluida?1:0, Observacao: a.obs||null
    };
  });
  const dEtapas = [];
  for (const t in ETAPAS) ETAPAS[t].forEach((et,i)=>dEtapas.push({EtapaID: et.id, Tipo: t==="RAIZ"?"Raiz":"Metálica", Ordem: i+1, Etapa: et.nome, Medida: et.medida}));
  ETAPAS_BLOCO.forEach((et,i)=>dEtapas.push({EtapaID: et.id, Tipo: "Bloco raiz", Ordem: i+1, Etapa: et.nome, Medida: "data"}));
  // calendário cobre apontamentos e todo o horizonte do cronograma (baseline e tendência)
  const ds = [...S.apontamentos.map(a=>a.data), ...fCurvas.map(r=>{ const x=r.Data; return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,"0")}-${String(x.getDate()).padStart(2,"0")}`; }), hoje()].filter(Boolean).sort();
  const ini = d(ds[0]), fim = d(ds[ds.length-1]);
  const dCalendario = [];
  const meses = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"], dsem = ["dom","seg","ter","qua","qui","sex","sáb"];
  for (let t = new Date(ini); t <= fim; t = new Date(t.getFullYear(), t.getMonth(), t.getDate()+1, 12)) {
    const tmp = new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())); const dn = tmp.getUTCDay()||7; tmp.setUTCDate(tmp.getUTCDate()+4-dn);
    const sem = Math.ceil(((tmp - Date.UTC(tmp.getUTCFullYear(),0,1))/864e5+1)/7);
    dCalendario.push({Data: new Date(t), Ano: t.getFullYear(), Mes: t.getMonth()+1, MesNome: meses[t.getMonth()]+"/"+String(t.getFullYear()).slice(2), SemanaISO: sem, AnoSemanaISO: tmp.getUTCFullYear(), DiaSemana: dsem[t.getDay()]});
  }
  return {dEstacas, fApontamentos, dEtapas, dCalendario, dCronograma, fItensGrupo, fBlocosRaiz, fCurvas};
}

$("#b-xlsx").onclick = async () => {
  await carregarXLSX().catch(()=>{});   // sem internet: sai em CSV, abaixo
  const T = tabelas();
  const nome = `avanco_estacas_${hoje()}`;
  if (typeof XLSX === "undefined"){
    for (const [k,rows] of Object.entries(T)){
      if(!rows.length) continue;
      const cols = Object.keys(rows[0]);
      const val = v => v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,"0")}-${String(v.getDate()).padStart(2,"0")}` : v==null ? "" : typeof v==="number" ? String(v).replace(".",",") : `"${String(v).replace(/"/g,'""')}"`;
      const csv = "﻿"+cols.join(";")+"\n"+rows.map(r=>cols.map(c=>val(r[c])).join(";")).join("\n");
      download(`${nome}_${k}.csv`, new Blob([csv],{type:"text/csv;charset=utf-8"}));
    }
    return toast("Sem internet para gerar .xlsx: exportado em CSV");
  }
  const wb = XLSX.utils.book_new();
  for (const [k,rows] of Object.entries(T)){
    const ws = XLSX.utils.json_to_sheet(rows.length?rows:[{}], {cellDates:true, dateNF:"dd/mm/yyyy"});
    if (rows.length) ws["!cols"] = Object.keys(rows[0]).map(c=>({wch: Math.min(Math.max(c.length+2, 10), 40)}));
    XLSX.utils.book_append_sheet(wb, ws, k);
  }
  XLSX.writeFile(wb, nome+".xlsx", {cellDates:true});
  toast("Excel exportado");
};

const baixarBackup = (sufixo = "") => download(`backup_avanco_estacas_${hoje()}${sufixo}.json`, new Blob([JSON.stringify(S,null,1)],{type:"application/json"}));
$("#b-bkp").onclick = () => { baixarBackup(); toast("Backup baixado"); };
$("#b-rest").onclick = () => $("#i-rest").click();
$("#i-rest").onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = ""; if(!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.estacas) || !Array.isArray(d.apontamentos)) throw new Error("formato");
    if (!EDITOR) return alert("Sem acesso de edição.");
    // o que o arquivo não traz (backup antigo) continua como está no banco, em vez de ser apagado
    const PARTES = {estacas: "cadastro", apontamentos: "apontamentos", blocos: "blocos", armacao: "armação", interferencias: "interferências", ensaios: "ensaios",
      itensGrupo: "provas de carga", equipamentos: "equipamentos", plano: "plano de ação", planoAtaque: "plano de ataque", cronoExtrato: "extrato do cronograma"};
    const tem = [], falta = []; for (const [k, nome] of Object.entries(PARTES)) (d[k] === undefined ? falta : tem).push(nome);
    if (!confirm(`Gravar no Firebase o backup com ${d.estacas.length} estacas e ${d.apontamentos.length} apontamentos?\n\nIsto SUBSTITUI, para todos: ${tem.join(", ")}.${falta.length ? `\nNão estão no arquivo e ficam como estão: ${falta.join(", ")}.` : ""}\n\nAntes de gravar, um backup dos dados atuais é baixado.`)) return;
    baixarBackup("_antes_de_restaurar");
    S = {...S, ...d}; S.itensGrupo ||= {}; S.blocos ||= {}; S.ensaios ||= {}; S.seedVersao = SEED_VERSAO;
    toast("Gravando no Firebase…");
    await salvar();
    window.FB?.E.registrar({tipo: "restaurar backup", quantidade: d.apontamentos.length, arquivos: [f.name]}).catch(()=>{});
    alert("Backup gravado no Firebase. A página será recarregada."); location.reload();
  } catch(e){ alert("Não foi possível restaurar: " + (e.message || e)); }
};
$("#b-plano").onclick = () => $("#i-plano").click();
$("#i-plano").onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = ""; if(!f) return;
  try {
    await carregarXLSX();
    const wb = XLSX.read(await f.arrayBuffer(), {cellDates:true});
    const ws = wb.Sheets[wb.SheetNames[0]];
    const M = XLSX.utils.sheet_to_json(ws, {header:1, raw:true, defval:null});
    const iso = v => v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,"0")}-${String(v.getDate()).padStart(2,"0")}` : null;
    const linhas = [], docs = [];
    M.forEach(r=>r.forEach(v=>{ if (typeof v==="string" && v.startsWith("WS-F3")) docs.push(v); }));
    let eq = 0;
    M.forEach((r, ri)=>r.forEach((v, ci)=>{
      if (typeof v!=="string" || v.trim().toLowerCase()!=="estaca") return;
      const cd = r.findIndex((x,i)=>i>ci && typeof x==="string" && /^data/i.test(x.trim()));
      const cc = r.findIndex((x,i)=>i>ci && typeof x==="string" && /^coment/i.test(x.trim()));
      if (cd<0) return;
      eq++; const titulo = (M[ri-1]||[])[ci] || `Equipamento ${eq}`;
      for (let k=ri+1; k<M.length; k++){
        const d = iso((M[k]||[])[cd]); if(!d) continue;
        const est = M[k][ci], obs = cc>=0 ? M[k][cc] : null;
        linhas.push({eq, equipamento: String(titulo).trim(), data: d, estaca: est ? String(est).trim() : "", obs: obs ? String(obs).trim() : ""});
      }
    }));
    if (!linhas.length) throw new Error("não encontrei colunas 'Estaca' e 'Data'");
    const n = linhas.filter(l=>l.estaca).length;
    if (!confirm(`Plano com ${eq} equipamento(s) e ${n} estacas programadas. Substituir o plano atual?`)) return;
    S.plano = {fonte: f.name, documentos: docs, linhas, importadoEm: new Date().toISOString()};
    salvar(); render(); toast("Plano de ação importado");
  } catch(e){ alert("Não foi possível ler o plano: "+e.message); }
};
$("#b-csv").onclick = () => $("#i-csv").click();
$("#i-csv").onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = ""; if(!f) return;
  try {
    const txt = await f.text();
    const temSeg = txt.split(/\r?\n/)[0].split(";").map(s=>s.trim()).includes("segmento");
    let seg = "";
    if (!temSeg){ seg = (prompt("O arquivo não tem coluna 'segmento'. Informe o segmento (ex.: 01B, 02):", "")||"").trim(); if(!seg) return; }
    const doc = temSeg ? "" : (prompt("Documento de referência (opcional):", "") || "").trim();
    const novas = parseCSV(txt, seg, doc);
    let add=0, upd=0;
    for (const n of novas){ const i = S.estacas.findIndex(e=>e.id===n.id); if(i>=0){ S.estacas[i]=n; upd++; } else { S.estacas.push(n); add++; } }
    // estacas de projeto básico dos segmentos importados que não vieram no arquivo
    const segsImp = new Set(novas.map(n=>n.segmento)), idsNovos = new Set(novas.map(n=>n.id));
    const sobras = S.estacas.filter(e=>segsImp.has(e.segmento) && ehBasico(e) && !idsNovos.has(e.id));
    const comApont = new Set(S.apontamentos.map(a=>a.estacaId));
    let rem = 0;
    if (sobras.length && confirm(`${sobras.length} estacas de projeto básico do(s) segmento(s) ${[...segsImp].join(", ")} não estão no arquivo importado. Removê-las do cadastro? (estacas com apontamentos são mantidas)`)){
      const tirar = new Set(sobras.filter(e=>!comApont.has(e.id)).map(e=>e.id));
      S.estacas = S.estacas.filter(e=>!tirar.has(e.id)); rem = tirar.size;
    }
    salvar(); render(); toast(`${add} incluídas, ${upd} atualizadas${rem?`, ${rem} removidas`:""}`);
  } catch(e){ alert("Não foi possível ler o CSV: "+e.message); }
};

/* ----- cronograma base no Firebase (quem edita) ----- */
$("#b-crono-base").onclick = () => $("#i-crono-base").click();
$("#i-crono-base").onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = ""; if (!f) return;
  try {
    const cr = JSON.parse(await f.text());
    if (!Array.isArray(cr.grupos) || !cr.grupos.length) throw new Error("o arquivo não tem a lista de grupos do cronograma");
    const nEst = cr.grupos.reduce((s, g)=>s + (g.estacas||[]).length, 0);
    if (!confirm(`Publicar o cronograma base com ${cr.grupos.length} grupos (${nEst} estacas associadas)? Substitui o atual para todos.`)) return;
    $("#crono-base-info").textContent = "Publicando…";
    await window.FB.E.publicarCronogramaBase(cr, f.name);
    alert("Cronograma base publicado. A página será recarregada (o resumo público é atualizado em seguida)."); location.reload();
  } catch(e){ $("#crono-base-info").textContent = ""; alert("Não foi possível publicar: " + (e.message || e)); }
};
// leitura recusada (regras ainda não publicadas) ou Firebase fora do ar: avisa em vez de mostrar tudo zerado
{ const falhas = Object.entries(FBD.erros || {});
  if (falhas.length){
    const negado = falhas.some(([, e])=>e?.code==="permission-denied");
    const msg = negado ? "O Firebase recusou a leitura de parte dos dados (" + falhas.map(([k])=>k).join(", ") + "). Se as regras novas ainda não foram publicadas no console, publique controles/firebase/firestore.rules."
      : "Não foi possível ler parte dos dados do Firebase (" + falhas.map(([k])=>k).join(", ") + "). Verifique a conexão e recarregue.";
    $("#fb-status").className = "warn"; $("#fb-status").textContent = msg;
    setTimeout(()=>toast(negado ? "Firebase: leitura recusada — veja a aba Dados" : "Firebase indisponível — veja a aba Dados"), 600);
  } }
$("#crono-base-info").textContent = FBD.cronoCompleto ? "Cronograma base publicado no Firebase." : (CRONO ? "" : "Nenhum cronograma publicado ainda: o avanço ponderado e o previsto ficam zerados até a publicação.");
// quem edita mantém o resumo público (sem nomes nem tendência) igual ao cronograma atual, com o extrato aplicado
if (EDITOR && FBD.cronoCompleto && CRONO) window.FB.E.publicarResumoSePreciso(FBD.controle, CRONO, CRONO_REF)
  .then(m=>{ if (m) console.info("Resumo público do cronograma atualizado."); }).catch(e=>console.warn("Resumo público:", e));

/* ===================== SIMULAÇÃO DA SEQUÊNCIA DE EXECUÇÃO ===================== */
const FONTES_SIM = {bl:"Baseline (cronograma)", td:ROTULO_TD, pl:"Plano de ação", real:"Realizado (apontamentos)"};
document.querySelectorAll('#sim-a option[value="td"], #sim-b option[value="td"]').forEach(o=>o.textContent = ROTULO_TD);
if (!S.planoAtaque && PLANO_ATAQUE_SEED){ S.planoAtaque = JSON.parse(JSON.stringify(PLANO_ATAQUE_SEED)); salvar(); }
// plano REV00 salvo antes da planilha de balsas: completa a balsa de cada estaca
if (S.planoAtaque && PLANO_ATAQUE_SEED && /PLANO_ATAQUE_REV00/.test(S.planoAtaque.fonte || "") && !S.planoAtaque.itens.some(i=>i.balsa)){
  const b = new Map(PLANO_ATAQUE_SEED.itens.map(i=>[i.id, i.balsa]));
  S.planoAtaque.itens.forEach(i=>{ if (b.has(i.id)) i.balsa = b.get(i.id); });
  S.planoAtaque.fonte = PLANO_ATAQUE_SEED.fonte; salvar();
}
if (S.planoAtaque) S.planoAtaque.proj ||= {ativo: true, balsas: null, prod: null};
const SIM = {t:null, t0:null, t1:null, timer:null, vb:null, base:null, recorte:null, chave:"", J:null, lista:[], fontes:[], rot:0};
try { SIM.rot = ((+localStorage.getItem("avanco_estacas_rot_sim") || 0) % 360 + 360) % 360; } catch(e){}
const DIAS_SEM = ["dom","seg","ter","qua","qui","sex","sáb"];

// Janela de uma folha semanal do plano: "03" = semana inteira (seg–sáb); "03.1" = seg–qua; "03.2" = qui–sáb
function janelaSemana(inicio, sem){
  const m = /^(\d+)(?:[.,](\d+))?$/.exec(String(sem ?? "").trim()); if (!m || !inicio) return null;
  const base = somaDias(segundaDe(inicio), 7*(+m[1]-1));
  if (!m[2]) return [base, somaDias(base, 5)];
  return +m[2] <= 1 ? [base, somaDias(base, 2)] : [somaDias(base, 3), somaDias(base, 5)];
}
const folhasPlano = () => { const P = S.planoAtaque; if (!P) return [];
  const l = (P.folhas && P.folhas.length ? P.folhas : P.itens.map(i=>i.semana)).filter(x=>x!=null && x!=="");
  return [...new Set(l.map(String))]; };
function folhaPlanoEm(t){
  for (const f of folhasPlano()){ const w = janelaSemana(S.planoAtaque.inicio, f); if (w && t >= w[0] && t <= w[1]) return f; }
  return null;
}
// dia útil n (seg–sáb) a partir de uma segunda-feira
const diaUtil = (seg, n) => somaDias(seg, 7*Math.floor(n/6) + n%6);

// Cronograma: estacas de cada grupo distribuídas em sequência entre o início da cravação/perfuração e o arrasamento do grupo
function janelasCrono(){
  const J = new Map(S.estacas.map(e=>[e.id, {}]));
  const membros = new Map();
  for (const e of S.estacas){ const p = PESO.get(e.id); if (p) (membros.get(p.grupo) || membros.set(p.grupo, []).get(p.grupo)).push(e); }
  for (const lista of membros.values()){
    lista.sort(ordNome);
    const p = PESO.get(lista[0].id), n = lista.length;
    for (const [k, j] of [["bl", p.exBl], ["td", p.exTd]]){
      if (!j[0] || !j[1]) continue;
      const d = Math.max(0, difDias(j[0], j[1])) + 1, c = curvaExec(p.grupo, k);
      if (c){ lista.forEach((e, i)=>{ const ini = diaDaFracao(c, i/n + 1e-6), fim = diaDaFracao(c, (i+1)/n);
        J.get(e.id)[k] = {ini, fim: fim < ini ? ini : fim}; }); continue; }
      lista.forEach((e, i)=>{ const a = Math.floor(i*d/n), b = Math.max(a, Math.floor((i+1)*d/n)-1);
        J.get(e.id)[k] = {ini: somaDias(j[0], a), fim: somaDias(j[0], b)}; });
    }
  }
  return J;
}

// Produtividade observada no plano (estacas por semana), separada pelo nº de balsas trabalhando na semana
function produtividadePlano(){
  const P = S.planoAtaque, sem = new Map();
  for (const it of P?.itens || []){
    if (it.semana==null || it.semana==="") continue;
    const w = parseInt(it.semana, 10); if (!(w > 0)) continue;
    const o = sem.get(w) || sem.set(w, {n:0, balsas:new Set()}).get(w);
    o.n++; if (it.balsa!=null && it.balsa!=="") o.balsas.add(String(it.balsa));
  }
  const porN = {}; let ultima = null, ultimaN = 1;
  for (const [w, o] of [...sem].sort((a, b)=>a[0]-b[0])){
    const nb = Math.max(1, o.balsas.size);
    (porN[nb] ||= {semanas:0, estacas:0, de:w, ate:w}); porN[nb].semanas++; porN[nb].estacas += o.n; porN[nb].ate = w;
    ultima = w; ultimaN = nb;
  }
  const taxa = nb => { if (porN[nb]) return porN[nb].estacas / porN[nb].semanas;
    // nº de balsas sem semana observada: proporcional à média por balsa
    let e = 0, bs = 0; for (const [k, v] of Object.entries(porN)){ e += v.estacas; bs += v.semanas*k; } return bs ? e/bs*nb : 0; };
  return {porN, ultima, ultimaN, taxa};
}

// Plano de ataque: estaca -> {ini, fim, sem, balsa, proj}. Estacas da mesma folha são distribuídas em sequência dentro da folha.
// As metálicas fora do plano são projetadas depois da última semana, na ordem da tendência, pela produtividade do plano.
function janelasPlanoAtaque(JC){
  const J = new Map(), P = S.planoAtaque; if (!P?.itens?.length) return J;
  const porSem = new Map(), balsa = new Map();
  for (const it of P.itens){
    balsa.set(it.id, it.balsa ?? null);
    if (it.semana!=null && it.semana!==""){ const k = String(it.semana); (porSem.get(k) || porSem.set(k, []).get(k)).push(it.id); }
    else if (it.ini) J.set(it.id, {ini: it.ini, fim: it.fim && it.fim >= it.ini ? it.fim : it.ini, sem: null, balsa: it.balsa ?? null});
  }
  for (const [sem, ids] of porSem){
    const w = janelaSemana(P.inicio, sem); if (!w) continue;
    const d = difDias(w[0], w[1]) + 1, n = ids.length;
    ids.forEach((id, i)=>{ const a = Math.floor(i*d/n), b = Math.max(a, Math.floor((i+1)*d/n)-1);
      J.set(id, {ini: somaDias(w[0], a), fim: somaDias(w[0], b), sem, balsa: balsa.get(id)}); });
  }
  // projeção do restante
  const cfg = P.proj || {}, pr = produtividadePlano();
  J.resumo = null;
  if (cfg.ativo !== false && pr.ultima && P.inicio){
    const nb = +cfg.balsas || pr.ultimaN, taxa = +cfg.prod || pr.taxa(nb);
    JC ||= janelasCrono();
    const resto = S.estacas.filter(e=>e.tipo==="METALICA" && !J.has(e.id)).sort((a, b)=>{
      const ta = JC.get(a.id)?.td, tb = JC.get(b.id)?.td;
      if (ta && tb) return ta.ini.localeCompare(tb.ini) || ta.fim.localeCompare(tb.fim) || ordNome(a, b);
      return ta ? -1 : tb ? 1 : ordSeg(a.segmento, b.segmento) || ordNome(a, b); });
    if (taxa > 0 && resto.length){
      const ini0 = somaDias(segundaDe(P.inicio), 7*pr.ultima), dpe = 6/taxa;   // dias úteis por estaca
      resto.forEach((e, i)=>{ const a = Math.floor(i*dpe + 1e-9), b = Math.max(a, Math.ceil((i+1)*dpe - 1e-9) - 1);
        J.set(e.id, {ini: diaUtil(ini0, a), fim: diaUtil(ini0, b), sem: String(pr.ultima + 1 + Math.floor(a/6)), proj: true}); });
      J.resumo = {n: resto.length, nb, taxa, inicio: ini0, fim: diaUtil(ini0, Math.max(0, Math.ceil(resto.length*dpe - 1e-9) - 1)), semanaIni: pr.ultima + 1, pr};
    } else J.resumo = {n: resto.length, nb, taxa, pr};
  }
  return J;
}
// Janelas de execução por estaca e por fonte (bl, td, pl, real)
function janelasSim(){
  const J = janelasCrono(), PA = janelasPlanoAtaque(J);
  SIM.resumoProj = PA.resumo;
  for (const e of S.estacas){
    const o = J.get(e.id), pa = PA.get(e.id), pl = PLANO.get(e.id);
    if (e.tipo==="RAIZ" && pl && !(pa && !pa.proj)) o.pl = {ini: pl.ini, fim: pl.fim || pl.ini};
    else if (pa) o.pl = pa;
    const s = C.statusEst[e.id];
    if (s.dataIni) o.real = {ini: s.dataIni, fim: s.dataExec || null, ints: s.ints.length ? s.ints : null};
    else if (s.ints.length) o.real = {ini: s.ints[0].data, fim: null, ints: s.ints};
  }
  return J;
}
function estadoSim(w, t){
  if (!w) return "sem";
  if (t < w.ini) return "fut";
  // parada por interferência entre a data da ocorrência e o apontamento que a encerrou
  if (w.ints && (!w.fim || t < w.fim) && w.ints.some(i=>t >= i.data && (!i.fim || t < i.fim))) return "int";
  if (!w.fim) return "exe";
  return t <= w.fim ? "exe" : "ok";
}

// soPlanta: só redesenha as plantas (giro), sem recalcular as sequências nem o quadro do plano de ataque
function renderSim(soPlanta){
  const area = valorSeg("sim-area"), disc = valorSeg("sim-disc"), seg = $("#sim-seg").value;
  const G = geometriaPlanta(SIM.rot), P = G.P;
  const lista = filtraEstacas(area, disc, seg).filter(e=>P.has(e.id));
  const fontes = [$("#sim-a").value, $("#sim-b").value].filter((v, i, a)=>v && a.indexOf(v)===i);
  if (!soPlanta || !SIM.J){ SIM.J = janelasSim(); renderPlanoAtaque(); }
  SIM.lista = lista; SIM.fontes = fontes;
  const wrap = $("#sim-paineis");
  const vazio = msg => { wrap.innerHTML = `<div class="card muted sim-vazio">${msg}</div>`; $("#sim-data").textContent = ""; $("#sim-folha").textContent = ""; SIM.fontes = []; };
  if (!lista.length) return vazio("Nenhuma estaca no recorte selecionado.");
  let t0 = null, t1 = null;
  for (const e of lista) for (const fn of fontes){ const w = SIM.J.get(e.id)[fn]; if (!w) continue;
    if (!t0 || w.ini < t0) t0 = w.ini; const fim = w.fim || hoje(); if (!t1 || fim > t1) t1 = fim; }
  if (!t0) return vazio("As sequências escolhidas não têm datas para as estacas do recorte.");
  SIM.t0 = somaDias(t0, -1); SIM.t1 = somaDias(t1, 1);
  if (!SIM.t || SIM.t < SIM.t0 || SIM.t > SIM.t1) SIM.t = SIM.t0;
  $("#sim-slider").max = difDias(SIM.t0, SIM.t1);
  // planta (mesmo desenho do painel)
  const E = estruturaPlanta(lista, P, G), ext = E.ext, temMalha = Object.keys(E.eixos).length > 0;
  const estrutura = desenhoEstrutura(E, ext, temMalha) + desenhoNorteEscala(G, ext, temMalha);
  SIM.recorte = caixaRecorte(ext, temMalha, G.rot);
  const f = n => n.toFixed(2), raio = {RAIZ:0.55, "1016":1.0, "1219":1.15};
  const corTp = {RAIZ:"#3b7dd8", "1016":"#e08a3c", "1219":"#6b4fbb"};
  const numerar = $("#sim-ordem").checked;
  wrap.innerHTML = fontes.map(fn=>{
    const seq = lista.filter(e=>SIM.J.get(e.id)[fn]).sort((a, b)=>{ const wa = SIM.J.get(a.id)[fn], wb = SIM.J.get(b.id)[fn];
      return wa.ini.localeCompare(wb.ini) || (wa.fim||"9").localeCompare(wb.fim||"9") || ordNome(a, b); });
    const ordem = new Map(seq.map((e, i)=>[e.id, i+1]));
    const fimF = seq.length ? seq.map(e=>SIM.J.get(e.id)[fn].fim || hoje()).sort().pop() : null;
    let o = estrutura;
    for (const e of lista){
      const p = P.get(e.id), k = tipoChave(e), n = ordem.get(e.id), w = SIM.J.get(e.id)[fn];
      const quando = w ? ` · ${fmtData(w.ini)}${w.fim && w.fim!==w.ini ? " a "+fmtData(w.fim) : ""}${w.sem ? " (semana "+esc(w.sem)+")" : ""}` : " · sem data nesta sequência";
      const extra = w?.proj ? " · projetada pela produtividade do plano" : w?.balsa ? ` · balsa ${esc(w.balsa)}` : "";
      o += `<g class="sp fut" data-id="${esc(e.id)}"${w?.proj ? ' data-proj="1"' : ""}><title>${esc(nomeSegmento(e.segmento))} · ${esc(e.estaca)} · ${tipoNome(e)}${n ? ` · ${n}ª da sequência` : ""}${quando}${extra}</title>`
        + `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${raio[k]}" stroke="${corTp[k]}" stroke-width="${k==="RAIZ"?0.18:0.3}"/>`
        + (numerar && n ? `<text x="${f(p.x)}" y="${f(p.y - raio[k] - 0.45)}" font-size="${k==="RAIZ"?1.05:1.45}" text-anchor="middle">${n}</text>` : "")
        + `</g>`;
    }
    const nProj = fn==="pl" ? seq.filter(e=>SIM.J.get(e.id).pl?.proj).length : 0, R = SIM.resumoProj;
    const txtProj = nProj && R ? ` · <b>${nProj} metálicas projetadas</b> (${fmt(R.taxa,1)} estacas/semana com ${R.nb} balsa${R.nb>1?"s":""}, tons claros)` : "";
    return `<div class="card sim-card">
      <div class="planta-topo"><h2>${esc(FONTES_SIM[fn])}${nProj ? " + projeção" : ""}</h2><div class="sim-cont" id="sim-cont-${fn}"></div></div>
      <svg class="sim-svg${fontes.length > 1 ? " duplo" : ""}" id="sim-svg-${fn}" viewBox="0 0 10 10" font-family="Segoe UI,Arial,sans-serif" preserveAspectRatio="xMidYMid meet">${o}</svg>
      <div class="sim-exe" id="sim-exe-${fn}"></div>
      <div class="muted" style="font-size:12px;margin-top:2px">${seq.length} de ${lista.length} estacas com data nesta sequência${fimF ? ` · última conclusão em <b>${fmtData(fimF)}</b>` : ""}${txtProj}${seq.length < lista.length ? ` · ${lista.length - seq.length} sem data (contorno tracejado)` : ""}</div>
    </div>`;
  }).join("");
  enquadrarSim(false);
  requestAnimationFrame(()=>enquadrarSim(false));   // confirma o enquadramento depois do layout
  ligarZoomSim();
  atualizarSim();
}

function atualizarSim(){
  const t = SIM.t; if (!t || !SIM.fontes.length) return;
  $("#sim-data").textContent = `${fmtData(t)} (${DIAS_SEM[new Date(t+"T12:00").getDay()]})`;
  const fol = folhaPlanoEm(t); $("#sim-folha").textContent = fol ? `Plano de ataque · semana ${fol}` : "";
  $("#sim-slider").value = difDias(SIM.t0, t);
  const n = SIM.lista.length || 1;
  for (const fn of SIM.fontes){
    const svg = $("#sim-svg-"+fn); if (!svg) continue;
    let ok = 0, nInt = 0; const exe = [];
    svg.querySelectorAll(".sp").forEach(g=>{
      const st = estadoSim(SIM.J.get(g.dataset.id)[fn], t), cls = "sp " + st;
      if (g.getAttribute("class") !== cls) g.setAttribute("class", cls);
      if (st==="ok") ok++; else if (st==="exe") exe.push(g.dataset.id); else if (st==="int") nInt++;
    });
    $("#sim-cont-"+fn).innerHTML = `<span><b>${ok}</b> / ${SIM.lista.length} concretadas · <b>${exe.length}</b> em execução${nInt ? ` · <b style="color:#d93025">${nInt}</b> com interferência` : ""}</span>
      <span class="bar" style="width:150px"><i style="width:${ok/n*100}%;background:var(--ok)"></i><i style="width:${exe.length/n*100}%;background:var(--run)"></i></span>`;
    $("#sim-exe-"+fn).innerHTML = exe.length
      ? `<span class="muted">Em execução:</span> ` + exe.map(id=>{ const e = estacaPorId(id); return `<span class="chip run" role="button" tabindex="0" data-id="${esc(id)}">${esc(e.estaca)} <span class="muted">${esc(e.segmento)}</span></span>`; }).join("")
      : '<span class="muted">Nenhuma estaca em execução nesta data.</span>';
  }
}

function tocarSim(){
  if (SIM.timer){ pararSim(); return; }
  if (!SIM.fontes.length) return;
  if (SIM.t >= SIM.t1) SIM.t = SIM.t0;
  SIM.timer = setInterval(()=>{
    if (SIM.t >= SIM.t1){ pararSim(); return; }
    SIM.t = somaDias(SIM.t, 1); atualizarSim();
  }, 1000 / (+$("#sim-vel").value || 2));
  $("#sim-play").textContent = "⏸ Pausar";
}
function pararSim(){ clearInterval(SIM.timer); SIM.timer = null; const b = $("#sim-play"); if (b) b.textContent = "▶ Reproduzir"; }
const irSim = t => { if (!SIM.t0) return; pararSim(); SIM.t = t < SIM.t0 ? SIM.t0 : t > SIM.t1 ? SIM.t1 : t; atualizarSim(); };
$("#sim-play").onclick = tocarSim;
$("#sim-ini").onclick = () => irSim(SIM.t0);
$("#sim-fim").onclick = () => irSim(SIM.t1);
$("#sim-ant").onclick = () => irSim(somaDias(SIM.t, -7));
$("#sim-prox").onclick = () => irSim(somaDias(SIM.t, 7));
$("#sim-hoje").onclick = () => irSim(hoje());
$("#sim-slider").addEventListener("input", ev=>irSim(somaDias(SIM.t0, +ev.target.value)));
$("#sim-vel").onchange = () => { if (SIM.timer){ pararSim(); tocarSim(); } };
["#sim-a", "#sim-b", "#sim-seg", "#sim-ordem"].forEach(s=>$(s).addEventListener("change", ()=>{ pararSim(); renderSim(); }));
$("#sim-paineis").addEventListener("click", ev=>{ const c = ev.target.closest(".chip[data-id]"); if (c) abrirEstaca(c.dataset.id); });

// Enquadramento e zoom (as plantas lado a lado compartilham a mesma vista)
function enquadrarSim(forcar){
  const svgs = [...document.querySelectorAll(".sim-svg")]; if (!svgs.length || !SIM.recorte) return;
  const box = svgs[0].getBoundingClientRect(), larg = Math.max(box.width, $("#sim-paineis").clientWidth - 30);
  const ar = larg > 50 && box.height > 0 ? larg / box.height : 3;
  let {x, y, w, h} = SIM.recorte;
  if (w / h < ar){ const nw = h * ar; x -= (nw - w) / 2; w = nw; } else { const nh = w / ar; y -= (nh - h) / 2; h = nh; }
  const chave = JSON.stringify(SIM.recorte) + "|" + ar.toFixed(3);
  if (SIM.manterVista && SIM.vb && !forcar) SIM.chave = chave;   // giro com zoom: a vista já foi girada junto
  else if (forcar || !SIM.vb || SIM.chave !== chave){ SIM.vb = {x, y, w, h}; SIM.chave = chave; }
  SIM.base = {x, y, w, h};
  aplicaVbSim();
}
const aplicaVbSim = () => document.querySelectorAll(".sim-svg").forEach(s=>s.setAttribute("viewBox", `${SIM.vb.x} ${SIM.vb.y} ${SIM.vb.w} ${SIM.vb.h}`));
function ligarZoomSim(){
  document.querySelectorAll(".sim-svg").forEach(svg=>ligarGestos(svg, {get: () => SIM.vb, set: v => { SIM.vb = v; }, base: () => SIM.base, alvo: ".sp", aplica: aplicaVbSim}));
}
$("#sim-reset").onclick = () => enquadrarSim(true);
// Girar (como no painel): botão direito + arrastar (gruda nos múltiplos de 90°) ou botões de 90°
function girarSim(novo, manter){
  novo = ((Math.round(novo*10)/10 % 360) + 360) % 360;
  const d = (novo - SIM.rot)*Math.PI/180;
  if (manter && SIM.vb){   // com zoom: o ponto no centro da tela continua no centro
    const cx = SIM.vb.x + SIM.vb.w/2, cy = SIM.vb.y + SIM.vb.h/2, ca = Math.cos(d), sa = Math.sin(d);
    SIM.vb = {...SIM.vb, x: cx*ca - cy*sa - SIM.vb.w/2, y: cx*sa + cy*ca - SIM.vb.h/2};
  }
  SIM.rot = novo; SIM.manterVista = !!manter;
  try { localStorage.setItem("avanco_estacas_rot_sim", String(novo)); } catch(e){}
  $("#sim-rot").textContent = `${Math.round(novo)}°`;
  if (SIM.fontes.length) renderSim(true);
  SIM.manterVista = false;
}
const comZoomSim = () => SIM.vb && SIM.base && SIM.vb.w < SIM.base.w*0.98;
$("#sim-rot").textContent = `${Math.round(SIM.rot)}°`;
$("#sim-esq").onclick = () => girarSim(Math.round((SIM.rot - 90)/90)*90, comZoomSim());
$("#sim-dir").onclick = () => girarSim(Math.round((SIM.rot + 90)/90)*90, comZoomSim());
$("#sim-zero").onclick = () => girarSim(0, false);
$("#sim-paineis").addEventListener("contextmenu", ev=>{ if (ev.target.closest(".sim-svg")) ev.preventDefault(); });
$("#sim-paineis").addEventListener("pointerdown", ev=>{
  const svg = ev.target.closest(".sim-svg"); if (ev.button !== 2 || !svg) return;
  ev.preventDefault();
  const r = svg.getBoundingClientRect(), cx = r.left + r.width/2, cy = r.top + r.height/2;
  const ang = e2 => Math.atan2(e2.clientY - cy, e2.clientX - cx)*180/Math.PI;
  const g = {a0: ang(ev), rot0: SIM.rot, zoom: comZoomSim(), pend: null};
  document.body.style.cursor = "grabbing";
  const mover = e2 => {
    let alvo = g.rot0 + (ang(e2) - g.a0); const m = Math.round(alvo/90)*90; if (Math.abs(alvo - m) < 5) alvo = m;
    if (g.pend == null) requestAnimationFrame(()=>{ girarSim(g.pend, g.zoom); g.pend = null; });
    g.pend = alvo;
  };
  const soltar = () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); document.body.style.cursor = ""; };
  window.addEventListener("pointermove", mover); window.addEventListener("pointerup", soltar);
});
// reenquadra quando o quadro muda de tamanho (janela, troca de aba, uma ↔ duas plantas)
if (window.ResizeObserver) new ResizeObserver(()=>{ if (abaAtual==="sim") enquadrarSim(false); }).observe($("#sim-paineis"));
else window.addEventListener("resize", ()=>{ if (abaAtual==="sim") enquadrarSim(false); });

/* ----- Plano de ataque: quadro, início, importação e modelo ----- */
function renderPlanoAtaque(){
  const P = S.planoAtaque;
  $("#sim-inicio").value = P?.inicio || "";
  if (!P?.itens?.length){ $("#sim-plano-info").innerHTML = '<span class="muted">Nenhum plano de ataque carregado. Importe uma planilha ou restaure o plano do PDF.</span>'; $("#t-ataque").innerHTML = ""; return; }
  const PA = janelasPlanoAtaque(), raizPlano = S.estacas.filter(e=>e.tipo==="RAIZ" && PLANO.has(e.id) && !PA.has(e.id)).length;
  $("#sim-plano-info").innerHTML = `<b>${esc(P.fonte || "Plano importado")}</b> · ${P.itens.length} estacas${raizPlano ? ` · + ${raizPlano} estacas raiz pelo plano de ação das raiz (aba Dados)` : ""}${P.avisos?.length ? ` · <span style="color:var(--bad)">${P.avisos.length} aviso(s) na importação</span>` : ""}`;
  renderProjecao();
  const linhas = [];
  for (const fo of folhasPlano()){
    const w = janelaSemana(P.inicio, fo), its = P.itens.filter(i=>String(i.semana)===fo), ids = its.map(i=>i.id);
    const bs = [...new Set(its.map(i=>i.balsa).filter(b=>b!=null && b!==""))].sort();
    linhas.push(`<tr tabindex="0" class="click" data-ini="${w ? w[0] : ""}"><td><b>${esc(fo)}</b></td><td>${w ? `${fmtData(w[0])} a ${fmtData(w[1])}` : "—"}</td><td class="num">${ids.length}</td><td class="num">${bs.length || "—"}</td>
      <td style="white-space:normal">${its.map(it=>{ const e = estacaPorId(it.id); return e ? `<span class="chip" role="button" tabindex="0" data-id="${esc(it.id)}" title="${it.balsa ? "Balsa " + esc(it.balsa) : ""}">${esc(e.estaca)} <span class="muted">${esc(e.segmento)}${it.balsa ? " · B" + esc(it.balsa) : ""}</span></span>` : ""; }).join(" ")}</td></tr>`);
  }
  const porData = P.itens.filter(i=>(i.semana==null || i.semana==="") && i.ini);
  if (porData.length) linhas.push(`<tr><td><b>Por data</b></td><td>${fmtData(porData.map(i=>i.ini).sort()[0])} a ${fmtData(porData.map(i=>i.fim||i.ini).sort().pop())}</td><td class="num">${porData.length}</td><td></td><td class="muted">estacas com início/fim informados diretamente</td></tr>`);
  const R = SIM.resumoProj;
  if (R?.fim) linhas.push(`<tr tabindex="0" class="click proj" data-ini="${R.inicio}"><td><b>${R.semanaIni}+</b></td><td>${fmtData(R.inicio)} a ${fmtData(R.fim)}</td><td class="num">${R.n}</td><td class="num">${R.nb}</td><td class="muted" style="white-space:normal">Projeção: metálicas fora do plano, na ordem da tendência, a ${fmt(R.taxa,1)} estacas/semana</td></tr>`);
  $("#t-ataque").innerHTML = `<thead><tr><th>Semana</th><th>Período</th><th class="num">Qtd.</th><th class="num">Balsas</th><th>Estacas</th></tr></thead><tbody>${linhas.join("")}</tbody>`;
}
// Projeção do restante pela produtividade do plano
function renderProjecao(){
  const P = S.planoAtaque; if (!P) { $("#proj-info").innerHTML = ""; return; }
  const cfg = P.proj ||= {ativo: true, balsas: null, prod: null}, pr = produtividadePlano();
  $("#proj-ativo").checked = cfg.ativo !== false;
  $("#proj-balsas").value = cfg.balsas ? String(cfg.balsas) : "";
  const nb = +cfg.balsas || pr.ultimaN;
  $("#proj-prod").value = cfg.prod ? cfg.prod : (pr.taxa(nb) ? +pr.taxa(nb).toFixed(2) : "");
  $("#proj-prod").placeholder = pr.taxa(nb) ? fmt(pr.taxa(nb),2) : "";
  const obs = Object.entries(pr.porN).map(([k, v])=>`<b>${k} balsa${k>1?"s":""}</b>: ${fmt(v.estacas/v.semanas,1)} estacas/semana (semanas ${String(v.de).padStart(2,"0")}–${String(v.ate).padStart(2,"0")}: ${v.estacas} estacas em ${v.semanas} semanas)`).join(" · ");
  const R = SIM.resumoProj || janelasPlanoAtaque().resumo;
  let txt = `<div><span class="muted">Produtividade observada no plano:</span> ${obs || "sem semanas no plano"}${Object.keys(pr.porN).length && !P.itens.some(i=>i.balsa) ? ' <span class="muted">(o plano não informa as balsas; considerado 1 balsa por semana)</span>' : ""}</div>`;
  if (cfg.ativo === false) txt += `<div class="muted">Projeção desligada: as metálicas fora do plano aparecem sem data na sequência "Plano de ação".</div>`;
  else if (R?.fim){
    const tdFim = [...janelasCrono()].filter(([id])=>estacaPorId(id)?.tipo==="METALICA").map(([, o])=>o.td?.fim).filter(Boolean).sort().pop();
    const dif = tdFim ? difDias(tdFim, R.fim) : null;
    txt += `<div>Projeção: <b>${R.n} metálicas</b> fora do plano, na ordem da tendência, a partir da semana ${String(R.semanaIni).padStart(2,"0")} (${fmtData(R.inicio)}), com ${R.nb} balsa${R.nb>1?"s":""} a ${fmt(R.taxa,1)} estacas/semana → <b>conclusão estimada das metálicas em ${fmtData(R.fim)}</b>${tdFim ? ` <span class="muted">(tendência do cronograma: ${fmtData(tdFim)}; ${dif > 0 ? dif + " dias depois" : dif < 0 ? (-dif) + " dias antes" : "mesma data"})</span>` : ""}.</div>`;
  } else if (R && !R.n) txt += `<div class="muted">Todas as metálicas já estão no plano; nada a projetar.</div>`;
  $("#proj-info").innerHTML = txt;
}
const salvarProj = () => { salvar(); pararSim(); renderSim(); };
$("#proj-ativo").onchange = ev => { if (!S.planoAtaque) return; S.planoAtaque.proj.ativo = ev.target.checked; salvarProj(); };
$("#proj-balsas").onchange = ev => { if (!S.planoAtaque) return; S.planoAtaque.proj.balsas = ev.target.value ? +ev.target.value : null; S.planoAtaque.proj.prod = null; salvarProj(); };
$("#proj-prod").onchange = ev => { if (!S.planoAtaque) return; const v = parseFloat(String(ev.target.value).replace(",", ".")); S.planoAtaque.proj.prod = v > 0 ? v : null; salvarProj(); };
$("#proj-auto").onclick = () => { if (!S.planoAtaque) return; S.planoAtaque.proj.prod = null; salvarProj(); };
$("#t-ataque").addEventListener("click", ev=>{
  const c = ev.target.closest(".chip[data-id]"); if (c){ abrirEstaca(c.dataset.id); return; }
  const tr = ev.target.closest("tr[data-ini]"); if (tr && tr.dataset.ini){ irSim(tr.dataset.ini); window.scrollTo({top:0, behavior:"smooth"}); }
});
$("#sim-inicio").onchange = ev => { if (!S.planoAtaque || !ev.target.value) return; S.planoAtaque.inicio = segundaDe(ev.target.value); salvar(); pararSim(); renderSim(); toast("Início da semana 01: " + fmtData(S.planoAtaque.inicio)); };
$("#sim-restaurar").onclick = () => {
  if (!PLANO_ATAQUE_SEED || !confirm("Substituir o plano atual pelo plano de ataque do PDF (REV00)?")) return;
  const ini = S.planoAtaque?.inicio; S.planoAtaque = JSON.parse(JSON.stringify(PLANO_ATAQUE_SEED)); if (ini) S.planoAtaque.inicio = ini;
  salvar(); renderSim(); toast("Plano de ataque REV00 restaurado");
};
// Modelo/planilha do plano atual: todas as estacas, com semana e datas calculadas
$("#sim-modelo").onclick = async () => {
  try { await carregarXLSX(); } catch(e){ return alert("É necessário internet para gerar arquivos .xlsx."); }
  const PA = janelasPlanoAtaque(), sem = new Map((S.planoAtaque?.itens||[]).map(i=>[i.id, i.semana])), bal = new Map((S.planoAtaque?.itens||[]).map(i=>[i.id, i.balsa]));
  const d = s => s ? new Date(s+"T12:00") : null;
  const linhas = S.estacas.slice().sort((a, b)=>ordSeg(a.segmento, b.segmento) || ordSeg(a.estaca, b.estaca)).map(e=>{
    let w = PA.get(e.id); if (w?.proj) w = null;
    w ||= (e.tipo==="RAIZ" && PLANO.get(e.id) ? {ini: PLANO.get(e.id).ini, fim: PLANO.get(e.id).fim} : null);
    return {Segmento: e.segmento, Estaca: e.estaca, Tipo: tipoNome(e), Semana: sem.get(e.id) ?? null, Balsa: bal.get(e.id) ?? null, Inicio: d(w?.ini), Fim: d(w?.fim)};
  });
  const ws = XLSX.utils.json_to_sheet(linhas, {cellDates:true, dateNF:"dd/mm/yyyy"});
  ws["!cols"] = [{wch:10},{wch:10},{wch:16},{wch:9},{wch:7},{wch:12},{wch:12}];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Plano");
  const inst = [["Como preencher"],["Preencha a coluna Semana (ex.: 1, 3, 3.1, 3.2) OU as colunas Inicio/Fim (datas) de cada estaca do plano."],
    ["Semana 3 = semana inteira (seg a sáb); 3.1 = seg a qua; 3.2 = qui a sáb. Estacas da mesma semana são executadas na ordem das linhas."],
    ["Quando houver Semana, ela prevalece sobre as datas. A semana 01 começa na data informada na aba Simulação."],
    ["Balsa (opcional): número da balsa que executa a estaca. Serve para medir a produtividade com 1, 2 ou mais balsas, usada na projeção das metálicas fora do plano."],
    ["Linhas sem Semana e sem Inicio são ignoradas. Estacas raiz sem linha continuam usando o plano de ação das raiz."]];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(inst), "Instruções");
  XLSX.writeFile(wb, `plano_execucao_estacas_${hoje()}.xlsx`);
};
$("#sim-importar").onclick = () => $("#i-ataque").click();
$("#i-ataque").onchange = async ev => {
  const file = ev.target.files[0]; ev.target.value = ""; if (!file) return;
  try {
    await carregarXLSX();
    let wb;
    if (/\.(csv|txt)$/i.test(file.name)){ const txt = await file.text(); wb = XLSX.read(txt, {type:"string", FS: (txt.split(";").length > txt.split(",").length ? ";" : ","), raw:true}); }   // raw: a biblioteca leria 05/11 como 11 de maio
    else wb = XLSX.read(await file.arrayBuffer(), {cellDates:true});
    const ws = wb.Sheets[wb.SheetNames.find(n=>/plano/i.test(n)) || wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, {header:1, raw:true, defval:null});
    const norm = s => String(s ?? "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    const hi = rows.findIndex(r=>r.some(c=>norm(c)==="estaca"));
    if (hi < 0) throw new Error('não encontrei a coluna "Estaca".');
    const H = rows[hi].map(norm), col = re => H.findIndex(h=>re.test(h));
    const cE = H.indexOf("estaca"), cS = col(/^seg/), cW = col(/^semana/), cI = col(/^(inicio|data)/), cF = col(/^(fim|termino)/), cB = col(/^balsa/);
    if (cW < 0 && cI < 0) throw new Error('a planilha precisa da coluna "Semana" ou "Inicio".');
    const isoDe2 = v => { if (v==null || v==="") return null;
      if (v instanceof Date) return isoDe(new Date(v.getFullYear(), v.getMonth(), v.getDate(), 12));
      if (typeof v==="number") return isoDe(new Date(Math.round((v - 25569)*864e5) + 12*36e5));
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(String(v).trim()); if (m) return `${m[3].length===2?"20"+m[3]:m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`;
      return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0,10) : null; };
    const nomeN = s => String(s).trim().toUpperCase().replace(/^(B\d+)-0*(\d+)$/, "$1-$2");
    const porChave = new Map(S.estacas.map(e=>[e.segmento+"|"+nomeN(e.estaca), e])), porNome = new Map();
    S.estacas.forEach(e=>{ const k = nomeN(e.estaca); (porNome.get(k) || porNome.set(k, []).get(k)).push(e); });
    const itens = [], avisos = [], vistos = new Set();
    for (const r of rows.slice(hi+1)){
      const nome = r[cE]; if (nome==null || String(nome).trim()==="") continue;
      let sem = cW >= 0 ? r[cW] : null; if (sem!=null && String(sem).trim()==="") sem = null;
      if (typeof sem==="number") sem = String(Math.round(sem*10)/10);
      const ini = cI >= 0 ? isoDe2(r[cI]) : null, fim = cF >= 0 ? isoDe2(r[cF]) : null;
      if (sem==null && !ini) continue;
      const sg = cS >= 0 && r[cS]!=null ? String(r[cS]).trim().toUpperCase().replace(/^0?(\d)([AB]?)$/, (m0, a, b)=>"0"+a+b) : "";
      let e = sg ? porChave.get(sg+"|"+nomeN(nome)) : null;
      if (!e){ const l = porNome.get(nomeN(nome)) || []; if (l.length===1) e = l[0]; else { avisos.push(`${sg ? sg+" " : ""}${nome}: ${l.length ? "nome repetido em vários segmentos — informe o Segmento" : "estaca não encontrada"}`); continue; } }
      if (vistos.has(e.id)){ avisos.push(`${e.segmento} ${e.estaca}: repetida (mantida a 1ª linha)`); continue; }
      vistos.add(e.id);
      const balsa = cB >= 0 && r[cB]!=null && String(r[cB]).trim()!=="" ? String(r[cB]).trim() : null;
      itens.push(sem!=null ? {id: e.id, semana: String(sem).trim(), balsa} : {id: e.id, ini, fim: fim || ini, balsa});
    }
    if (!itens.length) throw new Error("nenhuma estaca com Semana ou Inicio preenchidos.");
    const sems = [...new Set(itens.filter(i=>i.semana!=null).map(i=>i.semana))].sort((a, b)=>parseFloat(a) - parseFloat(b) || a.localeCompare(b));
    S.planoAtaque = {fonte: file.name, importadoEm: new Date().toISOString(), inicio: S.planoAtaque?.inicio || segundaDe(hoje()), folhas: sems, itens, avisos, proj: S.planoAtaque?.proj || {ativo: true, balsas: null, prod: null}};
    salvar(); pararSim(); SIM.t = null; renderSim();
    toast(`Plano importado: ${itens.length} estacas`);
    if (avisos.length) alert("Plano importado com avisos:\n\n" + avisos.slice(0, 30).join("\n") + (avisos.length > 30 ? `\n… e mais ${avisos.length - 30}` : ""));
  } catch(err){ alert("Não foi possível importar o plano: " + err.message); }
};


/* ----- Cronograma em uso (P6 publicado pelo Painel Gerencial) ----- */
function renderCronoInfo(){
  const X = EXTRATO;
  $("#crono-info").innerHTML = X
    ? `Em uso: <b>${esc(X.fonte)}</b>${X.dataRef ? ` (data de referência ${fmtData(X.dataRef)})` : ""}, publicado em ${fmtData(X.importadoEm.slice(0,10))} · ${X.n} atividades das estacas${X.faltando ? ` · <span style="color:var(--bad)">${X.faltando} atividades das estacas não estão no cronograma publicado (mantidas as datas do cronograma base)</span>` : ""}.`
    : `Nenhum cronograma publicado pelo Painel Gerencial: em uso o cronograma base <b>${esc(CRONO?.fonte || "")}</b>.`;
}
renderCronoInfo();

/* ===================== MODO RELATÓRIO (folha 16:9 para slides) ===================== */
// Avanço previsto na data, pelos mesmos pesos do avanço realizado, pelas curvas diárias do P6 (ponderador):
//  - raiz: atividades do bloco, cada uma com o acumulado da sua curva até a data;
//  - metálicas: arrasamento e itens do grupo (cura do bloco, provas de carga), idem.
// Sem as curvas (cronograma antigo): raiz pelas atividades terminadas; metálicas pela janela de execução, linear.
function previstoPond(es, data, campo){
  const kFim = campo==="bl" ? "bl_fim" : "tend_fim";
  let W = 0, A = 0;
  for (const e of es){
    const x = ganhoEstaca(e); W += x.w;
    const s = C.statusEst[e.id], b = s.bloco && C.blocos[s.bloco];
    if (b && b.peso > 0 && b.grupo?.etapas){
      const f = fracAtividades(b.grupo.etapas, data, campo);
      A += f != null ? x.w*f : b.grupo.etapas.reduce((t, et)=>t + (et[kFim] && et[kFim] <= data ? et.peso : 0), 0)/b.n; continue; }
    const p = PESO.get(e.id); if (!p) continue;
    const g = GRUPOS.get(p.grupo), fg = g ? fracAtividades([g.arrasamento, ...(g.extras||[])], data, campo) : null;
    if (fg != null){ A += x.w*fg; continue; }
    const j = campo==="bl" ? p.exBl : p.exTd; if (!j[0] || !j[1]) continue;
    const f = data >= j[1] ? 1 : data < j[0] ? 0 : (difDias(j[0], data) + 1)/(difDias(j[0], j[1]) + 1);
    A += x.w * f;
  }
  return W ? A/W : 0;
}
// planta em SVG, enquadrada num retângulo W×H (sem zoom)
function svgPlanta(es, W, H){
  const G = geometriaPlanta(), P = G.P, f = n => n.toFixed(2);
  es = es.filter(e=>P.has(e.id)); if (!es.length) return "";
  const E = estruturaPlanta(es, P, G), ext = E.ext, temMalha = Object.keys(E.eixos).length > 0;
  let {x, y, w, h} = caixaRecorte(ext, temMalha, G.rot); const ar = W/H;
  if (w/h < ar){ const nw = h*ar; x -= (nw-w)/2; w = nw; } else { const nh = w/ar; y -= (nh-h)/2; h = nh; }
  let o = ($("#rel-fundo").checked ? desenhoFundo(G, "#7d8796") : "") + desenhoEstrutura(E, ext, temMalha, PAL_CLARO);
  const corSt = {"Não iniciada":PAL_CLARO.naoIni, "Em execução":"#f0b400", "Concretada":"#2e8b57", "Interferência":COR_INTERF};
  const corTp = {RAIZ:"#3b7dd8", "1016":"#e08a3c", "1219":"#6b4fbb"}, raio = {RAIZ:0.5, "1016":0.95, "1219":1.1};
  for (const e of es){ const p = P.get(e.id), s = C.statusEst[e.id], k = tipoChave(e);
    o += `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${raio[k]}" fill="${corSt[s.status]}" stroke="${corTp[k]}" stroke-width="${k==="RAIZ"?0.16:0.28}"/>`; }
  o += desenhoNorteEscala(G, ext, temMalha, PAL_CLARO);
  return `<svg viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}" width="${W}" height="${H}" font-family="Segoe UI,Arial,sans-serif">${o}</svg>`;
}
// Relatório na data "até" do período (como na Dragagem): realizado só com o que foi lançado até essa data,
// previsto e tendência na mesma data. Os dados são recortados só durante o desenho e voltam em seguida.
function renderRelatorio(){
  const ate = periodoRelatorio()[1], ref = ate < hoje() ? ate : hoje(), cedo = d => !d || d <= ref;
  const orig = {apontamentos: S.apontamentos, blocos: S.blocos, itensGrupo: S.itensGrupo, interferencias: S.interferencias};
  try {
    S.apontamentos = orig.apontamentos.filter(a=>cedo(a.data));
    S.blocos = Object.fromEntries(Object.entries(orig.blocos || {}).map(([k, r])=>[k,
      Object.fromEntries(Object.entries(r).filter(([, d])=>!/^\d{4}-\d{2}-\d{2}$/.test(d) || cedo(d)))]));
    S.itensGrupo = Object.fromEntries(Object.entries(orig.itensGrupo).filter(([, x])=>cedo(x.data)));
    S.interferencias = Object.fromEntries(Object.entries(orig.interferencias || {}).map(([k, l])=>[k, l.filter(x=>cedo(x.data))]).filter(([, l])=>l.length));
    C = calcular(ref); desenharRelatorio(ate);
  } finally { Object.assign(S, orig); C = calcular(); }
}
function desenharRelatorio(hj){
  // tendência só para quem vê o cronograma, e só na versão "Com cronograma" (como na Dragagem)
  const comCron = VE_CRON && REL.ver === "cron";
  $("#rel-ver-l").hidden = !VE_CRON; $("#rel-ver").value = REL.ver;
  $("#rel-folha").classList.toggle("com-fundo", $("#rel-fundo").checked);
  const area = valorSeg("p-area"), disc = valorSeg("p-disc"), seg = segsSel();
  $("#rel-area").value = area; $("#rel-disc").value = disc;
  [...$("#rel-disc").options].forEach(o=>{ o.disabled = !!document.querySelector(`#p-disc button[data-v="${o.value}"]`)?.disabled; });
  // mesmas opções do Painel; a combinação de vários segmentos entra como uma opção a mais
  const bts = [...document.querySelectorAll("#p-seg button")];
  $("#rel-seg").innerHTML = bts.map(b=>`<option value="${esc(b.dataset.v)}" ${b.disabled ? "disabled" : ""}>${b.dataset.v ? esc(b.dataset.v) : "Todos os segmentos"}</option>`).join("")
    + (seg.includes(",") ? `<option value="${esc(seg)}">${esc(seg.split(",").join(" + "))}</option>` : "");
  $("#rel-seg").value = seg;
  const lista = filtraEstacas(area, disc, seg);
  const st = lista.map(e=>C.statusEst[e.id]);
  const tot = st.length, ok = st.filter(s=>s.status==="Concretada").length, run = st.filter(s=>s.status==="Em execução").length;
  const intf = st.filter(s=>s.status==="Interferência").length;
  const pc = v => fmt(v*100, 2) + "%";
  const av = avancoPond(lista), bl = previstoPond(lista, hj, "bl"), td = comCron ? previstoPond(lista, hj, "td") : null;
  const desvio = (r, p) => { const d = (r - p)*100; return `<span class="${d < -0.005 ? "rf-neg" : "rf-pos"}">${d >= 0 ? "+" : ""}${fmt(d, 2)}%</span>`; };
  const recorte = [AREA_NOME[area], DISC_NOME[disc], nomeSegs(seg)].filter(Boolean).join(" · ");
  // barra com marcadores de previsto
  const barra = (r, b, t, alta) => `<div class="rf-barra${alta ? " alta" : ""}"><i style="width:${Math.min(100, r*100)}%"></i>
    <b class="mk-bl" style="left:${Math.min(100, b*100)}%" title="Baseline"></b>${t == null ? "" : `<b class="mk-td" style="left:${Math.min(100, t*100)}%" title="Tendência"></b>`}</div>`;
  const linha = (rot, es) => { const r = avancoPond(es), b = previstoPond(es, hj, "bl"), t = comCron ? previstoPond(es, hj, "td") : null;
    const o2 = es.filter(e=>C.statusEst[e.id].status==="Concretada").length;
    return `<div class="rf-lin"><div class="rf-lin-t"><span>${rot} <small>${o2}/${es.length} estacas</small></span><span><b>${pc(r)}</b> <small>${t == null ? "" : `tend. ${pc(t)} · `}base ${pc(b)}</small></span></div>${barra(r, b, t)}</div>`; };
  const disc3 = [["RAIZ","Estaca raiz Ø410","#3b7dd8"],["1016","Metálica Ø1016","#e08a3c"],["1219","Metálica Ø1219","#6b4fbb"]]
    .map(([k, n, c])=>{ const es = lista.filter(e=>tipoChave(e)===k); return es.length ? linha(`<i class="rf-dot" style="background:${c}"></i>${n}`, es) : ""; }).join("");
  const segs = [...new Set(lista.map(e=>e.segmento))].sort(ordSeg).map(sg=>{ const es = lista.filter(e=>e.segmento===sg), r = avancoPond(es), t = comCron ? previstoPond(es, hj, "td") : null;
    return `<div class="rf-seg"><div class="rf-seg-n">${esc(nomeSegmento(sg))}</div><div class="rf-seg-v">${pc(r)}</div>${barra(r, previstoPond(es, hj, "bl"), t)}<div class="rf-seg-q">${es.filter(e=>C.statusEst[e.id].status==="Concretada").length}/${es.length} estacas${t == null ? "" : ` · tend. ${pc(t)}`}</div></div>`; }).join("");
  // blocos das estacas raiz do recorte
  const blocos = [...new Set(lista.map(e=>C.statusEst[e.id].bloco).filter(Boolean))].map(k=>C.blocos[k]).sort((a, b)=>ordSeg(a.segmento, b.segmento) || ordSeg(a.nome, b.nome));
  const corBloco = b => b.status==="Concluído" ? "ok" : ["Bloco em cura","Forma aplicada","Arrasado"].includes(b.status) ? "blk" : b.status==="Não iniciado" ? "" : "run";
  const curto = {"Não iniciado":"Não iniciado", "Estacas em execução":"Em execução", "Estacas em cura":"Estacas em cura", "Liberado para arrasamento":"Liberado", "Arrasado":"Arrasado", "Forma aplicada":"Forma", "Bloco em cura":"Bloco em cura", "Concluído":"Concluído"};
  const blocosHtml = blocos.length ? `<div class="rf-card"><h3>Blocos das estacas raiz</h3><div class="rf-blocos" style="--cols:${Math.ceil(blocos.length / Math.ceil(blocos.length / 5))}">${blocos.map(b=>`<div class="rf-bl ${corBloco(b)}"><b>${esc(b.nome)} <small>${b.nExec}/${b.n}</small></b><span>${esc(curto[b.status] || b.status)}</span></div>`).join("")}</div></div>` : "";
  // produção no período escolhido (quantidades sem medição contam como as de projeto)
  const [pIni, pFim] = periodoRelatorio(), ids = new Set(lista.map(e=>e.id));
  const prod = producaoPeriodo(ids, pIni, pFim);
  const cPer = st.filter(s=>s.dataExec && s.dataExec >= pIni && s.dataExec <= pFim).length;
  const nomePer = {"7":"Últimos 7 dias", sem:"Semana atual", semAnt:"Semana anterior", mes:"Mês atual", mesAnt:"Mês anterior", tudo:"Desde o início", pers:"Produção no período"}[REL.per] || "Produção no período";
  const planta = svgPlanta(lista, 980, 500);
  $("#rel-folha").innerHTML = `
    <div class="rf-cab">
      <div><h1>Avanço das estacas</h1><p>Laje estaqueada · Terminal de contêineres</p></div>
      <div class="rf-cab-d"><span>Posição em</span><b>${fmtData(hj)}</b></div>
    </div>
    <div class="rf-faixa"></div>
    <div class="rf-corpo">
      <div class="rf-esq">
        <div class="rf-card rf-planta"><div class="rf-card-t"><h3>Planta de estaqueamento</h3><span class="rf-chip">${esc(recorte)}</span></div>
          ${planta || '<div class="rf-vazio">Nenhuma estaca no recorte</div>'}
          <div class="rf-leg"><span><i style="background:#c5ccd6"></i>Não iniciada</span><span><i style="background:#f0b400"></i>Em execução</span><span><i style="background:#2e8b57"></i>Concretada</span>
            <span><i class="anel" style="border-color:#3b7dd8"></i>Raiz Ø410</span><span><i class="anel" style="border-color:#e08a3c"></i>Ø1016</span><span><i class="anel" style="border-color:#6b4fbb"></i>Ø1219</span>
            ${blocos.length ? '<span><i class="q" style="background:#fff0c2"></i>Bloco arrasado</span><span><i class="q" style="background:#bfe3cc"></i>Bloco concretado</span>' : ""}</div>
        </div>
        <div class="rf-segs">${segs}</div>
      </div>
      <div class="rf-dir">
        <div class="rf-card rf-hero">
          <h3>Avanço físico</h3>
          <div class="rf-hero-l"><div class="rf-big">${pc(av)}</div>
            <div class="rf-prev"><p class="rf-prev-t">Previsto em ${fmtData(hj).slice(0, 5)}</p>${td == null ? "" : `<div><span>Tendência (${esc(CRONO_REF)})</span><b>${pc(td)}</b>${desvio(av, td)}</div>`}<div><span>Baseline</span><b>${pc(bl)}</b>${desvio(av, bl)}</div></div></div>
          ${barra(av, bl, td, true)}
          <div class="rf-hero-r"><div class="rf-cont"><b>${ok}</b>/${tot} estacas concretadas · <b>${run}</b> em execução${intf ? ` · <b style="color:#d93025">${intf}</b> com interferência` : ""} · <b>${tot - ok - run - intf}</b> não iniciadas</div></div>
        </div>
        <div class="rf-card"><div class="rf-card-t"><h3>Avanço por disciplina</h3><div class="rf-mk"><span><i class="g"></i>Realizado</span>${comCron ? '<span><i class="t"></i>Tendência</span>' : ""}<span><i class="b"></i>Baseline</span></div></div>${disc3 || '<p class="rf-vazio">—</p>'}</div>
        ${blocosHtml}
        <div class="rf-card rf-sem"><h3>${esc(nomePer)} <small>${fmtData(pIni)} a ${fmtData(pFim)}</small></h3>
          <div class="rf-kpis mini q4 prod"><div><b>${cPer}</b><span>concretadas</span></div>
            <div><b>${fmt(prod.metros, 1)} m</b><span>executados</span></div>
            <div><b>${fmt(prod.volume, 1)} m³</b><span>concretados</span></div>
            <div><b>${prod.dias}</b><span>dias c/ produção</span></div></div>
          <div class="rf-kpis mini prod q3"><div class="pt"><b>${prod.dias ? fmt(cPer/prod.dias, 1) : "–"}</b><span>estacas por dia</span></div>
            <div class="pt"><b>${prod.dias ? fmt(prod.metros/prod.dias, 1) + " m" : "–"}</b><span>executados por dia</span></div>
            <div class="pt"><b>${prod.dias ? fmt(prod.volume/prod.dias, 1) + " m³" : "–"}</b><span>concretados por dia</span></div></div>
          ${prod.metrosProj || prod.volumeProj ? `<p class="rf-nota">* Inclui quantidades de projeto em etapas concluídas sem medição: ${[prod.metrosProj ? fmt(prod.metrosProj, 1) + " m" : "", prod.volumeProj ? fmt(prod.volumeProj, 1) + " m³" : ""].filter(Boolean).join(" e ")}.</p>` : ""}
        </div>
      </div>
    </div>
    <div class="rf-rod">Avanço físico ponderado pelos pesos do cronograma (extrato ${esc(CRONO_REF)}). Estacas raiz: o peso está no arrasamento e na cura do bloco. Realizado, baseline${comCron ? " e tendência" : ""} na data da posição. Gerado em ${fmtData(hoje())} às ${new Date().toTimeString().slice(0,5)}.</div>`;
  const D = $("#rel-folha .rf-dir"); if (D && D.scrollHeight > D.clientHeight + 1) D.classList.add("aperta");
  escalarRelatorio();
}
// ---- período de produção do relatório ----
const REL = {per: "7", de: null, ate: null, ver: "cron"};
function periodoRelatorio(){
  const hj = hoje(), seg = segundaDe(hj), mes = hj.slice(0, 8) + "01";
  const mesAnt = (()=>{ const d = new Date(mes + "T12:00"); d.setMonth(d.getMonth() - 1); return isoDe(d); })();
  const pre = {"7": [somaDias(hj, -6), hj], sem: [seg, hj], semAnt: [somaDias(seg, -7), somaDias(seg, -1)],
    mes: [mes, hj], mesAnt: [mesAnt, somaDias(mes, -1)],
    tudo: [S.apontamentos.map(a=>a.data).filter(Boolean).sort()[0] || hj, hj]};
  let [a, b] = REL.per==="pers" ? [REL.de || somaDias(hj, -6), REL.ate || hj] : pre[REL.per] || pre["7"];
  if (a > b) [a, b] = [b, a];
  $("#rel-de").value = a; $("#rel-ate").value = b; $("#rel-per").value = REL.per;
  return [a, b];
}
$("#rel-fundo").onchange = () => renderRelatorio();
$("#rel-ver").onchange = ev => { REL.ver = ev.target.value; renderRelatorio(); };
$("#rel-per").onchange = ev => { REL.per = ev.target.value; renderRelatorio(); };
["#rel-de", "#rel-ate"].forEach(s=>$(s).addEventListener("change", ()=>{ REL.per = "pers"; REL.de = $("#rel-de").value; REL.ate = $("#rel-ate").value; renderRelatorio(); }));
// Produção de um conjunto de estacas num período. Etapa concluída sem nenhuma medição (cota ou volume) conta
// a quantidade de projeto da etapa, na data da conclusão.
function producaoPeriodo(ids, ini, fim){
  let metros = 0, metrosProj = 0, volume = 0, volumeProj = 0; const dias = new Set();
  const porEst = new Map();
  for (const a of S.apontamentos){ if (!ids.has(a.estacaId) || C.res[a.id]?.invalido || C.statusEst[a.estacaId]?.intAtiva) continue; (porEst.get(a.estacaId) || porEst.set(a.estacaId, []).get(a.estacaId)).push(a); }
  for (const [id, aps] of porEst){
    const e = estacaPorId(id); if (!e) continue;
    const s = C.statusEst[id];
    for (const et of etapasDe(e)){
      const l = aps.filter(a=>a.etapa===et.id); if (!l.length) continue;
      const conc = l.filter(a=>a.concluida).map(a=>a.data).sort().pop();
      if (et.medida==="cota"){
        const medidos = l.filter(a=>C.res[a.id]?.metros > 0);
        for (const a of medidos) if (a.data >= ini && a.data <= fim) metros += C.res[a.id].metros;
        if (!medidos.length && conc && conc >= ini && conc <= fim){
          const topo = et.ref==="arrasamento" ? e.cota_arrasamento_m : (s.cotaCamisa ?? e.cota_pe_camisa_m);
          const m = topo!=null && e[et.alvo]!=null ? Math.max(0, topo - e[et.alvo]) : 0;
          metros += m; metrosProj += m;
        }
      } else if (et.medida==="volume"){
        const medidos = l.filter(a=>a.volume > 0);
        for (const a of medidos) if (a.data >= ini && a.data <= fim) volume += a.volume;
        if (!medidos.length && conc && conc >= ini && conc <= fim){ const v = e.vol_total || 0; volume += v; volumeProj += v; }
      }
    }
    for (const a of aps) if (a.data >= ini && a.data <= fim) dias.add(a.data);
  }
  return {metros, metrosProj, volume, volumeProj, dias: dias.size};
}
function escalarRelatorio(){
  const palco = $("#rel-palco"), f = $("#rel-folha"); if (!palco || $("#rel").hidden) return;
  const s = Math.min((palco.clientWidth - 24)/1600, (palco.clientHeight - 24)/900);
  f.style.transform = `translate(-50%, -50%) scale(${Math.max(0.2, s)})`;
}
function abrirRelatorio(){ $("#rel").hidden = false; document.body.style.overflow = "hidden"; C = calcular(); renderRelatorio(); }
function fecharRelatorio(){ $("#rel").hidden = true; document.body.style.overflow = ""; }
$("#b-relatorio").onclick = abrirRelatorio;
// abrir direto no modo relatório: avanco_estacas.html#relatorio
setTimeout(()=>{ if (location.hash==="#relatorio") abrirRelatorio(); }, 0);
$("#rel-fechar").onclick = fecharRelatorio;
$("#rel-imprimir").onclick = () => window.print();
window.addEventListener("resize", escalarRelatorio);
document.addEventListener("keydown", ev=>{ if (ev.key==="Escape" && !$("#rel").hidden && !$("#dlg").open) fecharRelatorio(); });
// filtros do relatório = filtros do painel (mudar um muda o outro)
const relSeg = (grupo, v) => document.querySelectorAll(`#${grupo} button`).forEach(b=>b.classList.toggle("on", (b.dataset.v||"")===v));
$("#rel-area").onchange = ev => { relSeg("p-area", ev.target.value); renderPainel(); renderRelatorio(); };
$("#rel-disc").onchange = ev => { relSeg("p-disc", ev.target.value); renderPainel(); renderRelatorio(); };
$("#rel-seg").onchange = ev => { const v = ev.target.value.split(",");
  document.querySelectorAll("#p-seg button").forEach(b=>b.classList.toggle("on", v.includes(b.dataset.v))); renderPainel(); renderRelatorio(); };
// imagem PNG da folha (html2canvas, baixado na primeira vez)
function carregarScript(src){ return new Promise((ok, erro)=>{
  const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = erro; document.head.appendChild(s); }); }
$("#rel-png").onclick = async () => {
  const b = $("#rel-png"); b.disabled = true; b.textContent = "Gerando…";
  try {
    if (typeof html2canvas==="undefined") await carregarScript("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js");
    const c = $("#rel-folha").cloneNode(true); c.removeAttribute("id");
    c.style.cssText = "position:fixed;left:0;top:0;transform:none;z-index:-1;box-shadow:none";
    document.body.appendChild(c);
    const canvas = await html2canvas(c, {scale: 2, backgroundColor: "#f5f7fa", logging: false});
    c.remove();
    canvas.toBlob(bl=>download(`relatorio_estacas_${hoje()}.png`, bl), "image/png");
  } catch(err){ alert("Não foi possível gerar a imagem (é preciso internet na primeira vez). Use Imprimir / PDF ou uma captura de tela."); }
  b.disabled = false; b.textContent = "Baixar imagem (PNG)";
};

render();
if (!PLANO_ATAQUE_SEED) $("#sim-restaurar").style.display = "none";
