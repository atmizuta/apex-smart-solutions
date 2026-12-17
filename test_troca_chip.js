// §218: aba Troca de chip — Google Forms de solicitação incorporado por iframe. Sem dados reais (link fictício).
require('./renovacao_test_harness.js').rodar(`
  const btn = document.querySelector('#tabsNav button[data-tab="trocachip"]');
  assert(!!btn, 'botão Troca de chip no menu');
  assert(!/display:none/.test(btn.getAttribute('style') || ''), 'visível para todos os perfis');
  eq(btn.querySelector('.sbLabel').textContent, 'Troca de chip', 'rótulo do menu');
  let g = btn.previousElementSibling; while(g && !g.classList.contains('navGroupLabel')) g = g.previousElementSibling;
  eq(g && g.textContent, 'Pedidos', 'fica no grupo Pedidos');
  const painel = document.getElementById('panel-trocachip');
  assert(!!painel, 'painel existe');
  ['Razão social', 'CNPJ', 'CEP', 'Número da linha'].forEach(k => assert(painel.textContent.includes(k), 'orienta: ' + k));
  assert(!/#[0-9a-fA-F]{3,6}\\b/.test(painel.outerHTML), 'sem cor fixa em hex');
  eq(TROCA_CHIP_FORM_URL, '', 'link ainda vazio no repositório (o Anderson cola depois)');

  // link: aceita endereço, <iframe> inteiro ou forms.gle; recusa o que não é Google Forms
  const base = 'https://docs.google.com/forms/d/e/1FAIpQLSfTESTE/viewform';
  eq(tcLinkFormulario(base), base + '?embedded=true', 'endereço puro ganha embedded=true');
  eq(tcLinkFormulario(base + '?usp=sf_link'), base + '?usp=sf_link&embedded=true', 'mantém parâmetros');
  eq(tcLinkFormulario('<iframe src="' + base + '?embedded=true" width="640" height="1200" frameborder="0">Carregando…</iframe>'), base + '?embedded=true', 'código <iframe> inteiro');
  eq(tcLinkFormulario('https://forms.gle/AbC123'), 'https://forms.gle/AbC123', 'link curto');
  eq(tcLinkFormulario('https://exemplo.com/form'), '', 'recusa outro site');
  eq(tcLinkFormulario('javascript:alert(1)'), '', 'recusa javascript:');

  // sem link: aviso, sem iframe
  btn.click(); await espera();
  assert(painel.classList.contains('active'), 'clicar no menu abre o painel');
  assert(document.getElementById('tcVazio').style.display !== 'none', 'sem link: mostra o aviso');
  assert(!painel.querySelector('iframe'), 'sem link: nenhum iframe');

  // com link: iframe e botão de nova aba
  tcAbrir(base);
  const fr = painel.querySelector('iframe');
  assert(fr && fr.src === base + '?embedded=true', 'iframe com o formulário incorporado');
  eq(document.getElementById('tcVazio').style.display, 'none', 'com link: aviso some');
  eq(document.getElementById('tcAbrirNovaAba').href, base, 'nova aba abre o formulário sem embedded');
  tcAbrir(base);
  eq(painel.querySelectorAll('iframe').length, 1, 'reabrir a aba não recarrega o formulário');
  fim();
`);
