"use strict";
/* Armação: aba com a lista das estacas e a janela em que se tocam os tramos montados na gaiola desenhada.
   Carregado depois de js/lancar.js, de quem usa o aviso com Desfazer e a atualização da janela de baixo (AP). */
const AR = (() => {
const nf = v => v.toLocaleString("pt-BR", {minimumFractionDigits:2, maximumFractionDigits:2}), br = s => s.slice(8) + "/" + s.slice(5, 7);
const ordem = new Intl.Collator("pt-BR", {numeric:true}), soma = l => l.reduce((s, m) => s + m, 0), curto = s => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const E = id => estacaPorId(id), arm = id => armacaoDe(E(id));
const ler = t => { t = String(t).trim().replace(",", "."); if (!t) return null; return /^\d+(\.\d*)?$/.test(t) && +t > 0 && +t <= 30 ? Math.round(t * 100) / 100 : NaN; };

/* o que foi tocado e ainda não foi salvo, por estaca: {tramo: {m: data ou "", c: comprimento ou null}}; fica só neste aparelho */
const CH = "estacas.tramos";
let P = {}; try { P = JSON.parse(localStorage[CH]) || {}; } catch (e) {}
const guarda = () => { try { localStorage[CH] = JSON.stringify(P); } catch (e) {} };
const salvoDe = (id, k) => { const r = S.armacao[id]?.t?.[k] || {}; return {m:r.m || "", c:r.c || null}; };
const valor = (id, k) => ({...salvoDe(id, k), ...P[id]?.[k]});
function muda(id, k, x){   // guarda só o que ficou diferente do que está salvo
  const s = salvoDe(id, k), n = {...P[id]?.[k], ...x}; for (const c in n) if (n[c] === s[c]) delete n[c];
  P[id] = {...P[id], [k]:n}; if (!Object.keys(n).length) delete P[id][k]; if (!Object.keys(P[id]).length) delete P[id]; guarda();
}
// aplica as mudanças de uma estaca sobre o que está no banco agora e devolve as mudanças que desfazem
function aplica(id, mud){
  const n = tramosDe(E(id)).t.length, r = structuredClone(S.armacao[id] || {t:[]}), volta = {}; r.t = Array.from({length:Math.max(n, r.t.length)}, (_, k) => r.t[k] || {});
  for (const k in mud) { const s = salvoDe(id, k); volta[k] = {}; for (const c in mud[k]) { volta[k][c] = s[c]; if (mud[k][c]) r.t[k][c] = mud[k][c]; else delete r.t[k][c]; } }
  if (r.t.some(x => x.m || x.c)) S.armacao[id] = {...r, em:new Date().toISOString()}; else delete S.armacao[id];
  return volta;
}

/* ---------- aba ---------- */
let filtro = "falta", limite = 60;
const FIL = {falta:["Falta montar", a => a.estado === "nada" || a.estado === "parcial"], parcial:["Em montagem", a => a.estado === "parcial"], pronta:["Prontas", a => a.estado === "pronta"], inst:["Instaladas", a => a.estado === "inst"], todas:["Todas", () => true]};
const gaiola = a => `<span class="r-mini">${a.t.map((m, k) => `<i style="flex-grow:${m}" class="${a.estado === "inst" ? "inst" : a.prontos[k] ? "on" : ""}"></i>`).join("")}</span>`;
const texto = a => a.estado === "inst" ? "Instalada" : a.estado === "pronta" ? "Pronta para instalar" : a.np ? `${a.np} de ${a.n} tramos montados` : `${a.n} tramos a montar`;
function lista(){
  if (!PRODUCAO) return;
  const sg = $("#ar-seg").value, tp = $("#ar-tipo").value, q = curto($("#ar-busca").value);
  const R = S.estacas.filter(e => (!sg || e.segmento === sg) && (!tp || tipoChave(e) === tp)).map(e => ({e, a:armacaoDe(e)}));
  $("#ar-fil").innerHTML = Object.entries(FIL).map(([k, [n, f]]) => `<button data-f="${k}" aria-pressed="${k === filtro}">${n} ${R.filter(x => f(x.a)).length}</button>`).join("");
  const peso = x => P[x.e.id] ? 0 : x.a.estado === "parcial" ? 1 : 2;
  const l = R.filter(x => q ? curto(x.e.estaca).includes(q) : FIL[filtro][1](x.a)).sort((x, y) => peso(x) - peso(y) || ordem.compare(x.e.segmento, y.e.segmento) || ordem.compare(x.e.estaca, y.e.estaca));
  $("#ar-lista").innerHTML = l.slice(0, limite).map(({e, a}) => `<li><button data-e="${esc(e.id)}"><b>${esc(e.estaca)}</b><span>${gaiola(a)}<small class="${P[e.id] ? "ras" : ""}">${P[e.id] ? "Marcação não salva" : texto(a)}</small></span><span aria-hidden="true">›</span></button></li>`).join("")
    + (l.length > limite ? `<li><button class="a-ms" data-mais="1">Mostrar mais ${Math.min(60, l.length - limite)} de ${l.length - limite}</button></li>` : "") || "<li><p>Nenhuma estaca encontrada.</p></li>";
}

/* ---------- janela ---------- */
let id = null, dt = hoje(), dq = hoje(), ajusta = false, erros = new Set();
function abrir(x){
  if (!E(x) || !PRODUCAO) return;
  if (dq !== hoje()) dt = dq = hoje();
  id = x; ajusta = false; erros.clear(); desenha(); if (!$("#ar-f").open) $("#ar-f").showModal(); $("#ar-c").scrollTop = 0;
}
function desenha(){
  const e = E(id), a = arm(id), pj = tramosDe(e), inst = a.estado === "inst", v = pj.t.map((_, k) => valor(id, k)), c = v.map((x, k) => x.c || pj.t[k]), falta = v.filter(x => !x.m).length;
  $("#ar-t").innerHTML = `Armação da ${esc(e.estaca)}<small>${tipoNome(e)}, segmento ${esc(nomeSegmento(e.segmento))}. ${pj.t.length} tramos, ${nf(soma(c))} m${pj.estimado ? " (estimado, sem desenho)" : ""}</small>`;
  $("#ar-c").innerHTML = `${inst ? `<p class="a-dica">A armação já foi instalada: todos os tramos contam como montados.</p>` : `<div class="a-l a-seg" role="group" aria-label="Data"><button type="button" data-dt="${hoje()}" aria-pressed="${dt === hoje()}">Hoje</button><button type="button" data-dt="${somaDias(hoje(), -1)}" aria-pressed="${dt === somaDias(hoje(), -1)}">Ontem</button><input type="date" id="ar-dt" value="${esc(dt)}" max="${hoje()}" aria-label="Data da montagem"></div>
    <p class="a-dica">Toque em cada <b>tramo montado</b>. O de cima fica no topo da estaca.</p>`}
    <ol class="r-gaiola">${v.map((x, k) => { const s = salvoDe(id, k), on = inst || !!x.m, tira = !inst && s.m && !x.m;
      return `<li style="--m:${c[k]}"><button type="button" class="r-tr ${inst ? "inst" : on ? "on" : ""}" data-k="${k}" aria-pressed="${on}" ${inst ? "disabled" : ""}><span class="r-ferro" aria-hidden="true"></span><span><b>Tramo ${k + 1}</b><span>${nf(c[k])} m${x.c ? `<small> projeto ${nf(pj.t[k])}</small>` : ""}</span><small class="${tira ? "ras" : ""}">${x.m ? `Montado em ${br(x.m)}` : inst ? "Instalado" : tira ? "Vai ser desmarcado" : "A montar"}</small></span></button>
        ${ajusta ? `<label>Comprimento real (m)<input data-c="${k}" inputmode="decimal" autocomplete="off" value="${x.c ? nf(x.c) : ""}" placeholder="${nf(pj.t[k])}"></label>` : ""}</li>`; }).join("")}</ol>
    <p class="a-nt e" id="ar-e" role="alert"></p>
    <div class="a-l a-fim">${!inst && falta > 1 ? `<button type="button" class="a-b" data-todos="1">Marcar ${falta === v.length ? "todos" : "os que faltam"}</button>` : ""}${P[id] ? `<button type="button" class="a-b" data-desc="1">Descartar</button>` : ""}</div>
    ${ajusta ? `<p class="a-dica">Preencha só o que saiu diferente do projeto. Em branco, vale o projeto.</p>` : `<button type="button" class="r-link" data-aj="1">Comprimento diferente do projeto?</button>`}`;
  rodape();
}
function proxima(){
  const p = E(id), l = S.estacas.filter(e => e.segmento === p.segmento && tipoChave(e) === tipoChave(p)).sort((a, b) => ordem.compare(a.estaca, b.estaca)), i = l.findIndex(e => e.id === id);
  return [...l.slice(i + 1), ...l.slice(0, i)].find(e => FIL.falta[1](armacaoDe(e)));
}
function rodape(){
  const n = Object.keys(P[id] || {}).length, px = proxima(); $("#ar-e").textContent = erros.size ? "Comprimento inválido. Exemplo: 12,50." : "";
  $("#ar-sv").disabled = $("#ar-sp").disabled = !n || erros.size > 0; $("#ar-sv").textContent = n > 1 ? `Salvar ${n} tramos` : "Salvar";
  $("#ar-sp").textContent = px ? `Salvar e abrir ${px.estaca}` : "Salvar e fechar";
}
function salva(ir){
  const mud = P[id], x = id, px = ir && proxima(); if (!mud || erros.size) return;
  const refaz = () => { P[x] = mud; guarda(); }, grava = m => { const v = aplica(x, m), p = salvar(); render(); AP.fundo(); return {v, p}; };
  delete P[x]; guarda(); const g = grava(mud), a = arm(x);
  g.p.catch(() => { refaz(); lista(); });   // recusado pelo banco: as marcações voltam como não salvas
  if (px) abrir(px.id); else $("#ar-f").close();
  AP.aviso(`${E(x).estaca}: ${texto(a).toLowerCase()}.`, () => { refaz(); grava(g.v); if ($("#ar-f").open) abrir(x); });
}
$("#ar-sv").onclick = () => salva(false); $("#ar-sp").onclick = () => salva(true); $("#ar-x").onclick = () => $("#ar-f").close();
$("#ar-f").addEventListener("close", () => { if (abaAtual === "arm") lista(); });
$("#ar-c").addEventListener("click", ev => {
  const b = ev.target.closest("button"); if (!b) return; const d = b.dataset;
  if (d.k) muda(id, +d.k, {m:valor(id, +d.k).m ? "" : dt});
  else if (d.dt) dt = d.dt;
  else if (d.todos) tramosDe(E(id)).t.forEach((_, k) => { if (!valor(id, k).m) muda(id, k, {m:dt}); });
  else if (d.desc) { delete P[id]; guarda(); }
  else if (d.aj) ajusta = true;
  erros.clear(); desenha(); const foco = d.k ? `[data-k="${d.k}"]` : d.aj ? "[data-c]" : d.dt ? `[data-dt="${d.dt}"]` : ""; if (foco) $("#ar-c").querySelector(foco)?.focus({preventScroll:!d.aj});
});
$("#ar-c").addEventListener("input", ev => { const k = ev.target.dataset.c; if (k == null) return; const v = ler(ev.target.value);
  if (Number.isNaN(v)) erros.add(k); else { erros.delete(k); muda(id, +k, {c:v === tramosDe(E(id)).t[k] ? null : v}); } rodape(); });
$("#ar-c").addEventListener("change", ev => { if (ev.target.id === "ar-dt" && ev.target.value >= "2020" && ev.target.value <= hoje()) { dt = ev.target.value; desenha(); } else if (ev.target.dataset.c != null && !erros.size) { const prox = document.activeElement?.dataset?.c; desenha(); if (prox) $(`#ar-c [data-c="${prox}"]`)?.focus(); } });

const troca = () => { limite = 60; lista(); };
$("#ar-seg").onchange = $("#ar-tipo").onchange = $("#ar-busca").oninput = troca;
$("#ar-fil").onclick = ev => { const b = ev.target.closest("button"); if (b) { filtro = b.dataset.f; troca(); } };
$("#ar-lista").onclick = ev => { const b = ev.target.closest("button"); if (!b) return; if (b.dataset.mais) { limite += 60; lista(); } else abrir(b.dataset.e); };
return {lista, abrir, gaiola, texto};
})();
