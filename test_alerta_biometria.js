// Testa a §184 — alerta de biometria em tela cheia para o consultor. DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const q = (s) => document.querySelector(s);
  const clicar = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const chamadas = (n) => window.__rpcCalls.filter(c => c.nome === n);
  const cartoes = () => q('#baLista').querySelectorAll('.baCartao');
  // o jsdom não navega: links tel:/wa.me não saem do teste (o painel não bloqueia o link)
  document.addEventListener('click', ev => { if(ev.target.closest('a')) ev.preventDefault(); }, true);
  const agora = Date.now(), iso = (ms) => new Date(ms).toISOString();
  const P1 = { numero_pedido: 'ZZB1', cliente: 'ZZ CLIENTE UM', cnpj: '99000000000191', valor: 80, entrou_em: iso(agora - 3 * 60000), telefone: 'p:+5511900000001' };
  const P2 = { numero_pedido: 'ZZB2', cliente: 'ZZ CLIENTE DOIS', cnpj: null, valor: 10, entrou_em: iso(agora - 90 * 60000), telefone: null };
  let pend = [P1, P2];
  window.__rpcRespostas.minhas_biometrias_pendentes = () => ({ data: pend.map(p => Object.assign({}, p)), error: null });
  window.__rpcRespostas.registrar_biometria_contato = () => ({ data: { ok: true }, error: null });

  // funções puras
  assert(!baDeveReabrir(agora - 9 * 60000, agora) && baDeveReabrir(agora - 10 * 60000, agora) && !baDeveReabrir(null, agora), 'reabre só com 10 min minimizado');
  eq(baTempo(iso(agora - 30000), agora), 'agora', 'tempo: agora');
  eq(baTempo(iso(agora - 3 * 60000), agora), 'há 3 min', 'tempo: minutos');
  eq(baTempo(iso(agora - 90 * 60000), agora), 'há 1 h 30 min', 'tempo: horas');
  eq(baNovos([P1, P2], new Set([baChave(P1)])).map(p => p.numero_pedido), ['ZZB2'], 'novos = ainda não vistos');
  eq(BA_POLL_MS, 30000, 'consulta a cada 30 s');

  // supervisor não consulta, mesmo com leads
  currentUser = { id: 'u-s', nome: 'Zz Sup', role: 'supervisor' }; plEstado.vinculado = true;
  await baCarregar();
  eq(chamadas('minhas_biometrias_pendentes').length, 0, 'supervisor não consulta');
  // §191: consultor SEM leads também recebe (antes ficava de fora)
  currentUser = { id: 'u-c', nome: 'Zzc Consultor', role: 'consultor' }; plEstado.vinculado = false;
  await baCarregar();
  eq(chamadas('minhas_biometrias_pendentes').length, 1, 'consultor sem leads consulta');

  // consultor sem leads: tela cheia com um cartão por pedido
  baResetar();
  await baCarregar(); await espera();
  assert(!q('#baTela').hidden, 'tela cheia abre');
  eq(cartoes().length, 2, 'um cartão por pedido');
  const c1 = cartoes()[1];   // §198: o mais antigo primeiro (ZZB2 entrou há 90 min, ZZB1 há 3 min)
  assert(/ZZ CLIENTE UM/.test(c1.textContent) && /ZZB1/.test(c1.textContent) && /há 3 min/.test(c1.textContent), 'cartão com cliente, pedido e tempo');
  eq(c1.querySelector('[data-ba-acao="ligar"]').getAttribute('href'), 'tel:+5511900000001', 'link de ligar sem o p:');
  const wa = c1.querySelector('[data-ba-acao="whatsapp"]').getAttribute('href');
  assert(wa.startsWith('https://wa.me/5511900000001?text=') && /biometria/.test(decodeURIComponent(wa)), 'WhatsApp com a mensagem de biometria (' + wa + ')');
  const c2 = cartoes()[0];   // §198: o mais antigo primeiro
  assert(!c2.querySelector('[data-ba-acao="ligar"]') && !c2.querySelector('[data-ba-acao="whatsapp"]') && /Sem telefone/.test(c2.textContent), 'sem telefone: só Já falei e o aviso');
  assert(c2.querySelector('[data-ba-acao="ja_falei"]'), 'sem telefone ainda tem Já falei');
  assert(/^\\(2\\) BIOMETRIA/.test(document.title), 'título da aba (' + document.title + ')');

  // Esc minimiza → selo; não reabre antes de 10 min; reabre depois
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert(q('#baTela').hidden && !q('#baSelo').hidden && /2 biometrias/.test(q('#baSelo').textContent), 'Esc minimiza e mostra o selo');
  await baCarregar();
  assert(q('#baTela').hidden, 'mesma lista não reabre antes de 10 min');
  baEstado.minimizadoEm = Date.now() - BA_REABRIR_MS;
  await baCarregar();
  assert(!q('#baTela').hidden, 'reabre depois de 10 min minimizado');
  clicar(q('#baMinimizar'));
  assert(q('#baTela').hidden, 'botão Minimizar');
  clicar(q('#baSelo'));
  assert(!q('#baTela').hidden, 'selo reabre a tela');

  // Já falei: registra e tira o cartão
  clicar(cartoes()[0].querySelector('[data-ba-acao="ja_falei"]')); await espera();   // §198: ZZB2 (o mais antigo) vem primeiro
  eq(chamadas('registrar_biometria_contato').at(-1).args, { p_numero_pedido: 'ZZB2', p_acao: 'ja_falei' }, 'registra Já falei');
  eq(cartoes().length, 1, 'o cartão sai');
  assert(/^\\(1\\) BIOMETRIA/.test(document.title), 'título acompanha');

  // erro ao registrar: o cartão volta e o erro aparece na própria tela
  window.__rpcRespostas.registrar_biometria_contato = () => ({ data: null, error: { message: 'falhou' } });
  clicar(q('#baLista [data-ba-acao="ja_falei"]')); await espera();
  eq(cartoes().length, 1, 'erro: o cartão volta');
  assert(!q('#baErro').hidden && /ZZB1/.test(q('#baErro').textContent) && !q('#baTela').hidden, 'erro aparece dentro da tela cheia');

  // Ligar registra; sem pendentes a tela e o selo somem
  window.__rpcRespostas.registrar_biometria_contato = () => ({ data: { ok: true }, error: null });
  clicar(q('#baLista [data-ba-acao="ligar"]')); await espera();
  eq(chamadas('registrar_biometria_contato').at(-1).args, { p_numero_pedido: 'ZZB1', p_acao: 'ligar' }, 'registra Ligar');
  assert(q('#baTela').hidden && q('#baSelo').hidden && q('#baErro').hidden, 'sem pendentes: tela, selo e erro somem');
  assert(!/BIOMETRIA/.test(document.title), 'título volta ao normal');

  // banco atrasado devolve os mesmos pedidos com a mesma entrada: continuam escondidos
  await baCarregar();
  assert(q('#baTela').hidden, 'registrados não voltam com a mesma entrada');
  // reentrada em biometria (entrada nova) abre de novo
  pend = [Object.assign({}, P1, { entrou_em: iso(agora) })];
  await baCarregar();
  assert(!q('#baTela').hidden && cartoes().length === 1, 'reentrada abre de novo');

  // erro na consulta não abre nem fecha nada
  baMinimizar();
  window.__rpcRespostas.minhas_biometrias_pendentes = () => ({ data: null, error: { message: 'x' } });
  await baCarregar();
  assert(q('#baTela').hidden && !q('#baSelo').hidden, 'erro da consulta mantém o estado');

  // aviso vindo de outra aba
  baReceber({ data: { registrado: baChave(pend[0]) } });
  assert(q('#baSelo').hidden, 'ação feita em outra aba tira o pendente');

  baResetar(); currentUser = { id: 'u-c', nome: 'Zzc Consultor', role: 'consultor' }; plEstado.vinculado = false;
  // §220: situação do link de validação no cartão
  eq(vwTexto(null), '', 'sem envio, sem texto');
  assert(/mande você/.test(vwTexto({ status: 'sem_telefone' })), 'sem telefone pede para o consultor mandar');
  { const t = vwTexto({ status: 'entregue', ensaio: true, entregue_em: iso(agora) }); assert(/teste/i.test(t) && /mande você/i.test(t) && !/entregue ao cliente/.test(t), 'ensaio não diz que o cliente recebeu: ' + t); }
  window.__rpcRespostas.validacao_wa_status = () => ({ data: [{ numero_pedido: 'ZZB1', status: 'lido', ensaio: false, enviado_em: iso(agora - 120000),
    entregue_em: iso(agora - 100000), lido_em: iso(agora - 60000), respondeu_em: iso(agora - 30000), resposta: 'não abriu <b>x</b>' }], error: null });
  pend = [P1, P2];
  window.__rpcRespostas.minhas_biometrias_pendentes = () => ({ data: pend.map(p => Object.assign({}, p)), error: null });
  await baCarregar();
  eq(chamadas('validacao_wa_status').at(-1).args.p_pedidos.slice().sort(), ['ZZB1', 'ZZB2'], 'pede a situação dos pedidos do alerta');
  const w1 = [...cartoes()].find(c => /ZZB1/.test(c.textContent)), w2 = [...cartoes()].find(c => /ZZB2/.test(c.textContent));
  assert(/Cliente viu o link de validação às/.test(w1.textContent) && /Cliente respondeu: "não abriu <b>x<\\/b>"/.test(w1.textContent), 'lido + resposta: ' + w1.textContent);
  assert(!w1.querySelector('b'), 'resposta escapada');
  assert(!/validação/.test(w2.textContent), 'pedido sem envio não mostra linha');

  // troca de usuário: resposta antiga é descartada e tudo zera
  window.__rpcRespostas.minhas_biometrias_pendentes = () => ({ data: [Object.assign({}, P2, { entrou_em: iso(agora - 1000) })], error: null });
  const corrida = baCarregar();
  baResetar();
  await corrida;
  assert(q('#baTela').hidden && q('#baSelo').hidden && !baEstado.timerPoll && !baEstado.lista.length, 'troca de usuário descarta a resposta e zera');
  fim();
`);
