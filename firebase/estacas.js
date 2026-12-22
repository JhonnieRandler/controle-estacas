/* Controle de estacas no Firestore (controles/estacas) — leitura ao vivo e gravação por diferença.

   controles/estacas                      resumo público: nome, schema, resumo (cronograma sem nomes nem tendência,
                                          em JSON), resumo_ref (data de referência do extrato), atualizado_em
   controles/estacas/cadastro/{seg}       { estacas: [ … ] }          cadastro das estacas do segmento   (público)
   controles/estacas/apontamentos/{seg}   { itens: { id: {…} } }      apontamentos do segmento, sem obs e equipe (público)
   controles/estacas/interno/apontamentos { itens: { id: { obs, equipe } } }   texto interno dos apontamentos (perfis com login)
   controles/estacas/interno/interferencias { obs: { id da interferência: texto } }                       (perfis com login)
   controles/estacas/campo/blocos         { blocos: { "seg|B1": { ARR, FORMA, ARMCONC } } }             (público)
   controles/estacas/campo/ensaios        { ensaios: { "PDA05": { data } } }  provas de carga da campanha (público)
   controles/estacas/campo/itens          { itens: { atividadeId: { data } } }   provas de carga         (público)
   controles/estacas/campo/interferencias { interferencias: { estacaId: [{ id, data, criadoEm }] } }  (público; a obs fica em interno)
   controles/estacas/campo/armacao        { armacao: { estacaId: { t1: data, t2: data, … } } }  tramos de armação prontos (público;
                                          grava o perfil Campo além do administrador)
   controles/estacas/campo/equipamentos   { equipamentos: { id: { nome, tipo, ativo } } }  o apontamento guarda equipamentoId (público)
   controles/estacas/planos/raiz          { dados: JSON }   plano de ação das estacas raiz      (quem vê o cronograma)
   controles/estacas/planos/ataque        { dados: JSON }   plano de ataque das metálicas       (quem vê o cronograma)
   controles/estacas/planos/ataque_rev00  { dados: JSON }   plano de ataque original (PDF REV00) (quem vê o cronograma)
   controles/estacas/cronograma/base      { dados: JSON }   associação estaca × atividades, pesos e datas  (idem)
   controles/estacas/cronograma/extrato   { dados: JSON }   extrato novo importado (substitui datas/pesos) (idem)
   controles/estacas/publicacoes/{auto}   histórico das cargas grandes (restaurar backup, cronograma base)
   controles/estacas/historico/{auto}     { em, por, porNome, tipo, acao, alvo, item, antes, depois }  uma linha por alteração,
                                          gravada na mesma operação; só acrescenta (só o administrador lê)
   controles/cronograma/cronograma/atividades   { dados: JSON }  cronograma comum do Painel Gerencial (datas e
                                          pesos de todas as atividades do P6); o app usa as suas pelo ID  (idem)

   Por que agrupado por segmento: cada pessoa que abre o painel lê ~15 documentos em vez de milhares (a cota
   gratuita do Firestore conta leituras por documento). Cada apontamento é gravado no SEU campo
   (itens.<id>), então duas pessoas lançando ao mesmo tempo no mesmo segmento não se atrapalham. */
import { db } from "../../controles/firebase/firebase-init.js";
import { refControle, refColecao, refDoc, atualizarControle, registrarPublicacao, ouvir, acompanhar } from "../../controles/firebase/controles.js";
import {
  writeBatch, FieldPath, deleteField, serverTimestamp, doc, getDocs, query, where,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

export const ID = "estacas";
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
// texto estável (campos em ordem alfabética): o Firestore devolve os campos ordenados, o app nem sempre
const est = (x) => JSON.stringify(x ?? null, (k, v) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map((k2) => [k2, v[k2]])) : v));
const json = (s) => { try { return s ? JSON.parse(s) : null; } catch (e) { console.warn("JSON inválido no Firebase", e); return null; } };
const segDe = (estacaId) => String(estacaId).split("|")[0];
const ordem = (a, b) => (a.data + (a.hi || "")).localeCompare(b.data + (b.hi || "")) || String(a.criadoEm || "").localeCompare(String(b.criadoEm || ""));

/* ---------- montagem do estado do app a partir dos documentos ---------- */
const deCadastro = (docs) => docs.flatMap((d) => d.estacas || []);
const deApontamentos = (docs) => docs.flatMap((d) => Object.values(d.itens || {})).sort(ordem);
// texto interno (só para quem tem login): sai do documento público e vai para controles/estacas/interno
const PRIV = ["obs", "equipe"];
const semPriv = (a) => a && Object.fromEntries(Object.entries(a).filter(([k]) => !PRIV.includes(k)));
const soPriv = (a) => { const o = {}; for (const k of PRIV) if (a?.[k]) o[k] = a[k]; return Object.keys(o).length ? o : null; };
const intSemObs = (m) => m && Object.fromEntries(Object.entries(m).map(([k, l]) => [k, (l || []).map((i) => semPriv(i))]));
const intObs = (m) => { const o = {}; for (const l of Object.values(m || {})) for (const i of l || []) if (i.obs) o[i.id] = i.obs; return o; };

/** Lê tudo (ao vivo) e chama aoMudar(parte) a cada mudança posterior. Resolve com o estado inicial.
    cronograma = true para quem pode ler a parte restrita (planos e cronograma completo). */
export function vigiar({ cronograma, interno }, aoMudar) {
  const partes = {}, prontos = new Set(), paradas = [];
  const fontes = [
    ["controle", (cb, erro) => ouvir(refControle(ID), (d) => cb(d.exists() ? d.data() : null), erro)],
    ["cadastro", (cb, erro) => ouvir(refColecao(ID, "cadastro"), (s) => cb(s.docs.map((d) => ({ _id: d.id, ...d.data() }))), erro)],
    ["apontamentos", (cb, erro) => ouvir(refColecao(ID, "apontamentos"), (s) => cb(s.docs.map((d) => ({ _id: d.id, ...d.data() }))), erro)],
    ["campo", (cb, erro) => ouvir(refColecao(ID, "campo"), (s) => cb(Object.fromEntries(s.docs.map((d) => [d.id, d.data()]))), erro)],
  ];
  // fiscal: só a descrição das interferências; os demais perfis com login: todo o texto interno
  if (interno === "fiscal") fontes.push(["interno", (cb, erro) => ouvir(refDoc(ID, "interno", "interferencias"), (d) => cb({ interferencias: d.exists() ? d.data() : {} }), erro)]);
  else if (interno) fontes.push(["interno", (cb, erro) => ouvir(refColecao(ID, "interno"), (s) => cb(Object.fromEntries(s.docs.map((d) => [d.id, d.data()]))), erro)]);
  if (cronograma) fontes.push(
    ["planos", (cb, erro) => ouvir(refColecao(ID, "planos"), (s) => cb(Object.fromEntries(s.docs.map((d) => [d.id, d.data()]))), erro)],
    ["cronograma", (cb, erro) => ouvir(refColecao(ID, "cronograma"), (s) => cb(Object.fromEntries(s.docs.map((d) => [d.id, d.data()]))), erro)],
    // cronograma comum publicado pelo Painel Gerencial a cada semana (datas e pesos de todas as atividades do P6)
    ["p6", (cb, erro) => ouvir(refDoc("cronograma", "cronograma", "atividades"), (d) => cb(d.exists() ? d.data() : null), erro)],
  );
  return new Promise((ok) => {
    const erros = {};
    const terminar = () => { if (prontos.size === fontes.length) ok({ ...montar(partes, cronograma), erros, parar: () => paradas.forEach((f) => f()) }); };
    for (const [nome, ligar] of fontes) {
      paradas.push(ligar((valor) => {
        partes[nome] = valor;
        if (!prontos.has(nome)) { prontos.add(nome); terminar(); return; }
        aoMudar?.(nome, montar(partes, cronograma));
      }, (e) => {
        console.warn(`Firebase (${nome}):`, e.code || e);
        erros[nome] = e; partes[nome] = null;
        if (!prontos.has(nome)) { prontos.add(nome); terminar(); }
      }));
    }
  });
}

/** Converte os documentos no formato do app (o mesmo do backup JSON). */
function montar(p, cronograma) {
  const campo = p.campo || {}, planos = p.planos || {}, cron = p.cronograma || {};
  // junta o texto interno (quem não tem login não recebe; antes da migração ele ainda vem no documento público)
  const privAp = p.interno?.apontamentos?.itens || {}, privInt = p.interno?.interferencias?.obs || {};
  const apont = deApontamentos(p.apontamentos || []).map((a) => (privAp[a.id] ? { ...a, ...privAp[a.id] } : a));
  const interf = clone(campo.interferencias?.interferencias) || {};
  for (const l of Object.values(interf)) for (const i of l || []) if (privInt[i.id]) i.obs = privInt[i.id];
  const controle = p.controle || null;
  const base = cronograma ? json(cron.base?.dados) : null;
  return {
    controle,
    temCadastro: !!(p.cadastro && p.cadastro.length),
    estado: {
      versao: 1,
      estacas: p.cadastro && p.cadastro.length ? deCadastro(p.cadastro) : null,
      apontamentos: apont,
      blocos: clone(campo.blocos?.blocos) || {},
      ensaios: clone(campo.ensaios?.ensaios) || {},
      itensGrupo: clone(campo.itens?.itens) || {},
      // interferências por estaca: {estacaId: [{id, data, obs, criadoEm}]} — encerradas pelo apontamento seguinte
      interferencias: interf,
      // equipamentos cadastrados: {id: {nome, tipo ("RAIZ" | "METALICA" | ""), ativo}}; o apontamento guarda equipamentoId
      equipamentos: clone(campo.equipamentos?.equipamentos) || {},
      // tramos de armação prontos por estaca: {estacaId: {t1: "aaaa-mm-dd", …}}
      armacao: clone(campo.armacao?.armacao) || {},
      plano: json(planos.raiz?.dados),
      planoAtaque: json(planos.ataque?.dados),
      cronoExtrato: json(cron.extrato?.dados),
      // última gravação das etapas de bloco e provas de carga (entra na "última atualização" do cabeçalho)
      campoEm: Math.max(0, ...["blocos", "itens", "interferencias", "equipamentos", "armacao", "ensaios"].map((k) => campo[k]?.atualizado_em?.toMillis?.() || 0)) || null,
    },
    // cronograma completo para quem pode; senão o resumo público (sem nomes nem tendência)
    crono: base || json(controle?.resumo),
    cronoCompleto: !!base,
    // {fonte, dataRef, campos, ativ: {id: [bi, bf, ti, tf, peso]}} — o app filtra pelas suas atividades
    p6: cronograma ? json(p.p6?.dados) : null,
    p6Em: p.p6?.em?.toMillis?.() || null,
    cronoRef: controle?.resumo_ref || null,
    planoAtaqueRev00: json(planos.ataque_rev00?.dados),
  };
}

/* ---------- gravação por diferença ---------- */
/** Guarda o último estado gravado/recebido e, a cada salvar(S), grava no Firestore só o que mudou. */
// nivel "campo": grava apontamentos, interferências, blocos e armação (o resto nem entra na conta); "admin": tudo
export function criarSync(estadoInicial, { nivel = "admin", autor = {} } = {}) {
  const soCampo = nivel !== "admin";
  let base = clone(estadoInicial);

  function operacoes(S) {
    const ops = [], docsTocados = new Set();
    const toca = (ref) => { const k = ref.path; if (!docsTocados.has(k)) { docsTocados.add(k); ops.push((b) => b.set(ref, {}, { merge: true })); } };
    const campo = (ref, ...caminho) => new FieldPath(...caminho);
    // histórico: uma linha por alteração, na mesma gravação (antes/depois em JSON)
    const js = (x) => (x == null ? null : JSON.stringify(x));
    const log = (tipo, acao, alvo, item, antes, depois) => ops.push((b) => b.set(doc(refColecao(ID, "historico")), {
      em: serverTimestamp(), por: autor.email || null, porNome: autor.nome || null, tipo, acao, alvo: alvo ?? null, item: item ?? null,
      antes: js(antes), depois: js(depois) }));
    const acaoDe = (n, v) => (v === undefined || v === null ? "criar" : n === undefined || n === null ? "excluir" : "alterar");

    // blocos das raiz e provas de carga: cada chave no seu campo
    const porChave = (docId, nomeCampo, novo, velho, tipo = nomeCampo, logNovo = novo, logVelho = velho) => {
      const ref = refDoc(ID, "campo", docId);
      let mudou = false;
      for (const k of new Set([...Object.keys(novo || {}), ...Object.keys(velho || {})])) {
        const n = novo?.[k], v = velho?.[k];
        if (est(n) === est(v)) continue;
        if (!mudou) { mudou = true; toca(ref); ops.push((b) => b.set(ref, { atualizado_em: serverTimestamp() }, { merge: true })); }
        ops.push((b) => b.update(ref, campo(ref, nomeCampo, k), n === undefined ? deleteField() : clone(n)));
        log(tipo, acaoDe(logNovo?.[k], logVelho?.[k]), k, null, logVelho?.[k], logNovo?.[k]);
      }
    };
    porChave("armacao", "armacao", S.armacao, base.armacao);

    // apontamentos: a parte pública no documento do segmento (itens.<id>) e obs/equipe em interno/apontamentos
    const mapa = (l) => new Map((l || []).map((a) => [a.id, a]));
    const na = mapa(S.apontamentos), va = mapa(base.apontamentos);
    const refInt = refDoc(ID, "interno", "apontamentos");
    for (const [id, a] of na) {
      const v = va.get(id);
      if (est(a) !== est(v)) log("apontamento", v ? "alterar" : "criar", a.estacaId, id, v, a);
      if (est(semPriv(a)) !== est(semPriv(v))) {
        const ref = refDoc(ID, "apontamentos", segDe(a.estacaId)); toca(ref);
        ops.push((b) => b.update(ref, campo(ref, "itens", id), clone(semPriv(a))));
      }
      if (est(soPriv(a)) !== est(soPriv(v))) { toca(refInt); ops.push((b) => b.update(refInt, campo(refInt, "itens", id), soPriv(a) ? clone(soPriv(a)) : deleteField())); }
    }
    for (const [id, a] of va) if (!na.has(id)) {
      log("apontamento", "excluir", a.estacaId, id, a, null);
      const ref = refDoc(ID, "apontamentos", segDe(a.estacaId)); toca(ref);
      ops.push((b) => b.update(ref, campo(ref, "itens", id), deleteField()));
      if (soPriv(a)) { toca(refInt); ops.push((b) => b.update(refInt, campo(refInt, "itens", id), deleteField())); }
    }

    porChave("blocos", "blocos", S.blocos, base.blocos);
    porChave("ensaios", "ensaios", S.ensaios, base.ensaios, "ensaio");
    porChave("interferencias", "interferencias", intSemObs(S.interferencias), intSemObs(base.interferencias), "interferencia", S.interferencias, base.interferencias);
    { // obs das interferências: interno/interferencias, campo obs.<id>
      const n = intObs(S.interferencias), v = intObs(base.interferencias), ref = refDoc(ID, "interno", "interferencias");
      for (const k of new Set([...Object.keys(n), ...Object.keys(v)])) if (n[k] !== v[k]) { toca(ref); ops.push((b) => b.update(ref, campo(ref, "obs", k), n[k] ?? deleteField())); }
    }
    if (soCampo) return ops;

    // cadastro: um documento por segmento, regravado inteiro quando muda
    const porSeg = (lista) => { const m = new Map(); for (const e of lista || []) (m.get(e.segmento) || m.set(e.segmento, []).get(e.segmento)).push(e); return m; };
    const novoCad = porSeg(S.estacas), velhoCad = porSeg(base.estacas);
    for (const [sg, l] of novoCad) if (est(l) !== est(velhoCad.get(sg))) {
      ops.push((b) => b.set(refDoc(ID, "cadastro", sg), { estacas: l, atualizado_em: serverTimestamp() }));
      log("cadastro", velhoCad.has(sg) ? "alterar" : "criar", sg, null, null, null);
    }
    for (const sg of velhoCad.keys()) if (!novoCad.has(sg)) ops.push((b) => b.delete(refDoc(ID, "cadastro", sg)));

    porChave("itens", "itens", S.itensGrupo, base.itensGrupo);
    porChave("equipamentos", "equipamentos", S.equipamentos, base.equipamentos);

    // planos e extrato do cronograma: documento inteiro (JSON), apagado quando some
    const inteiro = (col, doc_, novo, velho) => {
      if (est(novo) === est(velho)) return;
      const ref = refDoc(ID, col, doc_);
      ops.push((b) => (novo == null ? b.delete(ref) : b.set(ref, { dados: JSON.stringify(novo), atualizado_em: serverTimestamp() })));
      log(col === "planos" ? "plano" : "cronograma", acaoDe(novo, velho), doc_, null, null, null);
    };
    inteiro("planos", "raiz", S.plano, base.plano);
    inteiro("planos", "ataque", S.planoAtaque, base.planoAtaque);
    inteiro("cronograma", "extrato", S.cronoExtrato, base.cronoExtrato);
    return ops;
  }

  // A diferença e a nova referência saem na hora da chamada: se esperassem a gravação anterior, uma atualização
  // recebida nesse meio-tempo apagaria da memória o que ainda não foi enviado. O Firestore envia os lotes em ordem.
  async function gravar(S) {
    const ops = operacoes(S);
    if (!ops.length) return 0;
    const alvo = clone({ estacas: S.estacas, apontamentos: S.apontamentos, blocos: S.blocos, ensaios: S.ensaios, itensGrupo: S.itensGrupo,
      interferencias: S.interferencias, equipamentos: S.equipamentos, armacao: S.armacao,
      plano: S.plano, planoAtaque: S.planoAtaque, cronoExtrato: S.cronoExtrato });
    // lotes de até 450 operações (limite do Firestore: 500); as "set merge" de criação vêm antes das "update"
    const envios = [];
    for (let i = 0; i < ops.length; i += 450) {
      const b = writeBatch(db);
      ops.slice(i, i + 450).forEach((f) => f(b));
      envios.push(b.commit());
    }
    // campo: só o que ele grava passa a ser a referência (o resto não foi gravado)
    if (soCampo) for (const k of ["armacao", "apontamentos", "blocos", "interferencias", "ensaios"]) base[k] = alvo[k];
    else base = alvo;
    await Promise.all(envios);      // recusado: o Firestore desfaz e o ouvinte devolve o estado do servidor (receber)
    if (soCampo) return ops.length;
    await atualizarControle(ID, { nome: "Controle de estacas", schema: 1 });
    return ops.length;
  }

  return {
    /** Uma vez, pelo administrador: tira obs e equipe dos documentos públicos e grava em interno. */
    async migrarInterno(S) {
      const ops = [];
      for (const a of S.apontamentos || []) {
        const ref = refDoc(ID, "apontamentos", segDe(a.estacaId));
        ops.push((b) => b.update(ref, new FieldPath("itens", a.id), clone(semPriv(a))));
        if (soPriv(a)) ops.push((b) => b.set(refDoc(ID, "interno", "apontamentos"), { itens: { [a.id]: soPriv(a) } }, { merge: true }));
      }
      ops.push((b) => b.set(refDoc(ID, "campo", "interferencias"), { interferencias: intSemObs(S.interferencias || {}) }, { merge: true }));
      const o = intObs(S.interferencias);
      if (Object.keys(o).length) ops.push((b) => b.set(refDoc(ID, "interno", "interferencias"), { obs: o }, { merge: true }));
      for (let i = 0; i < ops.length; i += 450) { const b = writeBatch(db); ops.slice(i, i + 450).forEach((f) => f(b)); await b.commit(); }
      return ops.length;
    },
    /** Grava as diferenças em relação ao último estado gravado ou recebido. */
    salvar(S) { return acompanhar(gravar(S)); },
    /** Alguém mudou o banco: atualiza a referência para não desfazer a mudança na próxima gravação. */
    receber(parte) { for (const k of Object.keys(parte)) base[k] = clone(parte[k]); },
  };
}

/* ---------- cronograma ---------- */
/** Versão pública do cronograma: só o necessário para o avanço ponderado e o previsto da baseline
    (pesos e datas da baseline). Sem nomes de atividades, sem tendência. */
/** Histórico de uma estaca (ou bloco/chave), do mais novo para o mais antigo. Só o administrador consegue ler. */
export async function historicoDe(alvo) {
  const s = await getDocs(query(refColecao(ID, "historico"), where("alvo", "==", alvo)));
  return s.docs.map((d) => ({ id: d.id, ...d.data(), em: d.data().em?.toDate?.() || null }))
    .sort((a, b) => (b.em || 0) - (a.em || 0));
}
/** Uma vez, pelo administrador: linhas de histórico "criar" para o que já existia (autor atribuído). */
export async function migrarAutores(linhas) {
  for (let i = 0; i < linhas.length; i += 450) {
    const b = writeBatch(db);
    for (const l of linhas.slice(i, i + 450)) b.set(doc(refColecao(ID, "historico")), { em: serverTimestamp(), migracao: true, acao: "criar", item: null, antes: null, ...l,
      depois: l.depois == null ? null : JSON.stringify(l.depois) });
    await b.commit();
  }
  return linhas.length;
}

export function resumoPublico(crono) {
  // cp: curva diária da linha de base no P6 (a da tendência continua restrita)
  const ativ = (o, comIni) => o && ({ id: o.id, peso: o.peso, bl_fim: o.bl_fim, ...(comIni ? { bl_ini: o.bl_ini } : {}), ...(o.cp ? { cp: o.cp } : {}) });
  return {
    publico: true,
    grupos: (crono?.grupos || []).map((g) => ({
      grupo: g.grupo, categoria: g.categoria, peso_total: g.peso_total, peso_original: g.peso_original,
      estacas: g.estacas, bl_ini: g.bl_ini, bl_fim: g.bl_fim,
      arrasamento: ativ(g.arrasamento, true),
      execucao: g.execucao ? { id: g.execucao.id, bl_ini: g.execucao.bl_ini, bl_fim: g.execucao.bl_fim, ...(g.execucao.cp ? { cp: g.execucao.cp } : {}) } : null,
      extras: (g.extras || []).map((x) => ({ ...ativ(x), nome: /prova/i.test(x.nome || "") ? "Prova de carga" : "Cura do concreto do bloco" })),
      ...(g.etapas ? { etapas: g.etapas.map((e) => ({ id: e.id, chave: e.chave, peso: e.peso, bl_ini: e.bl_ini, bl_fim: e.bl_fim, ...(e.cp ? { cp: e.cp } : {}) })) } : {}),
    })),
  };
}
/** Grava o resumo público se ele mudou (chamado por quem edita, com o cronograma já com o extrato aplicado). */
export async function publicarResumoSePreciso(controle, crono, ref) {
  const novo = JSON.stringify(resumoPublico(crono));
  if (controle?.resumo === novo && controle?.resumo_ref === ref) return false;
  await atualizarControle(ID, { nome: "Controle de estacas", schema: 1, resumo: novo, resumo_ref: ref || null });
  return true;
}
/** Publica o cronograma base (associação estaca × atividades). */
export async function publicarCronogramaBase(crono, fonte) {
  const b = writeBatch(db);
  b.set(refDoc(ID, "cronograma", "base"), { dados: JSON.stringify(crono), fonte: fonte || null, atualizado_em: serverTimestamp() });
  await b.commit();
  await registrarPublicacao(ID, { tipo: "cronograma base", quantidade: crono?.grupos?.length || 0, arquivos: [fonte || null] });
}
/** Plano de ataque original (PDF REV00), para o botão "Restaurar plano do PDF". */
export async function publicarAtaqueRev00(plano) {
  const b = writeBatch(db);
  b.set(refDoc(ID, "planos", "ataque_rev00"), { dados: JSON.stringify(plano), atualizado_em: serverTimestamp() });
  await b.commit();
}
export const registrar = (dados) => registrarPublicacao(ID, dados);
