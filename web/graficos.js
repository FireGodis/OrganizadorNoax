'use strict';
/* Gráficos em SVG puro (funcionam sem internet): pizza (rosca), barras horizontais e linhas. */
const Graficos = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let tip;

  function tooltip(html, ev) {
    if (!tip) { tip = document.createElement('div'); tip.className = 'tooltip'; document.body.appendChild(tip); }
    if (!html) { tip.style.display = 'none'; return; }
    tip.innerHTML = html; tip.style.display = 'block';
    const r = tip.getBoundingClientRect();
    let x = ev.clientX + 14, y = ev.clientY + 14;
    if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }

  const pctTxt = p => (p >= 10 ? Math.round(p) : p.toFixed(1).replace('.', ',')) + '%';

  function ligarHover(el, itens) {
    el.querySelectorAll('.marca-hover').forEach(m => {
      const it = itens[Number(m.dataset.i)];
      m.addEventListener('mousemove', ev => {
        el.classList.add('focando');
        el.querySelectorAll(`.marca-hover[data-i="${m.dataset.i}"]`).forEach(x => x.classList.add('foco'));
        tooltip(`<div class="t">${esc(it.nome)}</div>
          <div class="r"><span>Valor</span><b>${Nota.brl(it.valor)}</b></div>
          <div class="r"><span>Participação</span><b>${pctTxt(it.pct)}</b></div>
          <div class="r"><span>Vendas</span><b>${it.qtd}</b></div>`, ev);
      });
      m.addEventListener('mouseleave', () => {
        el.classList.remove('focando');
        el.querySelectorAll('.foco').forEach(x => x.classList.remove('foco'));
        tooltip(null);
      });
    });
  }

  function legenda(itens) {
    return `<div class="legenda">${itens.map(it => `<span><i class="pt" style="background:${it.cor}"></i>${esc(it.nome)} · ${pctTxt(it.pct)}</span>`).join('')}</div>`;
  }

  /** Pizza em formato de rosca, com rótulos diretos nas maiores fatias. */
  function pizza(el, itens) {
    const total = itens.reduce((s, i) => s + i.valor, 0);
    const W = 520, H = 340, cx = 170, cy = 170, R = 150, r = 88;
    let a0 = -Math.PI / 2, svg = '';
    const gap = itens.length > 1 ? 0.012 : 0;
    itens.forEach((it, i) => {
      const ang = (it.valor / total) * Math.PI * 2;
      const a1 = a0 + ang;
      if (itens.length === 1) {
        svg += `<g class="marca-hover" data-i="${i}"><circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${it.cor}" stroke-width="${R - r}"/></g>`;
      } else {
        const s = a0 + gap / 2, e = a1 - gap / 2;
        const large = e - s > Math.PI ? 1 : 0;
        const p = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(2)} ${(cy + rad * Math.sin(a)).toFixed(2)}`;
        svg += `<path class="marca-hover" data-i="${i}" fill="${it.cor}" d="M ${p(R, s)} A ${R} ${R} 0 ${large} 1 ${p(R, e)} L ${p(r, e)} A ${r} ${r} 0 ${large} 0 ${p(r, s)} Z"/>`;
      }
      a0 = a1;
    });
    svg += `<text x="${cx}" y="${cy - 6}" text-anchor="middle" class="rot-forte" style="font-size:22px">${esc(Nota.brl(total))}</text>
            <text x="${cx}" y="${cy + 16}" text-anchor="middle">total do período</text>`;
    // lista lateral (rótulos diretos das 6 maiores)
    itens.slice(0, 6).forEach((it, i) => {
      const y = 40 + i * 46;
      svg += `<g class="marca-hover" data-i="${i}">
        <rect x="350" y="${y - 12}" width="10" height="10" rx="2" fill="${it.cor}"/>
        <text x="366" y="${y - 3}" class="rot-forte">${esc(it.nome.length > 20 ? it.nome.slice(0, 19) + '…' : it.nome)}</text>
        <text x="366" y="${y + 14}">${pctTxt(it.pct)} · ${esc(Nota.brl(it.valor))}</text></g>`;
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de pizza">${svg}</svg>${legenda(itens)}`;
    ligarHover(el, itens);
  }

  /** Barras horizontais ordenadas: nome à esquerda, % e valor à direita. */
  function barras(el, itens) {
    const max = Math.max(...itens.map(i => i.valor));
    const lin = 40, W = 640, x0 = 170, xMax = W - 150;
    const H = itens.length * lin + 10;
    let svg = '';
    itens.forEach((it, i) => {
      const y = 8 + i * lin;
      const w = Math.max(4, ((xMax - x0) * it.valor) / max);
      svg += `<g class="marca-hover" data-i="${i}">
        <rect x="0" y="${y - 4}" width="${W}" height="${lin - 4}" fill="transparent"/>
        <text x="${x0 - 10}" y="${y + 17}" text-anchor="end" class="rot-forte">${esc(it.nome.length > 22 ? it.nome.slice(0, 21) + '…' : it.nome)}</text>
        <path fill="${it.cor}" d="M ${x0} ${y + 4} h ${w - 4} a 4 4 0 0 1 4 4 v 12 a 4 4 0 0 1 -4 4 h ${-(w - 4)} Z"/>
        <text x="${x0 + w + 8}" y="${y + 17}"><tspan class="rot-forte">${pctTxt(it.pct)}</tspan> · ${esc(Nota.brl(it.valor))}</text>
      </g>`;
    });
    svg += `<line x1="${x0}" x2="${x0}" y1="0" y2="${H - 6}" class="eixo"/>`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de barras">${svg}</svg>`;
    ligarHover(el, itens);
  }

  /** Linhas: evolução no tempo (por dia, ou por hora quando é um dia só). */
  function linhas(el, rotulos, series) {
    const W = 680, H = 330, m = { l: 70, r: 16, t: 14, b: 34 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const max = Math.max(1, ...series.flatMap(s => s.pontos));
    const passo = escalaBonita(max);
    const topo = Math.ceil(max / passo) * passo;
    const X = i => m.l + (rotulos.length === 1 ? pw / 2 : (i * pw) / (rotulos.length - 1));
    const Y = v => m.t + ph - (v / topo) * ph;
    let svg = '';
    for (let v = 0; v <= topo + 1; v += passo) {
      svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" class="grade"/>
              <text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${esc(Nota.brl(v).replace(',00', ''))}</text>`;
    }
    const cada = Math.ceil(rotulos.length / 12);
    rotulos.forEach((r, i) => {
      if (i % cada === 0 || i === rotulos.length - 1) svg += `<text x="${X(i)}" y="${H - 10}" text-anchor="middle">${esc(r)}</text>`;
    });
    series.forEach((s, si) => {
      const d = s.pontos.map((v, i) => `${i ? 'L' : 'M'} ${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
      svg += `<path d="${d}" fill="none" stroke="${s.cor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      if (rotulos.length <= 40) s.pontos.forEach((v, i) => { if (v) svg += `<circle cx="${X(i)}" cy="${Y(v)}" r="3.5" fill="${s.cor}" stroke="#161920" stroke-width="2"/>`; });
    });
    svg += `<line class="cruz" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="#5c6576" stroke-dasharray="3 3" style="display:none"/>
            <rect class="alvo" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/>`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de linhas">${svg}</svg>
      <div class="legenda">${series.map(s => `<span><i class="pt" style="background:${s.cor}"></i>${esc(s.nome)}</span>`).join('')}</div>`;
    const svgEl = el.querySelector('svg'), cruz = el.querySelector('.cruz'), alvo = el.querySelector('.alvo');
    alvo.addEventListener('mousemove', ev => {
      const pt = svgEl.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
      const loc = pt.matrixTransform(svgEl.getScreenCTM().inverse());
      const i = rotulos.length === 1 ? 0 : Math.max(0, Math.min(rotulos.length - 1, Math.round(((loc.x - m.l) / pw) * (rotulos.length - 1))));
      cruz.setAttribute('x1', X(i)); cruz.setAttribute('x2', X(i)); cruz.style.display = '';
      const linhasTip = series.map(s => ({ s, v: s.pontos[i] })).sort((a, b) => b.v - a.v)
        .map(({ s, v }) => `<div class="r"><span><i class="pt" style="background:${s.cor}"></i> ${esc(s.nome)}</span><b>${Nota.brl(v)}</b></div>`).join('');
      tooltip(`<div class="t">${esc(rotulos[i])}</div>${linhasTip}`, ev);
    });
    alvo.addEventListener('mouseleave', () => { cruz.style.display = 'none'; tooltip(null); });
  }

  function escalaBonita(max) {
    const bruto = max / 5;
    const mag = Math.pow(10, Math.floor(Math.log10(bruto)));
    const n = bruto / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
  }

  function vazio(el, msg) { el.innerHTML = `<div class="vazio">${esc(msg)}</div>`; }

  return { pizza, barras, linhas, vazio, pctTxt };
})();
