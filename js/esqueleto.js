/* Skeleton loader (igual ao do Controle de Dragagem): desenha o "esqueleto" do Painel enquanto os dados do
   Firebase carregam. Roda de forma síncrona logo após <div id="carregando">, então aparece no primeiro quadro,
   já no tema salvo. O js/iniciar.js esconde o esqueleto quando os dados chegam (ou mostra o erro nele). */
(function () {
  const b = (w, h, extra = "") => `<span class="sk" style="width:${w};height:${h}px;${extra}"></span>`;
  const kpi = () => `<div class="card sk-kpi">${b("55%", 11)}${b("60%", 26, "margin-top:10px")}${b("80%", 10, "margin-top:10px")}</div>`;
  const progresso = () => `<div class="card">${b("45%", 14)}`
    + Array.from({ length: 4 }, () => `<div style="margin-top:16px">${b("100%", 11)}${b("100%", 10, "margin-top:6px")}</div>`).join("") + `</div>`;
  document.getElementById("carregando").innerHTML = `
  <div class="esqueleto" aria-busy="true" aria-label="Carregando dados das estacas">
    <header>
      <div style="flex:1;min-width:220px;display:flex;gap:12px;align-items:center">${b("40px", 40, "border-radius:10px;flex:none")}<div style="flex:1">${b("min(420px,80%)", 18)}${b("min(340px,60%)", 10, "margin-top:8px")}</div></div>
      <div style="display:flex;gap:8px">${b("80px", 30)}${b("58px", 30)}${b("64px", 30)}</div>
    </header>
    <main>
      <div class="sk-abas">${b("64px", 16)}${b("150px", 16)}${b("80px", 16)}${b("36px", 16)}${b("64px", 16)}${b("110px", 16)}${b("120px", 16)}</div>
      <section class="filters seg-tabs sk-filtros">${b("300px", 30, "max-width:100%")}${b("320px", 30, "max-width:100%")}${b("200px", 30, "max-width:100%")}</section>
      <section class="grid kpis">${Array.from({ length: 6 }, kpi).join("")}</section>
      <section class="card" style="margin-top:12px">
        <div class="sk-topo">${b("240px", 15)}${b("min(420px,50%)", 26)}</div>
        ${b("100%", 0, "height:clamp(340px,48vh,580px);margin-top:10px")}
        ${b("100%", 46, "margin-top:8px")}
      </section>
      <section class="grid three" style="margin-top:12px">${progresso()}${progresso()}${progresso()}</section>
      <p class="sk-texto" id="sk-texto">Carregando dados…</p>
    </main>
  </div>`;
})();
