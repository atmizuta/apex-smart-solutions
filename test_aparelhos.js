// Ferramentas > Aparelhos (§182): leitura da planilha "Tabela PME", filtros, 12x/24x e importação. Planilha FICTÍCIA montada aqui (a real fica fora do git).
require('./renovacao_test_harness.js').rodar(`
  const wb = XLSX.utils.book_new();
  const aoa = [[], ['', 'PLANOS DE VOZ'], ['', 'TABELA: NOVEMBRO 2026'], ['', 'VALIDA A PARTIR DE: 06/11/2026', '', '', '', '', '', '', '', '', '1. Nenhum aparelho abaixo de R$ 48,00'], ['', '', '', '', '', '', '', '', '', '', '', '* O preço BASE é o valor sem subsídio.'],
    [], [], [],
    ['', 'TABELA PME', '', '', '', '', '', '', '', '', 'TOTAL COMPARTILHADO', '', 'Híbrido', '', 'CLARO POS CLARO EMPRESAS RENOVAÇÃO', '', 'CLARO TOTAL\\n INDIVIDUAL'],
    [],
    ['', 'FABRICANTE', 'CÓDIGO', 'GERENCIAL', 'GAMA', 'TECNOLOGIA', 'TIPO', 'Alt', 'PREÇO BASE \\nCARTÃO', '', 'TOTAL COMPARTILHADO', '', '6GB', '25GB', '20GB', '40GB', '200GB5G'],
    ['', 'APPLE', '1;2', 'IPHONE 16 128GB', 'PREMIUM', '5G', 'ESIM', '#N/A', 5399, '', 5129.05, '', 5049, 4849, 4899, 4799, 4299],
    ['', 'SAMSUNG', '3', 'SSG GAL A06 5G 128GB', 'ENTRADA', '5G', 'DUAL', '#N/A', 799, '', 759.05, '', 699, 549, 649, 499, 199],
    ['', 'JOVI', '4', 'JOVI Y21 5G 256GB', 'ENTRADA', '5G', 'DUAL', '#N/A', 1699, '', 1614.05, '', 1549, 1399, 1499, 1349, 949],
    ['', '', '', '', '', '', '', '', '', '']];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Tabela de Preços');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['outra']]), 'SIMCARD');
  const r = apParsearPlanilha(wb);
  eq(r.linhas.length, 3, 'lê os 3 aparelhos');
  eq(r.info, { titulo: 'Novembro 2026', valida_desde: '06/11/2026', regras: ['1. Nenhum aparelho abaixo de R$ 48,00', '* O preço BASE é o valor sem subsídio.'] }, 'vigência e regras');
  eq(r.linhas.map(l => l.marca), ['Apple', 'Samsung', 'Jovi'], 'marcas em título');
  eq(apGrupos(r.linhas).map(g => g.nome + ':' + g.planos.join(',')), ['Híbrido:6GB,25GB', 'Claro Pós Claro Empresas Renovação:20GB,40GB', 'Claro Total Individual:200GB 5G'], 'grupos de plano pelo rótulo acima do cabeçalho');
  eq(r.linhas[0].compartilhado, 5129.05, 'total compartilhado');
  eq(apPrecoDe(r.linhas[0], 'Híbrido|25GB'), 4849, 'preço no plano');
  eq(apPrecoDe(r.linhas[0], 'base'), 5399, 'preço base');
  eq([apParcela(2999, 12), apParcela(2999, 24), apParcela(799, 12), apParcela(799, 24)], [249.92, 124.96, 66.58, 33.29], '12x e 24x = preço ÷ parcelas');
  let falhou = ''; try{ apParsearPlanilha({ SheetNames: ['x'], Sheets: { x: XLSX.utils.aoa_to_sheet([['a']]) } }); }catch(e){ falhou = e.message; }
  assert(/FABRICANTE/.test(falhou), 'planilha errada: mensagem clara');

  // tela
  window.__tabelas = window.__tabelas || {};
  window.__tabelas.aparelhos_tabela = r.linhas.map((l, i) => Object.assign({ ordem: i + 1 }, l));
  window.__tabelas.aparelhos_info = [Object.assign({ atualizado_em: '2026-12-03T12:00:00Z' }, r.info)];
  currentUser = { id: 'u1', nome: 'Consultor', role: 'consultor' };
  await apCarregar(); await espera(30);
  const lista = document.getElementById('apLista');
  eq(lista.querySelectorAll('tr.apLin').length, 3, 'lista os 3 aparelhos');
  assert(document.getElementById('apVigencia').textContent.includes('Novembro 2026') && document.getElementById('apVigencia').textContent.includes('06/11/2026'), 'mostra vigência da tabela');
  eq(document.getElementById('apAdmin').style.display, 'none', 'consultor não vê o envio de tabela');
  // plano 25GB híbrido: menor preço primeiro (Samsung 549)
  const sel = document.getElementById('apPlano'); sel.value = 'Híbrido|25GB'; sel.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(10);
  const l1 = lista.querySelector('tr.apLin');
  assert(l1.textContent.includes('A06') && /549,00/.test(l1.textContent), 'ordena do menor preço no plano escolhido');
  assert(/12x de\\s*R\\$\\s*45,75/.test(l1.textContent.replace(/\\u00a0/g, ' ')) && /24x de\\s*R\\$\\s*22,88/.test(l1.textContent.replace(/\\u00a0/g, ' ')), '549 = 12x R$ 45,75 e 24x R$ 22,88 (' + l1.textContent + ')');
  // marca + busca
  document.querySelector('[data-ap-marca="Apple"]').click(); await espera(10);
  eq(lista.querySelectorAll('tr.apLin').length, 1, 'filtra por marca');
  document.querySelector('[data-ap-marca=""]').click();
  const b = document.getElementById('apBusca'); b.value = 'y21'; b.dispatchEvent(new window.Event('input', { bubbles: true })); await espera(10);
  eq(lista.querySelectorAll('tr.apLin').length, 1, 'busca por modelo (sem acento/caixa)');
  // detalhe com todos os planos
  lista.querySelector('tr.apLin').click(); await espera(10);
  assert(lista.querySelector('.apDet') && lista.querySelector('.apDet').textContent.includes('200GB 5G') && lista.querySelector('.apDet').textContent.includes('Abaixo de 6GB'), 'clicar abre todos os planos com 12x/24x');
  assert(!/#[0-9a-fA-F]{6}/.test(document.getElementById('panel-aparelhos').innerHTML), 'sem cor fixa em hex');
  // supervisor/admin veem o envio; consultor sem tabela vê aviso
  currentUser = { id: 'u2', nome: 'Sup', role: 'supervisor' }; apRender();
  eq(document.getElementById('apAdmin').style.display, 'block', 'supervisor vê o envio de tabela');
  currentUser = { id: 'u3', nome: 'Adm', role: 'admin' }; apRender();
  eq(document.getElementById('apAdmin').style.display, 'block', 'admin vê o envio de tabela');
  // importar chama a RPC com os aparelhos lidos
  window.__rpcRespostas.aparelhos_importar = () => ({ data: { modelos: 3 }, error: null });
  apEstado.pendente = r; document.getElementById('apPrevia').innerHTML = '<button id="apImportar">x</button>';
  await apImportar(); await espera(30);
  const call = window.__rpcCalls.find(x => x.nome === 'aparelhos_importar');
  assert(call && call.args.p_linhas.length === 3 && call.args.p_info.titulo === 'Novembro 2026', 'importar envia as linhas e a vigência');
  fim();
`);
