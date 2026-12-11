'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PALETA = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];

const S = {
  cfg: {}, vendedores: [], categorias: [], formas: [], sugestoes: [],
  data: '', vendas: [], excluidas: [], caixa: { fundo: 0, conferido: {}, obs: '' },
  form: { vendedor_id: null, forma_id: null, categoria_id: null },
  editId: null, horaManual: false, verLixeira: false,
  zoom: Number(localStorage.getItem('zoomNota')) || 1,
  graf: { periodo: 'dia', grupo: 'categoria', tipo: 'pizza' },
};

// ------------------------------------------------------------------ utilidades
// identifica esta tela, para não recarregar com as próprias alterações
const CLIENTE = Math.random().toString(36).slice(2) + Date.now().toString(36);
async function api(metodo, url, corpo) {
  const r = await fetch('/api/' + url, {
    method: metodo,
    headers: Object.assign({ 'X-Noax-Cliente': CLIENTE }, corpo ? { 'Content-Type': 'application/json' } : {}),
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`);
  return j;
}

function toast(msg, tipo = 'ok', acao) {
  const t = document.createElement('div');
  t.className = 'toast ' + tipo;
  t.innerHTML = `<span>${esc(msg)}</span>`;
  if (acao) {
    const b = document.createElement('button');
    b.textContent = acao.texto;
    b.onclick = () => { t.remove(); acao.fn(); };
    t.appendChild(b);
  }
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), acao ? 8000 : tipo === 'erro' ? 6000 : 3000);
}

const hojeISO = () => Nota.isoDe(new Date());
function somaDias(iso, n) { const [y, m, d] = iso.split('-').map(Number); return Nota.isoDe(new Date(y, m - 1, d + n)); }
const horaAgora = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const mapa = lista => Object.fromEntries(lista.map(x => [x.id, x]));
const mapas = () => ({ vend: mapa(S.vendedores), cat: mapa(S.categorias), forma: mapa(S.formas) });

/** "35" | "35,5" | "1.234,56" | "35.50" -> centavos (ou null) */
function lerValor(txt) {
  let s = String(txt || '').replace(/[R$\s]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1 || /\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d*\.?\d*$/.test(s)) return null;
  const n = Math.round(parseFloat(s) * 100);
  return Number.isFinite(n) ? n : null;
}
const valorCampo = c => (c ? Nota.numBR(c) : '');

// ------------------------------------------------------------------ início
// ---------- escala geral da tela (salva no navegador)
function aplicarEscala(v) {
  v = Number(v) || 1;
  document.documentElement.style.zoom = v;
  localStorage.setItem('escalaTela', v);
  const sel = document.getElementById('cfgEscala');
  if (sel) sel.value = String(v);
}
aplicarEscala(localStorage.getItem('escalaTela') || 1);

async function iniciar() {
  const selEscala = document.getElementById('cfgEscala');
  if (selEscala) { selEscala.value = String(Number(localStorage.getItem('escalaTela') || 1)); selEscala.onchange = () => aplicarEscala(selEscala.value); }
  try {
    const b = await api('GET', 'bootstrap');
    Object.assign(S, { cfg: b.config, vendedores: b.vendedores, categorias: b.categorias, formas: b.formas, sugestoes: b.sugestoes });
    S.rev = b.rev;
    $('#pastaDados').textContent = b.pasta_dados;
    $('#versao').textContent = b.versao;
    S.remoto = !!b.remoto;
    document.body.classList.toggle('remoto', S.remoto);
  } catch (e) {
    if (/autorizado/i.test(e.message) && window.NoaxApp) { window.NoaxApp.desparear(); return; }
    document.body.innerHTML = `<div style="padding:40px">Não foi possível conectar ao sistema. Abra o programa novamente.<br><small>${esc(e.message)}</small></div>`;
    return;
  }
  S.data = hojeISO();
  const ultimo = Number(localStorage.getItem('ultimoVendedor'));
  if (S.vendedores.some(v => v.id === ultimo && v.ativo)) S.form.vendedor_id = ultimo;
  $('#expDe').value = S.data.slice(0, 8) + '01';
  $('#expAte').value = S.data;
  montarMarca();
  ligarEventos();
  if (!S.remoto) carregarCelular();
  aplicarZoom();
  renderCadastros();
  renderConfig();
  await carregarDia();
  vigiarMudancas();
  setInterval(() => { if (!S.horaManual && !S.editId) $('#fHora').value = horaAgora(); }, 20000);
  $('#fValor').focus();
}

function montarMarca() { $('#marca').innerHTML = Logo.svg(S.cfg); }

// ------------------------------------------------------------------ dia
async function carregarDia(sinc = false) {
  $('#dataSel').value = S.data;
  $('#dataSemana').textContent = Nota.diaSemana(S.data) + (S.data === hojeISO() ? ' · hoje' : '');
  const [vendas, excl, caixa] = await Promise.all([
    api('GET', `vendas?data=${S.data}`),
    api('GET', `vendas?data=${S.data}&excluidas=1`),
    api('GET', `caixa?data=${S.data}`),
  ]);
  // na sincronização, não apaga o que está sendo digitado na conferência do caixa
  const digitandoCaixa = sinc && focoEm('#conferencia');
  S.vendas = vendas; S.excluidas = excl;
  if (!digitandoCaixa) S.caixa = caixa;
  if (S.editId && !S.vendas.some(v => v.id === S.editId)) cancelarEdicao();
  if (!S.editId && !S.horaManual) $('#fHora').value = horaAgora();
  const aviso = $('#avisoData');
  if (S.data !== hojeISO()) {
    aviso.innerHTML = `Atenção: você está no dia <b>${Nota.dataBR(S.data)}</b>. Vendas novas serão gravadas nesse dia.`;
    aviso.classList.remove('oculto');
  } else aviso.classList.add('oculto');
  if (digitandoCaixa) { renderOpcoes(); renderTotais(); renderLista(); atualizarDiferencas(); renderNota(); pendente.add('#conferencia'); }
  else renderTudoDia();
  if ($('#aba-graficos').classList.contains('ativa')) renderGraficos();
}

// ------------------------------------------------------------------ sincronização em tempo real
// O computador avisa quando qualquer tela (PC ou celular) grava algo; as outras recarregam na hora.
const focoEm = sel => { const a = document.activeElement; return !!(a && a !== document.body && a.closest(sel)); };
const pendente = new Set(); // partes da tela que não foram redesenhadas porque alguém estava digitando nelas
let sincronizando = null;

async function vigiarMudancas() {
  for (;;) {
    try {
      const r = await api('GET', `mudancas?rev=${S.rev ?? ''}`);
      if (r.rev !== S.rev) {
        const alheias = r.mudancas && r.mudancas.filter(m => m.origem !== CLIENTE);
        S.rev = r.rev;
        if (!alheias) await aplicarMudancas(null);
        else if (alheias.length) await aplicarMudancas(new Set(alheias.map(m => m.tipo)));
      }
    } catch (e) {
      if (/autorizado/i.test(e.message) && window.NoaxApp) { window.NoaxApp.desparear(); return; }
      await new Promise(ok => setTimeout(ok, 3000)); // sem conexão: tenta de novo
    }
  }
}

async function aplicarMudancas(tipos) {
  if (sincronizando) return sincronizando.then(() => aplicarMudancas(tipos));
  const tem = t => !tipos || tipos.has(t);
  sincronizando = (async () => {
    try {
      if (tem('celular') && !S.remoto) atualizarListaCelular();
      if (!tem('vendas') && !tem('cadastros')) return;
      const b = await api('GET', 'bootstrap');
      Object.assign(S, { cfg: b.config, vendedores: b.vendedores, categorias: b.categorias, formas: b.formas, sugestoes: b.sugestoes });
      if (tem('cadastros')) {
        montarMarca();
        if (focoEm('#aba-cadastros')) pendente.add('#aba-cadastros'); else renderCadastros();
        if (focoEm('#aba-config')) pendente.add('#aba-config'); else renderConfigCampos();
        const listas = { vendedor_id: S.vendedores, forma_id: S.formas, categoria_id: S.categorias };
        Object.entries(listas).forEach(([c, lista]) => {
          if (S.form[c] && !lista.some(x => x.id === S.form[c])) S.form[c] = null;
        });
      }
      await carregarDia(true);
    } catch (e) { /* tenta de novo na próxima mudança */ }
    finally { sincronizando = null; }
  })();
  return sincronizando;
}

// quando a pessoa sai do campo, redesenha o que ficou esperando
document.addEventListener('focusout', () => setTimeout(() => {
  for (const sel of [...pendente]) {
    if (focoEm(sel)) continue;
    pendente.delete(sel);
    aplicarMudancas(new Set(sel === '#conferencia' ? ['vendas'] : ['cadastros']));
  }
}, 400));

function renderTudoDia() {
  renderOpcoes();
  renderTotais();
  renderLista();
  renderConferencia();
  renderNota();
}

// ------------------------------------------------------------------ formulário
function renderOpcoes() {
  const desenha = (el, lista, campo, vazioMsg) => {
    const sel = S.form[campo];
    const itens = lista.filter(x => x.ativo || x.id === sel);
    el.innerHTML = itens.length
      ? itens.map(x => `<button type="button" data-id="${x.id}" class="${x.id === sel ? 'sel' : ''}" aria-pressed="${x.id === sel}"><i class="pt" style="background:${x.cor}"></i>${esc(x.nome)}</button>`).join('')
      : `<span class="vazio">${vazioMsg}</span>`;
    $$('button', el).forEach(b => b.onclick = () => {
      S.form[campo] = Number(b.dataset.id);
      if (campo === 'vendedor_id' && !S.editId) localStorage.setItem('ultimoVendedor', b.dataset.id);
      renderOpcoes(); renderNota(); $('#formErro').textContent = '';
    });
  };
  desenha($('#optVendedores'), S.vendedores, 'vendedor_id', 'Cadastre vendedores na aba Cadastros.');
  desenha($('#optFormas'), S.formas, 'forma_id', 'Cadastre formas de pagamento.');
  desenha($('#optCategorias'), S.categorias, 'categoria_id', 'Cadastre categorias.');
  $('#dlSugestoes').innerHTML = S.sugestoes.map(s => `<option value="${esc(s)}">`).join('');
}

function rascunho() {
  return {
    data: S.data,
    hora: $('#fHora').value || horaAgora(),
    vendedor_id: S.form.vendedor_id,
    forma_id: S.form.forma_id,
    categoria_id: S.form.categoria_id,
    descricao: $('#fDesc').value.trim(),
    valor: lerValor($('#fValor').value),
  };
}

async function salvarVenda() {
  const v = rascunho();
  const erro = !v.vendedor_id ? 'Escolha o vendedor.'
    : !v.valor || v.valor <= 0 ? 'Digite o valor da venda.'
    : !v.forma_id ? 'Escolha a forma de pagamento.'
    : !v.categoria_id ? 'Escolha a categoria.' : '';
  if (erro) { $('#formErro').textContent = erro; return; }
  const btn = $('#btnSalvar'); btn.disabled = true;
  try {
    if (S.editId) {
      await api('PUT', `vendas/${S.editId}`, v);
      toast('Venda alterada.');
      cancelarEdicao(false);
    } else {
      await api('POST', 'vendas', v);
      toast(`Venda de ${Nota.brl(v.valor)} registrada.`);
      limparForm();
    }
    if (v.descricao && !S.sugestoes.includes(v.descricao)) S.sugestoes.unshift(v.descricao);
    await carregarDia();
    $('#fValor').focus();
  } catch (e) {
    $('#formErro').textContent = e.message;
  } finally { btn.disabled = false; }
}

function limparForm() {
  $('#fValor').value = ''; $('#fDesc').value = ''; $('#valorEco').textContent = '';
  S.form.forma_id = null; S.form.categoria_id = null;
  S.horaManual = false; $('#fHora').value = horaAgora();
  $('#formErro').textContent = '';
}

function editarVenda(id) {
  const v = S.vendas.find(x => x.id === id);
  if (!v) return;
  S.editId = id;
  S.form = { vendedor_id: v.vendedor_id, forma_id: v.forma_id, categoria_id: v.categoria_id };
  $('#fValor').value = valorCampo(v.valor);
  $('#fDesc').value = v.descricao;
  $('#fHora').value = v.hora;
  const n = S.vendas.indexOf(v) + 1;
  $('#formTitulo').textContent = `Editando venda #${String(n).padStart(2, '0')}`;
  $('#btnSalvar').textContent = 'Salvar alteração';
  $('#btnCancelar').classList.remove('oculto');
  $('.col-form').classList.add('editando');
  atualizarEco();
  renderTudoDia();
  $('#fValor').focus(); $('#fValor').select();
}

function cancelarEdicao(redesenhar = true) {
  S.editId = null;
  const ultimo = Number(localStorage.getItem('ultimoVendedor'));
  S.form.vendedor_id = S.vendedores.some(v => v.id === ultimo && v.ativo) ? ultimo : null;
  limparForm();
  $('#formTitulo').textContent = 'Nova venda';
  $('#btnSalvar').textContent = 'Registrar venda';
  $('#btnCancelar').classList.add('oculto');
  $('.col-form').classList.remove('editando');
  if (redesenhar) renderTudoDia();
}

async function excluirVenda(id) {
  const v = S.vendas.find(x => x.id === id);
  if (!v) return;
  const n = S.vendas.indexOf(v) + 1;
  if (!confirm(`Excluir a venda #${String(n).padStart(2, '0')} de ${Nota.brl(v.valor)}?\n\nEla vai para "Excluídas" e pode ser restaurada.`)) return;
  try {
    await api('DELETE', `vendas/${id}`);
    if (S.editId === id) cancelarEdicao(false);
    await carregarDia();
    toast('Venda excluída.', 'aviso', { texto: 'Desfazer', fn: () => restaurarVenda(id) });
  } catch (e) { toast(e.message, 'erro'); }
}

async function restaurarVenda(id) {
  try { await api('POST', `vendas/${id}/restaurar`); await carregarDia(); toast('Venda restaurada.'); }
  catch (e) { toast(e.message, 'erro'); }
}

function atualizarEco() {
  const v = lerValor($('#fValor').value);
  $('#valorEco').textContent = $('#fValor').value && v === null ? 'Valor inválido' : v ? `= ${Nota.brl(v)}` : '';
}

// ------------------------------------------------------------------ totais e lista
function agrupar(vendas, campo) {
  const g = {};
  vendas.forEach(v => { const k = v[campo]; g[k] = g[k] || { valor: 0, qtd: 0 }; g[k].valor += v.valor; g[k].qtd++; });
  return g;
}

function renderTotais() {
  const total = S.vendas.reduce((s, v) => s + v.valor, 0);
  const pf = agrupar(S.vendas, 'forma_id');
  const ticket = S.vendas.length ? Math.round(total / S.vendas.length) : 0;
  let html = `<div class="tot geral"><div class="n">Total do dia</div><div class="v">${Nota.brl(total)}</div>
    <div class="q">${S.vendas.length} venda${S.vendas.length === 1 ? '' : 's'} · ticket médio ${Nota.brl(ticket)}</div></div>`;
  S.formas.filter(f => f.ativo || pf[f.id]).forEach(f => {
    const g = pf[f.id] || { valor: 0, qtd: 0 };
    html += `<div class="tot"><div class="n"><i class="pt" style="background:${f.cor}"></i>${esc(f.nome)}</div>
      <div class="v">${Nota.brl(g.valor)}</div><div class="q">${g.qtd} venda${g.qtd === 1 ? '' : 's'}</div></div>`;
  });
  $('#totais').innerHTML = html;
}

function renderLista() {
  const m = mapas();
  // filtros
  const fv = $('#filtroVend'), ff = $('#filtroForma');
  const valV = fv.value, valF = ff.value;
  fv.innerHTML = '<option value="">Todos vendedores</option>' + S.vendedores.map(v => `<option value="${v.id}">${esc(v.nome)}</option>`).join('');
  ff.innerHTML = '<option value="">Todas as formas</option>' + S.formas.map(f => `<option value="${f.id}">${esc(f.nome)}</option>`).join('');
  fv.value = valV; ff.value = valF;
  $('#btnLixeira').textContent = S.verLixeira ? 'Voltar às vendas' : `Excluídas (${S.excluidas.length})`;

  const fonte = S.verLixeira ? S.excluidas : S.vendas;
  const busca = $('#busca').value.trim().toLowerCase();
  const numero = new Map(S.vendas.map((v, i) => [v.id, i + 1]));
  const lista = fonte.filter(v => {
    if (valV && v.vendedor_id !== Number(valV)) return false;
    if (valF && v.forma_id !== Number(valF)) return false;
    if (busca) {
      const alvo = [v.descricao, m.cat[v.categoria_id]?.nome, m.vend[v.vendedor_id]?.nome, m.forma[v.forma_id]?.nome, Nota.numBR(v.valor), v.hora].join(' ').toLowerCase();
      if (!alvo.includes(busca)) return false;
    }
    return true;
  });

  let html = S.verLixeira ? '<div class="lixeira-aviso">Vendas excluídas deste dia. Elas não entram nos totais nem na notinha.</div>' : '';
  if (!lista.length) {
    html += `<div class="vazia">${fonte.length ? 'Nenhuma venda com esse filtro.' : S.verLixeira ? 'Nenhuma venda excluída neste dia.' : 'Nenhuma venda registrada neste dia ainda.'}</div>`;
  } else {
    html += `<table><thead><tr><th>#</th><th>Hora</th><th>Vendedor</th><th>O que foi vendido</th><th>Pagamento</th><th style="text-align:right">Valor</th><th></th></tr></thead><tbody>`;
    lista.forEach(v => {
      const cat = m.cat[v.categoria_id];
      const n = S.verLixeira ? '—' : String(numero.get(v.id)).padStart(2, '0');
      const forma = m.forma[v.forma_id];
      html += `<tr class="${v.id === S.editId ? 'editando' : ''}">
        <td class="num">${n}</td><td>${esc(v.hora)}</td>
        <td>${esc(m.vend[v.vendedor_id]?.nome || '—')}</td>
        <td><div class="desc">${esc(v.descricao) || '<span class="dica">(sem descrição)</span>'}</div>
            ${cat ? `<span class="tag"><i class="pt" style="background:${cat.cor}"></i>${esc(cat.nome)}</span>` : ''}</td>
        <td>${forma ? `<span class="tag"><i class="pt" style="background:${forma.cor}"></i>${esc(forma.nome)}</span>` : '—'}</td>
        <td class="valor">${Nota.brl(v.valor)}</td>
        <td class="acoes-l">${S.verLixeira
          ? `<button data-rest="${v.id}" title="Restaurar">Restaurar</button>`
          : `<button data-edit="${v.id}" title="Editar" aria-label="Editar">✎</button><button class="del" data-del="${v.id}" title="Excluir" aria-label="Excluir">🗑</button>`}</td></tr>`;
    });
    const soma = lista.reduce((s, v) => s + v.valor, 0);
    html += `</tbody></table><div class="rodape-l"><span>${lista.length} de ${fonte.length} venda(s)</span><span>Soma: <b>${Nota.brl(soma)}</b></span></div>`;
  }
  const el = $('#lista');
  el.innerHTML = html;
  $$('[data-edit]', el).forEach(b => b.onclick = () => editarVenda(Number(b.dataset.edit)));
  $$('[data-del]', el).forEach(b => b.onclick = () => excluirVenda(Number(b.dataset.del)));
  $$('[data-rest]', el).forEach(b => b.onclick = () => restaurarVenda(Number(b.dataset.rest)));
}

// ------------------------------------------------------------------ conferência do caixa
let timerCaixa;
function renderConferencia() {
  const pf = agrupar(S.vendas, 'forma_id');
  const conf = S.caixa.conferido || {};
  const formas = S.formas.filter(f => f.ativo || pf[f.id]);
  let html = `<div class="conf"><div class="linha-fundo">
      <label>Fundo de caixa (troco inicial) <input id="cxFundo" inputmode="decimal" placeholder="0,00" value="${valorCampo(S.caixa.fundo)}"></label>
    </div>
    <table><thead><tr><th>Forma</th><th>No sistema</th><th>Maquininha / contado</th><th>Diferença</th></tr></thead><tbody>`;
  formas.forEach(f => {
    const sist = (pf[f.id]?.valor || 0) + (f.dinheiro ? S.caixa.fundo || 0 : 0);
    const c = conf[f.id];
    html += `<tr><td><i class="pt" style="background:${f.cor}"></i> ${esc(f.nome)}${f.dinheiro ? ' <span class="dica">(com fundo)</span>' : ''}</td>
      <td>${Nota.brl(sist)}</td>
      <td><input data-conf="${f.id}" inputmode="decimal" placeholder="—" value="${c === null || c === undefined ? '' : valorCampo(c) || '0,00'}"></td>
      <td data-dif="${f.id}"></td></tr>`;
  });
  html += `</tbody></table><div class="dicas" id="cxDicas"></div>
    <textarea id="cxObs" rows="2" placeholder="Observações do fechamento (opcional)">${esc(S.caixa.obs || '')}</textarea></div>`;
  $('#conferencia').innerHTML = html;
  atualizarDiferencas();
  const salvar = () => {
    S.caixa.fundo = lerValor($('#cxFundo').value) || 0;
    const c = {};
    $$('[data-conf]').forEach(i => { const t = i.value.trim(); c[i.dataset.conf] = t === '' ? null : (lerValor(t) ?? null); });
    S.caixa.conferido = c;
    S.caixa.obs = $('#cxObs').value;
    atualizarDiferencas();
    renderNota();
    clearTimeout(timerCaixa);
    timerCaixa = setTimeout(() => api('PUT', `caixa?data=${S.data}`, S.caixa).catch(e => toast(e.message, 'erro')), 500);
  };
  $$('#conferencia input, #conferencia textarea').forEach(i => i.addEventListener('input', salvar));
  $('#cxFundo').addEventListener('change', () => renderConferencia());
}

function atualizarDiferencas() {
  const pf = agrupar(S.vendas, 'forma_id');
  const conf = S.caixa.conferido || {};
  const difs = [];
  S.formas.forEach(f => {
    const cel = $(`[data-dif="${f.id}"]`);
    if (!cel) return;
    const sist = (pf[f.id]?.valor || 0) + (f.dinheiro ? S.caixa.fundo || 0 : 0);
    const c = conf[f.id];
    if (c === null || c === undefined) { cel.innerHTML = '<span class="dica">—</span>'; return; }
    const d = c - sist;
    difs.push({ f, d });
    cel.innerHTML = d === 0 ? '<span class="ok">✓ OK</span>'
      : d > 0 ? `<span class="falta">faltou registrar ${Nota.brl(d)}</span>`
      : `<span class="sobra">sobra no sistema ${Nota.brl(-d)}</span>`;
  });
  // dicas para achar o erro
  const dicas = [];
  const m = mapas();
  const num = v => String(S.vendas.indexOf(v) + 1).padStart(2, '0');
  difs.filter(x => x.d > 0).forEach(({ f, d }) => {
    // alguém registrou na forma errada?
    difs.filter(y => y.d === -d).forEach(({ f: g }) => {
      S.vendas.filter(v => v.forma_id === g.id && v.valor === d).forEach(v => {
        dicas.push(`A venda <b>#${num(v)}</b> (${esc(v.hora)}, ${Nota.brl(v.valor)}, ${esc(m.vend[v.vendedor_id]?.nome || '')}) está como <b>${esc(g.nome)}</b> — talvez tenha sido no <b>${esc(f.nome)}</b>.`);
      });
    });
    dicas.push(`No <b>${esc(f.nome)}</b> entrou ${Nota.brl(d)} a mais do que o registrado: pode ser uma venda de ${Nota.brl(d)} que não foi anotada (ou a soma de mais de uma).`);
  });
  difs.filter(x => x.d < 0).forEach(({ f, d }) => {
    const iguais = S.vendas.filter(v => v.forma_id === f.id && v.valor === -d);
    if (iguais.length) dicas.push(`No <b>${esc(f.nome)}</b> o sistema tem ${Nota.brl(-d)} a mais. Confira se a venda ${iguais.map(v => '<b>#' + num(v) + '</b>').join(', ')} de ${Nota.brl(-d)} não foi lançada em duplicidade ou cancelada.`);
    else dicas.push(`No <b>${esc(f.nome)}</b> o sistema tem ${Nota.brl(-d)} a mais do que o conferido. Verifique vendas canceladas, valores digitados errado ou forma de pagamento trocada.`);
  });
  if (difs.length && difs.every(x => x.d === 0)) dicas.push('<span>Tudo batendo! Pode fechar o caixa.</span>');
  const el = $('#cxDicas');
  if (el) el.innerHTML = dicas.map(d => `<div class="${d.startsWith('<span>Tudo') ? 'bom' : ''}">${d}</div>`).join('');
}

// ------------------------------------------------------------------ notinha
function ctxNota(comPrevia) {
  const ctx = { cfg: S.cfg, data: S.data, vendas: S.vendas, mapas: mapas(), formas: S.formas, caixa: S.caixa };
  if (comPrevia) {
    const r = rascunho();
    const temAlgo = r.valor || r.descricao || (S.editId && true);
    if (temAlgo) ctx.previa = { venda: { ...r, valor: r.valor || 0 }, editId: S.editId };
  }
  return ctx;
}

function renderNota() {
  const linhas = Nota.montar(ctxNota(true));
  Nota.render($('#papel'), linhas, S.cfg);
  const imp = S.cfg.impressora;
  $('#impInfo').textContent = imp ? `Impressora: ${imp}` : 'Nenhuma impressora escolhida — defina em Configurações.';
}

function aplicarZoom() {
  S.zoom = Math.min(3, Math.max(0.5, Math.round(S.zoom * 10) / 10));
  $('#papel').style.setProperty('--z', S.zoom);
  $('#zVal').textContent = Math.round(S.zoom * 100) + '%';
  localStorage.setItem('zoomNota', S.zoom);
}

async function imprimirTermica(linhas) {
  if (!S.cfg.impressora) {
    toast('Escolha a impressora na aba Configurações.', 'aviso');
    trocarAba('config');
    return;
  }
  const btn = $('#btnImprimir'); btn.disabled = true;
  try {
    await api('POST', 'imprimir', {
      impressora: S.cfg.impressora,
      linhas,
      logo: S.cfg.imprimir_logo ? Logo.bitmap(S.cfg) : null,
      cortar: S.cfg.cortar_papel,
      acentos: S.cfg.acentos,
    });
    toast('Enviado para a impressora.');
  } catch (e) {
    toast(e.message, 'erro');
  } finally { btn.disabled = false; }
}

function imprimirWindows() {
  const area = $('#areaImpressao');
  area.innerHTML = '<div class="papel"></div>';
  Nota.render(area.firstChild, Nota.montar(ctxNota(false)), S.cfg, { semPrevia: true });
  setTimeout(() => window.print(), 50);
}

// ------------------------------------------------------------------ gráficos
function periodoGraf() {
  const p = S.graf.periodo, d = S.data;
  const [y, m] = d.split('-').map(Number);
  if (p === 'dia') return [d, d];
  if (p === '7d') return [somaDias(d, -6), d];
  if (p === 'mes') return [`${d.slice(0, 8)}01`, Nota.isoDe(new Date(y, m, 0))];
  if (p === 'mespass') return [Nota.isoDe(new Date(y, m - 2, 1)), Nota.isoDe(new Date(y, m - 1, 0))];
  if (p === 'ano') return [`${y}-01-01`, `${y}-12-31`];
  return [$('#gDe').value || d, $('#gAte').value || d];
}

async function renderGraficos() {
  let [de, ate] = periodoGraf();
  if (de > ate) [de, ate] = [ate, de];
  if (S.graf.periodo !== 'pers') { $('#gDe').value = de; $('#gAte').value = ate; }
  const vendas = await api('GET', `vendas?de=${de}&ate=${ate}`).catch(e => { toast(e.message, 'erro'); return []; });
  const m = mapas();
  const campo = { categoria: 'categoria_id', vendedor: 'vendedor_id', forma: 'forma_id' }[S.graf.grupo];
  const fonte = { categoria: m.cat, vendedor: m.vend, forma: m.forma }[S.graf.grupo];
  const total = vendas.reduce((s, v) => s + v.valor, 0);
  const g = agrupar(vendas, campo);
  const itens = Object.entries(g).map(([id, x], i) => ({
    id: Number(id), nome: fonte[id]?.nome || 'Sem cadastro', cor: fonte[id]?.cor || PALETA[i % PALETA.length],
    valor: x.valor, qtd: x.qtd, pct: total ? (x.valor / total) * 100 : 0,
  })).sort((a, b) => b.valor - a.valor);

  const nomeGrupo = { categoria: 'categoria', vendedor: 'vendedor', forma: 'forma de pagamento' }[S.graf.grupo];
  const periodoTxt = de === ate ? Nota.dataBR(de) : `${Nota.dataBR(de)} a ${Nota.dataBR(ate)}`;
  const top = itens[0];
  const dias = new Set(vendas.map(v => v.data)).size;
  $('#gResumo').innerHTML = `
    <div class="kpi"><div class="n">Total vendido</div><div class="v">${Nota.brl(total)}</div><div class="s">${esc(periodoTxt)}</div></div>
    <div class="kpi"><div class="n">Vendas</div><div class="v">${vendas.length}</div><div class="s">${dias > 1 ? `em ${dias} dias com venda` : '&nbsp;'}</div></div>
    <div class="kpi"><div class="n">Ticket médio</div><div class="v">${Nota.brl(vendas.length ? total / vendas.length : 0)}</div><div class="s">por venda</div></div>
    <div class="kpi"><div class="n">Destaque (${nomeGrupo})</div><div class="v" style="font-size:19px">${top ? esc(top.nome) : '—'}</div><div class="s">${top ? `${Graficos.pctTxt(top.pct)} das vendas · ${Nota.brl(top.valor)}` : '&nbsp;'}</div></div>`;
  $('#gTitulo').textContent = S.graf.tipo === 'linhas' ? `Evolução por ${nomeGrupo}` : `Vendas por ${nomeGrupo}`;

  const el = $('#grafico');
  if (!vendas.length) Graficos.vazio(el, 'Nenhuma venda nesse período.');
  else if (S.graf.tipo === 'pizza') Graficos.pizza(el, itens);
  else if (S.graf.tipo === 'barras') Graficos.barras(el, itens);
  else {
    let rotulos, chave;
    if (de === ate) {
      const horas = vendas.map(v => Number(v.hora.slice(0, 2)));
      const h0 = Math.min(8, ...horas), h1 = Math.max(18, ...horas);
      rotulos = []; for (let h = h0; h <= h1; h++) rotulos.push(`${String(h).padStart(2, '0')}h`);
      chave = v => Number(v.hora.slice(0, 2)) - h0;
    } else {
      const datas = []; for (let d = de; d <= ate; d = somaDias(d, 1)) datas.push(d);
      const idx = new Map(datas.map((d, i) => [d, i]));
      rotulos = datas.map(d => d.slice(8) + '/' + d.slice(5, 7));
      chave = v => idx.get(v.data);
    }
    const series = itens.slice(0, 8).map(it => ({ nome: it.nome, cor: it.cor, pontos: rotulos.map(() => 0), id: it.id }));
    const porId = new Map(series.map(s => [s.id, s]));
    vendas.forEach(v => { const s = porId.get(v[campo]); if (s) s.pontos[chave(v)] += v.valor; });
    Graficos.linhas(el, rotulos, series);
  }

  // tabela
  $('#gTabela').innerHTML = itens.length ? `<table class="tab-graf"><thead><tr><th>${esc(nomeGrupo)}</th><th class="n">Qtd</th><th class="n">%</th><th class="n">Valor</th></tr></thead><tbody>
    ${itens.map(it => `<tr><td><i class="pt" style="background:${it.cor}"></i> ${esc(it.nome)}<div class="barra-mini" style="width:${Math.max(2, it.pct)}%;background:${it.cor}"></div></td>
      <td class="n">${it.qtd}</td><td class="n">${Graficos.pctTxt(it.pct)}</td><td class="n">${Nota.brl(it.valor)}</td></tr>`).join('')}
    </tbody><tfoot><tr><td>Total</td><td class="n">${vendas.length}</td><td class="n">100%</td><td class="n">${Nota.brl(total)}</td></tr></tfoot></table>`
    : '<p class="dica">Sem dados.</p>';
}

// ------------------------------------------------------------------ cadastros
const CADS = [
  { tipo: 'vendedores', el: '#cad-vendedores', novo: 'Nome do vendedor' },
  { tipo: 'categorias', el: '#cad-categorias', novo: 'Nova categoria (ex.: Capinhas)' },
  { tipo: 'formas', el: '#cad-formas', novo: 'Nova forma (ex.: Vale)' },
];

function renderCadastros() {
  CADS.forEach(c => {
    const lista = S[c.tipo];
    const el = $(c.el);
    el.innerHTML = `<div class="cad-lista">${lista.map(x => `
      <div class="cad-item ${x.ativo ? '' : 'inativo'}" data-id="${x.id}">
        <input type="color" value="${x.cor}" title="Cor nos gráficos" data-campo="cor">
        <input type="text" value="${esc(x.nome)}" data-campo="nome" aria-label="Nome">
        ${c.tipo === 'formas' ? `<label class="mini" title="Marque para a forma que recebe o fundo de caixa"><input type="checkbox" data-campo="dinheiro" ${x.dinheiro ? 'checked' : ''}> dinheiro</label>` : ''}
        ${x.ativo
          ? `<button class="sec peq" data-acao="remover" title="Remover">Remover</button>`
          : `<button class="sec peq" data-acao="reativar" title="Reativar">Reativar</button>`}
      </div>`).join('')}</div>
      <form class="cad-novo"><input type="text" placeholder="${c.novo}" required><button class="prim peq" type="submit">Adicionar</button></form>`;

    $$('.cad-item', el).forEach(row => {
      const id = Number(row.dataset.id);
      const salvar = async (dados) => {
        try {
          const r = await api('PUT', `${c.tipo}/${id}`, dados);
          Object.assign(S[c.tipo].find(x => x.id === id), r);
          aposMudarCadastro(c.tipo);
        } catch (e) { toast(e.message, 'erro'); renderCadastros(); }
      };
      $('[data-campo=nome]', row).addEventListener('change', e => salvar({ nome: e.target.value }));
      $('[data-campo=nome]', row).addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
      $('[data-campo=cor]', row).addEventListener('change', e => salvar({ cor: e.target.value }));
      const din = $('[data-campo=dinheiro]', row);
      if (din) din.addEventListener('change', e => salvar({ dinheiro: e.target.checked }));
      $('[data-acao]', row).onclick = async (e) => {
        const nome = S[c.tipo].find(x => x.id === id)?.nome;
        if (e.target.dataset.acao === 'reativar') return salvar({ ativo: true }).then(renderCadastros);
        if (!confirm(`Remover "${nome}"?`)) return;
        try {
          const r = await api('DELETE', `${c.tipo}/${id}`);
          if (r.desativado) {
            S[c.tipo].find(x => x.id === id).ativo = 0;
            toast(`"${nome}" tem ${r.vendas} venda(s) no histórico, então foi desativado (pode reativar).`, 'aviso');
          } else {
            S[c.tipo] = S[c.tipo].filter(x => x.id !== id);
            toast(`"${nome}" removido.`);
          }
          renderCadastros(); aposMudarCadastro(c.tipo);
        } catch (er) { toast(er.message, 'erro'); }
      };
    });
    $('.cad-novo', el).onsubmit = async (e) => {
      e.preventDefault();
      const inp = $('input', e.target);
      try {
        const r = await api('POST', c.tipo, { nome: inp.value.trim() });
        S[c.tipo].push(r);
        toast(`"${r.nome}" adicionado.`);
        renderCadastros(); aposMudarCadastro(c.tipo);
        $(`${c.el} .cad-novo input`).focus();
      } catch (er) { toast(er.message, 'erro'); }
    };
  });
}

function aposMudarCadastro(tipo) {
  if (tipo !== 'formas') S[tipo].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  [S.form.vendedor_id, S.form.forma_id, S.form.categoria_id].forEach(() => {});
  if (S.form.vendedor_id && !S.vendedores.some(v => v.id === S.form.vendedor_id)) S.form.vendedor_id = null;
  if (S.form.categoria_id && !S.categorias.some(v => v.id === S.form.categoria_id)) S.form.categoria_id = null;
  if (S.form.forma_id && !S.formas.some(v => v.id === S.form.forma_id)) S.form.forma_id = null;
  renderTudoDia();
}

async function novaCategoriaRapida() {
  const nome = prompt('Nome da nova categoria:');
  if (!nome || !nome.trim()) return;
  try {
    const r = await api('POST', 'categorias', { nome: nome.trim() });
    S.categorias.push(r);
    S.form.categoria_id = r.id;
    renderCadastros(); aposMudarCadastro('categorias');
    toast(`Categoria "${r.nome}" criada.`);
  } catch (e) { toast(e.message, 'erro'); }
}

// ------------------------------------------------------------------ configurações
async function carregarImpressoras() {
  const sel = $('#cfgImpressora');
  try {
    const r = await api('GET', 'impressoras');
    const lista = [...r.lista];
    if (S.cfg.impressora && !lista.includes(S.cfg.impressora)) lista.unshift(S.cfg.impressora);
    sel.innerHTML = '<option value="">— escolha —</option>' + lista.map(n => {
      const epson = /tm-?t20|epson|receipt/i.test(n);
      const naoAchada = n === S.cfg.impressora && !r.lista.includes(n);
      return `<option value="${esc(n)}">${esc(n)}${epson ? '  ★' : ''}${naoAchada ? ' (não encontrada)' : ''}</option>`;
    }).join('');
    sel.value = S.cfg.impressora || '';
    if (!S.cfg.impressora) {
      const sug = r.lista.find(n => /tm-?t20/i.test(n)) || r.lista.find(n => /epson|receipt/i.test(n));
      if (sug) { sel.value = sug; await salvarCfg({ impressora: sug }); toast(`Impressora "${sug}" selecionada automaticamente.`); }
    }
  } catch (e) { toast(e.message, 'erro'); }
}

function renderConfigCampos() {
  $$('[data-cfg]').forEach(el => {
    const k = el.dataset.cfg;
    if (el.type === 'checkbox') el.checked = !!S.cfg[k];
    else if (k !== 'impressora') el.value = S.cfg[k] ?? '';
  });
}
function renderConfig() {
  renderConfigCampos();
  carregarImpressoras();
}

async function salvarCfg(dados) {
  try {
    S.cfg = await api('PUT', 'config', dados);
    montarMarca();
    renderNota();
  } catch (e) { toast(e.message, 'erro'); }
}

// ------------------------------------------------------------------ acesso pelo celular
let timerCelular = null;
let ultimaQtdCelulares = -1;
function dataBR(s) {
  if (!s) return 'nunca';
  const [d, h] = s.split(' ');
  return d.split('-').reverse().join('/') + (h ? ' ' + h.slice(0, 5) : '');
}
function desenharCelular(c) {
  $('#celAtivo').checked = c.ativo;
  $('#celCorpo').hidden = !c.ativo;
  $('#celIp').textContent = c.ips.length ? `${c.ips[0]}:${c.porta}` : 'sem rede';
  $('#celIpOutros').textContent = c.ips.length > 1 ? `(se não achar, tente: ${c.ips.slice(1).join(', ')})` : '';
  $('#celCodigo').textContent = c.codigo ? c.codigo.replace(/(\d{3})(\d{3})/, '$1 $2') : '— — —';
  $('#celCodigo').classList.toggle('ativo', !!c.codigo);
  clearInterval(timerCelular);
  if (c.codigo) {
    let resta = c.expira_em;
    const tick = () => {
      if (resta <= 0) { clearInterval(timerCelular); carregarCelular(); return; }
      $('#celExpira').textContent = `Digite este código no celular. Vale por mais ${Math.floor(resta / 60)}:${String(resta % 60).padStart(2, '0')} e serve para um celular.`;
      resta--;
    };
    tick();
    timerCelular = setInterval(() => { tick(); if (resta % 3 === 0) atualizarListaCelular(); }, 1000);
  } else {
    $('#celExpira').textContent = 'Clique em “Gerar código” e digite o número no celular.';
  }
  $('#celLista').innerHTML = c.aparelhos.length ? c.aparelhos.map(a => `
    <div class="cel-item"><div><b>${esc(a.nome)}</b><small>Autorizado em ${dataBR(a.criado)} · último acesso ${dataBR(a.ultimo_acesso)}</small></div>
    <button class="sec peq" data-revogar="${a.id}">Remover</button></div>`).join('')
    : '<p class="dica">Nenhum celular autorizado ainda.</p>';
  $$('[data-revogar]', $('#celLista')).forEach(b => b.onclick = async () => {
    if (!confirm('Remover este celular? Ele perde o acesso na hora e vai precisar de um novo código.')) return;
    try { const r = await api('DELETE', 'celular/' + b.dataset.revogar); ultimaQtdCelulares = r.aparelhos.length; desenharCelular(r); toast('Celular removido.'); }
    catch (e) { toast(e.message, 'erro'); }
  });
  $('#celApk').innerHTML = c.apk && c.ips.length
    ? `Para instalar o aplicativo, abra no navegador do celular: <b>http://${esc(c.ips[0])}:${c.porta}/celular.apk</b>`
    : '';
}
async function atualizarListaCelular() {
  try {
    const c = await api('GET', 'celular');
    if (c.aparelhos.length !== ultimaQtdCelulares) {
      if (c.aparelhos.length > ultimaQtdCelulares) toast(`Celular “${c.aparelhos[0].nome}” autorizado!`);
      ultimaQtdCelulares = c.aparelhos.length;
      desenharCelular(c);
    }
  } catch (e) { /* ignora */ }
}
async function carregarCelular() {
  try { const c = await api('GET', 'celular'); ultimaQtdCelulares = c.aparelhos.length; desenharCelular(c); }
  catch (e) { toast(e.message, 'erro'); }
}

// ------------------------------------------------------------------ abas e eventos
function trocarAba(aba) {
  $$('.abas button').forEach(b => b.classList.toggle('ativa', b.dataset.aba === aba));
  $$('.aba').forEach(s => s.classList.toggle('ativa', s.id === 'aba-' + aba));
  if (aba === 'graficos') renderGraficos();
  if (aba === 'vendas') setTimeout(() => $('#fValor').focus(), 0);
}

function ligarEventos() {
  $$('.abas button').forEach(b => b.onclick = () => trocarAba(b.dataset.aba));

  // data
  $('#dataSel').addEventListener('change', e => { if (e.target.value) { S.data = e.target.value; carregarDia(); } });
  $('#diaAnt').onclick = () => { S.data = somaDias(S.data, -1); carregarDia(); };
  $('#diaProx').onclick = () => { S.data = somaDias(S.data, 1); carregarDia(); };
  $('#btnHoje').onclick = () => { S.data = hojeISO(); carregarDia(); };

  // formulário
  $('#fValor').addEventListener('input', () => { atualizarEco(); renderNota(); $('#formErro').textContent = ''; });
  $('#fDesc').addEventListener('input', renderNota);
  $('#fHora').addEventListener('input', () => { S.horaManual = true; renderNota(); });
  $('#btnSalvar').onclick = salvarVenda;
  $('#btnCancelar').onclick = () => cancelarEdicao();
  $('#addCatRapida').onclick = novaCategoriaRapida;
  $('.col-form').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'BUTTON') { e.preventDefault(); salvarVenda(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && S.editId) cancelarEdicao();
  });

  // lista
  $('#busca').addEventListener('input', renderLista);
  $('#filtroVend').addEventListener('change', renderLista);
  $('#filtroForma').addEventListener('change', renderLista);
  $('#btnLixeira').onclick = () => { S.verLixeira = !S.verLixeira; renderLista(); };

  // notinha
  $('#zMais').onclick = () => { S.zoom += 0.1; aplicarZoom(); };
  $('#zMenos').onclick = () => { S.zoom -= 0.1; aplicarZoom(); };
  $('#zVal').onclick = () => { S.zoom = 1; aplicarZoom(); };
  $('#notaScroll').addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    S.zoom += e.deltaY < 0 ? 0.1 : -0.1; aplicarZoom();
  }, { passive: false });
  $('#btnImprimir').onclick = () => {
    if (S.editId || lerValor($('#fValor').value)) toast('A venda que está sendo digitada ainda não foi registrada e não vai sair na impressão.', 'aviso');
    imprimirTermica(Nota.montar(ctxNota(false)));
  };
  $('#btnImprimirWin').onclick = imprimirWindows;

  // gráficos
  const seg = (id, chave, depois) => $$(`#${id} button`).forEach(b => b.onclick = () => {
    $$(`#${id} button`).forEach(x => x.classList.toggle('ativo', x === b));
    S.graf[chave] = b.dataset.v; if (depois) depois(); renderGraficos();
  });
  seg('gPeriodo', 'periodo', () => $('#gIntervalo').classList.toggle('oculto', S.graf.periodo !== 'pers'));
  seg('gGrupo', 'grupo');
  seg('gTipo', 'tipo');
  $('#gDe').addEventListener('change', renderGraficos);
  $('#gAte').addEventListener('change', renderGraficos);

  // configurações
  $$('[data-cfg]').forEach(el => el.addEventListener('change', () => {
    const k = el.dataset.cfg;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.num) v = Number(v);
    salvarCfg({ [k]: v }).then(() => toast('Configuração salva.'));
  }));
  $('#btnAtualizarImp').onclick = carregarImpressoras;
  $('#btnTeste').onclick = () => {
    const W = Number(S.cfg.colunas) || 48;
    const linhas = [
      { x: 'PÁGINA DE TESTE', a: 'c', b: true, s: 2 },
      { x: S.cfg.subtitulo || '', a: 'c', b: true },
      { x: '-'.repeat(W) },
      { x: 'Acentos: á é í ó ú ã õ ç Ç â ê ô à' },
      { x: 'Valores: R$ 1.234,56' },
      { x: '1234567890'.repeat(Math.ceil(W / 10)).slice(0, W) },
      { x: 'Se a linha acima ocupa a largura toda, a', },
      { x: 'quantidade de colunas está correta.' },
      { x: '█'.repeat(W) },
      { x: new Date().toLocaleString('pt-BR'), a: 'c' },
    ].map(l => ({ a: 'l', b: false, s: 0, ...l, x: S.cfg.acentos ? l.x : l.x.normalize('NFD').replace(/[̀-ͯ]/g, '') }));
    imprimirTermica(linhas);
  };
  $('#btnBackup').onclick = async () => {
    try { const r = await api('POST', 'backup'); toast('Backup salvo: ' + r.arquivo.split(/[\\/]/).pop()); }
    catch (e) { toast(e.message, 'erro'); }
  };
  $('#btnAbrirPasta').onclick = () => api('POST', 'abrir-pasta').catch(e => toast(e.message, 'erro'));
  $('#btnExportar').onclick = () => {
    const de = $('#expDe').value, ate = $('#expAte').value;
    if (!de || !ate) return toast('Escolha as datas.', 'aviso');
    location.href = `/api/exportar?de=${de}&ate=${ate}`;
  };
  $('#celAtivo').onchange = async e => {
    try { desenharCelular(await api('PUT', 'celular', { ativo: e.target.checked })); }
    catch (er) { toast(er.message, 'erro'); }
  };
  $('#btnCelCodigo').onclick = async () => {
    try { desenharCelular(await api('POST', 'celular/codigo')); }
    catch (e) { toast(e.message, 'erro'); }
  };
  $('#btnEncerrar').onclick = async () => {
    if (!confirm('Encerrar o sistema? Os dados já estão salvos.')) return;
    await api('POST', 'encerrar').catch(() => {});
    document.body.innerHTML = '<div style="padding:60px;text-align:center;font-size:18px">Sistema encerrado. Pode fechar esta janela.</div>';
  };
}

iniciar();
