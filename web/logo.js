'use strict';
/* Logo da NOAX Store: versão SVG (tela) e versão em bitmap 1-bit (impressora térmica). */
const Logo = (() => {
  const escX = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /** SVG para o cabeçalho do aplicativo (celular azul + textos brancos). */
  function svg(cfg, { sub = true } = {}) {
    const l1 = escX(cfg.logo_linha1 || 'NOAX');
    const l2 = escX((cfg.logo_linha2 || 'STORE').split('').join(' '));
    const s = escX(cfg.subtitulo || '');
    return `<svg viewBox="0 0 250 64" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${l1} ${escX(cfg.logo_linha2 || '')}">
      <rect x="3" y="5" width="30" height="50" rx="4" fill="none" stroke="#5bb8e8" stroke-width="3.2"/>
      <rect x="4.6" y="44" width="26.8" height="9.4" fill="#5bb8e8"/>
      <circle cx="18" cy="48.8" r="1.8" fill="#000"/>
      <rect x="40" y="4" width="2.2" height="52" fill="#fff"/>
      <text x="48" y="38" font-family="'Arial Black','Segoe UI',Arial,sans-serif" font-weight="900" font-size="38" fill="#fff" textLength="${Math.max(60, l1.length * 28)}" lengthAdjust="spacingAndGlyphs">${l1}</text>
      <text x="50" y="54" font-family="Georgia,'Times New Roman',serif" font-weight="700" font-size="12" fill="#fff">${l2}</text>
      ${sub && s ? `<text x="${50 + Math.max(60, l1.length * 28) + 10}" y="54" font-family="'Segoe UI',Arial,sans-serif" font-weight="600" font-size="11" fill="#a3a9b6">${s}</text>` : ''}
    </svg>`;
  }

  let cache = { chave: '', res: null };

  /**
   * Desenha a logo num canvas e converte para 1 bit (preto/branco).
   * Retorna { url, larguraPx, altura, larguraBytes, dados(base64) } - formato do comando GS v 0.
   */
  function bitmap(cfg) {
    const chave = `${cfg.logo_linha1}|${cfg.logo_linha2}`;
    if (cache.chave === chave && cache.res) return cache.res;
    const W = 384, H = 128;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#000'; g.strokeStyle = '#000';

    // celular
    const px = 8, py = 10, pw = 60, ph = 104;
    g.lineWidth = 7;
    roundRect(g, px, py, pw, ph, 9); g.stroke();
    g.fillRect(px, py + ph - 22, pw, 22);
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(px + pw / 2, py + ph - 11, 4, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#000';
    // barra vertical
    g.fillRect(86, 6, 4, 116);

    // texto grande
    const l1 = (cfg.logo_linha1 || 'NOAX').toUpperCase();
    const maxW = W - 104 - 6;
    let fs = 92;
    g.textBaseline = 'alphabetic';
    do {
      g.font = `900 ${fs}px "Arial Black", "Segoe UI", Arial, sans-serif`;
      fs -= 2;
    } while (g.measureText(l1).width > maxW && fs > 20);
    const w1 = Math.min(maxW, g.measureText(l1).width);
    g.fillText(l1, 102, 84);

    // texto pequeno espaçado (S T O R E)
    const l2 = (cfg.logo_linha2 || '').toUpperCase();
    if (l2) {
      g.font = 'bold 24px Georgia, "Times New Roman", serif';
      const letras = l2.split('');
      const larg = letras.map(c => g.measureText(c).width);
      const soma = larg.reduce((a, b) => a + b, 0);
      const vao = letras.length > 1 ? Math.max(4, (w1 * 0.92 - soma) / (letras.length - 1)) : 0;
      let x = 104;
      letras.forEach((c, i) => { g.fillText(c, x, 116); x += larg[i] + vao; });
    }

    // 1 bit
    const img = g.getImageData(0, 0, W, H).data;
    const larguraBytes = W / 8;
    const bytes = new Uint8Array(larguraBytes * H);
    const out = g.createImageData(W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const lum = img[i] * 0.299 + img[i + 1] * 0.587 + img[i + 2] * 0.114;
        const preto = lum < 140;
        if (preto) bytes[y * larguraBytes + (x >> 3)] |= 0x80 >> (x & 7);
        const v = preto ? 0 : 255;
        out.data[i] = out.data[i + 1] = out.data[i + 2] = v; out.data[i + 3] = 255;
      }
    }
    g.putImageData(out, 0, 0);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const res = { url: cv.toDataURL('image/png'), larguraPx: W, altura: H, larguraBytes, dados: btoa(bin) };
    cache = { chave, res };
    return res;
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  return { svg, bitmap };
})();
