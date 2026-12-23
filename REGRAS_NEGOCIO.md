# Regras de Negócio — Painel de Clientes Apex

Documento vivo. Toda vez que uma regra de negócio do sistema for criada, alterada ou removida, atualize esta página (e registre no changelog no final). É a referência para treinamento de consultores, ajustes futuros e documentação do próprio sistema.

Última atualização: 30/09/2026 (seção 52)

---

## 1. Visão geral

SaaS interno da Apex Smart Solutions (reseller/canal Claro Empresas) para consultores de vendas: consultar a base de clientes, gerar propostas comerciais de renovação/upsell em PDF e acompanhar as negociações em um funil de vendas (kanban), com dados compartilhados entre todos os usuários (backend Supabase).

### 1.1 Área de atuação (regional) — importante

A Apex só vende nas regiões **RSC (São Paulo Capital)** e **RSI (São Paulo Interior)**, que correspondem aos **DDDs 12 a 19**. As demais regiões citadas no book de ofertas (RRS, RRE, RCO, RNO, RMG, RPS, RBS, RNE) **não são atendidas pela Apex** — mesmo quando uma oferta regional do book cobre essas regiões, ela não deve ser oferecida se não incluir DDD 12-19.

Isso afeta diretamente quais ofertas móveis regionais aparecem no sistema (ver seção 5): quando uma faixa de DDD do book inclui RSC/RSI, a oferta é mantida (marcada com os DDDs 12-19); quando não inclui, a oferta é **removida** da lista — não faz sentido mostrar pro consultor uma oferta que a Apex não pode vender.

## 2. Perfis de acesso

| Perfil | Busca de clientes | Gerar proposta | Funil de vendas | Verificar Cobertura | Dashboard de Produção | Aba "Digital" | Aba "Consultores"/Usuários | Aba "Base de dados"/Upload Base | Aba "Movimentação da Base"/Upload Dash | Criar/gerenciar usuários |
|---|---|---|---|---|---|---|---|---|---|---|
| Consultor | Sim | Sim | Só os próprios cards | Sim | Sim (sem Cliente/CNPJ — LGPD, ver 16.4) | Sim (01/09/2026) | Não | Não | Não | Não |
| Supervisor | Sim | Sim | Todos os cards, de todo mundo | Sim | Sim (com Cliente/CNPJ) | Sim | Sim (visualizar equipe, resetar senha) | Não | Não | Só consultor |
| Admin | Sim | Sim | Todos os cards, de todo mundo | Sim | Sim (com Cliente/CNPJ) | Sim | Sim | Sim | Sim | Admin, Supervisor e Consultor |

- Login por usuário/senha próprios (sem depender de e-mail real do consultor); o sistema converte o usuário digitado em um e-mail interno (`usuario@apexclientes.com`) só para autenticação no backend.
- O primeiro usuário criado no sistema (bootstrap) sempre vira Admin automaticamente. Depois disso, só Admin/Supervisor logado pode criar novos usuários.
- Admin pode alterar seu próprio login/senha e criar outros Admins.

### 2.1 Consultor ganhou acesso a quase todas as abas (01/09/2026)

Antes, várias abas do menu principal eram restritas a Admin/Supervisor. A pedido do usuário, o Consultor passou a ver **todas as abas e conteúdos, exceto três**: "Upload Base", "Upload Dash" e "Usuários" (essas três continuam só pra Admin — Supervisor também não vê as duas primeiras, só "Usuários"). Na prática, a única mudança de comportamento foi a aba **"Digital"** (seção 17), que era restrita a Admin/Supervisor e passou a ficar visível pro Consultor também — incluindo o desempenho individual por consultor (o usuário confirmou explicitamente que queria essa visão liberada, mesmo mostrando o desempenho de outros consultores). As demais abas (Dashboard de Produção, Buscar Clientes, Cobertura, Gerar Proposta, Funil) já eram visíveis a qualquer perfil, sem mudança.

**Exceção mantida deliberadamente**: as colunas Cliente/CNPJ no detalhamento (drilldown) do Dashboard de Produção continuam restritas a Admin/Supervisor (regra de LGPD, seção 16.4) — o usuário confirmou explicitamente que essa restrição deve continuar, mesmo com a liberação geral das outras abas.

Implementação: a função `canSeeConversao()` passou a incluir `role === 'consultor'`, e a política de RLS `leads_select` (tabela `leads`, que alimenta a aba Digital) foi atualizada no Supabase pra liberar select também pro perfil consultor (antes só `admin`/`supervisor`).

**Ver os dados não é o mesmo que sincronizar**: o botão "Atualizar agora" da aba Digital (seção 17.1) dispara a Edge Function `sync-leads`, que já recusa (403) quem não é admin/supervisor — isso foi mantido de propósito, porque é uma ação de gestão de dados (busca a planilha do Google e grava no banco), no mesmo espírito de "Upload Base" e "Upload Dash", que continuam só pro admin. Criada a função `canSyncConversao()` (admin/supervisor) só pra esconder esse botão do consultor — sem essa checagem, o botão apareceria pra qualquer um mas sempre daria erro de permissão pro consultor, o que seria uma experiência ruim.

## 3. Busca de clientes

- Campos pesquisáveis: razão social, CNPJ, telefone (contato, tel1, tel2). E-mail e nome do administrador foram removidos da busca — geravam muitos resultados "aleatórios" em buscas curtas, por baterem em campos numéricos/alfanuméricos longos sem relação aparente com o card exibido.
- O casamento é sempre por sequência contígua de caracteres (equivalente a `ILIKE '%termo%'` no Postgres) — nunca por caracteres soltos em qualquer ordem. Ex.: buscar "234" só encontra clientes que tenham "234" em sequência em algum dos campos acima, nunca clientes que só têm os dígitos 2, 3 e 4 espalhados.
- A busca só é disparada com no mínimo 3 caracteres digitados (evita buscas amplas/pesadas com 1-2 caracteres).
- Toda consulta é registrada em log (usuário, termo buscado, data/hora).
- O log de consultas só é visível para Admin e Supervisor (por consultor, com total e última consulta).
- Ao atingir exatamente 21 consultas, o consultor recebe um alerta único informando que o uso é monitorado. O uso não é bloqueado.

### 3.0.1 Busca por CNPJ funciona com ou sem formatação (24/08/2026)

O CNPJ é sempre salvo formatado na base (`XX.XXX.XXX/XXXX-XX`, via `cleanCNPJ()` no upload — ver seção 6), independente de como ele apareceu na planilha original (com ou sem pontuação, ou repetido em colunas diferentes com formatos diferentes). Antes, se o consultor digitasse o CNPJ só com números (sem pontos/barra/traço), a busca não encontrava o cliente, porque comparava o texto digitado direto contra o valor formatado salvo. Corrigido com uma coluna gerada no banco, `cnpj_digits` (só os dígitos do CNPJ, recalculada automaticamente pelo Postgres sempre que `cnpj` muda), incluída como mais um alvo de busca quando o termo digitado tiver pelo menos 4 dígitos. Funciona pra CNPJ completo ou parcial (ex.: só a raiz, sem filial/DV), com ou sem pontuação.

### 3.1 Filtros de busca (pílulas: Apto / Não apto / Cabeado)

- Abaixo do campo de busca ficam 3 pílulas sempre visíveis (não é um menu escondido) — **Apto**, **Não apto** e **Cabeado** — que o consultor liga clicando; clicar de novo desliga.
- **Apto e Não apto são mutuamente exclusivos**: clicar em um desliga o outro automaticamente (não faz sentido os dois ligados ao mesmo tempo). **Cabeado é independente** e pode ficar ligado junto com qualquer um dos dois (ex.: "Apto + Cabeado" mostra só quem bate os dois critérios).
- Os filtros são aplicados **em cima do resultado que a busca por texto já trouxe** (client-side, sem nova consulta ao banco) — por isso só têm efeito quando já existe uma busca de pelo menos 3 caracteres em andamento (mesma regra da seção 3); não é uma forma de listar toda a base sem digitar nada.
- O contador abaixo do campo de busca passa a mostrar a contagem já filtrada (ex.: "2 resultado(s) com o filtro aplicado (de 5 resultado(s) encontrado(s))").
- **Pendência conhecida**: não existe filtro de GPON/HFC ainda — essa informação de tipo de rede só existe nos arquivos KMZ de cobertura (usados na aba "Verificar Cobertura"), não como uma coluna da base de clientes. Adicionar esse filtro exigiria cruzar o CEP de cada cliente do resultado com os pontos de rede do KMZ (geocodificação), o que pode deixar a busca mais lenta — decisão adiada a pedido do usuário (12/08/2026).

## 4. Motor de proposta comercial

Ponto de partida: comparar o que o cliente paga hoje (`valor_contrato`) com uma proposta nova, sempre buscando o melhor resultado comercial (menor aumento possível, podendo até reduzir a fatura) sem nunca cancelar linha existente.

### 4.1 Renovação — opcional (ligada por padrão), com múltiplos planos

- Por padrão, a proposta assume que **todas as linhas de voz já existentes na base do cliente (`linhas_voz`) serão renovadas** (nenhuma linha é tratada como cancelável ou substituível — todas migram para a(s) oferta(s) de renovação escolhida(s)).
- **O consultor pode desligar a renovação** (checkbox "Renovar as linhas já existentes do cliente") quando o cliente não quiser trocar o plano atual. Nesse caso, a proposta passa a considerar só incremento e/ou fibra, mantendo o valor das linhas existentes igual ao atual — útil para clientes que só querem adicionar 1+ linhas e/ou banda larga sem mexer no plano de voz vigente.
- **A renovação pode ser dividida entre vários planos, com quantidade de linhas personalizável por plano** (mudança de 21/08/2026, mesmo padrão já usado no incremento — ver 4.2): o consultor informa, por exemplo, "10 linhas de 20GB" + "20 linhas de 10GB" num cliente com 30 linhas de voz, em vez de um único plano igual pra toda a base. Cada grupo tem oferta + quantidade (`renewGrupos`); o valor da renovação é oferta × quantidade, somado entre todos os grupos. A tela mostra o total já alocado (soma das quantidades dos grupos) frente ao total de linhas de voz do cliente, pra o consultor conferir se bateu.
- Por padrão nasce **1 grupo já sugerido automaticamente** com a quantidade igual ao total de `linhas_voz` do cliente, usando a mesma lógica de sugestão de antes (mais barata quando o incremento está ligado, ou a "melhor renovação" quando não está). O consultor usa "+ Adicionar plano de renovação" para dividir em mais planos e "Remover" para tirar um grupo (só aparece quando há mais de um).
- A oferta de renovação escolhida **pode ser mais barata que o valor atual do cliente** — isso é desejável, não um problema: o sistema busca minimizar o custo da renovação (ou até reduzi-lo), já que a receita adicional vem do incremento (ver 4.2).
- O consultor pode trocar manualmente, em cada grupo, a oferta de renovação sugerida pelo sistema.
- Ligar/desligar o incremento **não reseta mais a divisão de planos de renovação já feita** pelo consultor — a sugestão automática só entra quando `renewGrupos` ainda estiver vazio.
- Ao aplicar um combo de "Destaques Convergentes" (ver 4.4.2) com a renovação ligada, o combo ajusta a oferta do **primeiro** plano de renovação, preservando os demais planos já configurados.

### 4.2 Incremento — linha(s) extra(s), composição de receita

- Incremento é uma ou mais linhas **adicionais** vendidas junto com a renovação, para compor receita/comissão. Não substitui nem reduz as linhas existentes.
- Ligado por padrão (`incluirIncremento = true`), mas o consultor pode desligar.
- **Suporta múltiplos incrementos por proposta** (ex.: cliente com 10 linhas pode renovar as 10 + adicionar 1 ou 2 incrementos). O consultor usa "+ Adicionar incremento" para incluir mais linhas e "Remover" para tirar.
- **Cada incremento é um grupo com quantidade de linhas, não uma linha por vez** (mudança de 12/08/2026): o consultor informa direto "10 linhas de 20GB" num único grupo, em vez de adicionar 10 linhas idênticas uma a uma. Cada grupo tem oferta + quantidade; o valor do incremento é oferta × quantidade, somado entre todos os grupos. Ex.: "10 linhas de 40GB" + "20 linhas de 12GB" são só 2 grupos, exibidos assim (agrupados) na tela, no PDF e no resumo — nunca linha a linha.
- **A fatura total pode cair mesmo somando incremento(s)**, se a economia obtida na renovação (ver 4.1) for maior que o custo do(s) incremento(s) somado(s). Esse é um resultado válido e esperado do modelo — não indica erro de cálculo.
- Cada incremento pode opcionalmente usar ofertas exclusivas de portabilidade (Pág. 59), habilitadas por um checkbox à parte que afeta a lista de ofertas disponíveis para todas as linhas de incremento da proposta.

### 4.3 Meta de comissão de 10% (delta da renovação)

- A régua de comissão "atinge a meta" é calculada **apenas sobre o delta da renovação** (oferta de renovação × linhas vs. valor atual do contrato) — não considera fibra, passaporte nem incremento, para não distorcer a leitura.
- Quando o incremento está incluído, o selo mostra "incremento incluído — comissão garantida" (a lógica de comissão por incremento independe do delta percentual da renovação).
- Quando o incremento está desligado, o selo mostra se a renovação sozinha atinge ou não os 10% de aumento.
- **Pendência conhecida (ver TODO no código, `_template.html`, função `computeProposal`)**: essa meta de 10% é, pela regra real de comissionamento, **por linha do cliente**, não sobre o valor total do contrato. Hoje a base de clientes só traz o valor total (`valor_contrato`) e a média por linha (`arpu`), sem o valor individual de cada linha (MSISDN). Enquanto isso não mudar, o cálculo usa o total/ARPU como aproximação. Se a planilha de clientes passar a trazer valor por linha, esse cálculo deve ser refeito por linha.

### 4.4 Banda larga (Claro Fibra)

- **A banda larga deve ser sugerida em todas as propostas**, independentemente de o cliente estar marcado como "cabeado" na base. (Antes o sistema só sugeria fibra para clientes cabeados — essa regra mudou.)
- Ligada por padrão (`incluirFixa = true`).
- Se o cliente não estiver marcado como cabeado na base, o sistema exibe um aviso pedindo para o consultor confirmar viabilidade técnica do endereço antes de fechar.
- Os valores usados são sempre os de preço **"Combinado"** do book (fibra vendida junto com plano móvel) — é assim que a Apex sempre vende, nunca fibra avulsa/"Single" (que é mais cara). Desde 11/08/2026 isso está explícito no código e na tela (antes o comentário/aviso dizia erroneamente "valor avulso").
- Só o plano 600MEGA tem preço promocional temporário (R$59,90 nos 3 primeiros meses, depois R$89,90/mês); os demais planos de fibra (400MEGA/800MEGA/1GIGA/5GIGA/10GIGA) são preço cheio, sem prazo.
- O desconto do pacote convergente por grupo de cidade (G1-G4) **ainda não está confirmado** — se o consultor souber o valor correto pra aquele cliente, deve ajustar manualmente.

### 4.4.1 Oferta de Convergência (fibra + linha móvel)

- Sempre que a proposta tem **fibra E pelo menos uma linha móvel** (renovação, incremento **ou portabilidade** — o book não diferencia entre elas pra esse fim), o sistema identifica e destaca isso como **Oferta de Convergência**: badge verde "Oferta de Convergência" na tela (logo abaixo do comparativo de valores) e nota "(Convergência)" no item "Claro Fibra" do PDF, com rodapé explicando o bônus.
- O book de agosto/2026 confirma que essa combinação (fibra + qualquer linha móvel) dá um **bônus de 30GB extra na franquia móvel** ("Mega Bônus") — o preço total da combinação é simplesmente a soma do preço "Combinado" da fibra com o preço da oferta móvel escolhida (conferido cruzando as tabelas de convergência do book com os preços avulsos de cada item — batem exatamente).
- Se a fibra estiver marcada mas **não** houver nenhuma linha móvel na proposta (nem renovação, nem incremento, nem portabilidade), o sistema mostra um aviso neutro — "bônus de convergência não se aplica" — em vez do badge de convergência, pra deixar claro que o bônus de 30GB só vale quando os dois itens estão juntos.
- Essa regra é calculada automaticamente (`computeProposal` → `convergenciaAtiva`), sem precisar de nenhuma ação manual do consultor além de marcar fibra + a linha móvel desejada.

### 4.4.2 Combos prontos "Destaques Convergentes" (`CONVERGENCIA_OFERTAS`)

Além da detecção automática acima (4.4.1), a tela de proposta tem uma seção opcional **"Oferta de Convergência — combo pronto do book"** com os combos nomeados da seção 1 do book ("Destaques Convergentes", Pág. 5-6), pra agilizar quando o consultor já sabe que vai vender fibra + móvel juntos:

- É um atalho opcional (toggle desligado por padrão) — ao ligar, aparece um seletor com os combos vendáveis e um botão "Aplicar combo à proposta", que ajusta de uma vez a velocidade da fibra e o plano móvel (da renovação, do incremento, ou do primeiro grupo de linhas, na proposta avulsa) pra combinação escolhida.
- Só **3 dos 4** combos do book entraram no sistema — o quarto ("Claro-fibra 1GIGA + Claro-pós 30GB") usa o plano regional do grupo RMG/RPS/RBS/RNE, que não é vendável pela Apex (fora de RSC/RSI, ver seção 1.1), mesma razão pela qual o `p57-30reg` já tinha sido removido da lista de planos móveis:
  - Fibra 1GIGA + Claro-pós 15GB (regional RSC/RSI, DDD 12-19) — 45GB total (15GB + 30GB Mega Bônus) — R$194,89/mês
  - Fibra 800MEGA + Claro-pós 12GB (nacional) — 42GB total — R$149,89/mês
  - Fibra 800MEGA + Claro-pós 40GB (nacional) — 70GB total — R$164,89/mês
- O preço de cada combo no book (ex.: R$194,89) é a referência do book para **fibra + 1 linha** nesse plano — é a mesma soma (fibra Combinado + móvel) já usada em 4.4.1, conferida linha a linha. Ao aplicar o combo, a proposta **não trava nesse valor fixo**: continua calculando o total real pela quantidade de linhas do cliente (a renovação multiplica o valor do plano móvel pelas linhas de voz, como sempre) — o combo só serve pra pré-preencher fibra + plano móvel de uma vez, não é uma tabela de preço própria.
- Escopo desta primeira versão: só os combos de **Fibra + Móvel** (seção 1 do book). Os combos de **Fibra + Soluções Digitais** (Microsoft 365 / Site Pronto, seção 2 do book) ficaram de fora — é um produto novo (preço, franquia) que ainda não foi modelado no sistema.

### 4.5 Claro Passaporte (uso internacional)

- Opcional, desligado por padrão.
- Cobertura Américas ou Europa, franquias de 5 a 40GB, valores conforme Pág. 79 do book anterior (não coberto pelo book de agosto/2026 — ver seção 5).
- Pacote "Mundo Total" é sempre opcional (nunca sugerido como obrigatório).
- **Pendência conhecida**: o mapeamento de qual cobertura (Américas/Europa) corresponde a qual faixa de preço ainda não foi confirmado pelo usuário — os rótulos na tela avisam "confirmar cobertura".

### 4.5.1 Outras ofertas — Claro Monitor e itens manuais (21/08/2026)

Seção opcional (nasce desligada/fechada) pra itens que não fazem parte do fluxo estruturado de linha/fibra/passaporte: hoje cobre o Claro Monitor e qualquer produto/serviço avulso que o consultor precise incluir na proposta sem estar modelado no sistema.

- **Claro Monitor** (gestão remota de dispositivos Android — bloqueio de apps/sites, geolocalização, apagar dados remotamente em caso de furto, inventário de dispositivos): o botão "+ Adicionar Claro Monitor" inclui o item já pré-preenchido no valor da **Jornada de Mobilidade** (R$5,00/mês por licença, 1 licença por linha móvel Claro, fidelidade de 24 meses — só essa jornada foi modelada, por ser a mais aderente ao perfil de cliente da Apex, que já tem linha Claro). A quantidade de licenças já nasce sugerida igual ao total de linhas de voz do cliente (cliente-da-base) ou 1 (avulsa), e o consultor pode ajustar livremente.
  - A **Jornada Radar** (pacote fechado de 30 licenças por R$150,00/mês, pra cliente sem linha móvel Claro, adicionais em múltiplos de 5) existe no book mas **não foi modelada** — fica pendente pra uma eventual necessidade futura.
  - O Claro Monitor é compatível só com dispositivos Android (limitação do produto, não do sistema).
- **Oferta manual**: o botão "+ Adicionar oferta manual" cria um item em branco com 3 campos livres — produto/serviço (texto), valor unitário (R$) e quantidade — pro consultor incluir qualquer produto/serviço combinado com o cliente que não esteja no book padrão (ex.: instalação, serviço avulso, produto de parceiro).
- Cada item soma `valor unitário × quantidade` no valor total da proposta (`extrasValor`, em `computeProposal`), aparece no resumo e como uma linha própria na tabela do PDF (nome do item + "qtd× valor/un").
- **Itens de "Outras ofertas" não entram na régua de meta de comissão de 10%** (seção 4.3), que continua calculada só sobre o delta da renovação — igual já acontecia com fibra, passaporte e incremento.
- Desligar o interruptor da seção **não apaga** os itens já configurados (mesmo comportamento do incremento, ver 4.2) — só zera a contribuição deles no total enquanto a seção estiver desligada; religar a seção mostra os itens de novo, do jeito que o consultor deixou.

### 4.6 Regras regionais (DDD) e área de atuação

- A Apex só vende nas regiões **RSC/RSI (São Paulo Capital/Interior — DDD 12 a 19)** — ver seção 1.1. Ofertas regionais do book fora dessa área (grupos RRS/RRE/RCO/RNO/RMG/RPS/RBS/RNE) foram **removidas do sistema**, não aparecem nem pra seleção manual.
- Para as ofertas regionais que **incluem** RSC/RSI (hoje: 15GB nacional/regional e 60GB portabilidade), o sistema marca automaticamente `ddds:[12..19]` e já sugere a oferta automaticamente pra clientes com esses DDDs — não precisa mais confirmação manual pra essas duas ofertas.
- Continua valendo o princípio geral: uma oferta regional só é sugerida automaticamente quando a lista de DDDs está confirmada; sem lista confirmada, a oferta fica disponível pra seleção manual do consultor.

## 5. Base de ofertas

Fonte atual (desde 11/08/2026): **"Claro-empresas & Canais Sinergia — PME Book Clareando", Agosto/2026** (documento enviado pelo usuário). Esse book é organizado por assunto (não mais por número de página como o anterior), então os blocos abaixo são identificados por categoria:

- **Nacional** (Claro pós empresas, Exclusivo CNPJ): ofertas de renovação/incremento "livres" (sem exigir portabilidade) — 12GB, 40GB, 70GB, 100GB e 150GB.
- **Regional** (respeitando a área de atuação da Apex — ver seção 1.1): o book de agosto/2026 associa faixas de GB a grupos de DDD nomeados (RSC/RSI/RRS/RRE/RCO/RNO de um lado, RMG/RPS/RBS/RNE de outro).
  - **15GB (R$44,99)** está no grupo RSC/RSI/RRS/RRE/RCO/RNO — como esse grupo inclui a área da Apex, a oferta foi mantida no sistema com **DDD 12 a 19** (RSC/RSI).
  - **30GB (R$44,99)** está no grupo RMG/RPS/RBS/RNE — esse grupo **não inclui** RSC/RSI, ou seja, fora da área de venda da Apex. Essa oferta foi **removida** do sistema (não aparece mais como opção pro consultor).
- **Portabilidade**: ofertas de incremento exclusivas para quem porta o número — 6GB, 21GB e 60GB (regional, grupo RSC/RSI, mantida com DDD 12-19). A variante de 25GB (regional, grupo RMG/RPS/RBS/RNE, fora da área da Apex) foi **removida** pelo mesmo motivo do 30GB acima.
- **Pág. 60** (book anterior): ofertas adicionais de renovação/incremento com input manual (via TCPJ/CPC) e redes sociais ilimitadas — não constam no book de agosto/2026, mas foram **mantidas como estavam** por decisão do usuário (não foram descontinuadas, só não foram reconfirmadas nesse documento).
- **Claro Passaporte** (uso internacional): não consta no book de agosto/2026 — mantido do book anterior, pendente de atualização específica.
- **Claro Fibra**: valores confirmados no book de agosto/2026, usando sempre o preço **"Combinado"** (fibra vendida junto com o plano móvel — que é como a Apex sempre oferece, nunca fibra avulsa) do grupo Grandes Mercados: 400MEGA R$79,90 · 600MEGA R$59,90 **só nos primeiros 3 meses**, depois R$89,90 (o preço avulso/"Single", que a Apex não usa, seria R$99,90) · 800MEGA R$109,90 · 1GIGA R$149,90 · 5GIGA R$449,90 · 10GIGA R$1.949,90. Confirmado que **só o 600MEGA** tem prazo promocional — os demais são preço cheio, sem prazo. Desconto de pacote convergente por grupo de cidade (G1-G4) segue **não confirmado**.

## 6. Pendências / itens a confirmar

- Conectar a regra de comissão (meta de 10% por linha, ver 4.3) ao valor real extraído da fatura pela "Analisar Fatura" (seção 22) — o usuário decidiu não usar ARPU como aproximação; o valor por linha vem da fatura analisada quando disponível. Ainda não implementado.
- Desconto do pacote convergente fibra+móvel por grupo de cidade (G1-G4).
- Mapeamento Américas × Europa no Claro Passaporte (não coberto pelo book de agosto/2026).
- Condição do bônus de 50GB (fibra + móvel, atualizado do book Set/2026 v3 — antes 30GB) para clientes não identificados como cabeados na base.
- Combo novo do book Set/2026 v3 (Claro-fibra 600MEGA + Claro-pós 71GB) não adicionado ao `CONVERGENCIA_OFERTAS` — franquia base ambígua (10GB+11GB), ver seção 21.
- Catálogo de "Soluções Digitais" (Claro Monitor Avançado, Blip Go, Site Pronto, Microsoft 365, Google Workspace etc., todos com preço no book Set/2026 v3) ainda não tem UI própria no painel — depende do seletor de tipo de proposta "renovação com inclusão de produtos de soluções digitais" ainda não implementado.

## 7. Exibição da diferença de valor (redução na fatura)

- Na prévia da proposta (tela) e no PDF, o valor/percentual de diferença **só aparece quando o total proposto é menor que o valor atual do contrato** (redução real, considerando renovação + incremento(s) + fibra + passaporte, tudo somado).
- Quando o total proposto é igual ou maior que o atual, essa linha simplesmente não aparece — a tela mostra só "Valor atual" e "Valor proposto", sem destacar aumento.

## 8. Identidade visual do PDF da proposta

- O PDF exibe o logo da Apex e o logo da Claro Empresas lado a lado no cabeçalho (antes só tinha o logo Apex), para reforçar que a proposta é respaldada pela Claro e gerar mais credibilidade com o cliente.
- Layout redesenhado no padrão de documento comercial formal (mesmo estilo visual de propostas de portabilidade/aparelho já usadas pela Apex): cabeçalho e rodapé em barra preta (repetidos em todas as páginas), título "PROPOSTA COMERCIAL" com subtítulo dinâmico conforme o tipo de proposta (renovação, avulsa, titularidade), grade com os dados do cliente (Cliente / Data de emissão / CNPJ / Consultor), seções "SITUAÇÃO ATUAL" e "NOVA PROPOSTA" em vermelho da marca (`#b3101f`), com a "Nova proposta" apresentada como tabela itemizada (cabeçalho vermelho, linhas zebradas).
- A caixa de destaque com o valor proposto passou a usar o vermelho da marca (`#b3101f`, mesma cor do cabeçalho de tabela) em vez do vinho antigo.
- Rodapé preto com nome da Apex, "Agente Autorizado Claro Empresas" + CNPJ da Apex, validade da proposta e numeração de página — repetido em todas as páginas caso a proposta tenha muitos itens (o PDF quebra automaticamente para uma nova página quando o conteúdo não cabe).
- O **conteúdo** da proposta não mudou nessa atualização — é a mesma comparação situação atual × nova proposta, com a diferença exibida só quando há redução (ver seção 7). Só o estilo visual foi atualizado, a pedido do usuário, tomando como referência um modelo de documento comercial já usado pela Apex.
- Subtítulo do cabeçalho: "Apex Smart Solutions — Parceiro autorizado Claro Empresas" (renovação); "Proposta avulsa — Nova aquisição / portabilidade" (avulsa concorrência); "Transferência de titularidade Claro — Pessoa Física para Jurídica" (titularidade).

### 8.0.1 Tabela de itens com subtotal e total

- A coluna "VALOR" da tabela "Nova proposta" virou "SUBTOTAL": cada linha mostra o valor unitário dentro da descrição (ex.: "5× 12GB — R$ 39,99/linha") e o subtotal já multiplicado pela quantidade na última coluna (ex.: R$ 199,95).
- Uma linha "TOTAL" fecha a tabela, somando todos os subtotais (renovação/grupos + incremento(s) + fibra + passaporte) — esse total é sempre igual ao "Valor proposto" mostrado na caixa vermelha logo abaixo, então o cliente consegue conferir a conta line a line antes de ver o valor final.

## 8.1 Benefícios inclusos (voz/dados) exibidos na proposta

- Todo plano móvel das Pág. 56/57/59 do book (renovação, incremento ou portabilidade) inclui, sem custo adicional e sem descontar da franquia de dados: **ligações ilimitadas** (fixo e celular, qualquer operadora do Brasil, usando o 21), **WhatsApp ilimitado** (voz, vídeo e mensagens) e **Waze ilimitado**. Esses 3 benefícios são universais — aparecem sempre que a proposta tem alguma oferta móvel (renovação, grupo de linha avulsa ou incremento), independentemente de qual plano específico foi escolhido.
- Como não temos os arquivos de logo oficiais do WhatsApp e do Waze, o PDF exibe **selos coloridos com a cor de cada marca** (preto para ligações, verde WhatsApp, azul/ciano Waze) em vez do logo oficial. Se o usuário fornecer os arquivos de logo reais, dá pra trocar os selos por eles.
- Além dos 3 benefícios universais, cada oferta específica pode ter **extras próprios** (campo `extras` em `OFFERS_MOBILE`), vindos do book: Claro Passaporte Américas 5GB incluso sem custo (planos 70/100/150GB da Pág. 57), Cloud 1,5TB (plano 150GB da Pág. 57), redes sociais ilimitadas sem descontar da franquia (planos da Pág. 60). Esses extras aparecem na proposta (tela e PDF) só quando a oferta que os tem foi realmente selecionada.
- Notas puramente operacionais (ex.: "Input manual via TCPJ/CPC", "Exclusivo portabilidade") **não aparecem** na lista de benefícios do PDF — são informação pro consultor, não benefício pro cliente — mas continuam visíveis no resumo da tela.
- **Pendência**: os extras "Américas 5GB" e "Cloud 1,5TB" foram atribuídos aos planos com base na extração de texto do book (Pág. 57), que reordena elementos visuais da página em PDF — vale conferir com o book original antes de uma venda grande se a associação plano×benefício está mesmo correta.

## 9. Validade da proposta

- Toda proposta gerada (tela e PDF) mostra a validade de **1 dia a partir da emissão** (data de emissão + 1 dia), para criar senso de urgência e deixar claro que os valores podem mudar depois desse prazo.

## 10. Proposta avulsa (prospect fora da base)

- Nova aba "Gerar Proposta", visível para todos os perfis (admin, supervisor, consultor), para gerar proposta comercial a um cliente que **ainda não está na base** — ex.: um prospect que hoje é cliente de outra operadora, ou uma linha totalmente nova.
- Formulário pede: tipo de proposta (ver abaixo), nome do cliente/empresa (obrigatório), CNPJ (opcional), cidade (opcional), DDD (obrigatório — usado para filtrar as ofertas regionais corretas), operadora atual (obrigatória só para o tipo Portabilidade), quantidade de linhas (obrigatório) e valor total que o cliente informou pagar hoje (obrigatório).
- Diferente da proposta de um cliente já cadastrado, aqui a "Situação atual" é o valor que o **próprio cliente informou** (não vem da nossa base), com aviso deixando isso explícito na tela e no PDF.
- Como o prospect ainda não é cliente Claro, não existe "renovação". A linha base da proposta usa as ofertas de **Aquisição** (Pág. 57/60) e, opcionalmente, **Portabilidade** (Pág. 59) — o consultor marca se o cliente vai portar o número ou não. É o mesmo pool de ofertas usado na seção de Incremento das propostas normais.
- **Quantidade de linhas atual x desejada**: o formulário pede quantas linhas o cliente tem hoje (usado para "Situação atual" e para calcular o valor médio por linha). A quantidade de linhas **desejada** com a Claro é definida na tela seguinte, através dos grupos de linha (ver abaixo) — pode ser igual, maior ou menor que a quantidade atual (ex.: tem 3 linhas na concorrência e quer 5 ou 6 com a Claro).
- **Grupos de linha (pode misturar aquisição e portabilidade no mesmo pedido)**: a linha base da proposta avulsa não é mais uma escolha única — é uma **lista de grupos**, cada um com tipo (Aquisição ou Portabilidade — só aparece a opção de tipo quando não é titularidade), quantidade de linhas e oferta. O consultor pode adicionar quantos grupos precisar ("+ Adicionar grupo de linhas") e remover os que não usar. Isso cobre o caso comum de um pedido parte portabilidade, parte linha nova (ex.: 3 linhas portadas de outra operadora + 3 linhas novas). O total de linhas do pedido é a soma da quantidade de todos os grupos. No tipo "Transferência de titularidade", todo grupo é automaticamente do tipo Aquisição (nunca portabilidade), mas ainda é possível ter vários grupos com ofertas diferentes.
- **Tipo de proposta avulsa**: o formulário tem um seletor com três tipos —
  - **Novo**: linha nova, sem portar número de lugar nenhum (ex.: cliente sem linha anterior, ou uma linha adicional nova). **Não pede operadora atual** — não existe serviço anterior a portar. Usa ofertas de Aquisição (Pág. 57/60).
  - **Portabilidade**: o cliente vai portar o número de outra operadora pra Claro. É o **único tipo que pede operadora atual** (obrigatório). Usa ofertas de Aquisição (Pág. 57/60) e também as exclusivas de Portabilidade (Pág. 59).
  - **Transferência de titularidade Claro — pessoa física para jurídica**: para um cliente que já é Claro (pessoa física) migrando para pessoa jurídica. Não pede operadora (já é Claro) e **nunca usa ofertas de portabilidade** — usa só as mesmas ofertas de Aquisição da Pág. 57/60, já que não é portabilidade de outra operadora.
  - O tipo escolhido só define o ponto de partida: dentro do formulário de grupos de linha (ver acima), o consultor ainda pode misturar Aquisição e Portabilidade no mesmo pedido nos tipos Novo/Portabilidade (não na Transferência de titularidade, que é sempre só Aquisição).
- Não existe meta de comissão de 10% na proposta avulsa (esse conceito é específico de renovação). A comissão vem da aquisição/portabilidade, do incremento e/ou dos itens à parte (fibra, passaporte).
- Fora essa diferença na origem do valor "atual" e no pool de ofertas da linha base, a proposta avulsa segue o mesmo padrão da proposta normal: incremento(s) opcionais, fibra sugerida por padrão, Passaporte opcional, diferença só exibida quando há redução, validade de 1 dia, logos Apex + Claro no PDF.

## 10.1 Funil de vendas (kanban)

Nova aba "Funil de Vendas", visível para todos os perfis, com um quadro kanban das propostas em andamento. Guarda as propostas no banco (tabela `propostas`, ver `supabase_schema.sql` seção 4) — antes disso, a proposta só existia como o PDF gerado na hora, sem nenhum registro persistente.

### Estágios e SLA

1. **Lead** — sem SLA. Card manual, criado pelo consultor pelo botão "+ Novo lead" antes de existir uma proposta formal (ex.: um contato inicial). Guarda nome, CNPJ/cidade/DDD opcionais, valor estimado opcional e uma observação livre.
2. **Proposta Enviada** — SLA de **24h**. Todo card entra aqui automaticamente assim que uma proposta é gerada em PDF (fluxo cliente-da-base, avulsa ou titularidade) — não precisa de nenhuma ação manual do consultor pra criar o card.
3. **Negociação** — SLA de **24h**. Movida manualmente pelo consultor (drag-and-drop ou pelo seletor "Mover para" dentro do card).
4. **Fechado/Ganho** — sem SLA, mas não é definitivo: se surgir uma nova negociação/nova proposta pro mesmo cliente, o consultor usa o botão "Gerar proposta" **dentro do próprio card** (não cria um card novo) — isso move o card de volta pra Proposta Enviada e reinicia o SLA.
5. **Fechado/Perdido** — sem SLA. Ao mover um card pra cá (por drag-and-drop ou pelo seletor), abre um mini-modal pedindo o motivo da perda (**opcional**, fica salvo no card).

O SLA é contado a partir de `estagio_entrada_em`, que é resetado toda vez que o card muda de estágio (inclusive quando volta de Fechado/Ganho pra Proposta Enviada). Card com SLA estourado (mais de 24h parado em Proposta Enviada ou Negociação) ganha um selo vermelho "SLA estourado" no card, tanto no kanban quanto no alerta do dashboard.

### Como um card nasce e é atualizado

- **Automático**: toda vez que `generateProposalPDF()` roda com sucesso (cliente da base, avulsa ou titularidade), um card novo é criado em Proposta Enviada — a não ser que a proposta tenha sido aberta a partir de um card já existente (ver abaixo), caso em que ESSE card é atualizado em vez de duplicar.
- **Manual**: o botão "+ Novo lead" cria um card direto no estágio Lead, sem proposta ainda.
- **Reabrir um card pra gerar nova proposta**: todo card (inclusive Lead e Fechado/Ganho) tem um botão "Gerar proposta", que reabre o formulário de proposta pré-preenchido com os dados salvos no card (nome, CNPJ, cidade, DDD, tipo avulsa/titularidade, operadora atual). Ao gerar o PDF a partir daí, o card é atualizado (não duplicado) e volta pra Proposta Enviada.
- Cada card guarda um snapshot dos dados do cliente/proposta em uma coluna `dados` (jsonb), usado justamente pra poder reabrir e regenerar a proposta depois.
- **Limitação conhecida**: gerar uma proposta a partir da busca de clientes ou da aba "Gerar Proposta" avulsa (sem passar pelo card) **sempre cria um card novo**, mesmo que já exista um card aberto pra aquele mesmo cliente — não há hoje uma tentativa automática de "achar o card certo" por nome/CNPJ, pra evitar o risco de juntar duas negociações diferentes por engano. Se o consultor quiser continuar a mesma negociação, deve reabrir a proposta a partir do card (botão "Gerar proposta" dentro do card), não pela busca.

### Toda movimentação é registrada

Toda mudança de estágio — manual (drag-and-drop ou seletor) ou automática (nova proposta gerada) — grava uma linha em `propostas_historico` (estágio anterior, estágio novo, quem moveu, quando, e a nota/motivo quando houver). O histórico completo de cada card fica visível ao clicar nele.

### Visibilidade por perfil

- **Consultor**: só vê e movimenta os próprios cards (RLS restringe por `consultor_id`). Não existe filtro de consultor na tela dele (não faz sentido, só tem os dele).
- **Admin / Supervisor**: veem o funil consolidado de todos os consultores no mesmo kanban, com um filtro dropdown pra focar em um consultor específico. Cada card mostra o nome do consultor dono (com um selo com as iniciais), pra identificar visualmente de quem é cada proposta. Podem mover qualquer card (RLS permite update pra admin/supervisor em qualquer linha).

### Dashboard na tela de entrada

A aba "Buscar Clientes" (tela de entrada, primeira aba após login) mostra, só para consultores, um resumo simples com a contagem de cards em cada estágio e um alerta vermelho clicável quando há proposta(s) com SLA estourado (leva direto pra aba Funil de Vendas). Fica escondido se o consultor ainda não tem nenhum card. Para admin/supervisor esse resumo fica escondido — a visão consolidada deles já é o próprio kanban na aba Funil de Vendas.

### Pendência

- O SLA de 24h é fixo no código (`FUNIL_ESTAGIOS` em `_template.html`) — se precisar de SLA diferente por estágio ou por tipo de proposta, é só ajustar essa constante.
- Não existe hoje uma forma de excluir um card do funil (só admin tem permissão no banco via RLS, mas não tem botão na interface) — se aparecer necessidade de "arquivar"/remover, precisa de uma tela específica.

## 11. Processo de deploy (apexsmart.com.br)

- O painel roda em `apexsmart.com.br/public_html/painel_clientes_apex.html`, atualizado via SSH/SFTP (host 45.152.46.187:65002, hospedagem Hostinger).
- **Sempre pedir autorização antes de subir uma atualização** — nunca subir automaticamente sem confirmar antes.
- **Antes de sobrescrever, fazer backup da versão que está no ar**, copiando para `~/backups_painel_clientes_apex/` (fora da `public_html`, não acessível pelo navegador), com data/hora no nome do arquivo. Isso permite reverter rapidamente se algo der errado.
- Depois do upload, conferir o MD5 do arquivo remoto contra o local para garantir que subiu certinho.
- Não subir nada além do `painel_clientes_apex.html` sem pedido explícito — não mexer no `index.html` (home page da empresa) nem nos outros arquivos que já estão na pasta.
- **Sempre gerar o `painel_clientes_apex.html` a partir de `_template.html` usando o script `build_painel.py`** (nunca fazer substituição manual/parcial dos placeholders). O script substitui os 4 placeholders (`__SUPABASE_URL__`, `__SUPABASE_ANON_KEY__`, `__APEX_LOGO_B64__`, `__CLARO_LOGO_B64__`) e falha alto se sobrar algum — evita repetir o incidente da seção 11.1.

### 11.1 Incidente (05/08/2026) — login quebrado por placeholder não substituído

- Ao regenerar o painel após o redesign do PDF, a substituição foi feita manualmente e só trocou os logos, esquecendo `__SUPABASE_URL__` e `__SUPABASE_ANON_KEY__`. O arquivo subiu para produção com esses placeholders literais no lugar da URL/chave do Supabase, quebrando toda comunicação com o backend — inclusive o login — para todos os usuários.
- Detectado pelo próprio usuário ("meu login não consegue mais acessar"). Corrigido no mesmo dia: gerado novo arquivo com todos os placeholders preenchidos, backup do arquivo quebrado guardado em `backups_painel_clientes_apex/` (sufixo `_QUEBRADO`), upload da versão corrigida e conferência de MD5.
- **Correção estrutural**: criado `build_painel.py`, que centraliza a geração do painel e trava (erro explícito) se qualquer placeholder `__X__` ficar sem substituição — ver seção 11 acima.

## 12. Verificação de cobertura de banda larga (KMZ)

Sinaliza pro consultor se um endereço (CEP + número) provavelmente tem cobertura de rede fixa (HFC/GPON) da operadora, a partir do mapa de rede em KMZ que a Apex recebe da Claro — sem depender de confirmação manual de viabilidade técnica a cada proposta.

### 12.1 Como funciona

- **Fonte dos dados**: o admin sobe o(s) arquivo(s) `.kmz` da operadora (um por cidade) na aba "Base de Dados". O parsing é feito no navegador (JSZip + DOMParser): o `.kmz` é descompactado, o `.kml` interno é lido, e todo ponto de `Point`/`LineString`/`Polygon` é extraído junto com a rede de origem (pasta "HFC" ou "GPON" dentro do KML). O resultado — uma lista de `[latitude, longitude, rede]` — é salvo por cidade na tabela `cobertura_kmz` do Supabase. O `.kmz` em si não é armazenado, só os pontos extraídos.
- **Nome da cidade**: lido automaticamente do nome do arquivo (padrão observado nos arquivos da operadora: `SP - CAMPINAS - 06.07.2026.kmz` → "Campinas"). Se o nome não bater nesse padrão, o sistema pergunta a cidade antes de salvar. Subir de novo o arquivo de uma cidade sobrescreve a versão anterior dela (upsert por cidade normalizada).
- **Geocodificação**: CEP + número são convertidos em latitude/longitude via Google Maps Geocoding API. A chave da API fica guardada na tabela `config` do Supabase (não fixa no código), editável pelo admin na aba "Base de Dados" sem precisar de novo deploy.
- **Cálculo de cobertura**: distância (fórmula de haversine) do endereço geocodificado até o ponto de rede mais próximo cadastrado para a cidade. **Cobertura = ponto de rede a até 150 metros de distância** — essa é a distância máxima permitida da CTO (caixa de terminação óptica) para instalação de banda larga, então é o raio tecnicamente correto pra essa checagem (raio inicial de 50m foi ajustado pra 150m em 06/08/2026 depois de confirmado o limite real com a operadora).
- **Resultado sempre rotulado como estimativa**: a tela deixa explícito que isso não substitui a confirmação oficial de viabilidade técnica da Claro.

### 12.2 Onde é usado

- ~~Aba dedicada "Verificar Cobertura"~~ — **removida em 25/09/2026** (pedido do Rafael: não estava sendo usada). A busca avulsa por CEP e o mapa (seção 12.3) saíram junto; o script do mapa do Google deixou de ser carregado (a geocodificação de CEP continua, usada pela checagem dentro da proposta). Ver seção 44.
- **Dentro do fluxo de proposta**: ao marcar "Incluir Claro fibra" (tanto em cliente da base quanto em proposta avulsa), aparece um mini-formulário de CEP + número pra checar a cobertura ali mesmo, sem sair da tela. Na proposta avulsa, o campo CEP do formulário inicial pré-preenche esse campo.

### 12.3 Mapa de cobertura (visão aérea/satélite)

**Removido em 25/09/2026 junto com a aba** — mantido aqui só como histórico.

Na mesma aba "Verificar Cobertura", abaixo da busca por CEP, tem um mapa (Google Maps, view padrão "hybrid" — satélite com nomes de ruas) com um seletor de cidade. Cada ponto do KMZ vira uma mancha de cobertura semi-transparente com o raio de cobertura (150m) — laranja para HFC, azul para fibra (GPON) — com checkbox pra ligar/desligar cada camada. A opacidade é baixa de propósito, pra dar pra ver ruas e nomes por baixo das manchas.

- **Por que manchas e não pino por ponto**: cidades grandes chegam a dezenas de milhares de pontos extraídos do KMZ (Campinas tem mais de 25 mil). Um pino por ponto travaria o navegador; as manchas mostram a área de cobertura de fato (raio real considerado na checagem), e onde se sobrepõem indica mais de um ponto de rede próximo.
- **Como é desenhado**: overlay de canvas próprio (`google.maps.OverlayView`), não o `HeatmapLayer` da API — o Google descontinuou essa funcionalidade nas versões atuais do Maps JavaScript API.
- **Carregamento sob demanda**: o script do Google Maps só é carregado quando a aba "Verificar Cobertura" é aberta pela primeira vez (não pesa o resto do painel) e a instância do mapa é reaproveitada ao trocar de cidade (não recria o mapa a cada troca).
- **Integração com a busca por CEP**: ao verificar um endereço específico, se a cidade encontrada tiver KMZ cadastrado, o mapa seleciona essa cidade automaticamente, centraliza e dá zoom no endereço, e marca um pino verde (coberto) ou vermelho (sem cobertura próxima) — sem precisar trocar de tela.

## 13. Movimentação da base (comparativo antes/depois entre uploads)

A cada envio de planilha na aba "Base de Dados" (só admin), o painel compara a base atual com a planilha nova **antes** de substituir, e registra o que mudou — sem isso, o upload simplesmente trocava a base sem deixar rastro de quem saiu, entrou ou mudou.

### 13.1 Como a comparação funciona

- **Chave de comparação**: CNPJ normalizado (só dígitos — "11.222.333/0001-44" e "11222333000144" são tratados como o mesmo cliente). Registros sem CNPJ (de qualquer um dos dois lados) ficam de fora da comparação — o upload informa quantos foram esses.
- **CNPJ duplicado** na mesma planilha: fica só a primeira ocorrência pra fins de comparação (não trava o upload).
- **Saída**: CNPJ que estava na base atual e não está mais na planilha nova.
- **Entrada**: CNPJ que não estava na base atual e apareceu na planilha nova.
- **Mudança**: CNPJ presente nos dois, mas algum campo rastreado é diferente — linhas de voz, linhas fixas, valor do contrato, cidade, ou se o cliente passou a ser (ou deixou de ser) cabeado. Mudança de razão social sozinha **não** gera registro de mudança (não é um campo rastreado). O tempo de contrato de voz (`tempo_contrato_voz`) também **não** é rastreado aqui de propósito — ele sobe naturalmente todo mês pra todo mundo, então tratá-lo como "mudança" geraria um evento pra base inteira a cada upload; ele é usado separadamente pra calcular aptidão (ver regra abaixo) e "renovaram".
- Cada evento detectado vira uma linha na tabela `clientes_movimentacao`, com um retrato completo do cliente antes e depois (`dados_antes`/`dados_depois` em JSON) — histórico permanente, nunca apagado, mesmo que a base seja substituída de novo depois.
- **Permaneceram**: CNPJs presentes nos dois lados (não é saída, não é entrada) — inclui quem não mudou nada e quem teve alguma mudança de campo. É a base de comparação pra medir retenção de carteira.
- **Regra de aptidão para renovação (11/08/2026)**: a planilha da base deixou de trazer uma coluna explícita de "apto/não apto" — a partir de agora um cliente é considerado **apto para renovação quando o tempo de contrato de voz (`tempo_contrato_voz`) é maior que 15 meses**. Essa regra é calculada em todo lugar do painel que mostra aptidão (busca de clientes, modal de detalhe, movimentação da base), não depende mais de nenhum texto vindo da planilha.
- **Possível renovação (sinal positivo)**: quando um cliente **permanece na base** e seu tempo de contrato de voz **cai de >15 pra ≤15 meses** entre um upload e o outro — sinal de que o contrato foi resetado porque a renovação foi fechada com ele (por isso ele deixou de aparecer como "apto pendente", mas não foi perdido). Esse cálculo é feito direto entre o retrato antigo e o novo de cada cliente que permaneceu, independente de ter gerado ou não um registro de "mudança" (já que `tempo_contrato_voz` sozinho não é campo rastreado, como explicado acima).
- Cada upload também grava **um resumo agregado** na tabela `clientes_movimentacao_resumo` (total antes, total depois, saíram, entraram, mudaram, permaneceram, possíveis renovações, quem fez e quando) — é essa tabela que alimenta o card "Última atualização da base" (seção 13.3), pois "quantos permaneceram" e "quantas renovações prováveis" não dá pra recalcular de forma confiável a partir só dos eventos individuais (uploads em chunks, sem um identificador de "lote").
- Antes de confirmar o upload, o admin já vê um resumo (quantos saíram/entraram/mudaram/permaneceram, e quantas possíveis renovações) na própria caixa de confirmação.

### 13.2 Dashboard "Movimentação da Base" (só admin)

Nova aba, visível só para Administrador (mesma visibilidade da aba "Base de Dados"):

- **Cards de resumo** (últimos 30 dias): quantos saíram, entraram, mudaram; quantos saíram **estando aptos para renovação** (destacado em vermelho — é a perda mais evitável, indica que o cliente estava pronto pra fechar e foi perdido de qualquer forma); valor de contrato perdido (soma do `valor_contrato` de quem saiu) e ganho (soma de quem entrou), e o saldo entre os dois.
- **Clique no número de "saíram"/"entraram"/"mudaram"** abre o analítico completo daquele tipo — todos os registros dos últimos 30 dias, não só de um dia — já com o filtro de tipo pré-selecionado, pronto pra exportar.
- **Gráfico de barras** (Chart.js) com entradas x saídas x mudanças por dia, últimos 30 dias. Clique numa barra abre o detalhe só daquele dia específico.
- **Tabela de detalhe** (aberta pelo card de resumo ou pela barra do gráfico): tipo, CNPJ, razão social, cidade e o que mudou especificamente (para "mudança", mostra campo por campo o valor antes → depois). Tem filtro por tipo (saída/entrada/mudança), que já refiltra a tabela aberta na hora.
- **Exportar Excel**: gera um `.xlsx` de verdade (via SheetJS, a mesma biblioteca usada pra ler a planilha da base) com a lista atualmente filtrada — pronto pra abrir direto no Excel. Colunas: Tipo, CNPJ, Razão Social, Cidade, **Linhas**, **Valor Contrato**, **Apto Renovação** e **Meses de Contrato** (cada um em coluna separada, não misturado em texto livre), além de "Detalhe" (o resumo textual, útil principalmente pra "mudança" — mostra campo a campo o que mudou) e Data. Pra saída usa o retrato do cliente antes de sair; pra entrada/mudança usa o retrato mais recente.

### 13.3 Card "Última atualização da base" (retenção, em tempo real)

Card no topo da aba "Movimentação da Base", separado do resumo de 30 dias — aqui os números são calculados **em tempo real, direto da base atual**, não do histórico de eventos:

- **Clientes na base**: contagem atual de `clientes`.
- **Linhas totais**: soma de `linhas_voz + linhas_fixas` de todos os clientes ativos na base.
- **Permaneceram** e **possíveis renovações**: vêm do resumo do **último upload** feito (`clientes_movimentacao_resumo`, o mais recente por data).
- **Aptos para renovação (hoje)**: contagem, calculada na hora a partir da base atual, de quantos clientes têm `tempo_contrato_voz` maior que 15 meses (ver regra de aptidão na seção 13.1) — é diferente de "quem saiu estando apto" (seção 13.2), que olha o histórico de saídas.
- **Data da última atualização**: quando o último upload foi processado.
- **Clique no número de "aptos para renovação"** abre o mesmo card de detalhe usado pela movimentação, mas num modo à parte: lista todos os clientes aptos agora (CNPJ, razão social, cidade, linhas, valor de contrato, apto renovação, meses de contrato), sem o filtro de tipo (que não se aplica aqui), com exportação para `.xlsx` (`clientes_aptos_renovacao.xlsx`) — dá pra um consultor priorizar contato com quem está pronto pra renovar, já vendo há quanto tempo o contrato está ativo.

## 14. Changelog

- **04/08/2026** — Regra de renovação redefinida como sempre obrigatória (nenhuma linha existente pode ser extinta); incremento passou a ser item separado e opcional de composição de receita. Selo de meta de 10% passou a considerar só o delta da renovação (não misturar com fibra/passaporte/incremento). Registrado TODO: meta de 10% deveria ser por linha, não sobre o total (aguardando dado de valor por linha na base).
- **04/08/2026** — Banda larga (fibra) passou a ser sugerida em todas as propostas, não só para clientes cabeados. Proposta passou a suportar múltiplos incrementos (adicionar/remover linhas de incremento), permitindo, por exemplo, renovar as linhas existentes de um cliente com 10 linhas e ainda somar 1 ou 2 incrementos, podendo reduzir a fatura total se a renovação escolhida for mais barata que o valor atual.
- **04/08/2026** — Diferença de valor (tela e PDF) agora só é exibida quando há redução real na fatura. PDF passou a incluir o logo da Claro Empresas ao lado do logo Apex e adotou a cor vinho da Claro na caixa de destaque, para reforçar credibilidade. Adicionada validade de 1 dia à proposta.
- **04/08/2026** — Busca de clientes passou a exigir no mínimo 3 caracteres para iniciar (antes disparava com 1 caractere).
- **04/08/2026** — Busca de clientes restrita a razão social, CNPJ e telefone (removidos e-mail e nome do administrador), depois de observar que buscas curtas em campos numéricos/alfanuméricos longos geravam muitos resultados sem relação aparente com o termo buscado.
- **04/08/2026** — Lista de resultados da busca passou a mostrar em qual campo o termo foi encontrado (ex.: "Encontrado em: Telefone 1 (11912340000)"), para dar transparência sobre por que aquele cliente apareceu — útil principalmente quando o match é em tel1/tel2, que não aparecem em outro lugar do card.
- **04/08/2026** — Renovação deixou de ser obrigatória na proposta: agora é opcional (ligada por padrão), podendo ser desmarcada para clientes que não querem trocar o plano atual, gerando propostas só de incremento e/ou só de banda larga.
- **04/08/2026** — Nova aba "Gerar Proposta" (visível para todos os perfis) para gerar proposta avulsa a um prospect fora da base, usando ofertas de aquisição/portabilidade em vez de renovação, com o valor "atual" vindo do que o próprio cliente informou pagar na concorrência.
- **04/08/2026** — Proposta avulsa passou a diferenciar quantidade de linhas atual (o que o cliente tem hoje) de quantidade desejada (o que ele quer com a Claro, podendo ser maior). Adicionado o tipo "Transferência de titularidade Claro — pessoa física para jurídica", que usa só ofertas de aquisição (Pág. 57/60), sem portabilidade e sem pedir operadora atual.
- **04/08/2026** — Linha base da proposta avulsa virou uma lista de grupos (tipo + quantidade + oferta), permitindo misturar aquisição e portabilidade no mesmo pedido (ex.: parte das linhas portadas, parte novas).
- **05/08/2026** — Corrigido: grupo de portabilidade agora mostra todos os planos de aquisição da Pág. 57/60 além das promoções exclusivas da Pág. 59 (antes só mostrava as exclusivas). Aquisição sem portar número continua só com os planos normais da Pág. 57/60.
- **05/08/2026** — Painel publicado em `apexsmart.com.br` via SSH/SFTP. Definido processo de deploy: sempre pedir autorização antes de subir, e sempre fazer backup da versão anterior antes de sobrescrever (ver seção 11).
- **05/08/2026** — PDF da proposta redesenhado visualmente no padrão de documento comercial formal (cabeçalho/rodapé em barra preta repetidos em todas as páginas, grade de dados do cliente, seções e tabela de itens em vermelho da marca, quebra automática de página). Conteúdo da proposta não mudou, só o estilo visual (ver seção 8).
- **05/08/2026** — Incidente e correção: regeneração manual do painel esqueceu de substituir os placeholders de URL/chave do Supabase, quebrando o login de todos os usuários por algumas horas. Corrigido e criado `build_painel.py` para centralizar e travar esse processo (ver seção 11.1).
- **05/08/2026** — Adicionada seção "Benefícios inclusos" na "Nova proposta" do PDF: ligações ilimitadas, WhatsApp ilimitado e Waze ilimitado (universais a qualquer plano móvel), com selos coloridos (cor da marca, já que não há o logo oficial), além da lista de extras específicos de cada oferta (Américas, Cloud, redes sociais) tirados do book (ver seção 8.1). Corrigido também um bug de exibição pré-existente: "Redução de -R$ X (-Y%)" tinha o sinal negativo duplicado — agora mostra "Redução de R$ X (Y%)".
- **05/08/2026** — Criado o funil de vendas (kanban): nova aba "Funil de Vendas", tabela `propostas` no Supabase (antes as propostas não ficavam salvas em lugar nenhum, só existiam como o PDF gerado na hora). Estágios Lead → Proposta Enviada (SLA 24h) → Negociação (SLA 24h) → Fechado/Ganho ou Fechado/Perdido, com toda movimentação registrada em `propostas_historico`. Card nasce automaticamente ao gerar uma proposta; consultor pode reabrir qualquer card pra gerar nova proposta (atualiza o mesmo card, sem duplicar). Consultor só vê os próprios cards; admin/supervisor veem o funil consolidado com o nome do consultor em cada card. Dashboard simples com contagem por estágio e alerta de SLA estourado na tela de entrada (só pra consultor). Ver seção 10.1.
- **05/08/2026** — Tabela "Nova proposta" do PDF ganhou coluna de subtotal (valor unitário × quantidade) e uma linha de TOTAL fechando a tabela, antes da caixa com o valor proposto final — deixa a conta auditável linha a linha em vez de só mostrar o valor por linha. Ver seção 8.0.1.
- **05/08/2026** — Corrigido: o botão "X" e o clique fora do modal não fechavam a janela de detalhe do card do funil (faltava vincular os eventos).
- **06/08/2026** — "Tipo de proposta" avulsa passou de 2 para 3 opções: **Novo** (linha nova, sem portar número — não pede operadora), **Portabilidade** (porta número de outra operadora — único tipo que pede operadora atual) e **Transferência de titularidade** (sem alteração). Antes, "Cliente de outra operadora" misturava aquisição e portabilidade num tipo só e sempre pedia a operadora, mesmo quando o cliente não tinha linha anterior a portar. Ver seção 10.
- **06/08/2026** — Criada a verificação de cobertura de banda larga por CEP + número, a partir do mapa de rede (KMZ) da operadora: nova aba "Verificar Cobertura" (todos os perfis), upload de KMZ pelo admin na aba "Base de Dados" (parsing client-side, extrai pontos HFC/GPON por cidade), configuração da chave do Google Maps pelo admin (geocodificação), e uma checagem rápida embutida no fluxo de proposta ao marcar "Incluir Claro fibra". Cobertura é estimada por proximidade (raio de 50m do ponto de rede mais próximo), sempre rotulada como estimativa — não substitui a confirmação oficial da Claro. Ver seção 12.
- **06/08/2026** — Adicionado mapa de cobertura (visão aérea/satélite, Google Maps) na aba "Verificar Cobertura", com seletor de cidade e camadas HFC/GPON independentes. Cada ponto do KMZ vira uma mancha de cobertura semi-transparente (laranja = HFC, azul = fibra/GPON), desenhada com um overlay de canvas próprio (o `HeatmapLayer` original foi descontinuado pelo Google e precisou ser substituído). Integrado com a busca por CEP: ao achar um endereço, o mapa seleciona a cidade automaticamente e marca o ponto com pino verde/vermelho conforme o resultado. Ver seção 12.3.
- **06/08/2026** — Raio de cobertura ajustado de 50m para **150m**, distância máxima real permitida da CTO pra instalação de banda larga (o valor de 50m inicial era uma estimativa conservadora; 150m é o número correto confirmado com a operadora). Afeta tanto a checagem por CEP quanto o raio das manchas no mapa. Ver seção 12.1.
- **06/08/2026** — Transparência das manchas do mapa de cobertura aumentada (opacidade de 0,35 para 0,16), pra dar pra ver ruas e nomes de rua por baixo. Ver seção 12.3.
- **06/08/2026** — Criada a movimentação da base: todo upload de planilha agora compara a base atual com a nova (por CNPJ) antes de substituir, registrando quem saiu, quem entrou e quem mudou algum campo relevante (apto, linhas, valor, cidade, cabeado) em `clientes_movimentacao` — histórico permanente. Nova aba "Movimentação da Base" (só admin) com cards de resumo (incluindo valor de contrato perdido/ganho e clientes aptos que saíram), gráfico de entradas x saídas por dia, e detalhe exportável ao clicar num dia. Ver seção 13.
- **11/08/2026** — Cards de resumo da "Movimentação da Base" (saíram/entraram/mudaram) ficaram clicáveis: abrem o analítico completo daquele tipo nos últimos 30 dias (não só de um dia), com o filtro já pré-selecionado. Exportação trocada de CSV pra **.xlsx de verdade** (SheetJS), pronta pra abrir no Excel. Ver seção 13.2.
- **11/08/2026** — Adicionado o card "Última atualização da base" (retenção, em tempo real): clientes na base, linhas totais, quantos permaneceram e possíveis renovações (do último upload), e quantos estão aptos para renovação agora — com o número de aptos clicável, abrindo analítico exportável para Excel. Nova tabela `clientes_movimentacao_resumo` guarda o resumo agregado de cada upload (necessário porque "permaneceram"/"renovaram" não davam pra recalcular de forma confiável só com os eventos individuais). Ver seções 13.1 e 13.3.
- **11/08/2026** — Exportações Excel da "Movimentação da Base" (analítico geral e "aptos para renovação") passaram a trazer quantidade de linhas, valor de contrato, apto para renovação e meses de contrato (`tempo_contrato_voz`) em colunas separadas, em vez de só dentro do texto livre "Detalhe" — facilita filtrar/somar direto na planilha. Ver seções 13.2 e 13.3.
- **11/08/2026** — Corrigido bug: o card "Última atualização da base" ficava travado em "carregando..." indefinidamente sempre que a consulta do card "Resumo (30 dias)" falhasse (as duas estavam encadeadas, uma dependia da outra terminar sem erro). Agora as duas consultas rodam de forma independente e qualquer erro aparece na tela ("Erro: ...") em vez de deixar o card preso.
- **11/08/2026** — Achada e corrigida a causa raiz do travamento acima: o link do Chart.js no `<head>` apontava pra uma versão (4.4.4) que não existe mais no CDN cdnjs (retornava 404), então a biblioteca nunca carregava e `renderMovChart()` sempre lançava "Chart is not defined" — antes da correção anterior, esse erro travava a aba inteira sem aviso. Link atualizado pra versão 4.5.0 (confirmada ativa no CDN).
- **11/08/2026** — Mudança de regra de negócio: a planilha da base deixou de trazer a coluna "apto/não apto para renovação". A aptidão agora é **calculada** (não lida da planilha): cliente apto = tempo de contrato de voz maior que 15 meses. Afeta o selo "Apto para renovação" na busca e no modal de detalhe do cliente, e os cálculos de "saíram estando aptos", "aptos para renovação (hoje)" e "possíveis renovações" na Movimentação da Base. O campo antigo `apto_renovacao` deixou de ser usado pra qualquer decisão do painel.
- **11/08/2026** — Book de ofertas atualizado pro "Claro-empresas & Canais Sinergia — PME Book Clareando, Agosto/2026" (enviado pelo usuário). Removida a oferta nacional de 30GB (R$44,99), que no book novo passou a ser regional; as duas variantes regionais de 15GB (antes com DDDs distintos) foram unificadas em uma única entrada de 15GB regional, e criada uma nova entrada de 30GB regional — ambas sem DDD específico confirmado (o book novo não lista), mesmo tratamento já usado pra outra faixa regional antes. Ofertas nacionais de 12GB/40GB/70GB/100GB/150GB e Claro Fibra permaneceram com os mesmos valores. Os planos da Pág. 60 (book anterior, redes sociais ilimitadas/TCPJ-CPC) e o Claro Passaporte foram **mantidos sem alteração**, por não constarem neste book novo (decisão do usuário: não remover). Ver seção 5.
- **11/08/2026** — Registrada a área de atuação regional da Apex (seção 1.1): só RSC/RSI (São Paulo Capital/Interior, DDD 12-19). Com isso, a oferta regional de 15GB passou a ter DDD 12-19 confirmado (em vez de "sem DDD"), e as ofertas de 30GB (regional, grupo RMG/RPS/RBS/RNE) e 25GB portabilidade (mesmo grupo) foram **removidas** do sistema por não serem vendáveis pela Apex — evita mostrar ao consultor uma oferta que não pode ser fechada. Corrigida também a nota de preço do Claro fibra 600MEGA: confirmado que o valor promocional (R$59,90) vale só nos primeiros 3 meses, depois R$89,90/mês no preço "Combinado" (venda casada com plano móvel, que é como a Apex sempre vende) — confirmado que os demais planos de fibra (400MEGA/800MEGA/1GIGA/5GIGA/10GIGA) não têm prazo promocional, é preço cheio direto. Ver seções 1.1 e 5.
- **11/08/2026** — Criada a detecção automática de **Oferta de Convergência**: quando a proposta tem fibra + qualquer linha móvel (renovação, incremento ou portabilidade), o sistema destaca isso com um badge na tela e uma nota no PDF, explicando o bônus de 30GB (Mega Bônus) do book. Corrigido também o aviso desatualizado do seletor de fibra, que dizia "valor avulso" quando na verdade o app sempre usa o preço "Combinado". Ver seções 4.4 e 4.4.1.
- **12/08/2026** — Redesign da tela "Gerar Proposta" (interface, sem mudança de regra de negócio): resumo (valor atual/proposto/redução/Convergência/meta) passou a ficar sempre visível no topo, em vez de só aparecer depois de rolar toda a tela; as seções Renovação, Incremento, Claro Fibra e Claro Passaporte viraram blocos que abrem/fecham (accordion) com um interruptor (toggle) pra ligar/desligar cada item, abrindo sozinhas quando estão ativas e ficando fechadas quando não estão em uso. Objetivo: reduzir a quantidade de informação exibida de uma vez, sem remover nenhum campo ou cálculo existente. Ver seção 15.
- **29/09/2026** — Criada a sincronização automática da produção via API do NeoSales (tabela separada `producao_pedidos_neo`, Edge Function `sync-producao`, agendada no pg_cron de hora em hora). O painel continua lendo `producao_pedidos`; a troca de fonte só acontece depois de conferir a paridade da carga inicial. Ver seção 50.
- **29/09/2026** — Fase 2 da sincronização NeoSales: o Dashboard de Produção passa a ler a produção sincronizada (a tabela do upload manual vira backup e `producao_pedidos` vira uma view sobre `producao_pedidos_neo`); o upload de planilha saiu da aba "Upload Dash", que agora mostra o status da sincronização. Ver seção 51.
- **30/09/2026** — Criado o alerta de sincronização parada da produção (Edge Function `alerta-sync-producao`, tabela `producao_sync_alerta`, job de 15 em 15 minutos): abre um alerta quando passa de 3 horas sem sincronização bem-sucedida e avisa pelo Telegram, quando o canal estiver configurado. Ver seção 52.

## 15. Interface da tela "Gerar Proposta" (redesign 12/08/2026)

Mudança só de interface (front-end) — nenhum campo, cálculo ou regra de negócio foi alterado.

- **Resumo sempre visível no topo**: logo abaixo da "Situação atual" fica um cartão destacado com valor atual, valor proposto, redução na fatura (quando houver), o badge de Oferta de Convergência (ver seção 4.4.1) e o indicador de meta de 10% — antes esse comparativo só aparecia depois de rolar a tela inteira, ao final do formulário.
- **Seções em acordeão**: Renovação/Aquisição, Incremento, Claro Fibra e Claro Passaporte viraram seções que abrem e fecham (`<details>`), cada uma com um interruptor (toggle) para ligar/desligar aquele item da proposta. Uma seção abre sozinha quando está ativa (ex.: Renovação ligada = seção aberta) e fica fechada quando não está em uso (ex.: Passaporte, desligado por padrão) — reduz a rolagem sem esconder nenhuma opção; o consultor pode abrir qualquer seção manualmente a qualquer momento.
- Nenhum id de elemento, checkbox ou função de cálculo foi alterado — só a organização visual, em `renderProposalBody()` e nas classes CSS `.propSection`, `.toggleSwitch` e `.propSummary`. `computeProposal()`, `updateProposalPreview()` e `generateProposalPDF()` continuam exatamente iguais.

### 15.1 Seções opcionais nascem fechadas (menos poluição, 12/08/2026)

Depois do primeiro redesign (15), a tela ainda vinha com Renovação, Incremento e Fibra todas ligadas e abertas de cara — muita informação de uma vez. Ajustado:

- Só a seção **Renovação** nasce aberta (é a ação principal da proposta pro cliente da base). **Incremento** e **Claro fibra** nascem **desligadas e fechadas** — só expandem quando o consultor decide usar (clica no interruptor). Passaporte e o combo de Convergência já nasciam fechados, sem mudança.
- Isso é só o estado inicial: o consultor pode ligar/abrir qualquer seção a qualquer momento, e todos os campos continuam exatamente os mesmos.
- **Alerta de viabilidade da fibra**: mesmo com a seção fechada, quando o cliente está marcado como cabeado na base (`cep_cabeado`), aparece um selo "Endereço cabeado — disponível" ao lado do título "Claro fibra", sempre visível (não precisa abrir a seção pra ver). Isso mantém a regra de negócio de sempre sugerir fibra (seção 4.4) sem forçar a seção aberta pra todo mundo — o consultor vê o alerta e decide se abre.
- Quando o cliente NÃO está marcado como cabeado, não aparece selo nenhum no título (a seção só mostra o aviso de "confirme viabilidade técnica" se o consultor abrir a seção manualmente).
- **12/08/2026** — Adicionados os combos prontos "Destaques Convergentes" (Pág. 5-6 do book) como uma seção opcional na tela de proposta (`CONVERGENCIA_OFERTAS`): o consultor liga o toggle, escolhe um dos 3 combos vendáveis (fibra + móvel) e aplica de uma vez, sem precisar configurar fibra e plano móvel separadamente. O combo fora da área de atuação da Apex (grupo RMG/RPS/RBS/RNE) não entrou na lista. Ficaram de fora, por enquanto, os combos de Fibra + Soluções Digitais (Microsoft 365/Site Pronto — produto novo, não modelado). Ver seção 4.4.2.
- **12/08/2026** — Incidente identificado e corrigido: a base de clientes estava corrompida desde um upload em 11/08/2026 21:35 (planilha com colunas fora da posição esperada — todo cliente ficou com razão social de 1-2 caracteres e CNPJ falso em sequência, ~6.600 registros inválidos). Restaurada a partir dos 1.000 clientes reais preservados no histórico de Movimentação da Base (snapshot "antes" do upload ruim, de 04/08/2026). Backup da base corrompida guardado em tabela separada no Supabase (`clientes_backup_corrompida_20260811`), fora de uso. Buscas voltaram a mostrar dados reais dos clientes.
- **12/08/2026** — Adicionados filtros de busca (Apto / Não apto / Cabeado) como pílulas sempre visíveis abaixo do campo de busca, clique liga/desliga. Apto e Não apto são mutuamente exclusivos; Cabeado é independente. Filtro de GPON/HFC ficou de fora por enquanto (não existe essa informação por cliente na base, só nos KMZ de cobertura). Ver seção 3.1.
- **12/08/2026** — Incremento passou a ter campo de quantidade de linhas por plano, em vez de exigir uma linha por vez: ex. "10 linhas de 40GB" + "20 linhas de 12GB" agora são só 2 grupos (oferta + quantidade), em vez de 30 itens repetidos. Refletido na tela, no resumo e no PDF (item por grupo, com "qtd× GB — valor/linha" e subtotal já multiplicado). Ver seção 4.2.
- **12/08/2026** — Reduzida a poluição visual da tela de proposta: Incremento e Claro fibra passaram a nascer desligadas/fechadas por padrão (só Renovação abre de cara). Claro fibra ganhou um selo de alerta "Endereço cabeado — disponível" no título da seção, visível mesmo fechada, quando o cliente é cabeado — mantém a fibra sempre visível como opção sem forçar a seção aberta pra todo mundo. Ver seção 15.1.
- **21/08/2026** — Renovação passou a suportar múltiplos planos com quantidade de linhas personalizável por plano, mesmo padrão já usado no incremento: ex. cliente com 30 linhas de voz pode renovar "10 linhas de 20GB" + "20 linhas de 10GB" em vez de um único plano igual pra toda a base. Refletido na tela (campo "+ Adicionar plano de renovação"), no resumo e no PDF (item por plano, agrupado). Ligar/desligar o incremento deixou de resetar a divisão de planos de renovação já feita pelo consultor. Ver seção 4.1.
- **21/08/2026** — Adicionada a seção opcional "Outras ofertas" na tela de proposta: **Claro Monitor** (Jornada Mobilidade do book, R$5,00/mês por licença, pré-preenchido com a quantidade de linhas do cliente) e **oferta manual** (produto/serviço + valor unitário + quantidade digitados livremente pelo consultor, pra itens fora do book padrão). Cada item soma no valor total da proposta e aparece como linha própria no resumo e no PDF, sem entrar na régua de meta de comissão de 10%. Ver seção 4.5.1.

## 16. Dashboard de Produção (Apex/Claro)

Aba "Dashboard de Produção" no painel, visível a qualquer perfil logado — e é a **página que abre automaticamente logo após o login** (ver 16.6). Substitui o fluxo antigo (gerar `Dashapex.html` numa conversa separada, a partir do script `update_dashboard.py`, e subir manualmente por FTP no Hostinger) — agora tudo acontece dentro do painel, sem depender de nenhum arquivo publicado externamente.

### 16.1 Upload da planilha do NeoCRM (só admin, na aba "Atualização de Bases")

- O upload da planilha de produção **não fica na aba "Dashboard de Produção"** — fica na aba **"Atualização de Bases"** (mesma aba onde já existia o upload da base de clientes), como mais um card. Só o perfil **admin** vê essa aba e pode enviar a planilha de exportação do NeoCRM (`ExportacaoProducao*.xlsx`). Supervisor e consultor só visualizam o dashboard já pronto na aba "Dashboard de Produção" (e, se não houver nenhuma planilha carregada ainda, veem uma mensagem orientando a pedir pra um administrador atualizar em "Atualização de Bases").
- **Validação antes de aceitar o arquivo**: a planilha precisa ter uma aba "Exportacao" (ou "Exportação") com as colunas GRUPO, PROPRIETÁRIO DO PEDIDO, ETAPA PEDIDO, CADASTRO, ATUALIZACAO e VALOR UNIT — senão o upload é rejeitado com uma mensagem clara, sem tocar nos dados existentes. Isso evita confundir com a planilha de Base de Clientes (que tem aba/colunas completamente diferentes — ver seção 3.2/incidente de 11/08/2026).
- **Bug conhecido da exportação do NeoCRM, contornado no código**: o `!ref` (intervalo de células) que a planilha declara às vezes começa na linha 2, "escondendo" a linha 1 (cabeçalho) do parser — sem a correção, a primeira linha de dados seria lida como se fosse o cabeçalho, e o cabeçalho de verdade desapareceria. O upload força o intervalo a sempre incluir a linha 0 antes de converter (`XLSX.utils.decode_range` + força `range.s.r = 0`). Confirmado com a planilha real do usuário.
- **Pedidos com etapa "ARQUIVADO (NEOCRM)" são sempre excluídos** — são duplicatas de outros pedidos, não entram em nenhum total.
- Cada upload novo **substitui por completo** os dados anteriores (apaga tudo em `producao_pedidos` e insere de novo, em lotes de 500 — mesmo padrão já usado no upload da base de clientes), não é incremental. Antes de confirmar, o admin vê um resumo (quantos pedidos, quantos ganhos/perdidos/andamento/devolvidos) num `confirm()`.
- Depois do upload, o dashboard é recalculado e recarregado automaticamente na mesma tela — não precisa trocar de aba nem recarregar a página.

### 16.2 Categorização das etapas (Ganho / Perdido / Andamento / Devolvido)

- **Ganho**: `CONCLUIDO (NEOCRM)`, `ENTREGA (NEOCRM)`, `FATURAMENTO (NEOCRM)`, `PORTABILIDADE EM ANDAMENTO (NEOCRM)`, `VALIDAÇÃO ESIM (NEOCRM)`. As duas últimas entraram em 24/08/2026: são etapas **pós-aprovação** na esteira da Claro (o pedido já foi aprovado, só falta a portabilidade/o eSIM serem efetivados) — continuar contando como "em andamento" subestimava o resultado real. Mostradas em verde no dashboard, junto com as demais etapas de ganho.
- **Perdido**: `VENDA PERDIDA (NEOCRM)`.
- **Devolvido**: `DEVOLVIDO (NEOCRM)` — **não conta mais como perdido** (mudança de regra deliberada; antes um pedido devolvido era tratado como perda, hoje é categoria própria, separada da taxa de perda).
- **Andamento**: qualquer etapa que não esteja nas listas acima (é o padrão — ex.: `NEGOCIACAO`, `PROPOSTA`, `PORTABILIDADE EM TRATATIVA` — diferente de "em andamento", essa continua sendo tratativa real, ainda sem aprovação —, `CHAMADOS`, `ANTIFRAUDE`, `BIOMETRIA`, etc.).
- `ARQUIVADO (NEOCRM)` não entra em categoria nenhuma — é excluído na extração (ver 16.1).

### 16.2.1 Quantidade de pedidos por etapa (24/08/2026)

A tabela "Valor por Etapa (Total Geral)" ganhou uma coluna **Qtd**, entre Etapa e Valor, mostrando quantos pedidos existem em cada etapa — antes essa contagem só aparecia no hover (tooltip) da barra de valor. A linha de Total no rodapé também soma a quantidade total de pedidos, não só o valor. Não muda nada na extração/categorização (seção 16.2), só a apresentação.

### 16.3 O que o dashboard mostra

Reaproveita 100% do HTML/CSS/JS já testado do `Dashapex.html` (histórico de uso real em produção) — embutido como um template em base64 dentro de `_template.html` (`PRODUCAO_DASHBOARD_TPL_B64`) e renderizado num `<iframe srcdoc="...">` dentro da aba, com os dados vindos do Supabase em vez de um JSON fixo gerado em build-time. Isso evita reescrever ~1.500 linhas de lógica já validada, e evita duas fontes de verdade (arquivo publicado x painel).

- **Aba "Visão Geral"**: KPIs (valor total, pedidos, ticket médio, taxa de perda), insights automáticos, composição por vendedor (Ganho/Andamento/Devolvido/Perdido empilhado), valor por etapa, motivos de perda (por tag), diagnóstico com plano de ação por motivo de perda, valor por etapa detalhado por vendedor, valor por grupo.
- **Aba "Cadastro Diário"**: volume cadastrado por dia (gráfico de barras), calendário de vendas com média por dia da semana, matriz diária por vendedor (dias sem venda em dia útil ficam em vermelho; fins de semana/feriados nacionais — calculados automaticamente, incluindo os móveis — ficam sombreados e não contam como falha), tabela detalhada por dia.
- **Aba "Pedidos em Alerta"** (28/09/2026, só admin e supervisor): pedidos ganhos parados em Entrega, Antifraude e Portabilidade (andamento/tratativa), por dias úteis desde a última atualização, com exportação para Excel colorido — ver seção 48.
- Filtros por Grupo, período (Cadastro ou Atualização), Vendedor(es) e Etapa — todos combináveis. Por padrão, os grupos **Aparelho, Renovação e Banda Larga** vêm desmarcados (só entram se o usuário marcar manualmente); os demais grupos (Novo, Portabilidade, Transf. Titularidade) vêm marcados.
- Clicar em qualquer barra, célula, linha de tabela ou segmento do gráfico abre um detalhamento (drilldown) com a lista de pedidos por trás daquele número, exportável para Excel.

### 16.4 Visibilidade de Cliente/CNPJ (LGPD)

- **Cliente e CNPJ/CPF só aparecem no detalhamento (drilldown) para admin e supervisor.** Consultor vê o dashboard normalmente (KPIs, gráficos, composição por vendedor), mas nunca esses dois campos.
- Essa restrição é aplicada na própria consulta ao Supabase (`select` só pede as colunas `cliente`/`cnpj` quando o perfil logado é admin ou supervisor) — não é só uma coluna escondida na tela: quem não tem permissão nunca recebe esse dado na resposta.
- Diferente da base de clientes (onde CNPJ/razão social já é visível a qualquer perfil logado, porque o consultor precisa disso pra buscar e propor — ver seção 3), aqui a restrição é mais rígida porque os registros de produção podem envolver clientes fora da carteira do consultor.

### 16.5 Schema (Supabase)

- Tabela `producao_pedidos`: um registro por linha de pedido da planilha (`numero_pedido`, `grupo`, `usuario`, `etapa`, `cadastro`, `atualizacao`, `valor`, `quantidade`, `produto`, `cliente`, `cnpj`, `tag`). RLS: `select` liberado pra qualquer perfil autenticado (a restrição de cliente/cnpj é feita na consulta, ver 16.4); `insert`/`update`/`delete` só para admin.
- A tabela `config` (já usada para a chave do Google Maps) ganhou a chave `producao_atualizado_em`, atualizada a cada upload — é o texto "Atualizado em: ..." que aparece no topo do dashboard.

### 16.6 Organização das abas e página inicial pós-login (24/08/2026)

- A aba antes chamada **"Movimentação da Base"** foi renomeada para **"Atualização de Bases"** — ela concentra os dois uploads administrativos do painel: a planilha de exportação de produção do NeoCRM (card novo, adicionado no topo) e a planilha da base de clientes (cards que já existiam: resumo dos últimos 30 dias, entradas x saídas por dia, tabela de detalhe). Continua visível só para admin.
- O card de upload da planilha de produção **saiu da aba "Dashboard de Produção"** e passou a viver dentro de "Atualização de Bases" — a aba "Dashboard de Produção" ficou só com a visualização (iframe do dashboard), sem nenhum controle administrativo, pra não misturar "ver os números" com "atualizar os dados" na mesma tela.
- **Dashboard de Produção passou a ser a página inicial pós-login**: assim que o usuário entra (qualquer perfil), o painel já abre direto nessa aba, em vez de "Buscar Clientes" como era antes. A ideia é que a primeira coisa que qualquer pessoa da Apex vê ao logar seja o retrato atual da produção. As demais abas continuam acessíveis normalmente pelo menu.

### 16.7 Largura da tela (24/08/2026)

O Dashboard de Produção reaproveita o layout do `Dashapex.html` original, pensado pra ocupar a tela cheia (KPIs, gráficos e tabelas lado a lado). Como o restante do painel usa uma largura de leitura de 1000px (boa pra formulários e listas, mas estreita demais pra esse dashboard), só essa aba passou a usar uma largura maior — até 1600px em telas grandes, ou 96% da largura da janela em telas menores — enquanto as demais abas (Buscar Clientes, Gerar Proposta, Funil, etc.) continuam com os mesmos 1000px de sempre. A troca de largura acontece automaticamente ao entrar ou sair da aba Dashboard de Produção (classe `mainWide` no `<main>`), sem precisar de nenhuma configuração do usuário.

### 16.8 Bug de acentuação corrigido (24/08/2026)

O template embutido (`PRODUCAO_DASHBOARD_TPL_B64`) é decodificado no navegador com `atob()`. Só que `atob()` sozinho não reconhece UTF-8 — ele decodifica o base64 pra uma "string de bytes" (1 caractere por byte), então qualquer acento dentro do template (por exemplo "VALIDAÇÃO", travessões) virava caractere corrompido no HTML final. Isso ficou mais visível ao adicionar `VALIDAÇÃO ESIM (NEOCRM)` na categorização de ganho (ver 16.2): o texto acentuado embutido no template não batia com o texto correto vindo dos dados, então a categorização falhava silenciosamente pra essa etapa. Corrigido decodificando os bytes do base64 e remontando o texto com `TextDecoder('utf-8')` em vez de usar a string do `atob()` direto — sem isso, qualquer acento em textos futuros do dashboard corre o mesmo risco.

### 16.9 Analítico (drilldown) aparecendo longe da tela — corrigido (24/08/2026)

Ao clicar numa barra, célula ou linha pra abrir o detalhamento (drilldown), o modal muitas vezes aparecia bem abaixo na rolagem — às vezes nem aparecia na tela, obrigando o usuário a descer bastante pra encontrá-lo. Causa raiz: o dashboard roda dentro de um `<iframe>` embutido no painel, e o modal usava `position:fixed` — que, dentro de um iframe, fica preso ao **meio da caixa inteira do iframe** (que pode passar de vários milhares de pixels de altura), não à parte que o usuário está efetivamente vendo na tela do navegador. Corrigido em duas frentes complementares:

- **Altura do iframe ajustada automaticamente ao conteúdo real** (em vez de uma altura mínima fixa de 2400px): elimina um scroll "duplo" (o da página e um scroll interno do próprio iframe), unificando tudo numa rolagem só. Reajusta sozinho quando o conteúdo muda de tamanho (troca de aba interna Visão Geral/Cadastro Diário, filtros, etc.), via `ResizeObserver`.
- **O modal do analítico passou a se reposicionar sozinho**: como o painel e o dashboard embutido são do mesmo domínio (apexsmart.com.br), o template consegue enxergar, via JavaScript, qual pedaço do iframe está atualmente visível na janela do navegador (usando `window.frameElement`/`window.parent`) e posiciona o modal exatamente ali — tanto ao abrir quanto quando a página rola com o modal já aberto. Se por algum motivo o dashboard for aberto sozinho (fora do painel, como está o `Dashapex.html` original), o comportamento antigo (`position:fixed` centralizado) continua funcionando normalmente.
- **Rolagem própria dentro do card do analítico** (24/08/2026): o limite de altura do card (`max-height:85vh`) usava a unidade `vh`, que corresponde à altura do iframe *inteiro* — e como o iframe agora acompanha o conteúdo real (ponto acima), isso podia passar de vários milhares de pixels, deixando o card gigante e sem rolagem própria quando havia muitos pedidos, ao invés de manter cabeçalho/título fixos e só a lista rolando por dentro. Corrigido calculando o limite de altura do card a partir do tamanho real da tela do usuário (~85% da altura visível), e corrigido também um problema de CSS (flexbox) que impedia a lista de fato rolar dentro do card em vez de simplesmente crescer.
- **Menos rolagem horizontal no card do analítico** (24/08/2026): a tabela de detalhamento tem até 10 colunas (8 pro consultor, +Cliente/+CNPJ pro admin — ver 16.4), e algumas delas (Etapa, Vendedor, Motivo) podem ter texto mais longo. Antes, todas as colunas ficavam numa linha só (sem quebrar), o que empurrava a tabela pra além da largura do card e forçava rolagem horizontal com frequência. Corrigido em duas frentes: o card ficou mais largo (1150px → 1400px, aproveitando que a aba já ocupa mais tela — ver 16.7), e as colunas de texto mais longo (Etapa, Vendedor, Motivo, Cliente) passaram a quebrar linha em vez de esticar a tabela — as colunas compactas por natureza (Pedido, Grupo, datas, Valor, CNPJ) continuam numa linha só. A rolagem horizontal continua existindo como recurso pra casos extremos (ex.: tela pequena + modo admin com todas as colunas), mas deixa de ser o comportamento padrão.

### 16.10 Horário de Cadastro/Atualização 3h adiantado no analítico — corrigido (27/08/2026)

Reportado pelo usuário: no detalhamento (drilldown), o horário das colunas "Cadastro" e "Atualização" de cada pedido não batia com o horário real de São Paulo. **Era um bug do sistema** (não da planilha do NeoCRM) — a planilha sempre trouxe o horário certo, o problema estava em como o painel gravava esse horário no banco.

**Causa raiz**: a função `parseDataProducao()` (upload da planilha, aba "Upload Dash") convertia CADASTRO/ATUALIZACAO pra uma string ISO **sem indicar o fuso horário** (ex.: `"2026-08-04T19:27:39"`, sem `Z` nem offset). As colunas `cadastro`/`atualizacao` no Supabase são do tipo `timestamptz`, e a sessão do banco roda em **UTC** — então, ao gravar uma hora sem fuso, o Postgres assumia que já era UTC. Só que aquele "19:27:39" era hora de **São Paulo** (UTC-3), não UTC. Resultado: todo horário salvo ficava gravado 3h **adiantado** em relação ao instante real — e, ao exibir de volta (convertendo UTC → horário local do navegador), aparecia 3h **atrasado** em relação ao horário real da planilha. Confirmado direto no banco: a sessão do Supabase realmente roda em `TimeZone = UTC`, e os registros existentes tinham exatamente esse desvio de 3h.

**Correção**:
- `parseDataProducao()` agora grava o offset `-03:00` explicitamente em toda data que monta (nos três formatos de entrada: texto `dd/mm/aaaa[ HH:MM:SS]`, data nativa do Excel, e serial numérico) — o Postgres passa a converter certo pra UTC internamente. Como o Brasil aboliu o horário de verão em 2019, esse offset é fixo o ano inteiro (não precisa calcular DST).
- Reforço na exibição: tanto o `fmtDate()` do Dashboard de Produção (template embutido) quanto o "Atualizado em" do topo do dashboard (gerado no upload) passaram a fixar `timeZone: 'America/Sao_Paulo'` explicitamente na formatação, em vez de depender do fuso configurado no computador de quem está vendo/atualizando o painel — segue o mesmo padrão já usado na Edge Function `sync-leads` (seção 17.6).
- **Dados já gravados foram corrigidos**: rodado um `UPDATE` direto no Supabase somando 3h em `cadastro` e `atualizacao` de todos os 665 registros existentes em `producao_pedidos` (todos tinham o mesmo desvio, porque cada upload sempre substitui a tabela inteira — ver 16.1 — então não havia registro gravado de forma diferente). Não foi necessário mexer na planilha de origem nem pedir reenvio.
- Próximos uploads já gravam certo automaticamente, sem precisar de nenhum ajuste manual.

### 16.11 Visão Diária — desempenho hora a hora, com Modo TV (01/09/2026)

Nova aba interna **"Visão Diária"** dentro do Dashboard de Produção (ao lado de "Visão Geral" e "Cadastro Diário"), pensada especificamente para ficar **maximizada numa TV na operação**, mostrando o desempenho da equipe hora a hora — quem visita a operação consegue acompanhar o ritmo do dia em tempo real sem precisar de um consultor navegando no painel.

- **Dia selecionável**: um campo de data no topo permite ver qualquer dia (não fica travado em "hoje"), útil tanto pra acompanhar o dia corrente na TV quanto pra revisar um dia específico depois.
- **Métricas por hora** (00h a 23h, sempre as 24 horas, mesmo as sem nenhum pedido): quantidade de contratos (barra), quantidade de linhas (número abaixo de cada barra) e valor por contrato — ticket médio (linha sobreposta ao gráfico de barras). A hora atual (quando o dia selecionado é hoje) fica destacada visualmente. Clicar numa barra/hora abre o mesmo modal de analítico (drilldown) já usado nas outras abas, filtrado só pelos pedidos daquela hora.
- **Ranking por consultor** e **ranking por produto**: dois "leaderboards" lado a lado, ordenados por quantidade de contratos no dia, com destaque (ouro/prata/bronze) pros três primeiros e barra de proporção — pensados pra gerar competição saudável quando exibidos na TV.
  - O ranking por produto usa o campo `grupo` (6 categorias: VOZ - Portabilidade, VOZ - Renovação, VOZ - Novo, BANDA LARGA - Novo, VOZ - Tranf. Titularidade, APARELHO), não o campo `produto` (15+ SKUs granulares) — granularidade adequada pra leitura rápida numa tela de TV.
- **KPIs do dia**: cards com o total de contratos, linhas, valor total e ticket médio do dia selecionado, no topo da aba.
- **Fuso horário**: todo o bucketing de data/hora (tanto pra decidir quais pedidos pertencem ao dia selecionado quanto pra agrupar por hora) usa o horário de São Paulo calculado via `Intl.DateTimeFormat`, nunca cortando a string ISO bruta — evita reintroduzir, numa aba nova, o mesmo tipo de bug corrigido na seção 16.10 (um pedido cadastrado às 22h de um dia em São Paulo cai corretamente nesse dia, mesmo já sendo o dia seguinte em UTC).
- **Modo TV**: botão que ativa a tela cheia do próprio dashboard (Fullscreen API), ampliando fontes e escondendo elementos secundários — pensado pra ligar numa TV da operação e deixar rodando o dia todo. Como o dashboard roda dentro de um `<iframe>` do mesmo domínio, foi necessário adicionar os atributos `allowfullscreen allow="fullscreen"` no iframe externo (`producaoFrame`) pra que a chamada de tela cheia feita de dentro do iframe funcione — sem isso, o navegador bloqueia o pedido de tela cheia por política de permissões do iframe.
- **Atualização automática a cada 1 hora**: o painel externo busca os dados de `producao_pedidos` de novo no Supabase a cada hora e envia pro dashboard embutido através de uma função exposta pelo próprio iframe (`window.atualizarDadosDashboard`), em vez de recarregar o iframe inteiro — isso preserva o Modo TV ligado e o dia selecionado, que se perderiam com um recarregamento completo (o Modo TV, em particular, sairia da tela cheia a cada atualização).
- **Limitação conhecida**: as listas de filtro (checkboxes de consultor/grupo/etapa) das abas "Visão Geral" e "Cadastro Diário" são montadas uma única vez, a partir dos dados carregados no primeiro carregamento da página — se um consultor ou grupo novo aparecer só numa atualização automática horária, ele não ganha um checkbox novo até a próxima vez que a página for recarregada. A própria Visão Diária **não é afetada** por essa limitação, porque lê os dados brutos diretamente, sem passar pelos checkboxes de filtro.

#### 16.11.1 Cards "Por tipo de venda" (01/09/2026)

Logo abaixo dos KPIs gerais do dia, quatro cards mostram a quantidade de contratos do dia separada por categoria de venda — pedido do usuário, pra ter uma leitura rápida e organizada do mix do dia (em vez de só o total misturado):

- **Banda Larga** — grupo `BANDA LARGA - Novo`
- **Migração (Titularidade)** — grupo `VOZ - Tranf. Titularidade` (transferência de titularidade do contrato)
- **Portabilidade** — grupo `VOZ - Portabilidade` (adicionado em 01/09/2026, separado da Linha Nova a pedido do usuário)
- **Linha Nova** — grupo `VOZ - Novo`
- **Renovação** — grupo `VOZ - Renovação`

Os cards usam o mesmo campo `grupo` já usado no ranking "Por produto" (seção 16.11), na ordem acima, cada uma com o número de contratos do dia. Cada card é clicável e abre o mesmo modal de analítico (drilldown) usado no resto da aba, filtrado só pelos pedidos daquela categoria no dia selecionado. Em dias sem nenhum pedido de uma categoria, o card continua aparecendo, só que zerado — não some da tela. **Atualizado em 15/09/2026** — ver seção 16.11.3: os cards agora cobrem todos os grupos conhecidos (Aparelho e SVA Fixa entraram), então a soma dos cards sempre bate com o total de contratos/produtos do dia.

#### 16.11.2 Card "Produtos" e layout condensado (01/09/2026)

O segundo card de KPI no topo da aba (logo abaixo do botão Modo TV), que mostrava "Linhas", foi renomeado para **"Produtos"** — mesmo número (soma do campo `quantidade` de todos os pedidos do dia), só com um rótulo mais genérico, já que nem toda categoria representa uma linha de voz (banda larga e aparelho, por exemplo).

Pedido do usuário: caber todas as informações da Visão Diária numa tela só, sem precisar rolar — importante porque a aba é pensada pra ficar ligada numa TV da operação. Reduzido o espaçamento (padding, gap, margem) dos cards de KPI, dos cards "Por tipo de venda", dos títulos/textos de seção e do gráfico hora a hora (altura de 200px para 130px, mantendo a proporção do overlay da linha de ticket médio). Essas reduções valem **só dentro da Visão Diária** (regra CSS com escopo `body.tab-diaria`), pra não encolher os cards e títulos que essas mesmas classes (`.cards`, `.card`, `.section-title`, `.section-sub`) já usavam nas abas Visão Geral e Cadastro Diário.

O Modo TV (seção 16.11) também teve sua ampliação de fontes reduzida (o card de valor, por exemplo, foi de 42px para 28px), porque a versão anterior, otimizada só pra legibilidade à distância, ficava alta demais e voltava a exigir rolagem quando ligada em tela cheia — mesmo com o restante do dashboard condensado.

Como o ranking por consultor pode crescer bastante (um consultor por linha) e não tem um limite natural de itens, ele ganhou altura máxima (230px fora do Modo TV, 280px dentro) com rolagem própria — garante que o resto da tela (KPIs, cards por tipo de venda e gráfico hora a hora) sempre fique visível de uma vez, mesmo que a lista de consultores ou de produtos seja longa.

#### 16.11.3 Aparelho e SVA Fixa: cards que fecham a soma com o total (15/09/2026)

**Sintoma reportado pelo usuário** (com print): na Visão Diária, a soma dos 5 cards "Por tipo de venda" não batia com o total mostrado nos KPIs "Contratos"/"Produtos" do topo (ex.: cards somavam 13, KPI mostrava 14).

**Causa raiz**: os 5 cards cobriam só 5 dos grupos possíveis (Banda Larga, Migração/Titularidade, Portabilidade, Linha Nova, Renovação). `APARELHO` nunca teve card próprio (só aparecia no ranking "Por produto", mais embaixo) — limitação conhecida, documentada desde a criação dos cards (seção 16.11.1). No dia em questão apareceu também `SVA FIXA`, um grupo **novo** vindo da exportação do NeoCRM, que também não batia em nenhum dos 5 cards nem tinha sido antecipado.

**Correção**: adicionados os cards **Aparelho** (grupo `APARELHO`) e **SVA Fixa** (grupo `SVA FIXA`) à lista `DIARIA_TIPOS_VENDA`, na mesma mecânica dos outros 5 (clicável, abre o analítico filtrado, zera sem sumir em dias sem pedido daquele tipo). Agora são 7 cards, e a soma bate com o total do dia.

**Limitação que continua**: se o NeoCRM criar mais um grupo novo no futuro (como aconteceu agora com SVA FIXA), a soma volta a não bater até alguém adicionar o card correspondente manualmente em `DIARIA_TIPOS_VENDA` — foi avaliado um card catch-all "Outros" que somaria automaticamente qualquer grupo não mapeado (sem precisar de manutenção a cada categoria nova), mas o usuário preferiu cards nomeados específicos, então essa manutenção manual continua sendo necessária quando o NeoCRM introduzir uma categoria de grupo nova.

### 16.12 Pedidos duplicados na exportação do NeoCRM — dedup de linhas 100% idênticas (10/09/2026)

Usuário reportou (com print) o mesmo `numero_pedido` (49541316, cliente EDERSON GONCALVES DIAS DOS SANTOS) aparecendo 3 vezes idêntico no analítico. Investigação direto no banco encontrou 112 `numero_pedido` com mais de uma linha, divididos em dois padrões bem diferentes:

- **Cópias 100% idênticas** — a mesma linha (grupo, produto, valor, etapa, datas, usuário, cliente, CNPJ, tag, tudo igual) repetida 2 ou mais vezes pro mesmo pedido, sem nenhuma diferença. Esse é exatamente o caso do print (pedido 49541316). Contando linha a linha (não só pedido a pedido — um pedido pode ter uma parte legítima e ainda assim ter uma linha repetida dentro dela), são **135 linhas em excesso, espalhadas por 84 pedidos**. Confirmado que não é erro de reenvio (o upload já apaga a tabela inteira antes de reinserir) — a duplicação vem da própria planilha exportada pelo NeoCRM.
- **Pedidos com linhas de produtos DIFERENTES** (56 pedidos) — ex.: um pedido com uma linha "VOZ - Portabilidade" + uma linha "APARELHO" (chip + aparelho na mesma venda), ou "VOZ - Renovação" + "VOZ - Novo" (produtos diferentes dentro do mesmo pedido). O campo `QUANTIDADE` não guarda nenhum total agregado (é sempre "1" em toda linha, mesmo nessas), então não existe hoje uma forma de saber o "total de produtos" sem juntar as linhas manualmente. Essas linhas continuam intactas — só as cópias exatas (padrão acima) são removidas, mesmo quando aparecem dentro de um pedido que também tem linhas legitimamente diferentes.

**Decisão (confirmada com o usuário em 10/09/2026):** só o primeiro padrão (cópias exatas) é bug — foi corrigido. O segundo padrão foi **mantido como está**, porque o card "Por tipo de venda" da Visão Diária (seção 16.11.1) já conta exatamente por linha/`grupo` — juntar essas linhas num pedido só faria esse card parar de contar corretamente quantas portabilidades/aparelhos/etc. saíram no dia. Ou seja: linhas com o mesmo `numero_pedido` mas produtos/grupos diferentes **não são duplicidade**, são componentes distintos da mesma venda.

**Fix**: `extractProducaoRecords()` agora descarta, no momento da extração (antes de gravar no Supabase), qualquer linha cujos campos (`numero_pedido`, `grupo`, `usuario`, `etapa`, `cadastro`, `atualizacao`, `valor`, `quantidade`, `produto`, `cliente`, `cnpj`, `tag`) batem 100% com uma linha já vista na mesma planilha — mantém só 1 ocorrência. Linhas com qualquer campo diferente (mesmo que só o `produto`/`valor`/`grupo`) continuam todas, porque representam produtos distintos dentro do pedido.

**Limpeza dos dados já existentes**: as 135 linhas em excesso já gravadas em `producao_pedidos` (cópias exatas, mesmo dentro de pedidos que também têm linhas legítimas diferentes) foram removidas do banco com uma limpeza pontual (mantendo sempre 1 linha por combinação idêntica), com autorização do usuário — as linhas de produtos genuinamente diferentes não foram tocadas.

#### 16.12.1 REVERTIDO no mesmo dia (10/09/2026) — linhas idênticas também podiam ser vendas reais

Horas depois de publicado, o usuário reportou que o dia 09/09 teve **21 linhas de entrada reais**, e o Dashboard de Produção, já com o dedup ativo, mostrava só **14** pra esse dia — confirmado direto no banco (`cadastro` de 09/09: 14 linhas, contra as 21 que realmente entraram). Ou seja, o dedup da seção 16.12 removeu linhas que eram vendas/entradas de verdade, só porque coincidiam em todos os campos com outra linha — a suposição de que "todos os campos iguais = cópia de erro" estava errada: o NeoCRM não garante nenhuma unicidade nesse sentido, e linhas idênticas podem representar registros distintos e válidos.

**Reversão**: `extractProducaoRecords()` voltou a manter **todas** as linhas da planilha, sem nenhum dedup — cada linha da exportação do NeoCRM vira 1 registro em `producao_pedidos`, ponto. O caso original do pedido 49541316 (3 linhas idênticas) não é mais tratado como bug.

**Dados perdidos**: as 135 linhas removidas na limpeza da seção 16.12 não foram recuperadas por aqui (a limpeza foi um `DELETE` direto no banco, sem backup do banco em si — só o HTML do painel tem backup automático a cada deploy). Como o upload da planilha de produção sempre apaga `producao_pedidos` por inteiro e recarrega do zero a partir da exportação do NeoCRM (ver seção 16.1), a forma correta de restaurar o estado real é o admin **subir de novo a planilha atual do NeoCRM** em "Upload Dash" — com o código já revertido, isso recarrega tudo (inclusive as linhas "idênticas" que antes eram descartadas) fiel ao que está no NeoCRM hoje.

- **24/08/2026** — Criado o Dashboard de Produção dentro do painel (nova aba, visível a qualquer perfil logado): substitui o fluxo antigo de gerar `Dashapex.html` numa conversa separada e subir por FTP no Hostinger. Admin sobe a planilha de exportação do NeoCRM direto na aba; os dados são validados, extraídos e categorizados (Ganho/Perdido/Andamento/Devolvido — Devolvido deixou de contar como perdido), substituem por completo `producao_pedidos` no Supabase, e o dashboard é recalculado na hora. Reaproveita 100% do HTML/CSS/JS já testado do Dashapex.html (embutido em base64, renderizado num iframe). Cliente/CNPJ no detalhamento só aparecem pra admin e supervisor (LGPD). Corrigido também um bug real da exportação do NeoCRM (o intervalo declarado da planilha às vezes esconde a linha de cabeçalho). Ver seção 16.
- **24/08/2026** — Reorganização das abas: o upload da planilha de produção saiu da aba "Dashboard de Produção" e foi pra "Atualização de Bases" (antiga "Movimentação da Base", renomeada); Dashboard de Produção virou a página inicial que abre automaticamente após o login, pra qualquer perfil. Ver seção 16.6.
- **24/08/2026** — Dashboard de Produção: a aba passou a usar uma largura maior de tela (só essa aba, as demais continuam com a largura padrão), pra não ficar espremida — ver seção 16.7. A tabela "Valor por Etapa (Total Geral)" ganhou uma coluna com a quantidade de pedidos por etapa, além do valor e do percentual — ver seção 16.2.1.
- **24/08/2026** — Dashboard de Produção: `PORTABILIDADE EM ANDAMENTO (NEOCRM)` e `VALIDAÇÃO ESIM (NEOCRM)` passaram a contar como ganho (verde), por serem etapas pós-aprovação na esteira da Claro — ver seção 16.2. Corrigido também um bug de acentuação no decode do template embutido (`atob()` sozinho corrompia acentos como "VALIDAÇÃO"), que fazia essa categorização falhar silenciosamente dentro do dashboard — ver seção 16.8.
- **24/08/2026** — Corrigido o modal do analítico (drilldown) aparecendo longe da área visível da tela ao clicar numa barra/célula: a altura do iframe do dashboard agora se ajusta ao conteúdo real (sem scroll duplo), e o modal se reposiciona sozinho pra sempre aparecer dentro do que o usuário está vendo, mesmo rolando a página com o modal aberto. Ver seção 16.9.
- **24/08/2026** — Corrigido o card do analítico ficando gigante (sem rolagem própria) quando tinha muitos pedidos: o limite de altura agora usa o tamanho real da tela do usuário, e a lista de pedidos passou a rolar por dentro do card (cabeçalho e título fixos), em vez do card só crescer. Ver seção 16.9.
- **24/08/2026** — Reduzida a rolagem horizontal no card do analítico: card mais largo (1150px → 1400px) e colunas de texto mais longo (Etapa, Vendedor, Motivo, Cliente) passaram a quebrar linha em vez de esticar a tabela — colunas compactas (Pedido, Grupo, datas, Valor, CNPJ) continuam numa linha só. Ver seção 16.9.
- **24/08/2026** — Corrigida a busca de clientes por CNPJ sem formatação (digitando só números não encontrava o cliente, porque o CNPJ é sempre salvo com pontos/barra/traço): nova coluna gerada `cnpj_digits` no Supabase, incluída na busca — funciona com CNPJ completo ou parcial, formatado ou não. Ver seção 3.0.1.
- **26/08/2026** — Criada a aba "Digital" (só admin e supervisor): dashboard com os leads de campanhas Facebook/Instagram, vindos de uma planilha do Google, mostrando KPIs gerais, conversão por consultor e funil por status. Botão "Atualizar agora" busca a planilha na hora, via Edge Function `sync-leads`. Ver seção 17.
- **26/08/2026** — Aba renomeada de "Conversão de Vendas" para "Digital" e apresentação dos números modernizada (cards de KPI com barra de progresso, gráfico doughnut do funil por categoria, barras visuais de percentual e badges coloridos por categoria nas tabelas). Ver seção 17.7.
- **26/08/2026** — Menu principal reordenado (Dashboard, Digital, Buscar Clientes, Cobertura, Gerar Proposta, Funil, Upload Base, Upload Dash, Usuários) e várias abas renomeadas (Verificar Cobertura → Cobertura, Funil de Vendas → Funil, Base de Dados → Upload Base, Atualização de Bases → Upload Dash, Consultores → Usuários). Visual do menu modernizado: pílulas com ícone, aba ativa com fundo sólido na cor da marca, rolagem horizontal própria. Ver seção 18.
- **27/08/2026** — Corrigido bug de fuso horário no Dashboard de Produção: os horários de Cadastro/Atualização no analítico (drilldown) apareciam 3h atrasados em relação ao horário real de São Paulo, porque o upload gravava a hora sem indicar o fuso e a sessão do Supabase roda em UTC. Corrigido gravando o offset `-03:00` explicitamente, reforçada a exibição fixando `America/Sao_Paulo`, e corrigidos os 665 registros já gravados com o horário errado. Ver seção 16.10.
- **01/09/2026** — Criada a aba "Visão Diária" dentro do Dashboard de Produção, feita pra ficar maximizada numa TV na operação: dia selecionável, desempenho hora a hora (contratos, linhas e ticket médio) com clique pra abrir o analítico daquela hora, ranking por consultor e por produto (agrupado por `grupo`), Modo TV (tela cheia) e atualização automática dos dados a cada 1 hora sem perder o Modo TV nem o dia selecionado. Ver seção 16.11.
- **01/09/2026** — Visão Diária ganhou 4 cards clicáveis "Por tipo de venda" (Banda Larga, Migração/Titularidade, Linha Nova, Renovação), mostrando a quantidade de contratos do dia separada por categoria, cada um abrindo o analítico filtrado ao clicar. Ver seção 16.11.1.
- **01/09/2026** — Visão Diária: card de KPI "Linhas" renomeado para "Produtos"; layout condensado (cards, títulos, gráfico hora a hora) pra caber tudo numa tela só sem rolar, Modo TV com fontes menos ampliadas, e ranking por consultor/produto com altura máxima e rolagem própria. Ver seção 16.11.2.
- **01/09/2026** — Visão Diária: cards "Por tipo de venda" passaram de 4 para 5 — "Linha Nova" foi dividida em "Portabilidade" (grupo `VOZ - Portabilidade`) e "Linha Nova" (grupo `VOZ - Novo`), cada uma com seu próprio card. Ver seção 16.11.1.
- **01/09/2026** — Consultor passou a ver todas as abas do painel, exceto "Upload Base", "Upload Dash" e "Usuários" — na prática, a única mudança foi liberar a aba "Digital" (antes só admin/supervisor). Cliente/CNPJ no Dashboard de Produção e o botão "Atualizar agora" da aba Digital continuam restritos a admin/supervisor. Ver seção 2.1.
- **04/09/2026** — Corrigido erro "Edge Function returned a non-2xx status code" ao sincronizar a aba Digital: a planilha do Google passou a ter uma linha extra antes do cabeçalho de verdade, fazendo a coluna "id" puxar o nome do consultor (duplicado) em vez do id do lead, o que quebrava o upsert no banco. A função `sync-leads` agora localiza a linha de cabeçalho pelo conteúdo (não assume que é sempre a linha 1), corrige o rótulo da coluna de id e de-duplica antes de gravar; o painel também passou a mostrar a mensagem de erro real da função, em vez do texto genérico. Ver seção 17.1.1.
- **09/09/2026** — Corrigido: leads de setembro não apareciam na aba Digital. O time passou a criar uma aba nova por mês na planilha de origem, e a sincronização buscava só a "aba padrão" (a mais à esquerda), que virou a de Setembro e deixou de trazer Agosto. Uma primeira correção (buscar por nome via endpoint gviz) causou um novo bug — esse endpoint corrompia o cabeçalho especificamente da aba de Agosto. A correção final busca cada aba pelo **gid** (exportação direta, sem a detecção "esperta" de cabeçalho do gviz), consolidando Agosto + Setembro num total só — abas de meses futuros só precisam ser adicionadas na lista `SHEET_TABS` (com o gid copiado da URL da planilha). Ver seção 17.1.2.
- **09/09/2026** — Adicionado filtro de período na aba Digital: pílulas de atalho (Tudo/Hoje/Últimos 7 dias/Este mês) e campos De/Até editáveis, recalculando todos os números (KPIs, gráfico, tabelas) em memória sobre os leads já carregados — o filtro de um único dia é o caso De igual a Até (não é um controle separado). Ver seção 17.8.
- **10/09/2026** — Corrigido pedido aparecendo duplicado no analítico do Dashboard de Produção (reportado com print, pedido 49541316 3x idêntico): `extractProducaoRecords()` passou a descartar linhas 100% idênticas na extração da planilha do NeoCRM. Pedidos com várias linhas de produtos genuinamente diferentes (ex.: aparelho + plano no mesmo pedido) continuaram com uma linha por produto. Ver seção 16.12.
- **10/09/2026** — REVERTIDO no mesmo dia: o dedup acima apagou linhas reais (dia 09/09 tinha 21 linhas de entrada, o dashboard com o dedup mostrou só 14). `extractProducaoRecords()` voltou a manter todas as linhas da planilha, sem nenhuma deduplicação — linhas idênticas podem ser vendas/entradas distintas de verdade, o NeoCRM não garante unicidade. Recomendado reenviar a planilha atual do NeoCRM em "Upload Dash" pra restaurar as linhas perdidas na limpeza feita mais cedo. Ver seção 16.12.1.
- **14/09/2026** — Corrigido erro "HTTP 400" ao sincronizar a aba Digital: a aba de Setembro foi recriada na planilha de origem e ganhou um gid novo, invalidando o gid antigo configurado em `SHEET_TABS`. Gid corrigido e adicionada também a aba "REPIQUE" (novo lote de recontato) à sincronização. Edge Function `sync-leads` reimplantada. Ver seção 17.1.3.
- **15/09/2026** — Corrigido: a soma dos cards "Por tipo de venda" da Visão Diária não batia com o total de Contratos/Produtos do dia. Causa: os grupos `APARELHO` (limitação conhecida) e `SVA FIXA` (categoria nova do NeoCRM) não tinham card próprio. Adicionados os cards "Aparelho" e "SVA Fixa" — agora são 7 cards, cuja soma sempre bate com o total. Ver seção 16.11.3.

### 16.13 "Contratos" contava linha, não pedido — corrigido pra usar numero_pedido (18/09/2026)

Usuário notou (com print) que os cards "Contratos" e "Produtos" da Visão Diária sempre mostravam o mesmo número (15 e 15). Causa: `totalContratos` era `rows.length` — ou seja, contava **linhas** da planilha, exatamente a mesma coisa que "Produtos" (a coluna `QUANTIDADE` do NeoCRM é sempre "1" em cada linha, então somar quantidade também dá o total de linhas). Um pedido com mais de um produto (ex.: portabilidade + aparelho na mesma venda — padrão já documentado na seção 16.12) sempre foi contado como 2+ "contratos", quando é 1 só.

**Correção**: `totalContratos` passou a contar `numero_pedido` **distintos** no dia (via `pedidoKey()`, nova função — linha sem `numero_pedido` preenchido vira uma chave única por linha, pra nunca juntar duas linhas sem pedido por engano). Validado direto no banco: o dia usado no print (15 linhas) tinha só **11 `numero_pedido` distintos** — o card devia mostrar Contratos: 11, Produtos: 15.

Fixes aplicados em 3 pontos do mesmo arquivo (`PRODUCAO_DASHBOARD_TPL_B64`, o Dashapex embutido em base64):
- KPI do topo (`totalContratos`).
- Barra por hora (`porHora[h].contratos`) — as linhas de um mesmo pedido na mesma hora agora contam como 1 contrato na barra, não uma barra "inflada".
- Ranking "Por consultor" / "Por produto" (`agruparDiariaPor`) — o texto "X contratos" ao lado de cada consultor/produto também passou a contar pedido distinto, não linha (achado ao revisar o mesmo bug espalhado pelo arquivo; a soma "linhas" continua mostrando o total de produtos, sem mudança).

**Por que `numero_pedido` e não CNPJ** (opção cogitada pelo usuário): `numero_pedido` já é o identificador de venda do próprio NeoCRM — CNPJ agrupa por *cliente*, não por *venda*, então em tese poderia juntar dois pedidos genuinamente separados do mesmo cliente no mesmo dia como se fossem 1 contrato só. Conferido no banco (dia do print): hoje os dois critérios dão o mesmo resultado (11), mas `numero_pedido` é a opção mais correta a longo prazo.

Testado com um cenário sintético (pedido com 2 linhas — portabilidade + aparelho — na mesma hora): KPI, barra da hora e ranking por consultor todos mostram 1 contrato / 2 produtos, não 2/2. Ver `test_visao_diaria.js`, bloco 7.3.

- **18/09/2026** — Corrigido "Contratos" da Visão Diária contando linha em vez de pedido (sempre idêntico a "Produtos"): passou a contar `numero_pedido` distinto — no KPI, na barra por hora e no ranking por consultor/produto. Ver seção 16.13.

### 16.14 Aba "Fechamento" (admin) — relatório de ativações pra comissionamento (18/09/2026)

Pedido do usuário: *"criar uma aba fechamento somente para o perfil administrador onde a data de ativação da linha deve ser verificada na coluna portabilidade, para a banda larga fica em data de instalação, desta forma posso gerar o relatório de fechamento para comissionamento do consultor. Essa informação comecou a ser inserida em agosto, favor considerar somente a partir de agosto."*

**Nova aba "Fechamento"**, visível só pra admin (`canSeeFechamento()`) — é a base de um pagamento (comissão do consultor), tratado com a mesma cautela de dado sensível que outras informações restritas do painel.

- **Duas colunas novas em `producao_pedidos`**: `data_portabilidade` e `data_instalacao` (timestamptz, nullable — migração aditiva, não afeta dados existentes). Extraídas do export do NeoCRM em `extractProducaoRecords()` por um lookup de coluna **tolerante a maiúscula/minúscula e acento** (`normalizarHeaderProducao`/`getFlex`, diferente do match exato usado nas colunas obrigatórias — ver seção 14 sobre por que colunas obrigatórias usam nome exato) — usado porque a grafia exata do cabeçalho no export ("Portabilidade" / "Data de instalação") foi informada pelo usuário, não confirmada de forma independente num export real ainda.
- **Regra de qual data vale, e pra qual produto** (`dataAtivacaoFechamento()`) — **corrigida no mesmo dia** depois de uma primeira versão restrita a grupos `VOZ - *`: o usuário esclareceu, *"todo e qualquer produto que estiver na data de portabilidade constará como ativação"* — ou seja, a coluna Portabilidade preenchida conta como ativação pra **qualquer produto**, não só linha de voz (ex.: um Aparelho vendido junto de uma portabilidade também recebe essa data e deve contar). A regra final é: `data_portabilidade` preenchida → sempre conta, seja qual for o grupo; sem ela, só BANDA LARGA cai no fallback de `data_instalacao`; sem nenhuma das duas, o produto fica de fora (não tem como saber quando foi ativado).
- **A coluna "Portabilidade" cobre TODO tipo de ativação de linha, não só número portado** — esclarecido pelo usuário: *"é que usamos a coluna portabilidade para colocar a data de todos os tipos de ativação, seja linha nova, ou renovação e etc"*. Ou seja, `VOZ - Novo`, `VOZ - Renovação`, `VOZ - Tranf. Titularidade` e `VOZ - Portabilidade` usam todos a mesma coluna `data_portabilidade` — o nome da coluna no NeoCRM é histórico, não literal. Combinado com o ponto acima, isso também vale pra Aparelho, SVA Fixa ou qualquer outro grupo, sempre que a Portabilidade estiver preenchida.
- **Piso de 01/08/2026** (`FECHAMENTO_PISO`): esse dado só começou a ser preenchido pelo NeoCRM a partir dessa data — o relatório nunca considera nada anterior, mesmo que o campo "De" seja preenchido com uma data mais antiga (o piso sempre prevalece sobre o "De" informado).
- **Só pedidos "ganho"** (`producaoEtapaCategoria(r.etapa) === 'ganho'`) contam — decisão do time (não literalmente pedida pelo usuário, mas inferida da natureza do relatório): um pedido devolvido ou perdido não deveria gerar comissão, mesmo que tenha ficado com uma data de ativação preenchida em algum momento do processo. Documentado aqui como suposição, pendente de confirmação se algum caso real aparecer.
- **Período**: filtro livre De/Até (o usuário escolheu essa opção explicitamente em vez do mês calendário sugerido).
- **Resumo por consultor + drilldown clicável**, mesmo padrão visual/interação do card "Conversão confirmada no NeoCRM" (seção 17.9-17.x) — cards `.kpiCard` com contagem de contratos (Voz/Banda Larga/Outros/Total), clicáveis, abrindo modal com a lista de ativações (pedido, tipo, produto, cliente, CNPJ, data de ativação).
- **Contratos, não linhas**: mesmo cuidado da seção 16.13 — `agruparFechamentoPorConsultor()` conta `numero_pedido` distinto, não linha, pra não inflar a contagem quando um pedido tem mais de uma linha. Balde **"Outros"** (além de Voz e Banda Larga) criado justamente por causa da correção acima: qualquer grupo fora de `VOZ - *`/`BANDA LARGA` que qualifique via Portabilidade preenchida (ex.: Aparelho avulso) cai nesse balde — o total do card sempre soma os 3 baldes, nunca só Voz+Banda Larga, senão essas ativações desapareceriam da contagem mesmo aparecendo no drilldown.
- **Não calcula valor de comissão** — decisão explícita do usuário ("Só listar as ativações"): a aba só lista as ativações qualificadas no período; o cálculo do valor da comissão fica por conta de quem gera o relatório, fora do painel.
- **Receita das ativações** (pedido do usuário, mesmo dia): além da contagem de contratos, o relatório agora soma o `valor` de cada produto ativado no período — receita bruta das ativações, **não** o valor da comissão (a aba continua sem calcular comissão). Mostrada em 3 lugares: "Receita total no período" no topo do card de resumo (soma de todos os consultores), a receita de cada consultor no próprio card (`agruparFechamentoPorConsultor()` agora também soma `valor`, **não deduplicado por pedido** — cada produto tem seu próprio valor, diferente da contagem de contratos que dedup por `numero_pedido`), e o valor de cada linha individual na coluna "Valor" do drilldown.
- **Pendência não resolvida**: o usuário não se manifestou sobre Aparelho/SVA Fixa avulsos ficarem fora do relatório quando a Portabilidade não está preenchida — mantido como estava antes desta mudança de receita.

Testado em `test_fechamento.js` (48 asserções): visibilidade da aba por perfil, `dataAtivacaoFechamento()` cobrindo VOZ/Aparelho/SVA Fixa/Banda Larga com e sem Portabilidade preenchida, `filtrarRegistrosFechamento()` (piso de 01/08, exclusão de etapa perdida/devolvida, exclusão de produtos sem nenhuma data), `agruparFechamentoPorConsultor()` (contrato ≠ linha, balde "Outros", soma de receita não deduplicada), fluxo completo de busca/renderização dos cards (incluindo a receita formatada em R$), drilldown por consultor (valor por linha + subtotal) e o aviso quando "De" é anterior ao piso.

- **18/09/2026** — Nova aba "Fechamento" (só admin): relatório de ativações pra comissionamento do consultor. Data de ativação = coluna Portabilidade preenchida, pra QUALQUER produto (não só voz); Banda Larga sem Portabilidade cai no fallback de Data de instalação. Piso de 01/08/2026, resumo por consultor (Voz/Banda Larga/Outros) com drilldown, receita bruta somada por consultor e por linha (sem calcular valor de comissão). Ver seção 16.14.

### 16.15 Convergência (fibra + móvel) fragmentada em 2 pedidos — "Contratos" voltou a igualar "Produtos" (21/09/2026)

Usuário reportou (com print da Visão Diária, dia 21/09/2026) que o bug da seção 16.13 tinha "voltado": os cards mostravam **Contratos: 26** e **Produtos: 26**, de novo idênticos. Mensagem do usuário: *"voltou a apresentar o erro de mesma quantidade de contratos e produtos, verificar a quantidade de contratos e produtos de forma distintas, ou seja, pode haver menos contratos que produtos, a fibra tambem deve ser contabilizada de forma separada dentro de um mesmo contrato caso tenha"*.

**Não era uma regressão do fix da seção 16.13** — `pedidoKey()` continuava agrupando corretamente por `numero_pedido` distinto. O problema é outro: conferido direto no banco (Supabase, `producao_pedidos`, dia 21/09/2026), as 26 linhas daquele dia tinham, de fato, 26 `numero_pedido` **distintos** — ou seja, contar por `numero_pedido` dava 26 "corretamente", só que não é isso que o usuário considera 1 venda.

**Causa raiz**: numa venda de **convergência** (fibra + linha móvel vendidas juntas pro mesmo cliente), o NeoCRM grava a linha de **Banda Larga** e a linha de **Voz** com **dois `numero_pedido` diferentes**, mesmo sendo a mesma negociação, mesmo cliente, mesmo dia. Uma segunda consulta no banco (`group by cnpj having count(*) > 1`, filtrando o mesmo dia) confirmou o padrão: exatamente **3 CNPJs** tinham 1 linha `BANDA LARGA - Novo` + 1 linha `VOZ - Novo`, cada uma com `numero_pedido` diferente — essas 3 vendas de convergência é que inflavam "Contratos" de 23 pra 26, igualando "Produtos".

**Correção** (`PRODUCAO_DASHBOARD_TPL_B64`, o Dashapex embutido em base64): nova função `cnpjsComConvergencia(rows)`, calculada 1x por render sobre o conjunto de linhas do dia — marca todo CNPJ que tenha **ao menos 1 linha de Banda Larga E ao menos 1 linha de outro tipo** de produto (voz, aparelho etc.) no mesmo conjunto. `pedidoKey(r, idx, cnpjConvergenciaSet)` ganhou um 3º parâmetro: se o CNPJ da linha estiver nesse conjunto, a chave de contrato passa a ser o **CNPJ** (`'CONV_' + cnpj`, fundindo as linhas de banda larga + voz da mesma convergência em 1 contrato só); caso contrário, continua usando `numero_pedido` normalmente, exatamente como a seção 16.13 deixou.

**Por que não usar CNPJ como chave geral** (o que resolveria de forma mais simples, mas foi descartado): a própria seção 16.13 já tinha rejeitado agrupar por CNPJ puro, porque CNPJ identifica *cliente*, não *venda* — duas vendas de voz genuinamente separadas do mesmo cliente no mesmo dia (2 linhas novas, por exemplo) não podem virar 1 contrato só. Por isso a fusão por CNPJ aqui é **restrita ao padrão exato de convergência** (banda larga + outro tipo coexistindo pro mesmo CNPJ) — um CNPJ com 2 linhas de banda larga (sem nenhum outro tipo) ou 2 linhas de voz (sem banda larga) **não funde**, continua contando como contratos separados.

Aplicado nos mesmos 3 pontos já corrigidos na seção 16.13 (todos agora recebem/propagam `cnpjConvergenciaSet`):
- KPI do topo (`totalContratos`).
- Barra por hora (`porHora[h].contratosSet`).
- Ranking "Por consultor" / "Por produto" (`agruparDiariaPor` → `renderDiariaLeaderboard`).

Testado em `test_visao_diaria.js` (bloco novo "7.4", dia fictício 21/09/2026 com 6 linhas): 2 linhas de convergência real (mesmo CNPJ, banda larga + voz, `numero_pedido` diferente) devem contar como 1 contrato; 2 casos de controle — mesmo CNPJ com 2 linhas de voz (sem banda larga) e mesmo CNPJ com 2 linhas de banda larga (sem voz) — devem continuar contando 2 contratos cada, provando que a fusão não vaza pra fora do padrão exato de convergência. Total esperado do dia: 5 contratos, 6 produtos (não 6/6). Confirmado no KPI, na coluna da hora, no ranking por consultor e no ranking por produto (o corte "BANDA LARGA - Novo" mostra 3 contratos: a convergência fundida + as 2 linhas de banda larga isoladas do caso de controle). Suíte completa de `test_visao_diaria.js` re-rodada sem regressão (inclusive o cenário MULTI-1/SOLO-1 da seção 16.13, que não usa CNPJ e passa pelo caminho antigo sem alteração).

- **21/09/2026** — Corrigido "Contratos" da Visão Diária voltando a igualar "Produtos" em dias com venda de convergência (fibra + móvel): o NeoCRM grava banda larga e voz da mesma venda com `numero_pedido` diferente; agora CNPJs com banda larga + outro tipo de produto no mesmo dia fundem em 1 contrato só (CNPJs sem esse padrão exato continuam contando por `numero_pedido`, sem mudança). Ver seção 16.15.

### 16.16 Pedidos em "Aguardando Interação" ou "Proposta" não contam na Visão Diária (06/10/2026)

> **Substituída pela §187 (04/12/2026):** a Visão Diária voltou a contar todo pedido cadastrado no dia, em qualquer etapa.

**Pedido do usuário**: na Visão Diária, pedidos que ainda estão nas etapas `AGUARDANDO INTERACAO (NEOCRM)` ou `PROPOSTA (NEOCRM)` do NeoCRM não podem ser contados — são etapas bem no início do funil (o cliente muitas vezes nem respondeu/negociou de verdade ainda), e contá-las inflava os números do dia com pedidos que ainda não evoluíram.

**Implementação**: `renderVisaoDiaria()` já calcula um único `rows` (filtrado pela data selecionada) que alimenta todo o resto da aba — KPIs, distribuição por hora, cards "Por tipo de venda" e os rankings por consultor/produto. Adicionada uma segunda condição a esse mesmo filtro: `VISAO_DIARIA_ETAPAS_EXCLUIDAS.indexOf(r.etapa) < 0`, com `VISAO_DIARIA_ETAPAS_EXCLUIDAS = ['AGUARDANDO INTERACAO (NEOCRM)', 'PROPOSTA (NEOCRM)']` — como é um único ponto de filtro, a exclusão se propaga automaticamente pra tudo que a aba mostra, sem precisar tocar nos outros pontos (igual ao padrão já usado em `ARQUIVADO (NEOCRM)`, seção 16.2). As strings exatas (sem cedilha em "INTERACAO", com o sufixo `(NEOCRM)`) foram conferidas direto na tabela `producao_pedidos` do Supabase (`select etapa, count(*) from producao_pedidos group by etapa`), não digitadas de memória.

**Escopo**: só afeta a Visão Diária. As demais abas do Dashboard de Produção (Visão Geral, Cadastro Diário, Fechamento, Pedidos em Alerta) continuam mostrando essas etapas normalmente — ficam dentro de "Andamento" (seção 16.2), que é o comportamento já esperado lá.

Testado em `test_visao_diaria.js` (bloco novo "7.6", dia fictício 07/10/2026 com 3 pedidos — 1 em `AGUARDANDO INTERACAO`, 1 em `PROPOSTA`, 1 `CONCLUIDO`): KPI de Contratos e Valor Total e o ranking por consultor mostram só o pedido concluído, os outros dois ficam de fora.

- **06/10/2026** — Visão Diária deixou de contar pedidos em `AGUARDANDO INTERACAO (NEOCRM)` ou `PROPOSTA (NEOCRM)` — etapas bem no início do funil do NeoCRM. Afeta KPIs, hora a hora, cards "Por tipo de venda" e rankings; as demais abas do Dashboard de Produção não mudaram. Ver seção 16.16.

### 16.17 "Gerar relatório 17h" divergia da Visão Diária — faltava a mesma exclusão de etapas (06/10/2026)

**Sintoma reportado pelo usuário** (com print + texto do relatório): os números da Visão Diária e os do botão "Gerar relatório 17h" não batiam no mesmo dia — ex.: "Linha nova" mostrava 6 no painel e 10 no relatório, "Claro Monitor" 4 vs 5, valor total R$ 1.149,75 vs R$ 1.364,71.

**Causa raiz**: `dadosRelatorioDia(dateStr, corteHora)` (função própria do relatório, seção 56) filtra `DATA` direto por data + hora de corte, **sem reaproveitar** o filtro de `rows` do `renderVisaoDiaria()` — então nunca recebeu a exclusão de `AGUARDANDO INTERACAO (NEOCRM)`/`PROPOSTA (NEOCRM)` adicionada na seção 16.16 (a exclusão foi aplicada só no filtro da Visão Diária, sem verificar se havia outro ponto de leitura de `DATA` pra manter consistente).

**Correção**: `dadosRelatorioDia` passou a aplicar a mesma condição, reaproveitando a constante `VISAO_DIARIA_ETAPAS_EXCLUIDAS` (seção 16.16) — `&& VISAO_DIARIA_ETAPAS_EXCLUIDAS.indexOf(r.etapa) < 0` no filtro. Testado em `test_relatorio_17h.js` (bloco novo "2.1", dia fictício 28/09/2026 com 3 pedidos — mesmo padrão do teste da seção 16.16): só o pedido `CONCLUIDO` conta, os outros dois (`AGUARDANDO INTERACAO`/`PROPOSTA`) ficam de fora tanto na contagem quanto no valor.

**Lição**: quando dois pontos diferentes do código leem a mesma fonte de dados (`DATA`) pra mostrar números que o usuário espera que batam entre si, uma mudança de regra de negócio num ponto precisa ser conferida em todos os outros — não só no que motivou o pedido original.

- **06/10/2026** — Corrigida divergência entre a Visão Diária e o relatório "Gerar relatório 17h": o relatório não aplicava a exclusão de pedidos em `AGUARDANDO INTERACAO`/`PROPOSTA` (seção 16.16) — agora usa o mesmo filtro, os números voltam a bater. Ver seção 16.17.

### 16.18 Pessoas que não trabalham na Apex removidas das telas do Dashboard de Produção (06/10/2026)

**Pedido do usuário**: apareceram 4 pessoas no painel que não trabalham na Apex — `VITOR QUEIROZ CAVALCANTE`, `RANNIELE DA SILVA VIEIRA COTRIM`, `VITORIA PRISCILA DA SILVA SANTOS`, `DANILO MORAIS ARAUJO` — pedido para remover de todas as telas (dashboard, cadastro diário, visão diária etc.).

**Investigação**: consultado `producao_pedidos` direto no Supabase (projeto `apex`) — as 4 pessoas têm registros reais (128 linhas ao todo, de junho a outubro/2026, ~R$ 6.947 somados), não é um erro pontual isolado. `VITOR QUEIROZ CAVALCANTE` também aparece na função `equipe_vendedores()` (usada pra mostrar "quem zerou" no Cadastro Diário) — essa função vem de `consultor_neo` ligado a `profiles`, ou seja, ele tem conta de usuário de verdade no painel. As outras 3 pessoas não estão em `equipe_vendedores()` — só aparecem via `producao_pedidos.usuario` (provável contaminação de dados vindos do NeoCRM, de outra filial/agência usando a mesma conta).

**Decisão**: implementado como filtro **só de exibição** (as linhas continuam intactas em `producao_pedidos`; nada foi apagado do banco) — mais seguro e reversível do que deletar dados históricos de produção. Também **não foi mexido no acesso/conta do Vitor** (tabelas `profiles`/`consultor_neo`) — isso é uma ação diferente (gestão de usuário/acesso ao sistema), fora do que foi pedido; se o usuário quiser desativar o acesso dele também, é uma decisão à parte.

**Implementação**: `PRODUCAO_USUARIOS_EXCLUIDOS` (`Set` com os 4 nomes, comparação sem diferenciar maiúsculas/minúsculas) + duas funções puras, `filtrarProducaoPedidos(rows)` (filtra por `r.usuario`) e `filtrarProducaoEquipe(nomes)` (filtra a lista de "quem zerou"). Aplicado em todos os pontos que buscam `producao_pedidos` com o campo `usuario` pra exibição:
- Carga inicial do Dashboard de Produção (`loadProducaoDashboard`) — cobre Visão Geral, Cadastro Diário, Visão Diária e Pedidos em Alerta, que são abas dentro do mesmo iframe/`DATA`.
- Atualização automática de hora em hora do mesmo dashboard.
- Lista de equipe (`equipe_vendedores`) usada pro "quem zerou" no Cadastro Diário.
- Aba "Fechamento" (relatório de comissionamento, seção 16.14).

Não aplicado em `buscarVendasOrigemLead` nem na busca de `producao_pedidos` dentro do Digital (seção 17) — essas duas não selecionam o campo `usuario` (só cnpj/cliente/etapa pra casar pedido com lead), não mostram nome de consultor em lugar nenhum.

Testado em `test_producao_filtro_pessoas.js` (novo): as 4 pessoas saem da lista de pedidos e da lista de equipe, incluindo variações de maiúsculas/minúsculas e espaços nas pontas; gente da Apex continua aparecendo normalmente.

- **06/10/2026** — Removidas das telas do Dashboard de Produção 4 pessoas que não trabalham na Apex (filtro de exibição, dados preservados no banco). Ver seção 16.18.

### 16.19 Seções "Motivos de Perda" e "Diagnóstico e Plano de Ação" removidas da Visão Geral (06/10/2026)

**Pedido do usuário**: remover as seções recolhíveis "Motivos de Perda (Vendas Perdidas)" e "Diagnóstico e Plano de Ação (Especialista em Vendas)" da aba Visão Geral do Dashboard de Produção.

**Implementação**: removidos o HTML das duas seções (`#secMotivosPerda`/`#lossReasonTable` e `#secDiagnostico`/`#diagCardsWrap`), as funções que as preenchiam (`renderLossReasons`, `renderLossDiagnosis`) e suas chamadas em `applyFilters()`, as constantes `LOSS_DIAGNOSIS`/`LOSS_DIAGNOSIS_ORDER` (sem uso fora dessas funções) e o CSS específico (`.diag-cards`, `.diag-card` e variantes, `tr.loss-reason-row`). A função `tagLabel()` foi **mantida** — ainda é usada pela coluna "Motivo" do analítico (drilldown) e pela exportação em Excel, que continuam existindo. Sobra 1 seção recolhível na Visão Geral ("Valor por Etapa — Total Geral").

Testado: `test_dashboard_ajustes.js` atualizado (a seção 55 previa 3 seções recolhíveis, agora é 1) e `test_producao_filtro_pessoas.js`/demais testes do Dashboard de Produção, sem regressão.

- **06/10/2026** — Removidas da Visão Geral as seções "Motivos de Perda" e "Diagnóstico e Plano de Ação" — a pedido do usuário. Ver seção 16.19.

### 16.20 Mais uma pessoa fora da Apex removida das telas (06/10/2026)

**Pedido do usuário**: remover também `GABRIEL MACEDO MARTINS` das telas do Dashboard de Produção, mesmo mecanismo da seção 16.18. Conferido direto no banco antes de aplicar: 122 pedidos reais em `producao_pedidos` (24/08 a 01/10/2026, ~R$ 10.397 somados) — como os outros casos, não é um erro pontual. Ele **também está em `equipe_vendedores()`** (tem conta real no painel, `consultor_neo`/`profiles`), igual ao Vitor Queiroz Cavalcante — mesma decisão: só filtro de exibição, acesso ao sistema não foi tocado.

**Implementação**: nome adicionado ao `Set` `PRODUCAO_USUARIOS_EXCLUIDOS` (seção 16.18) — como todos os pontos de leitura já passam por `filtrarProducaoPedidos`/`filtrarProducaoEquipe`, nenhum outro código precisou mudar. Testado em `test_producao_filtro_pessoas.js` (fixture atualizado com um 7º pedido do Gabriel).

- **06/10/2026** — Mais uma pessoa (`GABRIEL MACEDO MARTINS`) removida das telas do Dashboard de Produção — mesmo filtro de exibição da seção 16.18. Ver seção 16.20.

## 17. Digital (leads de campanhas Facebook/Instagram)

Aba **"Digital"** (nome interno/técnico `conversao` — vem da época em que a aba se chamava "Conversão de Vendas", mantido nos IDs/funções do código pra não gerar retrabalho num rename só de rótulo visível). Até 01/09/2026 era visível só para admin e supervisor; a partir dessa data, **qualquer perfil vê a aba**, incluindo o consultor (ver seção 2.1) — mesma visibilidade do Dashboard de Produção (porta de entrada de qualquer perfil, seção 16.6). O botão **"Atualizar agora"**, porém, continua restrito a admin/supervisor (ver seção 17.1) — ver dados é uma permissão, disparar a sincronização com o Google Sheets é outra.

### 17.1 Origem dos dados

A planilha de origem vive no Google Sheets (exportação de campanhas de Facebook/Instagram, uma linha por lead) e continua sendo o sistema de registro — o painel não substitui essa planilha, só espelha e agrega os dados pra dar visibilidade de conversão. Botão **"Atualizar agora"** dispara a Edge Function `sync-leads`, que:

1. Confere que quem chamou está autenticado e tem perfil admin ou supervisor (senão recusa com 403).
2. Busca **cada aba da planilha, pelo `gid`** (endpoint `/export?format=csv&gid=<gid da aba>`) — isso roda no servidor (Deno), não no navegador, porque o endpoint de exportação do Google não libera CORS pra fetch direto do navegador; fazer o fetch client-side falharia de forma intermitente/silenciosa. Ver 17.1.2 pra por que é por `gid` explícito, e não a exportação "padrão" (posicional) usada antes de 09/09/2026.
3. Faz o parse do CSV de cada aba (biblioteca PapaParse, que lida bem com campos com vírgula dentro de aspas — comum nos nomes de anúncio) e mapeia cada linha pros campos da tabela `leads`.
4. Consolida os registros de todas as abas num só total, e grava por **upsert** (por `id` do lead) em lotes de 500 — atualiza quem já existe e insere quem é novo. Diferente do Dashboard de Produção (que apaga e substitui tudo a cada upload — ver 16.1), aqui os dados **não são apagados**, só atualizados/complementados, porque a planilha é viva e cresce dia a dia.
5. Grava a data/hora da sincronização na tabela `config` (chave `leads_atualizado_em`), mostrada no topo da aba.

Não existe sincronização automática agendada — é sempre manual, pelo botão. (Foi cogitado buscar via API do NeoCRM diretamente, mas não havia confirmação de que a Apex tem acesso a essa API — ver changelog de 25/08/2026 nesta seção; a planilha do Google seguiu sendo a fonte usada.)

### 17.1.2 Consolidação de múltiplas abas — uma por mês (09/09/2026)

**Sintoma reportado pelo usuário**: os leads de setembro não apareciam nos números da aba Digital.

**Causa raiz**: o time passou a criar **uma aba nova por mês** na planilha de origem (ex.: `FORM- LEADS CLARO B2B APEX - AGOSTO`, depois `FORM- LEADS CLARO B2B APEX - SETEMBRO`). Até então a Edge Function buscava a exportação "padrão" da planilha (`/export?format=csv`, sem indicar aba), que o Google sempre resolve pra aba **mais à esquerda** — funcionava enquanto só existia uma aba, mas ao criar a aba de Setembro (posicionada antes da de Agosto), a sincronização passou a trazer só Setembro e parar de atualizar os leads de Agosto (que ficaram parados na última sincronização antes da mudança).

**Primeira tentativa de correção (revertida)**: buscar cada aba pelo **nome**, usando o endpoint `gviz/tq?tqx=out:csv&sheet=<nome>` do Google em vez do `/export?format=csv` posicional. Essa troca introduziu um bug novo: esse endpoint gviz faz uma detecção "esperta" de cabeçalho do lado do Google, e — só na aba de Agosto, não na de Setembro — essa detecção **fundiu o rótulo da coluna com o valor da 1ª linha de dado na mesma célula** (ex.: a coluna virou literalmente `"id l:1087703643780439"`), fazendo a função não achar o cabeçalho de jeito nenhum nessa aba (erro "Não foi possível localizar a linha de cabeçalho na aba ... AGOSTO", visto em produção logo após o primeiro deploy dessa correção).

**Correção final**: usar o endpoint de **exportação direta por `gid`** (`/export?format=csv&gid=<gid>`) — o mesmo tipo de endpoint já usado antes (só que agora com um `gid` explícito por aba, em vez de depender de qual aba está mais à esquerda). Esse endpoint devolve as células cruas, sem nenhuma "inteligência" de cabeçalho do lado do Google, então não sofre do problema acima. Confirmado direto na planilha (abrindo cada aba e lendo o `gid` na URL) e testado contra os dados reais antes de publicar: Agosto = 155 leads, Setembro = 113 leads, ambos com cabeçalho reconhecido normalmente.

A função faz o parse de cada aba (reaproveitando a mesma detecção de cabeçalho tolerante a linha extra do fix de 04/09/2026 — seção 17.1.1 — como defesa adicional, já que cada aba pode ter esse mesmo tipo de problema independentemente) e **consolida tudo antes do upsert**, com o mesmo de-dup por id (mantendo a última ocorrência) já existente.

Quando o time criar a aba de um novo mês (ex. Outubro), é preciso: (1) abrir a planilha, clicar na aba nova e copiar o `gid` da URL (ex. `.../edit?gid=1483781302`), e (2) **adicionar um item em `SHEET_TABS`** (no arquivo `edge_function_sync_leads.ts`) com o `label` (só usado nas mensagens de erro) e esse `gid`, e reimplantar a função — as abas antigas continuam sendo somadas, nada precisa ser removido. Isso não é automático (a planilha pública não expõe a lista de abas/gids sem autenticação OAuth), então é um passo manual de manutenção.

Se uma aba específica falhar ao buscar (HTTP com erro) ou não tiver uma linha de cabeçalho reconhecível, a sincronização inteira é abortada com uma mensagem identificando qual aba deu problema — evita gravar um total parcial (só de algumas abas) sem avisar.

### 17.1.3 Gid da aba de Setembro ficou inválido (14/09/2026)

**Sintoma reportado pelo usuário** (com print): botão "Atualizar agora" passou a dar erro "Não foi possível acessar a aba 'FORM- LEADS CLARO B2B APEX - SETEMBRO' da planilha (HTTP 400)". O usuário confirmou que o compartilhamento da planilha continuava certo ("qualquer pessoa com o link pode ver"), descartando a causa mais óbvia sugerida pela própria mensagem de erro.

**Causa raiz**: a aba de Setembro foi **recriada** na planilha em algum momento — o nome perdeu o prefixo "FORM- " (ficou só "LEADS CLARO B2B APEX - SETEMBRO") e, junto com a recriação, ganhou um **gid novo**. O gid antigo configurado (`1483781302`) passou a apontar pra uma aba que não existe mais, e o Google devolve HTTP 400 nesse caso — não um 404, o que tornou a causa menos óbvia à primeira vista. A aba de Agosto (não mexida) continuou funcionando normalmente com seu gid de sempre (`0`), por isso só Setembro quebrou.

**Diagnóstico**: testado cada gid configurado diretamente (`export?format=csv&gid=<gid>`) — Agosto voltou HTTP 200 com dados, Setembro voltou HTTP 400. Localizado o gid atual da aba de Setembro inspecionando a página de edição da planilha (`1292366194`), confirmado com um novo teste (HTTP 200, cabeçalho reconhecido, dados de setembro presentes).

**Correção**: `SHEET_TABS` atualizado com o gid correto da aba de Setembro (`1292366194`) e o rótulo ajustado pro nome atual da aba (sem o prefixo "FORM- "). Também identificada, na mesma inspeção, uma aba nova chamada **"REPIQUE"** (mesma estrutura de colunas dos leads — um lote de recontato) que ainda não estava em `SHEET_TABS`; incluída a pedido do usuário (gid `532368128`). A partir de agora a sincronização soma Agosto + Setembro + REPIQUE. Edge Function `sync-leads` reimplantada (versão 5).

**Lição pra manutenção futura**: recriar/renomear uma aba na planilha muda o gid, mesmo que o nome pareça igual ou parecido — sempre que o erro "Não foi possível acessar a aba ... (HTTP ...)" aparecer com o compartilhamento confirmado como correto, o próximo passo é checar se o gid daquela aba ainda é o mesmo na planilha (não assumir que só pode ser problema de permissão).

### 17.1.1 Bug corrigido: sincronização quebrando com "Edge Function returned a non-2xx status code" (04/09/2026)

**Sintoma reportado pelo usuário**: ao clicar em "Atualizar agora", aparecia sempre o erro genérico "Edge Function returned a non-2xx status code", sem explicar o motivo real.

**Causa raiz (na planilha, não no código)**: a planilha do Google passou a trazer uma **linha extra logo acima do cabeçalho de verdade** — mesmo tipo de problema já visto antes na exportação do NeoCRM (seção 16.1), mas dessa vez na planilha de leads. Como a função sempre tratava a linha 1 como cabeçalho (`Papa.parse(..., {header:true})`), essa linha extra virava o cabeçalho errado, e a coluna "id" acabava lendo o valor de outra coluna (o **nome do consultor**) pra quase todo mundo — como vários leads são do mesmo consultor, isso gerava **IDs duplicados** dentro do mesmo lote de upsert, e o Postgres recusa um upsert com o mesmo id repetido no mesmo lote (erro "ON CONFLICT DO UPDATE command cannot affect row a second time"). A Edge Function devolvia esse erro com status 500, mas o `supabase-js`, no navegador, só expõe a mensagem genérica em `error.message` — o motivo de verdade fica no corpo da resposta (`error.context`), que o painel não lia.

Achada também uma segunda causa, na mesma planilha: a 1ª coluna (o id do lead, sempre no formato `l:...`) está **sem rótulo** de cabeçalho, e sobra um rótulo `"id"` duplicado numa coluna vazia lá no final da planilha — se não tratado, esse rótulo duplicado sobrescreveria o id de verdade.

**Correção** (`edge_function_sync_leads.ts`, republicada no Supabase):
- A função agora **procura a linha real do cabeçalho pelo conteúdo** (looking for `created_time` bem na 2ª coluna, junto com `campaign_id` e `lead_status`), em vez de assumir que é sempre a linha 1 — funciona tanto com a planilha "normal" quanto com essa linha extra na frente.
- Se a 1ª coluna do cabeçalho estiver em branco, é tratada como `"id"` (é sempre o id do lead nessa planilha); qualquer rótulo de coluna repetido (como o `"id"` duplicado do final) é renomeado automaticamente pra não sobrescrever a coluna certa.
- **De-duplicação por id antes do upsert**: mesmo com o cabeçalho certo, se a planilha tiver alguma linha duplicada, a função agora mantém só a última ocorrência de cada id antes de gravar, em vez de deixar o Postgres rejeitar o lote inteiro.
- `console.error` adicionado nos pontos de erro, pra aparecer no log da função (painel do Supabase) em caso de problema futuro.
- **Painel** (`_template.html`): o botão "Atualizar agora" agora lê `error.context.json()` quando a Edge Function devolve um erro, pra mostrar a mensagem real (ex.: "Erro ao gravar leads: ...") em vez do texto genérico "Edge Function returned a non-2xx status code" — importante pra diagnosticar problemas de planilha no futuro sem precisar olhar os logs do Supabase.

### 17.2 Categorização do status (coluna STATUS da planilha)

O status de atendimento que o consultor registra na planilha (coluna `STATUS`) é agrupado em 4 categorias, usadas no funil e nos cálculos de conversão:

- **Convertido**: `PEDIDO CONCLUIDO (VENDA)`.
- **Perdido**: `CLIENTE NÃO RESPONDE`, `CLIENTE NÃO ACEITOU VALORES`, `CLIENTE SEM INTERESSE NO PLANO`, `LEAD PAROU DE RESPONDER`, `CNPJ INAPTO`.
- **Andamento**: `EM NEGOCIAÇÂO`, `AGENDADO RETORNO`, `AGUARDANDO DOCUMENTAÇÃO`, `AGUARDANDO CLIENTE DECIDIR`, e qualquer status novo/desconhecido que apareça na planilha no futuro (entra como andamento por padrão, pra não sumir do funil).
- **Sem contato**: status em branco — lead que ainda não foi trabalhado pelo consultor.

### 17.3 Regra de conversão (campo CONVERTEU?)

A planilha tem uma coluna própria `CONVERTEU?`, mas ela às vezes fica em branco mesmo quando o `STATUS` já é `PEDIDO CONCLUIDO (VENDA)` (inconsistência real de preenchimento manual, confirmada na planilha de origem em 25/08/2026). Pra não subcontar vendas reais, a regra é: **`STATUS = PEDIDO CONCLUIDO (VENDA)` sempre conta como convertido**, independente do que estiver em `CONVERTEU?`; fora esse caso, vale o que estiver preenchido em `CONVERTEU?` (aceita "sim", sem diferenciar maiúsculas/minúsculas).

### 17.4 O que a aba mostra

- **Período** (ver 17.8): filtro de data que recorta todos os números abaixo — sem ele, tudo é calculado sobre o total histórico.
- **Resumo**: total de leads, total convertidos, taxa de conversão geral e receita gerada (soma do campo `RECEITA` dos leads convertidos), com o ticket médio como contexto adicional no card de receita.
- **Funil por categoria**: gráfico doughnut com a proporção Convertido/Perdido/Andamento/Sem contato, com legenda mostrando quantidade e percentual de cada fatia.
- **Conversão por consultor**: leads recebidos, convertidos, taxa de conversão (com barra visual) e receita, um consultor por linha (ordenado por volume de leads); leads sem consultor atribuído na planilha aparecem agrupados como "(Sem consultor)", sempre por último.
- **Funil por status**: cada status distinto da planilha, sua categoria (17.2, com badge colorido), quantidade e percentual do total (com barra visual) — dá pra ver em que etapa os leads estão empacando.
- Enquanto não houver nenhum lead sincronizado ainda, a aba mostra uma mensagem orientando a clicar em "Atualizar agora".

### 17.5 Schema (Supabase)

- Tabela `leads`: um registro por lead (chave primária `id`, vindo da própria planilha), com os campos de origem do anúncio (campanha, conjunto, anúncio, formulário, plataforma), dados de contato (nome, e-mail, telefone, cidade, estado, CNPJ informado no formulário — sem validação, é texto livre do lead), e os campos de atendimento (`consultor`, `status`, `categoria`, `obs`, `converteu`, `receita`). RLS: `select` só para admin/supervisor; não existe política de escrita liberada — só a Edge Function grava, usando a service_role key (que ignora RLS).
- A tabela `config` ganhou a chave `leads_atualizado_em`, exibida no topo da aba.

### 17.6 Edge Function `sync-leads`

Publicada no projeto Supabase (`edge_function_sync_leads.ts`, guardado localmente como referência). Segue o mesmo padrão das outras Edge Functions do sistema (`create-user`, `reset-password`): valida o JWT de quem chamou, confere o perfil (`profiles.role`) usando um client com a service_role key, e só então executa a operação privilegiada (aqui, ler a planilha pública do Google e gravar em `leads`/`config`).

### 17.7 Rename para "Digital" e apresentação moderna dos números (26/08/2026)

A aba foi renomeada de "Conversão de Vendas" pra **"Digital"** (só o texto visível no menu e no título do card — os IDs internos, funções JS e nomes de tabela/coluna continuam com "conversao"/"leads", pra não precisar mexer em nada além da apresentação). A forma de mostrar os números também foi revista, seguindo boas práticas de dashboard (número grande em primeiro plano, contexto visual junto, cores com significado consistente):

- **Cards de KPI redesenhados**: cada card do resumo (Leads, Convertidos, Taxa de conversão, Receita) ganhou uma barra de destaque colorida na lateral e um número grande em primeiro plano — o card de Taxa de conversão ganhou também uma barra de progresso mostrando visualmente o percentual, e o card de Receita passou a mostrar o ticket médio como contexto (não só o total).
- **Gráfico doughnut do funil por categoria**: novo card com um gráfico de rosca (Chart.js, já usado em outros dashboards do painel) mostrando a proporção Convertido/Perdido/Andamento/Sem contato, com legenda ao lado trazendo a quantidade e o percentual de cada fatia — dá uma leitura visual imediata da composição do funil, complementar à tabela detalhada por status.
- **Barras visuais nas tabelas**: a coluna "Taxa de conversão" (tabela por consultor) e "% do total" (funil por status) deixaram de ser só texto e passaram a mostrar uma barrinha de progresso ao lado do percentual — facilita comparar visualmente as linhas sem precisar ler número por número.
- **Badges coloridos por categoria**: na tabela de funil por status, a coluna "Categoria" passou a usar um selo colorido (verde para Convertido, vermelho para Perdido, âmbar para Em andamento, cinza para Sem contato) em vez de texto plano — mesma paleta usada no gráfico doughnut, pra manter a leitura consistente em toda a aba.
- Nenhuma mudança na lógica de cálculo/categorização (seções 17.2 e 17.3) nem no schema — é só uma mudança de apresentação.

### 17.8 Filtro de período, com granularidade diária (09/09/2026)

Card **"Período"**, no topo da aba (antes do Resumo), com pílulas de atalho (**Tudo**, **Hoje**, **Últimos 7 dias**, **Este mês**) e dois campos de data, **De** e **Até**, editáveis à mão. Não existe um seletor "diário" separado — o filtro por um único dia é justamente o caso **De == Até** (é isso que a pílula "Hoje" faz por baixo dos panos: preenche os dois campos com a mesma data). Filtrar por um intervalo qualquer (ex.: uma semana específica do passado) também funciona, digitando De e Até manualmente.

**Comportamento**:
- Todos os números da aba (KPIs do Resumo, gráfico doughnut, tabela por consultor, funil por status) são recalculados só com os leads cujo `criado_em_lead` cai dentro do período — o filtro é aplicado **em memória**, sobre os leads já carregados do Supabase (sem refetch a cada troca de período).
- A data de cada lead é convertida pro fuso de São Paulo antes de comparar (mesmo cuidado do fix de fuso horário do Dashboard de Produção, seção 16.10) — evita um lead criado às 23h de um dia (em UTC ou outro fuso da planilha) cair no dia errado do filtro.
- Um pequeno texto abaixo dos campos de data mostra quantos leads estão sendo exibidos em relação ao total (ex.: "42 de 265 leads no período selecionado"); sem filtro, mostra só o total.
- Leads sem `criado_em_lead` conhecido (campo vazio na planilha) **entram na contagem de "Tudo"**, mas somem assim que qualquer período específico é escolhido — não dá pra confirmar que estão dentro de um intervalo se não se sabe a data.
- Clicar numa pílula sempre reposiciona os dois campos De/Até e marca a pílula como ativa; editar os campos manualmente desativa todas as pílulas (fica um filtro "personalizado", sem atalho correspondente).
- O filtro escolhido **não é salvo** — ao trocar de aba e voltar, ou clicar em "Atualizar agora", volta pro que estava selecionado durante a sessão (o "Atualizar agora" só busca dados novos e reaplica o mesmo período já escolhido, não reseta pra "Tudo").

### 17.9 Vendas x origem do lead — cruzamento por CNPJ (10/09/2026)

**Pedido do usuário**: saber, para uma data específica, quais pedidos viraram venda no NeoCRM e em que data o lead correspondente (da campanha digital) tinha chegado — pra medir o tempo entre a captação do lead e o fechamento real da venda.

Novo card **"Vendas x origem do lead"**, no fim da aba Digital, **visível só para admin/supervisor** (mesma regra de visibilidade de CNPJ/cliente do Dashboard de Produção, seção 16.4) — o card inteiro fica escondido (`display:none`) pra qualquer outro perfil, não só as colunas sensíveis, porque o relatório inteiro gira em torno do CNPJ.

**Critério de cruzamento**: o único campo em comum entre `producao_pedidos` (NeoCRM) e `leads` (campanha digital) é o **CNPJ** — não há um id compartilhado entre os dois sistemas. O cruzamento normaliza ambos os CNPJs (só dígitos, via `onlyDigits`, mesmo padrão já usado na busca por CNPJ — seção 3.x/CNPJ e na Movimentação da Base) antes de comparar. Pedidos sem CNPJ, ou cujo CNPJ não bate com nenhum lead, aparecem marcados como **"sem lead encontrado"** — não quebra o relatório, e não é necessariamente um problema (o pedido pode ter vindo de outro canal que não a campanha digital, ex. indicação, prospecção ativa).

**Campo de data usado — corrigido duas vezes no mesmo dia (10/09/2026, numeração própria deste tópico)**:

- *1ª correção do campo de data:* a primeira versão filtrava por `cadastro` (a data em que o pedido é inserido no NeoCRM), seguindo literalmente o pedido original do usuário. Na prática, porém, o usuário reportou que um pedido que virou venda no dia anterior não aparecia no relatório. Investigando direto no banco (`execute_sql`), confirmou-se que `cadastro` costuma ser **bem anterior** à venda de verdade em alguns casos — exemplo real encontrado: pedido com `cadastro` em 19/08 e `atualizacao` em 09/09, já em etapa `PORTABILIDADE EM ANDAMENTO (NEOCRM)` (ganho). Concluiu-se (na época) que `atualizacao` refletia melhor "quando o pedido virou venda", e o filtro foi trocado pra `atualizacao`.

- *2ª correção do campo de data (revertida pra `cadastro`):* o usuário reportou um caso concreto onde a data mostrada estava errada — pedido `49535940`, `cadastro` em 03/09 (batendo com a coluna T "CADASTRO" que ele via direto no relatório do NeoCRM), mas o card mostrava a venda em 09/09 (`atualizacao`). Investigando de novo no banco, descobriu-se que a 1ª correção partiu de uma premissa errada: **`atualizacao` não reflete um evento de negócio real** (a etapa mudando pra "ganho"), e sim algum tipo de sincronização periódica do NeoCRM que toca o carimbo de todo mundo de uma vez. Evidência: **100% dos pedidos "ganho" no banco têm `atualizacao` diferente de `cadastro`** (gap médio de 5,8 a 18 dias dependendo da etapa), e ao olhar os pedidos mais recentes, vários com `cadastro` bem diferentes entre si (19/08, 31/08, 02/09, 04/09...) tinham **a mesma `atualizacao` exata** (09/09) — um padrão de atualização em lote, não de eventos individuais de venda. **Corrigido de volta para filtrar/exibir por `cadastro`** — a data em que o pedido foi de fato registrado no NeoCRM, que é o que o usuário e o relatório nativo do NeoCRM (coluna "CADASTRO") tratam como a data real. O filtro continua sendo um único campo de data (padrão: **ontem**, ajustável pra qualquer dia), comparado em janela de 00:00 a 00:00 do dia seguinte no fuso de São Paulo (mesmo padrão `FUSO_SAO_PAULO` já usado no Dashboard de Produção — seção 16.10).

`atualizacao` continua sendo usado normalmente na seção 17.10 (Conversão confirmada no NeoCRM), mas ali com um propósito diferente — só para escolher, entre vários pedidos do mesmo CNPJ, qual é o "mais recente conhecido" (não para representar a data de um evento).

**"Virou venda" — regra corrigida no mesmo dia (10/09/2026, 2ª correção)**: a versão original considerava venda só o que o NeoCRM marcava como "ganho" (`PRODUCAO_ETAPA_CATEGORY`, seção 16.3). O usuário reportou um caso real — CNPJ `61729048000120` — que **entrou como lead e virou venda na planilha** (status "PEDIDO CONCLUIDO (VENDA)", `CONVERTEU? = true`), mas cujo pedido correspondente no NeoCRM está em etapa **"VENDA PERDIDA (NEOCRM)"**. Ou seja: a planilha (mantida manualmente pelos consultores) e o NeoCRM podem discordar sobre se um negócio é, de fato, uma venda. Decisão do usuário: **a planilha manda** para contar algo como venda. A regra final é:

> `venda = convertido na planilha (CONVERTEU?/status) OU (sem lead correspondente na planilha E etapa "ganho" no NeoCRM)`

Em outras palavras: se o CNPJ tem um lead convertido na planilha, conta como venda **mesmo que o NeoCRM diga outra coisa** — mas o status do NeoCRM continua sendo mostrado na tabela (coluna "Status no NeoCRM"), pra deixar a divergência visível em vez de escondida. Se não há lead correspondente na planilha pra aquele CNPJ, cai na regra antiga: conta como venda só se a etapa do NeoCRM for "ganho" (`CONCLUIDO`, `ENTREGA`, `FATURAMENTO`, `PORTABILIDADE EM ANDAMENTO`, `VALIDAÇÃO ESIM`, todas `(NEOCRM)`).

Por causa disso, a query deixou de filtrar `producao_pedidos` por etapa (`.in('etapa', [...])` foi removido) — agora ela busca **todos** os pedidos cadastrados na data escolhida, e o filtro de "é venda ou não" acontece depois, em `casarVendasComLeads`, já que agora depende também do que a planilha diz.

**Data de chegada do lead**: quando existem **múltiplos leads com o mesmo CNPJ** (reenvios do formulário), usa-se o `criado_em_lead` **mais antigo** entre eles — representa o primeiro contato daquele cliente com a campanha, que é o ponto de partida mais correto pra medir "quanto tempo até a venda".

**O que a tabela mostra (colunas ajustadas em 10/09/2026)**: pedido, cliente, CNPJ, **Receita** (substituiu "Produto" — vem da coluna Z da planilha, `leads.receita`, somada entre os leads convertidos daquele CNPJ), data da venda (`cadastro`, ver correção do campo de data acima), **Status no NeoCRM** (etapa bruta do pedido — nova coluna, mostra a divergência quando a planilha diz convertido mas o NeoCRM ainda não confirmou), se encontrou lead correspondente (badge Sim/Não), a data em que esse lead chegou, e a quantidade de dias entre a chegada do lead e a venda. Um resumo no topo mostra o total de vendas na data, quantas têm lead correspondente, e quantas têm status diferente de "ganho" no NeoCRM (ex.: "5 venda(s) nessa data · 3 com lead digital correspondente · 1 com status diferente de \"ganho\" no NeoCRM"). A busca roda automaticamente ao abrir a aba (com a data padrão "ontem") e pode ser refeita pra qualquer outra data, clicando em "Buscar".

**Funções (`_template.html`)**: `agruparLeadsPorCnpj(leads)` (substituiu `mapaPrimeiroLeadPorCnpj` — monta o mapa CNPJ→`{primeiroLead, convertido, receita}`, já trazendo se o CNPJ tem lead convertido na planilha e a soma da receita), `casarVendasComLeads(pedidos, leads)` (função pura que aplica a regra OR e faz o cruzamento, sem nenhuma chamada de rede — agora filtra os próprios pedidos, retornando só os que contam como venda) e `buscarVendasOrigemLead()` (busca `producao_pedidos` + `leads` no Supabase, chama as funções puras acima e renderiza a tabela — com guarda no início que sai sem fazer nada se quem está logado não for admin/supervisor).

- **10/09/2026** — Criado o cruzamento "Vendas x origem do lead" na aba Digital (admin/supervisor): pra uma data escolhida (padrão "ontem"), cruza os pedidos que viraram venda no NeoCRM com a data em que o lead de campanha digital correspondente chegou — casado por CNPJ, já que é o único campo em comum entre as duas fontes. Pedidos sem CNPJ ou sem lead correspondente aparecem como "sem lead encontrado", sem quebrar o relatório. Ver seção 17.9.
- **10/09/2026** — Corrigido, no mesmo dia: o relatório acima filtrava pela data de `cadastro` do pedido (quando ele foi criado no NeoCRM), mas o usuário reportou uma venda de ontem que não aparecia. Confirmado direto no banco que `cadastro` costuma ser bem anterior à venda de verdade (pedido criado semanas antes de virar "ganho"). Corrigido pra filtrar por `atualizacao` (última mudança do pedido, que reflete quando ele de fato virou venda). Ver seção 17.9.
- **10/09/2026** — Corrigido, no mesmo dia (2ª correção): usuário reportou um CNPJ específico (`61729048000120`) que entrou como lead e virou venda na planilha, mas não aparecia no card. Investigando, descobriu-se que o NeoCRM marca o pedido correspondente como "VENDA PERDIDA", divergindo da planilha. Decisão: a planilha manda pra contar como venda (regra OR: convertido na planilha OU, sem lead, ganho no NeoCRM), com o status do NeoCRM sempre visível na tabela. Coluna "Produto" trocada por "Receita" (coluna Z da planilha). Ver seção 17.9.
- **10/09/2026** — Corrigido, no mesmo dia (3ª correção, campo de data revertido): usuário reportou que o pedido `49535940` aparecia com data de venda 09/09, mas o `cadastro` real (coluna T do NeoCRM) era 03/09. Investigando direto no banco, confirmado que `atualizacao` não reflete eventos reais de venda — 100% dos pedidos "ganho" têm `atualizacao` divergente de `cadastro`, e vários pedidos com `cadastro` bem diferentes têm a mesma `atualizacao` (padrão de sync em massa do NeoCRM). Revertido pra filtrar/exibir por `cadastro`, como na versão original. Ver seção 17.9.

### 17.10 Conversão confirmada no NeoCRM — reconciliação planilha x NeoCRM (10/09/2026)

**Pedido do usuário**: além de contar como venda o que a planilha marca como convertido (seção 17.9), o usuário quis um jeito de **auditar** quantos desses "convertidos na planilha" o NeoCRM de fato confirma como venda — reconhecendo que a planilha, mantida manualmente pelos consultores, pode estar otimista ou desatualizada em relação ao pipeline oficial (o caso do CNPJ `61729048000120` é o exemplo). Pedido literal do usuário: *"entraram 100 concluidos na planilha, mas no NEO 20 chegaram no status venda perdida e 80 em concluido, conversao de 80"*.

Novo card **"Conversão confirmada no NeoCRM"**, na aba Digital, **separado dos KPIs principais do topo** (decisão explícita do usuário — não substitui "Resumo"/"Funil por categoria" etc., é um card adicional) e posicionado **antes** do card "Vendas x origem do lead". Inicialmente era visível só para admin/supervisor — **aberto também pro consultor em 10/09/2026** (ver "Drilldown e abertura pro consultor" abaixo).

**Período usado**: **reaproveita o filtro "Período" (De/Até) já existente no topo da aba Digital** (`conversaoPeriodoDe`/`conversaoPeriodoAte`, seção 17.8) — decisão explícita do usuário, em vez de criar um campo de data próprio. O card é recalculado toda vez que `renderConversaoFiltrado()` roda (ou seja, a cada troca do período ou pílula).

**Como funciona**: dos leads do período selecionado que estão marcados como `converteu = true` na planilha, cruza cada um (por CNPJ) com o pedido de `producao_pedidos` de **`atualizacao` mais recente** para aquele CNPJ (não precisa ser da mesma data — é o status mais atual daquele cliente no NeoCRM, buscado uma vez em `loadConversaoVendas()` e cacheado em `producaoPedidosCacheDigital` pra não refazer a consulta a cada troca de período), e classifica pela categoria da etapa (`producaoEtapaCategoria`, seção 16.3):

- **Confirmados no NeoCRM** — etapa categoria "ganho".
- **Voltaram perdidos** — etapa categoria "perdido" (ex.: o caso do CNPJ `61729048000120`).
- **Ainda não confirmados** — soma de "em andamento" (etapa existe mas não é ganho/perdido/devolvido) e "sem pedido no NeoCRM" (CNPJ não encontrado em `producao_pedidos`), mostrados separadamente no texto do card.
- **Taxa de conversão confirmada** — confirmados / total de leads do período (não só os convertidos na planilha) — é a "taxa de conversão real", validada contra o NeoCRM.

**Funções (`_template.html`)**: `mapaEtapaMaisRecentePorCnpj(pedidos)` (função pura — monta o mapa CNPJ→`{etapa, atualizacao, numero_pedido, cadastro, cliente}` do pedido mais recente daquele CNPJ; os três últimos campos foram adicionados em 10/09/2026 pro drilldown, ver abaixo), `reconciliarConversaoNeoCRM(leadsConvertidos, pedidos)` (função pura — recebe os leads já filtrados por convertido+período e devolve as contagens `{total, ganho, perdido, andamento, semPedido}`) e `renderReconciliacaoNeoCRM(leadsPeriodo)` (async desde 10/09/2026 — monta os KPIs e o cache do drilldown; ver detalhes abaixo). Chamada a partir de `renderConversaoFiltrado()`, a cada refiltragem (sem `await`, fire-and-forget, mesmo padrão já usado por `buscarVendasOrigemLead()`).

#### Drilldown (analítico) e abertura pro consultor (10/09/2026)

**Pedido do usuário**: clicar em cada caixa do card deve abrir um analítico com os pedidos daquela categoria — pro consultor, mostrando só o número do pedido (regra já usada no Dashboard de Produção, seção 16.4); pra supervisor/admin, o CNPJ e os demais dados.

Isso implicou abrir a **visibilidade do card em si** pro consultor (antes era só admin/supervisor) — decisão confirmada com o usuário via pergunta, já que o card depende de cruzar CNPJ entre `leads` e `producao_pedidos`, e o consultor nunca recebe CNPJ no navegador (mesma cautela de privacidade do Dashboard de Produção). Pra abrir sem quebrar essa garantia, o cruzamento passou a rodar em dois lugares diferentes dependendo de quem está logado:

- **admin/supervisor**: o cruzamento continua rodando no navegador (`reconciliarConversaoNeoCRM` + `montarDrilldownReconciliacao`, ambas puras), porque essas pessoas já têm o CNPJ localmente de qualquer jeito (mesmos dados usados pelo card "Vendas x origem do lead"). A query de `producao_pedidos` em `loadConversaoVendas()` passou a buscar também `numero_pedido`, `cliente` e `cadastro` (antes só `cnpj,etapa,atualizacao`), pra alimentar as colunas extras do drilldown.
- **consultor**: o cruzamento roda **no servidor**, via a function `reconciliacao_neocrm(p_de date, p_ate date)` do Postgres (RPC, `SECURITY DEFINER`, migração `create_reconciliacao_neocrm_rpc`) — ela faz o mesmo join CNPJ-a-CNPJ (normalizado só dígitos, pedido mais recente por `atualizacao`) inteiramente dentro do banco e **nunca devolve CNPJ nem nome do cliente**, só as contagens (`total/ganho/perdido/andamento/semPedido`) e, por categoria, uma lista de `{numero_pedido, etapa, cadastro}`. A function exige `auth.uid()` não nulo (rejeita chamada anônima) e o `grant execute` é só pra `authenticated` (revogado de `public`). Validado que os números batem exatamente com os já mostrados no card antes dessa mudança (81 concluídos / 29 confirmados / 10 perdidos / 42 ainda não confirmados, mesmo cenário real do banco).

**Colunas do analítico**: Pedido, Status no NeoCRM e Data (cadastro) pra todo mundo; CNPJ, Cliente e Receita só pra admin/supervisor. Um lead convertido na planilha **sem nenhum pedido correspondente** no NeoCRM (categoria "sem pedido") não tem número de pedido/etapa/data pra mostrar (não existe pedido) — mas **tem CNPJ**, porque esse dado vem da PLANILHA, não do NeoCRM. Decisão (10/09/2026, ajustada no mesmo dia): pra admin/supervisor, que já têm o CNPJ da planilha localmente de qualquer jeito, a linha mostra o CNPJ (e a receita) normalmente, só com "—" nas colunas que dependem do pedido (Pedido/Status/Data). Pro consultor, que nunca recebe CNPJ (via RPC, que só devolve a contagem), a linha continua genérica: "— sem pedido correspondente —", sem nenhum dado do lead.

**Categorias clicáveis**: "Concluídos na planilha" (todas as linhas, de todas as categorias), "Confirmados no NeoCRM" (ganho), "Voltaram perdidos" (perdido), "Ainda não confirmados" (em andamento + sem pedido) e "Taxa de conversão confirmada" (mesma lista de "Confirmados no NeoCRM", já que a taxa é confirmados/total — decisão do usuário).

**Funções novas (`_template.html`)**: `montarDrilldownReconciliacao(leadsConvertidos, pedidos)` (pura, versão admin — monta `{ganho, perdido, andamento, semPedidoCount}` com CNPJ/cliente/receita em cada linha), `linhasReconciliacaoPorCategoria(categoria)`, `linhaReconciliacaoHtml(linha, admin)` e `abrirDrilldownReconciliacao(categoria)` (monta e abre o modal `#reconciliacaoDrilldownOverlay`, reaproveitando o padrão `.overlay`/`.modal` já usado nos outros modais do painel — não é o mesmo drilldown do Dashboard de Produção, que vive num template embutido separado dentro do iframe).

- **10/09/2026** — Criado o card "Conversão confirmada no NeoCRM" na aba Digital (admin/supervisor): reconcilia os leads convertidos na planilha, dentro do período selecionado, com o status mais atual do pedido correspondente no NeoCRM — mostra quantos foram de fato confirmados como venda, quantos voltaram como perdidos, e quantos ainda não têm pedido ou seguem em andamento. Reaproveita o filtro Período já existente; card novo, separado dos KPIs principais. Ver seção 17.10.
- **10/09/2026** — No mesmo dia: adicionado o drilldown (clique em cada caixa abre a lista de pedidos) e aberta a visibilidade do card pro consultor também — pro consultor, o cruzamento roda no servidor via a function `reconciliacao_neocrm` (nunca devolve CNPJ), e o analítico mostra só número do pedido; admin/supervisor continuam com o cruzamento no navegador e veem CNPJ/cliente/receita no analítico. Ver seção 17.10.
- **10/09/2026** — Ajustado, no mesmo dia: usuário perguntou se dava pra ver o CNPJ dos leads "sem pedido no NeoCRM" através da planilha. Como esse CNPJ vem da planilha (não do NeoCRM), e admin/supervisor já têm esse dado localmente, a linha "sem pedido" do drilldown passou a mostrar o CNPJ (e a receita) pra admin/supervisor — só as colunas que dependem de um pedido (Pedido/Status/Data) ficam em branco. Pro consultor a linha continua genérica, já que o RPC nunca devolve CNPJ. Ver seção 17.10.

## 18. Menu principal: ordem, nomes e visual das abas (26/08/2026)

O menu de abas (`nav.tabs`) foi reorganizado e modernizado. Os `data-tab`/IDs internos de cada aba (`producao`, `conversao`, `busca`, `cobertura`, `proposta`, `funil`, `basedados`, `movimentacao`, `consultores`) **não mudaram** — só a ordem, o rótulo visível e o visual do menu.

### 18.1 Nova ordem e nomes

| Ordem | Aba (`data-tab`) | Rótulo atual | Rótulo anterior |
|---|---|---|---|
| 1 | `producao` | Dashboard | Dashboard de Produção |
| 2 | `conversao` | Digital | (já era "Digital" — ver seção 17.7) |
| 3 | `busca` | Buscar Clientes | (sem alteração) |
| 4 | `cobertura` | Cobertura | Verificar Cobertura |
| 5 | `proposta` | Gerar Proposta | (sem alteração) |
| 6 | `funil` | Funil | Funil de Vendas |
| 7 | `basedados` | Upload Base | Base de Dados |
| 8 | `movimentacao` | Upload Dash | Atualização de Bases |
| 9 | `consultores` | Usuários | Consultores |

A ordem é fixa no HTML (a posição na tela não depende do perfil logado) — o que muda por perfil é só quais abas ficam visíveis (`display:none` nas administrativas: Upload Base, Upload Dash e Usuários só aparecem pra quem tem permissão, ver seção 2). "Dashboard" continua sendo a primeira aba visualmente e a página inicial pós-login (ver 16.6), independente do perfil.

Os textos internos do painel que citam essas abas por nome (mensagens de erro, avisos de onde encontrar algo, comentários no código) foram atualizados junto pra não ficar inconsistente com o rótulo novo do menu — por exemplo, a mensagem de dashboard vazio agora diz "Vá em Upload Dash" em vez de "Vá em Atualização de Bases".

### 18.2 Visual do menu

O menu deixou de ser abas com sublinhado (estilo antigo, mais "aba de navegador") e passou a ser uma barra de **pílulas com ícone**: cada aba tem um ícone simples (outline, 15px) antes do texto, a aba ativa ganha um fundo sólido na cor da marca (vermelho Claro) com leve sombra, e o hover das inativas mostra um fundo cinza-claro sutil. A barra ganhou rolagem horizontal própria (com uma barra de rolagem fina) pra não quebrar linha em telas menores, já que agora são até 9 abas pra quem é admin. Não há nenhuma mudança de comportamento — só aparência.

## 19. Biometria facial (aba "Biometria" + página-ponte para envio no WhatsApp, 09/09/2026)

Pedido do usuário: enviar aos clientes, pelo WhatsApp, um link para realizar a biometria facial exigida pela Claro na ativação — com identidade visual da Claro Empresas, e um link de destino diferente para cada cliente (o link real de biometria vem do sistema da Claro, gerado por cliente).

### 19.1 Por que não dá pra ser só uma imagem clicável

O pedido original era uma "imagem clicável" enviada direto no WhatsApp. Tecnicamente isso não existe: uma imagem enviada sozinha no WhatsApp nunca é clicável, não importa o que esteja desenhado nela (um botão "Clique aqui" pintado na imagem é só um desenho, sem link nenhum atrás). O único jeito de um clique abrir alguma coisa no WhatsApp é mandando um **link em texto puro** — o app então busca a página desse link e monta um card grande e clicável usando as tags Open Graph (`og:title`, `og:description`, `og:image`) daquela página. Clicar em qualquer parte do card (inclusive na imagem) leva pro mesmo lugar: a URL que foi enviada. Não existe um "botão dentro da imagem" com link próprio, diferente do resto do card — foi isso que ficou combinado com o usuário (09/09/2026) depois de explicado o funcionamento do preview do WhatsApp.

Como a página real de biometria (do sistema da Claro) não tem essas tags OG configuradas do jeito que a Apex quer — e é uma página de terceiro, sem acesso pra editar —, a solução foi criar uma **página-ponte**: uma página própria que tem as tags OG fixas (sempre a mesma imagem, com a identidade visual da Claro Empresas) e mostra, de forma visível, uma saudação com o nome do cliente e um botão "Clique aqui" que leva pro link real e específico daquele cliente. O consultor manda o link **dessa página-ponte** no WhatsApp, não o link real da Claro nem a imagem sozinha.

### 19.2 Imagem de preview (og:image)

Uma única imagem (`biometria_preview.png`, 1200×630, hospedada em `https://apexsmart.com.br/biometria_preview.png`) é compartilhada por todos os clientes — ela não muda por cliente, é só o "cartão de capa" que aparece no preview do WhatsApp antes de abrir o link. Contém: o logo oficial da Claro (`logoclaro2.png`, fornecido pelo usuário — a primeira versão usava também o logo da Apex ao lado, removido a pedido do usuário em 09/09/2026, ficando só o logo da Claro), um selo "Biometria facial", o texto "Bem-vindo(a) à Claro Empresas" e um botão desenhado "Clique aqui →" (sem link real, é só visual — o link de verdade fica no HTML da página-ponte, não na imagem).

Decisão confirmada com o usuário (09/09/2026): o **nome do cliente não entra na imagem** — ficaria mais lento (precisaria gerar uma imagem nova por cliente, na hora, o que atrasaria o preview no WhatsApp) e mais complexo de manter. O nome do cliente aparece no **texto da página-ponte** (saudação "Olá, {nome}!"), que é o que o cliente vê ao efetivamente abrir o link.

A imagem foi gerada com Python/Pillow (gradiente da marca, logo, selo e botão desenhados programaticamente — não é uma captura de tela), já que o ambiente de geração não tem um navegador Chromium funcional disponível para renderizar HTML/CSS diretamente em imagem.

### 19.3 Página-ponte: HTML estático em apexsmart.com.br (corrigido em 10/09/2026)

**Tentativa inicial (09/09/2026), abandonada**: a página-ponte foi implementada primeiro como uma Edge Function pública do Supabase (`biometria-preview`, arquivo `edge_function_biometria_preview.ts`, ainda publicada no projeto mas **sem uso** — mantida só porque o Supabase não oferece um jeito simples de excluir uma função pela mesma via de deploy). Ao testar de verdade, a página aparecia como texto cru (as tags HTML apareciam literalmente na tela, sem renderizar) em vez de uma página bonita. Causa raiz, confirmada na documentação oficial do Supabase: **Edge Functions reescrevem automaticamente qualquer resposta de `GET` com `Content-Type: text/html` para `text/plain`** — não importa o header que a função declare explicitamente. Edge Functions lá são pensadas pra APIs/JSON, não pra servir páginas web. Isso quebrava tanto a experiência de quem abria o link quanto (mais grave) o preview do WhatsApp, já que o crawler do WhatsApp também precisa ler a resposta como HTML pra encontrar as tags `og:*` — como texto puro, nenhuma tag é reconhecida.

**Correção final**: a página-ponte virou um **arquivo HTML estático de verdade** (`biometria.html`), publicado no mesmo servidor do painel via SFTP (`https://apexsmart.com.br/biometria.html`) — hospedagem de arquivo estático não tem esse problema, serve `.html` com `Content-Type: text/html` normalmente (o próprio `painel_clientes_apex.html` já prova isso). Como as tags Open Graph são sempre as mesmas (imagem/título/descrição únicos, ver seção 19.2) e não dependem do cliente, elas continuam **fixas no HTML**, lidas normalmente pelo crawler do WhatsApp (que não executa JavaScript). Só a parte **visível pro cliente que efetivamente abre o link** — a saudação com o nome e o destino do botão "Clique aqui" — é preenchida no navegador por um JavaScript simples, lendo os parâmetros da própria URL (`?nome=...&link=...`) depois que a página carrega. Chamada como:

```
https://apexsmart.com.br/biometria.html?nome=<nome do cliente>&link=<link real da Claro, urlencoded>
```

Validações de segurança (o `link` e o `nome` vêm de parâmetros de URL, tratados como entrada não confiável):
- `link` precisa ser uma URL absoluta com esquema `http:` ou `https:` (`new URL(...)` + checagem de protocolo) — qualquer outro esquema (`javascript:`, `data:`, etc.) ou texto que não seja URL faz o botão "Clique aqui" ficar escondido e mostra uma mensagem de erro no lugar, em vez de deixar um link quebrado ou perigoso.
- `nome` é escrito na página via `textContent` (não `innerHTML`) e truncado em 100 caracteres — um nome nunca é interpretado como HTML/script, então não precisa de escape manual pra evitar XSS.

Não existe mais nenhum componente server-side nessa página — é só HTML + CSS + um JavaScript pequeno, sem chamada nenhuma ao Supabase.

### 19.4 Aba "Biometria" no painel (todos os perfis)

Nova aba **"Biometria"**, visível para admin, supervisor e consultor (decisão do usuário — mesma visibilidade da aba Digital e do Dashboard, seção 2.1). Tem dois campos — Nome do cliente e Link de biometria (o link real, específico daquele cliente, que o consultor recebe do sistema da Claro) — e um botão "Gerar link". Validações no próprio painel, antes de gerar (mensagens de erro inline):
- Nome do cliente é obrigatório (usado só na mensagem do WhatsApp, ver seção 19.6 — não afeta mais o link em si).
- Link precisa ser uma URL válida começando com `http://` ou `https://`.

Ao gerar com sucesso, aparece o link final num campo somente-leitura, com um botão "Copiar link" (usa `navigator.clipboard`, com fallback pra `document.execCommand('copy')` em navegadores mais antigos) e um botão "Enviar no WhatsApp", que abre `https://wa.me/?text=...` com uma mensagem já pronta (saudação personalizada + explicação + o link), deixando o consultor só escolher o contato dentro do WhatsApp Web/app antes de enviar. **Atualizado em 10/09/2026 (v3)**: o "link final" voltou a ser o link da página-ponte `biometria.html` (ver seção 19.8), não mais o link real direto.

### 19.5 Página-ponte `biometria.html` — histórico de abandono e reativação (10/09/2026)

Entre 09/09 e 10/09/2026 o link gerado pela aba passava por uma página-ponte própria (primeiro uma Edge Function do Supabase, depois um HTML estático em `https://apexsmart.com.br/biometria.html`) para poder controlar a imagem/título/descrição que aparecem no preview do WhatsApp — ver a explicação completa do mecanismo do preview do WhatsApp na seção 19.1, que continua válida como referência técnica.

**Decisão do usuário (10/09/2026): voltar a enviar o link real da Claro direto**, sem página-ponte. Motivo: preferência por simplicidade em vez do preview com a identidade visual da Claro Empresas. Consequência assumida: o card de preview que aparece no WhatsApp deixou de ser controlado pela Apex — agora é o que a própria página de biometria da Claro tiver configurado em suas tags Open Graph (pode ser um preview genérico, ou nenhum preview, dependendo do que a Claro configurou lá).

Nesse período, os arquivos/artefatos ficaram como código morto, não removidos (limpeza não solicitada), só sem uso pelo painel: `biometria.html`, `biometria_preview.png` e `edge_function_biometria_preview.ts` (esta última já estava sem uso desde a correção da seção 19.3, e continua assim).

**Reativado em 10/09/2026 (mesmo dia, decisão seguinte do usuário — ver seção 19.8): `biometria.html` voltou a ser o link gerado pela aba.** O código do arquivo em si não precisou de nenhuma mudança (só a `edge_function_biometria_preview.ts` continua sem uso); o que mudou foi `montarLinkBiometria`, que voltou a montar a URL da página-ponte em vez do link direto.

### 19.6 Link enviado = link real da Claro, direto (10/09/2026)

`montarLinkBiometria(nome, link)` agora só normaliza o link informado (`trim` + reconstrução via `new URL(...)`) e devolve ele mesmo — não monta mais nenhuma URL de página-ponte. O nome do cliente continua sendo pedido no formulário, mas passou a servir só pra personalizar a saudação da mensagem pronta do botão "Enviar no WhatsApp" (`montarMensagemWhatsapp`), nunca fazendo parte do link em si.

### 19.7 Card grande enviado como foto + botão "Baixar imagem" (10/09/2026)

Consequência da decisão da seção 19.5/19.6: como o link agora vai direto (sem página-ponte), o WhatsApp não gera mais nenhum card de preview controlado pela Apex. Para ainda assim entregar uma imagem grande e com a identidade visual da Claro Empresas junto do link, a solução usa dois elementos independentes na mesma conversa do WhatsApp, em vez de um único card de link-preview:

- **A imagem** (`biometria_preview.png`) é enviada como **anexo de foto**, não como preview de link — por isso pode ser bem maior e mais chamativa (redesenhada em formato retrato 1080×1350, com logo da Claro maior, badge "Biometria facial", título "Bem-vindo(a) à Claro Empresas", texto explicativo, uma caixa branca com a instrução "Toque no link enviado logo abaixo para continuar" e uma seta apontando pra baixo — substituindo o antigo botão "Clique aqui" visual, que não fazia mais sentido sem um link clicável dentro da própria imagem).
- **O link** continua chegando como texto clicável na mensagem/legenda (o WhatsApp reconhece URLs em texto puro e as sublinha automaticamente, independente de qualquer tag Open Graph) — mecanismo já usado pelo botão "Enviar no WhatsApp" (`montarMensagemWhatsapp`).

**Limitação de plataforma constatada**: links `wa.me` só pré-preenchem texto — não existe parâmetro ou mecanismo para anexar automaticamente uma imagem a uma mensagem do WhatsApp Web/app por link. Por isso o envio da imagem continua sendo manual: o consultor precisa baixar o arquivo e anexá-lo à conversa como foto.

Para viabilizar esse passo manual, foi adicionado um botão **"Baixar imagem"** na aba Biometria (ao lado de "Copiar link" e "Enviar no WhatsApp"), com `href` fixo para `https://apexsmart.com.br/biometria_preview.png` e atributo `download`. Fluxo orientado ao consultor (texto explicativo também adicionado na aba): baixar a imagem → abrir a conversa no WhatsApp → enviar a imagem como foto → colar o texto (já com o link, gerado pelo botão "Enviar no WhatsApp") como legenda da foto ou na mensagem seguinte.

**Superado em 10/09/2026 pela seção 19.8** — o usuário decidiu voltar pra página-ponte no mesmo dia, achando mais simples enviar um único link do que baixar+anexar a imagem manualmente. O botão "Baixar imagem" foi removido da aba.

### 19.8 De volta à página-ponte, com a imagem grande como preview (10/09/2026 — superado no mesmo dia pela seção 19.9)

Decisão do usuário: o fluxo de "baixar imagem + anexar como foto + colar link na legenda" (seção 19.7) foi considerado mais trabalhoso do que enviar um único link. `montarLinkBiometria(nome, link)` voltou a montar a URL da página-ponte:

```
https://apexsmart.com.br/biometria.html?nome=<nome codificado>&link=<link real codificado>
```

(o parâmetro `nome` só é incluído quando o campo não está vazio). O botão "Baixar imagem" e o texto de instrução de anexar manualmente foram **removidos** da aba — a imagem volta a aparecer automaticamente como preview do link no card do WhatsApp, sem nenhuma ação manual do consultor além de copiar/enviar o link.

A imagem `biometria_preview.png` (mesmo arquivo, mesmas dimensões grandes 1080×1350 da seção 19.7) foi ajustada: o texto "Toque no link enviado logo abaixo para continuar" (que fazia sentido só quando a imagem era enviada separada do link) foi trocado por um CTA genérico, **"Toque para continuar →"**, sem seta apontando pra baixo — coerente com o fato de que, nesse fluxo, o card inteiro (imagem + título + descrição, todos gerados a partir das tags Open Graph de `biometria.html`) já é o único elemento clicável, e não existe nenhum "link separado abaixo".

Nada mudou em `biometria.html` em si (segue exatamente como descrito nas seções 19.1–19.3) nem na Edge Function `biometria-preview` (continua publicada e sem uso).

**Superado ainda no mesmo dia (seção 19.9)**: o usuário reportou, ao ver o card de verdade no WhatsApp, que a imagem ficava pequena dentro do card (limitação do próprio WhatsApp, que sempre reduz `og:image` a uma miniatura fixa, independente do tamanho do arquivo) e que o link de terceiro embutido causava desconfiança nos clientes. Isso motivou a decisão final da seção 19.9.

### 19.9 Decisão final: imagem grande como FOTO separada + link real da Claro direto (10/09/2026)

**Motivo da mudança**: ao testar o fluxo da seção 19.8 de verdade no WhatsApp, o usuário percebeu que (a) o WhatsApp sempre reduz a imagem de preview de link (`og:image`) a uma miniatura pequena e fixa — isso é um comportamento do próprio app, não depende do tamanho/resolução do arquivo enviado, então nenhum redesenho de imagem resolve enquanto ela for usada como preview de link; e (b) os clientes estavam desconfiando do link recebido, o que reforça a importância de a imagem "de verdade" (grande, nítida) chegar de outra forma.

**Solução final**: voltar ao modelo da seção 19.7, mas com o link real da Claro (não mais a página-ponte). Fluxo:
1. O consultor baixa a imagem pelo botão **"Baixar imagem"** (`href` fixo pra `https://apexsmart.com.br/biometria_preview.png`, atributo `download`) e envia como **foto de verdade** na conversa do WhatsApp — assim ela aparece em tamanho normal na tela do cliente, sem qualquer redução.
2. Em seguida, o consultor envia o **link real de biometria da Claro** (o que veio do sistema da Claro pra aquele cliente), usando o botão "Enviar no WhatsApp" (mensagem pronta com saudação + explicação + link) ou copiando o link com "Copiar link". `montarLinkBiometria(nome, link)` voltou a só normalizar e devolver o próprio link informado — sem passar pela página-ponte.

`biometria.html` e a Edge Function `biometria-preview` continuam publicados, mas sem uso (código morto, ver seção 19.5).

**Imagem `biometria_preview.png` redesenhada (v4)**: mais simples que a v2/v3 — logo da Claro ainda maior (400px de altura), badge "Biometria facial" removido (menos elementos, mais foco), headline maior, subtexto reduzido a uma linha curta, e a caixa "Toque no link enviado logo em seguida" com seta apontando pra baixo (igual à v2, seção 19.7) — volta a fazer sentido aqui, já que o link chega mesmo como mensagem separada logo depois da foto.

### 19.10 Mensagem do WhatsApp reforçada contra desconfiança/phishing (10/09/2026)

O usuário perguntou quais são as melhores práticas de mercado pra o cliente sentir confiança ao receber o link pelo WhatsApp (relato de clientes desconfiando do link). A prática mais forte — conta comercial do WhatsApp verificada pela Meta (selo azul/verde) — é uma decisão de negócio fora do escopo do painel (depende de WhatsApp Business API + verificação do Business Manager com CNPJ). Dentro do que o painel controla, `montarMensagemWhatsapp(nome, linkGerado, consultorNome)` foi reforçada:

- Passou a receber um terceiro parâmetro, `consultorNome` — preenchido automaticamente com `currentUser.nome` (o consultor logado) na hora de gerar o link. A mensagem se apresenta ("Aqui é {consultor}, consultor(a) da Claro Empresas (Apex Smart Solutions)"), o que reduz a sensação de disparo automático/anônimo — mensagens que identificam quem está falando são reconhecidamente mais confiáveis que links "frios". Se por algum motivo não houver usuário logado, cai numa apresentação genérica ("seu(sua) consultor(a) da Claro Empresas").
- O texto passou a reforçar explicitamente que o link é **oficial**, gerado pelo sistema da Claro — frase final "Esse é o link oficial gerado pelo sistema da Claro. Qualquer dúvida, me chama por aqui mesmo." — seguindo a recomendação de mercado de nunca deixar um link "pelado" sem contexto, e de deixar claro um canal de retorno pro cliente tirar dúvida antes de clicar.

Outras recomendações de mercado (fora do escopo de código, ficam como orientação pro time comercial): evitar tom de urgência exagerado; manter a conversa no mesmo número que o cliente já reconhece (evitar número novo); e, se possível, buscar a verificação oficial da conta comercial da Apex no WhatsApp Business (selo azul/verde), que é o maior fator isolado de confiança.

### 19.11 Imagem personalizada com o nome do cliente + preview ao vivo (06/10/2026)

**Pedido do usuário**: a imagem baixada pelo botão "Baixar imagem" era genérica — igual pra todo cliente (seção 19.9, v4). O usuário pediu uma versão personalizada: a mesma imagem, mas com a caixa branca "Toque no link enviado logo em seguida" (+ seta) removida e substituída pelo nome do cliente, com um preview na própria aba mostrando como vai ficar, pra o consultor conseguir personalizar antes de enviar.

**Implementação**: tudo client-side, no navegador, sem backend novo. `gerarImagemBiometriaPersonalizada(nome)` carrega `biometria_preview.png` (imagem base, 1080×1350) num `<canvas>` e:
1. Desenha a imagem base inteira.
2. Cobre a área da caixa branca antiga (medida pixel a pixel: caixa + seta ocupam x 326–754, y 1040–1214) com um degradê que reproduz o fundo original ali (de `rgb(33,9,6)` a `rgb(19,9,8)`, medido diretamente na imagem) — sem resquício visível da caixa/seta.
3. Escreve o nome do cliente centralizado nessa área, em branco e negrito (quebra em várias linhas se o nome for longo), caindo para "Olá!" quando o campo está vazio (mesma lógica de saudação genérica já usada em `biometria.html`, seção 19.1).
4. Atualiza a `<img id="bioImgPreview">` (nova, abaixo dos campos do formulário) com o resultado, e também o `href`/`download` do botão "Baixar imagem" — que passa a baixar essa imagem personalizada (nome incluso no nome do arquivo) em vez da estática genérica.

O preview atualiza sozinho (debounce de 300ms) conforme o consultor digita o nome, e também ao clicar em "Gerar link". Nada no resto do design mudou (logo, degradê de fundo, headline) — só a caixa específica virou o nome.

**Robustez**: se por qualquer motivo o `<canvas>` não estiver disponível (ou a imagem base não carregar), a função falha silenciosamente e a preview/botão continuam na imagem estática genérica — comportamento idêntico ao de antes desta mudança, sem quebrar nada.

- **09/09/2026** — Criada a funcionalidade de Biometria facial: nova aba "Biometria" no painel (todos os perfis), que gera um link de "página-ponte" para o consultor enviar ao cliente pelo WhatsApp. A página-ponte tem tags Open Graph fixas com uma imagem única da Claro Empresas (`biometria_preview.png`) e mostra o nome do cliente e um botão que leva pro link real e específico de biometria daquele cliente. Existe porque uma imagem sozinha nunca é clicável no WhatsApp, e o link real da Claro não tem as tags de preview configuradas do jeito desejado. Ver seção 19.
- **09/09/2026** — Esclarecido com o usuário que o clique no card de preview do WhatsApp sempre leva pra UM link só (a página inteira, não um "botão" isolado dentro da imagem) — por isso o nome do cliente entra no texto da página-ponte, e não na imagem de preview (que continua única e compartilhada por todos os clientes, pra não atrasar a geração do preview). Ver seção 19.2.
- **10/09/2026** — Corrigido: a página-ponte, publicada inicialmente como Edge Function do Supabase, aparecia como texto cru no navegador (tags HTML visíveis, sem renderizar) em vez de uma página normal. Causa: o Supabase reescreve toda resposta `GET` com `Content-Type: text/html` para `text/plain` — Edge Functions lá não servem páginas web, só APIs (confirmado na documentação oficial). A página-ponte foi reescrita como um **arquivo HTML estático** (`biometria.html`), publicado via SFTP no mesmo servidor do painel; as tags Open Graph continuam fixas no HTML (lidas normalmente pelo WhatsApp), e só a saudação/link visíveis ao cliente são preenchidos por um JavaScript no navegador, a partir dos parâmetros da URL. Testado com um link real de biometria (via metatags.io, que simula o mesmo mecanismo de leitura de tags OG usado pelo WhatsApp) — preview funcionando corretamente.
- **10/09/2026** — Decisão do usuário: abandonar a página-ponte e voltar a enviar o **link real da Claro direto** no WhatsApp, abrindo mão do preview com a identidade visual da Claro Empresas em troca de simplicidade. `biometria.html`, `biometria_preview.png` e a Edge Function `biometria-preview` ficaram publicados mas sem uso (código morto, não removido). Ver seção 19.5 e 19.6.
- **10/09/2026** — Reformulado a pedido do usuário: `biometria_preview.png` redesenhada em formato retrato bem maior (1080×1350), para ser enviada como **anexo de foto** (não mais como preview de link) junto do link em texto na legenda/mensagem. Adicionado botão "Baixar imagem" na aba Biometria, já que links `wa.me` não conseguem anexar mídia automaticamente (limitação de plataforma). Ver seção 19.7.
- **10/09/2026** — Voltou pra página-ponte `biometria.html`, achando mais simples enviar um único link do que baixar+anexar a imagem manualmente. `montarLinkBiometria` volta a montar a URL da página-ponte (com nome+link como parâmetros); botão "Baixar imagem" removido; imagem ajustada com CTA genérico "Toque para continuar →" no lugar do texto "toque no link enviado logo abaixo" (que só fazia sentido no fluxo anterior). Ver seção 19.8.
- **10/09/2026** — Decisão final (mesmo dia): ao ver o card de verdade no WhatsApp, a imagem ficou pequena (limitação do WhatsApp, que sempre reduz `og:image` a miniatura) e os clientes estavam desconfiando do link. Voltou ao modelo de foto separada (seção 19.7), mas agora com o **link real da Claro direto** (sem página-ponte) — botão "Baixar imagem" reativado, imagem redesenhada mais simples e com logo/texto maiores (v4, sem o badge "Biometria facial", com a caixa "Toque no link enviado logo em seguida" de volta). Ver seção 19.9.
- **10/09/2026** — Mensagem do WhatsApp reforçada com boas práticas de mercado contra desconfiança/phishing: passou a se apresentar com o nome do consultor logado e a reforçar que o link é oficial da Claro. Ver seção 19.10.
- **06/10/2026** — Imagem do botão "Baixar imagem" passou a ser gerada no navegador com o nome do cliente no lugar da caixa "Toque no link enviado logo em seguida", com preview ao vivo na aba enquanto o consultor digita. Ver seção 19.11.

### 19.12 Redesign completo: nova imagem-base + aba simplificada pra só nome + baixar (06/10/2026)

**Pedido do usuário (correção da seção 19.11)**: depois de ver a seção 19.11 publicada, o usuário apontou que não era isso que queria. Pedido revisado, esclarecido por perguntas antes de implementar (dado o erro anterior):

1. A imagem-base não é mais a antiga (`v4`, "Bem-vindo(a) à Claro Empresas" com a caixa "Toque no link..."). É um **design novo fornecido pelo próprio usuário** — card "Confirme sua identidade para finalizar", com badge "Claro-empresas" e selo "🔒 Ambiente seguro" no topo, botão branco "Fazer minha validação biométrica", selo "✓ Validação por Serasa Experian, em nome da Claro" e rodapé "Enviado por Apex Smart Solutions — Agente Autorizado Claro". Esse design **não existia em nenhum arquivo do repositório** — foi conferido com grep antes de assumir que já existia.
2. O nome do cliente entra como saudação **"Olá, {nome}!"** acima do título (confirmado com o usuário, que mandou um exemplo já personalizado com "Mário" pra servir de referência exata).
3. O campo "Link de biometria (da Claro)" e todo o fluxo que dependia dele ("Gerar link", "Enviar no WhatsApp", "Copiar link", o campo de link gerado) **saem da aba** — o consultor passa a mandar o link por fora. A aba vira só: campo "Nome do cliente", preview da imagem e um único botão, renomeado de "Gerar link" para **"Baixar imagem"**.

**Implementação**:
- `biometria_preview.png` foi **substituída pelo arquivo que o usuário enviou** (1080×1080, convertido de `.webp` pra `.png`) — não foi recriada do zero por aproximação visual.
- HTML da aba reduzido a: `#bioNome` (nome do cliente), `#bioImgPreview` (preview), `#bioErr` (erro) e `#btnBaixarImagemBiometria` (link `<a>` com `download`, texto "Baixar imagem"). Removidos: `#bioLink`, `#bioLinkGerado`, `#bioResultado`, `#btnWhatsappBiometria`, `#btnCopiarBiometria`, `#bioCopiadoMsg`, e as funções `validarLinkBiometria`, `montarLinkBiometria`, `montarMensagemWhatsapp` (sem uso depois da remoção do fluxo de link — removidas, não deixadas como código morto, já que não há mais nenhum outro lugar na aba que precise delas).
- `gerarImagemBiometriaPersonalizada(nome)` (mesma técnica da seção 19.11, adaptada pro novo design): carrega a nova `biometria_preview.png` num `<canvas>` 1080×1080, cobre a área da saudação original (medida pixel a pixel: x 30–1050, y 265–365) com um degradê horizontal que reproduz o fundo ali (fica um pouco mais claro perto do brilho decorativo no canto superior direito do card — por isso o degradê tem 4 paradas de cor, não só 2) e escreve "Olá, {nome}!" em branco, alinhado à esquerda (mesma margem das linhas de título abaixo), com `ajustarFonteParaCaber()`: o tamanho da fonte vai encolhendo (de ~58px até um piso de ~26px) até o texto caber na largura disponível, em vez de quebrar linha — evita que um nome longo invada a linha do título "Confirme sua identidade para finalizar" logo abaixo. Cai pra "Olá!" quando o campo está vazio.
- O botão "Baixar imagem" ganhou um `click` que bloqueia o download (`preventDefault`) e mostra erro "Informe o nome do cliente." se o campo estiver vazio — like antes, só que agora é a única ação da aba (não existe mais um passo separado de "gerar" antes de baixar).
- Verificado visualmente num harness isolado (nome curto, nome longo com encolhimento de fonte, e vazio) antes de publicar — print conferido pixel a pixel contra o exemplo que o usuário mandou.

**Lição**: da próxima vez que o usuário mandar uma imagem de referência num pedido de design, perguntar explicitamente se é a peça final a ser usada (ou só um exemplo do estilo) **antes** de implementar, em vez de assumir que uma imagem já existente no projeto era a referência.

- **06/10/2026** — Corrigida a seção 19.11 a pedido do usuário: imagem-base trocada pelo design novo que ele forneceu ("Confirme sua identidade para finalizar"), nome do cliente entra como "Olá, {nome}!" acima do título, e a aba Biometria foi simplificada — saiu o campo de link e todo o fluxo de WhatsApp/copiar link, ficando só nome + preview + botão "Baixar imagem". Ver seção 19.12.

### 19.13 Cache de 7 dias do `biometria_preview.png` causava preview quebrado após publicar (06/10/2026)

**Sintoma reportado pelo usuário** (com print): depois de publicada a seção 19.12, o usuário testou com o nome "Daniel" e o resultado veio quebrado — a saudação "Olá, Daniel!" aparecia numa caixa escura retangular, visivelmente separada do resto do card, com cores diferentes do fundo ao redor.

**Causa raiz**: `biometria_preview.png` é servido pela Hostinger (CDN "hcdn") com `Cache-Control: public, max-age=604800` (7 dias) — confirmado com `curl -I`. O arquivo mudou de conteúdo na publicação da seção 19.12 (imagem antiga → design novo), **mas manteve o mesmo nome**. Navegadores/CDN que já tinham a imagem antiga em cache local continuaram servindo os bytes antigos por até 7 dias, sem revalidar com o servidor. O JS novo, porém, já estava calibrado pra área/cores do design novo (seção 19.12) — ao desenhar por cima da imagem *antiga* ainda em cache, o retângulo do degradê (cores do design novo) e a posição do texto caíam num lugar que não corresponde a nada visualmente coerente na imagem antiga, produzindo a caixa destacada do print.

**Correção**: adicionado um parâmetro de versão na URL da imagem (`biometria_preview.png?v=2`), nos três lugares que a referenciam (`src` inicial do preview, `href` inicial do botão "Baixar imagem" e a constante `BIO_IMG_URL` usada pelo `<canvas>`). Query string diferente = URL diferente = cache novo, ignorando qualquer cópia antiga guardada. **Da próxima vez que o conteúdo de `biometria_preview.png` mudar, incrementar esse número** (`?v=3`, `?v=4`, ...) é obrigatório — sem isso, o mesmo bug se repete pra quem já tinha a imagem anterior em cache.

**Verificação antes de publicar**: a pedido do usuário ("antes de adicionar a imagem no painel, me mostra aqui pra eu aprovar"), gerada a imagem com o nome "Daniel" (mesmo caso do print quebrado) num harness isolado fora do painel, screenshot conferido e aprovado pelo usuário antes do deploy.

- **06/10/2026** — Corrigido bug de cache: `biometria_preview.png` tem `Cache-Control` de 7 dias (Hostinger), então trocar o conteúdo do arquivo sem mudar a URL deixava visitantes com cache antigo vendo o nome do cliente desenhado por cima da imagem errada. Adicionado parâmetro de versão (`?v=2`) na URL — precisa ser incrementado toda vez que a imagem mudar de novo. Ver seção 19.13.

## 20. Analisar Fatura — estrutura inicial dentro da aba "Gerar Proposta" (18/09/2026)

### 20.1 O que foi pedido

O usuário pediu um botão **"Analisar Fatura"** dentro da aba "Gerar Proposta", pra anexar a fatura atual de um cliente e fazer um **"de para"** contra uma oferta do book, comparando o que o cliente paga hoje com uma oferta específica (não o motor de proposta genérico já existente — ver seção 4). Dois pontos ficaram para uma mensagem seguinte, ainda não recebida:

1. **A oferta do book** a ser usada como referência na comparação (o usuário disse "vou enviar em breve").
2. **A regra de análise** — como exatamente extrair os dados da fatura (quais campos, de qual operadora, etc.) e como mapeá-los pra fazer o "de para" (o usuário disse "vou enviar na sequência").

Como o pedido foi explícito — *"enquanto isso inicie a criação da estrutura solicitada"* — a estrutura abaixo foi construída sem esperar por esses dois itens, deixando um ponto único de entrada (`analisarFatura()`) pronto pra receber a lógica real assim que a regra e a oferta chegarem.

### 20.2 O que foi construído (só estrutura, sem análise real ainda)

- **Novo card "Analisar Fatura"**, dentro do `panel-proposta` (a aba "Gerar Proposta"), logo abaixo do card existente "Proposta avulsa" — mesma aba, card separado, mesma visibilidade (todos os perfis: admin, supervisor, consultor).
- **Botão "Analisar Fatura"** abre um novo modal, `#faturaOverlay`, seguindo o mesmo padrão visual dos outros modais do painel (`#leadOverlay`, `#motivoOverlay` etc.).
- O modal pede: **nome do cliente/empresa** (opcional, só pra identificar a fatura depois) e o **arquivo da fatura** (`<input type="file" accept="application/pdf,image/*">` — aceita PDF ou imagem, já que não se sabe ainda em que formato o cliente vai mandar a fatura).
- Ao selecionar o arquivo, o nome e o tamanho aparecem na tela (confirmação visual de que o anexo certo foi escolhido).
- Botão **"Analisar"**: exige que um arquivo tenha sido anexado (senão mostra erro); guarda o arquivo e o nome do cliente em `faturaState` e chama `analisarFatura(state)`.
- **`analisarFatura()` — só o placeholder por enquanto**: confirma visualmente o recebimento do arquivo (nome do arquivo e do cliente, se informado) e explica que o "de para" com a oferta do book ainda não foi configurado, porque a regra de análise e a oferta ainda não chegaram. Nenhum PDF é lido, nenhum dado é extraído — é só a confirmação de que o anexo chegou até o painel.
- Texto do arquivo/nome do cliente é escapado (`escapeHtml()`, novo helper local — o painel não tinha um helper genérico de escape até agora) antes de entrar no HTML do resultado, por segurança.

### 20.3 O que falta (bloqueado até o usuário enviar os dois itens da seção 20.1)

Quando a oferta do book e a regra de análise chegarem, `analisarFatura()` deixa de ser um placeholder e passa a: extrair os dados relevantes da fatura anexada (operadora atual, valor, linhas, plano — o que a regra definir), montar a comparação "de para" contra a oferta indicada, e exibir o resultado no mesmo bloco `#faturaResultado`. Dependendo do formato da fatura (PDF de texto x imagem escaneada), pode ser necessário adicionar uma biblioteca de leitura de PDF e/ou OCR — isso só fica claro quando o formato real da fatura for conhecido.

### 20.4 Suposições assumidas (a confirmar com o usuário)

Como o pedido definiu o objetivo mas não os detalhes visuais/técnicos, foram assumidas por padrão, seguindo os mesmos padrões já usados no resto da aba "Gerar Proposta": card novo ao lado de "Proposta avulsa" (não substituindo nada); aceita PDF ou imagem; visível a todos os perfis, sem nenhuma restrição adicional de acesso. Qualquer um desses pontos pode ser ajustado a pedido do usuário.

- **18/09/2026** — Criada a estrutura inicial de "Analisar Fatura" dentro da aba "Gerar Proposta": novo card com botão que abre um modal pra anexar a fatura (PDF/imagem) e nome do cliente opcional. Por enquanto só confirma o recebimento do arquivo — a comparação "de para" com a oferta do book aguarda a regra de análise e os dados da oferta, que o usuário vai enviar em seguida. Ver seção 20.

## 21. Book Clareando Setembro/2026 (v3) — atualização parcial do catálogo (18/09/2026)

O usuário enviou o book "Clareando Setembro/2026 v3" (242 páginas, convertido pra markdown) e pediu pra atualizar todo o catálogo de ofertas do painel. Boa parte do book é só descritivo (produtos B2B que o painel não modela, como MPLS, SD-WAN, PABX Virtual, Vip Único, Internet Dedicada) e várias tabelas de preço mais complexas vieram na conversão como texto solto ("valores variam de X a Y"), sem todas as células — atualizar essas sem o número exato seria inventar preço, o que não foi feito. O que tinha número explícito e mapeia numa estrutura já existente do painel foi atualizado:

- **`OFFERS_MOBILE`**: adicionado o plano Nacional 30GB por R$44,99 (Pág. 49 do book) e o plano de Portabilidade 25GB por R$44,99 (Pág. 51). Os demais planos (12/40/70/100/150GB nacional, 15GB regional, Pág. 60, portabilidade 6/21/60GB) conferem exatamente com os valores já cadastrados — sem mudança.
- **`CLARO_FIBRA`**: conferido contra o book (400MEGA R$79,90, 600MEGA R$59,90/3 meses depois R$89,90, 800MEGA R$109,90, 1GIGA R$149,90, 5GIGA R$449,90, 10GIGA R$1.949,90) — tudo igual ao que já estava cadastrado, sem mudança.
- **`CLARO_PASSAPORTE`**: o book só lista os valores de 5GB (Américas R$14,99, Europa R$24,99, Mundo R$34,99/mês/linha), que batem exatamente com o tier de 5GB já cadastrado — sem mudança nas demais franquias (não confirmadas neste book).
- **`CONVERGENCIA_OFERTAS`**: o Mega Bônus da convergência Claro fibra + Claro pós aumentou de 30GB pra 50GB nesse book ("PRÉ-BLACK FRIDAY"). Atualizados `gbTotal` e `valor` dos 3 combos existentes (1GIGA+15GB regional, 800MEGA+12GB, 800MEGA+40GB) pros novos totais/preços do book. **Não adicionado**: o book tem um 4º combo novo (Claro-fibra 600MEGA + Claro-pós 71GB, R$99,89 por 3 meses/R$129,89 depois, grupos Padrão Especial/Especial+, com uma variante de R$94,89/R$124,89 exclusiva pra portabilidade nos grupos Mercados em Desenvolvimento/Redes Neutras) — a franquia base do combo é descrita como "10GB + 11GB" (21GB), mas não ficou claro se é um plano nacional novo de 21GB ou uma composição de dois planos já existentes; não foi adicionado pra não arriscar inventar o plano-base. Fica pendente de confirmação com o usuário.
- **Claro Monitor**: a Jornada de Mobilidade (R$5,00/licença, fidelidade 24 meses) — que é a forma já usada na proposta — não mudou de preço. O book traz também um "Claro Monitor Avançado" (R$179,90/mês, usado nos combos "Ofertas Convergentes com Soluções Digitais") e uma lista grande de produtos de soluções digitais com preço próprio (Blip Go, Site Pronto, Gestão de Negócios, Microsoft 365, Google Workspace, McAfee, EDR, Be Digital, Starbem etc.) — isso fica pra quando o seletor "renovação com inclusão de produtos de soluções digitais" for implementado (ver seção 6, itens pendentes), não foi criado ainda nenhuma UI nova pra esses produtos.

- **18/09/2026** — Atualizado o catálogo de ofertas (`OFFERS_MOBILE`, `CONVERGENCIA_OFERTAS`) pro book Clareando Setembro/2026 v3: 2 planos novos (Nacional 30GB, Portabilidade 25GB) e o Mega Bônus de convergência de 30GB pra 50GB (com os 3 combos existentes reajustados). `CLARO_FIBRA`, `CLARO_PASSAPORTE` e o preço-base do Claro Monitor conferem sem alteração. Ver seção 21.

## 22. Analisar Fatura — leitura real do PDF e comparação de-para por linha (18/09/2026)

Substitui o placeholder da seção 20 (que só confirmava o recebimento do arquivo). Com a fatura real (`MASALVADOR.pdf`) e a explicação do usuário sobre como identificar o plano de cada linha, `analisarFatura()` passou a ler o PDF de verdade e montar a comparação "de para" linha por linha.

### 22.1 Regra de leitura confirmada pelo usuário

Dentro da fatura Claro Empresas, cada linha móvel tem um bloco **"DETALHAMENTO DE LIGAÇÕES E SERVIÇOS DO CELULAR (DDD) NÚMERO"**, com uma tabela **"Mensalidades e Pacotes Promocionais"**. O plano da linha é a linha `Claro Pós <N>GB` que aparece **com traço** (`-`) nessa tabela — o traço indica que aquele item está embutido no preço da "Oferta Conjunta Claro MIX" (não cobrado à parte). Esse bloco por linha é mais confiável de extrair do texto do PDF do que a tabela agrupada de 6 colunas do início da fatura (onde o alinhamento traço×coluna se perde na extração de texto linear). O usuário confirmou o padrão com dois exemplos reais: linha (17) 99219-9652 → 10GB, linha (17) 99244-3093 → 20GB — os dois batem com o que o parser (`extractFaturaLinhas`) extrai da fatura anexada.

### 22.2 O que foi construído

- **Leitura de PDF client-side via pdf.js** (`cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174`, mesma filosofia das outras libs já usadas no painel — jsPDF, xlsx — tudo estático, sem backend próprio). `getPdfjsLib()` carrega a lib do CDN e configura o worker na primeira chamada.
- **`extractFaturaLinhas(fullText)`**: recebe o texto extraído do PDF (todas as páginas concatenadas) e devolve uma linha por bloco "DETALHAMENTO..." encontrado, com telefone, valor mensal (via "Oferta Conjunta Claro MIX"), plano em GB (via `Claro Pós <N>GB` com traço) e se a linha tem Claro Monitor / Aplicativos Digitais inclusos.
- **`pickOfertaAlvoPadrao(linhas)`**: sugere automaticamente, como ponto de partida, uma oferta de renovação (não regional) do catálogo com franquia ≥ a maior franquia já contratada entre as linhas da fatura — o consultor pode trocar a oferta-alvo num seletor.
- **`renderFaturaComparacao(linhas, ofertaAlvoId)`**: monta a tabela de comparação, **uma linha por telefone**, nunca somando ou misturando linhas — cada linha mostra o plano/valor atual, o plano/valor da oferta-alvo e o badge "economia de R$X (Y%)" (fica mais barato) ou "aumento de R$X (Y%)" (fica mais caro). Essa é a mesma filosofia "avaliação unitária por linha" que a regra de comissão da seção 4.3/6 vai usar (ver pendência abaixo).
- Se o arquivo anexado não for PDF (`accept` do input ainda aceita imagem), o painel avisa que a leitura automática só funciona com PDF por enquanto, sem tentar OCR.
- Se o PDF não tiver nenhum bloco "DETALHAMENTO..." reconhecível, o painel avisa que não encontrou nada, em vez de mostrar uma tela vazia ou travar.

### 22.3 Fonte de valor por linha para a regra de comissão (decisão do usuário)

Perguntado se dava pra aproximar o valor atual por linha usando o ARPU do cliente (valor total da fatura ÷ nº de linhas), o usuário recusou a aproximação: *"vou enviar a fatura para sua analise e interpretacao"*. Ou seja, o valor de referência por linha (pra seção 4.3/6 — meta de 10% por linha) deve vir da fatura real analisada aqui (`linhas[].valorMensal`), não de uma média. Isso ainda não foi conectado à regra de comissão (item pendente, seção 6) — por enquanto `analisarFatura` só compara contra uma oferta-alvo manualmente escolhida, sem gravar o resultado na proposta.

### 22.4 Testado

`test_analisar_fatura.js` ganhou um mock de pdf.js (`window['pdfjs-dist/build/pdf']`, já que o jsdom não carrega scripts externos de verdade) alimentado por uma fixture de 3 linhas baseada na fatura real (10GB/20GB — exemplos do usuário — e 50GB, pra provar que o parser não é fixo pra um valor só). Cobre: extração correta dos 3 campos por linha, texto vazio/sem blocos não quebra, sugestão automática de oferta-alvo, e a comparação sempre gera uma `<tr>` por telefone (nunca uma soma agregada) — com pelo menos uma linha em "economia" e uma em "aumento" na mesma fatura, provando que a avaliação é mesmo por linha.

### 22.5 Correção (18/09/2026): a fatura real não era reconhecida — espaçamento de acento do pdf.js

Ao testar com a fatura real (a mesma `MASALVADOR.pdf` já usada como referência), "Analisar Fatura" respondia "Não encontrei nenhum bloco...", mesmo o PDF tendo o formato esperado. Causa: extraindo o texto real via pdf.js (fora do painel, direto com a biblioteca, pra depurar), cada caractere acentuado (ç, ã, é, ó, õ, ú etc.) sai como um item de texto separado do resto da palavra — e como `analisarFatura()` junta os itens da página com espaço (`items.map(i => i.str).join(' ')`), o resultado fica com espaço colado no acento: "LIGAÇÕES" vira "LIGA ÇÕ ES", "Descrição" vira "Descri çã o", "Pós" vira "P ó s". Os regexes de `extractFaturaLinhas()` (que buscavam o texto literal com acento normal) nunca batiam com esse formato — só batiam com a fixture de teste, que foi digitada à mão sem esse artefato.

**Correção**: nova função `normalizePdfAccents()`, aplicada logo no início de `extractFaturaLinhas()`, que remove qualquer espaço colado (dos dois lados) a um caractere acentuado latino — reconstrói "LIGA ÇÕ ES" → "LIGAÇÕES", "P ó s" → "Pós" etc., sem afetar espaços de separação entre palavras normais (sem acento). Validado extraindo o texto real das 28 páginas da fatura `MASALVADOR.pdf` (fora do painel, com a biblioteca pdf.js direto) — as **30 linhas móveis da fatura** foram todas reconhecidas corretamente após a correção, incluindo os 2 exemplos originais do usuário.

`test_analisar_fatura.js` ganhou uma nova fixture com um recorte **literal** do texto real que o pdf.js devolveu pra 3 linhas da fatura (não escrita à mão) — prova que o parser aguenta o espaçamento real, não só a fixture "limpa" já existente.

- **18/09/2026** — Corrigido bug que impedia `extractFaturaLinhas()` de reconhecer qualquer fatura real: o pdf.js insere espaço colado a cada caractere acentuado, quebrando os regexes de busca. Adicionada `normalizePdfAccents()`. Validado com o texto real das 30 linhas da fatura MASALVADOR.pdf. Ver seção 22.5.

- **18/09/2026** — `analisarFatura()` deixou de ser placeholder: agora lê o PDF de verdade (pdf.js), identifica o plano de cada linha pelo traço em "Claro Pós \<N\>GB" dentro do bloco "DETALHAMENTO..." de cada telefone, e mostra a comparação de-para **por linha** (nunca agregada) contra uma oferta de renovação sugerida automaticamente (trocável pelo consultor). Ver seção 22.

## 23. Analisar Fatura — sugestão de upgrade/downgrade por consumo real e conexão com o motor de proposta (22/09/2026)

Pedido do usuário: *"em analise de fatura, analisar o consumo do cliente em cada linha gerar um comparativo e sugestao de upgrade ou downgrade do plano, deixar o plano sugerido setado e deixar a opcao de incluir incremento ou outro servico da claro, principalmente solucoes digitais, mais precisamente claro monitor por exemplo."* Substitui a lógica da seção 22 (uma única "oferta-alvo" escolhida manualmente e aplicada a todas as linhas) por uma sugestão **individual por linha**, baseada no consumo real de dados de cada linha, com a oferta sugerida já pré-selecionada (mas trocável) e a opção de gerar a proposta de verdade a partir do resultado.

### 23.1 Decisões confirmadas com o usuário (AskUserQuestion, 22/09/2026)

- **Fonte do dado de consumo**: extraído da própria fatura (bloco "Internet (MB)" / "Subtotal" dentro do detalhamento de cada linha), não estimado.
- **Regra de upgrade/downgrade**: limiares de % da franquia contratada. Confirmado: **≥ 90% da franquia → sugere upgrade**; **≤ 40% da franquia → sugere downgrade** (com margem de segurança, ver 23.2); entre 40% e 90% → mantém o plano atual.
- **Relação com a seção 22**: a sugestão por consumo **substitui** a antiga `pickOfertaAlvoPadrao` (oferta-alvo única pra fatura inteira) — removida.
- **Incremento/serviços digitais**: as opções de incluir incremento (linhas extras) ou serviços como Claro Monitor, oferecidas junto do resultado da análise, **se conectam ao motor de proposta já existente** (mesma tela de "Gerar Proposta"), em vez de ficarem soltas.

### 23.2 Extração do consumo (`internetMbUtilizado`)

`extractFaturaLinhas()` ganhou um novo campo por linha, extraído do mesmo bloco "DETALHAMENTO..." já usado pra achar o plano (seção 22.1): busca "Internet (MB)" seguido (mais adiante no bloco) de "Subtotal \<valor\>", onde `<valor>` é o consumo real em MB no mês. Passa por `normalizePdfAccents()` e `parseBRLInput()` como os demais campos numéricos da fatura. Se o padrão não for encontrado no bloco, assume 0 (linha sem consumo de dados detectável).

### 23.3 Regra de sugestão (`sugerirPlanoConsumo(linha)`)

- `LIMIAR_UPGRADE_PCT = 90`, `LIMIAR_DOWNGRADE_PCT = 40`, `MARGEM_DOWNGRADE = 0.8` (80%) — a franquia do plano de downgrade candidato, multiplicada pela margem, precisa ainda cobrir o consumo real, pra não sugerir um plano menor que na prática já nasceria estourado.
- O catálogo considerado é `planosRenovacaoCatalogo()`: ofertas de `OFFERS_MOBILE` do tipo `renovacao`, excluindo planos regionais (mesma base de planos já usada na seção 22 pra sugestão automática).
- `pct = consumoMb / franquiaMbAtual * 100` (franquia atual em MB = `planoGb * 1024`).
- **Upgrade** (pct ≥ 90%): busca, entre os planos do catálogo com franquia maior que a atual, o menor que já cobre o consumo real (senão o maior disponível); em caso de empate de franquia, o mais barato.
- **Downgrade** (pct ≤ 40%): busca, entre os planos com franquia menor que a atual, os que — mesmo com a margem de 20% de folga (`MARGEM_DOWNGRADE`) — ainda cobririam o consumo; usa o maior desses (mais próximo do consumo real, evitando downgrade agressivo demais); se não houver nenhum plano menor que atenda com folga, **mantém o plano atual** em vez de forçar um downgrade que fica apertado (ex.: linha de 10GB quase sem uso não tem pra onde descer no catálogo atual — fica em "manter").
- **Sem consumo detectável ou sem plano atual reconhecido** → `acao: 'indefinido'`, sem oferta sugerida.
- Resultado: `{ acao: 'upgrade'|'downgrade'|'manter'|'indefinido', pctFranquia, oferta }`.

### 23.4 Interface — comparação por linha com seleção pré-marcada

`renderFaturaComparacao(linhas, escolhas)` foi reescrita (antes recebia uma única `ofertaAlvoId`): agora cada linha da tabela tem seu próprio `<select>` de "Plano proposto", **pré-selecionado com a sugestão de `sugerirPlanoConsumo()`**, mas o consultor pode trocar manualmente linha a linha — a escolha manual fica guardada em `faturaState.escolhas.porLinha[idx]` e sobrevive a re-renderizações. Colunas da tabela: linha, plano atual, consumo do mês, badge da sugestão (`badgeAcaoConsumo` — verde pra downgrade/economia, amarelo/atenção pra upgrade, neutro pra manter/indefinido, sempre com o % da franquia quando disponível), plano proposto (select), valor atual, valor proposto e diferença.

Abaixo da tabela, um bloco "Incluir na proposta": toggle de Claro Monitor (com quantidade, padrão = nº de linhas da fatura) e uma lista de grupos de incremento (quantidade + oferta, com botões de adicionar/remover grupo) — mesma UX dos grupos de incremento já usada em "Gerar Proposta" (seção correspondente ao motor de proposta). Um botão "Gerar proposta a partir da fatura" fecha o modal de análise e abre a tela de proposta já preenchida.

### 23.5 Conexão com o motor de proposta (`gerarPropostaDaFatura`)

Ao clicar em "Gerar proposta":

- Agrupa as linhas por oferta escolhida (a sugerida ou a trocada manualmente) — vira `renewGrupos: [{offerId, qtd}]`, agrupando linhas diferentes que caíram na mesma oferta num único grupo com a quantidade somada (mesmo formato que a tela de proposta já usa pra renovação).
- Monta um objeto `client` sintético a partir dos dados da fatura: nº de linhas, valor total do contrato (soma de `valorMensal` de todas as linhas), ARPU calculado, DDD da primeira linha; nome do cliente vem do campo opcional preenchido na análise (ou um texto genérico se vazio).
- Se o toggle de Claro Monitor estiver marcado, adiciona a linha extra em `extras` (R$5/licença, mesma regra de preço já usada — ver seção 21).
- Os grupos de incremento marcados na tela de análise viram `incrementos`.
- Chama `openProposal(client, {...})` com os novos parâmetros de override (`renewGruposOverride`, `incluirIncrementoOverride`, `incrementosOverride`, `incluirExtrasOverride`, `extrasOverride`) — `openProposal()` foi ajustada pra usar esses overrides quando presentes, em vez dos valores-padrão que calcularia sozinha (formulário de proposta avulsa). O restante do fluxo de proposta (cálculo de comissão, PDF, envio) **não muda** — a análise de fatura só alimenta os dados iniciais.

### 23.6 Testado

`test_analisar_fatura.js` foi atualizado: fixture de 3 linhas ganhou os blocos "Internet (MB)"/"Subtotal" (linha 1: 10GB quase sem uso → mantém; linha 2: 20GB em ~50% de uso → mantém; linha 3: 50GB estourado → upgrade), com um caso adicional de downgrade e um de "indefinido" (sem plano/consumo reconhecível). Cobre: extração de `internetMbUtilizado`, as 4 ações de `sugerirPlanoConsumo()` (upgrade/downgrade/manter/indefinido), pré-seleção correta do select por linha, troca manual persistindo no estado, e `gerarPropostaDaFatura()` — incluindo um caso propositalmente construído em que duas linhas diferentes sugerem a mesma oferta, pra provar que o agrupamento em `renewGrupos` soma a quantidade em vez de criar grupos duplicados. Toda a suíte de regressão do painel (fechamento, filtros, funil, mapa de cobertura, movimentação, PDF, venda por origem de lead, visão diária, reorganização de abas) foi reexecutada após a mudança — sem quebras.

- **22/09/2026** — `analisarFatura()`: sugestão de upgrade/downgrade agora é **por linha**, baseada no consumo real de dados (limiares de 90%/40% da franquia), substituindo a antiga oferta-alvo única da fatura inteira. Plano sugerido já vem pré-selecionado por linha (trocável). Adicionada a opção de incluir Claro Monitor e grupos de incremento junto do resultado, conectada ao motor de proposta (`gerarPropostaDaFatura` → `openProposal` com overrides) — permite gerar a proposta de verdade a partir da fatura analisada. Ver seção 23.

### 23.7 Fatura escaneada (PDF sem texto): aceitar .md/.txt já transcrito (22/09/2026)

Testando em produção logo após o deploy da seção 23, o usuário anexou uma fatura real (`UMUNIDADEMEDICA.pdf`, 26 páginas) e recebeu "Não encontrei nenhum bloco de Detalhamento de ligações...". Investigando: o PDF não tinha **nenhuma** camada de texto (confirmado extraindo com duas bibliotecas Python diferentes — 0 caracteres em todas as 26 páginas) — era um PDF escaneado/rasterizado (cada página é uma imagem). Como o pdf.js só lê texto real do PDF, `extractFaturaLinhas()` nunca tinha o que processar — não era um bug de regex, e sim um tipo de arquivo sem suporte.

Antes de decidir a solução, foi verificado (renderizando as páginas como imagem) se essa fatura seguia a mesma estrutura já suportada (seção 22.1) ou se era um formato diferente (esse cliente tem um plano "MIX" com várias franquias combinadas por linha). Confirmado nas páginas internas do PDF: a mesma estrutura "DETALHAMENTO DE LIGAÇÕES E SERVIÇOS DO CELULAR (DDD) NÚMERO" + "Mensalidades e Pacotes Promocionais" + "Claro Pós NGB" com traço está presente, cobrindo dezenas de linhas móveis — e a seção "Internet (MB)" / "Subtotal" (usada pela sugestão de upgrade/downgrade da seção 23) também aparece no mesmo formato. Ou seja: o problema era só a falta de texto, não uma estrutura de fatura diferente.

**Decisão do usuário**: em vez de OCR automático no navegador (mais arriscado pra números de franquia/consumo, que são críticos pra sugestão de upgrade/downgrade), "Analisar Fatura" passou a aceitar também um arquivo **.md ou .txt** já transcrito, além do PDF. Fluxo pra fatura escaneada: alguém (o consultor, ou pedindo pra uma IA ler as páginas escaneadas) transcreve o conteúdo da fatura pra um `.md`/`.txt` mantendo a mesma estrutura de texto de uma fatura em PDF normal, e anexa esse arquivo em vez do PDF — o parser (`extractFaturaLinhas`) é exatamente o mesmo dos dois casos, não muda nenhuma regra de negócio.

**Implementação**: `analisarFatura()` agora detecta o tipo de arquivo (`isPdf` vs `isTexto`, por extensão `.md`/`.txt` ou `type` `text/plain`/`text/markdown`) — pra PDF, extrai o texto via pdf.js como antes; pra `.md`/`.txt`, lê o conteúdo do arquivo direto (`file.text()`), pulando o pdf.js inteiramente. Depois desse ponto, os dois caminhos convergem no mesmo `extractFaturaLinhas(fullText)` — sem duplicação de lógica. O input de arquivo (`accept`) e as mensagens de erro/ajuda no modal foram atualizados pra mencionar a opção de `.md`/`.txt`.

**Testado**: `test_analisar_fatura.js` ganhou 2 novos casos usando a mesma fixture de 3 linhas já existente, entregue via `file.text()` (mock) em vez de `arrayBuffer()`/pdf.js — um pra `.md` e um pra `.txt` — confirmando que o resultado (3 linhas identificadas, comparação de-para calculada) é idêntico ao caminho PDF. Validado também manualmente contra a fatura real escaneada (`UMUNIDADEMEDICA.pdf`): confirmado que a estrutura de texto nas páginas internas bate com os regexes existentes (sem necessidade de mudar `extractFaturaLinhas`), tanto pro bloco de plano quanto pro consumo de dados.

- **22/09/2026** — "Analisar Fatura" passou a aceitar também `.md`/`.txt` já transcrito, além do PDF — pensado pra fatura escaneada (PDF sem camada de texto, que o pdf.js não consegue ler). O parser (`extractFaturaLinhas`) é o mesmo dos dois casos. Ver seção 23.7.

## 24. Ajustes no PDF da proposta: remover "redes sociais sem franquia" e rótulo de incremento (22/09/2026)

Pedido do usuário: *"no gerador de proposta, ao emitir a proposta informa que redes sociais está incluso e nao tem franquia, retire esta informação, a unica coisa ilimitada é waze e whatsapp. Outro ponto é que no incremento, está descrito incremento 1, deixar somente Incremento(s)."*

### 24.1 "Redes sociais ilimitadas" removido dos planos da Pág. 60

Os 3 planos de incremento/renovação da Pág. 60 (`p60-25`, `p60-45`, `p60-70`, em `OFFERS_MOBILE`) tinham `'Redes sociais ilimitadas (sem descontar da franquia)'` no campo `extras` — esse texto entrava na lista de "Benefícios inclusos" do PDF (via `collectOfferExtras()`) sempre que um desses planos era usado. O usuário confirmou que essa informação está incorreta: dos benefícios universais (`BENEFICIOS_UNIVERSAIS_MOVEL`), só **WhatsApp** e **Waze** são de fato ilimitados (sem descontar franquia) — não existe um benefício de "redes sociais ilimitadas" nesses planos. Removido esse item do `extras` dos 3 planos, mantendo só a nota operacional `'Input manual via TCPJ/CPC'` (que já não aparece como benefício pro cliente — filtrada por `EXTRAS_NAO_BENEFICIO`). Os benefícios de WhatsApp e Waze ilimitados continuam exibidos normalmente, sem mudança — já vinham de `BENEFICIOS_UNIVERSAIS_MOVEL`, não do `extras` de nenhuma oferta específica.

### 24.2 Rótulo do incremento no PDF: "Incremento(s)" em vez de "Incremento N"

Quando a proposta tinha mais de um grupo de incremento (planos diferentes pro incremento, ex.: 10 linhas de 40GB + 20 linhas de 12GB), cada grupo aparecia na tabela do PDF (e no resumo/meta da proposta) como "Incremento 1", "Incremento 2" etc. — numeração desnecessária, já que cada linha da tabela já se diferencia pela descrição (GB/valor). Removida a numeração: tanto o item da tabela do PDF (`generateProposalPDF()`) quanto a linha de resumo (`computeProposal()`/meta da proposta) agora usam o rótulo fixo `'Incremento(s)'` pra cada grupo, sem `${idx+1}`.

### 24.3 Testado

`test_incremento_qtd.js` (cenário com 2 grupos de incremento — 15×40GB e 20×12GB) foi atualizado: a assertion antiga verificava que não existia um 3º item numerado (`/^Incremento 3/`); substituída por duas assertions — nenhum item de incremento tem número (`/^Incremento \d/` nunca aparece) e os 2 itens de incremento aparecem exatamente como `'Incremento(s)'` na tabela do PDF. Suíte completa reexecutada sem quebras.

- **22/09/2026** — PDF da proposta: removida a informação incorreta de "redes sociais ilimitadas (sem franquia)" dos planos da Pág. 60 (só WhatsApp e Waze são de fato ilimitados) e o rótulo do item de incremento na tabela/resumo passou de "Incremento N" pra "Incremento(s)", sem numeração. Ver seção 24.

## 25. Redesign do resultado de "Analisar Fatura" + banda larga como produto adicional (22/09/2026)

Pedido do usuário: *"apos a analise da fatura abrir uma janela com designer mais amigável, moderno e de facil entendimento, as informações estão com poluicao visual, outro ponto é incluir a banda larga como opção de produto adicional lembrando que tem a convergencia com bonus."*

### 25.1 Redesign visual do resultado

O resultado da análise (`renderFaturaComparacao()`) tinha uma tabela densa de 8 colunas (Linha, Plano atual, Consumo, Sugestão, Plano proposto, Valor atual, Valor proposto, Diferença) espremida num modal de 520px — muita informação repetida linha a linha (ex.: "Valor atual"/"Valor proposto" como colunas cheias, quando é só um de-para). Reformulado:

- **Modal alargado** de 520px pra 880px (`#faturaOverlay .modal`) — só pra caber o novo layout sem espremer.
- **Resumo (KPIs) no topo**, antes da tabela: total de linhas, mensalidade atual (soma), mensalidade proposta (soma) e economia/aumento total — dá o panorama da fatura inteira sem precisar somar mentalmente cada linha. Usa o componente `.kpiGrid`/`.kpiCard` já existente na aba Digital, por consistência visual com o resto do painel.
- **Tabela reduzida de 8 pra 5 colunas** (Linha, Consumo, Sugestão, Plano proposto, Mensalidade): "Plano atual" virou um subtítulo pequeno dentro da célula "Linha"; "Valor atual"/"Valor proposto"/"Diferença" viraram uma única célula "Mensalidade" com o valor atual riscado (`text-decoration:line-through`) em cima do valor proposto em negrito, e a diferença como texto colorido compacto (verde/vermelho) embaixo — em vez de badges grandes repetidos em toda linha.
- **Consumo com barra visual** (`miniBarHtml()`, já usado na aba Digital) em vez de só número — cor verde/âmbar/vermelho conforme a % da franquia usada (mesmos limiares de `sugerirPlanoConsumo`: ≤40% verde, ≥90% vermelho, resto neutro).
- **Linhas em formato de "cartão"** (classe `.faturaTbl`, nova): fundo branco, contorno fino arredondado por linha, espaçamento entre linhas (`border-spacing`) em vez de bordas horizontais contínuas — reduz a sensação de "planilha".
- Seção **"O que mais incluir na proposta?"** (antes "Incluir na proposta"): cada item (Claro Monitor, banda larga, incremento) agora é uma caixa própria com contorno, em vez de tudo solto dentro de um único card — facilita escanear rápido o que dá pra adicionar.

### 25.2 Banda larga (Claro Fibra) como produto adicional

Novo toggle "Banda larga — Claro Fibra (venda casada com o móvel)", no mesmo padrão do toggle do Claro Monitor já existente. Reaproveita os combos de **Oferta de Convergência** já usados no gerador de proposta avulsa (`CONVERGENCIA_OFERTAS`/`convergenciaOfferList()`) em vez de oferecer fibra avulsa (`CLARO_FIBRA`) — mesma regra de negócio já documentada na seção 4 ("a fibra é sempre vendida junto com o plano móvel", venda casada): não faz sentido oferecer fibra solta numa tela que já parte de uma fatura móvel existente.

- Toggle desligado por padrão (upsell opcional, mesmo padrão do Claro Monitor/incremento — nasce fechado pra não poluir a tela).
- Ao ligar, aparece o select de combo (fibra + plano móvel) — já vem com um combo **pré-selecionado automaticamente** pelo DDD da 1ª linha da fatura (mesmo critério de "aplicável por região" já usado no gerador de proposta: `combos.find(c => c.aplicavel) || combos[0]`), mas o consultor pode trocar livremente.
- Texto de apoio deixa explícito que o valor já é o de venda casada e que o combo **ativa o Mega Bônus de dados** (bônus de convergência) na franquia da linha móvel — o pedido do usuário foi justamente "lembrar que tem a convergência com bônus".
- Ao gerar a proposta (`gerarPropostaDaFatura()`), a escolha de banda larga é propagada pro motor de proposta via dois novos overrides em `openProposal()`: `usarConvergenciaPresetOverride`/`convergenciaPresetIdOverride` (mesmo padrão de `renewGruposOverride`/`extrasOverride` já existentes) — a proposta gerada já abre com a seção "Oferta de Convergência" ligada e o combo certo selecionado, sem o consultor precisar reconfigurar na tela de proposta.

### 25.3 Testado

`test_analisar_fatura.js`: assertions do formato antigo de diferença ("economia de X"/"aumento de X" em badge) substituídas pelo novo formato compacto (`-R$`/`+R$` + resumo KPI); contagem de `<tr>` ajustada pra olhar só dentro do `<tbody>` (o `<thead>` também usa `<tr>` sem atributos agora, por causa da classe `.faturaTbl`). Novos testes: toggle de banda larga desligado não mostra o select de combo; ligado, mostra e vem com o combo pré-selecionado certo pro DDD da fatura (17 → `conv-1giga-15gb`, regional RSC/RSI); `gerarPropostaDaFatura()` propaga `fibraIncluir`/`fibraComboId` corretamente pra `proposalState.usarConvergenciaPreset`/`convergenciaPresetId` (e não liga a convergência sozinho quando a fibra não foi marcada na análise). Suíte completa reexecutada sem quebras (as únicas falhas observadas — `test_biometria_html.js`, `test_cobertura.js`, `test_dashboard_producao.js`, `test_edge_function_*.js`, o teste de canvas em `test_conversao_vendas.js` — são limitações pré-existentes do ambiente de teste isolado, sem relação com esta mudança).

- **22/09/2026** — Resultado de "Analisar Fatura" redesenhado (resumo com KPIs no topo, tabela de 8 pra 5 colunas, barra de consumo visual, linhas em formato de cartão, modal alargado) pra reduzir a poluição visual; adicionada banda larga (Claro Fibra) como produto adicional, sempre em combo de Oferta de Convergência com bônus de dados, propagado pro gerador de proposta. Ver seção 25.

## 26. Campo manual "GB do plano atual" na Situação Atual do PDF (22/09/2026)

Pedido do usuário: *"na proposta, ao gerar o pdf no plano atual informar as linhas atuais e a quantidade de GB pro linha e total da fatura."*

A base de clientes (planilha) e a proposta avulsa nunca guardaram a franquia (GB) do plano atual do cliente — só valor total do contrato/informado e ARPU (`rowToRecord()`, seção 3). Perguntado ao usuário se essa informação deveria aparecer só quando a proposta vem da análise de fatura (onde o GB por linha já é extraído de verdade, seção 23) ou como campo preenchido à mão em qualquer proposta — escolheu a segunda opção.

### 26.1 Campo manual na tela da proposta

Novo campo "GB do plano atual por linha (opcional)" (`#propPlanoAtualGb`), na seção "Situação atual" no topo do modal de proposta (`renderProposalBody()`), disponível pra qualquer tipo de proposta — cliente da base, avulsa ou vinda de "Analisar Fatura". Guardado em `proposalState.planoAtualGb` (string, nasce vazio — sem valor padrão, sem tentar adivinhar/herdar de nenhum dado existente). Digitar no campo só atualiza o estado (sem re-renderizar a tela, mesmo padrão de outros inputs simples como a quantidade do Claro Monitor).

### 26.2 Situação Atual do PDF: linhas atuais → GB por linha → total da fatura

Em `generateProposalPDF()`, a caixa "SITUAÇÃO ATUAL" foi reordenada e ganhou uma linha nova:

- **Linhas atuais** — já existia ("Linhas (voz)" pro cliente da base, "Linhas hoje" pra avulsa), só mudou de posição (era a 2ª/3ª linha, agora é a 1ª).
- **GB por linha (atual)** — nova, só aparece quando `proposalState.planoAtualGb` tem um valor numérico válido e maior que zero (campo opcional: texto vazio, "0" ou não numérico não mostra a linha, sem quebrar).
- **Total da fatura** — já existia (renomeado de "Valor total do contrato"/"Valor informado pelo cliente" pra "Total da fatura (valor do contrato)"/"Total da fatura (informado pelo cliente)", deixando o rótulo mais próximo da linguagem do usuário, sem mudar o valor calculado).

"Valor médio por linha" (cliente da base) continua exibido, só reposicionado pro final da lista.

### 26.3 Testado

Novo arquivo `test_plano_atual_gb.js` (17 assertions): campo nasce vazio em toda proposta nova; input existe e digitar nele atualiza `proposalState.planoAtualGb` sem re-renderizar; sem preencher, o PDF não mostra "GB por linha" (nem pra cliente da base, nem avulsa); preenchendo, as 3 linhas aparecem na ordem certa (linhas atuais → GB por linha → total da fatura) tanto pra cliente da base quanto avulsa; valor "0" ou texto inválido no campo não mostra a linha de GB e não lança erro. Suíte completa reexecutada sem quebras.

- **22/09/2026** — Novo campo manual "GB do plano atual por linha" em qualquer proposta; Situação Atual do PDF passou a informar linhas atuais, GB por linha (quando preenchido) e total da fatura, nessa ordem. Ver seção 26.

## 27. Situação Atual como tabela por plano (igual à Nova Proposta) + vendedor editável (23/09/2026)

Pedido do usuário, ao ver o PDF gerado com a seção 26: *"aqui em situação atual informar a quantidade de linhas por plano, valor unitário e valor total, ou seja, 5 linhas 10GB no valor de 250,00 por exemplo onde cada linha custa 50,00, 5 x 50GB, conforme modelo de nova proposta, deixar também a opção de editar ou preencher o nome do vendedor."* O campo único "GB do plano atual por linha" da seção 26 (22/09/2026, no ar por menos de um dia) foi **substituído** por essa nova mecânica — não dava pra representar múltiplos planos misturados (ex.: 5 linhas de 10GB + 3 linhas de 45GB) com um valor só.

### 27.1 Grupos do plano atual (`situacaoAtualGrupos`)

Novo estado `proposalState.situacaoAtualGrupos`: array de `{qtd, gb, valorUnit}`, um grupo por plano diferente que o cliente tem hoje. UI dentro de "Situação atual" (`renderProposalBody()`), mesmo padrão visual dos grupos de incremento/renovação já existentes — cada grupo é uma linha com 3 campos (Qtde. linhas / GB / Valor por linha) + botão Remover, e um botão "+ Adicionar plano atual" no fim. Nasce vazio (`[]`) em toda proposta nova — igual ao campo que substituiu, é preenchimento manual e opcional, porque a base de clientes não guarda esse detalhe por linha.

### 27.2 PDF: Situação Atual vira tabela itemizada quando há grupos

Extraída a função `desenharTabelaItens(items, startY)` dentro de `generateProposalPDF()` — mesmo desenho (cabeçalho vermelho ITEM/DESCRIÇÃO/SUBTOTAL, linhas alternadas branco/cinza, linha de TOTAL destacada) que já existia só pra "NOVA PROPOSTA"; a tabela de Nova Proposta passou a usar essa função também, em vez de ter o desenho duplicado.

- **Com pelo menos 1 grupo preenchido** (`qtd > 0`): a Situação Atual vira essa mesma tabela — uma linha "Plano atual" por grupo, descrição `"{qtd}× {gb}GB — {valor}/linha"`, subtotal `qtd × valorUnit`, e o TOTAL da tabela já é o total da fatura atual (não precisa repetir em outro lugar). Exemplo do próprio usuário: grupo `{qtd:5, gb:10, valorUnit:50}` vira a linha "Plano atual — 5× 10GB — R$ 50,00/linha — R$ 250,00".
- **Sem nenhum grupo preenchido** (padrão): mantém o resumo simples de antes — linhas (voz)/linhas hoje, total da fatura (do contrato ou informado pelo cliente), valor médio por linha — igual ao que já existia antes da seção 26, sem a linha "GB por linha" (que não existe mais como conceito isolado).
- Adicionado um `if(ty + 30 > 265){ doc.addPage(); ty = 20; }` defensivo antes do cabeçalho "NOVA PROPOSTA", pra cobrir o caso (raro) de a Situação Atual detalhada com muitos grupos empurrar o conteúdo perto do fim da página.

### 27.3 Vendedor editável

Novo campo `proposalState.vendedorNome`, inicializado com `currentUser.nome` em `openProposal()` mas com um input de texto editável (`#propVendedorNome`) na tela da proposta, logo abaixo do resumo "Situação atual". No PDF, o campo "Consultor" da grade de dados do cliente passou a usar `proposalState.vendedorNome || currentUser.nome` em vez de sempre `currentUser.nome` — cobre o caso de alguém gerar a proposta em nome de outro vendedor (ex.: admin/supervisor emitindo pra um consultor específico). Campo vazio cai de volta pro nome do usuário logado.

### 27.4 Testado

`test_plano_atual_gb.js` foi reescrito (não foi possível apagar/renomear o arquivo — outputs não permite exclusão) com 29 assertions cobrindo: estado inicial (`situacaoAtualGrupos` vazio, `vendedorNome` = usuário logado); UI do campo de vendedor e dos grupos (existência, valores iniciais, adicionar/editar/remover); PDF sem grupos preenchidos cai no resumo simples de antes; PDF com grupos vira tabela itemizada com a descrição/subtotal certos por grupo e linha de TOTAL; grupo com quantidade 0 é ignorado sem quebrar; nome do vendedor editado aparece no PDF, vazio cai pro nome do usuário logado; mesmo comportamento pra proposta avulsa. Suíte completa reexecutada sem quebras.

- **23/09/2026** — Situação Atual do PDF passou a virar uma tabela por plano (quantidade de linhas × GB — valor/linha — subtotal, com TOTAL), igual ao modelo da Nova Proposta, quando o consultor detalha o plano atual por linha (substitui o campo único de GB da seção 26); adicionado campo editável de nome do vendedor, usado no lugar do nome do usuário logado no PDF. Ver seção 27.

## 28. Situação Atual auto-preenchida a partir da Analisar Fatura (23/09/2026)

Pedido do usuário, no mesmo dia da seção 27: *"não precisa colocar o detalhar plano atual manualmente, basta retirar da análise da fatura os planos já existentes e mostrar na proposta com a quantidade de gb e quantidade de linhas."* Quando a proposta é gerada a partir de "Analisar Fatura" (`gerarPropostaDaFatura()`), os grupos da seção 27 (`situacaoAtualGrupos`) agora são **preenchidos automaticamente** com o plano/valor que já está na própria fatura, em vez de exigir digitação manual — a extração de linhas (`extractFaturaLinhas`) já tinha `planoGb` e `valorMensal` por linha, então não precisava pedir esse dado de novo ao consultor.

### 28.1 Agrupamento pelo plano atual da fatura

Em `gerarPropostaDaFatura(linhas, state)`, mesma lógica de agrupamento já usada pra `renewGrupos` (contagem por chave), só que agrupando pelo **plano atual** de cada linha (GB + valor mensal, direto da fatura) em vez da oferta de renovação escolhida: chave `gb + '|' + valorUnit`, contador de `qtd` por chave, `Object.values()` no final. Resultado vira `situacaoAtualGrupos`, passado como `situacaoAtualGruposOverride` pro `openProposal()` — mesmo padrão de override já usado pelos demais campos vindos da análise de fatura (renovação, incremento, extras, convergência).

### 28.2 UI manual continua disponível

A tela "Detalhar plano atual por linha" (seção 27.1) não foi removida — continua existindo pra proposta avulsa/base de clientes (que não têm dado de fatura) e pra o consultor ajustar/corrigir os grupos que vieram automáticos da fatura, se precisar. Quando a proposta vem da análise de fatura, os grupos só chegam **já preenchidos**; o consultor pode editar, remover ou adicionar mais grupos normalmente.

### 28.3 Testado

`test_analisar_fatura.js` ganhou 3 novos blocos de assertions (dentro do teste de `gerarPropostaDaFatura`): (1) com a fixture de 3 linhas em planos diferentes (10GB/48,49, 20GB/58,99, 50GB/74,99), `situacaoAtualGrupos` chega com 3 grupos, cada um com a qtd/gb/valor certos; (2) cenário sintético com 2 linhas no mesmo plano atual (10GB/48,49) + 1 linha diferente (20GB/58,99) confirma que linhas repetidas somam num grupo só (qtd=2), em vez de virar um grupo por linha; (3) reconfirmado que os demais campos da proposta (Claro Monitor, incremento) continuam corretos após essas mudanças. Suíte completa (26 arquivos de teste aplicáveis ao `_template.html`) reexecutada sem quebras — a única falha encontrada (`test_conversao_vendas.js`, 1 de 70 assertions) é pré-existente e depende da data corrente do sistema, sem relação com esta mudança.

## 29. Múltiplas faturas na Analisar Fatura — média de consumo/valor por linha (23/09/2026)

Pedido do usuário: *"na analise de fatura, liberar a opçao de inserir mais de uma fatura para que possa efetuar o calculo da media de utilização de cada linha e outras informações que sejam importantes para a avaliação da oferta, ou seja, abrir um campo para selecionar a quantidade de faturas que deseja avaliar e o campo necessário para inserir cada fatura apos isso faca a media de consumo de cada linha, valores e outras informações que achar importante."* Até aqui, "Analisar Fatura" só aceitava 1 arquivo — a sugestão de upgrade/downgrade (seção 23) e o "de-para" de valor eram baseados no consumo de um único mês, que pode ser atípico (mês de viagem, promoção pontual etc.) e distorcer a sugestão.

### 29.1 Seletor de quantidade de faturas

Novo campo "Quantidade de faturas a avaliar" no modal (`#faturaQtd`, select de 1 a 6), logo abaixo de "Cliente / Empresa". Trocar a quantidade recria os campos de arquivo dentro de `#faturaArquivosWrap` via `renderFaturaArquivosInputs(qtd)`: com 1 fatura (padrão), gera exatamente o mesmo input único `#faturaArquivo`/`#faturaArquivoInfo` de sempre — o fluxo de 1 fatura já existente e testado não muda em nada; a partir da 2ª fatura, os campos seguintes viram `#faturaArquivo2`/`#faturaArquivoInfo2`, `#faturaArquivo3`, etc., cada um rotulado "Fatura N de {qtd}". Trocar a quantidade reseta `faturaState.files` (não é possível reatribuir o `FileList` de um `<input type=file>` via JS por segurança do navegador, então os campos recriados sempre nascem vazios — o estado é resetado junto pra nunca ficar dessincronizado com a tela). O botão "Analisar" valida que todas as N faturas selecionadas foram anexadas antes de prosseguir.

### 29.2 Mesclagem por linha (`mesclarLinhasFaturas`)

Cada fatura anexada passa por `extractFaturaLinhas()` normalmente (mesmo parser de sempre, sem mudança); o resultado das N faturas é combinado pela nova função `mesclarLinhasFaturas(listaDeListas)`, que casa as linhas pelo número de telefone e calcula, por linha:

- **`internetMbUtilizado`**: média de consumo entre as faturas em que a linha apareceu — é o mesmo campo que `sugerirPlanoConsumo()` já lia antes, então a sugestão de upgrade/downgrade passa a ser calculada pela média do período informado, não por 1 mês isolado.
- **`valorMensal`**: média do valor cobrado.
- **`internetMbMin`/`internetMbMax`** e **`valorMensalMin`/`valorMensalMax`**: faixa observada entre as faturas, pra dar transparência de quanto variou.
- **`planoGb`**: o plano mais frequente entre as faturas (moda); em empate, fica com o da fatura anexada por último (assumindo ordem cronológica de upload). **`planoGbDistintos`**: lista de todos os GBs diferentes vistos pra essa linha — sinaliza quando o plano contratado mudou de uma fatura pra outra no período.
- **`qtdFaturasEncontrada`/`totalFaturas`**: em quantas das faturas anexadas essa linha apareceu — linha ausente em alguma fatura (nova, suspensa, fora do período) fica sinalizada.

Com 1 única fatura (fluxo de sempre), cada "média"/"moda" acaba igual ao valor daquela fatura só — o comportamento de sempre não muda em nada; a função só entra em ação de verdade a partir de 2 faturas anexadas.

### 29.3 UI: avisos de transparência

Quando mais de 1 fatura foi analisada, `renderFaturaComparacao()` mostra: um aviso no topo ("Consumo e valor de cada linha abaixo são a média de N faturas..."); em cada linha, "(méd.)" ao lado do consumo e a faixa mín-máx observada quando variou; um aviso discreto em vermelho quando a linha só apareceu em parte das faturas anexadas ("achada em X de Y faturas"); e outro quando o plano contratado da linha mudou no período ("plano mudou no período (XGB, YGB)"). O cabeçalho do resultado lista os nomes de todos os arquivos anexados e o texto "(média de N faturas)".

### 29.4 Resto do fluxo sem mudança

`sugerirPlanoConsumo()`, `gerarPropostaDaFatura()` e a geração de proposta (incluindo `situacaoAtualGrupos` auto-preenchido da seção 28) continuam exatamente iguais — todos já trabalhavam em cima do array de linhas recebido, então passam a operar sobre os valores médios sem precisar de nenhuma mudança própria.

### 29.5 Testado

`test_analisar_fatura.js` ganhou a seção 18, com: (a) `mesclarLinhasFaturas()` isolada — com 1 fatura o resultado bate exatamente com o valor original (regressão); com 2 faturas sintéticas (mesma linha com consumo/valor diferentes, uma linha cujo plano contratado mudou de 20GB pra 30GB, e uma linha que só aparece na 1ª fatura), confirma médias, faixa min/máx, `planoGbDistintos` e `qtdFaturasEncontrada`/`totalFaturas` calculados corretamente; (b) UI — o select `#faturaQtd` recria os inputs de arquivo (`#faturaArquivo2` aparece/desaparece ao trocar a quantidade), reseta o estado ao trocar, e valida que todas as faturas selecionadas foram anexadas antes de analisar; (c) fluxo completo anexando 2 arquivos `.txt` reais (com conteúdo diferente cada, driblando o mock global de pdf.js do teste) confirma que o resultado mostra os avisos de média/linha ausente/plano mudou, e que `gerarPropostaDaFatura()` a partir dessas linhas mescladas gera uma proposta com o valor de contrato correto (soma dos valores médios). Suíte completa reexecutada sem quebras (mesmas falhas pré-existentes de sempre, não relacionadas a esta mudança).

- **23/09/2026** — "Analisar Fatura" passou a aceitar de 1 a 6 faturas (seletor de quantidade + um campo de arquivo por fatura); com mais de 1 fatura anexada, consumo e valor de cada linha viram a média do período (não mais de um único mês), com avisos de faixa observada, linha ausente em alguma fatura e plano que mudou no período. Ver seção 29.

## 30. Modal da Analisar Fatura não fecha mais ao clicar fora + PDF amigável pro cliente (23/09/2026)

Dois pedidos do usuário no mesmo dia: *"ao abrir a analise com a sugestao de planos a tela fecha automaticamente clicando fora da pagina, corrigir para deixar a pagina aberta"* e *"outro ponto é que possamos gerar um pdf ou uma imagem para envio ao cliente com essa analise, deixe formatado para ser de facil entendimento e amigavel visualmente."*

### 30.1 Fix: clique fora do modal não fecha mais

O modal "Analisar Fatura" (`#faturaOverlay`) seguia o mesmo padrão de todos os outros overlays do painel: clicar no fundo (fora do conteúdo) fechava o modal. Só que esse modal em particular fica aberto por bastante tempo — o consultor sobe a(s) fatura(s), ajusta plano linha a linha, mexe em incremento/fibra — e um clique sem querer um pouco fora do conteúdo (comum numa tela com bastante rolagem/tabela) derrubava toda a análise sem aviso. Removido o listener de fechamento por clique no backdrop especificamente desse modal (os demais overlays do painel continuam com o comportamento de sempre — não é uma mudança global). Agora só fecha pelo X ou terminando o fluxo (gerando a proposta).

### 30.2 PDF da análise pra enviar ao cliente

Novo botão "Baixar PDF para o cliente", ao lado de "Gerar proposta com essas escolhas", no resultado da análise. Gera um PDF diferente do PDF de proposta comercial (`generateProposalPDF`, voltado ao consultor/negociação, cheio de termos de catálogo): esse é um resumo simples pensado pro CLIENTE FINAL entender de relance — quanto ele paga hoje por linha, quanto usa de internet, o que a Apex sugere e quanto muda no valor, sem jargão técnico.

Estrutura do PDF (`generateFaturaAnalisePDF(linhas, escolhas, nomeCliente)`):
- Cabeçalho: mesma faixa preta com os logos Apex + Claro do PDF de proposta, título "RESUMO DA SUA FATURA" e subtítulo explicando o que é.
- Nome do cliente e data de emissão; quando a análise usou mais de 1 fatura (seção 29), avisa "Consumo e valor baseados na média de N faturas analisadas."
- 4 caixas de resumo (linhas analisadas, mensalidade atual, nova mensalidade, economia/aumento mensal).
- Tabela por linha (telefone + valor atual, plano atual, consumo médio, plano sugerido, diferença) — reaproveita o mesmo cálculo de sugestão/valor-alvo/diferença de `renderFaturaComparacao()`, agora extraído pra uma função compartilhada `computeFaturaComparacaoRows(linhas, escolhas)` (evita as duas lógicas divergirem no futuro).
- Caixa de destaque final com o valor da economia ou do aumento, em texto grande.
- Rodapé com identificação da Apex/Claro, igual ao do PDF de proposta.

Novidade de cor: como esse PDF é pro cliente ver rapidinho se vale a pena, foram introduzidas cores semânticas que o PDF de proposta não usava — verde para economia, âmbar para aumento (o PDF de proposta usa só o vermelho fixo da marca no destaque final, sem indicar se é bom ou ruim pra quem lê).

Nome do arquivo: `analise_fatura_<nome do cliente>.pdf` (mesmo padrão de sanitização do nome já usado no PDF de proposta).

### 30.3 Testado

`test_analisar_fatura.js`: (a) o teste que verificava "clicar fora fecha o modal" foi invertido pra confirmar que **não** fecha mais; (b) novo stub completo de jsPDF (igual ao já usado em `test_pdf.js`) pra capturar as chamadas de `doc.text()`/`doc.save()`; (c) clicar em "Baixar PDF para o cliente" no resultado de uma análise multi-fatura confirma o título, o aviso de média, o cabeçalho da tabela (Linha/Plano sugerido/Diferença) e o nome do arquivo salvo; (d) chamando a função direto com uma análise de 1 fatura só, confirma que o aviso de média NÃO aparece (regressão) e que o nome do cliente é exibido. Suíte completa reexecutada sem quebras (mesmas falhas pré-existentes de sempre).

## 31. Consolidar valores das linhas + Claro Monitor como benefício + proposta comercial em Word editável (23/09/2026)

Três pedidos do usuário, no mesmo fio, sobre o documento de proposta comercial (`generateProposalPDF`, o PDF voltado ao consultor/negociação — diferente do PDF de análise de fatura da seção 30, que não muda):

1. *"no resultado da analise da fatura ao gerar a proposta dar a opção de gerar o pdf com o valor consolidado das linhas, ou seja, total de linhas e valor total ou a forma como está agora. Pois em algumas propostas o cliente possui algumas das linhas com valor menor que a valor que enviamos que pode gerar um desconforto para o mesmo."*
2. *"incluir no valor total da linha o claro monitor e mencionar ao lado de beneficios o mesmo, ou seja, junto a whatsapp e waze"*
3. *"em vez de liberar um arquivo pdf, pode ser um arquivo docx? editavel?"*

Antes de implementar o item 3, foi perguntado ao usuário (ambiguidade real de escopo): qual documento vira Word — só a proposta comercial, ou também o PDF de análise de fatura pro cliente (seção 30)? E se o Word substitui o PDF ou fica como opção adicional. Respostas: **só a proposta comercial** (o PDF de análise de fatura da seção 30 continua PDF, sem mudança) e **o Word substitui o PDF** (um botão só, um formato só — não ficou os dois).

### 31.1 Arquitetura em duas camadas (pra manter os testes simples)

Em vez de gerar o Word direto dentro de uma função gigante (como era o PDF com jsPDF), a proposta comercial agora é construída em duas camadas:

- **`buildPropostaDocModel()`**: função pura e síncrona, sem nenhuma dependência de biblioteca de documento — só lê `proposalState` e `computeProposal()` e devolve um objeto JS simples (strings/números já formatados) com tudo que vai no documento: dados do cliente, situação atual, itens da nova proposta, benefícios, valor final. É essa camada que os testes chamam direto e comparam como objeto — não precisa mockar biblioteca nenhuma.
- **`montarDocxProposta(modelo)`**: função fina que só desenha o modelo já pronto usando a biblioteca `docx` (carregada via CDN — `https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.min.js`, expõe `window.docx`). Não tem lógica de negócio, só monta `Document`/`Table`/`Paragraph` a partir do que já veio calculado.
- **`generateProposalDocx()`**: orquestra — monta o modelo, registra no funil de vendas (síncrono, antes da parte assíncrona do Word, pra não mudar o comportamento que os testes do funil já esperavam), gera o `.docx` e dispara o download via `downloadBlob()`.

Essa separação foi decisão deliberada: os testes existentes (7 arquivos, ~20 pontos de chamada) testavam o PDF antigo capturando texto desenhado num stub de jsPDF — replicar isso pra uma lib nova (docx.js) seria muito mais trabalho e mais frágil. Com o modelo puro, os testes viraram comparação de objeto simples.

### 31.2 Consolidar valores das linhas

Novo toggle na tela de proposta: "Consolidar valores no documento (não detalhar por plano/linha)" — desligado por padrão (mantém o detalhamento de sempre; o consultor decide ativar caso a caso, avulso por proposta). Quando ligado, a seção "Nova Proposta" do documento mostra **uma linha só** ("Linhas móveis", com a quantidade total e o valor total somado) em vez de detalhar cada grupo/plano com preço por linha — evita o cliente comparar valores diferentes entre as próprias linhas dele quando a proposta mistura planos/ofertas distintos. Claro Fibra, Claro Passaporte e ofertas manuais (extras) continuam sempre itemizados nos dois modos — só as linhas móveis (aquisição/portabilidade/renovação/incremento) são afetadas pelo toggle, porque são elas que geram a comparação desconfortável entre linhas do mesmo cliente.

Campo novo em `proposalState`: `consolidarValores` (boolean, `false` por padrão), com override `opts.consolidarValoresOverride` em `openProposal()`, no mesmo padrão dos demais campos de estado da proposta.

### 31.3 Claro Monitor: sai da tabela, vira benefício

Antes, Claro Monitor aparecia como uma linha própria na tabela de itens (com preço unitário e subtotal). Agora ele nunca aparece como item — seu valor some da lista de itens, mas continua entrando no total (a soma dos itens visíveis + o valor do Monitor ainda bate com o valor total proposto, `destaque.valorProposto`, então nada foi perdido, só deixou de aparecer como linha separada). E passa a ser citado na seção de benefícios, junto dos badges universais (Ligações ilimitadas, WhatsApp ilimitado, Waze ilimitado) — só aparece esse badge extra quando a proposta realmente inclui Claro Monitor. Outras ofertas manuais (extras que não são Monitor) continuam itemizadas normalmente, sem mudança.

### 31.4 PDF → Word editável

Botão "Baixar proposta (Word editável)" (antes "Baixar PDF da proposta") gera um `.docx` com a mesma estrutura visual de antes (cabeçalho preto, tabela de itens com cabeçalho vermelho, situação atual, benefícios, caixa de destaque final, rodapé) — mas editável no Word, pra o consultor poder ajustar antes de mandar pro cliente se precisar. Nome do arquivo: `proposta_<razão social>.docx` (mesmo padrão de sanitização de antes, só troca a extensão). O PDF de análise de fatura pro cliente (seção 30) continua PDF — só a proposta comercial virou Word.

### 31.5 Testado

Reescritos `test_pdf.js`, `test_convergencia.js`, `test_incremento_qtd.js`, `test_plano_atual_gb.js`, `test_outras_ofertas.js`, `test_renovacao_multiplano.js` e `test_funil.js` pra chamar `buildPropostaDocModel()` direto e comparar o objeto retornado, em vez de capturar texto de um stub de jsPDF — ficaram mais simples que antes. `test_outras_ofertas.js` ganhou verificação específica de que Claro Monitor não aparece em `novaProposta.itens` mas aparece em `beneficios.badges` e em `novaProposta.valorMonitor`. Novo arquivo `test_consolidar_valores.js` cobre: comportamento padrão (desligado) inalterado; com o toggle ligado, todas as linhas móveis viram um item só; Fibra/Passaporte/extras manuais continuam itemizados mesmo com o toggle ligado; consistência do total (itens somados + valor do Monitor bate com o valor final) nas quatro combinações de consolidado/itemizado × com/sem Claro Monitor. Um bug real foi encontrado durante a reescrita: dois cenários antigos de `test_pdf.js` setavam `proposalState.incrementos` sem também ligar `incluirIncremento`, então `computeProposal()` descartava os incrementos silenciosamente — invisível antes porque o teste antigo só conferia contagem de chamadas do jsPDF; corrigido no teste novo. Suíte completa reexecutada sem quebras (mesmas falhas pré-existentes de sempre, não relacionadas a este código).

## 32. DDD do endereço fiscal decide ofertas regionais na Analisar Fatura (23/09/2026)

Pedido do usuário: *"ao montar a oferta de renovação, está considerando o plano de ofertas regionalizadas, precisa corrigir conforme o DDD do endereço do cliente. RSI é do DDD 12 ao 19. ajustar as ofertas conforme o endereço fiscal."*

### 32.1 O bug

A Apex só vende ofertas regionais do grupo RSC/RSI (São Paulo Capital/Interior, DDD 12 a 19) — hoje só duas ofertas do book são regionais (`p57-15reg`, 15GB/R$44,99, e `p59-60`, 60GB portabilidade) e 1 combo de Convergência (`conv-1giga-15gb`). O resto do painel (tela "Gerar Proposta", `renderProposalBody`) já decidia a elegibilidade dessas ofertas corretamente, com base no campo `ddd` do cadastro do cliente na base (`offerRegionOk`/`aplicavel`).

A tela "Analisar Fatura" é diferente: ela não parte de um cadastro da base, parte só do PDF da fatura anexada — monta um cliente sintético do zero. E tinha duas falhas:

1. O `ddd` desse cliente sintético vinha de `linhas[0].ddd` — o DDD da PRÓPRIA LINHA TELEFÔNICA lida da fatura, não do endereço fiscal/cadastral do cliente. Número portado, matriz com filiais em outro DDD etc. fazem esses dois DDDs divergirem.
2. Pior: o dropdown de "Plano proposto" (renovação) e o de incremento nem chegavam a checar região — listavam a oferta regional pra QUALQUER cliente, sem aviso nenhum, então o consultor podia oferecer o plano de RSC/RSI pra um cliente de fora da área de venda da Apex sem perceber. A sugestão automática (`sugerirPlanoConsumo`) ia pro lado oposto: excluía a oferta regional pra TODO mundo, inclusive pra quem estava de fato em DDD 12-19 (nunca sugeria a opção certa).

### 32.2 O fix

Novo campo obrigatório no modal Analisar Fatura: "DDD do endereço fiscal do cliente" (2 dígitos) — precisa ser preenchido antes de analisar (mesma validação de erro já usada pra arquivo faltando). É esse DDD, gravado em `faturaState.ddd`, que agora decide elegibilidade regional em tudo que sai da análise:

- `planosRenovacaoCatalogo(client)`: em vez de excluir toda oferta regional incondicionalmente, agora usa `offerRegionOk(oferta, client)` — mesma regra do resto do painel. Oferta regional entra no catálogo (e pode ser sugerida automaticamente por `sugerirPlanoConsumo`) só quando o DDD do cliente bate com a região.
- Dropdown "Plano proposto" (renovação) e dropdown de incremento: agora usam `offersOfType(...)`, que calcula `aplicavel` por oferta — a oferta regional continua listada (não trava a tela), mas ganha o aviso " — confirmar DDD" quando não é elegível pro DDD informado, igual ao padrão já usado no combo de Fibra/Convergência.
- Combo de Fibra/Convergência: já tinha essa checagem, mas usava o DDD da 1ª linha da fatura — trocado pro mesmo DDD do endereço fiscal, por consistência.
- `gerarPropostaDaFatura`: o cliente sintético passado pro motor de proposta (`openProposal`) agora usa `state.ddd` (fiscal) em vez de `linhas[0].ddd` (linha telefônica) — a proposta final também respeita a região certa.

Funções que dependiam de DDD ganharam um parâmetro `client` opcional (`sugerirPlanoConsumo`, `computeFaturaComparacaoRows`, `renderFaturaComparacao`) — quando omitido, cai no `faturaState.ddd` já gravado pelo formulário, então quem chama essas funções sem se preocupar com o parâmetro (ex.: o PDF de análise pro cliente, `generateFaturaAnalisePDF`) continua funcionando sem mudança.

### 32.3 Testado

`test_analisar_fatura.js`: validação do novo campo obrigatório (vazio, 1 dígito, 3 dígitos, não-numérico — todos barram a análise com erro; 2 dígitos válido libera); `planosRenovacaoCatalogo` inclui/exclui a oferta regional conforme o DDD (dentro de 12-19 x fora, ex. DDD 21); `sugerirPlanoConsumo` só sugere a oferta regional pra DDD dentro da faixa, cai pra próxima oferta nacional mais barata fora dela; dropdown de "Plano proposto" mostra "— confirmar DDD" na oferta regional quando o DDD é de fora; `gerarPropostaDaFatura` com DDD da linha telefônica (11) diferente do DDD fiscal informado (21) confirma que a proposta final usa o DDD fiscal, não o da linha. Suíte completa reexecutada sem quebras novas (mesmas 6 falhas pré-existentes de sempre, por fixture/pacote ausente no ambiente de teste, não relacionadas a este código).

## 33. Três formatos de emissão da proposta (Word/PDF/PDF cliente) + correção dos logos perdidos no Word (24/09/2026)

Pedido do usuário: *"na emissao da proposta em word perde-se os logos da Apex e da Claro, é possivel emitir no formato anterior, deixar a opção tambem de emissão em PDF, ou seja, Versao editavel, versao pdf e pdf para o cliente."*

Dois problemas no mesmo pedido: (1) um bug real — a troca do PDF pelo Word editável (seção 31) tinha derrubado os logos da Apex e da Claro do cabeçalho, porque o cabeçalho virou parágrafos de texto centralizado sem nenhuma imagem; (2) a troca de formato da seção 31 tinha sido "PDF vira Word, um substitui o outro" — o usuário agora quer os DOIS de volta, mais um terceiro formato pro cliente final.

### 33.1 Fix dos logos no Word

Nova função `getLogoBytes()`: extrai os bytes crus dos logos Apex (PNG) e Claro (JPEG), que já estão embutidos como data URI no próprio HTML (`header.topbar .logoChip img` / `.logoClaro` — preenchidos por `build_painel.py` a partir dos placeholders `__APEX_LOGO_B64__`/`__CLARO_LOGO_B64__`), via `.src.split(',')[1]` + `atob()` + `Uint8Array.from(...)`. O `docx.ImageRun` do Word precisa dos bytes de verdade — não aceita a data URI direto como o `<img src>` ou o `doc.addImage()` do jsPDF aceitam.

`montarDocxProposta(modelo)` trocou o cabeçalho de parágrafos centralizados por uma `Table` de 3 colunas com fundo preto: logo Apex (`ImageRun`) na célula da esquerda, título "PROPOSTA COMERCIAL" + subtítulo na célula central, logo Claro (`ImageRun`) na célula da direita — reproduzindo o mesmo layout de cabeçalho que o PDF sempre teve. `ImageRun` passou a ser destructurado de `getDocxLib()` junto com as demais classes já usadas (`Document`, `Paragraph`, `TextRun`, `Table`, `TableRow`, `TableCell`).

### 33.2 Três opções de emissão, um botão pra cada

O único botão "Baixar proposta (Word editável)" virou três, lado a lado, na tela de proposta:

1. **`#btnBaixarProposta`** → `generateProposalDocx()` (Word, sem mudança de comportamento além do fix dos logos).
2. **`#btnBaixarPropostaPdf`** → `generateProposalPdfConsultor()` (PDF no formato de antes da seção 31 — cabeçalho preto com os dois logos via `doc.addImage`, grid de dados do cliente, tabelas de itens com cabeçalho vermelho pra Situação Atual/Nova Proposta, badges de benefícios, caixa de destaque final com o valor proposto, rodapé em todas as páginas).
3. **`#btnBaixarPropostaPdfCliente`** → `generateProposalPdfCliente()` (PDF novo, resumido, pro cliente final).

Todos os três alimentam a partir do MESMO `buildPropostaDocModel()` (camada de dado pura, seção 31) — então as três versões sempre mostram exatamente a mesma proposta (mesma lógica de consolidar valores e Claro Monitor como benefício), nunca divergem entre si. A separação renderer/orquestrador da seção 31 se repete aqui: `montarPdfProposta(modelo)` e `montarPdfPropostaCliente(modelo)` só desenham (recebem o modelo pronto, devolvem o objeto `jsPDF` sem salvar/baixar nada); `generateProposalPdfConsultor()` e `generateProposalPdfCliente()` são os orquestradores (montam o modelo, decidem o nome do arquivo, chamam `doc.save(...)`).

### 33.3 PDF do consultor x PDF do cliente — a mesma assimetria da seção 30

Word e PDF do consultor são as duas formas "oficiais" de emitir a proposta — qualquer uma das duas conta como o ato de gerar a proposta, então as duas chamam `registrarPropostaNoFunil(modelo.destaque.valorProposto, modelo.atual)` de forma síncrona antes de salvar o arquivo (mesmo padrão que o Word já tinha desde a seção 31: PDF do consultor só trocou onde o valor vem — do modelo em vez de recalcular do zero).

O PDF pro cliente é material de apoio, não o ato formal de "gerar a proposta" — mesmo raciocínio já usado no PDF de análise de fatura (`generateFaturaAnalisePDF`, seção 30), que também nunca tocou o funil. `generateProposalPdfCliente()` **não chama `registrarPropostaNoFunil`**. Visualmente ele segue o mesmo espírito do PDF da Analisar Fatura: título "RESUMO DA PROPOSTA", 3 caixas de KPI no topo (mensalidade atual em cinza, nova mensalidade em preto, economia em verde ou aumento em âmbar conforme o sinal do delta), depois as mesmas tabelas de Situação Atual/Nova Proposta (relabeladas "SUA SITUAÇÃO ATUAL"/"NOSSA PROPOSTA", coluna "VALOR" em vez de "SUBTOTAL"), e uma caixa de destaque final verde/âmbar no mesmo padrão. Arquivo: `proposta_cliente_<razão social>.pdf` (o do consultor continua `proposta_<razão social>.pdf`, mesmo padrão de sanitização de sempre).

### 33.4 Testado

`test_pdf.js` passou a ler `painel_clientes_apex.html` (já com os placeholders de logo substituídos por `build_painel.py`) em vez de `_template.html` direto — os casos novos precisam dos bytes reais dos logos, que só existem depois do build. O stub de `docx.js` ganhou `ImageRun` (antes ausente, quebraria o novo cabeçalho em tabela) numa classe distinta do resto (`FakeImageRun extends FakeNode`), pra dar pra verificar com `instanceof` que os logos viraram `ImageRun` de verdade dentro da tabela, não só texto. Novo stub de jsPDF (`window.jspdf`, ausente neste arquivo até agora), reaproveitando o padrão `__makeDocStubFatura` de `test_analisar_fatura.js`. O stub de Supabase ganhou rastreio de chamadas por tabela (`window.__testFromCalls`) e suporte a `insert`/`update`/`eq`/`single`, pra dar pra verificar se `registrarPropostaNoFunil` foi de fato acionada (antes o stub só evitava lançar exceção, sem dar pra confirmar nada).

Casos cobertos: `getLogoBytes()` devolve `Uint8Array` não-vazio pros dois logos; `montarDocxProposta()` com o stub novo completa sem lançar e o `Document` capturado mostra que o primeiro filho do cabeçalho é uma `Table` (não mais um `Paragraph`) com 2 `ImageRun` de verdade (1ª e 3ª células) e nenhum na célula central; `generateProposalPdfConsultor()` chama `doc.save()` com `proposta_<razão social>.pdf` e toca a tabela `propostas` (funil registrado); `generateProposalPdfCliente()` chama `doc.save()` com `proposta_cliente_<razão social>.pdf` e NÃO toca a tabela `propostas`; `montarPdfProposta()` não lança com Claro Monitor incluso (4º badge de benefício, exercitando a quebra de linha dos badges quando estouram a largura da página). Suíte completa reexecutada sem quebras novas (mesmas falhas pré-existentes de sempre — fixtures/pacotes ausentes no ambiente de teste, não relacionadas a este código).

## 34. Item consolidado "Linhas móveis" passa a mencionar os planos (por GB) selecionados (24/09/2026)

Pedido do usuário: *"na proposta gerada em pdv no campo nova proposta mencionar os planos selecionados para o cliente conforme na situação atual"* (o "pdv" foi digitação errada de "pdf" — confirmado com o usuário, o pedido é sobre o campo "Nova Proposta" do documento de proposta, não sobre nenhuma tela de PDV).

Esse é um refinamento direto do toggle "Consolidar valores" da seção 31.2: quando ligado, o item "Linhas móveis" já resumia toda linha móvel (aquisição/portabilidade/renovação/incremento) numa única linha com quantidade total e valor total, exatamente pra evitar o cliente comparar valores diferentes entre as próprias linhas dele. O efeito colateral era esconder também QUAIS planos foram escolhidos — o cliente via só "8 linha(s) — valor total consolidado", sem saber se eram todas do mesmo plano ou uma mistura de franquias diferentes. Perguntado ao usuário como resolver isso sem reabrir o desconforto de comparação que a seção 31 existe pra evitar, entre (a) listar os planos por GB mantendo o valor único, ou (b) voltar a detalhar preço por linha — a resposta foi a opção (a): **listar os planos + total consolidado**, sem voltar a mostrar preço por linha.

### 34.1 O fix

Em `buildPropostaDocModel()`, cada item empilhado em `itensMoveis` (tanto os de `baseGrupos.forEach` quanto os de `incGrupos.forEach`) agora carrega também um campo `gb` (`gb: g.offer.gb`) — o item placeholder "Plano atual"/"Linha base" (quando não há nenhum grupo de renovação ativo) carrega `gb: null`, já que não representa uma oferta real.

Quando `proposalState.consolidarValores` está ligado, além de somar `qtdTotal` e `valorTotalMovel` como antes, o código agora agrupa os itens por `gb` num objeto `porGb` (soma a quantidade de todos os grupos — renovação e incremento — que caem no mesmo GB; ignora itens com `subtotal === null` ou sem `gb`), ordena as chaves da maior pra menor franquia e monta uma string tipo `"2× 40GB, 4× 12GB"`. A `desc` final do item consolidado passa a ser `"${qtdTotal} linha(s)${planosTxt ? ' — ' + planosTxt : ''} — valor total consolidado"` — por exemplo, uma renovação de 4 linhas de 12GB + 2 linhas de 40GB vira `"6 linha(s) — 2× 40GB, 4× 12GB — valor total consolidado"` (antes seria só `"6 linha(s) — valor total consolidado"`, sem dizer quais franquias). Quando o cenário todo cai num único GB, a `desc` ainda cita essa franquia (`"5 linha(s) — 5× 30GB — valor total consolidado"`), não fica sem menção nenhuma. Quando dois grupos diferentes (ex.: um de renovação e um de incremento) caem no MESMO GB, eles se mesclam numa única entrada somada (`"7× 12GB"`), a franquia não aparece repetida na descrição.

No modo itemizado (`consolidarValores` desligado, o `else` da mesma função), o campo `gb` continua sendo removido do item antes de entrar no modelo final (`({ qtd, gb, ...resto }) => resto`) — cada item já mostra o GB na própria `desc` (`"4× 12GB — R$ 39,99/linha"`), então não precisa (e não deve) expor o campo cru `gb` no objeto do modelo; esse comportamento já existia antes desta mudança e não foi alterado.

### 34.2 Testado

Estendido `test_consolidar_valores.js` (mesmo arquivo da seção 31.5, é o mesmo toggle) com:

- Múltiplos GBs diferentes consolidados (renovação 12GB + renovação 40GB): a `desc` do item "Linhas móveis" menciona as duas franquias, na ordem decrescente (40GB antes de 12GB) e com a quantidade certa em cada uma.
- Mesmo GB vindo de grupos diferentes (renovação 12GB + incremento 12GB, ambos 12GB): mesclam numa única entrada somada ("7× 12GB"), a franquia "12GB" aparece só uma vez na descrição, não duplicada.
- Cenário de um único GB (regressão — já funcionava antes via `porGb` ter uma chave só): confirmado explicitamente que a franquia continua citada na descrição, e que o formato bate exatamente com o esperado.
- Modo itemizado (padrão, sem consolidar) não foi afetado: os itens de "Renovação" continuam separados por GB, nenhum item expõe a propriedade crua `gb` (nem `qtd`) no modelo, e a `desc` de cada item continua no formato antigo (`"Nx GBGB — R$/linha"`), sem mudança.
- Em todos os cenários novos, reforçada a invariante já existente desde a seção 31 — `itens.reduce(soma dos subtotal) + valorMonitor === destaque.valorProposto` — confirmando que o agrupamento por GB mexeu só na descrição, não na matemática do total.

Suíte completa (29 arquivos `test_*.js`) reexecutada, cada um em cópia isolada com `npm install jsdom` + `python3 build_painel.py` frescos: sem quebras novas, só as mesmas falhas pré-existentes de sempre (fixture `biometria.html` ausente, arquivos `.ts` de Edge Function ausentes no diretório de teste, pacotes `canvas`/`xlsx` não instalados no ambiente) — nenhuma relacionada a este código. `test_consolidar_valores.js` sozinho: 46 asserts, 0 falhas.

## 35. Campo CNPJ (opcional) na Analisar Fatura — evita CNPJ em branco na proposta gerada (24/09/2026)

Pedido do usuário: *"Na proposta gerada tem o campo onde podemos colocar a razao social ou nome fantasia, mas na tem o campo onde colocamos o CNPJ, esta aparecendo em branco. Precisa corrigir e deixar apto para inserirmos o CNPJ e ele aparecer na proposta."*

### 35.1 O bug

O modal "Analisar Fatura" (upload da fatura → geração de proposta) tinha o campo "Cliente / Empresa (opcional)" (`faturaNomeCliente`), que vira o `razao_social` do cliente sintético da proposta — mas não tinha campo nenhum pra CNPJ. `gerarPropostaDaFatura()` montava esse cliente sintético sempre com `cnpj: ''` fixo no código, então toda proposta gerada por esse fluxo saía com o CNPJ em branco no grid de dados do cliente — tanto no Word quanto nos dois PDFs (consultor e cliente), já que os três são renderizados a partir do mesmo `buildPropostaDocModel()` → `modelo.client.cnpj` (seção 33.2).

Esse bug era específico do fluxo "Analisar Fatura". O outro fluxo de geração de proposta, "Gerar Proposta avulsa" (pra prospect que ainda não está na base de clientes), já tinha um campo `#avCnpj` opcional funcionando desde sempre — esse fluxo não foi afetado e não precisou de nenhuma mudança.

### 35.2 O fix

Mesmo padrão já usado pro nome do cliente nesse modal (campo de texto livre, opcional, sem validação):

- Novo campo no modal Analisar Fatura, logo depois de "Cliente / Empresa (opcional)": `<input type="text" id="faturaCnpj" placeholder="00.000.000/0000-00">`, rotulado "CNPJ (opcional)".
- `faturaState` ganhou o campo `cnpj` (inicializado em `''`), tanto na declaração inicial (`let faturaState = { files: [null], nomeCliente: '', cnpj: '', qtd: 1, ddd: '' }`) quanto no reset feito ao clicar em "Analisar Fatura" pra abrir o modal (`btnAbrirAnaliseFatura`), que agora também limpa `document.getElementById('faturaCnpj').value = ''` — mesmo comportamento de reset já aplicado a nome do cliente e DDD, evitando que o CNPJ de uma análise anterior vaze pra próxima.
- O clique em "Analisar" (`btnAnalisarFatura`) passou a gravar `faturaState.cnpj = document.getElementById('faturaCnpj').value.trim()` — sem validação nenhuma (campo opcional, igual ao nome do cliente; diferente do DDD do endereço fiscal, que é obrigatório desde a seção 32 e continua sendo o único campo que bloqueia a análise).
- `gerarPropostaDaFatura(linhas, state)`: o cliente sintético agora usa `cnpj: state.cnpj || ''` em vez do `''` fixo de antes — com CNPJ informado, ele chega ao `client.cnpj` da proposta (e dali pro `modelo.client.cnpj` de `buildPropostaDocModel()`); sem CNPJ informado, o comportamento de antes se mantém (string vazia, não quebra nada).

### 35.3 Testado

Estendido `test_analisar_fatura.js` com:

- Fluxo completo pela UI (abrir modal → preencher DDD, nome do cliente e `#faturaCnpj` → anexar fatura → Analisar → clicar "Gerar proposta com essas escolhas"): `proposalState.client.cnpj` bate com o CNPJ digitado, e o mesmo valor chega intacto em `buildPropostaDocModel().client.cnpj` (o campo de fato usado no Word/PDF/PDF-cliente).
- Mesmo fluxo com `#faturaCnpj` em branco (nunca preenchido): confirma que clicar em "Analisar" **não** mostra erro nenhum (o CNPJ não entra na validação obrigatória, só o DDD continua bloqueando) e que o resultado da análise aparece normalmente; `faturaState.cnpj`, `proposalState.client.cnpj` e `buildPropostaDocModel().client.cnpj` ficam todos em string vazia (`''`) — nunca `undefined`/`null`, prova explícita de que o bug relatado (CNPJ em branco/ausente na proposta) está corrigido.
- Reabrir o modal (`btnAbrirAnaliseFatura`) depois de uma análise anterior com CNPJ preenchido: `#faturaCnpj` e `faturaState.cnpj` voltam pra `''` — mesmo padrão de reset já coberto pra nome do cliente/DDD.
- Chamada direta de `gerarPropostaDaFatura()` (sem passar pela UI) com um `state.cnpj` explícito: cliente sintético grava o mesmo CNPJ, cobrindo a função isolada.

Suíte completa (29 arquivos `test_*.js`) reexecutada, cada um em cópia isolada com `npm install jsdom` + `python3 build_painel.py` frescos: sem quebras novas, só as mesmas falhas pré-existentes de sempre (fixture `biometria.html` ausente, arquivos `.ts` de Edge Function ausentes no diretório de teste, pacotes `canvas`/`xlsx` não instalados no ambiente) — nenhuma relacionada a este código. `test_analisar_fatura.js` sozinho: 100% dos asserts (novos e antigos) passando.

## 36. Aba Digital travando em 1000 leads no filtro "Tudo" — cap de 1000 linhas do Supabase/PostgREST em todo select() sem paginação (24/09/2026)

Pedido do usuário: *"na aba digital quando seleciono o filtro tudo está capturando no maximo 1000 leads sendo que temos mais ja"*.

### 36.1 A causa raiz

O Supabase (PostgREST por baixo) limita **todo** `.select()` a no máximo **1000 linhas por padrão**, mesmo sem nenhum `.limit()` explícito no código — basta a tabela crescer além de 1000 linhas que a resposta vem cortada em 1000, **sem lançar erro nenhum**. Qualquer `sb.from(tabela).select(colunas)` do painel que espera receber a tabela INTEIRA de volta (sem paginação) estava sujeito a esse corte silencioso assim que a tabela em questão passasse de 1000 linhas — o que já aconteceu com `leads` (causa direta do bug relatado: a aba Digital, com o filtro de período "Tudo", busca a tabela `leads` inteira pra depois filtrar no navegador; como `leads` já tem mais de 1000 linhas, a busca vinha cortada bem antes do filtro entrar em ação).

Levantamento de todo `sb.from(...)` do `_template.html` (grep, ~40 ocorrências) pra separar o que precisava de paginação do que não:
- **Não precisa** (fica como está): qualquer chamada com `.limit(N)` explícito (ex.: busca de cliente por nome/CNPJ, `.limit(200)`); `.single()`/`.maybeSingle()` (só uma linha); `{ count: 'exact', head: true }` (contagem, não devolve linhas, não é afetada pelo cap); tabelas de baixo volume que não têm expectativa real de passar de 1000 linhas (`profiles`, `propostas`, `propostas_historico`, `consultas_resumo`, `cobertura_kmz`, `config`).
- **Precisa** (buscas de tabela "completa", com expectativa real de crescer além de 1000 linhas):
  - `leads` em `loadConversaoVendas()` (aba Digital) — **o bug relatado diretamente**.
  - `producao_pedidos` em `loadConversaoVendas()` (drilldown do card "Conversão confirmada no NeoCRM", só admin).
  - `producao_pedidos` em `loadProducaoDashboard()` (Dashboard de Produção).
  - `producao_pedidos` no `setInterval` de auto-atualização hora a hora da Visão Diária (mesma função, dentro de `loadProducaoDashboard()`).
  - `producao_pedidos` e `leads` em `buscarVendasOrigemLead()` (aba "Vendas x origem do lead").
  - `clientes` no upload da planilha de base (`baseAtual`, comparação de-para pra calcular entradas/saídas/mudanças) — **crítico pro negócio**: se essa leitura viesse cortada em 1000, o diff (permaneceram/entradas/saídas/mudanças) sairia errado e a base nova sobrescreveria a antiga com números de movimentação incorretos, sem erro nenhum aparecer pro admin.
  - `clientes` em `loadMovResumoAtual()` (card "Última atualização da base", conta clientes/linhas/aptos pra renovação).
  - `clientes_movimentacao` em `loadMovimentacao()` (resumo de 30 dias, com `.gte()`/`.order()`).

### 36.2 O fix

Nova função `fetchAllRows(queryFactory, pageSize = 1000)`, declarada logo depois da criação do `sb` (`const sb = window.supabase.createClient(...)`). Ela pagina com `.range(from, from + pageSize - 1)`, chamando `queryFactory()` de novo a cada página (é assim que o encadeamento do Supabase funciona — cada `.range()` é uma query nova), concatena os resultados e para quando uma página vem vazia OU menor que `pageSize` (cobre tanto tabelas com tamanho múltiplo exato de 1000 quanto as que não são, sem loop infinito e sem off-by-one). Se alguma página der erro, devolve o que já tinha acumulado (ou `null` se nada ainda) mais o erro, no mesmo formato `{ data, error }` que o Supabase real devolve — por isso ela funciona tanto num `await` direto quanto dentro de um `Promise.all([...])`, sem precisar mudar o código que já desestrutura `{ data, error }` do resultado.

Todo call site listado em 36.1 foi trocado de `sb.from('tabela').select(cols)[...filtros/order...]` pra `fetchAllRows(() => sb.from('tabela').select(cols)[...mesmos filtros/order...])` — os filtros (`.gte()`, `.lt()`, `.order()`) continuam dentro da factory, só o `.range()` final é que fica por conta do `fetchAllRows`.

### 36.3 Testado

Novo arquivo `test_fetch_all_rows.js`:
- `fetchAllRows()` isolada com mock que pagina de verdade (`.range(from, to)` fatiando um array real, ao contrário dos mocks dos outros arquivos de teste, que sempre devolvem tudo numa página só): 2340 linhas (3 páginas — 1000+1000+340) devolvidas concatenadas e na ordem certa, com exatamente 3 chamadas `.range()`.
- Caso de borda: 2000 linhas (múltiplo exato do pageSize) — confirma que precisa de uma 3ª chamada vazia pra fechar o loop (sem ficar preso num loop infinito nem cortar a última página).
- Caso de borda: tabela vazia (0 linhas) — devolve `{ data: [], error: null }` (array vazio, não `null`) com 1 chamada só.
- Caso de borda: menos de uma página (150 linhas) — só 1 chamada `.range()`.
- Mesmo caso de 150 linhas com `pageSize` customizado (50) — confirma a matemática da paginação com um tamanho de página diferente do padrão, incluindo o caso de múltiplo exato (150 = 3×50, precisa de uma 4ª chamada vazia).
- Teste de integração, a regressão mais direta do bug relatado: `loadConversaoVendas()` (aba Digital) com a tabela `leads` mockada em 2340 linhas — confirma que `conversaoLeadsCache` termina com as 2340 linhas inteiras, não trava em 1000.

Os mocks de Supabase dos arquivos de teste existentes que exercitam as funções alteradas (`test_conversao_vendas.js`, `test_venda_origem_lead.js`, `test_movimentacao.js`, `test_reorganizacao_abas.js`, `test_funil.js`, `test_fechamento.js`) ganharam um `.range()` chainable (sempre devolvendo os dados mockados numa página só, já que os datasets desses testes são pequenos) — sem isso, o `fetchAllRows()` novo quebraria com "`.range is not a function`" dentro deles.

Suíte completa (29 arquivos `test_*.js` + o novo `test_fetch_all_rows.js`) reexecutada, cada um em cópia isolada com `npm install jsdom`/`npm install xlsx jszip papaparse` + `python3 build_painel.py` frescos: sem quebras novas. `test_fetch_all_rows.js`: 23/23 asserts. Falhas remanescentes, todas pré-existentes e não relacionadas a este código: `test_cobertura.js` e `test_dashboard_producao.js` (fixtures `campinas.kmz`/`sjrp.kmz`/`ExportacaoProducao18080917.xlsx` ausentes no diretório de teste — nunca existiram nesta pasta); `test_conversao_vendas.js` tem 1 assert dependente da data real do sistema (`"Este mês" inclui pelo menos hoje e o lead do 1º dia do mês (2 ou 3...)"`) que falha quando "10 dias atrás" cai no mesmo mês que hoje (ex.: rodando no dia 24, como neste ambiente) — bug pré-existente da construção do teste (não cobre esse caso), sem nenhuma relação com paginação/`fetchAllRows`; nenhum dos dois call sites tocados nesse arquivo (`leads`/`producao_pedidos`) tem qualquer papel na lógica de datas que falhou.

Rebuild (`python3 build_painel.py`) confirmado sem placeholders pendentes.

## 37. Ranking do consultor na Visão Diária — ordenar por receita (não por volume de contrato), com desempate por quantidade de produtos (24/09/2026)

Pedido do usuário: *"na visao diaria o ranking do consultor esta por volume de contrato, corrigir para a maior receita e desempate quantidade de produtos"*.

### 37.1 O comportamento anterior

A Visão Diária (seção 16 em diante) tem dois rankings lado a lado: "Por consultor" (`#diariaConsultores`) e "Por produto" (`#diariaProdutos`), ambos montados pela mesma função `agruparDiariaPor(rows, campo, cnpjConvergenciaSet)` e renderizados por `renderDiariaLeaderboard(elId, rows, campo, cnpjConvergenciaSet)`. Os dois agrupavam as linhas do dia pelo campo pedido (`usuario` pro ranking de consultor, `grupo` pro de produto) e ordenavam o resultado só por `contratos` (quantidade de `numero_pedido` distintos, na contagem "1 contrato = 1 venda" já documentada na seção 16.12/16.15) — "volume de contrato", como descrito pelo usuário. Isso significava que um consultor com muitas vendas pequenas ficava sempre acima de um consultor com poucas vendas de alto valor, mesmo trazendo bem mais receita pra operação — não refletia quem estava performando melhor em termos de resultado financeiro.

### 37.2 O fix

`agruparDiariaPor` ganhou um 4º parâmetro opcional, `sortBy`: quando chamado com `sortBy === 'valor'`, a ordenação passa a ser por receita total do grupo (`valor`) decrescente, com empate resolvido pela quantidade de produtos (`linhas`, soma de `quantidade` das linhas do grupo — o mesmo "produtos" que já aparece nos KPIs da seção 16.10) decrescente: `list.sort((a, b) => b.valor - a.valor || b.linhas - a.linhas)`. Sem `sortBy` (ou com qualquer valor diferente de `'valor'`), a função mantém o comportamento de sempre — `b.contratos - a.contratos`.

`renderDiariaLeaderboard` recebeu o mesmo parâmetro e o repassa pro `agruparDiariaPor`. Quando `sortBy === 'valor'`, o número em destaque de cada linha do ranking (`lb-count`, o que aparece grande ao lado do nome) e a largura da barra de progresso passam a ser a receita formatada (`fmtBRL(o.valor)`) em vez da contagem de contratos — pra não ficar incoerente mostrar "6 contratos" em destaque numa lista que na verdade está ordenada por receita; contratos e produtos viram o sub-texto menor abaixo ("6 contratos · 4 produtos"). Sem `sortBy`, a renderização não muda nada: número em destaque continua "X contrato(s)", sub-texto continua "X linha(s) · receita".

Só o call site do ranking do consultor foi alterado: `renderDiariaLeaderboard('diariaConsultores', rows, 'usuario', cnpjConvergenciaSet, 'valor')`. O ranking por produto (`renderDiariaLeaderboard('diariaProdutos', rows, 'grupo', cnpjConvergenciaSet)`) foi deixado **de propósito** sem o `sortBy` — o pedido do usuário foi especificamente sobre o ranking do consultor, e o ranking por produto continua fazendo mais sentido por volume (quantos contratos daquele grupo saíram no dia), não por receita.

### 37.3 Testado

Estendido `test_visao_diaria.js`:

- No fixture principal (dia 20/08), Caio já tinha tanto mais contratos (6) quanto mais receita (R$ 2.150,00) que Giovanna (4 contratos, R$ 710,00) — então a ordem do ranking do consultor nesse fixture, sozinha, não prova o fix (teria dado a mesma ordem com o critério antigo). Passou a checar também que o número em destaque do 1º colocado agora é a receita formatada (`2.150,00`), com "6 contratos" aparecendo só no sub-texto.
- Prova direta do fix (chamando `agruparDiariaPor`/`renderDiariaLeaderboard` diretamente, sem passar pela UI): fixture dedicado onde um consultor (Bruno) tem só 1 contrato mas receita maior (R$ 500) que outro (Ana, 2 contratos, R$ 200 no total) — confirma que sem `sortBy` (ranking "Por produto"), Ana fica em 1º (mais contratos); com `sortBy='valor'` (ranking do consultor), Bruno fica em 1º (mais receita), mesmo com metade dos contratos — a regressão que o usuário reportou.
- Desempate por quantidade de produtos: dois consultores (X e Y) com receita total idêntica (R$ 200 cada), mas X com 4 produtos (linhas) e Y com 2 — confirma que X fica em 1º com `sortBy='valor'`.
- Sem regressão no ranking "Por produto": mesmo fixture, chamado sem `sortBy`, continua ordenando por contratos (Ana, com mais contratos, à frente de Bruno, mesmo com receita menor) — prova que a mudança não vazou pro ranking por produto.
- `renderDiariaLeaderboard` com `sortBy='valor'`: o número em destaque (`.lb-count`) do 1º colocado contém "R$" e não contém mais "contrato"; o sub-texto (`.lb-sub`) continua mostrando tanto "contrato" quanto "produto". Sem `sortBy`, o número em destaque continua no formato "X contrato(s)", sem "R$" — confirma que a renderização do ranking por produto não mudou.
- Ajustado o teste pré-existente de contratos-fragmentados-por-pedido (seção 16.12, dia 23/08): o sub-texto do ranking do consultor, que antes dizia "X linha(s)", agora diz "X produto(s)" nesse ranking (é o `sortBy='valor'` usando o formato novo de sub-texto) — texto do assert atualizado, sem mudar o que estava sendo verificado (2 produtos no mesmo pedido continuam contando como 1 contrato só).

Suíte completa (29 arquivos `test_*.js`) reexecutada, cada um em cópia isolada com `npm install jsdom` + `python3 build_painel.py` frescos: sem quebras novas, só as mesmas falhas pré-existentes de sempre (fixtures `biometria.html`/`campinas.kmz`/`sjrp.kmz`/`ExportacaoProducao18080917.xlsx` ausentes, arquivos `.ts` de Edge Function ausentes no diretório de teste, pacotes `canvas`/`xlsx` não instalados no ambiente, e o assert de `test_conversao_vendas.js` dependente da data real do sistema já documentado na seção 36.3) — nenhuma relacionada a este código. `test_visao_diaria.js` sozinho: 31 (estrutura) + 61 (convergência, parcial) + 67 (render real) asserts, 0 falhas.

Rebuild (`python3 build_painel.py`) confirmado sem placeholders pendentes.

## 38. Modo manual na proposta avulsa — editor 100% livre de produtos/valores/situação atual (25/09/2026)

Pedido do usuário: *"Preciso que crie a opção de uma proposta manual onde o consultor insira os dados dos produtos, valores, quantidade, tambem deixando a opção dele editar a situação atual do cliente, totalmente customizavel, mas mantendo o padrao visual, para facilitar, deixar a opção dele selecinar se é renovação, incremento, nova linha, portabilidade, banda larga, pabx, claro monitor e etc."*

### 38.1 Onde entra: só na proposta avulsa ("Gerar Proposta avulsa")

O modo manual é um toggle (`#propModoManual`, `proposalState.modoManual`) que só aparece — e só pode ser ligado — quando `proposalState.avulsa === true`. A renovação do cliente-da-base continua 100% no fluxo estruturado de catálogo de sempre (book de ofertas, grupos de renovação/incremento, convergência etc.); nunca mostra o toggle nem permite `modoManual = true` por nenhum caminho de UI. A decisão é deliberada: o book estruturado garante consistência comercial pra base existente, enquanto a proposta avulsa (linha nova, portabilidade, titularidade) é justamente o caso em que o consultor mais precisa montar algo fora do padrão (ex.: PABX, banda larga avulsa, combos que não existem no catálogo).

### 38.2 O que muda quando o modo manual está ligado

Ligar o toggle troca, na tela de proposta, todas as seções dirigidas por catálogo por dois editores de texto livre — mantendo o mesmo padrão visual (cards com borda, mesmos campos de `qtd`/`valor unitário`, mesmo botão "+ Adicionar", mesmo resumo fixo no topo):

- **Somem**: os accordions de Renovação/Linhas (aquisição/portabilidade), Incremento, Oferta de Convergência, Fibra, Passaporte de Dados, Outras Ofertas (Claro Monitor automático + oferta manual antiga), e o toggle "Consolidar valores no documento" (não faz sentido com itens livres/heterogêneos — não há GB comum pra agrupar).
- **Aparecem dois editores livres**:
  - **"Situação atual (modo manual)"** — linhas `{descricao, qtd, valorUnit}` (`proposalState.situacaoAtualManual`), descrição 100% texto livre no lugar do campo de GB da Situação Atual estruturada. Sem nenhum item preenchido, o documento mostra "Situação atual: Não informada".
  - **"Itens da proposta (manual)"** — linhas `{categoria, descricao, valorUnit, qtd}` (`proposalState.itensManuais`), com um total corrente ("Total da proposta") calculado ao vivo. `categoria` é um `<select>` com as opções pedidas pelo usuário: `MODO_MANUAL_CATEGORIAS = ['Renovação', 'Incremento', 'Nova linha', 'Portabilidade', 'Banda Larga', 'PABX', 'Claro Monitor', 'Outro']` — é só um rótulo livre pra organizar/prefixar a descrição no documento (`[Categoria] Descrição`), **sem nenhuma lógica de negócio por trás** (diferente do fluxo automático, onde escolher "Claro Monitor" aciona badge de benefício e contabilidade especial — aqui é só mais uma linha, sob controle total do consultor).
- O campo de descrição dos dois editores tem autocomplete via `<datalist id="dlModoManualSugestoes">`, construído por `modoManualSugestoes()` a partir dos nomes já usados no catálogo estruturado (`OFFERS_MOBILE`, `CLARO_FIBRA`, `CONVERGENCIA_OFERTAS`) + "Claro Monitor — Jornada Mobilidade" — é só conveniência de digitação, o campo continua 100% texto livre.
- **Conveniência Claro Monitor**: selecionar "Claro Monitor" na categoria de um item preenche automaticamente `descricao = 'Claro Monitor — Jornada Mobilidade'` e `valorUnit = 5`, mas **só quando a descrição ainda está vazia** — se o consultor já digitou algo, a seleção da categoria não sobrescreve nada (nem descrição nem valor).
- O resumo fixo no topo (`updateProposalPreview()`) ganha um branch dedicado pro modo manual: em vez de rodar `computeProposal()` (que depende do catálogo), soma direto `situacaoAtualManual` (valor atual) e `itensManuais` (valor proposto) e mostra "Valor atual / Valor proposto / Redução (se houver) / Indicador: proposta manual — 100% customizável".
- Editar quantidade/valor de uma linha atualiza o subtotal daquela linha e o total da seção direto no DOM (`updateModoManualTotals()`), sem re-renderizar a tela inteira (mesmo padrão de performance/UX já usado nos outros editores de linha da proposta — evita perder o foco do campo enquanto o consultor digita); adicionar/remover linha ainda re-renderiza (`renderProposalBody()`), porque muda a estrutura da lista.

### 38.3 Guarda contra proposta vazia

Como não existe fallback de catálogo no modo manual, gerar um documento com `itensManuais` vazio sairia com "Nova Proposta: R$ 0,00" — sem sentido. `guardModoManualVazio(fn)` envolve os 3 botões de emissão (`#btnBaixarProposta`/`#btnBaixarPropostaPdf`/`#btnBaixarPropostaPdfCliente`, ou seja: Word, PDF consultor, PDF cliente) e bloqueia com um `alert()` ("Adicione pelo menos um item na 'Nova Proposta' antes de gerar o documento.") sempre que `modoManual === true` e `itensManuais.length === 0` — sem tocar nas 3 funções de geração em si, que continuam chamando `buildPropostaDocModel()`/`registrarPropostaNoFunil()` exatamente como sempre quando há pelo menos 1 item.

### 38.4 Como o documento é montado: `buildPropostaDocModel()`

`buildPropostaDocModel()` ganhou um branch inicial (`if(proposalState.modoManual){...; return {...};}`) que **bypassa `computeProposal()` inteiro** — não existem grupos de catálogo, fibra, passaporte nem convergência no modo manual, só os itens livres digitados. `client`/`subtitulo`/`rodapé` seguem exatamente a mesma lógica de sempre (replicada nesse branch, já que ele retorna antes das variáveis calculadas no fluxo padrão). Pontos relevantes do modelo retornado:

- Itens com descrição em branco (só espaços) **e** valor zero são filtrados dos dois editores antes de montar o modelo — uma linha adicionada e nunca preenchida não vira lixo no documento.
- `novaProposta.itens[i].item` usa `[categoria] descrição` quando há categoria (inclusive a categoria padrão "Outro", que é sempre truthy — todo item novo nasce com `categoria: 'Outro'`, então o prefixo `[Outro]` aparece a menos que o consultor troque a categoria); `desc` no formato `"{qtd}× {valorUnit formatado}/un"`; `subtotal = valorUnit × qtd`.
- `novaProposta.consolidado` é sempre `false` (não existe "Consolidar valores" no modo manual) e `novaProposta.valorMonitor` é sempre `0` (sem contabilidade especial de Claro Monitor — é só mais uma linha comum, ao contrário do fluxo automático).
- `situacaoAtual` vira `{tipo:'tabela', itens:[...], nota:'Valores informados livremente pelo consultor.'}` quando há pelo menos 1 item preenchido em `situacaoAtualManual`; vazio, cai no fallback `{tipo:'resumo', linhas:[['Situação atual','Não informada']], nota:''}` (mesmo texto que já aparecia pra clientes sem contrato detalhado nos fluxos antigos).
- `destaque.valorProposto` = `novaProposta.total`; `destaque.reducao` só é preenchido (`{valor, pct}`) quando o total proposto é **menor** que a situação atual — mesma regra "só destaca quando há redução" do resto do sistema (seção 15).
- `beneficios.temOfertaMovel` é ligado (`true`) sempre que há pelo menos 1 item na Nova Proposta — **não** reflete se a proposta é realmente móvel (pode ser só PABX, banda larga etc.); o propósito único dessa flag no modo manual é abrir a seção "BENEFÍCIOS INCLUSOS" no documento pra mostrar a nota `beneficios.extras = ['Proposta manual — itens definidos livremente pelo consultor.']`. `beneficios.badges` fica sempre vazio — sem os badges universais (ligação ilimitada, WhatsApp, Waze) que aparecem no fluxo automático, já que não há garantia de que a proposta manual inclui linha móvel nova.
- `montarDocxProposta()`, `montarPdfProposta()`, `montarPdfPropostaCliente()`, `generateProposalDocx()`, `generateProposalPdfConsultor()`, `generateProposalPdfCliente()` e `registrarPropostaNoFunil()` **não foram alterados** — todos consomem o modelo genérico que `buildPropostaDocModel()` devolve (mesmo formato do fluxo automático), então o modo manual reaproveita os 3 formatos de emissão (Word/PDF consultor/PDF cliente) e o registro no funil de vendas sem nenhuma lógica dedicada nesses pontos.

### 38.5 Limites de escopo (deliberados)

- Sem modo manual pro cliente-da-base — renovação continua só no fluxo de catálogo.
- Sem "Consolidar valores" no modo manual — os itens já são livres/heterogêneos por natureza, não haveria um "plano único" pra consolidar.
- "Claro Monitor" escolhido como categoria não vira badge de benefício nem contabilidade especial — é tratado como qualquer outra linha, ao contrário do fluxo automático (seção 4.3/31) onde Claro Monitor é somado à parte como "Outras ofertas".

### 38.6 Testado

Novo arquivo `test_proposta_manual.js` (90 asserts, 0 falhas), seguindo o mesmo padrão jsdom dos demais testes de proposta (`test_tipo_avulsa.js`/`test_proposta_colapsada.js`):

- Toggle `#propModoManual` ausente e `modoManual` sempre `false` no fluxo cliente-da-base (não-avulsa); editores manuais (`#btnAddItemManual`/`#btnAddSitManual`) também ausentes nesse fluxo.
- Na avulsa: `modoManual` nasce desligado, `itensManuais`/`situacaoAtualManual` nascem vazios, toggle existe, catálogo (accordion `.propGrupoTipo`) e "Consolidar valores" aparecem normalmente antes de ligar o modo manual.
- Ligar o toggle: accordions de catálogo e "Consolidar valores" somem; os dois editores livres e o `<datalist id="dlModoManualSugestoes">` aparecem; hint "Adicione pelo menos um item" aparece com a lista vazia; datalist tem a mesma quantidade de sugestões que `modoManualSugestoes()` retorna.
- Situação atual manual: adicionar linha, editar descrição/qtd/valor, subtotal atualizado no DOM sem re-render, adicionar 2ª linha e removê-la.
- Itens da nova proposta: adicionar 2 linhas (categoria padrão "Outro"), editar categoria/descrição/valor/qtd das duas, subtotal por linha e total da seção atualizados no DOM sem re-render, resumo fixo mostrando o indicador "proposta manual".
- Claro Monitor: selecionar a categoria com descrição vazia preenche `descricao`/`valorUnit` automaticamente; selecionar de novo com descrição/valor já preenchidos manualmente **não sobrescreve** nada.
- `guardModoManualVazio`: com `itensManuais` vazio, os 3 botões de emissão (Word/PDF consultor/PDF cliente) disparam `alert()` mencionando "Nova Proposta" e **não** chamam `generateProposalDocx`/`generateProposalPdfConsultor`/`generateProposalPdfCliente`; com pelo menos 1 item, os 3 chamam normalmente.
- `buildPropostaDocModel()` no modo manual: itens com/sem categoria geram o rótulo `[Categoria] Descrição` correto (inclusive a categoria padrão "Outro", sempre truthy); `desc`/`subtotal` por item; `novaProposta.total` = soma; `consolidado=false`; `valorMonitor=0`; `notaFibra=false`; `atual` = soma da situação atual manual; `situacaoAtual.tipo='tabela'` com itens corretos e nota "Valores informados livremente pelo consultor."; `destaque.valorProposto`/`destaque.reducao` corretos tanto quando a proposta aumenta quanto quando reduz o valor (incluindo o cálculo de `pct`); `beneficios.badges` vazio; `beneficios.extras` com a nota "proposta manual"; `beneficios.temOfertaMovel=true` quando há itens; `subtitulo`/`client` reaproveitando a lógica normal de proposta avulsa.
- Fallback de situação atual vazia: `{tipo:'resumo', linhas:[['Situação atual','Não informada']], nota:''}`, `atual=0`.
- Itens só com espaços em branco e valor zero são filtrados do modelo (tanto na Nova Proposta quanto na Situação Atual).
- Desligar o toggle restaura o fluxo catalogado (accordion e "Consolidar valores" voltam, editores manuais somem) sem quebrar nada.

A cobertura de `buildPropostaDocModel()` no fluxo **não**-manual (cliente-da-base e avulsa sem modo manual) já é extensa em 9 arquivos de teste pré-existentes (`test_analisar_fatura.js`, `test_consolidar_valores.js`, `test_convergencia.js`, `test_funil.js`, `test_incremento_qtd.js`, `test_outras_ofertas.js`, `test_pdf.js`, `test_plano_atual_gb.js`, `test_renovacao_multiplano.js`) — todos reexecutados sem quebras, confirmando que o novo branch `if(proposalState.modoManual)` no início da função não afeta o comportamento existente (é um early-return condicional, o resto da função é idêntico a antes).

Suíte completa (31 arquivos `test_*.js`, incluindo o novo `test_proposta_manual.js`) reexecutada em lote (por causa do limite de 120s por chamada de ferramenta no sandbox, rodada em grupos de 8 arquivos), cada um em cópia isolada com `npm install jsdom`/`npm install xlsx jszip papaparse canvas` + `python3 build_painel.py` frescos: sem quebras novas, só as mesmas falhas pré-existentes de sempre (fixtures `biometria.html`/`campinas.kmz`/`sjrp.kmz`/`ExportacaoProducao18080917.xlsx` ausentes no diretório de teste, arquivos `.ts` de Edge Function ausentes no diretório de teste, e o assert de `test_conversao_vendas.js` dependente da data real do sistema já documentado na seção 36.3) — nenhuma relacionada a este código.

Rebuild (`python3 build_painel.py`) confirmado sem placeholders pendentes.

### 38.7 Fix: formatação ruim na coluna ITEM (25/09/2026)

Pedido do usuário (após ver a primeira proposta manual gerada): *"a formatacao esta ruim no item, corrigir"*.

Causa: `modoManualSugestoes()` usava `offerLabel()`/`convergenciaLabel()` pras opções do `<datalist>` de autocomplete — essas funções embutem o VALOR no nome (ex.: `"12GB — R$ 39,99/linha (Nacional)"`). Ao escolher a sugestão, esse texto virava a `descricao` literal do item, que `buildPropostaDocModel()` prefixa com `[Categoria] ` (seção 38.4) — o rótulo final (`"[Renovação] 12GB — R$ 39,99/linha (Nacional)"`) ficava comprido demais pra coluna ITEM (30% de largura nas tabelas do Word/PDF), quebrava linha de forma feia e ainda duplicava o preço, que já aparece nas colunas DESCRIÇÃO/SUBTOTAL (ex.: `"3× R$ 39,99/un"` / `"R$ 119,97"`).

Fix: `modoManualSugestoes()` agora gera sugestões só com a identidade do plano, sem valor — `"12GB (Nacional)"`, `"Claro Fibra 400MEGA"`, `"Fibra 400MEGA + Claro-pós 12GB"` etc. — o consultor continua digitando o valor unitário no campo próprio, sem duplicação. `offerLabel()`/`convergenciaLabel()` (usadas em todo o resto do sistema, fora do modo manual) não foram tocadas.

Testado: `test_proposta_manual.js` reexecutado (90/90 asserts) — a asserção de quantidade de sugestões (`dlOptions.length === modoManualSugestoes().length`) não depende do conteúdo exato dos textos, então continua válida sem alteração. Rebuild confirmado sem placeholders pendentes.

## 39. Badge com o valor da oferta selecionada, ao lado do seletor (25/09/2026)

Pedido do usuário: *"na montagem da proposta mostrar o valor de cada oferta, somente na proposta que pode ser retirado do item, em tipo de proposta Novo, portabilidade e transferencia, incluir incremento e renovação"*. Esclarecido via pergunta ao usuário (a frase original era ambígua entre mudar o documento gerado ou só a tela): o usuário escolheu **"Mostrar valor nos seletores de oferta (tela)"** — ou seja, é uma melhoria só na TELA de montagem da proposta, não no Word/PDF final (que já mostra o valor normalmente nas colunas de valor).

### 39.1 O que mudou

O `<select>` de oferta já mostrava o valor de cada opção dentro do próprio `<option>` (via `offerLabel()`), mas isso só é visível abrindo o dropdown — o texto da opção escolhida (mostrado fechado) pode truncar em telas estreitas, deixando o consultor sem ver o valor de cara. Adicionado um badge (`<div class="propOfertaValorWrap">` com um `<span class="propOfertaValorBadge">`) logo abaixo de cada seletor de oferta, sempre visível, mostrando "Valor: R$ X,XX/linha" da oferta **atualmente selecionada**. Aparece nos 3 pontos da tela onde existe seletor de oferta:

- **Linha nova/portabilidade/transferência de titularidade** (proposta avulsa) — `.propGrupoOferta`.
- **Renovação das linhas existentes** (cliente da base ou avulsa) — `.propRenovGrupoOferta`.
- **Incremento — linha(s) extra** — `.propIncrementoOferta`.

Nova função auxiliar `ofertaValorBadgeHtml(offer)` (logo após `offerLabel()`): recebe a oferta (ou `null`/`undefined` se nada estiver selecionado) e devolve o HTML do badge, com fallback "—" pra não quebrar quando não há oferta aplicável.

### 39.2 Atualização ao vivo (sem re-render completo)

Cada um dos 3 listeners de `change` do respectivo `<select>` (que já só atualizavam `proposalState` e chamavam `updateProposalPreview()`) passou a também reescrever o `innerHTML` do badge correspondente, na hora, sem disparar `renderProposalBody()` — mesmo espírito de outros campos que editam o estado in-place pra preservar o foco do campo.

**Detalhe importante corrigido durante a implementação**: o `data-idx` do badge (`data-idx="${idx}"`) se repete entre as 3 seções (cada uma começa a contagem em 0) — um `document.querySelector('.propOfertaValorWrap[data-idx="0"]')` pegaria sempre o primeiro badge do documento inteiro, não necessariamente o da seção certa. Por isso os 3 listeners usam `this.nextElementSibling` (o badge é sempre o irmão HTML imediatamente seguinte ao `<select>`, dentro do mesmo `<div>` de campo) em vez de buscar por `data-idx` no documento todo — isso garante que trocar a oferta em uma seção nunca atualiza o badge errado em outra.

Para o seletor de linha (`.propGrupoOferta`), o "pool" de ofertas disponíveis é recalculado por grupo dentro do `.map()` do render (não fica em escopo fora dele) — o listener recalcula com `grupoOfferList(client, proposalState.linhaGrupos[idx].tipo)` usando o tipo atual do grupo. Para renovação e incremento, `renewOffers`/`incOffers` já ficam no escopo da função `renderProposalBody()` e são reaproveitados diretamente.

### 39.3 CSS

Badge simples, cor de destaque verde (fundo `#eafaf1`, borda `#b9e8c9`), só decorativo — não altera layout do formulário, fica abaixo do select ocupando a largura do próprio campo.

### 39.4 Limites de escopo (deliberados)

- Só a tela — nenhuma mudança no Word/PDF/PDF-cliente gerado, nem em `buildPropostaDocModel()` ou nos 3 renderizadores de documento.
- Não aparece em "Outras ofertas" (Claro Monitor/manual) nem no modo manual — esses já usam campos de valor livres/editáveis, não um `<select>` de oferta do book.

### 39.5 Testado

Novo arquivo `test_oferta_valor_badge.js` (16 asserts, 0 falhas):

- Renovação: badge existe, é irmão imediato do select, mostra "Valor: R$..." no render inicial; trocar a oferta selecionada muda o texto do badge (mantendo o formato).
- Incremento: mesma cobertura, após ligar o toggle `#propIncluirIncremento` (a seção só renderiza com o toggle ligado).
- Linha nova (avulsa, tipo "novo"): mesma cobertura.
- `ofertaValorBadgeHtml(null)`/`ofertaValorBadgeHtml(undefined)` devolvem o fallback "—" em vez de quebrar.

Reexecutados sem quebras (relacionados ao fluxo de proposta, que compartilha `renderProposalBody()`/listeners com esta mudança): `test_proposta_manual.js`, `test_outras_ofertas.js`, `test_convergencia.js`, `test_convergencia_preset.js`, `test_incremento_qtd.js`, `test_renovacao_multiplano.js`, `test_tipo_avulsa.js`, `test_proposta_colapsada.js`, `test_consolidar_valores.js`, `test_plano_atual_gb.js`, `test_pdf.js`.

Rebuild (`python3 build_painel.py`) confirmado sem placeholders pendentes.

## 40. Renovação e Incremento como Tipo de proposta na proposta avulsa (25/09/2026)

Pedido do usuário: *"em proposta avulsa em tipo de proposta colocar tambem as opcoes linha nova/portabilidade/titularidade, renovação e incremento"*. Esclarecido via duas perguntas ao usuário:

1. *"O que deve mudar na prática quando o consultor selecionar 'Renovação' ou 'Incremento' logo no formulário inicial?"* → **"Atalho de abertura"**: o select só decide o que abre pré-marcado (a seção correspondente já vem ligada, as outras desligadas); o consultor continua podendo ligar/desligar tudo depois, normalmente.
2. *"Pra um cliente cujo tipo de proposta é 'Renovação' ou 'Incremento', faz sentido considerar ele já cliente Claro (sem pedir operadora, igual à Titularidade) ou pode ser de qualquer operadora?"* → **"Sempre Claro"**: pressupõe que o cliente já tem uma linha/plano Claro (só não está cadastrado na base ainda) — não pede operadora atual, igual à Transferência de titularidade.

### 40.1 O select `#avTipo` ganhou 2 opções

```html
<option value="renovacao">Renovação (cliente já é Claro, ainda não está na base)</option>
<option value="incremento">Incremento (cliente já é Claro, só quer linha(s) extra)</option>
```

Ordem final: Novo, Portabilidade, Transferência de titularidade, Renovação, Incremento. Nenhuma das duas pede operadora atual (`operadoraAtual` fica fixo em `'Claro'`, e é excluído da nota "Operadora atual informada" no resumo da proposta e no PDF/Word, igual à titularidade).

### 40.2 "Renovação" reaproveita o fluxo de renovação do cliente-da-base, não o de linha nova

Esse foi o ponto mais delicado: até aqui, TODA proposta avulsa (Novo/Portabilidade/Titularidade) usava `linhaGrupos` (grupos de aquisição/portabilidade) na primeira seção da tela — não existia, na avulsa, um conceito real de "renovar um plano Claro já existente" (isso só existia pro cliente-da-base, via `renewGrupos`/`renewalOfferList()`/`pickBestRenovacao()`). Como a decisão do usuário foi tratar avulsa-Renovação como "cliente já é Claro", a solução foi fazer esse tipo de proposta avulsa reaproveitar o MESMO mecanismo de `renewGrupos` do cliente-da-base, em vez de inventar um terceiro fluxo.

Nova função helper `usarRenewGruposAvulsa()` (lida a partir de `proposalState`, usada em `renderProposalBody()`/`computeProposal()`/`buildPropostaDocModel()`/`updateProposalPreview()`) e uma constante local equivalente dentro de `openProposal()` (que ainda não tem `proposalState` montado nesse ponto):

```js
function usarRenewGruposAvulsa(){
  return !proposalState.avulsa || proposalState.tipoAvulsa === 'renovacao';
}
```

`true` sempre para cliente-da-base (comportamento de sempre) e para a avulsa quando `tipoAvulsa === 'renovacao'`. Onde esse booleano é `true`, a primeira seção da tela ("Linhas do cliente..."/"Renovação das linhas existentes") passa a usar `renewGrupos`/`renewOffers`/`pickBestRenovacao()`/`pickCheapestRenewal()` (a lógica que já existia, inalterada) em vez de `linhaGrupos`/`grupoOfferList()`. Onde é `false` (Novo/Portabilidade/Titularidade/Incremento), continua exatamente como antes: `linhaGrupos`/`grupoOfferList()`.

Para essas funções de renovação funcionarem sem alteração com um cliente avulsa (que não tem `linhas_voz`, só `linhas_atuais`), o objeto `client` montado no clique de "Gerar proposta" passou a preencher `linhas_voz: linhasAtuais` também (espelhando `linhas_atuais`) — `pickBestRenovacao`/`pickCheapestRenewal`/`renewalOfferList` já leem `client.linhas_voz`.

Pontos ajustados pra essa troca de fonte de dados (todos usando `usarRenewGrupos`/`usarRenewGruposAvulsa()` no lugar de checar só `avulsa`/`!avulsa`):

- `renderProposalBody()`: título da seção (`"Renovação das linhas existentes"` vs `"Linhas do cliente — aquisição / portabilidade"`/`"Transferência de titularidade"`), o corpo (grupos de `renewGrupos` com `.propRenovGrupoOferta` vs grupos de `linhaGrupos` com `.propGrupoOferta`/`.propGrupoTipo`), o texto de rodapé de cada bloco, e os totais (`totalLinhasGrupos`/`totalLinhasRenov`).
- `computeProposal()`: de onde vem `baseGrupos`/`baseValor` (de `renewGrupos`, com `tipo:'renovacao'` fixo — reaproveita o rótulo "Renovação" que já existia em `rotulosBaseGrupo`/`rotulosGrupo`) e o texto do "mantém o plano atual, sem alteração" quando a seção está desligada.
- `buildPropostaDocModel()`: os 2 mapas `subtitulosAvulsa` (modo normal e modo manual) ganharam entradas `renovacao`/`incremento`; o fallback de "Linha base não incluída"/"Plano atual mantido" no item da Nova Proposta passou a usar `usarRenewGruposAvulsa()`.
- `updateProposalPreview()`: `rotulosTipoAvulsa` (badge "proposta avulsa — ...") ganhou `renovacao: 'renovação de plano Claro'` e `incremento: 'incremento de linha(s)'`; a exclusão da nota "Operadora atual informada" passou a cobrir também `renovacao`/`incremento` (não só `titularidade`); o texto "sem alteração" passou a usar `usarRenewGruposAvulsa()`.
- `openProposal()`: `linhaGrupos` só é pré-populado quando `avulsa && !usarRenewGrupos` (ou seja, não é montado à toa pra `tipoAvulsa==='renovacao'`, já que essa seção nunca vai usá-lo); `renewGrupos`/`renewDefault` passam a ser calculados quando `usarRenewGrupos` é `true` (em vez de só `!avulsa`).

**Deliberadamente fora de escopo**: a "meta de 10%" (badge de comissão do cliente-da-base, `renewDeltaPct`) continua restrita a `!proposalState.avulsa` — avulsa-Renovação não ganhou esse conceito, já que o usuário só pediu o atalho de abertura, não a regra de comissão completa (ver item pendente #253 do backlog, não relacionado a este pedido).

### 40.3 "Incremento" é mais simples — não precisa de dado novo

`tipoAvulsa === 'incremento'` não muda a FONTE de dados de nenhuma seção — ele só muda os valores **iniciais** dos dois toggles em `openProposal()`:

```js
const incluirRenovacao = !(avulsa && tipoAvulsa === 'incremento'); // só nasce desligado no atalho "Incremento"
const incluirIncremento = avulsa && tipoAvulsa === 'incremento';   // só nasce ligado no atalho "Incremento"
```

Ou seja: escolher "Incremento" no formulário inicial já abre a proposta com a seção "Linha nova/Portabilidade/Titularidade" (`linhaGrupos`) FECHADA e a seção "Incremento — linha(s) extra" ABERTA, com uma oferta de incremento pré-selecionada (via `pickIncrementoLine(client, false)`, já existente). O consultor pode ligar a seção de linha base manualmente depois, se quiser — nesse caso ela some pro fluxo normal de `linhaGrupos` (tipo "aquisição" por padrão), já que `usarRenewGrupos` é `false` pra `tipoAvulsa==='incremento'`.

### 40.4 Testado

`test_tipo_avulsa.js` (34 asserts, era 10 antes desta mudança):

- Combobox agora tem 5 opções, na ordem novo/portabilidade/titularidade/renovacao/incremento.
- **Renovação**: campo operadora escondido; `operadoraAtual` fixo em `'Claro'`; `incluirRenovacao` nasce `true` (atalho de abertura); `incluirIncremento` nasce `false`; `renewGrupos` populado (reaproveitando o fluxo do cliente-da-base); `.propRenovGrupoOferta` aparece na tela e `.propGrupoOferta` NÃO aparece; título da seção vira "Renovação das linhas existentes".
- **Incremento**: campo operadora escondido; `operadoraAtual` fixo em `'Claro'`; `incluirRenovacao` nasce `false` (atalho de abertura); `incluirIncremento` nasce `true`; select de oferta de incremento já aparece na tela sem precisar ligar o toggle manualmente.

Reexecutados sem quebras (fluxo de proposta, que compartilha `renderProposalBody()`/`computeProposal()`/`buildPropostaDocModel()`/`updateProposalPreview()` com esta mudança): `test_proposta_colapsada.js`, `test_renovacao_multiplano.js`, `test_incremento_qtd.js`, `test_consolidar_valores.js`, `test_proposta_manual.js`, `test_outras_ofertas.js`, `test_convergencia.js`, `test_convergencia_preset.js`, `test_plano_atual_gb.js`, `test_pdf.js`, `test_oferta_valor_badge.js`, `test_funil.js`.

Rebuild (`python3 build_painel.py`) confirmado sem placeholders pendentes.

## 41. Mensagem de apresentação via WhatsApp na tela de proposta (27/09/2026)

Pedido do usuário: *"em gerar proposta, seja na analise de fatura ou na proposta avulsa deixar a opção do consultor enviar uma mensagem para o cliente pelo whatsapp se apresentando, para isso crie divesas mensagens persinalizadas de apresentação que sejam editaveis e crie um link onde o consultor clique em um botao chamado 'Gerar Mensagem' e automaticamente uma mensagem padrão se apresentando como o novo gestor da carteira abrira automaticamente no whatsapp web do consultor com o numero e a mensagem, para isso terá um 'formulário' do qual o poderá ser utilizado um número da nossa base de clientes ou será digitado manualmente, ou seja, no formulário terá o numero e abaixo a mensagem padrão, do qual poderá ser editada pelo consultor. caso tenha dúvidas, me pergunte."*

Esclarecido via três perguntas ao usuário:

1. *"Onde deve ficar o botão 'Gerar Mensagem'?"* → **"Dentro da tela de proposta"**: junto dos botões de emissão (Word/PDF/PDF cliente), disponível em qualquer fluxo que abre essa tela (avulsa, Analisar Fatura, cliente da base) — sem precisar gerar o documento antes.
2. *"Como o consultor escolhe entre as mensagens personalizadas?"* → **"Dropdown de modelos"**: um seletor com modelos prontos; escolher um preenche o textarea editável (o consultor pode alterar à vontade depois).
3. *"De onde vem o número de WhatsApp?"* → **"Auto-preencher quando existir"**: para cliente da base, auto-preenche a partir de `telefone_contato`/`tel1`/`tel2` (com um seletor quando há mais de um cadastrado); para avulsa/Analisar Fatura (sem campo de telefone hoje), o campo nasce só com o DDD informado. Sempre editável em qualquer caso.

### 41.1 Onde vive: nova seção dentro de `renderProposalBody()`

A seção "Mensagem de apresentação (WhatsApp)" é um `<details class="propSection">` renderizado por `renderWhatsAppApresentacaoHtml(client)`, chamado logo após os 3 botões de emissão (Word/PDF/PDF cliente) — mesmo ponto do template para os três fluxos (avulsa, Analisar Fatura, cliente da base), já que todos passam por `renderProposalBody()`. Não depende de nenhum estado de `proposalState` além do próprio `client` e do consultor logado — é uma ação client-side pura, sem persistência: não grava nada no Supabase, não mexe no funil (`registrarPropostaNoFunil()`), e pode ser usada mesmo sem gerar/baixar a proposta antes.

### 41.2 Modelos de mensagem (dropdown)

`WHATSAPP_TEMPLATES` — array com 4 modelos (`formal`, `direto`, `proximidade`, `casual`), cada um com um texto usando os placeholders `{{consultor}}` e `{{cliente}}`. `whatsappPreencherTemplate(texto, client)` substitui `{{consultor}}` pelo nome do consultor logado (`proposalState.vendedorNome || currentUser.nome`, com fallback genérico "consultor(a) da Apex") e `{{cliente}}` pela razão social do cliente. O textarea `#propWhatsMensagem` já nasce preenchido com o 1º modelo (`formal`); trocar o `<select id="propWhatsTemplate">` substitui o conteúdo do textarea pelo texto do modelo escolhido (já com os placeholders resolvidos) — o consultor pode editar livremente depois, inclusive depois de trocar de modelo.

### 41.3 Número de WhatsApp: auto-preenchimento condicional

`whatsappNumerosDisponiveis(client)` lê `telefone_contato`/`tel1`/`tel2` do cliente (só os que existem e não são vazios) e devolve uma lista de `{label, valor}`. Cliente avulsa/Analisar Fatura não tem esses campos preenchidos (ficam `''`), então a lista vem vazia nesses casos.

- **0 números disponíveis** (avulsa/Analisar Fatura): sem seletor; `#propWhatsNumero` nasce só com o DDD do cliente (`client.ddd`).
- **1 número disponível** (base, comum): sem seletor; `#propWhatsNumero` já nasce com esse número.
- **2+ números disponíveis** (base, quando há mais de um telefone cadastrado): aparece um `<select id="propWhatsNumeroSelect">` com cada número rotulado (ex: "Telefone 1: ...") mais a opção "Digitar outro número" (valor vazio); trocar o seletor atualiza `#propWhatsNumero`, e escolher "Digitar outro número" limpa o campo pro consultor digitar manualmente.

Em todos os casos, `#propWhatsNumero` é um `<input>` de texto comum — sempre editável, independente de ter sido auto-preenchido ou não.

### 41.4 Botão "Gerar Mensagem" e normalização do número

`whatsappNumeroParaLink(numeroDigitado)` limpa tudo que não é dígito, exige pelo menos 10 dígitos (DDD + 8 do número) e garante o prefixo `55` (adiciona se não vier). Retorna `null` quando o número é curto demais/vazio — nesse caso o clique em `#btnGerarMensagemWhats` mostra o erro em `#propWhatsErr` ("Informe um número válido, com DDD...") sem abrir nada. Mensagem vazia também bloqueia com erro próprio.

Com número e mensagem válidos, o clique monta `https://wa.me/<numero-normalizado>?text=<mensagem-url-encoded>` e abre em nova aba (`window.open(url, '_blank')`) — no navegador do consultor, isso abre o WhatsApp Web (ou tenta abrir o app, no celular) já com o número e a mensagem preenchidos, pronto pra enviar.

### 41.5 Testado

Novo arquivo `test_whatsapp_apresentacao.js` (26 asserts, 0 falhas):

- Cliente da base com 1 número cadastrado: sem seletor, campo auto-preenchido, mensagem inicial já traz nome do consultor e razão social do cliente.
- Cliente da base com 2+ números cadastrados: seletor aparece; trocar o seletor atualiza o campo; "Digitar outro número" limpa o campo.
- Cliente avulsa (sem telefone cadastrado): sem seletor; campo nasce só com o DDD; troca de modelo no dropdown também substitui os placeholders corretamente.
- Clique em "Gerar Mensagem" com número inválido/curto: mostra erro, não chama `window.open`.
- Clique com número e mensagem válidos: chama `window.open` uma vez, com a URL `https://wa.me/55<DDD+numero>?text=<mensagem>` correta.
- `whatsappNumeroParaLink()`: normaliza número sem 55 (adiciona), mantém número que já vem com 55, aceita número formatado (parênteses/traço/espaço), rejeita número curto demais e string vazia (retorna `null`).

Reexecutados sem quebras (fluxo de proposta, que compartilha `renderProposalBody()`/listeners com esta mudança): `test_tipo_avulsa.js`, `test_oferta_valor_badge.js`.

Rebuild (`python3 build_painel.py`) confirmado sem placeholders pendentes.

## 42. Menu lateral (sidebar) no lugar do menu horizontal (27/09/2026)

> **28/09/2026 — substituído pelo menu lateral do redesign "Sinal de Ápice" (seção 44).** Os grupos (Visão geral / Vendas / Ferramentas / Administração) foram mantidos; a gaveta com botão hambúrguer no celular saiu (no celular o menu fica só com ícones). O conteúdo abaixo fica como histórico.

Pedido do usuário: *"havia uma versao do painel de dash em que as abas estavam em um menu na esquerda, efetuar a alteração deixando mais amigavel e usual, usar a melhores praticas de mercado"*. Sem necessidade de perguntas de esclarecimento — pedido claro (levar o menu principal do topo, horizontal, de volta pra esquerda, vertical) com liberdade de decisão de UX ("melhores práticas de mercado"), decisões abaixo tomadas com base em padrões comuns de dashboards (Linear, Vercel, Stripe, GitHub): sidebar fixa + agrupamento por contexto + item ativo destacado + comportamento de gaveta em mobile.

### 42.1 O que mudou

O `<nav>` que ficava no topo do app (`nav.tabs`, uma fileira horizontal de botões, com scroll lateral quando não cabia tudo) virou uma coluna fixa à esquerda (`nav.sidebar`), abaixo do topbar. Nenhuma mudança na lógica de troca de aba em si: continua sendo `data-tab` no botão + `.panel.active` na section correspondente — só mudou o contêiner e o CSS visual. O `id="tabsNav"` do `<nav>` foi mantido (só a classe virou `sidebar` em vez de `tabs`), então o listener de clique (`document.getElementById('tabsNav').addEventListener('click', ...)`) não precisou de nenhuma mudança de lógica, só o seletor de "remover .active de todos os botões" trocou de `nav.tabs button` pra `nav.sidebar button`.

### 42.2 Estrutura nova

- `header.topbar`: agora com altura fixa (`--header-h: 60px`) e `position:sticky;top:0` — fica sempre visível ao rolar a página. Ganhou um botão hamburguer (`#btnNavToggle`) à esquerda da logo, escondido em telas largas (só aparece em `<=960px`, ver 42.4).
- `.appShell`: novo contêiner flex que envolve a sidebar e o `<main>`, lado a lado.
- `nav.sidebar` (`#tabsNav`): fixa à esquerda, 232px de largura, `position:sticky` logo abaixo do topbar (fica visível enquanto o conteúdo do `<main>` rola). Os botões continuam com o mesmo ícone (svg) + texto de antes, só que empilhados verticalmente em vez de em fileira.
- Os itens da sidebar agora são agrupados sob rótulos não-clicáveis (`.navGroupLabel`), pra facilitar a leitura visual — critério de agrupamento (nenhuma mudança de comportamento, só organização visual):
  - **Visão geral**: Dashboard, Digital
  - **Vendas**: Buscar Clientes, Cobertura, Gerar Proposta, Funil
  - **Ferramentas**: Biometria
  - **Administração**: Upload Base, Upload Dash, Usuários, Fechamento
- Item ativo: fundo rosa claro + barra vertical na cor de destaque à esquerda do botão (`border-left`), em vez do antigo "pill" vermelho preenchido — mais parecido com o padrão visual de sidebars de mercado (item ativo se destaca sem "gritar" tanto quanto um botão cheio).

### 42.3 O que NÃO mudou

- A largura do `<main>` (`main`/`main.mainWide`) e a regra de "Dashboard de Produção fica mais largo" continuam idênticas — só que agora o `<main>` é o segundo filho do `.appShell` (ao lado da sidebar) em vez de vir sozinho, embaixo do nav.
- Todos os `id`s dos botões (`tabBtnProducao`, `tabBtnConversao` etc.) e a lógica de mostrar/esconder por perfil (`style="display:none"` nos que são condicionais) continuam exatamente iguais.
- O `.footNote` no rodapé do app continua fora do `.appShell` (largura cheia, embaixo de tudo).

### 42.4 Responsivo: gaveta (drawer) em telas estreitas

Em telas `<=960px` (tablet/celular), a sidebar deixa de ficar sempre visível: some da tela (`transform:translateX(-100%)`) e vira uma gaveta que desliza por cima do conteúdo quando aberta. O botão hamburguer no topbar (`#btnNavToggle`, só visível nesse breakpoint) abre/fecha; um véu escurecido (`#sidebarScrim`) cobre o resto da tela enquanto a gaveta está aberta.

Comportamento implementado em JS (funções `abrirSidebarMobile()`/`fecharSidebarMobile()`):
- Clique no hamburguer: abre se estiver fechada, fecha se estiver aberta (`aria-expanded` atualizado também, pra acessibilidade).
- Clique no véu (`#sidebarScrim`): fecha a gaveta.
- Tecla Esc: fecha a gaveta.
- Escolher qualquer aba (clique em qualquer botão `data-tab`): fecha a gaveta automaticamente — evita o usuário ter que fechar manualmente depois de navegar, comportamento padrão em drawers de dashboards mobile.

Em telas largas (`>960px`) esses elementos (hamburguer, véu) ficam ocultos via CSS e a sidebar é sempre visível, fixa — as funções de abrir/fechar continuam existindo mas não têm efeito visual perceptível (a classe `.open` não muda nada quando a media query não está ativa).

### 42.5 Testado

Novo arquivo `test_sidebar_nav.js` (24 asserts, 0 falhas):

- Estrutura: `.appShell`, `nav.sidebar` (com o id `tabsNav` preservado), `#sidebarScrim`, `#btnNavToggle` e pelo menos 4 `.navGroupLabel` presentes.
- Troca de aba continua funcionando exatamente como antes (mesma lógica `data-tab`/`.panel.active`) — clicar num botão marca ele como ativo, desmarca o anterior, e troca o painel visível.
- Gaveta mobile: abrir/fechar via hamburguer (com `aria-expanded` correto), fechar clicando no véu, fechar com Esc, e fechar automaticamente ao escolher qualquer aba.

Reexecutada a suíte completa de testes jsdom (28 arquivos) sem nenhuma quebra causada por esta mudança — as únicas falhas encontradas foram pré-existentes e não relacionadas: `test_cobertura.js` e `test_dashboard_producao.js` dependem de fixtures externos (`campinas.kmz`, planilha de exemplo) ausentes neste ambiente; `test_conversao_vendas.js` teve 1 assert sensível à data atual do sistema (comparação "este mês" perto da virada de mês), sem relação com a sidebar.

Rebuild (`python3 build_painel.py`) confirmado sem placeholders pendentes.

## 43. Notificar clientes em lote (WhatsApp) na tela de proposta avulsa (27/09/2026)

Pedido do usuário (com uma captura de tela da tela "Gerar Proposta" avulsa, mostrando o card "Analisar Fatura"): *"nesta tela dar a opção também de enviar mensagens em lote somente notificando o cliente pelo whatsapp da gestão da conta dele, ou seja, inserir o número do whatsapp do cliente e o nome, sugerir mensagem aleatoria conforme modelos com a opcao de escolha para cada número, deixar no maximo 10 numeros e alertar para o risco de banimento no whatsapp."*

Esclarecido com uma pergunta ao usuário sobre como o consultor deveria efetivamente disparar as mensagens da lista: "Botão por número" (cada contato tem seu próprio botão "Enviar", disparo um de cada vez) vs. "Um botão único abre tudo" (abre as até 10 conversas do WhatsApp de uma vez). O usuário escolheu **"Botão por número (Recomendado)"** — justamente a opção que reduz o risco de banimento, já que abrir várias conversas do WhatsApp de forma automatizada e em sequência rápida é o padrão que o WhatsApp associa a disparo em massa (spam). Por isso o recurso **não tem** um botão "enviar todos": cada linha só é disparada quando o consultor clica no "Enviar" daquela linha, no próprio ritmo dele.

### 43.1 Onde fica

Na tela de proposta avulsa ("Gerar Proposta" → avulsa), logo abaixo do card "Analisar Fatura", um novo card "Notificar clientes (WhatsApp em lote)" com um botão "Notificar em lote" que abre um modal (`#whatsLoteOverlay`).

### 43.2 O modal

- Aviso de risco de banimento (`.whatsLoteWarning`) sempre visível no topo do modal. Ajustado (27/09/2026, pedido do usuário: "mais simples e bem menor, eles ja sabem, é só um alerta") pra uma linha curta ("⚠️ Envie um contato de cada vez, no seu ritmo — várias mensagens seguidas podem banir seu número"), em vez do texto original mais longo explicando o motivo — o consultor já sabe do risco, só precisa do lembrete rápido.
- Nasce com 1 linha vazia; botão "+ Adicionar número" acrescenta linhas até o teto de **10** (`WHATSLOTE_MAX`) — o próprio botão some quando o limite é atingido, e um contador ("N de 10 números") mostra o progresso.
- Cada linha (`.whatsLoteRow`) tem: campo de nome do cliente, campo de número (com DDD), dropdown de modelo de mensagem (reaproveita os mesmos 4 `WHATSAPP_TEMPLATES` do botão "Gerar Mensagem" de cliente único, §41) e um campo de mensagem editável — já preenchido, ao criar a linha, com um modelo **sorteado aleatoriamente** entre os 4 (pedido do usuário: "sugerir mensagem aleatoria conforme modelos"), com o nome do consultor logado já substituído via `whatsappPreencherTemplate()`.
- Trocar o modelo no dropdown de uma linha recalcula **só a mensagem daquela linha** (usando o nome digitado nela pro placeholder `{{cliente}}`) — não afeta as outras linhas. Editar o nome ou o número depois **não** reescreve retroativamente uma mensagem já preenchida (o consultor pode ter editado a mensagem à mão) — só uma nova troca de modelo recalcula.
- Cada linha tem seu próprio botão "Remover" (tira só aquela linha, reindexando as demais) e seu próprio botão "Enviar".
- Campo de mensagem ampliado (27/09/2026, pedido do usuário: "campo da mensagem editavel bem maior para melhor visualização e edição") — de 3 pra 7 linhas de altura (`rows="7"`), largura total do card, redimensionável verticalmente pelo consultor (`resize:vertical`) e fonte um pouco maior (13.5px) — facilita revisar/editar mensagens mais longas sem precisar rolar dentro de uma caixa pequena.
- "Enviar" de uma linha: valida o número via `whatsappNumeroParaLink()` (mesma normalização do §41 — 55+DDD+número, mínimo 10 dígitos) e a mensagem (não pode estar vazia); número inválido ou mensagem vazia mostra um erro **só naquela linha** (`.wLoteErr`), sem abrir nada; com número e mensagem válidos, abre `https://wa.me/<numero>?text=<mensagem>` numa nova aba — exatamente como o botão "Gerar Mensagem" de cliente único (§41), só que aplicado por linha da lista.

### 43.3 Bug corrigido logo após o primeiro deploy: modal não abria em produção

Relato do usuário: *"nao abriu o modal ao clicar no botao notificar cliente"*. Reproduzido direto no site publicado (apexsmart.com.br) via console do navegador: clicar em "Notificar em lote" **sem antes ter gerado/aberto uma proposta** disparava `TypeError: Cannot read properties of null (reading 'vendedorNome')` dentro de `whatsappPreencherTemplate()`, que lia `proposalState.vendedorNome` sem checar `null` — e `proposalState` só é populado dentro de `openProposal()` (fluxo de proposta), enquanto o card "Notificar clientes" é **estático** na tela avulsa e não depende de ter aberto uma proposta antes. Como o teste original (`test_whatsapp_lote.js`) chamava `openProposal()` antes de clicar no botão — sem perceber que isso mascarava justamente esse caminho —, os 30 asserts passaram no jsdom mas o bug só apareceu em produção, no caminho real do usuário (entrar na aba e clicar direto, sem gerar proposta primeiro).

Corrigido com uma guarda simples em `whatsappPreencherTemplate()`: `(proposalState && proposalState.vendedorNome) || ...` em vez de `proposalState.vendedorNome || ...`. O teste foi reescrito pra **não** chamar `openProposal()` antes (reproduzindo o caminho real) e ganhou um assert explícito conferindo que `proposalState` começa `null` — pra esse regressão específica não voltar a passar despercebida.

### 43.4 Testado

Novo arquivo `test_whatsapp_lote.js` (31 asserts, 0 falhas — incluindo o assert de `proposalState === null` do 43.3):

- Card e modal existem na tela de proposta avulsa; aviso de banimento sempre presente.
- Modal nasce com 1 linha, mensagem já preenchida com o nome do consultor logado.
- "+ Adicionar número" soma linhas até 10; botão some no limite; clique extra além do limite não cria uma 11ª linha; remover volta a mostrar o botão.
- Trocar o modelo de uma linha recalcula só a mensagem daquela linha (nome digitado nela incluído), sem alterar a mensagem de outra linha.
- Editar nome/número depois de a mensagem já estar preenchida não reescreve a mensagem retroativamente.
- "Remover" tira a linha certa (a outra permanece intacta).
- "Enviar" com número inválido mostra erro só naquela linha, sem chamar `window.open`.
- "Enviar" com número e mensagem válidos chama `window.open` uma vez, com a URL `wa.me` (55+DDD+número) e a mensagem (url-encoded) corretas; o erro da linha some depois de um envio válido.

Reexecutados sem quebras (mesma tela/listeners compartilhados): `test_whatsapp_apresentacao.js` (26 asserts), `test_tipo_avulsa.js`, `test_oferta_valor_badge.js`.

Rebuild (`python3 build_painel.py`) confirmado sem placeholders pendentes. Bug do 43.3 verificado corrigido também direto no site publicado (console do navegador, clicando no botão sem ter aberto proposta antes).

## 44. Redesign do painel na identidade "Sinal de Ápice" + remoção da aba Cobertura (25/09/2026)

Pedido do Rafael: "estamos nos tornando uma empresa grande… precisamos tornar esse CRM um CRM profissional". Spec: `docs/superpowers/specs/2026-09-25-redesign-crm-painel-design.md`; plano: `docs/superpowers/plans/2026-09-25-redesign-crm-painel.md`.

### 44.1 O que mudou

- **Aba "Cobertura" removida** (não estava sendo usada) — ver seção 12. Continuam a checagem de CEP dentro da proposta e o upload de KMZ/chave do Google na Base de Dados.
- **Menu lateral bordô** no lugar das abas no topo: logo, abas com ícone, usuário e "Sair" no rodapé, triângulo do ápice ao fundo, indicador vermelho que desliza até a aba ativa. Dá pra recolher (lembra a escolha no navegador). A visibilidade das abas por perfil (seção 2) não mudou.
- **Cabeçalho de página** com título condensado, subtítulo e a faixa de sinal.
- **Sistema visual novo** substituiu todo o CSS antigo: só as cores do manual (+ verde de "ganho", única exceção, aprovada em 25/09), Barlow Condensed nos títulos e Barlow no texto, KPIs em "ficha técnica" (borda grafite, cruzes "+" vermelhas nos cantos, número grande em vermelho; KPI neutro em grafite).
- **Animações nível "Marcante"**: carregador com o triângulo da Apex e a faixa de sinal (entrada no sistema, uploads de base/NeoCRM/KMZ, sincronização de leads, geração da proposta em Word), esqueletos enquanto os dados chegam, entrada em cascata, números contando até o valor, gráficos crescendo, modais animados, avisos no canto da tela (substituíram os `alert()` — exceto o aviso de "uso monitorado" da busca, que continua bloqueante de propósito), no celular o menu fica só com ícones, e no Dashboard de Produção/Modo TV os números pulsam quando mudam.
- Quem desativa animações no Windows vê tudo sem movimento.

### 44.2 Garantias

- Nenhuma regra de negócio mudou; IDs e classes lidos pelo código e pelos testes foram preservados.
- A contagem animada sempre termina com o texto exato do número (o valor real nunca é alterado).
- `ApexMotion` fica desligado nos testes automáticos (jsdom) — por isso os testes continuam lendo o HTML final. Nesse modo os avisos voltam a ser `alert()`.
- Suíte (28/09, já com os testes do Anderson): 38 arquivos — 36 passando e 2 pulados nesta máquina (sem as planilhas reais); o `run_tests.sh` mostra os pulados à parte. A checagem de CEP dentro da proposta tem teste próprio (`test_cobertura_proposta.js`), que não depende de planilha. Os que dependem de planilhas reais fora do git (`campinas.kmz`, `ExportacaoProducao18080917.xlsx`) são pulados com aviso quando o arquivo não está na máquina.

### 44.3 Ferramentas novas

- `crm/run_tests.sh` — build + todos os testes (`NODE_PATH` apontando pro `node_modules` se ele estiver em outra pasta).
- `crm/dashboard_tpl.py extrair|empacotar` — editar o template do Dashboard de Produção (fica em base64 dentro do `_template.html`).
- `node crm/demo_local.js` — gera `crm/demo_local.html`, o painel com dados fictícios e Supabase falso, só local (nunca publicado), para revisar o visual sem login.

## 45. Versões publicadas fora do repositório, junções e regras para não perder o design (28/09/2026)

### 45.1 O que aconteceu

Entre 25 e 27/09 o painel foi publicado várias vezes a partir de cópias anteriores ao redesign (seção 44), e em todas o visual novo sumiu do ar — o arquivo publicado substitui o anterior inteiro, com o design junto. Cada vez, as novidades publicadas foram juntadas ao redesign (merge de três vias, sempre usando como base a versão de onde a alteração partiu):

- 25/09 15:18 — modo manual da proposta, paginação de 1000 linhas, ranking por receita (seções 36–38).
- 25/09 20:08–21:20 — badge com o valor da oferta, Renovação/Incremento na avulsa, sugestões do modo manual sem preço (seções 39–40).
- 27–28/09 — mensagem de apresentação e notificação em lote pelo WhatsApp (seções 41 e 43) e o menu lateral da seção 42 (substituído pelo do redesign, mantendo os grupos).

Nas junções, o que é regra de negócio de cada lado foi mantido integralmente; o único ponto em que um lado venceu o outro foi o visual (menu e estilos), que seguem o manual "Sinal de Ápice". Os estilos novos das telas do WhatsApp foram refeitos com as cores do manual.

### 45.2 Regras para qualquer alteração (valem para pessoas e para o Claude)

Estão também no arquivo `CLAUDE.md` na raiz do repositório, que o Claude lê automaticamente:

1. Sempre partir da versão atual do repositório (`git pull`) — nunca de uma cópia antiga.
2. Não alterar o sistema visual (bloco `<style>` "SISTEMA VISUAL SINAL DE ÁPICE", menu lateral, cabeçalho de página, `ApexMotion`). Telas novas reaproveitam as classes e as variáveis de cor existentes.
3. Rodar `bash run_tests.sh` antes de publicar; tudo tem que passar.
4. Antes de publicar, comparar com o que está no ar; se o do ar tiver algo que o repositório não tem, juntar antes.

### 45.3 Segurança (28/09/2026)

O repositório é **público**. Foram removidos a senha do SFTP (`deploy_biometria_v2.py`), a base de clientes (`base_clientes.*`), leads com nome e CPF/CNPJ, endereços de leads e a fatura real de um cliente usada como exemplo. O `.gitignore` impede que voltem. Eles continuam no histórico do git — **a senha do SFTP precisa ser trocada no Hostinger**. Credenciais nunca devem ser escritas em arquivos do repositório.

## 46. Notificar clientes por e-mail (em lote), com conexão do e-mail Hostinger por usuário (28/09/2026)

Pedido do usuário, com uma captura de tela de um e-mail-modelo de outra operadora (assunto "novo gerente responsável", botão de WhatsApp e assinatura em cartão escuro): *"preciso que abaixo da sessao de envio de mensagem para whatsapp crie uma opcao agora por email e deixe a opcao de cada usuário conectar o seu email do hostinger com a plataforma e façoa o envio automatico. utilize o modelo anexo mas com o padrão da Claro e da APEX para que possa ser disparado por e-mail."*

Esclarecido com duas perguntas:
- Como o disparo em lote deveria funcionar: **"Um botão único envia todos"** (diferente do WhatsApp em lote, §43, que é um botão por linha) — porque o risco de banimento por disparo automatizado em sequência é um problema específico do WhatsApp; e-mail não carrega esse mesmo risco.
- Onde ficaria a tela de conectar o e-mail: **"Nova aba 'Configurações'"** no menu lateral (não dentro do menu do usuário logado).

### 46.1 Aba "Configurações"

Nova aba no grupo "Ferramentas" do menu lateral, logo depois de "Biometria" (`data-tab="config"`). O consultor informa seu e-mail Hostinger, a senha do e-mail (senha de aplicativo/conta, não a senha do painel Claro/Apex), nome de exibição e telefone opcionais. Ao salvar, os dados vão para a tabela `user_email_config` (uma linha por usuário, RLS restrita ao próprio dono — nem Admin enxerga a senha salva de outro consultor). Reabrir a senha em branco e salvar de novo **mantém** a senha já salva (só é sobrescrita se o consultor digitar uma nova) — assim ele pode atualizar só o nome de exibição sem redigitar a senha.

### 46.2 Notificar clientes por e-mail (em lote)

Na tela de proposta avulsa, logo abaixo do card de notificação por WhatsApp (§43), um novo card "Notificar clientes por e-mail (em lote)" abre um modal com: assunto e corpo pré-preenchidos com um modelo padrão (no tom do modelo enviado pelo usuário, adaptado para a identidade Claro/Apex, com `{{cliente}}` e o nome do consultor logado já resolvido no corpo), até 10 linhas de destinatário (nome + e-mail, mesmo padrão visual do WhatsApp em lote) e um único botão **"Enviar para todos"**.

Se o consultor ainda não conectou o e-mail em Configurações, o modal mostra um aviso e desabilita o botão de envio, com um link direto para a aba Configurações. Com e-mail conectado, "Enviar para todos" valida que todo destinatário tem e-mail em formato válido, monta o HTML final (parágrafos do corpo + cartão de assinatura escuro com nome, cargo, telefone/e-mail do consultor e os logos Apex/Claro, reaproveitando `getApexLogoSrc()`/`getClaroLogoSrc()`) e chama a Edge Function `send-email-lote` uma única vez, passando a lista de destinatários, assunto, corpo em HTML e o nome do consultor. O resultado (sucesso/erro) de cada destinatário é exibido no modal.

### 46.3 Arquitetura (envio sempre pelo servidor, nunca pelo navegador)

- **Tabela `user_email_config`** (seção 11 do `supabase_schema.sql`): `user_id` (chave primária, referencia `profiles`), `email`, `smtp_pass`, `nome_exibicao`, `telefone`, `smtp_host` (padrão `smtp.hostinger.com`), `smtp_port` (padrão 465), `ativo`. RLS: só o próprio dono lê/escreve/apaga a própria linha — sem exceção para admin/supervisor, já que a coluna guarda a senha do e-mail do consultor.
- **Edge Function `send-email-lote`** (`edge_function_send_email_lote.ts`): confere o JWT de quem chamou, busca a config SMTP **daquele** usuário (nunca de outro), substitui `{{cliente}}` por destinatário no assunto e no corpo, e envia via SMTP Hostinger (porta 465, TLS, biblioteca `denomailer`). Limite de 10 destinatários por chamada, replicando o teto do modal.
- O e-mail é sempre disparado no servidor (Edge Function) — a senha do e-mail do consultor nunca trafega para além da chamada de login em Configurações e nunca fica acessível no navegador depois de salva (o campo de senha some do formulário; reabrir a tela nunca reexibe a senha salva).

### 46.4 Publicação pendente (fora do alcance direto do Claude nesta sessão)

A tentativa de aplicar a migração SQL diretamente no projeto Supabase ("apex") foi bloqueada pela política de modo automático desta sessão ("Production Deploy") — o mesmo já acontece com o deploy direto de Edge Functions neste projeto. Por isso, como em todas as Edge Functions anteriores deste projeto, a entrega são os arquivos prontos para o usuário aplicar:

1. Rodar o SQL da seção "11) CONFIGURAÇÃO DE E-MAIL POR USUÁRIO" em `supabase_schema.sql` (Supabase > SQL Editor > New query > Run) — é seguro rodar o arquivo inteiro de novo, mesmo já tendo rodado versões anteriores.
2. Publicar a Edge Function `send-email-lote` (Supabase > Edge Functions > Deploy a new function > colar o conteúdo de `edge_function_send_email_lote.ts`).

**Importante, separado desta funcionalidade:** o repositório é público desde a seção 45.3, e a senha do SFTP usada em `deploy_biometria_v2.py` continua no histórico do git — ela ainda precisa ser trocada no Hostinger pelo usuário.

### 46.5 Testado

Novo arquivo `test_email_lote.js` (43 asserts, 0 falhas): aba Configurações existe e carrega o status "não conectou" quando não há linha salva; salvar sem senha na primeira conexão dá erro sem chamar upsert; salvar com e-mail+senha válidos faz upsert em `user_email_config` e o status passa a "Conectado" (senha limpa do campo depois); abrir o modal de e-mail em lote sem conta conectada mostra aviso e desabilita "Enviar para todos"; com conta conectada, o modal nasce com 1 linha e assunto/corpo padrão (corpo já traz o nome do consultor logado); "+ Adicionar destinatário" soma linhas até o teto de 10 e o botão some no limite; remover linhas devolve ao teto; "Enviar para todos" valida destinatário obrigatório e formato de e-mail antes de chamar a function; com dados válidos, chama `sb.functions.invoke('send-email-lote', ...)` uma única vez com o payload esperado (destinatários, assunto, corpoHtml, nomeConsultor) e exibe o resultado por destinatário.

Reexecutados sem quebras: `test_whatsapp_lote.js` (31 asserts), `test_tipo_avulsa.js`, `test_redesign_shell.js` (39 asserts). `test_reorganizacao_abas.js` foi atualizado para incluir "config" na lista esperada da ordem das abas (a aba nova ficou no grupo Ferramentas, logo depois de Biometria) — 33 asserts, 0 falhas depois do ajuste.

### 46.6 Ajustes pós-publicação: logos, botão de WhatsApp e troca de biblioteca de envio (29/09/2026)

Depois da publicação inicial, o primeiro e-mail de teste real (Gmail) chegou com os logos quebrados (ícone de imagem faltando). Causa: o HTML usava `data:image/...;base64,...` embutido pros logos — a maioria dos clientes de e-mail (Gmail, Outlook) bloqueia/remove imagens em base64 embutidas por padrão. Corrigido extraindo os logos originais (`apex_logo_email.png`, `claro_logo_email.jpg`) e publicando-os como arquivos reais em `https://apexsmart.com.br/apex_logo_email.png` e `https://apexsmart.com.br/claro_logo_email.jpg` — o HTML do e-mail passou a referenciar essas URLs públicas em vez do base64.

No mesmo pedido (*"ta com erro na imagem, da pra colocar uma imagem interna com um botao direcionando para o whatsapp do numero informado?"*), foi adicionado um botão "Falar com [nome] no WhatsApp" no corpo do e-mail, montado com `whatsappNumeroParaLink()` (a mesma função já usada no WhatsApp em lote, §43) a partir do telefone salvo em Configurações — só aparece se o consultor tiver telefone cadastrado.

Depois de ver um e-mail-modelo de referência mais elaborado (faixa de destaque com título grande, lista de benefícios em cartão, botão de CTA, rodapé), o usuário pediu (*"pode ser algo parecido? isso para enviar no e-mail, manter a opção de texto editavel"*) um redesign do HTML mantendo o corpo 100% editável como texto puro (sem novos campos de formulário): `emailLoteCorpoParaBlocos()` agora separa o texto digitado em blocos por linha em branco, identificando automaticamente listas (linhas começando com `-`/`•`) para virar cartão de benefícios (`#FFF7F2`, com título opcional) e o primeiro parágrafo pra virar a "faixa de destaque" (fundo `#F7F5F1`, tag vermelha em caixa alta "APEX SMART SOLUTIONS · CLARO EMPRESAS", título grande em negrito, botão de WhatsApp logo abaixo); os demais parágrafos seguem como texto normal. Cabeçalho: barra branca com os dois logos lado a lado (linha divisória entre eles) e borda inferior vermelha de 3px. Rodapé: barra cinza clara "Apex Smart Solutions · Parceira autorizada Claro Empresas".

Depois de outro teste real mostrando artefatos `=20`/`=` soltos acima e abaixo do texto (bug conhecido do encoder quoted-printable da biblioteca `denomailer`, usada até então no `send-email-lote`), a Edge Function foi reescrita para usar `nodemailer` (`npm:nodemailer@6.9.14`) em vez de `denomailer` — resolve o bug e é uma biblioteca mais madura. No mesmo pedido (*"melhorar a fonte para ser mais amigavel, deixar a assinatura mais clean"*), a fonte do corpo passou a usar uma pilha mais amigável (`'Segoe UI', Roboto, Helvetica, Arial, sans-serif`, constante `EMAIL_FONT_STACK`) e a assinatura deixou de ser um cartão escuro com os logos dentro (difícil de ler) para um cartão claro (`#FAFAFA`) com borda esquerda vermelha de 4px, nome em negrito, cargo em vermelho e telefone/e-mail em cinza — sem logos duplicados (os logos já aparecem só no cabeçalho).

**Arquivos afetados:** `_template.html` (funções `emailLoteCorpoParaBlocos`, `emailLoteMontarHtml`, constantes `EMAIL_LOGO_APEX_URL`/`EMAIL_LOGO_CLARO_URL`/`EMAIL_FONT_STACK`), `edge_function_send_email_lote.ts` (troca denomailer→nodemailer), `apex_logo_email.png` e `claro_logo_email.jpg` (novos, hospedados direto no servidor via SFTP — não fazem parte do repositório git). Publicado com autorização do usuário, passo a passo, direto no Supabase (Edge Function) e no servidor (imagens + painel).

## 47. Visão Diária: otimização para smartphone, com padrões modernos de mobile (29/09/2026)

Pedido do usuário em duas partes na mesma mensagem. A primeira — *"no resultado de ontem do gabriel vieram duas renovações, mas na visao diaria aparece como migração"* — foi investigada rastreando todo o pipeline (`extractProducaoRecords()` → tabela `producao_pedidos` → `DIARIA_TIPOS_VENDA` em `_dashboard_producao.html`): `grupo` é um passthrough literal da coluna "GRUPO" da planilha do NeoCRM, sem nenhuma reclassificação no painel. Perguntado ao usuário via pergunta direta, que confirmou: **foi erro de cadastro do Gabriel no NeoCRM** — não é bug do painel, nenhuma alteração de código foi feita.

A segunda parte — *"otimizar tambem para uma melhor visualização no smartphone, por exemplo no visao diaria condensar para que eu possa ver todo o resultado dia na tela"*, complementada depois por *"manter o desginer e cores, mas pode alterar o que achar necessarios para ficar mais ainda responsivo e moderno para smartphone, usar as melhores praticas de mercado"* — resultou em dois ajustes de CSS em `_dashboard_producao.html` (dentro do bloco `@media (max-width:600px)`, escopado só pra `body.tab-diaria`, sem afetar as outras sub-abas do Dashboard de Produção nem alterar cores/paleta):

1. **Condensação inicial**: reduziu paddings, fontes e alturas dos cards de KPI, do gráfico de ritmo por hora e dos dois rankings (tipo de venda / vendedores), pra caber o resultado do dia inteiro na tela do celular com o mínimo de rolagem.
2. **Refinamento com padrões modernos de mobile**: os cards de KPI e de "Por tipo de venda" viraram um carrossel horizontal com `scroll-snap` (`overflow-x:auto; scroll-snap-type:x proximity`, scrollbar escondida) — padrão comum em painéis mobile (App Store, Apple Health, Google Fit) que permite manter o texto num tamanho legível sem precisar espremer numa grade apertada, já que agora a altura economizada vem do scroll horizontal, não de fontes minúsculas. O campo de data e os demais controles do topo ganharam área de toque maior (mínimo de ~36px de altura, próximo da referência de acessibilidade de ~44px). Também foi adicionado padding de `env(safe-area-inset-*)` no modo TV (`body.tv-mode`) pra não cortar conteúdo atrás do notch/ilha dinâmica/cantos arredondados em celulares com tela cheia.

**Arquivos afetados:** `_template.html` (o bloco `PRODUCAO_DASHBOARD_TPL_B64` foi reempacotado a partir de `_dashboard_producao.html` via `dashboard_tpl.py empacotar`) → `painel_clientes_apex.html` (regenerado via `build_painel.py`).

### 47.1 Testado

`test_visao_diaria.js` reexecutado sem quebras: 31 (estrutura) + 61 (convergência) + 67 (render real) = 159 asserts, 0 falhas.

### 47.2 Publicado

Deploy feito via `deploy_biometria_v2.py` (backup automático do painel anterior em `backups_painel_clientes_apex/`, MD5 local×remoto conferido pra imagem e pro painel — ambos "OK").

### 47.3 Depois de ver no celular real: menu em gaveta + cards mais leves (29/09/2026)

O usuário testou no celular e mandou uma captura de tela: mesmo com a condensação da Visão Diária já no ar, a barra de ícones do menu lateral ficava **permanentemente visível** (72px fixos, ocupando quase 1/3 da largura de um celular comum), sobrando pouco espaço pra qualquer conteúdo — e os cards de KPI apareciam com borda preta grossa e "cantinhos +" decorativos (parte do estilo "Sinal de Ápice", pensado pra tela de computador), pesados demais numa tela pequena. Pedido: *"pode mudar o layout preservando as cores, ainda está ruim a visualização, use as melhores praticas e atualizadas para apresentação de dashboard do mercado"*.

Antes desta mudança, o comportamento em telas ≤768px era documentado como "menu fica fixo só com ícones — o painel é pensado pra computador, mas continua usável" (decisão deliberada de uma sessão anterior). O pedido de hoje substitui essa decisão:

- **Menu em gaveta (off-canvas)**: no celular, o menu lateral fica escondido por padrão (`transform:translateX(-100%)`) e o conteúdo ocupa 100% da largura (`.appBody{margin-left:0}`). Uma barra superior fixa e fina (`.mobileTopbar`, só visível ≤768px) mostra o logo da Apex, um botão hambúrguer e o nome da aba atual. Tocar no hambúrguer abre a gaveta (menu completo, com rótulos, 280px de largura) por cima do conteúdo, com um fundo escurecido atrás (`.sbBackdrop`); tocar no fundo ou escolher qualquer aba fecha a gaveta de novo automaticamente. Esse é o mesmo padrão usado hoje pela maioria dos painéis mobile de mercado (Gmail, Notion, quase todo SaaS atual): tela cheia pro conteúdo, menu só aparece quando pedido. Nas telas de computador (>768px) nada mudou — continua o menu lateral recolhível de sempre.
- **Cards mais leves no mobile**: só dentro da Visão Diária e só em telas ≤600px, os cards de KPI/tipo de venda perderam a borda preta grossa (`border:1.5px solid var(--text)`) e os cantinhos "+" decorativos (parte do estilo "Sinal de Ápice"), voltando a um cartão com cantos arredondados e sombra suave — mesmas cores (`var(--accent)`, mesma faixa colorida no topo do card), só menos "peso" visual numa tela pequena. Em telas maiores (computador, TV) o estilo "Sinal de Ápice" original continua exatamente como estava.

**Arquivos afetados:** `_template.html` (CSS da seção 4 "SHELL", HTML do `<aside class="sidebar">`/nova `.mobileTopbar`/`.sbBackdrop`, funções `alternarMenuMobile()` e `atualizarCabecalhoPagina()`, listener de clique do `#tabsNav`), `_dashboard_producao.html` reempacotado com o ajuste dos cards no `@media (max-width:600px)`.

**Teste corrigido de passagem, sem relação com o pedido de hoje:** `test_redesign_shell.js` acusava `#FAFAFA` "solto" fora dos tokens de cor — na verdade é a cor de fundo da assinatura do e-mail em lote (`emailLoteMontarHtml()`, §46.6), que precisa de cor literal por ser HTML de e-mail (cliente de e-mail não lê `var(--token)`), igual aos geradores de PDF/Word que já tinham essa exceção. Adicionada a mesma exceção pra `emailLoteMontarHtml` na lista de funções que o teste ignora nessa checagem.

**Testado:** `test_redesign_shell.js` (39 asserts, 0 falhas, depois do ajuste acima), `test_sidebar_nav.js` (11 asserts, 0 falhas), `test_reorganizacao_abas.js` (33 asserts, 0 falhas), `test_email_lote.js` (43 asserts, 0 falhas), `test_visao_diaria.js` (159 asserts, 0 falhas). `test_dashboard_producao.js` pulado (fixture real fora desta máquina, como sempre).

Rebuild (`python3 build_painel.py`) confirmado sem placeholders pendentes (747436 bytes).

## 48. "Meus leads e retornos" + "Falha comercial por consultor" na aba Digital (29/09/2026)

Pedido do usuário: *"no digital ha a analise da planilha, os consultores estão se perdendo no controle da planilha nos retornos, follow ups, agendamentos e etc, preciso que isso fique otimizado para cada vendedor e que eu possa identificar a falha comercial deles, o que pode me sugerir?"*.

Investigação: a aba Digital já lia a planilha de leads (Facebook/Instagram) em modo somente-leitura, via a tabela `leads` (espelho sincronizado pela Edge Function `sync-leads`, RLS bloqueia escrita direta do cliente). Não existia nenhum mecanismo, dentro do painel, para o consultor registrar que fez um retorno/contato ou agendar o próximo — esse controle vivia só na planilha, fora do painel, e cada consultor mantinha (ou perdia) esse controle por conta própria. Essa foi a lacuna resolvida.

Escopo confirmado com o usuário via três perguntas: (1) o retorno é digitado **direto no painel** (não faz sentido continuar exigindo a planilha em paralelo); (2) conta como "falha comercial": **lead sem nenhum contato registrado, retorno atrasado, lead esfriando (parado há muitos dias) e baixa conversão**; (3) o aviso de falha é visível **só para o admin** — o painel não notifica o consultor automaticamente (evita fricção/reação negativa; o admin decide como e quando conversar com cada um).

**Nova tabela `leads_followups`** (Supabase, escrita pelo próprio consultor): registra cada toque dado num lead — data prevista, tipo (retorno/WhatsApp/ligação/reunião/proposta/outro), observação e se já foi feito. RLS espelha exatamente o padrão já usado em `propostas`: o consultor só vê/edita os próprios registros (`auth.uid() = consultor_id`), admin e supervisor veem/editam tudo. Índices em `lead_id`, `consultor_id` e `data_prevista`.

### 48.1 "Meus leads e retornos" (todo consultor, dentro da aba Digital)

Novo card no topo da aba Digital, visível pra qualquer perfil (não só admin), listando os leads da planilha atribuídos àquele consultor (o nome do consultor na planilha é comparado ao nome do usuário logado com a mesma normalização já usada em outros pontos do painel — maiúsculas, sem acento, sem espaço nas pontas — pra tolerar pequenas diferenças de digitação entre a planilha e o cadastro do usuário).

- **Resumo em chips**: quantos leads estão atrasados, com retorno hoje, sem nenhum agendamento ainda, e agendados pra depois de hoje.
- **Lista de leads**, ordenada por urgência (atrasado → hoje → sem agendamento → futuro), cada linha mostrando o lead, o último toque registrado (ou "nenhum contato ainda") e dois botões: **Agendar retorno** (abre um mini-formulário inline: data, tipo de contato, observação) e **Marcar como feito** (quando já existe um retorno pendente).
- Tudo grava/lê da tabela `leads_followups`; a lista se atualiza sozinha depois de qualquer ação, sem precisar recarregar a aba.

### 48.2 "Falha comercial por consultor" (só admin/supervisor)

Tabela nova, abaixo de "Conversão por consultor", com uma linha por consultor e quatro colunas, cada uma medindo um dos quatro critérios combinados na pergunta de escopo:

- **Sem contato**: leads ainda **em aberto** (categoria `andamento` ou `sem_contato` — não conta lead já `convertido` ou `perdido`, que naturalmente não tem follow-up registrado por ser anterior a este recurso ou já resolvido) sem nenhum registro em `leads_followups`.
- **Retornos atrasados**: follow-ups agendados (`data_prevista`) que já passaram e ainda não foram marcados como feitos.
- **Esfriando**: leads em andamento sem nenhum toque registrado há mais de `LEAD_ESFRIANDO_DIAS = 5` dias (contados a partir do toque mais recente, ou da entrada do lead quando não há nenhum toque) — 5 dias foi escolhido como o limite a partir do qual um lead "em andamento" real normalmente já teve algum contato num ciclo comercial ativo de vendas por telefone/WhatsApp.
- **Taxa de conversão**: reaproveitada da lógica que já existia em "Conversão por consultor", lado a lado pra dar o contexto de resultado, não só de atividade.

Card e tabela ficam com `display:none` por padrão e só aparecem para quem passa em `producaoAdminMode()` (admin ou supervisor) — mesmo helper já usado no resto do Dashboard de Produção/Digital pra essa distinção.

**Arquivos afetados:** `supabase_schema.sql` (tabela `leads_followups` + RLS), `_template.html` (CSS dos chips/linhas/badges de retorno, HTML dos dois novos cards dentro de `#panel-conversao`, funções `normalizarNomeConsultor`, `meusLeadsAtivos`, `followupsDoLead`, `proximoFollowupPendente`, `diasDesdeUltimoToque`, `renderMeusLeadsRetornos`, `recarregarFollowupsDigital`, `renderFalhaComercialConsultor`, listener delegado de agendar/marcar-feito) → `painel_clientes_apex.html` (regenerado via `build_painel.py`).

### 48.3 Testado

Novo `test_leads_followups.js` (24 asserts, 0 falhas): tolerância a acento/maiúscula/espaço em `normalizarNomeConsultor`; filtro de `meusLeadsAtivos` (incluindo o caso de nome com grafia diferente); fluxo completo de "Meus leads e retornos" (visibilidade do card, contagem dos chips, ordem das linhas, agendar retorno gravando em `leads_followups`, marcar retorno como feito); "Falha comercial por consultor" restrito a admin, e o recorte "em aberto" do critério "sem contato" (lead antigo `andamento` sem toque conta como sem-contato/esfriando; lead já `convertido` sem follow-up não conta; lead `andamento` com follow-up registrado não conta como sem-contato).

Regressão: `test_conversao_vendas.js` (70 asserts, 0 falhas) — cobre `loadConversaoVendas()`/`renderConversaoFiltrado()`, que ganharam a chamada às novas funções sem quebrar nada do que já existia.

**Nota técnica de teste (jsdom)**: qualquer teste novo que rode o script do painel via jsdom precisa usar `window.eval(jsCode + testScript)` numa **única chamada** de `eval`, nunca duas chamadas separadas de `dom.window.eval()`. Duas chamadas separadas criam ambientes de escopo distintos pra `let`/`const` de topo nível (como `currentUser`) — uma reatribuição feita na segunda chamada fica invisível pras funções definidas na primeira, mesmo declarando a variável sem `let`/`const` da segunda vez. Esse comportamento foi confirmado na prática (não é bug do painel, é uma peculiaridade do `vm`/jsdom do Node) e já é o padrão seguido por todos os outros `test_*.js` deste projeto.

### 48.4 Publicação pendente

A tabela `leads_followups` precisa ser criada manualmente no Supabase (SQL Editor) antes do deploy do painel — o trecho correspondente está em `supabase_schema.sql`, seção "RETORNOS DE LEAD (leads_followups, 29/09/2026)". Depois de rodar o SQL, o `painel_clientes_apex.html` regenerado pode ser publicado normalmente via `deploy_biometria_v2.py`.
## 48. Pedidos em Alerta — pedidos ganhos parados nas etapas pós-venda (28/09/2026)

Aba nova dentro do Dashboard de Produção, ao lado de Visão Geral / Cadastro Diário / Visão Diária. Pedido do usuário: mostrar os pedidos que **já geraram venda mas estão parados**, com alerta por cor, e exportar um Excel para mandar ao back office. Spec: `docs/superpowers/specs/2026-09-28-pedidos-em-alerta-design.md`; plano: `docs/superpowers/plans/2026-09-28-pedidos-em-alerta.md`.

### 48.1 Quem vê
Só **admin e supervisor** (`ADMIN_MODE` do dashboard). Para o consultor o botão da aba nem é criado e o painel é removido do DOM. Não existe vínculo confiável entre o usuário do painel e o "Proprietário do pedido" do NeoCRM, então a opção "consultor vê só os próprios" ficou de fora.

### 48.2 Regra
- **Etapas monitoradas:** `ENTREGA`, `ANTIFRAUDE`, `PORTABILIDADE EM ANDAMENTO` e `PORTABILIDADE EM TRATATIVA` (todas "(NEOCRM)"). Todos os grupos entram, independente dos filtros da barra lateral.
- **1 linha por pedido** (`numero_pedido`):
  - vale a ATUALIZACAO mais recente entre as linhas e o CADASTRO mais antigo;
  - valor é a soma de `valor` e Qtd. é a soma de `quantidade` (mesmas regras do resto do dashboard);
  - produtos distintos unidos por " + ";
  - pedido sem número ou sem ATUALIZACAO é ignorado.
- **Tempo parado em dias úteis:** seg–sex, sem feriados nacionais (os mesmos do Cadastro Diário). Conta os dias **depois** da data da ATUALIZACAO (dia em São Paulo) até a data de referência. Ex.: atualizado na sexta, visto na segunda = 1.
- **Data de referência:** a data do "Atualizado em" (última subida da planilha), **não** o dia de hoje. Assim a contagem reflete a foto do NeoCRM e não infla sozinha se ninguém subir planilha nova. Se a data não puder ser lida, conta até hoje e avisa na tela. A atualização automática de 1h passa também o "Atualizado em" (2º argumento de `atualizarDadosDashboard`).
- **Níveis:** 0–2 dias úteis ficam fora · 3–5 🟡 MÍNIMO · 6–9 🟠 MÉDIO · 10+ 🔴 MÁXIMO (constante `ALERTA_FAIXAS`).
- **ATUALIZACAO × seção 17.9:** a 17.9 mostrou que a ATUALIZACAO não serve como "data da venda" (sincronizações em massa do NeoCRM). Aqui ela é usada de propósito, porque a pergunta é justamente "há quanto tempo o pedido não se mexe". Na planilha de 28/09 nenhum pedido dessas 4 etapas tinha horário de atualização repetido (sem sinal de sync em massa). Se isso mudar, rever.

### 48.3 Tela
- **Placar:** total em alerta, 🔴, 🟠 e 🟡.
- **Matriz Etapa × Nível:** clicar num número filtra a tabela.
- **Filtros próprios:** Etapa, Nível e Consultor, mais "Limpar filtros". Um consultor que some numa atualização volta para "Todos".
- **Tabela:** do mais parado para o menos parado, com a linha inteira na cor clara do nível e o selo na cor forte.
- **Cores:** tokens `--alerta-max/med/min` (derivados de `--perdido`, `--devolvido` e `--andamento`) e fundos `--alerta-*-bg`.

### 48.4 Excel
- **Biblioteca:** o SheetJS gratuito do painel não grava cor de célula, então este Excel usa a **ExcelJS 4.4.0** (cdnjs), carregada só no clique em "Exportar Excel". Se falhar, aparece "Não foi possível gerar o Excel agora — tente de novo".
- **Arquivo:** `PedidosEmAlerta_<data da base>.xlsx`.
- **Aba "Pedidos em Alerta":**
  - linha 1 com o título;
  - linha 2 com a base, a legenda e os filtros aplicados;
  - linha 3 com o cabeçalho (congelado, com filtro automático);
  - uma linha por pedido, com a linha inteira colorida e a célula "Nível" na cor forte;
  - CPF/CNPJ e nº como texto, valor em R$, datas reais do Excel no horário de São Paulo.
- **Aba "Resumo":** a matriz dos pedidos exportados.
- **O que exporta:** só o que está filtrado na tela.

### 48.5 Testes
- `test_pedidos_alerta.js`: dias úteis, feriados, fronteiras dos níveis, fuso, agrupamento, tela, filtros, atualização de 1h e Excel. Usa dados fictícios. O Excel é gerado pelo bundle de navegador da ExcelJS (o mesmo do cdnjs) dentro do jsdom e relido com a ExcelJS do Node.
- `test_pedidos_alerta_planilha.js`: confere a planilha real de 28/09 (61 em alerta: 21/6/34). Fica fora do git e imprime `PULADO` quando ausente.

### 48.6 Junção com a versão publicada em 28/09
O `main` oficial não tinha a versão publicada às 19:24 de 28/09 (dashboard mobile, andamento amarelo/devolvido laranja, card Claro Monitor, "Linhas" só de voz). Ela foi juntada antes desta feature (regra da seção 45). O `test_redesign_shell.js` passou a aceitar o amarelo/laranja de status reintroduzidos a pedido do usuário, e continua proibindo o verde/vermelho antigos.

Em 29/09 a versão publicada às 10:15 (seções 46 e 47: e-mail em lote e Visão Diária no celular) tinha sido feita a partir do `main` sem as mudanças de 28/09, que saíram do ar. A pedido do usuário, a junção desta feature traz as duas de volta juntas: o `main` de 29/09, as mudanças de 28/09 e os Pedidos em Alerta. As regras de celular da Visão Diária das duas versões coexistem (as de 29/09 vêm depois no CSS e prevalecem onde se sobrepõem).

### 48.7 Fora de escopo (por ora)
Coluna FILA do NeoCRM (exigiria mudar upload e schema), envio automático do Excel, histórico de alertas, feriados estaduais e municipais.

### 48.8 Publicado (29/09/2026, 11:44)
- **Antes de publicar:** o painel no ar era idêntico ao commit `093ce88` (publicação do Anderson às 11:17), já contido no `main` publicado, então não havia nada no ar fora do repositório. `run_tests.sh`: 39 passaram, 0 falharam, 2 pulados (sem planilha real nesta máquina).
- **Backup** da versão anterior: `~/backups_painel_clientes_apex/painel_clientes_apex_20260929_114424_antes_pedidos_em_alerta.html`.
- **Envio:** via SSH (atalho `hostinger`, chave), para um arquivo temporário, trocado pelo definitivo só depois de o MD5 bater (`f8912bff8848cc22ed6012c372f5abb5`, 839.088 bytes = commit `861a2f0`). Conferido também pelo site público. A tela de login carrega sem erros no console.
- **O que voltou/entrou no ar junto:** as mudanças de 28/09 (seção 48.6) e os Pedidos em Alerta, somados ao e-mail em lote (46) e à Visão Diária no celular (47).

## 49. Upload do Dashboard de Produção ignora o grupo "GROSS" (29/09/2026)

**Problema (29/09/2026):** o valor faturado do Dashboard de Produção quase dobrou de uma hora para outra (o usuário viu ~26 mil virarem ~50 mil). A causa era a planilha subida às 13:59. Essa exportação do NeoCRM veio com um grupo novo, **"GROSS"**, que repete cada linha do pedido: o mesmo pedido, produto e valor aparece no grupo real ("VOZ - Novo", "VOZ - Portabilidade"…) e de novo como "GROSS". Na base carregada:
- havia 603 linhas "GROSS" (R$ 32.072,96), **todas** com gêmea num grupo real;
- nenhum pedido existia só no "GROSS";
- os pedidos faturados somavam R$ 30.748,32, dos quais R$ 16.665,93 eram reais.

As exportações de 28/09 não tinham esse grupo. Afetava tudo o que usa `producao_pedidos`: Visão Geral, Cadastro Diário, Visão Diária, Fechamento (comissões) e Pedidos em Alerta.

**Correção:**
- `extractProducaoRecords()` pula as linhas cujo GRUPO é "GROSS", aceitando maiúsculas, minúsculas e espaços (`ehGrupoAgregadoProducao`), do mesmo jeito que já pulava "ARQUIVADO".
- A confirmação do upload avisa quantas linhas "GROSS" foram ignoradas.
- Os dados já carregados só se corrigem com um novo upload, que substitui a base inteira.
- Teste: `test_upload_grupo_gross.js`.
- **Publicado em 29/09/2026 às 14:28** (commit `6cc9c62`, MD5 `0c5b25d5663013c9ac6ed445e74f84da`, conferido no servidor e pelo site público). Backup da versão anterior: `~/backups_painel_clientes_apex/painel_clientes_apex_20260929_142848_antes_fix_gross.html`. Antes de publicar, o painel no ar era idêntico ao da publicação das 11:44 (seção 48.8). Os dados já tinham sido corrigidos por um novo upload às 14:04, sem as linhas GROSS.
- **Voltou a acontecer às 14:29** (um minuto depois da publicação). Pelos logs do Supabase, o upload veio do mesmo navegador (Chrome 152) dos uploads com GROSS das 13:57 e 13:59, com a página do painel aberta desde antes da publicação: uma aba aberta não recarrega sozinha e continuou rodando o código antigo. O servidor também não manda `Cache-Control` para o HTML, só `Last-Modified`, então o navegador pode reaproveitar a versão antiga por um tempo.
- **Proteção no banco (29/09/2026, com autorização do usuário):** trigger `producao_pedidos_ignora_gross` (BEFORE INSERT) em `producao_pedidos` descarta qualquer linha cujo grupo seja "GROSS", venha de qualquer versão do painel. O insert não falha, a linha só não entra. Está em `supabase_schema.sql`. Testado com uma linha " gross " de teste: 0 linhas gravadas.
- **Limpeza:** as 603 linhas GROSS da base foram apagadas depois de confirmar que todas tinham gêmea num grupo real. Resultado: 811 linhas, os mesmos 559 pedidos, faturado R$ 16.665,93.

## 50. Sincronização automática da produção (API NeoSales) — 29/09/2026

**Objetivo:** acabar com o ciclo "exportar o relatório de produção do NeoCRM → subir em Upload Dash". A produção passa a ser espelhada sozinha, de hora em hora, sem ninguém exportar ou atualizar.

### 50.1 Situação atual (o que está no ar e o que ainda não)

- **No ar:** a Edge Function `sync-producao` (código em `supabase/functions/sync-producao/`), o agendamento no `pg_cron` e três tabelas novas: `producao_pedidos_neo` (os pedidos), `producao_neo_raw` (JSON cru de cada item, só admin lê, por LGPD) e `producao_sync_log` (uma linha por execução).
- **Ainda não:** o **dashboard continua lendo `producao_pedidos`** (a tabela do Upload Dash). A troca de fonte é a Fase 2 e só acontece depois de provar que a tabela nova bate com a atual (ver 50.7). Até lá o "Upload Dash" continua funcionando como sempre.

### 50.2 A API do NeoSales (regras confirmadas em teste real, 29/09/2026)

- Endpoint `POST https://apex.neosales.com.br/producao-painel-integration-v2`, corpo JSON como `text/plain`, com `tokenEstrutura`, `tokenUsuario`, `painelId`, `dataHoraInicioCarga`, `dataHoraFimCarga` (`YYYY-MM-DD HH:mm:ss`, horário de São Paulo) e `outputFormat: "json"`. Só devolve pedidos criados ou atualizados dentro da janela.
- **Janela:** de dia (a mensagem de erro da API diz 05:00–22:00; a documentação diz 06:00–22:00) só aceita consulta de até 90 minutos. À noite (22:01–05:59) não há limite. O sistema usa uma margem conservadora: janela diurna de no máximo 85 min, e consulta sem limite só entre 22:02 e 04:58.
- **Intervalo mínimo entre consultas (não está na documentação):** depois de uma consulta bem-sucedida, a seguinte responde `{"erro":"Integração de produção executada recentemente. Aguarde N segundos…"}` (N ≈ 120). Por isso cada execução da função faz **uma única consulta**, os jobs têm folga de pelo menos 5 minutos entre si e a carga inicial foi dividida em um job por mês.
- **Erros vêm com HTTP 200** e corpo `{"erro":"…","success":false}` (token inválido, janela grande demais, intervalo mínimo). O código trata isso como falha; olhar só o status HTTP faria um token vencido parecer "nenhum pedido novo".
- A resposta vem em ISO-8859-1 (não UTF-8). Janela sem pedidos devolve `[]`.

### 50.3 Mapeamento para o formato do painel

- Uma linha por item do pedido. A chave de gravação é o `itemId` (coluna `item_id`, única): repetir uma janela nunca duplica.
- `numeroLinha` da API é a coluna **GRUPO** do export manual. As linhas com `numeroLinha = "GROSS"` são cópias que a API repete de cada item (mesmo problema da seção 49) e são **descartadas**, senão o valor dobra. O sistema conta quantas foram descartadas e quantos itens ficaram só com a linha GROSS ("órfãos", esperado 0).
- Itens em `ARQUIVADO (NEOCRM)` e linhas sem grupo saem, como no upload manual; se um item já gravado for arquivado depois, ele é removido da tabela (o arquivamento vale mesmo que a API mande a linha sem grupo ou só como GROSS).
- Usuário em maiúsculas; datas gravadas com o fuso de São Paulo (`-03:00`); valor no formato brasileiro (`"1.234,56"`) convertido para número.
- Conferido em 29/09/2026 contra o export manual de 28/09: **17 de 17 pedidos** cruzados bateram em quantidade de linhas e valor.

### 50.4 Agenda (pg_cron, em UTC; São Paulo = UTC-3)

- **De hora em hora, minuto 7** (`sync-producao-horario`): busca desde o fim da última execução com sucesso menos 15 minutos de sobreposição (no máximo 85 minutos, de dia).
- **Todo dia às 23:37** (`sync-producao-reconciliar`): refaz os últimos 2 dias, fora da janela diurna. É uma rede de segurança para atualizações que chegam atrasadas no NeoCRM.
- **Carga inicial única** (`sync-producao-backfill-1` a `-5`): um job por mês (maio a setembro/2026), a partir das 22:12 de 29/09/2026 e de 5 em 5 minutos. Cada job se desagenda depois de rodar.
- Se uma execução falhar, o cursor **não avança** (só execuções com `ok = true` contam) e a seguinte recupera a janela.
- **Queda longa (token vencido, função parada):** de dia a API só aceita 85 minutos por consulta, então a execução horária busca só o último trecho e registra "Janela reduzida" na observação. Essa execução **não move o cursor**: a lacuna fica marcada e é preenchida de uma vez pela primeira execução horária da noite (a partir das 22:07), que não tem limite de janela (até 35 dias por consulta; lacunas maiores exigem chamadas manuais em partes).
- **Sem repetição automática dentro da mesma execução:** como a API só aceita uma consulta a cada ~2 minutos, repetir logo depois de um erro esconderia a causa real e atrapalharia o job seguinte. Quem "repete" é a próxima execução, que tem 15 minutos de sobreposição.
- **Consulta manual de dia** só é aceita se a janela pedida estiver dentro dos últimos 85 minutos; fora disso, repetir à noite (22:02–04:58). Janela vazia (início ≥ fim) é erro, nunca "sucesso com 0 linhas".

### 50.5 Como acompanhar

- `producao_sync_log` (admin e supervisor leem): cada linha tem modo, janela consultada, linhas devolvidas pela API, gravadas, removidas, descartes, observação e erro.
- Última sincronização bem-sucedida: chave `producao_neo_atualizado_em` da tabela `config`, no mesmo formato de `producao_atualizado_em` (`dd/mm/aaaa, HH:MM:SS`).
- Falhas comuns: `Token … Inválido` (tokens trocados ou vencidos), `Aguarde N segundos` (duas consultas coladas), `Janela reduzida` na observação (a função ficou parada mais de 85 minutos de dia; a lacuna é preenchida na primeira execução horária da noite). Execuções que ficaram abertas (`ok` nulo, sem `terminou_em`) significam que a função foi interrompida no meio; o cursor as ignora.

### 50.6 Segurança

- Os tokens do NeoSales ficam **só** como secrets da Edge Function (`NEOSALES_TOKEN_ESTRUTURA`, `NEOSALES_TOKEN_USUARIO`, `NEOSALES_PAINEL_ID`, `NEOSALES_URL`). Nunca no HTML, no repositório (que é público) ou em log. Para trocar: `npx supabase secrets set NOME=valor --project-ref <ref>`.
- A função roda sem JWT e só aceita quem manda o header `x-cron-secret` igual ao secret `SYNC_CRON_SECRET`. O mesmo valor fica no Vault do banco com o nome `sync_producao_cron_secret`, de onde o `pg_cron` o lê; ao trocar um, troque o outro.
- `producao_pedidos_neo` segue a regra de `producao_pedidos` (leitura para qualquer usuário logado; o painel decide se pede cliente/CNPJ). Só a função grava. O JSON cru (`producao_neo_raw`) só admin lê.

### 50.7 Resultado da carga inicial e limitações conhecidas

- **Carga inicial (29/09/2026, 22:12–22:32):** 5 execuções mensais (maio a setembro), todas com `ok = true`, 0 itens órfãos de GROSS e 0 duplicados. Resultado: 1.138 itens em 818 pedidos.
- **Paridade provada:** dos pedidos comparados com a base do upload manual, **573 são idênticos** (mesma quantidade de linhas, valor e quantidade), **0 divergem** e **0 existem só na base antiga**. Os outros **245 pedidos só existem na API**: todos têm última atualização até 28/07/2026, e a base antiga só tinha pedidos atualizados a partir de 29/07 (o export manual era uma janela de cerca de 2 meses por data de atualização). Ver 51.3 para o efeito nos números.
- **Motivo de perda:** confirmado. `tagPedido` traz `#SEMINTERESSE`, `#SEMCREDITO`, `#RESTRICAOOPERADORA`, `#COMRESTRICAO` etc. no mesmo formato da coluna `tag` do painel.
- **Fase 2:** feita (seção 51).
- **Limitações conhecidas (adiadas de propósito):** um item apagado no NeoCRM (não arquivado) não sai do espelho, porque a API só devolve mudanças; pedidos e JSON cru não são gravados numa única transação; uma execução interrompida pelo limite de tempo da função fica aberta (`ok` nulo) até alguém olhar; datas ou valores em formato inesperado viram vazio/0 sem contador; o carimbo de "última atualização" também é gravado depois de recarregar meses antigos; reaplicar a migration de cron depois de 29/09 recriaria os jobs da carga inicial para 30/09/2027, e as duas migrations de 29/09 compartilham o mesmo prefixo de versão.

## 51. Fase 2 — o Dashboard de Produção lê a produção sincronizada (29/09/2026)

**O que mudou:** o painel deixa de depender de planilha. O Dashboard, a Visão Diária, o Fechamento, o cruzamento do Digital e a função `reconciliacao_neocrm` passam a ler a produção espelhada do NeoCRM (seção 50), atualizada de hora em hora.

### 51.1 Como a virada é feita (sem mexer nas leituras do painel)

- A tabela do upload manual é **renomeada** para `producao_pedidos_manual` e vira **backup** (com o trigger que descarta GROSS, seção 49).
- `producao_pedidos` passa a ser uma **view somente-leitura** sobre `producao_pedidos_neo` (`security_invoker`: respeita o RLS de quem consulta, mesma regra de antes: só usuário logado). Todas as leituras do painel e a função `reconciliacao_neocrm` continuam usando o nome `producao_pedidos`, sem nenhuma mudança de código.
- A view **não tem permissão de escrita**: um "Upload Dash" antigo aberto numa aba falha com "permission denied" em vez de gravar algo.
- A Edge Function `sync-producao` continua gravando em `producao_pedidos_neo`; nada muda nela.
- SQL da virada: `supabase/migrations/20260930000000_producao_neo_cutover.sql`. **Reversão** (o dashboard volta a ler o backup manual, com os dados de antes da virada): `supabase/rollback/20260930000000_producao_neo_cutover_rollback.sql`.

### 51.2 O que muda no painel

- A aba **Upload Dash** não recebe mais planilha de produção. O card virou **"Produção — atualização automática"**: mostra a última sincronização bem-sucedida, se a última execução deu OK ou falhou, quantos pedidos ela gravou e, se falhou, o motivo. Avisa quando passa de **3 horas sem sincronização bem-sucedida**. Se a consulta do status falhar, o card mostra uma mensagem e não derruba a aba.
- O "atualizado em" do Dashboard passou a ler a chave `producao_neo_atualizado_em` (gravada pela função a cada sincronização bem-sucedida).
- A mensagem de estado vazio deixou de pedir planilha: fala em atualização automática.
- Continua existindo, sem uso na tela, o código de leitura de planilha (`extractProducaoRecords` e afins) como fallback documentado; ele segue ignorando GROSS e é coberto por `test_upload_grupo_gross.js`. As seções 16.x que descrevem o upload de planilha ficam como histórico.
- Testes: `test_producao_sync_status.js` (novo) e `test_reorganizacao_abas.js` (atualizado: o input de upload sai de propósito).

### 51.3 Virada feita em 29/09/2026 (22:50 a 22:52, horário de São Paulo)

- **Provas antes da virada:** carga inicial sem erros, paridade sem divergências e motivo de perda disponível na API (ver 50.7).
- **Aplicado:** o SQL da virada às 22:50 e, às 22:52, o painel novo. Publicou-se só o arquivo do painel (sem o `deploy.sh`, que envia tudo do `public_html`), depois de conferir que o painel no ar era idêntico à base da branch (MD5 `0362af864feb636dedeb2dc2f10c9413`).
- **MD5 do painel publicado:** `295db56444ae18bc389bb723ec86ca83`, igual no arquivo gerado, no servidor e no site público.
- **Backup do painel anterior no servidor:** `~/deploy_backups/painel_clientes_apex_20260929_225119_antes_fase2.html` (MD5 `0362af86…`).
- **Depois da virada:** a sincronização das 23:07 rodou normalmente (`ok = true`), e o painel público carrega sem erro no console.
- **O que muda nos números:** como o export manual só trazia pedidos atualizados a partir de 29/07, o painel antigo mostrava 573 pedidos. A sincronização traz o histórico completo desde 01/05/2026: **818 pedidos**. Os 245 a mais estão parados desde antes de 29/07 (179 perdidos, 52 concluídos e 14 em outras etapas). Com o filtro de período aberto, os totais de "Perdido" e a taxa de perda sobem; com o filtro de período fechado nas datas recentes, os números continuam os de antes. Para limitar o histórico de vez, basta recriar a view com um corte (`where atualizacao >= <data>`).
- **Reversão** (dashboard volta a ler o backup manual, com os dados de antes da virada): rodar `supabase/rollback/20260930000000_producao_neo_cutover_rollback.sql` e restaurar o painel anterior no servidor (`ssh hostinger cp ~/deploy_backups/<arquivo> domains/apexsmart.com.br/public_html/painel_clientes_apex.html`). A tabela `producao_pedidos_manual` fica como backup e não é apagada.


## 52. Alerta de sincronização parada (30/09/2026)

**Para que serve:** se o token do NeoSales vencer ou a API cair, a sincronização (seção 50) falha e o painel continua mostrando os dados da última que deu certo. Sem alerta, isso só apareceria para quem abrisse a aba "Upload Dash". Este alerta avisa sozinho.

### 52.1 Como funciona

- A Edge Function `alerta-sync-producao` roda **de 15 em 15 minutos** (job `alerta-sync-producao` no pg_cron). Ela **não consulta o NeoSales**: só lê `producao_sync_log`, então não interfere no intervalo mínimo entre consultas da API.
- Se a última sincronização bem-sucedida tem **mais de 3 horas** (só passando do limite; exatamente 3 h não alerta), abre **um** alerta em `producao_sync_alerta` e avisa. Enquanto continuar parado **não repete** a mensagem a cada 15 minutos.
- Quando a sincronização volta, o alerta é resolvido e sai uma mensagem "voltou ao normal" (só se alguém chegou a ser avisado do problema).
- Só existe um alerta aberto por vez (índice único parcial).
- A madrugada sem pedidos **não** dispara alerta: uma execução que roda com sucesso e traz 0 linhas continua contando como sincronização bem-sucedida.
- O alerta também pega o caso em que a função ou o agendamento da sincronização pararam de rodar (a mensagem diz "Nenhum erro registrado: o agendamento (pg_cron) ou a função podem estar parados").
- Falha ao enviar a mensagem nunca derruba a execução: o alerta fica aberto e a próxima execução tenta de novo.

### 52.2 Canal de aviso (Telegram) e como configurar

O aviso sai pelo **Telegram**, quando os secrets `ALERTA_TELEGRAM_TOKEN` e `ALERTA_TELEGRAM_CHAT_ID` da função existem. Sem eles, o alerta fica só registrado na tabela e o aviso pendente **sai sozinho assim que o canal for configurado**.

1. No Telegram, converse com `@BotFather`, envie `/newbot` e siga as instruções; ele devolve o **token** do bot.
2. Abra uma conversa com o bot que você criou e envie qualquer mensagem (o bot só consegue escrever para quem falou com ele antes).
3. Descubra o seu **chat id** (por exemplo com o bot `@userinfobot`, ou abrindo `https://api.telegram.org/bot<TOKEN>/getUpdates` depois de mandar a mensagem).
4. Guarde os dois como secrets, sem colocá-los em nenhum arquivo do repositório:
   `npx supabase secrets set ALERTA_TELEGRAM_TOKEN=<token> ALERTA_TELEGRAM_CHAT_ID=<chat id> --project-ref mdgfboijyqfkggcrhptn`

O token nunca aparece em mensagem de erro nem em log (é mascarado). Para avisar um grupo, adicione o bot ao grupo e use o id do grupo (começa com `-`).

### 52.3 Ajustes e testes

- **Limite:** secret `ALERTA_LIMITE_HORAS` (padrão 3).
- **Ver os alertas:** tabela `producao_sync_alerta` (leitura para admin e supervisor).
- **Simular uma parada em produção:** chamar a função com o segredo do cron e o corpo `{"limiteHoras":0.0001}` (abre um alerta de teste); uma chamada normal seguinte o resolve. Apague a linha de teste depois.
- **Testes:** `supabase/functions/alerta-sync-producao/alerta.test.ts` (21 testes: regra de decisão, mensagens, envio ao Telegram sem vazar o token e a orquestração).
- **Verificado em produção em 30/09/2026:** sem segredo responde 401; execução normal não faz nada; com limite simulado abre o alerta; a execução normal seguinte o resolve.

### 52.4 O que este alerta não cobre

- Se o próprio `pg_cron` do Supabase parar por inteiro, nada roda (nem a sincronização, nem este alerta).
- Se a sincronização roda com sucesso mas o NeoCRM passou a devolver dados incompletos, não há alerta (ele mede se a sincronização está rodando, não se o conteúdo está certo).
- A faixa do painel (52.5) só aparece para quem está com o painel aberto; quem não abre o painel só é avisado pelo Telegram.

### 52.5 Faixa de aviso dentro do painel

- Quando existe um alerta aberto em `producao_sync_alerta`, aparece uma **faixa vermelha no topo do conteúdo** (acima das abas, sem mexer no cabeçalho de página nem no menu) para **admin e supervisor**: "Sincronização da produção parada. A produção não é atualizada desde <data e hora de SP>. Os números do Dashboard, do Fechamento e do Digital podem estar desatualizados…". O admin é apontado para a aba "Upload Dash"; o supervisor, que não tem essa aba, só é orientado a avisar o responsável técnico. **Consultor nunca vê** a faixa e nem consulta a tabela.
- A faixa é conferida **ao entrar**, **ao trocar de aba**, **ao voltar o foco para a janela** e junto com a **atualização horária** do Dashboard. Não usa timer próprio (um `setInterval` a mais mantém vivo o processo dos testes e não era necessário).
- Se a consulta falhar, a faixa **some** em vez de mostrar um aviso que não dá para confirmar; se o alerta for resolvido, some na próxima verificação; ao sair do sistema, é escondida.
- O alerta só abre depois de **mais de 3 horas** sem sincronização bem-sucedida (mais até 15 minutos até o próximo ciclo do alerta), então a faixa pode demorar esse tempo para aparecer depois que a sincronização para.
- Código: `verificarAlertaSyncProducao()` no `_template.html`; teste `test_alerta_sync_banner.js`.
- **Publicada em 30/09/2026 (~12:55, horário de SP):** MD5 do painel `973b7787fef8e3bcd38487287d018a77`, igual no arquivo gerado, no servidor e no site público. Backup do painel anterior no servidor: `~/deploy_backups/painel_clientes_apex_20260930_125529_antes_faixa_alerta.html` (MD5 `295db564…`). Para reverter, basta copiar esse backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`.

## 53. Painel do Consultor — Pedidos Parados, Agenda, Meu Placar e extras (30/09/2026)

Pedido do usuário: dar a cada consultor, dentro do painel, o que ele precisa para não deixar dinheiro parado e saber onde está na meta. Spec: `docs/superpowers/specs/2026-09-30-painel-do-consultor-design.md`; planos: `docs/superpowers/plans/2026-09-30-painel-consultor-0{0..3}-*.md`. **Status: implementado no repositório e testado; a migration do banco e a publicação dependem de OK do usuário.**

### 53.1 Quem vê o quê (decisões do usuário)
- **Consultor:** ganha a aba **Pedidos Parados** (grupo Vendas, depois de Funil) e o cartão **"Meu dia"** no topo do Dashboard. Na aba ele vê **só os pedidos dele**.
- **Dashboard e ranking não mudam:** o consultor continua vendo todos os pedidos da equipe ali, como antes. Por isso a leitura da tabela `producao_pedidos_neo` **não foi restringida** (decisão do usuário, 30/09). O "só os meus" vale para a aba nova e é aplicado no servidor (RPC `producao_meus_pedidos`, por `auth.uid()`). Quem abrir as ferramentas do navegador ainda consegue ler a tabela inteira, como já conseguia.
- **Admin e supervisor:** nada muda. Continuam com "Pedidos em Alerta" (seção 48), que não foi alterado. Não veem a aba nova nem o "Meu dia". Só o admin vê os dois editores novos em Equipe e acessos (vínculos e metas).

### 53.2 Vínculo painel × NeoCRM
- A chave é o `estruturaUsuarioId` do JSON bruto da API (ID numérico do consultor no NeoCRM), copiado para `producao_pedidos_neo.usuario_id` (backfill do `producao_neo_raw` + gatilho `trg_producao_neo_raw_usuario`, sem mexer na Edge Function `sync-producao`).
- Tabela `consultor_neo(profile_id, neo_usuario_id UNIQUE)`: 1 perfil ↔ 1 ID. O nome não precisa bater (Manuella/Manuela, Yasmin Bezerra/Yasmin Silva). Editor em **Equipe e acessos → "Vínculo com o NeoCRM"** (admin): sugere pelo nome (`ppSugerirVinculos`: "forte" = todos os nomes do perfil aparecem em ordem no NeoCRM; "fraca" = só o 1º nome, único dos dois lados, marcada com "?") e o admin confirma e salva. Casos ambíguos (dois "Gabriel") não recebem sugestão. Usuários do NeoCRM sem perfil (ex.: Danilo) são listados no rodapé do editor.
- Sem vínculo, o consultor vê "seu usuário ainda não foi ligado ao NeoCRM" e nenhum pedido.

### 53.3 Pedidos Parados
- **Regra de tempo:** a da seção 48 (dias úteis seg–sex, sem feriados nacionais, até a data da última sincronização; níveis MÍNIMO 3–5, MÉDIO 6–9, MÁXIMO 10+). Dias contados desde a entrada na etapa atual (`na_etapa_desde`: histórico de etapas; sem histórico, a `ATUALIZACAO`).
- **8 etapas monitoradas** (decisão D2): ANTIFRAUDE, CRÉDITO, BIOMETRIA, AGUARDANDO ASSINATURA, VALIDAÇÃO ESIM, PORTABILIDADE EM ANDAMENTO, PORTABILIDADE EM TRATATIVA, ENTREGA. Cada uma diz "de quem é a bola": cliente (biometria, assinatura, eSIM), operadora (antifraude, crédito, portabilidade em andamento), back office (portabilidade em tratativa), entrega. Constante `PP_ETAPAS` (`_template.html`).
- **Valores em R$/mês** (decisão D3: o valor do pedido é mensalidade). Cartões: pedidos parados, R$/mês parados, R$/mês em aberto. "Onde está o dinheiro parado": uma linha por etapa (nº de pedidos e R$). Lista: nível, pedido, cliente/CNPJ, etapa + bola, produtos, R$, dias úteis parado, Copiar e WhatsApp (só onde a bola está com o cliente e há telefone na base `clientes`).
- Um pedido = todas as linhas do mesmo `numero_pedido` (valor e quantidade somados), como na seção 48.

### 53.4 Agenda
Pedidos em aberto pela data de portabilidade (ou instalação): **Atrasados** (data passou e não concluiu), Hoje, Amanhã, Próximos 7 dias, Mais adiante e **Sem data** (etapas ENTREGA, portabilidade e eSIM sem data no NeoCRM). Botão de WhatsApp de confirmação com mensagem pronta (o consultor revisa antes de enviar; o painel não envia sozinho). Em 30/09 só havia 2 datas futuras e 22 vencidas nos pedidos abertos: a agenda do futuro cresce conforme o time preencher as datas.

### 53.5 Meu Placar e "Meu dia"
- **Placar do mês:** ativações, receita das ativações, pedidos cadastrados, % da meta, "faltam", ritmo (receita ÷ dias úteis decorridos × dias úteis do mês) e previsão (receita + valor em aberto × taxa de conclusão do próprio consultor; só estima com 10 ou mais pedidos fechados). **Ativação = regra do Fechamento (16.14)**, reaproveitando `filtrarRegistrosFechamento`/`agruparFechamentoPorConsultor` (por isso um pedido em ENTREGA com data de portabilidade no mês conta, igual ao relatório do admin). **Não mostra comissão** (decisão de 18/09).
- **Meta em R$** (decisão D4): tabela `metas_consultor(profile_id, mes [dia 1], meta_receita)`, editor em Equipe e acessos → "Metas do mês (R$)" (admin), com "Copiar do mês anterior". Sem meta, o placar mostra só os números.
- **"Meu dia"** (decisão D5: cartão no painel; envio por Slack/Telegram ficou como opção futura): saudação, pedidos parados, R$/mês parados, agenda de hoje, datas atrasadas e % da meta, com atalho para a aba.

### 53.6 Extras
- **Recuperar vendas perdidas:** perdidas nos últimos 90 dias, pelo motivo em `tagPedido` (a API traz o motivo). Ordem: `#HOTLEAD` (quente), `#COMCREDITO` (crédito aprovado), restrição (`#SEMCREDITO`, `#COMRESTRICAO`, `#RESTRICAOOPERADORA`; só reabordar depois de 30 dias), sem motivo. `#SEMINTERESSE` e `#SEMCOBERTURA` ficam de fora (contados como descartados), assim como clientes que já voltaram em outro pedido aberto do próprio consultor.
- **Devolvidos:** últimos 90 dias, sem outro pedido aberto do mesmo cliente.
- **Reoferecer:** clientes com pedido concluído há 30 a 120 dias e nenhum pedido aberto, agrupados por CNPJ.
- **Novidades:** pedidos que mudaram de etapa nos últimos 3 dias (RPC `minhas_movimentacoes`, a partir do histórico).
- **Anti-duplicidade:** selo "outro consultor" quando o CNPJ tem pedido aberto de outro consultor (RPC `cnpjs_com_pedido_aberto_de_outros`; devolve só o CNPJ, nunca o dono).
- **Histórico de etapas:** tabela `producao_etapa_historico` + gatilho `trg_producao_neo_etapa` (grava a cada mudança de etapa na sincronização; estado inicial semeado com a `ATUALIZACAO`). Só admin/supervisor leem a tabela; o consultor usa as RPCs.
- **Fora desta entrega:** "vendas × origem do lead" (já existe na aba Digital) e "desafio do dia" (era condicional).

### 53.7 Banco (migration `supabase/migrations/20260930200000_painel_consultor.sql`, rollback em `supabase/rollback/`)
Aditiva: nada que o painel atual usa foi alterado. Cria `usuario_id` + gatilhos, `consultor_neo`, `producao_etapa_historico`, `metas_consultor` e as RPCs `meu_neo_usuario_id`, `neo_usuarios_detectados`, `producao_dono_neo`, `producao_meus_pedidos`, `minhas_movimentacoes`, `cnpjs_com_pedido_aberto_de_outros` (todas `security definer` com `search_path` fixo, execução só para `authenticated`). Sem a migration, a aba mostra "Não foi possível carregar" (não quebra o resto do painel). **Ordem de entrada no ar:** aplicar a migration primeiro, depois publicar o painel.

### 53.8 Testes
`test_pedidos_parados.js` (128 verificações): dias úteis e feriados, agrupamento, fila, agenda, recuperação, reoferecer, placar, sugestão de vínculos, e a tela (consultor vê só o que a RPC devolve, sem vínculo nada aparece, admin/supervisor não veem a aba, editores de vínculo e metas gravam o esperado). `test_reorganizacao_abas.js` passou a incluir `pedidosparados` na ordem do menu. `demo_supabase.js` aceita `?papel=consultor` para ver a aba com dados fictícios.

### 53.9 Publicado (30/09/2026, ~16:26)
- **Banco (antes do painel):** migrations `painel_consultor` e `painel_consultor_revoga_funcoes_de_gatilho` aplicadas no Supabase `apex`. Conferido em produção: 1.156 linhas com `usuario_id` (19 consultores), histórico de etapas semeado (1.156), 2 gatilhos, 6 funções sem acesso do `anon`; a view `producao_pedidos` segue com as mesmas 1.156 linhas. Isolamento testado simulando cada papel: o Caio vê só os 297 registros (203 pedidos) dele; a Giovanna pedindo os do Caio recebe "sem permissão"; consultor sem vínculo recebe zero; o admin vê os 19 usuários do NeoCRM e pode "ver como"; consultor não lista usuários do NeoCRM; anônimo é barrado.
- **Vínculos gravados (14):** Bianca, Caio, Giovanna, Henrique, Lucas, Luria, Mariana, Victoria, Vitor e Vitoria (nome idêntico) + **Manuella = Manuela Bento Macedo** e **Yasmin Bezerra = Yasmin Silva** (confirmados pelo usuário) + **Gabriel "Gabriels" = Gabriel da Silva Gomes** (confirmado) e **Gabriel "gabriel" = Gabriel Macedo Martins** (por exclusão). **Pendentes de confirmação no editor:** Fabiana (Fabiana Silva) e Roberta (Roberta da Silva Bottura Calamari). Danilo Morais Araujo saiu da empresa e não recebe perfil. Bruno e Silvana não têm usuário no NeoCRM.
- **Painel:** antes de publicar, o painel no ar (MD5 `973b7787…`) era idêntico ao `oficial/main` (8bf246c), então não havia nada publicado por fora. Enviado por SSH para arquivo temporário e trocado só depois de o MD5 bater: **`d89f7962ece4005ec887f389da764255`**, igual no arquivo gerado, no servidor e no site público. Backup do painel anterior no servidor: `~/deploy_backups/painel_clientes_apex_20260930_162557_antes_painel_consultor.html`.
- **Reverter o painel:** copiar esse backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. **Reverter o banco:** rodar `supabase/rollback/20260930200000_painel_consultor_rollback.sql` (só depois de reverter o painel; apaga vínculos e metas).
- **Metas:** ainda não há meta cadastrada; o admin define em Equipe e acessos → "Metas do mês (R$)". Sem meta, o placar mostra só os números.

## 54. Aba Digital: leads por aba da planilha (Setembro, Agosto e Repique não se misturam) — 30/09/2026

**Problema (30/09/2026):** a contagem por consultor da aba Digital estava errada (a Yasmin aparecia com 68 leads sem ter nenhum em Setembro; a Mariana com 1 conversão quando tinha 12). Análise completa na conversa de 30/09; causas:
1. Na aba SETEMBRO da planilha a coluna do consultor tem o **cabeçalho em branco** (nas outras abas é `CONSULTOR `). A função `sync-leads` não a reconhecia e os 836 leads do mês viravam "(Sem consultor)".
2. A função lia as três abas (Agosto, Setembro e Repique) para a mesma tabela `leads`, sem guardar de qual aba cada lead veio, e a chave era só o `id` (o mesmo id em duas abas era sobrescrito pela última). Os números por consultor vinham quase só de Agosto + Repique.
3. Vários status novos (TELEFONE ERRADO…, LEAD FORA DO PERFIL…) caíam em "andamento".

### 54.1 Regras (decisões do usuário)
- **Três abas separadas:** a aba Digital ganhou o cartão **"Aba da planilha"** com as pílulas **Setembro**, **Agosto** e **Repique** (mês mais recente primeiro, Repique por último; abre em Setembro). Cada pílula mostra só os leads daquela aba; nada se mistura. O filtro de período (Tudo/Hoje/7 dias/Este mês/De–Até) vale **dentro** da aba escolhida. Quando o time criar a aba de outubro, basta incluí-la na lista `SHEET_TABS` da função (com a chave `OUTUBRO`) e reimplantá-la: a pílula aparece sozinha.
- **Consultor da aba de Setembro:** a função usa como coluna do consultor a que está imediatamente antes de `STATUS` quando não existe nenhuma coluna chamada `CONSULTOR` e ela está sem nome.
- **Convertido:** vale **primeiro a coluna `CONVERTEU?` = "sim"**; se ela não disser "sim", olha o `STATUS`: "PEDIDO CONCLUIDO (VENDA)" também conta como convertido. (Valores soltos como "e" ou "f" na coluna não contam.)
- **Venda perdida:** os status novos TELEFONE ERRADO OU SEM WHATSAPP, LEAD FORA DO PERFIL, CLIENTE SO QUERIA APARELHO, CLIENTE SÓ QUERIA FIBRA, CNPJ REPROVADO, SUSPEITA DE FRAUDE e CLIENTE NÃO QUER NO CNPJ passam a ser **perdido**. "PEDIDO EM ANÁLISE" continua em andamento. A comparação de status ignora acento, caixa e espaços repetidos (a planilha tem "TELEFONE ERRADO ou  SEM WHATSAPP" com 2 espaços).
- **"Atualizar agora" continua** (só admin/supervisor) e agora mostra a contagem por aba ("Setembro 836 · Agosto 154 · Repique 427").

### 54.2 Banco e função
- Migration `supabase/migrations/20260930300000_leads_por_aba.sql` (rollback em `supabase/rollback/`): coluna `leads.aba`, chave primária `(aba, id)`, índice, reclassificação dos status novos nas linhas já gravadas e nova `reconciliacao_neocrm(p_de, p_ate, p_aba default null)` (o card "Conversão confirmada no NeoCRM" dos consultores respeita a aba; sem `p_aba` o comportamento é o de antes, então o painel antigo continua funcionando durante a troca).
- `edge_function_sync_leads.ts`: chave `aba` em `SHEET_TABS`, `deduplicarLeads` por `(aba, id)`, upsert com `onConflict: "aba,id"`, consultor tolerante ao cabeçalho em branco, categorias com normalização de texto. Publicada pelo conector do Supabase (mesmo arquivo do repositório).
- **Ordem de entrada no ar:** migration (com preenchimento da coluna `aba` a partir da planilha) → Edge Function nova → painel novo. O painel novo lê `leads.aba`; publicá-lo antes da migration quebraria a aba Digital.

### 54.3 Testes
`test_edge_function_sync_leads.js` (89 verificações: aba por lead, consultor da aba de Setembro, status novos, regra de convertido, dedup por aba), `test_digital_abas.js` (25: seletor, separação dos números, período dentro da aba, reconciliação com `p_aba`, mensagem de sincronização, banco sem a coluna) e `test_conversao_vendas.js` (inalterado, continua passando).

### 54.4 Publicado (30/09/2026, ~17:43)
- **Banco (antes da função e do painel):** coluna `leads.aba` preenchida a partir da planilha (Agosto 154, Setembro 836, Repique 427 leads; o consultor dos 836 de Setembro vem da coluna sem cabeçalho) com trava: a transação só confirma se os totais por aba e por consultor baterem com a planilha (a 1ª tentativa foi cancelada pela trava porque a planilha, editada ao vivo, mudou um lead de consultor entre dois downloads; repetida com os números atuais). Dois leads antigos que saíram da planilha (um sem status e um perdido do Repique, sem conversão nem receita) foram removidos por travarem a troca da chave. Migration `leads_por_aba` aplicada: chave `(aba, id)`, índice, 91 leads de "telefone errado…" e demais status novos reclassificados como perdidos, `reconciliacao_neocrm(p_de, p_ate, p_aba)`.
- **Setembro no banco depois da correção:** Gabriel 258 leads / 52 convertidos, Caio 158/40, Rafael 114/37, Giovanna 70/8, Mariana 63/12, Lucas 37/4, Manuela 36/7, Henrique 35/3, Danilo 33/7, Victoria 31/2, 1 sem consultor. Yasmin e Bianca só existem no Repique (68 e 46 leads). Receita ausente na planilha (29 convertidos de Setembro sem valor em RECEITA, incluindo os 12 da Mariana) continua vindo como R$ 0 — é preenchimento da planilha.
- **Função `sync-leads`:** versão 9 publicada pelo conector do Supabase (mesmo arquivo do repositório). Conferido que inicializa (chamada sem sessão devolve "Sessão inválida" do próprio código). A próxima vez que alguém clicar em "Atualizar agora" ela grava tudo por `(aba, id)` e mostra "Setembro N · Agosto N · Repique N".
- **Painel:** o painel no ar (MD5 `d89f7962…`) era idêntico ao `oficial/main` (3f61aaa), então não havia nada por fora. Enviado por SSH para arquivo temporário e trocado só depois de o MD5 bater: **`a0ad4f0df7a745fe91805230e6af1d86`**, igual no arquivo gerado, no servidor e no site público. Backup no servidor: `~/deploy_backups/painel_clientes_apex_20260930_174256_antes_digital_abas.html`.
- **Reverter:** painel → copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`; função → reimplantar a versão 8 (arquivo anterior no histórico do git) e depois rodar `supabase/rollback/20260930300000_leads_por_aba_rollback.sql`.
- **Quando vier a aba de outubro:** incluir `{ aba: "OUTUBRO", label, gid }` em `SHEET_TABS` e reimplantar a função (a pílula "Outubro" aparece sozinha no painel, antes de Setembro).

## 55. Ajustes do Dashboard de Produção: barras, fonte dos números, seções recolhíveis, cards centralizados e etapa Território (30/09/2026)

Pedido do usuário (30/09/2026), com base em um print do cartão do Caio: a barra de cada etapa passava por cima do nome e do valor. Alterações no template do dashboard embutido (`dashboard_tpl.py extrair|empacotar`) e na aba Pedidos Parados. Testes: `test_dashboard_ajustes.js` (47) e `test_pedidos_parados.js`.

### 55.1 Layout das barras
- **Causa:** `.uc-bar-track` (barra de "Valor por Etapa, detalhado por Vendedor") tinha `margin:-3px` dentro de uma grade de 2 colunas; a barra subia e cobria o nome e o valor da linha. Agora cada linha é nome + valor numa linha e **a barra sempre numa linha própria embaixo** (`.uc-row` com `row-gap:6px`, `.uc-bar-track{grid-column:1 / -1;margin:0}`), com o nome limitado por reticências. Na "Composição por Vendedor" as colunas passaram a `minmax(120px,190px) minmax(0,1fr) minmax(112px,auto)` (nome longo e valor não colidem). Conferido em tela larga, média e no celular.
- Os ajustes ficam num bloco "Ajustes de layout (30/09/2026)" no **fim** do CSS do dashboard, para vencerem as regras antigas sem apagá-las.

### 55.2 Fonte dos números
Números (valores dos cartões, totais, valores e contagens das barras, colunas numéricas das tabelas e contagens da Visão Diária) usam **Nunito** (arredondada) por meio da variável `--font-num`; os textos continuam em Barlow. A fonte vem do Google Fonts no mesmo `<link>` da Barlow.

### 55.3 Seções recolhíveis (fechadas ao abrir)
Viraram `<details class="collapse-sec">`, fechadas por padrão e abertas com um clique no título: **Valor por Etapa (Total Geral)**, **Motivos de Perda (Vendas Perdidas)** e **Diagnóstico e Plano de Ação**. O conteúdo não mudou e continua sendo calculado (abrir só mostra). "Valor por Etapa, detalhado por Vendedor" e "Valor por Grupo" seguem sempre visíveis.

### 55.4 Cards centralizados (Visão Geral)
O conteúdo da Visão Geral fica num bloco central (`#tabOverview{max-width:1240px;margin:auto}`) e as grades de cartões (resumo, vendedores, diagnóstico) têm colunas de largura fixa com `justify-content:center`. Só a Visão Geral; a Visão Diária e as outras abas não mudaram.

### 55.5 Etapa TERRITÓRIO
- Decisões do usuário: categoria **Em andamento**; **etapa monitorada** em Pedidos Parados (passam a ser 9 etapas; a bola fica com o back office) e em Pedidos em Alerta (admin).
- **Aparece em todas as listas de etapas mesmo sem pedidos** (com 0 pedidos e R$ 0,00 e barra vazia): Valor por Etapa (total geral), cada cartão por vendedor, filtro de Etapa, matriz de Pedidos em Alerta e fila do consultor (quando há pedido). Com dados nenhum, as telas continuam mostrando "Sem dados".
- O NeoCRM escreve nomes de etapa de forma inconsistente (`CREDITO` sem acento, `VALIDAÇÃO ESIM` com), então **qualquer grafia que contenha "TERRITORIO"** (sem acento, sem diferença de caixa) é tratada como a etapa canônica **`TERRITORIO (NEOCRM)`** (nome confirmado pelo usuário em 30/09/2026: sem acento, como `CREDITO` e `NEGOCIACAO`); nas listas do consultor as duas grafias estão em `PP_ETAPAS`.
- **Em 30/09/2026 nenhum pedido estava nessa etapa** (nem na tabela nem no JSON bruto da API): por isso ela não aparecia. Assim que entrar o primeiro pedido, aparece com os valores reais.
- Não verificado: o nome que a API vai mandar de fato quando chegar o primeiro pedido (a regra acima cobre com/sem acento) e a exportação do Excel de Pedidos em Alerta com a etapa nova (o teste do Excel depende do pacote `exceljs`, ausente nesta máquina).

### 55.6 Publicado (30/09/2026, 19:44)
- Antes de publicar, o painel no ar (MD5 `a0ad4f0d…`) era idêntico ao `oficial/main` (cf10963): nada por fora. Enviado por SSH para arquivo temporário e trocado só depois de o MD5 bater: **`31fe76744c5b94dda7a31076b0c56bbd`**, igual no arquivo gerado, no servidor e no site público. Backup no servidor: `~/deploy_backups/painel_clientes_apex_20260930_194429_antes_dashboard_ajustes.html`. Vigia atualizado.
- **Reverter:** copiar esse backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. Não há mudança de banco nem de função nesta publicação.
- Nome da etapa confirmado pelo usuário: **TERRITORIO** (sem acento). Suíte: 43 testes passam; a única falha é `test_pedidos_alerta.js` por falta do pacote `exceljs` nesta máquina (já falhava antes).

## 56. Relatório de vendas das 17h (Visão Diária) — 30/09/2026

Pedido do usuário: um botão ao lado do **Modo TV**, na Visão Diária do Dashboard, que gera um **texto escrito** com as vendas do dia para o Guilherme, sem ninguém precisar montar nada à mão.

### 56.1 Como funciona
- Botão **"Gerar relatório 17h"** (só **admin e supervisor** veem; no Modo TV ele some). Abre uma janela (o mesmo modal do dashboard) com o texto pronto, editável, e os botões **Copiar texto** e **Enviar pelo WhatsApp** (abre o WhatsApp com o texto para escolher o contato). Esc, o X ou clicar fora fecham.
- O relatório é do **dia escolhido na Visão Diária** (campo "Dia"); mudar o dia muda o relatório.
- **Corte às 17h (decisão do usuário):** conta só os pedidos cadastrados no dia **até 16:59 (fuso de São Paulo)**, mesmo que o botão seja clicado mais tarde — o texto é sempre o mesmo para aquele dia, como uma foto das 17h. Por isso os números podem ser menores que os cards da Visão Diária depois das 17h (os cards contam o dia inteiro). Se o botão for clicado **antes das 17h, no próprio dia**, o texto ganha o aviso "gerado às HH:MM, antes das 17h — os números são parciais".
- **Mesmas regras da Visão Diária:** pedidos pela data de **cadastro**, todos os pedidos do dia (sem filtro de etapa); "Linhas do dia" = soma das quantidades dos grupos `VOZ - *` (igual ao card "Linhas"); cada tipo de venda conta as linhas do seu grupo (igual aos cards "Por tipo de venda"); "Valor total" soma o valor de todos os pedidos do dia (igual ao card "Valor Total").

### 56.2 Texto gerado
```
RELATÓRIO DE VENDAS — 29/09/2026 (terça-feira)
Posição das 17h (pedidos cadastrados até as 17:00)

Linhas do dia: 8
Banda larga: 1
Migração (titularidade): 1
Portabilidade: 3
Linha nova: 2
Renovação: 1
Aparelho: 1
Telefone fixo: 0
Claro Monitor: 2

Valor total: R$ 3.628,20
```
Correspondência com os grupos do NeoCRM (`RELATORIO_ROTULOS`, deriva de `DIARIA_TIPOS_VENDA`): Banda larga = `BANDA LARGA - Novo`; Migração = `VOZ - Tranf. Titularidade`; Portabilidade = `VOZ - Portabilidade`; Linha nova = `VOZ - Novo`; Renovação = `VOZ - Renovação`; Aparelho = `APARELHO`; **Telefone fixo = `SVA FIXA`**; Claro Monitor = `SVA MÓVEL`. Um tipo de venda novo acrescentado em `DIARIA_TIPOS_VENDA` entra sozinho no texto (com o rótulo do card). Fora do texto, por decisão do usuário: contratos, ticket médio, NET-TV e M2M (continuam contando no valor total).

### 56.3 Testes
`test_relatorio_17h.js` (34): botão ao lado do Modo TV, corte às 17h (16:59 entra; 17:00 fica de fora, inclusive quando o horário vem em UTC), contagem por tipo, linhas e valor, texto linha a linha, aviso de parcial, dia sem vendas, abrir/editar/copiar (com os dois métodos de cópia e a mensagem de erro), WhatsApp, fechar (Esc, X, fora), troca de dia, botão escondido do consultor e no Modo TV.

### 56.4 Publicado (30/09/2026, 20:00)
- Antes de publicar, o painel no ar (MD5 `31fe7674…`) era idêntico ao `oficial/main` (9bef84b): nada por fora. Enviado por SSH para arquivo temporário e trocado só depois de o MD5 bater: **`41a250fdc0f8572807cdbd6d11f46df7`**, igual no arquivo gerado, no servidor e no site público. Backup no servidor: `~/deploy_backups/painel_clientes_apex_20260930_195957_antes_relatorio_17h.html`. Vigia atualizado.
- **Reverter:** copiar esse backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. Não há mudança de banco nem de função.
- Suíte: 44 testes passam; a única falha é `test_pedidos_alerta.js` por falta do pacote `exceljs` nesta máquina (já falhava antes).

## 57. Correção: rolagem "infinita" em branco e janela do relatório fora da tela (30/09/2026)

**Problema (relatado pelo usuário com vídeo, logo depois da publicação do relatório das 17h):** a página rolava sem parar e a janela do relatório aparecia lá embaixo, fora da parte visível. Reproduzido na demonstração: com o iframe do dashboard em 4.972 px, a janela abria a 2.407 px do topo da tela.

**Causas (duas):**
1. **Altura do iframe só crescia.** O painel ajusta a altura do iframe do dashboard ao conteúdo (`ajustarAltura` em `loadProducaoDashboard`), mas medindo `documentElement.scrollHeight`, que nunca é menor que a altura atual do próprio iframe. Depois de abrir a Visão Geral (alta), trocar para a Visão Diária (curta) deixava milhares de pixels em branco. Além disso o iframe tinha `min-height:2400px` fixo.
2. **A janela do relatório usava `position:fixed` comum.** Dentro de um iframe alto o "fixed" fica no meio da caixa inteira do iframe. O analítico já tinha a correção (`ajustarPosicaoDrilldown`, que calcula o trecho visível do iframe pela janela externa); a janela do relatório não usava.

**Correção:**
- `ajustarAltura` passa a medir o **corpo** do dashboard (`body.getBoundingClientRect().height`) e o `min-height` do iframe caiu de 2400px para 400px: a altura acompanha o conteúdo de cada aba, para cima e para baixo (Visão Diária: página total de 5.238 px → 1.161 px na demonstração).
- `ajustarPosicaoDrilldown` passou a posicionar **as duas janelas** (analítico e relatório), com o cálculo extraído para a função pura `calcularPosicaoOverlay` (testável). Abrir o relatório chama o posicionamento e o foco no texto usa `preventScroll` (antes o foco podia rolar a página até o campo).
- Conferido no navegador (desktop 1366×768 e celular 375×812): a janela abre dentro da tela, sem mexer na rolagem, com os botões visíveis.

**Testes:** `test_relatorio_17h.js` (45): casos do cálculo de posição (página rolada, topo, fim da página, tela baixa, limite de altura do cartão) e verificações do código para a medição pelo corpo, o posicionamento das duas janelas, o `preventScroll` e a ausência do `min-height:2400px`; o teste falha no painel anterior.

### 57.1 Publicado (30/09/2026, 20:14)
- Antes de publicar, o painel no ar (MD5 `41a250fd…`) era idêntico ao `oficial/main` (40465e1): nada por fora. Enviado por SSH para arquivo temporário e trocado só depois de o MD5 bater: **`e7d1133bd2d15c44c355d72791062812`**, igual no arquivo gerado, no servidor e no site público. Backup no servidor: `~/deploy_backups/painel_clientes_apex_20260930_201405_antes_correcao_scroll.html`. Vigia atualizado.
- **Reverter:** copiar esse backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. Não há mudança de banco nem de função.
- Suíte: 44 testes passam; a única falha é `test_pedidos_alerta.js` por falta do pacote `exceljs` nesta máquina (já falhava antes). A conferência no computador real do usuário ainda depende dele (o vídeo enviado era do celular filmando o notebook, sem nitidez).

## 58. Dashboard de Produção: página centralizada e 4 cartões numa linha (30/09/2026)

- **Problema:** depois da centralização da seção 55, os 4 cartões do topo (Valor Total, Pedidos, Ticket Médio, Taxa de Perda) passaram para duas linhas (colunas de largura fixa 180–260px) e a coluna dos filtros (280px, à esquerda) ficava vazia quando a página rolava, empurrando o conteúdo para a direita.
- **Regra:** os filtros (Grupo, Filtrar por data, Vendedor(es), Etapa, Limpar tudo) viram **uma faixa horizontal no topo**; o conteúdo inteiro fica **num bloco central** (máx. 1240px, margens iguais). Os 4 cartões ficam **sempre em 4 colunas iguais**, com fonte `clamp(15px, 2vw, 24px)` (diminui em tela estreita); só abaixo de 560px de largura passam a 2 por linha.
- **Não mudam:** Visão Diária, Pedidos em Alerta e Modo TV (já eram coluna única / tela cheia).
- **Só CSS** (`_dashboard_producao.html`, bloco "Página centralizada"). Sem mudança de banco nem de função. Testes: `test_dashboard_ajustes.js` (52).
- Conferido na demonstração local em 1366px (4 cartões em linha, filtros em faixa única) e 1800px (conteúdo centralizado, margens de 117px de cada lado). Suíte: 44 passam; a única falha é `test_pedidos_alerta.js` por falta do `exceljs` nesta máquina (já falhava antes).
### 58.1 Publicado (30/09/2026, 20:24)
- Antes de publicar, o painel no ar (MD5 `e7d1133b…`) era idêntico ao `oficial/main` (d94d454): nada por fora. Enviado por SSH para arquivo temporário e trocado só depois de o MD5 bater: **`d4ef7baa38473ec5bbff93a67da6ebcf`**, igual no arquivo gerado, no servidor e no site público. Backup no servidor: `~/deploy_backups/painel_clientes_apex_20260930_202344_antes_layout_centralizado.html`. Vigia atualizado.
- **Reverter:** copiar esse backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. Não há mudança de banco nem de função.

## 59. Monitoramento Leads — ligações manuais x leads (01/10/2026)

Pedido do usuário: a partir de outubro/2026 os leads ficam com 4 pessoas (Caio, Gabriel Macedo, Luria, Mariana) e é preciso acompanhar de perto se elas ligam, tratam e vendem. A telefonia não tem API; o relatório de chamadas manuais chega em Excel. Spec: `docs/superpowers/specs/2026-10-01-monitoramento-leads-design.md`; plano: `docs/superpowers/plans/2026-10-01-monitoramento-leads.md`. **Status: publicado em 01/10/2026 (ver 59.7).**

### 59.1 Onde fica e quem vê
- **Digital → "Monitoramento Leads"** (sub-aba ao lado de "Leads"): só **admin e supervisor**. O consultor não vê a barra de sub-abas. A sub-aba só é escondida na tela; a proteção real é do banco (as RPCs recusam quem não é admin/supervisor e a tabela `ligacoes_manuais` tem RLS).
- **Pedidos Parados → "Meus leads para tratar"**: só o **consultor** que tem linha em `leads_equipe` com `profile_id` = login dele. Vê apenas os próprios leads em aberto (de todas as abas), com tentativas e última ligação. Nunca lê `ligacoes_manuais`. Consultor sem vínculo não vê a seção (nem aviso nem erro: quase todos os consultores não recebem lead).
- Mês do monitoramento = a aba da planilha escolhida (mesmas pílulas da Digital, seção 54).

### 59.2 Telefone e "número de lead"
`chave_tel` = DDD + 8 últimos dígitos (tira o `55` quando há 12+ dígitos; ignora o 9º dígito), igual em SQL (`public.chave_tel`) e em JS (`chaveTel`). "Número de lead" = telefone presente em qualquer aba de `leads`. Telefone com menos de 10 dígitos não casa com ninguém.

### 59.3 Upload do relatório
Botão "Escolher arquivo" (Excel/CSV da telefonia). Colunas obrigatórias: `ID`, `Usuario`, `Telefone`, `Status`, `DataHora_Geracao` (o resto é opcional; o nome da coluna ignora acento, caixa e espaços). Grava em `ligacoes_manuais` por `upsert` no `id`, em lotes de 500: reenviar o mês inteiro não duplica. Mostra lidas / novas / já existiam / inválidas e quem da equipe não aparece no arquivo. Horário do relatório = São Paulo (`-03:00`). Linha com ID vazio ou data fora do formato é contada como inválida e não é enviada.

### 59.4 O que a página mostra (nesta ordem)
1. Cards dos consultores monitorados (leads, vendas, conversão, perdidos, em andamento, sem contato, receita, sem ligação). Clicar filtra os blocos abaixo.
2. Upload.
3. **Fila de leads sem ligação** (em aberto, mais antigo primeiro; vermelho acima do SLA de 24 h).
4. **Cadência**: abaixo do mínimo (1 a 2 tentativas) e acima do teto (mais de 10) — padrões 3 e 10.
5. **Placar do dia**: ligações para lead hoje contra a meta (padrão 80), atendidas, leads tocados, minutos, hora da última.
6. **Qualidade**: taxa de atendimento, duração média falada, conversas boas (≥ 60 s) e atendidas tabuladas "SEM CONTATO".
7. **Inconsistências**: "sem contato" com 3+ ligações; "cliente não responde" com menos de 3 tentativas; venda sem nenhuma ligação.
8. **Tabela por consultor**, com "Os consultores de leads" e "Todos os consultores": ligações manuais, para leads, % do total, atendidas, leads diferentes, tentativas por lead e as janelas hoje/ontem/7 dias/30 dias (sempre relativas a hoje); o período De/Até (padrão = mês corrente) vale para os totais.
9. **Equipe de leads e metas** (só admin): nome na planilha, usuário na telefonia, perfil do painel, monitorar; metas `min_tentativas`, `max_tentativas`, `meta_ligacoes_dia`, `conversa_boa_seg`, `sla_primeira_ligacao_h` (guardadas em `config.monitor_leads_metas`).
- Excel (SheetJS, **sem cores**; a ExcelJS colorida só existe no Dashboard de Produção): fila + cadência + inconsistências, e a tabela por consultor.

### 59.5 Banco (migration `supabase/migrations/20261001000000_monitoramento_leads.sql`, rollback em `supabase/rollback/`)
Aditiva. Cria `chave_tel`, `norm_nome`, `ligacoes_manuais` (RLS admin/supervisor), `leads_equipe` (leitura: o próprio perfil e admin/supervisor; escrita: admin), as RPCs `monitor_leads_leads`, `monitor_ligacoes_por_usuario`, `monitor_ligacoes_resumo` (admin/supervisor) e `meus_leads_para_tratar` (consultor vinculado), e semeia `leads_equipe` com Caio / Gabriel / Luria / Mariana (`profile_id` vazio: o admin liga cada um no editor). Verificação: `supabase/tests/monitoramento_leads_check.sql` (transação com rollback). **Ordem de entrada no ar:** migration primeiro, depois o painel (sem a migration as telas novas mostram "não foi possível carregar" e o resto não quebra).

### 59.6 Decisões e limites
- "Gabriel" na planilha de leads é o Gabriel Macedo (`apex.gabrielM`); o outro Gabriel (`apex.gabriels`) não recebe lead.
- A hora da última ligação aparece no placar do dia; o alerta "parado há X h" e o link para a gravação ficaram para depois (o campo `gravacao` já é guardado).
- Fora do escopo: API da telefonia, aviso por Slack/WhatsApp, o consultor ver o próprio placar de ligações, ajustar "Meus leads e retornos" da Digital para usar `leads_equipe`.
- `test_conversao_vendas.js` tem 3 falhas que já existem no `oficial/main` (filtros "Hoje" / "Últimos 7 dias" dependem do horário da máquina); não são desta feature.
- Testes: `test_monitoramento_leads.js` (dados fictícios).

### 59.7 Publicado (01/10/2026, ~16:30)
- **Banco (antes do painel):** migration `monitoramento_leads` aplicada no Supabase `apex` (projeto `mdgfboijyqfkggcrhptn`). Antes, conferido que as tabelas e funções não existiam e que `leads` tem as colunas usadas (1.454 leads). O script `supabase/tests/monitoramento_leads_check.sql` rodou em produção dentro de transação com rollback, sem nenhum erro (chave de telefone, permissões de admin, consultor vinculado e anônimo). Depois: nenhum dado fictício ficou, `ligacoes_manuais` vazia e `leads_equipe` com Caio, Gabriel, Luria e Mariana (sem perfil ligado ainda).
- **Painel:** o painel no ar (MD5 `703c65cc…`) era idêntico ao `oficial/main`, então não havia nada publicado por fora. Enviado por SSH para arquivo temporário e trocado só depois de o MD5 bater: **`91e2c666aacc89b09ff6c5a3dd5d6b6f`**, igual no arquivo gerado, no servidor e no site público. A tela carrega sem erros no console e as funções novas existem. Backup no servidor: `~/deploy_backups/painel_clientes_apex_20261001_162921_antes_monitoramento_leads.html`.
- **Reverter o painel:** copiar esse backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. **Reverter o banco:** rodar `supabase/rollback/20261001000000_monitoramento_leads_rollback.sql` (só depois de reverter o painel; apaga as ligações importadas e a lista da equipe).
- **Falta fazer (usuário):** em Digital → Monitoramento Leads → "Equipe de leads e metas", ligar cada pessoa ao perfil do painel; depois, enviar o primeiro relatório de ligações manuais.

## 60. Leads: aba de Outubro, erro ao salvar a equipe, fila "mostrar menos" e "Meus leads" para todo consultor (01/10/2026)

Pedido do usuário (01/10): (1) erro ao salvar a equipe de leads; (2) a planilha já tem a aba de outubro; (3) opção de mostrar menos em "Leads sem nenhuma ligação"; (4) mostrar os leads em Pedidos Parados para todo consultor que tiver pelo menos um lead, sem o Repique. **Status: publicado em 01/10/2026 (ver 60.7).**

### 60.1 Erro "cannot insert a non-DEFAULT value into column id"
- Causa: `leads_equipe.id` é `GENERATED ALWAYS AS IDENTITY`. O editor (seção 59.4, item 9) salvava as pessoas já gravadas com `upsert(..., { onConflict: 'id' })`, mandando o `id` — o Postgres recusa qualquer valor explícito numa identidade ALWAYS, mesmo que a linha já exista. Por isso nenhuma das 4 pessoas (Caio, Gabriel, Luria, Mariana) conseguiu ser ligada ao perfil do painel.
- Correção (só no painel, sem DDL): quem já existe é salvo com `update(...).eq('id', id)`, sem o `id` no corpo. Como `profile_id` é único (`uq_leads_equipe_profile`), quem troca de perfil é liberado (`profile_id = null`) antes, para que trocas A↔B não colidam.

### 60.2 Aba de Outubro (a sync estava misturando outubro em setembro)
- O time **renomeou** a aba de Setembro (gid `1292366194`) para "LEADS CLARO B2B APEX - OUTUBRO" e copiou Setembro para uma aba nova "LEADS CLARO B2B APEX - SETEMBRO 26" (gid `1519521435`). O gid não muda ao renomear, então a `sync-leads` continuou lendo o gid antigo como SETEMBRO: às 13:40 de 01/10 já havia **31 leads criados em outubro gravados como SETEMBRO**, e a Setembro de verdade parou de atualizar.
- Correção em `edge_function_sync_leads.ts` (`SHEET_TABS`): SETEMBRO → gid `1519521435`; OUTUBRO (novo) → gid `1292366194`. A estrutura das colunas é a mesma (consultor na coluna sem cabeçalho antes de STATUS — já tratado na seção 54). A pílula "Outubro" aparece sozinha (as pílulas vêm dos dados) e abre por padrão por ser o mês mais recente.
- **Lição:** o gid é da aba, não do nome. Sempre que o time mexer nas abas, conferir nome × gid em `https://docs.google.com/spreadsheets/d/<id>/htmlview` antes de mexer no `SHEET_TABS`.

### 60.3 Limpeza das cópias erradas (depois de reimplantar a sync)
Script `supabase/tests/leads_outubro_corrige_aba.sql`: depois de reimplantar a `sync-leads` e clicar "Atualizar agora", apaga de SETEMBRO só os leads que já existem em OUTUBRO (mesmo `id`) — passo A mostra a lista, passo B apaga dentro de transação para conferir antes do `commit`. `leads_followups` liga por `lead_id`, então os retornos continuam valendo. Conferido em 01/10: nenhum id da aba Outubro está na aba Setembro 26 da planilha.

### 60.4 "Leads sem nenhuma ligação": mostrar menos
Com mais de 10 leads, a fila mostra só os 10 mais antigos e um botão "Mostrar todos (N)" / "Mostrar menos" (`ML_FILA_CURTA = 10`, `mlEstado.filaTodos`). O resumo e o Excel continuam com a fila inteira.

### 60.5 "Meus leads para tratar" para todo consultor com lead (sem Repique)
- Migration `supabase/migrations/20261001200000_meus_leads_por_nome.sql` (rollback em `supabase/rollback/`, verificação em `supabase/tests/meus_leads_por_nome_check.sql`, sempre com rollback). Aditiva: troca `meus_leads_para_tratar()` (mesma assinatura) e cria `meus_leads_nomes()` (interna) e `meus_leads_vinculado()` (boolean).
- O consultor é reconhecido por: (1) `leads_equipe.profile_id` = login (prioridade); ou (2) **primeiro nome do perfil = nome da coluna CONSULTOR da planilha** (`norm_nome`), só se esse primeiro nome for único entre os perfis e nenhuma outra pessoa da equipe tiver esse nome ligado a outro login. Decisão do usuário: "nome + equipe".
- Em 01/10 há dois perfis "Gabriel" (`gabriel` e `Gabriels`): nenhum casa por nome; o Gabriel dos leads (Gabriel Macedo) aparece depois que o admin ligar o perfil dele no editor da equipe (agora funcionando, 60.1). Manuela e Danilo aparecem na planilha mas não têm perfil.
- Aba REPIQUE fica fora da lista e do vínculo. A seção aparece para quem tem pelo menos um lead (qualquer categoria) fora do Repique; a lista mostra os em aberto (`andamento`, `sem_contato`). O painel passou a perguntar ao banco (`meus_leads_vinculado`) em vez de ler `leads_equipe`.
- Testes: `test_monitoramento_leads.js` (162 ok) e `test_edge_function_sync_leads.js` (92 ok). Falhas já existentes e não relacionadas: `test_conversao_vendas.js` (filtros "Hoje"/"7 dias" dependem do relógio) e `test_pedidos_alerta.js` (falta `exceljs` nesta máquina).

### 60.6 Ordem para entrar no ar (cada passo só com ok do usuário)
1. Banco: aplicar a migration `meus_leads_por_nome` e rodar `meus_leads_por_nome_check.sql` (rollback).
2. Reimplantar a `sync-leads` (conector, `verify_jwt` true) → "Atualizar agora" → script 60.3.
3. Painel: comparar com o no ar, backup, enviar, MD5, `vigia_painel.ps1 -Aceitar`, registrar aqui (60.7).

### 60.7 Publicado (01/10/2026, ~17:38, horário de SP)
- **Banco:** migration `meus_leads_por_nome` aplicada no Supabase `apex`. Antes, conferido que só existia a `meus_leads_para_tratar` da seção 59. Depois, `meus_leads_por_nome_check.sql` rodou em produção dentro de transação com rollback, sem erro (nome único, nome repetido, só Repique, vínculo pela equipe, anon recusado, função interna sem EXECUTE para authenticated); conferido que `plpgsql.check_asserts` está ligado e que nenhum dado fictício ficou.
- **sync-leads:** a versão no ar (v9) era a do `oficial/main`; reimplantada como **v10** (`verify_jwt` true) com o `SHEET_TABS` novo. Limpeza das cópias erradas (60.3): ver 60.8.
- **Painel:** o painel no ar (MD5 `91e2c666…`) era idêntico ao `oficial/main` (nada publicado por fora). Enviado por SSH para arquivo temporário e trocado só depois de o MD5 bater: **`e7a6de56cee3e7530684c742e1cd41a9`**, igual no arquivo gerado, no servidor e no site público. Vigia atualizado (`-Aceitar`). Backup no servidor: `~/deploy_backups/painel_clientes_apex_20261001_203829_antes_leads_outubro.html`.
- **Reverter o painel:** copiar esse backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. **Reverter o banco:** `supabase/rollback/20261001200000_meus_leads_por_nome_rollback.sql` (depois de reverter o painel). **Reverter a sync:** reimplantar a versão do `oficial/main` anterior a esta seção (mas ela volta a gravar outubro como SETEMBRO).
- **Falta fazer (usuário):** ligar o Gabriel Macedo (e quem mais quiser) ao perfil em Digital → Monitoramento Leads → "Equipe de leads e metas" — o editor agora salva.

### 60.8 Limpeza feita (01/10/2026, ~17:45)
- O usuário clicou "Atualizar agora" às 17:41 (sync-leads v10): OUTUBRO passou a ter **27** leads (igual à aba da planilha).
- Cópias erradas em SETEMBRO (mesmo `id` que em OUTUBRO): **22** (18 ainda sem consultor + 4 do Gabriel), todas criadas em 01/10. Apagadas com ok do usuário, numa transação que só gravava se as contagens batessem. Resultado: **SETEMBRO 851** (= aba "SETEMBRO 26" da planilha), **OUTUBRO 27**, AGOSTO 154, REPIQUE 427.
- Os "31 leads de outubro" de 60.2 eram contados em UTC: 9 deles entraram entre 21h e 0h de 30/09 (horário de SP) e são de setembro de verdade — ficaram onde estavam.

### 60.9 Equipe de leads completada (01/10/2026, noite)
- Pedido do usuário: ligar à equipe todos os consultores com pelo menos um lead na planilha. O próprio usuário já tinha ligado Caio, Gabriel (Macedo), Luria e Mariana pelo editor (monitorar = sim).
- Gravados com ok do usuário (`monitorar = false`, para não entrarem nos cards do Monitoramento; dá para marcar no editor): Giovanna → Giovanna Firmina, Henrique → Henrique Pavin, Lucas → Lucas Izidoro, Victoria → Victoria Horni e **Manuela → Manuella Bento** (o login tem dois "L" e a planilha um — por isso a regra do primeiro nome não pegava).
- Ficaram de fora: Danilo (sem login; saiu da empresa — os leads em aberto dele precisam de novo dono na planilha), Rafael (admin; Pedidos Parados é só de consultor) e quem só tem lead no Repique (Yasmin, Bianca).

## 61. "Meus leads para tratar" vira sub-aba da Digital, separada por mês, com status e OBS da planilha (01/10/2026)

Pedido do usuário (01/10): (1) separar os leads do consultor por mês (Agosto, Setembro, Outubro) em abinhas; (2) mostrar o status que está na planilha e a última movimentação; (3) tirar a seção de Pedidos Parados e criar uma sub-aba própria na Digital, como a "Monitoramento Leads", que só o consultor vê. A seção "Meus leads e retornos" (Digital → Leads) continua como está. **Status: publicado em 01/10/2026 (ver 61.6).**

### 61.1 Onde fica e quem vê
- Digital ganha a sub-aba **"Meus leads para tratar"** (`data-digital-sub="meus"`, bloco `#digitalSubMeus`). Aparece só para o **consultor** que tem pelo menos um lead fora do Repique (`meus_leads_vinculado()`, seção 60.5). A barra de sub-abas passa a aparecer para esse consultor (Leads | Meus leads para tratar); admin/supervisor continuam com Leads | Monitoramento Leads e nunca veem a do consultor. Consultor sem lead: Digital como antes, sem barra.
- Pedidos Parados volta a ter só os pedidos (não chama mais `meus_leads_para_tratar`).
- O vínculo é verificado ao abrir a Digital (`digitalSubPreparar` → `plCarregar` → `digitalSubBarra`); abrir a sub-aba recarrega os leads.

### 61.2 Dentro da sub-aba
- Pílulas por mês (`#plAbaPills`, mesma ordem da Digital: o mês mais recente primeiro e aberto por padrão), cada uma com a quantidade de leads em aberto. Mês novo na planilha (seção 60.2) aparece sozinho. Resumo (sem ligação, retorno atrasado, esfriando, para hoje) e lista valem para o mês escolhido.
- Cada lead mostra o **status da planilha** em etiqueta (`.badge.plStatus`; vazio = "sem status") e a **OBS da planilha** (`.plObs`, só quando preenchida), além de tentativas, última ligação e agendar retorno / marcar feito.
- "Última movimentação": a planilha não guarda data de edição por linha; o que existe é o STATUS e a OBS que o consultor anotou — é o que aparece.

### 61.3 Banco
Migration `supabase/migrations/20261001300000_meus_leads_obs.sql` (rollback em `supabase/rollback/`): recria `meus_leads_para_tratar()` com a coluna `obs` no fim (mudar o retorno exige drop + create). Regras de vínculo e de Repique iguais à seção 60. O painel antigo funciona com a função nova.

### 61.4 Atualização dos dados
Os leads só mudam quando alguém (admin/supervisor) clica "Atualizar agora" na Digital: a `sync-leads` não tem agendamento (o cron existe só para a produção NeoSales). O consultor vê a mudança ao abrir/recarregar a sub-aba depois da sincronização.

### 61.5 Testes
`test_monitoramento_leads.js` (182 ok): pílulas por mês e contagem, troca de mês, status e OBS, seção fora de Pedidos Parados, sub-aba só do consultor com lead, admin não vê nem abre, reset limpa as pílulas. Falhas antigas e não relacionadas: `test_conversao_vendas.js` (relógio) e `test_pedidos_alerta.js` (falta `exceljs`).

### 61.6 Publicado (01/10/2026, ~19:22, horário de SP)
- **Banco:** migration `meus_leads_obs` aplicada no Supabase `apex` (antes: a função era a da seção 60 e nada dependia dela). Conferido com um consultor real simulado em transação com rollback (Giovanna: Agosto 8 em aberto, 6 com OBS; Setembro 20, 13 com OBS; nenhum do Repique) e que anon continua sem EXECUTE.
- **Painel:** o painel no ar (MD5 `e7a6de56…`) era idêntico ao `oficial/main` (nada publicado por fora). Enviado por SSH para arquivo temporário e trocado só depois de o MD5 bater: **`8b66271b27275bfc0a9bc9d1278e6af5`**, igual no arquivo gerado, no servidor e no site público. Vigia atualizado (`-Aceitar`). Backup no servidor: `~/deploy_backups/painel_clientes_apex_20261001_222218_antes_meus_leads_digital.html`.
- **Reverter:** copiar esse backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`; depois (opcional) `supabase/rollback/20261001300000_meus_leads_obs_rollback.sql`.

## 62. Sincronização automática dos leads a cada 30 minutos, com trava de mês (01/10/2026)

Pedido do usuário (01/10): os leads da planilha passarem para o painel sozinhos, sem precisar clicar "Atualizar agora". Pedido junto: a trava de segurança contra aba renomeada (o incidente da seção 60.2). **Status: publicado em 01/10/2026 (ver 62.5).**

### 62.1 Como funciona
- Job `sync-leads-auto` no pg_cron (migration `supabase/migrations/20261001400000_sync_leads_cron.sql`, rollback em `supabase/rollback/`): nos minutos **22 e 52** de cada hora chama a `sync-leads` com o header `x-cron-secret`, lido do Vault (`sync_producao_cron_secret`, o mesmo da sync-producao). Longe da sync-producao (minuto 7) e dos múltiplos de 15 do alerta.
- A `sync-leads` confere o header contra o secret `SYNC_CRON_SECRET` em tempo constante; secret vazio nunca libera. Sem o header certo, continua exigindo admin/supervisor logado (botão "Atualizar agora" igual). Implantada com `verify_jwt = false` porque o cron não manda JWT — a função faz a autenticação ela mesma (mesmo padrão da sync-producao). Conferido no ar: sem nada → 401 "Não autenticado."; segredo errado → 401; token falso → 401 "Sessão inválida."; chamada como o cron → 200 com `origem: "cron"`.
- A resposta traz `origem` ("cron" ou "manual"). O status da Digital diz "(automática a cada 30 min)".

### 62.2 Trava de mês
- Antes de gravar qualquer lead, `verificarTrava()`: se uma aba de MÊS (AGOSTO, SETEMBRO, OUTUBRO...) trouxer **mais de 10** leads criados num mês **posterior** ao dela (1 a 5 meses depois, no horário de São Paulo), a sincronização inteira para sem gravar nada. Mês anterior não trava (lead antigo colado numa aba nova; dezembro numa aba de janeiro conta como anterior). Repique não é mês; lead sem data não conta.
- Limite 10 (e não 5): em 01/10 a aba Setembro da planilha já tinha 4 leads de outubro lançados nela; a aba renomeada da seção 60.2 trouxe 22.
- Vale também para o botão manual (resposta 409 com a mensagem).

### 62.3 Aviso de falha
- Qualquer falha (trava, aba fora do ar/sem cabeçalho, planilha vazia, erro ao gravar) é gravada em `config.leads_sync_erro` ("data — motivo"); rodada com sucesso limpa (vazio).
- Digital mostra o aviso em vermelho embaixo do botão (`#conversaoSyncErro`), só para admin/supervisor. O consultor não vê.
- O que fazer se aparecer a trava: abrir `https://docs.google.com/spreadsheets/d/<id>/htmlview`, conferir nome × gid de cada aba e corrigir `SHEET_TABS` (seção 60.2); nada foi gravado enquanto a trava estava ativa.

### 62.4 Testes
`test_edge_function_sync_leads.js` (109 ok: mês em SP, trava com o caso de 01/10, tolerância, mês anterior, virada de ano, Repique, sem data, comparação do segredo, a trava antes do upsert) e `test_monitoramento_leads.js` (186 ok: aviso para admin, some sem erro, consultor não vê). Falhas antigas e não relacionadas: `test_conversao_vendas.js` (relógio) e `test_pedidos_alerta.js` (falta `exceljs`).

### 62.5 Publicado (01/10/2026, ~19:40, horário de SP)
- **sync-leads v11** (`verify_jwt` false) — testes de acesso da 62.1 feitos no ar; chamada de teste como o cron às 19:38 gravou 1.464 leads (Agosto 154, Setembro 851, Outubro 32, Repique 427) e deixou `leads_sync_erro` vazio.
- **Cron** `sync-leads-auto` (`22,52 * * * *`) ativo; primeira rodada automática às 19:52.
- **Painel:** o no ar (MD5 `8b66271b…`) era idêntico ao `oficial/main`. Publicado **`5a326f658a98990a138d578e19e531a6`** (gerado = servidor = site). Vigia atualizado. Backup: `~/deploy_backups/painel_clientes_apex_20261001_193954_antes_sync_leads_auto.html`.
- **Desligar só a automação:** `supabase/rollback/20261001400000_sync_leads_cron_rollback.sql` (o botão continua). **Reverter o painel:** copiar o backup de volta. **Reverter a função:** reimplantar a versão do `oficial/main` anterior a esta seção com `verify_jwt` true.

## 63. Sincronização horária da produção (NeoSales) passa para o minuto 59 (01/10/2026)

- Pedido do usuário: o relatório das 17h (seção 56) corta em 16:59 e tem que sair até 17:00. Com o job no minuto 7, os dados mais novos disponíveis às 17:00 eram os das 16:07.
- Job `sync-producao-horario`: `7 * * * *` → **`59 * * * *`** (migration `supabase/migrations/20261001500000_sync_producao_minuto_59.sql`, rollback em `supabase/rollback/`). Aplicado em 01/10 ~19:45 (SP). Só muda o horário; o comando é o mesmo da seção 50.
- Sem lacuna: a janela da consulta vem do cursor (última execução ok) com 15 min de sobreposição; a 1ª rodada no minuto 59 cobre ~67 min, abaixo do limite diurno de 85 min da API (seção 50).
- Agenda dos jobs depois da mudança: `sync-producao-horario` 59 · `sync-leads-auto` 22 e 52 (seção 62) · `alerta-sync-producao` a cada 15 min · `sync-producao-reconciliar` 02:37 UTC (23:37 SP).
- Limite: o que o consultor cadastrar no NeoCRM entre 16:59 e 17:00 entra só na rodada das 17:59.

## 64. "Meus leads para tratar": leads para resgatar, WhatsApp com mensagem pronta, retorno em 1 clique e placar de ligações (01/10/2026)

Pedido do usuário (01/10): (1) confirmar que a lista mostra só leads que não viraram venda nem venda perdida — e incluir "não obtive contato"; (2) botão de WhatsApp com mensagem pronta para "ressuscitar" o lead, dizendo "da Claro Empresas"; (3) o consultor ver quantas ligações fez hoje para os leads, comparado com a média, com orientação (ligar mais / insistir mais / ligar menos para o mesmo lead), sem ver os números do Monitoramento; (4) "algo que facilite o consultor a retornar para os leads". **Status: publicado em 01/10/2026 (ver 64.6).**

### 64.1 Quais leads aparecem
- Continua: em andamento (EM NEGOCIAÇÃO, AGUARDANDO DOCUMENTAÇÃO, AGENDADO RETORNO, AGUARDANDO CLIENTE DECIDIR, PEDIDO EM ANÁLISE e qualquer status novo) e sem status. Fora: venda e os perdidos.
- Não existe status "não obtive contato" na planilha; o equivalente é **"CLIENTE NÃO RESPONDE"** (decisão do usuário: entra). Aparece com a etiqueta **"para resgatar"** e um chip no resumo; nos números da Digital/Dashboard continua perdido.

### 64.2 WhatsApp com mensagem pronta
Botão "WhatsApp" em cada lead com telefone (`https://wa.me/55DDD...?text=`, mesmo `ppEscolherTelefone` de Pedidos Parados), com o primeiro nome do lead e do consultor e "da Claro Empresas". Sem preço (não fica desatualizada). Texto por situação (`plTipoMensagem`): **resgatar** (não responde / sem status), **negociação** (em negociação, aguardando decidir, status desconhecido), **documentação**, **retorno** (agendado retorno, pedido em análise).

### 64.3 Retorno em 1 clique
Botões "Amanhã" e "Em 3 dias" em cada lead gravam o retorno direto em `leads_followups` (tipo retorno), sem abrir o formulário — o consultor manda o WhatsApp e já deixa o próximo contato marcado.

### 64.4 Placar do consultor
- Cartão no topo da sub-aba (`#plPlacar`): "Você fez X ligações para os seus leads hoje; a média da equipe é Y" + "Ligue mais hoje" (abaixo de 80% da média) ou "Acima da média — continue assim!"; "Insista mais" (leads em aberto com 1 a min−1 tentativas); "Ligue menos para o mesmo lead" (mais que o teto). Metas de `config.monitor_leads_metas` (padrão 3 / 10).
- RPC `meu_placar_ligacoes(p_ref)`: só as ligações do login (pelo `leads_equipe.usuario_telefonia`) e a média agregada da equipe; nunca números de outra pessoa; o consultor continua sem ler `ligacoes_manuais`.
- Só aparece com usuário da telefonia preenchido e algum relatório de ligações importado (em 01/10 à noite `ligacoes_manuais` já tinha 17.497 ligações de 01/09 a 01/10; só Caio, Gabriel, Luria e Mariana tinham usuário da telefonia).

### 64.5 Banco e testes
Migration `supabase/migrations/20261001600000_meus_leads_resgatar_placar.sql` (rollback em `supabase/rollback/`). `test_monitoramento_leads.js` 213 ok. Falhas antigas e não relacionadas: `test_conversao_vendas.js` (relógio) e `test_pedidos_alerta.js` (falta `exceljs`).

### 64.6 Publicado (01/10/2026, ~20:22, horário de SP)
- **Banco:** migration `meus_leads_resgatar_placar` aplicada (antes: lista da seção 61, placar inexistente). Conferido simulando o Caio em transação com rollback, com ligações fictícias de hoje (3 dele para lead + 1 para número que não é lead + 7 de outra pessoa): a lista passou a ter 96 leads, 21 deles para resgatar; o placar somou só as ligações para lead e a média da equipe; anon sem EXECUTE; nada fictício ficou.
- **Painel:** o no ar (MD5 `5a326f65…`) era idêntico ao `oficial/main`. Publicado **`69278d1c26ac43d442d89e58512c6339`** (gerado = servidor = site). Vigia atualizado. Backup: `~/deploy_backups/painel_clientes_apex_20261001_202145_antes_meus_leads_whatsapp.html`.
- **Reverter:** copiar o backup de volta; depois (opcional) `supabase/rollback/20261001600000_meus_leads_resgatar_placar_rollback.sql`.

## 65. Ligações de usuários da Eagle (eagle.*) ficam fora do monitoramento (01/10/2026)

- Pedido do usuário: desconsiderar todos os usuários da telefonia que começam com "eagle" (não fazem parte da operação da Apex).
- Antes: 8.682 das 17.497 ligações importadas eram da Eagle (19 usuários); 150 delas foram para números de lead da Apex e inflavam as **tentativas** dos leads (Meus leads para tratar e Monitoramento) e a tabela "Todos os consultores". A média do placar do consultor (seção 64) já não contava a Eagle.
- **Banco** (migration `supabase/migrations/20261001700000_ligacoes_ignora_eagle.sql`, rollback em `supabase/rollback/`): gatilho `ligacoes_manuais_ignora_eagle` (BEFORE INSERT OR UPDATE) descarta qualquer ligação com usuário começando por "eagle" (sem diferença de maiúsculas/espaços) — mesmo padrão do `producao_pedidos_ignora_gross`, vale até para abas com o painel antigo. As 8.682 ligações da Eagle foram apagadas com ok do usuário (os Excel originais continuam com ele). Conferido: ficaram 8.815 ligações, 0 da Eagle; teste em transação com rollback: eagle.* descartada, apex.* gravada.
- **Painel:** o upload ignora as linhas eagle.* (`mlEhEagle`), não as envia e mostra o cartão "Ignoradas (Eagle)"; arquivo só da Eagle é recusado com mensagem explicando. "apex.eagleton" (não COMEÇA com eagle) entra normalmente.
- Testes: `test_monitoramento_leads.js` 219 ok. Falhas antigas e não relacionadas: `test_conversao_vendas.js` (relógio) e `test_pedidos_alerta.js` (falta `exceljs`).
- **Publicado (01/10/2026, ~20:47, horário de SP):** banco antes do painel (gatilho + exclusão). Painel no ar (MD5 `69278d1c…`) era idêntico ao `oficial/main`; publicado **`0b538da41c13320f503fc2f3fcdf496f`** (gerado = servidor = site), vigia atualizado. Backup: `~/deploy_backups/painel_clientes_apex_20261001_204735_antes_ignora_eagle.html`. Reverter: copiar o backup de volta; rollback do gatilho em `supabase/rollback/` (as ligações da Eagle só voltam reenviando o Excel).

## 66. Cadastro Diário: a matriz "Vendas Diárias por Vendedor" mostra todos os consultores da Apex (01/10/2026)

- Pedido do usuário: na aba Cadastro Diário (Dashboard de Produção) não apareciam consultores como Manuella, Vitoria Brito, Victoria, Giovanna — "todos os consultores da Apex precisam estar nesse painel".
- Causa: `renderVendorDailyMatrix()` montava as linhas só com quem tinha pedido cadastrado no mês selecionado (com os filtros aplicados); quem zerou no mês não ganhava linha.
- Correção:
  - Banco (migration `supabase/migrations/20261001800000_equipe_vendedores.sql`, rollback em `supabase/rollback/`): RPC `equipe_vendedores()` devolve o nome (NeoCRM, maiúsculo — o mesmo de `producao_pedidos.usuario`) de cada consultor de `consultor_neo` (18 em 01/10, inclusive admins que vendem: Isabelly, Rafael). `security definer` porque o consultor só vê a própria linha de `consultor_neo`; devolve só nomes, que já aparecem no dashboard.
  - Painel: `loadProducaoDashboard` busca a lista e preenche o placeholder `__EQUIPE__` do template (adicionado a `RUNTIME_PLACEHOLDERS` no `build_painel.py`). Sem a lista (erro/versão antiga), a matriz funciona como antes.
  - Dashboard (`_dashboard_producao.html`): a matriz acrescenta quem é da equipe e não vendeu no mês (linha zerada, em vermelho nos dias úteis), em ordem alfabética depois de quem vendeu. Com filtro de vendedor ativo, só os marcados. Quem vendeu e não está na lista continua aparecendo.
- Testes: `test_cadastro_diario_equipe.js` (13 ok). Falhas antigas e não relacionadas: `test_conversao_vendas.js` (relógio) e `test_pedidos_alerta.js` (falta `exceljs`).
- **Publicado (02/10/2026, ~13:44, horário de SP):** banco antes do painel — `equipe_vendedores()` aplicada; conferido como consultora (simulado em transação com rollback) que devolve os 18 nomes e que anon não executa. Painel no ar (MD5 `0b538da4…`) era idêntico ao `oficial/main`; publicado **`96aba0c172aaa7a5396239a32c559fb7`** (gerado = servidor = site), vigia atualizado. Backup: `~/deploy_backups/painel_clientes_apex_20261002_134409_antes_cadastro_diario_equipe.html`. Reverter: copiar o backup de volta; depois (opcional) o rollback da função.

## 67. Sincronização automática das chamadas manuais (robô ProContact) (02/10/2026)

- **O quê:** o relatório de Chamadas Manuais do ProContact (telefonia, sem API) passa a chegar sozinho em `ligacoes_manuais`, de hora em hora, das 07h às 22h, de segunda a sábado (horário de São Paulo). O upload manual de **Digital → Monitoramento Leads** continua existindo como contingência.
- **Como:** um robô (Playwright) num repositório **privado** `apex-robo-procontact` (GitHub Actions) entra no ProContact, exporta *Relatório → Call Center → Chamadas Manuais* (do dia 1 do mês até hoje; nos dias 1 e 2, desde o dia 1 do mês anterior) e envia as linhas em lotes de 500 à Edge Function `ingest-ligacoes` (Supabase `apex`), que valida e faz `upsert` por `id` — reenviar o período inteiro não duplica. As regras do relatório são as da seção 59.3 e 65 (colunas obrigatórias, `chave_tel`, usuários `eagle*` fora, tabulação como vem).
- **Segurança:** o robô nunca recebe a chave do banco; só um token próprio (`x-robo-token`, secret `INGEST_LIGACOES_TOKEN` na função e `INGEST_TOKEN` no GitHub). Senha do ProContact só nos *secrets* do GitHub, numa conta exclusiva do robô com permissão só de relatórios. Nenhum telefone em log; sem screenshots nem *traces*. Repositório público nunca recebe segredo nem dado de cliente.
- **Banco:** migration `supabase/migrations/20261002000000_ligacoes_sync_log.sql` (rollback em `supabase/rollback/`), tabela `ligacoes_sync_log` (uma linha por execução: `ok`, `lidas`, `enviadas`, `invalidas`, `ignoradas_eagle`, período, erro curto); leitura só admin/supervisor, escrita só pela função.
- **Aviso no painel:** faixa "Sincronização das ligações parada" para admin/supervisor quando a última execução com sucesso passou de **3 h úteis** (seg–sáb, 07–22h); sem nenhuma linha no log (robô ainda não ligado) não aparece. Função `verificarSyncLigacoes()` no `_template.html`, disparada pelos mesmos pontos da faixa da seção 52.
- **Liga/desliga:** variável de repositório `ROBO_ATIVO` (`true` liga o agendamento; qualquer outro valor desliga). Execução manual: Actions → *Run workflow* → `dry` (só confere, não grava) ou `real`. Revogar acesso: trocar o token nos dois lados.
- **Spec e planos:** `docs/superpowers/specs/2026-10-01-robo-procontact-ligacoes-design.md`; planos A (banco e função), B (robô) e C (painel) em `docs/superpowers/plans/2026-10-02-robo-procontact-*.md`.
- **Riscos conhecidos:** o ProContact pode bloquear IPs do GitHub; mudança de layout quebra o robô (a falha vira linha `ok=false` no log e e-mail do GitHub); termos de uso do ProContact precisam permitir acesso automatizado (decisão do Rafael).
- **Filtro de equipe:** o robô marca no ProContact a equipe **AQUISIÇÃO - CLARO** (campo "Equipes"; as outras são TIM, GANHO e PERDIDO), como o Rafael sempre fez no export manual. Por isso as ligações da Eagle já nem chegam; o filtro `eagle*` do banco continua como segunda barreira. Configurável pela variável `EQUIPE` do robô.
- **Desempenho (descoberto em 02/10):** do GitHub o ProContact entrega ~70 KB/s e o `app.js` tem 12,9 MB sem compressão (o site manda `Cache-Control: no-store`). O robô guarda uma cópia dos arquivos estáticos (revalida por ETag, chave sem a query `?v=`) no `actions/cache`. 1ª execução ~4,5 min; as seguintes ~1,5 min (≈600 min/mês, dentro dos 2.000 gratuitos do repositório privado).
- **Entrada em operação (02/10/2026):** duas execuções reais manuais gravaram em `ligacoes_manuais` (8.885 -> 8.981 ligações, 0 duplicados, 0 `eagle*`, 0 sem `chave_tel`; repetir não altera os dados) e o agendamento foi ligado (`ROBO_ATIVO=true`, minuto :17, 07:17-22:17 de São Paulo, seg-sáb).
- **Conta do ProContact:** o robô usa hoje uma conta pessoal do gestor no ProContact (provisório; o nome de usuário não é registrado aqui porque o repositório é público). Trocar por uma conta exclusiva do robô, só de relatórios, e trocar a senha que ficou exposta nas conversas de implantação.
- **Publicado (02/10/2026, ~17:06, horário de SP):** faixa "Sincronização das ligações parada" no painel. O painel no ar (MD5 `96aba0c1…`) era idêntico ao `oficial/main` f9a2826; publicado **`0bb51c832a5f999561cac3a4ad709560`** (gerado = servidor = site; diff de +50/-0 linhas, só a faixa). Vigia atualizado. Backup: `~/deploy_backups/painel_clientes_apex_20261002_170602_antes_faixa_ligacoes.html`. Reverter: copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`; a tabela `ligacoes_sync_log` e a função `ingest-ligacoes` continuam (rollback da tabela em `supabase/rollback/20261002000000_ligacoes_sync_log_rollback.sql`). Para desligar a sincronização: `gh variable set ROBO_ATIVO --body false`.

## 68. Velocidade do lead ("Atender agora") e Mesa do Supervisor (02/10/2026)

Pedido do usuário (02/10): aumentar a conversão dos consultores e dar praticidade aos supervisores (ideias 1 e 5 do brainstorming). Spec: `docs/superpowers/specs/2026-10-02-velocidade-lead-mesa-supervisor-design.md`; plano: `docs/superpowers/plans/2026-10-02-velocidade-lead-mesa-supervisor.md`. **Status: publicado em 03/10/2026 (ver 68.8).**

### 68.1 Por quê
- Set+Out/2026: lead com 1ª ligação em menos de 15 min converteu 31,7%, contra 13–15% nos mais lentos. Em horário comercial: 36% (n=25) contra 12,8% (n=39). É um indício e não uma prova (amostra pequena). A Mesa mede de novo a cada mês (68.4).
- ~40% dos leads chegam fora do horário (pico às 21h) → o relógio conta **minutos úteis**.
- Muitos leads são atendidos pelo WhatsApp (sem ligação no ProContact) → o clique no painel registra o contato.

### 68.2 Regra do relógio
- Expediente em `config.velocidade_lead`: padrão seg–sex 08–18, sáb 08–12, sem domingo e sem feriados nacionais (os do `ppFeriados`). Cores: verde até 5 min, amarelo até 15, vermelho acima disso, "aguardando abertura" fora do expediente.
- **Contato:** é o primeiro clique em WhatsApp / Ligar / "Já falei com ele" (tabela `leads_contatos`) ou a primeira ligação manual a partir de 1 h antes da entrada do lead.
- **O status da planilha não conta**, porque os leads já chegam com status (verificado em 02/10).
- **"Esperando":** sem contato registrado e categoria `sem_contato`/`andamento`, dentro dos últimos 7 dias (`janela_dias`).
- Funções `vl*` no `_template.html`; o banco só devolve timestamps.

### 68.3 Consultor
Card **"Atender agora"** no topo de Digital → "Meus leads para tratar":
- botões WhatsApp (mensagem de 1º contato), Ligar (`tel:`) e "Já falei com ele";
- o lead sai na hora; se o banco recusar, volta e avisa.

Além disso:
- o WhatsApp da lista de baixo também registra contato;
- a recarga roda a cada 2 min desde o login, e o lead novo gera um aviso na tela (e notificação do navegador, se permitida).

### 68.4 Mesa do Supervisor (admin/supervisor)
Aba nova em "Visão geral". Mostra:
- KPIs: novos hoje, % no prazo, mediana até o 1º contato, esperando, sem dono, retornos atrasados e pedidos 🔴;
- a fila da equipe (sem telefone);
- o semáforo por consultor: esperando, no prazo, retornos, leads esfriando 5+ dias, propostas paradas 7+ dias, pedidos com o nível do Pedidos Parados, ligações hoje x média, vendas x meta (cadastro no mês, sem perdidos e devolvidos);
- o detalhe ao clicar, "Cobrar" (copia o texto e abre o WhatsApp sem número) e o Excel;
- a tabela Velocidade × conversão por mês;
- o atraso da planilha (mediana de `primeira_sync_em − criado_em_lead`).

Para o consultor o botão some e o painel fica vazio. A proteção é feita pelas RPCs.

### 68.5 Banco
- Migration `20261002100000_velocidade_lead_mesa.sql`:
  - `leads_contatos` (RLS sem policy: só via RPC);
  - `leads.primeira_sync_em` (nula nas linhas antigas);
  - `config.velocidade_lead`;
  - RPCs `registrar_contato_lead`, `meus_leads_relogio`, `mesa_leads_relogio`, `mesa_pendencias`, `mesa_ligacoes_hoje`, `mesa_vendas_mes`.
- Migration `20261002100100_sync_leads_10min.sql`: `sync-leads-auto` passa a `2-59/10 * * * *`.
- Os rollbacks estão em `supabase/rollback/`. A verificação de papéis está em `supabase/tests/velocidade_lead_mesa_check.sql`.
- **Aplicado em 02/10/2026 ~19:20 (SP), com ok do Rafael:** migration `velocidade_lead_mesa` (script de verificação rodado numa transação com rollback) e migration `sync_leads_10min` (cron `2-59/10 * * * *` ativo). Teste com dados reais, como supervisor, respondeu em menos de 60 ms.

### 68.6 Pendências
- Rafael: quem põe o lead na planilha, e se ele já entra com consultor e status.
- Fase 2: alerta por Telegram/Slack quando um lead passa de 15 min (depende do token do bot).

### 68.7 Sincronização de leads tolerante a linha inválida (02/10/2026)
- **Problema:** em 02/10, a partir de 18:22 (SP), a sincronização dos leads falhou em todos os ciclos com `invalid input syntax for type timestamp with time zone: "TESTE"` — alguém criou uma linha de teste na aba OUTUBRO (linha 49, todas as colunas "TESTE"); o upsert é em lote, então uma linha ruim derrubava tudo e nenhum lead novo entrava no painel.
- **Correção** na Edge Function `sync-leads` (versão 15, implantada em 02/10/2026 ~19:38 SP, com ok do Rafael): linha com `created_time` que não é data é pulada e anotada (aba, nº da linha na planilha, valor); os demais leads são gravados; o aviso vai para `config.leads_sync_erro` como "Aviso: N linha(s) da planilha ignorada(s)…" (o painel já mostra esse campo na Digital para admin/supervisor) e some quando a linha é corrigida. A resposta da função traz `ignorados`.
- **Código:** `edge_function_sync_leads.ts` + teste `test_edge_function_sync_leads.js` (117 ok), commit `b6ddc93` no branch `fix/sync-leads-tolerante` (base oficial/main 466fd5b), a ser juntado na publicação.
- **Validação antes do deploy:** as 1.486 datas reais das 4 abas estavam no mesmo formato ISO; só o "TESTE" foi descartado. Primeira execução: 1.479 leads gravados, 1 linha ignorada (OUTUBRO linha 49).
- **Reverter:** reimplantar a versão anterior do arquivo (`git show 466fd5b:edge_function_sync_leads.ts`).

### 68.8 Publicado (03/10/2026, ~00:54, horário de SP)
- **Banco:** já aplicado em 02/10 (68.5). Edge Function `sync-leads` v15 já no ar desde 02/10 ~19:38 (68.7).
- **Painel:** o painel no ar (MD5 `0bb51c83…`) era idêntico ao `oficial/main` 466fd5b, sem nada publicado por fora. Publicado **`67c6b211e537bba6a3fafa01f87fd2e7`**: gerado, servidor e site conferem. O diff do painel é +491/−3 linhas. No site, conferido que existem `tabBtnMesa`, `vlCard`, `loadMesa`, `vlMinutosUteis`, "automática a cada 10 min" e o design (sidebar + Barlow).
- **Testes:** `run_tests.sh` 49 ok; só as 2 falhas antigas conhecidas (`test_conversao_vendas.js`, `test_pedidos_alerta.js`).
- **Revisão:**
  - cada uma das 9 tarefas foi revisada isoladamente;
  - houve uma revisão final do branch inteiro, sem nada crítico ou importante;
  - pontos menores que ficaram para depois:
    - ordenação estável na paginação de `mesa_pendencias`/`mesa_leads_relogio` (fazer antes do fim de outubro, quando passa de 1.000 linhas);
    - lead de 5–7 dias contado como "esperando" e "esfriando" ao mesmo tempo;
    - falha da RPC de leads escondendo todos os KPIs;
    - aviso "Mensagem copiada" sem conferir a área de transferência;
    - logout sem limpar os timers;
    - leads com nome de admin/supervisor na planilha (aparecem "sem login" na Mesa; decisão do Rafael).
- **Backup:** `~/deploy_backups/painel_clientes_apex_20261003_005415_antes_velocidade_mesa.html`.
- **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. O banco pode ficar: sem o painel novo, as tabelas e RPCs só ficam sem uso. Rollbacks em `supabase/rollback/20261002100000_velocidade_lead_mesa_rollback.sql` e `20261002100100_sync_leads_10min_rollback.sql`.

## 69. O robô das chamadas manuais passa a ser disparado pelo pg_cron do Supabase (05/10/2026)

- **Problema:** o agendamento do próprio GitHub Actions (seção 67) não é confiável. Em 02/10 e 03/10 disparou 2 a 4 vezes por dia, sempre com 40+ min de atraso e pulando horários. Na segunda 05/10 não disparou nenhuma vez até as 14h. Com isso, as ligações do dia só entravam no painel quando alguém disparava o robô na mão.
- **Solução:**
  - O job `robo-procontact-disparo` no pg_cron do Supabase `apex` (migration `supabase/migrations/20261005000000_robo_procontact_disparo_pgcron.sql`, rollback em `supabase/rollback/`) chama a API do GitHub (`workflow_dispatch` do `sincronizar.yml`, modo `real`) no **minuto 17, das 07:17 às 22:17 de São Paulo** (`17 10-23,0-1 * * *` em UTC).
  - O próprio robô continua recusando domingo e o horário fora de 07–22h.
  - O agendamento do GitHub fica como reserva: execução a mais não duplica (upsert por `id`) e o workflow não roda duas vezes ao mesmo tempo (`concurrency`).
- **Token:**
  - Token *fine-grained* do GitHub, só para o repositório `apex-robo-procontact`, com permissão **Actions: read/write**, validade de 1 ano.
  - Fica no Vault do Supabase com o nome `github_robo_token`, gravado pelo Rafael direto no SQL Editor. Nunca entra no repositório nem nas conversas.
  - **Renovar antes de vencer** (outubro/2027): gerar um novo e rodar `select vault.update_secret((select id from vault.secrets where name = 'github_robo_token'), 'NOVO_TOKEN');`.
  - Se vencer, a faixa "Sincronização das ligações parada" (seção 67) aparece no painel depois de 3 h úteis sem sincronizar.
- **Teste (05/10/2026, ~15:43 SP):** o disparo pelo Supabase recebeu HTTP 204 do GitHub, o workflow rodou com sucesso e gravou as ligações até as 15:43 (`ligacoes_sync_log` ok, 818 linhas lidas).
- **Desligar:** `select cron.unschedule(jobid) from cron.job where jobname = 'robo-procontact-disparo';` (é o rollback). O agendamento do GitHub continua controlado pela variável `ROBO_ATIVO`.

## 70. Vendas Perdidas por categoria (API de Exportação Xeotech) (05/10/2026)

Pedido do usuário (05/10): os consultores passaram a escolher uma categoria ao marcar a venda perdida no NEO; filtrar os motivos das vendas perdidas por essa categoria — primeiro integrar a API, depois criar uma aba. Spec: `docs/superpowers/specs/2026-10-05-vendas-perdidas-categorias-design.md`.

### 70.1 A API
"API do Relatório de Exportação" da Xeotech: `POST https://api.xeotech.com.br/api/v1/producao/exportacao/{token}`, `painelId 15455`. O token é o **token de integração do usuário Proprietário** (Menu → Meu perfil → Meus dados), salvo pelo Rafael como secret de Edge Function `NEO_EXPORT_TOKEN` — nunca no repositório.

Teste: HTTP 200 em ~2,4 s, **1.574 linhas (itens), 613 pedidos, ~2,5 MB**. **O período enviado é ignorado** — a API devolve o painel inteiro, qualquer que seja a janela pedida. `subCategoriaAtividade` vem sempre vazia hoje. Limites: mínimo 120 s entre execuções, 3 execuções/10 min por estrutura, 1 simultânea.

Categorias em uso: Não responde, Restrição de Crédito, Desistência Demora, Desconfiança, Troca de Território, Erro de Cadastro, CNPJ Inapto, Duplicidade, Fibra - Inviabilidade Técnica, Desistência Biometria, Retenção (Concorrência), Portabilidade em Andamento, Multa Concorrência.

A categoria **não vem** na API de Carga da Produção v2 (que o painel já usa) — só as tags `#...` do pedido.

### 70.2 Banco
Migration `20261005100000_vendas_perdidas_categorias.sql`:
- `producao_atividades` — uma linha por pedido (categoria, subcategoria, tags, etapa, usuário, cliente, produtos, valor, datas), **sem CPF/CNPJ**; RLS leitura só admin/supervisor, escrita só pela função (service role).
- `exportacao_sync_log` — uma linha por execução da sincronização (ok/erro, contagens).
- RPC `vendas_perdidas(p_de, p_ate)` (admin/supervisor): etapa, valor e consultor vêm de `producao_pedidos_neo`; categoria vem de `producao_atividades`; a **data da perda** é a entrada em `VENDA PERDIDA (NEOCRM)` no `producao_etapa_historico`, e, se não houver, a última atualização do pedido.

Migration `20261005100100_sync_exportacao_cron.sql`: cron `sync-exportacao-horario` no minuto 41 de cada hora.

Verificação em `supabase/tests/vendas_perdidas_check.sql` (transação com rollback). Lição durante a verificação: o gatilho `trg_producao_neo_etapa` grava o histórico com a hora do insert, então o script precisa recuar a data do pedido fictício antigo para simular uma perda passada; `producao_pedidos_neo.id` é identity.

### 70.3 Edge Function `sync-exportacao`
Pasta `supabase/functions/sync-exportacao/`: `index.ts` (HTTP/auth) + `exportacao.ts` (lógica pura) + `exportacao.test.ts` (`node --test`, 8 testes). Uma chamada por hora; agrupa os itens por pedido (categoria = a mais frequente entre os itens, empate pelo item mais recente); `upsert` por `numero_pedido`; grava um log por execução. Erro da API grava só o log, sem tocar na tabela de atividades. O token nunca aparece em log nem em resposta (`ocultarToken`). `{"modo":"teste"}` no corpo só conta, não grava.

### 70.4 Aba "Vendas Perdidas" (admin/supervisor) — substituída pela sub-aba do Dashboard (70.7), nunca chegou a ser publicada
Grupo **Vendas**, logo depois de **Funil**. Períodos: Este mês, Mês passado, Últimos 90 dias, Personalizado. Filtros: Consultor e Categoria. KPIs: pedidos perdidos, valor perdido, % com categoria, maior motivo. Tabela de motivos ("Sem categoria" sempre por último; clique filtra a lista de pedidos). Preenchimento por consultor (pior primeiro; selo ≥90% verde, 50–89% amarelo, <50% vermelho; clique filtra). Lista de pedidos. Aviso se a sincronização passar de 3 h sem execução ok. Exportar Excel (abas Motivos, Preenchimento, Pedidos). Testes: `test_vendas_perdidas.js` (53 ok).

### 70.5 Aplicado em produção (05/10/2026, com ok do Rafael)
- Migration `vendas_perdidas_categorias` + verificação em transação com rollback limpo.
- Edge Function `sync-exportacao` v3 implantada.
- 1ª sincronização real: 613 pedidos, 129 com categoria.
- Cron `sync-exportacao-horario` ativo (minuto 41).
- Primeiro retrato (01/09 a 05/10): 152 vendas perdidas, 54 sem categoria; maiores motivos Restrição de Crédito (20), Não responde (19), Desistência Demora (15, maior valor, ~R$ 3,2 mil).

### 70.6 Status e como reverter
Banco e função no ar desde 05/10; **o painel foi publicado em 05/10/2026 às 20:47 (ver 70.8).**

Reverter: rollbacks em `supabase/rollback/20261005100000_vendas_perdidas_categorias_rollback.sql` e `supabase/rollback/20261005100100_sync_exportacao_cron_rollback.sql`. A Edge Function pode ser apagada direto no Supabase.

### 70.7 Adendo (05/10/2026, noite): sub-aba "Vendas Perdidas" no Dashboard de Produção, com análise
Pedido do Rafael ao aprovar: aba só de supervisor/admin, ao lado de Pedidos em Alerta, com mais informação e gráficos para entender por que cada venda é perdida. Spec: `docs/superpowers/specs/2026-10-05-vendas-perdidas-adendo-dashboard.md`.
- A aba do menu lateral (70.4) saiu do `_template.html`; `test_reorganizacao_abas.js` voltou à lista sem ela.
- RPC **v3** (`20261005100300_vendas_perdidas_v3.sql`, rollback volta à v2): + `grupo` (tipo de venda), `solicitacao` e `cidade` (de `producao_neo_raw`, máximo por pedido) e `cadastro` (menor do pedido).
- O painel (`loadProducaoDashboard`), só para admin/supervisor, busca `vendas_perdidas(hoje−180, hoje)` e a última sync ok, e injeta em `__PERDIDAS__`/`__PERDIDAS_SYNC__` (consultor recebe `[]`/`null`; erro na busca = `null`, a sub-aba avisa "não foi possível carregar"; `<` vira `\u003c` para nenhum texto do banco fechar o `<script>`). Na atualização de 1 h chama `atualizarVendasPerdidas`.
- Sub-aba (logo depois de Pedidos em Alerta; o consultor nem recebe o painel): filtros próprios (Este mês, Mês passado, Últimos 90 e 180 dias; consultor; motivo; tipo de venda), aviso de sincronização (> 3 h ou nunca), KPIs (perdidas, valor, ticket médio, % com motivo, maior motivo, tempo médio até perder), barras por motivo, matrizes Motivo × Tipo de venda e Consultor × Motivo (6 maiores colunas + "Outros"), evolução semanal (5 maiores motivos + outros + sem motivo), tempo até perder por faixa (0–1, 2–7, 8–15, 16–30, 30+ dias; sem cadastro fica fora), preenchimento por consultor com selos, 10 cidades com mais perdas, tabela de pedidos e Excel (Resumo por motivo, Motivo x Tipo, Consultor x Motivo, Pedidos). Cliques em barras/células/linhas filtram tudo; cada gráfico ignora o filtro do próprio eixo e destaca o escolhido.
- Testes: `test_vendas_perdidas.js` reescrito para a sub-aba (jsdom, dados fictícios, inclui nome malicioso).

### 70.8 Publicado (05/10/2026, ~20:47, horário de SP)
- **Banco:** RPC `vendas_perdidas` v3 aplicada antes do painel. Conferida com os dados reais simulando um supervisor: 392 vendas perdidas em 180 dias, todas com tipo de venda, solicitação e cadastro; resposta em ~0,2 s. A Edge Function `sync-exportacao` está na v4 (recusa resposta "200" sem dados e mascara o token também na forma codificada). O cron do minuto 41 já rodou sozinho com sucesso.
- **Painel:** o painel no ar (MD5 `67c6b211…`) era idêntico ao `oficial/main` 94ab11b, sem nada publicado por fora. Publicado **`9df8e09145299a39a8237f4dd0445da6`** (gerado, servidor e site conferem).
- **Conferido no site:**
  - a sub-aba "Vendas Perdidas" existe no Dashboard de Produção, logo depois de Pedidos em Alerta, só para admin e supervisor;
  - a seção "Consultor × Motivo" está presente;
  - o painel injeta `__PERDIDAS__`;
  - a aba antiga do menu lateral não existe mais;
  - o design (sidebar) está intacto.

  Antes de publicar, a tela foi vista renderizada no navegador com dados fictícios: sem erro no console, sem rolagem horizontal, e o clique na matriz filtra a tabela.
- **Testes:** `run_tests.sh` 50 ok; só as 2 falhas antigas conhecidas. `test_vendas_perdidas.js` 158 ok; `exportacao.test.ts` 8 ok.
- **Revisões:**
  - cada parte foi revisada;
  - uma revisão final do branch inteiro aprovou a publicação;
  - outra revisão, da sub-aba, também aprovou;
  - as correções pedidas (proteções contra erro, layout das barras, cores sem `color-mix`, preenchimento sem filtro de motivo, nome da matriz, consulta da última sincronização) foram re-revisadas.
- **Pendências menores (sem bloquear):**
  - no "Personalizado", as datas abrem vazias;
  - um pedido que já chega perdido na primeira sincronização fica com a data da perda igual à hora dessa sincronização;
  - a consulta da RPC agrega todo o histórico antes de filtrar o período. Hoje responde em ~0,2 s; otimizar quando crescer.
- **Backup:** `~/deploy_backups/painel_clientes_apex_20261005_204733_antes_vendas_perdidas.html`.
- **Reverter:**
  1. copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`;
  2. o banco pode ficar como está;
  3. se quiser, aplicar os rollbacks em `supabase/rollback/` (v3 → v2 → tabelas) e desligar o cron `sync-exportacao-horario`.

## 71. Sincronização extra da produção das 20:30 às 21:30, de 10 em 10 minutos (05/10/2026)

- **Pedido:** além da sincronização de hora em hora (seção 50.4), atualizar o dashboard pela API do NeoSales **de 10 em 10 minutos, das 20:30 às 21:30** (horário de São Paulo), para a virada do dia refletir logo as vendas fechadas no fim do expediente.
- **Agenda (pg_cron, em UTC):** `sync-producao-janela-noite-a` = `30,45,50 23 * * *` (20:30, 20:45, 20:50; o 20:40 virou 20:45 em 30/11 para não encostar na exportação das 20:41, §81) e `sync-producao-janela-noite-b` = `0,10,20,30 0 * * *` (21:00, 21:10, 21:20, 21:30). Mesmo corpo e mesmo secret do job horário (`{"modo":"horario"}`); cada execução continua fazendo **uma única consulta** à API.
- **Ajuste no job horário:** `sync-producao-horario` passou de `59 * * * *` para `59 0-22 * * *` (UTC), ou seja, **não roda às 20:59 (SP)** — ele cairia 1 minuto depois da execução das 21:00 e a API recusa consultas coladas (intervalo mínimo ~2 min, ver 50.2). As 20:50 e 21:00 já cobrem esse horário. As demais horas continuam iguais; a reconciliação das 23:37 não mudou.
- **Dentro das regras da API:** é horário diurno (janela de no máximo 85 min), e a janela de cada execução (último sucesso menos 15 min de sobreposição) fica em ~25 min; folga de 10 min entre execuções.
- **Reverter:** `select cron.unschedule('sync-producao-janela-noite-a'); select cron.unschedule('sync-producao-janela-noite-b'); select cron.alter_job(1, schedule := '59 * * * *');`
- Aplicado direto no banco de produção em 05/10/2026 (jobs 13 e 14). Sem mudança de código nem de painel.

## 71. Vendas Perdidas: faixa de datas por calendário (06/10/2026)
- Na sub-aba **Vendas Perdidas** do Dashboard de Produção, o filtro **Período** ganhou a opção **Personalizado** e o campo **Faixa de datas** (calendário flatpickr em modo faixa, o mesmo das outras abas). Escolher as duas datas liga "Personalizado"; escolher um atalho (Este mês, Mês passado, 90 dias, 180 dias) reposiciona o calendário.
- O calendário só aceita os últimos 180 dias (é o que o painel carrega via RPC `vendas_perdidas`). Faixa de um dia: clicar duas vezes na mesma data. Faixa vazia ou invertida volta para "Este mês".
- Filtros de consultor/motivo/tipo, KPIs, gráficos, tabela e Excel usam a mesma faixa (`perdPeriodo(tipo, hoje, custom)`).
- Teste: `test_vendas_perdidas.js` (4 asserts novos da faixa personalizada).

## 72. Caderno de Ligação, Agenda e Objeções com IA (06/10/2026)

- **Para quem:** consultores da discadora (ProContact), fora do lead. Antes anotavam no Bloco de Notas, que se perde ao fechar, e não tinham agenda de retorno.
- **Caderno** (botão fixo "Caderno" em todas as abas, `Alt+N`; `Alt+Shift+N` = novo atendimento):
  - campos telefone, nome, CPF, CNPJ, CEP, linhas e valor do plano (digitado em formato BR: "1.234,56", "899,90", "1.200"); "Mais dados" com e-mail, operadora, decisor, vencimento da fidelidade e interesse; anotação livre; resultado em 1 clique;
  - salva a cada pausa de digitação no navegador (`caderno_rascunho_<usuário>`) e no banco (`caderno_notas`, upsert pelo `id` gerado no navegador, sem duplicar); os salvamentos da mesma nota são enfileirados e numerados (`rev`), então uma confirmação que chega atrasada nunca sobrescreve uma edição mais nova;
  - ao entrar no painel, só volta para a tela o rascunho que não chegou ao banco; a nota já salva não reabre (o consultor começa em branco, sem risco de digitar o cliente novo por cima da anterior);
  - quando o salvamento não chega a confirmar (sem internet, ou aba fechada no meio), a nota entra também numa fila por consultor (`caderno_pendentes_<usuário>`) e é reenviada a cada 15 s, quando a rede volta e ao entrar no painel; trocar de atendimento (Novo, abrir por um retorno, pelo histórico) nunca descarta uma nota ainda não confirmada — ela só sai da fila quando aquela versão é salva com sucesso; `Alt+Shift+N` troca na hora, sem esperar o servidor (a nota que sai já entrou na fila e salva em segundo plano);
  - reconhece CPF, CNPJ, telefone, CEP e e-mail colados na anotação e oferece "Preencher", sem IA. Celular de 11 dígitos com 9 na 3ª posição é telefone, não CPF;
  - mostra as anotações anteriores do mesmo telefone ou CNPJ (só do próprio consultor) e o retorno pendente; enquanto se digita, só a resposta da consulta mais nova vale;
  - sair do painel limpa tudo o que a gaveta mostra (campos, histórico, retorno marcado, resposta de objeção/IA e status): o próximo consultor no mesmo computador não vê nada do anterior;
  - "Flutuar" usa a Document Picture-in-Picture do Chrome, ou `window.open` como reserva, para ficar sobre o ProContact (`cdAbrirFlutuante`); sair do painel com a janela flutuante aberta recolhe a gaveta de volta para a página e fecha a janela, para não deixar dado do consultor anterior numa tela compartilhada; o X (ou `Alt+N`) na janela flutuante faz o mesmo; os avisos do Caderno aparecem também na linha de status da janela flutuante (o aviso da página principal fica atrás do ProContact).
- **Agenda** (aba nova, todos os perfis):
  - mostra só os retornos do próprio usuário — inclusive para admin/supervisor, que pela RLS poderiam ler os de todos (a visão da equipe é a Mesa do Supervisor);
  - Feito / Remarcar / Cancelar / arrastar que o banco não aplicou (erro ou nenhuma linha alterada, ex.: sem permissão) mostra erro e não muda nada na tela;
  - calendário do mês (domingo a sábado), até 3 retornos por dia + "+N", hoje destacado, dia com atrasado em vermelho; os retornos de cada dia aparecem em ordem de horário;
  - clicar no dia abre o painel do dia (Feito / Remarcar / Cancelar / Abrir no Caderno) e o formulário "Novo retorno" (nome, telefone, dia, hora, tipo, linhas, valor, observação); trocar de mês rapidamente nunca mistura retornos de outro mês na tela;
  - arrastar um retorno para outro dia mantém a hora;
  - no celular a grade vira lista (atrasados no topo); tocar numa linha abre o dia dela;
  - as datas de portabilidade e instalação dos pedidos do consultor (as mesmas da Agenda de Pedidos Parados) aparecem só para leitura;
  - tabela `agenda_retornos` (data e hora, `timestamptz`). Retorno não se apaga, se cancela.
- **Retorno pelo Caderno:**
  - atalhos Em 2h / Amanhã 9h / Amanhã 14h / Seg 9h e escolha livre;
  - "Não atendeu" oferece "Tentar de novo em 2h";
  - vencimento da fidelidade oferece o retorno 45 dias antes, às 9h (nunca cria sozinho);
  - sem internet, o retorno fica numa fila local (`agenda_fila_<usuário>`); quando a rede volta (ou ao entrar), primeiro sobem as notas pendentes do Caderno (o retorno aponta para a nota) e depois os retornos; enquanto sobrar retorno na fila, tenta de novo a cada 30 s (para ao sair do painel).
- **Alertas:**
  - começam ao entrar no painel (login) e param ao sair; só dos retornos do próprio usuário (inclusive admin/supervisor);
  - clicar numa notificação de outro usuário (que ficou na tela depois de trocar o login) não abre nada;
  - 5 min antes: notificação do Windows (permissão pedida na aba Agenda), som curto, aviso na tela e contador no título;
  - cada retorno alerta uma vez (`localStorage` + `BroadcastChannel` entre abas — com duas abas do painel abertas, o alerta toca uma vez só);
  - ao entrar, aviso "Hoje: N retornos · M atrasados";
  - só funciona com o painel aberto em alguma aba.
- **Objeções:**
  - chips no Caderno (`Alt+1`…`Alt+9`); a resposta da biblioteca (`objecoes_respostas`: fala, pergunta, alternativa) aparece na hora, sem rede;
  - se a anotação tem contexto, a Edge Function `caderno-ia` (Gemini `gemini-3.5-flash-lite`, nível gratuito, raciocínio `thinkingLevel: "minimal"`, até 220 tokens) devolve a versão "Para este cliente" (a função espera o Gemini até 12 s no total, com 2ª tentativa em 503 só se sobrar folga; o painel espera até 15 s), com no máximo 3 frases no total (fala + pergunta). Se não devolver, "IA indisponível agora", e a biblioteca segue na tela;
  - campo "O cliente disse…" para objeção fora dos chips;
  - atualizar a tela (marcar resultado, interesse etc.) nunca apaga a resposta da IA nem o que o consultor digitou em "O cliente disse…"; trocar de atendimento limpa a resposta do cliente anterior;
  - "Usei" e 👍/👎 gravam em `objecoes_uso`; "Treinar no Apex Mind" abre o Apex Mind por SSO;
  - admin/supervisor editam a biblioteca pelo botão "Objeções" da aba Agenda; a chave de uma objeção nova é gerada a partir do rótulo e sempre bate com a regra do banco (`^[a-z0-9_]{2,40}$`), e os chips recarregam assim que a objeção é criada.
- **Dado pessoal e IA:**
  - o painel nunca envia nome, CPF, CNPJ, CEP, telefone ou e-mail; operadora e interesse também passam pela máscara abaixo (no navegador e na função), por serem texto livre;
  - o texto livre é mascarado no navegador (`cdMascarar`) e de novo na função (`mascarar`), pela mesma regra: primeiro o e-mail; depois, qualquer sequência numérica com separadores é classificada pela quantidade de dígitos — data `dd/mm/aaaa` fica como está, sequência com menos de 8 dígitos fica como está (não é documento), prefixo `55` (DDI) ou `0` de tronco é removido antes de classificar, 14 dígitos → `[CNPJ]`, 11 dígitos com o 3º dígito 9 → `[TELEFONE]`, 11 dígitos → `[CPF]`, 10 ou 12/13 dígitos → `[TELEFONE]`, 8 dígitos → `[CEP]`, qualquer outra sequência de 8+ dígitos → `[NUMERO]`;
  - erro da IA fica em `caderno_ia_chamadas.status` só como código curto: `erro_ia:<status HTTP do Gemini>`, `erro_ia:timeout` ou `erro_ia:outro` (07/10/2026: no 1º uso real o Gemini gratuito passou de 6 s, por isso o tempo foi ampliado);
  - a função não loga texto, e o limite é de 20 chamadas por consultor a cada 10 min (`caderno_ia_chamadas`);
  - secret `GEMINI_API_KEY` no projeto `apex`; a função valida o usuário pelo token do header `Authorization: Bearer …` (`auth.getUser(jwt)`).
- **Mesa do Supervisor:** bloco "Retornos e objeções", com a RPC `mesa_retornos_objecoes(p_ref)`: hoje, atrasados, % feitos no dia marcado (7 dias) e top 5 objeções.
- **Banco:** migration `supabase/migrations/20261006100000_caderno_agenda_objecoes.sql`, rollback em `supabase/rollback/`, verificação `supabase/tests/caderno_agenda_check.sql` (transação com rollback). RLS: o consultor lê e escreve só o que é dele; admin/supervisor leem tudo; ninguém apaga.
- **Testes:** `run_tests.sh` 53 ok (inclui `test_agenda.js`, `test_caderno.js`, `test_objecoes.js` e `test_mesa_supervisor.js`); só as 2 falhas antigas conhecidas (`test_conversao_vendas.js`, `test_pedidos_alerta.js`). `ia.test.ts` (lógica pura da Edge Function `caderno-ia`, roda com `node --test`, sem Deno) 9 ok. Revisão final (07/10/2026): testes novos para a troca de consultor no mesmo computador, nota salva que não reabre, fila de retornos depois das notas (FK) com nova tentativa, Agenda/alertas só do próprio usuário, escrita sem linha alterada, janela flutuante, contexto fora de ordem, lista do celular e notificação de outro usuário; o mock do Supabase (`painel_teste_base.js`) passou a devolver as linhas do `update().select()` e a preencher `consultor_id` como o `default auth.uid()`. Como os alertas agora começam sozinhos ao entrar no painel (um timer que não para por conta própria), `test_funil.js`, `test_leads_followups.js`, `test_redesign_shell.js`, `test_reorganizacao_abas.js` e `test_conversao_vendas.js` ganharam um `process.exit()` explícito no fim, para o teste continuar fechando sozinho.
- **Entrada no ar (07/10/2026):** migration `caderno_agenda_objecoes` aplicada no Supabase `apex` e verificação `caderno_agenda_check.sql` sem erro (rollback; nada fictício ficou; 9 objeções semeadas). Edge Function `caderno-ia` v1 publicada com `verify_jwt` true (sem o secret `GEMINI_API_KEY` ela responde 503 "ia_indisponivel" e o painel mostra "IA indisponível agora" — a biblioteca funciona normal). Painel publicado em 07/10/2026 11:09 (SP), MD5 `8dbed5ae…`, depois de conferir que o painel no ar era igual ao da `oficial/main` (4ecc4af). Backup: `~/deploy_backups/painel_clientes_apex_20261007_110945_antes_caderno_agenda.html`. Os textos das 9 objeções são rascunho: admin/supervisor podem editar pelo botão "Objeções" da aba Agenda.
- **Ajuste da IA (07/10/2026 11:50 SP):** Edge Function `caderno-ia` v4 (orçamento de 12 s, código do erro no log) e painel com espera de 15 s publicados; MD5 `77db58a8…`; backup `~/deploy_backups/painel_clientes_apex_20261007_115014_antes_ia_15s.html`. As versões 2 e 3 da função foram publicadas por fora entre 11:09 e 11:50 e substituídas pela v4.
- **IA lenta (07/10/2026, diagnóstico):** medido de dentro do Supabase com uma função temporária `diag-gemini-tmp` (desativada depois; pode ser apagada no painel do Supabase): `gemini-3.1-flash-lite` levava 3–11 s e, com `thinkingBudget: 0`, não respondia em 25 s; `gemini-2.5-flash-lite` não está mais disponível para chaves novas; `gemini-3.5-flash-lite` com `thinkingLevel: "minimal"` respondeu em 1–2,5 s. A função `caderno-ia` passou a usar esse modelo (v6). O `thinkingBudget: 0` faz o 3.5 recusar com 400.
- **Spec e plano:** `docs/superpowers/specs/2026-10-06-caderno-agenda-objecoes-design.md`, `docs/superpowers/plans/2026-10-06-caderno-agenda-objecoes.md`.
- **Fases seguintes** (fora desta entrega):
  - ligar ao relatório do ProContact (retorno cumprido sozinho, "já ligaram para esse número?");
  - consulta de CNPJ e cobertura pelo CEP;
  - ficha para colar no pedido e calculadora;
  - IA que organiza a anotação inteira.

## 73. Minhas anotações (aba Anotações) (07/10/2026)

- **Para quem:** todos os perfis logados. Aba nova (`data-tab="anotacoes"`) logo abaixo de "Agenda" no menu, sempre visível — mostra tudo o que o próprio usuário já anotou no Caderno (seção 72), inclusive admin/supervisor (a visão da equipe continua sendo a Mesa do Supervisor).
- **Filtro de dono:** sempre `.eq('consultor_id', <usuário logado>)` na consulta a `caderno_notas` — igual à Agenda (revisão I-2 da seção 72), mesmo o RLS deixando admin/supervisor lerem as de todos.
- **Busca:** uma caixa só, pesquisando nome, telefone, CNPJ e o texto da anotação ao mesmo tempo (`ilike` em nome/texto, sem deixar passar `*`/`_` — curingas do `ilike`/`like` do PostgREST — nem `,`/`(`/`)`/`%`, que quebrariam a sintaxe do `.or()`); dígitos da busca contra `chave_tel`/`cnpj`, funciona com ou sem pontuação e com o DDI 55 na frente — número completo (10+ dígitos) é normalizado com `chaveTel()` e comparado IGUAL (`chave_tel.eq.…`, pois a função tira o "9" do celular e o DDI, então bater os dígitos crus por substring falha pra celular de 9 dígitos); número parcial (menos de 10 dígitos) continua por substring (`ilike`). Roda no banco, com *debounce* de ~300 ms.
- **Filtros (pílulas, rodam no banco):**
  - período por `atualizado_em` em horário de SP (mesmos helpers de fuso da seção 72): Hoje · 7 dias · 30 dias (padrão) · Tudo;
  - resultado: Todos · Atendeu · Não atendeu · Caixa postal · Sem interesse · Fechou.
- **Contador** "N anotações": usa `count: 'exact'`, pedido só na 1ª página (quando os filtros/busca mudam); "Carregar mais" reaproveita o total já conhecido, sem pedir de novo.
- **Lista:** cartões mais recentes primeiro (`atualizado_em desc`), cada um com data/hora (SP), cliente (nome, senão o telefone), badge do resultado, linhas e valor do plano quando preenchidos, chips das objeções (rótulo da biblioteca `objecoes_respostas` quando já carregada, senão a própria chave) e as 2 primeiras linhas da anotação — tudo escapado (`escapeHtml`), inclusive o que o cliente "colou" na nota.
- **Clique no cartão** abre a nota no Caderno pelo mesmo fluxo da Agenda/Mesa (`cdAbrirDoRetorno({ nota_id })`), salvando no mesmo registro.
- **Paginação:** 50 por página (`.range`), botão "Carregar mais" acrescenta a próxima página sem recarregar a anterior; fica desabilitado e ignora clique repetido enquanto o pedido da página está em voo (2 cliques rápidos não disparam 2 pedidos nem embaralham a ordem se a 2ª resposta chegar antes da 1ª). Um contador de geração descarta resposta de busca/filtro/página que chegou atrasada (digitar rápido ou trocar de pílula não embaralha a lista).
- **Falha ao carregar:** aviso "Não foi possível carregar suas anotações agora." sem quebrar o resto do painel. Logout (`cadernoResetar`) limpa a lista, a busca e volta os filtros para o padrão (30 dias / Todos).
- **Sem migração:** reaproveita `caderno_notas` e o RLS da seção 72 (consultor só o que é dele; admin/supervisor leem tudo — por isso o filtro explícito no código).
- **Teste:** `test_anotacoes.js` (TDD) — só as próprias notas mesmo como supervisor, busca por nome/telefone (dígitos, com e sem pontuação, inclusive celular de 9 dígitos formatado/cru/com DDI 55)/CNPJ/texto, filtro sem deixar `*`/`_` passarem pro `.or()`, *debounce*, pílulas de período e de resultado, contador, paginação com "Carregar mais" (inclusive a reentrância de 2 cliques rápidos), clique abrindo a nota certa no Caderno, texto com `<img onerror>` escapado (sem criar `<img>` de verdade), respostas atrasadas não sobrescrevendo a mais nova (filtro ou página), falha de carregamento e limpeza no logout. O mock do Supabase (`painel_teste_base.js`) ganhou `.range()` que pagina de verdade, `select(cols, { count: 'exact' })` e `.or()` reconhecendo `ilike` (substring, sem diferenciar maiúsculas) além do `eq` de sempre — sem mudar o comportamento dos testes que já usavam essas funções. `test_reorganizacao_abas.js` ganhou "anotacoes" na ordem esperada das abas.
- **Revisão (07/10/2026):** achado crítico — busca por celular de 9 dígitos não encontrava a nota, porque `chaveTel()` tira o "9" (e o DDI 55) e o filtro comparava por substring nos dígitos crus; corrigido normalizando com `chaveTel()` e comparando igual quando a busca tem 10+ dígitos. Também corrigidos: `*`/`_` (curingas do `ilike`/`like`) não são mais repassados crus ao `.or()`; "Carregar mais" ganhou trava de reentrância (ignora clique repetido com pedido em voo, botão fica desabilitado) para não embaralhar a ordem das páginas; e o contador passou a pedir `count: 'exact'` só na 1ª página, mantendo o total já conhecido nas páginas seguintes.
- **Entrada no ar (07/10/2026 14:28 SP):** painel publicado, MD5 `0854401f…`, depois de conferir que o painel no ar era igual ao da `oficial/main`; backup `~/deploy_backups/painel_clientes_apex_20261007_142824_antes_minhas_anotacoes.html`. Sem migration. Junto foi a correção da IA do Caderno (`thinkingBudget: 0`, função `caderno-ia` v5, publicada antes).

## 74. Excluir anotação, botão do Caderno com ícone e Apex Mind escondido (07/10/2026)

- **Excluir anotação (de verdade):**
  - botão "Excluir" na gaveta do Caderno, quando a nota aberta tem algo preenchido (nota em branco não mostra); e um ícone de lixeira em cada cartão da aba Anotações (clicar na lixeira não abre o cartão no Caderno);
  - confirmação em tela (sem `window.confirm`): "Excluir esta anotação? Não dá para desfazer." com Excluir/Cancelar. Os dois lugares usam telas diferentes por causa da janela flutuante: pela gaveta (`#cdExcluir`), a confirmação fica **dentro da própria gaveta** (`#cdExcluirConfirm`, acessado por `cdEl()`/`cdEstado.doc` como o resto da gaveta) — é lá que o consultor usa o Caderno, muitas vezes flutuando sobre o ProContact (Document Picture-in-Picture, seção 72), e um overlay do documento principal não apareceria nessa janela separada; pela lixeira da aba Anotações (que vive sempre no documento principal), continua o modal de sempre (`#cdExcluirOverlay`, padrão `.overlay`/`.modal`);
  - efeito: apaga de `caderno_notas`; os retornos **pendentes** daquela nota em `agenda_retornos` viram `cancelado` (gatilho `BEFORE DELETE` no banco — `caderno_nota_exclui_retornos`); um retorno já `feito` não muda; a FK (`nota_id … on delete set null`, já existia) zera o `nota_id` dos dois logo depois. O Caderno abre em branco (como `cdNovo`, mas sem salvar a nota excluída); o cartão some da lista de Anotações sem recarregar tudo; dispara `agenda:mudou` (Agenda e alertas atualizam);
  - nunca ressuscita: `cdEstado.excluidas` marca o id como excluído assim que o Excluir é confirmado — nenhum salvamento (em voo, da fila de pendentes `caderno_pendentes_<uid>` ou futuro) daquele id volta a gravar depois; o código espera um salvamento já em andamento terminar antes de decidir se a nota chegou a existir no banco; sai da fila de pendentes e do rascunho (`caderno_rascunho_<uid>`) e cancela o debounce. Nota que nunca chegou a salvar (só local, ex.: sem internet): descarta local, sem chamar o banco;
  - só as próprias: o consultor exclui só as próprias notas; admin/supervisor não excluem notas de outros (política `caderno_notas_delete` usando `consultor_id = auth.uid()`, igual ao resto da seção 72); erro ao excluir mostra `mostrarAviso` de erro e não tira nada da tela (e a nota volta a poder ser salva normalmente, não fica marcada como excluída para sempre);
  - **Banco:** migration `supabase/migrations/20261007100000_caderno_excluir_nota.sql` (aditiva, idempotente: `grant delete` em `caderno_notas` só para o dono, gatilho `BEFORE DELETE`), rollback em `supabase/rollback/`, verificação `supabase/tests/caderno_excluir_nota_check.sql` (mesmo estilo da seção 72, transação com rollback, perfis fictícios `zz*`): dono exclui e some, retorno pendente vira cancelado e o já feito continua feito; outro consultor e supervisor não conseguem excluir a nota de um consultor (0 linhas).
- **Botão do Caderno virou ícone:** `#cdBotao` deixou de ter o texto "Caderno" — agora é um botão redondo (56px) com um ícone de caderno (SVG inline, traço branco), mesmo gradiente `var(--c-sinal)` → `var(--c-bordo)` do `#apexMindBubble`, no lugar onde a bolinha do Apex Mind ficava (`right: var(--space-6); bottom: 32px`). `title`/`aria-label` continuam "Caderno de Ligação (Alt+N)"/"Abrir Caderno de Ligação"; `Alt+N` sem mudança. Pedido explícito do Rafael — por isso o ícone sem reaproveitar `.btn` (regra geral do design, seção "O design não muda sem pedido explícito").
- **Apex Mind escondida:** `#apexMindBubble` ganhou `style="display:none"` (com comentário no HTML dizendo que foi a pedido do Rafael e como voltar) — continua no DOM, CSS e clique intactos, só não aparece. O link "Treinar no Apex Mind" dentro das Objeções continua funcionando normalmente (chama a função de SSO direto, não depende da bolinha).
- **Testes:** `test_caderno.js` — excluir com confirmação (dentro da gaveta) chama o delete com o id certo, gaveta abre em branco, nota some da fila de pendentes/rascunho, uma tentativa posterior (`cdEnviarPendentes` ou forçada de volta na fila) não ressuscita a nota; cancelar mantém tudo; excluir nota nunca salva descarta local sem chamar o banco; erro ao excluir mostra aviso e não tira nada da tela (e a nota volta a salvar depois); `#cdBotao` tem SVG, mantém o aria-label e não tem mais o texto "Caderno"; `#apexMindBubble` continua no DOM mas escondida; e um teste dedicado flutuando a gaveta (PiP) que confirma a exclusão de dentro do documento da janela flutuante, sem passar pelo overlay do documento principal. `test_anotacoes.js` — lixeira do cartão pede confirmação (overlay do documento principal, aba que não flutua), exclui, tira o cartão da lista sem abrir o Caderno, e dispara `agenda:mudou`. O mock do Supabase (`painel_teste_base.js`) ganhou `.delete().eq()` (mesmo estilo do `.update()`, sem mudar o comportamento dos testes que já existiam). Nenhum teste existente afirmava o texto "Caderno" no botão (só o `style.display`), então nada precisou ser ajustado por causa do ícone.
- **Correção (07/10/2026):** a 1ª versão desta seção tinha posto a confirmação de excluir da gaveta também num overlay do documento principal — não funcionaria com o Caderno flutuando (Document Picture-in-Picture) sobre o ProContact, que é exatamente onde o consultor mais usa o botão Excluir. Corrigido: a confirmação da gaveta passou a ser um bloco dentro da própria gaveta (`#cdExcluirConfirm`/`#cdExcluirSim`/`#cdExcluirNao`), que viaja com ela para a janela flutuante; a confirmação da aba Anotações (que não flutua) continua no overlay.
- **Entrada no ar (07/10/2026 15:37 SP):** migration `caderno_excluir_nota` aplicada e verificação `caderno_excluir_nota_check.sql` sem erro (rollback); painel publicado, MD5 `8ad25733…`, depois de conferir que o painel no ar era igual ao da `oficial/main`; backup `~/deploy_backups/painel_clientes_apex_20261007_153705_antes_excluir_anotacao.html`.

## 75. Cadastro Diário: contagem por VENDA e clique com produtos; duas pessoas fora do painel (08/10/2026)

- **Pessoas fora do painel:** `JUAN DE MELO FERNANDES` e `BEATRIZ CRISTINA GERMANIA SILVA` entraram em `PRODUCAO_USUARIOS_EXCLUIDOS` (mesmo filtro de exibição das seções 16.18–16.20: todas as telas do Dashboard de Produção, a lista da equipe e o Fechamento). Nada foi apagado de `producao_pedidos` (5 linhas, 07–08/10/2026). Contas de acesso, se existirem, não foram mexidas.
- **Matriz "Vendas Diárias por Vendedor" (aba Cadastro Diário):** o número de cada célula passou a ser a quantidade de **vendas** (pedidos distintos, `numero_pedido`) do vendedor no dia, não de linhas/produtos. Total do vendedor, rodapé e total geral seguem a mesma conta. Linha sem número de pedido conta como uma venda própria.
- **Clique no número:** abre a janela "Vendas" com uma linha por venda: pedido, **quantidade de produtos** (nº de linhas do pedido), nome dos produtos (com "(xN)" quando a quantidade da linha é maior que 1) e valor; o clique no Total do mês lista também a data. Célula zerada não abre nada. Antes o clique abria o analítico por linhas.
- **Testes:** `test_cadastro_diario_equipe.js` (contagem por venda, janela, produtos) e `test_producao_filtro_pessoas.js` (7 pessoas).
- **Entrada no ar (08/10/2026):** painel publicado, MD5 `57075c5b…`, depois de conferir que o painel no ar era igual ao da `oficial/main`; backup `~/deploy_backups/painel_clientes_apex_20261008_antes_cadastro_vendas.html` (para reverter, copiar de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`).
- **Ajuste (08/10/2026, tarde):** a janela "Vendas" ficou só com o essencial, a pedido do usuário: pedido (e a data, no Total do mês) + **quantidade de produtos** de cada venda, e no topo "N venda(s) — M produto(s) no total". Saíram os nomes dos produtos e o valor.
- **Entrada no ar do ajuste (08/10/2026):** painel publicado, MD5 `85f4e5ac…`; backup `~/deploy_backups/painel_clientes_apex_20261008_antes_vendas_simples.html`.

## 76. Boletim da Manhã + Plano do dia com check — fase 1 (08–09/10/2026)

Spec: `docs/superpowers/specs/2026-10-08-boletim-da-manha-design.md`; plano: `docs/superpowers/plans/2026-10-08-boletim-manha-fase1.md`. Fases 2 e 3 (blocos de consulta, edições especiais) ainda não foram feitas.

- **Aba nova "Boletim da Manhã"** (menu Visão geral, depois da Mesa), só admin/supervisor. Consultor não vê o botão, o painel fica vazio e as RPCs recusam (`42501`).
- **Quando sai:** em dia útil (seg–sex, sem feriado nacional; mesma regra de `ppDiaUtil`), a partir de `config.boletim.hora` (10:00). Quem abre a aba primeiro depois das 10h gera o boletim; ele é gravado e não muda mais no dia ("primeiro ganha": quem chegar depois vê o mesmo). Antes das 10h, ou em fim de semana e feriado, a aba mostra o último boletim com aviso.
- **Espera da sincronização:** só gera se a última sincronização ok da produção terminou depois de 09:55. Senão mostra "Aguardando a sincronização das 09h59" e tenta de novo a cada minuto; às 10:15 gera assim mesmo, com o aviso "gerado sem a sincronização das 9h59" no rodapé.
- **Período coberto:** do último dia útil antes de hoje até ontem (segunda = sexta a domingo; terça depois de feriado = sexta a segunda). Referência das comparações: média por dia útil dos 20 dias úteis anteriores ao período.
- **Página 1:** manchete de 3 frases (período, mês, maior risco = ação nº 1; sem IA), semáforo de 6 sinais (vendas, ritmo da meta, esteira parada MÉDIO+MÁXIMO contra o boletim anterior, perdas, leads atendidos no prazo, ligações manuais; verde ≥ 100% da referência, amarelo ≥ 70%, vermelho abaixo — o inverso quando menor é melhor; cinza = sem base), plano do dia (8 primeiras ações; o resto em "Ver todas" e no anexo do PDF), resultado do plano anterior e saúde dos dados.
- **De onde vem cada número (mesma função da aba):** vendas = `resumoDiaria` do dashboard (Visão Diária); esteira, agenda e perdas recuperáveis = funções do Pedidos Parados (`pp*`, seção 53); mês e ritmo = `ppPlacar` (regra do Fechamento, 16.14); leads = funções da Mesa (`mesaNoPrazo`, seção 68); perdas = `vendas_perdidas` (seção 70); ligações = `monitor_ligacoes_por_usuario` (só manuais).
- **Plano do dia — 12 regras** (spec 8.1): pedido grande parado (≥ R$ 150/mês e 2+ dias úteis na etapa), pedido que virou vermelho no período, cliente parado em Biometria/Assinatura, data de portabilidade/instalação vencida, consultor zerado há 2+ dias úteis, ritmo da meta abaixo de 50% (a partir do 5º dia útil), leads da noite sem dono/sem contato (uma ação, prazo até 11h), perda recuperável do período (#HOTLEAD/#COMCREDITO), perdas sem motivo no NEO (uma por consultor), CNPJ com pedido aberto de 2+ consultores, retornos atrasados (Agenda + follow-up; uma por consultor) e destaques (maior contrato e maior R$, com mensagem pronta). Um pedido gera uma ação só (ordem 4, 1, 2, 3, 8). Ordem do plano: R$ em jogo, do maior para o menor. Ação repetida do plano anterior aparece como "2º dia". Limites em `config.boletim` (ajustáveis sem publicar).
- **Card "Plano do dia" na Mesa do Supervisor:** lista do boletim mais recente, botões **Feito** / **Não deu** (com nota opcional) e **Desfazer**; registra quem marcou e quando. Só o plano mais recente pode ser marcado.
- **Conferência automática:** ao gerar o boletim do dia, as ações abertas do plano anterior são conferidas (pedido saiu da etapa → avançou/concluiu/perdeu; consultor vendeu no dia; leads atribuídos e contatados; CNPJ abriu pedido novo; perdas ganharam motivo; conflito resolvido; retornos zerados). Resultado no boletim seguinte: "X de Y ações concluídas (A feitas + B resolvidas sozinhas), R$ W recuperados".
- **Abre sozinho** para quem estiver em `config.boletim.abre_sozinho` (lista de ids de perfil, preenchida direto no banco, fora do repositório): no 1º acesso do dia útil a partir das 10h o painel vai direto para o boletim; quem já está no painel às 10h recebe só um aviso.
- **PDF** ("Baixar PDF", `BoletimDaManha_AAAA-MM-DD.pdf`): página 1 + anexo das demais ações, rodapé "página N de M". **Sem nome de cliente e sem CNPJ** (pedido pelo número e consultor). Na tela, cliente e CNPJ aparecem como nas outras abas.
- **Hora da venda (muda o que já existia):** a API do NeoSales manda o cadastro sem hora (todo pedido ficava às 00h). O gráfico por hora da Visão Diária e o corte do **relatório das 17h** passam a usar a hora em que o pedido **entrou na sincronização** (`criado_em`, até 1 h de atraso). Efeito: o relatório das 17h passa a cortar de verdade às 17h (pedido que entra depois das 17h fica fora; pedido sem hora conhecida continua contando). As contas da Visão Diária ficaram numa função única `resumoDiaria` (dashboard), usada pela aba, pelo relatório e pelo boletim.
- **Relógio do lead (muda o que já existia):** `config.velocidade_lead` e o padrão do código passam a **seg–sex 11:00–21:00, sábado sem expediente** (antes 08–18 e sábado 08–12). Lead que chega entre 18h e 21h passa a contar na hora; lead de sábado começa a contar na segunda às 11h.
- **Banco** (migration `20261008100000_boletim_manha.sql`, rollback em `supabase/rollback/`, verificação em `supabase/tests/boletim_manha_check.sql`): tabelas `boletim_retratos` (retrato JSON do dia) e `boletim_acoes` (RLS: leitura só admin/supervisor; escrita só pelas RPCs); RPCs `boletim_gravar`, `boletim_obter`, `boletim_marcar_acao`, `boletim_resolver_acoes`, `boletim_pedidos`; `boletim_dia_util`; função única `producao_na_etapa_desde` (antes a mesma expressão estava escrita em `producao_meus_pedidos` e `mesa_pendencias`, que agora a chamam — mesmo resultado, conferido no teste SQL); cron `boletim-retencao` (03:30 SP) apaga boletins com mais de 12 meses.
- **Observação:** o calendário de feriados do painel (`ppFeriados` e o do dashboard) usa Páscoa −47/−46, que dá terça de carnaval e quarta de cinzas (e não segunda e terça). O banco (`boletim_dia_util`) copia a mesma regra para não divergir; corrigir os três juntos se for o caso.
- **Testes:** `test_boletim_manha.js` (novo: período, semáforo, manchete, 12 regras, conferência, montagem e paridade com as abas, regra das 10h, primeiro ganha, card da Mesa, abertura automática, PDF sem dado de cliente); `test_visao_diaria.js` e `test_relatorio_17h.js` (hora pela entrada na sincronização); `test_velocidade_lead.js` e `test_mesa_supervisor.js` (expediente novo); `test_reorganizacao_abas.js` (aba nova no menu); `test_redesign_shell.js` (`bmPdf` na exceção de cor literal dos geradores de PDF).
- **Entrada no ar (09/10/2026, ~12:00 SP):** migration `boletim_manha` aplicada no Supabase `apex` (verificação SQL em duas partes, com rollback, ok; nenhum dado de teste ficou). `config.boletim.abre_sozinho` recebeu os dois perfis da supervisora (admin e supervisor), escrita feita direto no banco. Painel publicado, MD5 `dd4eabf5…`, depois de conferir que o painel no ar era igual ao da `oficial/main` (`85f4e5ac…`). Backup: `~/deploy_backups/painel_clientes_apex_20261009_antes_boletim_manha.html`. **Para reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html` e rodar `supabase/rollback/20261008100000_boletim_manha_rollback.sql` (apaga os boletins guardados e volta o relógio do lead para 08–18h + sábado).

## 77. Boletim da Manhã v2 — resumo do dia anterior; Rafael e Isabelly fora do Dashboard (09/10/2026)

Spec: `docs/superpowers/specs/2026-10-09-boletim-da-manha-v2-design.md`. Substitui o conteúdo da §76: o boletim de 09/10 saiu com 93 ações de pedidos antigos e não servia como resumo. Pedido do usuário: um **resumo do dia anterior** no visual da Apex (prévia aprovada em 09/10).

- **O que mostra** (tela e PDF de 4 páginas):
  - **Página 1 (resumo):** cabeçalho Apex/Claro; 3 frases; 6 números (vendas, valor, linhas, ligações, leads, perdas) com ▲/▼ contra a média dos 20 dias úteis anteriores; "Atenção hoje" (até 3 pontos, só sobre o período); mês até ontem (vendido × meta).
  - **Página 2 (vendas):** ranking por valor; quem não vendeu (equipe ativa = vendeu ao menos uma vez nos 20 dias úteis anteriores); o que foi vendido; mapa de calor dos últimos 5 dias úteis; meta do mês por consultor.
  - **Página 3 (ligações):** funil por consultor (ligações → atendidas → conversas de mais de 1 min → vendas; vendas por 100 ligações; 1ª e última ligação); ritmo por hora (8h–21h), com as horas do expediente abaixo de 20% da média em cinza.
  - **Página 4 (leads e perdas):** leads do período por consultor (recebidos, viraram venda, conversão, mediana de minutos úteis até o 1º contato, sem contato pela planilha e pelo sistema); maior conversão (mínimo de 3 leads); vendas perdidas por consultor e por motivo, em evitáveis × não evitáveis × sem motivo × outros.
- **Leads sem contato:** duas contas — **planilha** (status "sem contato") e **sistema** (sem ligação manual nem clique no painel). Na tela aparece o nome do lead; no PDF, só a contagem por consultor (**sem nome de cliente, de lead nem CNPJ**).
- **Saiu:** a lista de ações com check, o card "Plano do dia" da Mesa e a tabela `boletim_acoes` (com as RPCs de marcar e conferir).
- **Configuração** (`config.boletim`, editável sem publicar):
  - `telefonia`: login do ProContact → nome do NeoCRM. Login de pessoa fora fica fora; login sem vínculo aparece pelo próprio login e entra no rodapé.
  - `planilha`: nome da coluna CONSULTOR → nome do NeoCRM.
  - `perdas`: listas `evitaveis` e `nao_evitaveis`. Categoria nova entra como "outros".
  - Os dois mapas foram preenchidos direto no banco (não ficam no repositório).
- **Rafael Santiago e Isabelly** (pedido do usuário) entraram na lista nova `PRODUCAO_FORA_DO_DASHBOARD`:
  - saem do Dashboard de Produção (carga, atualização de 1 h, equipe do Cadastro Diário) e do boletim (vendas, ligações, leads, metas);
  - **continuam no Fechamento** (comissão), que segue usando só `PRODUCAO_USUARIOS_EXCLUIDOS`.
- **Fica da §76:** a regra das 10h, a espera da sincronização até 10:15, o "primeiro ganha", o histórico, a abertura automática, a recarga dos pedidos do dashboard antes de contar e o "não grava" quando faltam vendas, ligações ou leads.
- **Banco** (migration `20261009100000_boletim_v2.sql`; rollback em `supabase/rollback/`; verificação em `supabase/tests/boletim_v2_check.sql`): `boletim_gravar(p_dia, p_de, p_ate, p_retrato)` sem ações; `boletim_obter` sem `acoes`; `boletim_acoes`, `boletim_marcar_acao` e `boletim_resolver_acoes` removidos.
- **Testes:**
  - `test_boletim_manha.js` reescrito: cada bloco, exclusões, geração, tela, PDF de 4 páginas sem dado de cliente, Mesa sem o card;
  - `test_producao_filtro_pessoas.js`: Rafael e Isabelly fora do Dashboard e presentes no Fechamento.
- **Entrada no ar (09/10/2026, 16:03 SP):**
  - migration aplicada e verificação SQL ok (com rollback; nada de teste ficou);
  - boletim de 09/10 no formato antigo apagado, para o novo ser gerado na próxima abertura da aba;
  - painel publicado, MD5 `b4fbec51…`, depois de conferir que o do ar era o da §76 (`dd4eabf5…`); backup `~/deploy_backups/painel_clientes_apex_20261009_antes_boletim_v2.html`;
  - **para reverter:** copiar o backup de volta e rodar o rollback da v2.

## 78. Operação Campinas — separação por operação no mesmo painel, fase 1 na tela (09/10/2026)

Spec: `docs/superpowers/specs/2026-10-09-operacao-campinas-design.md`. Pedido do Rafael: a Apex abriu uma operação em Campinas (supervisor Jaime; consultores Vitória Priscila, Beatriz, Ranniele e Juan). Mesmo painel, mesmo link; cada operação vê só os seus consultores.

- **Quem vê o quê:**
  - **admin** (todos, inclusive a Isabelly): as duas operações, com o seletor **Operação Apex | Operação Campinas** no topo do Dashboard de Produção e do Fechamento (os dois andam juntos; abre sempre na Apex);
  - **supervisor e consultor:** só a própria operação (`profiles.operacao`), sem seletor. Supervisor e consultor da Apex: igual a antes.
- **De quem é cada venda:** da operação do vendedor, pelo vínculo `consultor_neo` (login × ID do NeoCRM). O NeoCRM não separa operação (`nomeEquipe` vazio, `estruturaNome` = "apex" para todos). Vendedor sem vínculo = Apex. **Vendedor novo de Campinas precisa do login vinculado ao ID do NeoCRM**, senão cai na Apex.
- **Onde o filtro vale:** Dashboard inteiro (carga, atualização de 1 h, equipe do "quem zerou", Vendas Perdidas) e Fechamento. Funil: supervisor vê só propostas de consultores da própria operação.
- **Boletim da Manhã:** sempre da Apex (`bmFora` = fora do Dashboard ou de outra operação). Se o admin estava em Campinas quando o boletim precisa da conta da Visão Diária, o Dashboard volta para a Apex antes.
- **Abas escondidas para quem é de Campinas** (dados ou gestão só da Apex, por enquanto): Mesa do Supervisor, Boletim, Digital (leads e Monitoramento) e Usuários. Ficam: Dashboard, Busca, Proposta, Funil, Biometria, Agenda, Anotações e Pedidos Parados.
- **Ranniele, Vitória Priscila, Juan e Beatriz** saíram de `PRODUCAO_USUARIOS_EXCLUIDOS` (§16.18, §75): eram de Campinas, não "fora da Apex".
- **Banco** (migration `20261009200000_operacao_campinas.sql`; rollback em `supabase/rollback/`):
  - `profiles.operacao` (`apex` padrão | `campinas`) + trigger `profiles_trava_operacao` (só admin muda);
  - `vendedores_operacao()` (security definer; devolve só nome do NeoCRM + operação);
  - dados: Jaime admin → supervisor; Jaime e os 4 consultores em `campinas`; vínculo dos 4 com o NeoCRM (103626 a 103629).
- **Entrada no banco (09/10/2026):** migration aplicada e conferida. O perfil do Jaime tinha sido apagado (o login continuava): foi recriado direto no banco como supervisor de Campinas, ligado ao login existente.
- **Trava de cargo** (migration `20261009210000_profiles_trava_role.sql`, **ainda não aplicada** — ver Pendente): fecha um furo antigo — a policy `profiles_update` deixava cada usuário mudar o próprio `role` pela API (um consultor conseguia virar admin). Trigger: só admin muda cargo (service_role passa).
- **Limite da fase 1:** a separação é só de exibição. O banco ainda entrega a produção inteira a qualquer login (como antes). A fase 2 leva a regra para o RLS e para as funções do banco.
- **Próximas fases:** RLS por operação; ligações por operação (os logins de Campinas já vêm no relatório de Chamadas Manuais do robô, §67); Boletim de Campinas para o Jaime.
- **Testes:** `test_operacao_campinas.js` (novo) e `test_producao_filtro_pessoas.js` (atualizado).
- **Entrada no ar (09/10/2026):** painel publicado, MD5 `a3968bb8…`, depois de conferir que o do ar era o da §77 (`b4fbec51…`); backup `~/deploy_backups/painel_clientes_apex_20261009_antes_operacao_campinas.html`. **Para reverter:** copiar o backup de volta (o banco pode ficar: o painel antigo ignora `profiles.operacao` e `vendedores_operacao`).
- **Pendente:** aplicar a trava de cargo (`20261009210000_profiles_trava_role.sql`) no Supabase — o arquivo está no repositório, mas não foi aplicado (bloqueado na sessão do Claude; o Rafael aplica pelo editor SQL).

## 79. Prévia do link do painel no WhatsApp (Open Graph) e arquivos sensíveis fora do site (09/10/2026)

- **Prévia:** tags Open Graph no `<head>` do painel (título "Painel de Clientes — Apex", descrição "Acesso da equipe Apex Smart Solutions · Parceiro Claro Empresas", `twitter:card` grande). Imagem `painel_preview.png` (1200×630, 88 KB): a logo dupla Apex | Claro empresas no fundo bordô da identidade visual (`Identidade Visual Apex Claro/arquivos/08-logo-dupla-bordo.png`, recortada sem a legenda do manual). Endereço com versão (`?v=1`): **mudou a imagem, suba o número** — o WhatsApp e o CDN (7 dias) guardam a antiga (mesma regra da biometria, §19.13). Conversas onde o link já tinha sido mandado continuam sem imagem; envios novos mostram.
- **A prévia é pública** (qualquer um com o link vê): nunca colocar dado de cliente nem da operação nessas tags. Teste: `test_previa_link.js`.
- **Arquivos sensíveis fora do site:** a pasta pública tinha, baixáveis por qualquer um sem login, `base_clientes.json`/`.xlsx`, `BASE_C~1.XLS`, `EXPORT~1.XLS`, `EXPORT~2.XLS`, `dados.json`, `_raw_rows_fixture.json`, `_ground_truth.json`, `teste_mudanca.xlsx`, `_template.html` e `supabase_schema.sql` (agosto/2026). Nenhuma página usava. Com ok do Rafael, foram **movidos** (não apagados) para `~/fora_do_site/20261009/` no servidor; todos dão 404. **Nunca publique planilhas, JSON de dados ou arquivos de trabalho em `public_html`** — só o painel, a biometria e as imagens que as páginas usam.
- **Entrada no ar (09/10/2026):** painel MD5 `a2d5de20…` + `painel_preview.png` (`1c74447e…`), depois de conferir que o do ar era o da §78 (`a3968bb8…`); backup `~/deploy_backups/painel_clientes_apex_20261009_antes_previa_link.html`. Conferido com o user-agent do WhatsApp: tags servidas com e sem `www`, imagem 1200×630 `image/png`. **Para reverter:** copiar o backup de volta (a imagem pode ficar).

## 80. Cartão "Vendas de lead hoje" no Resumo da Digital (13/10/2026)

- **Pedido do Rafael (13/10):** com "Hoje" selecionado, o Resumo da Digital mostrava 0 convertidos, mas a planilha tinha venda. Não era erro: o filtro de período vale para a data em que o **lead chegou** (`criado_em_lead`), e a planilha não tem a data da venda. Em 13/10, os 19 leads que chegaram no dia não tinham virado venda; as vendas do dia eram de leads de 07/10 a 12/10.
- **O cartão:** 5º card do Resumo, **"Vendas de lead hoje"**, só para admin/supervisor (precisa do CNPJ, como o "Vendas x origem do lead", §17.9). Conta os pedidos **cadastrados hoje no NeoCRM** cujo CNPJ é de lead convertido na planilha — a mesma regra de `casarVendasComLeads`, só a parte "com lead" (pedido sem lead, mesmo ganho no NeoCRM, não entra). Número grande = clientes (CNPJs distintos); embaixo, os pedidos distintos (itens do mesmo pedido contam 1). Vale sempre para **hoje e todas as abas**, qualquer que seja o período escolhido. Usa os dados que a Digital já carrega (`producaoPedidosCacheDigital` e `conversaoLeadsCache`), sem consulta nova.
- **Clique:** abre o "Vendas x origem do lead" com a data de hoje (`verVendasLeadHoje`) — lá está a lista dos pedidos.
- **Limite conhecido:** lead marcado como VENDA na planilha que ainda não tem pedido no NeoCRM com o mesmo CNPJ não aparece (nem aqui nem no "Vendas x origem"). O pedido também só aparece depois da sincronização de produção (minuto 59).
- **Código:** `vendasLeadDoDia(pedidos, leads, dia)` e `verVendasLeadHoje()` no `_template.html`, junto do `casarVendasComLeads`. Testes: `test_vendas_lead_hoje.js` (10 ok) e `test_conversao_vendas.js` atualizado (o supervisor vê 5 cards).
- **Entrada no ar (13/10/2026, ~19:50, horário de SP):** o painel no ar (`a2d5de20…`) era idêntico ao `oficial/main` c34ead1. Publicado **`d0c7eb9dd71b54858b3c1496469230fb`** (gerado = servidor = site; diff de +31 linhas, só o cartão). Backup: `~/deploy_backups/painel_clientes_apex_20261013_194907_antes_vendas_lead_hoje.html`. **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`.

## 81. sync-producao na API nova de Carga da Produção (Xeotech v1) (13/10/2026, aviso da Xeotech)
- **Por quê:** a Xeotech avisou que a API antiga (`apex.neosales.com.br/producao-painel-integration-v2`) será descontinuada. A nova é `POST https://api.xeotech.com.br/api/v1/producao/carga/{token}` (mesmo painel 15455, mesmos 90 min de dia e ~2 min entre consultas; erros com HTTP de verdade 401/403/429 + Retry-After/504; resposta UTF-8 em `{meta, dados}`).
- **Chave:** a `sync-producao` usa a API nova só com o secret `NEOSALES_API=nova`; sem ele (ou com `antiga`), segue a antiga. **Voltar atrás = trocar o secret**, sem novo deploy. Token: o mesmo `NEO_EXPORT_TOKEN` (Proprietário) da sync-exportacao, na URL, nunca em log (`ocultar`).
- **Compatibilidade:** `compatV1` copia `nomeLinha`→`numeroLinha`, `tags`→`tagPedido`, `nomeSolicitacao`→`solicitacao`, porque o mapper, o gatilho `producao_neo_raw_sync_usuario` e a RPC `vendas_perdidas` leem o raw pelos nomes antigos. Datas ISO entram no `parseDataHoraSP`. GROSS continua vindo e continua descartado (§50).
- **Teste:** comparação lado a lado (Edge `comparar-carga-v1`, cron 16) em 13–19/10: 0 divergência em 14 campos. Testes: `neosales.test.ts`, `mapper.test.ts`, `sync.test.ts`, `windows.test.ts` (56 ok).
- **Limite dividido com a exportação:** na API nova a carga e a `sync-exportacao` (minuto :41) dividem o mesmo limite ("Aguarde entre exportações"). Os crons de dia já pulam o :39 (§107); à noite o job 13 rodava às 23:40 UTC, um minuto antes da exportação das 23:41, e passou para **23:45**. As APIs de pedidos (§166/§170) têm guarda própria.
- **Código:** `criarBuscarXeo`, `compatV1` em `supabase/functions/sync-producao/neosales.ts`; chave em `index.ts`. No ar desde 19/10 (v22) atrás da chave.
- **NO AR em 30/11/2026, 16:49 (horário de SP):** secret `NEOSALES_API=nova` gravado pelo Rafael. A primeira rodada pela API nova (`producao_sync_log` 4025, log da função `"api":"nova"`) deu ok: 44 linhas, 32 gravadas, 12 GROSS descartados e todos os campos preenchidos. As Edge `comparar-carga-v1` e `teste-carga-v1` e o cron 16 foram apagados no mesmo dia.

## 82. Etapa TERRITÓRIO deduzida pela exportação (14/10/2026)
O job temporário `comparar-carga-v1-temp` (pg_cron, job 16; chamava a Edge `comparar-carga-v1` de hora em hora para comparar a API antiga com a Xeotech v1, sem gravar nada) foi **desligado em 19/11/2026** a pedido do Rafael (auditoria A-002): `active = false`, definição mantida. **Apagado em 30/11/2026** com o fim da §81 (`cron.unschedule(16)`).

- **Problema:** o pedido 49579315 estava em TERRITORIO no NEO, mas o painel o mostrava "parado há mais de 3 dias em ANTIFRAUDE". Nenhuma das duas APIs da NeoSales (produção e exportação) devolve pedido na etapa TERRITORIO: quando sai de ANTIFRAUDE para TERRITORIO, o pedido **some das duas**, e o banco ficava com a última etapa vista. Até 14/10 nenhum pedido tinha chegado com essa etapa (ver §55.5).
- **Regra:** a exportação (sync-exportacao, §70) devolve o painel 15455 inteiro a cada hora. Pedido que estava em **ANTIFRAUDE** e não aparece na exportação há mais de 90 min (2 execuções seguidas) passa para **`TERRITORIO (NEOCRM)`** em `producao_pedidos_neo` e em `producao_atividades`. No `producao_etapa_historico`, a entrada na etapa fica com a hora da última vez em que o pedido apareceu na exportação (origem `sync`). Assim, os dias parados contam a partir dessa hora.
- **Só ANTIFRAUDE.** Pedidos que somem de outras etapas (NEGOCIAÇÃO, VALIDAÇÃO ESIM, REABRIR) ficam como estão até o usuário confirmar para onde vão.
- **Trava:** se mais de 40 linhas sumirem de uma vez (sinal de exportação incompleta), nada é marcado e o número vai negativo em `exportacao_sync_log.territorio`.
- **Volta:** se o pedido reaparecer na API (saiu de TERRITORIO), a sync-producao grava a etapa real por cima.
- **Banco:** migration `20261014100000_territorio_sumiu_exportacao.sql`, com a função `producao_marca_territorio(p_agora)` (security definer, sem grant para anon/authenticated) e a coluna `exportacao_sync_log.territorio`. A sync-exportacao chama a função depois de gravar uma exportação completa.
- **Aplicado em 14/10/2026:** migration no ar e primeira marcação manual. Foram 28 linhas em 11 pedidos, entre eles o 49579315, que está em TERRITORIO desde 09/10 às 14:41. **Pendente:** implantar a sync-exportacao v9 com a chamada. Sem ela, só a marcação manual vale e os próximos pedidos não são marcados sozinhos.
- **Ideal:** pedir à Xeotech que a API passe a mandar a etapa TERRITORIO.

## 83. Modo manual da proposta ampliado: dados do cliente, catálogo editável, aparelho e valores mensal x único (15/10/2026)
Pedido do usuário: uma proposta totalmente customizável, com os dados do cliente e cada produto digitados à mão, para negociações com aparelho e produtos avançados; produto escolhido de um seletor (editável) e layout mais moderno; valores mensais e únicos separados. Amplia o modo manual da seção 38 (mesmo toggle, só na proposta avulsa, mesmos 3 formatos de emissão).
- **Dados do cliente:** razão social/nome, CNPJ, contato, telefone, e-mail e endereço. Razão social e CNPJ editam o cliente da proposta; os demais ficam em `proposalState.clienteManual` e saem no documento só quando preenchidos (Word em linhas; PDFs em uma linha pequena sob os dados do cliente).
- **Itens:** categorias novas **Aparelho** e **Produto avançado** (além das anteriores). Seletor "Produto do catálogo" (linha móvel, Claro Fibra, convergência, Claro Monitor, com valor) preenche descrição e valor; ambos continuam editáveis. Cada item tem **cobrança**: Mensal (recorrente), Valor único/à vista ou Parcelado (valor da parcela × nº de parcelas × qtde).
- **Totais separados:** itens mensais formam a mensalidade (`novaProposta.itens/total`, usada na comparação com a situação atual e na redução). Itens únicos e parcelados formam o bloco à parte "VALORES ÚNICOS / APARELHOS" (`novaProposta.unicos`), com total próprio, que não entra na mensalidade nem na redução. Só valor único: o documento sai sem a tabela mensal.
- **Categoria Aparelho** sugere cobrança "único" se o consultor ainda não escolheu a cobrança.
- **Documentos:** Word, PDF consultor e PDF cliente mostram o bloco único (PDF cliente: "INVESTIMENTO ÚNICO / APARELHOS") e, no destaque final, "Valor proposto (mensal)" + "Valor único / parcelado".
- **Layout:** cartões "Dados do cliente" e "Itens da proposta" (classes `.mm*`), cada item em cartão numerado com borda vermelha (mensal) ou âmbar (único/parcelado).
- **Testes:** `test_proposta_manual.js` (117 asserts) e novo `test_proposta_manual_docs.js` (7 asserts; gera Word e os dois PDFs com jsPDF/docx reais). Layout não conferido visualmente em navegador real.

## 84. Proposta timbrada editável (15/10/2026)
Pedido do usuário: o layout das propostas geradas estava fraco; criar uma página timbrada com modelo de proposta que o consultor edita livremente, seguindo boas práticas de design comercial e usando a logo da Claro enviada (esfera vermelha).
- **Onde:** botão "Proposta timbrada (editável livremente)" na tela de proposta (cliente da base e avulsa, inclusive modo manual). Abre uma folha A4 em tela cheia, montada a partir da proposta em andamento (`buildPropostaDocModel()`); depois de aberta é um documento livre.
- **Timbre travado:** cabeçalho (logo Apex + nome + logo Claro esfera, filete vermelho) e rodapé (Apex, CNPJ 64.307.984/0001-30). **Corpo 100% editável** (`contenteditable`): título e abertura comercial, 2 a 3 cartões de resumo (investimento mensal, valor único, validade), dados do cliente, tabela "Solução proposta" (mensal), tabela "Aparelhos e valores únicos" (só quando há), benefícios, condições comerciais e bloco de aceite com assinatura do cliente e do consultor.
- **Textos sugeridos para revisar:** abertura, benefícios padrão (quando não há os da proposta) e condições. Pontos a preencher ficam em amarelo (fidelidade, observações, contato do consultor) e o amarelo não sai na impressão. Prazo de fidelidade e condições específicas são sempre responsabilidade do consultor.
- **Barra de ferramentas:** negrito, itálico, sublinhado, lista, + Linha, − Linha (linha onde está o cursor), Recalcular totais, Restaurar modelo, Imprimir/Salvar PDF, Baixar Word, Fechar. Alterar um valor na coluna de valores atualiza o total da tabela e o cartão de resumo na hora.
- **PDF:** impressão do navegador (A4, sem margens, timbre repetido em cada página). **Word:** `montarDocxTimbrado()` lê o que está na tela (inclusive as edições) e gera um .docx com cabeçalho/rodapé timbrados, tabelas, listas e assinatura.
- **Logo:** `CLARO_ESFERA_B64` (esfera Claro 240 px, PNG com transparência). Os outros documentos (propostas atuais, PDFs) continuam com o logo anterior.
- **Segurança:** textos vindos do sistema entram escapados (`escapeHtml`); nada é gravado no banco; o funil de vendas não é atualizado por esta folha.
- **Teste:** `test_proposta_timbrada.js` (18 asserts: abertura, timbre travado, logo, totais, adicionar/remover linha, escape, impressão e geração do Word).

## 85. Biometria: segunda imagem "Instruções de envio de documentos" (15/10/2026)
Pedido do usuário: na aba Biometria incluir também a imagem do e-mail Claro "Veja como é fácil" (envio da foto do rosto e do documento), personalizando o nome do cliente.
- **Onde:** novo cartão abaixo do cartão atual da Biometria, com preview e botão "Baixar imagem". Usa o mesmo campo "Nome do cliente"; a imagem atualiza ao digitar (300 ms), como a primeira.
- **Como é gerada:** base PNG de 457×769 px embutida no painel (`BIO_EMAIL_B64`, sem depender de arquivo no servidor nem de cache de CDN). No `<canvas>` (2×, saída 914×1538 px) o nome original é coberto por branco e o nome do cliente é escrito em negrito e CAIXA ALTA depois de "Olá,", seguido de ponto; a fonte encolhe se o nome for longo (mínimo 8 px na base). Sem nome, o preview mostra "NOME DO CLIENTE" e o download é bloqueado com a mensagem "Informe o nome do cliente.".
- **Arquivo baixado:** `biometria-instrucoes-claro-<nome>.png`. Enviar como foto no WhatsApp, como a primeira imagem.
- **Limites:** a fonte do nome é Arial (a original do e-mail é outra, parecida); o resto da imagem é idêntico à base. Se a Claro mudar o e-mail, trocar o PNG base e regerar `BIO_EMAIL_B64`.

- **Imagem compacta (ajuste posterior):** o WhatsApp Web/celular corta o centro de imagens muito altas na conversa (o logo da Claro no topo e o rodapé sumiam). A imagem agora sai quase quadrada (457×500 px na base, 2×): faixa vermelha com o logo Claro Empresas + saudação personalizada + caixa "Veja como é fácil"; o rodapé cinza e o texto pequeno foram removidos.

## 86. Biometria: legenda com link clicável para o WhatsApp (15/10/2026)
No WhatsApp (aplicativo comum e Business) a imagem não aceita link; só o texto fica clicável. Por isso a aba Biometria ganhou o cartão **"Legenda com link para o WhatsApp"**.
- **Campos:** o **link da biometria** (`#bioLegendaLink`) fica no cartão de cima, logo abaixo do "Nome do cliente", e o consultor informa os dois juntos; a "Legenda" (`#bioLegenda`, editável) fica no cartão "Legenda com link para o WhatsApp" e se atualiza ao digitar nome ou link. Usa o primeiro nome do cliente ("Olá, Adriano!...").
- **Texto (versão 3, redigida pelo usuário):** saudação; falta só uma etapa (confirmação de identidade), que existe para proteger o cliente; simples e rápido, direto pelo celular, foto do rosto e do documento de identidade; link; "O link leva ao ambiente seguro validado pelo Serasa."; oferece acompanhar o passo a passo; "Fico à disposição!". Versões anteriores (mais diretas) foram descartadas por parecerem agressivas.
- **Validação do link:** só aceita `http://` ou `https://` sem espaços; qualquer outra coisa (inclusive `javascript:`) não entra na legenda e fica o marcador "[cole aqui o link da Claro]". "Copiar legenda" é bloqueado com aviso enquanto o link for inválido.
- **Link sem https (ajuste):** o link é aceito com ou sem "https://" ("claro.com.br/bio/abc" vira "https://claro.com.br/bio/abc"); só é recusado se tiver espaço, não parecer endereço ou for `javascript:`. Enquanto não houver link válido, a legenda mostra "[cole o link da biometria no campo acima]". A legenda atualiza ao digitar, colar ou sair do campo.
- **Uso:** enviar a imagem como foto e colar a legenda no campo "Adicionar legenda" do WhatsApp; o link na legenda fica azul e clicável.
- **Teste:** `test_biometria_legenda.js` (9 asserts). O id `bioLink` do fluxo antigo continua inexistente (`test_biometria_tab.js`).

## 87. Aba "Discador": discador automático do ProContact (15/10/2026)
Nova aba **Discador** no menu lateral (grupo "Visão geral", depois do Boletim da Manhã), só para **admin/supervisor da operação Apex** (mesmo critério do Boletim). Consultor não vê o botão e nada é consultado; a proteção real são a RLS e as RPCs. Spec `docs/superpowers/specs/2026-10-14-discador-visao-supervisao-design.md`; planos A (banco e função) e C (painel) em `docs/superpowers/plans/`. A seção tinha sido reservada como 82 e passou a 87 porque a 82 foi usada pela etapa TERRITÓRIO.
- **Fonte:** relatório do discador automático do ProContact (Relatório → Call Center → Discador → Exportar; campanha `DISCADOR-APEX-AQUISICAO-CLARO-ABORDAGEM`), uma linha por tentativa de discagem. Nome e CPF do cliente **nunca** são gravados (descartados no leitor do robô e recusados pela função).
- **Banco (Supabase `apex`):** tabelas `discador_chamadas` (upsert por `id`, retenção de 90 dias pelo cron `discador-limpeza`, 04:30 SP), `discador_agente` (vínculo número do agente → consultor) e `discador_sync_log`; `config.discador` = `{"abandono_alerta":0.15,"janela_venda_dias":30}`. Funções de leitura `discador_resumo`, `discador_por_hora`, `discador_mapa_calor`, `discador_consultores`, `discador_consultor_dias`, `discador_mailing` (carga, operadora ou cidade), `discador_agentes_sem_vinculo` (admin/supervisor) e `discador_vincular_agente` (**só admin**). Migrations `20261014110000_discador_chamadas.sql` e `20261014110100_discador_metricas.sql`, aplicadas em 15/10 pelo editor (execute_sql, em transação); não constam em `supabase_migrations`.
- **Entrada:** Edge Function `ingest-discador` (header `x-robo-token` = secret `INGEST_DISCADOR_TOKEN`, separado do das chamadas manuais; lotes de até 500; campo opcional inválido vira nulo; só `id`, `gerada_em` e `status` são obrigatórios). Outubro (01 a 14/10) foi carregado à mão a partir do Excel: 139.925 tentativas. A atualização automática de hora em hora pelo robô é a fase seguinte (plano B).
- **Definições:** contato = ANSWERED + ABANDONED; taxa de contato = contato ÷ tentativas; **abandono** = ABANDONED ÷ contato (o cliente atendeu e não havia consultor livre); atendida = ANSWERED com agente; **venda do discador** = pedido do NEO (sem perdido/devolvido; GROSS já não entra) cujo CNPJ teve chamada atendida entre o dia de `cadastro` − 30 dias e o fim do dia de `cadastro`, atribuída à **última** chamada atendida (consultor e carga dela); um pedido conta uma vez.
- **Tela:** filtro Hoje · Ontem · 7 dias · Mês · Personalizado (até 120 dias). Cartões (tentativas, contato, abandono, atendidas, tempo médio falado, vendas do discador); ritmo por hora (atendidas e abandonadas, % de abandono em cima da barra, tracejado com a média do mesmo dia da semana nas 4 semanas anteriores quando o período é um dia); mapa de calor dia × hora da taxa de contato; consultores (clique abre o detalhe por dia); mailing por carga, operadora de origem e cidade (15 maiores com 300+ tentativas), com vendas por 1.000 tentativas.
- **Alertas:** faixa "segurar o ritmo do discador" só no filtro Hoje, quando a última hora cheia passa de `abandono_alerta` **com pelo menos 10 contatos**; faixa de sincronização parada com a mesma regra das ligações manuais (mais de 3 h úteis). Destaque em vermelho de consultor mais de 30% pior que a média da equipe (% sem avanço, % sem tabulação, conversão) **só para quem atendeu 20 ou mais** no período.
- **Vínculo de agente:** o discador identifica o consultor por número; enquanto não há vínculo ele aparece como "Agente N". O admin vê o bloco "N agentes sem consultor" e liga cada número a um perfil.
- **Primeiros números (01 a 14/10):** contato 6,1%, abandono 30,6%, 5.932 atendidas, 48 s de média falada, 34 vendas do discador contra 10 atendimentos tabulados como "ganho".
- **Publicação:** 15/10/2026 ~15:55 SP, MD5 `16bf00464496c3e7f71cff9877cd133f`; backup `~/deploy_backups/painel_clientes_apex_20261015_155524_antes_discador.html` (MD5 `bfc391ba…`, igual ao build de `oficial/main` antes da mudança).
- **Reverter:** painel: restaurar o backup; banco: `supabase/rollback/20261014110100_discador_metricas_rollback.sql` e depois `20261014110000_discador_chamadas_rollback.sql` (nessa ordem); função: desligar removendo o secret `INGEST_DISCADOR_TOKEN`.
- **Testes:** `test_discador.js` (87 asserts); `supabase/tests/discador_chamadas_check.sql` e `discador_metricas_check.sql` (rodam em transação com ROLLBACK); `supabase/functions/ingest-discador/ingest.test.ts`.

## 88. Monitoramento Leads: venda do NEO fora das filas e bloco "Necessita repasse" (15/10/2026)

- **Pedido do Rafael (15/10):** em "Leads sem nenhuma ligação", mostrar só lead que **não virou venda**. Venda feita pelo WhatsApp não recebe ligação e não deve aparecer. E um bloco novo, **"Necessita repasse"**, por consultor: "Henrique precisa repassar X leads: todos receberam menos de 3 ligações; a última ligação mais antiga foi em DD/MM".
- **O que é venda:** VENDA na planilha (`categoria = convertido`) **ou** pedido no NeoCRM com o CNPJ do lead (`producao_pedidos`, só dígitos, mínimo 11) fora de VENDA PERDIDA / DEVOLVIDO / CANCELADO. A RPC `monitor_leads_leads` passou a devolver `venda_neo` (migration `20261015200000_monitor_leads_venda_neo.sql`, drop + create com as mesmas permissões). Lead que é venda **não conta ligação**: sai da fila sem ligação, da cadência (abaixo do mínimo / acima do teto), do repasse, do "Sem ligação" dos cards e das inconsistências "planilha desatualizada" e "perdido cedo". Continua aparecendo só em "Venda sem ligação" (inconsistência informativa).
- **Necessita repasse:** lead sem venda com **1 a (mínimo − 1)** ligações manuais (mínimo = `min_tentativas`, hoje 3), que está **em aberto** (andamento/sem contato) **ou perdido por "cliente não responde" / "parou de responder"** (decisão do Rafael; sem interesse, CNPJ inapto, fora do perfil etc. ficam fora). Só consultores monitorados de `leads_equipe` (a RPC já filtra). Um bloco por consultor, quem tem mais leads primeiro; dentro do bloco, a última ligação mais antiga primeiro. Respeita o filtro do card do consultor e entra como aba "Necessita repasse" no Exportar Excel da fila.
- **Retrato em 15/10 (OUTUBRO):** 37 leads para repasse (Mariana 12, Bianca 7, Caio 7, Luria 5, Lucas 4, Henrique 2). Nenhum dos leads sem ligação em aberto tinha pedido no NEO — a fila já excluía a VENDA da planilha; a regra do NEO pega a venda que a planilha ainda não marcou.
- **Código:** `mlEhVenda`, `mlEmAberto`, `mlNaoResponde`, `mlRepassePorConsultor`, `mlClassificarLeads` (lista `repasse`) e `mlRenderRepasse` no `_template.html`. Testes em `test_monitoramento_leads.js` (232 ok).
- **Ordem de entrada no ar:** migration primeiro, depois o painel (o painel antigo ignora a coluna nova; sem a migration o painel novo só não exclui a venda do NEO).
- **Entrada no ar (15/10/2026, ~17:21, horário de SP):** migration aplicada via `execute_sql` (com `[^0-9]` no lugar de `\D` — o conector recusou a versão com `\D`; mesmo efeito). O painel no ar (`16bf0046…`) era idêntico ao `oficial/main` bb0973d. Publicado **`3d75c5af852b1f9afae9c27f70463ef2`** (gerado = servidor = site; diff só da §88). Backup: `~/deploy_backups/painel_clientes_apex_20261015_172200_antes_lead_repasse.html`. **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html` (a RPC nova é compatível com o painel antigo).

## 89. Discador: operação Apex / Campinas (15/10/2026)
A aba Discador (§87) passou a separar as operações. Spec: adendo da §8 em `docs/superpowers/specs/2026-10-14-discador-visao-supervisao-design.md` (desenho aprovado pelo Rafael em 15/10).
- **De onde vem a operação:** da **campanha** da chamada (abandonada ou não atendida não tem consultor), pelo **começo do nome**, em `config.discador.campanhas`: `DISCADOR-APEX…` → apex; `MIGRAÇÃO CLARO…` → campinas (o nome de Campinas muda por mês). Coluna `discador_chamadas.operacao`, preenchida pelo gatilho `trg_discador_chamadas_operacao` ao gravar ou trocar a campanha. Campanha sem regra fica com operação nula: aparece só em "Todas" e o admin vê o aviso "Campanha sem operação: X". Mudou a regra? Reclassificar: `update public.discador_chamadas set operacao = public.discador_operacao_da_campanha(campanha);`.
- **Quem vê o quê:** admin escolhe **Operação Apex · Operação Campinas · Todas** (abre em Apex); supervisor vê só a própria operação, sem seletor (o Jaime passa a ver a aba com Campinas; antes a aba era só da Apex). Consultor continua sem a aba. A trava é **no banco**: as funções `discador_resumo`, `discador_por_hora`, `discador_mapa_calor`, `discador_consultores`, `discador_consultor_dias` e `discador_mailing` ganharam `p_operacao` (padrão nulo); `discador_operacao_efetiva` resolve (admin: o pedido, padrão apex; supervisor: a dele, e pedir outra dá 42501).
- **Venda do discador por operação:** a venda continua indo para a última chamada atendida (de qualquer operação); a operação da venda é a da campanha dessa chamada.
- **Vínculo dos agentes de Campinas (15/10):** 195 Juan de Melo, 196 Vitória Priscila, 197 Beatriz Cristina, 198 Ranniele, 199 Jaime de Oliveira. As chamadas de Campinas entram quando o robô passar a exportar a campanha MIGRAÇÃO CLARO OUTUBRO (o Excel de 14/10 só tinha a campanha da Apex).
- **Banco:** migration `20261015210000_discador_operacao.sql`, aplicada em 15/10 pelo editor em 4 partes (o conector recusou o arquivo inteiro), na ordem que mantém o painel antigo funcionando; não consta em `supabase_migrations`. Outubro (139.925 chamadas) ficou todo como apex. Testes: `supabase/tests/discador_operacao_check.sql`, `discador_metricas_check.sql` e `discador_chamadas_check.sql` (passaram, com ROLLBACK).
- **Publicação:** 15/10/2026 ~19:38 SP, MD5 `e27161fa6f4cec1a26c31de7817f4a46`; backup `~/deploy_backups/painel_clientes_apex_20261015_193836_antes_discador_operacao.html` (MD5 `3d75c5af…`, igual ao build de `oficial/main`). Testes: `test_discador.js` (100 asserts).
- **Reverter:** painel: restaurar o backup; banco: `supabase/rollback/20261015210000_discador_operacao_rollback.sql` e depois `supabase/migrations/20261014110100_discador_metricas.sql`.

## 90. Mesa do Supervisor: sem "Atender agora — equipe", semáforo só da equipe de leads e sub-aba "Biometria" (15/10/2026)

- **Pedido do Rafael (15/10):** tirar da Mesa o card "Atender agora — equipe"; no "Semáforo por consultor", deixar só os consultores administrados (os que estão nos leads); e uma área **Biometria** dentro da Mesa, com um seletor por consultor (Mariana, Bianca, Lucas, Henrique, Caio, Luria) que mostra os clientes em **BIOMETRIA** e **AGUARDANDO ASSINATURA** no NEO, com o celular para a supervisora (Isabelly) retornar.
- **Equipe x Biometria:** o cabeçalho da Mesa ganhou duas pílulas, **Equipe** (tudo o que já existia, menos a fila) e **Biometria**. Os KPIs do topo continuam (inclusive "Esperando agora").
- **Semáforo:** a Mesa passou a ler `leads_equipe` (só `monitorar`). Linha com perfil entra se o `profile_id` está na equipe; linha "sem login" entra pelo nome da planilha. Se `leads_equipe` não carregar, o semáforo mostra todos (como antes), para não sumir.
- **Biometria:** RPC `mesa_biometria()` (admin/supervisor; migration `20261015220000_mesa_biometria.sql`). Pedidos de `producao_pedidos_neo` nas duas etapas, agrupados por pedido, dos consultores administrados (`leads_equipe.profile_id` → `consultor_neo` → `usuario_id` do NEO). "Na etapa desde" = `producao_na_etapa_desde` (a mesma da Mesa/Pedidos em Alerta). **Celular**, pelo CNPJ: lead da planilha → Caderno de Ligação → base de clientes; sem nenhum, a tela diz "sem celular — ver no NEO". Pílulas "Todos" + cada consultor (aparece mesmo com 0), o mais antigo na etapa primeiro (2+ dias em vermelho). Botões: copiar o celular e WhatsApp com a mensagem pronta de biometria/assinatura (`ppMensagem`, assinada com o primeiro nome de quem está logado). Exportar Excel do filtro atual. A NeoSales não manda telefone do cliente; por isso o cruzamento.
- **Retrato em 15/10:** 24 pedidos em biometria dos 6 consultores (Mariana 11, Bianca 4, Luria 3, Caio 2, Henrique 2, Lucas 2), 19 com celular (todos vindos do lead); nenhum em aguardando assinatura.
- **Código:** `mesaSemaforo` (filtro), `mesaBioDias`, `mesaBioConsultores`, `mesaBioLinhas`, `mesaRenderBio`, `mesaSubAtivar` no `_template.html`. Testes: `test_mesa_supervisor.js` (94 ok).
- **Ordem de entrada no ar:** migration primeiro, depois o painel (sem a RPC, a Biometria mostra "não foi possível carregar" e o resto da Mesa segue normal).
- **Entrada no ar (15/10/2026, ~19:56, horário de SP):** `mesa_biometria()` criada via `execute_sql` (security definer; sem acesso para anon). O painel no ar (`e27161fa…`) era idêntico ao `oficial/main` c687f59. Publicado **`dbd57ee05d7b3e56e0ca3dec885d6358`** (gerado = servidor = site; diff só da Mesa). Backup: `~/deploy_backups/painel_clientes_apex_20261015_195604_antes_mesa_biometria.html`. **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html` (a RPC nova pode ficar).

## 91. Mesa → Biometria: radar de ligações por pedido (15/10/2026)

- **Pedido do Rafael (15/10):** na mesma linha de cada pedido da Biometria (§90), mostrar quantas vezes o consultor ligou para aquele cliente ("foi feita X ligações", "não foi feita nenhuma ligação"), cruzando as ligações manuais, para a Isabelly ver quem está ligando e quem não está.
- **Regra:** a RPC `mesa_biometria()` passou a devolver `lig_etapa` (ligações manuais para o celular do cliente desde que o pedido entrou na etapa, por qualquer pessoa), `lig_consultor` (dessas, as do próprio consultor: `ligacoes_manuais.usuario` = `leads_equipe.usuario_telefonia`), `lig_total` (de sempre) e `ultima_lig`. Cruzamento pelo `chave_tel`, como no Monitoramento Leads. Migration `20261015230000_mesa_biometria_ligacoes.sql` (drop + create, mesmas permissões).
- **Coluna "Ligações desde a etapa":** vermelho **"Nenhuma ligação"** (com "N antes da etapa", se houve); entrou hoje sem ligação = neutro ("entrou hoje", ainda não é alerta); amarelo quando só **outra pessoa** ligou ("nenhuma do consultor"); verde com o número e "última DD/MM HH:MM" quando o consultor ligou (e "N de outra pessoa", se houver). Sem celular: "sem celular para cruzar". O resumo do topo conta os pedidos sem nenhuma ligação; o Excel ganhou as colunas de ligações.
- **Limite:** só enxerga ligação **manual** que já veio no relatório da telefonia (upload) e para o celular que o painel achou; WhatsApp e ligação para outro número do cliente não aparecem.
- **Retrato em 15/10 (~20h):** Mariana com 0 ligações desde a etapa nos 12 pedidos; Caio, Luria, Henrique e Lucas ligando (3 a 10 nos pedidos mais antigos).
- **Código:** `mesaBioRadar` e `MESA_BIO_RADAR_CLASSE` no `_template.html`. Testes: `test_mesa_supervisor.js` (106 ok).
- **Entrada no ar (15/10/2026, ~20:13, horário de SP):** `mesa_biometria()` recriada via `execute_sql` (security definer; sem acesso para anon). O painel no ar (`dbd57ee0…`) era o da §90. Publicado **`eec82ab155a0ceec543c244ac00e5b5b`** (gerado = servidor = site; diff só do radar). Backup: `~/deploy_backups/painel_clientes_apex_20261015_201335_antes_bio_ligacoes.html`. **Reverter:** copiar o backup de volta (a RPC nova é compatível com o painel da §90).

## 92. Mesa → Biometria: celular e ligações pela planilha de leads (15/10/2026)

- **Pedido do Rafael (15/10):** usar o número **da planilha** (não do NEO) e, para os pedidos sem número, achar o cliente na planilha e cruzar com as ligações manuais.
- **Contexto:** o NEO não manda telefone; a §90 já pegava o celular da planilha, mas só quando o CNPJ do pedido era **igual** ao digitado no formulário do lead. Em 15/10 os 6 sem número eram MEI ("68.175.456 NOME DA PESSOA" no NEO): 2 estavam na planilha com o CNPJ digitado errado (1–2 dígitos) e o nome exato; 4 não estavam na planilha de leads.
- **Regra nova (`mesa_biometria`, migration `20261015240000_mesa_biometria_planilha.sql`):** o cliente é procurado na planilha (`leads`) nesta ordem: (1) CNPJ igual; (2) **mesmo consultor** e mesmo nome (tirando os números do MEI); (3) **mesmo consultor** e CNPJ com no máximo 2 dígitos diferentes. O celular mostrado é o do lead mais recente achado no melhor passo; as **ligações contam para qualquer número** desse cliente na planilha (pode estar em mais de uma aba). Sem lead: Caderno e base de clientes pelo CNPJ (como antes). Nome igual de **outro** consultor não vale (evita homônimo — em 15/10 apareceu um "Fernando ... dos Santos" de outro consultor que não era o cliente).
- **Tela:** quando o número não veio pelo CNPJ igual, embaixo do celular aparece a origem ("achado na planilha pelo nome (CNPJ digitado diferente)", "pelo CNPJ quase igual", "do Caderno", "da base de clientes"). Sem número: "não está na planilha de leads — ver o celular no NEO".
- **Retrato em 15/10 (~20h30):** 30 pedidos, 26 com celular (2 achados pelo nome); 4 sem lead na planilha.
- **Código:** `MESA_BIO_FONTE` no `_template.html`. Testes: `test_mesa_supervisor.js` (108 ok).
- **Entrada no ar (15/10/2026, ~20:27, horário de SP):** `mesa_biometria()` atualizada via `execute_sql` (create or replace; security definer; sem acesso para anon). O painel no ar (`eec82ab1…`) era o da §91. Publicado **`bbcdff56366dc16845b30a3aaf18980d`** (gerado = servidor = site; diff só da §92). Backup: `~/deploy_backups/painel_clientes_apex_20261015_202654_antes_bio_planilha.html`.

## 93. Discador: robô sincroniza de hora em hora (Apex + Campinas) (15–16/10/2026)
O robô ProContact (repositório privado `rafaangelao/apex-robo-procontact`, disparado pelo pg_cron `robo-procontact-disparo`, §69) passou a exportar também o **relatório do Discador** na mesma execução, **depois** das chamadas manuais e isolado delas (falha do discador fica em `discador_sync_log` e não muda o resultado das manuais).
- **Caminho:** Relatório → Call Center → **Discador** (nome exato; existe também "CRM do Discador") → Filtros → período **ontem 00:00 até hoje 23:59** → Campanha: marca todas as opções cujo nome **começa** com `DISCADOR-APEX-` ou `MIGRACAO-CLARO` (variável do repositório `DISCADOR_CAMPANHAS` troca a lista sem código) → Buscar → Exportar. O Excel de dois dias tem ~55–68 mil linhas e leva ~5 min para ser gerado; o robô espera até 10 min e roda com `NODE_OPTIONS=--max-old-space-size=4096`.
- **Liga/desliga:** variável do repositório `DISCADOR_ATIVO` (`true` desde 15/10 ~20:20). Secrets `INGEST_DISCADOR_URL` e `INGEST_DISCADOR_TOKEN` (o token é o mesmo de `INGEST_DISCADOR_TOKEN` da Edge Function `ingest-discador`, §87).
- **Nome real da campanha de Campinas:** `MIGRACAO-CLARO-OUTUBRO` (sem cedilha, com hífen; o mês muda). Por isso `config.discador.campanhas` ganhou o prefixo `MIGRACAO-CLARO` → campinas (além de `MIGRAÇÃO CLARO`, §89). A da Apex aparece como `DISCADOR-APEX-AQUISICAO-CLARO-ABORDAGEM-SETEMBRO-2026` (é a mesma de outubro). **Campanha nova com outro começo de nome não é exportada**: incluir o prefixo em `DISCADOR_CAMPANHAS` (robô) **e** em `config.discador.campanhas` (banco).
- **Conferência (15/10):** ensaio local e execução `dry` no GitHub com as duas campanhas (67.772 linhas, nada gravado); execução `real` gravou 68.205. As execuções de hora em hora seguem ok (16/10 12:24 e 13:24: ~54 mil linhas cada). Os agentes de Campinas (195–198) aparecem com chamadas.
- **Mapa agente ↔ login:** o filtro "Agente" do relatório lista `login - A1003_N` (ex.: `apex.caiocosta - A1003_93`); útil para vincular números novos na aba (sem vínculo hoje: 184 bruno, 183 fabiana, 194 silvana, 33 isabelly).
- **Reverter:** `DISCADOR_ATIVO=false` no repositório do robô (as manuais continuam).

## 94. Mesa → Biometria: todos os consultores da Apex e "quem ligou" (15/10/2026)

- **Pedido do Rafael (15/10):** em vez de só os consultores dos leads, mostrar **todos os consultores com pedido parado** em biometria; e nas ligações, **dizer de onde veio cada uma** — se foi a Isabelly ou o próprio consultor (havia pedidos marcados "sem ligação" em que a Isabelly tinha ligado).
- **Consultores:** `mesa_biometria()` (migration `20261015250000_mesa_biometria_todos.sql`, drop + create) passou a trazer os pedidos de **todos os vendedores da operação Apex** (`profiles.operacao`; quem não tem vínculo em `consultor_neo` conta como Apex). Campinas fica fora, como no resto da Mesa. Nome: equipe de leads (nome da planilha) → `profiles.nome` → nome do NEO. As pílulas mostram só quem tem pedido parado. O passo "achar pelo nome/CNPJ quase igual na planilha" (§92) continua só para quem é da equipe de leads (`equipe_leads`), que é quem tem lead.
- **Quem ligou:** cada ligação manual (desde a etapa) vem com a pessoa: login da telefonia → nome pelo `config.boletim.telefonia` (login → nome no NEO) e por `leads_equipe.usuario_telefonia`; `proprio` = o login é do consultor do pedido. Campo novo `lig_por` (jsonb: quem, login, proprio, n, ultima). Na tela: "Caio 3 (consultor) · Isabelly 1"; se o consultor não ligou: "só de outra pessoa: …" (amarelo). Excel ganhou a coluna "Quem ligou".
- **Limite importante (15/10):** a **Isabelly não aparece no relatório de ligações manuais** (nenhum login dela no histórico nem no mapa da telefonia). Ligações feitas por ela fora desse relatório (celular, WhatsApp, outro sistema) não têm como aparecer. Quando o login dela vier no relatório, basta incluí-lo em `config.boletim.telefonia` (login → "ISABELLY FONSECA BATISTA DA SILVA").
- **Retrato em 15/10 (~21h):** 17 consultores da Apex com pedido parado (antes 6).
- **Código:** `mesaBioConsultores(bio)` e `mesaBioRadar` (lig_por) no `_template.html`. Testes: `test_mesa_supervisor.js` (111 ok).
- **Entrada no ar (16/10/2026, ~13:33, horário de SP):** `mesa_biometria()` recriada via `execute_sql` (drop + create; security definer; sem acesso para anon). O painel no ar (`bbcdff56…`) era o da §92. Publicado `6daafca0…` e, logo depois da renumeração para §94 (a §93 é do robô do Discador, outra sessão), republicado **`4c7cbc8ed00545d1d09ca27c7d9ee09e`** (gerado = servidor = site; só os comentários mudaram). Backup: `~/deploy_backups/painel_clientes_apex_20261016_133330_antes_bio_todos.html`.

## 95. Mesa → Biometria: celular do discador e celular digitado (16/10/2026)

- **Pedido do Rafael (16/10):** muitos pedidos não tinham número para cruzar (22 de 58 na Apex). O NEO não manda telefone; o painel só achava o celular na planilha de leads, no Caderno e na base de clientes. Ele aprovou as duas saídas: usar o **discador** como fonte e um **campo para digitar** o celular.
- **Discador:** `mesa_biometria()` passou a usar `discador_chamadas` (CNPJ igual, 14 dígitos, com índice): o número da **última chamada atendida**; sem atendida, o último discado. Entra depois de planilha, Caderno e base de clientes. Origem na tela: "número do discador (último atendido)".
- **Digitado:** tabela nova `biometria_telefone` (CNPJ → celular, quem e quando), RLS ligada e **sem acesso direto** (nem para authenticated); grava só pela RPC `mesa_bio_salvar_telefone(p_cnpj, p_telefone)` (admin/supervisor; só dígitos, 10–13; vazio apaga). O digitado tem **prioridade** sobre todas as fontes (quem digitou sabe que é o certo). Na tela: sem número → "sem celular em nenhuma base — pegue no NEO e digite aqui" com o campo já aberto; com número → botão "corrigir". Depois de salvar, a Mesa recarrega.
- **Ligações:** contam também para o número digitado/do discador (além de todos os números da planilha).
- **Retrato em 16/10 (teste em transação desfeita):** 58 pedidos — 32 com número da planilha, 3 da base de clientes, **11 do discador**, 11 sem número (para digitar).
- **Filtro de data (pedido do Rafael, 16/10):** "Entrou na etapa de … até …" (dia em SP em que o pedido entrou na etapa) e ordem "Mais antigas primeiro" (padrão) / "Mais novas primeiro", com "Limpar". As pílulas de consultor contam só o período; o Excel exporta o filtro atual. A coluna "Na etapa há" mostra também "desde DD/MM".
- **Ligações da Isabelly (conferido em 16/10):** o login `apex.isabellyfonseca` **não tem nenhuma ligação** em `ligacoes_manuais` (nem por upload nem pelo robô). Causa provável: o robô ProContact exporta só a equipe **AQUISIÇÃO - CLARO** (§67, variável `EQUIPE`), e a Isabelly está em outra equipe. Correção fora do painel: colocá-la nessa equipe no ProContact ou incluir a equipe dela no filtro do robô; depois, cadastrar `apex.isabellyfonseca` → "ISABELLY FONSECA BATISTA DA SILVA" em `config.boletim.telefonia` para o nome aparecer em "quem ligou". Ligações antigas dela só entram se o relatório do período for exportado de novo.
- **Código:** `mesaBioFormTel`, `mesaBioSalvarTel`, `mesaBioNoPeriodo`, `mesaBioLinhas(…, ordem)` e `MESA_BIO_FONTE` (digitado, discador) no `_template.html`. Migration `20261016140000_mesa_biometria_telefone.sql`. Testes: `test_mesa_supervisor.js` (128 ok).
- **Ordem de entrada no ar:** migration primeiro, depois o painel.
- **Entrada no ar (16/10/2026, ~15:10, horário de SP):** migration aplicada via `execute_sql` (tabela `biometria_telefone` com RLS e sem acesso direto; `mesa_bio_salvar_telefone` só para authenticated; `mesa_biometria` com discador e digitado). O painel no ar (`4c7cbc8e…`) era o da §94. Publicado **`99d0562606419742dd468736cb365996`** (gerado = servidor = site; diff só da §95). Backup: `~/deploy_backups/painel_clientes_apex_20261016_151027_antes_bio_telefone.html`.
- **Isabelly no ProContact (16/10):** ela **não pertence a nenhuma equipe**, por isso o filtro "AQUISIÇÃO - CLARO" do robô nunca traz as ligações dela. Colocá-la na equipe deu "Lead: a empresa não possui licenças contratadas para este recurso (limite 0, 16 em uso)" — depende de liberar quota com o ProContact. **Resolvido em 16/10 (~16h):** o Rafael colocou a Isabelly na equipe "AQUISIÇÃO - CLARO" (dessa vez aceitou) e a execução normal das 16:17 já trouxe o mês inteiro dela (**347 ligações**, de 01/10 a 16/10). Ensaio no GitHub confirmou: sem equipe, o relatório "Chamadas Manuais" não traz o usuário **nem sem o filtro de equipe** (o relatório só lista quem está em alguma equipe). A mudança no robô para usuários sem equipe foi testada (branch `feat/usuarios-sem-equipe`) e descartada — branch e variável `USUARIOS_SEM_EQUIPE` apagadas. Cadastrado `apex.isabellyfonseca` → "ISABELLY FONSECA BATISTA DA SILVA" em `config.boletim.telefonia`: na Biometria aparece "Isabelly N" (16 pedidos com ligação dela; em 7 só ela ligou), e no Boletim da Manhã as ligações dela ficam fora das contas da equipe (ela está em `PRODUCAO_FORA_DO_DASHBOARD`; sem o mapa entrariam como login desconhecido). **Regra:** supervisor/admin que liga pelo ProContact precisa estar numa equipe e ter o login no mapa da telefonia.

## 96. Discador: Raio-X do consultor (16/10/2026)
Visão da supervisão (pedido do Rafael, para a Isa) sobre cada consultor na aba Discador. Spec `docs/superpowers/specs/2026-10-16-discador-raiox-consultor-design.md`; plano `docs/superpowers/plans/2026-10-16-discador-raiox.md`.
- **Tabela de Consultores ganhou:** Jornada (primeiro atendimento → fim do último; só quando o período é um dia), Atend./h ativa, Pausas longas e % curtas. Em vermelho quando mais de 30% pior que a equipe (média ponderada), só para quem atendeu 20+: menos atend./hora ativa, mais pausas por hora ativa, mais % curtas.
- **Raio-X:** clicar no consultor abre, abaixo da tabela, cartões (jornada, atend./hora ativa × equipe, pausas e minutos, % curtas × equipe), **Ritmo** (barras hora a hora e lista de pausas num dia; tabela por dia em vários dias), **Qualidade** (% curtas, tempo médio falado sem curtas, espera média e mix de tabulação, consultor × equipe) e **Resultado** (7 dias úteis com atendidas, vendas do discador e conversão, mais a semana anterior com ▲▼). Recarrega ao trocar período/operação; botão Fechar. Substitui o antigo "por dia".
- **Definições:** hora ativa = hora (SP) com atendimento; **curta** = atendida com menos de `config.discador.curta_seg` (15) segundos falados; **pausa longa** = mais de `config.discador.pausa_min` (15) minutos entre o fim de um atendimento e o início do próximo do mesmo consultor no mesmo dia. Se no intervalo ninguém da mesma operação teve contato (ANSWERED/ABANDONED), a pausa leva a marca **"equipe sem chamadas"** e **não conta** (o discador não entregou ligação). Dias úteis do Resultado = `boletim_dia_util` (sem sábado, domingo e feriado).
- **Banco:** migration `20261016150000_discador_raiox.sql`, aplicada em 16/10 pelo editor em 4 partes: `discador_pausas` (interna), `discador_consultores` com as colunas `jornada_inicio`, `jornada_fim`, `horas_ativas`, `pausas`, `curtas` (assinatura igual), `discador_consultor_raiox(p_agente, p_de, p_ate, p_operacao)` → jsonb, e `discador_por_hora` passou a **7h–22h** (antes 9h–21h: as chamadas das 8h de Campinas sumiam do gráfico — em 15/10 eram 31 atendidas). Mesma trava de operação da §89.
- **Também:** o cartão "Vendas do discador" usa `janela_venda_dias` da config (antes "30 dias" fixo); clique rápido em dois consultores mostra o último.
- **Números de 15/10:** 43 pausas longas no total; 45% dos atendimentos com menos de 15 s.
- **Publicação:** 16/10/2026 ~16:01 SP, MD5 `3bc5b713a7e8870d9851b539038124ad`; backup `~/deploy_backups/painel_clientes_apex_20261016_160147_antes_discador_raiox.html` (MD5 `99d05626…`, igual ao build de `oficial/main`). Testes: `test_discador.js` (129) e `supabase/tests/discador_raiox_check.sql`.
- **Reverter:** painel: restaurar o backup; banco: `supabase/rollback/20261016150000_discador_raiox_rollback.sql` e recriar `discador_consultores` (bloco de `20261015210000_discador_operacao.sql`) e `discador_por_hora` 9–21 se quiser o gráfico antigo.

## 97. Discador: ajustes do Raio-X e pontos menores das revisões (16/10/2026)
Correções pedidas pelo Rafael para os pontos menores deixados nas revisões das §87 e §96.
- **Tela:** seta ▲▼ também na conversão do Resultado; o texto "mais de N min" das pausas vem de `config.discador.pausa_min`; a hora (SP) é formatada pelo fuso `America/Sao_Paulo` (antes "−3h" fixo); o antigo "por dia" (`dcDiasHtml`) foi removido.
- **Período:** no máximo **120 dias contando os dois extremos** no painel e no banco (antes passavam 121).
- **Banco** (migration `20261016170000_discador_ajustes.sql`, aplicada pelo editor em 2 partes): `discador_pausas` não inventa pausa quando um atendimento vem sem `fim_em` (vale o início); `discador_consultor_dias` removida (nenhum painel no ar usa); `discador_vendas_atribuidas` ignora CNPJ do NEO com mais de 14 dígitos (antes era cortado e podia casar com outro cliente); `TRUNCATE` revogado de `anon`/`authenticated` nas três tabelas do discador. Teste: `supabase/tests/discador_ajustes_check.sql` (RED antes da migration: 1 pausa falsa, CNPJ de 15 dígitos casando, TRUNCATE liberado; GREEN depois).
- **Rollback do Raio-X** (`20261016150000_discador_raiox_rollback.sql`) agora recria `discador_consultores` da §89 na mesma transação.
- **Robô** (repositório privado, b676453): tempo fora do formato `h:mm:ss` vira nulo (antes 0, puxando médias); `scripts/carga-discador.js` para com mensagem quando o Excel não tem linha válida.
- **Publicação:** 16/10/2026 ~16:23 SP, MD5 `c31fc994be44fd90a994156bcd68b393`; backup `~/deploy_backups/painel_clientes_apex_20261016_162317_antes_discador_ajustes.html` (MD5 `3bc5b713…`, igual ao build de `oficial/main`). Testes: `test_discador.js` (135).
- **Reverter:** painel: restaurar o backup; banco: `supabase/rollback/20261016170000_discador_ajustes_rollback.sql`.

## 98. Digital: coluna "VENDEDOR" vale como consultor na sync-leads (16/10/2026)

- **Problema:** em 16/10 o time renomeou o cabeçalho da coluna do consultor na aba OUTUBRO da planilha de leads de `CONSULTOR` para `VENDEDOR`. A `sync-leads` só reconhecia `CONSULTOR` (ou cabeçalho em branco antes de `STATUS`, §54) e passou a gravar `consultor = null` nos 473 leads de outubro — na Digital todos caíram em "(Sem consultor)" e os consultores sumiram de Conversão/Falha comercial/"Meus leads".
- **Correção** (`edge_function_sync_leads.ts`, `parseSheetCsv`): se a aba não tem coluna `CONSULTOR`, as colunas `VENDEDOR`, `VENDEDORA` ou `CONSULTORA` (sem diferença de maiúsculas/espaços) valem como a do consultor; se não houver nenhuma, continua a regra da coluna sem nome antes de `STATUS`. Com `CONSULTOR` e `VENDEDOR` na mesma aba, vale `CONSULTOR`.
- **Publicação:** `sync-leads` v22 em 16/10/2026 ~16:33 SP (verify_jwt false, igual à v21). Sincronização disparada na hora: OUTUBRO com 472 de 473 leads com consultor (o restante está sem vendedor na planilha).
- **Observação:** a aba OUTUBRO tem 3 linhas com "ERRO - NUNCA EXCLUIR LINHAS" em `created_time` (a partir da linha 305); elas são ignoradas (§68.7) e o aviso aparece na Digital para admin/supervisor.
- Testes: `test_edge_function_sync_leads.js` (122).
- **Reverter:** reimplantar a versão anterior do arquivo (os leads voltariam a ficar sem consultor enquanto o cabeçalho for `VENDEDOR`).

## 99. Lead × Mailing no Boletim da Manhã e na Mesa do Supervisor (19/10/2026)

- **Pedido do Rafael (19/10):** uma tabela comparando **Lead** × **Mailing**: quem vendeu mais ontem e nos últimos 7 dias, com as vendas perdidas, no Boletim da Manhã e também na Mesa do Supervisor. Decisões dele sobre a prévia com números reais: só as duas origens (sem "Outras"), Repique conta como lead, pedido que é lead e mailing ao mesmo tempo conta como lead, e uma tabela só, deixando claro quem converte mais.
- **Origem de cada pedido** (decidida no banco, função `lead_mailing_comparativo(p_de, p_ate)`):
  - **Lead:** o CNPJ do pedido está na planilha de leads (qualquer aba, inclusive REPIQUE).
  - **Mailing:** se não for lead, o CNPJ teve chamada do discador atendida por consultor entre o dia do cadastro − `config.discador.janela_venda_dias` (30) e o fim do dia do cadastro (mesma regra da venda do discador, §87; chamada de qualquer operação).
  - Pedido sem nenhuma das duas fica fora da tabela.
- **Números:**
  - **Vendas:** pedidos cadastrados no período sem as etapas iniciais (Aguardando interação / Proposta), como a Visão Diária; valor = soma dos itens.
  - **Perdidas:** `vendas_perdidas` (data da perda, §70).
  - **Base:** leads que chegaram no período (todas as abas) e chamadas do discador da operação Apex atendidas por consultor.
  - **Conversão** = vendas ÷ base do mesmo período. É uma aproximação: parte das vendas vem de leads ou chamadas anteriores.
  - **% perdida** = perdidas ÷ (vendas + perdidas).
  - Ficam fora as mesmas pessoas do boletim (`bmFora`: fora do Dashboard e vendedor de outra operação).
- **Tabela** (`origTabelaHtml`, igual nas duas telas):
  - **Colunas:** duas janelas, cada uma com Lead e Mailing. A primeira é o período do boletim ("Ontem", ou "Sex a dom" na segunda-feira); a segunda são os 7 dias até o fim dele.
  - **Linhas:** base, vendas, valor, ticket, conversão, "1 venda a cada", perdidas, valor perdido e % perdida.
  - **Destaque:** em verde, a melhor das duas origens em vendas, valor, ticket, conversão e % perdida (menor é melhor); empate fica sem destaque. Acima da tabela, a faixa "Maior conversão: Lead/Mailing" com a frase dos 7 dias.
- **Boletim:**
  - Card logo depois de "Atenção hoje / mês" na tela, e na página 1 do PDF (continua com 4 páginas, sem cliente nem CNPJ).
  - Fica guardado no retrato do dia (`retrato.origens`). Boletim antigo, sem o campo, não mostra o card.
  - Se a função falhar, entra em "Não carregou" no rodapé. Não impede gravar: não é fonte essencial.
- **Mesa:**
  - Card "Lead × Mailing" depois dos KPIs, ao vivo, com as mesmas janelas do boletim de hoje.
  - Carrega à parte e não derruba a Mesa se falhar. Na atualização automática de 2 min, só busca de novo a cada 10 min.
- **Prévia (dados reais, 12 a 18/10, operação Apex):** Lead 50 vendas (R$ 4.209) em 161 leads (31%), 16 perdidas. Mailing 16 vendas (R$ 805) em 2.354 atendidas (0,7%), 6 perdidas. Nenhum pedido era lead e mailing ao mesmo tempo.
- **Banco:** migration `20261019100000_lead_mailing_comparativo.sql` (security definer; admin/supervisor; período de até 31 dias; sem cliente/CNPJ na saída); rollback em `supabase/rollback/20261019100000_lead_mailing_comparativo_rollback.sql`.
- **Código:** `origSomar`, `origMelhor`, `origJanelaRpc`, `origComparativo`, `ORIG_LINHAS`, `origTabelaHtml` (perto de `bmPerdas`), `mesaCarregarOrigens`, e os trechos em `bmCarregar`, `bmMontar`, `bmTelaHtml` e `bmPdf`. Testes: `test_lead_mailing.js` (novo, 31 ok); `test_boletim_manha.js` e `test_mesa_supervisor.js` seguem passando.
- **Ordem de entrada no ar:** migration primeiro, depois o painel. Sem a função, o card da Mesa avisa "não foi possível carregar" e o boletim sai sem a tabela.
- **Entrada no ar (19/10/2026, ~15:39, horário de SP):**
  - a função `lead_mailing_comparativo` foi criada via `execute_sql`, com ok do Rafael. Teste como admin numa transação desfeita, para 12 a 18/10, antes do filtro de pessoas do painel: lead com 51 vendas e 31 perdidas; mailing com 49 vendas e 7 perdidas; base de 161 leads e 2.354 atendidas.
  - Antes de publicar, o painel no ar (`c31fc994…`) era idêntico ao da `oficial/main` a7405a1.
  - Publicado **`48781bc7eeeb227222ba4fe42ecf42f2`** (gerado = servidor = site; diff só da §99).
  - Backup: `~/deploy_backups/painel_clientes_apex_20261019_153857_antes_lead_mailing.html`.
  - **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. A função pode ficar; se for preciso apagá-la, usar o rollback.

## 100. Relatório de vendas das 21h (Visão Diária) — 19/10/2026

Pedido do usuário: "da mesma forma que já tem o relatório das 17h, tenha o relatório das 21h, que faça as mesmas coisas; a única coisa que muda é o horário".

- Botão novo **"Gerar relatório 21h"**, logo depois do "Gerar relatório 17h" na Visão Diária. Tudo igual à seção 56 (e às correções 16.17 e 76): só admin/supervisor, some no Modo TV, mesma janela com texto editável, **Copiar texto** e **Enviar pelo WhatsApp**, dia escolhido no campo "Dia", mesmas contas (`resumoDiaria`) e mesmo texto.
- **Única diferença: o corte.** Conta os pedidos que entraram na sincronização até **20:59** (São Paulo); o texto diz "Posição das 21h (pedidos cadastrados até as 21:00)". Clicado antes das 21h no próprio dia, avisa que os números são parciais.
- Código: `RELATORIO_CORTE_HORA_NOITE = 21`; `abrirRelatorio17h()` e `abrirRelatorio21h()` chamam a mesma `abrirRelatorio(corteHora)`.
- **Sincronização à noite:** a última rodada antes das 21h é a das **20:50** (job `sync-producao-janela-noite-a`, 23:50 UTC); a seguinte é às 21:00. Pedido cadastrado no NEO entre 20:50 e 20:59 entra com hora ≥ 21:00 e fica fora do relatório das 21h (aparece nos cards da Visão Diária do mesmo dia). Nada mudou no banco.
- Testes: `test_relatorio_17h.js` (59) ganhou o bloco 4.1 (botão, corte das 21h, parcial, janela, consultor sem o botão).

### 100.1 Publicado (19/10/2026, 17:34)
- Antes de publicar, o painel no ar (`48781bc7…`) era idêntico ao da `oficial/main` 14529a7.
- Publicado **`bceafb523c50b85ee8d7008d8291e55b`** (gerado = servidor = site; diff só da §100).
- Backup: `~/deploy_backups/painel_clientes_apex_20261019_173349_antes_relatorio_21h.html`.
- **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. Não há mudança de banco nem de função.

## 101. Projeção de Ganho (Dashboard de Produção) e botão "Apex + Campinas" (19/10/2026)

Pedido do usuário: *"adicione uma aba nova no painel que é uma projeção de ganho, que vai pegar: 100% concluido, 100% entrega, 50% antifraude, 50% biometria e APENAS NESSE CASO de projeção de ganho, deixe 100 da validação e sim dentro do 100 entrega, conte apenas os dias uteis do mes [...] tenha opção de baixar excel, e que seja uma projeção mensal, diaria semanal"*; e depois: *"separado de APEX e CAMPINAS, mas também uma opção pra ver a projeção das duas juntas, mas isso apenas para admin, e adicionar isso pro perfil do jaime também, essa projeção apenas de campinas"*. Spec: `docs/superpowers/specs/2026-10-19-projecao-ganho-design.md`; plano: `docs/superpowers/plans/2026-10-19-projecao-ganho.md`.

### 101.1 Regra
- **Pesos (só nesta aba — Ganho/Andamento do resto do painel não muda):** `CONCLUIDO` 100% · `ENTREGA` 100% · `VALIDAÇÃO ESIM` 100% (somada na faixa "Entrega + Validação eSIM") · `ANTIFRAUDE` 50% · `BIOMETRIA` 50% · **todas as outras etapas 0%** (inclusive Território, Faturamento e Portabilidade em Andamento — decisão do usuário: "só as que eu disse"). Constante `PROJ_FAIXAS`.
- **Ganho = receita e contratos.** Receita ponderada = Σ valor × peso, linha a linha. Contrato = `pedidoKey` da Visão Diária (pedido distinto; convergência fibra + móvel do mesmo CNPJ no dia = 1), com o **maior peso** entre as linhas dele.
- **Mês pela data de cadastro** (dia de São Paulo); vale a etapa atual. Todos os grupos entram (a barra de filtros do Dashboard não vale aqui).
- **Dias úteis:** seg–sex sem feriados nacionais (o calendário do Dashboard). **Ritmo = realizado ponderado até ontem ÷ dias úteis completos.** O que entrou **hoje** aparece como "hoje (parcial)" e só entra no ritmo amanhã. Venda de sábado/domingo/feriado entra no realizado sem contar dia.
- **Projeções:** mês = ritmo × dias úteis do mês; semana (seg–dom; no fim de semana, a seguinte) = realizado da semana até ontem + ritmo × dias úteis que faltam nela (com hoje) — bate com a linha da semana na tabela; diária = o ritmo. 1º dia útil do mês: sem projeção ("a projeção começa no 2º dia útil"). Mês anterior escolhido no seletor: "mês fechado", projeção = realizado.
- **Campinas começa em 06/10/2026** (`OPERACAO_INICIO`): no mês de início, os dias úteis contam a partir dessa data (outubro: 18). A Apex conta sempre do dia 1º. Operação nova = acrescentar a data nessa constante.
- **Apex + Campinas = soma das duas projeções**, cada uma com o próprio ritmo e início. Operação ainda sem dia útil completo fica fora (a tela avisa).

### 101.2 Quem vê e onde
- Sub-aba **"Projeção de Ganho"** do Dashboard de Produção, logo depois de Vendas Perdidas; **só admin e supervisor** (o consultor não tem o botão). O **Jaime** (supervisor de Campinas) vê só Campinas; supervisores da Apex, só a Apex.
- **Seletor de operação do admin ganhou o 3º botão "Apex + Campinas"** (Dashboard e Fechamento, que andam juntos): com ele, **todas as sub-abas do Dashboard e o Fechamento** mostram as duas operações somadas. O Boletim da Manhã continua sempre Apex. `'todas'` nunca é operação de perfil nem de vendedor (`OPERACAO_TODAS`, `daOperacao`).
- Cada pedido vai para o Dashboard marcado com a operação do vendedor (`filtrarDashboardPedidos` preenche `operacao`) e a operação escolhida entra pelo placeholder `__OPERACAO__` (liberado no `build_painel.py`).

### 101.3 Tela e Excel
- Cards: Projeção do mês (destaque), da semana, diária e Realizado (até ontem + hoje parcial), em R$ e contratos; barra de progresso; gráfico dia a dia (realizado, hoje hachurado, projetado tracejado, linha do ritmo, feriados); semana a semana; por etapa (bruto × peso); por operação (só em Apex + Campinas); por consultor; por tipo de venda (desde 20/10/2026 é a "Projeção por tipo de venda", logo abaixo da barra de progresso — ver §101.7). Clique abre o analítico. Atualiza junto com a atualização de 1 h, mantendo o mês escolhido.
- **Baixar Excel** (ExcelJS, como os Pedidos em Alerta): `ProjecaoGanho_<Apex|Campinas|ApexCampinas>_<AAAA-MM>.xlsx`, 7 abas — Resumo, Dia a dia, Semana a semana, Por consultor, Por tipo de venda, Por etapa e Pedidos (um por nº de pedido, com peso, valor ponderado, cliente e CNPJ; só admin/supervisor baixam).

### 101.4 Limitações
- Consultor que começou no meio do mês fica subestimado no 1º mês (o ritmo dele divide pelos dias úteis da operação).
- Feriados só nacionais. A separação por operação continua só de exibição (§78).
- **Bug antigo encontrado, fora desta entrega:** o calendário do Dashboard marca a terça de Carnaval e a Quarta de Cinzas (Páscoa −47/−46) em vez de segunda e terça (−48/−47). Afeta Cadastro Diário, Pedidos em Alerta e esta projeção em fevereiro.

### 101.5 Testes e conferência
- `test_projecao_ganho.js` (novo, 173 asserções: pesos, dias úteis, ritmo, semana, mês fechado, Campinas, soma das operações, contratos, quebras, tela, Excel) e `test_operacao_campinas.js` (atualizado: 3º botão, `todas`, Boletim, supervisor).
- **Conferência com os dados reais (19/10/2026, 20:01):** os 279 pedidos ponderados de outubro rodados no dashboard de verdade bateram com o banco — realizado até ontem Apex R$ 6.315,74 e Campinas R$ 1.937,06 (diferença de meio centavo de arredondamento), hoje R$ 134,98 e R$ 389,94; 11 de 21 dias úteis completos na Apex e 8 de 18 em Campinas. Projeção de outubro nesse momento: **Apex R$ 12.057,32**, **Campinas R$ 4.358,37**, **Apex + Campinas R$ 16.415,70** (231,7 contratos).

### 101.6 Publicado (19/10/2026, ~20:31 SP)
- Antes de publicar, o painel no ar (`bceafb52…`) era idêntico ao da `oficial/main` fa943c6 (§100.1) — nada publicado por fora.
- Publicado **`940f59dff0c818125215566ae0c625ae`** (gerado = servidor = site, com e sem `www`; HTTP 200, 1.598.369 bytes). Tela de login carregada no navegador sem erro no console.
- Backup: `~/deploy_backups/painel_clientes_apex_20261019_233157_antes_projecao_ganho.html` (o horário do nome saiu em UTC; 20:31 em São Paulo).
- **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. Não há mudança de banco nem de função.

### 101.7 Projeção por tipo de venda (20/10/2026)
Pedido do usuário: *"precisaria de uma projeção de ganho de cada tipo de venda, portabilidade, migação, (transferencia tt), banda larga, SVA e todos os tipos, voce consegue montar uma tabela mostrando esses dados na aba PROJEÇÃO DE GANHO"*. Decisões (uma pergunta por vez, com os números de outubro): quantidade **e** R$, com ritmo, semana e mês; quantidade = **linhas com o peso da etapa**; tabela **logo abaixo dos cards**; **todos os tipos**, mesmo zerados.
- **Onde:** seção "Projeção por tipo de venda", entre a barra de progresso e o Dia a dia. A tabela antiga "Por tipo de venda" (Pedidos · Realizado · % · Projeção mês, no fim da aba) saiu.
- **Colunas:** Realizado (até ontem) · Ritmo / dia útil · Projeção semana · Projeção mês, cada uma com **Linhas** e **R$**. Em mês fechado: "Média / dia útil" e "Mês fechado" (mês = realizado; semana "—"). No 1º dia útil (sem ritmo): "—".
- **Linhas:** cada linha do NeoCRM (registro de `producao_pedidos`) vale o peso da etapa — Concluído/Entrega/eSIM 1, Antifraude/Biometria 0,5 (ex.: 17 linhas de Renovação em Antifraude e Concluído = 9). Não é contrato: um pedido com 17 linhas conta 17. R$ = Σ valor × peso, como no resto da aba.
- **Cálculo (igual aos cards, por operação, depois somado):** ritmo = realizado do tipo até ontem ÷ dias úteis completos da operação; mês = ritmo × dias úteis do mês; semana = o que o tipo vendeu na semana até ontem (seg–dom, mesmo que comece no mês anterior) + ritmo × dias úteis que faltam nela (com hoje). Operação sem dia útil completo fica fora, como nos cards. Por isso a **linha Total em R$ bate com os cards** (realizado, diária, semana e mês); em linhas, o total soma linhas (não contratos).
- **Linhas da tabela:** os 8 tipos da Visão Diária aparecem sempre (zerados em cinza, sem clique, no fim e na ordem dela); grupo fora da lista (NET - TV, M2M…) aparece pelo nome quando tem venda com peso no mês ou na semana projetada. Ordem: maior projeção do mês primeiro. Rótulos por extenso só na Projeção (`PROJ_TIPO_ROTULOS`): "Migração (Transf. Titularidade)", "Renovação", "Telefone fixo (SVA Fixa)", "Claro Monitor (SVA Móvel)"; a Visão Diária não mudou. O Excel "Pedidos" usa os mesmos rótulos.
- **Excel:** aba "Por tipo de venda" com as mesmas colunas (Linhas até ontem, R$ até ontem, Linhas / dia útil, R$ / dia útil, Linhas semana, R$ semana, Linhas mês, R$ mês) e a linha Total em negrito.
- **Código:** `projQuebraTipos`, `projTotalTipos`, `projTiposHtml`, `projTiposSubTexto` no dashboard embutido; `montarProjecao` passou a guardar `linhasSemana` e `semana.restantes` de cada operação.
- **Testes:** `test_projecao_ganho.js` com 223 asserções (seção nova "Tipos de venda": linhas com peso, rótulos, zerados, grupo novo, quarta-feira, semana que começa em novembro, 1º dia útil, mês fechado, Apex + Campinas, total = cards; tela e Excel). Suíte inteira: só as 3 falhas que já existiam no `oficial/main` (`test_pedidos_alerta.js` 2, `test_redesign_shell.js` 1).
- **Conferência com os dados reais (20/10/2026, sem cliente/CNPJ):** os 327 registros com peso de outubro rodados no dashboard de verdade bateram com o banco tipo a tipo (diferença de 1 centavo de arredondamento). Apex: Linha Nova R$ 5.944,52 (110,3 linhas), Portabilidade R$ 4.295,34 (91,0), Migração R$ 1.714,63 (36,8), Banda Larga R$ 1.188,43 (15,8), Renovação R$ 691,09 (15,8), Claro Monitor R$ 393,75 (78,8) — total R$ 14.227,76 = card do mês. Campinas: Migração R$ 3.699,34 (66,0 linhas) de R$ 4.344,04. Apex + Campinas: R$ 18.571,80.

### 101.8 Publicado (20/10/2026, ~19:06 SP)
- Antes de publicar, o painel no ar (`940f59df…`) era idêntico ao da `oficial/main` 34259df (§101.6) — nada publicado por fora.
- Publicado **`93953bde53e42a27d6664cfd278d29f9`** (gerado = servidor = site, com e sem `www`; HTTP 200, 1.604.301 bytes). Tela de login carregada no navegador sem erro no console.
- Backup: `~/deploy_backups/painel_clientes_apex_20261020_190602_antes_projecao_tipos.html` (MD5 `940f59df…`).
- **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. Não há mudança de banco nem de função.

## 102. Base de Mailing — aba "Mailing" com exportação no layout do ProContact (21/10/2026)

Pedido do Guilherme, pelo Rafael: colocar no banco os mailings comprados, já atualizados pela Receita e com a operadora do NEO, e criar no painel uma aba só para admin e supervisor que filtra, conta e exporta no layout de importação do ProContact. Spec: `docs/superpowers/specs/2026-10-20-base-mailing-design.md`. Plano: `docs/superpowers/plans/2026-10-20-base-mailing.md`.

### 102.1 Regra
- **Quem vê:** admin e supervisor de qualquer operação; a base é uma só para Apex e Campinas. O consultor não tem o botão, e a função responde 403 para ele.
- **Quais telefones entram** (decisão do Rafael, 21/10): **só celulares das planilhas compradas, com a operadora do NEO**. Telefones da Receita e fixos ficam de fora. Ficam 12.303.623 linhas (empresa + telefone), 4.769.143 empresas e 10.695.503 celulares.
- **Filtro padrão:** empresa ATIVA na Receita e sócio sem óbito, o que dá cerca de 10,44 milhões de linhas. Outros filtros:
  - UF, cidade e DDD;
  - porte atual, MEI, CNAE e data de abertura;
  - sinais (deixou de ser MEI, virou MEI, porte mudou) e classe econômica;
  - operadora (Vivo, Claro, TIM, Outras), portado, WhatsApp e flag Procon. **A flag Procon não impede ligar**: é só um filtro.
  - uso: nunca extraídos, ou não extraídos há N dias.
- **Contagem:** é uma **estimativa (≈) por amostra fixa de 2%** e responde em menos de 1 s. Medida: ≈ 10.448.926 linhas contra 10.443.927 reais. Empresas e telefones distintos também são estimados.
- **Exportação:**
  - até **100.000 linhas** por vez, na quantidade escolhida;
  - **saem primeiro os nunca extraídos**, depois os extraídos há mais tempo, com sorteio fixo entre iguais;
  - "já extraído" **só registra**, não bloqueia;
  - duas pessoas exportando ao mesmo tempo recebem lotes diferentes (`for update skip locked`);
  - toda extração fica em `mailing.extracao`: quem, quando, filtros, nome da carga, quantidade pedida e entregue. Filtro que rende zero não baixa arquivo nem registra.
- **Arquivo:**
  - CSV com `;`, Windows-1252 e CRLF, nas 20 colunas do ProContact;
  - `nome` = sócio, `descricao` = razão social, `documento1` = CPF, `documento2` = CNPJ, `fone1` = celular;
  - `campo1` = operadora (texto do NEO), `campo2` = porte atual (Receita), `campo3` = cidade (Receita);
  - nome do arquivo: `<CARGA>_<data>.csv`.

### 102.2 Onde fica
- **Schema `mailing`** no projeto `apex`, **fechado à API**: anon e authenticated não enxergam. Tabelas:
  - `linha`: a unidade de exportação, gravada na ordem do sorteio e já com nome do sócio e razão social;
  - `amostra`, `empresa`, `socio`, `municipio`, `operadora_nome`, `opcao`, `extracao` e `carga`.
  - Migrations: `20261021090000/090100/090200`, com rollbacks em `supabase/rollback/`.
- **Edge Function `mailing-api`:**
  - ações `opcoes`, `contar`, `extrair` e `historico`;
  - `verify_jwt` ligado e token validado com `auth.getUser`;
  - conexão direta ao banco, com limite de 30 s para contar e 120 s para extrair.
- **Carga:** pelo pipeline local `Documents\apex-mailing\pipeline\09_carga_supabase.py`, que fica **fora do repositório**. Envia em pedaços de 250 mil linhas, tem trava de espaço em disco e só mostra contagens.

### 102.3 Medição (servidor Micro, 21/10)
| Consulta | Tempo |
|---|---|
| Contar o filtro padrão | 0,98 s |
| Contar Vivo + DDD 11 | 0,10 s |
| Extrair 100 mil, filtro padrão | 13,5 s |
| Extrair 100 mil, com óbito | 9,5 s |
| Extrair 50 mil, ativa + baixada, MEI | 7,9 s |
| Extrair 5 mil, São Paulo + Vivo | 0,7 s |

Antes dos ajustes, contar levava de 23 a 85 s e escolher 100 mil levava 95 s: a tabela não cabe na memória do Micro, e buscar empresa e sócio para cada linha passava de 5 minutos. O banco ficou com **5,49 GB**, em disco de 8 GB.

### 102.4 Incidente da carga (21/10, ~14:26–14:39)
- **O que aconteceu:** a primeira tentativa de carga encheu o **disco real do projeto**, que era bem menor que os 8 GB do Pro. O Supabase pôs o banco em **somente leitura** por cerca de 13 minutos. Nesse intervalo, ~110 requisições do painel deram erro; o Discador não perdeu importação.
- **Como resolveu:** esvaziar as tabelas da carga liberou espaço e o Supabase destravou sozinho. O Rafael aumentou o disco para 8 GB; o próximo passo é 12 GB.
- **Regra a partir daqui:** antes de qualquer carga grande, conferir o tamanho do disco (Project Settings → Compute and Disk).

### 102.5 Publicação
21/10/2026 às 16:33 (SP). MD5 do painel: `17972cc9fca51d230712ef858c205296`. Backup: `~/deploy_backups/painel_clientes_apex_20261021_163351_antes_mailing.html`. Antes de publicar, o painel no ar era idêntico à oficial/main (MD5 `93953bde…`).


### 102.6 Filtros em botão com caixa de marcar (21/10/2026, pedido do Rafael)
- **O que mudou:** os filtros de várias opções (UF, Cidade, DDD, Situação, Porte, Classe, Operadora e CNAE) deixaram de ser listas com rolagem.
  - Cada um virou **um botão** que mostra "Todas", o nome da opção escolhida ou "N selecionadas".
  - Ao clicar, abre **uma caixa com opções para marcar**; dá para marcar várias.
  - Cidade, DDD e CNAE têm busca dentro da caixa, que mostra até 300 itens por vez.
  - Cada caixa tem "Limpar". Clicar fora ou apertar Esc fecha a caixa.
- **Esconder filtros:** um botão no cartão esconde e mostra os filtros. Escondidos, aparece o resumo do que está escolhido, e o botão "Contar" continua à vista.
- **Saíram da tela:** Tipo e Origem, porque a base só tem celular do mailing; e Operadora "Sem operadora". A API ainda aceita os dois primeiros.
- **Como funciona por trás:** a lista nativa (`<select multiple>`) continua escondida e é dela que a contagem e a exportação leem o que foi escolhido.
- **Publicação:** 21/10/2026 às 17:21 (SP), MD5 `fdf58eb0737170811f4a5017db1c39c2`. Backup: `~/deploy_backups/painel_clientes_apex_20261021_172132_antes_filtros_mailing.html`. Antes de publicar, o painel no ar era idêntico à oficial dc8735d (§103 do Fechamento), que foi juntada antes.

### 102.7 Filtros do sócio e pedido acima de 100 mil (21/10/2026, pedido do Rafael)
- **Filtros novos:**
  - **sexo do sócio:** M, F, I;
  - **geração:** Z, Y, X, Baby Boomer, Veteranos;
  - **faixa de risco do score:** muito baixo, baixo, médio, alto, muito alto.
- **Só filtram, não vão no arquivo do ProContact.** Os três estavam na lista do que não subia (LGPD). O Rafael liberou só como filtro em 21/10. Vêm do sócio da linha (o do telefone ou, sem ele, o principal), em código curto. Valor fora da lista vira vazio.
- **Banco:** colunas `sexo`, `geracao` e `faixa_risco` em `mailing.linha` e `mailing.amostra`, pela migration `20261021090300`.
- **Pedido acima de 100.000:** a quantidade não tem mais teto. Acima de 100 mil, o pedido sai em **várias partes de até 100 mil, um arquivo por parte** (`<CARGA>_<data>_parteXdeN.csv`).
  - Todas as partes levam a hora do início do pedido (`extraida_antes_de`), então o que saiu numa parte não volta na seguinte. Se o filtro acabar antes, o pedido para e avisa.
  - O botão **"Parar"** termina a parte em andamento e não pede a próxima.
  - Cada parte fica registrada no histórico. O navegador pode pedir para permitir vários downloads.
- **Teste zerado:** a exportação "TESTE" de 100 mil do Guilherme (21/10 às 17:44) foi zerada a pedido do Rafael. As linhas voltaram a ser "nunca extraídas" e o registro saiu do histórico.
- **Recarga:** a tabela de linhas foi recarregada com as colunas novas, e as contagens conferem com as do PC. Uma contagem com os três filtros responde em 0,3 s. A primeira tentativa foi interrompida por falta de memória no PC; o envio agora usa 600 MB.
- **Publicação:**
  - Função `mailing-api` v3.
  - Painel publicado às 19:08 (SP) por cima do "Fechamento em ranking" (§104), que outra frente tinha publicado às 19:03. A conferência do ar tinha sido feita 20 minutos antes.
  - Corrigido às 19:09:40: a oficial 5685789 foi juntada e o painel republicado. MD5 `177b132d52dde2798fd505b98646edbb`. Backups: `…_20261021_190842_antes_filtros_socio.html` (o ranking) e `…_20261021_190940_antes_merge_ranking.html`.
  - **Regra:** conferir o MD5 do ar imediatamente antes de cada envio, não minutos antes.

### 102.8 DDD da cidade e telefone da planilha (21/10/2026, pedido do Rafael)
- **DDD da cidade:** o filtro de DDD da aba passa a ser o **da cidade da empresa** (Receita), e não o do telefone. Na base, quase tudo é de 11 a 19. A API ainda aceita o DDD do telefone (`ddd`), mas a tela não mostra mais.
- **Telefone da planilha:** filtro novo, de 1 a 4, que é **em que coluna de telefone o número estava na planilha comprada**. O telefone 1 é o de mais contato.
  - Base: 1 → 6,03 milhões; 2 → 3,42 milhões; 3 → 1,86 milhão; 4 → 0,99 milhão.
- **Banco:** coluna `posicao` em `mailing.linha` e `mailing.amostra`; `rf_ddd_cidade` também na amostra. Migration `20261021090400`.
- **Recarga e publicação:**
  - A base foi recarregada às ~19:45, com a cota de disco do Supabase já baixa, a pedido do Rafael. O CRM respondeu em ~0,3 s durante a recarga.
  - As contagens conferem com as do PC. ATIVA + DDD da cidade 11 + telefone 1 ≈ 2,78 milhões de linhas.
  - Função `mailing-api` v4. Painel publicado às 19:59 (SP), MD5 `89ad1d58555b40a70c94ebd730f525d2`; antes, o ar era igual à oficial a15bec2 (§105).

### 102.9 Contagem certa com filtro de telefone (21/10/2026, revisão do Rafael)
- **O erro:** com "Telefone 1" marcado, a tela mostrava ~2,5 milhões de empresas, mas o certo é **~4,0 milhões**: praticamente toda empresa tem telefone 1.
  - **Causa:** para estimar empresas distintas, a contagem marcava uma linha por empresa (ao acaso). Com filtro de telefone (posição, operadora, WhatsApp, portado, Procon), a empresa sumia da conta quando a linha marcada não passava.
  - As **linhas** e a **exportação** sempre estiveram certas.
- **Correção:** a amostra agora junta duas.
  - Todas as linhas de ~2% das **empresas** contam linhas e empresas.
  - Todas as linhas de ~2% dos **números** contam telefones distintos.
  - Os fatores (total ÷ amostrado) ficam em `mailing.carga.contagens`: `fator_linhas`, `fator_empresas` e `fator_fones`.
  - A amostra é montada no PC e sobe sozinha (`--so amostra`, ~490 mil linhas); a base não precisa ser recarregada.
  - O uso da amostra passa a ser marcado pelo par CNPJ + telefone. Migration `20261021090500`.
- **Conferência** (estimativa da tela × exato, filtro padrão + …):

| Filtro | Exato | Tela |
|---|---|---|
| Telefone 1 — empresas | 3.996.062 | 3.997.256 |
| Vivo — empresas | 2.426.649 | 2.417.181 |
| DDD da cidade 11 + telefone 1 — empresas | 2.194.461 | 2.192.102 |
| Telefone 1 — linhas | 5.091.840 | 5.086.643 |

Diferença sempre abaixo de 0,5%. Função `mailing-api` v5; o painel não mudou.
- **Por que há menos telefones que linhas:** o mesmo número pode estar ligado a mais de uma empresa. No padrão são 10,44 milhões de linhas e 9,11 milhões de números:
  - 664 mil números estão em 2 empresas, 167 mil em 3 a 5 e 24 mil em mais de 5 (um número chega a estar em 1.415 empresas, quase sempre de contador);
  - 603 mil repetições são do mesmo sócio com várias empresas.

### 102.10 Extração em trechos (22/10/2026, erro do Guilherme)
- **O erro:** com filtro fino (Claro + portado + telefone 1 + classe C/D/E/X + risco médio/alto, ~97 mil linhas = 0,8% da base), "Exportar" de 100 mil dava "A consulta demorou demais" — **5 erros** entre 11:06 e 11:20.
  - **Causa:** a extração era uma consulta só. Com filtro fino, ela lê a tabela inteira (~3 GB) para achar as linhas. Levou de 74 a 107 s quando deu certo; passou dos 120 s nas 5 vezes.
  - No servidor Micro, quando a cota diária de disco acaba, a leitura cai para **~13 MB/s** (medido 22/10: 256 MB em 19 s). A base inteira levaria ~4 min.
  - A medição de 21/10 (100 mil em 9–14 s) foi com o filtro padrão, que acha as linhas logo no começo.
- **Correção:** cada chamada da função lê um **trecho** limitado da base e devolve de onde continuar; o painel repete até completar.
  - **Fase 1 — nunca extraídos:** faixa de páginas da tabela (até 32.768 páginas, ~256 MB, ~20 s no pior caso). A tabela está gravada na ordem do sorteio e a linha só muda de lugar quando é extraída, então a ordem continua a mesma de antes.
  - **Fase 2 — já extraídos antes do pedido:** do mais antigo para o mais novo, em janelas de 250 mil do índice de uso.
  - O tamanho do trecho acompanha o filtro: filtro largo lê pouco; filtro fino lê o máximo.
  - Uma extração por vez no banco (trava `pg_advisory_xact_lock`); o trecho seguinte já enxerga o que o anterior marcou.
  - O histórico continua com **uma linha por arquivo**: colunas `pedido` + `parte` em `mailing.extracao`, somando os trechos. Migration `20261022090000`.
  - O painel mostra o andamento ("Procurando na base… 42% lida · 38.512 de 100.000 linhas"). "Parar" e erro **baixam o que já saiu**, porque essas linhas já ficaram marcadas como usadas.
  - Aba aberta com o painel antigo continua funcionando do jeito antigo, porque a função aceita os dois formatos.
- **Número diferente:** a contagem (≈ 98.377) é estimativa pela amostra de 2%. O exato era 97.223 (−1,2%). Em filtros de até 100 mil a estimativa pode errar uns 5%. Agora:
  - o painel diz isso na contagem;
  - quando o filtro acaba antes da quantidade pedida, o aviso final diz que saíram **todas** as linhas do filtro e que esse é o número exato.
  - Das 97.223 linhas, 95.947 são números distintos: 1.276 números aparecem em mais de uma empresa.
- **Também:** o botão "Parar" aparecia o tempo todo, porque o `display:flex` vencia o `hidden`. Corrigido com `.mbProgresso[hidden]{display:none}`.
- **Custo:** com filtro fino, cada pedido ainda lê a base inteira (~3 GB) e gasta a cota diária de disco do servidor Micro. Repetir o mesmo pedido várias vezes deixa o CRM lento para todos. Só um servidor maior resolve de vez.
- **Publicação (22/10, ok do Rafael):** migration `20261022090000` aplicada; função `mailing-api` v6 (fumaça: 401 sem token, 403 sem perfil); painel no ar às 14:43:43, MD5 `7f030293…`. Antes, o ar estava igual à oficial (`89ad1d58…`). Backup `painel_clientes_apex_20261022_144342_antes_mailing_trechos.html`.

### 102.11 Telefones distintos acima das linhas (22/10/2026, Rafael)
- **O erro:** o filtro da carga "ICP-1-CLARO-MIGRACAO-1" mostrou ≈ 93.194 linhas e ≈ **94.693** telefones distintos. Isso é impossível: cada telefone está em pelo menos uma linha.
  - **Causa:** linhas e empresas vinham da amostra de empresas; telefones vinham da amostra de números. Cada uma erra ±2–3%, de forma independente. Neste filtro só ~1% dos telefones se repete, então o erro inverteu a ordem.
  - O arquivo exportado (93.194 linhas) tinha 86.457 empresas e **92.313** números. A exportação estava certa; só a estimativa da tela errou.
- **Correção:** telefones = linhas × (telefones ÷ linhas na amostra de números). A proporção vem de uma amostra só, então telefones nunca passam das linhas.
  - Mesmo filtro: ≈ 92.366. No filtro padrão, a diferença para o cálculo antigo é de 0,7% (9.053.905 × 9.114.656).
  - Função `mailing-api` v7 (fumaça 401/403). O painel não mudou.

### 102.12 Remover duplicados e cruzar com o NEO (22/10/2026, pedido do Rafael)
- **Exportação:** duas caixas, marcadas por padrão.
  - **Cruzar com o NEO:** tira as empresas (CNPJ) com pedido da Apex no NeoSales, em qualquer etapa. Eram 1.110 empresas em 22/10.
  - **Remover duplicados:** cada telefone sai uma vez, na primeira empresa em que aparecer, dentro do pedido.
  - As linhas removidas não contam na quantidade: o painel busca outras até completar.
  - As removidas ficam marcadas como usadas na base e saem num arquivo **`<CARGA>_<data>_REMOVIDOS.csv`** com motivo e detalhe (pedido, etapa, consultor, data; ou "ficou no CNPJ tal").
  - O histórico mostra as linhas do arquivo e "(+N removidas)". Colunas `removidos_neo` e `removidos_repetidos` em `mailing.extracao` (migration `20261022100000`), gravadas pela ação `fechar_parte`.
  - Se a lista do NeoSales não vier, o pedido não começa.
- **Limpar arquivo já gerado** (cartão próprio): botões **Remover duplicados** e **Cruzar com o NEO** sobre um ou mais CSVs do ProContact. Sai um `_LIMPO.csv` por arquivo e um `REMOVIDOS_<data>.csv`. Não mexe na base.
- **Fica de fora:** telefone repetido entre pedidos de dias diferentes (exigiria índice por telefone na base); para isso vale "Nunca extraídos".
- **Revisão final:** um clique duplo em "Exportar CSV" abria dois pedidos enquanto a lista do NeoSales carregava. Corrigido: o botão trava antes.
- **Publicação (22/10, ok do Rafael):** migration `20261022100000` aplicada; função `mailing-api` v8 (fumaça 401/403); painel no ar às 19:16:46, MD5 `4b59c956…`. Antes, o ar estava igual ao último publicado (`7f030293…`). Backup `painel_clientes_apex_20261022_191645_antes_mailing_removidos.html`.
- **Ajustes da revisão (22/10 20:11, ok do Rafael):**
  - telefone com 55 na frente é o mesmo número;
  - CSV em UTF-8 sem marca é lido certo;
  - arquivo que o Excel salvou com CNPJ ou telefone em notação científica (1,23E+13) é recusado com aviso;
  - arquivo acima de 200 MB é recusado antes de ler;
  - o tamanho do trecho conta só as linhas que ficam;
  - a lista do NEO conta pedidos, não itens.
  - Função `mailing-api` v9; painel MD5 `ad9dddc6…`. Antes, o ar estava igual à oficial da §106 (`6f7ab3e1…`). Backup `painel_clientes_apex_20261022_201059_antes_mailing_menores.html`.

## 103. Fechamento carregava só 1.000 pedidos (21/10/2026)

### 103.1 O problema
O Rafael viu o próprio Fechamento de setembro muito abaixo do esperado (quase R$ 1.700). A causa não era data nem regra: o `loadFechamento()` buscava `producao_pedidos` numa consulta só, **sem paginação**, e o Supabase entrega no máximo **1.000 linhas** por consulta, sem avisar. Com ~1.900 linhas na view, a aba somava só um pedaço, e qual pedaço mudava com a sincronização de hora em hora. Era a única leitura de `producao_pedidos` no painel que não usava `fetchAllRows()`.

Medido no banco com o mesmo perfil do navegador (Rafael, setembro, regra da seção 16.14):
- o que a tela recebia (primeiras 1.000 linhas): **R$ 309,94**;
- o que existe: **R$ 1.879,66** (21 pedidos, 34 linhas; R$ 304,93 disso são pedidos cadastrados em agosto e ativados em setembro).

Afetava todos os consultores e todos os períodos.

### 103.2 Correção
`loadFechamento()` passou a usar `fetchAllRows(() => sb.from('producao_pedidos').select(...))`. A regra do relatório não mudou. `test_fechamento.js` ganhou uma asserção que exige a paginação (49 asserções).

### 103.3 Publicação
21/10/2026 às 16:55 (SP). MD5 do painel: `f80ed1a0968294e2df373b007cc9e244`. Backup: `~/deploy_backups/painel_clientes_apex_20261021_165510_antes_fechamento_paginacao.html`. Antes de publicar, o painel no ar era idêntico à oficial/main (MD5 `17972cc9…`).

## 104. Fechamento em ranking, total da operação, ganhos sem data e exportação para Excel (21/10/2026)

Pedido do Rafael: exportar para Excel e conferir com o fechamento da Claro; trocar os cards por um ranking; mostrar quantas linhas e fibras a operação fez no total; e listar os pedidos em etapa de ganho que não têm data de ativação.

### 104.1 Regras
- **Ranking:** tabela no lugar dos cards. A ordem é pela **receita** das ativações; no empate, por linhas móveis; depois pelo nome. Clicar na linha abre o detalhamento do consultor, como antes.
- **Contagem por item** (decisão do Rafael): cada item `VOZ - *` é 1 **linha móvel**, cada `BANDA LARGA*` é 1 **fibra** e o resto (aparelho etc. com Portabilidade preenchida) entra em **outros**. A coluna **Pedidos** conta `numero_pedido` distinto. Os contratos (seção 16.14) continuam calculados para o "Meu placar".
- **Total da operação:** numa frase acima do ranking e na linha "Total da operação" no pé da tabela. Respeita o seletor de operação (Apex, Campinas ou as duas).
- **Ganhos sem data de ativação:** etapa de ganho, VOZ ou BANDA LARGA (SVA, aparelho etc. ficam de fora, decisão do Rafael), sem a data que o Fechamento usa (Portabilidade; na fibra, também sem Data de instalação). Entra na tabela pelo **cadastro do pedido** dentro do período (piso de 01/08 também pelo cadastro). Esses itens **não entram no ranking nem na receita**.
- **Excel:** "Exportar Excel" do ranking gera `fechamento_<de>_a_<até>.xlsx` com três abas: *Ranking* (com a linha TOTAL DA OPERAÇÃO), *Ativações* (um item por linha: consultor, pedido, cliente, CNPJ, tipo, grupo, produto, etapa, data de ativação, data do pedido, valor) e *Sem data de ativação*. O botão da tabela de pendentes gera `fechamento_sem_data_<de>_a_<até>.xlsx`. Números saem como número e datas em dd/mm/aaaa. Usa o mesmo SheetJS do painel (`mlBaixarXlsx`).

### 104.2 Onde fica
`_template.html`: `agruparFechamentoPorConsultor` (contagem por item e nova ordem), `totalFechamentoOperacao`, `filtrarSemDataFechamento`, `fechamentoLinhasRanking/Ativacoes/SemData`, `renderFechamentoSemData`, `exportarFechamentoExcel` e `exportarFechamentoSemDataExcel`. A consulta passou a trazer também `cadastro`. Testes em `test_fechamento.js` (77 asserções).

### 104.3 Publicação
21/10/2026 às 19:03 (SP), com ok do Rafael depois da prévia com dados reais. MD5 do painel: `c1970ce98f532660a2e22b581689b031`. Backup: `~/deploy_backups/painel_clientes_apex_20261021_190357_antes_fechamento_ranking.html`. Antes de publicar, o painel no ar era idêntico à oficial/main (MD5 `fdf58eb0…`).

## 105. Fechamento conta só a etapa CONCLUIDO (21/10/2026)

Pedido do Rafael: "a aba FECHAMENTO tem que contar apenas os pedidos que estão na etapa CONCLUIDO [...] para o ranking e também para os ganhos sem ativação".

- **Aba Fechamento** (ranking, total da operação, detalhamento, Excel e a tabela de sem data): só pedidos com etapa `CONCLUIDO (NEOCRM)`. Entrega, Faturamento, Portabilidade em andamento e Validação eSIM ficam de fora, mesmo com data de ativação. A regra da data de ativação (seção 16.14) e o piso de 01/08 não mudam.
- A tabela de pendentes passou a se chamar **"Concluídos sem data de ativação"**.
- **"Meu placar" não mudou:** `ppPlacar` chama `filtrarRegistrosFechamento` sem o 4º argumento e continua contando todas as etapas de ganho.
- Código: `FECHAMENTO_ETAPA`, `filtrarRegistrosFechamento(records, de, ate, apenasConcluido)` e `filtrarSemDataFechamento`. Testes em `test_fechamento.js` (79 asserções).
- Efeito medido na Operação Apex: setembro foi de R$ 6.483,58 para **R$ 5.853,67** (102 linhas móveis, 3 fibras, 76 pedidos); outubro até 21/10 foi de R$ 7.532,66 para **R$ 3.938,41**, porque boa parte de outubro ainda está em Entrega.
- **Publicação:** 21/10/2026 às 19:45 (SP), com ok do Rafael. MD5 do painel: `71e436f2b054accccf2523c4c0d4a2dc`. Backup: `~/deploy_backups/painel_clientes_apex_20261021_194544_antes_fechamento_concluido.html`. Antes de publicar, a oficial/main (com a §102.7 do Mailing) foi juntada a este branch; o painel no ar era idêntico a ela (MD5 `177b132d…`).

## 106. Botão "Atualizar dashboard agora" e Danilo/Gabriel Macedo de volta no Fechamento (22/10/2026)

> **03/12/2026 (§184): o botão "Atualizar dashboard agora" foi REMOVIDO** a pedido do Rafael. Com a sincronização de 5 em 5 min de dia não sobra vaga no limite da API (3 execuções a cada 10 min) e a espera máxima já é de 5 min. A RPC `producao_sync_agora` e a chave `config.producao_sync_agora_em` saem do banco (migration `20261203170000_sync_producao_5min.sql`). Continuam valendo a checagem de 2 min das telas abertas e o Danilo/Gabriel no Fechamento.

Pedido do Rafael: um botão para a Mesa do Supervisor que atualize o dashboard na hora, sem esperar o minuto 59. E "que apareça novamente o Danilo e o Gabriel Macedo [...] porque os pedidos deles precisam aparecer no fechamento de setembro. Pode deixar eles até quando eu falar para tirar de novo."

**Botão (admin/supervisor), no topo do Dashboard de Produção e no cabeçalho da Mesa do Supervisor:**
- Chama a RPC `producao_sync_agora()` (migration `20261022200000_producao_sync_agora.sql`, `security definer`, só admin/supervisor), que dispara a mesma sincronização do minuto 59 (Edge Function `sync-producao`, modo `horario`, segredo `sync_producao_cron_secret` do Vault). A consulta ao NeoCRM leva poucos segundos; o painel acompanha `producao_sync_log` de 5 em 5 s (até 3 min), empurra os pedidos para o dashboard e mostra "Atualizado às HH:MM — N pedidos novos ou alterados".
- **Travas no banco** (a NeoSales só aceita uma consulta a cada ~2 min, seção 50): recusa se houve execução ou clique nos últimos 3 min (carimbo `config.producao_sync_agora_em`, com trava contra dois cliques ao mesmo tempo), nos minutos 57–59 (automática do 59) e 39–42 (sync-exportacao do 41, que divide o limite na API nova da seção 81), e entre 20:28 e 21:31 (os jobs da noite já rodam de 10 em 10 min). Cada recusa vira uma frase na tela.
- Se o NeoCRM recusar, a frase traz o erro (como texto) e a próxima tentativa segue sendo a automática.

**Todas as telas abertas acompanham (TV inclusive):** antes o dashboard recarregava 1 h depois de a tela ser aberta, sem relação com o minuto 59 (podia ficar ~2 h atrasado). Agora confere a cada 2 min o carimbo `config.producao_neo_atualizado_em` (`atualizado_em`) e só busca os pedidos quando ele mudou; sem novidade, recarrega de 1 em 1 h como antes. Código: `producaoChecarNovidade`, `syncAgora`, `PRODUCAO_CHECAGEM_MS`.

**Danilo Morais Araujo e Gabriel Macedo Martins** saíram de `PRODUCAO_USUARIOS_EXCLUIDOS` (seções 16.18/16.20) e foram para `PRODUCAO_FORA_DO_DASHBOARD` (seção 77): aparecem no **Fechamento** e continuam fora do Dashboard e do Boletim — até o Rafael pedir para tirar de novo. No banco, em CONCLUIDO: Danilo 3 pedidos (R$ 314,95, 16–24/09); Gabriel 30 pedidos (R$ 2.359,54, 24/08–01/10). Vitor Queiroz Cavalcante continua fora de tudo.

Testes: `test_sync_agora.js` (32 asserções); `test_operacao_campinas.js` e `test_visao_diaria.js` ajustados à lista nova e à checagem de 2 min.

- **Publicação:** 22/10/2026 ~19:40 (SP), com ok do Rafael. RPC `producao_sync_agora` criada no banco (anon sem acesso; sem perfil admin/supervisor recusa). MD5 do painel: `6f7ab3e143e057811ab8b9f1d33d1f54`. Backup: `~/deploy_backups/painel_clientes_apex_20261022_223956_antes_sync_agora.html`. O painel no ar era idêntico à oficial/main (MD5 `4b59c956…`).

## 107. Produção sincronizada a cada 10 minutos durante o dia (22/10/2026)

> **03/12/2026 (§184): passou para a cada 5 minutos** das 07:00 às 19:55 (job 1 `0-35/5,45-55/5 10-22 * * *` UTC, pula o :40 por causa da exportação do :41). O relatório das 17h usa a rodada das 17:00. A noite não mudou.

Pedido do Rafael: "por que o dash atualiza de hora em hora sendo que a gente tem uma api do sistema deles?" → "pode fazer sim! a cada 10 minutos".

- A API do NeoSales só responde quando é consultada (não avisa quando entra pedido). Cada rodada leva ~2 s e a base inteira tem ~2 mil linhas: o "de hora em hora" era só o agendamento escolhido em 29/09 (seção 50) e o minuto 59 vinha do relatório das 17h (seção 63).
- **Agendamento novo** (migration `20261022210000_sync_producao_10min.sql`; horários de São Paulo):
  - 07:09 às 19:59 — nos minutos **:09, :19, :29, :49 e :59** (job 1 `sync-producao-horario`, `'9,19,29,49,59 10-22 * * *'` UTC). O :39 fica de fora para não encostar na sync-exportacao do :41 (a NeoSales aceita uma consulta a cada ~2 min; na API nova da seção 81 as duas dividem o limite). O :59 continua, então o relatório das 17h não muda.
  - 20:09 e 20:19 — job `sync-producao-20h`; das 20:30 às 21:30 seguem os jobs da noite (13/14), de 10 em 10 min.
  - 21:59 às 06:59 — de hora em hora, job `sync-producao-madrugada`.
- As telas abertas já conferem dado novo a cada 2 min (seção 106): o dashboard fica no máximo ~12 min atrás do NeoCRM durante o dia.
- **Botão "Atualizar dashboard agora"** (seção 106): passa a recusar nos 3 min antes de cada rodada (minutos terminados em 7, 8 e 9), além de 39–42, da janela da noite e dos 3 min depois da última execução.
- Textos do painel que diziam "de hora em hora" (Upload Dash, estado vazio do Dashboard, rodapé de Pedidos Parados) passaram a dizer "a cada 10 minutos durante o dia".
- **Publicação:** agendamento aplicado no banco em 22/10/2026 ~20:30 (SP); painel publicado em 23/10/2026 ~13:53 (SP), com ok do Rafael. MD5 do painel: `92c0ac7ca866be16ff40aa0f7ce8403e`. Backup: `~/deploy_backups/painel_clientes_apex_20261023_165317_antes_sync_10min.html`. O painel no ar era idêntico à oficial/main (MD5 `ad9dddc6…`).

## 108. "Cruzar com o NEO" da Base de Mailing também olha os pedidos da Eagle (23/10/2026)

Pedido do Rafael: "nos cruzamos com o neo da APEX, porem seria necessario cruzar tambem com o neo da eagle" — "ultimos 150 dias - todas as etapas - pode ficar no banco da apex, mas NAO deve de jeito nenhum ir para o dash. deve ficar apenas para a aba MAILING".

- **Regra de ouro:** os pedidos da Eagle existem **só** para o "Cruzar com o NEO" da aba Base de Mailing (seção 102.12). Não entram em `producao_pedidos_neo`, nem no Dashboard, Fechamento, Boletim, Funil ou qualquer outra tela. O `test_mailing.js` falha se o painel citar a tabela da Eagle.
- **Tabela `mailing.neo_eagle`** (migration `20261023170000_mailing_neo_eagle.sql`): 1 linha por pedido — CNPJ (14 dígitos), número do pedido, etapa, consultor, data de cadastro, última atualização no NeoCRM. Sem nome do cliente, valor, endereço ou telefone. Fica no schema `mailing`, sem acesso para `anon`/`authenticated`: só a Edge Function `mailing-api` (admin/supervisor) lê. Pedidos com CPF ficam fora, como na Apex.
- **Guarda os últimos 150 dias de cadastro, todas as etapas.** Cada execução apaga o que passou de 150 dias.
- **Edge Function `sync-neo-eagle`** (`verify_jwt = false`, só pg_cron com `x-cron-secret`): API do Relatório de Exportação da Xeotech (`api.xeotech.com.br/api/v1/producao/exportacao/{token}`), **painel 15216** da Eagle. Token no secret `NEO_EAGLE_TOKEN` (nunca no repositório). Corpo `{}` = anteontem até hoje; `{"dataInicio","dataFim"}` = carga à mão (até 3 meses); `{"modo":"teste"}` = só contagens. Log em `mailing.neo_eagle_sync`.
  - A API de carga (`/producao/carga`) só aceita 90 min por consulta de dia; a de exportação aceita até 3 meses a qualquer hora, por isso foi a escolhida. Mesmo limite: 120 s entre consultas, 3 a cada 10 min por estrutura (a Eagle é outra estrutura, não divide o limite da Apex). O filtro de período considera cadastro **e** atualização: vêm pedidos antigos atualizados no período, e a função descarta os de cadastro com mais de 150 dias.
  - Teste de 23/10: 1 dia = ~3 mil linhas (~4 MB); 1 mês = ~4,3 mil linhas (~6 MB).
- **Agendamento** (migration `20261023170100_neo_eagle_cron.sql`): job `sync-neo-eagle`, 02:33 e 03:33 em São Paulo (`'33 5,6 * * *'` UTC). A segunda rodada cobre a primeira se a API recusar; gravar é idempotente (upsert por pedido). Pedido novo da Eagle passa a ser cruzado no dia seguinte.
- **Cruzamento** (`SQL_NEO` da `mailing-api`): junta Apex (`producao_pedidos_neo`) e Eagle (`mailing.neo_eagle`) por CNPJ. Devolve também `origem` ("Apex", "Eagle" ou "Apex + Eagle") e `origem_pedido` (de quem é o último pedido). A data da Eagle é só dia e vira meio-dia de SP para não aparecer como o dia anterior.
- **Painel:** o detalhe no arquivo REMOVIDOS começa pela origem — ex.: `Eagle · pedido 123 · DEVOLVIDO · consultor · 10/10/2026`; com as duas, `Apex + Eagle · pedido 123 (Eagle) · …`. A caixa passou a dizer "tira empresas com pedido no NeoSales da Apex ou da Eagle". O motivo continua "Pedido no NeoSales" e o histórico continua somando tudo em `removidos_neo`.
- **Publicação (23/10/2026, com ok do Rafael):** tabela e agendamento aplicados no banco ~16:50 (SP); `sync-neo-eagle` v1 e `mailing-api` v11 publicadas; carga inicial às ~16:53/16:55 (SP) em 2 blocos (26/05–23/08: 2.093 pedidos; 24/08–23/10: 1.459) → **2.746 pedidos, 2.173 CNPJs** da Eagle, 16 CNPJs com pedido também na Apex. Painel publicado às 17:19 (SP) pelo Rafael; MD5 `c2371da7529d104356b76bbfc5301fb7`. Backup: `~/deploy_backups/painel_clientes_apex_20261023_171947_antes_neo_eagle.html`. O painel no ar era idêntico à oficial/main (MD5 `92c0ac7c…`).

## 109. Etapa TERRITÓRIO lida da exportação (23/10/2026)

Rafael conversou com a equipe do NEO, e eles passaram a mandar a etapa TERRITORIO no Relatório de Exportação. Pedido: "precisa arrumar agora".

- **O que mudou na NeoSales:** a partir da exportação de 23/10 às 16:41 (SP), o painel 15455 traz pedidos com `nomeEtapa` = **`TERRITORIO (NEOCRM)`** (sem acento, o nome previsto na §55.5). A primeira execução trouxe 22 pedidos. A API de produção (sync-producao) **continua sem** essa etapa.
- **Problema:** o dashboard lê a etapa de `producao_pedidos_neo`, onde só a sync-producao escreve. A exportação grava em `producao_atividades`. Sem a cópia, o pedido em TERRITORIO continuava aparecendo na última etapa que a API de produção viu (ANTIFRAUDE, NEGOCIACAO etc.).
- **Regra:** depois de gravar uma exportação completa, a sync-exportacao chama `producao_territorio_da_exportacao(p_agora)`. Ela passa para `TERRITORIO (NEOCRM)` os itens de `producao_pedidos_neo` cujo pedido:
  - veio **nesta** exportação (`producao_atividades.sincronizado_em = p_agora`) com etapa que contém TERRITORIO (com ou sem acento, sem diferença de caixa);
  - tem atualização no NEO (`atualizado_em_neo`) **mais nova** que a do item (`atualizacao`);
  - e o item **não** está em etapa final: VENDA PERDIDA, CONCLUIDO, DEVOLVIDO ou ARQUIVADO. DEVOLVIDO conta como final, como na fila do consultor.
- **Dias parados:** o gatilho grava a troca com a hora da cópia. A função corrige a entrada no `producao_etapa_historico` para a última atualização do pedido no NEO (`atualizado_em_neo`). É uma aproximação: a exportação não diz a hora exata da entrada na etapa.
- **Limites:** a exportação tem 1 linha por pedido com a etapa do item atualizado mais recentemente (§70), então todos os itens não finais do pedido vão juntos para TERRITORIO. Pedido que a API de produção nunca mandou (não está em `producao_pedidos_neo`) continua fora do dashboard: a função não cria linha.
- **Volta:** quando o pedido sai de TERRITORIO e reaparece na API de produção, a sync-producao grava a etapa real por cima (igual à §82).
- **§82 desligada:** a dedução "sumiu da exportação estando em ANTIFRAUDE = TERRITORIO" deixa de ser chamada. Ela nunca chegou a rodar sozinha: a sync-exportacao publicada até hoje (v10) não tinha a chamada. A função `producao_marca_territorio` continua no banco, sem uso.
- **Log:** `exportacao_sync_log.territorio` = número de itens passados para TERRITORIO naquela execução.
- **Banco:** migration `20261023173000_territorio_da_exportacao.sql` (security definer, sem grant para anon/authenticated).
- **Aplicado (23/10/2026, com ok do Rafael):** função criada às ~17:29 (SP); `sync-exportacao` v12 publicada (a v10 do ar + a chamada); função rodada à mão sobre a exportação das 16:41 → **41 itens de 16 pedidos** passaram para TERRITORIO. Antes estavam em ANTIFRAUDE (8 pedidos), NEGOCIACAO (6), BIOMETRIA (1) e CHAMADOS (1). Ficaram de fora 1 pedido inteiro e 2 itens de outro, que estão em DEVOLVIDO, e 4 pedidos que não estão em `producao_pedidos_neo`. Total no dashboard: **17 pedidos / 50 itens** em TERRITORIO. A partir das 17:41 roda sozinha a cada exportação (minuto 41).

## 110. Base de Mailing: contagem completa, não estimativa (23/10/2026)

Pedido do Rafael: "precisamos da contagem completa, não de estimativa — mesmo que demore, precisa ser CONTAGEM COMPLETA".

- **Antes:** o botão Contar lia a amostra de 2% (`mailing.amostra`, §102.9/§102.11) e a tela mostrava "≈". A extração sempre foi exata.
- **Por que não conta direto:** contar a base inteira (`mailing.linha`, 12,3 mi linhas, 3 GB) levou **126 s** em 23/10 com o filtro padrão. Leu os 3 GB do disco, e o `count(distinct)` em texto gravou **1,6 GB de temporário**. Isso passa dos 120 s da conexão, e o servidor Micro (1 GB de memória) não guarda a tabela em cache.
- **Como funciona agora:**
  - O painel chama `contar` com `completa: true`. A `mailing-api` põe o pedido na fila `mailing.contagem` e devolve na hora.
  - O job `mailing-contagem` (pg_cron, a cada 10 s, `statement_timeout` de 20 min só na sessão dele) chama `mailing.contar_proxima()`. A função conta **um pedido por vez**, a base inteira, com o mesmo filtro da extração.
  - O resultado é exato: linhas, empresas distintas, telefones distintos e linhas por operadora.
  - O painel pergunta o andamento a cada 3 s (ação `contagem`) e mostra "Na fila: N na frente" ou "Contando a base inteira… 1 min 15 s", com o botão **Parar** (ação `parar_contagem`, só quem pediu).
  - No fim aparecem os números **sem "≈"** e com "Contagem completa da base inteira, feita em …".
- **Filtro na fila:** a `mailing-api` monta o where com `montarWhere` (só texto fixo) e troca cada `$n` pelo item do jsonb de valores (`$1` no `execute … using` do job). Nenhum texto do navegador entra no SQL.
- **"Contando":** a função segura `pg_advisory_xact_lock(110, id)` enquanto conta. A `mailing-api` lê essa trava em `pg_locks` para saber o pid, há quanto tempo está contando e quem cancelar no Parar. A linha só muda no fim, numa transação só.
- **Reaproveita:**
  - Mesmo filtro (chave = md5 do filtro com chaves e listas em ordem) já na fila com alguém olhando: entra na mesma contagem.
  - Mesmo filtro já contado: devolve na hora, se nada foi extraído (`max(ultima_extracao)`, com folga de 3 min) nem carregado depois que a contagem começou.
  - "Não extraídos há N dias" muda com o relógio e nunca reaproveita.
- **Proteções:**
  - Uma contagem por vez, para não juntar duas leituras de 3 GB com o CRM.
  - Aba fechada: o pedido sai da fila em 1 min (`visto_em`). Pedido com mais de 30 min na fila também sai.
  - Antes de contar, se banco + WAL passarem de **6,8 GB**, a contagem não roda e a tela pede para avisar o Rafael. O temporário (~650 MB) vai para o mesmo disco, e disco perto de cheio põe o banco em somente-leitura (21/10). 6,8 + 0,65 GB fica abaixo de 95% de um disco de 8 GB; se o disco aumentar, subir o limite em `mailing.contar_proxima()`. Em 23/10, banco + WAL = 6,0 GB.
  - Telefone e CNPJ são contados como número (`::bigint`), com `work_mem` de 64 MB. Medido em 23/10 com o filtro padrão: **38 s e ~650 MB** de temporário, contra 126 s e 1,6 GB em texto.
  - Parar e o limite de 20 min viram "cancelada"; outro erro vira "erro" com o código.
- **Custo:** cada contagem leva ~40 s (até alguns minutos com a cota de disco do dia esgotada) e lê os 3 GB do disco enquanto roda, então o CRM pode ficar um pouco mais lento nesse tempo.
- **Limpeza:** o job `mailing-contagem-limpeza` roda às 04:10 SP e apaga o log do job de 10 s com mais de 1 dia e as contagens com mais de 30 dias.
- **Ficou como estava:**
  - Aba aberta antes da publicação (chamada `contar` sem `completa`) continua na contagem antiga até recarregar.
  - O `total_no_filtro` gravado no histórico da extração continua vindo da amostra. Ele não aparece na tela.
  - `mailing.amostra` continua no banco (e a extração ainda marca o uso nela).
- **Banco:** migration `20261023200000_mailing_contagem_exata.sql`, rollback em `supabase/rollback/`.
- **Publicação (23/10/2026, com ok do Rafael):**
  - **Medição antes:** com o filtro padrão (ativa, sem óbito), a contagem otimizada levou 38 s e gravou ~650 MB de temporário. O limite de disco ficou em 6,8 GB.
  - **Banco:** migration aplicada às 19:37 (SP), com a tabela, a função e os jobs `mailing-contagem` e `mailing-contagem-limpeza`.
  - **Teste no banco** com os SQL da função:
    - a contagem real deu 10.443.927 linhas, 3.996.152 empresas e 9.112.230 telefones distintos, em ~40 s;
    - por operadora: Vivo 4.689.166, Claro 4.009.707, TIM 1.681.592 e Outras 63.462, que somam as linhas;
    - o reaproveitamento funcionou, o Parar cancelou a contagem em andamento e outro usuário não conseguiu parar.
    - As linhas de teste foram apagadas.
  - **`mailing-api` v12** publicada, com `verify_jwt` e fumaça 401/403 ok. A v11 do ar era igual à oficial.
  - **Painel** publicado às 19:43 (SP), MD5 `d9ba0467f3c91078ac126a75c06e1afb`. Backup: `~/deploy_backups/painel_clientes_apex_20261023_224314_antes_contagem_exata.html`. Antes, o painel no ar era idêntico à oficial/main (MD5 `c2371da7…`).

## 111. Leads: aba OUTUBRO recriada e aba de entrada do formulário (26/10/2026)

A sincronização dos leads (`sync-leads`) parou em 26/10 às 07:22. A Digital, "Meus leads para tratar", "Atender agora" e a Mesa ficaram com os leads parados nesse horário. Foram dois motivos:

- **Aba OUTUBRO recriada.** O time recriou a aba "LEADS CLARO B2B APEX - OUTUBRO", que ganhou o gid **1168806124**. O gid antigo (1292366194) passou a dar HTTP 400. A aba **REPIQUE** (532368128) foi apagada da planilha e saiu de `SHEET_TABS`. Os 427 leads dela que já estavam no banco continuam lá, porque a sync não apaga nada.
- **Aba de entrada do formulário.** A aba gid 0 ("FORM- LEADS CLARO B2B APEX - AGOSTO") é onde o formulário do Facebook grava **todo lead novo**. O time copia cada lead para a aba do mês. Em 26/10 havia 21 leads de outubro nela, 20 deles já copiados para OUTUBRO, e isso passava do limite da trava de mês (§62). Agora essa aba tem `soDoMes: true`: a sync ignora nela os leads criados depois do mês da aba (função `filtrarSoDoMes`), porque são cópias de entrada. O lead entra no painel pela aba do mês, como antes. Os 10 leads de outubro que já estavam gravados como AGOSTO continuam no banco.
- **Lição:** quando a Digital parar, conferir `config.leads_sync_erro` e a lista de abas com os gids no `htmlview` da planilha. O formulário escreve na aba gid 0, e não na aba do mês.
- **Testes:** `test_edge_function_sync_leads.js` (127 ok). A simulação com a planilha real em 26/10 deu AGOSTO 156 (21 ignorados), SETEMBRO 851 e OUTUBRO 740, e a trava não disparou.

## 112. Meus leads: Kanban no painel com espelho na planilha (26/10/2026)

Pedido do Rafael: os consultores deixam a planilha "Leads Google" e passam a pegar e classificar os leads no painel. A planilha continua como **espelho permanente**, só de leitura, para a supervisão e a diretoria. Spec: `docs/superpowers/specs/2026-10-26-leads-kanban-planilha-design.md`. Plano: `docs/superpowers/plans/2026-10-26-leads-kanban-planilha.md`.

- **Aba "Meus leads"** (menu, logo depois da Digital): um Kanban com cinco colunas (Livres, Meus novos, Em andamento, Convertido, Perdido).
  - **Livres** = lead sem dono e sem status dos últimos 60 dias, que qualquer um da `leads_equipe` pode **pegar** (sem limite). Nos Livres, o consultor **não vê** telefone, e-mail nem CNPJ.
  - **Classificar:** 20 tabulações (`leads_status_opcoes`, texto exato da planilha), OBS, "Converteu?" e Receita (o NEO sugere pelo CNPJ e o card avisa quando diverge), e data do retorno no AGENDADO RETORNO. Também dá para arrastar o card entre colunas.
  - **Admin/supervisor:** filtro por consultor, "Só divergências", Redistribuir (devolver aos Livres só se o lead ainda não tem status) e "Reescrever planilha" (só admin). A Mesa ganha o card "Meus leads".
  - A tela consulta `leads_kanban_versao()` a cada 10 s e só recarrega quando algo mudou.
- **Banco:**
  - colunas `leads.dono_id/pego_em/classificado_em/classificado_por/retorno_em/aba_planilha`;
  - tabelas `leads_status_opcoes`, `leads_historico` e `leads_espelho` (fila);
  - RPCs `leads_pegar` (atômica), `leads_classificar`, `leads_redistribuir`, `leads_kanban`, `leads_kanban_resumo`, `leads_kanban_versao`, `leads_espelho_reescrever` e `leads_digital_admin`;
  - funções da fila e `leads_entrada` (só service_role);
  - trava de rodada `leads_espelho_travar/destravar`.
  - Migrations `20261026120000`…`120400`, rollback em `supabase/rollback/`.
- **Telefone, e-mail e CNPJ dos leads** deixaram de ser legíveis direto da tabela pelo navegador (grant por coluna). A Digital de admin/supervisor lê o CNPJ por `leads_digital_admin()`.
- **Edge Function `planilha-espelho`** (conta de serviço do Google, secret `GOOGLE_SA_JSON`, `verify_jwt` false com `x-cron-secret`):
  - lê a guia de entrada "FORM-…" e **só cria** lead novo (nunca altera lead existente);
  - esvazia a fila escrevendo CONSULTOR/VENDEDOR, STATUS, OBS, CONVERTEU? e RECEITA na guia do mês, achada pelo **nome** (contém o mês e "CLARO B2B"; AGOSTO fica na própria FORM- por `guias_fixas`), com a linha achada pelo **id do lead**. Lead que não está na guia vira linha nova;
  - roda uma rodada por vez;
  - se a guia do mês não existe, espera e avisa ("Crie a guia de NOVEMBRO") — **o time cria a guia, o painel nunca**;
  - avisos em `config.leads_espelho_aviso` e `leads_sync_erro`.
- **`config.leads_modo`:** `planilha` (como antes) ou `painel`. No modo painel, a `sync-leads` (v27) não lê nem grava nada.
- **Publicação de 26/10, ~20:06:**
  - painel MD5 `e0cd2f9a…`, backup `~/deploy_backups/painel_clientes_apex_20261026_200646_antes_meus_leads.html`;
  - a 120200 foi aplicada em dois tempos (função antes, trancamento depois);
  - `planilha-espelho` v1 publicada parada;
  - ensaio a seco: OUTUBRO 752 a atualizar, 0 a criar; entrada com 1 lead novo.
  - **Até a virada, a aba aparece só para o admin.**
- **Virada FEITA em 27/10/2026, 17:24–17:29 (ok do Rafael):**
  - antes: Gabriel (perfil "Gabriel") e Vitoria Brito entraram na `leads_equipe` (nomes da planilha "Gabriel" e "Vitoria"; "Victoria" continua sendo a Victoria Horni); ensaio da `planilha-espelho`: OUTUBRO 791 a atualizar, 0 a criar;
  - PARTE 0, 17:26: última `sync-leads` no modo planilha (1.798 leads; 3 linhas "ERRO - NUNCA EXCLUIR LINHAS" da OUTUBRO ignoradas);
  - PARTE 1: `dono_id` pelo nome da planilha. Leads de outubro em aberto: Mariana 59, Luria 57, Lucas 26, Bianca 12, Caio 11, Henrique 4, Gabriel 3, Vitoria Brito 2 (com status, OBS e receita); perdidos e vendas também com dono. Ficaram sem dono (não são da equipe de leads, nenhum aberto em outubro): Rafael 148, Danilo 32, Isa 1. Livres dos últimos 60 dias: 4;
  - PARTE 2: apagadas as 10 duplicatas de outubro gravadas como AGOSTO;
  - PARTE 3, 17:28: `leads_modo = painel` e cron `planilha-espelho` (job 24) a cada 10 s. A fila acumulada (389) foi escrita em ~40 s, sem falhas; aviso vazio.
  - Falta: tirar a edição dos consultores na planilha (Google, com o Rafael) e, depois de dias estável, a Task 12.
  - Avisar o time: ninguém copia mais da FORM- e ninguém edita a planilha.
  - **Voltar atrás:** com a fila zerada, `leads_modo = planilha` e `cron.unschedule('planilha-espelho')`.
- **Visual novo, arrastar e ficha (27/10, 15:00, a pedido do Rafael: "o Kanban está feio"):**
  - colunas claras com faixa colorida por etapa e contador; cartões limpos com ícones de ligar e WhatsApp; tempo em vermelho para lead novo sem contato há mais de 15 min;
  - **arrastar dos Livres para Meus novos pega o lead**; arrastar meu lead para outra etapa abre o Classificar filtrado; só as colunas que aceitam ficam acesas;
  - **clique no cartão abre a ficha** (gaveta à direita, RPC `leads_ficha`): celular formatado com Ligar/WhatsApp/Copiar, e-mail e CNPJ com Copiar, tipo, linhas, cidade/UF, campanha, chegada, OBS, retorno e ações. Nos Livres, para consultor, a ficha mostra "Pegue o lead para ver celular, e-mail e CNPJ". O formulário não tem CEP, só cidade/UF;
  - publicado sobre as §113–§115 de outra sessão (painel no ar = oficial 40e3175, MD5 `704c67fb…`); novo MD5 `da38d8dc…`, backup `…_20261027_150000_antes_kanban_visual.html`.
- **Durante a revisão:** 26/10, a `sync-leads` apareceu como v26, publicada por fora entre 15:37 e 20:02, com o mesmo comportamento da v25. Foi substituída pela v27.

## 113. Dashboard: Concluído com a mesma regra do Fechamento (26/10/2026)

- **Pedido do usuário:** o Dashboard e o Fechamento mostravam números diferentes para "Concluído" (outubro, Operação Apex: 84 pedidos no Dashboard contra 68 no Fechamento nos 3 grupos). O Dashboard contava pela data de **Atualização**; o Fechamento conta pela data de **portabilidade (ativação)**.
- **Regra (só nos Concluídos; corrigida no mesmo dia):** no Dashboard de Produção, a etapa `CONCLUIDO (NEOCRM)` — **de qualquer grupo** — só entra se tiver **data de ativação** dentro do período do filtro, igual ao Fechamento:
  - a data de **Portabilidade** preenchida (vale para qualquer produto); ou, na **Banda Larga** sem ela, a **Data de instalação**;
  - Concluído sem nenhuma dessas datas não entra;
  - o botão Cadastro/Atualização **não muda** esse critério para o Concluído. As demais etapas (Entrega, Biometria, Perdido etc.) continuam pelo campo escolhido, como antes.
- **Onde:** `applyFilters()` do template embutido (`PRODUCAO_DASHBOARD_TPL_B64`) e a lista de colunas `producaoColunas()`, que agora traz `data_portabilidade` e `data_instalacao`.
- **Fechamento, "Concluídos sem data de ativação":** entra o pedido cujo **cadastro ou atualização** cair no período (antes só o cadastro). Pedidos cadastrados em agosto/setembro e concluídos em outubro sem data de portabilidade não apareciam. Coluna nova "Atualizado em" na tela e no Excel.
- **Efeito colateral a conhecer:** a Visão Diária / Cadastro Diário usa as mesmas linhas filtradas, então Concluídos sem data de portabilidade deixam de aparecer ali.
- **Testes:** `test_dashboard_concluido_portabilidade.js` (novo); `test_dashboard_ajustes.js` atualizado (o Concluído fictício ganhou data de portabilidade); `test_fechamento.js` segue passando.
- **Publicação:** pendente, depende de autorização do usuário.

## 114. Fechamento: "Operação no período" separada por grupo (26/10/2026)

- **Pedido do usuário:** a linha de resumo da operação ("108 linhas móveis · 13 fibras · 1 outro") passa a mostrar cada grupo separado, para ler melhor.
- **Formato:** `GROSS XX (XX Portin + XX Novas), XX Migrações, XX Renovações, XX BLs, XX Sol. Digitais, XX Tel Fixo, XX TV · XX pedidos · Receita R$ …`. Conta **itens (linhas)**, como o ranking; pedidos continuam distintos.
- **Grupos (pelo nome do grupo no NeoCRM):**
  - Portin = `VOZ - Portabilidade`; Novas = `VOZ - Novo`; **GROSS = Portin + Novas**;
  - Migrações = Transferência de Titularidade; Renovações = `VOZ - Renovação`;
  - BLs = `BANDA LARGA - *` e `NET - VIRTUA`; Sol. Digitais = `SVA *` (Móvel e Fixa);
  - Tel Fixo = grupo com FONE/FIXO no nome; TV = `NET - TV`;
  - qualquer outro grupo (Aparelho, M2M…) aparece com o próprio nome. Grupo sem nenhum item no período não aparece (exceto o GROSS).
- **Onde:** `fechamentoCategoria()`, `fechamentoGruposTexto()` e `totalFechamentoOperacao()` no `_template.html`. As colunas do ranking por consultor (Linhas móveis / Fibras / Outros) **não mudaram**.
- **Atenção:** o nome do grupo de Tel Fixo ainda não apareceu nos dados reais; se o NeoCRM usar outro nome, ele sai com o nome do grupo até ajustarmos.
- **Testes:** `test_fechamento.js` (80 verificações). Publicação: pendente de autorização.

## 115. Projeção de Ganho: linhas em vez de contratos (27/10/2026)

- **Pedido do usuário:** em nenhum quadro da Projeção de Ganho aparece mais a quantidade de **contratos**. Os quadros mostram a quantidade de **linhas** (linha nova + portabilidade + migração/transferência de titularidade); os demais itens têm **projeção própria**.
- **Conta:** cada linha vale o peso da etapa (Concluído/Entrega/eSIM 100%, Antifraude/Biometria 50%), igual ao R$. Ritmo, semana e mês seguem a mesma regra de antes (realizado até ontem ÷ dias úteis completos × dias úteis).
- **Grupos que contam como "linhas":** `VOZ - Novo`, `VOZ - Portabilidade` e `VOZ - Tranf. Titularidade`. Renovação, BL, SVA, TV, aparelho etc. **não** entram nessa contagem.
- **Demais itens:** os quadros (mês, semana, por dia, realizado) trazem uma linha "Outros: X BLs · Y Renovações · Z Sol. Digitais…", com a projeção de cada um calculada separadamente (mesma conta, por grupo). A tabela "Projeção por tipo de venda" já abria cada grupo.
- **Telas e Excel:** cards, semana a semana, dia a dia (dica do gráfico), por consultor, por etapa e as abas do Excel passaram de "Contratos" para "Linhas". O R$ não mudou.
- **Onde:** `projEhLinha()`, `projPesoLinhas()` e `projOutrosTexto()` no template do Dashboard embutido (`PRODUCAO_DASHBOARD_TPL_B64`).
- **Testes:** `test_projecao_ganho.js` atualizado (187 verificações passam; a aba do Excel só roda onde há o módulo `exceljs`). Publicação: pendente de autorização.
- **Ajuste do mesmo dia (linhas inteiras):** o realizado aparecia com casa decimal (ex.: 6,5 linhas) porque a linha em Antifraude/Biometria vale 50%. Agora o **realizado mostra a quantidade real de linhas (número inteiro, sem peso)** e a **projeção (mês, semana, por dia)** é calculada sobre as linhas ponderadas e mostrada **arredondada para inteiro**. A taxa "linhas por dia útil" mantém 1 casa decimal. O R$ continua ponderado. Vale para cards, tabelas e Excel. Por consultor: "Linhas" = reais; "Linhas proj." = ponderadas arredondadas.
- **Correção (tabela "Projeção por tipo de venda"):** a tabela por tipo ainda mostrava o realizado ponderado com casa decimal (ex.: 84,0 e 46,5). Agora ela segue a mesma regra: **realizado = linhas reais (inteiro)**, **projeção da semana e do mês = inteiro**; só o **ritmo por dia útil** mantém 1 casa. A linha "Outros:" dos cards e o Excel (aba "Por tipo de venda") também.

### 115b. Linhas: ritmo e projeção na mesma base do realizado (27/10/2026)
- Pergunta do usuário: com realizado 95 e ritmo de 4,9/dia útil, a projeção não deveria ser maior? Era: o realizado mostrava a contagem **real** de linhas, mas ritmo/semana/mês eram calculados sobre linhas **ponderadas** (50% Antifraude/Biometria) — podia a projeção ficar abaixo do realizado.
- Agora, para **linhas** (cards, dia a dia, semanas, consultores, tabela por tipo): realizado, ritmo, semana e mês partem da **mesma contagem real**. Projeção do mês = realizado ÷ dias completos × dias úteis do mês, logo nunca fica abaixo do realizado. Mostradas inteiras; ritmo com 1 casa.
- O **peso da etapa vale só para o R$** (valor projetado continua ponderado, igual aos cards).

## 116. Projeção por PDU e "Projeção da esteira atual" (27/10/2026)
- A sub-aba **Projeção de Ganho** passou a ter dois quadros: **Projeção por PDU** (novo, no topo) e **Projeção da esteira atual** (a projeção ponderada que já existia, só renomeada; regras das seções 101, 115 e 115b inalteradas).
- **PDU = produtividade por dia útil**: vendas **ativadas** até ontem ÷ dias úteis completos da operação; projeção do mês = PDU × dias úteis do mês. Vale para **todos os produtos**, **sem peso de etapa**.
- **Venda ativada** = etapa Concluído (NEOCRM) pelo dia da **data de ativação** (mesma regra do Fechamento/Dashboard: `data_portabilidade`; Banda Larga cai em `data_instalacao`). Concluído sem data de ativação não conta. O dia usa o fuso de São Paulo; hoje fica fora do PDU (parcial).
- Quadro: 4 cards (mês, semana, PDU por dia útil, Ativado) + tabela por tipo de venda, por operação e somada, igual à da esteira. Linhas inteiras (nova + portabilidade + migração); os demais itens em "Outros". Clique numa linha abre o analítico (título "Projeção por PDU — tipo"). O Excel ganhou a aba **Projeção por PDU**.
- Código: `projLinhasPdu`, `montarProjecaoPdu` (reaproveita `projQuebraTipos`, `projCardsHtml`, `projTiposHtml`). Testes: seção "Projeção por PDU" em `test_projecao_ganho.js`.

## 117. PDU com Linha Nova em Entrega e resumo Linha Nova x demais na Visão Geral (27/10/2026)
- **Projeção por PDU (ajuste da seção 116):** na Claro, a Linha Nova que chega em **Entrega** já é considerada ativada. Passam a contar como ativadas: (a) Concluído pela data de ativação (como antes) e (b) **VOZ - Novo em Entrega ou Validação eSIM**, pelo **dia da atualização** do pedido. Portabilidade, migração e demais produtos em Entrega continuam fora (só o Concluído conta). Isso aumenta o PDU e a projeção. Premissa assumida (usuário não respondeu): data = atualização; etapas = Entrega + Validação eSIM.
- **Visão Geral, "Valor por Etapa" (total e por vendedor):** ao clicar numa barra de etapa, o analítico mostra um resumo com três blocos — **Todos**, **Linha Nova** (grupo VOZ - Novo) e **Demais produtos** — com linhas e R$; clicar num bloco filtra a tabela. Só nesses cliques; os analíticos da Projeção não mostram o resumo.
- Testes: seção "Projeção por PDU" de `test_projecao_ganho.js`.

## 118. Meus leads: abas Hoje / Quadro / Equipe, pesquisa, linha do tempo, retorno na Agenda e alertas (27/10/2026)

Pedido do Rafael, antes da virada: produtividade do consultor e supervisão dos leads (ideias 1, 3, 7, 8 e 9 do brainstorming), mais abas para não confundir o consultor e uma barra de pesquisa. Spec: `docs/superpowers/specs/2026-10-27-meus-leads-hoje-equipe-design.md`. Plano: `docs/superpowers/plans/2026-10-27-meus-leads-hoje-equipe.md`.

- **Abas dentro de "Meus leads":** consultor vê **Hoje** (abre nela) e **Quadro** (o Kanban da §112); admin/supervisor vê também **Equipe** (abre nela).
- **Hoje:**
  - botão **"Próximo lead"**: abre a ficha do primeiro da fila do dia. Ordem: 1) novo sem contato; 2) retorno vencido; 3) em andamento sem contato há mais de 2 dias ("esfriando"); 4) perdido do mês por "cliente não responde" sem contato há mais de 2 dias ("para resgatar"). Lead com retorno marcado para frente não entra em 3 e 4. Lead em dois motivos aparece uma vez, no de maior prioridade. O lead aberto fica 2 min fora da fila. Fila vazia: "Pegar o próximo livre";
  - **Retornos de hoje** (hora, nome, vencido em vermelho) e **Alertas**.
- **Equipe (gestor):** uma linha por consultor da `leads_equipe` com semáforo (vermelho = novo sem contato +15 min ou retorno vencido; amarelo = parado ou perdido sem ligação; verde = em dia), em aberto, pegos no mês, vendas e conversão, receita do mês e tempo médio até o 1º contato hoje. Clicar no consultor abre o Quadro filtrado por ele. Abaixo, a lista de alertas da equipe.
- **Pesquisa** (topo, todas as abas): CNPJ, nome ou telefone, a partir de 3 caracteres, até 20 resultados. Consultor acha os leads dele (também por pedaço do número) e os Livres (Livre só pelo nome ou pelo CNPJ/telefone **inteiro**, e sem mostrar o número); gestor acha qualquer lead. Clicar abre a ficha.
- **Ficha:** nova seção **"Contato e histórico"**: resumo ("5 tentativas · 2 atendidas · última há 3 h") e **linha do tempo** (chegou, pegou, classificou, redistribuiu, cliques de Ligar/WhatsApp, ligações manuais com duração e do discador), 30 eventos com "Ver tudo"; e **"Detalhes do anúncio"** (campanha, conjunto, anúncio, formulário, plataforma, orgânico).
  - Contato conta desde a chegada do lead − 1 h: ligação manual pelo telefone (`chave_tel`), discador pelo CNPJ (14 dígitos), cliques no painel.
- **Retorno vira compromisso na Agenda:**
  - AGENDADO RETORNO no Classificar pede **data e hora** (padrão 10:00) e cria/atualiza **um** retorno pendente na Agenda do dono (`agenda_retornos` com `lead_aba/lead_id`, origem `manual`). "Retorno amanhã"/"Em 3 dias" da ficha também vão para a Agenda às 10:00;
  - reclassificar para venda ou perda marca o retorno como **feito** (o alarme não toca à toa); reclassificar continuando em andamento (ex.: EM NEGOCIAÇÃO com OBS nova) **mantém** o retorno marcado para frente; retorno já vencido é fechado; redistribuir **cancela** o retorno do dono antigo e **cria** no novo (o gatilho da Agenda não deixa trocar o consultor de um retorno); devolver aos Livres cancela;
  - o alarme da Agenda (5 min antes) abre a **ficha do lead** em vez do Caderno.
- **Alertas** (`config.leads_alertas` = `{"sem_contato_min":15,"parado_dias":3,"esfriando_dias":2}`):
  - **Pego e sem contato** há mais de 15 min, contados só dentro do expediente de `config.velocidade_lead` (seg–sex 11h–21h); fora dele não alerta;
  - **Retorno vencido** sem contato depois da hora marcada; **Parado em andamento** há mais de 3 dias (sem retorno marcado para frente); **Perdido sem nenhuma ligação** no mês (só o gestor vê);
  - contador (badge) no menu e nas abas, desde o login; recarrega a cada 60 s com a aba aberta e a cada 2 min com ela fechada ou com a janela minimizada. Classificar, agendar e redistribuir avisam a Agenda na hora (o alarme não toca retorno fechado). O "sem contato" avisa na tela, com bip e notificação do Windows, **uma vez por lead** por sessão.
- **Banco:**
  - migrations `20261027100000_leads_hoje_base.sql` e `20261027100100_leads_hoje_alertas.sql`;
  - colunas `agenda_retornos.lead_aba/lead_id`;
  - migration `20261027100200_leads_hoje_ajustes.sql` (ajustes da revisão final);
  - RPCs `leads_contato_info`, `leads_ficha_detalhes`, `leads_buscar`, `leads_alertas`, `leads_equipe_resumo`, `leads_hoje`, `leads_agendar_retorno`; interna `leads_agenda_lead`; `leads_classificar` e `leads_redistribuir` passaram a mexer na Agenda (mesma assinatura).
  - Verificação: `supabase/tests/leads_hoje_check.sql` (sempre em ROLLBACK).
- **Testes:** `test_leads_hoje.js` (49) e `test_leads_kanban.js` (78).
- **Publicação (27/10, 17:12, ok do Rafael):** painel MD5 `509f8986…` (o do ar era `da38d8dc…`, comparado antes: nada por fora), backup `~/deploy_backups/painel_clientes_apex_20261027_171211_antes_meus_leads_hoje.html`. Migrations aplicadas e `leads_hoje_check.sql` → CHECK OK. **Sem virada:** a aba continua só para o admin até ela (§112).

## 119. Isabelly volta ao Dashboard de Produção (27/10/2026)

- **Pedido do Rafael (27/10):** a Isabelly subiu 2 pedidos em 26/10 (no banco, vínculo `consultor_neo` ok) e eles não apareciam: ela estava em `PRODUCAO_FORA_DO_DASHBOARD` desde a §77. "Só preciso que a Isabelly apareça no dashboard, apenas isso, ela e os pedidos dela."
- `ISABELLY FONSECA BATISTA DA SILVA` **saiu** de `PRODUCAO_FORA_DO_DASHBOARD`: ela e os pedidos dela voltam a todas as telas do Dashboard (carga, atualização automática, equipe do Cadastro Diário).
- **Boletim da Manhã não muda:** ela segue fora pela lista nova `PRODUCAO_FORA_DO_BOLETIM`, usada só em `bmFora`. Fechamento sem mudança (ela já estava lá).
- Rafael continua fora do Dashboard e do Boletim (§77).
- **Testes:** `test_producao_filtro_pessoas.js` (Isabelly no Dashboard) e `test_operacao_campinas.js` (Isabelly no Dashboard da Apex e fora do Boletim). Obs.: 4 asserções antigas de `test_producao_filtro_pessoas.js` já falhavam na main antes desta mudança (desatualizadas desde a §106: Danilo e Gabriel voltaram ao Fechamento).
- **Publicação (27/10, 17:45, ok do Rafael):** painel MD5 `6abb4411…` (o do ar era `509f8986…`, igual à main: nada por fora), backup `~/deploy_backups/painel_clientes_apex_20261027_174551_antes_isabelly_dashboard.html`.

## 120. Meus leads mais leve, Quadro navegável, Classificar novo, ligar em aba nova, apagar lead e ficha flutuante (27/10/2026)

Pedido do Rafael na noite da virada: a aba travava nos computadores dos consultores. O foco foi deixar o mais leve possível, com outros ajustes de uso junto.

- **Leveza** (medido no Chrome, 241 leads fictícios):
  - o Quadro mostra até **40 cartões por coluna**, com "Ver mais" para os próximos 40 (os Livres seguem com 20);
  - o **Perdido** só monta os cartões quando é aberto;
  - a cada recarga, só a **coluna que mudou** é redesenhada: com os mesmos dados, o redesenho caiu de ~12 ms para ~1 ms;
  - o HTML dos cartões caiu de ~335 KB para ~92 KB: ícones por *sprite* e link do WhatsApp montado só no clique;
  - o navegador não desenha cartões fora da tela (`content-visibility`);
  - sem animação de "levantar" o cartão e sem desfoque atrás dos modais de Classificar e Redistribuir.
- **Banco:**
  - nova `leads_kanban_versao_dono(p_dono)`: a tela só recarrega quando muda algo **do próprio consultor** ou dos Livres. Antes, qualquer classificação de qualquer pessoa recarregava a tela de todos;
  - o `leads_kanban` só soma os pedidos do NEO dos CNPJs que estão na tela (~26 ms para 238 leads).
- **Quadro na tela:**
  - o Quadro ocupa a altura que sobra da janela e **cada coluna rola por dentro**, então a rolagem para os lados fica sempre à vista;
  - em cima, **setas ‹ ›** e atalhos de cada coluna com a contagem (Livres, Meus novos, Em andamento, Convertido, Perdido). O atalho do Perdido abre a coluna.
- **Classificar (modal novo):**
  - no padrão de modal do painel (cabeçalho com nome do lead, status atual e cidade);
  - as tabulações viram **botões por grupo** (Em andamento, Convertido, Perdido), e um clique escolhe;
  - AGENDADO RETORNO mostra atalhos **Hoje / Amanhã / Em 3 dias / Em 1 semana**, além de data e hora;
  - venda: receita e "Converteu" lado a lado;
  - OBS; **Ctrl+Enter salva**. Arrastando para uma coluna, só aparecem as tabulações daquele grupo.
- **Telefone:** o ícone de ligar do cartão e o botão Ligar da ficha abrem **em aba nova** (`target="_blank"`). Se no computador o ProContact estiver instalado como aplicativo e ainda abrir em janela própria, é configuração do Chrome nesse computador (desmarcar "Abrir como janela" no app).
- **Apagar lead (só supervisor/admin):**
  - botão "Apagar do painel" na ficha, com confirmação e motivo opcional;
  - o lead some do Quadro, da busca, dos alertas, da fila do dia e do Equipe, e o retorno da Agenda é cancelado;
  - a planilha **não muda**, porque o apagar não entra na fila do espelho;
  - colunas `leads.apagado_em/apagado_por/apagado_motivo`; RPCs `leads_apagar` e `leads_restaurar` (desfazer, por enquanto só pelo banco);
  - histórico com as ações `apagar`/`restaurar` (regra `leads_historico_acao_check` ampliada).
- **Ficha flutuante:** botão **"Flutuar"** na ficha. Ela vai para uma janela que fica por cima do ProContact, igual ao Caderno. Clicar em outro lead no painel atualiza a janela; o × devolve a ficha ao painel.
- **Arquivos:**
  - migration `20261027190000_leads_apagar_versao_dono.sql`;
  - verificação `supabase/tests/leads_apagar_check.sql` (ROLLBACK, CHECK OK);
  - testes `test_leads_hoje.js` (77) e `test_leads_kanban.js` (78; o teste do selo "para resgatar" abre o Perdido antes, e o da versão usa a `leads_kanban_versao_dono`).
- **Publicação (27/10, 19:52, ok do Rafael):** painel MD5 `9e5be530…` (o do ar era `6abb4411…` = oficial b57d883, nada por fora), backup `~/deploy_backups/painel_clientes_apex_20261027_195236_antes_meus_leads_leve.html`. O time precisa dar F5.
- **Correção (27/10, 20:08, ok do Rafael):** a publicação das 19:52 deixou dois `</div>` sobrando depois do modal Classificar; as abas saíram da área principal (conteúdo sob o menu e o Dashboard de Produção aparecendo embaixo de todas as abas). Removidos; painel MD5 `fa6c0cef…`, backup `~/deploy_backups/painel_clientes_apex_20261027_200811_antes_fix_divs.html`. Teste novo em `test_leads_hoje.js`: todas as `section.panel` no mesmo contêiner.

## 121. Meus leads: coluna "Sem ligação", última ligação e OBS no cartão, 100 cartões por coluna (27/10/2026)

Pedido do Rafael depois da §120 ("assim do jeito que está está ótimo"):
- **Mais cartões:** cada coluna mostra até **100** cartões (antes 40), com "Ver mais" para os próximos 100.
- **Coluna "Sem ligação"**, logo depois dos Livres. Ela traz o lead aberto do consultor (sem status ou em andamento) que **nunca recebeu ligação**: manual do ProContact pelo telefone ou do discador pelo CNPJ, desde a chegada − 1 h.
  - O lead fica **só** nessa coluna (decisão do Rafael).
  - Pegou um Livre, ele cai em "Sem ligação" (arrastar dos Livres para "Sem ligação" ou "Meus novos" pega o lead).
  - Na primeira ligação, ele vai sozinho para "Meus novos" ou "Em andamento". A ligação não muda a versão do Quadro, então, com a aba aberta, o Quadro recarrega a cada 60 s; o robô do ProContact também só traz as ligações de tempos em tempos.
  - "Meus novos" passa a ser: já ligado, ainda sem status.
  - Na virada desta noite eram 25 leads nessa situação (Giovanna 8, Caio 4, Lucas 3, Manuella 3...).
- **Cartão:**
  - **última ligação** ("Última ligação há 2 h · atendida · 3 min 35 s", em verde quando atendida, ou "não atendida");
  - **última OBS** (2 linhas; o texto inteiro aparece ao parar o mouse).
- **Banco:** função nova `leads_kanban2` = `leads_kanban` + `ligacoes`, `ultima_ligacao`, `ultima_atendida`, `ultima_seg`, `ultima_tabulacao` (~70 ms para 236 leads). A `leads_kanban` fica para abas abertas com o painel antigo.
- **Arquivos:**
  - migration `20261027203000_leads_kanban2_ligacoes.sql`;
  - verificação `supabase/tests/leads_kanban2_check.sql` (ROLLBACK, CHECK OK);
  - testes `test_leads_hoje.js` (88) e `test_leads_kanban.js` (78; respostas agora pela `leads_kanban2`).
- **Telefone (pedido 20:35):** o ícone do cartão e o "Ligar" da ficha **copiam o número** (só dígitos, sem 55) e **abrem a aba do ProContact** (`https://eaglesales.procontact.com.br/`, aba nomeada `procontactApex`).
  - Se o painel já abriu essa aba, ela só vem para frente, sem recarregar (não derruba ligação em andamento).
  - O `tel:` saiu, porque abria o ProContact como janela de aplicativo. Não há link conhecido do ProContact que já disque sozinho.
- **Cores das tabulações (pedido 20:40):** os chips de status no cartão, na ficha e nos botões do Classificar usam as **cores do menu de STATUS da planilha**, tiradas dos prints do Rafael (a API do Google não expõe a cor dos chips do menu suspenso).
  - Tokens `--kb-st-bg/--kb-st-fg` por `data-st` (chave = status sem acento, em minúsculas, com hífen).
  - "CLIENTE NÃO QUER NO CNPJ" não existe na planilha e fica no cinza.
- **Ajuste da coluna "Sem ligação" (28/10, pedido do Rafael: "está meio confuso"):** antes, todo lead recém-pego caía em "Sem ligação", porque é normal ainda não ter ligação, e "Meus novos" ficava vazia.
  - Agora "Sem ligação" = lead **já classificado (em andamento)** que nunca recebeu ligação, manual ou do discador.
  - Lead pego e sem status fica em **"Meus novos"**, como antes: pegar = arrastar dos Livres para "Meus novos".
  - O relógio de atrasado e a mensagem de primeiro contato do WhatsApp voltam a ser só de "Meus novos".
  - Em 28/10 eram 22 leads em andamento sem ligação: Giovanna 8, Caio 4, Lucas 3, Manuella 3, Luria 2, Gabriel 1, Bianca 1.
  - Publicado em 28/10, 13:45, com ok do Rafael: painel MD5 `7d2d83c9…` (o do ar era `63393bca…`), backup `~/deploy_backups/painel_clientes_apex_20261028_134500_antes_semlig_andamento.html`.
- **Publicação do telefone e das cores (27/10, 22:18, ok do Rafael):** painel MD5 `63393bca…` (o do ar era `ce4f7810…`), backup `~/deploy_backups/painel_clientes_apex_20261027_221851_antes_cores_procontact.html`.
- **Publicação (27/10, 20:32, ok do Rafael):** painel MD5 `ce4f7810…` (o do ar era `fa6c0cef…`, a correção das 20:08), backup `~/deploy_backups/painel_clientes_apex_20261027_203220_antes_sem_ligacao.html`.

## 122. Meus leads: só 4 pegam lead, Hoje em painel, Equipe com atividade, filtros, aba Todos e aviso de lead novo (28/10/2026)

Pedido do Rafael (a Hoje estava "completamente confusa, só um monte de lead"). Spec `docs/superpowers/specs/2026-10-28-meus-leads-painel-hoje-design.md`, plano `docs/superpowers/plans/2026-10-28-meus-leads-painel-hoje.md`.
- **Quem pega lead:** só **Luria, Lucas, Caio e Mariana** (coluna nova `leads_equipe.pode_pegar`).
  - `leads_pegar` recusa os outros com "você não está liberado para pegar leads".
  - Quem já tinha lead **fica com ele**; o supervisor **continua redistribuindo para qualquer um** (`leads_redistribuir` não mudou).
  - No painel, quem não pega não vê a coluna Livres, o botão Pegar, o arrastar para pegar nem o "Pegar o próximo livre"; a ficha de um Livre achado pela pesquisa avisa que a pessoa não está liberada. O gestor continua vendo os Livres.
- **Hoje** (consultor; o gestor vê a da equipe ou a do consultor escolhido):
  - **Cartões por etapa**, só com o número: Sem contato, Em andamento, Retornos de hoje, Retornos atrasados, Convertidos no mês (com a receita). O clique abre logo abaixo a lista só daquela etapa (20, com "Ver mais"); clicar de novo fecha.
  - **Faça agora:** até 5 leads, na ordem retorno atrasado → retorno de hoje → pego e nunca ligado → mais dias parado.
  - **Seu dia:** ligações hoje (com a meta, de `meu_placar_ligacoes`), classificações hoje e retornos cumpridos (`leads_hoje.placar`: retorno marcado para hoje que foi feito, teve ligação ou classificação hoje).
  - A lista de alertas virou a linha "N alertas · ver", fechada por padrão.
- **Equipe** (supervisor): uma linha por consultor da `leads_equipe` com
  - **Atividade:** "ligou há X min · N hoje" e "OBS há X min · N hoje" (função nova `leads_atividade_equipe`; ligações pelo usuário de telefonia, como a `mesa_ligacoes_hoje`; OBS = classificação que mudou a OBS para um texto não vazio). Sem usuário de telefonia (Gabriel, Vitoria) aparece "sem usuário de telefonia".
  - **Semáforo:** sem ligar nem escrever OBS há 30 min = amarelo, 1 h = vermelho, contando só das **13h às 21h, segunda a sexta** (antes das 13h a conta começa às 13h); fora disso fica cinza. As ligações chegam do ProContact de hora em hora, então podem estar até 1 h atrasadas.
  - Sem contato, Andamento, Parados 3+ dias, Retornos atrasados, Convertidos no mês, Conversão e Receita, contados no painel pela mesma regra dos cartões da Hoje. Cada número abre a lista daquele consultor; clicar no resto da linha abre o Quadro dele, como antes.
- **Filtros** no Quadro e na aba Todos (somam entre si, contagem em cada opção, "Limpar", guardados no navegador): Parado há (hoje, 1–2, 3–4, 5+ dias corridos desde a última ligação, classificação ou pego), Nunca ligado, Retorno (atrasado, hoje, esta semana até domingo), Linhas, Tipo de empresa, Cidade, Campanha, Formulário e Mês. Parado, ligação e retorno não se aplicam aos Livres.
- **Aba Todos:** tabela com todos os leads do consultor, de todas as etapas e meses (o gestor vê os da equipe, com o seletor de consultor), busca por nome (ou telefone/CNPJ só com dígitos), ordenação no cabeçalho e 50 por página. Usa `leads_kanban3(p_dono, p_todos => true)`.
- **Lead novo:** os 4 que pegam recebem som, aviso e notificação do Windows quando entra um lead livre (alerta `lead_novo` em `leads_alertas`, lead de até 2 h). Ao abrir o painel, os que já estavam lá não apitam; o título da aba ganha "[N novos]" antes do "(n)" dos retornos da Agenda. Chega em até 10 s com o painel à vista e em até 2 min minimizado; com o painel fechado, não chega.
- **Copiar telefone** na ficha copia a partir do DDD (`p:+5511999998888` → `11999998888`).
- **Banco:** migrations `20261028100000_leads_pode_pegar.sql` (coluna, trava, `placar`, `lead_novo`) e `20261028100100_leads_kanban3_atividade.sql` (`leads_kanban3` = `leads_kanban2` + `campanha`, `formulario` e o modo Todos; `leads_atividade_equipe`). `leads_kanban2` e `leads_equipe_resumo` ficam no banco para abas abertas com o painel antigo. Verificação `supabase/tests/leads_painel_hoje_check.sql` (ROLLBACK).
- **Testes:** `test_leads_painel_hoje.js` (novo), `test_leads_hoje.js` e `test_leads_kanban.js` ajustados.
- **Publicação (28/10, 16:00, ok do Rafael):** migrations aplicadas antes do painel; `pode_pegar` = Caio, Lucas, Luria, Mariana (conferido); `leads_painel_hoje_check.sql` sem erro. Aba Todos do supervisor: 1.656 leads em 0,8 s. Painel MD5 `52c30d39…` (o do ar era `7d2d83c9…`, igual ao último conhecido), backup `~/deploy_backups/painel_clientes_apex_20261028_160040_antes_meus_leads_painel_hoje.html`. Na revisão final saíram 4 correções: placar de ligações com o dia, filtro guardado continua visível, "Ver mais" da Equipe e alertas da equipe toda na Equipe.

## 123. Meus leads: aba "Sem resposta" (28/10/2026)

Pedido do Rafael: tirar do Quadro os clientes que não respondem e dar a eles uma aba própria.
- **Quais:** status **CLIENTE NÃO RESPONDE** e **LEAD PAROU DE RESPONDER** (grupo perdido). Em 28/10 eram 458 + 41 leads com dono, 276 deles do mês.
- **Quadro:** esses leads saem da coluna Perdido. As outras colunas não mudam.
- **Aba "Sem resposta"** (entre Quadro e Todos): todos os meses, mesma carga da aba Todos (`leads_kanban3` com `p_todos`), filtrada por esses dois status.
  - Colunas: Nome, STATUS, Última ligação, Ligações, Dias sem contato (dias corridos desde a última ligação, classificação ou pego), Retorno, Linhas e Pego em.
  - Abre com mais dias sem contato primeiro. Tem busca, ordenação no cabeçalho, os filtros do Quadro e 50 por página.
  - O consultor vê os leads dele; o supervisor vê os da equipe, com o seletor de consultor. Clicar abre a ficha; reclassificado para outro status, o lead volta ao Quadro.
- **Banco:** sem mudança. **Testes:** `test_leads_painel_hoje.js`, `test_leads_hoje.js` e `test_leads_kanban.js` (o selo "para resgatar" segue no cartão, mas o lead não aparece mais no Quadro).
- **Publicação (28/10, 16:18, ok do Rafael):** painel MD5 `56d4e502…` (o do ar era `52c30d39…`, a §122), backup `~/deploy_backups/painel_clientes_apex_20261028_161846_antes_sem_resposta.html`.

## 124. Meus leads: Redistribuir com o visual do Classificar (28/10/2026)

Pedido do Rafael: o modal de Redistribuir passa a ter o mesmo desenho do Classificar.
- Cabeçalho com a etiqueta "Redistribuir lead", o nome do lead em destaque e "Agora com: <consultor> · cidade/UF"; botão × para fechar.
- Os consultores da equipe de leads (menos o dono atual) viram **botões** no estilo dos chips de status, em "Passar para". Para lead sem status, "Devolver aos Livres" fica num grupo à parte ("Ou"). O escolhido fica destacado.
- Rodapé fixo com Cancelar e Salvar; Ctrl+Enter salva. A opção que já vem marcada é a mesma de antes (Livres para lead sem status; senão, o primeiro consultor).
- Sem mudança no banco (`leads_redistribuir` igual). Teste em `test_leads_painel_hoje.js`.
- **Publicação (28/10, 16:27, ok do Rafael):** painel MD5 `0c8061f8…` (o do ar era `56d4e502…`, a §123), backup `~/deploy_backups/painel_clientes_apex_20261028_162708_antes_redistribuir_visual.html`.

### 123.1 Correção: "Sem resposta" é coluna do Quadro, não aba (28/10/2026)

O Rafael corrigiu: "Sem resposta" tinha que ser uma **coluna do Quadro (kanban)**, e não uma aba à parte. A aba saiu.
- **Coluna "Sem resposta"** logo depois de "Em andamento": CLIENTE NÃO RESPONDE e LEAD PAROU DE RESPONDER, de **todos os meses**, com mais tempo sem contato primeiro. A coluna Perdido fica com o resto.
- Arrastar um cartão para "Sem resposta" abre o Classificar nos status de perdido; tirar o lead de lá = reclassificar.
- Atalho "Sem resposta" no topo do Quadro; o Quadro passou a ter 7 colunas.
- **Banco:** migration `20261028170000_leads_kanban3_semresp.sql`: o Quadro (`leads_kanban3` com `p_todos = false`) passa a trazer esses dois status também de meses anteriores. Check em `supabase/tests/leads_painel_hoje_check.sql`.
- **Publicação (28/10, 16:38, ok do Rafael):** migration `20261028170000` aplicada antes; painel MD5 `8e4060e5…` (o do ar era `0c8061f8…`, a §124), backup `~/deploy_backups/painel_clientes_apex_20261028_163843_antes_semresp_coluna.html`.

## 125. Meus leads: ordem por chegada nas colunas e cartão parado ao classificar (28/10/2026)

Pedido do Rafael (com print da coluna Em andamento):
- **Ordem por coluna:** "Em andamento", "Sem resposta" e "Convertido" ganham no cabeçalho um botão que alterna **"↑ Mais antigo"** e **"↓ Mais novo"**. A ordem é pela **chegada do lead** (o "há N dias" do rodapé do cartão). Padrão: mais antigo primeiro. A escolha fica guardada no navegador.
- **Cartão parado ao classificar:** antes, "Em andamento" ordenava pela data de retorno e "Convertido" pela data da classificação, então reclassificar fazia o cartão pular. Agora a chegada não muda, e o cartão fica no mesmo lugar. A rolagem de cada coluna também é mantida quando o Quadro atualiza. Só muda de lugar o lead que troca de coluna (por exemplo, de Em andamento para Sem resposta).
- As outras colunas (Livres, Sem ligação, Meus novos, Perdido) continuam com a ordem de antes. Sem mudança no banco. Testes em `test_leads_painel_hoje.js`.
- **Publicação (28/10, 17:17, ok do Rafael):** painel MD5 `a2e9bdaf…` (o do ar era `8e4060e5…`, a §123.1), backup `~/deploy_backups/painel_clientes_apex_20261028_171701_antes_ordem_colunas.html`.

## 126. Meus leads: redesign claro, moderno e intuitivo, em 3 fases (28/10/2026)

**Pedido do Rafael:** "deixe a aba CLARA e bonita e intuitiva para todos os consultores e supervisores… mude tudo".

**Antes do código:** foram feitos mockups no navegador e uma pesquisa de referências: Close, Linear, HubSpot, Pipedrive, Attio e Twenty.

**O Rafael aprovou:**
- **Visual:** as telas novas da Hoje, do Quadro, da Lista, da Equipe e da Ficha.
- **Hoje:** a **ideia B**, com a fila à esquerda e a ficha aberta ao lado.
- **Entrega:** **3 fases**, cada uma publicada separadamente:
  - **126.1:** ficha nova com o Classificar dentro, mais a Hoje B;
  - **126.2:** Quadro e Lista;
  - **126.3:** Equipe, que é a única fase que mexe no banco.

**Documentos:** spec `docs/superpowers/specs/2026-10-28-meus-leads-redesign-design.md`; planos das fases em `docs/superpowers/plans/2026-10-28-meus-leads-redesign-fase1.md`, `-fase2.md` e `-fase3.md`.

**O que não muda em nenhuma fase:**
- o shell: menu bordô, cabeçalho e o bloco "SISTEMA VISUAL SINAL DE ÁPICE";
- as RPCs e a planilha-espelho;
- as regras de quem pega lead.

### 126.1 Fase 1: ficha nova com o Classificar dentro e a Hoje B (28/10/2026)

- **Visual da aba:**
  - **Tokens:** ficam em `#panel-meusleads,#kbFicha` (`--ml-*`). Reaproveitam as variáveis do sistema; só dois tons são novos: `--ml-ink-2` e `--ml-surface-2`.
  - **Componentes:** botões planos (`.kbBtn*`), controle segmentado (`.kbSeg`), marcadores de urgência (`.kbTag`), rótulos em frase normal e números tabulares.
  - **Cantos:** 8 px (`--radius-lg`), porque o `test_redesign_shell` proíbe os cantos de 10–14 px do visual antigo.
- **Barra da aba:**
  - as sub-abas viram controle segmentado, com a Equipe primeiro para o gestor;
  - a busca ganha o atalho **"/"**;
  - "Só divergências" e "Reescrever planilha" passam para o menu "⋯" do gestor.
- **Ficha nova:** é o mesmo nó `#kbFicha`, que muda de lugar conforme a aba:
  - **Lugares:**
    - na **Hoje**, fica no painel da direita (`#kbHojeFicha`, classe `noPainel`);
    - nas **outras abas**, é uma **gaveta de 560 px** (`#kbFichaCasa`);
    - a **janela flutuante** continua.
  - **Barra:** "N de M", ↑ ↓, Flutuar, "⋯" do gestor (Redistribuir, Apagar) e Fechar.
  - **Cabeçalho:** marcador de urgência ("retorno era às 14:00", "lead novo · pego há 6 min", "classificado, mas nunca ligado", "parado há N dias").
  - **Contato:** telefone grande, Copiar, Ligar (ProContact), WhatsApp, e-mail e CNPJ.
  - **Resumo:** resumo de ligações e última OBS.
  - **Abas:** **Classificar · Histórico · Anúncio**.
- **Classificar dentro da ficha:**
  - **Sai** o modal `#kbClassOverlay`.
  - **Grupos:** os botões vêm de `leads_status_opcoes` e aparecem como "Em andamento", "Venda" e "Sem resposta ou perdido" (esse último mais apagado).
  - **Retorno:** "Quando ligar de novo?" com Hoje 17h (só antes das 17h), Amanhã 10h, Amanhã 14h, Em 3 dias e Próxima semana (segunda às 10h). A data e a hora do retorno já marcado vêm preenchidas, então salvar só a OBS não muda o horário.
  - **Venda:** Receita, Converteu e o aviso do NEO, como antes.
  - **OBS em branco mantém a OBS atual.** Texto novo substitui a anterior, que continua no Histórico.
  - **Status escolhido por engano:** clicar de novo no botão desfaz.
  - **Salvar:** "Salvar" na gaveta e **"Salvar e ir para o próximo"** na Hoje, com Ctrl+Enter. Usa as mesmas RPCs: `leads_classificar` e `leads_agendar_retorno`.
  - **Arrastar:** arrastar um cartão para outra coluna abre a ficha com o grupo daquela coluna em destaque, sem salvar nada.
  - **Sai** o retorno rápido da ficha (`kbRetornoRapido`).
- **Proteção do que foi digitado:**
  - Trocar de lead, fechar a ficha, trocar o consultor no seletor ou abrir outro lead pela busca, Agenda ou notificação **pergunta antes de descartar**, se há status escolhido ou OBS digitada sem salvar.
  - A recarga de 10 s não redesenha a ficha.
  - Flutuar e fechar a janela flutuante levam a ficha como está.
- **Hoje B:**
  - **Topo:** saudação e placar (ligações / meta, classificados hoje, retornos cumpridos, vendas no mês).
  - **Fila à esquerda:** abas Fazer agora · Livres · Alertas, com a ficha ao lado.
  - **Grupos da fila** (`kbFilaHoje`), cada lead uma vez, no primeiro grupo em que se encaixar:
    1. **Atrasados:** retorno vencido.
    2. **Agora:** pegos sem status, mais os retornos da próxima 1 h.
    3. **Mais tarde hoje.**
    4. **Nunca ligados.**
    5. **Parados há 3 dias ou mais.**
  - "Para resgatar" fica fora da Hoje.
  - **Seleção:** a fila só escolhe o primeiro lead depois que `leads_hoje` chega.
  - **"Salvar e ir para o próximo"** abre o seguinte da fila de antes. O lead salvo que não se encaixa mais sai da lista.
  - **Livres:**
    - a lista vai do mais antigo para o mais novo, com prévia sem contato;
    - "Pegar este lead" leva o lead para a fila;
    - o "Pegar o próximo livre" só aparece para quem pega.
  - **Alertas:** clicar abre o lead.
  - **Fila vazia:** "Tudo em dia", com o próximo retorno e o "Pegar o próximo livre".
  - **Gestor:** vê a fila do consultor escolhido. Com "Todos", aparece "Escolha um consultor".
  - **Sai** a Hoje da §122: cartões por etapa, "Faça agora" e "Próximo lead".
- **Outros ajustes:**
  - **Sair** limpa a ficha, a fila e o placar, para o próximo usuário na mesma aba do navegador não ver o lead de quem saiu.
  - **A notificação de lead novo** abre a aba Meus leads antes da ficha.
  - **A altura da Hoje** é medida depois do placar, então o botão de salvar cabe em 1366×768.
- **Testes:**
  - `test_meus_leads_redesign.js` é novo, com 116 verificações;
  - `test_leads_kanban.js`, `test_leads_hoje.js` e `test_leads_painel_hoje.js` foram ajustados onde o modal virou ficha e a Hoje mudou.
  - Revisão final independente: 5 problemas importantes corrigidos, todos com teste.
  - **Pendências pequenas**, no ledger do worktree:
    - "Salvando…" no botão;
    - mensagem quando `leads_hoje` falha;
    - teclado dentro da janela flutuante;
    - rótulo "Anúncio" em caixa alta na ficha de livre.
- **Publicação (28/10, 19:24, ok do Rafael):**
  - Sem mudança no banco.
  - O painel do ar era `a2e9bdaf…`, a §125, igual ao build da `oficial/main` 370c762.
  - Painel novo MD5 `c9b37188…`.
  - Backup `~/deploy_backups/painel_clientes_apex_20261028_192417_antes_meus_leads_redesign_fase1.html`.
  - Vigia aceito.
  - **Para voltar atrás:** republicar o backup.

### 126.2 Fase 2: Quadro e Lista (28/10/2026)

Plano em `docs/superpowers/plans/2026-10-28-meus-leads-redesign-fase2.md`. Sem mudança no banco.

- **Cartão do Quadro (`kbCard`)**, em 3 níveis:
  1. nome;
  2. cidade · linhas e STATUS (ponto com a cor da planilha + texto em frase normal);
  3. OBS (2 linhas), etiqueta de retorno, última ligação ("Ligou há 2 h · atendida · 1 min 35 s") e chegada ("há 4 dias", da §125).
  - **Ícone de urgência no canto**, só em lead em aberto: vermelho (retorno atrasado), verde (retorno hoje), cinza (retorno marcado), âmbar (nada agendado).
  - **Faixa vermelha à esquerda** só no que precisa de ação agora, **sempre com texto**:
    - retorno vencido ("retorno ontem · atrasado");
    - novo sem contato há 15 min ou mais ("sem contato há 40 min");
    - Sem ligação pego há mais de 1 dia ("nunca ligado · pego há 2 dias").
  - **Ligar e WhatsApp** aparecem ao passar o mouse e ficam sempre visíveis em tela de toque.
  - **Supervisor:** vê as iniciais e o primeiro nome do dono.
  - **Livre:** cidade, linhas e a idade com cor (até 5 min novo, até 15 neutro, até 30 atenção, depois atrasado), mais "Pegar" só para quem pega.
  - **Abrir a ficha:** clique ou Enter no cartão. Sai o link "Classificar/Reclassificar" do cartão.
- **Colunas:**
  - Cada uma tem marcador de cor, nome, contagem e uma frase que explica a coluna (ex.: "Classificados, mas ninguém ligou ainda", "Pela chegada do lead").
  - A coluna Livres tem fundo de tom e "Pegar próximo" no cabeçalho, só para quem pega. Esse botão pergunta antes de descartar uma OBS digitada.
  - **Convertido e Perdido começam recolhidos** numa faixa de 52 px com a contagem; o Convertido mostra também a receita. Um clique abre, "Recolher" fecha, e a escolha fica guardada no navegador (`kbColAbertas`). Coluna recolhida não monta cartões e aceita o soltar do arraste.
  - Ao arrastar um livre aparece "Solte aqui para pegar este lead" em Meus novos.
  - **Sai** a barra de atalhos das colunas (`#kbNavQuadro`). Continuam a ordem e o botão da §125 e o desempenho da §120.
- **Filtros** (Quadro e Lista), com a mesma lógica e o mesmo guardado no navegador:
  - viram botões compactos que abrem uma lista com as contagens;
  - o filtro ativo fica escuro, com o valor e um "×";
  - "Nunca ligado" é um botão direto;
  - o menu aberto não fecha quando os dados atualizam, e escolher uma opção fecha.
  - Nova escolha **Confortável/Compacto** (`kbDensidade`). O Compacto esconde cidade, OBS e última ligação no cartão e encolhe as linhas da Lista.
  - Filtro e densidade valem também ao voltar da Lista para o Quadro.
- **Lista** (a sub-aba **"Todos" passa a se chamar "Lista"**; a chave interna continua `todos`):
  - **Visões prontas com contagem:** Todos, Em aberto, Retornos, Sem ligação, Sem resposta, Convertidos e Perdidos.
  - **Tabela** de 52 px (40 no compacto), com as colunas:
    - Empresa (nome; cidade · campanha);
    - Etapa (marcador);
    - STATUS (ponto);
    - Último contato (quando; atendida e duração, ou "nunca ligado");
    - Próximo retorno (etiqueta);
    - Linhas;
    - Pego em;
    - para o supervisor, Consultor.
  - **Ligar e WhatsApp na linha** não abrem a ficha. Clicar no resto da linha abre a ficha ao lado.
  - Mantém a ordenação, as 50 linhas por página e a busca.
- **Também:** "há 1 dia" no singular (antes saía "há 1 dias").
- **Testes:**
  - `test_meus_leads_fase2.js` é novo, com 67 verificações;
  - `test_leads_kanban.js`, `test_leads_hoje.js` e `test_leads_painel_hoje.js` foram ajustados onde a marcação mudou;
  - revisão final independente: 3 problemas importantes corrigidos, mais 4 menores que entraram pelo efeito.
- **Pendências pequenas**, no ledger:
  - o cabeçalho da Lista não fica fixo;
  - o Convertido aberto alarga a coluna;
  - retorno de hoje com hora já passada fica verde no Quadro, porque `retorno_em` é só a data;
  - detalhes de acessibilidade;
  - código antigo sem uso (`kbStChip`, `.kbIcone` e o sprite).
- **Publicação (28/10, 20:17, ok do Rafael):**
  - O painel do ar era `c9b37188…`, a §126.1.
  - Painel novo MD5 `a098a4eb…`.
  - Backup `~/deploy_backups/painel_clientes_apex_20261028_201706_antes_meus_leads_redesign_fase2.html`.
  - Vigia aceito.
  - **Para voltar atrás:** republicar o backup.

### 126.3 Fase 3: Equipe e "Passar para" (29/10/2026)

- **Plano:** `docs/superpowers/plans/2026-10-28-meus-leads-redesign-fase3.md`.
- **Banco:** é a única mudança de banco do redesign, e é só leitura.

**Banco: função nova `leads_atividade_equipe2()`**
- Migration `supabase/migrations/20261028200000_leads_atividade_equipe2.sql`, aplicada em 29/10 com o ok do Rafael.
- **O que devolve:** o mesmo que a `leads_atividade_equipe()` (§122), mais:
  - **`lig_por_hora`:** 8 números, das 13h às 20h, no horário de SP. É a mesma conta de `ligacoes_manuais` por `usuario_telefonia` desde o começo do dia;
  - **`meta_dia`:** a `meta_ligacoes_dia` de `config.monitor_leads_metas`, com 80 de padrão;
  - **`pode_pegar`.**
- **Acesso:** só admin ou supervisor; `security definer`; `revoke` de public/anon e `grant` para authenticated.
- **Sem DROP:** a função antiga continua.
- **Se a nova não existir** (por exemplo, painel publicado antes do banco), o painel cai para a antiga e a Equipe abre sem o mapa por hora.
- **Conferência:** `supabase/tests/leads_atividade_equipe2_check.sql`, que termina em ROLLBACK. Rodou sem erro. Depois de aplicada, chamada como supervisor, devolveu as 11 pessoas da equipe, e a soma das horas bateu com as ligações do dia.

**Tela da Equipe (supervisor)**
- **Cinco números no topo:**
  - **ligações da equipe hoje / meta**, com barra. A meta é a `meta_dia` × consultores com telefonia. Esse número não abre lista;
  - **leads livres**, com o mais antigo. Abre o Quadro da equipe toda;
  - **pegos e sem contato;**
  - **retornos atrasados;**
  - **vendas no mês**, com a receita.

  Os três últimos abrem a lista da equipe toda, com o primeiro nome do dono em cada lead.
- **Faixa "precisa de atenção"**, uma por consultor com o semáforo vermelho:
  - **Texto:** "Lucas está há 1 h 12 min sem ligar nem escrever OBS e tem 4 leads sem contato".
  - **"Ver os leads dele"** abre a lista.
  - **"Redistribuir N"** abre a lista com os sem contato dele já selecionados.
- **Tabela por consultor:**
  - **Consultor:** iniciais, nome e "pega leads" / "só os que já tem".
  - **Agora:** semáforo escrito ("ligou há 4 min", "OBS há 9 min", "parado 38 min", "parado 1 h 12 min", "nenhuma ação ainda", "sem telefonia", "fora do expediente"). Embaixo, a atividade em texto pequeno (§122).
    - Sem telefonia, vale só a OBS.
    - Sem OBS desde as 13h, fica cinza "sem telefonia" e não entra na faixa vermelha.
  - **Ligações por hora (13h–21h):** 8 quadradinhos com intensidade, e as horas que ainda não chegaram ficam vazadas.
  - **Hoje:** ligações / meta, com barra:
    - vermelha abaixo de 30% da meta proporcional à hora;
    - verde acima de 70%;
    - neutra até as 14h, porque as ligações chegam do ProContact com até 1 h de atraso.
  - **Contagens:** Sem contato, Em andamento, Parados 3+ d, Retornos atrasados, Vendas no mês e Conversão.
    - Os números abrem a lista.
    - Os que indicam problema ficam em vermelho quando passam de 0.
    - Clicar no resto da linha leva ao Quadro daquele consultor, como antes.
  - Sai a coluna Receita da tabela; a receita está no número do topo.
- **Alertas em três blocos lado a lado:**
  - **Pegos e sem contato**, com "Passar";
  - **Retornos atrasados**, com "Abrir";
  - **Perdidos sem nenhuma ligação**, com "Abrir".

**Redistribuir em lote e menu "Passar para"**
- **Seleção:**
  - as listas da Equipe têm caixas de seleção e "Selecionar todos";
  - a seleção só guarda o que está na lista aberta;
  - a **barra escura** mostra "N leads selecionados", Limpar seleção, **Devolver aos livres** (só se todos estão sem status, a regra de hoje) e **Passar para…**;
  - "Devolver aos livres" abre o menu já marcado: nada volta sem confirmar.
- **Menu "Passar para"** (sai a janela `#kbRedOverlay` da §124):
  - **Lista:** os consultores da `leads_equipe` menos o dono, cada um com "N em andamento".
  - **Sugestão:** o de menor carga leva o selo **"menos carga"** e vem marcado.
    - Nunca é sugerido quem já é dono de um dos leads.
    - Num lote só com os donos, nada vem marcado.
  - **"Dividir igual entre os que pegam":** os leads vão, um a um, para quem estiver com menos carga naquele momento; o empate vai pela ordem do nome. Nunca devolve um lead ao próprio dono.
  - **Lead que já é de quem foi escolhido:** não é passado de novo, e o aviso conta "N já era de quem você escolheu".
  - **Posição:** o menu abre junto do botão (embaixo ou acima) e cabe na tela. O botão de confirmar fica sempre visível, acima do botão flutuante.
  - **Fechar:** Esc ou clique fora.
- **Execução:**
  - chama `leads_redistribuir` lead a lead, em sequência, com progresso ("Passando 2 de 4…");
  - no fim, avisa "4 de 4 passados";
  - **se algum falha:** o menu continua aberto só com os que falharam e o motivo de cada um, e tentar de novo não repete os que já passaram;
  - **depois:** `agAvisarMudou()` e recarga da Equipe;
  - **proteções:** dois cliques executam uma vez só; não abre outro menu no meio; sair do painel interrompe.
- **Um lead só**, pelo "⋯" da ficha (Redistribuir) e pelo "Passar" dos alertas, usa o mesmo menu. Na Hoje a ficha fica aberta; na gaveta, a gaveta fecha como antes.
- **Regras de `leads_redistribuir`:** não mudaram (§124). Só o gestor; "Devolver aos livres" só para lead sem status; o consultor precisa estar na `leads_equipe`.

**Testes e revisão**
- **Testes:**
  - `test_meus_leads_fase3.js` é novo, com 81 verificações e relógio fixo;
  - `test_leads_painel_hoje.js`, `test_leads_hoje.js`, `test_leads_kanban.js` e `test_meus_leads_redesign.js` foram ajustados onde a janela e a tabela antigas eram usadas.
- **Revisão final independente:** 1 problema grave e 5 importantes, todos corrigidos:
  - o menu abria cortado;
  - a Equipe não recarregava depois de passar;
  - a barra Hoje ficava sem cor;
  - a barra ficava vermelha na primeira hora;
  - o dono era sugerido no lote misto;
  - dava para reabrir o menu no meio da execução.

  A prévia achou mais 4, também corrigidos:
  - a tabela cortada em 1366/1440;
  - o nome quebrado no menu;
  - o texto da barra escura sumindo no hover;
  - a seleção com lead que saiu da lista.
- **Pendências pequenas, no ledger:**
  - "Pegos e sem contato" com contagens diferentes no topo e no bloco de alertas;
  - "Perdidos sem nenhuma ligação" sem "Ver os N";
  - "Selecionar todos" só marca os 50 à vista;
  - detalhes de acessibilidade (foco ao redesenhar);
  - o menu sem o "Agora com: dono · cidade" da janela antiga;
  - uma `meta_ligacoes_dia` que não seja número inteiro derruba a função nova, e o painel cai para a antiga.

**Publicação (29/10, 15:06, ok do Rafael)**
- O painel do ar era `a098a4eb…`, a §126.2; ninguém tinha publicado por fora.
- O painel novo tem MD5 `91def474…`.
- Backup: `~/deploy_backups/painel_clientes_apex_20261029_150640_antes_meus_leads_redesign_fase3.html`.
- Vigia aceito.
- **Para voltar atrás:**
  - **painel:** republicar o backup;
  - **banco:** a função nova pode ficar. Ela é só leitura e o painel antigo não a usa.

## 127. Robô ProContact: chamadas manuais de 15 em 15 minutos (28–29/10/2026)

Pedido do Rafael: as chamadas manuais chegam ao painel de 15 em 15 min, e não mais só de hora em hora. O Discador continua de hora em hora.
- **Por que não só encurtar o horário:** a rodada de hora em hora leva de 4 a 14 min (manuais do mês inteiro ~1,5 min; discador de ontem+hoje ~6 min, dos quais ~4 min só para o ProContact gerar o Excel) e regrava ~46 mil linhas por hora (upsert por id regrava a linha mesmo sem mudança). Rodar tudo a cada 15 min encostaria uma rodada na outra e multiplicaria por 4 as gravações (risco para a cota de IO do disco, ver 21/10).
- **Duas rodadas:**
  - **Completa** (job `robo-procontact-disparo`, minuto 17, §69): igual a antes = manuais do dia 1 do mês até hoje + discador (§93).
  - **Rápida** (job novo `robo-procontact-rapido`, minutos 02, 32 e 47, migration `20261028180000_robo_procontact_rapido_pgcron.sql`): dispara o workflow com `rapido=sim` → o robô puxa **só as manuais de hoje** (00:00–23:59) e **não roda o discador**.
- **Expediente:** o disparo pela API sempre chega com `FORCAR=true`, então a rodada completa roda em qualquer horário que o pg_cron mandar. A rápida **sempre** respeita seg–sáb, 07–22h (São Paulo), mesmo forçada.
- **Robô** (`rafaangelao/apex-robo-procontact`): input `rapido` (`nao`/`sim`) no workflow → `RAPIDO`; `periodoHoje()` em `src/periodo.js`; `rodaDiscador()` em `src/main.js`. Testes em `test/main.test.js` e `test/periodo.test.js`.
- **Fila:** o workflow tem `concurrency: procontact` sem cancelar a que está rodando; se uma rodada passar de 15 min, a seguinte espera.
- **Painel:** sem mudança. O aviso de "sincronização das ligações parada" (§67) olha o último `ligacoes_sync_log` ok, que agora fica a no máximo ~15 min.
- **Teste e ligação (29/10, ok do Rafael):** robô `af9d498` na main. Execução `dry` com `rapido=sim` às 15:29: exportação em 18 s (contra 64 s do mês inteiro), 161 linhas de hoje (160 válidas; o banco tinha 145, 15 a chegar), discador não rodou, ~1 min no total. Job `robo-procontact-rapido` (jobid 25) criado às ~15:35 pela migration acima.
- **Reverter:** `select cron.unschedule('robo-procontact-rapido');` (a rodada de hora em hora segue sozinha).

## 128. Meus leads: verificar o CNPJ do lead na Receita (29/10/2026)

Pedido do Rafael: um botão no lead para saber se o CNPJ está ativo ou baixado na Receita, para o consultor não gastar ligação com empresa fechada. Spec `docs/superpowers/specs/2026-10-29-verificar-cnpj-design.md`, plano `docs/superpowers/plans/2026-10-29-verificar-cnpj.md`.
- **Só quando alguém clica.** Nada roda sozinho: sem verificação automática na chegada, sem verificação em massa e sem selo nos cartões do Quadro/Lista (decisão do Rafael).
- **Onde:** na ficha do lead, logo abaixo da linha do CNPJ (bloco `#kbCnpjRec`), botão **Verificar na Receita**. Aparece só nos leads em aberto: colunas Meus novos, Sem ligação, Em andamento e Sem resposta (`kbColunaDoLead`). Não aparece em Convertido, Perdido nem Livre (no Livre o CNPJ só aparece depois de pegar).
- **Resultado:** selo verde *Ativa*, amarelo *Suspensa* ou vermelho *Baixada/Inapta/Nula*, com a hora da consulta e o link "Verificar de novo". Em Baixada/Inapta/Nula aparece o aviso "Empresa BAIXADA na Receita desde DD/MM/AAAA (motivo …). Confirme com o cliente se ele tem outro CNPJ ativo antes de seguir." e o atalho **Classificar como CNPJ INAPTO**, que só preenche o status no Classificar (quem salva é o consultor). O lead continua na fila. "CNPJ não existe na Receita: confira com o cliente" quando as duas fontes dizem que não existe. CNPJ sem 14 dígitos mostra "CNPJ inválido (N dígitos)" sem botão; dígito verificador errado mostra "CNPJ inválido."
- **Vale para o CNPJ:** o resultado fica salvo e quem abrir qualquer lead com o mesmo CNPJ já vê o selo, sem consultar de novo.
- **Quem pode verificar:** o dono do lead, o supervisor ou o admin (mesma regra da ficha).
- **Edge Function `verificar-cnpj`** (`verify_jwt = true`, `verificar.ts` com a lógica + `index.ts`): recebe `{ aba, lead_id }`, nunca o CNPJ; lê o CNPJ do lead; consulta a **BrasilAPI** e, se ela falhar (rede, 8 s, 429/5xx) ou disser 404, a **publica.cnpj.ws**. HTTP 400 das fontes = dígito errado → 422. Consulta salva há menos de 10 min volta sem consultar fora. As duas fora do ar → 503 e nada é gravado. Log só com status, fonte e situação (nunca CNPJ, razão social ou lead).
- **Tabela `cnpj_consultas`** (migration `20261029120000_cnpj_consultas.sql`, sem DROP): uma linha por CNPJ, só a última consulta (`situacao`, `situacao_desde`, `motivo`, `razao_social`, `fonte`, `consultado_em`, `consultado_por`). Só a Edge Function grava. Leitura só para admin, supervisor ou quem está na `leads_equipe` (a lista de CNPJs verificados mostra o funil de prospecção). RLS conferido com usuários simulados: consultor da equipe vê, consultor fora da equipe não vê, ninguém grava pelo painel, anônimo sem permissão.
- **Base pública:** as duas fontes leem os dados abertos da Receita, que podem estar dias ou semanas atrasados.
- **Testes:** `test_verificar_cnpj.js` (36) e `supabase/functions/verificar-cnpj/verificar.test.ts` (14, `node --test`). Revisão final independente: 3 pontos importantes corrigidos (dígito errado virava "fora do ar"; 404 de uma fonte só virava "não existe"; leitura da tabela aberta a qualquer logado).
- **Publicação (29/10, ok do Rafael):** tabela criada ~16:05; função `verificar-cnpj` versão 1; painel no ar às 16:17:52, MD5 `0d21c102…` (o do ar era `91def474…`, a §126.3), backup `~/deploy_backups/painel_clientes_apex_20261029_161752_antes_verificar_cnpj.html`, vigia aceito.
- **Ficou para depois (pequenos):** falha ao gravar no banco descarta o resultado já obtido; a resposta traz `razao_social` e `consultado_por`, que o painel não usa; CNPJ que perdeu o zero à esquerda (13 dígitos) aparece como inválido; reabrir o mesmo lead durante a consulta pode mostrar o selo antigo até reabrir.

## 129. Projeção de Ganho: ticket médio por tipo de venda e Portabilidade em andamento com 100% (30/10/2026)

Pedido do usuário: *"na projeção de ganho, coloque o ticket medio de cada produto, na tabelinha"* e *"coloque também os pedidos de portabilidade em andamento (100%) na projeção"*.

- **Portabilidade em andamento = 100%** na Projeção da esteira atual (`PROJ_FAIXAS` ganhou a faixa `portabilidade`, entre Entrega e Antifraude). Muda a decisão da §101.1, que deixava essa etapa em 0%. Vale para todas as linhas do pedido nessa etapa (portin e também a linha nova, a migração e o SVA que estiverem no mesmo pedido), em R$, linhas, cards, tabela por tipo, por etapa, por consultor e Excel. Portabilidade em Tratativa, Território, Faturamento etc. continuam em 0%.
- **A Projeção por PDU não muda:** ela só conta venda ativada (§116/§117), e portabilidade em andamento ainda não foi ativada.
- **Ticket médio:** nova coluna logo depois do tipo, nas tabelas "Projeção por tipo de venda" da esteira e do PDU, e no fim das abas "Por tipo de venda" e "Projeção por PDU" do Excel. Conta: **valor bruto (sem o peso da etapa) ÷ linhas até ontem** do tipo; na linha Total, o bruto de todos os tipos ÷ todas as linhas. Tipo sem linha mostra "—". Usa o valor cheio porque o R$ ponderado dividido pela quantidade real daria um ticket menor do que o produto vale.
- **Conferência com os dados reais (outubro até 29/10, Apex + Campinas, etapas com peso):** Portabilidade em andamento acrescenta 19 linhas e R$ 804,84 brutos (10 de portabilidade, 5 de migração, 1 linha nova e 3 SVA). Ticket médio: Linha Nova R$ 52,16 · Portabilidade R$ 46,04 · Migração R$ 51,28 · Banda Larga R$ 71,57 · Renovação R$ 39,11 · Claro Monitor R$ 5,00.
- **Código:** `PROJ_FAIXAS`, `projQuebraTipos` (guarda `bruto` e `ticket`), `projTotalTipos`, `projTiposHtml` e `gerarExcelProjecao` no dashboard embutido.
- **Testes:** `test_projecao_ganho.js` com 251 verificações (peso da portabilidade em andamento, PDU intacto, ticket por tipo e total, coluna na tela e no Excel). Suíte inteira: só as 4 falhas que já existem no `oficial/main` (`test_leads_painel_hoje`, `test_pedidos_alerta`, `test_producao_filtro_pessoas`, `test_redesign_shell`).
- **Publicado (30/10/2026, 16:23:59 SP, ok do Rafael):** antes de enviar, o painel no ar (`0d21c102…`, §128) era idêntico ao gerado do `oficial/main` 22d89b8 — nada publicado por fora. Publicado **`9662295bf76d5f633cb8cc5beba78b89`** (gerado = servidor = site, com e sem `www`).
- Backup: `~/deploy_backups/painel_clientes_apex_20261030_162356_antes_projecao_ticket_portabilidade.html` (MD5 `0d21c102…`).
- **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. Não há mudança de banco nem de função.

## 130. Meus leads: telefone na Lista, pronto para copiar (30/10/2026)

Pedido do Rafael: na sub-aba **Lista** de Meus leads, mostrar o telefone do lead já pronto para copiar, sem o "P:55", para o consultor não precisar abrir a ficha.

- **Coluna nova "Telefone"** logo depois de Empresa. Para o supervisor, ela fica depois de Consultor. Mostra só DDD + número: tira tudo que não é dígito e o 55 do país, com a mesma regra do Copiar da ficha (`kbTelCopiar`).
- **Clicar no número copia** para a área de transferência e avisa "Número … copiado.". Não abre a ficha e não registra contato, porque copiar não é ligar. Lead sem telefone mostra "—". A coluna ordena pelo número.
- Mostra o mesmo telefone que os botões Ligar/WhatsApp da linha já usavam, sem dado novo nem mudança de banco.
- **Código:** `KB_TODOS_COLUNAS` (+ `telefone`), `kbValorOrdem`, `kbCelulaTabela` (botão `.kbTelCel` com `data-kb-copiar-tel`) e o clique em `#kbTodos`.
- **Testes:** `test_meus_leads_fase2.js` com 70 verificações (coluna, "P:55" limpo, sem telefone, copiar sem abrir a ficha). Suíte inteira: só as falhas que já existem no `oficial/main`: `test_leads_painel_hoje`, `test_producao_filtro_pessoas` e `test_redesign_shell`, mais as que dependem de `docx`/`exceljs`.
- **Publicado (30/10/2026, 17:09:21 SP, ok do Rafael):** antes de enviar, o painel no ar (`9662295b…`, §129) era idêntico ao gerado do `oficial/main` 6c3a400, sem nada publicado por fora. Publicado **`6255d88d7b33d1bd6171f24a341d2874`** (gerado = servidor = site, com e sem `www`).
- Backup: `~/deploy_backups/painel_clientes_apex_20261030_170921_antes_lista_telefone.html` (MD5 `9662295b…`).
- **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`.

## 131. Meus leads: botão de enviar do "Passar para" fora da tela; Bianca pega leads (03/11/2026)

Pedido do Rafael: tirar do Lucas o acesso de pegar leads e dar para a Bia Bovo, e arrumar o "Redistribuir" da ficha, em que *"consigo selecionar para onde eu quero colocar mas não consigo enviar"* (*"por ter muitos consultores, quando abro, a tela come a parte do botão"*).

- **Causa:** sem botão de referência, o menu "Passar para" (§126.3) abria fixo a 30% do topo da tela. Isso acontece quando ele vem da ficha em gaveta, no Quadro e na Lista. Com os 11 consultores, o rodapé com o botão de enviar ficava abaixo da borda: em 1440×900 terminava em 955 px. Pela Equipe e pela Hoje o menu já se posicionava pela altura (`kbPassarPosicao`) e funcionava. Banco e `leads_redistribuir` estavam certos: testados como admin numa transação desfeita.
- **Correção:** em `kbPassarAbrir`, o caminho sem âncora agora centraliza o menu pela altura medida: `top = max(8, (altura da janela − altura do menu) / 2)`. Junto com o `max-height` e o rodapé fixo que já existiam, o botão sempre fica visível. "Devolver aos livres" estava no mesmo menu e voltou junto.
- **Conferência:** simulador de supervisor com o painel do ar, testado no Quadro, na Lista e na Hoje, em 1440×900, 1366×650 e 1280×600. O botão ficou visível e clicável em todos, e a chamada `leads_redistribuir` saiu certa (passar e devolver). Testes: `test_leads_kanban` (79), `test_meus_leads_redesign` (116), `test_meus_leads_fase2` (70) e `test_meus_leads_fase3` (81), sem falhas.
- **Equipe de leads (banco, 03/11):** `leads_equipe.pode_pegar` = false no Lucas (id 9) e true na Bianca (id 12). Os leads que o Lucas já tem continuam com ele. A Bianca também entrou no semáforo da Equipe (`monitorar` = true, `desde` = 03/11), e o Lucas continua lá. Pegam agora: Caio, Luria, Mariana e Bianca.
- **Publicado (03/11/2026, 17:55:14 SP, ok do Rafael):** antes de enviar, o painel no ar (`6255d88d…`, §130) era idêntico ao gerado do `oficial/main` c54d258. Publicado **`fb13a91702e2dc6c119a9de7b861732c`**.
- Backup: `~/deploy_backups/painel_clientes_apex_20261103_175514_antes_passar_menu_altura.html` (MD5 `6255d88d…`).
- **Reverter:** copiar o backup de volta para `domains/apexsmart.com.br/public_html/painel_clientes_apex.html`. A troca Lucas/Bianca se desfaz no `leads_equipe`.

## 132. Meus leads: bloquear todos de pegar leads e escolher quem pega (03/11/2026)

Pedido do Rafael: *"um botão na aba meus leads, que bloqueie todos de pegarem leads, para aumentar o meu controle, e também uma função que eu consiga permitir quem pega lead e quem não pega"*. Quem usa: admin e supervisor.

- **Faixa "Pegar leads" no topo da Equipe:** "Liberado" (diz quantos consultores pegam) com o botão **Bloquear todos**. Bloqueado, a faixa fica vermelha, mostra quem bloqueou e há quanto tempo, e o botão vira **Liberar**. Um clique muda, sem janela de confirmação, e desfazer é outro clique.
- **Chave "Pega leads" em cada consultor** (tabela da Equipe), no lugar do texto "pega leads" / "só os que já tem". Ela grava `leads_equipe.pode_pegar` e não abre a lista do consultor. Os leads que a pessoa já tem continuam com ela. A v1 da função da Equipe não traz `pode_pegar`, e nesse caso a chave não aparece.
- **O bloqueio é separado da lista:** fica na chave `config.leads_pegar_bloqueado` (`{"bloqueado", "por", "em"}`) e não mexe no `pode_pegar`. Ao liberar, volta a valer a mesma lista.
- **Com o bloqueio ligado:**
  - **Consultor:** some o "Pegar" (cartão, "Pegar próximo", "Pegar o próximo livre", arrastar dos Livres) e aparece o aviso "Pegar leads está pausado pelo supervisor". Os Livres continuam visíveis, com a legenda "Pegar está pausado pelo supervisor", e o alerta de lead novo para.
  - **Atraso:** o painel aberto recebe o bloqueio e a liberação em até 1 min (volta de 60 s), sem F5.
  - **Banco:** o `leads_pegar` recusa com "pegar leads está pausado pelo supervisor", e isso vale até para aba aberta com o painel antigo. A mensagem aparece no aviso.
  - **Gestor:** redistribuir e devolver aos Livres (`leads_redistribuir`) continuam funcionando.
- **Banco (migration `20261103180000_leads_pegar_bloqueio`, sem DROP):**
  - `leads_pegar_bloqueado()`;
  - `leads_pegar_bloquear(p_bloqueado)`, só admin/supervisor, devolve o JSON gravado;
  - `leads_definir_pode_pegar(p_profile, p_pode)`, só admin/supervisor, com erro se o consultor estiver fora da equipe de leads;
  - `leads_pegar` igual à §122, mais a trava.

  As funções novas não ficam acessíveis para anon. Conferência: `supabase/tests/leads_pegar_bloqueio_check.sql`, com 9 cenários numa transação desfeita, todos ok.
- **Código:** `kbBloqueioDe`, `kbPegarBloqueado`, `kbCarregarBloqueio`, `kbPodePegar`/`kbVeLivres`, `kbFaixaPegarHtml`, `kbChavePegaHtml`, `kbPegarBloquear`, `kbDefinirPodePegar`, `#kbPausaAviso` e CSS `.kbEqPegar`/`.kbPegaChave` (só variáveis).
- **Testes:**
  - `test_leads_bloqueio.js`: 31 verificações.
  - `test_meus_leads_fase3.js`: a verificação do texto "pega leads" virou a da chave.
  - Kanban, redesign e fase2 sem falhas.
  - Suíte inteira: só as falhas que já existem no `oficial/main` (`test_leads_painel_hoje`, `test_producao_filtro_pessoas`, `test_redesign_shell`, as que dependem de `exceljs`/`docx` e a instável `test_conversao_vendas`).
- **Publicado (03/11/2026, 18:59:09 SP, ok do Rafael):** banco aplicado antes, começando liberado. Antes de enviar, o painel no ar (`fb13a917…`, §131) era idêntico ao `oficial/main` 377aff8. Publicado **`b2a11f74dd22580212c5e966989a595d`** (gerado = servidor = site, com e sem `www`).
- Backup: `~/deploy_backups/painel_clientes_apex_20261103_185909_antes_leads_bloqueio.html` (MD5 `fb13a917…`).
- **Reverter:**
  - **Painel:** copiar o backup de volta.
  - **Banco:** basta deixar `leads_pegar_bloqueado` em `{"bloqueado":false}`. As funções podem ficar, porque o painel antigo não as usa.

## 133. Meus leads: Livres na Equipe com seleção em lote (03/11/2026)

Pedido do Rafael: *"adicione uma função que eu consiga selecionar/redistribuir vários leads de uma vez"*. Ele escolheu fazer isso nos Livres, dentro da aba Equipe. Contexto: em 03/11, 29 leads entraram atrasados de uma vez (a guia de novembro se chamava "... - NOV" e a planilha-espelho não a reconhecia) e só dava para passar um por um. Quem usa: admin e supervisor.

- **Número "leads livres" no topo da Equipe:** abre a lista **Livres** na própria Equipe, com o mais antigo primeiro e "chegou há …" em cada lead. Antes, esse número levava ao Quadro, e esse atalho saiu. A coluna Livres continua no Quadro.
- **Na lista:** a mesma seleção em lote da §126.3, com caixinha, **Selecionar todos**, "Passar" em cada linha e a barra **Passar para…**. Dá para escolher uma pessoa ou **Dividir igual entre os que pegam**.
- **"Devolver aos livres" não aparece quando todos os selecionados já são livres:** some da barra e do menu.
- **Bloqueio da §132 ligado:** continua funcionando, porque o gestor pode passar leads.
- **Banco:** sem mudança. O `leads_redistribuir` já aceitava lead livre: grava dono e `pego_em`, registra "redistribuir" no histórico e põe o lead na fila da planilha.
- **Código:** `kbListaDoCartao('livres')`, filtro da lista em `kbRenderEquipe`, `KB_EQ_TITULOS.livres`, clique em `[data-kb-eqk]`, `todosSemStatus` e `kbPassarDesenhar` (sem `__livres` quando só há livres).
- **Testes:**
  - `test_meus_leads_fase3.js`: 86 verificações, 5 delas novas.
  - Suíte inteira: só as mesmas 8 falhas que já existem no `oficial/main` db3e5b7, conferidas lado a lado. A `test_leads_painel_hoje` falha igual nas duas versões.
- **Publicado (03/11/2026, 18:00:31 SP, ok do Rafael):** antes de enviar, o painel no ar (`b2a11f74…`, §132) era idêntico ao `oficial/main` db3e5b7. O MD5 do ar foi conferido no mesmo comando do envio. Publicado **`78c640b1c7a8f680df751c0fe3aa0def`** (gerado = servidor = site, com e sem `www`).
- Backup: `~/deploy_backups/painel_clientes_apex_20261103_180031_antes_133_livres_lote.html` (MD5 `b2a11f74…`).
- **Reverter:** copiar o backup de volta.
- **Guia do mês da planilha:** o título precisa ter "CLARO B2B" e o mês **por extenso** (ex.: `LEADS CLARO B2B APEX - DEZEMBRO`). Com abreviação, a planilha-espelho não acha a guia: os leads novos não entram no painel e a escrita na planilha fica parada (aviso em `config.leads_espelho_aviso`, erro em `leads_espelho.ultimo_erro`).

## 134. Base de Mailing: pedido grande parava na fase 2; REMOVIDOS não é mais baixado (04/11/2026)

- **O que aconteceu (Guilherme, 04/11 12:15):** pedido "QUALITY-A-MA-1-CLARO" (Claro, risco Alto/Muito alto, telefone 1, ativas, sem óbito), com **349.349 linhas** na contagem exata, o que dá 4 arquivos. Saíram 240.136 linhas, todas nunca extraídas (fase 1). As 109.213 restantes já tinham sido extraídas em 22/10 (fase 2). A primeira chamada da fase 2 passou de 150 s e voltou **504** (12:24). O painel tratou como erro e baixou o que tinha: a parte 3 incompleta (26.349 depois das removidas) e o REMOVIDOS. Pareciam "3 arquivos + removidos", mas não era o REMOVIDOS contado como base.
- **Causa:** a janela da fase 2 lia 250 mil entradas do índice `linha_prioridade`. A `mailing.linha` não passa por vacuum desde 21/10 (1,26 mi linhas mortas), então o *index only scan* buscava cada linha na tabela: **92 s só a janela** (EXPLAIN de 04/11, 250.000 heap fetches). Somado ao trecho, estourou o limite.
- **Correção:** `TRECHO_USADAS` passou de 250 mil para **50 mil** (`consulta.ts`). Cada chamada da fase 2 lê ~1/5 e o painel repete as chamadas, como já fazia. Função `mailing-api` **v14**.
- **REMOVIDOS (pedido do Rafael: "removidos não baixam"):** a exportação e o cartão "Limpar arquivo já gerado" não baixam mais o arquivo REMOVIDOS. As removidas (NeoSales e telefone repetido) continuam fora do arquivo, continuam completadas com outras linhas e continuam contadas no aviso e no histórico (`removidos_neo`/`removidos_repetidos`). O cartão de limpar baixa só os `_LIMPO`. `mbMontarRemovidos` ficou só para os testes.
- **Testes:** `test_mailing.js` 197 ok, `test_mailing_sql.js` 132 ok, `consulta.test.ts` 39 ok.
- **Publicado (04/11/2026, 14:29 SP, ok do Rafael; o backup tem 17:29 porque o Hostinger está em UTC):** antes de enviar, o ar (`78c640b1…`, §133) era idêntico ao `oficial/main` e910935. O MD5 do ar foi conferido no mesmo comando do envio. Publicado **`65832fcd01471f7dc23447f3199b262a`**. Backup: `~/deploy_backups/painel_clientes_apex_20261104_172924_antes_mailing_fase2.html`.
- **Pendente:** um `vacuum (analyze) mailing.linha` fora do expediente deixaria a fase 2 bem mais rápida (escrita pesada no banco; só com ok).
- **Para completar o pedido do Guilherme:** pedido novo com o mesmo filtro e quantidade **109.213**. A fase 1 lê a base inteira sem achar nada novo (alguns minutos) e a fase 2 entrega as linhas de 22/10. Pedir mais que isso traz de volta as linhas já baixadas em 04/11.

### 134.1. Extração não para mais por lentidão: limite por chamada, repetição automática e limpeza da tabela (04/11/2026)

- **Pedido do Rafael:** "faça o que você vai ter certeza que vai resolver o erro".
- **Função (`mailing-api` v15):** cada chamada de `extrairTrecho` cabe em **110 s** (`LIMITE_TRECHO_MS`). Antes de cada comando, o `statement_timeout` recebe o que sobra do prazo. Antes eram 100 s por comando, e dois comandos lentos passavam dos 150 s do gateway (504 sem resposta). Agora o banco desiste antes e desfaz a transação inteira, então nenhuma linha fica marcada como extraída sem ir para o arquivo. A função responde 504 "demorou demais".
- **Painel (`mbChamarRepetindo`):** uma chamada `extrair` que falha por tempo, servidor (5xx) ou rede é repetida no mesmo trecho até **3 vezes**, esperando 5, 15 e 30 s (`MB_REPETIR_ESPERAS`). A tela mostra "A base demorou para responder. Tentando de novo (1 de 3)…". Erro de pedido (400/403) não é repetido. Parar interrompe a espera. Se as 3 repetições falharem, o pedido para como antes: avisa e baixa o que já saiu.
- **Limpeza da tabela:** a `mailing.linha` não passava por autovacuum desde 21/10, porque o padrão só limpa com 20% de linhas mortas (~2,4 mi). O job `pg_cron` **`mailing-linha-autovacuum-ajuste`** (id 26, 21:00 SP de 04/11) roda `alter table mailing.linha set (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_threshold = 10000)` e se remove. Daí em diante o banco limpa sozinho a cada ~133 mil linhas mortas. Isso deixa o índice de uso respondendo sem ler a tabela.
- **Testes:** `test_mailing.js` 203 ok (6 novos: repete o mesmo trecho e completa, desiste depois de 3, não repete 400), `test_mailing_sql.js` 132 ok, `consulta.test.ts` + `api.test.ts` 58 ok.
- **Publicado (04/11/2026, 14:55 SP, ok do Rafael):** antes de enviar, o ar (`65832fcd…`, §134) era idêntico ao `oficial/main`. O MD5 do ar foi conferido no mesmo comando do envio. Publicado **`71fde41621a68361edb8051901368195`**. Backup: `~/deploy_backups/painel_clientes_apex_20261104_175529_antes_134_1_repeticao.html` (hora do Hostinger, que está em UTC).

## 135. Meus leads: placar do dia e relatório do consultor na Equipe (04/11/2026)

Pedido do Rafael (03/11): *"no final do dia, na aba equipe, quando eu clicar em algum dos consultores, me gerar um relatório de como aquele consultor agiu aquele dia, quantos leads pegou, quantas vendas, quantas ligações e etc"*, mais um **placar do dia**. Quem vê: só admin e supervisor, na Equipe. Fica na tela, sem PDF. Spec: `docs/superpowers/specs/2026-11-03-equipe-placar-relatorio-dia-design.md`. Plano: `docs/superpowers/plans/2026-11-03-equipe-placar-relatorio-dia.md`.

- **Seletor Dia / Mês** acima da tabela de consultores:
  - **Mês:** a tabela de sempre. A Equipe abre nele da primeira vez, e a última escolha fica salva no navegador.
  - **Dia:** campo de data, que começa em hoje e vai de 01/09/2026 até hoje. Só a data de hoje se atualiza sozinha.
  - **Datas digitadas:** a tela espera 400 ms depois da última tecla. Data inválida ou fora do intervalo volta para hoje.
- **Placar do dia:** uma linha por consultor, na ordem de mais vendas, depois mais ligações atendidas, depois nome. Colunas:
  - posição;
  - pegos + recebidos;
  - ligações / atendidas e WhatsApp;
  - minutos falados;
  - **1ª ligação**: mediana do tempo entre pegar o lead e o primeiro contato (ligação para o telefone do lead ou clique em WhatsApp/Ligar);
  - sem ligar;
  - classificados / OBS;
  - retornos feitos / atrasados;
  - vendas;
  - receita;
  - jornada (primeira e última atividade).

  Avisos: hoje, "ligações chegam do ProContact de hora em hora"; antes de 27/10, "pegos, classificados e vendas só existem a partir de 27/10/2026".
- **Relatório:** clicar no consultor abre, abaixo da tabela:
  - cartões com média da equipe e ▲▼ (verde quando é melhor);
  - **Ritmo:** ligações por hora, das 13h às 20h;
  - **Parado:** intervalos de mais de 30 min sem ligação, clique, pegar ou classificar, das 13h às 21h, seg–sex. Hoje, o trecho entre a última atividade e agora **não** conta, porque as ligações chegam com até 1 h de atraso;
  - **Leads do dia:** pegou ou recebeu de quem, 1º contato, ligações, status e venda. Clicar abre a ficha;
  - **Perdidos no dia;**
  - **Ficou para trás (agora):** retornos atrasados **de lead** e leads sem contato.

  Botão Fechar. Abrir a lista de um número fecha o relatório, e vice-versa. Clique rápido em dois consultores ou troca rápida de data não deixa números de outro consultor ou de outro dia na tela.
- **Regras:**
  - **Venda:** o lead começou o dia sem venda na 1ª classificação daquele consultor e terminou com venda na última classificação do lead no dia, feita por qualquer pessoa. Se o supervisor desmarca, não conta.
  - **Receita:** a da última classificação.
  - **Retornos do placar:** contam toda a agenda do consultor, inclusive o Caderno.
  - **Média da equipe:** só entre quem teve atividade no dia.
- **Banco:** migration `20261103210000_leads_dia.sql`, aplicada em 04/11 ~16:06 SP com ok do Rafael, por `execute_sql` em begin/commit. Não altera função existente. Funções:
  - `leads_dia_leads(p_dia)`: interna, fechada até para authenticated;
  - `leads_dia_equipe(p_dia)`: o placar;
  - `leads_dia_consultor(p_dono, p_dia)`: o relatório, em jsonb.

  Todas são `security definer`, só admin/supervisor (42501), com "data no futuro" (22023) e sem acesso para anon. O placar real leva **27 ms**.
- **Conferência:** `supabase/tests/leads_dia_check.sql`, com usuários fictícios, desfeita no fim.
  - **Rodada com o SQL antigo:** falhou nos casos que a revisão apontou (venda desmarcada por outro, retorno do Caderno nas pendências, parado em aberto hoje).
  - **Rodada com o SQL corrigido:** 18/18 ok. Conferi que nada persistiu.
- **Usuário de telefonia:** Gabriel = `apex.gabriels` e Vitoria = `apex.vitorib` estavam vazios em `leads_equipe`, e as ligações deles não apareciam nem na Equipe. Gravados em 04/11 16:27 com ok do Rafael.
- **Código:**
  - funções puras: `kbFmtMin`, `kbHoraSP`, `kbDiaBR`, `kbSetaMedia`, `kbAvisoDiaHtml`, `kbTabelaDiaHtml`, `kbRelatorioHtml`;
  - estado e carga: `kbCarregarDia`, `kbEquipeModo`, `kbEquipeTrocarDia`, `kbCarregarRelatorio`, `kbAbrirRelatorio`, `KB_DIA_MIN`;
  - CSS `.kbDia*` e `.kbRel*`, só com variáveis.
- **Testes:**
  - `test_leads_dia.js`: 53 ok;
  - fase3 86, bloqueio 31, fase2 70, kanban 79;
  - suíte inteira: só as 8 falhas que já existem no `oficial/main`.
  - Uma revisão independente do branch achou 5 pontos importantes (corrida de data, campo de data por tecla, dia passado recarregando, pendências do Caderno, conferência que não rodava), mais "parado" falso hoje e venda desmarcada por outro. Todos foram corrigidos com teste que falhou antes.
- **Ficou para depois (menores):**
  - feriado conta como dia útil nos "parados";
  - consultor sem telefonia mostra 0 em vez de "—";
  - sair não limpa o estado do relatório;
  - médias com ponto;
  - a função recalcula partes do placar;
  - a conferência copia o corpo da migration;
  - "de" e "para" saem em formatos de nome diferentes.
- **Publicado (04/11/2026, 16:27 SP, ok do Rafael):** antes de enviar, o ar (`71fde416…`, §134.1) era idêntico ao `oficial/main`. O MD5 do ar foi conferido no mesmo comando do envio. Publicado **`11a0774f1a5d380324484949d5d3890b`** (gerado = servidor = site, com e sem `www`).
- Backup: `~/deploy_backups/painel_clientes_apex_20261104_162742_antes_135_placar_dia.html` (MD5 `71fde416…`).
- **Reverter:**
  - **Painel:** copiar o backup de volta.
  - **Banco:** as funções podem ficar, porque o painel antigo não as usa.
- **Observação de 04/11:** nenhuma ligação manual foi importada desde 03/11 15:17 SP. Por isso o placar de hoje mostra 0 ligações para todos. É um problema do robô ProContact, fora desta seção.

## 136. Verificar CNPJ: base pública mensal e link para o comprovante da Receita (04/11/2026)

Pedido do Rafael: um lead aparecia como *Inapta desde 2022* no painel, mas estava **ativo** no site da Receita.
- **Causa:** o código da §128 estava certo. As fontes grátis leem os **dados abertos da Receita**, que saem uma vez por mês. Em 04/11 sete fontes deram a mesma resposta para o CNPJ do caso: BrasilAPI, publica.cnpj.ws, MinhaReceita, OpenCNPJ, ReceitaWS, CNPJá aberta e a usada no painel. O último retrato era de ~10/10/2026, então empresa regularizada depois disso (caso típico: MEI inapto por falta de declarações que entrega as declarações) continua Inapta até a próxima carga. Por isso "Verificar de novo" não resolve.
- **Painel (só `_template.html`, sem mudar a Edge Function nem o banco):**
  - Depois que existe uma consulta, ao lado do selo aparece o link **Conferir no site da Receita** (`KB_CNPJ_RECEITA_URL`, comprovante oficial `Cnpjreva_Solicitacao.asp?cnpj=<14 dígitos>`). Ele abre em nova aba e copia o CNPJ para colar lá, já que a página da Receita tem captcha e pode não vir preenchida.
  - O aviso de Baixada/Inapta/Nula agora diz que a base pública é atualizada só uma vez por mês e que a empresa pode já ter se regularizado: confira no site da Receita. Se continuar assim, confirme com o cliente se ele tem outro CNPJ. O atalho *Classificar como CNPJ INAPTO* continua igual.
- **Testes:** `test_verificar_cnpj.js` com 39 (3 novos para o link). As 8 falhas da suíte já existiam na oficial/main.
- **Publicação (04/11 19:36, ok do Rafael):** o do ar era `11a0774f…` (igual à oficial/main). Novo MD5 `b2b8f849…`. Backup `~/deploy_backups/painel_clientes_apex_20261104_193659_antes_cnpj_base_receita.html`.
- **Próximo passo (escolhido pelo Rafael, "os dois"):** API **paga** com a situação na hora (CNPJá com consulta online, ou SERPRO) como primeira fonte em `FONTES` de `verificar.ts`, com as grátis de reserva. A chave fica como segredo da Edge Function e nunca vai para o repositório. Depende de o Rafael criar a conta.
- **Reverter:** copiar o backup de volta.

## 137. Leads da Meta direto no painel: webhook da agência (`leads-meta`) (04–05/11/2026)

- **Pedido (04/11, Rafael):** tirar a planilha da entrada dos leads. O lead do formulário da Meta cai direto no painel.
- **Mudança de 05/11:** a agência (Connect Max) não libera acesso à Página/BM (contrato). Em vez de buscarmos na Graph API, **a agência envia cada lead por webhook** (em até 1–2 min do cadastro).
- **Endpoint:** `POST https://mdgfboijyqfkggcrhptn.supabase.co/functions/v1/leads-meta`, `Authorization: Bearer <token>`, corpo = 1 lead (ou lista) no formato nativo da Meta (`id`, `created_time`, campos de anúncio, `form_id`, `form_name`, `is_organic`, `platform`, `field_data[{name, values}]`). Sem bloqueio por IP.
- **Token:** no Vault (`leads_webhook_token`; cópia local em `apex-segredos/leads_webhook_token.txt`). A RPC `leads_meta_token_confere` compara o hash SHA-256. Trocar o token: `select vault.update_secret(id, '<novo>') from vault.secrets where name = 'leads_webhook_token';` e mandar o novo à agência.
- **Respostas:** 200 gravado (reenvio do mesmo id também 200, sem duplicar) · 400 JSON/lead inválido · 401 token · 405 não-POST · 413 corpo > 1 MB · 503 desligado · 500 falha nossa. Tudo que não é 200 a agência deve reenviar.
- **Conversão:** formato da planilha (`l:`/`ag:`/`as:`/`c:`/`f:`, `p:` no telefone, `CREATED`); hora aceita ISO, `+0000` ou segundos/ms. Grava pela `leads_entrada2(p_leads, p_espelho, p_origem)`; a `leads_entrada(jsonb)` da planilha chama a 2 com `(true, 'planilha')`.
- **Modos (`config.leads_meta.modo`):** `desligado` (503) · `ensaio` (recebe e registra, **não grava** em leads) · `paralelo` (grava sem pôr na fila da planilha; a integração antiga continua escrevendo a linha) · `principal` (grava e põe na fila; só depois de a agência desligar a gravação na planilha).
- **Registro:** `leads_webhook_log` (um por lead recebido, sem dado pessoal; RLS sem policy) e `config.leads_meta_status` (`ultimo_recebido_em`, `recebidos`, `ultimo_erro`, `campos_desconhecidos`). Colunas novas em leads: `origem_entrada` e `meta_visto_em`.
- **Aviso ao gestor** (Meus leads; `kbCarregarAviso`, teste `test_leads_meta_aviso.js`; RPC `leads_meta_aviso`, entra como md5 na `leads_kanban_versao`): envio recusado nas últimas 24 h · no paralelo, lead que chegou pela planilha e não pelo webhook (15 min de folga) · no principal, nenhum lead há mais de `alerta_horas` (4) entre 9h e 20h · campo novo no envio (24 h).
- **Trocar de modo:** `update config set valor = jsonb_set(valor::jsonb, '{modo}', '"paralelo"')::text where chave = 'leads_meta';` (no paralelo, gravar também `paralelo_desde`). Relatório: `supabase/tests/leads_meta_paralelo.sql`.
- **No ar (05/11):** migration aplicada e conferida (`leads_meta_check.sql`: OK 1–12), Edge Function `leads-meta` v1 (verify_jwt=false), modo **ensaio**. Painel **publicado 05/11 14:14** (ok do Rafael): o do ar era `b2b8f849…` (igual à oficial/main), novo MD5 `3dbc6d36…`, backup `~/deploy_backups/painel_clientes_apex_20261105_141427_antes_leads_meta_webhook.html`.
- **06/11 — modo `principal` (decisão do Rafael, sem passar pelo paralelo):** a agência mandou 2 testes às 10h16 (200, ensaio; nenhum campo desconhecido; o lead real já existia pela planilha). O webhook passou a gravar e pôr na fila do espelho. **Correção da agência (06/11):** a integração deles LÊ a planilha (aba de entrada, alimentada pela Meta) e envia ao webhook — a planilha continua no caminho e eles a mantêm como backup. Hoje o lead chega por dois caminhos (webhook + nossa leitura da aba de entrada pela `planilha-espelho`); o id da Meta impede duplicar. Decisão pendente para 09/11: manter nossa leitura da entrada como reserva (recomendado) e/ou desligar a cópia na guia do mês (espelho). Não reenviar os leads de novembro (já estão no painel). CNPJ pode vir com ou sem pontuação (o painel guarda como veio; o Verificar CNPJ usa só os dígitos). Rede de segurança: aviso ao gestor se nenhum lead chegar em 4 h entre 9h e 20h.
- **Reverter:** `modo = desligado` (a planilha segue sozinha). Tudo: `supabase/rollback/20261104200000_leads_meta_rollback.sql` + apagar a função.
- **Spec/plano:** `docs/superpowers/specs/2026-11-04-leads-meta-entrada-design.md` (adendo de 05/11), `docs/superpowers/plans/2026-11-04-leads-meta-entrada.md` (versão Graph API, substituída pelo adendo).

## 138. Conversão dos leads em Meus leads + perfil Agência; fim da aba Digital (05/11/2026)

Pedido do Rafael (04/11): com a planilha saindo (§137), a agência de marketing, os supervisores e os admins precisam ver a conversão mês a mês, por consultor (leads, convertidos, taxa, receita). Tudo que é de lead vai para **Meus leads**; a aba **Digital** some. Entrega em 3 fases: **§138.1** Conversão + perfil Agência · **§138.2** Monitoramento Leads entra em Meus leads (reservada) · **§138.3** sai a Digital, sem apagar nada no banco (reservada).

### 138.1 Sub-aba Conversão e perfil Agência (05/11/2026)

- **Tela (Meus leads → Conversão, visual da §126):** cartões dos meses no topo (o mês conta pela **guia** do lead, como na planilha; o mês atual de SP leva "em andamento"; o **Repique** vem num cartão separado no fim, "recontato"); 4 números do mês (Leads, Convertidos, Taxa = convertidos ÷ leads, Receita = soma de RECEITA com CONVERTEU = sim, com ticket médio); comparação com o mês anterior só em mês fechado; ranking por receita, taxa verde na média do mês ou acima, vermelha abaixo de 80% da média, neutra com menos de 10 leads ("poucos leads"); linha "Ainda sem consultor"; aviso só para gestor "N convertidos sem receita · ver na Lista" (abre Lista → Convertidos com o filtro do mês).
- **Quem vê:** admin, agência, supervisor e consultor da Apex (o consultor vê a equipe toda, decisão do Rafael). Consultor fora da equipe de leads vê Meus leads só com a Conversão. Campinas não vê.
- **Banco:** `conversao_resumo()` (security definer, só somas por guia e consultor; nada de cliente, telefone, e-mail, CNPJ ou id de lead) e `meu_perfil()`. Migrations `20261105120000_conversao_resumo.sql` e `20261105120100_perfil_agencia.sql`.
- **Perfil Agência negado por padrão no próprio Postgres:** `profiles.role` aceita `agencia`; papel de banco `agencia` (nologin, noinherit) que só executa `meu_perfil` e `conversao_resumo`; as funções nossas deixaram de ser executáveis pelo `PUBLIC` (anon/authenticated/service_role ganharam execute explícito, nada mudou para eles) e o privilégio padrão **global** do `postgres` não dá mais execute ao `PUBLIC` em função nova; **gancho de token** `public.apex_token_hook` carimba `role = agencia` no JWT de quem tem esse perfil (lê `profiles` como `supabase_auth_admin` pela policy `profiles_select_token_hook`, `using (true)` literal de propósito). Admin edita/remove perfis `agencia` (`profiles_update`/`profiles_delete`).
- **Trava de cargo aplicada junto** (`20261009210000_profiles_trava_role.sql`, que existia desde 09/10 mas nunca tinha ido ao banco): só admin muda `role`. Fechou o furo em que um consultor conseguia virar admin pela API.
- **Painel:** a agência entra lendo o perfil pela `meu_perfil()`, vê só Meus leads → Conversão (subtítulo "Resultado das campanhas, mês a mês") e nenhum outro carregador roda. Sem o gancho ligado (token sem `role = agencia`) o painel **desconecta** a agência ("O acesso da agência ainda não foi liberado"). Ao sair, o menu volta inteiro (`agSair`). Usuários: opção "Agência" só para admin.
- **Edge Functions:** `quick-api` v20 (admin cria `agencia`), `reset-password` v20 (admin redefine a senha da agência), `caderno-ia` v13 (recusa a agência pelo perfil do banco e pelo token). As duas primeiras entraram no repositório (`supabase/functions/quick-api`, `supabase/functions/reset-password`). `mailing-api`, `verificar-cnpj` já só aceitam gestor/dono; `send-email-lote` só envia com a configuração de e-mail do próprio usuário.
- **Conferências (rodam e desfazem tudo):** `supabase/tests/conversao_resumo_check.sql` (OK: 5 guias batem com `leads`) e `supabase/tests/agencia_acesso_check.sql` (OK: 10 acessos negados, nada em `public` legível pela agência, função nova nasce fechada, gancho só muda a agência, anon/authenticated intactos).
- **Testes:** `test_conversao_leads.js` (68), `supabase/functions/caderno-ia/ia.test.ts` (11). As 8 falhas da suíte já existiam na oficial/main (exceljs/docx ausentes, testes de data).
- **Publicação (05/11 19:57, ok do Rafael):** o do ar era `3dbc6d36…` (igual à oficial/main). Novo MD5 `e8b47af8…`. Backup `~/deploy_backups/painel_clientes_apex_20261105_195743_antes_conversao_agencia.html`. Vigia aceito.
- **Liberação (05/11, Rafael):** gancho ligado em Supabase → Authentication → **Hooks (Beta)** (`/dashboard/project/<ref>/auth/hooks`) → Customize Access Token → `public.apex_token_hook`; os logins seguiram com 200. Login da agência criado e testado: só Meus leads → Conversão, e no console `sb.from('clientes').select()` volta **403 `permission denied for table clientes`** (negado pelo Postgres).
- **Pendências registradas:** 12 funções `security definer` ainda executáveis pelo `anon` (sem login) — revisar à parte; o perfil `agencia` pode aparecer em listas do admin que leem todos os perfis (vínculo NEO, metas, discador); botão "Meu perfil" visível para a agência.
- **Reverter:** desligar o gancho (volta atrás imediato da segurança) e copiar o backup do painel. Papel e funções podem ficar sem efeito.
- **Spec/plano:** `docs/superpowers/specs/2026-11-05-conversao-leads-design.md`, `docs/superpowers/plans/2026-11-05-conversao-leads-fase1.md`.

## 139. Agência vê cada lead e se a Apex converteu (Meus leads → Lista só leitura) (06/11/2026)

Pedido da agência, repassado pelo Rafael: "precisamos ter visão de cada lead e os status se a APEX converteu ou não, para mensurarmos como está o tráfego". Decisões do Rafael: a agência vê **tudo menos as anotações** dos consultores e vê **todos** os leads (inclusive os que ninguém pegou e os do Repique).

- **Tela:** a agência passa a ter duas abas em Meus leads, **Lista** e **Conversão**, e continua abrindo na Conversão. A Lista é **só leitura**: clicar na linha não abre a ficha e não há Ligar/WhatsApp (o número pode ser copiado). As colunas são: Empresa (com cidade e campanha), Chegou em, Consultor, Etapa, STATUS, Receita, Telefone, Último contato e Linhas. Ela tem as mesmas visões prontas, filtros (Mês, Campanha, Formulário, Cidade, Tipo, Linhas…), busca e ordenação da Lista da equipe. O lead livre aparece como **"Sem consultor"**. A receita só aparece em lead convertido. Busca global, resumo e filtros de gestor ficam escondidos para a agência. Na Conversão, a agência ganha o link "Ver os N leads de <mês>, um a um", que abre a Lista já filtrada naquele mês, na visão Todos.
- **Banco:** função nova `leads_agencia()` (security definer). Só admin e agência podem chamá-la; consultor, supervisor e usuário sem perfil recebem 42501. O execute é dado a `authenticated`, ao papel `agencia` e a `service_role`; `anon` e `PUBLIC` ficam de fora. Ela devolve **todos** os leads não apagados, com contato (telefone, e-mail, CNPJ), ligações (quantidade, primeira e última) e campanha/formulário. Ficam de fora as **anotações (`obs`)** e os dados da produção do NEO. A regra é a mesma da Conversão: consultor = nome da planilha ou o dono do lead; convertido = `converteu` (a etapa vira "convertido" quando `converteu` é sim). Assim a Lista e os cartões da Conversão batem guia por guia. A Lista do admin e da equipe continua na `leads_kanban3`, sem mudança. Migration: `20261106120000_leads_agencia.sql`.
- **Ao sair**, os leads carregados pela agência são apagados da memória e da tabela (`agSair`).
- **Conferência** `supabase/tests/leads_agencia_check.sql` (roda e desfaz tudo). Em 06/11 deu OK: 2.576 leads (493 convertidos, 427 Repique, 2 sem consultor), guias iguais às da Conversão, consultor e usuário sem perfil recusados, anon sem acesso, ~1,8 s.
- **Testes:** `test_agencia_lista.js` (28); `test_conversao_leads.js` (68) segue passando. As 8 falhas da suíte são as mesmas da oficial/main.
- **Banco (06/11, ok do Rafael):** `leads_agencia()` aplicada. Execute para `authenticated`, `agencia` e `service_role`; `anon` sem acesso.
- **Publicação (06/11 16:30, ok do Rafael):** o painel no ar era `e8b47af8…` (igual à oficial/main). Novo MD5 `4b64381d…`. Backup `~/deploy_backups/painel_clientes_apex_20261106_163033_antes_agencia_lista.html`.
- **Reverter:** copiar o backup do painel. A função pode ficar no banco, porque só a agência e o admin a chamam.

## 140. Meus leads: Lista filtra por etapa do Quadro e venda exige receita (06/11/2026)

Pedido do Rafael: "os consultores precisam conseguir filtrar os leads na lista de cada etapa do quadro" e "o consultor só consegue marcar como venda quando ele colocar a receita". Antes, a conferência de 06/11 achou 14 vendas de outubro/novembro com receita zero.

- **Lista:** visões novas **Meus novos** e **Em andamento**. As antigas continuam, e a ordem segue as colunas do Quadro: Todos · Em aberto · Retornos · Sem ligação · Meus novos · Em andamento · Sem resposta · Convertidos · Perdidos. Em andamento não inclui os "Sem ligação", igual ao Quadro. **Livres não entra:** a Lista (`leads_kanban3` com `p_todos`) só traz lead com dono.
- **Venda só com receita (tela):** com status do grupo convertido ("PEDIDO CONCLUIDO (VENDA)"), o campo vira "Receita (R$) — obrigatória". Vazio ou zero não salva: aparece "Para marcar como venda, informe a receita (R$)." e o cursor vai para o campo (`kbValidar`/`kbSalvarClassificacao`). Arrastar para Convertido abre a ficha, então passa pela mesma regra.
- **Venda só com receita (banco):** `leads_classificar` recusa (22023, "informe a receita da venda") quando o grupo é convertido ou `p_converteu` = sim e a receita é nula ou ≤ 0. Assim a aba antiga, sem F5, também não grava venda sem valor. Migration `20261106180000_leads_receita_obrigatoria.sql` (`create or replace`, sem DROP, igual à versão anterior + a checagem). As vendas antigas sem receita só são cobradas quando o lead é salvo de novo.
- **Testes:** `test_leads_kanban.js` (84) e `test_meus_leads_fase2.js` (72), com os casos novos; `supabase/tests/leads_kanban_check.sql` ganhou venda sem receita (nula e zero). `test_leads_painel_hoje.js` tem 1 falha ("coluna zerada mostra 0") que já existia na oficial/main (depende da data).
- **Banco (06/11 17:54, ok do Rafael):** função aplicada; execute para `authenticated` e sem `anon`. Teste no banco (desfeito): venda sem receita recusada, com R$ 54,99 aceita.
- **Publicação (06/11 17:55, ok do Rafael):** o painel no ar era `4b64381d…` (igual à oficial/main). Novo MD5 `84baee55…`. Backup `~/deploy_backups/painel_clientes_apex_20261106_175525_antes_lista_etapas_receita.html`.
- **Reverter:** copiar o backup do painel e reaplicar `leads_classificar` sem o bloco "informe a receita da venda". Os dois juntos: só o painel antigo, com a trava no banco, mostra "Não foi possível salvar agora" ao salvar venda sem receita.

## 141. Painel usa a largura toda da tela em todas as abas (07/11/2026)

Pedido do Rafael, de home office: "o layout está desregulado para o meu monitor [...] não é só a aba dos meus leads, é em todas as abas do painel". Em monitor largo, o conteúdo parava em 1200px (teto do "layout centralizado" de 30/09) e sobrava uma faixa vazia à direita. No Quadro de Meus leads, a coluna "Sem resposta" ficava cortada.

- **Mudança:** `main{max-width:1200px}` e `.pageHead{max-width:1200px}` viraram `max-width:none` no `_template.html`. Cores, fontes, menu e espaçamentos não mudaram. Em tela de até ~1200px de área útil, nada muda. `main.mainWide` (Dashboard de Produção) continua no código, mas ficou redundante.
- **Testes:** só CSS. A rodada de `run_tests.sh` passou de 5 min sem terminar e foi parada; os testes não cobrem largura.
- **Publicação (07/11 08:51, ok do Rafael):** o painel no ar era `84baee55…` (igual à oficial/main 8d0d6de). Novo MD5 `b0b48242…`. Backup `~/deploy_backups/painel_clientes_apex_20261107_085146_antes_largura_total.html`.
- **Reverter:** copiar o backup ou voltar os dois `max-width` para `1200px`.

## 142. Meus leads: Conferir com NEO (07/11/2026)

Pedido do Rafael: "arrumar o painel dos leads, mandando para cada consultor organizar [...] quais leads são vendas mas não estão no NEO ou vice-versa, quais já foram perdidos e ainda estão em andamento no NEO". Cruzamento de 07/11: cerca de 290 leads divergentes, quase todos com dono, a maioria "venda no painel" com o pedido perdido ou sem pedido no NEO.

- **Onde:** Meus leads → Lista → última visão, **"Conferir com NEO"**. Só carrega quando é clicada (a Lista de sempre não fica mais pesada). Depois de classificar um lead pela ficha, ela atualiza junto. A agência não vê.
- **Regra do cruzamento:** lead ↔ pedido pelo CNPJ (só dígitos, 11 ou mais), valendo o **pedido mais recente** do CNPJ (`atualizacao`, depois `cadastro`). NEO ganho = Concluído, Entrega, Faturamento, Portabilidade em andamento, Validação eSIM (igual à `reconciliacao_neocrm`); NEO perdido = PERDID/DEVOLVID/CANCELAD (igual à `leads_kanban3`); o resto é andamento. Painel: venda = `converteu`; aberto = categoria sem_contato/andamento; perdido = categoria perdido. Repique fica fora.
- **Os 7 tipos** (um por lead, nesta ordem): venda × NEO perdido; venda × sem pedido (inclui lead sem CNPJ); perdido × NEO ganho; perdido × NEO andamento; aberto × NEO ganho; aberto × NEO perdido; venda marcada com status que não é de venda. "Venda × NEO andamento" **não** entra (é o caminho normal).
- **Quem vê:** o consultor vê só os leads dele; admin/supervisor veem todos (incluindo sem consultor), com um resumo por consultor em botões que filtram e a coluna Consultor. O seletor de consultor do topo também vale.
- **"Está certo":** quando o painel está certo (pedido com outro CNPJ, venda refeita), o consultor marca com um motivo (mínimo 3 letras) e o lead sai da lista. A marca vale só para a mesma situação (tipo + nº do pedido + etapa); se o NEO mudar, o lead volta. O gestor vê os marcados, com motivo, quem e quando, em "Marcados como certo". Consultor só marca lead dele.
- **Banco:** migration `20261107120000_leads_conferir_neo.sql` (sem DROP): tabela `leads_neo_ok` (RLS sem policy, só via função), `leads_neo_grupo(etapa)` e `leads_neo_tipo(converteu, categoria, grupo)` (puras), `leads_conferir_neo(p_dono)` e `leads_neo_marcar_ok(aba, id, motivo)` (secdef; fora de PUBLIC/anon; execute para `authenticated`).
- **Testes:** `test_leads_conferir_neo.js` (43) e `test_meus_leads_fase2.js` (72, com a visão nova); conferência `supabase/tests/leads_conferir_neo_check.sql` (desfaz tudo).
- **Banco (07/11 ~10:30, ok do Rafael):** conferência passou (288 divergências, 40 sem consultor; consultor de teste vê só as 66 dele; Está certo marca e volta quando o NEO muda; 255 ms) e a migration foi aplicada.
- **Publicação (07/11 10:33, ok do Rafael):** o painel no ar era `b0b48242…` (igual à oficial/main 1f1dd35). Novo MD5 `f3383e15…`. Backup `~/deploy_backups/painel_clientes_apex_20261107_103350_antes_conferir_neo.html`.
- **Reverter:** copiar o backup do painel. As funções e a tabela novas podem ficar (nada mais as usa).
- **Leads sem consultor (07/11, ok do Rafael):** os 39 divergentes sem dono (eram de quem ficou fora da equipe na virada de 27/10) ganharam dono pelo nome da planilha: Rafael 33 + Danilo 5 (sem login no painel) → Rafael (`rafael santiago`); Isa 1 → Isabelly. Só `dono_id` (sem `pego_em`, sem planilha: `leads` não tem gatilho). A conferência ficou sem o grupo "Sem consultor".

## §143 Aba Renovação: a carteira do time de renovação no painel (07/11/2026)

Pedido do Rafael: o time de renovação (vende só para quem já é cliente Claro) trabalhava numa planilha do Google
(1.242 CNPJs aptos de 24/09, 414 por consultor). Tudo da planilha vem para o painel, com regras que a planilha não tinha.
Spec: `docs/superpowers/specs/2026-11-07-renovacao-aba-design.md`. Entrega em 2 fases.

### §143.1 Fase 1 — Carteira, Retornos, Resumo, Redistribuir e Importar

- **Quem vê:** quem tem `profiles.equipe = 'renovacao'` (o admin marca na aba Consultores, coluna "Renovação") e
  admin/supervisor da Apex. O consultor vê e edita só a carteira dele; supervisor e admin veem tudo e redistribuem;
  só admin importa. Agência e os demais não veem nada (RLS).
- **Status:** 1-Não contatado · 2-Tentativa s/ retorno · 3-Contato efetivo · 4-Proposta enviada · 5-Em negociação ·
  6-Renovado · 7-Perdido. Canal: WhatsApp, Ligação, E-mail, Visita. Motivo da perda: Preço, Foi p/ concorrente,
  Sem interesse, Insatisfeito c/ Claro, Empresa fechada/baixada, Contato inválido, Outro.
- **Regras no banco** (`renovacao_carteira_validar`): Perdido exige motivo; Renovado exige linhas renovadas (≥ 1);
  ao sair do status 1 a data do contato é preenchida com o dia (SP); consultor não muda consultor, dados da Claro
  nem `a_completar`. Toda mudança de status ou de consultor vai para `renovacao_historico`.
- **Legado da planilha:** perdido sem motivo e renovado sem linhas entram "a completar" (filtro Pendências); a regra
  passa a valer na próxima mudança de status, e a pendência some quando o registro fica válido.
- **Resumo** (view `renovacao_resumo`, mesmas fórmulas da planilha): contatados = status ≥ 2; contato efetivo+ = 3 a 6;
  propostas+ = 4 a 6; % conversão = renovados / efetivo+; retornos atrasados = retorno antes de hoje e status ≠ 6/7.
  Só conta quem está na base.
- **Importar base** (admin, Resumo → Importar base): lê o .xlsx no navegador. Junta por CNPJ: novo entra; existente só
  tem os dados da Claro atualizados; quem sumiu do arquivo fica "fora da base" (não é apagado). Atendimento, consultor e
  origem nunca são sobrescritos. A planilha do time (abas dos consultores com "STATUS ▼") também traz o atendimento,
  ligando cada aba ao login pelo primeiro nome. Lotes de 200; se parar no meio, importar o mesmo arquivo de novo.
- **Ficha:** WhatsApp/Ligar, atendimento, dados da Claro agrupados (Contrato e linhas, Empresa, Contatos, Concorrência,
  Fixa e cabeamento, Tudo) e histórico.
- Banco: migrations `20261107150000_renovacao_carteira.sql` e `20261107150100_renovacao_importar.sql`; conferência
  `supabase/tests/renovacao_check.sql`. Testes JS: `test_renovacao_*.js`.
- **No ar (09/11/2026, ok do Rafael):** banco aplicado (migrations 150000 e 150100; funções de trigger sem execução pela API),
  conferência `renovacao_check.sql` passou no banco real; Bruno, Fabiana e Silvana marcados com `equipe = renovacao`;
  painel publicado às 16:07 (MD5 `ce27b883…`, junto com a §144.1 do mailing que estava no ar como `13a5a85a…`).
  Backup: `~/deploy_backups/painel_clientes_apex_20261109_190722_antes_renovacao.html` (hora do servidor, UTC).
  Virada feita em 09/11: Rafael importou a planilha; o Resumo bateu número a número (única diferença: retorno marcado
  para o próprio dia não conta como atrasado no painel).


### §143.2 Fase 2 — Kanban, proposta ligada à carteira e uma aba só

- **Kanban** (subaba): colunas 3-Contato efetivo · 4-Proposta enviada · 5-Em negociação · 6-Renovado · 7-Perdido; arrastar
  muda o status (6/7 abrem a janela do fechamento); cartão com linhas, valor da proposta mais nova e dias no status
  (`renovacao_carteira.status_desde`).
- **Gerar proposta** (ficha e cartão): abre o gerador com a linha de `clientes` do CNPJ (ou, se faltar, com os dados da
  Claro) e liga a proposta ao cliente (`propostas.carteira_id`). Ao gerar, cliente em 1–3 vai para 4-Proposta enviada.
  A ficha lista as propostas ligadas (valor atual → proposto, data, estágio) e reabre no gerador.
- **Estágio da proposta ligada = status da carteira** (1–4 proposta enviada, 5 negociação, 6 ganho, 7 perdido), calculado no
  banco (`propostas_estagio_da_carteira`); mudar o status empurra as propostas abertas, com histórico e motivo da perda
  (`renovacao_carteira_sync_propostas`). Fechadas não reabrem. Nunca há caminho proposta → carteira.
- **Funil antigo:** cartão ligado tem selo "Renovação", não arrasta e oferece "Abrir na Renovação".
- **Proposta e fatura** (subaba): o mesmo formulário da aba Proposta (os nós são movidos entre a aba e a subaba).
- **Time de renovação** (consultor com equipe renovação): Busca, Proposta, Funil e Agenda saem do menu; "Ver funil
  completo" leva ao Kanban. Admin e supervisor continuam vendo tudo.
- Banco: migration `20261109150000_renovacao_fase2.sql` (liga as propostas antigas pelo CNPJ ao aplicar); conferência
  `supabase/tests/renovacao_fase2_check.sql`.
- **No ar (09/11/2026, ok do Rafael):** banco aplicado (13 propostas ligadas — só renovação, aberta e do dono do cliente;
  `status_desde` = data do contato para os contatados sem histórico); conferência passou no banco real. Painel publicado às
  20:50 (MD5 `3de18eb1…`, junto com a §145 que estava no ar como `c30a8541…`). Backup:
  `~/deploy_backups/painel_clientes_apex_20261109_235026_antes_renovacao_fase2.html` (hora do servidor, UTC).
- **Ajustes de 13/11 (pendências da revisão):** cartão do Kanban com a última proposta **aberta** (renovado/perdido: a mais
  nova); consultor **vê** (só leitura) a proposta gerada por admin/supervisor para cliente dele (policy
  `propostas_select_carteira`, migration `20261113120000`); histórico do funil grava o estágio que o banco calculou;
  histórico da ficha com nome de quem mexeu (consultor vê "Supervisão" para quem não é do time); proposta **fechada**
  reaberta pela ficha vira proposta nova; Redistribuir guarda o destino, "selecionar todos" pega o filtro inteiro e só
  passa o que está no filtro; erro de valor negativo diz o campo; filtro de **DDD** na Carteira.
  No ar em 13/11 14:43 (policy aplicada com ok do Rafael; painel `5ff89ec5…`, junto com a §149.3 que estava no ar como
  `53963b73…`; backup `~/deploy_backups/painel_clientes_apex_20261113_174342_antes_renovacao_ajustes.html`, hora UTC).

## 144. Base de Mailing: fase 2 da extração anda de novo e NEO da Apex e da Eagle separados (09/11/2026)

Pedidos do Rafael: "coloca separado apex e eagle, para escolhermos qual selecionar na hora da extração" e "deu erro novamente na extração com mais de 100 mil linhas [...] arrume isso de vez. e teste".

- **O que aconteceu (09/11, Guilherme, ICP-1-CLARO-MIGRACAO-E2, 334.540 linhas):** a fase 1 (nunca extraídos) entregou 189.490 linhas em 2 arquivos e acabou às 09:10. Na fase 2 (já usados há mais tempo, §102.10) o painel fez **28.067 chamadas** em 3 h (até 12:11), todas vazias e iguais — a tela parou em "Conferindo os números já usados… 185.556".
- **Causa:** o cursor da fase 2 (`ultima_extracao` com microssegundos, devolvido em texto) voltava ao banco como `$n::timestamptz`. O postgres.js da Edge Function, ao ver esse tipo, converte a string em `Date` do JavaScript e **corta os microssegundos**. Uma extração grava o mesmo `now()` em até 100 mil linhas; o cursor truncado ficava antes do próprio grupo e a janela seguinte recomeçava no mesmo lugar, para sempre. Reproduzido em leitura com o mesmo driver; com psycopg o mesmo SQL andava.
- **Correção na função (`mailing-api` v16):** cursor como `$n::text::timestamptz` (janela e trecho), como o `tid` já fazia. Ação nova **`agora`**: o início do pedido (`extraida_antes_de`) é a hora do banco, não a do PC — o PC do Guilherme estava ~2 s adiantado e as linhas do 1º trecho do próprio pedido voltariam na fase 2.
- **Painel:** pede `agora` antes de extrair (sem ela, não começa); se a fase 2 devolver o mesmo trecho que recebeu, para e avisa "A extração parou de avançar na base", baixando o que já saiu. **Cruzar com o NEO** virou duas caixas, **Apex** e **Eagle** (marcadas), na exportação (`mbNeoApex`/`mbNeoEagle`) e no cartão Limpar (`mbLimparApex`/`mbLimparEagle`); filtra pela `origem` da lista (`Apex`, `Eagle`, `Apex + Eagle`, §108). Nenhuma marcada = não cruza (na limpeza, avisa).
- **Teste com a base real (só leitura, SQL real, mesmo driver, filtro do Guilherme):** fase 2 em 12 janelas, até 28 s por chamada (limite 110 s), ~4 min; 143.823 linhas + as 189.490 da fase 1 = 333.313 (contagem: 334.540). Testes: função 59, `test_mailing.js` 215. Na suíte, 7 testes falham igual na oficial limpa (não são do mailing).
- **Publicação (09/11 ~15:00, ok do Rafael):** função v16 (conferida byte a byte com o repositório). Painel no ar era `f3383e15…` (= oficial/main e1973af); novo MD5 `16519f92…`. Backup `~/deploy_backups/painel_clientes_apex_20261109_180039_antes_mailing_144.html` (hora do servidor em UTC).
- **Reverter:** copiar o backup do painel. A função v16 serve também o painel antigo (só ganhou a ação `agora`).
- **Teste real (09/11 15:19–15:25, ok do Rafael):** login angelao, carga TESTE-144, 1.000 linhas com o filtro do Guilherme. Fase 1 leu a base inteira (14 chamadas, até 50 s, nenhuma linha nova — já tinham saído de manhã); a fase 2 entregou 1.000 e, com 4 tiradas pelo NEO, seguiu de um cursor **dentro** do grupo 2026-10-22 14:27:54.528653 (sorteio 68542532 → 68672276) — o caso que travava. 21 chamadas, todas 200; 1.000 telefones distintos; arquivo apagado.

### 144.1 Revisão (09/11/2026)

- **O 2º arquivo do Guilherme nunca foi baixado:** depois das 3 h girando, a aba foi fechada (~12:11) sem `fechar_parte`; as 88.102 linhas da parte 2 ficaram marcadas sem virar arquivo. Recuperado fora do painel (só leitura): cada trecho grava um `now()` próprio, então as linhas da parte 2 são as de `ultima_extracao` entre 12:04:54 e 12:11 UTC; mesma limpeza do painel (NEO Apex + Eagle, repetidos contando o 1º arquivo — os 1.362 repetidos da parte 1 bateram exatos). Junto, as 1.004 do TESTE-144. Arquivo `…_parte2de4.csv` com 86.552 linhas (20 colunas, Windows-1252), entregue ao Rafael.
- **Aviso ao fechar a aba:** exportando, o navegador pergunta antes de fechar/recarregar (`beforeunload`).
- **Trava mais forte:** a posição tem de avançar — fase 1, página maior (ou a mesma só se saiu linha); fase 2, cursor depois do anterior em microssegundos (`mbCursorDepois`/`mbTrechoAvancou`). Antes só pegava "voltou igual".
- **UF "EX"** (exterior) vinha nas opções e a função recusava (400): aceita (`mailing-api` v17).
- **Mesma classe de erro em outros lugares:** só existia no cursor (já corrigido). Datas (`::date`) e o início do pedido (milissegundos) passam pelo postgres.js sem perda (testado). O porte "NAO INFORMADO" aparece no filtro mas nenhuma empresa tem esse porte (sempre zero) — ficou.
- **Publicação (09/11 ~15:47, ok do Rafael):** função v17 (conferida com o repositório). Painel no ar era `16519f92…`; novo MD5 `13a5a85a…`. Backup `~/deploy_backups/painel_clientes_apex_20261109_184719_antes_mailing_144_revisao.html`. Testes: função 60, `test_mailing.js` 220.

## 145. Gerar Proposta: planos Claro pós do book de novembro e Claro Monitor incluso no valor (09/11/2026)

Pedido do Rafael: "adicione os planos que estão na página 42 [...] de incremento e renovação portabilidade na aba gerar propostas, e coloque TODOS os planos pós com 5 reais a mais, que já vem o claro monitor".

- **Fonte:** PME Book Clareando Novembro/2026 V1. A pág. 42 é só a capa do Claro pós; a tabela é a **pág. 44** ("Portfólio disponível para Aquisição, Incremento e Renovação"). Ela lista o Claro monitor em todos os planos.
- **Planos novos (Black Friday, Nacional, incremento e renovação):** 20GB (2GB + 18GB bônus) R$34,99 (`p44-20`) e 80GB (25GB + 55GB bônus) R$54,99 (`p44-80`). 30/70/100/150GB já estavam com o mesmo preço. 12GB e 40GB **continuam** (escolha do Rafael).
- **+R$5 do Claro Monitor em todo plano Claro pós:** `OFFERS_MOBILE_BOOK` guarda o preço do book; `OFFERS_MOBILE` soma `CLARO_MONITOR_INCLUSO` (5) em todos (nacionais, regional 15GB, Pág. 60 e Portabilidade). Os combos de convergência (`CONVERGENCIA_OFERTAS_BOOK` → `CONVERGENCIA_OFERTAS`) também sobem R$5, para manter combo = fibra + plano. Ex.: 20GB vai para R$39,99 na proposta; 150GB, R$154,99.
- **Monitor avulso removido** (para não cobrar duas vezes): saem o botão "+ Adicionar Claro Monitor" da proposta, o interruptor de Claro Monitor da Analisar Fatura e o item de R$5 do catálogo/sugestões do modo manual. A categoria "Claro Monitor" do modo manual continua (texto livre, ex.: Monitor Avançado). Proposta antiga salva com o item `monitor` ainda abre e soma como antes.
- **Documento (Word/PDF):** o selo de benefício "Claro Monitor" aparece sempre que a proposta tem plano móvel (antes, só com o avulso).
- **Efeito colateral esperado:** a sugestão da Analisar Fatura passa a escolher o 20GB onde antes escolhia 25GB (ex.: linha de 14GB fora da regional), por ser mais barato e cobrir o consumo. Proposta salva reabre com o preço novo do plano (o catálogo é lido pelo id).
- **Testes:** `test_analisar_fatura.js`, `test_outras_ofertas.js` e `test_proposta_manual.js` atualizados para a regra nova. Suíte: 85 passam; 5 falham igual na oficial limpa (conversão, leads hoje, pedidos alerta, filtro pessoas, redesign shell); 3 pulados.
- **Publicação (09/11 16:57, ok do Rafael):** painel no ar era `ce27b883…` (= oficial/main 85a4487); novo MD5 `c30a8541…`. Backup `~/deploy_backups/painel_clientes_apex_20261109_195659_antes_planos_pos_145.html` (hora do servidor em UTC).
- **Reverter:** copiar o backup do painel.

## 146. Distribuição automática de leads por conversão + velocidade (09–10/11/2026)

Pedido do Rafael: o lead vai sozinho para um consultor, com preferência para quem converte mais **e** para quem liga
ou tabula rápido ("se liga nos primeiros 5 minutos, recebe o próximo"). Todo mundo do grupo recebe, uns mais e outros
menos, e a preferência muda sozinha com o desempenho. Spec: `docs/superpowers/specs/2026-11-09-leads-distribuicao-automatica-design.md`;
plano: `docs/superpowers/plans/2026-11-09-leads-distribuicao-automatica.md`. Entrega em 2 fases.

- **Modos** (`config.leads_distribuicao.modo`, faixa "Distribuição" na Equipe): **Manual** (como antes: cada um pega nos
  Livres), **Sombra** (o motor só anota em `leads_dist_sombra` para quem mandaria cada lead; ninguém recebe sozinho) e
  **Automático** (o lead cai com dono). O "Pegar" nos Livres continua valendo em todos. "Bloquear todos" (§132) para o motor.
- **Grupo:** `leads_equipe.pode_pegar`. **Na vez:** painel aberto (aviso a cada 1 min, `leads_presenca`; some depois de
  3 min), sem Pausa (60 min, volta sozinha), dentro do expediente (seg–sex 13h–21h SP, editável) e **sem lead pendente**
  (recebido há menos de 15 min, sem clique nem tabulação).
- **Nota:** 50% conversão (leads pegos entre 16 e 2 dias atrás, peso 1,0 → 0,5 do mais novo ao mais velho, puxada para a
  média do time com 10 leads de peso) + 50% velocidade (últimos 10 leads recebidos: atendidos em até 5 min, puxada para a
  média com 3). **Fatia** do dia entre os que abriram o painel hoje: proporcional à nota, piso 15% e teto 40% (com 2 pessoas
  divide igual).
- **Motor** (`leads_distribuir`, um por vez com trava): o lead vai para quem está mais atrasado na própria fatia hoje
  (empate: quem recebeu há mais tempo). Ninguém na vez ou fora do expediente → fica nos Livres e numa fila; o tick tenta de
  minuto em minuto (lead mais novo primeiro).
- **Atendeu:** clique em Ligar (`registrar_contato_lead` 'ligar' → gatilho em `leads_contatos`) ou tabulação (gatilho em
  `leads.classificado_em`) dão crédito na hora; o tick confirma pelo ProContact (ligação para o telefone do lead pelo usuário
  de telefonia do consultor até 20 min depois). Sem ligação → "clicou e não ligou" na Equipe. Robô parado há 30 min: não
  confirma nada e avisa. 24 h sem decisão: conta como atendido.
- **Devolução (só Automático):** 15 min sem clique nem tabulação → o lead volta e vai na hora para o próximo da vez (nunca
  para quem perdeu); depois de 2 devoluções fica nos Livres e aparece como aviso.
- **Passar para / Devolver aos Livres** (gestor): fecha a entrega e não entra na nota nem nos recebidos.
- **Histórico:** o motor grava `redistribuir` e a devolução automática grava `devolver`, ambos com `por` nulo e
  `depois.auto = true` (a restrição de ação da tabela não tem ações novas). Ver pendência sobre `leads_dia` abaixo.
- **Banco:** migrations `20261109120000_leads_dist_base.sql`, `…120100_leads_dist_notas.sql`, `…120200_leads_dist_motor.sql`,
  `…120300_leads_dist_tick.sql` (reescreve `leads_entrada2`, `leads_pegar` e `leads_redistribuir` só acrescentando os ganchos),
  `…120400_leads_dist_painel.sql` (`leads_dist_equipe`, `leads_dist_config`) e `…120500_leads_dist_cron.sql` (job
  `leads-dist-tick`, `* * * * *`). Conferências `supabase/tests/leads_dist_*_check.sql` (montar com
  `supabase/tests/leads_dist_montar.py`; tudo desfeito). Teste do painel: `test_leads_distribuicao.js`.
- **Voltar atrás:** Manual na Equipe (efeito imediato). Para desligar de vez: `select cron.unschedule('leads-dist-tick');`.

### 146.1 Banco + Sombra + Equipe (10/11/2026)

- Equipe ganha a faixa **Distribuição** (Manual / Sombra; Automático desabilitado até a §146.2), Ajustes (peso, piso, teto,
  prazos) e a tabela por consultor (agora, fatia, recebidos, rápidos x de 10, conversão 14 d, devolvidos, clicou e não ligou,
  sombra "teria × recebeu"). Consultor: nada muda na tela (o painel só manda a presença).
- Revisão final (opus): corrigidos fila perdida quando o motor falha, sombra contando as próprias escolhas (relatório
  comparável), sombra sem fila infinita, troca de modo fecha a fila antiga (Livres antigos não vão para o motor), telefonia
  vazia ou com espaço, clique registrado em dobro e ajuste vazio virando 0.
- **No ar (10/11/2026, ok do Rafael):** banco aplicado (migrations 120000–120500, modo manual, job `leads-dist-tick`);
  conferências passaram no banco real. Painel publicado às 16:21 (MD5 `d5e48c95…`; antes `3de18eb1…` = oficial 759a400).
  Backup: `~/deploy_backups/painel_clientes_apex_20261110_192150_antes_distribuicao.html` (hora do servidor, UTC).
- **Pendências para a §146.2:** tela do consultor (Sua vez, Pausa, cronômetro, seus números, "por que foi para ele");
  `leads_dia` filtrar `por is not null` antes de ligar o Automático; menores adiados no ledger
  `.superpowers/sdd/2026-11-09-leads-distribuicao-automatica/progress.md`.

### 146.2 Consultor + Automático liberado (11/11/2026)

- **Faixa "Sua vez"** (aba Hoje, só consultor do grupo): no Automático mostra o estado (Na vez / Aguardando você ligar /
  Em pausa até HH:MM / Fora do painel / Fora do horário), botão **Pausa/Voltar** (60 min), o lead recebido com **cronômetro**
  ("3:48 para ligar" → "atrasado 2 min · volta aos Livres em 8 min") e Abrir, e os números dele (Rápidos x de 10 ·
  Conversão 14 dias · Hoje n de ~m). Em Manual/Sombra só Rápidos e Conversão. Nada de colega na faixa.
- **Aviso de lead recebido:** a presença passou a cada 20 s e devolve a entrega aberta; som + notificação + aviso uma vez
  por lead (guardado na aba: F5 não repete; outro usuário na mesma aba é avisado). Lead que some depois do prazo:
  "voltou aos Livres". Sair limpa a faixa.
- **Linha do tempo:** "Distribuído automaticamente para X" e "Voltou aos Livres (sem contato no prazo)"; para o gestor, o
  motivo ("fatia 32%, … · fora da vez: …"). Junta o evento "Trocou o CNPJ" da §147.
- **Fim do expediente:** o motor não entrega nos últimos 15 min + 2 (o lead fica para o dia seguinte) e a devolução só roda
  no expediente.
- **"Bloquear todos" (§132):** para o Automático; a **Sombra continua anotando** (decisão do Rafael, 11/11 — a Isabelly
  distribuía na mão com o bloqueio ligado e a Sombra ficou sem dados).
- **`leads_dia` não mudou:** entrega automática conta como "recebeu"; devolução automática, como "perdidos" para Livres.
- **Equipe:** botão **Automático** liberado, com confirmação mostrando os prazos. O modo é escolha do Rafael (ficou em Sombra).
- Banco: migration `20261110120000_leads_dist_consultor.sql` (`leads_dist_entrega_aberta`, `leads_presenca_ping` v2,
  `leads_dist_meu`, `leads_dist_motivo_texto`, `leads_distribuir`, `leads_dist_tick`, `leads_ficha_detalhes`); conferência
  `supabase/tests/leads_dist_consultor_check.sql`. Testes: `test_leads_dist_consultor.js`, `test_leads_distribuicao.js`.
- **Banco no ar (11/11, ok do Rafael):** migration aplicada; conferência passou no banco real.
- **Painel no ar (11/11 15:06, ok do Rafael):** MD5 `2b8f2fed…` (antes `20acda74…` = oficial 25f5e6a, §147 junta). Backup:
  `~/deploy_backups/painel_clientes_apex_20261111_180622_antes_distribuicao_consultor.html` (hora do servidor, UTC).
  Suíte: 91 passam; as falhas são as antigas (+ `test_leads_followups.js`, instável na suíte, 24/24 isolado 3×).

### 146.3 Quem tem lead em "Meus novos" não recebe (11/11/2026)

- Pedido do Rafael: "o lead novo não pode cair para quem ainda tem lead para tratar, na etapa Meus novos".
- Quem tem qualquer lead com dono e **sem status** (categoria `sem_contato`, a coluna "Meus novos" do Quadro; apagados não
  contam) fica **fora da vez** — aparece como "Aguardando você ligar" (consultor) / "Aguardando ligar" (Equipe). Sai da trava
  ao **tabular** (clicar em Ligar não basta). Se todos tiverem Meus novos, o lead fica na fila/Livres e o motor tenta de
  minuto em minuto. Vale também para a Sombra.
- Banco: migration `20261111120000_leads_dist_meus_novos.sql` (`leads_dist_escolher`, `leads_dist_meu`, `leads_dist_equipe`);
  conferência `supabase/tests/leads_dist_meus_novos_check.sql`. Painel sem mudança (reusa o estado "pendente").
- **No ar (11/11 ~16:30, ok do Rafael):** aplicado; conferência passou. Na hora: Caio e Bianca fora da vez (Meus novos),
  Luria e Mariana na vez.

### 146.4 Limite de 2 leads em "Meus novos" (12/11/2026)

- Problema (12/11 14:13): com a §146.3 (qualquer lead em Meus novos tira da vez) a fila travou em 22 leads — todos tinham
  ao menos 1 lead sem status (Caio 5, Bianca 5, Luria 1, Mariana 1).
- Pedido do Rafael: "aplica o limite de até 2 em meus novos". O consultor recebe enquanto tiver **menos de 2** leads em Meus
  novos; com 2 fica fora da vez ("Aguardando você ligar") até tabular. Limite em `config.leads_distribuicao.max_meus_novos`
  (padrão 2).
- Banco: migration `20261112120000_leads_dist_limite_novos.sql` (`leads_dist_escolher`, `leads_dist_meu`, `leads_dist_equipe`);
  conferência `supabase/tests/leads_dist_limite_novos_check.sql`. **No ar 12/11 14:18** (ok do Rafael); painel sem mudança.

### 146.5 Ligação do ProContact conta e a devolução espera o robô (12/11/2026)

- Caso (12/11): a Bianca recebeu um lead às 13:41, ligou pelo ProContact às 13:53 e 13:55 (sem clicar em Ligar no painel);
  às 13:57 o lead voltou aos Livres porque o robô só importou as ligações às 14:02. Pedido do Rafael: "esperar o robô antes
  de devolver".
- **Ligação do ProContact = atendimento:** quando o robô traz uma ligação do consultor (usuário de telefonia) para o
  telefone do lead, feita a partir de 5 min antes da entrega, a entrega fica atendida na **hora real da ligação**
  (`sinal` nulo, confirmada). Vale para entrega aberta (segura o lead) e já devolvida (recupera o crédito de velocidade).
- **Devolução espera o robô:** aos 15 min sem contato, o lead só volta aos Livres quando a última importação do robô for
  depois do prazo (cobriu a janela) — ou 30 min depois do prazo se o robô parar.
- Banco: migration `20261112130000_leads_dist_espera_robo.sql` (`leads_dist_tick`); conferência
  `supabase/tests/leads_dist_espera_robo_check.sql`. **No ar 12/11 ~14:45** (ok do Rafael). Na aplicação, 2 entregas do
  dia ganharam crédito (incluindo a da Bianca, atendida às 13:53).
- **Painel (12/11, ok do Rafael):** o aviso "voltou aos Livres" passou a vir do banco — a presença devolve `devolvida`
  (entrega do consultor devolvida nos últimos 3 min; migration `20261112140000_leads_dist_ping_devolvida.sql`, check
  `supabase/tests/leads_dist_ping_devolvida_check.sql`) e o painel avisa uma vez por lead; nada de aviso falso quando a
  ligação do ProContact segura o lead. Depois dos 15 min o cronômetro mostra "atrasado N min · aguardando o ProContact".
  Publicado 12/11 14:34 (MD5 `9842ce72…`; antes `40aab4c3…` = oficial d8a54e5). Backup
  `~/deploy_backups/painel_clientes_apex_20261112_173455_antes_aviso_devolvida.html` (hora do servidor, UTC).

## 147. Meus leads: alterar o CNPJ do lead na ficha (10/11/2026)

Pedido do Rafael: "preciso que todos os consultores tenham uma opção de alterar o cnpj na ficha [...] na aba conferir neo,
alguns clientes sobem o cnpj errado ou acabam preferindo subir em outro cnpj". Em 10/11, 147 de 2.139 leads com dono
estavam com CNPJ vazio ou com tamanho errado. Spec: `docs/superpowers/specs/2026-11-10-alterar-cnpj-design.md`.

- **Onde:** ficha do lead, linha do CNPJ: `Copiar` + **`Alterar`** (sem CNPJ: **`Adicionar`**). Abre um bloco com o CNPJ
  novo (máscara ao digitar) e o motivo: "Cliente digitou errado", "Cliente fechou em outro CNPJ" ou Outro (texto, 3+ letras).
- **Quem pode:** o dono do lead e admin/supervisor. Lead livre, sem dono ou apagado: ninguém. Agência: não.
- **Validação:** 14 dígitos com dígito verificador válido, sem sequência repetida e diferente do atual; conferida no
  navegador e de novo no banco. Gravado só com dígitos. CNPJ alfanumérico (Receita, 07/2026) fica fora: todo o cruzamento
  com o NEO usa só dígitos.
- **Efeito:** o CNPJ novo substitui o antigo em tudo que cruza pelo `leads.cnpj` (Conferir com NEO, venda no NEO da ficha,
  Kanban, Mesa de biometria, comparativo do mailing, discador no histórico). A ficha **não reabre** (status/OBS em edição
  ficam); a linha, o selo da Receita (§128) e o Histórico ("Trocou o CNPJ: antes → depois · motivo") atualizam, e a
  Conferir com NEO recarrega se já tiver sido aberta. A planilha-espelho recebe o CNPJ novo. A entrada de leads
  (`leads_entrada2`, `on conflict do nothing`) não desfaz a troca.
- **Banco:** migration `20261110120000_leads_alterar_cnpj.sql` (sem DROP): tabela `leads_cnpj_trocas` (RLS sem policy,
  só via função), `leads_cnpj_valido(text)` (pura), `leads_alterar_cnpj(aba, id, cnpj, motivo)` (secdef; fora de
  PUBLIC/anon) e `leads_ficha_detalhes` igual à do ar + as trocas no histórico. Não usa `leads_historico` (a trava da
  coluna `acao` só muda com DROP do CHECK).
- **Testes:** `test_alterar_cnpj.js` (38); conferência `supabase/tests/leads_alterar_cnpj_check.sql` (desfaz tudo).
- **Banco (11/11/2026 14:37, ok do Rafael):** conferência passou no banco real (consultor de verdade: recusas de motivo,
  DV, lead de outro, lead sem dono e mesmo CNPJ; troca grava 14 dígitos, registra, enfileira o espelho e aparece no
  Histórico; gestor altera lead de consultor) e não deixou nada gravado. Migration aplicada; anon sem execute,
  authenticated sem leitura direta da tabela. Até o painel novo ir ao ar, nada muda para o consultor.
- **Publicação (11/11/2026 14:39, ok do Rafael):** o painel no ar era `d5e48c95…` (igual à oficial/main 6e26141).
  Novo MD5 `20acda74…`. Backup `~/deploy_backups/painel_clientes_apex_20261111_173916_antes_alterar_cnpj.html`
  (hora do servidor, UTC). **Reverter o painel:** copiar o backup de volta.
- **Reverter o banco:** recriar `leads_ficha_detalhes` sem o `union all` das trocas (o resto da migration é igual ao
  que estava no ar em 10/11). A tabela e as funções novas podem ficar (nada mais as usa).

## 148. Conversão: gráfico "Leads por dia" (11/11/2026)

Pedido do Rafael em 11/11: "estamos sentindo que está caindo pouco lead por dia, e precisamos passar NÚMEROS para a
agência". Conta feita no banco antes (sem Repique e sem apagados): média de 28,2 leads/dia em setembro, 31,0 em outubro e
33,4 de 01 a 10/11. Ou seja, o volume não caiu. A sensação vem do Repique de setembro (até 37 num dia) e do pico de 26 a
28/10 (Esquenta Black).

- **Onde:** Meus leads → Conversão, cartão "Leads por dia" entre os 4 números do mês e o ranking. Vê quem já vê a
  Conversão (admin, agência, supervisor/consultor da Apex).
- **Gráfico (Chart.js):** barras de leads por dia (dia = chegada do lead no fuso de SP), convertidos em verde por cima,
  linha da média dos últimos 7 dias e linha tracejada da média do período. Hoje aparece mais claro e com o aviso "parcial".
- **Controles:**
  - período 7/14/30/60/90 dias completos + hoje (padrão 90);
  - ver por Dia, Semana (segunda a domingo) ou Dia da semana (média de cada dia);
  - filtros: plataforma (Facebook/Instagram/Outras), MEI/Empresa, nº de linhas, campanha (com o volume ao lado),
    "Incluir Repique" (desligado por padrão), "Mostrar convertidos";
  - "Limpar filtros" mantém período e visão.
- **Números:**
  - média por dia, com % contra os N dias anteriores;
  - total e convertidos (taxa);
  - melhor dia, pior dia e hoje até agora.
- **Regras dos números:**
  - hoje (parcial) fica fora de média, total, melhor/pior e comparação;
  - o período começa no 1º dia com lead no recorte, porque antes disso a campanha nem existia e o zero puxaria média e
    "pior dia" (sem filtro: 20/08);
  - a comparação só aparece se houver lead no começo do período anterior; senão mostra "sem período anterior completo".
- **Baixar CSV:** do que está na tela (dia, semana ou dia da semana), em `;` com BOM (Excel pt-BR). O nome do arquivo
  leva o período e os filtros.
- **Banco:** migration `20261111120000_leads_volume_diario.sql` (sem DROP), função `leads_volume_diario()`:
  - secdef, mesmas permissões da `conversao_resumo`, fora de PUBLIC/anon, com grant para `agencia`;
  - devolve **um jsonb** (array de arrays: dia, plataforma, tipo, linhas, campanha, repique, leads, convertidos,
    receita) dos últimos 190 dias. Uma linha só: o limite de linhas por resposta da API nunca corta o dia a dia;
  - só somas, nada de cliente;
  - campanha com o texto de erro de permissão da Meta volta nula e aparece como "Sem nome (erro da Meta)".
- **Tela:** o cartão vive num nó próprio (`lpdNo`, prefixo `lpd` porque `vl` já é da velocidade do lead) que o `cvRender`
  só encaixa no lugar. Trocar de mês não refaz o gráfico nem a consulta. A consulta sai junto com a `conversao_resumo`.
- **Fora (YAGNI):** filtro por estado (o campo vem sujo do formulário), consultor (está no ranking), anúncio individual.
- **Testes:** `test_volume_leads.js` (46); `test_conversao_leads.js` agora aceita `leads_volume_diario` entre as chamadas
  da agência. Conferência `supabase/tests/leads_volume_diario_check.sql` (desfaz tudo).
- **Banco (11/11/2026 18:50, ok do Rafael):** conferência passou no banco real: 122 dias, 2.740 leads, totais por dia
  batem com `leads`, sem perfil recusado, consultor de fora da Apex recusado. Migration aplicada: anon sem execute,
  authenticated e agencia com execute.
- **Publicação (11/11/2026 18:54, ok do Rafael):** o painel no ar era `2b8f2fed…` (igual à oficial/main b9aa0eb). Novo
  MD5 `40aab4c3…`. Backup `~/deploy_backups/painel_clientes_apex_20261111_185427_antes_leads_por_dia.html` (hora de SP).
  **Reverter o painel:** copiar o backup de volta. **Reverter o banco:** não precisa (a função nova não é usada por mais
  nada).

## §149 TV Vendas — ranking de conversão ao vivo e comemoração de venda (12/11/2026)

- **Pedido (12/11):** a TV da sala mostra o ranking de conversão por consultor (Hoje | Mês) e comemora em tela cheia
  cada venda ("VENDEU!") e a meta do dia ("META BATIDA!"), como a TV da EagleCRM.
  Design: `docs/superpowers/specs/2026-11-12-tv-vendas-design.md`.
  Plano: `docs/superpowers/plans/2026-11-12-tv-vendas.md`.
- **Venda na hora (sem aprovação):**
  - **Discador e Renovação:** botão flutuante **"Vendi! 🎉"**, no canto inferior direito, porque o cabeçalho e o menu
    são protegidos.
    - Quem vê: consultor, supervisor e admin da Apex.
    - Janela: CNPJ com DV (vem da ficha aberta na Renovação), plano × linhas com "+ outro plano" (lista da
      `OFFERS_MOBILE`, com o Monitor incluso) e receita calculada antes de confirmar.
    - Depois de confirmar: VENDEU! curto na tela do consultor e faixa "Desfazer", que vale 10 min.
    - CNPJ repetido no dia: aviso junto com o Desfazer, sem bloquear.
  - **Leads:** classificar como `PEDIDO CONCLUIDO (VENDA)` cria a venda pelo gatilho `vendas_marcadas_lead`.
    - O Classificar ganhou o seletor plano × linhas, que preenche a Receita (continua editável, §140).
    - Os itens vão por `venda_itens_lead`.
    - Sair de venda ou apagar o lead cancela a venda.
    - Lead com CNPJ inválido entra com `cnpj` nulo.
- **TV (aba "TV Vendas"):** só admin e supervisor da Apex.
  - **Ranking:** Hoje | Mês, que alternam a cada 60 s, e setas de subiu/desceu.
  - **Cabeçalho:** contatos, vendas, conversão, receita e meta do dia ("27 de 30"), que o gestor edita ali e que
    repete a do último dia definido.
  - **VENDEU!:** 7 s, com fila e "subiu do Xº para o Yº lugar no mês".
  - **META BATIDA!:** 10 s, uma vez por dia (`tv_meta_comemorar`).
  - **Som:** WebAudio, ligado por clique.
  - **Ciclo:** `tv_ultima_venda` a cada 3 s e ranking a cada 60 s.
  - **Virada do dia:** reinicia sem recarregar a página, para não sair da tela cheia.
  - **Sem conexão:** aviso depois de 2 min.
  - **Venda velha:** só vendas dos últimos 15 min viram festa; canceladas saem da fila.
- **Contato:** conversa no discador (tabulação ≠ SEM CONTATO, operação Apex) + lead classificado no dia. Um CNPJ conta
  uma vez por consultor e dia. Até anteontem, os contatos ficam guardados em `tv_contatos_cache`.
- **Banco:**
  - **Migrations `20261112150000`–`150300`**, sem DROP:
    - tabelas `vendas_marcadas`, `tv_meta_dia`, `tv_contatos_cache` e `tv_contatos_cache_dias` (RLS sem policy);
    - RPCs `vendi`, `vendi_cancelar`, `tv_ranking`, `tv_ultima_venda`, `tv_vendas_desde`, `tv_meta_definir`,
      `tv_meta_comemorar`, `venda_itens_lead`, `tv_conferencia` e `vendas_conferencia_decidir`;
    - cron `tv-vendas-conferir-neo`.
  - **Índice parcial `idx_discador_conversa_apex`**, criado com CONCURRENTLY (fora da transação). Sem ele, o mês leu
    ~370 mil chamadas (14,6 s).
  - **Conferências** `supabase/tests/tv_vendas_{base,ranking,lead,conferencia}_check.sql` (desfazem tudo).
- **Conferência com a NEO:**
  - `vendas_conferir_neo()` roda às 8h25–20h55: mesmo CNPJ e pedido entre o dia e +3 dias úteis, sem
    perdido/devolvido.
  - Bloco "Conferência" (gestor, fora da tela cheia): Está certo ou Cancelar, com motivo. Nada é cancelado sozinho.
- **Fora (fase 2):** fotos, Campinas, campanha com datas, cruzar com a tabulação "AQUISIÇÃO - GANHO", meta por
  consultor.
- **Testes:** `test_tv_vendas_{puro,vendi,classificar,tela,festa,conferencia,revisao}.js` (harness `tv_vendas_harness.js`).
  `test_reorganizacao_abas.js` ganhou "tvvendas" na ordem do menu.
- **Revisão final (12/11):** 4 correções.
  - Vendi! não grava 2ª venda enquanto a janela some.
  - TV faz uma consulta por vez e a fila não repete id (com rede lenta, a mesma venda virava 4 VENDEU!).
  - Sessão vencida avisa "Sessão expirou".
  - O Vendi! fica acima do botão do Caderno e abaixo das janelas (z 45).
  - Pendências menores: `.superpowers/sdd/2026-11-12-tv-vendas/progress.md` (local).
- **Banco (12/11/2026 ~17:40, ok do Rafael):**
  - Migrations 150000–150300 aplicadas e `idx_discador_conversa_apex` criado com CONCURRENTLY (válido, 736 kB).
  - 11 RPCs; anon sem execute; funções internas fechadas para authenticated; cron `tv-vendas-conferir-neo` às 25,55 11-23
    UTC; gatilho `vendas_marcadas_lead` ativo.
  - Tempos como gestor: Mês 20 ms (cache pronto), Hoje 5 ms, `tv_ultima_venda` 1 ms.
- **Publicação (12/11/2026 17:54, ok do Rafael):**
  - O painel no ar era `9842ce72…` (igual à oficial/main dc35a4d). Novo MD5 `54e30e3f…`.
  - Backup: `~/deploy_backups/painel_clientes_apex_20261112_175418_antes_tv_vendas.html` (hora de SP).
  - **Reverter o painel:** copiar o backup de volta.
  - **Reverter o banco:** o painel antigo não usa nada novo. Se precisar parar as vendas de lead, use
    `alter table public.leads disable trigger vendas_marcadas_lead`; se precisar parar a conferência, use
    `select cron.unschedule('tv-vendas-conferir-neo')`.

### §149.1 Mês com as vendas da NEO antes da TV (12/11/2026 ~19:40, pedido do Rafael)

- **Problema:** "quando clica em Mês só está contando as vendas do dia". As vendas marcadas só existem desde 12/11,
  então o Mês tinha 4 vendas, enquanto a NEO tinha 109 pedidos da Apex de 1 a 11/11.
- **Correção:** `tv_vendas_periodo(de, ate, ate_id)`.
  - Antes de 12/11: pedidos da NEO (`consultor_neo`, sem perdido/devolvido). Receita = soma do `valor` do pedido.
  - De 12/11 em diante: vendas marcadas.
  - `tv_ranking` e `tv_posicao_mes` usam a mesma conta, então o "subiu do Xº para o Yº" bate com o ranking do Mês.
  - Migration `20261112180000_tv_vendas_mes_neo.sql`; conferência `supabase/tests/tv_vendas_mes_check.sql`.
  - Resultado: Mês com 113 vendas (109 NEO + 4 marcadas).
- **Contatos "muito pouco" (investigado, não é erro da TV):**
  - Em 12/11, a Apex discou 7.414 chamadas, contra 27–35 mil nos dias normais (~540 conversas/dia). Das 15h às 17h
    quase não houve discagem.
  - As importações do discador rodaram certo de hora em hora (a das 18:22 falhou no login do ProContact e a das 19:18
    recuperou).
  - As ligações manuais já aparecem na base do discador: ontem, o consultor com mais conversas tinha 102 telefones e
    102 contatos na TV.

### §149.2 Tela da venda no visual do Apex, som mais longo, Desfazer com motivo (12/11/2026, pedido do Rafael)

- **Pedido:** "deixe a tela quando vende mais bonita, tá muito cara de IA", "efeito sonoro durante mais tempo",
  "ela precisa ser animada, não estática" e "não consigo colocar o motivo quando clico em desfazer".
- **Tela:**
  - **VENDEU!:** fundo grafite; triângulo do ápice vermelho entra pela direita e fica "respirando"; linhas diagonais
    e triângulos pequenos sobem o tempo todo; "VENDEU!" vazado em Barlow Condensed com brilho correndo; selo quadrado
    pulsando com as iniciais.
  - **Placar:** posição no mês (o número vira da antiga para a nova), vendas hoje, receita contando de R$ 0 e
    conversão.
  - **META BATIDA!:** fundo branco, "31/30" pulsando e o time em grade.
  - Sem emoji, sem brilho dourado e sem confete. A festa é animada mesmo com "reduzir movimento" do Windows.
- **Som:** sintetizado no navegador, sem arquivo. VENDEU! ~5 s e META ~8 s; as telas duram 9 s e 12 s.
- **Desfazer:**
  - **Banco:** `vendi_cancelar` deixa quem marcou desfazer em até 10 min sem motivo, mesmo sendo admin/supervisor.
    Antes, admin caía sempre na regra de gestor (motivo obrigatório) e o botão não tinha campo.
  - **Tela:** Desfazer abre "Motivo (opcional)" + "Confirmar desfazer", com o erro na própria faixa.
  - Migration `20261112200000_tv_vendas_desfazer.sql` (aplicada 12/11 ~20:50); conferência
    `supabase/tests/tv_vendas_desfazer_check.sql`.
- **Vendas de hoje:** lista na aba TV (gestor, fora da tela cheia) via `tv_vendas_hoje()`. Cancelar pede motivo;
  venda de lead sai pelo status do lead.
- **Testes:** `test_tv_vendas_v2.js` (37); `test_tv_vendas_festa.js` e `test_tv_vendas_vendi.js` ajustados ao placar
  novo e ao Desfazer em duas etapas.
- **Publicação (12/11/2026 21:23, ok do Rafael):** o ar era `54e30e3f…`; novo MD5 `2dafd3a7…`.
  Backup: `~/deploy_backups/painel_clientes_apex_20261112_212311_antes_tv_vendas_v2.html`.
  Reverter: copiar o backup de volta.

### §149.3 META BATIDA! por tela e campo da meta estável (13/11/2026 14:20, ok do Rafael)

- **META por tela:** antes, a META BATIDA! saía uma vez no total, e uma aba da TV aberta na mesa do gestor podia
  "gastar" a comemoração da TV da sala. Agora cada tela manda um id (`tvTela` no navegador) e
  `tv_meta_comemorar(p_tela)` registra em `tv_meta_tela`: uma vez por dia em cada tela. A versão sem parâmetro
  continua, para o painel antigo aberto.
  - Migration `20261113140000_tv_meta_por_tela.sql`; conferência `supabase/tests/tv_meta_por_tela_check.sql`.
- **Campo da meta:** quem está digitando a meta não perde o texto quando o ranking redesenha.
- **Teste:** `test_tv_vendas_meta_tela.js`.
- **Limpeza:** a venda de teste nº 5 (admin, 12/11 20:21) já tinha sido cancelada pelo Rafael (motivo "teste").
- **Observado em 13/11:** às 14h, o discador da Apex tinha só 31 chamadas (o robô importava normal; as chamadas
  novas eram da Campinas). Por isso a TV estava sem vendas e sem contatos: é operação, não sistema.
- **Publicação (13/11/2026 14:20):** o ar era `2dafd3a7…`; novo MD5 `53963b73…`.
  Backup `~/deploy_backups/painel_clientes_apex_20261113_142026_antes_tv_meta_tela.html`.

## §151 Redesign da aba Renovação: "Central do dia" (13/11/2026)

**NO AR em 14/11/2026 08:33 (SP)** — painel MD5 `712cfb0b`, backup no servidor `deploy_backups/painel_clientes_apex_20261114_113332_antes_renovacao_redesign.html` (antes: `5ff89ec5`). Banco aplicado em 13/11 (coluna `retorno_hora` + view `renovacao_resumo`), conferência passou no banco real.

Pedido do Rafael ("redesign COMPLETO dessa aba… bonito, fácil de usar e claro"). Spec:
`docs/superpowers/specs/2026-11-13-renovacao-redesign-design.md` (mockups aprovados em `docs/superpowers/specs/assets/`).

- **Subabas:** Hoje · Carteira · Funil · Resumo · Proposta e fatura. A subaba Retornos acabou (virou Atrasados e Hoje da Central).
- **Hoje (Central do dia):** 4 cartões (carteira com % contatado, retornos atrasados e de hoje, em negociação com o valor das
  propostas abertas, **linhas renovadas no mês**); fila em três blocos (Atrasados do mais antigo, Hoje por hora, 10 Sugeridos =
  maiores APTO não contatados) com a ficha ao lado; gestor escolhe "Time todo" ou um consultor (vale para todas as subabas).
- **Ficha:** "Como foi o contato?" com botões (Não atendeu=2 · Falei com o responsável=3 · Mandei proposta=4 · Negociando=5 ·
  Renovou=6 · Perdido=7); retorno com **data e hora**; WhatsApp/Ligar marcam o canal; "Salvar e próximo" na Central; abas
  Atendimento · Dados da Claro · Propostas · Histórico.
- **Retorno com hora:** coluna `renovacao_carteira.retorno_hora`. Atrasado = data antes de hoje ou hoje com a hora já passada
  (SP); a view `renovacao_resumo` usa a mesma regra. Retornos antigos continuam só com a data.
- **Carteira:** visões com contagem (Todos, Não contatados, Em andamento, Atrasados, Pendências, Renovados, Perdidos, Fora da
  base), "Mais filtros" (cidade, DDD, apto) com etiquetas ✕, ordem por linhas ou por retorno, 50 por vez, nada editável na
  linha (clicar abre a ficha).
- **Funil:** cartão com "parado há N dias" (vermelho a partir de 7 dias em Contato efetivo, Proposta e Negociação).
- **Resumo:** cartões + tabela com barras; Importar base (admin) numa janela.
- Visual: linguagem do §126 (tokens `--ml-*` valem também em `#panel-renovacao` e `#rnFicha`); etapas com `--rn-st1…7`.
- Banco: migration `20261113150000_renovacao_retorno_hora.sql`; conferência `supabase/tests/renovacao_retorno_hora_check.sql`.

## §152 Exportação do mailing não para com a limpeza do banco (14/11/2026, ok do Rafael)

- **O que aconteceu (14/11, 10:17–10:29):** o pedido do Guilherme (MIGRACAO-ICP-1, 289.556 linhas) parou em 149.357 na fase 2
  ("Conferindo os números já usados há mais tempo…"). As partes 1 e 2 marcaram ~157 mil linhas; isso passou do gatilho da
  §134.1 (1% + 10 mil linhas mortas) e o **autovacuum de `mailing.linha` (3,7 GB) começou no meio do pedido**. No disco do Micro
  ele levou ~12 min; enquanto rodava, cada trecho da fase 2 (normalmente 38–50 s) passou de 110 s → 504 → o painel repetia
  3 vezes em 50 s e desistia. Os 4 erros 504 caíram todos dentro da janela do vacuum. Em 09/11 o autovacuum também começou às
  09:10, logo depois da parte 1 do pedido daquele dia.
- **Banco:** `mailing.linha` com `autovacuum_enabled = false` **de dia**. pg_cron `mailing-linha-limpeza-noite` (00:00 UTC =
  21h SP) liga; `mailing-linha-limpeza-dia` (10:00 UTC = 07h SP) desliga. Se às 07h um vacuum ainda estiver rodando, o `alter
  table` o cancela (autovacuum comum cede a trava). O vacuum anti-wraparound o Postgres faz mesmo desligado. Os limites da
  §134.1 (1% + 10 mil) continuam valendo à noite.
- **Painel:** `MB_REPETIR_ESPERAS` passou de 3 esperas (5/15/30 s) para 10 (5/15/30/60/60/60/120/120/120/120 s ≈ 12 min). Repetir
  continua seguro (a chamada que estoura o prazo é desfeita no banco). Mensagem: "A base está ocupada (pode ser a limpeza
  automática, alguns minutos). Não feche a aba: tentando de novo (i de 10)…".
- Teste: `test_mailing.js` confere que as esperas somam pelo menos 10 min.
- **No ar 14/11/2026 ~10:44 (SP):** banco (jobs 30 e 31) aplicado antes; painel `1d208025…` (o do ar era `712cfb0b…`, igual
  à oficial b9008f7). Backup: `~/deploy_backups/painel_clientes_apex_20261114_104434_antes_mailing_paciencia.html`.

### §152.1 Fase 2 em janelas de 10 mil (14/11/2026 ~11:21, ok do Rafael)

- **O que aconteceu (11:09–11:15):** sem a limpeza rodando, a fase 2 voltou a dar 504. A limpeza da manhã (3,7 GB lidos e
  regravados) gastou a cota de rajada do disco do Micro, que ficou no mínimo (~10–13 MB/s na fase 1; ~500 leituras/s).
  Cada linha da janela de 50 mil é uma leitura fora de ordem na tabela: ~100 s + janela → passou dos 110 s.
- **Correção:** `TRECHO_USADAS` 50 mil → **10 mil** (`mailing-api` v18, conferida com o repositório: só a conversão de
  `̀-ͯ` que o Supabase já fazia na v17). Mais chamadas, cada uma ~5× menor: com o disco no mínimo, ~10–20 s.
  Primeira chamada na v18: 10 s (as últimas na v17: 28–88 s).
- Teste: `consulta.test.ts` confere `TRECHO_USADAS <= 10_000`.

### §152.2 Índice das linhas já usadas — criado, consulta nova NÃO publicada (14/11/2026 ~14:45, ok do Rafael)

- Índice parcial `mailing.linha_usadas_filtro` = (ultima_extracao, sorteio) include (id + toda coluna de filtro)
  where ultima_extracao is not null; 91 MB, 4,4 min (sábado 14h, banco parado). Migration
  `20261114130000_mailing_exportacao_rapida.sql`, aplicada por psycopg com statement_timeout 0.
- Consulta nova em dois passos (`sqlTrechoUsadasIndice`): filtro no índice, trava/marca só as que passaram.
- **Medido (leitura, sem marcar):** atual 5,6 s / 9.392 blocos por janela de 10 mil; nova 4,9 s / 27.954 blocos — o banco
  não usou o índice (só 23% das páginas visíveis depois das extrações do dia; a limpeza agora é só à noite). **Não publicada.**
- Falta: medir de novo em 15/11 depois da limpeza noturna (`medir_fase2.py` no scratchpad da sessão); publicar só se ler
  menos. Se não ganhar, apagar o índice (pesa nas gravações de cada extração).

### §152.3 Pular a fase 1 com o filtro esgotado (14/11/2026 ~15:00, ok do Rafael)

- A fase 1 lia a tabela inteira (~5 min) para descobrir que não havia nenhum nunca extraído. Agora, quando um pedido lê a
  fase 1 até o fim sem completar a quantidade, `mailing.fase1_esgotada` guarda md5 do filtro (`chaveContagem`, sem o início
  do pedido); o próximo pedido com o mesmo filtro vai direto à fase 2, até uma carga nova (`mailing.carga`).
- `mailing-api` v19 (conferida com o repositório). Painel sem mudança (`mbTrechoAvancou` aceita fase 1 → 2 com apos nulo).
- Filtro do pedido MIGRACAO-ICP-1 do Guilherme anotado à mão (fase 1 vazia confirmada às 14:09 UTC).
- **Atenção:** zerar o uso de testes (ultima_extracao = null) exige apagar as linhas de `mailing.fase1_esgotada`.
- Documento para a gestão: [Exportação do mailing mais rápida](https://claude.ai/artifact/9vB2DnEkidurCK6KwXi4X5).

### §152.4 Arquivos contados pelos telefones com "Remover duplicados" (16/11/2026, ok do Rafael)

- **Caso:** pedido TIM-A do Guilherme (16/11 07:58–08:05, SP · classe A · ativa · TIM · sem óbito). Pediu as 387.110
  linhas do filtro; o painel nomeou os arquivos "de 4", mas com Remover duplicados saíram 277.352 (= os telefones
  distintos da contagem) em 3 arquivos, e ele achou que faltava o 4º. Nada faltou: o banco entregou as 387.110 linhas.
- **Conferido no banco (só agregados):** 109.758 linhas a mais = telefone repetido de verdade; 64.145 telefones em mais de
  uma linha; 0 na mesma empresa; 61.499 = mesmo sócio (CPF) com várias empresas; 2.646 = sócios diferentes em empresas
  diferentes (escritório/contador; um número em 1.132 linhas).
- **Painel:** a última contagem pronta fica em `mbEstado.ultimaContagem` (filtro + linhas + telefones). Com Remover
  duplicados e o mesmo filtro, o nº de arquivos ("de N") sai de min(quantidade, telefones). Quando o filtro acaba antes,
  o aviso diz que as linhas a menos eram telefones repetidos e "Nada ficou para trás"; se saíram menos arquivos que o nome
  dizia, explica o "de N". Tirado o "A contagem (≈) é estimativa" (a contagem é exata desde a §110).
- **Publicação (16/11/2026 ~16:54, ok do Rafael):** o ar era `5e4c161c…` (§155); novo MD5 `645eb649…`. Backup
  `~/deploy_backups/painel_clientes_apex_20261116_165448_antes_mailing_arquivos_telefones.html`. Teste: `test_mailing.js`
  (pedido de 250 mil linhas com 150 mil telefones sai "de 2"; filtro diferente do contado continua pelas linhas).
- Teste em `test_mailing.js` (250 mil linhas, 150 mil telefones → "de 2"; filtro diferente do contado → continua "de 3").

## §153 Visão Diária: cards "Por tipo de venda" somam a quantidade (13/11/2026, publicado 16/11)

- **Sintoma (print do Rafael, 13/11 14:43):** Linhas 10 no topo, mas Linha nova 1 + Renovação 7 = 8. Com o pedido da
  Bianca às 14:49, ficou Linhas 11 contra 10 na soma dos cards.
- **Causa:** o card contava **itens do NEO** (`recs.length`), não linhas. O pedido 49633290 tinha um item de
  Renovação com quantidade 3, que valia 1 no card. O card "Linhas" já somava `quantidade`.
- **Regra nova:** cada card soma a `quantidade` do seu grupo (`qtdTipoVenda()` no dashboard). A soma dos 4 cards de
  voz (Migração, Portabilidade, Linha nova, Renovação) é sempre igual ao card "Linhas". Banda larga, Aparelho, SVA
  Fixa e Claro Monitor seguem no próprio card, fora de "Linhas". Subtítulo trocado para "Linhas do dia por
  categoria (soma da quantidade de cada pedido)". Substitui a contagem da §16.11.1.
- **Onde muda junto:** `resumoDiaria().porTipo` é a fonte única, então os relatórios das 17h e 21h (§56/§100) e o
  Boletim da Manhã também passam a mostrar linhas por tipo.
- **Não muda:** Contratos, Linhas, Valor, Ticket e o ritmo por hora. O gráfico continua usando a hora de entrada na
  sincronização (§76), então um pedido que entra no painel em pedaços aparece em mais de uma hora.
- **Testes:** `test_visao_diaria.js` (cards de voz somam igual ao KPI Linhas) e `test_relatorio_17h.js` (Linha nova 3
  com N2 de 2 linhas; soma dos tipos de voz = Linhas do dia).
- **Publicação (16/11/2026 14:52, ok do Rafael):** o ar era `1d208025…`; novo MD5 `b33e070d…`.
  Backup `~/deploy_backups/painel_clientes_apex_20261116_145230_antes_cards_tipo_quantidade.html`.
  Reverter: copiar o backup de volta.

## §154 "Bloquear todos" não para mais a distribuição automática (16/11/2026, pedido do Rafael)

- **Sintoma:** às 14:16 o Rafael ligou o "Bloquear todos" (§132) na Equipe e os leads pararam de cair. A última
  entrega automática saiu às 14:16:00. Às 14:55 havia 40 leads na fila (34 de 15/11 e 6 de 14/11) e 3 consultoras
  na vez.
- **Causa:** pela decisão 1-A da §146.2, o bloqueio também parava o motor no modo Automático. Isso valia no
  `leads_distribuir` (motivo `bloqueado`) e no `leads_dist_tick`.
- **Regra nova:** o "Bloquear todos" trava só o **Pegar** (`leads_pegar` segue com `pegar leads está pausado pelo
  supervisor`). A entrega automática continua com ou sem bloqueio. Para parar o motor, use o modo **Manual** na
  Equipe.
- **Banco:** migration `20261116150000_leads_dist_automatico_ignora_bloqueio.sql`, aplicada em 16/11. Ela troca só
  as duas linhas do bloqueio na definição que está no banco e falha se não achar o trecho. Permissões e
  `security definer` continuam iguais. Painel sem mudança: o aviso "Pegar leads está pausado pelo supervisor"
  continua certo.
- **Testes:** `leads_dist_motor_check.sql` item 9 e `leads_dist_consultor_check.sql` item 10b agora esperam a entrega
  com o bloqueio ligado (desfeita no próprio item). Sem a migration o item 9 falha (`motivo: bloqueado`); com ela,
  passa.
- **Achado à parte:** os itens 7, 10, 11, 13b e 15 do motor_check já falhavam antes, com ou sem esta mudança. Os
  consultores de teste ficam com 2 leads em "Meus novos" e batem o limite da §146.4. O teste precisa ser atualizado.

### §154.1 Limite de "Meus novos" sobe de 2 para 3 (16/11/2026 15:26, pedido do Rafael)

- `config.leads_distribuicao.max_meus_novos = 3`: só a configuração da §146.4 mudou, sem migration nem painel.
  Agora o consultor recebe até ter 3 leads sem tabular, e não mais 2. Continua valendo a outra trava: com um lead
  recebido e ainda não atendido (sem Ligar, ligação no ProContact ou tabulação), ele fica fora da vez.
- A tela da Equipe salva juntando os campos (`leads_dist_config`: `valor || p`), então o limite não se perde
  quando alguém troca o modo. Para voltar: `max_meus_novos = 2`.
- Às 15:26 os 4 estavam fora da vez só porque cada um tinha um lead recebido entre 15:15 e 15:24 ainda sem atender.

## §155 Equipe: visão Dia no mesmo layout do Mês (16/11/2026, pedido do Rafael)

- **Pedido:** a visão "Dia" da tabela da Equipe era outra tabela (#, Pegos, Contatos, Min falados, 1ª ligação,
  Jornada…) e não tinha a chave "Pega leads". O Rafael não achava a chave e queria as duas visões iguais.
- **Regra nova:** Dia e Mês usam a mesma tabela (`kbTabelaEquipeHtml`), com as colunas Consultor (com a chave "Pega
  leads"), Agora, Ligações por hora, Ligações, Sem contato, Em andamento, Parados 3+ d, Retornos atrasados, Vendas
  e Conversão. No **Dia**:
  - Ligações (total e por hora) e Vendas são do dia escolhido. Conversão = vendas ÷ leads pegos e recebidos no dia.
  - Agora só aparece quando o dia é hoje; nos dias passados, mostra traço.
  - Sem contato, Em andamento, Parados e Retornos mostram a situação de agora.
  - Clicar no nome abre o relatório do dia (§135). Os números antigos (pegos, minutos falados, 1ª ligação,
    jornada) continuam nesse relatório.
- **Banco:** função nova `leads_lig_por_hora_dia(p_dia)`, só admin/supervisor. Usa a mesma regra da
  `leads_atividade_equipe2`: para 16/11, os 14 consultores deram o mesmo mapa nas duas funções. Migration
  `20261116170000_leads_lig_por_hora_dia.sql`, aplicada em 16/11. Se a função falhar, o mapa mostra traço (dia
  passado) ou o de agora (hoje).
- **Testes:** `test_leads_dia.js` (59): o Dia tem as mesmas colunas do Mês e a chave; dia passado sem hora futura e
  com Agora em traço; hoje com o mapa de agora; o Mês continua igual.
- **Publicação (16/11/2026 16:52, ok do Rafael):** o ar era `b33e070d…`; novo MD5 `5e4c161c…`.
  Backup `~/deploy_backups/painel_clientes_apex_20261116_165244_antes_equipe_dia_layout_mes.html`.
  Reverter: copiar o backup de volta.


## §156 Consulta de sócios na ficha da Renovação (16/11/2026, pedido do Rafael)

- Aba **Sócios** na ficha da Renovação. Abre com nome e CPF dos sócios da **base da Receita** (`mailing.socio`, via RPC
  `socios_da_base`) quando houver, com "principal" e "consta óbito".
- **Consultar na Nova Vida** (ou **Atualizar**): RPC `socios_pedir` grava o pedido em `socios_consultas` e dispara o
  workflow `socios.yml` do robô (`rafaangelao/apex-robo-procontact`) pelo pg_net com o token do Vault `github_robo_token`.
  O robô entra no Congonhas, lê os sócios (nome, CPF, participação) e os telefones de até **5** sócios (maior
  participação), e devolve pela Edge Function `ingest-socios` (`x-robo-token` = `INGEST_SOCIOS_TOKEN`). ~1–2 min.
- Quem pode: o dono do cliente ou admin/supervisor (mesma regra da `renovacao_carteira`); **20 pedidos por pessoa por
  dia**; pedido repetido do mesmo CNPJ em andamento não conta; `consultando` há mais de 10 min vira erro; "Tentar de novo"
  após 3 min pendente redispara.
- O usuário da Nova Vida é **só do robô** (sessão única: duas pessoas logadas derrubam uma à outra).
- Spec: `docs/superpowers/specs/2026-11-16-consulta-socios-renovacao-design.md`.
- Robô: `rafaangelao/apex-robo-procontact` `src/socios/` + `.github/workflows/socios.yml` (main fa64579); 1ª consulta real 17/11
  (pedido de teste fora da carteira): 2 sócios com telefones em 48 s do pedido ao resultado.
- **Publicação (17/11/2026 15:01, ok do Rafael "arrume e publique"):** o ar era `645eb649…` (= oficial/main); novo MD5 `46e2d380…`.
  Backup `~/deploy_backups/painel_clientes_apex.html.20261117180113.bak`. Reverter: copiar o backup de volta.

## §157 Aba "Consultar sócios" para o time da Apex (17/11/2026, pedido do Rafael)

- Aba **Consultar sócios** no grupo Vendas: o consultor digita **qualquer CNPJ** (com ou sem pontuação; o dígito
  verificador é conferido antes) e vê os sócios. Fase 2 da §156; mesmos cartões e estados da aba Sócios da Renovação.
- Quem vê: consultores da **operação Apex** + admin/supervisor. O **time da Renovação** não vê (usa a aba Sócios da
  ficha, §156); operação Campinas também não.
- RPC `socios_pedir_cnpj(cnpj, atualizar)`: na hora devolve a **base da Receita** (`mailing.socio`) e a razão social
  (`mailing.empresa`). Se o CNPJ tem resultado da Nova Vida de **menos de 30 dias** (de qualquer consultor), ele aparece
  na hora ("Consultado na Nova Vida em …", com **Atualizar** para consultar de novo); senão vai para o robô da §156.
- **Limite: 20 consultas por pessoa por dia, somando Renovação e campo livre.** Cada "Consultar" conta, inclusive o
  guardado. Pedido do próprio consultor ainda em andamento (Tentar de novo, duplo clique) não conta de novo.
- O consultor só vê **as próprias consultas** ("Minhas últimas consultas", 20 mais recentes); reabrir não conta no
  limite (`socios_base_do_pedido`). Cada consulta grava uma linha em `socios_consultas` (`origem avulsa`, `copiado_de`
  quando veio do guardado) com quem pediu.
- Mesmo CNPJ pedido por mais de um consultor: o robô consulta **uma vez** (`socios_robo_pegar` pega um por CNPJ e ignora
  CNPJ já em consulta) e o gatilho `socios_propagar` entrega o resultado a todos os pedidos desse CNPJ.
- A função `socios_base_json` (base da Receita) é interna: o navegador não consegue chamá-la sem passar pelo limite.
- Spec: `docs/superpowers/specs/2026-11-17-consultar-socios-aba-design.md`.
- **Publicação (17/11/2026 20:23, ok do Rafael "pode publicar"):** o ar era `46e2d380…` (= oficial/main e3792cb); novo MD5 `224781f1…`.
  Banco aplicado no mesmo dia (migration `20261117130000_socios_avulsa.sql`, verificação de 14 casos OK). Backup `~/deploy_backups/painel_clientes_apex.html.20261117232341.bak`. Reverter: copiar o backup de volta (o banco é compatível com o painel antigo).

### §157.1 Ajuste da fila da consulta de sócios (17/11/2026, ok do Rafael)

- **Consulta presa** (`consultando` há mais de 10 min = o robô morreu): **volta para a fila** sozinha (`socios_liberar_presos`,
  chamada pelas RPCs de pedido e pelo `socios_robo_pegar`) e é consultada de novo. Coluna `tentativas` conta as idas ao
  robô; na **3ª** a consulta vira erro "A Nova Vida não respondeu para este CNPJ." (CNPJ problemático não fica em looping).
  Antes (§156) a presa virava erro e bloqueava a fila do CNPJ.
- Com isso, **"Tentar de novo" numa consulta presa não gasta limite** (devolve o mesmo pedido, de volta à fila).
- O gatilho `socios_propagar` usa a mesma trava por CNPJ das RPCs: pedido que chega no instante em que a consulta termina
  sempre recebe o resultado. `socios_robo_pegar` tem trava própria (duas rodadas nunca pegam o mesmo pedido).
- Migration `20261117220000_socios_fila_ajuste.sql` (troca só o trecho do abandono nas RPCs; aborta se não achar);
  verificação `supabase/tests/socios_fila_ajuste_verificar.sql` + as da §156 e §157 rodadas de novo (OK).

## §158 Layout novo da aba "Consultar sócios" (18/11/2026, pedido do Rafael: "está muito ruim")

- Só visual, nada muda no banco nem nas regras da §157. A ficha da Renovação (aba Sócios, §156) não muda.
- **Duas colunas** no computador: à esquerda o cartão de busca (título, explicação, campo de CNPJ, Consultar, aviso do
  limite) e, embaixo, o resultado; à direita **Minhas consultas**, fixa ao rolar. Abaixo de 1000 px vira uma coluna.
- **Cartão do resultado:** iniciais da empresa, razão social, CNPJ, quantos sócios e **selo** de status (Pronto verde,
  Consultando amarelo, Erro vermelho, Sem sócios cinza). Os sócios ficam **lado a lado em grade** (`.scSocios`, opção
  `grade` do `socEstadoHtml`), com participação em destaque. "Consultando na Nova Vida…" numa faixa amarela.
- **Minhas consultas:** iniciais, nome, CNPJ, data e selo; a consulta aberta fica marcada.
- Antes de pesquisar, um quadro tracejado orienta ("Digite um CNPJ acima ou abra uma consulta da lista ao lado"), feito
  só com CSS (`#scResultado:empty`).
- Correção junto: os tokens `--ml-*` (cores dos botões `kbBtnQ`, do erro e da faixa) só valiam em Meus leads/Renovação;
  agora valem em `#panel-socios` também (antes os botões cinza ficavam sem fundo).
- **Publicação (18/11/2026 15:54, ok do Rafael "pode publicar"):** o ar era `224781f1…` (= oficial/main f9d20a9); novo MD5
  `fd1508c5…`. Backup `~/deploy_backups/painel_clientes_apex.html.20261118185435.bak`. Reverter: copiar o backup de volta.

## §159 E-mail diário dos pedidos parados (Antifraude e Entrega) para a executiva da Claro (no ar desde 13/10/2026; registrado no oficial em 19/11/2026)

> **Por que §159 e não §81:** o recurso foi feito e publicado em 13/10 na branch `feat/relatorio-pedidos-parados` com o número §81, mas a branch nunca foi juntada ao oficial e a §81 ficou reservada para a migração da sync-producao. A auditoria de 19/11/2026 (A-001) achou a Edge Function e o cron rodando em produção sem o código no oficial. O código, a migration e os testes entraram aqui **idênticos** ao que está no ar (Edge Function v11; corpo da `relatorio_pedidos_parados_linhas()` igual ao do banco, só o fim de linha difere). Os comentários do código e a spec/plano ainda dizem "§81": é esta seção.
> **Situação em 19/11/2026:** 25 envios automáticos (`relatorio_envio_log`), o último hoje às 08:00 com 88 pedidos; 02/11 pulado (feriado).

Pedido do Rafael: todo dia útil de manhã, a executiva da Claro que acompanha a operação recebe por e-mail um Excel com **todos os pedidos parados em Antifraude e Entrega**, com a criticidade de cada um, para conferir o status e repassar ao back office. Spec: `docs/superpowers/specs/2026-10-13-relatorio-pedidos-parados-email-design.md`; plano: `docs/superpowers/plans/2026-10-13-relatorio-pedidos-parados-email.md`.

- **Quando:** seg–sex às 08:00 de São Paulo (`pg_cron` `relatorio-pedidos-parados`, `0 11 * * 1-5` UTC). Feriado nacional não envia (registra "pulado").
- **De/para:**
  - sai de `corporativo@apexsmart.com.br` (SMTP Hostinger, 465/TLS), com o nome "Apex Smart Solutions";
  - os destinatários ficam na tabela `relatorio_destinatarios` (só admin lê). **Não** ficam na `config`, que qualquer usuário logado lê, e nunca entram no repositório.
- **Quais pedidos:**
  - todos em `ANTIFRAUDE (NEOCRM)` e `ENTREGA (NEOCRM)` na hora do envio, sem corte de data, Apex e Campinas (coluna Operação);
  - uma linha por pedido, como na §48.2.
- **Dias parados:**
  - dias úteis desde a **entrada na etapa atual** (`producao_na_etapa_desde`, §76; sem histórico, a ATUALIZACAO) até o dia do envio;
  - **Baixa 0–3 · Média 4–6 · Alta 7+**. São faixas próprias do e-mail: a aba Pedidos em Alerta continua com 3–5 / 6–9 / 10+.
- **Carnaval:** a função conta segunda e terça (Páscoa − 48/− 47). O painel usa − 47/− 46 (terça e Quarta de Cinzas), erro a corrigir à parte.
- **Excel `PedidosParados_AAAA-MM-DD.xlsx`:**
  - aba "Pedidos Parados", colorida por criticidade, com filtro, cabeçalho congelado e a coluna **Retorno** em branco para a executiva preencher. É dela que sairão as categorias para o back office (próxima fase);
  - aba "Resumo" (Etapa × Criticidade).
- **Corpo do e-mail:** só contagens. Avisa se a última sincronização com o NeoCRM tiver mais de 3 h. Sem pedidos, sai sem anexo.
- **Código:** Edge Function `supabase/functions/relatorio-pedidos-parados/` (`regras.ts`, `planilha.ts`, `email.ts`, `relatorio.ts`, `index.ts`); testes `node --test "supabase/functions/relatorio-pedidos-parados/*.test.ts"`.
- **Banco:**
  - migration `20261013100000_relatorio_pedidos_parados.sql`: tabelas `relatorio_destinatarios` e `relatorio_envio_log`, função `relatorio_pedidos_parados_linhas()` (só `service_role`) e o job;
  - rollback em `supabase/rollback/`; conferência em `supabase/tests/relatorio_pedidos_parados_check.sql`.
- **Segredos (Edge Function):**
  - `SMTP_USER` e `SMTP_PASS`. O Rafael grava a senha no painel do Supabase; ela nunca aparece em conversa nem em arquivo;
  - o cron reaproveita `SYNC_CRON_SECRET` / `sync_producao_cron_secret`.
- **Acompanhar:** `select * from relatorio_envio_log order by id desc;`. Um envio por dia (`enviado`); duplicidade vira `pulado`.
- **Reenviar no mesmo dia:** chamar a função com `{"modo":"reenviar"}` (mesmo `net.http_post` do cron, trocando o body).
- **Teste para outro e-mail:** `{"modo":"teste","para":["..."]}` (assunto com `[TESTE]`).
- **Pausar:** `update relatorio_destinatarios set ativo = false where relatorio = 'pedidos_parados';`.
- **Desligar:** `select cron.unschedule(jobid) from cron.job where jobname = 'relatorio-pedidos-parados';`.
- **Trocar destinatário:** `update relatorio_destinatarios set para = array['novo@...'] where relatorio = 'pedidos_parados';`.
- **Entrada no ar (13/10/2026):**
  - 1º envio de teste (22:23) chegou **cru**: a denomailer 1.6.0 codifica assunto com caractere não-ASCII (o travessão "—") em quoted-printable e quebra a linha a cada 74 caracteres **dentro do cabeçalho**, então o leitor mostrou o e-mail inteiro como texto, com o anexo em base64. Correção: o assunto é só ASCII (hífen), com teste que impede a volta (`email.test.ts`). **Nunca pôr acento ou travessão no assunto** enquanto a biblioteca for essa.
  - 2º envio de teste aprovado pelo Rafael (~22:50); destinatária real cadastrada às 22:55; primeiro envio automático: quarta 14/10/2026 às 08:00.
  - A migration foi rodada pelo Rafael no SQL Editor (a ferramenta de migration da sessão do Claude foi bloqueada duas vezes).
- **Fora de escopo (por ora):** categorias de retorno, leitura da planilha devolvida, tela no painel para destinatários/log, aviso de falha por Telegram, outras etapas.

## §160 Visão Diária: card "Modem" separado do card "Banda Larga" (19/11/2026, pedido do Rafael)

- **Pedido:** "criar uma aba nova na visão diária que diferencie modem de banda larga". Em 18/11 o card Banda Larga
  mostrava 3, mas 2 eram Internet Móvel 5G+ 200GB (modem) e só 1 era fibra (800 Mega).
- **Causa:** o NEO manda fibra e modem no mesmo grupo `BANDA LARGA - Novo`. A diferença está só no nome do produto:
  fibra = `ULTRA VELOCIDADE 600/800 MEGA`; modem = `Claro Internet Móvel 5G+/Empresas ...GB`, `Wi-fi ...GB (Roteador)`,
  `200GB (Pen Modem)`.
- **Regra nova:** dentro de `BANDA LARGA - Novo`, produto com franquia em GB (`\d GB`), `MODEM`, `ROTEADOR`, `WI-FI`
  ou `INTERNET MÓVEL` conta no card **Modem**. O resto, inclusive pedido sem produto, continua em **Banda Larga**
  (fibra). Fica em `tipoVendaDe()` / `BL_MODEM_RE` no dashboard. Produto novo de modem sem esses termos: acrescentar
  o termo na expressão.
- **Como:** "Modem" é um grupo **virtual** (`BANDA LARGA - Modem`) na lista `DIARIA_TIPOS_VENDA`, logo depois de
  Banda Larga. `qtdTipoVenda()` e o clique do card usam `tipoVendaDe()`. Como `resumoDiaria().porTipo` é a fonte
  única (§153), os **relatórios das 17h e 21h** e o **Boletim da Manhã** também mostram "Banda larga" e "Modem"
  separados (rótulos em `RELATORIO_ROTULOS` e `BM_TIPOS_ROTULO`).
- **Não muda:** Contratos, Linhas, Valor, Ticket e o ritmo por hora. Banda Larga + Modem = o card antigo. A Projeção
  de Ganho, a TV Vendas e os Pedidos em Alerta continuam com a banda larga junta: o grupo virtual fica fora da lista
  da Projeção (`virtual: true`), senão aparecia uma linha "Modem" sempre zerada.
- **Conferência com dados reais (1º a 18/11, sem Proposta/Aguardando):** Modem em 03/11 (1), 05/11 (1) e 18/11 (2);
  todo o resto é fibra. Em 18/11: Banda Larga 1, Modem 2.
- **Testes:** `test_visao_diaria.js` (9 cards; 600/800 MEGA e 1 GIGA = Banda Larga; 5G 200GB, Empresas 10GB, Pen
  Modem, Roteador e Wi-fi = Modem; sem produto = Banda Larga; voz com GB segue voz; Banda Larga + Modem = total) e
  `test_relatorio_17h.js` (linha "Modem: 1" no texto). Suíte inteira: 111 passaram, 3 pulados, 6 falharam, as
  mesmas 6 que já falham na `oficial/main` e55f900 sem esta mudança (leads_painel_hoje, pedidos_alerta,
  producao_filtro_pessoas, proposta_manual_docs, proposta_timbrada, redesign_shell).
- **Publicação (19/11/2026 17:07, ok do Rafael):** o ar era `fd1508c5…` (igual ao oficial e55f900); novo MD5
  `03426ce5…`. Backup `~/deploy_backups/painel_clientes_apex_20261119_170735_antes_card_modem.html`.
  Reverter: copiar o backup de volta.

## §161 Meus leads: subaba "Prospecção" só para Caio e Lúria (19/11/2026, pedido do Rafael) — TEMPORÁRIA

- **Pedido:** passar para o painel a planilha de clientes do Caio e da Lúria (guias CAIO e LURIA), com um mini Kanban
  para tabular e mostrar de quem é cada cliente, botão de WhatsApp com mensagem e Ligar. **Sem integração** com a
  planilha: cópia única. Quem não tem telefone recebe, pela Nova Vida, o número principal com WhatsApp.
- **Quem vê:** quem está em `prospec_acesso` (Caio e Lúria, `leads_equipe` ids 1 e 3) e o admin. Botão
  `data-kb-aba="prospec"` no fim da barra do Meus leads; `prospec_pode()` decide no login.
- **Fila única:** os clientes entram em **Livres**, sem dono. **Pegar** vira dono e manda para Em contato; a trava é o
  `update … where dono_id is null` (dois ao mesmo tempo: um ganha, o outro vê "Esse cliente já foi pego por …").
  Colunas: Livres → Em contato → Retornar (data/hora obrigatória) → Venda / Sem interesse / Sem contato. Observação em
  todos. **Soltar** devolve para Livres. Só o dono (ou o admin) muda a etapa; o outro vê a ficha só para leitura.
- **Telefone:** o da planilha vale como está. Sem telefone, a consulta da Nova Vida (robô da §156, `origem =
  'prospeccao'`) escolhe: sócio de maior participação (empate: o primeiro) que tenha telefone → 1º celular com
  WhatsApp → 1º celular → 1º fixo (`prospec_escolher_numero`; `prospec_aplicar_nv` grava). Fixo não tem botão de
  WhatsApp.
- **WhatsApp:** abre `wa.me` com o texto "Olá, {sócio}! Aqui é {consultor}, da Claro Empresas. Estou entrando em
  contato sobre a {razão social}: temos condições especiais de internet e móvel para empresas. Posso te explicar
  rapidinho?" (editável antes de enviar). **Ligar:** copia o número e abre a aba do ProContact (igual à §121).
- **Banco:** `prospec_clientes` (uma linha por CNPJ; `dados` guarda todas as colunas originais da planilha) e
  `prospec_acesso`, RLS sem policy; acesso só pelas RPCs `prospec_pode/listar/pegar/mover`. Migration
  `20261119180000_prospeccao.sql`; verificação `supabase/tests/prospeccao_check.sql` (8 casos; ensaio com rollback
  OK em 19/11 18:43). Os dados da planilha **não** ficam no repo (repo público).
- **Painel:** atualiza a cada 1 min só com a subaba aberta; falha de rede mostra aviso; a ficha (janela) não perde o
  texto digitado na atualização. Testes: `test_prospeccao.js` (74). Suíte inteira: 111 passaram, 7 falharam, 3
  pulados — as mesmas 7 da `oficial/main` e525570 (leads_painel_hoje, pedidos_alerta, producao_filtro_pessoas,
  projecao_ganho, proposta_manual_docs, proposta_timbrada, redesign_shell; as 3 últimas por módulo que falta na
  máquina).
- **Publicação do painel (19/11/2026 19:00, ok do Rafael):** o ar era `03426ce5…` (igual ao oficial e525570); novo
  MD5 `ad7910cb…`. Backup `~/deploy_backups/painel_clientes_apex.html.20261119190020.bak`. Sem a migration no banco o
  botão fica escondido (o `prospec_pode` falha e vale "não").
- **Banco e carga (19/11/2026, ok do Rafael):** migration aplicada; carga de **176** clientes (não 179: 3 CNPJs
  estavam nas duas guias e ficou a linha da CAIO, que tinha telefone, com `dados.tambem_na_guia = 'LURIA'`). CAIO 18
  (15 com telefone), LURIA 158 (8 com telefone); 153 foram para a Nova Vida. A carga foi feita por SQL fora do repo.
- **Nova Vida (19/11/2026 ~19:15–19:50, ok do Rafael para rodar antes das 21h):** 153 consultas no usuário do Rafael
  (`origem = 'prospeccao'`, nenhuma reaproveitada de < 30 dias). Duas rodadas do robô e uma 2ª tentativa para os 4 que
  deram "A consulta não terminou a tempo.". Resultado: **145 com número** (134 com WhatsApp, 11 só celular/fixo),
  **7 sem sócios** e **1 erro**. No total, **168 dos 176** clientes têm número (144 com WhatsApp).
- **§161.1 Texto do WhatsApp de Black Friday (19/11/2026, pedido do Rafael):** o botão WhatsApp passa a abrir com o
  texto fixo "Olá! Estou entrando em contato porque você já tem uma linha da Claro, e temos uma oferta ESPECIAL de
  Black Friday de fibra PRA VOCÊ!" (`PROSPEC_WHATS_TEXTO`; sem nome do sócio, do consultor nem da razão social).
  O consultor ainda pode editar no WhatsApp antes de enviar. **Publicado em 19/11/2026 ~20:03 (SP), ok do Rafael:**
  o ar era `ad7910cb…` (igual ao 0a54119); novo MD5 `93cf52a1…`. Backup
  `~/deploy_backups/painel_clientes_apex.html.20261119230324.bak` (hora do servidor, UTC). Suíte: 111 ok, as mesmas 7
  falhas.
- **Retirar:** `delete from public.prospec_acesso;` esconde a subaba sem publicar. A remoção completa (botão, código,
  tabelas e funções `prospec_*`) é uma seção nova.

## §163 Consultar sócios também para a operação Campinas (23/11/2026, pedido do Rafael)

- **O que muda:** a aba **Consultar sócios** (§157/§158) aparece também para quem é da operação **Campinas**
  (consultores e o supervisor Jaime). Antes era só da Apex (`veAbasDaApex()`).
- **Painel:** `canSocios()` aceita `minhaOperacao()` em `apex` ou `campinas`. O time da Renovação continua sem a aba
  (usa a aba Sócios da ficha, §156). Teste: `test_socios_aba.js` (30).
- **Banco:** `socios_pode_avulsa()` libera `consultor` com `operacao in ('apex','campinas')`; admin e supervisor de
  qualquer operação já podiam. Migration `20261123180000_socios_campinas.sql`, aplicada em 23/11 com ok do Rafael e
  conferida simulando cada login (Campinas e Apex podem; Agência não).
- **Sem mudança:** limite de 20 consultas por pessoa por dia (somado com a Renovação), resultado guardado 30 dias,
  cada um vê só as próprias consultas.
- **Publicação (23/11/2026 14:54, ok do Rafael):** o ar era `93cf52a1…` (§161.1); novo MD5 `48bc0177…`. Backup
  `~/deploy_backups/painel_clientes_apex.html.20261123175436.bak` (hora do servidor, UTC). Diferença para o ar: só as
  duas linhas da §163. Suíte: 110 ok, 8 falhas — as 7 da §161 mais `test_conversao_vendas.js`, que falha igual no
  `281a2e3` sem a mudança.
- **Junto:** a Ana Júlia (cadastrada como Apex por engano) passou para `operacao = 'campinas'` no mesmo dia.

Próxima livre: §165 (§138.2 e §138.3 reservadas; §150 reservada pela biometria em Pedidos em Alerta; §162 reservada
pela consulta de sócios em lote, branch feat/socios-lote).

## §164 Sub-aba "Ranking" no Dashboard (23/11/2026, pedido do Rafael)

- **Pedido:** "crie uma sub aba de ranking, que por lá todos os consultores consigam visualizar claramente todos os
  rankings" — três rankings: Linhas (desempate pela receita), Fibra (modem e internet fixa) e Soluções digitais.
- **Onde:** sub-aba "Ranking" do Dashboard, depois da Visão Diária. Todos os logins que veem o Dashboard, inclusive a
  operação Campinas. **Apex e Campinas nunca se misturam**: cada um vê a própria operação; admin com "Apex + Campinas"
  vê dois blocos separados.
- **Conta:** pedidos pela data de cadastro (SP), sem Venda perdida, Devolvido, Proposta e Aguardando interação.
  Linhas = grupos `VOZ*` (igual ao card Linhas); Fibra = `BANDA LARGA*` e `NET - VIRTUA` (fibra, modem e internet fixa, como na §101; detalhe do modem pela §160);
  Digitais = `SVA MÓVEL`, `SVA FIXA`, `INCREMENTO DE MÓDULO`, `NET - TV`. Aparelho não entra.
  Desempate: receita do próprio ranking, depois nome. Grupo novo do NEO só entra se for acrescentado
  (`rankingCategoria` no dashboard).
- **Fora:** quem já está fora do Dashboard e, só no ranking, Anderson Teixeira Mizuta (`RANKING_FORA`).
- **Tela:** Hoje | Semana | Mês (+ meses anteriores); total do time; "sua posição" (nome do login no NEO pelo
  `consultor_neo`, senão o nome do perfil; sem par, a faixa não aparece); pódio em forma de pico; lista com seta
  (posição agora × fim de ontem, só quando o período termina hoje e começou antes) e barra proporcional ao líder;
  "Ainda sem venda" com a equipe da operação (`equipe_vendedores`). Sem Modo TV.
- **Como:** só no iframe do Dashboard, com os pedidos que ele já recebe; o painel de fora manda `__RANKING__`
  (`rankingEuNeo`, `rankingContexto`). O ranking só é montado quando a aba abre (e na sincronização, se estiver aberta). Nada mudou no banco.
- **Testes:** `test_dashboard_ranking.js` e `test_ranking_contexto.js`.
- **Spec e plano:** `docs/superpowers/{specs,plans}/2026-11-23-ranking*`.
- **Publicação (23/11/2026 19:02, ok do Rafael):** o ar era `48bc0177…` (igual ao oficial 1f47484); novo MD5
  `cb831d4c…`. Backup `~/deploy_backups/painel_clientes_apex_20261123_190244_antes_ranking.html`.
  Reverter: copiar o backup de volta.

## §165 CRM de acompanhamento na aba Renovação — funil 0–9, prioridade P1–P5 e Carteira Consolidada de 25/11 (25/11/2026, pedido do Anderson)

- **O quê:** a aba Renovação passa a ser um CRM de acompanhamento, sem mudar o menu nem o design: mesmas abas (Hoje, Carteira, Funil, Resumo, Proposta e fatura), mesmas classes.
- **Carteira:** só Bruno e Fabiana. Os clientes da Silvana foram redistribuídos; o histórico dela fica em Observações e em "Histórico (ORIGEM)" (`hist_origem`), e `consultor_anterior` guarda quem era o dono.
- **Movimentação (25/11):** NOVO 25/11, Permanece, Permanece – perdeu aptidão e SAIU da base 25/11. "SAIU" entra com `na_base = false`: os dados e o histórico ficam, mas o cliente sai da carteira ativa. A importação consolidada não usa mais `renovacao_marcar_fora` (a planilha diz quem saiu).
- **Apto:** APTO, 1 MÊS PARA APTO ou 2 MESES PARA APTO.
- **Fixa viável:** HP cabeado = "HP CABEADO" **e** HP livre venda = SIM **e** situação comercial diferente de bloqueada, baixada ou não liberada. "Sem fixa hoje" = coluna "Cliente fixa Claro?" diferente de "TEM FIXA".
- **Prioridade** (calculada no banco, `renovacao_prioridade`, e gravada em `prioridade`): P1 apto + fixa viável + fatura ≥ R$ 300; P2 apto + (fixa viável OU fatura ≥ R$ 300); P3 demais aptos; P4 não apto com fixa viável e sem fixa hoje; P5 sem oportunidade. A Carteira abre ordenada por prioridade (P1 primeiro, maior fatura, mais linhas); a fila "Sugeridos" da Central usa a mesma ordem.
- **Etapas do funil** (`status`, antes 1–7): 0-Não trabalhado, 1-Tentativa de contato, 2-Contato c/ decisor, 3-Qualificado, 4-Proposta enviada, 5-Negociação, 6-Ganho (pedido), 7-Ganho (ativado), 8-Perdido (motivo obrigatório), 9-Desqualificado. Conversão dos dados antigos: 1→0, 2→1, 3→2, 4→4, 5→5, 6→6, 7→8 (de/para também no histórico). Etapas 6–9 saem da fila de retornos. Ganho (6 e 7) exige linhas fechadas (`linhas_renovadas`); ao fechar (6–9) a data de fechamento é preenchida.
- **Campos de acompanhamento** (ficha, aba Atendimento): nº de tentativas (a etapa 1 soma +1), 1º e último contato, próxima ação e data (hora opcional), falou com o decisor, produto ofertado, linhas e valor da proposta, concorrente, motivo da perda, nº do pedido, data de fechamento, canal e observações. Listas de próxima ação, produto e concorrente: `RN_PROX_ACOES`, `RN_PRODUTOS`, `RN_CONCORRENTES` no `_template.html` (ajustar ali se a planilha usar outros nomes). Motivo da planilha fora da lista vira "Outro" e o texto original vai para a observação.
- **Painel por consultor** (aba Resumo, view `renovacao_resumo`): cobertura da carteira (trabalhados ÷ carteira), conversão (ganhos ÷ falou com decisor), propostas, ganhos, perdidos, linhas e valor ganhos, retornos atrasados, clientes em andamento (etapas 1–5) sem contato há mais de 7 dias, prioritários (P1/P2) sem toque; abaixo, "Funil por etapa" com a contagem e o % da carteira de cada consultor em cada etapa. A Central (Hoje) ganhou o cartão "sem contato há +7 dias" e a Carteira, a visão "Sem contato +7d" e o filtro de prioridade.
- **Kanban (Funil):** colunas 2 a 8. Proposta ligada: 5 = negociação, 6 e 7 = fechado ganho, 8 e 9 = fechado perdido, o resto = proposta enviada. Gerar proposta move 0–3 para 4.
- **Importação (só admin, no navegador — nenhum dado de cliente entra no repositório):** reconhece a aba "Carteira" da Carteira Consolidada (colunas ETAPA DO FUNIL, OPORTUNIDADE, MOVIMENTAÇÃO…); as colunas depois de "DIAS S/ CONTATO" vão para `dados_claro`. Para quem já existe: dados da Claro, consultor, movimentação, oportunidade, fatura, fixa viável e prioridade atualizam sempre; **o atendimento do painel prevalece** — a planilha só preenche quem ainda está em 0, sem contato e sem tentativas; observações só se estiverem vazias. A planilha antiga do time (STATUS 1–7) continua aceita, convertida pelo de/para acima.
- **Banco:** migration `20261125150000_renovacao_crm.sql` (novas colunas, status 0–9, `renovacao_prioridade`, `renovacao_estagio`, trigger de validação, view `renovacao_resumo` e `renovacao_importar`). Conferência: `supabase/tests/renovacao_crm_check.sql` (desfaz tudo). O consultor continua só alterando o atendimento (RLS e trigger); campos da Claro, fatura, fixa viável, movimentação e consultor anterior são só do admin.
- **Testes:** `test_renovacao_crm.js` (novo) e os 20 `test_renovacao_*.js` ajustados à numeração 0–9. As falhas que já existem na `main` (caderno, leads_kanban, leads_painel_hoje, mailing_sql, meus_leads_redesign `/ leva para a busca`, pedidos_alerta, producao_filtro_pessoas, proposta_manual_docs, proposta_timbrada, redesign_shell, tv_vendas_meta_tela) continuam as mesmas.
- **Publicação:** pendente (banco + painel juntos, com ok do Anderson). Depois, o admin importa a `Carteira_Consolidada_2511.xlsx` em Resumo → Importar base.
- **Reorganização da tela (25/11, pedido do Anderson, estilo Pipedrive):** a aba abre no **Funil** (kanban, colunas 0 a 8; 9-Desqualificado só na Lista). No topo: indicadores (carteira, atrasados, sem contato +7d, negociação, linhas ganhas), busca, filtro de prioridade e atalhos "Fila de hoje", "Atrasados" e "Sem contato +7d". Cada coluna mostra 20 cartões e "Mostrar mais" (a coluna 0 tem centenas). O cartão traz prioridade, linhas, fatura/valor, próxima ação com data e dias parado; arrastar muda a etapa (6, 7 e 8 abrem a janela de fechamento). Sub-abas: Funil | Lista | Fila de hoje | Painel | Proposta e fatura. A ficha virou tela única, sem abas: etapas clicáveis, próximo passo em destaque, atendimento, e seções recolhíveis (histórico de atividades aberto; propostas, dados da Claro e sócios fechados). Visibilidade: o consultor vê só os próprios clientes (RLS); admin e supervisor veem todos e filtram por consultor.
- **Filtros de oportunidade (25/11, pedido do Anderson):** valem no Funil e na Lista e ficam guardados ao trocar de sub-aba. Aptidão (aptos, apto agora, 1 mês, 2 meses, quase apto, não apto), fixa (viável, fixa nova = viável e sem fixa hoje, sem fixa hoje, já tem fixa), oportunidade, prioridade, faixa de fatura (a partir de R$ 300/500/1.000 ou abaixo de 300), faixa de linhas (até 5, 6 a 15, 16+), movimentação 25/11 (novo, permanece, perdeu aptidão), cidade e DDD. Ordens: prioridade, maior/menor fatura, **maior/menor valor por linha** (fatura ÷ linhas de voz; sem fatura vai por último), mais/menos linhas, retorno mais próximo e há mais tempo sem contato. Atalhos: Melhores oportunidades (P1), Aptos de maior valor por linha, Aptos com fatura alta (R$ 500+), Fixa nova, Quase aptos e Novos da base 25/11. "Limpar filtros" mantém o consultor. Uma linha de sumário mostra quantos clientes, a fatura somada e o valor médio por linha do que está filtrado. A Lista ganhou as colunas Fatura/mês e R$/linha.
- **Quentes, metas do dia e filtros salvos (25/11, pedido do Anderson):** (1) "Quente" = cliente P1 ainda aberto (etapas 0–5) sem toque há mais de 3 dias ou nunca tocado; aparece como selo no cartão e na Lista e tem atalho próprio. (2) Metas por consultor, no topo do Funil: 30 contatos e 5 propostas por dia (`RN_META_DIA` no `_template.html`); contatos = clientes com último contato hoje; propostas = clientes que entraram hoje na etapa 4 ou ganharam proposta hoje. Para o gestor sem consultor escolhido, a meta é a soma do time. (3) Cada consultor guarda seus filtros favoritos ("Salvar filtro", "Meus filtros", "Excluir"), no navegador dele (`localStorage`, chave por usuário); não vão para o banco.
- **Aptidão simplificada, CNPJ rápido e indicadores recolhíveis (25/11, pedido do Anderson):** o filtro Aptidão tem Todos, Aptos (= apto agora), Apto M+1, Apto M+2 e FIXA - Não Apto (saíram "Aptos (todos)" e "Quase apto"; os atalhos de aptos usam "apto agora"). Cada cartão do Funil, linha da Lista e a ficha mostram o CNPJ com o botão "CNPJ", que copia o número formatado (00.000.000/0000-00) para consultar no Solar, sem abrir a ficha. O Funil tem o botão "Ocultar/Mostrar indicadores" (lembrado no navegador) para deixar a tela só com o funil.

  - **Ficha do cliente: anotações, contatos atualizados, anexos e extras** (migration `20261125200000_renovacao_notas_contatos_anexos.sql`; aplicar no banco ANTES de publicar o painel, pois a lista passa a ler `melhor_horario` e `etiquetas`):
    - **Anotações** (`renovacao_notas`): texto de 1 a 2000 caracteres, com data e autor; podem ser fixadas. Apagar/fixar: só quem criou e o admin.
    - **Contatos atualizados** (`renovacao_contatos`): nome, cargo, telefone (só dígitos, 10 a 13), e-mail, decisor e principal (no máximo um principal por cliente). Os dados do administrador oficial da Claro (`dados_claro`, telefone da base) **nunca são alterados**: aparecem como "Dado oficial da Claro". WhatsApp, Ligar e E-mail da ficha usam o contato principal; sem principal, usam o telefone da Claro. Apagar: só quem criou e o admin.
    - **Anexos** (`renovacao_anexos` + bucket privado `renovacao-anexos`, caminho `<id do cliente>/<arquivo>`): tipos fatura, proposta, documento e outro; PDF/imagens/Office permitidos, até 10 MB. Abertura por link temporário (120 s). Apagar: só quem criou e o admin.
    - **Extras no atendimento**: melhor horário (Manhã, Tarde, Noite, Horário comercial) e etiquetas (até 10, 30 caracteres, sem repetição).
    - Visibilidade e gravação seguem a mesma RLS da carteira (quem vê o cliente vê/anota/anexa).
  - **Tela inicial por perfil (25/11):** consultor do time de Renovação abre o painel direto na aba Renovação (Funil); os demais perfis continuam no Dashboard de Produção. Produto ofertado ganhou "Renovação + Incremento", "Incremento" e "Incremento Portin". A ficha do cliente abre como janela central (tela cheia no PC), em blocos com título.
  - **Atividade do time (25/11, ampliada em 26/11 a pedido do Anderson):** subaba só para admin e supervisor, ao lado de "Proposta e fatura". Abre em **Hoje** e mostra, em linha do tempo, tudo o que cada consultor fez: anotações, mudança de etapa, atendimento salvo (quais campos mudaram e a observação), contato cadastrado, anexo enviado e troca de consultor feita por uma pessoa (a redistribuição automática não entra). Filtros: período (hoje, 7 dias, 30 dias, tudo), consultor (também pelos chips com a contagem de cada um), tipo e busca por texto/empresa/consultor. "Atualizar" lê de novo; a subaba também lê de novo a cada visita. O botão da empresa abre a ficha; "Exportar Excel" baixa o que está filtrado (`atividade_renovacao_AAAA-MM-DD.xlsx`). Consultor não vê a subaba nem entra nela.
  - **Histórico de atendimento (26/11, migration `20261126120000_renovacao_historico_atendimento.sql`, aplicada):** o gatilho `renovacao_carteira_historico` passou a gravar, além de etapa e consultor, um registro `atendimento` por alteração salva, com os campos que mudaram em `para` (próxima ação, retorno, canal, tentativas, falou com o decisor, produto ofertado, concorrente, proposta, melhor horário, etiquetas, motivo da perda, fechamento, observação) e a observação (até 500 caracteres) em `nota`. Sem mudança não grava. A regra `renovacao_historico_campo_check` aceita `atendimento`. A ficha mostra esses registros em "Histórico de atividades".
  - **Prioridade v2 (25/11, pedido do Anderson; substitui a regra de prioridade acima):** migration `20261125220000_renovacao_prioridade_v2.sql` (aplicada). "Fixa nova" = fixa viável (HP cabeado e livre para venda) e sem fixa hoje. Só entra em P1–P4 quem está apto AGORA: P1 fixa nova e 4 ou mais linhas; P2 fixa nova e 1 a 3 linhas; P3 sem fixa nova e 4 ou mais linhas; P4 sem fixa nova e 1 a 3 linhas; P5 apto em 1 ou 2 meses (com ou sem fixa); P6 não apto com fixa nova; o resto fica sem prioridade (nulo). Calculada no banco (`renovacao_prioridade(apto, fixa_viavel, tem_fixa, linhas_voz)`) e recalculada pelo gatilho `renovacao_carteira_validar`; a carteira inteira foi recalculada sem gerar histórico. Volumes no dia: P1 152, P2 192, P3 348, P4 562, P5 390, P6 1.165, sem prioridade 71. "Quente" continua sendo P1 aberto sem toque há mais de 3 dias.
  - **Divisão da carteira (25/11, pedido do Anderson):** clientes já atendidos (etapa acima de 0, contato ou tentativa) ficaram com seus consultores; os 2.632 sem nenhum contato foram divididos entre Luria Lourenço, Fabiana e Bruno com quantidade de clientes, linhas e aptos parecidos (877 a 878 clientes, cerca de 3.500 linhas e 346 aptos agora cada), com prioridade de fixa nova para a Luria (796 de 878). Cada troca ficou no histórico do cliente (campo consultor). Silvana saiu do time de Renovação.
  - **WhatsApp e Ligar com escolha do telefone (26/11, pedido do Anderson):** na ficha, se o cliente tem mais de um telefone (cadastro oficial da Claro + contatos que o consultor cadastrou), os botões WhatsApp e Ligar abrem um menu com cada número e a origem ("Cadastro Claro (oficial)" ou nome/cargo do contato, com "principal" e "decisor"); com um número só, o botão abre direto. Números iguais aparecem uma vez. O dado oficial da Claro continua intacto. O E-mail usa o contato principal (ou o primeiro com e-mail).
  - **Proposta: Claro Monitor por linha, Solução digital e Conectividade (26/11, pedido do Anderson):** (1) cada grupo de linhas da tela Gerar proposta (renovação, aquisição/portabilidade e incremento) ganhou a caixa "Claro Monitor (+R$ 5,00/linha)", desmarcada por padrão. Os planos Claro pós do book já trazem o Monitor no valor (§145, `CLARO_MONITOR_INCLUSO`); marcar a caixa soma mais R$ 5,00 por linha do grupo (`aplicaMonitorLinha`) e o documento mostra "(com Claro Monitor)" na linha; usar só para cobrar o Monitor à parte. (2) "Outras ofertas" ganhou categoria (Outro, Solução digital, Conectividade) e botões "+ Solução digital" e "+ Conectividade"; no documento o item sai como "Solução digital — nome" ou "Conectividade — nome". (3) O modo manual passou a ter as categorias Solução digital e Conectividade. Sem tabela de preços: produto, valor e quantidade são digitados pelo consultor.

## §167 Agente de IA no WhatsApp corporativo fora do expediente (25/11/2026, pedido do Rafael)

**O que faz.** Fora do expediente do §146, o assistente virtual (Claude, `claude-opus-5-5`) responde no WhatsApp corporativo, coleta a ficha do pedido (nome, CPF, CNPJ, serviço; linhas móveis por modalidade com números e fatura; internet fixa com velocidade, CEP/número e CNH; outro interesse) e guarda os documentos. O consultor só sobe a venda no NEO. Fase 1 **sem preço**: nunca fala preço/valor/desconto, prazo ou disponibilidade, nunca pede senha/código/cartão, nunca diz que é pessoa, nunca responde dentro do expediente. Spec e plano: `docs/superpowers/specs/2026-11-24-whatsapp-agente-noturno-design.md` e `docs/superpowers/plans/2026-11-24-whatsapp-agente-noturno.md`. (Nasceu como "§165"; renumerado porque a §165 da oficial é o CRM da Renovação e a §166 está reservada.)

**Peças.**
- Edge Function `whatsapp-webhook` (verify_jwt=false): GET de verificação da Meta; POST da Meta com `X-Hub-Signature-256`; POST do cron com `x-cron-secret` (Vault `wa_agente_cron_secret`). Secrets: `WA_TOKEN`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`, `WA_PHONE_ID`, `ANTHROPIC_API_KEY`.
- Tabelas `wa_conversas` e `wa_mensagens` (RLS sem acesso direto), bucket privado `wa-documentos` (10 MB; leitura só pela regra `wa_documentos_ler` → `wa_pode_ver_documento`: dono do lead ou gestor; link de 5 min).
- `config.wa_agente` = `{"modo": "desligado" | "ensaio" | "ligado", "numeros_ensaio": [...], "max_respostas_noite": 40}`.
- Lead: ficha com nome + CNPJ ou nome + serviço cria/liga o lead pelo telefone (DDD + últimos 8 dígitos); telefone novo entra por `leads_entrada2` com `origem_entrada = 'whatsapp'` e id `wa:<1º wamid>` (distribuído pelo §146).
- Cron `wa-agente-tick` (1 em 1 min): responde o que ficou sem resposta à noite (só mensagens recebidas fora do expediente); `wa-agente-limpar` (diário): apaga mensagens e documentos com mais de 90 dias.
- Painel (Meus leads): selo 📱 Pronto para subir / Em andamento / Precisa de humano no cartão; bloco "Ficha do WhatsApp" na ficha com os documentos; avisos na faixa da Equipe (`wa_erro`, `wa_sem_mensagens` = 48 h sem mensagem → abrir o WhatsApp Business no celular).

**Regras de segurança da operação.** Mensagem do consultor (eco do WhatsApp Web) à noite silencia o agente naquela conversa até o expediente. `pedir_humano`, 40 respostas na noite ou 3 falhas seguidas → `precisa_humano` + silêncio. Falha do Claude: 1 nova tentativa, aviso fixo ao cliente uma vez por noite, tick tenta de novo depois de 10 min. Resposta pronta depois que o expediente abriu não é enviada.

**Desvios da spec.** `verificar_cnpj` não é ferramenta do modelo (o `salvar_ficha` consulta sozinho); documento abre por regra do bucket + link assinado; contador de 40 zera quando o tick roda no expediente.

**Expediente.** Passa a seg–sex 14:00–21:12 (chave `expediente` em `config.leads_distribuicao`, preservando `extras`) no dia de ligar o agente.

**Estado em 26/11.** Painel publicado (25/11); banco aplicado e conferido (check OK 1–12; o 13 só roda à noite), função `whatsapp-webhook` v1 e cron no ar (tick 200 "ok" a cada minuto), `modo = desligado`. Falta: app da Apex na Meta + coexistência + secrets (Rafael), webhook na Meta, roteiros com o Claude real, ensaio no celular do Rafael, ligar (+ expediente 14:00–21:12).

### §167.1 Agente vira consultor de vendas e passa a falar preço (01/12/2026, pedido do Rafael)

Pedido do Rafael: o agente deve agir como consultor de vendas (apresentar a Apex, argumentar, tratar "está caro" e pedido de desconto, oferecer combo com fibra, frases que nunca usa). Fim da "Fase 1 sem preço".

- **Só muda o prompt** (`whatsapp-webhook/prompt.ts`); ficha, ferramentas e banco seguem iguais. O agente ainda se apresenta como assistente virtual.
- **Tabela no prompt:** cópia da Gerar Proposta (`OFFERS_MOBILE_BOOK` + Claro Monitor de R$ 5 do §145, `CLARO_FIBRA` com preço "Combinado", `CONVERGENCIA_OFERTAS` 800 Mega + 12GB/40GB). Ficam de fora: regional 15GB e 60GB de portabilidade (dependem do DDD), Pág. 60 (input manual) e planos exclusivos de portabilidade (o agente só diz que existem). Fibra sem móvel: o consultor passa o valor. **Mudou o book: atualizar o `_template.html`, o `prompt.ts` e `VALORES_TABELA` no `cenarios.ts`.**
- **Ancoragem:** abre no 100GB (ou 80GB para quem usa pouco) e desce 100 → 80 → 30 → 20. Com a Black Friday, 80GB (R$ 59,99) custa o mesmo que o 40GB e menos que o 70GB, e 20GB (R$ 39,99) custa menos que o 12GB, por isso 70, 40 e 12 saem da escada (o agente só fala deles se o cliente pedir).
- **Continua proibido:** desconto, brinde, condição fora da tabela, prazo, cobertura/disponibilidade, pressão falsa. Pedido de desconto fica na conversa para o consultor avaliar (a ficha não tem campo de observação).
- **Roteiros (`cenarios.ts`):** "falou preço" virou "preço fora da tabela" (todo `R$` citado tem de estar em `VALORES_TABELA`), mais "deu desconto" e "pressão falsa"; roteiros novos "está caro", "pede desconto" e "tem loja". Rodar com o Claude real antes de ligar o agente.
- **Publicar:** só a função `whatsapp-webhook` (com ok do Rafael); painel não muda.

### §167.2 Ordem da oferta, DDD regional, Monitor e plano escolhido (01/12/2026, pedido do Rafael)

Ajustes do Rafael sobre o §167.1:

- **Ordem:** enquanto houver Black Friday na tabela, a primeira oferta é a Black Friday (destaque: 80GB por R$ 59,99); depois a escada 100GB → 80GB → 30GB → 20GB.
- **DDD regional:** `estadoTexto` passa ao agente o DDD do WhatsApp (`chaveTelefone`) e se ele é de 12 a 19. Nesse caso o agente conta logo que há oferta específica para o DDD: 60GB de portabilidade por R$ 59,99 e combo 1 Giga + 15GB por R$ 199,89 (Monitor incluso). Compara com honestidade (se outro plano dá mais pelo mesmo valor, diz) e o consultor confirma pelo endereço da empresa. O 15GB regional só se o cliente pedir.
- **Claro Monitor:** incluso em todas as linhas de todo pedido; o resumo final da ficha sempre lembra.
- **Plano escolhido:** campo novo `plano` na ficha (`ficha.ts`, texto de 3 a 300 caracteres, ferramenta `salvar_ficha`), com quantidade e valor. Aparece na ficha do WhatsApp no painel ("Plano escolhido", `kbWaFichaHtml`). Não entra em `faltando()`: a ficha fica pronta mesmo sem plano.
- **Combo:** o texto deixa de dizer "mais barato que contratar separado" (o preço é a soma exata fibra + plano); a vantagem é o Mega Bônus de 50GB.
- **Roteiros:** "DDD regional" (telefone 19) e "fecha plano" (confere `ficha.plano`); `199,89` entra em `VALORES_TABELA`.
- **Publicar:** a função `whatsapp-webhook` e o painel (linha "Plano escolhido"), cada um com ok do Rafael.

### §167.3 Agente não depende do consultor; sempre oferece fibra e mais linhas (01–02/12/2026, pedido do Rafael)

- **Sem apresentação:** a primeira resposta só cumprimenta e responde; não diz que é assistente virtual nem que os consultores voltam depois (se perguntarem se é robô, diz que é assistente virtual). Publicado na função v9 (01/12 20:55).
- **Regra principal do prompt:** "SEU TRABALHO É FACILITAR A VIDA DO CONSULTOR. ENTÃO NÃO DEPENDA DO CONSULTOR PARA NADA: O ÚNICO TRABALHO DO CONSULTOR DEVE SER SUBIR O PEDIDO." O agente compara a fatura atual com a tabela, responde objeções e manda o resumo por escrito sem empurrar para o consultor. Só fala dos consultores no fim (ficha completa ou `pedir_humano`).
- **Sempre oferece:** fibra em todo atendimento de linha móvel e mais linhas novas (sócios, equipe, chip reserva), uma vez cada, sem insistir.

### §167.4 Agente conhece os outros produtos do book, mas só fala se o cliente perguntar (02/12/2026, pedido do Rafael)
- Fonte: book Canais e Sinergia PME de outubro/2026. Entrou no `prompt.ts` só o que se fala ao cliente (produto, valor,
  benefício, fidelidade/adesão da TV): TV por assinatura (Compacto HD R$ 84,90; Corp HD ou Corp 4K R$ 144,90, conforme o
  endereço; ponto adicional R$ 29,90 e 4K R$ 39,90), telefone fixo (Claro fixo Brasil e Mundo, 1 a 8 linhas), fibra 400 Mega,
  5 e 10 Giga, Wi-Fi Mesh e Pontoultra, IP fixo, McAfee avulso, Microsoft 365, Site Pronto, maquininha Bin, Gestor online,
  Claro clube e Claro flex (não vendido pela Apex). Nada interno (comissão, sistemas, regionais, política de canal).
- Regra: o agente NÃO oferece esses produtos; a oferta continua móvel + fibra + mais linhas. Se o cliente quiser contratar,
  vai em `outro` na ficha (produto e valor). Tabela móvel, escada e combos da §167.1–§167.3 não mudaram.
- Roteiros (`cenarios.ts`): roteiro "TV preço"; valores do book aceitos só exatos (`VALORES_BOOK`, fora das somas); quebra se
  o agente citar produto do book sem o cliente ter perguntado.

## §168 Gerar Proposta: Claro Monitor opcional — todas, nenhuma ou só as linhas escolhidas (26/11/2026, pedido do Rafael)

Pedido do Rafael: na hora de gerar a proposta, poder incluir ou não o Claro Monitor e escolher se ele vale para todas as linhas ou só para as que o consultor escolher. Ajusta o §145, onde o Monitor estava sempre embutido no preço.

- **Onde:** caixa "Claro Monitor (+R$ 5,00 por linha)" na tela da proposta, logo abaixo de "Consolidar valores". É a mesma tela aberta pela Gerar Proposta, pela Analisar Fatura e pela Renovação, então vale nas três (escolha do Rafael). Não aparece no modo manual, que continua 100% livre.
- **Opções:** "Incluir em todas as linhas" (**padrão**, igual ao §145), "Incluir só nas linhas que eu escolher" e "Não incluir". Estado: `proposalState.monitorModo` = `todas` | `selecionadas` | `nenhuma`.
- **Só nas escolhidas:** a proposta trabalha com grupos (qtd × plano), então cada grupo de renovação, de linhas novas/portabilidade e de incremento ganha o campo "Com Monitor" (quantas linhas daquele grupo levam o Monitor; nasce com todas). Fica em `qtdMonitor` no grupo, limitado à quantidade do grupo.
- **Preço:** `OFFERS_MOBILE` continua com o Monitor no valor (§145) e os rótulos das ofertas mostram esse valor. Em `computeProposal()`, `dividirPorMonitor()` separa cada grupo em "com Monitor" (preço do catálogo) e "sem Monitor" (preço do book, −`CLARO_MONITOR_INCLUSO`). Resumo, total e Word/PDF usam esses grupos já divididos.
- **Documento:** em "só nas escolhidas", a linha com Monitor sai como "4× 100GB + Claro Monitor — R$ 94,99/linha" e a outra parte como "6× 100GB — R$ 89,99/linha". O selo "Claro Monitor" dos benefícios só aparece se alguma linha leva o Monitor (some com "Não incluir"). Os combos de convergência e o "Consolidar valores" seguem iguais (o total consolidado já sai com a soma certa).
- **Proposta reaberta pelo funil:** volta em "todas" (o funil não guarda os planos, só cliente e tipo).
- **Testes:** `test_monitor_modo.js` (16). Os de proposta seguem passando: outras ofertas, consolidar valores, incremento, renovação multiplano, convergência (2), PDF, proposta colapsada, plano atual GB, Analisar Fatura, modo manual e funil.
- **Publicação (26/11, ok do Rafael):** painel no ar era `31fbb674…` (= oficial/main); novo MD5 `d5bcc635…`. Backup `~/deploy_backups/painel_clientes_apex_20261126_antes_monitor_168.html`. Suíte: 117 passam; as 5 falhas são as mesmas da oficial limpa (conversão, leads hoje, pedidos alerta, filtro pessoas, redesign shell) e as 2 de documento (`test_proposta_manual_docs`, `test_proposta_timbrada`) passam com o módulo `docx` instalado.
- **Reverter:** copiar o backup do painel.

## §169 Aba Portabilidade — controle do SMS da Anatel (26/11/2026, pedido do Anderson)

- **Problema:** cliente que traz a linha de outra operadora precisa responder **SIM** ao SMS da Anatel; muitos não recebem ou ignoram, e o reenvio não era controlado.
- **Aba "Portabilidade"** (grupo Vendas): Kanban com **um card por cliente (CNPJ) + consultor**, mostrando quantas linhas e **o número de cada linha**. Escopo: todos os pedidos `VOZ - Portabilidade` cadastrados no mês (seletor de mês, 4 últimos).
- **Colunas:** Aguardando SMS → SMS reenviado → Cliente sem resposta → Confirmou (aguardando portar) → **Portado**. As 4 primeiras são manuais (arrastar ou na ficha); **Portado é automático** (todas as linhas do cliente `CONCLUIDO` no Neo). Clientes só com linhas `VENDA PERDIDA`/`DEVOLVIDO` saem do quadro (aparecem só na contagem do sumário). Linha perdida/devolvida de um cliente com outras abertas fica riscada no card.
- **Ficha do card:** lista de linhas (número, pedido, etapa Neo), "Copiar números", "Reenviei o SMS" (contador; da coluna Aguardando SMS passa para SMS reenviado), etapa, próximo retorno, observação e histórico (quem/quando). Retorno vencido fica em destaque; filtros: busca (cliente/CNPJ/telefone), consultor (gestor), "Retorno atrasado", "Sem retorno agendado"; exporta Excel (uma linha por número).
- **Acesso:** consultor vê só os clientes dos seus usuários Neo (`consultor_neo`); admin/supervisor veem todos. Time de Renovação não vê a aba. Os telefones vêm de `producao_neo_raw` (só admin lê direto), por isso tudo passa por RPCs `SECURITY DEFINER` (`portabilidade_quadro`, `portabilidade_registrar`, `portabilidade_historico_cliente`); as tabelas `portabilidade_controle` e `portabilidade_historico` têm RLS ligada e nenhuma policy (sem acesso direto).
- Migração: `supabase/migrations/20261126140000_portabilidade_kanban.sql`; conferência: `supabase/tests/portabilidade_check.sql`. Teste: `test_portabilidade_kanban.js`.
- **Desistiu / Perdida (26/11):** 6ª coluna com **motivo obrigatório** (não recebeu o SMS; ignorou o SMS e não atende mais; quer ficar na operadora atual; multa ou fidelidade; número errado ou não é o titular; sem contato após várias tentativas; outro). Arrastar para a coluna abre a ficha pedindo o motivo; dá para reabrir (mover para outra etapa limpa o motivo; o histórico registra). Clientes cujos pedidos todos foram `VENDA PERDIDA`/`DEVOLVIDO` no Neo entram nessa coluna como "Perdida no Neo", somente leitura e **escondidos** atrás do botão "Mostrar encerrados do Neo". O sumário mostra a contagem de desistências por motivo. Migração: `20261126170000_portabilidade_desistiu.sql` (RPC `portabilidade_registrar` ganhou `p_motivo`; recusa mover pedido já encerrado no Neo).

## §166 Movimentações dos pedidos: APIs Movimentação + Atualizações da Xeotech (24/11/2026, pedido do Rafael)

- **Status:** **NO AR.** Banco, Edge Function `sync-pedidos-neo` (v1) e crons desde 26/11 22:05 (27/11: 103 execuções,
  0 falhas); painel (aba Movimentações) publicado em 27/11 (MD5 `47f5b865`).
- **Objetivo:** (1) linha do tempo de cada pedido (etapas, quanto tempo em cada uma, anotações da BKO); (2) aba
  **Movimentações** com Feed do dia, Tempo por etapa e Vendas perdidas; (3) auditoria das vendas perdidas com selo e
  "motivo real".
- **Dados (Supabase):**
  - `pedido_movimentacoes` = o **filme**: uma linha por passagem em etapa, chave `(pedido_id, etapa_id, entrou_em)`;
    passagem aberta tem `saiu_em` nulo e fecha no upsert seguinte.
  - `pedido_anotacoes` = o **diário**: só cresce; chave única `(numero_pedido, atualizado_em_neo, md5(texto))` e só grava
    se o texto for diferente da última nota guardada do pedido (a API repete a última nota quando o pedido é mexido
    por outro motivo). `tipo` = `bko_status`, `venda_perdida` ou `livre`.
  - `neo_pedidos_sync_log` (janelas de cada API), `vp_motivo_equivalencia` (status da BKO ↔ categoria do consultor;
    hoje 1 linha: Restrição de Crédito ↔ NÃO APROVADA) e `venda_perdida_auditoria` (motivo real decidido).
  - Nenhuma tabela nova guarda nome do cliente, CNPJ ou `complementos`. RLS ligado e **sem policy**: o painel lê só por
    RPC `security definer` (`pedido_linha_do_tempo`, `movimentacoes_feed`, `movimentacoes_parados`,
    `movimentacoes_tempo_etapa`, `vendas_perdidas_auditoria`, `venda_perdida_definir_motivo`).
- **Sincronização:** Edge Function `sync-pedidos-neo` (token no secret `NEO_PEDIDOS_TOKEN`, nunca em log; chamada só
  pelo cron com `x-cron-secret`). A janela termina 2 min antes de agora; janela máxima de 24 h (Atualizações) e 7 dias
  (Movimentação); falha não avança a janela. Horários da API são de SP sem fuso (viram `-03:00`).
- **Agenda (pg_cron):** Atualizações a cada 10 min das 08 às 22 h SP (`:03 … :53`) e 1x/h fora disso; Movimentação
  `:08` e `:38`. Carga inicial desde 01/09 por uma linha "semente" no log (o cron anda 7 dias por execução, à noite).
- **Quem vê:**

  | Cargo | Aba Movimentações | Gaveta do pedido | Motivo real |
  |---|---|---|---|
  | admin | tudo | qualquer pedido | define |
  | supervisor | só a operação dele (Apex ou Campinas) | pedidos da operação | define |
  | consultor | não vê | só os pedidos dele | não |
  | agência | não vê | não | não |

  Operação do pedido = operação do consultor (`consultor_neo` → `profiles`); pedido sem consultor ligado conta como Apex.
- **Selos da venda perdida** (nesta ordem): ↩️ saiu da VP › 🔁 devolvido e perdido (etapa anterior `DEVOLVIDO` e quem
  devolveu não foi o consultor) › ✅ confere (status da BKO equivale ao motivo do consultor) › ⚠️ motivo diferente ›
  ❔ sem como conferir. Alerta por consultor quando ⚠️ + 🔁 passam de 30%. O motivo do consultor vem da movimentação,
  senão do diário, senão da `producao_atividades`.
- **Decisões do plano:** "autor provável" de uma nota só quando houve passagem de etapa entre 10 min antes e 1 min
  depois dela; "Parados agora" conta só a última passagem e ignora `CONCLUIDO` e `VENDA PERDIDA`; a aba usa
  `data-tab="movpedidos"` (já existe `movimentacao` = Upload Dash).
- **Limites:** o diário só existe a partir da entrada no ar (a Atualizações mostra só a última nota de cada pedido),
  então VPs antigas ficam quase todas em ❔. Pedido à Xeotech: expor o log completo da movimentação.
- **Dashboard:** em Pedidos em Alerta e Vendas Perdidas o número do pedido abre a gaveta.
- **Arquivos:** `supabase/functions/sync-pedidos-neo/` (`pedidos.ts`, `index.ts`),
  `supabase/migrations/20261124120000_movimentacoes_pedidos.sql` e `…120100_movimentacoes_pedidos_cron.sql`,
  módulo `mp*` no `_template.html`.
- **Testes:** `pedidos.test.ts` (`node --test`), `supabase/tests/movimentacoes_pedidos_check.sql` (dry-run com
  rollback), `test_movpedidos.js` e um assert em `test_vendas_perdidas.js`.
- **Desligar:** `select cron.unschedule(jobid) from cron.job where jobname like 'neo-pedidos-%';`
- **Spec e plano:** `docs/superpowers/{specs,plans}/2026-11-24-movimentacoes-pedidos*`.

## §170 Consulta Pedido no NEO, sob demanda, na gaveta do pedido (27/11/2026, pedido do Rafael)

- **Status:** **NO AR** em 27/11: migration aplicada (checagem SQL ok), Edge Function `consulta-pedido-neo` v1
  (verify_jwt) e painel (MD5 `47f5b865`). Falta a primeira consulta real, com ok do Rafael, fora dos minutos de cron.
- **O que faz:** na gaveta do pedido (§166), o card **No NEO** mostra a última Consulta Pedido da Xeotech (etapa no NEO,
  resumo e itens/linhas). **Admin e supervisor** (só pedidos que podem ver) clicam em **Consultar no NEO agora**; o
  consultor vê a última consulta, sem botão. Sem `pedido_id` (pedido sem movimentação desde 01/09) o botão fica desligado.
- **Correção da etapa:** o nome da etapa do NEO é comparado sem acento, sem " (NEOCRM)" e em maiúsculas com as etapas que
  o painel já usa. Se bater e for diferente, corrige **todas as linhas** do pedido em `producao_pedidos_neo` com o nome do
  painel (o gatilho grava no histórico com origem `sync`). Se não bater (ex.: LIBERAÇÃO DE HP), só mostra o aviso. A
  próxima sync que trouxer o pedido sobrescreve, e está certo: o NEO é a fonte.
- **Dados:** `pedido_consulta_neo` (uma linha por pedido, a última consulta) e `neo_consulta_log` (uma linha por chamada,
  gravada antes de chamar). **Não guarda** nome, CPF/CNPJ, telefone e e-mail do cedente nem o endereço completo do cliente
  e da instalação (só cidade/UF). RLS ligado sem policy; a gaveta lê pela `pedido_linha_do_tempo`.
- **Limite da Xeotech (dividido com a §166):** `consulta_pedido_preparar` recusa **sem chamar** a API quando faz menos de
  130 s do fim de qualquer chamada de pedidos, quando já houve 2 nos últimos 10 min (a consulta seria a 3ª) ou quando
  um cron da §166 dispara em até 150 s (ou acabou de disparar). Responde "tente em X min". Trava por `pg_advisory_xact_lock`
  para dois cliques ao mesmo tempo. Os horários do cron estão copiados na `consulta_espera_s`: mudou o cron, mudar lá.
- **Edge Function** `consulta-pedido-neo` (verify_jwt ligado): permissão e vaga com o login de quem clicou; token
  `NEO_PEDIDOS_TOKEN` na URL, nunca em log; erros 401/403/404/429/rede viram mensagem amigável e o técnico vai só ao log.
- **Testes:** `consulta.test.ts` (recorte e mensagens; o recorte não deixa passar dado do cedente),
  `supabase/tests/consulta_pedido_check.sql` (vaga, correção, permissões; termina em "RESULTADO: ok (§170)") e
  `test_movpedidos.js` (card, botão, recusa, sem id, consultor).
- **Spec:** `docs/superpowers/specs/2026-11-27-consulta-pedido-design.md`.

## §171 Publicação automática do painel (GitHub Actions) (28/11/2026, pedido do Anderson)

- Todo push na `main` que mude `_template.html`/`build_painel.py`/`painel_clientes_apex.html` dispara `.github/workflows/deploy.yml`: gera o painel, confere o design atual (Barlow e menu lateral), faz **backup** do arquivo no ar em `~/backups_painel_clientes_apex/` (guarda os 30 últimos), envia para `.novo`, só troca depois de o **MD5 bater** e confere o arquivo no ar.
- Credenciais só em **GitHub Secrets**: `SSH_HOST`, `SSH_PORT`, `SSH_USER`, `SSH_KEY` (chave privada exclusiva do deploy) e `SSH_DEST_DIR` (pasta `public_html` do domínio). Nunca no repositório.
- Passa a valer: **o repositório é a única fonte do painel**; não subir arquivo à mão pelo gerenciador (a próxima publicação sobrescreve). O banco (migrações) continua sendo aplicado à parte.
- Envia só o `painel_clientes_apex.html` (não o `deploy.sh`, que envia tudo do `public_html`).


## §172 Venda com fibra no Classificar (Meus leads) e no Vendi! (26/11/2026, pedido do Rafael)

Pedido do Rafael: ao classificar um lead como venda, o seletor de plano só tinha planos móveis, sem opção de fibra/internet fixa.

- **Onde:** `vdOfertas()`, a lista única que alimenta o seletor "Plano…" do Classificar (Meus leads) e do Vendi! (TV Vendas). As fibras entram no fim da lista.
- **Planos:** vêm do `CLARO_FIBRA` (o mesmo catálogo do Gerar Proposta, preço "Combinado" do book): Fibra 400MEGA R$ 79,90, 600MEGA R$ 59,90 (promocional dos 3 primeiros meses; a receita registra esse valor), 800MEGA R$ 109,90, 1GIGA R$ 149,90, 5GIGA R$ 449,90 e 10GIGA R$ 1.949,90. Item: `plano_id` = `fibra-<MEGA>`, `gb` = null; cada fibra conta como 1 linha.
- **Teto do banco:** o `vendas_itens_normalizar()` recusava valor por linha acima de R$ 400, o que barrava 5GIGA e 10GIGA. Com ok do Rafael (30/11), o teto passou a R$ 2.000 (`20261130120000_vendas_teto_fibra.sql`, aplicada em produção em 30/11; só a faixa mudou).
- **Testes:** `test_tv_vendas_puro.js` (todas as fibras no seletor, sem GB, nada acima de R$ 2.000); os 9 de TV Vendas passam.
- **Publicação:** primeiro envio à mão em 26/11 (painel `72195ab2`), mas a mudança ainda não estava na oficial e a publicação seguinte (§166/§170, painel `47f5b865`) tirou a fibra do ar. Em 30/11 entrou na oficial (74bf8db) e foi publicada à mão: o `deploy.yml` da §171 não está no repositório, então o push não publica.
- **Reverter:** copiar o backup do painel (`~/deploy_backups/painel_clientes_apex_20261130_antes_fibra_172.html`); o teto do banco pode ficar.

## §173 Vendas perdidas: filtrar por vários tipos de venda (30/11/2026, pedido do Anderson)

- **Dashboard › Vendas Perdidas:** além da caixa "Tipo de venda" (um só), há botões liga/desliga com todos os tipos do período (Voz Novo, Portabilidade, Titularidade, Renovação, SVA Móvel/Fixa, Banda Larga, NET TV, Aparelho…), cada um com a quantidade. Marcar vários **soma** os tipos; "Todos os tipos" limpa. Vale para KPIs, gráficos, tabelas e Excel (o texto de filtros do Excel lista os tipos).
- **Movimentações › Vendas perdidas:** mesma escolha de tipos (o tipo vem do grupo do pedido em `producao_pedidos_neo`; pedido sem grupo = "Sem tipo"). Totais, "Por consultor" e a lista de pedidos são recalculados no painel conforme os tipos marcados.

## §174 Renovação: divisão da carteira sem o Bruno e busca em carteira de outro consultor (01/12/2026, pedido do Anderson)

- **Divisão (aplicada em 01/12):** a carteira do Bruno (969 clientes, 4.206 linhas) foi repartida entre Luria e Fabiana, sem mexer no que elas já tinham. Resultado: **1.440 clientes cada**, **627 aptos cada**, 6.083 × 6.025 linhas; fixa nova 1.094 (Luria) × 524 (Fabiana). Critério: aptos iguais, fixa nova preferencialmente para a Luria, e clientes grandes repartidos um a um para quem estivesse abaixo da meta de linhas. Os 105 já atendidos pelo Bruno foram junto (79 Luria, 26 Fabiana); o histórico registra a troca de consultor.
- **Busca em carteira de outro consultor:** o consultor da Renovação, ao pesquisar (3+ letras) na barra do Funil ou da Lista, vê abaixo uma caixa "Também encontrado na carteira de outros consultores" e abre uma ficha **somente leitura** (etapa, prioridade, linhas, próxima ação, retorno, observação, dono). Não vê a carteira inteira do outro: só o que a busca devolve (até 15), pela função `renovacao_buscar_outros`. A regra de acesso (RLS) da tabela não mudou.
- **Mover e transferir:** continua só com o dono do cliente; mudar de consultor (transferência de carteira) só admin/supervisor (trigger `renovacao_carteira_validar`). Conferido no banco: um consultor não altera nem puxa cliente de outro.
- Migração: `20261201120000_renovacao_buscar_outros.sql`. Teste: `test_renovacao_outros.js`.

## §175 Renovação: Base futura — clientes fora da carteira, divididos por consultor, com tempo de base (01/12/2026, pedido do Anderson)

- **Origem:** cruzando a base original da Claro (BaseApex251126, 6.539 CNPJs) com a carteira (2.880 ativos), ficaram **3.659 clientes fora** (14.295 linhas), todos "não aptos": sem cabeamento (1.824), já têm fixa (1.120), inativos (417), cabeados sem HP livre para venda (241) e outros (57). O critério da carteira é: todos os aptos (apto, 1 mês, 2 meses) + não aptos com fixa viável (cabeado, HP livre para venda e sem fixa hoje).
- **Base futura:** esses clientes são guardados na própria tabela da carteira com `na_base = false` e `base_futura = true`; **não entram** no funil, nos KPIs nem na carga normal (a carga principal passa a ignorar `base_futura`). Cada um leva o **motivo de estar fora** (`motivo_fora`, o critério) e fica dividido por consultor (ativos repartidos igualmente em linhas entre os consultores marcados; inativos ficam sem consultor e escondidos).
- **Tempo de base:** é o "Tempo de contrato (Voz)" em meses. O cliente **só fica apto a renovar ao completar 16 meses**; a aba mostra **Faltam** (16 − meses de base) e a **Previsão** (mês em que completa). Quem já tem 16+ meses mas segue fora por outro critério aparece como "16+ meses".
- **Aba Renovação › Base futura** (todos do time; o consultor vê só os seus, o gestor vê todos e filtra por consultor): busca, motivo, faixa ("apto em até 3 / 4 a 6 / 7 a 12 / mais de 12 meses"), mostrar inativos (gestor) e exportar Excel. Ordenada por quem fica apto antes.
- **Como carregar (admin):** Renovação › Painel › Importar base › escolher a base da Claro; abaixo do resumo aparece "Base futura" com os consultores a dividir (os que já têm carteira vêm marcados) e o botão "Guardar N como Base futura" (lotes de 100; CNPJ que já existe é ignorado). Não usar o botão "Importar" com essa base, que a traria inteira para a carteira ativa.
- Se um cliente da base futura entrar na carteira ativa (`na_base = true`), um gatilho tira a marca de futuro. Migração: `20261201150000_renovacao_base_futura.sql` (RPC `renovacao_importar_futura`, só admin). Teste: `test_renovacao_futura.js`.
- **16+ meses vão para o funil (01/12/2026):** quem já completou 16 meses de base sai da Base futura e entra no funil (origem "Base futura (16+ meses)", oportunidade "Renovação", etiqueta "16+ meses de base", etapa 0). O apto oficial da Claro não é alterado. Aplicado em 01/12: **636 clientes** (2.601 linhas), 318 para cada, somando ao que cada um já tinha para fechar iguais: **Luria e Fabiana com 1.758 clientes cada e 7.355 × 7.354 linhas**. Nenhum desses 636 tem fixa viável (já têm fixa, sem cabeamento ou sem HP livre), então a preferência da Luria por fixa nova não pesou. Na aba Base futura, o admin tem o aviso "N clientes já têm 16+ meses" com **Simular divisão** (mostra antes/depois) e **Confirmar e levar ao funil**, para repetir a cada nova importação da base. Migração: `20261201170000_renovacao_promover_futura.sql` (RPC `renovacao_promover_futura`, só admin).

## §176 Proposta: Situação atual em tabela igual à Nova proposta, com total de linhas e GB (02/12/2026, pedido do Rafael)

- Proposta de **cliente da base** (Base de clientes, Renovação, card do funil não avulso) já abre com 1 plano atual em "Detalhar plano atual por linha": quantidade = linhas de voz, valor/linha = valor do contrato ÷ linhas, GB em branco. A base da Claro não traz franquia, então o consultor digita o GB (e pode dividir em mais planos). Com isso a Situação atual do Word, do PDF do consultor e do PDF do cliente sai sempre em tabela ITEM/DESCRIÇÃO/SUBTOTAL, igual à Nova proposta. Se o consultor remover todos os planos, volta o resumo antigo (linhas, total, valor médio).
- Sem GB, a linha sai como "9 linhas — R$ 45,99/linha" (não "0GB").
- A linha TOTAL das duas tabelas mostra linhas e GB somados: "TOTAL (9 linhas · 225GB)" na Situação atual e na Nova proposta (no PDF do cliente: "TOTAL ATUAL (…)" e "TOTAL PROPOSTO (…)"). Na Nova proposta só contam as linhas móveis (renovação/incremento); fibra, passaporte e valores únicos não entram.
- Proposta avulsa e Analisar Fatura não mudam (a Analisar Fatura já preenche os planos pela fatura).
- Teste: `test_plano_atual_gb.js`.
- **No ar 02/12/2026 15:30** (painel a0889914; backup `~/deploy_backups/painel_clientes_apex_20261202_antes_176.html`). Publicado sem a linha "Plano escolhido" da §167.2, que segue fora do ar.

## §177 Meus leads: Em andamento dividido em níveis de follow-up pelo último contato (02/12/2026, pedido do Rafael)

- Problema: depois que o lead ia para "Em andamento", o consultor quase não voltava nele, porque a coluna ficava cheia (ordenada pela chegada do lead) e o lead esquecido se perdia no meio.
- No Quadro, a coluna **Em andamento** virou 4 colunas lado a lado, da mais urgente para a mais recente: **Urgente** (30 dias ou mais sem contato), **Nível 2** (15 a 29 dias), **Nível 1** (7 a 14 dias) e **Em dia** (hoje até 6 dias).
- "Contato" = o mais recente entre a última ligação (manual ou discador), a última classificação/OBS (salvar OBS passa pela `leads_classificar`, que grava `classificado_em`) e a hora em que o lead foi pego — a mesma `kbUltimaAcao` do "parado há N dias". Dias contados no calendário de São Paulo. Lead sem nenhuma dessas datas (classificado ainda na planilha) vai para **Urgente**.
- Dentro de cada nível, quem está há mais tempo sem contato fica no topo (sem data primeiro). O botão de ordem "pela chegada" saiu dessas colunas; continua em Sem resposta e Convertido.
- O nível não se escolhe à mão: ligou ou salvou OBS, o cartão vai sozinho para Em dia na recarga seguinte. Arrastar de um nível para outro não faz nada; soltar num nível vindo de outra etapa abre o Classificar como Em andamento.
- Só a tela do Quadro divide: no resto do painel o lead continua "Em andamento" (Lista e visões, Equipe, contadores, alertas, ficha). "Sem ligação" continua separada. Sem mudança no banco.
- Testes: `test_leads_painel_hoje.js` (limites 6/7, 14/15, 29/30, sem data, ordem, arrastar, colunas na tela), ajustes em `test_leads_hoje.js` e `test_meus_leads_fase2.js`.
- Junto foi a Renovação que estava no ar e não estava na main (publicada 02/12 15:49, painel 318042f8): transferir cliente na ficha (`rnTransferirFicha`, só gestor) e mensagens prontas de WhatsApp (`RN_WA_MSGS`/`rnWaTels`). Reconstruída a partir do painel no ar contra a base de onde ela partiu (123536a). Essa publicação das 15:49 tinha partido de uma cópia SEM a §176 e a tirou do ar; esta publicação devolve a §176. `test_renovacao_crm.js` ainda espera o botão antigo de WhatsApp (falha também na main + essa Renovação) — atualizar com quem fez a mudança.
- **No ar 02/12/2026 17:05** (painel 44e98f9d; backup `~/deploy_backups/painel_clientes_apex_20261202_antes_177.html`). Publicado sem a linha "Plano escolhido" da §167.2, que segue fora do ar.

## §178 Renovação: WhatsApp com mensagens prontas (01/12/2026, pedido do Anderson)

- Na ficha da Renovação, o botão **WhatsApp ▾** abre um menu com 5 opções: 4 mensagens prontas (Aviso antecipado, Fidelidade já vencida, Foco em economia, Lembrete/follow-up) e **Abrir sem mensagem**.
- A mensagem sai preenchida: `{nome}` = primeiro nome do contato, `{vendedor}` = consultor logado, `{sua empresa}` = Apex Smart Solutions, `{empresa do cliente}` = razão social, `{data}` = mês/ano em que completa 16 meses de base ("breve" se já completou). Textos em `RN_WA_MSGS` no `_template.html`.
- Com mais de um telefone, escolhe-se o número no menu; os 5 links acompanham. A opção sugerida leva ★ (apto: "Fidelidade já vencida"; perto de apto: "Aviso antecipado"). O clique segue registrando o canal "WhatsApp" no acompanhamento.

## §179 Renovação: transferir cliente na ficha (02/12/2026, pedido do Anderson)

- Admin e supervisor transferem **um cliente** direto na ficha ("Transferir para outro consultor" + botão Transferir). Em lote continua valendo Lista → marcar clientes → "Passar para…".
- Consultor não vê o campo e o banco também bloqueia (gatilho `renovacao_carteira_validar`); a troca fica no histórico do cliente. Consultor sem permissão pede a transferência a admin/supervisor.

## §180 Pontuação do vendedor: gráfico circular na entrada do Dashboard (02/12/2026, pedido do Anderson)

- No topo do **Dashboard de Produção** aparece o card "Pontuação do mês": anel com 4 trechos (um por indicador, cada um numa cor; a parte cheia é o atingimento na mesma cor), nota de 0 a 10 no centro e um cartão por indicador. Consultor vê só a própria; admin/supervisor escolhem o vendedor e o mês (últimos 6).
- **Nota** = (pontos x peso) somados ÷ 10. Pesos: Biometria 3, Venda bruta 3, Banda Larga 3, Portabilidade 1 (assumido para fechar 10; trocar em `NT_INDICADORES`).
- **Faixas** (0 / 4 / 6 / 8 / 10 pontos): Biometria <30% / 30–49,99 / 50–69,99 / 70–80 / >80. Banda Larga 0 / 1–3 / 4–5 / 6–7 / >7. Portabilidade 0–10% / 11–20 / 21–40 / 41–60 / >60. Venda bruta, escala **lead**: até R$ 800 / 801–1.250 / 1.251–1.600 / 1.601–2.000 / >2.000; escala **mailing portabilidade**: até R$ 500 / 501–900 / 901–1.100 / 1.101–1.600 / >1.600. Limites em `NT_FAIXAS`.
- **Bases (mês escolhido, RPC `pontuacao_mes`)**: Biometria = contratos cadastrados no mês que saíram da fila Biometria para a fila Pedido ÷ contratos cadastrados. Portabilidade % = contratos com Portabilidade ÷ (contratos com Portabilidade + contratos com Linha Nova). Venda bruta = receita das linhas de voz (Novo, Portabilidade, Renovação, TT + Renovação e Transferência de titularidade) **ativadas** no mês, na regra da aba Fechamento (data da coluna Portabilidade, só etapas de ganho). Banda Larga = contratos de Banda Larga ativados no mês (data de ativação, senão data de instalação). Tudo por contrato (número do pedido distinto), não por linha. Conferido com o Caio em novembro: 80 contratos, 39 biometrias, R$ 2.219,53, 3 BL, 9 x 43 → nota 5,8.
- **Botão "Como funciona" (02/12/2026)**: no cabeçalho do card, abre um painel com a fórmula da nota, o peso e a medição de cada indicador e as faixas de pontos em fichas (0/4/6/8/10). As faixas são geradas de `NT_FAIXAS` (nunca divergem do cálculo). Ao ver um vendedor, a faixa dele fica destacada e a escala de venda bruta dele é marcada "a sua"; no geral da operação nada é destacado.
- **Visão do gestor (02/12/2026)**: admin e supervisor abrem no **geral** e escolhem no seletor: geral (Apex + Campinas), cada operação ou cada vendedor. No geral/operação, os valores são somados (conversão e portabilidade agrupadas, receita e BL somadas) e os pontos de cada indicador e a nota são a **média dos vendedores**, cada um na sua escala de venda bruta. **Supervisor só vê a própria operação** (por `profiles.operacao`); admin vê as duas (Isabelly, hoje admin, vê as duas). RPC `pontuacao_mes` filtra por operação; o cálculo ficou em `pontuacao_mes_todos` (uso interno). Migration `20261202170000_pontuacao_operacao.sql`.
- **Biometria em destaque no Dashboard (03/12/2026)**: (1) a barra *Composição por Vendedor* ganhou a faixa **Biometria** (roxa), separada do Andamento — vale só para pedidos cuja etapa atual é BIOMETRIA; a categoria `biometria` vale também nas tabelas por etapa e nas legendas; (2) novo cartão **Em biometria** nos KPIs (quantidade e valor parados na fila) e selo roxo "⚠ N em biometria" nos cartões Valor Total e Pedidos; (3) o **ranking de vendas** (aba Ranking do Dashboard) conta só pedidos que **saíram da Biometria para Pedido** (`bio_ok`). Pedido ainda na fila ou que nunca passou por ela fica fora até sair. O histórico de etapas só cobre o que foi sincronizado desde que ele existe; pedidos anteriores sem registro não entram. A TV Vendas (`tv_ranking`) não mudou. Coluna `bio_ok` na view `producao_pedidos` (função `bio_ok_itens`, SECURITY DEFINER; view segue security_invoker). Migration `20261203100000_producao_pedidos_bio_ok.sql`.
- **Destaque da conversão da biometria (02/12/2026)**: **card próprio** logo abaixo do card de pontuação (maior ofensor de venda perdida), com mês e seletor de vendedor/operação independentes; só acompanha os botões de operação do Dashboard. Medidor semicircular + indicadores: contratos que converteram (saíram da fila Biometria e foram para Pedido) ÷ contratos cadastrados no mês, nota da faixa, em biometria agora, perdidos (Biometria → Venda perdida/Devolvido), variação em p.p. contra o mês anterior e potencial se os parados convertessem. Gestor vê ranking por vendedor (fora quem tem menos de 10 contratos; clicar na linha abre o vendedor) com ordem escolhível. Acesso: consultor só a própria; supervisor só a própria operação; admin tudo. RPC `biometria_conversao_mes`; migration `20261202180000_biometria_conversao.sql`.
- **Escala lead x mailing (automática, 02/12/2026)**: não há mais seleção manual. **No lead** no mês = recebeu lead pelo Meus leads no mês (distribuição automática ou "pegou"; redistribuição pelo gestor não conta) ou, no mês atual, está com a chave "pode pegar" ligada. No lead usa a escala **lead**; fora do lead usa a escala **mailing portabilidade**. O card mostra qual escala foi usada. Migration `20261202160000_pontuacao_no_lead.sql` (remove a tabela/função de marcação manual criadas antes no mesmo dia, sem uso).
- **Acesso**: só por RPC (SECURITY DEFINER). O consultor recebe apenas o próprio usuário Neo (`consultor_neo`); admin/supervisor recebem todos com movimento no mês. Cores só por variáveis do painel (`--nt-1..4` mapeadas para sinal, andamento, grafite e cinza). Migration `20261202120000_pontuacao_vendedor.sql`; teste `test_pontuacao_vendedor.js`.

- **03/12/2026 — Imagem "Instruções de envio de documentos" (Ferramentas → Biometria)**: texto trocado a pedido do Anderson. Agora só pede a **foto do rosto** (selfie), sem documento. Saudação "Olá, NOME." + "Você iniciou um pedido de compra e, para concluir o processo precisamos validar o seu pedido através da sua biometria." + caixa "Veja como é fácil" com 5 passos: (1) clicar no link e efetuar a validação; (2) permitir o acesso à câmera do celular e tirar a foto do rosto; (3) local iluminado; (4) selfie conforme solicitado; (5) Finalizar e aguardar a conclusão do pedido. A faixa vermelha com o logo e a saudação continuam da imagem-base; intro, caixa e passos são desenhados no canvas (`gerarImagemBiometriaEmail`).

## §181 Proposta: Claro Monitor soma no valor da linha e GB atual por linha (03/12/2026, pedido do Anderson)

- **Claro Monitor na soma**: o Monitor lançado em "Outras ofertas" (extras tipo `monitor`) ficava só no total do modelo; as tabelas do Word e dos dois PDFs somam as linhas visíveis e o deixavam de fora. Agora ele é **somado ao valor da linha móvel** (rateado pela quantidade de linhas; a descrição vira "N× GB + Claro Monitor — R$ X/linha") e o total da tabela passa a bater com o total da proposta. Sem linha móvel na proposta, entra como linha "Claro Monitor". O Monitor já incluso no plano (§145/§168) continua como era.
- **GB atual de cada linha**: a Situação Atual do documento mostra "N× GB — R$/linha" e o total "(X linhas · Y GB)" (§176). A base de clientes não traz GB, então o campo GB do plano atual fica destacado em vermelho enquanto vazio e, ao gerar o Word/PDF, o painel avisa quando falta GB. Vindo de "Analisar fatura", o GB já vem de cada linha da fatura.
- Testes: `test_outras_ofertas.js` atualizado (a soma da tabela = total da proposta).

## §182 Ferramentas > Aparelhos: tabela de preços com 12x e 24x (03/12/2026, pedido do Anderson)

- Nova aba **Aparelhos** no grupo Ferramentas (todos os perfis). O consultor filtra por **marca**, busca o **modelo** e escolhe o **plano**; a lista mostra o preço do aparelho naquele plano, a parcela em **12x** (cartão de crédito, **linha nova**) e em **24x** (**portabilidade e renovação**). Clicar numa linha abre todos os planos daquele modelo.
- Cálculo: parcela = preço ÷ 12 (ou ÷ 24), arredondada em centavos, sem juros. É a mesma conta da regra da própria tabela (R$ 48,00 = 24 × R$ 2,00 ou 12 × R$ 4,00).
- Colunas de plano da Tabela PME: **Híbrido** (6 a 150GB), **Claro Pós Claro Empresas Renovação** (20 a 100GB) e **Claro Total Individual** (200GB 5G), mais o **preço base** (à vista no cartão) e o **total compartilhado**, que vale para planos abaixo de 6GB (regra 3 da tabela). As regras gerais da planilha aparecem em "Regras da tabela".
- **Subir nova tabela**: admin e supervisor, na própria aba (planilha .xlsx no layout da Tabela PME). O painel lê o cabeçalho FABRICANTE, os grupos de plano e as colunas "NNGB", mostra o resumo e só importa ao clicar em "Importar tabela"; a nova substitui a anterior para todos.
- Os preços ficam no Supabase (`aparelhos_tabela`, `aparelhos_info`, leitura só para usuário logado), **não no repositório nem no HTML**, que é público. Escrita só por `aparelhos_importar` (SECURITY DEFINER, admin/supervisor). Migration `20261203120000_aparelhos_tabela.sql` (só estrutura, sem preços).
- Conferido na planilha de novembro/2026: 134 modelos (Apple, Jovi, Motorola, Samsung). A linha **MOTO EDGE 70 5G 512GB CRYSTALS BY SWAROVSKI** parece ter erro na planilha (preço base R$ 1.199, mas R$ 3.699 no plano de 200GB 5G e R$ 1.249 no de 6GB): o painel mostra o que está na planilha.

- **04/12/2026 — Mesa do Supervisor > Biometria: filtro por cadastro ou atualização**: ao lado das datas "de/até" há o seletor **Filtrar por**: *Entrada na etapa* (padrão, como antes), *Cadastro do pedido* ou *Atualização do pedido*. O campo escolhido vale para o filtro de datas e para a ordem ("mais antigas/mais novas primeiro"). A tabela mostra "cadastro dd/mm · atualiz. dd/mm" sob "Na etapa há" e o Excel ganhou as colunas Cadastro e Atualização. As datas vêm da função `mesa_biometria_datas()` (só admin/supervisor; cadastro = o mais antigo das linhas do pedido, atualização = o mais recente), sem alterar `mesa_biometria`. Migration `20261204100000_mesa_biometria_datas.sql`.

## §183 Ferramentas > Aparelhos > Cores e códigos (03/12/2026, pedido do Rafael)

- A aba **Aparelhos** (§182) ganha duas sub-abas: **Preços** (a tabela da §182, sem mudança) e **Cores e códigos**. A nova lista, por marca, cada **modelo + memória** com todas as **cores** e o **código do aparelho** de cada cor (o "Cod Aparelho" usado nas reservas). Filtro por marca e busca por modelo, cor ou código.
- **Só catálogo**: não mostra quantidade em estoque. As abas por marca e a aba "Din" da planilha trazem números diferentes para o mesmo código.
- **Subir estoque do dia**: admin e supervisor sobem o "Estoque de aparelhos diário" (.xlsx) na própria sub-aba. O painel lê toda aba que tenha as colunas "Cod Aparelho" e "Aparelho" (marcas e Din), junta sem repetir código e pega só celular (descrição começando com "AP"; roteador fica de fora). A aba de reservas (com CNPJ) **não é lida**. A lista nova substitui a anterior.
- Separação do nome: "AP 5G MARCA MODELO 256GB COR" → marca, modelo, memória (GB/TB, também "512PRETO") e cor. "DS" (dual chip) não é cor; "IPHONE17 PROMAX" vira "IPHONE 17 PRO MAX". As siglas conhecidas viram nome (PTO = Preto, AZL = Azul, GFTE = Grafite, TIT = Titânio, IMP = importado...). Sigla ambígua ou desconhecida (PT, NT, MD, JB, VLT...) aparece como veio, e passar o mouse mostra a descrição completa da planilha.
- Banco: `aparelhos_cores` (leitura só para usuário logado) e `aparelhos_cores_importar` (SECURITY DEFINER, admin/supervisor). Migration `20261203180000_aparelhos_cores.sql`. Teste: `test_aparelhos_cores.js`.

## §184 Alerta de Biometria em tela cheia para o consultor + sync de 5 em 5 min (03/12/2026, pedido do Rafael)

Pedido do Rafael: "a partir do momento em que o pedido é movido para a etapa BIOMETRIA, o consultor deverá receber um
alerta MUITO visível para que ele LIGUE para esse cliente / mande mensagem do link da biometria [...] que pegue a tela
inteira e que ele tenha que minimizar o aviso ou fechar para voltar ao painel."

- **Status:** **NO AR.** Sync de 5 min desde 03/12 17:22 (SP). Banco aplicado em 04/12 ~15:45 (check SQL "RESULTADO: ok
  (§184)"); painel publicado em 04/12 16:08 (SP), com ok do Rafael — MD5 `44cfe77fc73fc5c8bc5f8e821f37f4f6`, backup
  `~/deploy_backups/painel_clientes_apex_20261204_190819_antes_alerta_biometria.html` (o ar era idêntico à oficial/main,
  `3416f23d…`). Alerta ligado em 04/12 16:08:58 (`ligado_desde`). RPC `producao_sync_agora` e
  `config.producao_sync_agora_em` removidas logo depois.
- **Sync de produção a cada 5 min (parte A):** job 1 `0-35/5,45-55/5 10-22 * * *` (UTC). Teste de 03/12: de 3 em 3 min a
  API de carga devolveu **429 "Limite de três execuções em dez minutos por estrutura"** (a 4ª em 10 min); de 5 em 5 min,
  tudo ok, inclusive com a exportação do :41 no meio. Cada rodada pede os últimos 25 min, então uma falha não perde dado.
  Antes a biometria chegava ao banco 5,3 min (mediana) / 11 min (p90) depois do NEO; agora ~2,5 / ~4,5 min.
- **Botão "Atualizar dashboard agora" (seção 106) removido**: não sobra vaga no limite da API.
- **Quem recebe:** só **consultor** com vínculo NEO (`consultor_neo`), em qualquer aba do painel. Admin/supervisor não. **(07/12, §191: até 07/12 o painel também exigia ter leads, e 10 dos 21 consultores ficavam sem o alerta.)**
- **Pendente** (RPC `minhas_biometrias_pendentes()`, security definer): o pedido está **agora** em `BIOMETRIA (NEOCRM)`, a
  última entrada em biometria no `producao_etapa_historico` é ≥ `config.biometria_alerta.ligado_desde` e não existe ação
  em `biometria_contatos` depois dessa entrada. Saiu da biometria → some sozinho; voltou → alerta de novo. Sem a linha
  `biometria_alerta` no `config` = desligado.
- **Telefone** (o pedido não traz): 1º o do formulário do **lead** (mesmo CNPJ), 2º o número em que o consultor ligou no
  **discador** (prefere ligação com conversa), 3º o cadastro de **clientes**. Em 03/12 isso cobria 560 de 595 pedidos
  (94%); `clientes` sozinho cobria 3%. Sem telefone: o cartão avisa para pegar o número no NEO.
- **Tela cheia** (`#baTela`, módulo `ba*` no `_template.html`): "BIOMETRIA — LIGUE AGORA", um cartão por pedido (cliente,
  CNPJ, pedido, valor, há quanto tempo entrou) com **Ligar** (`tel:`), **WhatsApp** (mensagem de biometria do Pedidos
  Parados) e **Já falei com o cliente**; botão **Abrir aba Biometria** (imagem e link). Cada ação grava em
  `biometria_contatos` (RPC `registrar_biometria_contato`) e tira o cartão; erro ao gravar devolve o cartão com o aviso
  dentro da tela (os avisos de canto ficam por baixo dela).
- **Minimizar** (botão ou Esc): vira um selo vermelho no topo ("N biometrias esperando — abrir"); a tela volta sozinha a
  cada **10 min** enquanto houver pendente. Pedido novo abre na hora.
- **Som:** 3 bips (880/660/880 Hz) a cada **20 s** com a tela aberta; com várias abas, só uma toca (trava de 15 s no
  navegador). **Notificação do Windows** para cada pedido novo (se o consultor deu permissão) e título da aba com
  `(N) BIOMETRIA ·`. Ações e "minimizar" passam entre abas por `BroadcastChannel('apex-biometria')`.
- **Consulta** a cada **30 s**, mesmo com a aba escondida. A RPC leva ~16 ms (o telefone só é procurado para os pendentes;
  procurando para todos os pedidos em biometria levava 890 ms).
- **Arquivos:** `supabase/migrations/20261203170000_sync_producao_5min.sql` (cron + remove o botão — aplicar o drop só
  depois do painel novo no ar) e `20261203180000_alerta_biometria.sql`; check `supabase/tests/alerta_biometria_check.sql`
  (termina em "RESULTADO: ok (§184)"); testes `test_alerta_biometria.js` e `test_sync_agora.js` (sem a parte do botão).
- **Ligar:** `insert into config (chave, valor, atualizado_em) values ('biometria_alerta', json_build_object('ligado_desde', now())::text, now());`
  **Desligar:** `delete from config where chave = 'biometria_alerta';`
- **Fora do escopo:** alerta para supervisor/admin, alerta fora do painel (celular), relatório de tempo de reação (os dados
  ficam em `biometria_contatos`), sync rápida depois das 20h.
- **Spec e plano:** `docs/superpowers/{specs,plans}/2026-12-03-alerta-biometria*`.

## §185 Menu mais enxuto: saem Gerar Proposta, Funil e Digital; Mesa do Supervisor vai para Meus leads (04/12/2026, pedido do Rafael)

- **Gerar Proposta e Funil** saem do menu de **quem vê a Renovação** (admin, supervisor e o time de renovação), porque os dois já estão dentro dela (subaba Proposta da §143.2 e Kanban). Quem não vê a Renovação (consultores de leads, Campinas) **continua** com as duas abas, para não perder a proposta avulsa e a análise de fatura. O painel da Gerar Proposta continua existindo por baixo, porque a Renovação move o formulário dele para a subaba (`rnMoverProposta`). O "Ver funil completo" do Dashboard leva quem vê a Renovação ao Kanban dela.
- **Digital** (`panel-conversao`, a tela antiga da planilha, §48/§61) sai do menu de todos: os leads vivem em Meus leads desde a virada de 27/10 (§112), e a Conversão já é sub-aba de Meus leads (§138.1). O código da tela antiga fica sem acesso pelo menu.
- **Mesa do Supervisor** sai do menu e vira a sub-aba **Mesa do Supervisor**, a última de Meus leads, **só para admin e supervisor** (`canSeeMesa`, como antes). Ela não depende do modo do Kanban (`kbPodeVer`): o gestor vê a Mesa mesmo que o Kanban não carregue. Nela somem a busca de lead, o filtro de consultor e o resumo, porque a Mesa tem os filtros dela. A atualização automática de 2 em 2 minutos só recarrega a Mesa quando ela está aberta (`mesaVisivel`).
- Só painel; banco sem mudança. Testes: `test_mesa_supervisor.js`, `test_renovacao_abas_time.js`, `test_conversao_vendas.js`, `test_conversao_leads.js`, `test_meus_leads_redesign.js`, `test_reorganizacao_abas.js`.

- **04/12/2026 — Dashboard > Conversão da biometria: base cadastro ou atualização**: o card ganhou o seletor **Cadastro do pedido** (padrão) / **Atualização do pedido**, que define qual data coloca o contrato no mês (e no mês anterior da comparação). Em *Atualização*, entram contratos de qualquer cadastro que tiveram atualização no mês, então o total de contratos sobe e a conversão deixa de ser "dos cadastrados no mês". RPC `biometria_conversao_mes(p_mes, p_base)`; migration `20261204110000_biometria_conversao_base.sql`.

- **04/12/2026 — Conversão da biometria: filtro de datas (de/até)**: o card aceita um período livre no lugar do mês (para ver a conversão depois de um alinhamento). Com "de" preenchido, o mês fica desabilitado; "até" vazio vale até hoje; os dois dias entram. A comparação passa a ser com o **período anterior de mesmo tamanho**, logo antes. "Limpar datas" volta ao mês. Vale junto com a base cadastro/atualização. RPC `biometria_conversao_mes(p_mes, p_base, p_de, p_ate)`; migration `20261204120000_biometria_conversao_periodo.sql`.

## 186. Mesa > Viabilidade de banda larga (04/12/2026)

- Nova sub-aba **Viabilidade** na Mesa do Supervisor (admin e supervisor). RPC `mesa_viabilidade_enderecos(p_de, p_ate)` lê o endereço de instalação (`cepInstalacao`, `numeroInstalacao`, `logradouroInstalacao`, cidade/UF) de `producao_neo_raw` e devolve um registro por pedido, filtrado pela data de cadastro.
- No navegador, cada pedido é geocodificado (CEP + número, chave Google já cadastrada) e comparado com o KMZ da cidade (raio de 150 m, mesma regra da ferramenta de cobertura). Cidade sem KMZ não é geocodificada e aparece como "Sem KMZ da cidade".
- Resultado é estimativa por proximidade; não substitui a confirmação oficial da Claro. Exporta Excel por consultor. Teste: `test_viabilidade.js`.

## §187 Visão Diária: todo pedido cadastrado no dia + busca paginada com ordem fixa (04/12/2026, pedido do Rafael)

- **Problema:** no mesmo dia a Visão Diária da Apex mostrou 17, 21, 18, 32 e 33 linhas, enquanto o banco só subia (22 linhas às 19h). Causa: `fetchAllRows` busca `producao_pedidos` (≈4.300 linhas, 5 páginas de 1000) com `.range()` **sem `.order()`**. Sem ordem, o Postgres devolve cada página na ordem física das linhas, e o upsert da sincronização (de 5 em 5 min) move justamente os pedidos do dia: entre uma página e outra eles **sumiam ou vinham repetidos**. O número na tela dependia do momento da carga.
- **Correção:** as 6 buscas paginadas de `producao_pedidos` no painel (Dashboard: carga e atualização automática; Boletim; Fechamento; reconciliação; Digital) usam `.order('id')`. Comentário em `fetchAllRows` avisa que toda busca paginada precisa de ordem numa coluna única. Teste estrutural em `test_visao_diaria.js` confere as 6.
- **Regra nova (pedido do Rafael):** a Visão Diária é "quantas vendas subiram no NEO hoje" — conta **todo pedido cadastrado no dia, em qualquer etapa**. Sai a exclusão de `AGUARDANDO INTERACAO` e `PROPOSTA` da §16.16. ARQUIVADO (duplicata) continua fora (descartado na carga e apagado pela sincronização). Linhas seguem sendo só os grupos `VOZ -`.
- **Vai junto (fonte única `resumoDiaria`):** relatórios das 17h e 21h e o Boletim da Manhã passam a contar também esses pedidos. O Ranking (§164) **não muda** (tem regra própria, `RANKING_ETAPAS_FORA`).
- **No ar:** 04/12/2026 19:28 (SP), painel `cc7977a2` (antes `a2d07d7b`, backup em `~/deploy_backups/`). Abas já abertas precisam de F5 para pegar a correção.
- **Contratos = pedidos do NEO (04/12, 2ª parte):** a Visão Diária deixa de juntar fibra + móvel do mesmo CNPJ num contrato só (convergência da §16.15). Cada pedido do NEO conta 1, para bater com a contagem do NEO (dia 04/12: NEO 19, painel 18 porque juntava 49669046 + 49669052). Só a Visão Diária (e o que usa `resumoDiaria`) muda; a Projeção de Ganho segue com a regra dela.
- **Cache do HTML:** o servidor (Hostinger/hcdn) servia o painel sem `Cache-Control`, então o navegador podia continuar com o HTML antigo depois de uma publicação. O `.htaccess` passa a mandar `Cache-Control: no-cache` para `.html` (o navegador revalida a cada carga; sem mudança, volta 304).
- **Fica para depois:** outras buscas com `fetchAllRows` sem ordem (leads, clientes etc.) têm o mesmo risco quando passam de 1000 linhas.

## 188. Mesa > CNPJs reativados (05/12/2026)

- Nova sub-aba na Mesa do Supervisor (admin e supervisor). RPC `mesa_cnpj_inaptos()` lista os leads com status "CNPJ INAPTO" (não apagados, CNPJ de 14 dígitos). O navegador reconsulta cada um na Edge Function `verificar-cnpj` já existente (BrasilAPI, CNPJ.ws de reserva; cache de 10 min) e mostra só os que voltaram a ficar ATIVA, com consultor, celular e link para o comprovante da Receita.
- As fontes grátis atualizam 1 vez por mês (§136): confira no comprovante oficial antes de ligar. Exporta Excel. Teste: `test_cnpj_reativados.js`.

## §189 Dashboard: sub-abas no topo, Pontuação com aba própria e três vendedores fora (05/12/2026, pedido do Rafael)

- **Sub-abas no topo:** a barra segmentada `#dashAbas` (mesmo componente `.kbSeg` de Meus leads) fica logo abaixo do seletor de operação. Ordem: **Pontuação** (card da pontuação + "Meu dia" do consultor) · **Conversão da biometria** · e as abas do Dashboard de Produção (Visão Geral, Cadastro Diário, Visão Diária, Ranking, Pedidos em Alerta, Vendas Perdidas, Projeção de Ganho). As abas do Dashboard são lidas dos botões `.tab-btn` do iframe, que já tiram as de admin/supervisor de quem não pode ver, e abertas com o `switchTab` dele. Abre sempre na Pontuação; trocar de operação recria o iframe e a aba escolhida volta. Sem pontuação nem biometria (perfil sem vínculo no NEO), a barra começa na Visão Geral.
- **Layout do iframe:** fora do Modo TV, o iframe não mostra mais a faixa bordô com os logos, o título, o "registros carregados" nem as próprias abas; sobra só "Atualizado em" à direita, com fundo transparente e sem margem própria (o conteúdo alinha com os cards da página). No Modo TV (tela cheia na TV da sala) a faixa com os logos continua.
- **Área escondida:** a área fora da aba fica com altura 0 (`.dashOculto`), não `display:none`, para o iframe montar gráficos e tabelas com a largura real mesmo carregando escondido.
- **Bruno Gasques, Silvana Faria e Gabriel da Silva Gomes:** saem do Dashboard (todas as sub-abas), do Boletim da Manhã, da Pontuação e da Conversão da biometria; **continuam no Fechamento** (como Danilo e Gabriel Macedo, §106). Produção/Boletim: nomes do NEO em `PRODUCAO_FORA_DO_DASHBOARD`. Pontuação e Biometria vêm por login com o nome do perfil, então o filtro é pelo id do NEO (`NEO_IDS_FORA_DO_DASHBOARD`: 103427, 103790, 103489). Os logins deles não foram mexidos.
- Teste: `test_dashboard_abas.js`.

## 190. Dashboard: filtro por Cadastro vale também para o Concluído (07/12/2026)

- **Problema relatado pelo Rafael:** com "Cadastro" marcado, a Visão Geral não respeitava o período. Pela §113, o Concluído sempre contava pela data de ativação, qualquer que fosse o campo escolhido. Em dezembro isso trazia 19 concluídos cadastrados antes de 01/12 e deixava de fora 3 cadastrados em dezembro.
- **Regra nova:** com **Cadastro** marcado, o Concluído conta pela **data de cadastro**, como as demais etapas. Com **Atualização** (o padrão), continua a §113: data de ativação (Portabilidade; Banda Larga sem ela usa a Instalação), batendo com o Fechamento.
- **Alcance:** Visão Geral, Visão Diária e Cadastro Diário, que usam as mesmas linhas filtradas.
- **Onde:** `applyFilters()` do template embutido (`PRODUCAO_DASHBOARD_TPL_B64`).
- **Teste:** `test_dashboard_concluido_portabilidade.js` (as verificações de Cadastro foram trocadas pela regra nova).

## §191 Alerta de Biometria para todos os consultores, com ou sem leads (07/12/2026, pedido do Rafael)

- **Problema:** a §184 ligava o alerta só para consultor que também tinha **leads** (`plEstado.vinculado`, vindo de `meus_leads_vinculado`), condição copiada por engano do aviso de lead novo. De 04/12 16:08 a 07/12, 10 dos 21 consultores nunca viram o alerta; só os que têm leads agiram nos pedidos.
- **Regra:** todo usuário com papel **consultor** recebe o alerta. Quais pedidos aparecem continua decidido no banco (`minhas_biometrias_pendentes()`, pelo vínculo NEO em `consultor_neo`; os 21 consultores têm vínculo). Supervisor/admin continuam sem o alerta.
- **Status:** NO AR 07/12 12:50 (painel MD5 5b943859; backup `~/deploy_backups/painel_clientes_apex.html.*.antes191`). Abas já abertas pegam a mudança ao recarregar.
- **Onde:** `baPode()` no `_template.html` passa a ser só `canSeePedidosParados()`. O banco não mudou.
- **Teste:** `test_alerta_biometria.js` agora confere que o consultor sem leads consulta e vê a tela cheia.

## §192 Analítico do Dashboard em lista de clientes por CNPJ (07/12/2026, pedido do Rafael)

- **Pedido:** "melhore o layout quando clicamos em Devolvido, Ganho, Em andamento etc. [...] quero uma lista organizada de cada CNPJ". A janela do analítico era uma tabela larga, uma linha por produto, com o mesmo cliente repetido várias vezes.
- **Como ficou:** um cartão por **cliente**, agrupado pelo CNPJ (só os dígitos: pontuação diferente não separa). Fechado, mostra o nome (sem o número do MEI que o NEO põe na frente), o CNPJ formatado, o(s) vendedor(es), as etapas com a cor da categoria e, à direita, o total, as linhas, os pedidos e a última atualização. Aberto, um bloco por pedido (etapa, cadastro, atualização e motivo) e os produtos iguais somados ("2× Claro Pós 30GB · R$ 54,99 cada · R$ 109,98").
- **Barra de cima:** quantidade de clientes, **Ordenar por** (Mais recente, o padrão; Maior valor; Cliente A–Z) e **Abrir todos / Fechar todos**. Com um cliente só, o cartão já abre aberto.
- **Consultor** (o JSON dele não traz cliente nem CNPJ): um cartão por **pedido**, sem CNPJ.
- **Continua igual:** título, subtítulo com linhas e valor, resumo Linha Nova × demais (§117) e **Exportar Excel**, que segue linha por linha, agora na ordem da lista.
- **Status:** NO AR 07/12 15:06 (painel MD5 6121e303; backup `~/deploy_backups/painel_clientes_apex.html.*.antes192`).
- **Onde:** `openDrilldown()` / `renderDrilldownTable()` no template embutido (`_dashboard_producao.html` → `PRODUCAO_DASHBOARD_TPL_B64`). Vale para todo lugar que abre o analítico (Visão Geral, Visão Diária, Cadastro Diário, Projeção de Ganho).
- **Testes:** `test_dashboard_detalhe_cnpj.js` (novo, dados fictícios); `test_projecao_ganho.js` e `test_dashboard_producao.js` ajustados para a lista.

## §193 Movimentações dos pedidos nas planilhas e no clique do pedido (07/12/2026, pedido do Rafael)

- **Pedido:** "em todas as abas que dá para exportar pedidos do NEO, quero que na planilha venha junto as movimentações dos pedidos, principalmente perdido e devolvido" e "em tudo que for pedido do NEO, quero clicar e enxergar as movimentações sem abrir o NEO".
- **Planilhas:** cada pedido ganha as colunas **Vezes devolvido, Último devolvido em, Devolvido por, Motivo da devolução** (texto da BKO na entrada em DEVOLVIDO), **Venda perdida em, Perdido por, Motivo da VP** (categoria; sem ela, o texto), **Saiu da VP** ("Sim, voltou para …") e **Histórico de etapas** (ETAPA dd/mm → …), mais a aba **Movimentações** (uma linha por passagem: entrou/saiu, tempo na etapa, quem moveu, texto). Vale para: Dashboard › Visão Geral/Visão Diária/Cadastro Diário (analítico), Vendas Perdidas (Excel e analítico), Pedidos em Alerta, Projeção de Ganho; Fechamento (as duas); Mesa › Biometria.
- **Clique no pedido:** o número do pedido abre a gaveta **Linha do tempo do pedido** (§166) em: analítico do Dashboard (cartão do cliente, §192), janela de vendas do Cadastro Diário, Fechamento (ativações e sem data), Pedidos parados › novidades, Mesa › Biometria, Viabilidade e ficha da Portabilidade (Pedidos em Alerta e Vendas Perdidas já abriam). A gaveta passou a `z-index:75` para abrir por cima da ficha da Portabilidade (70).
- **Quem vê:** mesma regra da §166 (`pedido_pode_ver`): admin tudo, supervisor a operação dele, consultor só os pedidos dele — pedido fora do escopo sai com as colunas em branco / gaveta "sem permissão".
- **Banco:** RPC `pedidos_movimentacoes_lote(text[])` (security definer, até 1000 pedidos por chamada, escopo calculado uma vez; só `authenticated`). Migration `20261207150000_movimentacoes_export.sql`, **aplicada 07/12** (conferido: consultor recebe só os pedidos dele; 500 pedidos ≈ 0,16 s).
- **Painel:** `movExportLote` busca em lotes de 500 e monta resumo + aba; o Dashboard (iframe) chama `window.parent.movExportLote`. Falha na busca: aviso e a planilha sai como antes, sem as colunas.
- **Histórico:** as movimentações guardadas começam em 27/05/2026 (sync da §166); pedido sem passagem guardada sai em branco.
- **Testes:** `test_movimentacoes_export.js` (novo, dados fictícios); `test_vendas_perdidas.js`, `test_fechamento.js` e `test_dashboard_detalhe_cnpj.js` esperam a exportação (agora assíncrona).
- **Status:** NO AR 08/12/2026 09:02 SP (painel MD5 e3d81d9a; backup `~/deploy_backups/painel_clientes_apex.html.20261208_120233.antes193`). Publicado junto com o card **Clientes do NEO** (§181 parte C), que estava no ar (9015e9b7) mas ainda não na oficial — juntado, não sobrescrito. Migration renomeada para `20261207150000` (colidia com `20261207120000_cliente_neo_mailing.sql` da §181).

## 194. Aba Pendências: portabilidade, devolvidos e biometria (08/12/2026)

- Menu **Pendências** (grupo Vendas), para todos menos o time de Renovação. Obrigação diária do consultor: cada pendência aberta precisa de uma tratativa (resultado + observação) até as **17h**. Admin e supervisor veem a equipe (padrão: a operação deles; filtro Apex/Campinas/Todas), com semáforo por consultor (abertas, tratadas hoje, vencidas), botão Cobrar (WhatsApp) e Excel.
- **Portabilidade**: vem da planilha da Claro "Portabilidade CPC", que admin/supervisor sobem todo dia na própria aba (substitui a anterior; só fica no banco, nunca no repositório). Coluna S (COD_MOTIVO_RECUSA) **N** = o cliente aceitou o SMS; qualquer outro valor é pendência (sem resposta de SMS, CNPJs/CPFs diferentes, tipo de cliente diferente, assinante não encontrado). Coluna Q (status): N com *Processo cancelamento efetivado*, *Ativação assinante falha parcial* ou *Atualização bilhete rejeitada* também é pendência ("Aceitou, mas travou", decisão de 08/12). O consultor é o do pedido de portabilidade mais recente do CNPJ no NEO.
- **Devolvidos**: pedido na etapa Devolvido há até 7 dias. **Biometria**: pedido na etapa Biometria agora. Ambos vêm do NEO (pedidos dos últimos 60 dias).
- **Tratativa** (`pendencias_tratativas`): contatou, reenviou SMS, sem retorno, resolvido ou desistiu (exige motivo). Conta como tratada no dia; no dia seguinte reabre se ainda estiver pendente na fonte. *Resolvido* e *desistiu* fecham de vez aquela pendência (a chave de portabilidade inclui linha, motivo e status: se o status da Claro mudar, volta como nova).
- **Vencida** = aberta de dias anteriores ou, depois das 17h, qualquer aberta. **Visibilidade**: número no menu, faixa no topo de todas as telas (some dentro da aba), aviso ao entrar uma vez por dia (por usuário) e atualização automática a cada 5 min.
- RPCs `pendencias_listar`, `pendencias_tratar`, `pendencias_importar_claro` (SECURITY DEFINER; tabelas `pendencias_claro` e `pendencias_tratativas` fechadas para leitura direta); migrations `20261208100000_pendencias.sql` e `20261208110000_pendencias_operacao.sql`. Teste: `test_pendencias.js`.
- **Validação pelo NEO (08/12, pedido do Rafael/Anderson):** em devolvidos e biometria o "Tratei" não fecha a pendência: ela só sai quando o NEO tira o pedido da etapa (troca de fila). Se no dia seguinte o pedido continuar parado, sem nova atividade depois da tratativa (`atualizacao` do NEO ≤ data da tratativa), volta como **"sem movimento no NEO"** e entra numa coluna do semáforo da equipe. Portabilidade continua fechando por *resolvido/desistiu* (a planilha da Claro é a validação: status novo = pendência nova).
- **Como foi o contato:** a tratativa exige o canal (ligação, WhatsApp, SMS, e-mail, outro) além do resultado. O clique no botão WhatsApp grava o evento `whatsapp_aberto` (aparece na linha, mas **não conta** como tratativa). Migration `20261208120000_pendencias_validacao.sql`.
- **Cobrar (08/12):** o botão avisa o consultor **dentro do painel**, sem abrir o WhatsApp. `pendencias_cobrar` (admin/supervisor) grava a cobrança com o total de abertas e vencidas; o consultor vê uma janela "Aviso da supervisão" ao abrir o painel ou em até 1 minuto, e ela é marcada como lida ao fechar. Não repete se já houver cobrança não lida nos últimos 30 minutos. Migration `20261208130000_pendencias_cobranca.sql`.

## §195 Manual do consultor: treinamento dentro do painel (08/12/2026, pedido do Anderson)

- Nova aba **Manual** (grupo Ferramentas, `data-tab="ajuda"`, visível a todos os perfis). Painel `panel-ajuda` só com conteúdo estático: seções em `<details>` (rotina diária aberta), busca por texto (sem acento nem maiúscula; abre as seções encontradas) e pílulas por grupo (Rotina diária, Dashboard, Leads, Pedidos, Ferramentas).
- Conteúdo: **só o que o consultor vê**, passo a passo (o que é, quando usar, como fazer) e **rotina diária** (manhã, tarde, fechamento até 17h). Cobre Dashboard (sub-abas e analítico), Meus leads, Pendências, Portabilidade, Pedidos Parados, Agenda/Anotações, Buscar Clientes, Consultar sócios, Biometria, Aparelhos, Configurações e dúvidas frequentes.
- **Manutenção:** quando uma regra de tela mudar (prazo das Pendências, níveis do Quadro, etc.), atualize o texto em `_template.html` (`#panel-ajuda`). Sem banco, sem mudança de permissão.
- Testes: `test_ajuda.js`; `test_reorganizacao_abas.js` passou a esperar `pendencias` e `ajuda` na ordem do menu.

## §196 Relatório 17h/21h: valor total sem aparelho (08/12/2026, pedido do Anderson)

- **Pedido:** "separar o valor do aparelho ao clicar no botão gerar relatório, na verdade desconsiderar, pois mascara o valor dos serviços".
- No texto do relatório (botões Gerar relatório 17h e 21h da Visão Diária), o **Valor total não soma o grupo APARELHO** e o rótulo virou "Valor total (sem aparelho)". A quantidade de aparelhos continua na lista.
- **Não muda:** o card Valor total e o ticket médio da Visão Diária, o Boletim da Manhã e as demais telas (todos seguem `resumoDiaria`, que soma tudo).
- Onde: `dadosRelatorioDia()` no template embutido do Dashboard. Teste: `test_relatorio_17h.js`.

## §197 De quem é cada movimentação no histórico do pedido (08/12/2026, pedido do Rafael)

- **Pedido:** "eu quero que no histórico de movimentações, fale de quem é cada movimentação".
- **Problema:** as mudanças de etapa já traziam o autor (`usuarioEntrou` da API Movimentação), mas as **anotações** (API Atualizações: o motivo da BKO, "BIOMETRIA FEITA" etc.) chegam **sem autor** — a Xeotech só manda o texto da última anotação.
- **Regra do autor:** a anotação é escrita no momento da mudança de etapa, então o autor é **quem mudou a etapa colado nela** (`movAutorDaNota`): mudança até 1 min antes/depois = **certo** ("por Dayane"); até 10 min antes = **provável** ("provavelmente Dayane"); nenhuma mudança perto = **"autor não informado pelo NEO"** (ex.: nota escrita sem mudar de etapa). Na base de 08/12: 980 de 1.456 anotações livres e 121 de 121 de venda perdida têm autor. Na gaveta, se não houver mudança colada, vale o `autor_provavel` que o banco já calcula (§166), como provável.
- **Gaveta "Linha do tempo do pedido":** toda linha diz de quem é — mudança de etapa "(por X)", anotação "· por X" / "· provavelmente X" / "· autor não informado pelo NEO", inclusive Status da BKO e Venda Perdida.
- **Planilha (aba Movimentações, §193):** passa a ter as anotações junto com as mudanças de etapa, em ordem, com as colunas **Pedido, Quando, O que** (Mudança de etapa / Anotação / Status da BKO / Anotação de venda perdida), **Etapa, Quem**, Saiu em, Tempo na etapa, Saiu por, Motivo da VP, Texto / motivo. **Correção da §193:** quando a passagem só diz "Movimentado para DEVOLVIDO", o **Motivo da devolução** (e o Motivo da VP sem categoria) passa a ser o texto da anotação escrita naquela mudança.
- **Banco:** RPC nova `pedidos_anotacoes_lote(text[])` (mesma regra de acesso da §166/§193; até 1000 pedidos; só `authenticated`). Migration `20261208200000_anotacoes_export.sql` (o número 20261208120000 já é das Pendências). Sem a função, a planilha sai só com as passagens, sem erro.
- **Testes:** `test_movimentacoes_export.js` (casos de autor certo/provável/não informado, aba mista, motivo pela anotação, gaveta); `test_movpedidos.js` ajustado ao texto "provavelmente".
- **Status:** NO AR 09/12/2026 ~11:08 SP (painel MD5 76a3651d; backup no servidor `painel_clientes_apex.html.antes197`). Banco aplicado em 09/12 (função conferida: admin vê os 300 pedidos testados, cada consultor só os dele). Publicado junto com a §195 (manual) e a §196 (relatório), que estavam no ar (362bb7b9) e ainda não na oficial — juntadas, não sobrescritas. Suíte: só as falhas que já existem na oficial.

## §198 Biometria na tela inicial: conversão, previsão e você × média (08/12/2026, pedido do Rafael)

- **Pedido:** "eu preciso que biometria fique muito claro na cabeça dos consultores... mostrasse algo como se fosse uma previsão da conversão da biometria, tipo abaixo da média, em cima da média". Pediu também a tela "agradável à vista do consultor, para não encher de coisa".
- **Regra da conversão:** a mesma do card "Conversão da biometria" (`biometria_conversao_mes`): contratos cadastrados no mês que passaram de BIOMETRIA para PEDIDO ÷ contratos cadastrados no mês. **Média do time** = mesma operação do usuário, sem as pessoas fora do Dashboard (§189).
- **Consultor** vê na tela inicial (Pontuação): a conversão do mês, o selo acima/na/abaixo da média (diferença < 1 p.p. = na média), a previsão do mês e até 3 biometrias paradas, a mais antiga primeiro, com o relógio (quente até 2 h, morno até 24 h, frio depois). Clicar num parado abre o alerta de biometria. Nunca vê nome nem número de colega.
- **Previsão do mês** = (convertidos + soma da chance de cada parado pela idade) ÷ contratos. A chance vem da **curva** calculada no banco: pedidos que entraram em biometria nos últimos 90 dias (menos os 3 mais recentes), por faixa 0–2 h, 2–24 h, 24–72 h e 72 h+, contando só quem ainda estava em biometria no começo da faixa. Faixa com menos de 30 pedidos não mostra %. Em 09/12: 59,3% / 51,9% / 24,9% / 15,1%.
- **Supervisor/admin** veem a média do time, a previsão e só quem precisa de atenção (abaixo da média ou com biometria esfriando), o mais esfriado primeiro. Clicar abre a sub-aba Conversão da biometria com o consultor selecionado.
- **Alerta que esquenta** (§184/§191): os cartões vêm do mais antigo para o mais novo, com o selo de idade; pedido frio mostra "esfriou" e, se houver curva, "a chance caiu para N%"; com pedido frio o título vira ESFRIANDO.
- **Segurança:** `p_fora` só vale para supervisor/admin; para o consultor o banco usa a lista fixa da §189 (senão ele poderia tirar um colega da média e descobrir os números dele).
- **Onde:** RPC `biometria_inicio(p_fora)` (só leitura, `security definer`), migration `20261209120000_biometria_inicio.sql`, verificação `supabase/tests/biometria_inicio_check.sql`; no `_template.html`, funções `biIni*` e `baRender`. Testes: `test_biometria_inicio.js`, `test_alerta_biometria.js`.
- **Status:** NO AR 09/12 15:08 (painel MD5 7351b380; backup `~/deploy_backups/painel_clientes_apex.html.20261209180812.antes198`), junto com o link curto da biometria e a §197, que já estavam no ar. Banco: `biometria_inicio` aplicada e conferida em 09/12.

## §199 Seletor de regional: APEX, Regional São Paulo e Regional Campinas (09/12/2026, pedido do Anderson)

- **Pedido:** trocar "Operação Apex / Operação Campinas / Apex + Campinas" por **APEX** (as duas juntas), **Regional São Paulo** e **Regional Campinas**, nessa ordem, e cada consultor e gestor abrir direto na sua regional.
- **Nomes:** só mudam os rótulos. Os valores internos e do banco continuam `apex` (= **Regional São Paulo**), `campinas` e `todas` (= **APEX**). O seletor do Dashboard e do Fechamento, a Projeção de Ganho (títulos, Excel `ProjecaoGanho_SoPaulo_…`/`_APEX_…`), o Ranking, a Pendências (filtro do gestor) e o Discador usam os novos nomes.
- **Quem abre onde:** consultor e supervisor (gestor) **não têm seletor** e já abrem travados na regional do perfil (`profiles.operacao`), como antes. O **admin**, que não tem regional, passa a abrir em **APEX** (era Operação Apex) e troca com os botões. O Boletim da Manhã continua só da Regional São Paulo: ao abrir, volta o Dashboard para ela.
- Testes ajustados: `test_operacao_campinas.js`, `test_dashboard_ranking.js`, `test_projecao_ganho.js`, `test_discador.js`.

## §200 Aba BKO: Portabilidade, Esteira, Devolvidos e Painel (10/12/2026, pedido do Rafael)

- **Status:** **NO AR** desde 10/12/2026 12:37 (painel MD5 `dafd4db9`, publicado por cima do seletor de regional §199). Banco aplicado em 09/12 (tabela `bko_pedido` + 7 funções `bko_*`). **Importação do histórico feita em 10/12** (simulação conferida pelo Rafael antes): 58 cards novos na §169 (28 aguardando SMS, 20 sem resposta, 6 desistiu, 4 confirmou), 16 pedidos na Esteira (9 capital, 7 interior; 15 ligados ao NEO) e 62 devolvidos (todos itens manuais: os CNPJs da aba "Copy of Devolvidos" não estão no NEO; é a lista de trabalho real do BKO).
- **Objetivo:** substituir a planilha "Acompanhamento Vendas APEX CLARO" (o link fica com o Rafael; tem dado de cliente, não vai para o repo). O BKO (Dayane, Giovana e Karine; admin/supervisor) trabalha só no painel; a planilha vira arquivo morto depois da importação.
- **Quem vê:** admin e supervisor da Apex (`rnGestor() && veAbasDaApex()`; no banco `bko_pode()` = role admin/supervisor). Não há equipe `bko`. Menu: botão **BKO** entre Portabilidade e Pendências.
- **Sub-abas (mesmo padrão da planilha: mesmas colunas e o quadro "DASHBOARD" de totais ao lado):**
  - **Portabilidade:** uma linha por número (RAZÃO SOCIAL | CNPJ | LINHA | JANELA | STATUS SMS | STATUS) sobre os dados da §169 (`portabilidade_quadro`). STATUS SMS vem **primeiro do arquivo da Claro** que a aba Pendências importa (`pendencias_claro`, lido por `bko_portab_claro()`): motivo `N` → RESPONDIDO SMS; "DIFERENTE" → SEM RESPOSTA DO SMS + CNPJ DIFERENTES; "não encontrado/cancelado" → CANCELADO + LINHA CANCELADA. Sem Claro, vale a etapa do cliente na §169 (select; muda o cliente inteiro; CANCELADO abre a ficha da §169 para o motivo). "Ver Kanban" abre a aba Portabilidade.
  - **Esteira:** tabelas SEM REGIÃO / CAPITAL / INTERIOR (COTAÇÃO | RAZÃO | CNPJ | LINHAS | ESTEIRA | STATUS | Região). Pedidos do NEO em ENTREGA, PORTABILIDADE EM ANDAMENTO/TRATATIVA ou com região marcada; esteira = etapa do NEO ao vivo; região sugerida pelo DDD (11 = capital) mas só grava quando alguém escolhe; "Lançar à mão" para item fora do NEO.
  - **Devolvidos:** RADAR | RAZÃO | CNPJ | SETOR | STATUS | MOTIVOS | dias; pedidos em DEVOLVIDO no mês + os anotados no mês (reaberto não some).
  - **Painel:** % de linhas portadas por mês desde JUN/2026 (critério da §169: item por mês de cadastro) e Vendas do mês por etapa de hoje (Biometria, Chamados, Devolvidos, Crédito).
- **Banco:** `bko_pedido` (uma anotação por `numero_pedido`, **sem FK** — o sync apaga item que some do NEO e a anotação fica com razão/CNPJ copiados; itens manuais com `numero_pedido` nulo). RLS ligado e sem policy; só RPCs `security definer`: `bko_salvar`, `bko_esteira`, `bko_devolvidos(p_mes)`, `bko_painel`, `bko_portab_claro`, `bko_importar(p_dados, p_aplicar)` (só admin). Status validados por check.
- **Importação (uma vez):** os dados da planilha vão na chamada (`p_dados` jsonb), nunca em arquivo. `p_aplicar = false` só devolve o relatório. Portabilidade SET–DEZ → card da §169 por cliente (o mais atrasado vence: rota de entrega › sem resposta › confirmou › desistiu); card já mexido mantém a etapa e só ganha a observação "Importado da planilha BKO". Esteira/Devolvidos → `bko_pedido` pelo CNPJ (só preenche campo vazio; sem pedido vira item manual). Rodar duas vezes não duplica.
- **Arquivos:** módulo `bk*` no `_template.html`; `supabase/migrations/20261209120000_bko_aba.sql` e `…120100_bko_importar.sql`; conferência `supabase/tests/bko_check.sql` (begin/rollback, dados fictícios); teste `test_bko.js`; `test_reorganizacao_abas.js` com `bko` na ordem do menu.
- **Spec e plano:** `docs/superpowers/specs/2026-12-08-bko-aba-design.md` e `docs/superpowers/plans/2026-12-09-bko-aba.md`.
- **Para o Anderson:** muitos testes passam mas não encerram o processo (timers), deixando a suíte lenta; `test_redesign_shell`, `test_pedidos_alerta`, `test_leads_painel_hoje` e `test_producao_filtro_pessoas` já falhavam na `oficial/main` antes do BKO.

## §201 Reunião semanal de pedidos: filas do back office, cor por pedido e resposta do supervisor (08/12/2026, pedido do Rafael)

- **Pedido:** toda segunda o Rafael e o Guilherme passam um por um os pedidos cadastrados na semana anterior para ver o que dá para reverter; "o principal é ver o histórico de movimentação de cada pedido e criar filas para cada tipo de movimentação", a maior sendo inadimplência; o supervisor precisa ver esses pedidos.
- **Aba Reunião semanal** (admin/supervisor; supervisor vê a operação dele): semana seg–sáb pela data de cadastro (padrão: semana anterior, setas ‹ ›), cartões Venda perdida / Devolvido / Em andamento / Ganho (regra da §16.2, etapa atual), pílulas de fila no Devolvido, filtros Sem cor / Marcados sem resposta / por cor, lista com último texto do BKO, cor e resposta. Clique no pedido abre a gaveta da §166.
- **Filas:** primeira regra (tabela `reuniao_filas`, regex por ordem) que casa com todas as anotações do pedido sem links. Acrescentar palavra = `update` no banco. Medido em 08/12 na semana 30/11–05/12: 67 devolvidos, inadimplência 24, biometria 13, crédito 10, documento 8, 2 sem motivo.
- **Cores:** legenda editável pelo admin (`reuniao_cores`; tom = variável `--st-*`, sem hex). Cor usada não se apaga, só desativa. Descrições definidas na reunião de 14/12.
- **Marcação e resposta:** só admin marca (cor + obs até 300; cada marcação é uma linha nova = histórico); supervisor/admin respondem (até 500) sem mudar a cor. Bloco "Reunião" na gaveta (RPC própria `reuniao_pedido`; `pedido_linha_do_tempo` não foi alterada).
- **Banco:** migration `20261208120000_reuniao_semanal.sql` (4 tabelas com RLS sem policy; RPCs `reuniao_semana`, `reuniao_pedido`, `reuniao_marcar`, `reuniao_responder`, `reuniao_cores_salvar`; `reuniao_fila_de` interna). Conferência: `supabase/tests/reuniao_semanal_check.sql` (desfeito).
- **Excel:** todos os pedidos da semana (bloco, fila, motivo VP, último texto, cor, obs, resposta) + colunas da §193 + aba Movimentações.
- **Fase 2 (não feita):** devolvido há mais de 24 h e supervisor sem resposta em 4 h, como lista calculada sobre `reuniao_respostas`.
- **Testes:** `test_reuniao_semanal.js` (dados fictícios).
- **Status:** NO AR 10/12/2026 15:07 SP (painel MD5 52d64db7; backup `~/deploy_backups/painel_clientes_apex.html.20261210_180753.antes201`). Banco aplicado em 09/12 (migration `20261208120000_reuniao_semanal.sql`; conferência com dados ZZ passou e foi desfeita). Merge na oficial 547ab08. Cores com nomes provisórios (Perdido, Laranja, Amarelo, Verde, Cinza) até a reunião de 14/12.
- **§201.1 Cadastro × Atualização (10/12/2026, pedido do Rafael):** ao lado das setas da semana, as pílulas **Cadastro** (padrão, como antes) e **Atualização**. Atualização = pedidos com algum item atualizado no NEO na semana (o NEO guarda só a última atualização de cada item), mesma data do filtro do Dashboard. Trocar a semana mantém a base; o Excel por atualização sai como `reuniao_semanal_atualizacao_<segunda>.xlsx`. Banco: migration `20261210150000_reuniao_semana_base.sql` — `reuniao_semana(date, text)`; a de 1 parâmetro vira atalho para Cadastro (abas abertas antes continuam funcionando). Os itens do pedido fora da semana passam a entrar no cálculo da etapa/valor. **Linhas nos blocos (14/12, pedido do Rafael):** cada bloco mostra os pedidos (número grande) e, embaixo, as **linhas** — cada linha do pedido conta na categoria da própria etapa, como na Visão Geral (que conta linhas; ex.: semana 07–12/12 por Cadastro = 38 pedidos ganhos e 92 linhas ganhas, 33 delas Claro Monitor). A RPC devolve `linhas_etapa` (etapa → nº de linhas) por pedido; o Excel ganhou a coluna Linhas. Testes: `test_reuniao_semanal.js` e o check SQL (pedido ZZR5 só entra por Atualização; linhas por etapa do ZZR1).
- **Status §201.1:** NO AR 14/12/2026 10:13 SP (painel MD5 46c58eeb; antes a4989a6a; backup `~/deploy_backups/painel_clientes_apex.html.20261214_131342.antes201_1`). Banco: `reuniao_semana(date, text)` aplicada em 10/12 e reaplicada em 14/12 com `linhas_etapa` (check com dados ZZ passou e foi desfeito). Código 05c4b13.
- **§201.2 Subfiltro em cada bloco e "Para a supervisão" (14/12/2026, pedido do Rafael):** as pílulas embaixo dos blocos deixam de ser só do Devolvido: **Devolvido** = fila do BKO (como antes), **Venda perdida** = motivo da VP (categoria da última entrada em VENDA PERDIDA; sem categoria = "Sem motivo"), **Em andamento** e **Ganho** = etapa atual do pedido (sem o "(NEOCRM)"). Cada pílula mostra a contagem; trocar de bloco limpa o subfiltro. Pílula **Para a supervisão** no topo: lista os pedidos marcados com cor cuja última marcação ainda não tem resposta do supervisor, **de qualquer semana** (antes, na segunda seguinte a aba abria na semana nova e o marcado na reunião sumia da tela do supervisor), todos os blocos juntos, com o mesmo filtro de cor e o Excel `reuniao_para_supervisao_<data>.xlsx`. Respondeu na gaveta = sai da lista. **O supervisor abre a aba já nessa tela**; admin abre na semana. As setas ou Cadastro/Atualização voltam para a semana. Banco: migration `20261214160000_reuniao_pendentes.sql` — `reuniao_pendentes()` (mesmo escopo da §166) e o montador do pedido vira a função interna `reuniao_pedidos_json` (sem execute para anon/authenticated, porque recebe o escopo pronto), usada também pela `reuniao_semana`, que não muda o que devolve. Testes: `test_reuniao_semanal.js` e o check SQL (pendentes por operação; respondido sai).
- **Status §201.2:** NO AR 14/12/2026 12:37 SP (painel MD5 9c340232; antes 46c58eeb; backup `~/deploy_backups/painel_clientes_apex.html.20261214_153742.antes201_2`). Banco aplicado em 14/12 (check com dados ZZ passou e foi desfeito; desempate por `id` na marcação/resposta e resposta no mesmo instante da marcação conta como respondida, porque `now()` repete dentro de uma transação). Código 3c779bf.

## §202 Renovação: setas no Kanban, sem "Ganho (ativado)", motivo "Território" e ficha arrumada (10/12/2026, pedido do Rafael)

- **Setas no Kanban (Funil):** ◀ ▶ no topo, ao lado do resumo; cada clique anda uma coluna (rolagem suave) e a seta apaga na ponta. A barra de rolagem nativa ficava lá embaixo, depois de todos os cartões.
- **Etapa 7 "Ganho (ativado)" saiu do funil:** some do Kanban (8 colunas: 0–6 e 8), dos botões de etapa da ficha e da tabela "Funil por etapa" do Painel. Em 10/12 nenhum cliente estava nessa etapa. O nome continua em `RN_STATUS`/`RN_ETAPA` só para mostrar histórico antigo; o banco não mudou para o status.
- **Motivo de perda "Território":** entrou em `RN_MOTIVOS` e na trava do banco `renovacao_carteira_motivo_perda_check` (migration `20261210120000_renovacao_motivo_territorio.sql`, aplicada em produção em 10/12 com ok do Rafael; os 7 motivos antigos continuam).
- **Ficha:** anexos numa linha só (tipo, arquivo, Anexar) com a dica "PDF, imagem, Word ou Excel · até 10 MB" embaixo; no celular empilha. Caixinhas "É o decisor" e "Contato principal" alinhadas ao texto.
- **Testes:** `test_renovacao_kanban.js`, `test_renovacao_crm.js` e `test_renovacao_ficha3.js` ajustados para 8 colunas e Ganho (pedido). Suíte inteira sem falha nova (as que falham também falham na oficial limpa; nesta máquina vários testes passam tudo mas o node não fecha e estoura o tempo do `run_tests.sh`).
- **Status:** NO AR 10/12/2026 15:30 SP (painel MD5 2d8edbcd; antes 52d64db7; backup `~/deploy_backups/painel_clientes_apex_20261210_183039_antes_renovacao_ajustes.html`).

## §203 Link do cliente em apexs.com.br/claro-empresas/<CNPJ> (11/12/2026, pedido do Rafael)

- **Pedido:** usar o domínio novo **apexs.com.br** (comprado pelo Anderson) nos links que vão para o cliente, no formato `apexs.com.br/claro-empresas/<CNPJ>`, **sem código**: "mesmo se alguém entrar, o link já vai ter expirado".
- **Regra:** o "Encurtar link" da Biometria (§194) gera `https://apexs.com.br/claro-empresas/` + os 14 dígitos do CNPJ. O **CNPJ passou a ser obrigatório** ("Informe o CNPJ do cliente: ele faz parte do link."). O link abre o link do Serasa **mais recente e ainda válido** daquele CNPJ (24 h); se o mais novo venceu, abre o anterior ainda válido; todos vencidos = "Este link expirou".
- **Risco aceito pelo Rafael:** CNPJ é público; enquanto o link vale (24 h), quem tem o CNPJ abre o link do Serasa daquele cliente.
- **Não muda:** os links antigos `apexsmart.com.br/<código>` seguem funcionando; o painel, o site e os e-mails continuam no apexsmart.com.br.
- **Servidor apexs.com.br** (mesma conta Hostinger): `.htaccess` manda www e http para `https://apexs.com.br`, `/claro-empresas/<14 dígitos>` abre `abrir.html` (reescrita interna) e qualquer outro endereço vai para `https://apexsmart.com.br/`. A página padrão da Hostinger virou `default.php.desligado` (backup `~/deploy_backups/apexs_default.php.20261211175005`).
- **Onde:** `bio_abrir(p_codigo)` aceita os 14 dígitos (migration `20261211120000_bio_abrir_cnpj.sql`, índice `bio_links_cnpj_idx`; conferência `supabase/tests/bio_abrir_cnpj_check.sql`); `BIO_LINK_BASE`, `bioEncurtar()` e `bioLinksRender()` no `_template.html`; `abrir_template.html` tira o `claro-empresas/` do caminho. Testes: `test_bio_link.js`, `test_abrir_html.js`.
- **Status:** NO AR 11/12 15:03 SP (painel MD5 b41d3667; backup `~/deploy_backups/painel_clientes_apex.html.20261211180346.antes203`); banco aplicado e conferido em 11/12 (RESULTADO ok, sem sobra de dado de teste); servidor apexs.com.br no ar 11/12. Publicado sem a suíte inteira (ok do Rafael; testes da parte mexida: test_bio_link 35/0, test_abrir_html 15/0, test_biometria_legenda 7/0, test_biometria_tab 23/0).

## §204 Menu lateral por tarefa e Mesa do Supervisor como item próprio (10/12/2026, pedido do Anderson)

- **Pedido:** "o menu da esquerda está com muitas opções e poluído; a Mesa do Supervisor tinha que estar fora dos leads". Proposta aprovada em 10/12 (só a primeira etapa, menu lateral; as sub-abas internas ficam para a etapa 2).
- **Grupos novos:** Início (Dashboard, Meus leads, Renovação, Agenda e anotações) · Pedidos (Pedidos, Biometria) · Consultas (Buscar clientes, Aparelhos) · Gestão (Mesa do supervisor, Boletim e movimentações, Time ao vivo, Fechamento) · Administração (Base e acessos) · Conta (Manual, Configurações).
- **Itens que juntam abas:** Agenda e anotações = Agenda + Anotações · Pedidos = Pendências do dia + Parados + Portabilidade · Buscar clientes = Base + Sócios + Proposta + **Funil** (o Funil saiu do menu mas continua acessível como seção) · Boletim e movimentações = Boletim da manhã + Movimentações · Time ao vivo = Discador + TV Vendas · Base e acessos = Upload base + Upload dash + Usuários + Mailing.
- **Como funciona (sem mexer em permissões):** os botões de aba reais continuam existindo, dentro de `#navMembros` (escondido), e recebem as mesmas permissões e atalhos de antes (`style.display`, `.click()`). Cada item-pai (`.navPai`) abre a última seção usada do grupo (ou a primeira visível) e só aparece se ao menos uma seção estiver visível para o perfil; o selo do item soma os selos das seções (ex.: pendências abertas). No topo de cada tela do grupo há a **faixa de seções** (`.navSubBar`, mesmo visual `kbSeg`), escondida quando só há uma seção visível. Rótulo de grupo some se não houver item visível. `navSincronizar()` reavalia tudo sozinha (MutationObserver nos botões). Agência continua só com Meus leads.
- **Mesa do Supervisor:** item próprio em Gestão (só admin e supervisor da Apex, `canSeeMesa`). Por baixo, continua morando em Meus leads (`panel-mesa`, aba `mesa`), mas a pílula "Mesa do Supervisor" fica escondida e, dentro da Mesa, a barra de abas de Meus leads some (`modoMesa`). Clicar em Meus leads sai da Mesa.
- **Rodapé:** Manual e Configurações ficam no grupo Conta, no fim do menu.
- **Não muda:** banco, permissões, as telas em si. `rnMoverProposta` não leva a faixa junto.
- Testes: `test_menu_tarefa.js` (novo); `test_sidebar_nav.js`, `test_reorganizacao_abas.js` e `test_renovacao_abas_time.js` ajustados. Duas falhas já existentes em `test_redesign_shell.js` (cantos 10–14px e `#6B7280`/`#EEF0F2`) vêm da `main`.

## 205. E-mails em fila na Renovação (12/12/2026)

Pedido do usuário: disparar e-mails pelo Hostinger de cada consultor, direto do painel, para clientes da carteira com e-mail cadastrado (renovação, banda larga e incremento de linhas), com o máximo de automação e sem enviar para contabilidade ou e-mail inválido.

- **Onde:** Renovação > **E-mails**. Cada consultor vê só a própria carteira (`renovacao_carteira.consultor_id`); o e-mail vem de `clientes.email` pelo CNPJ.
- **Liberação por cliente (obrigatória):** nada entra na fila sem o consultor liberar o e-mail. Modo **Revisar e-mails**: um cliente por vez, → libera, ← bloqueia, ↓ pula. A decisão fica salva por consultor + e-mail (`email_liberacao`) e não precisa ser repetida.
- **Alertas (não bloqueiam sozinhos, o consultor decide):** `setor` (contabil/contador no endereço, `fiscal@`, `financeiro@`, `nfe@`, `rh@`…), `dominio` (gmial.com, hotmal.com…), `repetido` (mesmo e-mail em mais de um cliente). `formato` inválido e sem e-mail nunca entram na fila (`email_alerta`).
- **Modelos** (assunto e texto editáveis; variáveis `{{cliente}}`, `{{consultor}}`, `{{telefone}}`): Renovação ("Claro Empresas - Renovação Contratual"), Banda larga ("Claro Empresas - Oportunidade Internet Fixa") e Incremento ("Claro Empresas - Turbine o seu contrato", cita linhas, Conecta, link dedicado, PABX em nuvem e soluções digitais). **Enviar teste para mim** usa a `send-email-lote` com o e-mail do próprio consultor.
- **Fila e ritmo:** `email_campanha` + `email_fila`. Segunda a sexta (fim de semana só por exceção da campanha), 8h às 18h (São Paulo), **20 por hora e 100 por dia por consultor**, 3 por rodada de 5 min, **30 dias sem repetir** o mesmo e-mail (qualquer consultor), sem fila aberta duplicada. Quem não está elegível é descartado na criação da campanha (a tela informa quantos entraram).
- **Servidor:** Edge Function `processar-fila-email` (cron `processar-fila-email` a cada 5 min, via pg_cron/pg_net, criado direto no banco) usa `email_fila_reservar` (service_role) e envia pelo SMTP do `user_email_config` do dono. Senha recusada pelo Hostinger pausa as campanhas daquele consultor com o motivo na tela. Item reservado e sem confirmação por 15 min vira erro (não reenvia, para não duplicar). Cada envio vira uma linha em `renovacao_historico` (campo `atendimento`, "e-mail enviado").
- **Descadastro (LGPD):** todo e-mail leva rodapé com link e cabeçalho `List-Unsubscribe`. Edge Function pública `descadastrar-email` (verify_jwt false) registra em `email_optout` (vale para todos os consultores) e cancela pendentes; responde redirecionando para **`descadastro.html`** (página estática que precisa estar no site: https://apexsmart.com.br/descadastro.html).
- **Filtros da carteira (aba E-mails):** linhas (1 a 5, 6 a 10, 11 ou mais, sem informação), apto (APTO, 1 mês, 2 meses, não apto, inativo), banda larga (viável e sem fixa, viável, já tem fixa, sem viabilidade) e cidade, além da busca e das situações. Sem marcar ninguém, **Nova campanha** usa os liberados dentro dos filtros atuais; marcando clientes, usa só os marcados.
- **Fim de semana (exceção por campanha):** ao criar a campanha o consultor pode marcar "Enviar também aos sábados e domingos" (`email_campanha.fim_de_semana`, padrão desmarcado). Sábado e domingo só saem campanhas marcadas, na mesma janela de 8h às 18h e com os mesmos limites (20/h, 100/dia). Migration `20261212110000_email_filtros_fds.sql`.
- **Enviar agora (urgente):** ao criar a campanha (ou no botão **Enviar agora** da linha de um cliente liberado) o consultor ignora a janela de 8h às 18h e o fim de semana (`email_campanha.urgente`); o painel chama o processador na hora. Mesmo assim há teto de proteção da caixa: **40 por hora e 100 por dia**, 10 por rodada. Alertas no modal: até 20 = ritmo seguro; acima de 20 = aviso; acima de 50 = atenção ("prefira a fila normal", com confirmação extra); e aviso quando passa do limite diário (o que passar fica para o dia seguinte). Migration `20261212120000_email_urgente.sql`.
- **Senha do e-mail (Configurações):** botão **Mostrar/Ocultar** ao lado do campo; só revela o que foi digitado agora (a senha salva nunca volta do banco). `test_email_senha_ver.js`.
- **Visão do gestor:** admin e supervisor veem um seletor de consultor na aba E-mails (`email_carteira_lista(p_consultor)` e `email_resumo(p_consultor)`), só para consulta: sem liberar, bloquear, criar ou pausar campanha. Quem libera e envia é o próprio consultor.
- **Controle:** quadro Campanhas (enviados/na fila/erros), Pausar, Retomar e Cancelar.
- **Segurança:** nenhuma senha ou token no repositório; as tabelas têm RLS (dono ou admin/supervisor leem; escrita só por RPC security definer ou service_role). `email_optout` não tem policy (só service_role/RPC).
- Arquivos: `supabase/migrations/20261212100000_email_fila.sql`, `edge_function_processar_fila_email.ts`, `edge_function_descadastrar_email.ts`, `descadastro.html`, `test_email_fila.js` (40). Testes de subabas da Renovação ajustados para incluir "E-mails".

## 206. Atualização automática do painel aberto (12/12/2026)

Pedido do usuário: quem deixa a página aberta o dia todo não recebe as funções novas.

- **Identificador da versão:** o `build_painel.py` grava `<meta name="apex-build" content="…">` no topo do HTML com os 12 primeiros caracteres do SHA-1 do conteúdo (sem o próprio identificador). Mesmo conteúdo gera o mesmo identificador; só muda quando o painel muda de verdade. No `_template.html` cru o valor é o marcador `__APEX_BUILD__` e a atualização fica desligada.
- **Checagem:** a cada 5 min, ao voltar para a aba e ao focar a janela, o painel lê só o começo do próprio arquivo no servidor (sem cache, pedindo apenas os primeiros 16 KB e cancelando a leitura) e compara o identificador. Não precisa subir nenhum arquivo extra: basta subir o `painel_clientes_apex.html` novo.
- **O que acontece quando há versão nova:** aparece um aviso no canto da tela com o botão **Atualizar agora** e a página recarrega sozinha quando for seguro: na tela de login (nada a perder) ou depois de **10 minutos sem uso** (ou aba oculta por 10 min), sem janela aberta e sem texto digitado num campo. Usuário trabalhando continua vendo só o aviso. O login se mantém (a sessão fica no navegador).
- **Proteção contra laço:** se o navegador devolver o HTML antigo do cache depois de recarregar, a segunda tentativa (em 10 min) abre a mesma página com `?v=<identificador>`.
- **Primeira vez:** páginas abertas antes deste painel ainda não têm esse código; precisam de um Ctrl+F5 uma única vez. Depois disso se atualizam sozinhas.
- Arquivos: `_template.html` (módulo `AU`, `auChecar`, `auDecidir`), `build_painel.py`, `test_atualizacao_auto.js` (19).

## 207. Conversão da biometria: só pedidos que chegaram à biometria; fixa fora (12/12/2026)

Pedido do usuário, ao analisar a conversão do Samuel (9 de 20, 45%): primeiro "a fixa não entra e não faz biometria", depois "o cálculo deve ser somente dos pedidos que chegam em biometria de fato". **Esta seção substitui a decisão anterior de manter o denominador em todos os contratos cadastrados.**

- **Denominador (contratos):** pedido do período (por Cadastro, ou por Atualização na base "atualização") em que **algum item entrou ou saiu da etapa BIOMETRIA, ou está nela agora**. Pedido que nunca passou por lá (venda perdida antes, proposta parada, crédito, território, fixa…) não conta como contrato nem como não convertido.
- **Numerador:** BIOMETRIA direto para PEDIDO (inalterado). "Perdeu" = BIOMETRIA para VENDA PERDIDA/DEVOLVIDO e não convertido; "parado" = em BIOMETRIA agora (inalterados, já eram subconjunto).
- **Fixa fora:** itens de fixa (`BANDA LARGA*`, `SVA FIXA`, `NET - TV`, `PABX`; função `neo_grupo_fixa(grupo)`) saem do cálculo. `INCREMENTO DE MÓDULO` não foi tratado como fixa.
- **Onde vale:** Dashboard > Conversão da biometria (`biometria_conversao_mes`, inclusive o período anterior), Pontuação do vendedor (`pontuacao_mes_todos`: só o denominador da biometria; portabilidade, linha nova, venda bruta e banda larga não mudam; o gestor continua vendo quem tem cadastro no mês, `cad_total`) e a biometria na tela inicial (`biometria_inicio`).
- **Efeito (dezembro, até 12/12):** Samuel passou de 9 de 20 (45%) para **9 de 10 (90%)**. Time (17 consultores): de 49,3% (288 contratos) para **64,8% (219 contratos)**. Consultores com 10 contratos ou mais (mínimo para aparecer no ranking da biometria): de 14 para 11.
- **Atenção:** as faixas de nota da biometria (30/50/70%, `NT_FAIXAS.bio`) foram definidas sobre a base antiga; com a base nova a conversão sobe e as notas sobem junto. Reavaliar as faixas e o mínimo de 10 contratos.
- **Escala de cores do gráfico (Dashboard > Conversão da biometria):** verde **só acima de 85%**; de 0 a 85% as outras três cores dividem a faixa em partes iguais (vermelho até 28,3%, laranja até 56,7%, amarelo até 85%). Vale para o arco do medidor (marcas em 28%, 57% e 85%), o percentual no centro, a cor de "Nota da faixa" e as pílulas do ranking. A cor vem do percentual; **os pontos da nota continuam nas faixas de `NT_FAIXAS.bio`** (30/50/70/80), então um consultor com 75% aparece em amarelo com 8 pontos. Constantes `BIO_VERDE`, `BIO_PASSO`, `BIO_ESCALA` e `bioCorPct()`; `test_biometria_escala.js` (14).
- Migrations idempotentes `20261212130000_biometria_sem_fixa.sql` (filtro de fixa) e `20261212140000_biometria_so_quem_chegou.sql` (denominador). Só banco: o painel não muda.

## 208. Nomes das regionais no seletor do Dashboard (14/12/2026)

O seletor de visão (conversão da biometria e pontuação) passou a usar os mesmos nomes dos botões do topo: **APEX** (geral, São Paulo + Campinas), **Regional São Paulo** e **Regional Campinas**; grupos "Vendedores · Regional ...". O valor interno da operação continua `apex`/`campinas`; só o texto mudou (`ntNomeOp`).

## 209. Recesso de fim de ano 2026: 19 dias úteis em dezembro (14/12/2026)

Pedido do usuário: a equipe trabalha até **23/12** (último dia do ano de trabalho) e compensa em **sábados**; "com hoje já trabalhamos 12 dos 19 dias úteis". Regra no calendário (só 2026): **folga** em 24, 25, 28, 29, 30 e 31/12; **sábados 05 e 12/12 contam como dia útil**. Dezembro = 17 dias de seg–sex até 23/12 + 2 sábados = **19**; em 14/12 são 11 completos + hoje (12º, parcial). Projeção = ritmo × 19.
- Dashboard de Produção: `getBrazilianHolidays` (recesso) e `projDiaUtil` + `SABADOS_TRABALHADOS` (sábados). Painel: `ppFeriados` e `ppDiaUtil` (boletim e Pedidos Parados).
- Se houver outro sábado trabalhado, acrescentar em `SABADOS_TRABALHADOS` e em `ppDiaUtil`. O mapa de calor continua sombreando sábado.
- Teste `test_projecao_ganho.js` ajustado: semana 30/11–06/12 passa a ter 6 úteis.


## 210. Renovação > E-mails > Liberados: a lista em ordem de envio (15/12/2026)

Pedido do usuário: na visão **Liberados** da sub-aba E-mails, os clientes que ainda podem receber ficam no topo e os que já receberam vão para o fim. Ordem: **Liberado** (pode enviar agora) → **Na fila** → **Enviado há menos de 30 dias**. Dentro de cada grupo a ordem continua a que vem de `email_carteira_lista`. As outras visões (A revisar, Bloqueados, Com alerta, Sem e-mail, Todos) não mudam.
- `emFiltrada()` ordena só quando o filtro é `liberados` (`EM_ORDEM_LIBERADOS`); o filtro em si foi para `emFiltradaBase()`. "Marcar todos" e a campanha (`emFiltrada(false)`) não são afetados.
- Publicado junto com as §208/§209 do Anderson (branch `feat/renovacao-crm-165`, que estava no ar mas não na `main`).

## 211. Planilha do BKO manda: sincronismo da "Acompanhamento Vendas APEX CLARO" com as abas de portabilidade (14–15/12/2026, pedido do Rafael)

- **Pedido:** "várias abas dependem de uma planilha de portabilidade, consegue extrair informações dela em tempo real para atualizar essas abas?"
- **Situação em 14/12:** a §200 importou a planilha uma vez (10/12) para ela virar arquivo morto, mas o BKO continuou trabalhando nela (PORTABILIDADE DEZ com ~114 linhas e janelas até 16/12). As abas do painel ficaram para trás.
- **Decisão (Rafael, 14/12):** a **planilha manda**, só num sentido (planilha → painel). O painel não escreve na planilha.
- **Abas atingidas:** BKO › Portabilidade, Portabilidade (Kanban §169), BKO › Esteira e BKO › Devolvidos. O BKO › Painel não muda (calcula a partir delas).
- **Leitura:** Edge Function `bko-planilha` (usa o `google.ts` da `planilha-espelho` e o secret `GOOGLE_SA_JSON`); cron `bko-planilha` (job 47) **a cada 2 min das 7h às 21h** (`*/2 10-23 * * *` UTC). Lê `PORTABILIDADE <MÊS>` do mês atual e do anterior (nome pode ter espaço no fim), `CAPITAL`, `INTERIOR` e `Copy of Devolvidos`; cabeçalho = linha com CNPJ; o quadro DASHBOARD (depois da 1ª coluna vazia) fica de fora. Aba ou coluna que some vira erro (não zera o painel).
- **Gravação:** `bko_planilha_sync(p_dados, p_hash)` (só service_role). Retrato da planilha em `bko_planilha_linha` (RLS sem policy). Casa com o NEO pela regra da `bko_importar` (§200): pedido pelo CNPJ e pela etapa; sem pedido, anotação manual do mesmo CNPJ; sem nada, a linha aparece só leitura direto do retrato. A planilha **sobrescreve**; histórico só quando o valor muda. Planilha igual à da rodada anterior (hash) não regrava; refaz tudo a cada 15 min para casar pedido novo do NEO.
- **Regra do card (§169):** a aba mais nova em que o cliente aparece manda; nela, o mais atrasado vence: ROTA ENTREGA → Aguardando SMS; SEM RESPOSTA DO SMS → Sem resposta; RESPONDIDO SMS → Confirmou; CANCELADO/LINHA CANCELADA → Desistiu (motivo "Cancelado na planilha BKO"). Só clientes com linha aberta no NEO; Portado e as perdas continuam automáticos pelo NEO. Histórico da mudança sem usuário aparece como "Planilha BKO" (`portabilidade_historico.user_id` passou a aceitar nulo).
- **STATUS SMS:** a planilha vale; o arquivo da Claro (`pendencias_claro`) só preenche número vazio na planilha. Janela e status também vêm da planilha quando preenchidos.
- **Travas:** `portabilidade_controle.planilha_em`, `bko_pedido.planilha_esteira_em` e `planilha_dev_em`. Com a trava, `portabilidade_registrar` recusa mudar a etapa (observação, retorno e "Reenviei o SMS" seguem livres; o reenvio não move o card) e `bko_salvar` recusa cotação/região/status da esteira e radar/setor/status/motivos dos devolvidos. Quem sai da planilha destrava e fica com o último valor; nada do painel é apagado.
- **Painel:** card "Planilha BKO" não arrasta e a ficha trava a etapa; no BKO os campos da planilha viram texto; linha "Planilha BKO · atualizado às HH:MM" (`bko_planilha_info()`), e erro da última leitura em vermelho (`config.bko_planilha_erro`).
- **Segurança:** o ID da planilha fica em `config.bko_planilha`, nunca no repo. Logs e erros sem dado de cliente (só código e mensagem do Postgres). A planilha está com "qualquer pessoa com o link pode ver" (dona: Dayane) — por isso a conta de serviço lê sem compartilhamento; avisado ao Rafael.
- **Cuidado:** chamada pela API tem `pg_safeupdate`: `DELETE`/`UPDATE` sem `WHERE` é recusado (a 1ª rodada falhou por isso; `delete … where true`). A conferência via `execute_sql` não pega esse caso.
- **Arquivos:** `supabase/functions/bko-planilha/` (`index.ts`, `ler.ts` + `ler.test.ts` com `deno test`); migration `20261214150000_bko_planilha_sync.sql`; conferência `supabase/tests/bko_planilha_check.sql` (dados fictícios, rollback); `test_bko.js` (bloco §211).
- **Status:** banco aplicado e conferido 14–15/12 (MD5 das 8 funções = arquivo); função `bko-planilha` v2; cron ligado 15/12 ~10:55; 1ª rodada real 15/12 10:54: 70 clientes travados (28 mudaram de etapa), 16 pedidos na esteira, 62 devolvidos, 0 sem pedido, 253 números. painel **NO AR 15/12 11:28** (MD5 61b17d68, backup antes211; publicado sobre o ar 0176fa9b = main fce97ce).

## 212. Pendências: a portabilidade vem da planilha do BKO (15/12/2026, pedido do Rafael)

- **Pedido:** a aba Pendências também depende da planilha de portabilidade. Na prática, o bloco Portabilidade lia só o arquivo "Portabilidade CPC" da Claro (`pendencias_claro`), importado à mão; a última importação era de **08/12** (47 linhas, 35 pendências).
- **Regra:** número da planilha do BKO (retrato da §211, `bko_planilha_linha`, atualizado a cada 2 min) com **STATUS SMS = SEM RESPOSTA DO SMS** e STATUS diferente de PORTADO vira pendência do consultor dono do CNPJ (último pedido `VOZ - Portabilidade`). Motivo "CNPJ diferente do titular da linha" quando o STATUS é CNPJ DIFERENTES; senão "Sem resposta ao SMS". Detalhe "Planilha BKO"; "dias" contam do cadastro do pedido. Some sozinho quando o BKO muda o status na planilha.
- **Arquivo da Claro:** continua aceito, mas só vale para número que **não está na planilha** (a planilha manda, como no BKO › Portabilidade). Em 15/12 todos os números da Claro estavam na planilha.
- **Chave da pendência:** `p|planilha|<telefone>` (estável mesmo se o motivo mudar). Decisão do Rafael (15/12): número que o consultor já tinha fechado ("Resolvido"/"Desistiu") na versão da Claro **volta** se a planilha ainda diz sem resposta (6 casos em 15/12).
- **Só banco:** a tela não mudou (mesmo tipo `portabilidade`, motivo e detalhe). O cartão "Última planilha" da Pendências continua falando do arquivo da Claro.
- **Coordenação:** a função `pendencias_listar` também recebe a "venda perdida sem motivo" de outra frente (worktree `pendencias-perdidas`, migration `20261215100000`, que se chama §211 e colide com a §211 da planilha; ainda sem commit em 15/12). A migration `20261215120000` foi feita **sobre a versão dela** (idêntica à do banco) e inclui o bloco dela. Se a outra frente reaplicar a `100000` sozinha, a §212 sai do ar: reaplicar a `120000` depois.
- **Arquivos:** migration `20261215120000_pendencias_planilha_bko.sql`; conferência `supabase/tests/pendencias_planilha_check.sql` (dados fictícios, rollback).
- **Status:** NO AR 15/12 (função MD5 do corpo `7e71eb27` = arquivo); lista real como admin: 53 pendências de portabilidade da planilha (19 de CNPJ diferente).

## §213 Pendências: venda perdida sem motivo (15/12/2026, pedido do Rafael)

- **Pedido:** "coloque na aba pendencias todas as vendas perdidas que estao sem motivo. de 1 novembro até hoje e continuamente, toda venda perdida que nao tiver um motivo, vai para pendencias para que o consultor coloque o motivo."
- **Novo tipo na aba Pendências (§194): Vendas perdidas.** Entra todo pedido que **entrou em VENDA PERDIDA a partir de 01/11/2026**, **continua lá** (passagem aberta em `pedido_movimentacoes` e nenhuma passagem depois) e **não tem motivo**. "Sem motivo" = a mesma regra da auditoria das vendas perdidas (§166): sem categoria na passagem, na anotação de venda perdida (até 1 min antes da entrada) e na atividade do NEO (`producao_atividades`), e sem "motivo real" em `venda_perdida_auditoria`. A data de início é fixa: as vendas perdidas novas entram sozinhas.
- **Como sai da lista:** o consultor clica em **Informar motivo**, escolhe um dos motivos (as mesmas opções do "Motivo real" da gaveta do pedido: categorias de `producao_atividades`) e salva, com observação opcional. O motivo vai para `venda_perdida_auditoria` (quem informou fica em `decidido_por` e aparece na gaveta e na auditoria das vendas perdidas). Também sai se o NEO passar a ter categoria ou se o pedido sair de Venda Perdida. Não usa tratativa: "Tratei" não existe para esse tipo.
- **Não sobrescreve a supervisão:** `pendencias_vp_motivo` só grava se o pedido ainda não tiver motivo real; a supervisão continua trocando o motivo na gaveta (`venda_perdida_definir_motivo`).
- **Quem vê:** o consultor dono do pedido (`producao_pedidos_neo.usuario_id`); admin/supervisor veem a equipe, como os outros tipos. Pedido sem item em `producao_pedidos_neo` (consultor que não está no painel) aparece só para a gestão, com o nome que veio da movimentação e sem o botão Cobrar.
- **Prazo:** igual aos outros tipos (aberta de dia anterior = vencida). Em 15/12 o backlog desde 01/11 era de 64 pedidos sem motivo (47 com consultor no painel, 17 sem item no painel).
- **Banco:** migration `20261215100000_pendencias_venda_perdida.sql`: `pendencias_listar()` ganha o bloco `vp` e devolve `motivos_vp`; RPC nova `pendencias_vp_motivo(p_numero, p_motivo, p_obs)` (security definer; acesso por `pedido_pode_ver`; motivo validado contra a lista). Usa o índice de `entrou_em` (~14 ms).
- **Painel:** `PD_ROTULO.venda_perdida`, `pdSalvarMotivoVp`, texto "perdida há N dias", Manual (§195) atualizado. Teste: `test_pendencias.js` (+11 verificações).
- **Status:** NO AR 15/12/2026 12:15 SP (painel MD5 `e2436aa8`; antes `61b17d68`, que já tinha a §211 do BKO; backup `~/deploy_backups/painel_clientes_apex.html.20261215_151549.antes212`). Banco aplicado em 15/12 (~11:35 SP), antes do painel: por cerca de 40 min o número do menu contou as vendas perdidas sem a pílula delas. Conferido no banco: admin vê 65 vendas perdidas sem motivo (11 consultores), o consultor testado vê só as dele (13), 14 motivos. As funções no banco ainda dizem "§211" nos comentários (a numeração mudou depois de aplicadas; o código é o mesmo). Suíte: só as falhas que já existem na `main` (17 testes, iguais na main limpa c1c2eff/fce97ce).

## 214. E-mails da Renovação em texto puro, para cair na Principal do Gmail (15/12/2026)

Pedido do usuário: o time de Renovação mandava muitos e-mails e não recebia **nenhuma** resposta. No teste, o e-mail caiu em **Promoções** no Gmail (59 dos 210 primeiros destinatários eram Gmail). O domínio estava certo (SPF da Hostinger, DKIM `hostingermail-a`, DMARC `p=none`); o problema era o formato, que parecia e-mail de marketing.

- **O que mudou no envio** (`processar-fila-email` v2, `send-email-lote` v27; código agora em `supabase/functions/`): o e-mail sai **só em texto puro** (`text/plain`), **sem HTML, sem link e sem os cabeçalhos `List-Unsubscribe`/`List-Unsubscribe-Post`**. O rodapé "clique aqui" (link para o domínio do Supabase) virou a frase "Se preferir não receber mais meus e-mails, é só responder avisando." Quem pedir para sair: a consultora clica em **Bloquear** no e-mail dele. A função `descadastrar-email` continua no ar para os links dos e-mails antigos.
- **Nome do cliente:** a razão social é limpa antes de entrar no assunto e no texto: sem CNPJ no começo (MEI), sem LTDA/ME/EPP/EIRELI/S/A e com só a primeira letra maiúscula ("12.345.678 PADARIA BOM PAO LTDA - ME" → "Padaria Bom Pao"). Siglas sem vogal ficam em maiúsculas. Se a consultora não tem telefone em Configurações, some a frase que cita o `{{telefone}}`. A mesma regra está em `texto.ts` (Edge Function) e em `emNomeEmpresa`/`emTexto` (painel): manter as duas iguais.
- **Modelos novos** (`EM_MODELOS`): assunto pessoal que muda por cliente ("Renovação do contrato - {{cliente}}", "Internet fixa - {{cliente}}", "Linhas e serviços - {{cliente}}"), **sem a marca no assunto**, sem lista com •, sem "condições especiais"/"sem compromisso"/"turbine", terminando com uma pergunta. A marca Claro fica só na assinatura ("Apex Smart Solutions | Claro Empresas").
- **Fila existente:** as 93 campanhas da Lúria que ainda estavam com o texto padrão antigo e tinham e-mail pendente foram trocadas para o modelo novo (só as com texto idêntico ao padrão; a campanha da Fabiana, com texto editado, ficou como estava).
- **Teste:** depois da mudança, o mesmo e-mail chegou na **Principal** do Gmail do Rafael (antes ia para Promoções).
- Fabiana e Bruno estão com e-mail **@gmail.com** em Configurações, mas o envio é pelo SMTP da Hostinger, que recusa a senha: a campanha da Fabiana (28 e-mails) está pausada. Precisam de caixa `@apexsmart.com.br`.
- Testes: `supabase/functions/processar-fila-email/texto.test.ts` (Deno, 6) e `test_email_fila.js` (82).

## 215. Pedidos > Biometria e Devolvidos, com acompanhamento de acessos (15/12/2026, pedido do Rafael)

**Pedido:** sub-aba em Pedidos com os pedidos em biometria e devolvidos: a supervisão vê todos os da equipe, o consultor só os dele, separados por fila, com as movimentações de cada pedido; e a supervisão precisa saber quem entra na tela e quais clientes abre.

- **Quais pedidos:** os que estão **agora** em `BIOMETRIA (NEOCRM)` ou `DEVOLVIDO (NEOCRM)` (última linha do pedido em `producao_pedidos_neo`), sem corte de data. Pílulas: *Biometria*, *Devolvidos até 30 dias* e *Devolvidos há mais de 30 dias*. "Na etapa há" conta a partir da passagem aberta em `pedido_movimentacoes` (etapas `BIOMETRIA`/`DEVOLVIDO`; sem passagem, vale a última atualização). Ordem: do mais antigo para o mais novo. Cada linha traz a última anotação do NEO (`pedido_anotacoes`: descrição ou texto, até 300 caracteres).
- **Quem vê:** mesmo escopo da §166: admin vê todos; supervisor, os da operação dele (pela operação do consultor); consultor, só os dele (`meu_neo_usuario_id`). A sub-aba aparece para quem vê Pendências (fora a equipe da Renovação). Em 15/12: 440 pedidos (60 biometria, 199 devolvidos até 30 dias, 181 mais antigos), 154 da Regional São Paulo e 286 de Campinas.
- **Movimentações:** o botão "Movimentações" abre a linha do tempo do pedido da §166 (`pedido_linha_do_tempo`).
- **Registro de acessos:** tabela `pedidos_bd_acessos` (`user_id`, `evento` = `entrou` | `abriu`, `numero_pedido`, `etapa`, `em`), RLS ligada e sem política; só as funções gravam e leem. Entrada na sub-aba conta no máximo 1 vez a cada 5 min por pessoa; o mesmo pedido aberto de novo em 2 min não conta. Abrir pedido fora do escopo é recusado (`pedido_pode_ver`). Não guarda nome nem CNPJ do cliente. O consultor vê o aviso "A supervisão acompanha os acessos e as ações nesta tela".
- **Acompanhamento (só admin/supervisor), últimos 7 ou 30 dias:** por pessoa: último acesso, entradas, pedidos abertos, **mexeu no NEO depois** (o pedido teve passagem nova ou anotação nova em até 24 h depois de aberto), **sem ação** (24 h sem nada no NEO), **dentro das 24 h** e **parados agora** (pedidos dele nessas filas). Quem tem pedido parado e não abriu nenhum no período aparece no topo com "não abriu nenhum". Clique na pessoa para ver os pedidos que ela abriu, com o resultado. O NEO não diz quem fez a mudança, por isso o texto é "mexeu no NEO depois", não "o consultor agiu".
- **Banco:** `supabase/migrations/20261215150000_biometria_devolvidos.sql`: `bd_pedidos()` (interna, sem acesso do app), `bd_lista()`, `bd_registrar(p_evento, p_numero)`, `bd_acompanhamento(p_dias)` (1 a 90).
- **Painel:** botão `tabBtnBioDev` / painel `panel-biodev`, módulo `bd*` no `_template.html`, entrada no manual (Ajuda).
- **Testes:** `test_biodev.js` (22); `test_menu_tarefa.js` e `test_reorganizacao_abas.js` ajustados para a aba nova. No banco, teste dentro de transação desfeita: admin 440, supervisor 154, consultor 16 (nenhum de outro), consultor recusado no acompanhamento e em pedido alheio (42501), sem login recusado, duplicatas não gravam, os três resultados (mexeu / sem ação / dentro das 24 h) corretos; lista em 246 ms, acompanhamento em 147 ms.
- **Fora do escopo:** tempo de tela, alertas automáticos, exportar Excel.
- **Status:** NO AR 15/12/2026 15:16 (SP): banco aplicado às 15:15 e painel publicado logo depois (MD5 61c1e02d; antes 4c15d03c; backup `~/deploy_backups/painel_clientes_apex.html.20261215_181644.antes215`). Banco e painel publicados juntos, para a contagem não aparecer antes da tela.

## 216. Biometria e Devolvidos: filtro por regional e por consultor (16/12/2026, pedido do Rafael)

**Pedido:** filtrar a sub-aba Pedidos > Biometria e Devolvidos (§215) por consultor e por regional.

- **Regional:** seletor "Todas as regionais / Regional São Paulo / Regional Campinas" (nomes de `OPERACOES`, §199), feito com o campo `operacao` que a `bd_lista` já devolvia. Só aparece quando a lista tem mais de uma regional, ou seja, para o admin: o supervisor já vê só a operação dele.
- **Consultor:** o seletor da §215 continua (só para a supervisão), mas agora lista apenas os consultores da regional escolhida. Trocar a regional limpa um consultor que não é dela.
- As pílulas (contadores) e a tabela seguem os dois filtros. O Acompanhamento não muda: o admin continua vendo todas as pessoas.
- **Só painel**, sem mudança no banco. Teste: `test_biodev.js` (28).
- **Status:** NO AR 16/12/2026 09:38 (SP): painel MD5 0eb06834 (antes 61c1e02d; backup `~/deploy_backups/painel_clientes_apex.html.20261216_123854.antes216`).

## 217. Pendências: venda perdida sem dono aparecia duplicada (16/12/2026, pedido do Rafael)

**Problema:** no resumo da equipe da Pendências, 5 consultores apareciam duas vezes ("Mariana Vasconcelos" e "MARIANA VASCONCELOS"), a linha repetida sem o botão Cobrar. Eram 17 vendas perdidas sem motivo (§213) de pedidos que não estão em `producao_pedidos_neo`: o dono ficava sem `usuario_id` e com o nome como está na movimentação. Além da linha repetida, **o consultor não via essas pendências** (`portab_pode(null)` só deixa o gestor).

- **Correção:** quando o pedido não está em `producao_pedidos_neo`, o dono vem do nome da movimentação (`pedido_movimentacoes.consultor`), casado sem diferenciar maiúsculas com o usuário do NEO (`producao_pedidos_neo.usuario`). Em 16/12 os 8 nomes desse caso batem cada um com um único usuário do NEO.
- **Resultado conferido no banco (só leitura):** 41 vendas perdidas sem motivo; sem dono 17 → 0.
- **Banco:** `supabase/migrations/20261216100000_pendencias_vp_dono.sql` (a `pendencias_listar` da §212, idêntica à do banco, MD5 do corpo 7e71eb27, com só o bloco `vp` mudado). Sem mudança no painel.
- **Status:** NO AR 16/12/2026 10:07 (SP), aplicada no banco (MD5 do corpo 01f2b73a = arquivo). Conferido como admin: 208 pendências, 41 vendas perdidas, 0 sem dono, nenhum nome repetido.

## 218. Pedidos > Troca de chip: Google Forms de solicitação incorporado (17/12/2026)

> **Substituída pela §219 no mesmo dia:** a aba e o iframe saíram; a troca de chip virou um tipo de chamado interno, com formulário próprio do painel.

- **Aba nova** "Troca de chip" no grupo **Pedidos** do menu (logo abaixo da Biometria), visível para todos os perfis, como Aparelhos e Biometria.
- A tela orienta o consultor a ter em mãos **razão social, CNPJ, endereço completo com CEP e número da linha** e mostra o **Google Forms de solicitação incorporado por iframe**, mais o botão "Abrir o formulário em nova aba". As respostas ficam no próprio Google Forms; o painel não guarda nada nem toca no banco.
- **Onde colar o link (formulário criado pelo Anderson):** no `_template.html`, constante `TROCA_CHIP_FORM_URL` (bloco "Pedidos > Troca de chip", marcado com `>>>>>>>>>> COLE AQUI O LINK DO FORMULÁRIO <<<<<<<<<<`). No Google Forms: Enviar > ícone `< >` (Incorporar HTML) > Copiar. Aceita o código `<iframe …>` inteiro, o endereço `https://docs.google.com/forms/d/e/…/viewform` (o painel acrescenta `embedded=true`) ou o link curto `forms.gle`. Qualquer outro endereço é recusado. Depois: `python build_painel.py`, testes e publicação.
- **Sem link configurado:** a aba mostra o aviso "O formulário de troca de chip ainda não foi configurado…", sem iframe.
- O iframe é criado só na primeira abertura da aba: trocar de aba e voltar não apaga o que o consultor já digitou.
- Estilo em bloco próprio `<style id="tcStyles">`, só com variáveis do Sinal de Ápice (sem mexer no bloco principal).
- **Teste:** `test_troca_chip.js` (link fictício).
- **Status:** NO AR 17/12/2026 13:01 (SP): painel MD5 4f860f72 (antes 0eb06834; backup `~/deploy_backups/painel_clientes_apex.html.20261217_160134.antes218`). Ainda sem o link do formulário (aba mostra o aviso). Suíte: nenhuma falha nova (as que aparecem são as mesmas da main sem a mudança). Sem banco.

## 219. Chamados internos entre equipes (17/12/2026, pedido do Anderson)

**O que é:** menu **Pedidos > Chamados** (substitui a aba "Troca de chip" da §218). Qualquer usuário logado abre um chamado para uma equipe (**Vendas, BKO, Renovação, Supervisão**) escolhendo o **tipo numa lista suspensa**. Cada chamado tem situação (**Aberto, Em andamento, Resolvido, Cancelado**) e **conversa**. Tudo fica no banco do painel (sem Google Forms/planilha).

- **Tipos iniciais:** *Troca de chip* (pede razão social, CNPJ, endereço com CEP — rua, número, complemento, bairro, cidade, UF — e número da linha com DDD; vai por padrão para o **BKO**; descrição opcional) e *Dúvida / informação* (só descrição, obrigatória). Os demais tipos o admin cria na sub-aba **Tipos**: nome, equipe padrão, quais campos pedir (razão social, CNPJ, endereço com CEP, linha, número do pedido), descrição obrigatória e ativo/inativo.
- **Quem atende:** tabela `chamado_atendentes` (pessoa × equipe). Começa **só com o Anderson, nas 4 equipes** (pedido dele, até definir os responsáveis). Para incluir alguém: `insert into chamado_atendentes (profile_id, equipe) values (...)` — ainda sem tela.
- **Quem vê o quê:** quem abriu vê os seus ("Meus chamados"); o atendente vê os destinados às equipes que atende ("Para atender"). Admin que não é atendente vê só os seus.
- **Regras:** quem atende muda para qualquer situação; ao responder um chamado *Aberto*, ele passa a *Em andamento* e a pessoa vira o atendente. Quem abriu pode **cancelar** (enquanto não resolvido) e **reabrir** um resolvido; não escreve em chamado encerrado sem reabrir. Não deixa abrir dois chamados do mesmo tipo para a **mesma linha** enquanto um estiver aberto/em andamento. Sua equipe vem preenchida pelo perfil (renovação → Renovação; admin/supervisor → Supervisão; demais → Vendas), e dá para trocar.
- **Contador no menu:** chamados para atender com novidade (novo ainda não aberto, ou mensagem nova de quem abriu) + respostas não lidas nos meus. Atualiza ao entrar, a cada 2 min e ao abrir a tela.
- **Validações** no navegador e de novo no banco: CNPJ (dígitos verificadores, mesma `leads_cnpj_valido`), CEP 8 números, linha DDD + 8 ou 9 números, UF válida. O CEP completa rua, bairro, cidade e UF pelo **ViaCEP** quando disponível (se falhar, digita-se à mão).
- **Banco:** `supabase/migrations/20261217120000_chamados_internos.sql` (tabelas `chamado_tipos`, `chamado_atendentes`, `chamados`, `chamado_mensagens`, fechadas por RLS sem grant; funções `ch_config`, `ch_abrir`, `ch_lista`, `ch_contagem`, `ch_detalhe`, `ch_responder`, `ch_tipo_salvar`). Rollback em `supabase/rollback/`. Conferência: `supabase/tests/chamados_check.sql` (17 verificações, termina em "RESULTADO ok" e desfaz tudo).
- **Painel:** estilo próprio `<style id="chStyles">` só com variáveis; seção nova no Manual (grupo Pedidos). **Teste:** `test_chamados.js`.
- **Status:** NO AR 17/12/2026 14:35 (SP): painel MD5 aede3554 (antes 4f860f72, a §218; backup `~/deploy_backups/painel_clientes_apex.html.20261217_173550.antes219`). Banco aplicado antes do painel, no mesmo dia; conferência com dados ZZ passou (17 verificações) e foi desfeita. Suíte: nenhuma falha nova (as que aparecem são as mesmas da main sem a mudança).

## §220 Link de validação direto no WhatsApp do cliente (17/12/2026, pedido do Rafael)

- **O quê:** quando o link do Serasa chega nas anotações do pedido (etapa BIOMETRIA), o cliente recebe pelo chip da Apex o modelo `apex_validacao_link` (utilidade): "Olá, {{empresa}}! ... falta só a validação" + botão **Fazer validação** → `apexs.com.br/claro-empresas/<CNPJ>`. Para o cliente a palavra é sempre **validação**.
- **Quando:** na hora, inclusive à noite (o link chega com a sincronização das anotações: ~10 min de dia, ~1 h de madrugada). Consultor não recebe cópia; vê no alerta de biometria (§184) e em Pedidos > Biometria e Devolvidos (§215).
- **Celular:** digitado na Mesa → responsável no NEO (§181) → lead → discador → clientes → caderno; só celular. Sem celular = "mande você o link".
- **Limites:** 3 envios por pedido; só links das últimas 20 h e depois do `inicio`; chave `config.validacao_wa` (`desligado` | `ensaio` | `ligado`). Ensaio desvia para `numeros_ensaio[0]`, até 5/dia.
- **Chip × agente:** o webhook separa pelo `phone_number_id`; o que chega no chip só grava status/resposta e nunca vai para o agente (que segue só no 97617).
- **Custo:** ~US$ 0,0068 por envio, no cartão da conta de pagamento do chip.
- **Arquivos:** migration `20261217120000_validacao_wa.sql` (tabela `validacao_envios`; `validacao_pendentes/marcar/status/resposta/wa_status`; `bio_links.criado_por` aceita nulo = automático); conferência `supabase/tests/validacao_wa_check.sql`; `whatsapp-webhook` (`validacao.ts`, `lerStatus` em `recebimento.ts`, tick); secret `WA_CHIP_PHONE_ID`; painel `vwTexto`/`vwCarregar`.
- **Spec/plano:** `docs/superpowers/specs/2026-12-17-validacao-link-whatsapp-design.md`, `docs/superpowers/plans/2026-12-17-validacao-link-whatsapp.md`.
- **Status:** PUBLICADO 17/12/2026 17:29 (SP), envio **desligado** até a Meta aprovar o modelo `apex_validacao_link` (em análise desde 17/12). Banco: migration aplicada (`config.validacao_wa` = desligado, número de ensaio só no banco). Secret `WA_CHIP_PHONE_ID` salvo. Função `whatsapp-webhook` **v13**: arquivos conferidos byte a byte com o repo; inclui o histórico do celular da §193, que estava no ar (v11) e ainda não está na main (worktree `whatsapp-history`); os comentários da v13 ainda dizem "§218" (número antigo desta seção), acerta na próxima publicação. Painel MD5 82449656 (backup `~/deploy_backups/painel_clientes_apex.html.20261217_172849.antes220`); vigia aceita. Revisão final independente feita (I1, M2–M5 corrigidos; I2 descartado: 0 casos em 481 links/60 dias). Suíte: nenhuma falha nova; as falhas e estouros de tempo restantes se repetem na main oficial (máquina com pouca memória). Próximo: Meta aprovar → `modo = ensaio` → `modo = ligado` com `inicio = now()`.

## §221 Chamados: equipes cadastradas pelo admin, equipe de quem abre pelo perfil e destino fixo no tipo (17/12/2026, pedido do Anderson)

Ajustes na §219, pedidos depois do primeiro uso:

- **Quem abre não escolhe equipe.** A equipe de origem vem do perfil de login, pela regra: `profiles.equipe = 'renovacao'` → **Renovação**; admin ou supervisor → **Supervisão**; os demais → **Vendas** (função `ch_minha_equipe`). O formulário mostra "Sua equipe: … · vai para: …".
- **O destino é do tipo, obrigatório.** Saiu o "Para a equipe" do formulário. **Troca de chip → Pós-venda**; **Dúvida / informação → Supervisão** (o Anderson pode trocar na tela).
- **Equipes viram cadastro** (`chamado_equipes`), só o admin cria/renomeia/ativa, na sub-aba **Tipos e equipes**. Começam Vendas, BKO, Renovação, Supervisão e **Pós-venda** (nova; "o Anderson ainda vai montar a equipe"). Vendas, Renovação e Supervisão são as equipes da regra e não podem ser desativadas. Tipo cuja equipe está inativa some da lista suspensa.
- **Só admin cria tipos** (já era assim na §219; agora com destino obrigatório). Campos disponíveis: razão social, CNPJ, endereço com CEP, número da linha, número do pedido.
- **Quem atende uma equipe:** os membros dela pela regra (ex.: chamado para Vendas aparece para todos os consultores de vendas; para Supervisão, para todos os admins e supervisores) + quem estiver em `chamado_atendentes` para ela + o **atendimento geral** (`chamado_gerais`, vê e atende todas; só o Anderson). Equipes sem membros pela regra (BKO, Pós-venda e as novas) ficam na fila do atendimento geral. Ainda não há tela para colocar pessoas em BKO/Pós-venda (decisão do Anderson: por enquanto só a regra automática).
- **Banco:** `supabase/migrations/20261217180000_chamados_equipes.sql` (troca os checks de equipe por chave estrangeira para `chamado_equipes`; `chamado_tipos.equipe_padrao` → `destino`; `ch_abrir(p_tipo, p_dados, p_descricao)` no lugar da versão com origem/destino; `ch_equipe_salvar` nova). Rollback em `supabase/rollback/`. Conferência: `supabase/tests/chamados_check.sql` (25 verificações, desfaz tudo).
- **Teste:** `test_chamados.js` atualizado.
- **Status:** NO AR 17/12/2026 19:39 (SP): painel MD5 85f84f20 (antes 82449656, que já tinha a §220 de outra sessão — juntado, não sobrescrito; backup `~/deploy_backups/painel_clientes_apex.html.20261217_223914.antes221`). Banco aplicado antes; durante a suíte ficou um `ch_abrir` de 5 argumentos só de compatibilidade com o painel anterior, removido logo após a publicação. Conferência do banco: 25 verificações ok (desfeita). Suíte: nenhuma falha nova.

## §222 Pendências visível para o time de renovação (18/12/2026, pedido do Rafael)

- A aba **Pendências** (grupo Pedidos) agora aparece também para o consultor do time de renovação (`profiles.equipe = 'renovacao'`). Antes, `pdPodeVer()` escondia de quem só vê Renovação (§143.2). Junto com a aba, o time passa a ver o aviso de pendências abertas e o selo no menu.
- **Banco:** nada mudou. A `pendencias_listar()` já devolve ao consultor só as pendências dos pedidos dele no NEO (vínculo `consultor_neo`). Por isso, quem do time não tem pedido no NEO vê a aba vazia.
- As outras abas do grupo Pedidos (Portabilidade, Biometria e Devolvidos, Parados etc.) continuam como estavam. A faixa de seções mostra só as visíveis. `bdPodeVer()` (Biometria e Devolvidos) usava `pdPodeVer()`, por isso ganhou o próprio `!rnSoRenovacao()` para continuar escondida do time.
- **Teste:** `test_pendencias.js` (o time de renovação pode ver).
- **Status:** NO AR 18/12/2026 06:49 (SP): painel MD5 b5f2c436 (antes 85f84f20, igual à oficial; backup `~/deploy_backups/painel_clientes_apex.html.20261218_094930.antes222`). A suíte inteira não terminou (máquina sem memória). Até onde rodou, a única falha nova foi do `test_biodev`, corrigida com o ajuste do `bdPodeVer()`. O `test_consolidar_valores` (5 falhas) já falhava igual em 17/12. Publicado com os testes da parte mexida, por decisão do Rafael.

## §223 Link direto para um pedido (`?pedido=`)
- Abrir o painel com `?pedido=<número>` abre o pedido na tela de Movimentação de pedidos (`mpAbrirPedido`) logo após o login. Depois disso o parâmetro sai da barra de endereço (`history.replaceState`). Não vale para o perfil agência.
- **Origem:** alguém publicou isto à mão em 18/12/2026, por volta das 10:22 (SP), com o nome "§210". A publicação partiu de uma cópia de 14/12 e tirou do ar tudo o que foi feito de §210 (repo) a §222, inclusive a aba Chamados. O código foi trazido para o repositório e o painel foi publicado de novo com as duas versões juntas (regra do CLAUDE.md: juntar, nunca sobrescrever).

## §224 Admin troca o cargo do usuário na tabela de Usuários
- Na aba Usuários, o admin vê o cargo de cada pessoa como uma lista. A troca não aparece na própria linha do admin nem para quem é agência. Trocar pede confirmação e grava `profiles.role`. O banco já garante que só o admin muda cargo (gatilho `profiles_trava_role`).
- **Origem:** a mesma publicação manual de 18/12 (com o nome "§211"), juntada aqui.
- **Status (§223 e §224):** NO AR 18/12/2026 11:17 (SP). O painel tem MD5 0a93ca5c (commit 4960b6a). Antes estava o 2fce28e1, publicado à mão, com backup em `~/deploy_backups/painel_clientes_apex.html.20261218_141750.antes223`. A aba Chamados e tudo de §210 a §222 voltaram ao ar.


## §225 Agente do WhatsApp no 97617: histórico do celular, ficha completa, CEP e horário próprio (18/12/2026, pedido do Rafael)

- **Conexão:** o 97617-6306 entrou por coexistência (Embedded Signup) em 18/12, no portfólio novo "Apex Smart Solutions Atendimento" (o portfólio dono do app não pode ser cliente do próprio app). WABA 1687630175787317, phone_id 1338735685987234 (secret `WA_PHONE_ID`). Portfólio verificado em 18/12. Responder clientes é grátis; disparo de modelo exige cartão nesse portfólio.
- **Histórico do celular:** o webhook `history` grava em `wa_historico` (só contexto, não acorda o agente). A `wa_contexto` entrega `anteriores` (30 últimas mensagens do telefone antes da conversa atual). Em 18/12 chegaram ~77 mil mensagens de 6 meses.
- **Ficha:** e-mail e telefone de contato obrigatórios; endereço de entrega dos chips também na portabilidade (além da linha nova); com fibra + chips, o agente só confirma se a instalação é no mesmo endereço (senão pede o da fibra). O CEP é consultado (BrasilAPI, reserva ViaCEP): o agente confirma rua e bairro e pede só o número; o endereço vai para a ficha.
- **Tom:** mensagens curtas (1 a 3 frases, uma pergunta por vez, sem listas fora do resumo); fibra oferecida uma vez, sempre com os 50GB de Mega Bônus.
- **Pedir humano não silencia mais:** o pedido fica registrado, mas se o cliente voltar a escrever o agente responde. Só o limite de respostas da noite silencia até o próximo expediente.
- **Horário próprio do agente:** `wa_no_expediente_em` + config `wa_agente.expediente` (seg–sex 8h–13h e 14h–16h12, consultores até fevereiro). O agente atende fora disso, inclusive no almoço (13h–14h) e no fim de semana. A distribuição de leads (§146) continua no horário dela.
- **No ar:** Edge Function `whatsapp-webhook` v16; migrations 20261207120000 (histórico), 20261218140000 (humano sem silêncio) e 20261218141000 (horário) aplicadas. Modo **ensaio** (números de teste); ligar para todos só com ok do Rafael.
- **Mensagens seguidas (v18):** se o cliente escreve enquanto o agente pensa, a mensagem fica gravada antes da resposta e o `wa_tick` (que olha a última da conversa) não a veria. Depois de enviar, o `atender` confere se chegou mensagem nova e responde também (até 2 rodadas a mais, com a conversa ainda travada); a mensagem atrasada vai para depois da resposta no contexto do modelo (`atrasadasNoFim`).
- **CEP pelo endereço (v18):** cliente que não sabe o CEP → ferramenta `buscar_cep` (ViaCEP por UF, cidade e rua); o agente confirma rua e bairro e salva o CEP.
- **Mensagens enxutas (v19):** 1 a 2 frases (até ~180 caracteres), sem "já anotei", sem repetir o cliente; se o cliente mandou várias mensagens, uma resposta curta cobre todas.
- **Botões (v19):** ferramenta `perguntar_opcoes(texto, opcoes)`: 2–3 opções viram botões de resposta (até 20 letras), 4–10 viram lista "Ver opções" (até 24 letras). A resposta tocada chega como `interactive` (`button_reply`/`list_reply`) e o `recebimento.ts` grava o título como texto. O histórico grava a pergunta com as opções entre colchetes. Se a Meta recusar os botões, sai em texto com as opções numeradas.
- **Entrega no endereço da Receita (v19):** os chips vão sempre para o endereço do CNPJ na Receita. A consulta do CNPJ (mesma do `verificar.ts`, sem mudar o que o painel grava) devolve o endereço → `ficha.endereco_receita`; o cliente confirma (`entrega_receita = true`). Outro endereço (`entrega_receita = false`) exige CEP, número e comprovante de residência (`guardar_documento` tipo `comprovante_residencia`). Chips virgens ficam com os consultores, depois da venda.
- **Contrato no fechamento (v19):** o prompt traz valor fixo, 24 meses, benefícios, fatura no e-mail (1º boleto ~40 dias após concluído), chips em 5 a 20 dias úteis sem colocar no celular, e a validação ("validação", nunca "biometria"; sem nome de pessoa). O agente usa no resumo final, que termina com os botões Concordo / Tenho uma dúvida.
- **Fibra em qualquer endereço (v20):** a regra da Receita/comprovante é só da entrega dos chips; a fibra vai em qualquer endereço com viabilidade, sem comprovante, e o agente não mistura os dois endereços.
- **Endereço da Receita para CNPJ antigo (v20):** ficha com CNPJ salvo antes da v19 (sem `endereco_receita`) busca o endereço antes de responder; se a consulta falhar, tenta na próxima mensagem.
- **Teste:** `node --test supabase/functions/whatsapp-webhook/*.test.ts` (67).
- **Receita sem rua/número (v21):** MEI com cadastro incompleto vem da Receita só com bairro, cidade e CEP. O endereço parcial é gravado (`endereco_receita`) com `receita_incompleta = true`; o agente pede ao cliente a rua e o número da empresa (`rua_receita`, `numero_receita`; continua sendo o endereço da Receita, sem comprovante) e a ficha só fica pronta com os dois. Enquanto faltar, a ficha leva o alerta "Endereço da Receita sem rua/número: confirmar com o cliente". Testes: 69.
- **Ficha do WhatsApp no painel:** feita na §226 (e-mail, telefone, entrega na Receita ou outro endereço, fibra, comprovante).

## §226 Aba WhatsApp: ver as conversas do 97617 e pausar o assistente (18/12/2026, pedido do Rafael)
- **Pedido:** ver no painel, sem o celular, as conversas do WhatsApp e o que o assistente está respondendo, para monitorar o agente.
- **Aba "WhatsApp"** (grupo Pedidos, ao lado de Chamados): lista à esquerda (nome, última mensagem com quem mandou, hora, selos "Precisa de humano" e "Assistente pausado"; busca por nome ou telefone; filtros Todas / Assistente respondeu / Precisa de humano / Pausadas) e conversa à direita em balões (Cliente, Assistente, Consultor e "Histórico do celular"), com os botões que o assistente ofereceu, fotos e PDFs por link temporário (5 min) e a ficha do pedido recolhível. Atualiza a cada 10 s com a aba aberta.
- **Quem vê:** admin e supervisor veem todas; consultor só as conversas de lead dele; conversa sem lead só gestor; a agência não vê a aba. Regra no banco (mesma do `wa_ficha`), não só na tela.
- **Pausar o assistente** (só admin/supervisor): coluna própria `wa_conversas.pausada_em`/`pausada_por` (o `silencio_ate` é regravado por outras funções e zerado a cada resposta). O `wa_tick` não pega conversa pausada e o `wa_contexto` devolve `silenciosa`. Limite: vale para a conversa atual; se o cliente abrir conversa nova (a anterior pronta/encerrada há mais de 24 h), ela começa sem pausa.
- **Banco** (migration `20261218170000_wa_painel_conversas.sql`): `wa_painel_conversas(p_limite)`, `wa_painel_mensagens(p_conversa)` (mensagens de todas as conversas do telefone + `wa_historico`, até 400) e `wa_painel_pausar(p_conversa, p_pausar)`, todas SECURITY DEFINER, só `authenticated`. `wa_pode_ver_documento` passa a deixar gestor abrir anexo de qualquer conversa.
- **Ficha do WhatsApp** (também em Meus leads): e-mail, telefone de contato, entrega dos chips (endereço da Receita ou outro endereço), fibra (mesmo endereço ou CEP/nº) e o documento "Comprovante de residência".
- **Fase 2 (depois):** responder pelo painel, só admin/supervisor, dentro da janela de 24 h da Meta (fora dela só com modelo aprovado).
- **Teste:** `test_wa_conversas.js`; permissões conferidas no banco com cada cargo (admin, consultor dono, outro consultor, conversa sem lead).
- **No ar:** 18/12/2026 ~19:15, painel MD5 `0148fb0b` (antes `0a93ca5c` = oficial 7c5002d, backup em `~/deploy_backups/`). A atualização de 10 s só começa quando a aba é aberta.
- **§226.1 Silêncio de 30 min (18/12, pedido do Rafael):** resposta do consultor pelo celular (eco) silencia o agente só por 30 min depois da última mensagem dele, a qualquer hora (antes: até o próximo expediente); cada resposta renova. Mensagem do cliente no expediente que ficou sem resposta de ninguém entra para o agente quando o expediente acaba (até 24 h). Migration `20261218190000_wa_silencio_30min.sql` (wa_receber, wa_tick).
- **§226.2 Responder pelo painel (18/12):** só admin/supervisor, dentro da janela de 24 h da Meta. Edge Function `wa-enviar` (verify_jwt) chama `wa_painel_preparar_envio` e `wa_painel_registrar_envio` com o JWT de quem envia (migration `20261218191000_wa_painel_enviar.sql`); a mensagem sai pelo 97617, aparece no celular, fica gravada como consultor e silencia o agente por 30 min. Balões por autor: cliente à esquerda (branco), assistente à direita (rosa com faixa vermelha), consultor à direita (grafite), separador por dia. Painel no ar `ace8f7b5`.
- **Agente v22:** sempre confirma o endereço de entrega com botões antes de gravar e repete no resumo; sem endereço da Receita conhecido, a ficha só fecha com rua e número. Testes: 70.
- **§226.3 Saudação automática do celular (19/12):** a mensagem de saudação/ausência do WhatsApp Business do celular ("seja bem-vindo à Claro Empresas…", "nosso horário de atendimento…") chega como eco do consultor; agora vira formato `aviso` e não silencia o agente (migration `20261219130000_wa_saudacao_automatica.sql`). 16 conversas que tinham ficado só com a saudação foram respondidas. Recomendado desligar a saudação e a ausência no app do celular.

## §227 Painel no celular (19/12/2026, pedido do Rafael)
- **Pedido:** "arrume todo o layout para o painel ficar acessível no celular, estou tentando ver pelo celular e está horrível".
- **Como foi medido:** cada aba aberta a 390 px (largura de celular), procurando o que passava da largura da tela. Estouravam: as faixas de sub-abas `.kbSeg` (Meus leads, Renovação, Pedidos, BKO, Reunião), as tabelas `table.tbl` (Reunião, TV Vendas, Consultores, Mailing), o mapa de calor do Boletim e a lista do WhatsApp. Depois do ajuste: nenhuma aba estoura.
- **O que mudou (só tela ≤ 768 px, bloco `<style id="celularStyles">`; o computador não muda):**
  - sub-abas numa linha só, que rola para o lado, sem espremer o texto;
  - tabela larga rola dentro dela mesma, a página fica parada;
  - campos com fonte de 16 px (o iPhone não dá zoom na página ao tocar no campo);
  - botões flutuantes ("Vendi!", caderno, Apex Mind) menores, e espaço no fim da página para não tampar o conteúdo; avisos ocupam a largura da tela; modal quase tela cheia;
  - WhatsApp: lista **ou** conversa, como no app (botão "‹" volta para a lista; classe `waAberta` em `.waArea`), cabeçalho da conversa em duas linhas e botões flutuantes escondidos com a conversa aberta, para não tampar o campo de resposta.
- **No ar:** 19/12/2026 ~15:08, painel MD5 `316ded3f` (antes `f5a10a6d`, backup em `~/deploy_backups/`). Suíte: 40 falhas, as mesmas da base; `test_reorganizacao_abas.js` atualizado com a aba WhatsApp (§226) na ordem do menu.

## §228 Follow-up do agente do WhatsApp (19/12/2026, pedido do Rafael)
- **Pedido:** "o agente faça um follow-up de todos os clientes que ainda não deram uma resposta de volta para ele... follow-up ativo, de sempre estar ali em cima do cliente... não cobrando mas perguntando".
- **Quem recebe:** conversa em andamento (pronto e precisa_humano ficam com os consultores) em que a última mensagem é do agente e o cliente parou de responder. Respeita pausa do painel, silêncio pós-consultor, trava e falha recente.
- **Quando:** 1ª retomada 2 h depois da última mensagem do agente; 2ª 5 h depois da 1ª; no máximo 2 por silêncio (zera quando o cliente escreve). Só com o agente ligado, fora do expediente dos consultores, das 9h às 20h30, e dentro da janela de 24 h da Meta (fora dela texto livre não sai sem modelo aprovado). Até 3 por minuto.
- **O que manda:** o próprio agente, com a conversa inteira, recebe o aviso "o cliente não responde faz algumas horas" e escreve 1 a 2 frases perguntando com leveza se ele conseguiu ver, se ficou dúvida ou se seguem de onde pararam (pode usar botões: Vamos continuar / Tenho uma dúvida / Agora não). Sem cobrar, sem dizer que sumiu. A 2ª deixa a porta aberta. Se der erro, fica quieto (não manda o aviso de falha).
- **Banco** (migration `20261219160000_wa_followup.sql`): colunas `wa_conversas.followups` e `followup_ref`; `wa_followup_pendentes()` escolhe e já conta (só service_role). **Função:** `seguir()` em `agente.ts`, chamada no tick de 1 min (`index.ts`). Testes: 75.
- **§228.1 Uma retomada só (19/12, Rafael viu cliente recebendo de novo):** a contagem zerava quando o cliente respondia qualquer coisa ("Agora não", "Blz", resposta automática); o agente se despedia e, 2 h depois, saía outra retomada. Agora: no máximo **1 retomada por conversa a cada 24 h** (`wa_conversas.followup_em`), e só quando a última mensagem do agente é uma **pergunta** (tem "?"); despedida nunca dispara. A 2ª retomada foi tirada (menos mensagens e menos custo de IA). Só no banco; a função segue v23. As 25 conversas que já tinham recebido ficaram bloqueadas por 24 h.

## §229 Aba WhatsApp no celular igual ao app (19/12/2026, pedido do Rafael)
- **Pedido:** "aba de whatsapp está horrível, meio que tudo dentro do card, tem que rolar tudo pra cima pra poder voltar ao início, queria que fosse o mesmo layout do whatsapp".
- **Lista (celular):** ocupa a tela abaixo da barra do topo e só ela rola (a página fica parada); busca arredondada, filtros em chips que rolam para o lado, cada conversa com bolinha de iniciais, nome, hora e prévia numa linha. Ao voltar de uma conversa, a lista fica onde estava. O aviso de pendências não aparece nesta aba no celular.
- **Conversa (celular):** tela cheia por cima de tudo, com cabeçalho preso (‹, avatar, nome, telefone/consultor, ⋮) e só as mensagens rolando, abrindo no fim. O ⋮ abre o menu com a situação, "Pausar/Retomar assistente" e "Ver ficha do pedido"; a ficha sobe como painel de baixo e fecha ao tocar fora. Avisos (pausado, silêncio, precisa de humano, janela de 24 h) numa faixa fina. Barra de digitar presa embaixo: caixa arredondada que cresce até ~5 linhas e botão redondo com seta; com o teclado aberto, a conversa encolhe para a área visível (`visualViewport`). Barra do topo e botões flutuantes somem.
- **Voltar:** o ‹ e o voltar do Android/navegador fecham a conversa (abrir no celular faz `history.pushState({wa:1})`; o `popstate` fecha). A atualização de 10 s e a troca de conversa não empilham histórico.
- **Computador:** igual ao de antes (as peças novas só aparecem até 768 px). Junto: a saudação automática do celular (§226.3) aparece como "⚙️ Saudação automática do celular" no balão do consultor, não mais como "Assistente".
- **Detalhe técnico:** a animação de entrada das abas (`apxPageIn` com fill `both`) deixava `transform` no painel e prendia o `position:fixed` dentro dele; no celular a aba WhatsApp usa `animation-fill-mode:backwards` (mesma solução da Renovação). Testes: `test_wa_conversas.js` 70 (19 novos).
- **No ar:** 19/12/2026 ~21:05, painel MD5 `d0faacca` (antes `316ded3f`, backup em `~/deploy_backups/`). Suíte: 40 falhas, as mesmas da base.

## §230 Aba WhatsApp no computador com cara de WhatsApp Web (21/12/2026, pedido do Rafael)
- **Pedido:** "a aba do whatsapp no painel pelo pc... está com rolagem dupla, design ruim".
- **Uma rolagem só:** com a aba WhatsApp aberta (de 769 px para cima), a página não rola. `.appBody` vira uma coluna de 100vh, `main` e o painel ficam com `flex:1; min-height:0`, e a área de conversas ocupa o que sobra (antes era `calc(100vh - 220px)`, que passava da tela: 906 px de página numa tela de 767). Só a lista e as mensagens rolam. Nesta aba: cabeçalho da página compacto (título e subtítulo numa linha), sem o aviso de pendências, sem a nota de rodapé e sem os botões flutuantes ("Vendi!", caderno, Apex Mind), que tampavam a barra de digitar. Conferido: 1366×768 e 1920×1080 com a página exatamente da altura da tela.
- **Lista:** busca em pílula com lupa, filtros em chips numa linha, cada conversa com avatar de iniciais, nome, hora e prévia; selecionada em rosa.
- **Conversa:** cabeçalho com avatar, nome, telefone/consultor, selo, "Pausar/Retomar assistente" e "Ver ficha do pedido"; avisos numa faixa fina; balões até 65% da largura; barra de digitar com caixa arredondada que cresce até ~6 linhas e botão redondo com seta. Sem conversa escolhida: "💬 Escolha uma conversa" no centro.
- **Ficha do pedido:** painel à direita (360 px), abaixo do cabeçalho, aberto e fechado pelo botão (ou pelo × do título); a conversa encolhe e a lista estreita para sobrar espaço. Até 1100 px a ficha passa por cima. Continua aberta na atualização de 10 s.
- **Celular (§229) não muda:** tudo novo está em `@media (min-width:769px)`; a regra antiga de tela estreita do waStyles passou de 900 para 768 px (entre 769 e 900 agora vale o layout do computador, sem rolagem dupla). Testes: `test_wa_conversas.js` 76 (6 novos).
- **No ar:** 21/12/2026 ~09:27, painel MD5 `60887ad7` (antes `d0faacca`, backup em `~/deploy_backups/`). Suíte: 40 falhas, as mesmas da base.

## §231 Agente do WhatsApp v24: mais fichas prontas, menos "precisa de humano" (21/12/2026, análise do fim de semana)
- **Origem:** análise das 99 conversas do fim de semana de 18 a 21/12 (21 prontas, 39 clientes que sumiram, 22 com consultor/cliente por último, 17 precisa de humano). Metade dos que sumiram nunca respondeu à 1ª mensagem, que se apresentava sem preço.
- **Decisões do Rafael:** (1) comprovante de residência continua obrigatório quando o endereço é diferente do CNPJ, mas se o cliente não conseguir mandar, a ficha vai como **pronta com pendência**; (2) fatura que falta também vira pronta com pendência; (3) apresentação curta com preço na 1ª mensagem; (4) consultores a partir das **8h30**; (5) agente respondendo no expediente: por enquanto não.
- **Prompt:** 1ª mensagem = cumprimento + "Apex, parceira autorizada Claro Empresas" + preço (80GB R$ 59,99) + pergunta em botões; preço em no máximo 2 perguntas; mensagens até ~160 caracteres sem repetir a escolha do cliente; e-mail e telefone numa pergunta só; UMA oferta extra (fibra + mais linhas juntas, com a CNH antes do sim); endereço sempre com Está certo / Outro endereço; eSIM sem entrega; linha de terceiro anotada como "titular:"; viabilidade da fibra não trava o resumo; queixa no meio da venda não vira "precisa de humano"; antes de passar para humano, coleta o que o consultor precisa; nunca mostra formatação interna.
- **Ferramentas novas:** `encerrar` (recusa, não é venda, despedida → estado `encerrada`, sem retomada; volta a `em_andamento` se o cliente escrever) e `nao_responder` (resposta automática, "ok/obrigado" depois do pronto → nada sai; grava formato `silencio`, que o painel mostra como "🤫 Assistente não respondeu"). `ficha_completa` aceita `com_pendencia` (só falta fatura/comprovante) e grava a ficha limpa (tira fibra cancelada, CEP de endereço desistido).
- **Ficha:** campo `esim`; alerta de endereço só quando há chip para entregar (migração dava alerta falso); alerta "A Receita não respondeu: conferir o endereço"; alerta de CNPJ não ativo "regularizar antes de subir"; alerta de troca de titularidade; alerta "Pendência: ..." na pronta com pendência.
- **Retomada:** repete a pergunta pendente com os mesmos botões e um valor concreto; "pergunta pendente" = tem "?" ou termina em botões; 2ª retomada só na manhã seguinte (9h30–11h30, fora do expediente) e só para ficha a 1 ou 2 itens do pronto (`followup_n`).
- **Custo:** depois da mensagem com botões (ou do silêncio) o modelo não é chamado de novo (~30% menos chamadas); espera de rajada 8 s → 15 s (quem manda 2 mensagens seguidas recebia 2 respostas).
- **No ar:** função whatsapp-webhook v24 e migration `20261221120000_wa_agente_v24.sql` (21/12). Testes do agente: 85.
- **Painel no ar:** 21/12/2026 ~11:13, MD5 `e5369e49` (antes `60887ad7`, backup em `~/deploy_backups/`): só a nota "🤫 Assistente não respondeu" na conversa. Suíte: as falhas de sempre (test_leads_followups só falhou em paralelo; sozinho passa).

## §232 Agente consulta o andamento do pedido (21/12/2026, P8 da análise do fim de semana)
- **Por quê:** 12 das 17 conversas em "precisa de humano" no fim de semana eram pós-venda (chip, rastreio, portabilidade, instalação). O agente não sabia o status e passava tudo para o consultor, prometendo resposta "segunda".
- **Como:** ferramenta `consultar_pedido` → função do banco `wa_status_pedido(conversa)` (só leitura, só service_role). Usa o CNPJ da ficha ou do lead e devolve: pedidos dos últimos 6 meses agrupados por número (etapa do NEO, produtos sem o Claro Monitor, datas de portabilidade e instalação, validação), BKO (status, devolução, motivos) e a etapa da portabilidade (SMS de confirmação). Sem CNPJ: o agente pede o CNPJ. Sem pedido: confirma o CNPJ e passa para humano.
- **Prompt:** seção "Pedido já feito (pós-venda)" traduz cada etapa para o cliente (ex.: ENTREGA = chips a caminho, 5 a 20 dias úteis, não colocar no celular; PORTABILIDADE = responder SIM ao SMS da Claro; VALIDAÇÃO ESIM; AGUARDANDO INSTALACAO com a data). Nunca cita nomes de sistema nem promete data. DEVOLVIDO/CHAMADOS: diz o que falta e passa para humano. Não há código de rastreio no sistema.
- **No ar:** função whatsapp-webhook com `consultar_pedido` e migration `20261221150000_wa_status_pedido.sql` (21/12). Testes do agente: 86. Conferido no banco: achou o pedido em 9 de 12 conversas de "precisa de humano" recentes.

## §233 eSIM no agente do WhatsApp (21/12/2026, regras do Rafael)
- **Regras:** eSIM vale para todas as modalidades (linha nova, portabilidade, migração). O agente não oferece, mas quando fala do chip diz que o eSIM também é uma opção. **Chip físico só é entregue para DDD 11 a 19** (substituído pela §237: quem decide é a UF da Receita); fora disso, as linhas são eSIM (o estado da conversa avisa pelo DDD do WhatsApp; o agente salva `esim = true` e não pede endereço nem comprovante).
- **Requisito:** só aparelho compatível. O agente pergunta o modelo e, se não tiver certeza, pesquisa na internet (ferramenta de busca do servidor da Anthropic, `web_search_20260209`, até 2 buscas por resposta, só para isso). Aparelho incompatível fora do DDD 11 a 19: anota e passa para humano.
- **Ativação:** depois que o pedido é validado, o consultor cria o acesso do cliente ao Minha Claro Empresas, e por lá ele ativa o eSIM. O mesmo texto vale para o pedido na etapa "VALIDAÇÃO ESIM" (consultar_pedido, §232).
- **Técnico:** resposta com `stop_reason: pause_turn` (busca em andamento) reenvia e continua a volta. Custo extra: cada busca é cobrada à parte. Testes do agente: 88. No ar em 21/12.

## §234 Reciclar o mailing do discador quando a campanha aparece "Finalizado" (18/12/2026, pedido do Rafael)

- **O que é reciclar:** no ProContact (Call Center > Campanhas > lápis da campanha), quando a campanha aparece **Finalizado**, gerar um sub mailing da carga que estava rodando com os status Abandonada, Ocupada, Canal Indisponível, Congestionada e Não Atendida (**sem** Atendida e sem tabulações), dar o nome da carga sem "(Sub)" e com o número seguinte, ligar a carga nova, desmarcar Finalizado e salvar. Campanhas: Campinas = `MIGRACAO-CLARO`, São Paulo = `DISCADOR-APEX-…` (chaves `campinas` e `apex`, as mesmas operações do painel).
- **Quem faz:** o robô do ProContact (`apex-robo-procontact`: `src/reciclar.js` = tela, `src/reciclar-main.js` = rodada, workflow `reciclar.yml`). Caminho gravado com o Rafael em 17 e 18/12 (`scripts/gravar-passos.js`). Telas que escondem o que precisa: a lista de campanhas abre com "Finalizada? = Não Terminada" e a tabela de Cargas com Habilitado = Sim, Arquivado = Não, Finalizado = Não — o robô põe tudo em "Todos".
- **Qual carga reciclar (a tela não diz quando cada carga terminou):** o robô anota em `discador_carga_ativa` a carga ligada que vê em cada conferência. Com a campanha Finalizado: (1) se há carga ligada e sem terminar, não mexe — inclui o Finalizado marcado à mão para segurar uma troca de carga; (2) se a última carga vista ligada terminou (check verde), recicla ela; (3) se ela foi desligada sem terminar, não mexe (troca manual em andamento); (4) sem memória, recicla a mais recente com check verde.
- **Nome:** nome da carga de origem com o **maior número já existente para esse nome + 1** (ex.: origem `X (6)` com `X (7)` e `X (8)` já criadas → `X (9)`; `BASE-NOVA` → `BASE-NOVA (2)`). Se a carga de maior número é mais nova que a origem e está desligada, é sub de rodada que caiu antes de ligar: o robô liga essa em vez de gerar outra.
- **Quando roda:** cron `robo-reciclar-mailing` (job 49, `7,22,37,52 10-23 * * *` UTC = a cada 15 min das 7h às 20h59) chama `discador_reciclar_disparar()` → workflow `reciclar.yml` com modo real. **Nasceu desligado**; liga depois do primeiro teste real. Mesmo grupo de fila (`procontact`) do robô das chamadas manuais (mesmo usuário; dois logins juntos derrubam um ao outro).
- **Botões no painel:** aba Discador, cartão "Reciclar mailing": "Reciclar São Paulo" / "Reciclar Campinas" (admin vê os dois; supervisor só o da própria operação), carga rodando agora e último resultado. O botão chama `discador_reciclar_pedir(p_campanha)` (grava pedido e dispara o robô); o robô só recicla se a campanha estiver Finalizado. Pedido preso em "conferindo" há mais de 20 min vira erro no próximo clique.
- **Banco:** migration `20261218160000_discador_reciclagem.sql` (tabelas `discador_reciclagem` e `discador_carga_ativa`, só leitura para admin/supervisor; RPCs do robô `discador_reciclagem_estado`/`discador_reciclagem_registrar` só service_role). Rodadas automáticas só viram linha quando geram, retomam ou dão erro. Edge `ingest-reciclagem` (sem JWT, header `x-robo-token` = o mesmo `INGEST_DISCADOR_TOKEN` do `ingest-discador`).
- **Testes:** robô `npm test` (reciclar e reciclar-main); Edge `node --test supabase/functions/ingest-reciclagem/ingest.test.ts`; painel `node test_discador.js`.
- **No ar:** 21/12/2026 ~12:20, painel MD5 `e4893b96` (antes `e5369e49`, backup em `~/deploy_backups/`). Suíte: as falhas da base (exit 124 = teste termina as verificações e não encerra; `test_leads_followups` instável também na main). Banco e Edge `ingest-reciclagem` no ar desde 18/12; cron 49 **desligado** até o primeiro teste real completo. Primeiro real (21/12, São Paulo): gerou e ligou a carga, travou no Salvar (`.last()` pegava botão desabilitado) — corrigido no robô (`87709d9`), junto com "Em Chamada" marcado no Sub Mailing (`a4e10d3`).

## §235 Viabilidade de fibra pelo portal Claro no agente do WhatsApp (22/12/2026, pedido do Rafael)

- **O que faz:** quando o cliente quer fibra e o CEP da instalação está na ficha, o agente chama `consultar_viabilidade` e responde na hora se tem fibra Claro. Fonte: API do portal de parceiros (`/vendas/api/viabilidade/endereco/net?cep=&cidade=`, tipo "COM CABO"). **Regra do Rafael:** `enderecos` com item = tem; lista vazia ("Nenhum endereço encontrado" na tela) = não tem. A consulta é por CEP; o número vai na ficha para o consultor.
- **Qual CEP:** `cepDaFibra` (ficha.ts): só fibra → CEP da instalação; fibra + chips em outro endereço → `cep_fibra`; no mesmo endereço → CEP da entrega (outro endereço) ou o CEP do endereço da Receita. Sem saber o endereço, não consulta e pede o CEP.
- **Login humano:** o login do portal tem reCAPTCHA; nada automatiza nem contorna isso. O admin entra no portal, copia a chave da linha `authorization` (DevTools) e cola em **Configurações → Portal Claro → Conectar**. A chave fica em `portal_claro_sessao` (RLS sem policy) e nunca volta ao navegador. Sessão única: quem entrar com o mesmo usuário do portal derruba a chave; o cartão mostra "Desconectado" e é só colar outra. Nunca colar a chave em conversa ou arquivo.
- **Quando não dá:** chave ausente/caiu, captcha ligado, portal fora do ar (8 s) ou cidade não achada → o agente diz que o consultor confirma a cobertura e segue. Chave recusada (401/403) ou captcha → `portal_claro_caiu` marca a queda e `portal_claro_chave` passa a devolver nada (não insiste com chave morta). KMZ como reserva fica para depois.
- **Resultado:** ficha guarda `viab_resultado` (tem / nao_tem / nao_consultado) e `viab_cep`; §235.1: também `viab_por_cep` (cada CEP já conferido na conversa). Se o cliente pergunta de outro CEP e volta ao primeiro, o resultado volta sozinho e o CEP repetido não vai de novo ao portal (no teste de 22/12 o "tem" de Santo André sumia da ficha depois da pergunta sobre Vargem Grande). O painel mostra a linha "Viabilidade" na ficha do WhatsApp. Log da função só com o tipo do resultado (sem CEP nem chave).
- **Peças:** `portal.ts` (consulta, lista de cidades do portal por UF em cache, nome sem acento), ferramenta em `agente.ts`, ligação em `index.ts` (ViaCEP dá UF/cidade), migration `20261222160000_portal_claro_viabilidade.sql` (tabela + `portal_claro_conectar`/`portal_claro_status` para admin, `portal_claro_chave`/`portal_claro_caiu` só service_role), cartão `cfgPortalCard` no painel. Spec e plano: `docs/superpowers/specs/2026-12-21-viabilidade-portal-claro-design.md`, `docs/superpowers/plans/2026-12-22-viabilidade-portal-claro.md`.
- **Testes:** função `node --test supabase/functions/whatsapp-webhook/*.test.ts` (106); painel `node test_wa_ficha.js` (38) e `node test_wa_conversas.js` (77).
- **No ar 22/12/2026:** migration aplicada, função publicada (12:06) e painel 8563aa6c; chave colada às 12:51; teste real às 13:02 pelo número do Rafael: CEP de Santo André = tem, CEP de Vargem Grande do Sul = não tem (portal aceita a chave vinda do servidor). §235.1 publicada na função em seguida.

## §236 Lead duplicado: formulário da Meta + WhatsApp (22/12/2026, pedido do Rafael)
- **Problema:** quem preenchia o formulário e chamava no WhatsApp virava 2 leads (`l:…` e `wa:…`), às vezes com donos diferentes e a venda marcada duas vezes. A `leads_entrada2` só comparava o id; a `wa_salvar` só procurava pelo telefone.
- **Regra:** mesma pessoa = mesmo telefone (`wa_chave_tel`) ou mesmo CNPJ válido (`leads_chave_cnpj`, repõe o zero da frente). WhatsApp primeiro: quando o formulário chega (até 24 h de diferença), o lead `wa:` **vira** o da Meta (troca o id e leva conversa, histórico, distribuição, retornos e venda por `leads_mover_refs`; dono, status e telefone do WhatsApp ficam). Formulário primeiro: a conversa liga nele pelo telefone ou pelo CNPJ dos últimos 7 dias. As duas funções usam a mesma trava (`leads_entrada`).
- **Por que não apagar o repetido:** `leads_digital_admin` e outras não filtram `apagado_em`; o lead apagado seguiria contando.
- **Histórico:** ação nova `juntar` em `leads_historico`, com a linha original inteira em `antes`.
- **Limpeza (22/12):** `supabase/manutencao/juntar_leads_wa.sql` juntou 49 pares criados desde 18/12. Ficou o lado mais adiantado (venda > andamento > perdido > sem contato; empate: maior receita, depois classificação mais recente); 7 vendas repetidas canceladas (`lead duplicado (§236)`).
- **Não coberto:** a mesma pessoa preencher o formulário da Meta mais de uma vez (ids `l:` diferentes) continua gerando 2 leads.
- **No ar:** 22/12/2026, só banco (migration `20261222120000_leads_sem_duplicado_wa.sql`); painel não muda. Teste: `supabase/tests/leads_sem_duplicado_wa_check.sql`.

## §237 Agente do WhatsApp v27: eSIM pela Receita, Claro Monitor opcional e fila que esvazia (22/12/2026, análise de 21 e 22/12)
- **eSIM (regra do Rafael; substitui a do DDD da §233):** vendemos para todos os DDDs. O que decide é a UF do endereço da Receita: em SP, chip físico ou eSIM; **fora de SP, linha nova e portabilidade são obrigatoriamente eSIM** (sem entrega nem comprovante). Migração não muda. Calculado do `endereco_receita` (`receitaForaDeSp`); no pronto, grava `esim: true`.
- **Claro Monitor (regra do Rafael):** o cliente pode tirar; cada linha sai R$ 5,00 a menos, nos combos também. O agente não oferece: tira quando o cliente pede, acha caro ou cita o valor menor, e escreve "sem Claro Monitor" no plano.
- **Migração (regra do Rafael):** só de **CPF para CNPJ** (linha que já é Claro). Linha Claro que já está em um CNPJ não migra: o agente anota e passa para uma pessoa. A fatura ou o comprovante de recarga tem que ser do **titular daquela linha** (linha no CPF da mãe → documento da mãe); o agente anota "titular: mãe" e o consultor pede o documento dele.
- **60GB regional:** só se o cliente pedir (o 80GB da Black Friday custa o mesmo). O combo regional 1 Giga + 15GB continua para DDD 12 a 19.
- **Sem promessa de retorno:** o agente diz que ficou anotado e quando o atendimento volta, nunca que alguém vai chamar às 14h nem que avisa depois.
- **Apresentação:** na primeira conversa diz que é a Apex; quem já falou com a Apex só recebe o cumprimento.
- **Foto ou PDF sempre tem resposta:** `nao_responder` é recusado uma vez quando há documento sem resposta.
- **Custo:** "ok", "obrigado" ou 👍 depois do consultor, ou com a conversa pronta, encerrada ou esperando uma pessoa, não chama o modelo (`soConfirmacao`). Pergunta nossa em aberto e venda do agente em andamento continuam com o modelo. O log da função mostra os tokens por conversa (`uso <id>`).
- **Pedido (`wa_status_pedido`):** soma as linhas do mesmo produto (antes 2 linhas iguais saíam como x1; 172 de 670 pedidos em 30 dias) e mostra todas as etapas do pedido, separadas por " / ".
- **"Precisa de humano" no painel:** sai quando o consultor responde e volta ao estado anterior. É calculado na leitura (`wa_estado_visto`: `ultimo_consultor_em` > `humano_em`); o `estado` gravado não muda. O selo mostra a espera ("há 5 h") e o filtro põe quem espera há mais tempo primeiro.
- **No ar:** 22/12/2026, ~10h50: migration `20261222150000_wa_agente_v27.sql`, função `whatsapp-webhook` e painel (MD5 `103bf3b2`). Os roteiros com o Claude real (`cenarios.ts`) não foram rodados antes de publicar: conferir as conversas da primeira noite. Conferência do banco: `supabase/tests/wa_agente_v27_check.sql`.

## §238 Áudio transcrito no WhatsApp, multa e taxa de instalação (22/12/2026, pedido do Rafael)
- **Áudio:** o áudio do cliente vira texto na chegada (Groq, `whisper-large-v3`, em `transcricao.ts`) e fica em `wa_mensagens.texto`, com formato `audio`. O agente responde ao que foi dito e confirma dado ditado (CPF, CNPJ, e-mail, endereço) antes de salvar. A aba WhatsApp mostra "áudio transcrito", o texto e o botão "Ouvir áudio".
- **Se falhar** (sem chave, limite, silêncio, rede): fica sem texto e o agente pede para escrever, como antes. Para desligar, basta tirar o secret `GROQ_API_KEY`.
- **Limite do plano grátis (dez/2026):** 100 áudios e 2 h de áudio por dia, na conta toda. O dia mais cheio até aqui teve 41 áudios.
- **Privacidade:** o áudio sai para o Groq, que por contrato não treina com ele; ligar "Zero Data Retention" na conta para não guardarem nada. O log nunca mostra o texto.
- **Multa da operadora atual:** o agente explica a conta (valor da fatura x meses de fidelidade que faltam), diz que é estimativa e que o valor exato é com o consultor; guarda fatura e meses em `outro`.
- **Instalação da fibra:** é grátis, sem taxa (Rafael, 22/12). O agente informa quando perguntam, sem prometer prazo nem viabilidade.
- **No ar:** 22/12/2026: função `whatsapp-webhook` e painel (MD5 `9b283ef0`), sem migration. Transcrição conferida com um áudio real às 12h de 22/12.

## §239 Mensagem do WhatsApp que a Meta não entregou (22/12/2026, pedido do Rafael)
- **Por quê:** a Meta aceita o envio e só depois avisa se falhou. A função descartava esse aviso no 97617, e o painel mostrava como enviada uma mensagem que o cliente não recebeu.
- **Agora:** o aviso `failed` grava o código em `wa_mensagens.falha` (`wa_falha_envio`), para mensagem do agente ou enviada pelo painel. O balão mostra "Não entregue" com o motivo, e a lista mostra o selo quando a última mensagem da conversa falhou.
- **Aviso ao gestor:** a faixa da Equipe avisa por 24 h (`wa_nao_entregue`). Código 131042 = problema no pagamento da conta da Meta.
- **Cota da Meta (desde 01/10/2026):** 1.000 respostas grátis por mês por número, mesmo dentro das 24 h; depois são pagas, e sem cartão não são entregues. Cliente que veio de anúncio é isento e não gasta a cota. Consumo em Gerenciador do WhatsApp > Insights > Preços das mensagens (353 da cota de 18 a 22/12).
- **Não faz:** não reenvia a mensagem nem marca falhas de antes desta mudança.
- **No ar:** 22/12/2026: migration `20261222170000_wa_nao_entregue.sql`, função `whatsapp-webhook` e painel (MD5 `8eb4d959`). Conferência do banco: `supabase/tests/wa_nao_entregue_check.sql`. Falta ver o primeiro aviso real da Meta.

## §240 Pendências: planilha do BKO atrasada não cobra cliente encerrado (23/12/2026, pedido do Rafael)
- **Por quê:** a pendência de portabilidade vinda da planilha (§212) olhava só o STATUS SMS. Com o pedido já concluído ou perdido no NEO e a planilha sem atualizar, a linha voltava todo dia, mesmo tratada ("Falei com o cliente" só vale no dia; "Resolvido" e "Cliente desistiu" fecham de vez).
- **Regra:** a linha da planilha só vira pendência se o CNPJ tiver ao menos um pedido `VOZ - Portabilidade` no NEO fora de Concluído e Venda Perdida. O arquivo da Claro e os outros tipos não mudaram.
- **Limite:** o pedido do NEO não traz o telefone, então o filtro é por CNPJ: linha que ficou sem portar em pedido já concluído também sai da lista.
- **Banco:** migration `20261223100000_pendencias_pedido_encerrado.sql`, feita sobre a função que estava no ar (incluía o trecho "§218" do pedido vazio, que não estava em nenhuma migration). Conferência: `supabase/tests/pendencias_planilha_check.sql` (caso 906).
- **Status:** NO AR 23/12/2026, só banco (MD5 do corpo `48790f32` = arquivo). Como admin: 126 → 117 pendências; saíram 9 linhas da planilha, de 5 clientes, e nenhuma de outro tipo.

## §241 Agente do WhatsApp: operadora atual, CNPJ não ativo e chip físico fora de SP (23/12/2026, pedido do Rafael)
- **Operadora atual:** a portabilidade sempre vem de outra operadora, então o agente sempre pergunta qual é. Fica em `partes[].operadora`, `faltando()` não deixa fechar a ficha sem ela (não vira pendência) e o painel mostra "Portabilidade da Vivo". "Claro" é recusado: linha Claro é migração.
- **CNPJ não ativo** (inapto, baixado, suspenso ou nulo): o agente avisa na hora que não é possível seguir e pede outro CNPJ ativo; a ficha não fecha. Se o cliente diz que já regularizou, reenviar o mesmo CNPJ consulta a Receita de novo; continuando não ativo, passa para uma pessoa. CNPJ não encontrado na consulta segue, com alerta.
- **Chip físico fora de SP (completa a §237):** continua eSIM por padrão. Aparelho sem eSIM ou cliente que prefere chip físico: o agente diz que depende da confirmação do consultor, marca `chip_fisico`, segue a ficha com todas as linhas e o painel mostra o alerta.
- **Claro Monitor:** se o cliente perguntar por R$ 34,99 (20GB), R$ 44,99 (30GB) ou R$ 54,99 (80GB), o agente confirma: é o mesmo plano sem o Claro Monitor.
- **Sem promessa de retorno:** o prompt ganhou exemplos do certo e do errado (§237 ainda deixava passar "fala com você hoje a partir das 8h30").
