// §189: sub-abas do Dashboard no topo (Pontuação e Biometria com aba própria) e Bruno/Silvana/Gabriel da Silva fora. DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const L = (o) => Object.assign({ operacao: 'apex', mailing: false, contratos: 80, bio: 39, port: 9, novo: 43, venda_bruta: 2219.53, bl: 3, ok: 30, perd: 2, parado: 5 }, o);
  window.__linhas = [L({ neo_usuario_id: 1, nome: 'Zz Caio' }), L({ neo_usuario_id: 103427, nome: 'Bruno' }), L({ neo_usuario_id: 103790, nome: 'Silvana' }), L({ neo_usuario_id: 103489, nome: 'Gabriel' })];
  window.__rpcRespostas.pontuacao_mes = () => ({ data: window.__linhas, error: null });
  window.__rpcRespostas.biometria_conversao_mes = () => ({ data: window.__linhas, error: null });
  currentUser = { id: 'u-adm', nome: 'Zz Adm', role: 'admin', operacao: 'apex' };
  ntEstado.sel = null; ntAbrir(); await espera(60);

  eq(ntEstado.linhas.map(l => l.neo_usuario_id), [1], 'pontuação: os três saem, fica o resto');
  eq(bioEstado.rows.map(l => l.neo_usuario_id), [1], 'biometria: os três saem, fica o resto');
  assert(foraDoDashboard('BRUNO GASQUES') && foraDoDashboard('Silvana Faria') && foraDoDashboard('GABRIEL DA SILVA GOMES'), 'fora do Dashboard e do Boletim pelo nome do NEO');
  eq(filtrarProducaoPedidos([{ usuario: 'BRUNO GASQUES' }, { usuario: 'SILVANA FARIA' }]).length, 2, 'continuam no Fechamento');

  const abas = () => [...document.querySelectorAll('#dashAbas [data-dash-aba]')].map(b => b.dataset.dashAba);
  const area = (k) => !document.querySelector('#panel-producao [data-dash-area="' + k + '"]').classList.contains('dashOculto');
  eq(abas().slice(0, 2), ['pontuacao', 'biometria'], 'Pontuação e Conversão da biometria são as primeiras abas');
  assert(abas().includes('if:overview'), 'sem iframe carregado, ainda tem a Visão Geral');
  eq(document.querySelector('#dashAbas .active').dataset.dashAba, 'pontuacao', 'abre na Pontuação');
  assert(area('pontuacao') && !area('biometria') && !area('producao'), 'só a área da Pontuação aparece');

  document.querySelector('#dashAbas [data-dash-aba="biometria"]').click();
  assert(!area('pontuacao') && area('biometria'), 'clicar na Biometria troca a área');
  document.querySelector('#dashAbas [data-dash-aba="if:overview"]').click();
  assert(area('producao') && !area('biometria'), 'Visão Geral mostra o Dashboard de Produção');
  window.__linhas = [L({ neo_usuario_id: 2, nome: 'Zz Maria' })]; ntAbrir(); await espera(60);
  eq(document.querySelector('#dashAbas .active').dataset.dashAba, 'if:overview', 'recarregar os cards não tira a aba escolhida');

  window.__linhas = []; dashAbas.escolhida = false; ntAbrir(); await espera(60);
  eq(abas(), ['if:overview'], 'sem pontuação nem biometria (sem vínculo), só as abas do Dashboard');
  fim();
`);
