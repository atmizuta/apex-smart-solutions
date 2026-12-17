# §220 Link de validação direto no WhatsApp do cliente

Data: 17/12/2026 · Status: aprovado pelo Rafael em 17/12

## Objetivo

Quando o BKO gera o link de validação (biometria Serasa) e ele chega nas anotações do pedido, o cliente recebe o link
na hora pelo WhatsApp da Apex (chip), sem depender do consultor ver o alerta. O consultor só acompanha no painel.

Decisões do Rafael (17/12):
- envia **na hora**, inclusive à noite;
- o consultor **não** recebe cópia no WhatsApp; só vê no painel;
- para o cliente a palavra é **validação**, nunca "biometria".

## Fora do escopo

- Automatizar o input do BKO (subprojeto futuro).
- Agente respondendo pelo chip. O agente continua só no 97617 (decisão de 05/12).
- Mensagens livres do chip para o cliente (só o modelo aprovado).

## Peças que já existem

| Peça | Onde |
|---|---|
| Link do Serasa chega em `pedido_anotacoes.texto` (tipo `livre`, etapa `BIOMETRIA`, host `lvs.serasa.com.br` ou `link.brsafe.com.br`), ~7 min depois do BKO | sync-pedidos-neo (crons 37/38/39) |
| Link curto pelo CNPJ: `apexs.com.br/claro-empresas/<CNPJ>` abre o link válido mais novo de `bio_links` | `bio_abrir` (§203) |
| Telefone do cliente: digitado na Mesa → lead → caderno → clientes → discador | `mesa_biometria` (§90–§95) |
| Envio pela Cloud API, `WA_TOKEN` (usuário do sistema apex_agente, já com acesso total à WABA do chip), tick de 1 min | `whatsapp-webhook` + cron 34 |
| Modelo `apex_validacao_link` (utilidade, pt_BR): `{{1}}` empresa, `{{2}}` consultor, botão URL `apexs.com.br/claro-empresas/{{1}}` = CNPJ, validade 12 h | WhatsApp Manager (em análise desde 17/12) |

Cobertura medida em 30 dias: 353 pedidos com link, 329 (93%) com celular no banco.

## Desenho

### 1. Banco (migration `§220`)

**Tabela `validacao_envios`**: um registro por pedido + link.
`id`, `numero_pedido`, `link`, `cnpj`, `telefone` (só dígitos, 55+DDD+9), `empresa`, `consultor`, `bio_codigo`,
`status` (`pendente` → `enviado` → `entregue` → `lido` | `falhou` | `sem_telefone`), `erro` (código da Meta),
`wamid`, `criado_em`, `enviado_em`, `entregue_em`, `lido_em`, `respondeu_em`, `resposta` (até 300 caracteres).
Único em (`numero_pedido`, `link`). RLS ligado, sem policy: só pelas funções.

**`validacao_pendentes()`** (service_role, chamada pelo tick):
1. procura anotações com link do Serasa (mesma regex do levantamento) cujo par pedido + link ainda não está na tabela.
   Só olha links que chegaram **depois da data de início** guardada em `config.validacao_wa.inicio`, para não disparar
   os antigos quando ligar;
2. acha CNPJ, empresa e consultor no `producao_pedidos_neo` (nome do consultor = `leads_equipe.nome_planilha` →
   `profiles.nome` → 1º nome do usuário NEO, só o primeiro nome);
3. acha o celular, nesta ordem: digitado na Mesa (`biometria_telefone`) → responsável cadastrado no NEO
   (`cliente_neo_telefone`, origem `pessoa`, §181, quando o CNPJ já foi consultado) → lead → discador → clientes →
   caderno. O consultor não digita nada a mais. A consulta do NEO roda só de madrugada (divide a vaga da API com a
   §170), então num cliente novo o número costuma vir do lead/discador (medido: 93% dos pedidos têm celular na hora);
4. grava `bio_links` como o `bio_link_criar` faz (código `CNPJ8-xxxxxxx`, `criado_por` nulo = automático), para o
   `apexs.com.br/claro-empresas/<CNPJ>` abrir esse link e as aberturas contarem;
5. insere em `validacao_envios` (`pendente` ou `sem_telefone`) e devolve as pendentes (no máximo 20 por vez).

Teto de segurança: no máximo 3 envios por pedido (link novo do BKO dispara de novo; o 4º não vai).
Chave liga/desliga: `config.validacao_wa.modo` = `desligado` | `ensaio` (só para `numeros_ensaio`) | `ligado`.

**`validacao_marcar(p_id, p_status, p_wamid, p_erro)`** e **`validacao_status(p_eventos jsonb)`**: gravam o resultado do
envio e os retornos da Meta (entregue/lido/falhou) pelo `wamid`; **`validacao_resposta(p_telefone, p_texto, p_em)`**:
anota a resposta do cliente no envio mais recente daquele telefone.

**Painel** (leitura): RPC nova `validacao_wa_status(p_pedidos text[])` devolve a situação do envio mais recente de cada
pedido. O painel chama depois de `minhas_biometrias_pendentes()` / `bd_lista()`, que ficam como estão (mudar o retorno
delas exigiria DROP + CREATE em produção).

### 2. Edge Function `whatsapp-webhook` (sem função nova)

- **Tick (já roda a cada 1 min):** além do agente, chama `validacao_pendentes()` e envia o modelo pelo
  `WA_CHIP_PHONE_ID` (secret novo, phone_id do chip). Grava o resultado com `validacao_marcar`. Erro de um envio não
  derruba os outros.
- **Recebimento:** `lerPayload` passa a ler `metadata.phone_number_id` e os `statuses`.
  - Evento do **chip**: não entra em `wa_receber` (o agente nunca responde pelo chip). Status vai para
    `validacao_status`; mensagem do cliente vai para `validacao_resposta`.
  - Evento do 97617: segue igual a hoje.

### 3. Painel (`_template.html`)

- **Alerta de biometria (§184):** linha nova no cartão do pedido: "Link enviado ao cliente às 14:32 · ✓ entregue / ✓✓ lido",
  ou "Não enviado: sem celular" / "Falhou: número sem WhatsApp". Se o cliente respondeu: "Cliente respondeu: '…'".
  O botão WhatsApp continua lá para o consultor ligar ou reforçar.
- **Pedidos > Biometria e Devolvidos (§215):** a mesma informação numa coluna curta "WhatsApp".

Sem aba nova e sem cópia para o consultor.

## Erros e casos de borda

| Caso | O que acontece |
|---|---|
| Sem celular no banco | `sem_telefone`; o alerta avisa o consultor para mandar ele mesmo |
| Número sem WhatsApp / bloqueado (erro da Meta) | `falhou` + código; o alerta avisa |
| Celular desligado por mais de 12 h | a Meta descarta e não cobra; fica `enviado` sem `entregue` |
| BKO gera link novo | novo envio (até 3 por pedido); o botão sempre abre o mais novo |
| Modelo pausado ou reprovado pela Meta | envio falha com código; aparece como `falhou` e no log |
| Cliente responde ao chip | gravado e mostrado no alerta; ninguém responde automaticamente |
| Tick cai no meio | o registro fica `pendente` e o próximo tick envia (trava por `for update skip locked`) |

## Segurança e privacidade

- Repo público: telefone, CNPJ e phone_id **não** entram em código, logs nem testes (logs só com id e código de erro).
- `WA_CHIP_PHONE_ID` como secret.
- Tabela sem acesso de anon/authenticated; o painel lê só pelas RPCs que já checam o papel.

## Custo

~26 envios/dia × US$ 0,0068 ≈ R$ 25–30/mês, no cartão da conta de pagamento do chip.

## Ligação (ordem)

1. Modelo aprovado pela Meta.
2. Migration + função publicadas com `modo = desligado` (ok do Rafael em cada passo).
3. `modo = ensaio` com o número do Rafael: um pedido de teste vai só para ele.
4. `modo = ligado`, `inicio = agora`. Acompanhar o 1º dia (entregues, falhas, sem telefone).

## Testes

- Deno: `lerPayload` separa chip × 97617 e lê `statuses`; montagem do corpo do modelo (parâmetros e botão).
- SQL (`supabase/tests/validacao_envios_check.sql`, desfaz tudo): link novo gera 1 pendente; repetido não gera;
  4º envio do pedido não sai; sem celular vira `sem_telefone`; antes do `inicio` não pega; `bio_abrir(CNPJ)` abre o link.
