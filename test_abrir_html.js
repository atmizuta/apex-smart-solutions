// test_abrir_html.js — §194 página do link curto (abrir.html, gerada pelo build_painel.py). Requer: npm i jsdom
const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('abrir.html', 'utf8');
let ok = 0, fail = 0;
const assert = (c, m) => { if(c) ok++; else { fail++; console.log('FALHOU:', m); } };
assert(!/__SUPABASE_[A-Z_]+__/.test(html) && /https:\/\/[a-z0-9]+\.supabase\.co/.test(html), 'build trocou os placeholders');
assert(/property="og:title" content="Claro Empresas/.test(html) && /property="og:image" content="https:\/\/apexsmart\.com\.br\/biometria_preview\.png/.test(html), 'tags OG da Claro');
assert(!/serasa/i.test(html), 'página sem Serasa');
assert(/name="robots" content="noindex"/.test(html), 'noindex');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const resp = (status, corpo) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(corpo) });
function montar(url){
  const dom = new JSDOM(html.replace(/<script>[\s\S]*?<\/script>/, ''), { runScripts: 'outside-only', url: url || 'https://apexsmart.com.br/11222333-k7p2xq9' });
  const chamadas = [];
  dom.window.fetch = (url, opts) => { chamadas.push({ url, opts }); return new Promise(() => {}); };
  dom.window.eval(script);
  return { w: dom.window, chamadas };
}
(async () => {
  const { w, chamadas } = montar();
  const $ = id => w.document.getElementById(id);
  await new Promise(r => setTimeout(r, 0));
  const corpo = chamadas[0] && JSON.parse(chamadas[0].opts.body);
  assert(chamadas.length === 1 && /\/rest\/v1\/rpc\/bio_abrir$/.test(chamadas[0].url) && corpo.p_codigo === '11222333-k7p2xq9' && chamadas[0].opts.headers.apikey && /^Bearer /.test(chamadas[0].opts.headers.Authorization), 'ao abrir chama bio_abrir com o código do endereço');
  // §203: link novo apexs.com.br/claro-empresas/<CNPJ> (com ou sem barra no fim) manda só os 14 dígitos
  for(const u of ['https://apexs.com.br/claro-empresas/11222333000181', 'https://apexs.com.br/claro-empresas/11222333000181/']){
    const n = montar(u); await new Promise(r => setTimeout(r, 0));
    assert(n.chamadas[0] && JSON.parse(n.chamadas[0].opts.body).p_codigo === '11222333000181', 'claro-empresas manda o CNPJ: ' + u);
  }
  assert(/^Abrindo/.test($('abTitulo').textContent) && !$('abSpin').hidden && $('abTentar').hidden, 'mostra Abrindo enquanto espera');

  let destino = null;
  let r = await w.abAbrir('11222333-k7p2xq9', () => resp(200, { status: 'ok', link: 'https://biometria.exemplo.test/v/abc' }), l => { destino = l; });
  assert(r === 'ok' && destino === 'https://biometria.exemplo.test/v/abc' && w.document.body.textContent.indexOf('biometria.exemplo.test') < 0, 'ok: redireciona sem escrever o link na tela');

  destino = null;
  r = await w.abAbrir('x', () => resp(200, { status: 'ok', link: 'javascript:alert(1)' }), l => { destino = l; });
  assert(r === 'nao_encontrado' && destino === null && /Link inválido/.test($('abTitulo').textContent), 'link que não é https não redireciona');

  r = await w.abAbrir('x', () => resp(200, { status: 'expirado' }), () => {});
  assert(r === 'expirado' && /expirou/.test($('abTitulo').textContent) && /24 horas/.test($('abTexto').textContent) && $('abTentar').hidden && $('abSpin').hidden, 'expirado');

  r = await w.abAbrir('x', () => resp(200, { status: 'nao_encontrado' }), () => {});
  assert(r === 'nao_encontrado' && /Link inválido/.test($('abTitulo').textContent) && $('abTentar').hidden, 'não encontrado');

  r = await w.abAbrir('x', () => resp(500, {}), () => {});
  assert(r === 'erro' && /Não foi possível abrir/.test($('abTitulo').textContent) && !$('abTentar').hidden, 'HTTP 500: tentar de novo');

  r = await w.abAbrir('x', () => Promise.reject(new Error('sem rede')), () => {});
  assert(r === 'erro' && !$('abTentar').hidden, 'sem rede: tentar de novo');

  $('abTentar').click();
  await new Promise(r2 => setTimeout(r2, 0));
  assert(chamadas.length === 2 && /^Abrindo/.test($('abTitulo').textContent) && $('abTentar').hidden, 'Tentar de novo chama de novo');

  console.log('RESULTADO: ' + ok + ' passaram, ' + fail + ' falharam');
  if(fail) process.exitCode = 1;
})();
