// Pontuação do vendedor (gráfico circular na entrada do Dashboard): faixas, nota, escala lead/mailing, permissões. DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  // faixas (limites da regra do Anderson)
  eq([29.9, 30, 49.9, 50, 69.9, 70, 80, 80.1].map(v => ntPontos('bio', v, false)), [0, 4, 4, 6, 6, 8, 8, 10], 'biometria: <30=0, 30-49,99=4, 50-69,99=6, 70-80=8, >80=10');
  eq([0, 1, 3, 4, 5, 6, 7, 8].map(v => ntPontos('bl', v, false)), [0, 4, 4, 6, 6, 8, 8, 10], 'banda larga: 0=0, 1-3=4, 4-5=6, 6-7=8, >7=10');
  eq([10, 11, 20, 21, 40, 41, 60, 61].map(v => ntPontos('port', v, false)), [0, 4, 4, 6, 6, 8, 8, 10], 'portabilidade: 0-10=0, 11-20=4, 21-40=6, 41-60=8, >60=10');
  eq([500, 900, 1250, 1600, 2000, 2000.01, 801].map(v => ntPontos('venda', v, false)), [0, 4, 4, 6, 8, 10, 4], 'venda bruta (lead): <=800=0, 801-1250=4, 1251-1600=6, 1601-2000=8, >2000=10');
  eq([500, 501, 900, 901, 1100, 1101, 1600, 1601].map(v => ntPontos('venda', v, true)), [0, 4, 4, 6, 6, 8, 8, 10], 'venda bruta (mailing): <=500=0, 501-900=4, 901-1100=6, 1101-1600=8, >1600=10');
  // Caio em novembro (dados reais conferidos no banco): 39/80 biometria, R$ 2.219,53, 3 BL, 9 portab x 43 nova
  const caio = { neo_usuario_id: 1, nome: 'Zz Caio', mailing: false, contratos: 80, bio: 39, port: 9, novo: 43, venda_bruta: 2219.53, bl: 3 };
  const c = ntCalcular(caio);
  eq(c.itens.map(i => i.pontos), [4, 10, 4, 4], 'pontos por indicador do Caio');
  eq(c.nota, 5.8, 'nota = (4x3 + 10x3 + 4x3 + 4x1) / 10');
  eq(c.itens.map(i => i.valor), [48.8, 2219.53, 3, 17.3], 'valores: conversão e portabilidade por contrato');
  eq(ntCalcular(Object.assign({}, caio, { venda_bruta: 1564.68, mailing: true })).itens[1].pontos, 8, 'mesmo valor na escala mailing vale mais');
  eq(ntCalcular(Object.assign({}, caio, { venda_bruta: 1564.68 })).itens[1].pontos, 6, 'e na escala lead vale menos');
  eq(ntCalcular({ contratos: 0, bio: 0, port: 0, novo: 0, venda_bruta: 0, bl: 0 }).nota, 0, 'sem dados: nota 0, sem divisão por zero');
  eq(ntCalcular({ contratos: 10, bio: 10, port: 5, novo: 0, venda_bruta: 5000, bl: 9 }).nota, 10, 'tudo no máximo: nota 10');

  // tela: consultor vê só o dele; admin vê seletor e a escala
  const L = (o) => Object.assign({ operacao: 'apex', mailing: false, contratos: 80, bio: 39, port: 9, novo: 43, venda_bruta: 2219.53, bl: 3 }, o);
  window.__rpcRespostas.pontuacao_mes = (a) => ({ data: window.__linhas, error: null });
  window.__linhas = [L({ neo_usuario_id: 1, nome: 'Zz Caio' })];
  currentUser = { id: 'u-c', nome: 'Zz Caio', role: 'consultor', operacao: 'apex' };
  ntAbrir(); await espera(50);
  const card = document.getElementById('notaCard');
  assert(card.style.display === 'block', 'consultor com vínculo vê o card');
  eq(card.querySelector('[data-nt-nota]').textContent, '5,8', 'nota no centro do anel');
  eq(card.querySelectorAll('.ntCard').length, 4, 'quatro cartões, um por indicador');
  eq([...card.querySelectorAll('[data-nt-arco]')].length, 4, 'um arco de atingimento por indicador');
  assert(document.getElementById('notaConsultor').hidden, 'consultor não escolhe vendedor');
  assert(!card.querySelector('[data-nt-mailing]'), 'consultor não troca a escala');
  assert(card.textContent.includes('lead'), 'mostra a escala usada');
  assert(window.__rpcCalls.some(x => x.nome === 'pontuacao_mes' && /^\\d{4}-\\d{2}-01$/.test(x.args.p_mes)), 'pede o mês (dia 1)');
  assert(!/#[0-9a-fA-F]{6}/.test(card.innerHTML), 'sem cor fixa em hex (só variáveis do painel)');
  // sem vínculo: card some
  window.__linhas = []; ntAbrir(); await espera(50);
  assert(card.style.display === 'none', 'sem dados/vínculo: card escondido');
  // admin: vários vendedores + escala
  window.__linhas = [L({ neo_usuario_id: 1, nome: 'Zz Caio' }), L({ neo_usuario_id: 2, nome: 'Zz Maria', contratos: 85, bio: 35, venda_bruta: 1764.65, bl: 2, port: 16, novo: 46 })];
  currentUser = { id: 'u-adm', nome: 'Zz Adm', role: 'admin', operacao: 'apex' };
  ntAbrir(); await espera(50);
  const sc = document.getElementById('notaConsultor');
  assert(!sc.hidden && sc.options.length === 2, 'admin escolhe o vendedor');
  sc.value = '2'; sc.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert(card.textContent.includes('Zz Maria') && card.querySelector('[data-nt-nota]').textContent !== '5,8', 'troca para o vendedor escolhido');
  window.__rpcRespostas.pontuacao_mailing_definir = (a) => ({ data: { mailing: a.p_mailing }, error: null });
  const ck = card.querySelector('[data-nt-mailing]');
  ck.checked = true; ck.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(50);
  const rc = window.__rpcCalls.filter(x => x.nome === 'pontuacao_mailing_definir').pop();
  eq([rc.args.p_usuario, rc.args.p_mailing], [2, true], 'admin grava a escala de mailing do vendedor');
  assert(card.textContent.includes('mailing portabilidade'), 'tela passa a mostrar a escala de mailing');
  // supervisor vê, mas não troca a escala
  currentUser = { id: 'u-sup', nome: 'Zz Sup', role: 'supervisor', operacao: 'apex' }; ntRender();
  assert(!card.querySelector('[data-nt-mailing]'), 'supervisor não troca a escala');
  // trocar o mês chama de novo
  const m = document.getElementById('notaMes'); const antes = window.__rpcCalls.length;
  m.value = m.options[1].value; m.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(50);
  assert(window.__rpcCalls.length > antes && window.__rpcCalls.pop().args.p_mes === m.value, 'trocar o mês recarrega');
  fim();
`);
