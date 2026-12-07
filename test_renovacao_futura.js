// Testa a Base futura da Renovação: classificação do motivo, divisão por consultor e a aba. DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const D = (o) => Object.assign({ 'APTO RENOVAÇÃO': 'NÃO APTO', 'FOI OU É CLIENTE FIXA?': 'NÃO TEM FIXA', 'HP CABEADO': 'HP CABEADO', 'HP LIVRE VENDA': 'SIM' }, o);
  eq(rnFuturaMotivo(D({ 'APTO RENOVAÇÃO': 'INATIVO' })), 'Inativo', 'motivo: inativo');
  eq(rnFuturaMotivo(D({ 'FOI OU É CLIENTE FIXA?': 'TEM FIXA' })), 'Já tem fixa', 'motivo: já tem fixa');
  eq(rnFuturaMotivo(D({ 'HP CABEADO': 'HP NÃO CABEADO/ FORA RSI / CNPJ INATIVO' })), 'Sem cabeamento', 'motivo: sem cabeamento');
  eq(rnFuturaMotivo(D({ 'HP LIVRE VENDA': 'NÃO' })), 'Cabeado, sem HP livre para venda', 'motivo: sem HP livre');
  eq(rnFuturaMotivo(D({})), 'Outros', 'motivo: outros');
  eq(rnFuturaMotivo(D({ 'APTO RENOVAÇÃO': 'INATIVO', 'FOI OU É CLIENTE FIXA?': 'TEM FIXA' })), 'Inativo', 'inativo vale mais que tem fixa');
  // candidatos: só quem não existe e não é apto
  const L = (c, apto, lv, dados) => ({ cnpj_digits: c, apto, linhas_voz: lv, dados_claro: dados || D({}) });
  const linhas = [L('00000000000001', 'APTO', 5), L('00000000000002', 'NÃO APTO', 4), L('00000000000003', 'NÃO APTO', 3), L('00000000000004', 'INATIVO', 0, D({ 'APTO RENOVAÇÃO': 'INATIVO' })), L('00000000000005', 'NÃO APTO', 9), L('00000000000006', 'NÃO APTO', 2)];
  const cands = rnFuturaCandidatos(linhas, [{ cnpj_digits: '00000000000003' }]);
  eq(cands.map(x => x.cnpj_digits), ['00000000000002', '00000000000004', '00000000000005', '00000000000006'], 'candidatos: fora apto e fora quem já existe');
  const div = rnFuturaDividir(cands, ['A', 'B']);
  const soma = (id) => div.filter(x => x.consultor_id === id).reduce((t, x) => t + x.linhas_voz, 0);
  eq([div.filter(x => x.consultor_id === 'A').length, div.filter(x => x.consultor_id === 'B').length, soma('A'), soma('B')], [1, 2, 9, 6], 'maior cliente vai primeiro; os outros vão para quem tem menos linhas');
  eq(div.find(x => x.cnpj_digits === '00000000000004').consultor_id, null, 'inativo fica sem consultor');
  eq(div.find(x => x.cnpj_digits === '00000000000002').motivo_fora, 'Outros', 'motivo gravado');
  // aba Base futura
  window.__tabelas.renovacao_carteira = [{ id: 1, cnpj_digits: '00000000000100', razao_social: 'Zz Ativo', linhas_voz: 2, apto: 'APTO', status: 1, na_base: true, consultor_id: 'u-a' }];
  window.__tabelas.profiles = [{ id: 'u-a', nome: 'Zza', equipe: 'renovacao' }, { id: 'u-b', nome: 'Zzb', equipe: 'renovacao' }];
  window.__tabelas.propostas = [];
  currentUser = { id: 'u-adm', nome: 'Zzadm', role: 'admin', operacao: 'apex' };
  const F = (id, nome, t, lv, motivo, cons, extra) => Object.assign({ id, cnpj_digits: '1000000000' + String(1000 + id), razao_social: nome, linhas_voz: lv, tempo_contrato_voz: t, motivo_fora: motivo, consultor_id: cons, cidade: 'Zz Cidade', telefone: '11999990000', email: 'zz@zz.com' }, extra || {});
  rnFutEstado.itens = [F(1, 'Zz Quase', 14, 3, 'Já tem fixa', 'u-a'), F(2, 'Zz Longe', 3, 8, 'Sem cabeamento', 'u-b'), F(3, 'Zz Passou', 20, 2, 'Já tem fixa', 'u-a'), F(4, 'Zz Inativo', 0, 0, 'Inativo', null), F(5, 'Zz Meio', 8, 5, 'Cabeado, sem HP livre para venda', 'u-b')];
  rnFutEstado.carregado = true; rnEstado.nomes = { 'u-a': 'Zza', 'u-b': 'Zzb' };
  eq([rnFutFalta(rnFutEstado.itens[0]), rnFutFalta(rnFutEstado.itens[2]), rnFutFaixa(2), rnFutFaixa(13)], [2, 0, '1a3', '13'], 'faltam para 16 meses e faixa');
  rnTrocarAba('futura'); await espera(30);
  const nomes = () => [...document.querySelectorAll('#rnFutura tbody tr')].map(tr => tr.cells[0].textContent.split('1000')[0].trim());
  eq(nomes(), ['Zz Passou', 'Zz Quase', 'Zz Meio', 'Zz Longe'], 'ordem: quem fica apto antes; inativo escondido');
  assert(document.getElementById('rnFutura').textContent.includes('2 meses') && document.getElementById('rnFutura').textContent.includes('16+ meses'), 'mostra faltam e 16+');
  const muda = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new window.Event('change', { bubbles: true })); };
  muda('rnFutMotivo', 'Já tem fixa'); eq(nomes(), ['Zz Passou', 'Zz Quase'], 'filtra por motivo'); muda('rnFutMotivo', '');
  muda('rnFutFaixa', '4a6'); eq(nomes(), ['Nenhum cliente.'], 'faixa 4 a 6 sem ninguém'); muda('rnFutFaixa', '13'); eq(nomes(), ['Zz Longe'], 'faixa mais de 12 meses'); muda('rnFutFaixa', '7a12'); eq(nomes(), ['Zz Meio'], 'faixa 7 a 12 meses (faltam 8)'); muda('rnFutFaixa', '');
  muda('rnFutConsultor', 'u-b'); eq(nomes(), ['Zz Meio', 'Zz Longe'], 'filtra por consultor'); muda('rnFutConsultor', '');
  document.getElementById('rnFutInativos').checked = true; muda('rnFutInativos', ''); eq(nomes().includes('Zz Inativo'), true, 'mostrar inativos');
  // consultor vê só a aba, sem coluna de consultor
  currentUser = { id: 'u-a', nome: 'Zza', role: 'consultor', operacao: 'apex', equipe: 'renovacao' };
  rnFutEstado.f = { busca: '', motivo: '', consultor: '', faixa: '', inativos: false }; rnFuturaRender();
  assert(!document.querySelector('#rnFutura thead').textContent.includes('Consultor') && !document.getElementById('rnFutConsultor'), 'consultor não vê coluna nem filtro de consultor');
  // busca
  const bu = document.getElementById('rnFutBusca'); bu.value = 'meio'; bu.dispatchEvent(new window.Event('input', { bubbles: true })); eq(nomes(), ['Zz Meio'], 'busca por nome');
  // excel
  let saida = null; XLSX.writeFile = (wb, n) => { saida = { wb, n }; };
  document.querySelector('[data-rn-fut-excel]').click(); const ex = XLSX.utils.sheet_to_json(saida.wb.Sheets['Base futura']);
  eq([saida.n, ex.length, ex[0]['Faltam p/ 16 meses']], ['base_futura_renovacao.xlsx', 1, 8], 'exporta o filtro atual');
  currentUser = { id: 'u-adm', nome: 'Zzadm', role: 'admin', operacao: 'apex' }; rnFutEstado.f = { busca: '', motivo: '', consultor: '', faixa: '', inativos: false };
  // admin: levar ao funil quem tem 16+ meses (simula, mostra antes/depois e só aplica ao confirmar)
  rnEstado.lista = [{ id: 1, na_base: true, consultor_id: 'u-a' }, { id: 2, na_base: true, consultor_id: 'u-b' }]; rnEstado.perfis = [{ id: 'u-a', nome: 'Zza' }, { id: 'u-b', nome: 'Zzb' }];
  rnFuturaRender();
  assert(document.getElementById('rnFutura').textContent.includes('1 cliente já tem 16+ meses') || document.getElementById('rnFutura').textContent.includes('já tem 16+ meses'), 'aviso de quem já tem 16+ meses (o inativo não conta)');
  const chamadasP = []; window.__rpcRespostas.renovacao_promover_futura = (a) => { chamadasP.push(a); return { data: { candidatos: 2, aplicado: !!a.p_aplicar, antes: [{ consultor: 'u-a', clientes: 1, linhas: 2 }, { consultor: 'u-b', clientes: 1, linhas: 2 }], depois: [{ consultor: 'u-a', clientes: 2, linhas: 4 }, { consultor: 'u-b', clientes: 2, linhas: 4 }] }, error: null }; };
  document.querySelector('[data-rn-fut-promover]').click(); await espera(30);
  eq([chamadasP.length, chamadasP[0].p_aplicar, chamadasP[0].p_consultores], [1, false, ['u-a', 'u-b']], 'simula primeiro, com quem tem carteira');
  assert(document.getElementById('rnFutura').textContent.includes('1 → 2') && !!document.querySelector('[data-rn-fut-promover-ok]'), 'mostra antes e depois e pede confirmação');
  document.querySelector('[data-rn-fut-promover-ok]').click(); await espera(60);
  eq([chamadasP.length, chamadasP[1].p_aplicar], [2, true], 'confirmar aplica');
  // importador: bloco aparece só para base da Claro e para quem ainda não está na carteira
  const html = rnFuturaImportHtml({ formato: 'base', linhas }, [{ cnpj_digits: '00000000000003', na_base: true, consultor_id: 'u-a' }], [{ id: 'u-a', nome: 'Zza', equipe: 'renovacao' }, { id: 'u-b', nome: 'Zzb', equipe: 'renovacao' }]);
  assert(html.includes('Guardar 4 como Base futura') && html.includes('16 meses de base') && /value="u-a" checked/.test(html) && !/value="u-b" checked/.test(html), 'bloco de importação: candidatos, 16 meses e consultores com carteira marcados');
  eq(rnFuturaImportHtml({ formato: 'consolidada', linhas }, [], []), '', 'carteira consolidada não oferece base futura');
  // importação em lotes
  const chamadas = []; window.__rpcRespostas.renovacao_importar_futura = (a) => { chamadas.push(a.p_linhas.length); return { data: { novos: a.p_linhas.length }, error: null }; };
  document.body.insertAdjacentHTML('beforeend', '<div id="zzf"><input type="checkbox" data-rn-fut-cons value="u-a" checked><input type="checkbox" data-rn-fut-cons value="u-b" checked><button data-rn-futura-importar>Guardar</button></div>');
  rnEstado.futuraImp = { cands: Array.from({ length: 230 }, (_, i) => L('2' + String(i).padStart(13, '0'), 'NÃO APTO', 2)) };
  document.querySelector('#zzf [data-rn-futura-importar]').click(); await espera(80);
  eq(chamadas, [100, 100, 30], 'envia em lotes de 100');
  fim();
`);
