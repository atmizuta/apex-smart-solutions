// Testa a aba Manual (REGRAS_NEGOCIO.md §195). Sem dados reais: só estrutura e busca.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('_template.html', 'utf8');
const htmlNoScript = html.replace(/<script>[\s\S]*?<\/script>/g, '');
const jsCode = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
let ok = 0, falhas = 0;
const t = (n, c) => { if(c){ ok++; } else { falhas++; console.log('FALHOU:', n); } };
const dom = new JSDOM(htmlNoScript, { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom; const d = window.document;
// estrutura
t('botão no menu', !!d.querySelector('#tabsNav button[data-tab="ajuda"]'));
t('botão visível para todos (sem display:none)', !/display:none/.test(d.querySelector('#tabBtnAjuda').getAttribute('style') || ''));
t('painel existe', !!d.getElementById('panel-ajuda'));
const secs = [...d.querySelectorAll('#panel-ajuda .ajSec')];
t('mínimo de seções', secs.length >= 10);
t('rotina diária aberta', secs[0].hasAttribute('open') && /Rotina diária/.test(secs[0].textContent));
['Manhã','Tarde','Fechamento','Pendências','Portabilidade','Pedidos Parados','Agenda','Biometria','Ranking','Aparelhos'].forEach(k => t('cobre ' + k, d.getElementById('panel-ajuda').textContent.includes(k)));
t('sem cor fixa em hex no painel', !/#[0-9a-fA-F]{3,6}\b/.test(d.getElementById('panel-ajuda').outerHTML));
t('sem alert()', !/alert\(/.test(d.getElementById('panel-ajuda').outerHTML));
// JS isolado (só as funções do manual)
const ini = jsCode.indexOf('const ajEstado'); const fim = jsCode.indexOf('/* ============ RENOVAÇÃO — §143');
t('bloco JS presente', ini > 0 && fim > ini);
window.eval(jsCode.slice(ini, fim));
const b = d.getElementById('ajBusca'); const vis = () => secs.filter(s => s.style.display !== 'none').length;
b.value = 'ranking'; b.dispatchEvent(new window.Event('input'));
t('busca filtra', vis() >= 1 && vis() < secs.length);
t('busca abre a seção', secs.filter(s => s.style.display !== 'none').every(s => s.open));
b.value = 'zzzxxqq'; b.dispatchEvent(new window.Event('input'));
t('nada encontrado', vis() === 0 && d.getElementById('ajVazio').style.display === '');
b.value = 'BIOMETRIA'; b.dispatchEvent(new window.Event('input'));
t('busca ignora maiúscula/acento', vis() >= 2);
b.value = ''; b.dispatchEvent(new window.Event('input'));
d.querySelector('[data-aj-pill="leads"]').click();
t('pílula filtra por grupo', vis() >= 1 && vis() < secs.length && secs.filter(s => s.style.display !== 'none').every(s => s.dataset.ajGrupo === 'leads'));
d.querySelector('[data-aj-pill=""]').click();
t('pílula Tudo restaura', vis() === secs.length);
console.log(`--- RESULTADO: ${ok} passaram, ${falhas} falharam ---`);
process.exit(falhas ? 1 : 0);
