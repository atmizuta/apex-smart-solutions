// §219/§221: Chamados internos entre equipes (tipo na lista suspensa; Troca de chip com campos próprios). DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const avisos = []; mostrarAviso = (m, t) => avisos.push([t, m]);
  fetch = async (u) => ({ json: async () => (/01310100/.test(u) ? { logradouro: 'Avenida Zz', bairro: 'Bela Zz', localidade: 'São Paulo', uf: 'SP' } : { erro: true }) });
  const TIPOS = [
    { id: 1, nome: 'Troca de chip', destino: 'posvenda', campos: ['razao_social', 'cnpj', 'endereco', 'linha'], descricao_obrigatoria: false, ativo: true },
    { id: 2, nome: 'Dúvida / informação', destino: 'supervisao', campos: [], descricao_obrigatoria: true, ativo: true },
    { id: 3, nome: 'Zz inativo', destino: 'bko', campos: [], descricao_obrigatoria: true, ativo: false },
    { id: 4, nome: 'Zz equipe inativa', destino: 'zzvelha', campos: [], descricao_obrigatoria: true, ativo: true }];
  const EQUIPES = [{ codigo: 'vendas', nome: 'Vendas', regra: 'vendas', ativo: true }, { codigo: 'bko', nome: 'BKO', regra: null, ativo: true },
    { codigo: 'renovacao', nome: 'Renovação', regra: 'renovacao', ativo: true }, { codigo: 'supervisao', nome: 'Supervisão', regra: 'supervisao', ativo: true },
    { codigo: 'posvenda', nome: 'Pós-venda', regra: null, ativo: true }, { codigo: 'zzvelha', nome: 'Zz velha', regra: null, ativo: false }];
  let config = { minha_equipe: 'vendas', atendo: ['vendas'], gerir_tipos: false, tipos: TIPOS, equipes: EQUIPES };
  const ITENS = [
    { id: 7, tipo: 'Troca de chip', origem: 'vendas', destino: 'posvenda', solicitante: 'Zz Caio', atendente: null, status: 'aberto', atualizado_em: '2026-12-17T15:00:00Z',
      dados: { razao_social: 'ZZ TESTE LTDA', cnpj: '11222333000181', linha: '11999990000' }, descricao: '', nao_lido: true },
    { id: 5, tipo: 'Dúvida / informação', origem: 'vendas', destino: 'supervisao', solicitante: 'Zz Caio', atendente: 'Zz Adm', status: 'resolvido', atualizado_em: '2026-12-16T15:00:00Z',
      dados: {}, descricao: 'Zz pergunta', nao_lido: false }];
  window.__rpcRespostas.ch_config = () => ({ data: config, error: null });
  window.__rpcRespostas.ch_contagem = () => ({ data: { atender: config.gerir_tipos ? 1 : 0, meus: 1 }, error: null });
  window.__rpcRespostas.ch_equipe_salvar = () => ({ data: 'zznova', error: null });
  window.__rpcRespostas.ch_lista = () => ({ data: ITENS, error: null });
  window.__rpcRespostas.ch_abrir = () => ({ data: 42, error: null });
  window.__rpcRespostas.ch_responder = () => ({ data: null, error: null });
  window.__rpcRespostas.ch_tipo_salvar = () => ({ data: 9, error: null });
  window.__rpcRespostas.ch_detalhe = (a) => ({ data: { id: a.p_id, tipo: 'Troca de chip', origem: 'vendas', destino: 'posvenda', solicitante: 'Zz Caio', status: 'aberto', criado_em: '2026-12-17T15:00:00Z',
    dados: { razao_social: 'ZZ TESTE LTDA', cnpj: '11222333000181', linha: '11999990000', cep: '01310100', logradouro: 'Av Zz', numero: '10', cidade: 'São Paulo', uf: 'SP' },
    descricao: null, sou_solicitante: !config.gerir_tipos, atendo: config.gerir_tipos,
    mensagens: [{ autor: 'Zz Caio', meu: true, texto: 'Chamado aberto.', sistema: true, em: '2026-12-17T15:00:00Z' }, { autor: 'Zz Adm', meu: false, texto: '<b>oi</b>', sistema: false, em: '2026-12-17T15:05:00Z' }] }, error: null });
  const ultima = (n) => [...window.__rpcCalls].reverse().find(c => c.nome === n);

  // menu
  const btn = document.querySelector('#tabsNav button[data-tab="chamados"]');
  assert(!!btn && !/display:none/.test(btn.getAttribute('style') || ''), 'Chamados no menu, para todos');
  assert(!document.querySelector('[data-tab="trocachip"]'), 'aba Troca de chip (§218) saiu: virou tipo de chamado');
  assert(!/#[0-9a-fA-F]{3,6}\\b/.test(document.getElementById('panel-chamados').outerHTML), 'sem cor fixa em hex');

  // consultor
  currentUser = { id: 'u-c', nome: 'Zz Caio', role: 'consultor', operacao: 'apex' };
  chAplicarPermissao(); await espera(30);
  eq(document.getElementById('chBadgeMenu').textContent, '1', 'contador no menu: resposta nova');
  btn.click(); await espera(40);
  assert(document.getElementById('panel-chamados').classList.contains('active'), 'abre a tela');
  assert(document.querySelector('[data-ch-aba="atender"]').style.display !== 'none', 'consultor de vendas atende a equipe Vendas (regra)');
  eq(document.querySelector('[data-ch-aba="tipos"]').style.display, 'none', 'consultor não vê "Tipos"');
  eq(ultima('ch_lista').args, { p_escopo: 'meus' }, 'lista os meus');
  eq(document.querySelectorAll('#chTabela tbody tr.chLin').length, 1, 'filtro "Em aberto" esconde o resolvido');
  assert(document.querySelector('#chTabela tbody tr.chNovo'), 'chamado com novidade em destaque');
  assert(/ZZ TESTE LTDA/.test(document.querySelector('#chTabela tbody').textContent) && /11\\.222\\.333\\/0001-81/.test(document.querySelector('#chTabela tbody').textContent), 'resumo com razão social e CNPJ');
  document.querySelector('[data-ch-st="todos"]').click();
  eq(document.querySelectorAll('#chTabela tbody tr.chLin').length, 2, 'Todos mostra os dois');

  // novo chamado: lista suspensa só com tipos ativos, campos da troca de chip
  document.getElementById('chBtnNovo').click(); await espera(10);
  assert(document.getElementById('chOvNovo').classList.contains('active'), 'abre o formulário');
  eq([...document.querySelectorAll('#chTipo option')].map(o => o.textContent), ['Escolha...', 'Troca de chip', 'Dúvida / informação'], 'lista suspensa só com tipos ativos e de equipe ativa');
  assert(!document.getElementById('chOrigem') && !document.getElementById('chDestino'), 'quem abre não escolhe equipe');
  const tipo = document.getElementById('chTipo'); tipo.value = '1'; tipo.dispatchEvent(new window.Event('change'));
  eq(document.getElementById('chRota').textContent, 'Sua equipe: Vendas · vai para: Pós-venda', 'mostra equipe do perfil e destino do tipo');
  ['chFRazao', 'chFCnpj', 'chFCep', 'chFLogradouro', 'chFNumero', 'chFCidade', 'chFUf', 'chFLinha'].forEach(id => assert(document.getElementById(id), 'campo ' + id));
  eq(document.getElementById('chDescricaoLbl').textContent, 'Observação (opcional)', 'troca de chip: observação opcional');
  const pre = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
  pre('chFRazao', 'ZZ TESTE LTDA'); pre('chFCnpj', '11222333000100'); pre('chFLinha', '11999990000'); pre('chFCep', '01310100'); await espera(20);
  eq(document.getElementById('chFLinha').value, '(11) 99999-0000', 'máscara da linha');
  eq(document.getElementById('chFCep').value, '01310-100', 'máscara do CEP');
  eq([document.getElementById('chFLogradouro').value, document.getElementById('chFCidade').value, document.getElementById('chFUf').value], ['Avenida Zz', 'São Paulo', 'SP'], 'CEP preenche o endereço');
  pre('chFNumero', '10');
  document.getElementById('chFormNovo').dispatchEvent(new window.Event('submit', { cancelable: true })); await espera(20);
  eq(avisos.pop(), ['erro', 'CNPJ inválido.'], 'CNPJ inválido barrado no navegador');
  assert(!ultima('ch_abrir'), 'nada enviado com erro');
  pre('chFCnpj', '11222333000181');
  document.getElementById('chFormNovo').dispatchEvent(new window.Event('submit', { cancelable: true })); await espera(30);
  const ab = ultima('ch_abrir').args;
  eq(Object.keys(ab).sort(), ['p_dados', 'p_descricao', 'p_tipo'], 'não envia origem nem destino (o banco decide)');
  eq([ab.p_tipo, ab.p_dados.cnpj, ab.p_dados.linha, ab.p_dados.cep, ab.p_dados.uf], [1, '11222333000181', '11999990000', '01310100', 'SP'], 'envia ao banco só números');
  eq(avisos.pop(), ['ok', 'Chamado #42 aberto para Pós-venda.'], 'confirma o número do chamado');
  assert(!document.getElementById('chOvNovo').classList.contains('active') || document.getElementById('chOvNovo').classList.contains('apxClosing'), 'fecha o formulário');

  // dúvida exige descrição
  document.getElementById('chBtnNovo').click(); await espera(10);
  tipo.value = '2'; tipo.dispatchEvent(new window.Event('change'));
  eq(document.getElementById('chCampos').innerHTML, '', 'dúvida: sem campos extras');
  document.getElementById('chFormNovo').dispatchEvent(new window.Event('submit', { cancelable: true })); await espera(10);
  eq(avisos.pop(), ['erro', 'Descreva o chamado.'], 'dúvida sem descrição barrada');

  // detalhe do consultor: escapa HTML, pode cancelar, sem seletor de status
  document.querySelector('#chTabela tr[data-ch-id="7"]').click(); await espera(30);
  const corpo = document.getElementById('chDetCorpo');
  assert(/Av Zz, 10 - São Paulo\\/SP - CEP 01310-100/.test(corpo.textContent), 'endereço completo com CEP');
  assert(!corpo.querySelector('.chConversa b') && /<b>oi<\\/b>/.test(corpo.textContent), 'mensagem escapada');
  assert(!document.getElementById('chDetStatus') && corpo.querySelector('[data-ch-status="cancelado"]'), 'consultor: cancelar, sem mudar status');
  corpo.querySelector('[data-ch-status="cancelado"]').click(); await espera(30);
  eq(ultima('ch_responder').args, { p_id: 7, p_texto: null, p_status: 'cancelado' }, 'cancelar envia o status');

  // atendente (Anderson): Para atender, muda status com mensagem, cadastra tipo
  config = { minha_equipe: 'supervisao', atendo: ['bko', 'posvenda', 'renovacao', 'supervisao', 'vendas', 'zzvelha'], gerir_tipos: true, tipos: TIPOS, equipes: EQUIPES };
  currentUser = { id: 'u-a', nome: 'Zz Adm', role: 'admin', operacao: 'apex' };
  chAplicarPermissao(); await espera(30);
  eq(document.getElementById('chBadgeMenu').textContent, '2', 'contador soma atender + meus');
  chAbrir(); await espera(40);
  assert(document.querySelector('[data-ch-aba="atender"]').style.display !== 'none', 'atendente vê "Para atender"');
  document.querySelector('[data-ch-aba="atender"]').click(); await espera(30);
  eq(ultima('ch_lista').args, { p_escopo: 'atender' }, 'lista para atender');
  assert(/Vendas → Pós-venda/.test(document.querySelector('#chTabela tbody').textContent), 'mostra de onde para onde');
  document.querySelector('#chTabela tr[data-ch-id="7"]').click(); await espera(30);
  assert(document.getElementById('chDetStatus'), 'atendente muda a situação');
  document.getElementById('chDetStatus').value = 'resolvido'; document.getElementById('chDetTexto').value = 'Chip enviado';
  document.querySelector('[data-ch-enviar]').click(); await espera(30);
  eq(ultima('ch_responder').args, { p_id: 7, p_texto: 'Chip enviado', p_status: 'resolvido' }, 'resposta + situação juntas');

  document.querySelector('[data-ch-aba="tipos"]').click(); await espera(10);
  eq(document.querySelectorAll('#chTabTipos tbody tr').length, 4, 'admin vê todos os tipos, inclusive inativo');
  assert(/Troca de chip.*Pós-venda/.test(document.querySelector('#chTabTipos tbody').textContent), 'troca de chip vai para o Pós-venda');
  document.getElementById('chBtnNovoTipo').click();
  eq([...document.querySelectorAll('#chTpEquipe option')].map(o => o.value), ['', 'vendas', 'bko', 'renovacao', 'supervisao', 'posvenda'], 'destino só entre equipes ativas');
  document.getElementById('chTpNome').value = 'Zz Reset de linha';
  document.querySelector('#chTpCampos input[value="linha"]').checked = true;
  document.getElementById('chFormTipo').dispatchEvent(new window.Event('submit', { cancelable: true })); await espera(20);
  eq(avisos.pop(), ['erro', 'Escolha a equipe que recebe este tipo de chamado.'], 'tipo sem destino barrado');
  document.getElementById('chTpEquipe').value = 'posvenda';
  document.getElementById('chFormTipo').dispatchEvent(new window.Event('submit', { cancelable: true })); await espera(30);
  eq(ultima('ch_tipo_salvar').args.p, { id: null, nome: 'Zz Reset de linha', destino: 'posvenda', campos: ['linha'], descricao_obrigatoria: true, ativo: true }, 'salva tipo novo com destino');

  // equipes
  const tEq = document.querySelector('#chTabEquipes tbody').textContent;
  assert(/Pós-venda.*Sem membros: fila do atendimento geral/.test(tEq) && /Vendas.*Pela regra: consultores de vendas/.test(tEq), 'equipes mostram quem atende');
  document.querySelector('[data-ch-equipe="vendas"]').click();
  eq(document.getElementById('chEqAtivoLinha').style.display, 'none', 'equipe da regra não pode ser desativada');
  fecharOverlay(document.getElementById('chOvEquipe'));
  document.getElementById('chBtnNovaEquipe').click();
  document.getElementById('chEqNome').value = 'Zz Financeiro';
  document.getElementById('chFormEquipe').dispatchEvent(new window.Event('submit', { cancelable: true })); await espera(30);
  eq(ultima('ch_equipe_salvar').args.p, { codigo: null, nome: 'Zz Financeiro', ativo: true }, 'cria equipe nova');
  fim();
`);
