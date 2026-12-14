// Testa a §201 — aba Reunião semanal e bloco Reunião da gaveta. DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const clicar = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const q = (s) => document.querySelector(s);
  const chamadas = (n) => window.__rpcCalls.filter(c => c.nome === n);
  const CORES = [
    { id: 1, nome: 'Perdido', tom: 'perdido', descricao: 'Não tem mais o que fazer', ordem: 1, ativo: true },
    { id: 2, nome: 'Aguardar pagamento', tom: 'andamento', descricao: '', ordem: 2, ativo: true },
    { id: 3, nome: 'Velha', tom: 'neutro', descricao: '', ordem: 3, ativo: false } ];
  const semana = (pedidos) => () => ({ data: { cores: CORES, pedidos }, error: null });
  const PEDIDOS = [
    { numero: 'ZZS1', cliente: 'ZZ C1', consultor: 'ZZ CONS A', etapa: 'DEVOLVIDO (NEOCRM)', valor: 50, na_etapa_desde: '2026-12-01T12:00:00Z',
      fila: 'Inadimplência / linha não encontrada', vp_categoria: null, ultimo_texto: 'A linha não foi encontrada', marcacao: null, resposta: null,
      linhas_etapa: { 'DEVOLVIDO (NEOCRM)': 1 } },
    { numero: 'ZZS2', cliente: 'ZZ C2', consultor: 'ZZ CONS B', etapa: 'DEVOLVIDO (NEOCRM)', valor: 40, na_etapa_desde: '2026-12-03T12:00:00Z',
      fila: 'Biometria', vp_categoria: null, ultimo_texto: 'Biometria reprovada',
      marcacao: { cor_id: 2, obs: 'paga sexta', em: '2026-12-07T13:00:00Z', por: 'Zz Adm' }, resposta: null },
    { numero: 'ZZS3', cliente: 'ZZ C3', consultor: 'ZZ CONS A', etapa: 'VENDA PERDIDA (NEOCRM)', valor: 30, na_etapa_desde: '2026-12-02T12:00:00Z',
      fila: null, vp_categoria: 'Não responde', ultimo_texto: '', marcacao: { cor_id: 3, obs: '', em: '2026-12-07T13:00:00Z', por: 'Zz Adm' },
      resposta: { texto: 'cliente sumiu', em: '2026-12-07T15:00:00Z', por: 'Zz Sup' } },
    { numero: 'ZZS4', cliente: 'ZZ C4', consultor: 'ZZ CONS B', etapa: 'CONCLUIDO (NEOCRM)', valor: 90, na_etapa_desde: '2026-12-04T12:00:00Z',
      fila: null, vp_categoria: null, ultimo_texto: '', marcacao: null, resposta: null,
      linhas_etapa: { 'CONCLUIDO (NEOCRM)': 2, 'DEVOLVIDO (NEOCRM)': 1 } },
    { numero: 'ZZS5', cliente: 'ZZ C5', consultor: 'ZZ CONS B', etapa: 'BIOMETRIA (NEOCRM)', valor: 20, na_etapa_desde: '2026-12-04T12:00:00Z',
      fila: null, vp_categoria: null, ultimo_texto: '', marcacao: null, resposta: null } ];
  window.__rpcRespostas.reuniao_semana = semana(PEDIDOS);

  // permissão
  currentUser = { id: 'u-c', nome: 'Zzc', role: 'consultor', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  eq(q('#tabBtnReuniao').style.display, 'none', 'consultor não vê a aba');
  currentUser = { id: 'u-s', nome: 'Zzs', role: 'supervisor', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  eq(q('#tabBtnReuniao').style.display, 'inline-block', 'supervisor vê a aba');
  eq(q('[data-rs-legenda-editar]').style.display, 'none', 'supervisor não edita a legenda');

  // semana padrão: segunda da semana anterior
  eq(rsSegundaAnterior('2026-12-08'), '2026-11-30', 'terça 08/12 → segunda 30/11');
  eq(rsSegundaAnterior('2026-12-07'), '2026-11-30', 'segunda 07/12 → segunda 30/11');
  eq(rsSegundaAnterior('2026-12-13'), '2026-11-30', 'domingo 13/12 → segunda 30/11');

  // abre: chama a RPC com a semana, mostra os 4 blocos e começa no Devolvido
  rsEstado.inicio = '2026-11-30';
  clicar(q('#tabsNav button[data-tab="reuniao"]')); await espera(40);
  assert(q('#panel-reuniao').classList.contains('active'), 'abre a aba');
  eq(chamadas('reuniao_semana').at(-1).args, { p_inicio: '2026-11-30', p_base: 'cadastro' }, 'RPC com a semana, por cadastro');
  assert(q('[data-rs-base="cadastro"]').classList.contains('active'), 'abre em Cadastro');
  assert(/30\\/11\\/2026/.test(q('#rsTitulo').textContent) && /05\\/12\\/2026/.test(q('#rsTitulo').textContent), 'título com segunda e sábado');
  const kp = q('#rsConteudo .kpiGrid').textContent;
  assert(/Devolvido/.test(kp) && /Venda perdida/.test(kp) && /Em andamento/.test(kp) && /Ganho/.test(kp), '4 blocos');
  eq(q('[data-rs-bloco="devolvido"] .rnN').textContent, '2', '2 devolvidos');
  eq(q('[data-rs-bloco="andamento"] .rnN').textContent, '1', 'biometria conta como em andamento');
  // linhas como na Visão Geral: cada linha na categoria da própria etapa (a devolvida do ZZS4 ganho conta no Devolvido)
  eq(q('[data-rs-bloco="ganho"] .rsLinhas').textContent, '2 linhas', 'Ganho: 1 pedido, 2 linhas');
  eq(q('[data-rs-bloco="devolvido"] .rsLinhas').textContent, '2 linhas', 'Devolvido: linha devolvida de pedido ganho conta aqui');
  eq(q('[data-rs-bloco="perdido"] .rsLinhas').textContent, '0 linhas', 'bloco sem linha mostra 0');

  // lista do Devolvido: sem cor primeiro; filas como pílulas
  const linhas = [...document.querySelectorAll('#rsConteudo tbody tr')].map(tr => tr.querySelector('[data-mp-pedido]').dataset.mpPedido);
  eq(linhas, ['ZZS1', 'ZZS2'], 'sem cor primeiro');
  assert(/Inadimplência/.test(q('#rsConteudo').textContent) && q('[data-rs-fila="Biometria"]'), 'pílulas das filas');
  clicar(q('[data-rs-fila="Biometria"]')); await espera(10);
  eq(document.querySelectorAll('#rsConteudo tbody tr').length, 1, 'filtra pela fila');
  assert(/Aguardar pagamento/.test(q('#rsConteudo tbody').textContent) && /paga sexta/.test(q('#rsConteudo tbody').textContent), 'cor e observação');
  assert(/Sem resposta/.test(q('#rsConteudo tbody').textContent), 'marcado sem resposta do supervisor');

  // Venda perdida: categoria da VP; cor desativada continua com o nome; resposta aparece
  clicar(q('[data-rs-bloco="perdido"]')); await espera(10);
  const tp = q('#rsConteudo tbody').textContent;
  assert(/Não responde/.test(tp) && /Velha/.test(tp) && /cliente sumiu/.test(tp), 'VP: categoria, cor inativa e resposta');
  assert(!/Velha/.test(q('#rsLegenda').textContent) && /Não tem mais o que fazer/.test(q('#rsLegenda').textContent), 'legenda só com cores ativas');

  // filtros extras
  clicar(q('[data-rs-bloco="devolvido"]')); await espera(10);
  const sel = q('[data-rs-filtro]'); sel.value = 'semcor'; sel.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(10);
  eq([...document.querySelectorAll('#rsConteudo tbody tr')].length, 1, 'filtro Sem cor');
  rsEstado.filtro = ''; rsEstado.fila = '';

  // troca de semana: ‹ volta 7 dias; resposta atrasada da semana anterior não pinta por cima
  let soltar; window.__rpcRespostas.reuniao_semana = () => new Promise(r => { soltar = () => r({ data: { cores: CORES, pedidos: [] }, error: null }); });
  clicar(q('[data-rs-semana="-1"]')); await espera(5);
  eq(rsEstado.inicio, '2026-11-23', 'semana anterior');
  window.__rpcRespostas.reuniao_semana = semana(PEDIDOS);
  clicar(q('[data-rs-semana="1"]')); await espera(20);
  soltar(); await espera(20);
  eq(rsEstado.inicio, '2026-11-30', 'voltou para a semana certa');
  assert(document.querySelectorAll('#rsConteudo tbody tr').length > 0, 'resposta atrasada não apagou a semana atual');

  // erro da RPC avisa
  window.__rpcRespostas.reuniao_semana = () => ({ data: null, error: { message: 'falhou' } });
  await rsCarregar();
  assert(/Não foi possível carregar/.test(q('#rsConteudo').textContent), 'erro avisa');
  window.__rpcRespostas.reuniao_semana = semana(PEDIDOS); await rsCarregar();
  // gaveta: admin vê o bloco Reunião com histórico e marca
  window.__rpcRespostas.pedido_linha_do_tempo = () => ({ data: { cabecalho: { cliente: 'ZZ C1', consultor: 'ZZ CONS A', valor: 50, etapa: 'DEVOLVIDO (NEOCRM)' }, passagens: [], anotacoes: [] }, error: null });
  let reuniao = { cores: CORES, marcacoes: [{ cor_id: 2, obs: 'paga sexta', em: '2026-12-07T13:00:00Z', por: 'Zz Adm' }],
    respostas: [{ texto: 'liguei', em: '2026-12-07T15:00:00Z', por: 'Zz Sup' }], pode_marcar: true, pode_responder: true };
  window.__rpcRespostas.reuniao_pedido = () => ({ data: reuniao, error: null });
  window.__rpcRespostas.reuniao_marcar = () => ({ data: null, error: null });
  window.__rpcRespostas.reuniao_responder = () => ({ data: null, error: null });
  currentUser = { id: 'u-a', nome: 'Zza', role: 'admin', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await mpAbrirPedido('ZZS1'); await espera(20);
  const corpo = q('#mpFichaCorpo').textContent;
  assert(/Reunião/.test(corpo) && /Aguardar pagamento/.test(corpo) && /liguei/.test(corpo), 'bloco Reunião com cor e resposta');
  assert(q('#rsCor') && !q('#rsCor option[value="3"]'), 'admin escolhe só cores ativas');
  q('#rsCor').value = '1'; q('#rsObs').value = '  não vai pagar  ';
  clicar(q('[data-rs-marcar]')); await espera(30);
  eq(chamadas('reuniao_marcar').at(-1).args, { p_numero: 'ZZS1', p_cor: 1, p_obs: 'não vai pagar' }, 'marca com a cor e a obs');
  assert(chamadas('reuniao_pedido').length >= 2, 'recarrega o bloco depois de salvar');

  // resposta vazia não chama a RPC; resposta preenchida chama
  const antes = chamadas('reuniao_responder').length;
  q('#rsResposta').value = '   '; clicar(q('[data-rs-responder]')); await espera(20);
  eq(chamadas('reuniao_responder').length, antes, 'resposta vazia não envia');
  q('#rsResposta').value = 'cliente paga quinta'; clicar(q('[data-rs-responder]')); await espera(20);
  eq(chamadas('reuniao_responder').at(-1).args, { p_numero: 'ZZS1', p_texto: 'cliente paga quinta' }, 'responde');

  // supervisor: responde, não marca
  reuniao = Object.assign({}, reuniao, { pode_marcar: false });
  currentUser = { id: 'u-s', nome: 'Zzs', role: 'supervisor', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await mpAbrirPedido('ZZS1'); await espera(20);
  assert(!q('#rsCor') && q('#rsResposta'), 'supervisor só responde');

  // consultor: reuniao_pedido nem é chamada e o bloco não aparece
  const n0 = chamadas('reuniao_pedido').length;
  currentUser = { id: 'u-c', nome: 'Zzc', role: 'consultor', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await mpAbrirPedido('ZZS1'); await espera(20);
  eq(chamadas('reuniao_pedido').length, n0, 'consultor não chama reuniao_pedido');
  assert(!/Reunião/.test(q('#mpFichaCorpo').textContent), 'consultor não vê o bloco');

  // falha da RPC do bloco não derruba a gaveta
  currentUser = { id: 'u-a', nome: 'Zza', role: 'admin', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  window.__rpcRespostas.reuniao_pedido = () => ({ data: null, error: { message: 'falhou' } });
  await mpAbrirPedido('ZZS1'); await espera(20);
  assert(/ZZ C1/.test(q('#mpFichaCorpo').textContent) && !/Salvar cor/.test(q('#mpFichaCorpo').textContent), 'gaveta abre sem o bloco');
  window.__rpcRespostas.reuniao_pedido = () => ({ data: reuniao, error: null });
  mpFecharPedido();
  // legenda: admin abre, edita, cria cor nova e salva
  window.__rpcRespostas.reuniao_cores_salvar = () => ({ data: null, error: null });
  currentUser = { id: 'u-a', nome: 'Zza', role: 'admin', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await rsCarregar(); await espera(10);
  eq(q('[data-rs-legenda-editar]').style.display, 'inline-block', 'admin vê Editar legenda');
  clicar(q('[data-rs-legenda-editar]')); await espera(10);
  assert(q('#rsLegendaOverlay').classList.contains('active'), 'abre o modal');
  eq(document.querySelectorAll('#rsLegendaLinhas [data-rs-cor]').length, 3, 'uma linha por cor, inclusive a inativa');
  document.querySelector('#rsLegendaLinhas [data-rs-cor="2"] [data-k="descricao"]').value = 'Cliente vai pagar a fatura';
  clicar(q('[data-rs-legenda-nova]')); await espera(10);
  const nova = [...document.querySelectorAll('#rsLegendaLinhas [data-rs-cor]')].at(-1);
  nova.querySelector('[data-k="nome"]').value = 'Reverter'; nova.querySelector('[data-k="tom"]').value = 'ganho';
  clicar(q('[data-rs-legenda-salvar]')); await espera(30);
  const env = chamadas('reuniao_cores_salvar').at(-1).args.p_cores;
  eq(env.length, 4, 'manda as 4 cores');
  eq(env[1], { id: 2, nome: 'Aguardar pagamento', tom: 'andamento', descricao: 'Cliente vai pagar a fatura', ordem: 2, ativo: true }, 'descrição editada');
  eq(env[3], { id: null, nome: 'Reverter', tom: 'ganho', descricao: '', ordem: 4, ativo: true }, 'cor nova');
  eq(env[2].ativo, false, 'inativa continua inativa');
  assert(!q('#rsLegendaOverlay').classList.contains('active') || q('#rsLegendaOverlay').classList.contains('apxClosing'), 'fecha o modal');

  // nome vazio não salva
  const n1 = chamadas('reuniao_cores_salvar').length;
  clicar(q('[data-rs-legenda-editar]')); await espera(10);
  document.querySelector('#rsLegendaLinhas [data-rs-cor="1"] [data-k="nome"]').value = '  ';
  clicar(q('[data-rs-legenda-salvar]')); await espera(20);
  eq(chamadas('reuniao_cores_salvar').length, n1, 'nome vazio não envia');
  fecharOverlay(q('#rsLegendaOverlay'));
  // Excel: todos os pedidos da semana + resumo das movimentações + aba Movimentações
  window.__rpcRespostas.pedidos_movimentacoes_lote = () => ({ data: [
    { numero: 'ZZS1', etapa: 'DEVOLVIDO', entrou_em: '2026-12-01T12:00:00Z', saiu_em: null, entrou_por: 'ZZ BKO', saiu_por: null, texto: 'Movimentado para DEVOLVIDO', vp_categoria: null } ], error: null });
  let gravou = null; XLSX.writeFile = (wb, nome) => { gravou = { wb, nome }; };
  await rsCarregar(); await espera(10);
  clicar(q('[data-rs-excel]')); await espera(40);
  assert(gravou, 'gerou o arquivo');
  eq(gravou.nome, 'reuniao_semanal_2026-11-30.xlsx', 'nome do arquivo');
  const aba = XLSX.utils.sheet_to_json(gravou.wb.Sheets['Pedidos']);
  eq(aba.length, 5, 'uma linha por pedido');
  const s2 = aba.find(l => l.Pedido === 'ZZS2');
  eq([s2.Bloco, s2.Fila, s2.Cor, s2['Observação da reunião']], ['Devolvido', 'Biometria', 'Aguardar pagamento', 'paga sexta'], 'colunas da reunião');
  eq(aba.find(l => l.Pedido === 'ZZS1')['Vezes devolvido'], 1, 'resumo das movimentações');
  eq(aba.find(l => l.Pedido === 'ZZS4').Linhas, 3, 'coluna Linhas = total de linhas do pedido');
  assert(gravou.wb.Sheets['Movimentações'], 'aba Movimentações');

  // falha das movimentações: planilha sai mesmo assim, sem as colunas
  window.__rpcRespostas.pedidos_movimentacoes_lote = () => ({ data: null, error: { message: 'x' } });
  gravou = null; clicar(q('[data-rs-excel]')); await espera(40);
  assert(gravou && !gravou.wb.Sheets['Movimentações'], 'sai sem as movimentações');
  // semana trocando: enquanto a próxima carrega, Excel não grava a semana velha com o nome da nova
  window.__rpcRespostas.reuniao_semana = semana(PEDIDOS); window.__rpcRespostas.pedidos_movimentacoes_lote = () => ({ data: [], error: null });
  await rsCarregar(); await espera(10);
  let soltar2; window.__rpcRespostas.reuniao_semana = () => new Promise(r => { soltar2 = () => r({ data: { cores: CORES, pedidos: [] }, error: null }); });
  clicar(q('[data-rs-semana="1"]')); await espera(5);
  gravou = null; clicar(q('[data-rs-excel]')); await espera(40);
  assert(!gravou, 'Excel durante o carregamento não grava a semana anterior');
  soltar2(); await espera(20);

  // Cadastro × Atualização: troca a data que define a semana e recarrega
  window.__rpcRespostas.reuniao_semana = semana(PEDIDOS);
  clicar(q('[data-rs-base="atualizacao"]')); await espera(20);
  eq(chamadas('reuniao_semana').at(-1).args, { p_inicio: rsEstado.inicio, p_base: 'atualizacao' }, 'Atualização chama a RPC pela data de atualização');
  assert(q('[data-rs-base="atualizacao"]').classList.contains('active') && !q('[data-rs-base="cadastro"]').classList.contains('active'), 'pílula ativa troca');
  gravou = null; clicar(q('[data-rs-excel]')); await espera(40);
  eq(gravou && gravou.nome, 'reuniao_semanal_atualizacao_' + rsEstado.inicio + '.xlsx', 'Excel diz que é por atualização');
  clicar(q('[data-rs-semana="-1"]')); await espera(20);
  eq(chamadas('reuniao_semana').at(-1).args.p_base, 'atualizacao', 'trocar a semana mantém Atualização');
  clicar(q('[data-rs-base="cadastro"]')); await espera(20);
  eq(chamadas('reuniao_semana').at(-1).args.p_base, 'cadastro', 'volta para Cadastro');

  // §201.2 subfiltro em cada bloco: motivo no Perdido, etapa (sem "(NEOCRM)") no Em andamento e no Ganho
  clicar(q('[data-rs-bloco="perdido"]')); await espera(10);
  assert(q('[data-rs-fila="Não responde"]'), 'Perdido: pílula do motivo da VP');
  clicar(q('[data-rs-bloco="andamento"]')); await espera(10);
  assert(q('[data-rs-fila="BIOMETRIA"]'), 'Em andamento: pílula da etapa');
  clicar(q('[data-rs-bloco="ganho"]')); await espera(10);
  clicar(q('[data-rs-fila="CONCLUIDO"]')); await espera(10);
  eq([...document.querySelectorAll('#rsConteudo tbody tr')].map(tr => tr.querySelector('[data-mp-pedido]').dataset.mpPedido), ['ZZS4'], 'Ganho: filtra pela etapa');
  clicar(q('[data-rs-bloco="devolvido"]')); await espera(10);
  eq(rsEstado.fila, '', 'trocar de bloco limpa o subfiltro');

  // §201.2 Para a supervisão: marcados sem resposta de qualquer semana, todos os blocos juntos
  const inicioAntes = rsEstado.inicio;
  window.__rpcRespostas.reuniao_pendentes = () => ({ data: { cores: CORES, pedidos: [PEDIDOS[1]] }, error: null });
  clicar(q('[data-rs-modo]')); await espera(20);
  eq(chamadas('reuniao_pendentes').length, 1, 'chama reuniao_pendentes');
  assert(/Para a supervisão/.test(q('#rsTitulo').textContent) && q('[data-rs-modo]').classList.contains('active'), 'título e pílula ativa');
  assert(!q('[data-rs-base].active'), 'Cadastro/Atualização apagados nessa tela');
  assert(!q('#rsConteudo .kpiGrid') && !q('[data-rs-fila]'), 'sem blocos nem subfiltro');
  eq([...document.querySelectorAll('#rsConteudo tbody tr')].map(tr => tr.querySelector('[data-mp-pedido]').dataset.mpPedido), ['ZZS2'], 'lista os pendentes');
  gravou = null; clicar(q('[data-rs-excel]')); await espera(40);
  eq(gravou && gravou.nome, 'reuniao_para_supervisao_' + hojeSP() + '.xlsx', 'Excel dos pendentes');
  window.__rpcRespostas.reuniao_pendentes = () => ({ data: { cores: CORES, pedidos: [] }, error: null });
  await rsCarregar();
  assert(/Nenhum pedido marcado esperando resposta/.test(q('#rsConteudo').textContent), 'vazio explica');
  clicar(q('[data-rs-semana="-1"]')); await espera(20);
  eq([rsEstado.modo, rsEstado.inicio], ['semana', inicioAntes], 'seta volta para a semana que estava aberta');
  assert(q('#rsConteudo .kpiGrid') && q('[data-rs-base="cadastro"]').classList.contains('active'), 'blocos e Cadastro de volta');

  // supervisor abrindo a aba pela 1ª vez cai em Para a supervisão; admin não
  rsEstado.inicio = null; rsEstado.modo = 'semana';
  currentUser = { id: 'u-s', nome: 'Zzs', role: 'supervisor', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await rsAbrir();
  eq([rsEstado.modo, chamadas('reuniao_pendentes').length], ['supervisao', 3], 'supervisor abre em Para a supervisão');
  rsEstado.inicio = null; rsEstado.modo = 'semana';
  currentUser = { id: 'u-a', nome: 'Zza', role: 'admin', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await rsAbrir();
  eq(rsEstado.modo, 'semana', 'admin abre na semana');
  fim();
`);
