package com.noax.vendas;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.DhcpInfo;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.text.InputFilter;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

/**
 * App do celular da NOAX Store.
 * Só funciona na mesma rede do computador da loja e só depois de autorizado com o
 * código de 6 dígitos que aparece no computador (Configurações → Acesso pelo celular).
 * A chave recebida no pareamento fica guardada só neste aparelho.
 */
public class MainActivity extends Activity {
    static final int PORTA = 8765;
    static final int PORTA_DESCOBERTA = 8766;

    static final int FUNDO = 0xFF0E1014, PAINEL = 0xFF161920, PAINEL2 = 0xFF1D212A, BORDA = 0xFF2A303C;
    static final int TEXTO = 0xFFEEF0F4, TEXTO2 = 0xFFA3A9B6, TEXTO3 = 0xFF727A89;
    static final int AZUL = 0xFF5BB8E8, AZUL_FORTE = 0xFF338CED, VERMELHO = 0xFFEB5A5B, VERDE = 0xFF2FBF71;

    SharedPreferences prefs;
    WebView web;
    TextView status;
    EditText edHost, edCodigo, edNome;
    Button btConectar, btProcurar;

    // ------------------------------------------------------------------ ciclo de vida
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("noax", MODE_PRIVATE);
        getWindow().setStatusBarColor(0xFF000000);
        getWindow().setNavigationBarColor(FUNDO);
        if (token() != null && host() != null) verificar();
        else telaPareamento(null, false);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }

    String token() { return prefs.getString("token", null); }
    String host() { return prefs.getString("host", null); }
    String base() { return "http://" + host(); }

    // ------------------------------------------------------------------ telas
    void telaCarregando(String msg) {
        fecharWeb();
        LinearLayout l = coluna();
        l.setGravity(Gravity.CENTER);
        l.addView(marca());
        ProgressBar p = new ProgressBar(this);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(48), dp(48));
        lp.topMargin = dp(30);
        l.addView(p, lp);
        TextView t = texto(msg, 15, TEXTO2, false);
        t.setGravity(Gravity.CENTER);
        t.setPadding(0, dp(16), 0, 0);
        l.addView(t);
        setContentView(l);
    }

    void telaErro(String titulo, String msg) {
        fecharWeb();
        LinearLayout l = coluna();
        l.setGravity(Gravity.CENTER_HORIZONTAL);
        l.setPadding(dp(24), dp(48), dp(24), dp(24));
        l.addView(marca());
        TextView t = texto(titulo, 20, TEXTO, true);
        t.setPadding(0, dp(32), 0, dp(10));
        t.setGravity(Gravity.CENTER);
        l.addView(t);
        TextView m = texto(msg, 15, TEXTO2, false);
        m.setGravity(Gravity.CENTER);
        l.addView(m);
        Button tentar = botao("Tentar de novo", true);
        tentar.setOnClickListener(v -> verificar());
        l.addView(tentar, larguraTotal(28));
        Button trocar = botao("Trocar de computador / parear de novo", false);
        trocar.setOnClickListener(v -> telaPareamento(null, false));
        l.addView(trocar, larguraTotal(10));
        setContentView(rolavel(l));
    }

    void telaPareamento(String aviso, boolean avisoErro) {
        fecharWeb();
        LinearLayout l = coluna();
        l.setPadding(dp(22), dp(36), dp(22), dp(28));
        LinearLayout topo = new LinearLayout(this);
        topo.setGravity(Gravity.CENTER);
        topo.addView(marca());
        l.addView(topo);

        TextView titulo = texto("Conectar ao computador da loja", 20, TEXTO, true);
        titulo.setPadding(0, dp(26), 0, dp(6));
        l.addView(titulo);
        l.addView(texto("O celular precisa estar no mesmo Wi-Fi da loja. No computador, abra "
                + "Configurações → Acesso pelo celular, ligue o acesso e clique em “Gerar código”.", 14, TEXTO2, false));

        l.addView(rotulo("Endereço do computador"));
        LinearLayout linha = new LinearLayout(this);
        linha.setGravity(Gravity.CENTER_VERTICAL);
        edHost = campo("ex.: 192.168.1.7", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        String h = host();
        if (h != null) edHost.setText(h.endsWith(":" + PORTA) ? h.substring(0, h.length() - (":" + PORTA).length()) : h);
        linha.addView(edHost, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        btProcurar = botao("Procurar", false);
        btProcurar.setOnClickListener(v -> procurar());
        LinearLayout.LayoutParams lpb = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lpb.leftMargin = dp(8);
        linha.addView(btProcurar, lpb);
        l.addView(linha);

        l.addView(rotulo("Código de autorização"));
        edCodigo = campo("000000", InputType.TYPE_CLASS_NUMBER);
        edCodigo.setFilters(new InputFilter[]{new InputFilter.LengthFilter(6)});
        edCodigo.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30);
        edCodigo.setLetterSpacing(0.3f);
        edCodigo.setGravity(Gravity.CENTER);
        edCodigo.setTypeface(Typeface.DEFAULT_BOLD);
        l.addView(edCodigo);

        l.addView(rotulo("Nome deste celular"));
        edNome = campo("ex.: Celular do Bruno", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        edNome.setText(prefs.getString("nome", Build.MANUFACTURER + " " + Build.MODEL));
        edNome.setImeOptions(EditorInfo.IME_ACTION_DONE);
        edNome.setOnEditorActionListener((v, a, e) -> { parear(); return true; });
        l.addView(edNome);

        status = texto(aviso == null ? "" : aviso, 14, avisoErro ? VERMELHO : TEXTO2, false);
        status.setPadding(0, dp(14), 0, 0);
        l.addView(status);

        btConectar = botao("Conectar", true);
        btConectar.setOnClickListener(v -> parear());
        l.addView(btConectar, larguraTotal(14));

        TextView rodape = texto("Só celulares autorizados no computador conseguem acessar. "
                + "Para tirar o acesso de um celular, remova-o na lista do computador.", 12, TEXTO3, false);
        rodape.setPadding(0, dp(22), 0, 0);
        l.addView(rodape);
        setContentView(rolavel(l));
        if (h == null) procurar();
    }

    // ------------------------------------------------------------------ ações
    /** Confere se a chave salva ainda vale e abre o sistema. */
    void verificar() {
        telaCarregando("Conectando ao computador da loja…\n" + host());
        new Thread(() -> {
            try {
                Resp r = http("GET", base() + "/api/celular/ping", null, token());
                runOnUiThread(() -> {
                    if (r.code == 200) abrirSistema();
                    else if (r.code == 401) desparear("Este celular não está mais autorizado. Peça um novo código no computador.");
                    else telaErro("Acesso bloqueado", r.erro());
                });
            } catch (IOException e) {
                runOnUiThread(() -> telaErro("Computador não encontrado",
                        "Não consegui falar com o computador da loja (" + host() + ").\n\n"
                                + "Confira se o programa NOAX está aberto no computador e se este celular "
                                + "está no mesmo Wi-Fi da loja."));
            }
        }).start();
    }

    void parear() {
        String h = edHost.getText().toString().trim().replace("http://", "").replace("https://", "");
        while (h.endsWith("/")) h = h.substring(0, h.length() - 1);
        String cod = edCodigo.getText().toString().trim();
        String nome = edNome.getText().toString().trim();
        if (h.isEmpty()) { aviso("Digite o endereço do computador (ou toque em Procurar).", true); return; }
        if (!cod.matches("\\d{6}")) { aviso("O código tem 6 números. Veja no computador.", true); return; }
        if (!h.contains(":")) h = h + ":" + PORTA;
        final String hostFinal = h;
        btConectar.setEnabled(false);
        aviso("Conectando…", false);
        new Thread(() -> {
            try {
                JSONObject corpo = new JSONObject();
                corpo.put("codigo", cod);
                corpo.put("nome", nome);
                Resp r = http("POST", "http://" + hostFinal + "/api/celular/parear", corpo.toString(), null);
                runOnUiThread(() -> {
                    btConectar.setEnabled(true);
                    if (r.code == 200) {
                        try {
                            String tk = new JSONObject(r.corpo).getString("token");
                            prefs.edit().putString("token", tk).putString("host", hostFinal).putString("nome", nome).apply();
                            Toast.makeText(this, "Celular autorizado!", Toast.LENGTH_SHORT).show();
                            abrirSistema();
                        } catch (Exception e) { aviso("Resposta inesperada do computador.", true); }
                    } else {
                        aviso(r.erro(), true);
                    }
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    btConectar.setEnabled(true);
                    aviso("Não consegui conectar em " + hostFinal + ". Confira o endereço, se o programa está aberto "
                            + "e se o celular está no mesmo Wi-Fi.", true);
                });
            }
        }).start();
    }

    /** Procura o computador na rede: manda "NOAX?" por broadcast e espera a resposta. */
    void procurar() {
        btProcurar.setEnabled(false);
        aviso("Procurando o computador na rede…", false);
        new Thread(() -> {
            String achado = null, pc = null;
            try (DatagramSocket s = new DatagramSocket()) {
                s.setBroadcast(true);
                s.setSoTimeout(700);
                byte[] msg = "NOAX?".getBytes(StandardCharsets.UTF_8);
                for (int tentativa = 0; tentativa < 3 && achado == null; tentativa++) {
                    for (InetAddress destino : destinosBroadcast()) {
                        try { s.send(new DatagramPacket(msg, msg.length, destino, PORTA_DESCOBERTA)); } catch (IOException ignorado) { }
                    }
                    long fim = System.currentTimeMillis() + 1200;
                    while (System.currentTimeMillis() < fim && achado == null) {
                        byte[] buf = new byte[512];
                        DatagramPacket p = new DatagramPacket(buf, buf.length);
                        try { s.receive(p); } catch (SocketTimeoutException t) { continue; }
                        String resp = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                        if (!resp.startsWith("NOAX!")) continue;
                        JSONObject j = new JSONObject(resp.substring(5));
                        int porta = j.optInt("porta", PORTA);
                        pc = j.optString("pc", "");
                        achado = p.getAddress().getHostAddress() + (porta == PORTA ? "" : ":" + porta);
                    }
                }
            } catch (Exception ignorado) { }
            final String a = achado, nomePc = pc;
            runOnUiThread(() -> {
                if (btProcurar == null) return;
                btProcurar.setEnabled(true);
                if (a != null) {
                    edHost.setText(a);
                    aviso("Computador encontrado" + (nomePc == null || nomePc.isEmpty() ? "" : " (" + nomePc + ")")
                            + ". Agora digite o código.", false);
                    edCodigo.requestFocus();
                } else {
                    aviso("Não achei automaticamente. Ligue o acesso pelo celular no computador ou digite o endereço "
                            + "que aparece lá (ex.: 192.168.1.7).", false);
                }
            });
        }).start();
    }

    java.util.List<InetAddress> destinosBroadcast() {
        java.util.List<InetAddress> l = new java.util.ArrayList<>();
        try {
            WifiManager w = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            DhcpInfo d = w == null ? null : w.getDhcpInfo();
            if (d != null && d.ipAddress != 0) {
                int bc = (d.ipAddress & d.netmask) | ~d.netmask;
                if (d.netmask == 0) bc = (d.ipAddress & 0x00FFFFFF) | 0xFF000000;
                byte[] q = new byte[4];
                for (int k = 0; k < 4; k++) q[k] = (byte) ((bc >> (k * 8)) & 0xFF);
                l.add(InetAddress.getByAddress(q));
            }
        } catch (Exception ignorado) { }
        try { l.add(InetAddress.getByName("255.255.255.255")); } catch (Exception ignorado) { }
        return l;
    }

    void abrirSistema() {
        fecharWeb();
        String b = base();
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);

        web = new WebView(this);
        web.setBackgroundColor(FUNDO);
        WebSettings st = web.getSettings();
        st.setJavaScriptEnabled(true);
        st.setDomStorageEnabled(true);
        st.setTextZoom(100);
        st.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.addJavascriptInterface(new Ponte(), "NoaxApp");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage m) {
                android.util.Log.i("NoaxWeb", m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (b.equals(u.getScheme() + "://" + u.getAuthority())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignorado) { }
                return true;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (!req.isForMainFrame()) return;
                String det = String.valueOf(err.getDescription());
                android.util.Log.w("NoaxWeb", "erro " + err.getErrorCode() + " " + det + " em " + req.getUrl());
                runOnUiThread(() -> telaErro("Conexão perdida",
                        "O computador da loja não respondeu. Confira se o programa está aberto e se o celular "
                                + "está no Wi-Fi da loja.\n\n(" + det + ")"));
            }

            @Override
            public void onReceivedHttpError(WebView v, WebResourceRequest req, WebResourceResponse resp) {
                if (!req.isForMainFrame()) return;
                int c = resp.getStatusCode();
                if (c == 401) runOnUiThread(() -> desparear("Este celular não está mais autorizado. Peça um novo código no computador."));
                else if (c == 403) runOnUiThread(() -> telaErro("Acesso desligado",
                        "O acesso pelo celular foi desligado no computador da loja."));
            }
        });
        web.setDownloadListener((url, ua, disp, mime, tam) -> baixar(url, disp, mime));
        setContentView(web);
        // só carrega depois que o cookie estiver gravado; senão CSS/JS saem sem a chave e levam 401
        final WebView w = web;
        cm.setCookie(b, "noax_token=" + token() + "; path=/; SameSite=Strict", ok -> {
            cm.flush();
            if (web == w) w.loadUrl(b + "/", Collections.singletonMap("X-Noax-Token", token()));
        });
    }

    void baixar(String url, String disp, String mime) {
        try {
            String nome = URLUtil.guessFileName(url, disp, mime);
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            r.addRequestHeader("X-Noax-Token", token());
            r.setTitle(nome);
            r.setMimeType(mime);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, nome);
            ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
            Toast.makeText(this, "Baixando " + nome + "…", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "Não foi possível baixar: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    void desparear(String msg) {
        prefs.edit().remove("token").apply();
        CookieManager.getInstance().removeAllCookies(null);
        telaPareamento(msg, true);
    }

    void fecharWeb() {
        if (web != null) {
            web.stopLoading();
            web.destroy();
            web = null;
        }
        btProcurar = null;
    }

    /** Chamado pela página (window.NoaxApp) quando o computador recusa a chave ou o usuário desconecta. */
    class Ponte {
        @JavascriptInterface
        public void desparear() {
            runOnUiThread(() -> MainActivity.this.desparear("Este celular foi desconectado. Para usar de novo, peça um código no computador."));
        }

        @JavascriptInterface
        public String versao() { return "1"; }
    }

    // ------------------------------------------------------------------ rede
    static class Resp {
        int code;
        String corpo = "";

        String erro() {
            try { return new JSONObject(corpo).optString("erro", "Erro " + code); }
            catch (Exception e) { return "Erro " + code; }
        }
    }

    static Resp http(String metodo, String url, String corpo, String token) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(5000);
            c.setReadTimeout(10000);
            c.setRequestMethod(metodo);
            c.setUseCaches(false);
            if (token != null) c.setRequestProperty("X-Noax-Token", token);
            if (corpo != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                try (OutputStream o = c.getOutputStream()) { o.write(corpo.getBytes(StandardCharsets.UTF_8)); }
            }
            Resp r = new Resp();
            r.code = c.getResponseCode();
            InputStream in = r.code >= 400 ? c.getErrorStream() : c.getInputStream();
            if (in != null) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] b = new byte[4096];
                int n;
                while ((n = in.read(b)) > 0) buf.write(b, 0, n);
                in.close();
                r.corpo = new String(buf.toByteArray(), StandardCharsets.UTF_8);
            }
            return r;
        } finally {
            c.disconnect();
        }
    }

    // ------------------------------------------------------------------ peças da interface
    void aviso(String msg, boolean erro) {
        if (status == null) return;
        status.setText(msg);
        status.setTextColor(erro ? VERMELHO : TEXTO2);
    }

    int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    LinearLayout coluna() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setBackgroundColor(FUNDO);
        l.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        return l;
    }

    ScrollView rolavel(View v) {
        ScrollView s = new ScrollView(this);
        s.setFillViewport(true);
        s.setBackgroundColor(FUNDO);
        s.addView(v);
        return s;
    }

    LinearLayout.LayoutParams larguraTotal(int margemTopo) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(margemTopo);
        return lp;
    }

    TextView texto(String s, int sp, int cor, boolean negrito) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(cor);
        if (negrito) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(0, 1.15f);
        return t;
    }

    TextView rotulo(String s) {
        TextView t = texto(s.toUpperCase(), 12, TEXTO2, true);
        t.setLetterSpacing(0.05f);
        t.setPadding(0, dp(20), 0, dp(6));
        return t;
    }

    View marca() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER_HORIZONTAL);
        TextView n = texto("NOAX", 34, TEXTO, true);
        n.setGravity(Gravity.CENTER);
        n.setLetterSpacing(0.08f);
        l.addView(n);
        TextView s = texto("S T O R E", 12, AZUL, true);
        s.setGravity(Gravity.CENTER);
        l.addView(s);
        return l;
    }

    GradientDrawable fundo(int cor, int borda) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(cor);
        g.setCornerRadius(dp(10));
        if (borda != 0) g.setStroke(dp(1), borda);
        return g;
    }

    EditText campo(String dica, int tipo) {
        EditText e = new EditText(this);
        e.setHint(dica);
        e.setHintTextColor(TEXTO3);
        e.setTextColor(TEXTO);
        e.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        e.setInputType(tipo);
        e.setSingleLine(true);
        e.setBackground(fundo(PAINEL2, BORDA));
        e.setPadding(dp(14), dp(12), dp(14), dp(12));
        return e;
    }

    Button botao(String s, boolean principal) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, principal ? 17 : 15);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(principal ? 0xFFFFFFFF : TEXTO);
        b.setBackground(fundo(principal ? AZUL_FORTE : PAINEL2, principal ? 0 : BORDA));
        b.setPadding(dp(16), dp(14), dp(16), dp(14));
        b.setStateListAnimator(null);
        return b;
    }
}
