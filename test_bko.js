// Testa a aba BKO (§200). DADOS FICTÍCIOS (repo público).
const fs = require('fs');
{ // <div> balanceadas na seção nova (27/10 duas sobrando tiraram as abas do lugar)
  const t = fs.readFileSync('_template.html', 'utf8');
  const ini = t.indexOf('<section class="panel" id="panel-bko">'), fimSec = t.indexOf('</section>', ini);
  const sec = ini < 0 ? '' : t.slice(ini, fimSec);
  const ab = (sec.match(/<div\b/g) || []).length, fe = (sec.match(/<\/div>/g) || []).length;
  if(ini < 0 || ab !== fe){ console.error('FALHOU: panel-bko ausente ou divs desbalanceadas', ini, ab, fe); process.exit(1); }
}
require('./renovacao_test_harness.js').rodar(`
  const L = (o) => Object.assign({ item_id: 1, pedido: '1', etapa: 'ENTREGA (NEOCRM)', situacao: 'aberta', ddd: '11', telefone: '11900000001', data_portabilidade: '2026-12-03T03:00:00+00:00' }, o);
  const C = (o) => Object.assign({ cnpj: '00000000000100', usuario_id: 1, cliente: 'Zz Um', usuario: 'Zza', total: 1, abertas: 1, portadas: 0, encerradas: 0, etapa: 'sem_resposta', reenvios: 0, observacao: null, primeiro_cadastro: '2026-12-01T03:00:00+00:00', linhas: [L({})] }, o);
  const quadro = [
    C({}),
    C({ cnpj: '00000000000200', cliente: 'Zz Dois', etapa: 'confirmou', linhas: [L({ item_id: 2, telefone: '11900000002', situacao: 'portada' }), L({ item_id: 3, telefone: '11900000003' })] }),
    C({ cnpj: '00000000000300', cliente: 'Zz Tres', etapa: 'aguardando_sms', observacao: 'Importado da planilha BKO · Rota de entrega', linhas: [L({ item_id: 4, telefone: '11900000004' })] }),
    C({ cnpj: '00000000000400', cliente: 'Zz Quatro', etapa: 'aguardando_sms', linhas: [L({ item_id: 5, telefone: '900000005', ddd: '19' })] }) ];
  const claro = [{ msisdn: '19900000005', status_ea: 'Autenticação rejeitada EA', motivo_recusa: 'CNPJS DIFERENTES', id_cotacao: 'Q1' }];
  window.__rpcRespostas.portabilidade_quadro = () => ({ data: quadro, error: null });
  window.__rpcRespostas.bko_portab_claro = () => ({ data: claro, error: null });
  window.__rpcRespostas.portabilidade_registrar = (a) => ({ data: { etapa: a.p_etapa, reenvios: 0, observacao: null, motivo: a.p_motivo || null }, error: null });

  // permissão (Review Focus 5)
  currentUser = { id: 'u-c', nome: 'Zzc', role: 'consultor', operacao: 'apex' }; rnAplicarPermissao();
  eq(document.getElementById('tabBtnBko').style.display, 'none', 'consultor não vê BKO');
  currentUser = { id: 'u-s', nome: 'Zzs', role: 'supervisor', operacao: 'campinas' }; rnAplicarPermissao();
  eq(document.getElementById('tabBtnBko').style.display, 'none', 'supervisor de Campinas não vê');
  currentUser = { id: 'u-adm', nome: 'Zzadm', role: 'admin', operacao: 'apex' }; rnAplicarPermissao();
  eq(document.getElementById('tabBtnBko').style.display, 'inline-block', 'admin vê BKO');

  // regra pura: uma linha por número; Claro manda no SMS (Review Focus 1: DDD separado casa pelos 11 dígitos)
  const rows = bkPortabLinhas(quadro, claro);
  eq(rows.map(r => [r.razao, r.sms, r.status]), [
    ['Zz Dois', 'RESPONDIDO SMS', 'PORTADO'], ['Zz Dois', 'RESPONDIDO SMS', 'ANDAMENTO'],
    ['Zz Quatro', 'SEM RESPOSTA DO SMS', 'CNPJ DIFERENTES'],
    ['Zz Tres', 'ROTA ENTREGA', 'ANDAMENTO'],
    ['Zz Um', 'SEM RESPOSTA DO SMS', 'ANDAMENTO']], 'linhas no padrão da planilha');
  eq(rows.find(r => r.razao === 'Zz Quatro').cotacao, 'Q1', 'cotação vem da Claro');
  eq(bkPortabTotais(rows).map(x => x.slice(0, 2)), [['PORTADOS', '20,00%'], ['TOTAL GERAL LINHAS', 5], ['Total PORTADO', 1], ['Total ANDAMENTO', 3], ['SEM RESPOSTA DO SMS', 2], ['EM ROTA DE ENTREGA', 1], ['CNPJ DIFERENTES', 1], ['PORTABILIDADE CANCELADA', 0]], 'quadro de totais');

  // tela
  document.getElementById('tabBtnBko').click(); await espera(60);
  assert(document.getElementById('panel-bko').classList.contains('active'), 'abre a aba');
  eq(document.querySelectorAll('#bkPortab tbody tr').length, 5, 'tabela com uma linha por número');
  assert(document.querySelector('#bkPortab .bkChips').textContent.includes('20,00%'), 'totais no topo, em cartões');
  // cartão de total filtra a tabela; clicar de novo limpa
  document.querySelector('#bkPortab [data-bk-chip="SEM RESPOSTA DO SMS"]').click();
  eq(document.querySelectorAll('#bkPortab tbody tr').length, 2, 'cartão SEM RESPOSTA filtra');
  assert(document.querySelector('#bkPortab [data-bk-chip="SEM RESPOSTA DO SMS"]').classList.contains('active'), 'cartão fica marcado');
  document.querySelector('#bkPortab [data-bk-chip="SEM RESPOSTA DO SMS"]').click();
  eq(document.querySelectorAll('#bkPortab tbody tr').length, 5, 'clicar de novo limpa o filtro');
  eq([...document.querySelectorAll('#bkPortab [data-bk-sms]')].map(s => s.dataset.bkSms), ['00000000000200|1', '00000000000100|1'], 'select só onde não há Claro, rota ou portado');
  const sel = () => document.querySelector('#bkPortab [data-bk-sms="00000000000100|1"]');
  sel().value = 'confirmou'; sel().dispatchEvent(new window.Event('change', { bubbles: true })); await espera(40);
  const a = window.__rpcCalls.filter(c => c.nome === 'portabilidade_registrar').pop().args;
  eq([a.p_cnpj, a.p_usuario, a.p_etapa], ['00000000000100', 1, 'confirmou'], 'grava pela RPC da §169');
  eq(sel().value, 'confirmou', 'tabela redesenhada com a etapa nova');
  // CANCELADO abre a ficha da §169 (motivo obrigatório) e, sem salvar, volta
  const nReg = window.__rpcCalls.filter(c => c.nome === 'portabilidade_registrar').length;
  sel().value = 'desistiu'; sel().dispatchEvent(new window.Event('change', { bubbles: true })); await espera(60);
  assert(document.getElementById('pbFicha') && document.getElementById('pbFEtapa').value === 'desistiu', 'abre a ficha em Desistiu');
  eq(window.__rpcCalls.filter(c => c.nome === 'portabilidade_registrar').length, nReg, 'não grava sem motivo');
  fecharOverlay(document.getElementById('pbFicha')); await espera(20);
  eq(sel().value, 'confirmou', 'select volta ao valor salvo');
  // busca
  const bu = document.getElementById('bkBusca'); bu.value = '0005'; bu.dispatchEvent(new window.Event('input', { bubbles: true }));
  eq(document.querySelectorAll('#bkPortab tbody tr').length, 1, 'busca por número');
  bu.value = ''; bu.dispatchEvent(new window.Event('input', { bubbles: true }));
  // erro na Claro não derruba a tabela
  window.__rpcRespostas.bko_portab_claro = () => ({ data: null, error: { message: 'sem permissão' } });
  await bkCarregarPortab(); eq(document.querySelectorAll('#bkPortab tbody tr').length, 5, 'sem Claro, segue com a §169');
  window.__rpcRespostas.bko_portab_claro = () => ({ data: claro, error: null });
  // páginas de 25
  const muitas = C({ cnpj: '00000000000990', cliente: 'Zz Muitos', etapa: 'sem_resposta', linhas: Array.from({ length: 55 }, (_, k) => L({ item_id: 100 + k, telefone: '119' + String(10000000 + k) })) });
  window.__rpcRespostas.portabilidade_quadro = () => ({ data: quadro.concat([muitas]), error: null });
  await bkCarregarPortab();
  eq(document.querySelectorAll('#bkPortab tbody tr').length, 25, 'mostra 25 por página');
  assert(document.querySelector('#bkPortab .bkPag').textContent.includes('Mostrando 1–25 de 60'), 'diz o que está mostrando');
  document.querySelector('#bkPortab [data-bk-pag="3"]').click();
  eq(document.querySelectorAll('#bkPortab tbody tr').length, 10, 'última página com o resto');
  bu.value = 'zz um'; bu.dispatchEvent(new window.Event('input', { bubbles: true }));
  eq(document.querySelectorAll('#bkPortab tbody tr').length, 1, 'busca volta para a página 1');
  bu.value = ''; bu.dispatchEvent(new window.Event('input', { bubbles: true }));
  window.__rpcRespostas.portabilidade_quadro = () => ({ data: quadro, error: null });
  await bkCarregarPortab();
  // Ver Kanban
  document.getElementById('bkVerKanban').click(); await espera(40);
  assert(document.getElementById('panel-portabilidade').classList.contains('active'), 'Ver Kanban abre a Portabilidade');

  // ===== Esteira =====
  window.__rpcRespostas.bko_esteira = () => ({ data: [
    { id: null, numero_pedido: '80000001', razao: 'Zz Cap', cnpj: '00000000000500', linhas: 2, esteira: 'ENTREGA', regiao: null, regiao_sugerida: 'capital', cotacao: null, status_esteira: null },
    { id: 7, numero_pedido: '80000002', razao: 'Zz Int', cnpj: '00000000000600', linhas: 1, esteira: 'PORTABILIDADE EM ANDAMENTO', regiao: 'interior', regiao_sugerida: 'interior', cotacao: 'Q9', status_esteira: 'ANDAMENTO' },
    { id: 8, numero_pedido: null, razao: 'Zz Manual', cnpj: '00000000000700', linhas: 3, esteira: 'ENTREGA', regiao: 'capital', regiao_sugerida: null, cotacao: null, status_esteira: 'NOVO' } ], error: null });
  window.__rpcRespostas.bko_salvar = (a) => ({ data: Object.assign({ id: a.p_id || 99, numero_pedido: a.p_numero_pedido }, a.p_campos), error: null });
  document.getElementById('tabBtnBko').click(); document.querySelector('[data-bk-aba="esteira"]').click(); await espera(60);
  const vis = () => [...document.querySelectorAll('#bkEsteira tbody tr[data-bk-k]')].map(tr => tr.dataset.bkK);
  const tab = (t) => { document.querySelector('#bkEsteira [data-bk-regiao="' + t + '"]').click(); return vis(); };
  eq(vis(), ['|80000001'], 'abre em Sem região quando há pendente');
  assert(document.querySelector('#bkEsteira [data-bk-regiao="sem"]').textContent.includes('(1)'), 'aba mostra a contagem');
  eq([tab('capital'), tab('interior'), tab('sem')], [['8|'], ['7|80000002'], ['|80000001']], 'uma tabela, regiões em abas');
  tab('capital'); assert(document.querySelector('#bkEsteira .bkChips').textContent.includes('Total novo'), 'totais da região no topo'); tab('sem');
  assert(document.querySelector('#bkEsteira [data-bk-k="|80000001"] [data-bk-campo="regiao"] option[value=""]').textContent.includes('sugerido: Capital'), 'mostra a sugestão sem gravar');
  const rg = document.querySelector('#bkEsteira [data-bk-k="|80000001"] [data-bk-campo="regiao"]'); rg.value = 'capital'; rg.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(40);
  const sv = window.__rpcCalls.filter(c => c.nome === 'bko_salvar').pop().args;
  eq([sv.p_id, sv.p_numero_pedido, sv.p_campos], [null, '80000001', { regiao: 'capital' }], 'salva a região pelo pedido');
  assert(!document.querySelector('#bkEsteira [data-bk-regiao="sem"]'), 'sem pendentes, a aba Sem região some');
  eq(tab('capital').length, 2, 'linha vai para CAPITAL');
  tab('interior');
  // Review Focus 4: erro ao salvar volta o valor e avisa
  window.__rpcRespostas.bko_salvar = () => ({ data: null, error: { message: 'violates check constraint' } });
  const st = () => document.querySelector('#bkEsteira [data-bk-k="7|80000002"] [data-bk-campo="status_esteira"]');
  st().value = 'PORTADO'; st().dispatchEvent(new window.Event('change', { bubbles: true })); await espera(40);
  eq(st().value, 'ANDAMENTO', 'erro ao salvar volta o valor antigo');
  // lançar à mão
  window.__rpcRespostas.bko_salvar = (a) => ({ data: Object.assign({ id: 100, numero_pedido: null }, a.p_campos), error: null });
  document.getElementById('bkLancar').click(); await espera(20);
  const n0 = window.__rpcCalls.length; document.querySelector('#bkEsteira [data-bk-novo-salvar]').click(); await espera(20);
  eq(window.__rpcCalls.length, n0, 'sem razão e região não salva');
  document.getElementById('bkNRazao').value = 'Zz Nova'; document.getElementById('bkNRegiao').value = 'interior'; document.getElementById('bkNLinhas').value = '2';
  document.querySelector('#bkEsteira [data-bk-novo-salvar]').click(); await espera(40);
  eq(window.__rpcCalls.filter(c => c.nome === 'bko_salvar').pop().args.p_campos, { razao: 'Zz Nova', cnpj: '', linhas: '2', esteira: '', regiao: 'interior' }, 'lança item manual');
  eq(vis().length, 2, 'item manual aparece em INTERIOR');

  // ===== Devolvidos =====
  window.__rpcRespostas.bko_devolvidos = () => ({ data: [
    { id: null, numero_pedido: '80000010', razao: 'Zz Dev', cnpj: '00000000000800', radar: null, setor: null, status_devolvido: null, motivos: null, dias: 2, devolvido_agora: true },
    { id: 11, numero_pedido: '80000011', razao: 'Zz Reab', cnpj: '00000000000900', radar: '1234567', setor: 'REABERTO', status_devolvido: 'REABERTO', motivos: 'Zz falta documento', dias: 5, devolvido_agora: false } ], error: null });
  window.__rpcRespostas.bko_salvar = (a) => ({ data: Object.assign({ id: a.p_id || 12, numero_pedido: a.p_numero_pedido }, a.p_campos), error: null });
  document.querySelector('[data-bk-aba="devolvidos"]').click(); await espera(60);
  eq(window.__rpcCalls.filter(c => c.nome === 'bko_devolvidos').pop().args.p_mes, pbMesAtual(), 'carrega o mês atual');
  eq(document.querySelectorAll('#bkDevolvidos tbody tr[data-bk-k]').length, 2, 'uma linha por pedido');
  const qd = document.querySelector('#bkDevolvidos .bkChips').textContent;
  assert(qd.includes('Total devolvidos geral') && qd.includes('Total reaberto'), 'totais de devolvidos no topo');
  document.querySelector('#bkDevolvidos [data-bk-chip="Total REABERTO"]').click();
  eq(document.querySelectorAll('#bkDevolvidos tbody tr[data-bk-k]').length, 1, 'cartão filtra os reabertos');
  document.querySelector('#bkDevolvidos [data-bk-chip="Total REABERTO"]').click();
  assert(!document.querySelector('#bkDevolvidos textarea') && document.querySelector('#bkDevolvidos [data-bk-motivo="11|80000011"]').textContent.includes('Zz falta documento'), 'motivo em uma linha, sem caixa de texto');
  document.querySelector('#bkDevolvidos [data-bk-motivo="|80000010"]').click();
  const mo = document.querySelector('#bkDevolvidos [data-bk-k="|80000010"] [data-bk-campo="motivos"]'); mo.value = 'Zz contrato social'; mo.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(40);
  eq(window.__rpcCalls.filter(c => c.nome === 'bko_salvar').pop().args, { p_id: null, p_numero_pedido: '80000010', p_campos: { motivos: 'Zz contrato social' } }, 'salva motivos pelo pedido');
  const bd = document.getElementById('bkBusca'); bd.value = 'reaberto'; bd.dispatchEvent(new window.Event('input', { bubbles: true }));
  eq(document.querySelectorAll('#bkDevolvidos tbody tr[data-bk-k]').length, 1, 'busca filtra pelo status');
  bd.value = ''; bd.dispatchEvent(new window.Event('input', { bubbles: true }));
  const ms = document.getElementById('bkMes'); ms.value = ms.options[1].value; ms.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(40);
  eq(window.__rpcCalls.filter(c => c.nome === 'bko_devolvidos').pop().args.p_mes, ms.options[1].value, 'troca de mês recarrega');

  // ===== Painel =====
  window.__rpcRespostas.bko_painel = () => ({ data: { portabilidade: [{ mes: '2026-11-01', linhas: 10, portadas: 4 }, { mes: '2026-12-01', linhas: 5, portadas: 1 }], vendas: { biometria: 5, chamados: 0, devolvidos: 3, credito: 0 } }, error: null });
  document.querySelector('[data-bk-aba="painel"]').click(); await espera(60);
  const p = document.getElementById('bkPainel').textContent;
  assert(p.includes('NOVEMBRO') && p.includes('40,00%') && p.includes('DEZEMBRO') && p.includes('20,00%'), 'portabilidade por mês com %');
  assert(p.includes('BIOMETRIA') && p.includes('CRÉDITO') && /8\\s*TOTAL/.test(p), 'bloco vendas com total');
  window.__rpcRespostas.bko_painel = () => ({ data: null, error: { message: 'sem permissão' } });
  await bkCarregarPainel(); assert(document.getElementById('bkPainel').textContent.includes('Você não tem acesso ao BKO'), 'erro de acesso');

  // ===== §211 planilha do BKO manda =====
  // regra pura: planilha vence a Claro no número; número fora da planilha segue a regra antiga
  const plan = [{ telefone: '19900000005', janela: '16/12/2026', status_sms: 'RESPONDIDO SMS', status: 'ANDAMENTO' }, { telefone: '11900000001', janela: '', status_sms: 'ROTA ENTREGA', status: '' }];
  const r208 = bkPortabLinhas(quadro, claro, plan);
  const q4 = r208.find(r => r.razao === 'Zz Quatro'), u1 = r208.find(r => r.razao === 'Zz Um');
  eq([q4.sms, q4.status, q4.janela, q4.cotacao, q4.editavel], ['RESPONDIDO SMS', 'ANDAMENTO', '16/12/2026', '', false], 'planilha vence a Claro');
  eq([u1.sms, u1.status, u1.janela, u1.editavel], ['ROTA ENTREGA', 'ANDAMENTO', '03/12/2026', false], 'status vazio na planilha mantém o calculado; janela vazia usa a do NEO');
  eq(bkPortabLinhas(quadro, claro, []), bkPortabLinhas(quadro, claro), 'planilha vazia = regra de antes');
  // tela: horário da leitura e erro
  window.__rpcRespostas.bko_planilha_info = () => ({ data: { atualizado_em: '14/12/2026 15:02', erro: null, port: plan }, error: null });
  document.querySelector('[data-bk-aba="portabilidade"]').click(); await espera(60);
  assert(document.getElementById('bkPlanilhaInfo').textContent.includes('atualizado às 15:02'), 'mostra o horário da planilha');
  assert(!document.querySelector('#bkPortab [data-bk-sms="00000000000100|1"]'), 'número da planilha sem select');
  window.__rpcRespostas.bko_planilha_info = () => ({ data: { atualizado_em: '14/12/2026 15:02', erro: '14/12/2026 15:04 — aba CAPITAL não encontrada', port: [] }, error: null });
  await bkCarregarPlanilha();
  assert(document.querySelector('#bkPlanilhaInfo .rnVencido').textContent.includes('aba CAPITAL não encontrada'), 'erro da leitura em destaque');
  // Esteira e Devolvidos: o que vem da planilha é texto, não campo
  window.__rpcRespostas.bko_esteira = () => ({ data: [
    { id: 7, numero_pedido: '80000002', razao: 'Zz Int', cnpj: '00000000000600', linhas: 1, esteira: 'ENTREGA', regiao: 'interior', cotacao: 'Q9', status_esteira: 'ANDAMENTO', planilha: true },
    { id: null, numero_pedido: null, razao: 'Zz Fora', cnpj: '00000000000610', linhas: 1, esteira: 'ENTREGA', regiao: 'interior', cotacao: null, status_esteira: 'NOVO', planilha: true } ], error: null });
  document.querySelector('[data-bk-aba="esteira"]').click(); await espera(60);
  eq(document.querySelectorAll('#bkEsteira tbody [data-bk-campo]').length, 0, 'esteira da planilha só leitura');
  assert(document.querySelector('#bkEsteira tbody').textContent.includes('Zz Fora'), 'linha da planilha sem pedido aparece');
  window.__rpcRespostas.bko_devolvidos = () => ({ data: [{ id: 11, numero_pedido: '80000011', razao: 'Zz Reab', cnpj: '00000000000900', radar: 'R1', setor: 'BOC', status_devolvido: 'DEVOLVIDO', motivos: 'Zz doc', dias: 1, planilha: true }], error: null });
  document.querySelector('[data-bk-aba="devolvidos"]').click(); await espera(60);
  eq(document.querySelectorAll('#bkDevolvidos tbody [data-bk-campo], #bkDevolvidos tbody [data-bk-motivo]').length, 0, 'devolvidos da planilha só leitura');
  assert(document.querySelector('#bkDevolvidos tbody').textContent.includes('Zz doc'), 'motivos da planilha aparecem');
  // Kanban: card da planilha não arrasta e a ficha trava a etapa
  window.__rpcRespostas.portabilidade_quadro = () => ({ data: [C({ planilha: true })], error: null });
  window.__rpcRespostas.portabilidade_historico_cliente = () => ({ data: [], error: null });
  await pbCarregar();
  const card = document.querySelector('[data-pb-card="00000000000100|1"]');
  eq([card.getAttribute('draggable'), card.textContent.includes('Planilha BKO')], ['false', true], 'card da planilha travado');
  await pbAbrirFicha('00000000000100|1'); await espera(20);
  assert(document.getElementById('pbFEtapa').disabled && document.querySelector('[data-pb-reenviei]'), 'ficha: etapa travada, reenvio livre');
  fecharOverlay(document.getElementById('pbFicha'));
  fim();
`);
