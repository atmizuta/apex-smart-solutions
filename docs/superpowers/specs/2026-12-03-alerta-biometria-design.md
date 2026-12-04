# §184 Alerta de Biometria (tela cheia + som) — design

Pedido do Rafael (03/12/2026): quando um pedido do consultor entra em **BIOMETRIA (NEOCRM)**, o consultor recebe um alerta
**muito visível e audível**, que cobre a tela inteira e só sai quando ele minimiza ou fecha, para que ele **ligue** para o
cliente ou **mande o link da biometria** no WhatsApp.

## 1. Números que guiaram o desenho (banco, 03/12)

- 595 pedidos entraram em biometria nos últimos 30 dias (~27/dia na equipe, poucos por consultor/dia). Todos têm
  consultor ligado em `consultor_neo`.
- Sync de produção de 10 em 10 min: a biometria aparecia no banco **5,3 min** (mediana) / **11 min** (p90) depois da
  entrada real no NEO (`pedido_movimentacoes.entrou_em`, 119 pedidos em 7 dias). A API reflete na hora: quem manda é a
  frequência do cron.
- A API de carga **não filtra por etapa**: uma sync "só de biometria" custa a mesma chamada da sync inteira. Por isso a
  parte A acelera a sync que já existe.
- Telefone do cliente (o pedido não traz): `clientes` cobre só 19/595; **leads** (formulário) 254; **discador** (número
  que o consultor ligou) 373; as três juntas **560/595 (94%)**. `biometria_telefone` existe mas está vazia.

## 2. Parte A — sync de produção a cada 5 min

- `cron.job` 1 (`sync-producao-horario`): de `9,19,29,49,59 10-22 * * *` para `0-35/5,45-55/5 10-22 * * *` (7h–19h55 SP).
  Pula :40 por causa da **exportação das :41** (~12 s), que divide o limite com a carga.
- **Limite da API de carga (descoberto no teste):** além dos 120 s entre chamadas, **3 execuções a cada 10 min por
  estrutura** (HTTP 429 `LIMITE_API`, Retry-After). A cada 3 min sempre cabem 4 numa janela de 10 min → 429 periódico.
  A cada 5 min = 2 por janela, com folga para a exportação.
- A Edge `sync-producao` não muda: cada rodada já pede os **últimos 25 min**, então rodadas sobrepostas cobrem uma falha.
- Teste em 03/12 com ok do Rafael: resultado em §8.
- Esperado: biometria no banco ~2,5 min (mediana) / ~4,5 min (p90); pior caso 10 min (entre :35 e :45).
- Desfazer: `select cron.alter_job(1, schedule := '9,19,29,49,59 10-22 * * *');`
- Fora do escopo: 20h–21h (jobs `sync-producao-20h` / janela da noite) continua como está; ajustar depois se o alerta
  provar valor nessa faixa.

## 3. Parte B — banco

**`biometria_contatos`** (uma linha por ação do consultor):

| coluna | tipo | |
|---|---|---|
| id | bigint identity | pk |
| numero_pedido | text not null | |
| consultor_id | uuid not null | `auth.uid()` de quem agiu |
| acao | text not null | check in (`ligar`, `whatsapp`, `ja_falei`) |
| em | timestamptz not null default now() | |

Índice `(numero_pedido, em desc)`. RLS ligado **sem policy** (só RPC `security definer`, igual à §166).

**`config` chave `biometria_alerta`** (jsonb): `{"ligado_desde": "2026-12-DD", "reabrir_min": 10}`. `ligado_desde` evita
que, no dia de ligar, todo pedido antigo parado em biometria vire alerta de uma vez.

**`minhas_biometrias_pendentes()`** → `(numero_pedido, cliente, cnpj, valor, entrou_em, telefone)`
- Dono = `producao_dono_neo(null)` (mesmo filtro da `minhas_movimentacoes`); sem vínculo → vazio.
- Pedido **pendente** quando: alguma linha dele em `producao_pedidos_neo` está hoje em `BIOMETRIA (NEOCRM)` **e**
  `entrou_em` = a última entrada em biometria no `producao_etapa_historico` (origem `sync`) é ≥ `ligado_desde` **e** não
  existe `biometria_contatos` do pedido com `em ≥ entrou_em`.
- Saiu da biometria (cliente fez, ou o pedido andou) → some sozinho. Voltou para biometria depois → alerta de novo
  (entrada nova, contato antigo não vale).
- `telefone`, nesta ordem: `leads.phone_number` mais recente do CNPJ (não apagado) → `discador_chamadas.telefone` da
  última ligação do CNPJ com conversa (tabulação ≠ `SEM CONTATO`), senão a última → `clientes` (tel1, tel2,
  telefone_contato). Usa o índice `idx_discador_cnpj` (CNPJ só dígitos).
- `grant execute` só para `authenticated`; cargo consultor (admin/supervisor recebem vazio — não são alertados).

**`registrar_biometria_contato(p_numero_pedido text, p_acao text)`**
- Recusa se o pedido não é do consultor logado (`producao_dono_neo`) ou se a ação é inválida.
- Grava a linha; devolve `ok`.

## 4. Parte C — painel (`_template.html`, módulo `ba*`)

**Quem:** `canSeePedidosParados() && plEstado.vinculado` (consultor com vínculo NEO), em qualquer aba do painel.

**Ciclo:**
- `baIniciar()` no login junto do `vlIniciar()`; `baResetar()` na troca de usuário (geração, igual ao `vl*`/`al*`).
- Consulta `minhas_biometrias_pendentes` a cada **30 s**, **mesmo com a aba escondida** (o navegador limita a 1/min em
  segundo plano, suficiente).
- Pedido novo na lista (não visto nesta sessão) → abre a **tela cheia**. Pendente que continua → reabre a cada
  `reabrir_min` (10 min) enquanto estiver minimizado.

**Tela cheia** (`position:fixed; inset:0; z-index` acima de tudo; visual Sinal de Ápice, variáveis existentes):
- Título grande "BIOMETRIA — LIGUE AGORA", e um cartão por pedido: cliente, CNPJ, nº do pedido, valor, "entrou há X min".
- Botões por pedido: **Ligar** (`tel:`) · **WhatsApp** (`wa.me` com `ppMensagem('biometria')`) · **Já falei**. Ligar e
  WhatsApp registram a ação e abrem o link (sem bloquear, otimista como `vlRegistrar`). Sem telefone: só "Já falei" e o
  aviso "sem telefone no painel — use o número do pedido no NEO".
- Botão geral **Abrir aba Biometria** (gerar imagem/legenda com o link) — não registra ação.
- **Minimizar** (botão e tecla Esc): vira um **selo vermelho fixo** no canto inferior direito com "N biometrias"; clicar
  reabre a tela.
- Pedido com ação registrada sai da tela na hora; tela vazia fecha sozinha.

**Som:** sequência de 3 bips (880/660/880 Hz, volume maior que o `alBip`), repetida a cada 20 s enquanto a tela estiver
aberta. `AudioContext` criado por alerta e fechado no fim (padrão do `alBip`). O login já é um clique, então o navegador
libera o áudio.

**Fora da aba do painel:** notificação do Windows (`Notification`, se permitida; o botão "ativar notificações" existente
vale para este alerta) e o título da aba com prefixo `(N) BIOMETRIA ·` (juntando com o prefixo do `kbPrefixoTitulo`).

**Várias abas:** `BroadcastChannel('apex-biometria')` repassa "ação registrada" e "minimizado" entre abas do mesmo
navegador, para não alertar/apitar em todas.

## 5. Erros

- RPC falhou: não abre nada e tenta no próximo ciclo (sem aviso a cada 30 s; só `console.error`).
- Registrar ação falhou: o pedido volta para a tela e aparece "Não foi possível registrar — tente de novo".
- Sem permissão de notificação ou sem áudio: a tela cheia continua sendo o aviso principal.

## 6. Testes

- `test_alerta_biometria.js` (node, padrão do `test_movpedidos.js`): funções puras — quais pedidos abrem a tela (novos
  vs vistos), quando reabrir (minimizado há ≥ `reabrir_min`), montagem do cartão com/sem telefone, título.
- `supabase/tests/alerta_biometria_check.sql` (dry-run com rollback, termina em "RESULTADO: ok (§184)"): pedido em
  biometria aparece; contato depois da entrada esconde; saída da etapa esconde; reentrada reaparece; pedido de outro
  consultor não aparece e não registra; `ligado_desde` corta os antigos; admin recebe vazio.

## 7. Entrega

Worktree `.worktrees/alerta-biometria-182` (branch `feat/alerta-biometria-182`, de `oficial/main` e757dce).
1. Parte A fixa (se o teste passar) — já é mudança de cron no ar.
2. Migration + check SQL no banco — com ok do Rafael.
3. Painel publicado — com ok do Rafael, comparando com o ar antes; `ligado_desde` = dia da publicação.
4. REGRAS §184 + push na oficial (fetch antes).

**Fora do escopo:** alerta para supervisor/admin, alerta fora do painel (celular/WhatsApp do consultor), relatório de
tempo de reação (os dados ficam em `biometria_contatos` para medir depois). A §150 (branch `feat/alerta-biometria`,
Pedidos em Alerta com todos os pedidos em biometria) é independente e continua parada.

## 8. Resultado do teste da Parte A

- 17:10 SP: a cada 3 min (`0-36/3,45-57/3`). 17:12 e 17:15 ok (~1,7 s, 72–86 linhas); **17:18 HTTP 429** "Limite de
  três execuções em dez minutos por estrutura" (era a 4ª em 10 min: 17:09, :12, :15, :18); 17:21 ok de novo (janela de
  25 min cobriu o buraco, nada perdido). O alerta do Telegram não dispara (só depois de horas sem sucesso).
- 17:22 SP: trocado para a cada 5 min (`0-35/5,45-55/5`). 17:25, :30, :35, exportação :41, :45 — todas ok, sem 429
  (a exportação no meio não estourou o teto). Rafael aprovou deixar fixo (03/12 ~17:45).
- Consequências conferidas: relatório das 17h (seção 56, corte 16:59) passa a usar a rodada das 17:00 — fica mais
  completo que com a das 16:59. O botão "Atualizar dashboard agora" (seção 106) tinha trava para o horário antigo
  (recusa x7–x9); com 5 em 5 min não sobra vaga no teto → migration `20261203170000_sync_producao_5min.sql` recusa de
  dia com motivo `frequente` e o painel explica ("já se atualiza sozinha a cada 5 minutos").
