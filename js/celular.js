"use strict";
/* Uso no celular: filtros sempre à mão, tabelas largas em cartões e barra de rolagem que some. Carregado por último. */
(() => {
/* ---------- filtros: quando saem da tela, um botão flutuante abre os mesmos filtros numa folha embaixo ---------- */
const bt = $("#fil-bt"), folha = $("#fil-f"), corpo = $("#fil-c"), lugar = document.createElement("div");
const atual = () => folha.open ? corpo.firstElementChild : $(".tab.on .filters.seg-tabs");
const marcados = f => [...f.querySelectorAll(".seg-group button.on")].filter(b => b.dataset.v).map(b => b.textContent.trim());
function mostra(){
  const f = $(".tab.on .filters.seg-tabs"); bt.hidden = folha.open || !f || f.getBoundingClientRect().bottom > 0;
  if (!bt.hidden) $("#fil-n").textContent = marcados(f).join(", ") || "Filtros";
}
const olho = new IntersectionObserver(mostra); document.querySelectorAll(".filters.seg-tabs").forEach(f => olho.observe(f));
document.addEventListener("click", () => requestAnimationFrame(mostra));   // troca de aba
bt.onclick = () => {   // os próprios filtros vão para a folha; no lugar deles fica um vazio da mesma altura, para a página não pular
  const f = atual(); lugar.style.height = f.offsetHeight + parseFloat(getComputedStyle(f).marginBottom) + "px"; f.replaceWith(lugar); corpo.replaceChildren(f); folha.showModal(); mostra();
};
folha.addEventListener("close", () => { lugar.replaceWith(corpo.firstElementChild); mostra(); });
folha.addEventListener("click", ev => { if (ev.target === folha) folha.close(); });
$("#fil-ok").onclick = () => folha.close();
$("#fil-limpa").onclick = () => corpo.querySelectorAll('.seg-group button[data-v=""]:not(.on)').forEach(b => b.click());

/* ---------- tabelas em cartões: cada célula leva o nome da coluna (o desenho está em css/app.css) ---------- */
const CEL = matchMedia("(max-width:640px)");
const TITULO = {"t-estacas":1, "t-blocos":0, "t-ensaios":0, "t-itens":2, "t-ataque":0, "eq-lista":0, "dlg-b":0};   // coluna que vira título do cartão
function rotula(el){
  if (!CEL.matches) return;
  const t = el.matches("table") ? el : el.querySelector("table.vx-tab:not(.junta),#eq-lista>table"); if (!t?.tHead) return;
  t.classList.add("cart"); if (el.id === "t-estacas") return;   // tem desenho próprio, sem nomes de coluna
  const n = [...t.tHead.rows[0].cells].map(c => c.textContent.trim());
  for (const r of t.tBodies[0].rows) if (r.cells.length === n.length) [...r.cells].forEach((c, i) => { if (i === TITULO[el.id]) c.classList.add("ct"); else c.dataset.l = n[i]; c.classList.toggle("vz", !c.childElementCount && /^[–—]?$/.test(c.textContent.trim())); });
}
const alvos = Object.keys(TITULO).map(i => document.getElementById(i)), vigia = new MutationObserver(l => new Set(l.map(m => m.target)).forEach(rotula));
alvos.forEach(e => { vigia.observe(e, {childList:true}); rotula(e); }); CEL.addEventListener("change", () => alvos.forEach(rotula));

/* ---------- barra de rolagem: aparece ao rolar e some depois de um instante ---------- */
const some = new WeakMap();
document.addEventListener("scroll", ev => {
  const e = ev.target === document ? document.documentElement : ev.target; e.classList.add("rolando");
  clearTimeout(some.get(e)); some.set(e, setTimeout(() => e.classList.remove("rolando"), 900));
}, {capture:true, passive:true});
})();
