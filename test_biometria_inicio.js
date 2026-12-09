// Testa a §197 — card Biometria na tela inicial (Pontuação). DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const q = (s) => document.querySelector(s);
  const clicar = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const chamadas = (n) => window.__rpcCalls.filter(c => c.nome === n);
  const agora = Date.now(), iso = (h) => new Date(agora - h * 3600000).toISOString();
  const CURVA = [{ de_h: 0, ate_h: 2, chance: 67 }, { de_h: 2, ate_h: 24, chance: 56 }, { de_h: 24, ate_h: 72, chance: 28 }, { de_h: 72, ate_h: null, chance: 15 }];
  let resp;
  window.__rpcRespostas.biometria_inicio = () => ({ data: resp, error: null });
  const carregar = async () => { await biIniCarregar(); await espera(); };
  const corpo = () => q('#biIniCorpo').textContent.replace(/\\s+/g, ' ');

  // funções puras
  eq(biIniFaixa(1.9), 'quente', 'até 2 h quente'); eq(biIniFaixa(2), 'morno', '2 h morno'); eq(biIniFaixa(24), 'frio', '24 h frio');
  eq(biIniChance(CURVA, 0.5), 67, 'chance 0–2 h'); eq(biIniChance(CURVA, 30), 28, 'chance 24–72 h'); eq(biIniChance(CURVA, 500), 15, 'chance 72+');
  eq(biIniChance(null, 3), null, 'sem curva = null');
  eq(biIniChance([{ de_h: 0, ate_h: 2, chance: null }], 1), null, 'faixa com amostra pequena = null');
  eq(biIniPrevisao(31, 50, [67, 56, 28, null]), 65, 'previsão = (31 + 0,67 + 0,56 + 0,28 + 0) ÷ 50 = 65,0');
  eq(biIniPrevisao(0, 0, []), null, 'sem contratos, sem previsão');
  eq(biIniSelo(62, 68).classe, 'abaixo', 'abaixo'); eq(biIniSelo(70, 68).classe, 'acima', 'acima'); eq(biIniSelo(68.5, 68).classe, 'na', 'diferença < 1 p.p. = na média');
  eq(biIniSelo(62, null), null, 'sem média, sem selo');
  eq(biIniTempo(0.5), 'há 30 min', 'tempo min'); eq(biIniTempo(5.2), 'há 5 h', 'tempo h'); eq(biIniTempo(50), 'há 2 dias', 'tempo dias');

  // consultor abaixo da média, 4 parados (mostra 3 + "+1", o mais antigo primeiro)
  currentUser = { id: 'u-c', nome: 'Zzc Consultor', role: 'consultor' };
  resp = { mes: '2026-12', papel: 'consultor', eu: { contratos: 50, ok: 31, perdeu: 5, parado: 4 }, media: { contratos: 800, ok: 544, pct: 68 }, curva: CURVA,
    parados: [{ numero_pedido: 'ZZ1', cliente: 'ZZ NOVO', entrou_em: iso(0.5) }, { numero_pedido: 'ZZ2', cliente: 'ZZ VELHO', entrou_em: iso(50) },
              { numero_pedido: 'ZZ3', cliente: 'ZZ MEIO', entrou_em: iso(5) }, { numero_pedido: 'ZZ4', cliente: 'ZZ MEIO2', entrou_em: iso(3) }], equipe: [] };
  await carregar();
  eq(JSON.stringify(chamadas('biometria_inicio').slice(-1)[0].args.p_fora.slice().sort()), JSON.stringify([...NEO_IDS_FORA_DO_DASHBOARD].sort()), 'envia p_fora (§189)');
  assert(q('#biIniCard').style.display !== 'none', 'card aparece');
  assert(/62%/.test(corpo()) && /6 p\\.p\\. abaixo da média/.test(corpo()), 'conversão 62% e 6 p.p. abaixo: ' + corpo());
  assert(q('#biIniCorpo .biIniSelo.abaixo'), 'selo abaixo');
  assert(/Previsão do mês: 66,1%/.test(corpo()), 'previsão (31 + .67 + .28 + .56 + .56) ÷ 50 = 66,1: ' + corpo());
  const chips = [...q('#biIniCorpo').querySelectorAll('[data-bi-ini-abrir].biIniPar')];
  eq(chips.length, 3, 'no máximo 3 parados');
  assert(/ZZ VELHO/.test(chips[0].textContent) && /há 2 dias/.test(chips[0].textContent) && chips[0].classList.contains('frio'), 'o mais antigo primeiro, frio');
  assert(q('#biIniCorpo .biIniMais') && /\\+1/.test(q('#biIniCorpo .biIniMais').textContent), '+1');
  assert(/2h converte 2× mais/.test(corpo()), 'frase-guia com parado há mais de 2 h');
  assert(!/Ligar|WhatsApp/.test(corpo()), 'sem botões de ação no card');
  let abriu = 0; const abrirOrig = baAbrir; baAbrir = () => { abriu++; };
  clicar(chips[0]); clicar(q('#biIniCorpo .biIniMais'));
  eq(abriu, 2, 'clicar no parado e no +N abre o alerta');
  baAbrir = abrirOrig;

  // acima da média, só parado novo → sem frase-guia
  resp = Object.assign({}, resp, { eu: { contratos: 10, ok: 8, perdeu: 0, parado: 1 }, parados: [{ numero_pedido: 'ZZ1', cliente: 'ZZ NOVO', entrou_em: iso(0.5) }] });
  await carregar();
  assert(q('#biIniCorpo .biIniSelo.acima') && /12 p\\.p\\. acima/.test(corpo()), 'acima da média: ' + corpo());
  assert(!/converte 2× mais/.test(corpo()), 'sem frase-guia quando nada passou de 2 h');
  assert(q('#biIniCorpo .biIniPar.quente'), 'parado quente');

  // sem parados
  resp = Object.assign({}, resp, { parados: [] });
  await carregar();
  assert(/Nenhuma biometria parada/.test(corpo()), 'sem parados');

  // sem contrato no mês (Review Focus 1) e média nula (Review Focus 3)
  resp = Object.assign({}, resp, { eu: { contratos: 0, ok: 0, perdeu: 0, parado: 0 } });
  await carregar();
  assert(/Média do time: 68%/.test(corpo()) && !/Previsão/.test(corpo()), 'sem contratos: só a média');
  resp = Object.assign({}, resp, { eu: { contratos: 10, ok: 6, perdeu: 0, parado: 0 }, media: { contratos: 0, ok: 0, pct: null } });
  await carregar();
  assert(!q('#biIniCorpo .biIniSelo') && !/NaN|null|undefined/.test(corpo()), 'média nula: sem selo, sem NaN: ' + corpo());

  // gestor: precisam de atenção
  currentUser = { id: 'u-s', nome: 'Zz Sup', role: 'supervisor' };
  resp = { mes: '2026-12', papel: 'gestor', eu: null, media: { contratos: 100, ok: 60, pct: 60 }, curva: CURVA, parados: [],
    equipe: [{ neo_usuario_id: 1, nome: 'ZZ ACIMA', contratos: 20, ok: 16, parado: 0, mais_24h: 0 },
             { neo_usuario_id: 2, nome: 'ZZ ABAIXO', contratos: 20, ok: 8, parado: 1, mais_24h: 0 },
             { neo_usuario_id: 3, nome: 'ZZ ESFRIANDO', contratos: 20, ok: 14, parado: 3, mais_24h: 2 }] };
  await carregar();
  const linhas = [...q('#biIniCorpo').querySelectorAll('[data-bi-ini-vend]')];
  eq(linhas.map(l => l.dataset.biIniVend), ['3', '2'], 'só quem precisa, o mais esfriado primeiro');
  assert(/2 com mais de 24 h/.test(linhas[0].textContent), 'mostra quantos com mais de 24 h');
  assert(/60%/.test(corpo()) && /Previsão do mês: 61,7%/.test(corpo()), 'time: 60% e previsão (60 + 2×0,56 + 2×0,28) ÷ 100: ' + corpo());
  clicar(linhas[0]);
  eq(String(bioEstado.sel), '3', 'clique seleciona o consultor na Conversão da biometria');
  eq(dashAbas.atual, 'biometria', 'e abre a sub-aba');
  resp = Object.assign({}, resp, { equipe: [resp.equipe[0]] });
  await carregar();
  assert(/Todos na média ou acima, sem biometria esfriando/.test(corpo()), 'gestor sem ninguém para atenção (Review Focus 4)');

  // erro na RPC: card some
  window.__rpcRespostas.biometria_inicio = () => ({ data: null, error: { message: 'x' } });
  await carregar();
  eq(q('#biIniCard').style.display, 'none', 'erro esconde o card');
  // resposta fora do formato (mock genérico de outros testes devolve [] ou {}): card some, sem exceção
  for(const estranho of [[], {}, { ok: true }]){
    window.__rpcRespostas.biometria_inicio = () => ({ data: estranho, error: null });
    await carregar();
    eq(q('#biIniCard').style.display, 'none', 'formato inesperado esconde o card: ' + JSON.stringify(estranho));
  }
  // §197 alerta que esquenta
  currentUser = { id: 'u-c', nome: 'Zzc Consultor', role: 'consultor' };
  biIniEstado.dados = null;                      // Review Focus 5: alerta antes do card carregar
  baEstado.lista = [{ numero_pedido: 'ZZA', cliente: 'ZZ NOVO', entrou_em: iso(0.5), telefone: null },
                    { numero_pedido: 'ZZB', cliente: 'ZZ VELHO', entrou_em: iso(30), telefone: null },
                    { numero_pedido: 'ZZC', cliente: 'ZZ MEIO', entrou_em: iso(5), telefone: null }];
  baEstado.registrados = new Set(); baEstado.aberto = true;
  baRender();
  const cs = [...q('#baLista').querySelectorAll('.baCartao')];
  eq(cs.map(c => c.querySelector('h3').textContent), ['ZZ VELHO', 'ZZ MEIO', 'ZZ NOVO'], 'alerta: o mais antigo primeiro');
  assert(cs[0].querySelector('.baIdade-frio') && /esfriou/.test(cs[0].textContent) && !/null|%/.test(cs[0].querySelector('.baIdade').textContent), 'frio sem curva: só "esfriou"');
  assert(cs[1].querySelector('.baIdade-morno') && /esfriando/.test(cs[1].textContent), 'morno');
  assert(cs[2].querySelector('.baIdade-quente') && /melhor hora/.test(cs[2].textContent), 'quente');
  assert(/ESFRIANDO/.test(q('#baTitulo').textContent), 'título muda com pedido frio');
  biIniEstado.dados = { curva: CURVA };
  baRender();
  assert(/chance caiu para 28%/.test(q('#baLista .baCartao').textContent), 'frio com curva mostra a chance');
  baEstado.lista = [baEstado.lista[0]];
  baRender();
  assert(!/ESFRIANDO/.test(q('#baTitulo').textContent) && /LIGUE AGORA/.test(q('#baTitulo').textContent), 'sem frio, título normal');
  baEstado.lista = []; baEstado.aberto = false; baRender();
  // revisão final: trocar de usuário (ppResetar) limpa o card e descarta resposta atrasada do anterior
  biIniEstado.dados = { mes: '2026-12', papel: 'consultor', eu: { contratos: 1, ok: 1, perdeu: 0, parado: 0 }, media: { contratos: 1, ok: 1, pct: 50 }, curva: CURVA, parados: [], equipe: [] };
  biIniRender();
  const gAntes = biIniEstado.geracao;
  ppResetar();
  assert(biIniEstado.dados === null && biIniEstado.geracao > gAntes && q('#biIniCard').style.display === 'none', 'troca de usuário limpa o card');
  fim();
`);
