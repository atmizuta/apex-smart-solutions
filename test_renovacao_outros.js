// Testa a busca de cliente de OUTRO consultor na Renovação (somente leitura). DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const L = (o) => Object.assign({ razao_social: 'Zz', nome_adm: 'Zz Adm', linhas_voz: 2, apto: 'APTO', status: 1, na_base: true, consultor_id: 'u-a', cnpj_digits: '00000000000100' }, o);
  window.__tabelas.renovacao_carteira = [L({ id: 1, razao_social: 'Zz Meu Cliente' })];
  window.__tabelas.profiles = [{ id: 'u-a', nome: 'Zza', equipe: 'renovacao' }, { id: 'u-b', nome: 'Zzb', equipe: 'renovacao' }];
  window.__tabelas.propostas = [];
  window.__rpcRespostas.renovacao_buscar_outros = (a) => ({ data: a.p_busca.length < 3 ? [] : [
    { id: 1, razao_social: 'Zz Meu Cliente', cnpj_digits: '00000000000100', meu: true, consultor: 'Zza', linhas_voz: 2, status: 1 },
    { id: 9, razao_social: 'Zz Cliente do Outro', cnpj_digits: '00000000000900', meu: false, consultor: 'Zzb', linhas_voz: 5, status: 3, prox_acao: 'Ligar', observacoes: 'Zz pediu desconto', cidade: 'Zz Cidade' }], error: null });
  currentUser = { id: 'u-a', nome: 'Zza', role: 'consultor', operacao: 'apex', equipe: 'renovacao' };
  rnAplicarPermissao(); await rnCarregar(); rnRender();
  const bu = document.getElementById('rnKbBusca');
  bu.value = 'zz'; bu.dispatchEvent(new window.Event('input', { bubbles: true })); await espera(450);
  assert(document.getElementById('rnOutros').hidden, 'menos de 3 letras: não busca nos outros');
  bu.value = 'zz cli'; bu.dispatchEvent(new window.Event('input', { bubbles: true })); await espera(500);
  const box = document.getElementById('rnOutros');
  eq([box.hidden, box.querySelectorAll('[data-rn-outro]').length], [false, 1], 'aparece só o cliente do outro (o meu já está na lista)');
  assert(box.textContent.includes('Zz Cliente do Outro') && box.textContent.includes('Zzb') && box.textContent.includes('somente leitura'), 'mostra dono e aviso de somente leitura');
  box.querySelector('[data-rn-outro]').click();
  const fi = document.getElementById('rnOutroFicha');
  assert(fi.classList.contains('active') && fi.textContent.includes('Zz pediu desconto') && fi.textContent.includes('admin ou supervisor') && !fi.querySelector('input,select,textarea,button:not(.mClose)'), 'ficha só leitura, sem campos nem botões de ação');
  const n = window.__escritas.length; fecharOverlay(fi); eq(window.__escritas.length, n, 'nada foi gravado');
  // gestor não usa (já vê tudo)
  currentUser = { id: 'u-adm', nome: 'Zzadm', role: 'admin', operacao: 'apex' };
  bu.value = 'zz cli'; bu.dispatchEvent(new window.Event('input', { bubbles: true })); await espera(500);
  assert(document.getElementById('rnOutros').hidden, 'admin/supervisor não precisam da busca nos outros');
  fim();
`);
