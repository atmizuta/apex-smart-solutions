# §173 Consulta Cliente no NEO — parte A: base + lote noturno — design

Aprovado com o Rafael em 3 partes no chat (30/11/2026). Partes B (botão "Atualizar do NEO agora" na ficha) e
C (contatos do NEO para ligar) ficam para specs próprias e leem a mesma tabela.

## Objetivo
Saber, para os CNPJs que o painel conhece, se cada um **já é cliente no NEO** e **de quem** (responsáveis), para:
1. marcar o lead e o cliente da Renovação ("Cliente NEO · Fulano");
2. mostrar a **carteira por consultor** na Renovação.

API: Consulta Cliente da Xeotech, `POST https://api.xeotech.com.br/api/v1/clientes/consulta/{token}`, corpo
`{"cnpjs": [...]}` (1 a 50, distintos, 14 dígitos). Resposta `{requestId, totalRegistros, dados[],
cnpjsNaoEncontradosOuNaoAutorizados[]}`. Limite **compartilhado com as APIs de pedidos** (§166/§170): 1 por
estrutura ao mesmo tempo, 120 s depois de cada execução, 3 por estrutura a cada 10 min; 429 + `Retry-After`.

## Decisões
- **Só marcar:** a distribuição automática (§146) não muda; quem decide é o supervisor.
- **Carteira na Renovação:** coluna + filtro "Dono no NEO" e quadro por consultor no topo (admin/supervisor).
- **Atualização no dia seguinte:** tudo só de madrugada; nada de chamada de dia (não disputa vaga com §166/§170).
- **Abordagem 1:** Edge Function nova `sync-clientes-neo` + fila no banco + cron de madrugada.
- **Token:** `NEO_EXPORT_TOKEN` (Proprietário, já usado pela carga §81 e pela exportação §70) — vê a estrutura
  inteira, então "não encontrado" = não é cliente. **Confirmar o perfil do token antes da 1ª chamada real.**

## Dados
**`cliente_neo`** (uma linha por CNPJ; RLS ligado, sem policy — só RPC lê; service_role grava):
- `cnpj` text PK (`^[0-9]{14}$`), `situacao` (`cliente` | `nao_encontrado` | `ambiguo`; null = nunca consultado)
- `neo_cliente_id`, `nome`, `cidade`, `uf`, `tags`, `classificacao`, `atualizado_neo_em`
- `responsaveis` jsonb: `[{estrutura_usuario_id, nome, equipe, ativo}]` — o nome no painel sai na leitura,
  cruzando `estrutura_usuario_id` com `consultor_neo.neo_usuario_id`
- `consultado_em`, `proxima_em` (null = nunca consultado, vem primeiro)

**Nunca guardados:** `pessoas` inteira (CPF, RG, nascimento, e-mail, celular), endereço completo (CEP, rua,
número, complemento, bairro), inscrição estadual, observação, vencimentos, login dos responsáveis. Contatos
ficam para a parte C.

**`neo_cliente_sync_log`:** uma linha por chamada, gravada **antes** de chamar: `iniciou_em`, `terminou_em`,
`lote` (quantos CNPJs), `ok`, `http`, `retry_after_s`, `vieram`, `nao_encontrados`, `erro` (sem token, sem corpo).

**Fila:** CNPJs de 14 dígitos de `leads`, `renovacao_carteira`, `clientes` e `producao_pedidos_neo` (10.158 em
30/11). Entram em `cliente_neo` com `proxima_em` null. Ordem: nunca consultados (leads mais novos primeiro),
depois `proxima_em` mais antiga. CNPJ inválido não entra.

## Sincronização
Cron `*/5 2-9 * * *` (UTC = 23h–07h SP) chama `sync-clientes-neo`. Cada execução:
1. RPC `cliente_neo_preparar()` (service_role): `pg_advisory_xact_lock(hashtext('neo_pedidos_xeotech'))` (a mesma
   trava da §170) → `consulta_espera_s(now())` → sem vaga: devolve `{ok:false}` e a função termina sem chamar →
   com vaga: escolhe o lote, insere o log e devolve `{log_id, cnpjs[]}`.
2. `POST` na Xeotech (timeout 30 s) → `recortar` (só os campos da seção Dados).
3. RPC `cliente_neo_salvar(log_id, dados, nao_encontrados)`: cliente → dados + `proxima_em` +7 dias;
   não encontrado → `situacao = nao_encontrado` + 7 dias; CNPJ do lote fora das duas listas → +1 dia; fecha o log.

**Vaga, uma regra só:** `consulta_espera_s` passa a contar também `neo_cliente_sync_log` (fim da última
chamada, 2 chamadas nos últimos 10 min, `Retry-After` do último 429). Capacidade estimada: 6–8 chamadas/h de
madrugada → 2.500–3.000 CNPJs/noite; 1ª carga em 3–4 noites; depois ~30 chamadas/noite.

**Tamanho do lote:** 50; depois de 422 `LIMITE_ITENS` ou 504, a próxima usa metade do anterior (mín. 1) e volta a
50 após um ok. 422 `CADASTRO_AMBIGUO` também divide; com lote 1, o CNPJ vira `ambiguo` e volta em 30 dias.

## Erros
| Resposta | Ação |
|---|---|
| 429 `LIMITE_API` | grava `retry_after_s`; a vaga só abre depois dele |
| 401/403 | grava e não chama mais naquela noite (token vencido/sem acesso) |
| 422 / 504 | divide o lote (acima) |
| rede / 5xx / JSON sem `dados` | grava e tenta na próxima vaga |

O texto técnico vai só para o log, sem o token (que vai na URL) e sem o corpo da resposta.

## Painel
**RPC `cliente_neo_marcas(p_cnpjs text[])`** (authenticated): devolve por CNPJ `situacao`, dono (nome do
painel via `consultor_neo`, senão o nome do NEO), equipe, `consultado_em`. Admin/supervisor: qualquer CNPJ.
Consultor: só CNPJs de leads e da Renovação dele; os demais voltam vazios. Máximo 500 CNPJs por chamada.

**RPC `cliente_neo_carteira()`** (admin/supervisor): por consultor → clientes no NEO (entre os do painel) e
quantos estão na Renovação.

| Onde | O quê |
|---|---|
| Cartão e ficha do lead | selo "Cliente NEO · Fulano" / "Cliente NEO · sem dono"; não-cliente sem selo |
| Renovação | coluna "Dono no NEO" + filtro Meu / De outro / Sem dono / Não é cliente / Ainda não consultado |
| Renovação, topo (admin/supervisor) | quadro carteira por consultor, legenda "entre os clientes do painel"; clicar filtra |
| Ficha | "consultado em dd/mm" |

Reaproveita `.badge`, `.filterPill`, `.kpiCard`; cores só por variável; Sinal de Ápice intocado.

## Testes
- `supabase/functions/sync-clientes-neo/clientes.test.ts` (node --test): `recortar` (descarta pessoas/endereço/
  observação), lote dividido, mensagens de erro sem token, resposta sem `dados`.
- `supabase/tests/cliente_neo_check.sql`: fila (ordem, CNPJ inválido fora), vaga (conta o log novo e o
  `Retry-After`), `cliente_neo_salvar` (+7/+1/30 dias), `cliente_neo_marcas` (consultor não vê CNPJ alheio).
  Termina em erro proposital (rollback).
- `test_cliente_neo.js` (jsdom): selo no cartão, coluna e filtro na Renovação, quadro só para admin/supervisor.
- **1ª chamada real:** uma só, com ok do Rafael, de madrugada ou fora dos minutos de cron; confere nomes dos campos
  (a doc tem 4 inconsistências).
