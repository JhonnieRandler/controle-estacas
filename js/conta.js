/* Botão Entrar / conta no topo e a janela de login com o Google (adaptado do Controle de Dragagem).
   Login único: os controles da obra ficam no mesmo endereço (jhonnierandler.github.io), então a sessão do
   Firebase é a mesma; a marca "dragagem.conta" avisa a outra página que há alguém logado neste navegador.
   O botão é o oficial do Google (accounts.google.com/gsi/client), baixado só quando alguém clica em
   Entrar; o módulo de login do Firebase (firebase/conta.js) só vem para quem clica ou já entrou antes
   neste navegador. Entrar e sair recarregam a página no modo certo. */
const MARCAS_CONTA = ["dragagem.conta", "otws.conta"];  // a mesma chave do Controle de Dragagem (e de js/iniciar.js)
const marcar = (sim) => { try { MARCAS_CONTA.forEach((k) => (sim ? localStorage.setItem(k, "1") : localStorage.removeItem(k))); } catch (e) {} };
const URL_ACESSOS = "https://jhonnierandler.github.io/controles/#acessos";   // os acessos ficam na página de controles
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const fb = () => import("../firebase/conta.js");
const NOME_PAPEL = { admin: "administrador", gestao: "gestão", campo: "produção", fiscal: "fiscal" };
const PAPEL_LONGO = { admin: "Administrador (edita tudo e gerencia acessos)", gestao: "Gestão (vê tudo, inclusive a tendência e o planejamento, sem editar)", campo: "Produção (lança o que estiver marcado: estacas, armação e/ou concretagem)", fiscal: "Fiscal (vê o executado e as medidas, sem planejamento nem texto interno)" };
const LEGADO = { editor: "admin", cronograma: "gestao", gerente: "gestao", producao: "campo" };   // pedidos antigos
const longo = (p) => PAPEL_LONGO[LEGADO[p] || p] || p;
const PEDIVEIS = ["campo", "gestao", "admin"];   // os perfis não são uma escada: o pedido troca o acesso atual
const GSI_URL = "https://accounts.google.com/gsi/client";

const ERROS = {
  "auth/network-request-failed": "Sem conexão com o servidor de login.",
  "auth/operation-not-allowed": "O login com o Google não está ativado no Firebase (Authentication › Método de login).",
  "auth/invalid-credential": "O Google não confirmou o login. Tente de novo.",
  "auth/user-disabled": "Esta conta foi desativada no Firebase.",
  "auth/too-many-requests": "Muitas tentativas. Aguarde alguns minutos e tente de novo.",
  "permission-denied": "Sem permissão para esta alteração.",
};
const msgErro = (e) => ERROS[e?.code] || e?.message || String(e);

const HTML = `
<dialog id="dlgConta" class="dlgConta">
  <form id="fConta" method="dialog">
    <div class="head"><h2 id="contaTit">Entrar</h2><button class="btn" value="x" formnovalidate aria-label="Fechar">×</button></div>
    <p class="sub" id="contaSub"></p>
    <div id="gBotao" class="gBotao"></div>
    <label data-c="nome">Seu nome <input name="nome" maxlength="80" autocomplete="name"></label>
    <div class="acoes" data-c="nome" style="justify-content:flex-end"><button class="btn primary" id="btnContaOk" value="ok">Salvar nome</button></div>
    <div id="contaPedido" class="contaPedido" hidden></div>
    <div class="resImp" id="contaRes" role="status"></div>
  </form>
</dialog>`;

let gsi = null;                                           // carrega o script do Google uma vez só
const carregarGsi = () => gsi || (gsi = new Promise((ok, erro) => {
  if (window.google?.accounts?.id) return ok(window.google.accounts.id);
  const s = document.createElement("script");
  s.src = GSI_URL; s.async = true;
  s.onload = () => (window.google?.accounts?.id ? ok(window.google.accounts.id) : erro(new Error("botão do Google indisponível")));
  s.onerror = () => { gsi = null; erro(new Error("não foi possível falar com accounts.google.com (rede ou bloqueador)")); };
  document.head.appendChild(s);
}));

export function montar(ses, { comV = (u) => u } = {}) {
  // acabamento: a logo volta ao topo; no celular o cabeçalho some ao rolar para baixo e volta ao rolar para cima
  const marca = document.querySelector("header .marca"), cab = marca?.closest("header");
  if (marca) {
    Object.assign(marca, { tabIndex: 0, title: "Voltar ao topo" }); marca.setAttribute("role", "button");
    const topo = () => scrollTo({ top: 0, behavior: "smooth" });
    marca.addEventListener("click", topo);
    marca.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); topo(); } });
    let y0 = scrollY;
    addEventListener("scroll", () => { const y = scrollY; if (Math.abs(y - y0) < 6) return; cab.classList.toggle("esconde", y > y0 && y > cab.offsetHeight); y0 = y; }, { passive: true });
  }
  const el = document.getElementById("conta");
  if (!el) return;
  document.body.insertAdjacentHTML("beforeend", HTML);
  // administrador vendo como outro perfil: faixa no topo para lembrar e voltar
  const verComo = (v) => { try { v ? sessionStorage.setItem("estacas.verComo", v) : sessionStorage.removeItem("estacas.verComo"); } catch (e) {} location.reload(); };
  if (ses.verComo) {
    document.body.insertAdjacentHTML("afterbegin", `<div class="faixaVerComo">Você está vendo o app como <b>${esc(ses.verComo === "publico" ? "público (sem login)" : NOME_PAPEL[ses.verComo])}</b> <button type="button" class="btn sec sm" id="btnVoltarAdmin">Voltar a administrador</button></div>`);
    document.getElementById("btnVoltarAdmin").onclick = () => verComo(null);
  }
  const dlg = document.getElementById("dlgConta"), f = document.getElementById("fConta"), res = document.getElementById("contaRes");
  const btnOk = document.getElementById("btnContaOk"), gBotao = document.getElementById("gBotao"), elsNome = f.querySelectorAll('[data-c="nome"]');
  const elPed = document.getElementById("contaPedido");
  const mostrarNome = (sim) => elsNome.forEach((e) => (e.hidden = !sim));

  async function abrirEntrar() {
    document.getElementById("contaTit").textContent = "Entrar";
    document.getElementById("contaSub").textContent = "Entre com a sua conta Google. O Painel é aberto a todos; o login libera o que o seu acesso permite. Os acessos são os mesmos do Controle de Dragagem (o administrador cadastra o seu e-mail lá, na aba Acessos).";
    mostrarNome(false); elPed.hidden = true; gBotao.hidden = false; res.textContent = "Carregando o botão do Google…";
    if (!dlg.open) dlg.showModal();
    try {
      const [id, C] = await Promise.all([carregarGsi(), fb()]);
      id.initialize({
        client_id: C.GOOGLE_CLIENT_ID, ux_mode: "popup", auto_select: false, cancel_on_tap_outside: true, itp_support: true,
        callback: async (r) => {
          res.textContent = "Entrando…";
          try { await C.entrarComGoogle(r.credential); marcar(true); location.reload(); }
          catch (err) { res.innerHTML = `<span class="erro">${esc(msgErro(err))}</span>`; }
        },
      });
      gBotao.innerHTML = "";
      const escuro = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
      id.renderButton(gBotao, { type: "standard", theme: escuro ? "filled_black" : "outline", size: "large", text: "signin_with", shape: "pill", locale: "pt-BR", width: 280 });
      res.textContent = "";
    } catch (err) { res.innerHTML = `<span class="erro">${esc(msgErro(err))}</span>`; }
  }

  function abrirPerfil() {
    document.getElementById("contaTit").textContent = "Sua conta";
    document.getElementById("contaSub").innerHTML = `${esc(ses.email)}<br>Acesso atual: <b>${esc(ses.papel ? longo(ses.papel) : "só o Painel")}</b>`
      + (ses.papel === "admin" ? `<br><a href="${URL_ACESSOS}" target="_blank" rel="noopener">Gerenciar acessos (página de controles)</a>` : "")
      + (ses.papel === "admin" || ses.papelReal === "admin" ? `<label class="verComo">Ver o app como
        <select id="selVerComo">${[["", "Administrador (você)"], ["gestao", "Gestão"], ["campo", "Produção (tudo)"], ["campo-arm", "Produção (armação e concretagem)"], ["fiscal", "Fiscal"], ["publico", "Público (sem login)"]]
          .map(([v, n]) => `<option value="${v}"${(ses.verComo || "") === v ? " selected" : ""}>${n}</option>`).join("")}</select>
        <span class="sub">Só nesta aba; nada muda nos acessos.</span></label>` : "");
    document.getElementById("selVerComo")?.addEventListener("change", (ev) => verComo(ev.target.value));
    mostrarNome(!!ses.papel); gBotao.hidden = true; res.textContent = "";
    f.elements.nome.value = ses.nome || ses.nomeGoogle || "";
    desenharPedido();
    if (!dlg.open) dlg.showModal();
  }

  /* ---------- pedido de acesso ---------- */
  const fDt = (t) => (t && typeof t.toDate === "function" ? t.toDate().toLocaleDateString("pt-BR") : "");
  function desenharPedido() {
    if (ses.papelReal) { elPed.hidden = true; return; }   // administrador vendo como outro perfil: sem pedido de acesso
    const acima = ses.papel === "admin" ? [] : PEDIVEIS.filter((k) => k !== ses.papel);
    const p = ses.pedido;
    if (!acima.length && p?.status !== "pendente") { elPed.hidden = true; return; }
    elPed.hidden = false;
    if (p?.status === "pendente") {
      elPed.innerHTML = `<h3>Pedido de acesso</h3><p class="pedEstado pend">Você pediu <b>${esc(longo(p.papel))}</b>${fDt(p.em) ? ` em ${fDt(p.em)}` : ""}. Aguardando um administrador.</p>
        <div class="acoes" style="justify-content:flex-end"><button type="button" class="btn" id="btnPedCancelar">Cancelar pedido</button></div>`;
      document.getElementById("btnPedCancelar").onclick = async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try { await (await fb()).cancelarPedido(); ses.pedido = null; desenharPedido(); atualizarTopo(); res.innerHTML = `<span class="ok">Pedido cancelado.</span>`; }
        catch (err) { res.innerHTML = `<span class="erro">${esc(msgErro(err))}</span>`; b.disabled = false; }
      };
      return;
    }
    const ant = p
      ? `<p class="pedEstado ${p.status === "aceita" ? "ok" : "rec"}">Seu pedido de <b>${esc(longo(p.papel))}</b> foi ${p.status === "aceita" ? "aceito" : "recusado"}${fDt(p.respondido) ? ` em ${fDt(p.respondido)}` : ""}${p.resposta ? `: “${esc(p.resposta)}”` : "."}</p>` : "";
    elPed.innerHTML = `<h3>${ses.papel ? "Pedir outro acesso" : "Pedir acesso"}</h3>${ant}${ses.papel ? `<p class="sub">O novo acesso substitui o atual.</p>` : ""}
      <label>Acesso <select id="pedPapel">${acima.map((k) => `<option value="${k}">${esc(longo(k))}</option>`).join("")}</select></label>
      ${ses.papel ? "" : `<label>Seu nome <input id="pedNome" maxlength="80" autocomplete="name" value="${esc(ses.nomeGoogle || "")}"></label>`}
      <label>Para quê? <span class="sub">(opcional)</span><textarea id="pedMotivo" rows="2" maxlength="500" placeholder="Ex.: sou do planejamento e acompanho o cronograma"></textarea></label>
      <div class="acoes" style="justify-content:flex-end"><button type="button" class="btn primary" id="btnPedir">Enviar pedido</button></div>`;
    document.getElementById("btnPedir").onclick = async (e) => {
      const b = e.currentTarget, papel = document.getElementById("pedPapel").value;
      const nome = document.getElementById("pedNome")?.value ?? ses.nome ?? ses.nomeGoogle;
      b.disabled = true; b.textContent = "Enviando…";
      try {
        await (await fb()).solicitarAcesso(papel, document.getElementById("pedMotivo").value, nome);
        ses.pedido = { papel, status: "pendente" }; desenharPedido(); atualizarTopo();
        res.innerHTML = `<span class="ok">Pedido enviado. Um administrador vai aceitar ou recusar; quando aceitar, recarregue a página.</span>`;
      } catch (err) { res.innerHTML = `<span class="erro">${esc(msgErro(err))}</span>`; b.disabled = false; b.textContent = "Enviar pedido"; }
    };
  }

  f.addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "ok") return;
    e.preventDefault();
    btnOk.disabled = true; res.textContent = "Salvando…";
    try { await (await fb()).salvarMeuNome(f.elements.nome.value); location.reload(); }
    catch (err) { res.innerHTML = `<span class="erro">${esc(msgErro(err))}</span>`; }
    finally { btnOk.disabled = false; }
  });

  const sair = async () => {
    try { window.google?.accounts?.id?.disableAutoSelect(); await (await fb()).sair(); }
    finally { marcar(false); location.reload(); }
  };

  // ---------- topo da página ----------
  if (!ses.email) {
    el.innerHTML = `<button class="btn" id="btnEntrar">Entrar</button>`;
    document.getElementById("btnEntrar").onclick = abrirEntrar;
    return;
  }
  const foto = ses.foto ? `<img class="contaFoto" src="${esc(ses.foto)}" alt="" referrerpolicy="no-referrer">` : "";
  function atualizarTopo() {
    const pend = ses.pedido?.status === "pendente";
    const papel = ses.papel ? NOME_PAPEL[ses.papel] : pend ? "acesso pedido" : "pedir acesso";
    el.innerHTML = `<button class="lnk contaEu" id="btnPerfil" title="${esc(ses.email)} — ${ses.papel ? "seu nome e pedido de mais acesso" : "pedir acesso ao cronograma ou à edição"}">${foto}<span class="contaNome">${esc(ses.nome || ses.nomeGoogle || ses.email)}</span><b class="contaPapel${ses.papel ? "" : " pedir"}">${esc(papel)}</b></button>`
      + `<button class="btn" id="btnSair">Sair</button>`;
    document.getElementById("btnSair").onclick = sair;
    document.getElementById("btnPerfil").onclick = abrirPerfil;
  }
  atualizarTopo();
  // resposta nova do administrador: mostra uma vez
  const p = ses.pedido;
  if (p && p.status !== "pendente") {
    const chave = `dragagem.pedido:${ses.email}:${p.status}:${p.respondido?.toMillis?.() || ""}`;
    let visto = false; try { visto = localStorage.getItem(chave) === "1"; localStorage.setItem(chave, "1"); } catch (e) {}
    if (!visto) abrirPerfil();
  }
}
