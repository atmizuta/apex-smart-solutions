# Reunião semanal de pedidos (§194) — design

Data: 08/12/2026 · Pedido do Rafael · Seção reservada: **§194** (conferir de novo depois do `git fetch oficial` antes de gravar no REGRAS)
Base: passagens e anotações do NEO gravadas pela §166 (`2026-11-24-movimentacoes-pedidos-design.md`) e exportadas pela §193.

## 1. Objetivo

Toda segunda-feira o Rafael e o Guilherme passam, um por um, os pedidos **cadastrados na semana anterior**
(ex.: 30/11 a 05/12), separados como na Visão Geral (Venda perdida, Devolvido, Em andamento, Ganho), para
decidir o que dá para reverter e vender de novo. Hoje isso é feito olhando o NEO pedido a pedido.

A aba nova serve para essa reunião:

1. mostrar os pedidos da semana nos 4 blocos, com o **histórico de movimentação** de cada um (gaveta que já existe, §166/§193);
2. separar os devolvidos em **filas pelo motivo** escrito pelo back office. A maior é **inadimplência / linha não encontrada**;
3. deixar o admin **marcar cada pedido com uma cor e uma observação** (a decisão da reunião), com legenda de cores **editável**;
4. deixar o **supervisor ver** os pedidos marcados da operação dele e **responder** o que fez, sem mudar a cor.

**Sucesso na reunião de 14/12:** abrir a semana 07/12–12/12, passar todos os pedidos sem abrir o NEO, sair com cada
devolvido e perdido marcado, e com a legenda de cores descrita pelos dois.

## 2. Dados da semana 30/11–05/12 (base do desenho)

- 173 pedidos cadastrados, todos com passagens em `pedido_movimentacoes` e anotações em `pedido_anotacoes`.
- 59 pedidos devolvidos (81 devoluções). 33 devoluções ficaram mais de 24 h; 21 estavam paradas há mais de 24 h em 07/12.
- Filas por palavra-chave no texto do back office (59 devolvidos): inadimplência/linha não encontrada **22** (15 ainda
  devolvidos), documento/cadastro 11, crédito 9, biometria 6, antifraude 1, sem motivo claro 10.
- Os links `lvs.serasa.com.br/...` nas anotações são o link de biometria (prova de vida), não motivo de devolução.

## 3. Fora do escopo desta versão

- **Regra 24 h / 4 h** (devolvido há mais de 24 h vira tarefa do supervisor; sem resposta em 4 h sobe para o admin): fica
  para a **fase 2** (seção 11). A fase 1 já guarda data e hora de cada resposta do supervisor, para a fase 2 medir o prazo
  sem mudar o banco. O Guilherme pediu para não exagerar porque o sistema vai migrar.
- Nada de API nova do NEO nem sync novo: tudo sai do que a §166/§193 já grava.
- Tarefas automáticas, notificações e WhatsApp.
- Consultor: não vê a aba nesta versão (ver seção 10).

## 4. A aba

- **Nome:** "Reunião semanal". Botão `data-tab` no `nav#tabsNav`, no grupo de gestão. Visível para **admin e supervisor**.
- **Semana:** seletor de segunda a sábado pela **data de cadastro** em horário de SP. O padrão é a semana anterior à atual,
  com setas ‹ › para andar entre semanas.
- **Topo:** 4 cartões (`.kpiGrid`) com a contagem de pedidos por bloco. Clicar filtra a lista.
- **Blocos:** mesma regra do Dashboard (§16.2), reaproveitando a constante que já existe no template. A etapa usada é a **atual** do pedido:
  - Ganho = CONCLUIDO, ENTREGA, FATURAMENTO, PORTABILIDADE EM ANDAMENTO, VALIDAÇÃO ESIM;
  - Perdida = VENDA PERDIDA;
  - Devolvido = DEVOLVIDO;
  - Em andamento = o resto.
- **Filas** (só no bloco Devolvido): pílulas (`.filterPill`) com contagem, uma por fila da seção 5 que tenha pedido,
  mais "Sem motivo claro".
- **Lista** (`table.tbl`, uma linha por **pedido**, não por item):
  - nº do pedido (abre a gaveta), cliente, consultor, etapa atual e há quantas horas está nela;
  - fila (só devolvido) ou categoria da VP (só perdida);
  - último texto do back office, cortado com o texto inteiro no `title`;
  - **cor atual**, com o nome da cor e a observação;
  - última resposta do supervisor, com data.
- **Filtros extras:** "Sem cor", "Marcados sem resposta do supervisor" e uma cor específica.
- **Ordem:** dentro de cada bloco, primeiro os sem cor e depois por horas parado (maior primeiro).
- **Excel:** botão de exportar reaproveitando `movExportLote` (§193), com as colunas da aba mais cor, observação e resposta.

## 5. Filas automáticas (motivo da devolução)

- **Texto analisado:** **todas** as anotações do pedido (`pedido_anotacoes.status` + `descricao` + `texto`), sem os links.
  Medido em 08/12: limitar às anotações posteriores à última devolução subia "sem motivo" de 2 para 23, porque o back
  office costuma escrever o motivo um pouco **antes** de mover o pedido. O link `lvs.serasa.com.br` é a biometria e é removido.
- **Regras numa tabela** `reuniao_filas` (`id`, `nome`, `ordem`, `padrao` regex case-insensitive, `ativo`). Vale a primeira
  regra que casar, pela `ordem`. Nenhuma casou = "Sem motivo claro". Acrescentar palavra é um `update` no banco, sem
  mexer no painel.
- **Carga inicial** (refinada em 08/12 nos 67 devolvidos da semana 30/11–05/12; só 2 ficaram sem motivo):
  1. Inadimplência / linha não encontrada: `inadimpl|fatura em aberto|fatura pendente|d[eé]bitos? em aberto|linhas? n[aã]o (foi|foram) encontrad|n[aã]o (foi|foram) encontrad[oa]s? linhas?|\d - ?n[aã]o foi encontrad|n[aã]o tem (nem uma )?linhas?|fideliz` (24)
  2. Antifraude: `antifraude` (1)
  3. Crédito: `cr[eé]dito|cota[cç][aã]o em aberto` (10)
  4. Biometria: `biometria|limite de tentativas` (13)
  5. Documento / cadastro: `inapt|baixad|contrato social|titular|n[uú]mero que ser|\mddd\M|endere[cç]o|\mcpf\M|erro de cadastro` (8). Não usar só `cadastro`: "Cadastro atividade" é texto automático do NEO.
  6. Portabilidade: `portabilidade|port-in|\mportar\M` (3)
  7. Plano / aparelho: `alterar o plano|exclusivo d[eo]|venda de aparelho|possibilidade de venda` (2)
  8. Duplicado / já é cliente: `duplicad|j[aá] consta|j[aá] tem o chip` (1)
  9. Cliente desistiu: `desist` (2)
  10. Concorrência / outro contrato: `instala[cç]|cancelar|concorr` (1)
- **Fila ≠ cor.** A fila diz **por que** o pedido travou e é automática. A cor é a **decisão** da reunião e é manual.

## 6. Cores (legenda editável)

- **Tabela** `reuniao_cores`: `id`, `nome`, `tom`, `descricao`, `ordem`, `ativo`.
- **`tom`** vem de uma **paleta fechada** mapeada para variáveis CSS que já existem (regra do design: nada de hex). Por exemplo
  vermelho → `--c-bordo`, verde → `--st-ganho`, cinza → `--muted`. O plano confere as variáveis de laranja e amarelo no `<style>`.
  Se não houver, usa os tons de status que já existem (âmbar de "em andamento").
- **Carga inicial:**
  - 🔴 "Perdido", com a descrição "Não tem mais o que fazer" (exemplo do Rafael);
  - 🟠, 🟡, 🟢 e ⚪, com **nome provisório e descrição em branco**, para preencher na reunião de 14/12.
- **"Editar legenda"** (só admin): modal (`.overlay`/`.modal`) para criar, renomear, descrever, reordenar e desativar.
  Cor em uso não se apaga, só se desativa: as marcações antigas continuam com o nome dela.
- **Legenda sempre visível** no topo da aba (nome + descrição de cada cor ativa), para o supervisor entender a cor.

## 7. Marcação e resposta

- **Marcar** (só admin): na gaveta do pedido (clique no número na lista), escolher a cor e escrever uma observação de até 300 caracteres.
  - Tabela `reuniao_marcacoes` (`id`, `numero_pedido`, `cor_id`, `obs`, `marcado_por`, `marcado_em`).
  - **Toda marcação é uma linha nova.** A cor atual é a mais recente, e o histórico mostra a evolução entre reuniões.
- **Responder** (supervisor e admin, só pedido que `pedido_pode_ver` libera): texto de até 500 caracteres.
  - Tabela `reuniao_respostas` (`id`, `numero_pedido`, `texto`, `por`, `em`). Não muda a cor.
  - "Marcado sem resposta" = existe marcação e não existe resposta com `em` posterior à última marcação.
- **Gaveta** (§166) ganha o bloco **"Reunião"**: cor atual, histórico de cores (quem, quando, observação), respostas do
  supervisor, e os controles de marcar (admin) ou responder (supervisor). Vem de uma RPC própria (`reuniao_pedido`),
  chamada em paralelo com `pedido_linha_do_tempo`, que **não é alterada**. O consultor não chama essa RPC nem vê o bloco.
  - A gaveta abre de vários lugares (§193). Então a cor aparece em qualquer lugar que abra o pedido.

## 8. Banco

- **Tabelas novas:** `reuniao_filas`, `reuniao_cores`, `reuniao_marcacoes`, `reuniao_respostas`.
  - RLS ligada, sem policy de acesso direto. Tudo passa por RPC `security definer`, só para `authenticated`, como na §166/§193.
  - Índice em `reuniao_marcacoes (numero_pedido, marcado_em desc)` e em `reuniao_respostas (numero_pedido, em desc)`.
- **RPCs:**
  - `reuniao_semana(p_inicio date) returns jsonb`: pedidos cadastrados de `p_inicio` a `p_inicio + 5` (SP), filtrados por
    `mp_escopo()`. Admin vê todos; supervisor, a operação dele; consultor recebe `sem permissão`. Para cada pedido:
    cabeçalho (cliente, consultor, etapa atual, entrou na etapa em), bloco, fila, categoria VP, último texto do back
    office, cor atual + obs, última resposta. Uma chamada só, porque a semana tem cerca de 180 pedidos.
  - `reuniao_marcar(p_numero text, p_cor int, p_obs text)`: só admin.
  - `reuniao_responder(p_numero text, p_texto text)`: admin ou supervisor com `pedido_pode_ver(p_numero)`.
  - `reuniao_cores_salvar(p_cores jsonb)`: só admin; insere e atualiza a legenda inteira.
  - `reuniao_pedido(p_numero text)`: cores, histórico de marcações, respostas, `pode_marcar` (admin), `pode_responder`
    (admin/supervisor). Exige `pedido_pode_ver`; devolve `null` para consultor. Em vez de mexer em `pedido_linha_do_tempo`,
    que já foi recriada pela §166 e pela §170: um `create or replace` a partir de uma cópia velha apagaria campos.
  - `reuniao_fila_de(p_numero text)`: interna (sem grant), usada por `reuniao_semana`.
- **Migration:** `supabase/migrations/20261208120000_reuniao_semanal.sql`; conferir que não colide com outra migration (já
  aconteceu na §193). Aplicar via `execute_sql` com begin/commit (o `apply_migration` falha neste
  conector) e **só com ok do Rafael**. Banco de produção.

## 9. Testes e verificação

- `supabase/tests/reuniao_semanal_check.sql` com dados fictícios. Precisa provar que:
  - consultor recebe `sem permissão`;
  - supervisor só vê a operação dele;
  - marcar exige admin;
  - responder exige `pedido_pode_ver`;
  - a fila cai na regra certa, incluindo o link da Serasa, que não vira motivo;
  - "marcado sem resposta" está certo.
- `test_reuniao_semanal.js` (jsdom, dados fictícios): blocos, filas, ordem, filtros, legenda e o modal de marcar.
- Conferência real (só leitura) antes de publicar: rodar `reuniao_semana('2026-11-30')` e bater com os números da seção 2.
- Antes de publicar: suíte inteira (`bash run_tests.sh`), comparar com o painel no ar e contar `<div>`/`</div>`.

## 10. Decisões tomadas e em aberto

- **Tomadas (08/12):**
  - registrar decisão por pedido com cor + texto (a);
  - supervisor vê e responde, sem mudar a cor (b);
  - regra 24 h / 4 h fica para a fase 2 (a);
  - legenda editável, com as descrições criadas na reunião.
- **Assumido** (corrigir se estiver errado):
  - só admin marca a cor;
  - consultor não vê a aba;
  - semana = segunda a sábado pela data de cadastro;
  - a marcação vale por pedido (não por item).
- **Em aberto para 14/12:** nome e descrição de cada cor (feito na própria aba).

## 11. Fase 2 (registro, não construir agora)

Lista calculada, sem tarefas no banco:
- "devolvido há mais de 24 h": `saiu_em is null and now() - entrou_em > 24h`;
- "supervisor sem resposta há mais de 4 h": última marcação ou devolução sem `reuniao_respostas` posterior em até 4 h.

Os dois aparecem na aba e, se fizer sentido, como alerta para o supervisor. Tudo isso usa as tabelas da fase 1.
