'use strict';
/*
 * Monta a notinha como uma lista de linhas { x: texto, a: 'l'|'c'|'r', b: negrito, s: 0|2 (tamanho) }.
 * A MESMA lista é usada para o preview na tela e para a impressão (ESC/POS) — o que se vê é o que sai.
 * Linhas com "previa: true" só aparecem na tela (venda ainda em digitação).
 */
const Nota = (() => {
  const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const SUBST = { '█': '#', '═': '=', '─': '-', '·': '.', '•': '*', '–': '-', '—': '-' };

  function numBR(c) {
    const neg = c < 0; c = Math.abs(Math.round(c));
    const int = Math.floor(c / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '-' : '') + int + ',' + String(c % 100).padStart(2, '0');
  }
  const brl = c => (c < 0 ? '-R$ ' + numBR(-c) : 'R$ ' + numBR(c));
  const dataBR = iso => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };
  const diaSemana = iso => { const [y, m, d] = iso.split('-').map(Number); return DIAS[new Date(y, m - 1, d).getDay()]; };
  const semAcento = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[█═─·•–—]/g, c => SUBST[c]);

  function montar(ctx) {
    const { cfg, data, mapas, formas, caixa } = ctx;
    const W = Number(cfg.colunas) || 48;
    const L = [];
    const limpa = s => (cfg.acentos ? String(s ?? '') : semAcento(s ?? ''));
    const add = (x, o = {}) => L.push({ x: limpa(x), a: o.a || 'l', b: !!o.b, s: o.s || 0, ...(o.previa ? { previa: true } : {}), ...(o.alterada ? { alterada: true } : {}) });
    const corta = (s, n) => (s.length > n ? s.slice(0, Math.max(0, n - 1)) + '.' : s);
    const lr = (l, r, w = W) => { l = String(l); r = String(r); const esp = w - r.length - 1; return corta(l, esp).padEnd(esp) + ' ' + r; };
    const sep = (c = '-') => add(c.repeat(W));
    const quebra = (txt, w) => {
      const pal = String(txt).split(/\s+/).filter(Boolean); const out = []; let at = '';
      for (const p of pal) {
        if (!at) at = p.length > w ? p.slice(0, w) : p;
        else if ((at + ' ' + p).length <= w) at += ' ' + p;
        else { out.push(at); at = p.slice(0, w); }
      }
      if (at) out.push(at);
      return out;
    };
    const nomeDe = (mapa, id, pad = '?') => (mapa[id] ? mapa[id].nome : pad);

    // ---------- monta a lista de vendas (com a prévia da digitação)
    let vendas = ctx.vendas.map(v => ({ ...v }));
    const pv = ctx.previa;
    if (pv && pv.venda) {
      if (pv.editId) {
        vendas = vendas.map(v => (v.id === pv.editId ? { ...v, ...pv.venda, _alterada: true } : v));
      } else {
        vendas.push({ ...pv.venda, id: -1, _previa: true });
      }
    }

    // ---------- cabeçalho
    if (!cfg.imprimir_logo) {
      add(`${cfg.logo_linha1 || ''} ${cfg.logo_linha2 || ''}`.trim(), { a: 'c', b: true, s: 2 });
    }
    if (cfg.subtitulo) add(cfg.subtitulo, { a: 'c', b: true });
    add('');
    add(cfg.titulo_nota || 'RELATÓRIO DE VENDAS', { a: 'c', b: true });
    add(`${dataBR(data)} - ${diaSemana(data)}`, { a: 'c' });
    sep('═');

    // ---------- resumo do dia (sempre no topo, visível já no preview)
    const total = vendas.reduce((s, v) => s + (v.valor || 0), 0);
    const porForma = agrupa(vendas, 'forma_id');
    const porVend = agrupa(vendas, 'vendedor_id');
    const formasMostrar = formas.filter(f => f.ativo || porForma[f.id]);
    add('TOTAL DE VENDAS DO DIA', { a: 'c', b: true });
    add(brl(total), { a: 'c', b: true, s: 2 });
    add(`${vendas.length} venda${vendas.length === 1 ? '' : 's'}`, { a: 'c' });
    sep();
    add('POR FORMA DE PAGAMENTO', { b: true });
    formasMostrar.forEach(f => {
      const g = porForma[f.id] || { valor: 0, qtd: 0 };
      add(lr(`${f.nome} (${g.qtd})`, brl(g.valor)), { b: g.valor > 0 });
    });
    sep();
    add('POR VENDEDOR', { b: true });
    const vendIds = Object.values(mapas.vend).filter(x => x.ativo || porVend[x.id]).map(x => x.id);
    Object.keys(porVend).map(Number).forEach(id => { if (!vendIds.includes(id)) vendIds.push(id); });
    vendIds
      .map(id => [id, porVend[id] || { valor: 0, qtd: 0 }])
      .sort((a, b) => b[1].valor - a[1].valor)
      .forEach(([id, g]) => add(lr(`${nomeDe(mapas.vend, id)} (${g.qtd})`, brl(g.valor)), { b: g.valor > 0 }));
    sep('═');

    // ---------- vendas
    add('VENDAS DO DIA', { b: true });
    if (!vendas.length) {
      add('');
      add('Nenhuma venda registrada.', { a: 'c' });
      add('');
    }
    const largo = W >= 40;
    vendas.forEach((v, i) => {
      const o = { previa: !!v._previa, alterada: !!v._alterada };
      const n = String(i + 1).padStart(2, '0');
      const vend = nomeDe(mapas.vend, v.vendedor_id, '—');
      const forma = nomeDe(mapas.forma, v.forma_id, '—');
      const cat = nomeDe(mapas.cat, v.categoria_id, '');
      const valor = brl(v.valor || 0);
      if (largo) {
        const resto = W - 13 - 9;
        const vw = Math.ceil((resto - 1) / 2), fw = resto - 1 - vw;
        add(lr(`${n} ${v.hora} ${corta(vend, vw).padEnd(vw)} ${corta(forma, fw)}`, valor), { ...o, b: false });
        const det = [v.descricao, cat ? `(${cat})` : ''].filter(Boolean).join(' ');
        quebra(det || '(sem descrição)', W - 3).forEach(t => add('   ' + t, o));
      } else {
        add(lr(`${n} ${v.hora} ${vend}`, valor), o);
        add('   ' + corta([forma, cat].filter(Boolean).join(' · '), W - 3), o);
        if (v.descricao) quebra(v.descricao, W - 3).forEach(t => add('   ' + t, o));
      }
    });
    add(lr(`TOTAL GERAL (${vendas.length} venda${vendas.length === 1 ? '' : 's'})`, brl(total)), { b: true });
    sep('═');

    // ---------- por categoria (com barrinhas)
    if (cfg.nota_categorias && vendas.length && total > 0) {
      add('MAIS VENDIDOS POR CATEGORIA', { b: true });
      ordena(agrupa(vendas, 'categoria_id')).forEach(([id, g]) => {
        const pct = (g.valor / total) * 100;
        const pctTxt = (pct >= 10 || pct === 0 ? Math.round(pct) : pct.toFixed(1).replace('.', ',')) + '%';
        add(lr(`${nomeDe(mapas.cat, id, 'Sem categoria')} (${g.qtd})`, `${pctTxt.padStart(5)} ${brl(g.valor).padStart(12)}`));
        const larg = W - 4;
        const n = Math.max(1, Math.round((pct / 100) * larg));
        add('  ' + '█'.repeat(n));
      });
      sep();
    }

    // ---------- conferência
    const conf = (caixa && caixa.conferido) || {};
    const temConf = Object.values(conf).some(v => v !== null && v !== undefined) || (caixa && caixa.fundo);
    if (cfg.nota_conferencia && temConf) {
      add('CONFERÊNCIA DO CAIXA', { b: true });
      if (caixa.fundo) add(lr('Fundo de caixa (troco inicial)', brl(caixa.fundo)));
      const nw = W - 36;
      if (largo) add('FORMA'.padEnd(nw) + 'SISTEMA'.padStart(12) + 'CONFERIDO'.padStart(12) + 'DIFERENÇA'.padStart(12));
      formasMostrar.forEach(f => {
        const g = porForma[f.id] || { valor: 0 };
        const sist = g.valor + (f.dinheiro ? (caixa.fundo || 0) : 0);
        const c = conf[f.id];
        const temC = c !== null && c !== undefined;
        const dif = temC ? c - sist : null;
        const difTxt = !temC ? '-' : dif === 0 ? 'OK' : (dif > 0 ? '+' : '') + numBR(dif);
        if (largo) {
          add(corta(f.nome, nw - 1).padEnd(nw) + numBR(sist).padStart(12) + (temC ? numBR(c) : '-').padStart(12) + difTxt.padStart(12), { b: temC && dif !== 0 });
        } else {
          add(f.nome, { b: true });
          add(lr(`  Sist ${numBR(sist)}`, `Conf ${temC ? numBR(c) : '-'}`));
          add(lr('  Diferença', difTxt), { b: temC && dif !== 0 });
        }
      });
      if (caixa.obs) { add(''); quebra('Obs.: ' + caixa.obs, W).forEach(t => add(t)); }
      sep();
    }

    // ---------- rodapé
    if (cfg.nota_assinatura) {
      add('');
      add('');
      add(lr('Conferido por:', '_'.repeat(Math.max(8, W - 16))));
      add('');
    }
    String(cfg.rodape || '').split('\n').filter(s => s.trim()).forEach(s => quebra(s, W).forEach(t => add(t, { a: 'c' })));
    const agora = new Date();
    add(`Impresso em ${dataBR(isoDe(agora))} às ${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`, { a: 'c' });
    return L;
  }

  function agrupa(vendas, campo) {
    const g = {};
    vendas.forEach(v => {
      const k = v[campo] ?? 0;
      g[k] = g[k] || { valor: 0, qtd: 0 };
      g[k].valor += v.valor || 0; g[k].qtd += 1;
    });
    return g;
  }
  const ordena = g => Object.entries(g).map(([k, v]) => [Number(k), v]).sort((a, b) => b[1].valor - a[1].valor);
  const isoDe = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  /** Desenha as linhas dentro do "papel" na tela. */
  function render(el, linhas, cfg, { semPrevia = false } = {}) {
    el.style.setProperty('--cols', Number(cfg.colunas) || 48);
    const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    let html = '';
    if (cfg.imprimir_logo) {
      const lg = Logo.bitmap(cfg);
      html += `<img class="logo" src="${lg.url}" alt="" style="--logo-w:${lg.larguraPx}">`;
    }
    for (const l of linhas) {
      if (semPrevia && l.previa) continue;
      const cls = ['ln', 'a-' + l.a, l.b ? 'b' : '', l.s === 2 ? 's2' : '', l.previa ? 'previa' : '', l.alterada ? 'alterada' : ''].filter(Boolean).join(' ');
      html += `<div class="${cls}">${esc(l.x) || ' '}</div>`;
    }
    el.innerHTML = html;
  }

  return { montar, render, brl, numBR, dataBR, diaSemana, isoDe };
})();
