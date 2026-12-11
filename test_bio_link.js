// test_bio_link.js — §194 link curto da biometria na aba Biometria (08/12/2026). Requer: npm i jsdom
const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('painel_clientes_apex.html', 'utf8');
const jsCode = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
const dom = new JSDOM(html.replace(/<script>[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
const chamadas = [];
let respostaCriar = { data: '11222333-k7p2xq9', error: null };
let respostaLista = { data: [], error: null };
window.supabase = { createClient: () => ({
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {} },
  from: () => ({ select: () => ({ order: () => ({ then: () => {} }) }) }),
  functions: { invoke: async () => ({ data: {}, error: null }) },
  rpc: async (nome, args) => { chamadas.push({ nome, args }); return nome === 'bio_link_criar' ? respostaCriar : nome === 'bio_links_lista' ? respostaLista : { data: null, error: null }; },
}) };
window.__chamadas = chamadas;
window.__setCriar = r => { respostaCriar = r; };
window.__setLista = r => { respostaLista = r; };
let copiado = null;
Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: t => { copiado = t; return Promise.resolve(); } } });
window.__copiado = () => copiado;
const t = `
window.__rodar = async function(){
  let ok = 0, fail = 0;
  const assert = (c, m) => { if(c) ok++; else { fail++; console.log('FALHOU:', m); } };
  const tick = () => new Promise(r => setTimeout(r, 0));
  const $ = id => document.getElementById(id);
  const disparar = (el, ev) => el.dispatchEvent(new window.Event(ev || 'input'));
  const criou = () => window.__chamadas.filter(c => c.nome === 'bio_link_criar').length;

  assert($('bioCnpj') && $('btnBioEncurtar') && $('bioCurtoBox') && $('bioCurtoErr'), 'campos novos existem');
  assert($('bioLegenda').value.indexOf('[clique em "Encurtar link" no topo da página]') >= 0, 'legenda inicial pede o link curto');
  assert(!/serasa/i.test($('bioLegenda').value), 'legenda sem Serasa');

  $('btnCopiarLegendaBio').click();
  assert($('bioLegendaErr').style.display === 'block' && /Encurtar link/.test($('bioLegendaErr').textContent), 'copiar sem link curto mostra erro');

  $('bioLegendaLink').value = 'javascript:alert(1)'; disparar($('bioLegendaLink'));
  $('btnBioEncurtar').click(); await tick();
  assert($('bioCurtoErr').style.display === 'block' && criou() === 0, 'link inválido não chama o banco');

  $('bioLegendaLink').value = 'https://biometria.exemplo.test/v/abc123'; disparar($('bioLegendaLink'));
  $('bioCnpj').value = '11.222.333/0001-80'; disparar($('bioCnpj'));
  $('btnBioEncurtar').click(); await tick();
  assert(/CNPJ inválido/.test($('bioCurtoErr').textContent) && criou() === 0, 'CNPJ inválido não chama o banco');

  $('bioCnpj').value = '11.222.333/0001-81'; disparar($('bioCnpj'));
  assert($('bioCurtoErr').style.display === 'none', 'corrigir o CNPJ apaga o aviso de erro antigo');
  $('bioNome').value = 'ADRIANO APARECIDO'; disparar($('bioNome'));
  $('btnBioEncurtar').click(); await tick(); await tick();
  const c = window.__chamadas.find(x => x.nome === 'bio_link_criar');
  assert(c && c.args.p_link === 'https://biometria.exemplo.test/v/abc123' && c.args.p_cnpj === '11222333000181' && c.args.p_nome === 'ADRIANO APARECIDO', 'chama bio_link_criar com link, CNPJ só dígitos e nome');
  assert($('bioCurtoErr').style.display === 'none' && $('bioCurtoBox').style.display === 'flex' && $('bioCurtoTxt').textContent === 'apexs.com.br/claro-empresas/11222333000181', 'mostra o link curto sem https');
  let leg = $('bioLegenda').value;
  assert(leg.indexOf('https://apexs.com.br/claro-empresas/11222333000181') >= 0 && leg.indexOf('biometria.exemplo.test') < 0 && !/serasa/i.test(leg) && leg.indexOf('Olá, Adriano!') === 0, 'legenda com link curto, sem o link original e sem Serasa');
  assert(/ambiente seguro de validação da Claro/.test(leg), 'frase nova da legenda');
  assert($('bioLegendaErr').style.display === 'none', 'encurtar apaga o aviso "clique em Encurtar link"');

  $('btnCopiarLegendaBio').click(); await tick();
  assert($('bioLegendaErr').style.display === 'none' && (window.__copiado() || '').indexOf('https://apexs.com.br/claro-empresas/11222333000181') >= 0, 'copia a legenda com o link curto');
  $('btnBioCopiarCurto').click(); await tick();
  assert(window.__copiado() === 'https://apexs.com.br/claro-empresas/11222333000181', 'Copiar link copia o link curto');

  disparar($('bioLegendaLink'), 'keyup');
  $('bioNome').value = 'Maria'; disparar($('bioNome'));
  assert($('bioCurtoBox').style.display === 'flex' && $('bioLegenda').value.indexOf('https://apexs.com.br/claro-empresas/11222333000181') >= 0, 'tecla sem mudança ou só o nome não apagam o link curto');
  $('bioCnpj').value = '11222333000181'; disparar($('bioCnpj'));
  assert($('bioCurtoBox').style.display === 'flex', 'mesmos dígitos do CNPJ (só formatação) não apagam');

  $('bioCnpj').value = ''; disparar($('bioCnpj'));
  assert($('bioCurtoBox').style.display === 'none' && $('bioLegenda').value.indexOf('claro-empresas/11222333') < 0, 'mudar o CNPJ apaga o link curto');

  // §203: o link do cliente é apexs.com.br/claro-empresas/<CNPJ>, então sem CNPJ não há link
  const antes = criou();
  $('btnBioEncurtar').click(); await tick(); await tick();
  assert(/Informe o CNPJ/.test($('bioCurtoErr').textContent) && $('bioCurtoErr').style.display === 'block' && criou() === antes, 'sem CNPJ: pede o CNPJ e não chama o banco');
  $('bioCnpj').value = '11222333000181'; disparar($('bioCnpj'));
  $('bioLegendaLink').value = 'https://biometria.exemplo.test/v/outro'; disparar($('bioLegendaLink'));
  assert($('bioCurtoBox').style.display === 'none', 'mudar o link apaga o link curto');

  let soltar; window.__setCriar(new Promise(r => { soltar = r; }));
  $('btnBioEncurtar').click(); await tick();
  assert($('btnBioEncurtar').disabled === true, 'botão travado enquanto espera');
  $('bioLegendaLink').value = 'https://biometria.exemplo.test/v/terceiro'; disparar($('bioLegendaLink'));
  soltar({ data: 'abcdefg', error: null }); await tick(); await tick();
  assert($('bioCurtoBox').style.display === 'none' && $('bioLegenda').value.indexOf('abcdefg') < 0 && $('btnBioEncurtar').disabled === false, 'resposta atrasada de outro link é descartada');

  window.__setCriar({ data: null, error: { message: 'falhou' } });
  $('btnBioEncurtar').click(); await tick(); await tick();
  assert($('bioCurtoErr').style.display === 'block' && $('bioCurtoBox').style.display === 'none' && $('btnBioEncurtar').disabled === false, 'erro do banco: mensagem e botão liberado');

  assert($('bioLinksLista') && $('btnBioLinksAtualizar'), 'card Links enviados existe');
  assert(window.__chamadas.some(x => x.nome === 'bio_links_lista'), 'recarrega a lista depois de encurtar');
  const agora = new Date('2026-12-08T15:00:00Z');
  const h = horas => new Date(agora.getTime() + horas * 3600000).toISOString();
  const lista = [
    { codigo: '45678912-r8t3qw5', nome_cliente: 'Pedro', cnpj: '45678912000100', criado_em: h(-20), expira_em: h(4), aberto_primeiro_em: h(-19), aberto_ultimo_em: h(-19), aberturas: 1, consultor: 'Caio' },
    { codigo: 'b4n8w2e', nome_cliente: 'Ana', cnpj: null, criado_em: h(-30), expira_em: h(-6), aberto_primeiro_em: null, aberto_ultimo_em: null, aberturas: 0, consultor: 'Luria' },
    { codigo: '98765432-a3b9mz6', nome_cliente: 'Maria <b>', cnpj: '98765432000198', criado_em: h(-3), expira_em: h(21), aberto_primeiro_em: null, aberto_ultimo_em: null, aberturas: 0, consultor: 'Caio' },
    { codigo: 'x7k2m9p', nome_cliente: 'Padaria', cnpj: null, criado_em: h(-5), expira_em: h(19), aberto_primeiro_em: null, aberto_ultimo_em: null, aberturas: 0, consultor: 'Caio' },
    { codigo: '11222333-k7p2xq9', nome_cliente: 'João', cnpj: '11222333000181', criado_em: h(-2), expira_em: h(22), aberto_primeiro_em: h(-1), aberto_ultimo_em: h(-0.5), aberturas: 2, consultor: 'Caio' },
  ];
  const div = document.createElement('div'); div.innerHTML = bioLinksRender(lista, agora, false);
  const linhas = [...div.querySelectorAll('tbody tr')].map(tr => tr.textContent);
  assert(linhas.length === 5, '5 linhas');
  assert(/Padaria/.test(linhas[0]) && /Maria/.test(linhas[1]), 'não abertos primeiro, o mais antigo no topo');
  assert(/João/.test(linhas[2]) && /Pedro/.test(linhas[3]) && /Ana/.test(linhas[4]), 'depois abertos (mais novo primeiro), depois vencidos');
  assert(/não abriu · vence em 19 h/.test(linhas[0]) && /abriu .*\\(2×\\)/.test(linhas[2]) && !/×/.test(linhas[3]) && /venceu sem abrir/.test(linhas[4]), 'textos de status');
  assert(/11\\.222\\.333/.test(linhas[2]) && linhas[2].indexOf('…/claro-empresas/11222333000181') >= 0 && linhas[0].indexOf('…/x7k2m9p') >= 0, 'CNPJ só a raiz; link novo com CNPJ, link antigo sem CNPJ pelo código');
  assert(div.innerHTML.indexOf('<b>') < 0 && /Maria <b>/.test(linhas[1]), 'nome escapado');
  assert(![...div.querySelectorAll('th')].some(th => th.textContent === 'Consultor'), 'consultor não vê coluna Consultor');
  const div2 = document.createElement('div'); div2.innerHTML = bioLinksRender(lista, agora, true);
  assert([...div2.querySelectorAll('th')].some(th => th.textContent === 'Consultor') && /Luria/.test(div2.textContent), 'gestor vê coluna Consultor');
  assert(/Nenhum link/.test(bioLinksRender([], agora, false)), 'lista vazia');
  window.__setLista({ data: null, error: { message: 'x' } }); await bioLinksCarregar();
  assert(/Não foi possível carregar/.test($('bioLinksLista').textContent), 'erro na lista não quebra a aba');
  window.__setLista({ data: lista, error: null }); $('btnBioLinksAtualizar').click(); await tick(); await tick();
  assert($('bioLinksLista').querySelectorAll('tbody tr').length === 5, 'Atualizar recarrega');
  return { ok, fail };
};
`;
(async () => {
  window.eval(jsCode + '\n' + t);
  await new Promise(r => setTimeout(r, 50));
  const { ok, fail } = await window.__rodar();
  console.log('RESULTADO: ' + ok + ' passaram, ' + fail + ' falharam');
  process.exit(fail ? 1 : 0); // §189 deixa setInterval no painel: sem exit o node não termina
})();
