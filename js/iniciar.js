/* Carregador da página (index.html).
   1. lê a sessão de login (mesma conta e mesma lista de acessos do Controle de Dragagem);
   2. pelo perfil escolhe o modo:
        leitura     público (sem login ou sem acesso): Painel e relatório, sem a tendência
        fiscal      + Estacas e Apontamentos (medidas e interferências), sem planejamento nem texto interno
        campo       + Estacas, Apontamentos e Armação; lança o que estiver marcado (estacas e/ou armação)
        cronograma  gestão: vê tudo (tendência, planejamento, observações), sem gravar
        edicao      administrador: tudo e grava
   3. lê os dados do Firebase (controles/estacas) — a parte restrita só para quem pode —, carrega o app
      e passa a receber ao vivo o que os outros lançarem.
   O modo só decide o que aparece: as regras do Firestore recusam no servidor qualquer leitura ou gravação
   sem o papel certo, mesmo que alguém altere a página. */
import { lerSessao, script, carregarXLSX, carregar3D } from "../../controles/js/sessao.js";
import "../../controles/js/teclado.js";
import "../../controles/js/relatorio.js";
import { ligarPdf } from "../../controles/js/imprimir.js";
import { celular } from "../../controles/js/celular.js";
import { alturaPlanta, ligarGestos } from "../../controles/js/gestos.js";
import { montar as montarConta } from "../../controles/js/conta.js";
import { avisarProjetos, desenhosDe, situacaoTipos, SIT_PROJ } from "../../controles/js/projetos.js";

const V = new URL(import.meta.url).searchParams.get("v");            // versão (ver importmap no HTML)
const comV = (u) => (V ? `${u}?v=${V}` : u);
// mensagem sob o esqueleto (js/esqueleto.js); em caso de erro, troca o esqueleto por um aviso
const aviso = (msg) => { const el = document.getElementById("sk-texto"); if (el) el.textContent = msg; };
const erroNaTela = (msg) => {
  const el = document.getElementById("carregando"); if (!el) return;
  el.hidden = false;
  el.innerHTML = "<div class=\"sk-erro\"></div>";
  el.firstChild.textContent = msg;
};

async function iniciar() {
  const ses = await lerSessao();
  // papel já normalizado em firebase/conta.js (os nomes antigos viram admin, gestao ou campo)
  const edicao = ses.papel === "admin", verCron = edicao || ses.papel === "gestao", campo = ses.papel === "campo", fiscal = ses.papel === "fiscal";
  document.body.dataset.modo = edicao ? "edicao" : verCron ? "cronograma" : campo ? "campo" : fiscal ? "fiscal" : "leitura";
  // o que lança (o administrador, tudo; o Campo, o que estiver marcado no acesso)
  const pode = edicao ? ["estacas", "armacao", "concretagem"] : campo ? (ses.pode || []) : [];
  document.body.dataset.lancaEst = pode.includes("estacas") ? "1" : "";
  document.body.dataset.lancaArm = pode.includes("armacao") ? "1" : "";
  document.body.dataset.lancaConc = pode.includes("concretagem") ? "1" : "";
  window.SESSAO = ses;

  aviso("Carregando dados…");
  const E = await import("../firebase/estacas.js");
  let aoMudar = null; const perdidas = new Map();      // o que mudar enquanto o app carrega é aplicado depois
  const dados = await E.vigiar({ cronograma: verCron, interno: fiscal ? "fiscal" : !!ses.papel }, (parte, d) => (aoMudar ? aoMudar(parte, d) : perdidas.set(parte, d)));
  window.FB_DADOS = dados;
  window.FB = { E, edicao, verCron };
  if (edicao || campo) window.FB_SYNC = E.criarSync(dados.estado, { nivel: edicao ? "admin" : "campo", autor: { email: ses.email, nome: ses.nome || ses.nomeGoogle || null } });

  await script(comV("js/dados/cadastro.js"));
  await script(comV("js/dados/fundo.js"));
  await script(comV("js/dados/projetos.js"));
  window.SIT_PROJ = SIT_PROJ;
  Object.assign(window, { carregarXLSX, carregar3D });       // js/app.js não é módulo
  window.alturaPlanta = alturaPlanta; window.ligarGestos = ligarGestos;          // js/app.js é script comum, não módulo
  await script(comV("js/app.js"));
  await script(comV("js/lancar.js"));
  await script(comV("js/tramos.js"));
  ligarPdf({ titulo: "Controle de Estacas · Painel", ao: "#b-relatorio", tela: "#tab-painel", antes: () => window.enquadrarPlanta(false) });   // a planta segue a largura da folha
  celular({ abas: ["painel", "arm", "estacas", "lanc"], tabelas: { "#t-estacas": null, "#t-blocos": 0, "#t-ensaios": 0, "#t-itens": 2, "#t-ataque": 0, "#eq-lista": 0, "#dlg-b table.vx-tab:not(.junta)": 0 } });
  { const c = document.getElementById("carregando"); c.classList.add("sai"); setTimeout(() => (c.hidden = true), 400); }   // esmaece sobre a página que entra
  document.body.classList.add("pronto");          // a página entra com um fade, como na dragagem

  // alguém gravou no banco: atualiza a tela sem recarregar
  aoMudar = (parte, d) => {
    const mapa = { cadastro: ["estacas"], apontamentos: ["apontamentos"], interno: ["apontamentos", "interferencias"], campo: ["blocos", "itensGrupo", "interferencias", "equipamentos", "armacao", "ensaios", "campoEm"],
      planos: ["plano", "planoAtaque"], cronograma: ["cronoExtrato"] }[parte];
    if (!mapa) return;                     // resumo do controle: só muda com o cronograma (recarregar)
    const novo = {};
    for (const k of mapa) novo[k] = k === "estacas" ? (d.estado.estacas || undefined) : d.estado[k];
    if (novo.estacas === undefined) delete novo.estacas;
    window.FB_SYNC?.receber(novo);
    window.aoAtualizarDados?.(novo);
  };
  perdidas.forEach((d, parte) => aoMudar(parte, d));

  // cores da planta por projeto: quem tem acesso aprovado
  if (ses.papel) E.ouvirCores((c) => { window.FB.cores = c; window.aoProjetos?.(); }, (e) => console.warn("Firebase (projetos):", e.code || e));
  // gestão e administradores: desenho com revisão nova (estaqueamento, memória, armação e forma dos blocos) e, na vista da estaca, a situação de cada um
  if (verCron) {
    const usados = [...(dados.estado.estacas || []).map((e) => [e.segmento, e.documento]),
      ...window.ESTACAS_PROJ.tramos.map((t) => [`armação ${t.seg}`, `WS-F3-CON-ENG-GEN-CIV-${t.doc}`]), ["forma dos blocos B1 a B6", "WS-F3-CON-ENG-GEN-CIV-DWG-00046-A"]];
    avisarProjetos(document.getElementById("proj-aviso"), usados.flatMap(([onde, t]) => desenhosDe(t).map((d) => ({ ...d, onde })))).then((c) => {
      if (c) { window.FB.projetos = situacaoTipos(window.ESTACAS_PROJ.liberacao, c.docs); window.aoProjetos?.(); }
    });
  }

  carregar3D().catch((e) => console.warn(e));                // adianta a vista 3D, com a página já aberta
  montarConta(ses);
}

iniciar().catch((e) => {
  console.error(e);
  erroNaTela("Erro ao abrir: " + String(e.message || e) + ". Recarregue a página; se continuar, avise o administrador.");
});
