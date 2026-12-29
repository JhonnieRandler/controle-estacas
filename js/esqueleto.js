/* Miolo do esqueleto do Painel (moldura comum em controles/js/esqueleto.js). O js/iniciar.js o esconde quando os dados
   chegam (ou mostra o erro nele). */
(() => {
  const { cel, b, kpi, filtros, desenhar } = window.ESQ;
  desenhar(document.getElementById("carregando"), { rotulo: "Carregando dados das estacas", titulo: 362, botoes: [99, 68, 78], abas: [38, 87, 57, 46, 94, 54, 92], barra: 5,
    corpo: `${filtros([321, 291, 312])}
      <div class="grid kpis">${(cel ? [131, 131, 107, 107] : [96, 96, 96, 96]).map((h) => kpi(h)).join("")}</div>
      <div class="card" style="margin-top:12px">${cel ? `${b(237, 18, "margin:2px 0 12px")}${b(170, 12)}${b("88%", 40, "margin-top:12px")}${b("70%", 14, "margin-top:12px")}${b(116, 40, "margin-top:12px")}`
        : `<div class="sk-topo">${b(237, 18)}${b(980, 27)}</div>`}
        ${b("100%", 0, "height:clamp(340px,48vh,580px);margin-top:9px")}${b("100%", 120, "margin-top:12px")}</div>` });
})();
