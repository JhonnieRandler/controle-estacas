"use strict";
/* Apontamentos das estacas: aba (por estaca, por dia, produtividade), formulário de lançamento e bloco da ficha.
   Carregado depois de js/app.js, de quem usa os dados (S, C), as contas, as permissões e a gravação. */
const AP = (() => {
// nome curto da etapa e verbo dos metros
const NOMES = {R1:["Perfuração com camisa", "perfurados"], R2:["Perfuração no folhelho", "perfurados"], R3:["Armação"], R4:["Injeção"],
  M1:["Cravação da camisa", "cravados"], MC:["Contraventamento"], M2:["Escavação interna", "escavados"], M3:["Pino em rocha", "perfurados"], M4:["Armação"], M5:["Concretagem"], MA:["Arrasamento"]};
const TODAS_ET = [...ETAPAS.RAIZ, ...ETAPAS.METALICA], etk = k => TODAS_ET.find(t => t.id === k), nomeEt = k => NOMES[k][0];
const medida = k => { const m = etk(k).medida; return m === "nenhuma" ? "" : m; }, un = k => medida(k) === "cota" ? "m" : "m³";
const E = id => estacaPorId(id), raiz = id => E(id).tipo === "RAIZ", etsDe = id => etapasDe(E(id));
const dia = n => somaDias(hoje(), n), br = s => s ? s.slice(8) + "/" + s.slice(5, 7) : "sem data";
const nf = (v, c = 2) => v.toLocaleString("pt-BR", {minimumFractionDigits:c, maximumFractionDigits:c}).replace("-", "−");
const norm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""), curto = s => norm(s).replace(/[^a-z0-9]/g, "");
const s1 = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/* ---------- números: na cota, "1418" vira −14,18 e o sinal de menos é automático ---------- */
function ler(m, t){
  t = String(t ?? "").trim().replace(/[−–]/g, "-"); if (!t) return null;
  const mais = t[0] === "+", n = t.replace(/^[+-]/, "").replace(",", ".");
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(n)) return NaN;
  if (m !== "cota") return t[0] === "-" ? NaN : +n;
  const v = /\./.test(n) || n.length < 3 ? +n : +n / 100;
  return mais || !v ? v : -v;
}
const txt = (m, v) => v == null || Number.isNaN(v) ? "" : (m === "cota" && v > 0 ? "+" : "") + nf(v, m === "cota" ? 2 : 1 + (Math.round(v*100) % 10 !== 0));
const valorDe = a => medida(a.etapa) === "cota" ? a.cota : medida(a.etapa) ? a.volume : null;

/* ---------- apontamentos por estaca (refeito quando as contas mudam) ---------- */
let ix, ixC;
function aps(id, k){
  if (ixC !== C) { ixC = C; ix = new Map(); for (const a of S.apontamentos) (ix.get(a.estacaId) || ix.set(a.estacaId, []).get(a.estacaId)).push(a); ix.forEach((l, i) => ix.set(i, emOrdem(l))); }
  const l = ix.get(id) || []; return k ? l.filter(a => a.etapa === k) : l;
}
const est = (id, k) => { const s = C.statusEst[id]; return s.concl.has(k) ? "c" : s.iniciadas.has(k) ? "p" : ""; };

/* ---------- rascunhos e últimas escolhas: ficam só neste aparelho ---------- */
const CH = "estacas.lancar";
let D; try { D = JSON.parse(localStorage[CH]); } catch (e) {}
D = {ras:{}, ...D};
const guarda = () => { try { localStorage[CH] = JSON.stringify(D); } catch (e) {} };
const copia = x => JSON.parse(JSON.stringify(x));

/* ===================== ABA ===================== */
let filtro = "abertas", tipo = "RAIZ", vista = "est", limite = 40;
const ordem = new Intl.Collator("pt-BR", {numeric:true});
const recorte = () => { const sg = $("#ap-seg").value; return S.estacas.filter(e => (!sg || e.segmento === sg) && (!tipo || e.tipo === tipo)); };
function lista(){
  const marca = (s, k, v) => document.querySelectorAll(s + " button").forEach(b => b.setAttribute("aria-pressed", b.dataset[k] === v));
  marca("#ap-vista", "vi", vista); marca("#ap-tipo", "tp", tipo);
  $("#ap-colar").hidden = !CONCRETA; $("#ap-fil").hidden = vista !== "est"; $("#ap-per").hidden = vista === "est"; $("#ap-busca").parentElement.hidden = vista === "prod";
  $("#ap-datas").hidden = vista === "est" || $("#ap-per").value !== "x";
  ({est:porEstaca, dia:porDia, prod:porEtapa})[vista]();
}
const maisLinhas = n => n > limite ? `<li><button class="a-ms" data-mais="1">Mostrar mais ${Math.min(40, n - limite)} de ${n - limite}</button></li>` : "";
const nada = t => `<li><p>${t}</p></li>`;
function porEstaca(){
  const R = recorte(), q = curto($("#ap-busca").value), st = e => C.statusEst[e.id], g = {abertas:"Abertas", and:"Em andamento", conc:"Concretadas", todas:"Todas"};
  const cabe = (e, f) => f === "todas" || (f === "conc") === !!st(e).dataExec && (f !== "and" || aps(e.id).length > 0);
  $("#ap-fil").innerHTML = Object.entries(g).map(([k, n]) => `<button data-f="${k}" aria-pressed="${k === filtro}">${n} ${R.filter(e => cabe(e, k)).length}</button>`).join("");
  const ras = e => CONCRETA && D.ras[e.id], peso = e => ras(e) ? 0 : aps(e.id).length && !st(e).dataExec ? 1 : 2;
  const l = R.filter(e => q ? curto(e.estaca).includes(q) : cabe(e, filtro)).sort((a, b) => peso(a) - peso(b) || ordem.compare(a.segmento, b.segmento) || ordem.compare(a.estaca, b.estaca));
  $("#ap-lista").innerHTML = l.slice(0, limite).map(e => {
    const s = st(e), t = [...etapasDe(e)].reverse().find(t => est(e.id, t.id));
    const x = ras(e) ? "Rascunho não salvo" : s.intAtiva ? `Interferência desde ${br(s.intAtiva.data)}` : !t ? "Não iniciada" : s.dataExec ? `Concretada em ${br(s.dataExec)}` : `${nomeEt(t.id)}${est(e.id, t.id) === "p" ? ", não terminou" : ""}, ${br(s.ultima)}`;
    return `<li><button data-e="${esc(e.id)}"><b>${esc(e.estaca)}</b><span><span class="a-pg">${etapasDe(e).map(t => `<i class="${est(e.id, t.id)}"></i>`).join("")}</span><small class="${ras(e) ? "ras" : s.intAtiva ? "int" : ""}">${x}</small></span><span aria-hidden="true">›</span></button></li>`;
  }).join("") + maisLinhas(l.length) || nada("Nenhuma estaca encontrada.");
}
function noPeriodo(){
  const p = $("#ap-per").value, de = p === "x" ? $("#ap-de").value : +p ? dia(1 - p) : "", ate = p === "x" ? $("#ap-ate").value : "", R = new Set(recorte().map(e => e.id));
  return S.apontamentos.filter(a => R.has(a.estacaId) && (!de || a.data >= de) && (!ate || a.data <= ate));
}
function porDia(){
  const q = norm($("#ap-busca").value).trim(), dias = new Map();
  const l = noPeriodo().filter(a => !q || norm([E(a.estacaId).estaca, nomeEquip(a), a.equipe, a.obs, nomeEt(a.etapa)].join(" ")).includes(q));
  for (const a of l) { const d = dias.get(a.data) || dias.set(a.data, new Map()).get(a.data); (d.get(a.estacaId) || d.set(a.estacaId, []).get(a.estacaId)).push(a); }
  $("#ap-lista").innerHTML = [...dias].sort((a, b) => a[0] < b[0] ? 1 : -1).slice(0, limite).map(([d, es]) => {
    const t = [...es.values()].flat().filter(a => !C.res[a.id].invalido), m = t.reduce((s, a) => s + Math.max(0, C.res[a.id].metros || 0), 0), c = t.filter(a => a.concluida && ET_CONC.has(a.etapa)).length;
    const res = [c && s1(c, "concretada", "concretadas"), m && `${nf(m, 1)} m executados`].filter(Boolean).join(", ");
    return `<li class="a-dia"><h3>${new Date(d + "T12:00").toLocaleDateString("pt-BR", {weekday:"long", day:"2-digit", month:"2-digit"})}<small>${res}</small></h3>` + [...es].map(([id, l]) => `<button data-e="${esc(id)}"><b>${esc(E(id).estaca)}</b><span>${emOrdem(l).map(a => { const v = valorDe(a);
      return `<span class="a-ln">${nomeEt(a.etapa)}${C.res[a.id].invalido ? " (depois da conclusão, não conta)" : a.concluida ? "" : " (não terminou)"}${v != null ? ` <b>${txt(medida(a.etapa), v)} ${un(a.etapa)}</b>` : ""}</span>`; }).join("")}</span><span aria-hidden="true">›</span></button>`).join("") + `</li>`;
  }).join("") + maisLinhas(dias.size) || nada("Nenhum apontamento neste período.");
}
function porEtapa(){
  // estaca parada por interferência: o que foi feito nela fica fora da produção até ser retomada
  const l0 = noPeriodo(), l = l0.filter(a => !C.statusEst[a.estacaId].intAtiva && !C.res[a.id].invalido), paradas = new Set(l0.filter(a => C.statusEst[a.estacaId].intAtiva).map(a => a.estacaId)).size, sem = new Set();
  const h = (tipo ? [tipo] : ["RAIZ", "METALICA"]).map(T => {
    const c = ETAPAS[T].map(t => {
      const a = l.filter(a => a.etapa === t.id), m = medida(t.id); if (!a.length) { sem.add(nomeEt(t.id).toLowerCase()); return ""; }
      const p = produtividade(a, C.res), q = m === "cota" ? p.metros : p.vol, hora = m === "cota" ? p.mh : p.m3h, dd = new Set(a.filter(x => valorDe(x) != null).map(x => x.data)).size;
      const n = new Set(a.filter(x => x.concluida).map(x => x.estacaId)).size, dias = new Set(a.map(x => x.data)).size;
      const pe = [m && q > 0 && `${nf(q, 1)} ${un(t.id)} no total`, m && `${nf(n / dias, 2)} estaca por dia`, p.nHora ? `${nf(p.horas, 1)} h apontadas em ${p.nHora} de ${a.length} apontamentos` : m && "sem horário para calcular por hora", p.hEstaca != null && `${nf(p.hEstaca, 1)} h por estaca`];
      return `<li class="a-pr"><h3>${nomeEt(t.id)}<small>${s1(n, "estaca concluída", "estacas concluídas")} em ${s1(dias, "dia", "dias")}</small></h3><p>${dd ? `<b>${nf(q / dd, 1)}</b> ${un(t.id)} por dia` : m ? "Sem medida lançada" : `<b>${nf(n / dias, 1)}</b> por dia`}</p><p>${m && hora != null ? `<b>${nf(hora, 1)}</b> ${un(t.id)} por hora` : ""}</p>
        <small>${pe.filter(Boolean).join("; ")}</small></li>`;
    }).join("");
    return c && !tipo ? `<li><h2>${T === "RAIZ" ? "Estacas raiz" : "Estacas metálicas"}</h2></li>${c}` : c;
  }).join("");
  const nota = [sem.size && `Sem apontamento no período: ${[...sem].join(", ")}.`, paradas && `Fora da conta: ${s1(paradas, "estaca parada", "estacas paradas")} por interferência.`].filter(Boolean).join(" ");
  $("#ap-lista").innerHTML = (h || nada("Nenhum apontamento neste período.")) + (nota ? `<li><p class="a-dica">${nota}</p></li>` : "");
}

/* ===================== DESENHO E ETAPAS LANÇADAS (formulário e ficha) ===================== */
function desenho(id, ln = []){
  const no = "var(--card)", c = (...k) => k.some(k => ln.some(l => l.k === k && usada(l))) ? "var(--brand)" : k.every(k => est(id, k) === "c") ? "var(--ok)" : no, R = raiz(id);
  const [x, w, x2, w2] = R ? [14, 24, 18, 16] : [9, 34, 16, 20], arm = c(R ? "R3" : "M4"), con = c(R ? "R4" : "M5");
  return `<svg viewBox="0 0 52 300" preserveAspectRatio="none" aria-hidden="true"><path fill="${R ? "var(--solo)" : "var(--agua)"}" d="M0 14h52v${R ? 151 : 70}H0z"/>${R ? "" : `<path fill="var(--solo)" d="M0 84h52v81H0z"/>`}<path fill="var(--rocha)" d="M0 165h52v135H0z"/>
    ${R ? "" : `<path d="M0 30h52" stroke="${c("MC") === no ? "none" : c("MC")}" stroke-width="7"/>`}<path d="M${x} 6h${w}v159h-${w}z" fill="${c(R ? "R1" : "M1")}" stroke="var(--ink)"/>${R || c("M2") === no ? "" : `<path d="M${x+5} 8h${w-10}v157h-${w-10}z" fill="var(--rocha)"/>`}<path d="M${x2} 165h${w2}v122h-${w2}z" fill="${c(R ? "R2" : "M3")}" stroke="var(--ink)"/>
    <path d="M22 6v276M30 6v276" stroke="${arm === no ? "none" : "var(--brand-ink)"}" stroke-width="2"/><path d="M26 ${con === no ? 282 : 10}V282" stroke="var(--brand-ink)" stroke-width="5" stroke-dasharray="3 3"/></svg>`;
}
// etapa já lançada: uma linha; o resto só aparece ao tocar, e só o que existe
function salva(a){
  const k = a.etapa, m = medida(k), v = valorDe(a), c = C.res[a.id] || {}, verbo = NOMES[k][1];
  const d = [[verbo && verbo[0].toUpperCase() + verbo.slice(1), c.metros != null && `${nf(c.metros)} m, de ${nf(c.cotaIni)} a ${nf(a.cota)}`],
    ["Horário", a.hi || a.hf ? `${a.hi || "sem início"} a ${a.hf || "sem hora final"}${c.horas ? ` (${nf(c.horas, 1)} h)` : ""}` : ""],
    ["Ritmo", c.prod != null ? `${nf(c.prod, 1)} m por hora` : c.prodVol != null && `${nf(c.prodVol, 1)} m³ por hora`],
    ["Equipamento", nomeEquip(a)], ["Equipe", a.equipe], ["Observações", a.obs]].filter(x => x[1]);
  const cab = `<span><b>${nomeEt(k)}</b><span class="${a.concluida ? "a-ok" : ""}">${a.concluida ? "Concluída" : "Não terminou"}</span> em ${br(a.data)}${v != null ? `, ${txt(m, v)} ${un(k)}` : m && a.concluida ? `, sem ${m}` : ""}${c.invalido ? `<span class="ap-inv">Depois da conclusão da etapa, não conta</span>` : ""}</span>`;
  return `<div class="a-et a-ja">${d.length ? `<details><summary>${cab}</summary><dl>${d.map(([t, v]) => `<dt>${t}</dt><dd>${esc(v)}</dd>`).join("")}</dl></details>` : cab}${podeEt(k) ? `<button type="button" data-ed="${esc(a.id)}" aria-label="Editar ${nomeEt(k)} de ${br(a.data)}">Editar</button>` : ""}</div>`;
}
const aFazer = k => `<div class="a-et a-ja"><span><b>${nomeEt(k)}</b>A fazer</span></div>`;
// bloco da ficha da estaca
function bloco(id){
  const s = C.statusEst[id], falta = etsDe(id).some(t => podeEt(t.id) && est(id, t.id) !== "c");
  return `<div class="apo" id="ap-bloco" data-e="${esc(id)}"><div class="a-es">${desenho(id)}<div>${etsDe(id).map(t => aps(id, t.id).map(salva).join("") || aFazer(t.id)).join("")}${
    raiz(id) ? `<div class="a-et a-ja"><span><b>Cura da argamassa</b>${!s.curaFim ? `Automática: ${CURA_DIAS} dias depois da injeção` : s.curado ? `<span class="a-ok">Concluída</span> em ${br(s.curaFim)}` : `Até ${br(s.curaFim)}`}</span></div>` : ""}</div></div>
    ${falta ? `<button type="button" class="a-b a-p" data-lanca="1">${CONCRETA && D.ras[id] ? "Continuar o rascunho" : "Lançar apontamento"}</button>` : ""}</div>`;
}

/* ===================== FORMULÁRIO ===================== */
// F é o rascunho aberto; uma linha por etapa que falta, mais as que estão em edição (u = id do apontamento)
let F = null, foco = null, limpo = true /* o primeiro dígito num campo já preenchido troca o valor */, insiste = false;
const usada = l => l.u || l.s;
// a mesma etapa pode ter uma linha por dia: só a última pode concluir
const irma = (ln, l, n) => l.u ? undefined : (n < 0 ? ln.slice(0, ln.indexOf(l)).reverse() : ln.slice(ln.indexOf(l) + 1)).find(x => !x.u && x.k === l.k && x.s);
const linhaNova = (k, dt) => ({k, s:"", dt, v:"", hi:"", hf:"", ci:""});
const linhaDe = a => ({u:a.id, k:a.etapa, s:a.concluida ? "c" : "p", dt:a.data, v:txt(medida(a.etapa), valorDe(a)), hi:a.hi || "", hf:a.hf || "", ci:txt("cota", a.cotaIni)});
const ultData = () => D.dq === hoje() && D.dt || hoje();   // repete a última data só no mesmo dia
const eqDe = a => a.equipamentoId || (a.equipamento ? "txt:" + a.equipamento : "");   // nome antigo, sem cadastro
const eqAtivos = T => Object.entries(S.equipamentos).filter(([, q]) => q.ativo !== false && (!q.tipo || q.tipo === T)).map(([id, q]) => [id, q.nome]).sort((a, b) => ordem.compare(a[1], b[1]));
function ultimo(T){   // último apontamento do mesmo tipo de estaca com equipamento ativo: sugere equipamento e equipe
  const at = new Set(eqAtivos(T).map(x => x[0]));
  return S.apontamentos.reduce((m, a) => at.has(a.equipamentoId) && E(a.estacaId)?.tipo === T && (!m || a.data + (a.criadoEm || "") > m.data + (m.criadoEm || "")) ? a : m, null);
}
const faltam = id => etsDe(id).filter(t => podeEt(t.id) && est(id, t.id) !== "c");
function vazio(id, dt){ const u = ultimo(E(id).tipo); return {e:id, dt, eq:u?.equipamentoId || "", equipe:u?.equipe || "", obs:"", tc:{}, ln:faltam(id).map(t => linhaNova(t.id, dt))}; }
// alguém pode ter lançado, concluído ou excluído enquanto o rascunho esperava
function confere(f){
  const n = f.ln.filter(usada).length;
  f.ln = f.ln.filter(l => podeEt(l.k) && (l.u ? S.apontamentos.some(a => a.id === l.u) : est(f.e, l.k) !== "c"));
  for (const t of faltam(f.e)) if (!f.ln.some(l => !l.u && l.k === t.id)) f.ln.push(linhaNova(t.id, f.dt));
  return f.ln.filter(usada).length === n;
}
function abrir(id, editar){
  if (!E(id)) return;
  F = CONCRETA && D.ras[id] || vazio(id, ultData()); confere(F);
  foco = null; insiste = false;
  if (!$("#ap-f").open) $("#ap-f").showModal();
  desenha(); $("#ap-fc").scrollTop = 0;
  if (editar) edita(editar);
}
function rascunho(){
  if (F.ln.some(usada) || F.tc.obs && F.obs) D.ras[F.e] = F; else delete D.ras[F.e];
  insiste = false; guarda();
}
const comoAp = (f, l, i) => { const m = medida(l.k), v = m ? ler(m, l.v) : null, ok = Number.isNaN(v) ? null : v, ci = ler("cota", l.ci);
  return {id:l.u || "L" + i, estacaId:f.e, etapa:l.k, data:l.dt, hi:l.hi || "", hf:l.hf || "", cotaIni:m === "cota" && !Number.isNaN(ci) ? ci : null, cota:m === "cota" ? ok : null, volume:m === "volume" ? ok : null, concluida:l.s === "c", criadoEm:"9" + String(i).padStart(3, "0")}; };
function contasF(){ const ed = new Set(F.ln.map(l => l.u)); return contasEstaca(E(F.e), emOrdem([...aps(F.e).filter(a => !ed.has(a.id)), ...F.ln.map((l, i) => comoAp(F, l, i)).filter((_, i) => usada(F.ln[i]))])); }
function avisos(l){
  const k = l.k, m = medida(k), e = E(F.e), ets = etsDe(F.e), v = m ? ler(m, l.v) : null, r = [], a = x => r.push(["a", x]), er = x => r.push(["e", x]);
  if (!l.dt) er("Informe a data."); else if (l.dt > hoje()) er("Esta data ainda não chegou."); else if (irma(F.ln, l, -1)?.dt > l.dt) er("Este dia precisa ser depois do anterior.");
  if (Number.isNaN(ler("cota", l.ci))) er("Cota inicial inválida.");
  if (Number.isNaN(v) || m === "volume" && v === 0) er(m === "cota" ? "Número inválido. Exemplo: 1418 ou −14,18." : "Número inválido. Exemplo: 5,5.");
  else if (v == null) { if (m) r.push(["", `Sem ${m}, dá para completar depois.`]); }
  else if (m === "cota"){
    const pj = e[etk(k).alvo], d = pj == null ? null : v - pj;
    if (e.cota_arrasamento_m != null && v > e.cota_arrasamento_m) a("A cota está acima do arrasamento."); else if (d != null && d < -3) a(`${nf(-d)} m abaixo do projeto.`);
    else if (d > 3 && l.s === "c") a(`Concluída ${nf(d)} m antes da cota de projeto.`);
    else if (d != null) r.push(["", Math.abs(d) < .005 ? "Na cota de projeto." : `${nf(Math.abs(d))} m ${d > 0 ? "acima" : "abaixo"} do projeto.`]);
  } else if (e.vol_total && v > 2*e.vol_total) a(`${nf(v/e.vol_total, 1)} vezes o volume de projeto.`);
  const i = ets.findIndex(t => t.id === k), linha = k => F.ln.findLast(x => x.k === k && usada(x)), dado = k => { const x = linha(k), y = aps(F.e, k).at(-1); return x ? {dt:x.dt, v:ler("cota", x.v)} : y && {dt:y.data, v:y.cota}; };
  const ant = ets.slice(0, i).reverse().map(t => dado(t.id)).find(Boolean), camisa = dado(ets[0].id);
  if (ant && l.dt && ant.dt > l.dt) a(`Data anterior à da etapa de cima (${br(ant.dt)}).`);
  if (etk(k).ref === "pe_camisa" && v != null && camisa?.v != null && v >= camisa.v) a("Terminou acima do pé da camisa.");
  if (l.s === "c" && (k === ETAPA_PLANO[e.tipo] || etk(k).cronograma)) { const f = ets.slice(0, i).filter(t => est(F.e, t.id) !== "c" && linha(t.id)?.s !== "c"); if (f.length) a(`Ainda sem conclusão: ${f.map(t => nomeEt(t.id).toLowerCase()).join(", ")}.`); }
  const c = contasF()[l.u || "L" + F.ln.indexOf(l)] || {}, orig = l.u && S.apontamentos.find(x => x.id === l.u);
  if (orig?.concluida && l.s === "p" && aps(F.e, k).some(x => x.id !== l.u && C.res[x.id].invalido)) a("Sem esta conclusão, os lançamentos posteriores da etapa voltam a contar.");
  if (c.horas > 14) a(`O horário dá ${nf(c.horas, 1)} horas de trabalho.`);
  const rs = c.metros != null ? `${nf(c.metros)} m ${NOMES[k][1]}${c.prod != null ? ` em ${nf(c.horas, 1)} h, ${nf(c.prod, 1)} m por hora` : ""}` : c.prodVol != null ? `${nf(c.horas, 1)} h, ${nf(c.prodVol, 1)} m³ por hora` : c.horas ? `${nf(c.horas, 1)} h` : "";
  if (rs) r.push(["", rs + "."]);
  return r;
}
const notas = l => avisos(l).map(([c, x]) => `<p class="a-nt ${c}">${x}</p>`).join("");
const OK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
// o contraventamento é feito por conjunto de camisas: o mesmo lançamento vale para as vizinhas marcadas
const vizinhas = id => { const p = E(id); return p.coord_E == null ? [] : S.estacas.filter(x => x.id !== id && x.tipo === "METALICA" && x.segmento === p.segmento && x.coord_E != null && est(x.id, "MC") !== "c")
  .map(x => [x, Math.hypot(x.coord_E - p.coord_E, x.coord_S - p.coord_S)]).filter(x => x[1] < 13).sort((a, b) => a[1] - b[1]).slice(0, 8).map(x => x[0]); };
function nova(l, i){
  const k = l.k, m = medida(k), u = usada(l), mais = l.ab || l.hi || l.hf || l.ci, dias = m === "cota", ult = !irma(F.ln, l, 1);
  return `<div class="a-et ${u ? "on" : ""}"><div class="a-cab"><button type="button" class="a-mk" data-mk="${i}" aria-pressed="${!!u}"><span class="a-q">${u ? OK : ""}</span>${nomeEt(k)}${l.u ? " (editando)" : irma(F.ln, l, -1) ? " (outro dia)" : ""}</button>${u && (dias || l.u) && ult ? `<button type="button" class="a-pa" data-s="${i}" aria-pressed="${l.s === "p"}" aria-label="${nomeEt(k)}: não terminou neste dia">Não terminou</button>` : ""}</div>${!u ? "" : `<div class="a-cp">
    ${m ? `<label>${dias ? "Cota atingida (m)" : "Volume (m³)"}<input class="a-v" id="ap-v${i}" data-v="${i}" value="${esc(l.v)}" autocomplete="off" inputmode="${TOQUE() ? "none" : "text"}" placeholder="${dias ? "1234" : nf(E(F.e).vol_total || 5, 1)}"></label>` : ""}
    <label>Data<input type="date" data-ld="${i}" value="${esc(l.dt)}" max="${hoje()}"></label>
    ${mais ? `<label>Início<input type="time" data-h="hi" data-i="${i}" value="${esc(l.hi)}"></label><label>Fim<input type="time" data-h="hf" data-i="${i}" value="${esc(l.hf)}"></label>${dias ? `<label class="a-in">Cota inicial, se não for a última<input data-h="ci" data-i="${i}" value="${esc(l.ci)}" autocomplete="off" placeholder="automática"></label>` : ""}` : ""}
    ${k === "MC" && !l.u ? (v => v.length ? `<div class="a-vz"><span>Feito junto? Marque as vizinhas:</span><div class="a-seg">${v.map(x => `<button type="button" data-vz="${esc(x.id)}" data-i="${i}" aria-pressed="${!!l.viz?.includes(x.id)}">${esc(x.estaca)}</button>`).join("")}</div></div>` : "")(vizinhas(F.e)) : ""}
    <div class="a-nt" id="ap-n${i}" aria-live="polite">${notas(l)}</div>
    <div class="a-pt">${mais ? "" : `<button type="button" data-ab="${i}">+ Horário</button>`}${dias && !l.u && ult ? `<button type="button" data-od="${i}">+ Outro dia</button>` : ""}${l.u ? `<button type="button" data-des="${i}">Cancelar edição</button><button type="button" class="a-ex" data-ex="${i}">Excluir</button>` : ""}</div></div>`}</div>`;
}
function desenha(){
  const id = F.e, e = E(id), q = foco, ed = new Set(F.ln.map(l => l.u)), s = C.statusEst[id], falta = F.ln.some(l => !l.u), T = e.tipo;
  const eqs = eqAtivos(T); if (F.eq && !eqs.some(x => x[0] === F.eq)) eqs.push([F.eq, F.eq.startsWith("txt:") ? F.eq.slice(4) : S.equipamentos[F.eq]?.nome || "sem cadastro"]);
  const pj = [e.cota_pe_camisa_m, e.cota_pe_pino_m].filter(x => x != null).map(x => nf(x)).join(" e ");
  $("#ap-ft").innerHTML = `Estaca ${esc(e.estaca)}<small>${tipoNome(e)}, segmento ${esc(nomeSegmento(e.segmento))}. Projeto: ${pj} m, ${nf(e.vol_total || 0)} m³</small>`;
  $("#ap-fc").innerHTML = `${s.intAtiva ? `<p class="a-nt a a-int">Interferência desde ${br(s.intAtiva.data)}. O próximo lançamento encerra a pausa.</p>` : ""}${!CONCRETA ? "" : `
    ${!falta && !F.ln.length ? "" : `<div class="a-l a-seg" role="group" aria-label="Data"><button type="button" data-dt="${hoje()}" aria-pressed="${F.dt === hoje()}">Hoje</button><button type="button" data-dt="${dia(-1)}" aria-pressed="${F.dt === dia(-1)}">Ontem</button><input type="date" id="ap-dg" value="${esc(F.dt)}" max="${hoje()}" aria-label="Data do serviço"></div>
    ${eqs.length ? `<div class="a-l a-seg" role="group" aria-label="Equipamento">${eqs.map(([v, n]) => `<button type="button" data-eq="${esc(v)}" aria-pressed="${v === F.eq}">${esc(n)}</button>`).join("")}</div>` : ""}`}
    <p class="a-dica">${!falta ? "Nada a lançar aqui. Para corrigir, toque em Editar." : T === "RAIZ" && CAMPO ? "Toque na <b>última etapa feita</b>. As de cima entram junto." : "Toque na <b>etapa feita</b>."}</p>`}
    <div class="a-es">${desenho(id, F.ln)}<div>${etsDe(id).map(t => aps(id, t.id).filter(a => !ed.has(a.id)).map(salva).join("") + F.ln.map((l, i) => l.k === t.id ? nova(l, i) : "").join("") || aFazer(t.id)).join("")}</div></div>
    ${!CONCRETA || !F.ln.length ? "" : `<details class="a-dt" ${F.equipe || F.obs ? "open" : ""}><summary>Equipe e observações</summary><label>Equipe ou encarregado<input id="ap-equipe" list="ap-equipes" autocomplete="off" value="${esc(F.equipe)}"></label><label>Observações<textarea id="ap-obs" rows="2">${esc(F.obs)}</textarea></label></details>
    <datalist id="ap-equipes">${[...new Set(S.apontamentos.map(a => a.equipe).filter(Boolean))].map(v => `<option value="${esc(v)}">`).join("")}</datalist>`}
    <div class="a-l a-fim">${CONCRETA && D.ras[id] ? `<button type="button" class="a-b" id="ap-desc">Descartar rascunho</button>` : ""}<button type="button" class="a-b" id="ap-ficha">Ver ficha completa</button></div>`;
  if (q != null && $("#ap-v" + q)) foca(q); else teclado(null);
  rodape();
}
function proxima(){
  const p = E(F.e), l = S.estacas.filter(e => e.segmento === p.segmento && e.tipo === p.tipo).sort((a, b) => ordem.compare(a.estaca, b.estaca)), i = l.findIndex(e => e.id === F.e);
  return [...l.slice(i + 1), ...l.slice(0, i)].find(e => !C.statusEst[e.id].dataExec && faltam(e.id).length);
}
function rodape(){
  const l = F.ln.filter(usada), a = l.flatMap(avisos), n = l.length, erro = a.some(x => x[0] === "e"), av = a.some(x => x[0] === "a"), s = $("#ap-sv"), p = $("#ap-sp"), px = CONCRETA && proxima();
  $("#ap-rod").hidden = !CONCRETA || !F.ln.length || !$("#ap-kp").hidden; s.disabled = p.disabled = !n || erro;
  s.textContent = !n ? "Salvar" : insiste && av ? "Salvar assim mesmo" : n > 1 ? `Salvar os ${n}` : "Salvar";
  p.textContent = px ? `Salvar e abrir ${px.estaca}` : "Salvar e fechar"; s.classList.toggle("a-av", insiste && av);
}
const renota = () => { F.ln.forEach((l, j) => { const n = $("#ap-n" + j); if (n) n.innerHTML = notas(l); }); rodape(); };
const mexe = () => { rascunho(); desenha(); };
const pos = l => TODAS_ET.findIndex(t => t.id === l.k);
function marca(i){
  const l = F.ln[i]; if (l.u) return;
  if (l.s && (irma(F.ln, l, 1) || irma(F.ln, l, -1))) { if (!irma(F.ln, l, 1)) irma(F.ln, l, -1).s = l.s; F.ln.splice(i, 1); foco = null; return mexe(); }   // desmarcar um dos dias tira só aquele dia
  if (!raiz(F.e)) l.s = l.s ? "" : "c";
  else if (l.s) F.ln.forEach(x => { if (!x.u && pos(x) >= pos(l)) x.s = ""; });
  else F.ln.forEach(x => { if (!x.u && pos(x) <= pos(l)) x.s = irma(F.ln, x, 1) ? "p" : "c"; });
  const v = raiz(F.e) ? F.ln.findIndex(x => x.s && medida(x.k) && x.v === "") : medida(l.k) && l.v === "" ? i : -1;
  foco = !l.s || v < 0 ? null : v; mexe(); if (foco != null) mostra(foco);
}
// mais um dia na mesma etapa: as linhas de antes passam a "não terminou" e só a nova pode concluir
function maisUmDia(ln, i){
  const l = ln[i], nv = ln.filter(x => !x.u);
  if (!l.dt || l.dt >= hoje()) {   // o último dia já era hoje: o novo fica com hoje e os anteriores recuam
    let lim = dia(-1); for (let x = l; x; x = irma(ln, x, -1)) { if (!x.dt || x.dt > lim) x.dt = lim; lim = somaDias(x.dt, -1); }
    lim = somaDias(lim, 1); nv.forEach(x => { if (pos(x) < pos(l) && x.dt > lim) x.dt = lim; });
  }
  const n = {...linhaNova(l.k, somaDias(l.dt, 1)), s:l.s}; l.s = "p"; nv.forEach(x => { if (pos(x) > pos(l) && x.dt < n.dt) x.dt = n.dt; });
  ln.splice(i + 1, 0, n);
}
function edita(uid){
  const a = S.apontamentos.find(a => a.id === uid); if (!a || !podeEt(a.etapa) || F.ln.some(l => l.u === uid)) return;
  if (!F.ln.some(usada)) Object.assign(F, {eq:eqDe(a), equipe:a.equipe || "", obs:a.obs || "", tc:{}});
  F.ln.push(linhaDe(a)); foco = medida(a.etapa) ? F.ln.length - 1 : null; mexe(); if (foco != null) mostra(foco);
}
const TOQUE = () => matchMedia("(pointer:coarse),(max-width:640px)").matches;
const mostra = i => requestAnimationFrame(() => $("#ap-v" + i)?.scrollIntoView({block:"center"}));

/* ---------- teclado próprio (no celular): tem vírgula e sinal, e não cobre o campo ---------- */
function teclado(i){
  foco = i; const ver = i != null && TOQUE(); $("#ap-kp").hidden = !ver; $("#ap-rod").hidden = ver || !CONCRETA || !F.ln.length;
  document.querySelectorAll("#ap-f .a-foco").forEach(x => x.classList.remove("a-foco")); if (i == null) return;
  $("#ap-v" + i)?.classList.add("a-foco"); if (!ver) return;
  const k = F.ln[i].k, m = medida(k), g = tipoChave(E(F.e)), rec = [...new Set(S.apontamentos.filter(a => a.etapa === k && a.concluida && valorDe(a) != null && E(a.estacaId) && tipoChave(E(a.estacaId)) === g).sort((a, b) => a.data < b.data ? 1 : -1).map(a => txt(m, valorDe(a))))].slice(0, 4);
  $("#ap-rc").hidden = !rec.length; $("#ap-rc").innerHTML = "Últimos " + rec.map(r => `<button type="button" data-r="${r}">${r}</button>`).join("");
  $("#ap-k").innerHTML = ["1","2","3","ap","4","5","6",m === "cota" ? "±" : "","7","8","9","go",",","0","00"].map(x => x === "ap" ? `<button type="button" data-k="ap" aria-label="Apagar"><svg viewBox="0 0 24 24"><path d="M8 5h13v14H8l-6-7zM12 9l5 6M17 9l-5 6"/></svg></button>`
    : x === "go" ? `<button type="button" class="a-go" data-k="go">${seguinte(i) == null ? "Pronto" : "Próximo"}</button>` : x ? `<button type="button" data-k="${x}">${x}</button>` : "<span></span>").join("");
}
const foca = i => { $("#ap-v" + i).focus({preventScroll:true}); limpo = true; teclado(i); };
const seguinte = i => { const o = F.ln.map((l, j) => j).filter(j => usada(F.ln[j]) && medida(F.ln[j].k)); return o[o.indexOf(i) + 1]; };
function formata(i){ const l = F.ln[i]; if (!l) return; const m = medida(l.k), v = ler(m, l.v); if (v != null && !Number.isNaN(v)) { l.v = txt(m, v); const c = $("#ap-v" + i); if (c) c.value = l.v; } }
function poe(i, x){ F.ln[i].v = x; $("#ap-v" + i).value = x; rascunho(); renota(); }
function avanca(i){ formata(i); const j = seguinte(i); if (j == null) { $("#ap-v" + i).blur(); teclado(null); $("#ap-sp").focus({preventScroll:true}); } else { foca(j); mostra(j); } }
$("#ap-kp").addEventListener("pointerdown", ev => ev.preventDefault());
$("#ap-kp").onclick = ev => {
  const b = ev.target.closest("button"), i = foco; if (!b || i == null) return; let v = F.ln[i].v;
  if (b.dataset.r) { poe(i, b.dataset.r); return avanca(i); }
  const k = b.dataset.k; if (k === "go") return avanca(i);
  if (k === "ap") v = v.slice(0, -1).replace(/^[−+]$/, "");
  else if (k === "±") v = v[0] === "+" ? "−" + v.slice(1) : "+" + v.replace(/^−/, "");
  else { if (limpo) v = ""; if (k === "," && v.includes(",") || v.length > 7) return; v += k; }
  limpo = false; poe(i, v);
};

/* ---------- salvar, excluir, desfazer ---------- */
let tt;
function aviso(m, desfaz){
  const t = $("#ap-to"), d = [...document.querySelectorAll("dialog[open]")].pop(); t.firstChild.textContent = m; t.lastChild.hidden = !desfaz; t.lastChild.onclick = () => { t.hidden = true; desfaz(); };
  (d || document.body).append(t); t.classList.toggle("a-d", !!d); t.hidden = false;   // dentro da janela aberta: fora dela o botão não responde
  clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 9000);
}
// a janela que ficou por baixo (ficha ou vista 3D) mostra o que acabou de mudar
function fundo(){ if (!$("#dlg").open) return; if ($("#ap-bloco")) abrirFicha($("#ap-bloco").dataset.e); else if ($("#vx-wrap") && VX.modo === "estaca") VX.abrir(VX.id, true); }
// grava e devolve a função que desfaz só o que foi mexido (o que outra pessoa lançou nesse meio-tempo fica)
function grava(novos, trocados, excluidos){   // trocados: [antes, depois]
  const troca = (sai, entra) => { const x = new Map(entra.map(a => [a.id, a])), fora = new Set(sai); S.apontamentos = S.apontamentos.filter(a => !fora.has(a.id)).map(a => { const y = x.get(a.id); x.delete(a.id); return y || a; }).concat([...x.values()]); };
  const vivos = l => l.filter(a => S.apontamentos.some(x => x.id === a.id));
  troca(excluidos.map(a => a.id), [...novos, ...trocados.map(x => x[1])]); const p = salvar(); render(); fundo();
  return {p, desfaz: () => { troca(novos.map(a => a.id), [...vivos(trocados.map(x => x[0])), ...excluidos]); salvar(); render(); fundo(); }};
}
// as linhas marcadas viram apontamentos; criadoEm em sequência mantém a ordem das etapas do mesmo dia
function registros(f, agora = Date.now()){
  const novos = [], trocados = [], eq = f.eq.startsWith("txt:") ? {equipamento:f.eq.slice(4)} : f.eq ? {equipamentoId:f.eq} : {};
  f.ln.filter(usada).forEach((l, i) => {
    const {id, criadoEm, ...r} = comoAp(f, l, i), em = new Date(agora + i).toISOString(), g = {equipe:f.equipe.trim(), obs:f.obs.trim()};
    if (l.u) {   // na edição, equipamento, equipe e observações só mudam se a pessoa mexeu neles
      const a = S.apontamentos.find(a => a.id === l.u), b = {...a, ...r, alteradoEm:em};
      if (f.tc.eq) { delete b.equipamento; delete b.equipamentoId; Object.assign(b, eq); }
      for (const c in g) if (f.tc[c]) b[c] = g[c];
      trocados.push([a, b]);
    } else for (const id of [f.e, ...(l.viz || []).filter(v => est(v, l.k) !== "c")]) novos.push({...r, ...eq, ...g, id:uid(), estacaId:id, criadoEm:em, alteradoEm:em});
  });
  return {novos, trocados};
}
function salvarForm(ir){
  const l = F.ln.filter(usada), a = l.flatMap(avisos), id = F.e; if (!l.length || a.some(x => x[0] === "e")) return;
  if (!confere(F)) { mexe(); return aviso("Alguém lançou ou excluiu uma dessas etapas agora há pouco. Nada foi gravado: confira o que ficou."); }
  if (a.some(x => x[0] === "a") && !insiste) { insiste = true; rodape(); $("#ap-fc .a-nt .a-nt.a")?.scrollIntoView({block:"center"}); return aviso("Confira o aviso em laranja. Se estiver certo, toque em Salvar assim mesmo."); }
  const f = copia(F), px = proxima(), int = C.statusEst[id].intAtiva, {novos, trocados} = registros(F), n = novos.length + trocados.length;
  delete D.ras[id]; Object.assign(D, {dt:F.dt, dq:hoje()}); guarda();
  const volta = () => { D.ras[id] = f; guarda(); }, g = grava(novos, trocados, []);
  g.p.catch(volta);   // recusado pelo banco: o que foi digitado volta como rascunho
  if (ir && px) abrir(px.id); else $("#ap-f").close();
  const nomes = novos.filter(a => a.estacaId !== id).map(a => E(a.estacaId).estaca);
  aviso(`${E(id).estaca}: ${s1(n - nomes.length, "lançamento salvo", "lançamentos salvos")}${nomes.length ? `, e o contraventamento também em ${nomes.join(", ")}` : ""}.${int && !C.statusEst[id].intAtiva ? " Interferência encerrada." : ""}`, () => { volta(); g.desfaz(); if ($("#ap-f").open) abrir(id); });
}
$("#ap-sv").onclick = () => salvarForm(false); $("#ap-sp").onclick = () => salvarForm(true);
function excluir(uid){
  const a = S.apontamentos.find(a => a.id === uid), id = F.e; if (!a) return;
  F.ln = F.ln.filter(l => l.u !== uid); if (!F.ln.some(usada)) delete D.ras[id]; else D.ras[id] = F; guarda();
  const g = grava([], [], [a]); abrir(id);
  aviso(`${E(id).estaca}: lançamento excluído.`, () => { g.desfaz(); if ($("#ap-f").open) abrir(F.e); });
}

/* ---------- eventos do formulário ---------- */
$("#ap-f").addEventListener("keydown", ev => { if (ev.key === "Enter" && ev.target.dataset.v) { ev.preventDefault(); avanca(+ev.target.dataset.v); } });
$("#ap-f").addEventListener("close", () => {
  foco = null; $("#ap-kp").hidden = true; if (abaAtual === "lanc") lista();
  if ($("#ap-bloco")) fundo();   // rascunho deixado para depois muda o botão da ficha
});
// o aviso acompanha a janela que continua aberta
for (const f of ["#ap-f", "#ar-f"]) $(f).addEventListener("close", () => { const t = $("#ap-to"), d = $("#dlg").open; if (t.closest("dialog") === $(f)) (d ? $("#dlg") : document.body).append(t), t.classList.toggle("a-d", d); });
$("#ap-fx").onclick = () => $("#ap-f").close();
$("#ap-fc").addEventListener("focusin", ev => { const i = ev.target.dataset.v; limpo = true; if (i != null) { teclado(+i); if (!TOQUE()) ev.target.select(); } else if (!$("#ap-kp").hidden) teclado(null); });
$("#ap-fc").addEventListener("focusout", ev => { const d = ev.target.dataset; if (d.v != null) formata(+d.v); if (d.h === "ci" && F.ln[d.i]) { const v = ler("cota", ev.target.value); if (v != null && !Number.isNaN(v)) ev.target.value = F.ln[d.i].ci = txt("cota", v); } });
$("#ap-fc").addEventListener("input", ev => { const d = ev.target.dataset, v = ev.target.value;
  if (d.v != null) { F.ln[d.v].v = v; rascunho(); renota(); } if (d.h) { F.ln[d.i][d.h] = v; rascunho(); renota(); }
  const c = {"ap-equipe":"equipe", "ap-obs":"obs"}[ev.target.id]; if (c) { F[c] = v; F.tc[c] = 1; rascunho(); } });
const poeData = dt => { if (!dt) return; F.ln.forEach(l => { if (!l.u && l.dt === F.dt) l.dt = dt; }); F.dt = dt; mexe(); };
const anoRuim = v => v && v < "2020";   // ano ainda sendo digitado
$("#ap-fc").addEventListener("change", ev => { const v = ev.target.value; if (anoRuim(v)) return; if (ev.target.id === "ap-dg") poeData(v); if (ev.target.dataset.ld) { F.ln[ev.target.dataset.ld].dt = v; mexe(); } });
$("#ap-fc").addEventListener("click", ev => {
  const b = ev.target.closest("button"); if (!b) { if (!ev.target.closest("input,label,textarea,summary") && !$("#ap-kp").hidden) teclado(null); return; } const d = b.dataset;
  if (d.mk) marca(+d.mk);
  else if (d.dt) poeData(d.dt);
  else if (d.eq) { F.eq = F.eq === d.eq ? "" : d.eq; F.tc.eq = 1; mexe(); }
  else if (d.ab) { F.ln[d.ab].ab = 1; foco = null; desenha(); $(`#ap-fc [data-h=hi][data-i="${d.ab}"]`).focus(); }
  else if (d.od) { const i = +d.od; formata(i); maisUmDia(F.ln, i); foco = F.ln[i].v === "" ? i : i + 1; mexe(); mostra(foco); }
  else if (d.vz) { const l = F.ln[d.i]; l.viz = l.viz?.includes(d.vz) ? l.viz.filter(x => x !== d.vz) : [...(l.viz || []), d.vz]; mexe(); }
  else if (d.s) { const l = F.ln[d.s]; l.s = l.s === "p" ? "c" : "p"; if (l.s === "p" && !l.u && raiz(F.e)) F.ln.forEach(x => { if (!x.u && pos(x) > pos(l)) x.s = ""; }); mexe(); }
  else if (d.ed) edita(d.ed);
  else if (d.des) { F.ln.splice(d.des, 1); foco = null; if (!F.ln.some(usada)) Object.assign(F, vazio(F.e, F.dt)); mexe(); }
  else if (d.ex) excluir(F.ln[d.ex].u);
  else if (b.id === "ap-desc") { const f = copia(F); delete D.ras[F.e]; guarda(); abrir(F.e); aviso("Rascunho descartado.", () => { D.ras[f.e] = f; guarda(); if ($("#ap-f").open) abrir(f.e); else lista(); }); }
  else if (b.id === "ap-ficha") { const id = F.e; $("#ap-f").close(); abrirFicha(id); }
});
// ficha da estaca: os botões do bloco abrem o formulário por cima
$("#dlg-b").addEventListener("click", ev => { const b = ev.target.closest("#ap-bloco button"); if (b) abrir($("#ap-bloco").dataset.e, b.dataset.ed); });

/* ===================== MENSAGEM COLADA ===================== */
// regras simples; o que não reconhece fica em branco
const PAL = {R1:"camisa|revestid\\w*", R2:"folhelho|pino|rocha", R3:"arma[cç][aã]o|armad\\w*|armou", R4:"inje\\w*|concret\\w*|argamassa|volume",
  M1:"crava\\w*|(?<!escava\\S* (?:interna )?(?:da )?)camisa", MC:"contravent\\w*", M2:"escava\\w*", M3:"pino|rocha|folhelho", M4:"arma[cç][aã]o|armad\\w*|armou", M5:"concret\\w*|volume", MA:"arrasa\\w*"}, TODAS = new RegExp([...new Set(Object.values(PAL))].join("|"), "i");
const NOME = () => /(?<![\w-])(B\s?\d\s?-\s?\d{1,2}|\d{1,2}\s?-\s?[A-Z]\d?)(?![\w-])/gi, nomeDe = x => x[1].replace(/\s/g, "").toUpperCase();
// tira o que ainda não foi feito: "falta a injeção", "armação não foi feita"
const soFeito = s => s.replace(/(?<!\p{L})(falta\w*|n[aã]o|sem|pendente|aguarda\w*|amanh[aã]|vai|vamos)(?!\p{L})[^\n.;,]*/giu, m => TODAS.test(m) ? "" : "§").replace(new RegExp(`(?:${TODAS.source})[^\\n.;,§]{0,20}§`, "gi"), "").replace(/§/g, "");
// a etapa pode vir antes ("Injeção da B2-1") ou depois ("B2-1 injeção 5,5") do nome da estaca
function trechos(s){
  const r = [], blocos = []; let topo = "";
  for (const l of s.split("\n")) if (NOME().test(l)) blocos.push(l); else if (blocos.length) blocos[blocos.length-1] += "\n" + l; else topo += l + "\n";
  for (const [n, b] of blocos.entries()) {
    const nomes = [...b.matchAll(NOME())], fim = x => x.index + x[0].length;
    const antes = TODAS.test(b.slice(0, nomes[0].index)); let ult = null;
    const l = nomes.map((x, i) => {
      if (!antes) return {e:nomeDe(x), t:b.slice(fim(x), nomes[i+1]?.index)};
      const vao = b.slice(i ? fim(nomes[i-1]) : 0, x.index), k = vao.search(TODAS), prox = b.slice(fim(x), nomes[i+1]?.index), kp = nomes[i+1] ? prox.search(TODAS) : -1;
      if (k >= 0) ult = {pal:vao.slice(0, k).split(/[\d.;,\n]/).pop() + vao.slice(k)};   // guarda "falta" e "iniciou", que vêm antes da etapa
      return {e:nomeDe(x), t:ult.pal + " " + (kp < 0 ? prox : prox.slice(0, kp)), g:ult};
    });
    if (antes) l.forEach(x => { if (l.filter(y => y.g === x.g).length > 1) x.t = x.g.pal.replace(/\d+[.,]?\d*/g, ""); });   // valor dito para várias: não dá para saber de qual é
    else for (let i = l.length - 2; i >= 0; i--) if (!TODAS.test(l[i].t)) { l[i].t = l[i+1].t = l[i+1].t.replace(/(?<![\d/])\d+[.,]?\d*(?![\d/])(\s*m[3³])?/g, ""); }
    if (!n && topo && l.every(x => !TODAS.test(x.t))) l.forEach(x => x.t = topo + x.t);
    r.push(...l.map(x => ({e:x.e, t:x.t, b})));
  }
  return {l:r, topo};
}
function lerMensagem(s){
  const dataDe = t => { const d = t.match(/(?<!\d)(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?!\d)/); if (!d) return null; const h = hoje(); let a = d[3] ? +d[3] % 100 + 2000 : +h.slice(0,4); const f = a => `${a}-${d[2].padStart(2,"0")}-${d[1].padStart(2,"0")}`; if (!d[3] && f(a) > h) a--; return Number.isNaN(Date.parse(f(a))) ? null : f(a); };
  const {l, topo} = trechos(s), r = new Map(), msg = [], num = "[^\\d\\n]{0,25}?(\\d+(?:[.,]\\d+)?)(?![\\d/]|[.,]\\d)";
  if (!l.length) return {r:[], msg:["Não achei o nome da estaca. Escreva como no projeto, por exemplo B1-4 ou 0-A."]};
  for (const {e:nome, t:t0, b} of l) {
    const e = S.estacas.find(x => x.estaca.toUpperCase() === nome)?.id;
    if (!e) { msg.push(`${nome} não existe no cadastro.`); continue; }
    const M = !raiz(e), ets = etsDe(e), t = soFeito(t0), R = {}; for (const q of ets) R[q.id] = {tem:new RegExp(PAL[q.id], "i").test(t), v:medida(q.id) && t.match(new RegExp(`(?:${PAL[q.id]})${num}`, "i"))?.[1]};
    const m3 = t.match(/(\d+(?:[.,]\d+)?)\s*m[3³]/i); if (m3) R[M ? "M5" : "R4"] = {tem:true, v:m3[1]};
    const ult = ets.findLastIndex(q => R[q.id].tem);
    if (ult < 0) { msg.push(TODAS.test(t0) ? `${nome}: a mensagem diz que a etapa ainda falta. Nada para lançar.` : `Achei a ${nome}, mas não a etapa. Use ${M ? "cravação, escavação, pino, armação ou concretagem" : "camisa, folhelho, armação ou injeção"}.`); continue; }
    const f = r.get(e) || vazio(e, dataDe(t0) || dataDe(b) || dataDe(topo) || ultData()), dt = f.dt, parte = medida(ets[ult].id) === "cota" && /inici|come[cç]|andamento|parcial|em parte|n[aã]o termin/i.test(t0);
    const eq = eqAtivos(E(e).tipo).find(([, n]) => { const c = curto(b + topo); return c.includes(curto(n)) || c.includes(curto(n).replace(/0(\d)$/, "$1")); }); if (eq) f.eq = eq[0];
    const val = q => { const m = medida(q.id), v = m ? ler(m, R[q.id].v?.replace(".", ",")) : null; return v == null || Number.isNaN(v) ? "" : txt(m, v); };
    f.ln.forEach(x => { const i = ets.findIndex(q => q.id === x.k); if (x.u || i > ult || M && !R[x.k].tem) return; x.s = i === ult && parte ? "p" : "c"; x.dt = dt; x.v ||= val(ets[i]); });
    // etapa citada que já estava lançada: abre para completar só se falta a medida
    const ja = []; for (const q of ets) if (R[q.id].tem && est(e, q.id) === "c") { const a = aps(e, q.id).find(a => a.concluida), m = medida(q.id), n = nomeEt(q.id).toLowerCase();
      if (m && valorDe(a) == null) { if (podeEt(q.id) && !f.ln.some(x => x.u === a.id)) f.ln.push({...linhaDe(a), v:val(q)}); ja.push(`${n} já lançada em ${br(a.data)}, sem ${m}`); } else ja.push(`${n} já lançada em ${br(a.data)}`); }
    if (ja.length) msg.push(`${nome}: ${ja.join("; ")}.`);
    if (f.ln.some(usada)) r.set(e, f); else if (!ja.length) msg.push(`${nome}: você não tem permissão para lançar essa etapa.`);
  }
  return {r:[...r.values()], msg};
}
$("#ap-colar").onclick = () => { $("#ap-me").textContent = ""; $("#ap-m").showModal(); };
$("#ap-mc").onclick = () => $("#ap-m").close();
$("#ap-m form").onsubmit = ev => { ev.preventDefault(); const {r, msg} = lerMensagem($("#ap-mx").value);
  if (!r.length) { $("#ap-me").textContent = msg.join(" "); return; }
  const antes = copia(D.ras); r.forEach(x => { D.ras[x.e] = x; }); guarda(); $("#ap-m").close(); $("#ap-mx").value = ""; lista(); abrir(r[0].e);
  const i = F.ln.findIndex(l => usada(l) && l.v === "" && medida(l.k)); if (i >= 0) { foca(i); mostra(i); }
  aviso(`${msg.length ? msg.join(" ") : `${s1(r.length, "rascunho", "rascunhos")}: ${r.map(x => E(x.e).estaca).join(", ")}.`} Confira e salve.`, () => { D.ras = antes; guarda(); $("#ap-f").close(); lista(); }); };

/* ---------- eventos da aba ---------- */
const troca = () => { limite = 40; lista(); };
$("#ap-fil").onclick = ev => { const b = ev.target.closest("button"); if (b) { filtro = b.dataset.f; troca(); } };
$("#ap-vista").onclick = ev => { const b = ev.target.closest("button"); if (b) { vista = b.dataset.vi; troca(); } };
$("#ap-tipo").onclick = ev => { const b = ev.target.closest("button"); if (b) { tipo = b.dataset.tp; troca(); } };
$("#ap-seg").onchange = $("#ap-per").onchange = $("#ap-busca").oninput = $("#ap-de").onchange = $("#ap-ate").onchange = troca;
$("#ap-lista").onclick = ev => { const b = ev.target.closest("button"); if (!b) return; if (b.dataset.mais) { limite += 40; lista(); } else abrir(b.dataset.e); };
return {lista, abrir, bloco, aviso, fundo};
})();
