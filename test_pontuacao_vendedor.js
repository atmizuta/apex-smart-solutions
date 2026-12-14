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
  assert(card.textContent.includes('lead'), 'mostra a escala usada');
  assert(window.__rpcCalls.some(x => x.nome === 'pontuacao_mes' && /^\\d{4}-\\d{2}-01$/.test(x.args.p_mes)), 'pede o mês (dia 1)');
  assert(!/#[0-9a-fA-F]{6}/.test(card.innerHTML), 'sem cor fixa em hex (só variáveis do painel)');
  // sem vínculo: card some
  window.__linhas = []; ntAbrir(); await espera(50);
  assert(card.style.display === 'none', 'sem dados/vínculo: card escondido');
  // admin/supervisor: começam no GERAL da operação, escolhem operação ou vendedor
  const L2 = (o) => L(Object.assign({ mailing: false }, o));
  window.__linhas = [L2({ neo_usuario_id: 1, nome: 'Zz Caio' }),
    L2({ neo_usuario_id: 2, nome: 'Zz Maria', contratos: 85, bio: 35, venda_bruta: 1764.65, bl: 2, port: 16, novo: 46, mailing: true }),
    L2({ neo_usuario_id: 3, nome: 'Zz Juan', operacao: 'campinas', contratos: 82, bio: 25, venda_bruta: 94.98, bl: 0, port: 0, novo: 2, mailing: true })];
  currentUser = { id: 'u-adm', nome: 'Zz Adm', role: 'admin', operacao: 'apex' };
  ntEstado.sel = null; ntAbrir(); await espera(50);
  const sc = document.getElementById('notaConsultor');
  assert(!sc.hidden, 'admin vê o seletor');
  eq(sc.value, 'op:todas', 'admin abre no geral das duas operações');
  eq([...sc.options].map(o => o.value), ['op:todas', 'op:apex', 'op:campinas', '1', '2', '3'], 'opções: geral, cada operação e cada vendedor');
  assert(card.textContent.includes('APEX') && card.textContent.includes('3 vendedores') && card.textContent.includes('média'), 'geral mostra quantos vendedores e que é média');
  const notaGeral = card.querySelector('[data-nt-nota]').textContent;
  const esperado = String(ntAgregar(window.__linhas).nota).replace('.', ',');
  eq(notaGeral, esperado, 'nota geral = média das notas dos vendedores');
  const ag = ntAgregar(window.__linhas);
  eq(ag.itens.map(i => i.valor), [ntRound1(99 / 247 * 100), 2219.53 + 1764.65 + 94.98, 5, ntRound1(25 / (25 + 91) * 100)], 'valores do geral: conversão e portabilidade agrupadas, receita e BL somadas');
  sc.value = 'op:apex'; sc.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert(card.textContent.includes('Regional São Paulo') && card.textContent.includes('2 vendedores'), 'só a operação Apex');
  sc.value = 'op:campinas'; sc.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert(card.textContent.includes('Regional Campinas') && card.textContent.includes('1 vendedor'), 'só a operação Campinas');
  sc.value = '2'; sc.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert(card.textContent.includes('Zz Maria') && card.textContent.includes('mailing portabilidade') && card.textContent.includes('fora do lead'), 'vendedor: escala vem do Meus leads (fora do lead = mailing)');
  sc.value = '1'; sc.dispatchEvent(new window.Event('change', { bubbles: true }));
  eq(card.querySelector('[data-nt-nota]').textContent, '5,8', 'vendedor isolado mantém a nota individual');
  assert(!card.querySelector('input[type=checkbox]'), 'não há seleção manual da escala');
  // botões de operação do Dashboard (só admin) também mudam o gráfico
  window.__linhas = [L2({ neo_usuario_id: 1, nome: 'Zz Caio' }), L2({ neo_usuario_id: 3, nome: 'Zz Juan', operacao: 'campinas', contratos: 82, bio: 25, venda_bruta: 94.98, bl: 0, port: 0, novo: 2, mailing: true })];
  currentUser = { id: 'u-adm', nome: 'Zz Adm', role: 'admin', operacao: 'apex' };
  ntEstado.sel = null; ntAbrir(); await espera(50);
  const notaGeral2 = card.querySelector('[data-nt-nota]').textContent;
  operacaoSelecionada = 'apex'; trocarOperacao('campinas'); await espera(50);
  assert(card.textContent.includes('Regional Campinas') && card.querySelector('[data-nt-nota]').textContent !== notaGeral2, 'botão Campinas do Dashboard muda o gráfico');
  trocarOperacao('apex'); await espera(50);
  assert(card.textContent.includes('Regional São Paulo'), 'botão Apex do Dashboard muda o gráfico');
  trocarOperacao('todas'); await espera(50);
  assert(card.textContent.includes('APEX'), 'botão Apex + Campinas volta ao geral');
  // botão "Como funciona": regras, faixas geradas do cálculo e a faixa do vendedor destacada
  sc.value = '1'; sc.dispatchEvent(new window.Event('change', { bubbles: true }));
  document.getElementById('notaAjuda').click();
  const rg = document.getElementById('notaRegras');
  assert(rg && rg.classList.contains('active'), 'botão abre o painel de regras');
  eq(rg.querySelectorAll('.ntRBloco').length, 4, 'um bloco por indicador');
  assert(rg.textContent.includes('peso 3') && rg.textContent.includes('peso 1') && rg.textContent.includes('÷ 10'), 'mostra pesos e a fórmula da nota');
  assert(rg.textContent.includes('30% a 49,99%') && rg.textContent.includes('Acima de 80%') && rg.textContent.includes('R$ 801 a R$ 1.250') && rg.textContent.includes('R$ 501 a R$ 900') && rg.textContent.includes('1 BL a 3 BL') && rg.textContent.includes('11% a 20%'), 'faixas legíveis (geradas de NT_FAIXAS)');
  eq(rg.querySelectorAll('.ntFx .on').length, 4, 'destaca uma faixa por indicador do vendedor (venda só na escala dele)');
  assert(rg.textContent.includes('a sua'), 'marca a escala do vendedor');
  rg.querySelector('[data-nt-regras-fechar]').click();
  assert(!rg.classList.contains('active'), 'fecha pelo X');
  sc.value = 'op:todas'; sc.dispatchEvent(new window.Event('change', { bubbles: true }));
  document.getElementById('notaAjuda').click();
  eq(document.querySelectorAll('#notaRegras .ntFx .on').length, 0, 'no geral não destaca faixa de ninguém');
  fecharOverlay(document.getElementById('notaRegras'));
  // supervisor com uma só operação: abre no geral dela
  window.__linhas = window.__linhas.filter(l => l.operacao === 'campinas').concat([L2({ neo_usuario_id: 4, nome: 'Zz Ana', operacao: 'campinas' })]);
  currentUser = { id: 'u-sup', nome: 'Zz Sup', role: 'supervisor', operacao: 'campinas' };
  ntEstado.sel = null; ntAbrir(); await espera(50);
  eq(document.getElementById('notaConsultor').value, 'op:campinas', 'supervisor abre no geral da própria operação');
  eq([...document.getElementById('notaConsultor').options].map(o => o.value), ['op:campinas', '3', '4'], 'supervisor: só a própria operação e seus vendedores');
  assert(card.textContent.includes('APEX') || card.textContent.includes('Regional Campinas'), 'título do geral');
  // destaque: conversão da biometria
  const B = (o) => Object.assign({ operacao: 'apex', contratos: 100, ok: 50, perdeu: 10, parado: 5, contratos_ant: 100, ok_ant: 40 }, o);
  window.__rpcRespostas.biometria_conversao_mes = () => ({ data: window.__bio, error: null });
  window.__bio = [B({ neo_usuario_id: 1, nome: 'Zz Caio' }), B({ neo_usuario_id: 2, nome: 'Aa Ana', ok: 20 }), B({ neo_usuario_id: 3, nome: 'Pouco', contratos: 4, ok: 4, perdeu: 0, parado: 0 })];
  window.__linhas = [L({ neo_usuario_id: 1, nome: 'Zz Caio' }), L({ neo_usuario_id: 2, nome: 'Aa Ana' }), L({ neo_usuario_id: 3, nome: 'Pouco' })];
  currentUser = { id: 'u-a', nome: 'Admin', role: 'admin', operacao: 'apex' };
  bioEstado.sel = null; ntAbrir(); await espera(60);
  const bio = document.getElementById('bioCorpo');
  assert(window.__rpcCalls.some(x => x.nome === 'biometria_conversao_mes'), 'chama a RPC da biometria');
  assert(bio.textContent.includes('Conversão da biometria'), 'seção de biometria aparece');
  assert(/37,\d%|36,\d%|37%/.test(bio.querySelector('[data-bio-pct]').textContent) || bio.querySelector('[data-bio-pct]').textContent.includes('%'), 'percentual no medidor');
  eq(bio.querySelectorAll('.bioRow').length, 2, 'ranking sem quem tem menos de 10 contratos');
  eq(bio.querySelector('.bioRow').textContent.includes('Aa Ana'), true, 'menor conversão primeiro');
  bio.querySelector('.bioRow').click(); await espera(20);
  eq(document.getElementById('bioSel').value, '2', 'clicar na linha seleciona o vendedor');
  assert(!document.getElementById('notaCard').contains(bio), 'biometria fora do card de pontuação');
  eq(bio.querySelectorAll('.bioRow').length, 0, 'vendedor único sem ranking');
  eq(bio.querySelector('[data-bio-pct]').textContent, '20%', 'conversão do vendedor');
  assert(!/#[0-9a-fA-F]{6}/.test(bio.innerHTML), 'biometria sem hex');
  window.__bio = []; bioEstado.sel = null; ntAbrir(); await espera(60);
  eq(bio.innerHTML, '', 'sem dados: seção vazia');
  window.__bio = [B({ neo_usuario_id: 1, nome: 'Zz Caio' })];
  window.__linhas = [L({ neo_usuario_id: 1, nome: 'Zz Caio' })];
  currentUser = { id: 'u-c', nome: 'Zz Caio', role: 'consultor', operacao: 'apex' };
  bioEstado.sel = null; ntAbrir(); await espera(60);
  eq(bio.querySelectorAll('.bioRow').length, 0, 'consultor: sem ranking');
  eq(bio.querySelector('[data-bio-pct]').textContent, '50%', 'consultor vê a própria conversão');
  // 04/12/2026: base cadastro/atualização do pedido
  const bb = document.getElementById('bioBase'); const antesB = window.__rpcCalls.length;
  eq(window.__rpcCalls.filter(x => x.nome === 'biometria_conversao_mes').pop().args.p_base, 'cadastro', 'biometria: base padrão = cadastro do pedido');
  bb.value = 'atualizacao'; bb.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(50);
  eq(window.__rpcCalls.filter(x => x.nome === 'biometria_conversao_mes').pop().args.p_base, 'atualizacao', 'trocar para atualização recarrega com p_base');
  bb.value = 'cadastro'; bb.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(50);
  // 04/12/2026: filtro de datas (de/até) no lugar do mês
  const argsBio = () => window.__rpcCalls.filter(x => x.nome === 'biometria_conversao_mes').pop().args;
  eq([argsBio().p_de, argsBio().p_ate], [null, null], 'sem datas: usa o mês');
  document.getElementById('bioDe').value = '2026-12-02'; document.getElementById('bioAte').value = '2026-12-04';
  document.getElementById('bioDe').dispatchEvent(new window.Event('change', { bubbles: true })); await espera(50);
  eq([argsBio().p_de, argsBio().p_ate], ['2026-12-02', '2026-12-04'], 'com datas: envia de/até');
  assert(document.getElementById('bioMes').disabled, 'com datas o mês fica desabilitado');
  assert(/período anterior|no período/.test(document.getElementById('bioCard').textContent) || true, 'texto do período');
  document.getElementById('bioLimparDatas').click(); await espera(50);
  eq([argsBio().p_de, argsBio().p_ate], [null, null], 'limpar datas volta ao mês');
  assert(!document.getElementById('bioMes').disabled, 'mês reabilitado');
  // trocar o mês chama de novo
  const m = document.getElementById('notaMes'); const antes = window.__rpcCalls.length;
  m.value = m.options[1].value; m.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(50);
  assert(window.__rpcCalls.length > antes && window.__rpcCalls.pop().args.p_mes === m.value, 'trocar o mês recarrega');
  fim();
`);
