// Testa a §192 — movimentações dos pedidos nas planilhas exportadas (resumo + aba). DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const ps = [
    { numero: 'ZZ1', etapa: 'NEGOCIACAO', entrou_em: '2026-12-01T12:00:00Z', saiu_em: '2026-12-01T13:00:00Z', entrou_por: 'ZZ CONS', texto: null, vp_categoria: null },
    { numero: 'ZZ1', etapa: 'DEVOLVIDO', entrou_em: '2026-12-02T14:10:00Z', saiu_em: '2026-12-02T15:00:00Z', entrou_por: 'ZZ BKO A', texto: 'Sem\\nviabilidade', vp_categoria: null },
    { numero: 'ZZ1', etapa: 'DEVOLVIDO', entrou_em: '2026-12-03T14:10:00Z', saiu_em: '2026-12-03T15:00:00Z', entrou_por: 'ZZ BKO B', texto: 'Doc ilegível', vp_categoria: null },
    { numero: 'ZZ1', etapa: 'VENDA PERDIDA', entrou_em: '2026-12-04T12:00:00Z', saiu_em: '2026-12-05T12:00:00Z', entrou_por: 'ZZ BKO B', texto: 'x', vp_categoria: 'Restrição de Crédito' },
    { numero: 'ZZ1', etapa: 'NEGOCIACAO', entrou_em: '2026-12-05T12:00:00Z', saiu_em: null, entrou_por: 'ZZ CONS', texto: null, vp_categoria: null },
    { numero: 'ZZ2', etapa: 'VENDA PERDIDA', entrou_em: '2026-12-06T12:00:00Z', saiu_em: null, entrou_por: 'ZZ BKO C', texto: 'Cliente desistiu', vp_categoria: null },
  ];
  // fora de ordem de propósito: o resumo ordena pela entrada
  const m = movExportMontar(ps.slice().reverse());
  const r1 = m.resumo.ZZ1, r2 = m.resumo.ZZ2;
  eq(r1['Vezes devolvido'], 2, 'conta as duas devoluções');
  eq(r1['Devolvido por'], 'ZZ BKO B', 'quem devolveu por último');
  eq(r1['Motivo da devolução'], 'Doc ilegível', 'motivo da última devolução');
  eq(r1['Último devolvido em'], '03/12/2026 11:10', 'data/hora em SP');
  eq(r1['Motivo da VP'], 'Restrição de Crédito', 'categoria da VP');
  eq(r1['Saiu da VP'], 'Sim, voltou para NEGOCIACAO', 'voltou da VP');
  assert(/^NEGOCIACAO 01\\/12 → DEVOLVIDO 02\\/12/.test(r1['Histórico de etapas']), 'histórico em ordem');
  eq(r2['Vezes devolvido'], 0, 'sem devolução');
  eq(r2['Motivo da VP'], 'Cliente desistiu', 'sem categoria usa o texto');
  eq(r2['Saiu da VP'], '', 'continua perdido');
  eq(m.linhas.length, 6, 'uma linha por passagem');
  eq(m.linhas[0].Pedido, 'ZZ1', 'aba começa pelo pedido');
  assert(/ainda nela/.test(m.linhas.find(l => l.Pedido === 'ZZ2')['Tempo na etapa']), 'passagem aberta');
  eq(m.abaCols, Object.keys(m.linhas[0]), 'ordem das colunas da aba = chaves da linha');

  // juntar nas linhas do painel: pedido sem movimentação (ou fora do escopo) sai em branco
  const j = movExportJuntar([{ Pedido: 'ZZ1' }, { Pedido: 'ZZ9' }], 'Pedido', m);
  eq(j[0]['Vezes devolvido'], 2, 'junta na linha');
  eq(j[1]['Vezes devolvido'], '', 'pedido sem movimentação em branco');
  eq(movExportJuntar([{ Pedido: 'ZZ1' }], 'Pedido', null), [{ Pedido: 'ZZ1' }], 'sem mov a linha não muda');
  eq(movExportAba(null), [], 'sem mov não cria aba');

  // lote: 1.200 pedidos → 3 chamadas de até 500, sem repetidos
  window.__rpcRespostas.pedidos_movimentacoes_lote = (a) => ({ data: a.p_numeros[0] === 'ZZ1' ? ps : [], error: null });
  const nums = ['ZZ1', 'ZZ1', ' ', null].concat(Array.from({ length: 1200 }, (_, i) => 'N' + i));
  const lote = await movExportLote(nums);
  const ch = window.__rpcCalls.filter(c => c.nome === 'pedidos_movimentacoes_lote');
  eq(ch.length, 3, 'três chamadas');
  eq(ch.map(c => c.args.p_numeros.length), [500, 500, 201], 'tamanho dos lotes');
  eq(lote.resumo.ZZ1['Vezes devolvido'], 2, 'resumo do lote');

  // erro na RPC: devolve null (a planilha sai sem as colunas)
  window.__rpcRespostas.pedidos_movimentacoes_lote = () => ({ data: null, error: { message: 'sem permissão' } });
  eq(await movExportLote(['ZZ1']), null, 'erro devolve null');

  // §193: número do pedido (aqui, numa linha do Fechamento) abre a gaveta "Linha do tempo do pedido"
  window.__rpcRespostas.pedido_linha_do_tempo = () => ({ data: { cabecalho: null, passagens: [], anotacoes: [], pode_decidir: false }, error: null });
  document.body.insertAdjacentHTML('beforeend', '<table id="zzTab"><tbody>' + linhaFechamentoHtml({ numero_pedido: 'ZZ1', valor: 0 }) + '</tbody></table>');
  const lk = document.querySelector('#zzTab a[data-mp-pedido="ZZ1"]');
  assert(!!lk, 'Fechamento: pedido vira link');
  lk.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await espera(30);
  assert(document.getElementById('mpFicha').classList.contains('aberta'), 'clique abre a gaveta');
  eq(window.__rpcCalls.filter(c => c.nome === 'pedido_linha_do_tempo').at(-1).args, { p_numero: 'ZZ1' }, 'busca a linha do tempo do pedido');
  fim();
`);
