# §195 Aba BKO — Portabilidade, Esteira e Devolvidos — design

Pedido do Rafael (08/12/2026): criar uma aba **BKO** no painel e levar para ela a planilha **"Acompanhamento Vendas
APEX CLARO"** (Google Sheets; o link fica com o Rafael, não vai para o repo porque a planilha tem dado de cliente).
**O painel substitui a planilha**: o histórico é importado uma vez e daí em diante o BKO trabalha só no painel; a
planilha vira arquivo morto. A tela segue **o mesmo padrão da planilha** (mesmas colunas, mesma ordem e o quadro de
totais ao lado).

## 1. O que a planilha tem e o que o banco já tem (08/12)

| Bloco da planilha | Abas | Uma linha é | Colunas |
|---|---|---|---|
| Portabilidade | `PORTABILIDADE JUN … DEZ` (uma por mês; JUN–AGO têm `COTACAO` antes) | um número a portar | RAZAO SOCIAL, CNPJ, LINHAS, JANELAS, STATUS SMS, STATUS |
| Esteira | `CAPITAL`, `INTERIOR` | um pedido/linha vendida | COTACAO, RAZAO SOCIAL, CNPJ, LINHAS, ESTEIRA, STATUS |
| Devolvidos | `Copy of Devolvidos` (64 linhas) | um pedido devolvido | RADAR, RAZAO SOCIAL, CNPJ, SETOR, STATUS, MOTIVOS |
| Dashboard | `DASHBOARD PORT` + colunas H–I de cada aba | contas | % portados por mês; Vendas (Biometria, Chamados, Devolvidos, Crédito, Total) |
| Listas | `SETUP` | — | TRATANDO / TRATADO / CANCELADO (não usada nas abas) |

Valores encontrados em todas as abas:

- STATUS SMS: `RESPONDIDO SMS`, `SEM RESPOSTA DO SMS`, `ROTA ENTREGA`, `CANCELADO`.
- STATUS (portabilidade): `PORTADO`, `ANDAMENTO`, `CNPJ DIFERENTES`, `LINHA CANCELADA`.
- ESTEIRA: `ENTREGA`, `PORTABILIDADE ANDAMENTO`, `PORTABILIDADE TRATATIVA`, `CONCLUIDO` = etapas do NEO
  (`… (NEOCRM)`). STATUS (esteira): `NOVO`, `ANDAMENTO`, `PORTADO`.
- SETOR (devolvidos): `REABERTO`, `CANCELADO`, `BOC`. STATUS (devolvidos): `DEVOLVIDO`, `REABERTO`, `CANCELADO`,
  `PARCEIRO`.

O que já existe e foi reaproveitado em vez de duplicado:

- **§169 aba Portabilidade** (`pb*`, `portabilidade_quadro`, `portabilidade_registrar`, `portabilidade_controle`) já é
  o controle do SMS da Anatel, com o **número de cada linha vindo do NEO** (`producao_neo_raw`). O bloco Portabilidade
  da planilha vira essa aba, sem tabela nova.
- `producao_pedidos` é **view** sobre `producao_pedidos_neo`; o sync (`sync-producao`) faz upsert por `item_id` e
  **apaga** item que some do NEO. Por isso o vínculo do BKO é pelo **`numero_pedido`** (2.358 pedidos / 4.494 itens),
  **sem FK**, guardando cópia de razão e CNPJ.
- `pedido_anotacoes` (§166) **não** traz os motivos de devolução da Claro (são notas do consultor; 174 de 397
  devolvidos têm alguma). RADAR, SETOR e MOTIVOS continuam digitados pelo BKO. O RADAR (7 dígitos) não é o
  `numero_pedido` (8 dígitos).
- Dezembro: 110 linhas de portabilidade no NEO; a planilha soma 69.

## 2. Banco

### 2.1 Quem é o BKO

- O BKO hoje são **Dayane** (`dayane`, admin), **Giovana** (`GIOVANNAA`, supervisor) e **Karine** (`karine`, admin),
  todas da operação Apex. Como já são admin/supervisor, **não há equipe `bko`** (decisão do Rafael, 09/12): o check de
  `profiles.equipe`, a tela de usuários e a `portab_gestor()` ficam como estão; na §169 elas já veem todos os clientes.
- `bko_pode()` (`sql stable security definer`): `auth.uid()` com `role in ('admin','supervisor')`.
- Se um dia um consultor comum entrar no BKO: equipe `bko` no check de `profiles.equipe`, em `bko_pode()` e em
  `portab_gestor()` (ajuste pequeno, fora desta entrega).

### 2.2 Tabela `bko_pedido`

Uma anotação do BKO por pedido (Esteira e Devolvidos).

| coluna | tipo | regra |
|---|---|---|
| `id` | bigserial PK | |
| `numero_pedido` | text unique, nulo | vínculo com o NEO; nulo = item lançado à mão |
| `cnpj`, `razao` | text | cópia do NEO ou digitado |
| `cotacao` | text | coluna COTAÇÃO da planilha |
| `linhas` | int | só item manual (no NEO vale a `quantidade`) |
| `esteira` | text | só item manual (no NEO vale a `etapa` ao vivo) |
| `regiao` | text | check `capital` / `interior`; nulo = fora da esteira |
| `status_esteira` | text | check `NOVO` / `ANDAMENTO` / `PORTADO` |
| `radar` | text | |
| `setor` | text | check `REABERTO` / `CANCELADO` / `BOC` |
| `status_devolvido` | text | check `DEVOLVIDO` / `REABERTO` / `CANCELADO` / `PARCEIRO` |
| `motivos` | text | |
| `obs` | text | |
| `atualizado_por` | uuid | `auth.uid()` |
| `atualizado_em` | timestamptz | `now()` |

- Item manual exige `razao` (check `numero_pedido is not null or razao is not null`).
- **RLS ligado e sem policy**; o painel só acessa por RPC.
- Nenhum histórico próprio: `atualizado_por`/`atualizado_em` bastam (YAGNI).

### 2.3 RPCs (`security definer`, `search_path = public`, começam com `bko_pode()` → senão `raise`)

| RPC | devolve / faz |
|---|---|
| `bko_esteira()` | pedidos do NEO em `ENTREGA`, `PORTABILIDADE EM ANDAMENTO`, `PORTABILIDADE EM TRATATIVA` **ou** com `bko_pedido.regiao` preenchida (em qualquer etapa, inclusive `CONCLUIDO`), mais os itens manuais com região. Por pedido: numero_pedido, razão, CNPJ, linhas (`sum(quantidade)`), etapa ao vivo, campos do BKO e `regiao_sugerida` pelo DDD (`producao_neo_raw.raw->>'ddd'`: `11` = capital, outro = interior). |
| `bko_devolvidos(p_mes date)` | pedidos hoje em `DEVOLVIDO (NEOCRM)` com cadastro no mês **ou** com `status_devolvido` preenchido e `atualizado_em` no mês, mais os itens manuais; dias desde a devolução pela `pedido_movimentacoes` (§166) quando houver. |
| `bko_salvar(p_id bigint, p_numero_pedido text, p_campos jsonb)` | cria (sem id) ou atualiza; aceita só as colunas editáveis; os checks recusam status inválido; grava quem e quando; devolve a linha. Ao criar a partir de um pedido, copia razão e CNPJ do NEO. |
| `bko_painel()` | % de linhas portadas por mês (JUN até o mês atual: itens `VOZ - Portabilidade` por mês de cadastro, `CONCLUIDO` ÷ total, mesmo critério da §169); Vendas = pedidos **cadastrados no mês atual** que estão hoje em `BIOMETRIA`, `CHAMADOS`, `DEVOLVIDO`, `CREDITO`. Os totais de Esteira e Devolvidos ficam no quadro de cada sub-aba (calculados na tela). |
| `bko_portab_claro()` | `msisdn`, `status_ea`, `motivo_recusa`, `id_cotacao` da `pendencias_claro` (só leitura). |
| `bko_importar(p_dados jsonb, p_aplicar boolean)` | só admin; ver §4. |

Migração: `supabase/migrations/20261209120000_bko_aba.sql`. Como o conector falha com `DROP` e com
`apply_migration`, a aplicação em produção vai por `execute_sql` em `begin … commit`, sem `drop`.

## 3. Painel (`_template.html`, módulo `bk*`)

- **Menu:** botão `data-tab="bko"` (`tabBtnBko`), rótulo **BKO**, `data-sub` "Portabilidade, esteira e devolvidos".
  Visível para quem passa no `bkPodeVer()`: `rnGestor() && veAbasDaApex()` (admin/supervisor da Apex). O botão
  Portabilidade avulso continua como está, para todos.
- `section#panel-bko` com sub-abas em `.filterPills#bkAbas` (mesmo padrão das sub-abas da §166):
  **Portabilidade | Esteira | Devolvidos | Painel**.

### 3.1 Portabilidade

- Abre em **tabela no padrão da planilha**: RAZÃO SOCIAL | CNPJ | LINHA | JANELA | STATUS SMS | STATUS, com o quadro
  de totais ao lado (Portados %, Total geral de linhas, Total portado, Total andamento, Sem resposta do SMS,
  Em rota de entrega, CNPJ diferentes, Portabilidade cancelada). O botão **Ver Kanban** abre a aba Portabilidade
  (§169) com o mesmo mês.
- Dado: a mesma `portabilidade_quadro(p_mes)` (cada número já vem com telefone, `data_portabilidade` e situação),
  uma linha por número.
- **STATUS SMS — a Claro primeiro (decisão do Rafael, 09/12):** se o número está no arquivo "Portabilidade CPC" da
  Claro que a aba Pendências (Anderson, `pendencias_claro`) importa todo dia, o SMS vem dele, por número:
  `motivo_recusa = N` → RESPONDIDO SMS; motivo com "DIFERENTE" (CNPJS/CPFS/TIPO CLIENTE) → SEM RESPOSTA DO SMS e
  STATUS CNPJ DIFERENTES; "ASSINANTE NÃO ENCONTRADO OU CANCELADO" → CANCELADO e STATUS LINHA CANCELADA; outro motivo
  → SEM RESPOSTA DO SMS. O `status_ea` aparece no `title`. Lido por `bko_portab_claro()` (só leitura; nada da
  Pendências muda).
- Sem Claro: vale a etapa do **cliente** na §169 (aguardando → AGUARDANDO SMS, reenviado → SMS REENVIADO,
  sem resposta → SEM RESPOSTA DO SMS, confirmou/portado → RESPONDIDO SMS, desistiu → CANCELADO; aguardando com
  "Rota de entrega" na observação → ROTA ENTREGA). Nesses números o STATUS SMS é um select: trocar troca o do
  cliente inteiro (`portabilidade_registrar`, o `title` avisa); CANCELADO abre a ficha da §169 para o motivo.
  Número com dado da Claro, portado, encerrado ou em rota de entrega não tem select.
- STATUS: vem da situação do NEO (portada → PORTADO; aberta → ANDAMENTO; encerrada → LINHA CANCELADA) e, se a
  Claro ou a observação do card disserem "CNPJ diferentes", mostra CNPJ DIFERENTES.
- O mês é o de **cadastro do pedido** (critério da §169); o seletor de mês do BKO e o da §169 usam o mesmo
  `pbEstado.mes`.
- O card da §169 **não sai do lugar**: os eventos e o CSS dele estão presos a `#panel-portabilidade`.

### 3.2 Esteira

- Duas tabelas, **CAPITAL** e **INTERIOR**, cada uma com COTAÇÃO | RAZÃO SOCIAL | CNPJ | LINHAS | ESTEIRA | STATUS e o
  quadro ao lado (Total geral linhas, Total portado, Total andamento, Total novo). Pedidos sem região ficam numa
  terceira tabela **Sem região** no topo; o select de região mostra a sugestão pelo DDD ("— (sugerido: Capital)"),
  mas só grava quando alguém escolhe. Cada tabela tem uma última coluna **Região** (select) para mudar de tabela.
- Região, status e cotação são editados na própria linha (select/input) e salvos na hora por `bko_salvar`.
- Número do pedido abre a gaveta da §166 (`mpFicha`). Botão **Lançar à mão** abre uma linha nova (razão, CNPJ,
  linhas, esteira, região).
- Filtros: busca (razão, CNPJ, pedido) e status.

### 3.3 Devolvidos

- Tabela RADAR | RAZÃO SOCIAL | CNPJ | SETOR | STATUS | MOTIVOS (+ dias desde a devolução), quadro ao lado
  (Total devolvidos geral, Total devolvido, Total reaberto, Total cancelado/parceiro).
- Seletor de mês (padrão: mês atual), busca e filtro de status; edição na linha; MOTIVOS em textarea que expande.
- Pedido abre a gaveta da §166 (onde aparecem as notas do consultor).

### 3.4 Painel

Os dois blocos do DASHBOARD PORT: **Portabilidade** (mês, linhas, % portado, de JUN até o mês atual) e **Vendas**
(Biometria, Chamados, Devolvidos, Crédito, Total), de `bko_painel()`.

### 3.5 Visual (vale para todas as sub-abas)

Só classes que já existem: `.card`, `table.tbl` para as tabelas, `.kpiGrid`/`.kpiCard` para os quadros de totais,
`.filterPills`/`.filterPill.active` para as sub-abas, `.filterPill`, `.btn-sm`/`.btn-outline`. Cores só por variável (`var(--st-ganho)` só
em PORTADO). O bloco `<style>` do Sinal de Ápice, o menu lateral e o cabeçalho de página não mudam.

## 4. Importação do histórico (uma vez)

- Eu leio a planilha pelo conector do Google Sheets e chamo `bko_importar(p_dados, false)` (simulação) e depois, com
  ok do Rafael, `bko_importar(p_dados, true)`. **Nenhum dado de cliente vai para arquivo do repo**; o repo guarda só a
  função. O JSON (~15 KB) vai direto na chamada.
- Leitura por **cabeçalho** (não por posição), porque JUN–AGO têm `COTACAO` a mais. Textos limpos (`\r`, `\n`,
  espaços duplicados); CNPJ e telefone só com dígitos.

**Portabilidade → §169** (só SET–DEZ, os meses que o Kanban mostra; chave = cliente CNPJ + consultor na
`portabilidade_quadro` do mês):

| planilha (por número) | §169 (por cliente) |
|---|---|
| `SEM RESPOSTA DO SMS` | `sem_resposta` |
| `RESPONDIDO SMS` sem `PORTADO` | `confirmou` |
| `CANCELADO` / `LINHA CANCELADA` | `desistiu`, motivo "outro", observação "importado da planilha BKO" |
| `ROTA ENTREGA` | `aguardando_sms` + observação "Rota de entrega" |
| `CNPJ DIFERENTES` | acrescenta "CNPJ diferentes" na observação |
| `PORTADO` | nada (o NEO já marca) |

- Cliente com números em status diferentes: vale o **mais atrasado** (`sem_resposta` › `confirmou` › `desistiu`).
- **Juntar, não sobrescrever:** se o card já tem linha em `portabilidade_controle` mexida por alguém, a etapa fica; a
  planilha entra só na observação. Tudo que a importação muda vai para `portabilidade_historico` com o texto
  "importado da planilha BKO".

**Esteira e Devolvidos → `bko_pedido`:**

- Vínculo pelo CNPJ: o pedido mais recente do CNPJ na etapa compatível (Esteira: as 3 etapas ou `CONCLUIDO`;
  Devolvidos: `DEVOLVIDO`, senão o mais recente). Várias linhas da mesma empresa no mesmo pedido viram 1 registro.
- O que não casar vira **item manual** (razão, CNPJ, linhas, esteira da planilha). Nada se perde.
- Registro que já existe em `bko_pedido` (alguém já mexeu no painel) não é sobrescrito; só preenche campos vazios.

**Relatório da simulação** (o Rafael aprova antes de aplicar): casados × manuais por bloco; cards da §169 que
mudariam × mantidos (a importação é por cliente em SET–DEZ, então o mês da aba não muda o resultado); números da
planilha sem
pedido no NEO (só contagem e CNPJ mascarado na conversa).

## 5. Erros

- RPC sem permissão → `raise exception 'sem permissão'`; a tela mostra "Você não tem acesso ao BKO." e não quebra as
  outras abas.
- `bko_salvar` com status fora da lista → o check recusa; a tela avisa "Não foi possível salvar" e volta o valor
  antigo na linha.
- Falha de rede → aviso com `mostrarAviso(..., 'erro')`, sem perder o que foi digitado na linha.
- `bko_importar` com `p_aplicar = true` roda numa transação só; qualquer erro desfaz tudo.

## 6. Testes

- `supabase/tests/bko_check.sql` (`begin … rollback`): consultor comum e agência não chamam as RPCs; admin e
  supervisor chamam; só admin chama `bko_importar`; status inválido recusado; `bko_importar` simulação não grava;
  aplicar junta sem sobrescrever card mexido e não duplica pedido.
- `test_bko.js` (`node --test`, padrão do `test_portabilidade_kanban.js`): montagem das tabelas e quadros; mapeamento
  de STATUS da Portabilidade; mover o card entre BKO e Portabilidade mantendo um nó só; `<div>`/`</div>` balanceados.
- Conferência com dados reais: simulação da importação + o Rafael compara o Painel com o DASHBOARD PORT.

## 7. Entrega (cada passo só com ok do Rafael na hora)

1. Migração no Supabase (`bko_pedido` e funções; nenhuma tabela existente muda).
2. Importação: simulação → relatório → ok → aplicar.
3. Publicação do painel: comparar com o que está no ar, backup, MD5 no mesmo comando do envio.
4. Merge na `oficial/main` (fetch antes, sem force) e §195 no `REGRAS_NEGOCIO.md` (o template já usa §194 para a
   aba Pendências; conferir de novo o número livre depois do fetch).
5. Avisar Dayane, Giovana e Karine que a planilha virou arquivo morto (perfis já existem; nada a criar).

## 8. Fora do escopo

- Status de SMS por número (a §169 guarda por cliente; mudar isso mexe no Kanban do consultor).
- Lista de status editável pelo usuário (a aba SETUP); hoje os valores são fixos nos checks.
- Integração com o RADAR da Claro.
