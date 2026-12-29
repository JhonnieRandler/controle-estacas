# Controle de Estacas

Acompanhamento da execução das estacas da laje estaqueada do Terminal de Contêineres (Salvador): estacas
raiz Ø410 e escavadas (camisa metálica) Ø1016 / Ø1219, nos segmentos 01A, 01B, 02, 03 e Expansão da laje (04).

Página única, sem build. Dados no **Firebase** (projeto `otws-csd`, Cloud Firestore), o mesmo do
[Controle de Dragagem](https://jhonnierandler.github.io/controle-dragagem/): mesmos usuários, mesma lista
de acessos e o **mesmo login** — quem entrou num controle já está logado no outro, porque os dois ficam no
mesmo endereço (`jhonnierandler.github.io`).

Endereço: **https://jhonnierandler.github.io/controle-estacas/**

## Abas

| Aba | Quem vê | O quê |
|---|---|---|
| Painel | todos | avanço físico ponderado pelo cronograma, planta (zoom e giro), avanço por segmento, disciplina e etapa, produtividade, **modo relatório** (folha 16:9 em PNG/PDF) |
| Programação semanal | quem vê o cronograma | estacas por semana: baseline, tendência, plano de ação e realizado |
| Simulação | quem vê o cronograma | animação da ordem de execução (cronograma × plano de ataque, com projeção pela produtividade) |
| 3D | todos | estacas em 3D |
| Estacas | todos | cadastro e situação de cada estaca; blocos das estacas raiz; provas de carga |
| Apontamentos | todos (lança: editor) | apontamentos de campo por estaca e etapa |
| Dados / Exportar | todos (importa: editor) | Excel para o Power BI, backup, importação de cadastro e planos; cronograma em uso (vem do Painel Gerencial) |

## Acessos

São os mesmos do Controle de Dragagem (coleção `acessos/{e-mail}`, gerenciada na aba **Acessos** de lá):

| papel | aqui |
|---|---|
| (sem login / sem papel) | Painel, 3D, Estacas, Apontamentos e relatório — sem tendência do cronograma |
| `cronograma` | + tendência, planos, Programação semanal e Simulação |
| `editor` | + lança apontamentos, datas dos blocos e importa arquivos |
| `admin` | idem (e gerencia acessos no Controle de Dragagem) |

A página só esconde o que cada um não pode usar; **quem protege os dados são as regras**
(`firebase/firestore.rules` do repositório `controles`, as mesmas para todos).

## Organização

```
index.html            página (abas e diálogos)
css/app.css           estilos só deste controle (cores e peças comuns: ../controles/css)
js/iniciar.js         carregador: login, modo de acesso, dados do Firebase ao vivo, depois o app
js/app.js             lógica do app (cálculos, planta, 3D, simulação, relatório, exportação)
js/lancar.js          apontamentos: aba, formulário de lançamento, bloco da ficha e "Colar mensagem"
js/tramos.js          armação: aba e janela dos tramos montados (com comprimento real)
../controles/js/celular.js  uso no celular (comum aos controles): abas embaixo, filtros, cartões; aqui só se diz quais tabelas
js/dados/cadastro.js  cadastro original das estacas (usado só enquanto o Firebase não tem cadastro)
firebase/
  estacas.js          dados deste controle: leitura ao vivo e gravação só do que mudou
ferramentas/testar_gravacao.mjs   teste da gravação e da escuta: node ferramentas/testar_gravacao.mjs
ferramentas/testar_avanco.mjs     teste do avanço físico (pesos do cronograma): node ferramentas/testar_avanco.mjs
ferramentas/testar_lancar.mjs     teste dos apontamentos (números, dias seguidos, desfazer, mensagens): node ferramentas/testar_lancar.mjs
ferramentas/testar_tramos.mjs     teste dos tramos e das etapas do bloco: node ferramentas/testar_tramos.mjs
../controles/         login, Firebase, regras, leitor de Excel e visual comuns a todos os sites (repositório controles)
```

## Dados no Firestore

```
controles/estacas                       resumo público: cronograma sem nomes nem tendência (resumo, resumo_ref)
  cadastro/{segmento}                   { estacas: [...] }                      público
  apontamentos/{segmento}               { itens: { id: {...} } }                público
  campo/blocos                          { blocos: { "01A|B1": {ARR, FORMA, ARMCONC} } }   público
  campo/itens                           { itens: { atividade: {data} } }  provas de carga   público
  planos/raiz | ataque | ataque_rev00   { dados: JSON }                          quem vê o cronograma
  cronograma/base | extrato             { dados: JSON }                          quem vê o cronograma
  publicacoes/{auto}                    histórico das cargas grandes             editores
controles/cronograma/cronograma/atividades   P6 da semana (datas e pesos de todas as atividades),
                                        publicado pelo Painel Gerencial          quem vê o cronograma
```

**Cronograma da semana:** o Painel Gerencial, ao fechar a semana, publica datas e pesos (recurso ponderador) de
todas as atividades do P6. Este controle usa só as suas, pelo Activity ID, no lugar de um extrato importado.
Não há mais importação de extrato aqui. Previstos, tendências e a distribuição das estacas no tempo seguem as curvas
diárias do recurso ponderador no P6 (acumulado até a data / total de cada atividade).

Agrupado por segmento para cada visita ler ~15 documentos (a cota gratuita conta leituras por documento).
Cada apontamento é gravado no seu próprio campo (`itens.<id>`): duas pessoas lançando ao mesmo tempo não se
atrapalham, e todos recebem a mudança na hora.

**O cronograma não fica em arquivo público.** Nomes das atividades, tendência e planos ficam só no
Firestore (restritos). Quem edita mantém automaticamente o resumo público (`controles/estacas.resumo`), com
só o necessário para o avanço ponderado e o previsto da baseline.

## Carga inicial (uma vez, por um editor)

1. Publique as regras: Firebase › Firestore Database › Regras › cole `controles/firebase/firestore.rules` › Publicar.
2. Abra a página, entre com a conta Google (editor) e vá em **Dados / Exportar**:
   1. **Cronograma base** › *Publicar cronograma base* › `cronograma_base_estacas.json` (pasta de dados da obra);
   2. **Backup** › *Restaurar backup no Firebase* › o backup JSON mais recente do app antigo.
3. A página recarrega; o resumo público do cronograma é gravado sozinho.

## Rodar localmente

```
cd C:\Projetos\Avanco
python -m http.server 8765
```

Abra `http://localhost:8765/estacas/` (o login exige `http://localhost:8765`, que está autorizado no Google
Cloud; arquivo aberto direto do disco não faz login).

## Publicar alterações

Os arquivos são carregados com `?v=<versão>` (importmap e `<script>` no `index.html`). Ao publicar uma
alteração, troque a versão em todos os lugares do `index.html`, senão os navegadores usam a cópia em cache.
