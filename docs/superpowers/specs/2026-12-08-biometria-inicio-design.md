# §198 Biometria na tela inicial — conversão, previsão e "você × média" (design)

Data: 08/12/2026 · Pedido do Rafael · Branch `feat/biometria-inicio` (a partir da oficial `a734f6a`)

## 1. Objetivo

Pedido: "eu preciso que biometria fique muito claro na cabeça dos consultores, então eu queria que na página inicial do
painel mostrasse algo como se fosse uma previsão da conversão da biometria, tipo abaixo da média, em cima da média".
Também pediu ideias para aumentar a conversão. Desta entrega fazem parte: o card na tela inicial, o relógio por pedido,
o alerta que esquenta e a visão do supervisor. A análise dos motivos da perda ficou de fora.

**Sucesso:** o consultor abre o painel e, sem clicar em nada, sabe (1) a conversão dele no mês, (2) se está acima ou
abaixo da média do time, (3) a previsão do mês e (4) quais biometrias estão esfriando. A tela do consultor fica
limpa (pedido do Rafael: "agradável à vista do consultor, para não encher de coisa").

## 2. Dados que sustentam o desenho (08/12, últimos 60 dias, 1.026 pedidos)

Chance de um pedido ainda passar da biometria, conforme o tempo que já está nela:

| Ainda em biometria… | Ainda passa |
|---|---|
| ao entrar | 67% |
| depois de 2 h | 56% |
| depois de 24 h | 28% |
| depois de 72 h | 15% |

Entre consultores, a taxa de passagem vai de 38% a 87%; a média é 66%. A frase-guia do card ("biometria feita em até
2 h converte 2× mais que depois de 24 h") vem desta tabela.

## 3. Regra de conversão (a mesma da Pontuação)

A regra é a da `biometria_conversao_mes` (card "Conversão da biometria" de 02/12/2026): **contratos cadastrados no mês que passaram de
BIOMETRIA para PEDIDO ÷ contratos cadastrados no mês**. Um contrato é um `numero_pedido` (ou o item, se não tiver
número). Assim o card novo, o card "Conversão da biometria" e a Pontuação mostram o mesmo número.

- **Média do time** = soma dos convertidos ÷ soma dos contratos dos consultores da **mesma operação** do usuário, sem
  as pessoas que estão fora do Dashboard (§189, `NEO_IDS_FORA_DO_DASHBOARD`, enviadas pelo painel em `p_fora`).
  O consultor recebe **só o número**, nunca os nomes nem os números dos colegas.
- **Parados** = contratos do mês que estão agora em `BIOMETRIA (NEOCRM)` e ainda não converteram. A idade conta da
  **última entrada** em biometria no `producao_etapa_historico`. Sem histórico, conta do cadastro.
- **Curva de chance** (calculada no banco a cada chamada): pedidos que entraram em biometria nos últimos 90 dias, menos
  os 3 dias mais recentes, que ainda não tiveram tempo de concluir. Em cada faixa de idade (0–2 h, 2–24 h, 24–72 h e
  mais de 72 h), a chance é a fatia dos pedidos que ainda estavam em biometria no começo da faixa e depois passaram
  para PEDIDO. Faixa com menos de 30 pedidos devolve `null`; o painel então mostra só o tempo, sem o %.
- **Previsão do mês** = (convertidos + Σ chance(idade) de cada parado) ÷ contratos, arredondada em 1 casa. Sem
  contratos no mês: sem previsão.

## 4. Banco: RPC `biometria_inicio(p_fora bigint[] default '{}')` → jsonb

Só leitura, `security definer`, `search_path = public`, e só para usuário logado (senão 42501). Usa o mês corrente de
São Paulo e devolve:

```json
{
  "mes": "2026-12",
  "papel": "consultor | gestor",
  "eu":     { "contratos": 50, "ok": 31, "perdeu": 6, "parado": 4 },
  "media":  { "contratos": 820, "ok": 558, "pct": 68.0 },
  "curva":  [ { "de_h": 0, "ate_h": 2, "chance": 67.1 }, { "de_h": 2, "ate_h": 24, "chance": 55.8 },
              { "de_h": 24, "ate_h": 72, "chance": 28.2 }, { "de_h": 72, "ate_h": null, "chance": 15.0 } ],
  "parados": [ { "numero_pedido": "123", "cliente": "…", "entrou_em": "2026-12-08T11:02:00Z" } ],
  "equipe":  [ { "neo_usuario_id": 1, "nome": "…", "contratos": 40, "ok": 22, "parado": 3, "mais_24h": 2 } ]
}
```

- **Consultor** (`role = consultor` com `consultor_neo`): recebe `eu`, `media`, `curva` e `parados` (os dele).
  `equipe` vem vazio. Sem vínculo NEO: `eu` vem nulo e o card mostra só a média.
- **Gestor** (admin; supervisor só da própria operação, como em `biometria_conversao_mes`): `eu` vem nulo, `media`
  vem da operação dele (admin: todas), mais `curva` e `equipe` com todos os consultores que tiveram contrato no mês.
  `parados` vem vazio.
- Migration `supabase/migrations/20261209120000_biometria_inicio.sql`; grant só para `authenticated`.
- Check `supabase/tests/biometria_inicio_check.sql`: dados fictícios e rollback, terminando em
  `RESULTADO: ok (§198)`. Confere a regra (bate com `biometria_conversao_mes`), a média sem nomes para o consultor,
  o `p_fora`, a idade pela última entrada e o recorte de operação do supervisor.

## 5. Painel: card "Biometria" no topo da Pontuação

Fica em `data-dash-area="pontuacao"`, **acima** do `#notaCard`. Módulo `biIni*` no `_template.html`; carrega junto
com a Pontuação (`ntCarregar`). Enquanto o card está visível, redesenha a cada 60 s só para atualizar os relógios,
sem nova consulta. Visual Sinal de Ápice: `.dashFunil`, cores só por variável.

**Consultor (versão enxuta):**

```
┌ Biometria · dezembro ───────────────────────────────┐
│  62%   [▼ 6 p.p. abaixo da média]                   │
│  Previsão do mês: 66%                               │
│  ● CLIENTE Z · há 2 dias        ● CLIENTE Y · há 5 h │
│  Biometria feita em até 2h converte 2× mais.         │
└─────────────────────────────────────────────────────┘
```

- **Destaque:** o % do mês em número grande e um selo "▲ N p.p. acima da média" (`--st-ganho`) ou "▼ N p.p. abaixo
  da média" (`--st-perdido`). Diferença menor que 1 p.p. vira "na média" (`--muted`).
- **Previsão:** uma linha discreta, sem mostrar a conta.
- **Parados:** no máximo 3, os mais antigos primeiro. Cada um com nome, tempo ("há 40 min", "há 5 h", "há 2 dias") e
  uma bolinha de cor: até 2 h `--st-ganho`, de 2 h a 24 h `--st-andamento`, mais de 24 h `--st-perdido`. Mais de 3
  vira "+N". Clicar num parado ou no "+N" abre a tela do alerta (`baAbrir`). Os botões Ligar e WhatsApp ficam só
  no alerta.
- **Frase-guia** só quando existe parado há mais de 2 h. Sem parados: "Nenhuma biometria parada".
- **Sem contratos no mês:** "Média do time: 68%" e nada mais.

**Admin e supervisor:**

- **Topo:** a conversão e a previsão do time. A conversão sai de `media.ok ÷ media.contratos`. A previsão usa os
  parados da `equipe`: os com até 24 h (`parado − mais_24h`) contam com a chance da faixa 2–24 h, e os com mais de
  24 h com a chance da faixa 24–72 h. É uma conta conservadora, porque o gestor não recebe a idade de cada pedido.
- **"Precisam de atenção":** só consultores **abaixo da média** ou com `mais_24h > 0`, ordenados por quem tem mais
  biometria com mais de 24 h. Linha: nome · % · diferença para a média · "N com mais de 24 h". Quem está acima da
  média e sem pendência não aparece; se ninguém precisar, mostra "Todos na média ou acima, sem biometria esfriando".
- Clicar no nome abre a sub-aba "Conversão da biometria" (`dashAbas`) com `bioEstado.sel` naquele consultor.

## 6. Alerta que esquenta (tela cheia da §184)

- Os cartões do alerta passam a sair **do mais antigo para o mais novo** (pelo `entrou_em`, que a
  `minhas_biometrias_pendentes` já devolve).
- Cada cartão ganha um selo de tempo: até 2 h "agora é a melhor hora" (`--st-ganho`); de 2 h a 24 h "esfriando"
  (`--st-andamento`); mais de 24 h "esfriou: chance caiu para N%" (`--st-perdido`, com o N da curva se o card já
  carregou; sem curva, só "esfriou").
- Se algum cartão passou de 24 h, o título vira "BIOMETRIA ESFRIANDO — LIGUE AGORA".
- Som, intervalo de 10 min, notificação e gravação das ações **não mudam**.

## 7. Fora do escopo

- Análise dos motivos de Devolvido e Venda perdida (fica para depois, sem tela).
- Ranking com o nome dos colegas para o consultor (decisão do Rafael: opção A).
- Mudar o som ou o intervalo do alerta e mandar mensagem automática para o cliente.
- O card "Conversão da biometria" (sub-aba) continua como está.

## 8. Testes

- **Banco:** `supabase/tests/biometria_inicio_check.sql` (seção 4).
- **Painel:** `test_biometria_inicio.js` (jsdom, com o RPC simulado). Cobre:
  - consultor acima da média, abaixo e na média;
  - previsão;
  - no máximo 3 parados, o "+N" e as cores por idade;
  - frase-guia só com parado há mais de 2 h;
  - sem contratos no mês;
  - gestor com a lista "precisam de atenção" e o clique levando à sub-aba;
  - o alerta ordenado do mais antigo, com o selo por idade e o título "ESFRIANDO".
- **Regressão:** `test_alerta_biometria.js` continua passando, e a suíte inteira antes de publicar.

## 9. Publicação

1. Migration (escrita em produção, só com ok).
2. Check.
3. Painel, pelo procedimento de sempre (ok, conferência do ar no mesmo comando, backup e vigia).
4. Seção **§198** no `REGRAS_NEGOCIO.md`.
5. Commit e push na oficial, cada um com ok.
