// Ferramentas > Aparelhos > Cores e códigos (§183): leitura do "Estoque de aparelhos diário", agrupamento, filtros e importação.
// Planilha FICTÍCIA montada aqui (a real fica fora do git). Códigos e nomes inventados.
require('./renovacao_test_harness.js').rodar(`
  const cab = ['Centro', 'Deposito', 'Cod Aparelho', 'Aparelho', 'Fisico', 'Reservada', 'Pré-Venda', 'Pré-Reserva', 'QTD Disponível'];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab,
    [1, 'X', 101, 'AP 5G APPLE IPHONE 17 256GB PRETO       ', 1, 0, 0, 0, 1],
    [1, 'X', 102, 'AP 5G APPLE IPHONE 17 256GB SALVIA IMP  ', 0, 0, 0, 0, 0],
    [1, 'X', 103, 'AP 5G APPLE IPHONE 18 PRO 512PRETO      ', 1, 0, 0, 0, 1],
    [1, 'X', 104, 'AP 5G APPLE IPHONE 17 PRO 1TB AZL INT   ', 1, 0, 0, 0, 1],
    [1, 'X', 105, 'AP 5G APPLE IPHONE17 PROMAX 256GB PRATA ', 1, 0, 0, 0, 1]]), 'Apple');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab,
    [1, 'X', 201, 'AP 5G SAMSUNG S916B S23 PL 5G 256GB VIO ', 1, 0, 0, 0, 1],
    [1, 'X', 202, 'AP 4G SAMSUNG A065M A06 128GB AZL ESC DS', 1, 0, 0, 0, 1],
    [1, 'X', 203, 'AP 5G SAMSUNG S916B S23 PL 5G 256GB PTO ', 1, 0, 0, 0, 1]]), 'Samsung');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab,
    [1, 'X', 301, 'ROTEADOR 5G ZTE G5TS BCO', 1, 0, 0, 0, 1],
    [1, 'X', 101, 'AP 5G APPLE IPHONE 17 256GB PRETO', 9, 0, 0, 0, 9]]), 'Din');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['ID', 'Razão Social', 'CNPJ', 'Cod. Aparelho'], [1, 'EMPRESA FICTICIA', '00.000.000/0000-00', 999]]), 'RESERVAS');
  const L = acParsearPlanilha(wb);
  eq(L.map(l => l.codigo).sort(), ['101', '102', '103', '104', '105', '201', '202', '203'], 'só celulares, sem repetir código, sem roteador nem reservas');
  eq(L.find(l => l.codigo === '105').modelo, 'IPHONE 17 PRO MAX', '"IPHONE17 PROMAX" vira "IPHONE 17 PRO MAX"');
  L.splice(L.findIndex(l => l.codigo === '105'), 1);   // o resto do teste conta 7 códigos
  const p = (c) => L.find(l => l.codigo === c);
  eq([p('101').marca, p('101').modelo, p('101').memoria, p('101').cor], ['Apple', 'IPHONE 17', '256GB', 'PRETO'], 'separa marca, modelo, memória e cor');
  eq([p('103').modelo, p('103').memoria, p('103').cor], ['IPHONE 18 PRO', '512GB', 'PRETO'], '"512PRETO" sem GB também separa');
  eq([p('104').memoria, acCorNome(p('104').cor)], ['1TB', 'Azul Intenso'], 'TB e siglas de cor');
  eq([p('201').modelo, acCorNome(p('201').cor)], ['S916B S23 PL 5G', 'Violeta'], '"5G" do modelo não confunde a memória');
  eq([p('202').cor, acCorNome(p('202').cor)], ['AZL ESC', 'Azul Escuro'], 'DS (dual chip) não é cor');
  eq(acCorNome(p('102').cor), 'Salvia (importado)', 'palavra longa em título e IMP marcado');
  eq(acAgrupar(L).map(g => g.modelo + ' ' + g.memoria + ':' + g.cores.length), ['IPHONE 17 256GB:2', 'IPHONE 17 PRO 1TB:1', 'IPHONE 18 PRO 512GB:1', 'A065M A06 128GB:1', 'S916B S23 PL 5G 256GB:2'], 'agrupa por modelo e memória');
  let falhou = ''; try{ acParsearPlanilha({ SheetNames: ['x'], Sheets: { x: XLSX.utils.aoa_to_sheet([['a']]) } }); }catch(e){ falhou = e.message; }
  assert(/Cod Aparelho/.test(falhou), 'planilha errada: mensagem clara');

  // tela
  window.__tabelas = window.__tabelas || {};
  window.__tabelas.aparelhos_cores = L.map(l => Object.assign({ importado_em: '2026-12-03T12:00:00Z' }, l));
  currentUser = { id: 'u1', nome: 'Consultor', role: 'consultor' };
  document.querySelector('[data-ap-sub="cores"]').click(); await espera(30);
  eq(document.getElementById('apSubPrecos').style.display, 'none', 'sub-aba Preços some');
  eq(document.getElementById('apSubCores').style.display, '', 'sub-aba Cores aparece');
  const lista = document.getElementById('acLista');
  eq(lista.querySelectorAll('tbody tr').length, 5, '5 modelos');
  eq(lista.querySelectorAll('.acCor').length, 7, '7 cores');
  assert(document.getElementById('acInfo').textContent.includes('7 códigos'), 'resumo com o total de códigos');
  eq(document.getElementById('acAdmin').style.display, 'none', 'consultor não vê o envio');
  document.querySelector('[data-ac-marca="Samsung"]').click(); await espera(10);
  eq(lista.querySelectorAll('tbody tr').length, 2, 'filtra por marca');
  document.querySelector('[data-ac-marca=""]').click();
  const b = document.getElementById('acBusca');
  b.value = 'preto'; b.dispatchEvent(new window.Event('input', { bubbles: true })); await espera(10);
  eq(lista.querySelectorAll('.acCor').length, 3, 'busca pelo nome da cor');
  b.value = '202'; b.dispatchEvent(new window.Event('input', { bubbles: true })); await espera(10);
  assert(lista.querySelectorAll('.acCor').length === 1 && lista.textContent.includes('Azul Escuro'), 'busca pelo código');
  assert(!/#[0-9a-fA-F]{6}/.test(document.getElementById('apSubCores').innerHTML), 'sem cor fixa em hex');
  document.querySelector('[data-ap-sub="precos"]').click(); await espera(10);
  eq(document.getElementById('apSubPrecos').style.display, '', 'volta para Preços');

  // supervisor importa
  currentUser = { id: 'u2', nome: 'Sup', role: 'supervisor' }; acRender();
  eq(document.getElementById('acAdmin').style.display, 'block', 'supervisor vê o envio');
  window.__rpcRespostas.aparelhos_cores_importar = () => ({ data: { codigos: 7 }, error: null });
  acEstado.pendente = L; document.getElementById('acPrevia').innerHTML = '<button id="acImportar">x</button>';
  await acImportar(); await espera(30);
  const call = window.__rpcCalls.find(x => x.nome === 'aparelhos_cores_importar');
  assert(call && call.args.p_linhas.length === 7 && call.args.p_linhas.every(l => !('cnpj' in l)), 'importar envia só o catálogo');
  fim();
`);
