#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Organizador de Vendas - NOAX Store
Servidor local (somente biblioteca padrão do Python) + banco SQLite
guardado na própria pasta do aplicativo (pasta "dados").

Uso:
    python app.py              -> inicia e abre o navegador
    python app.py --rede       -> permite acesso por outros aparelhos da rede (celular)
    python app.py --sem-navegador
"""
import base64
import csv
import ctypes
import datetime as dt
import io
import json
import os
import socket
import sqlite3
import subprocess
import sys
import threading
import traceback
import unicodedata
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

VERSAO = "1.0.0"
PORTA = 8765

# ---------------------------------------------------------------- caminhos
if getattr(sys, "frozen", False):  # executável gerado pelo PyInstaller
    APP_DIR = os.path.dirname(os.path.abspath(sys.executable))
    WEB_DIR = os.path.join(getattr(sys, "_MEIPASS", APP_DIR), "web")
else:
    APP_DIR = os.path.dirname(os.path.abspath(__file__))
    WEB_DIR = os.path.join(APP_DIR, "web")


def _pasta_dados():
    """Usa a pasta 'dados' ao lado do programa. Se não houver permissão de
    escrita (ex.: instalado em Arquivos de Programas), usa %LOCALAPPDATA%."""
    preferida = os.path.join(APP_DIR, "dados")
    try:
        os.makedirs(preferida, exist_ok=True)
        teste = os.path.join(preferida, ".teste_escrita")
        with open(teste, "w") as f:
            f.write("ok")
        os.remove(teste)
        return preferida
    except OSError:
        alt = os.path.join(os.environ.get("LOCALAPPDATA", APP_DIR), "OrganizadorNoax", "dados")
        os.makedirs(alt, exist_ok=True)
        return alt


DATA_DIR = _pasta_dados()
DB_PATH = os.path.join(DATA_DIR, "vendas.db")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
LOCK = threading.RLock()

PALETA = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"]

CONFIG_PADRAO = {
    "logo_linha1": "NOAX",
    "logo_linha2": "STORE",
    "subtitulo": "Jd. Oriente",
    "titulo_nota": "RELATÓRIO DE VENDAS DO DIA",
    "rodape": "Obrigado e bom descanso!",
    "impressora": "",
    "colunas": 48,
    "imprimir_logo": True,
    "cortar_papel": True,
    "acentos": True,
    "nota_categorias": True,
    "nota_vendedores": True,
    "nota_conferencia": True,
    "nota_assinatura": True,
}


class ApiError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


class Bruto:
    """Resposta que não é JSON (ex.: CSV)."""

    def __init__(self, dados, tipo, nome=None):
        self.dados, self.tipo, self.nome = dados, tipo, nome


# ---------------------------------------------------------------- banco
def conectar():
    con = sqlite3.connect(DB_PATH, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


def agora():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def iniciar_banco():
    with LOCK, conectar() as con:
        con.executescript(
            """
            CREATE TABLE IF NOT EXISTS vendedores (
                id INTEGER PRIMARY KEY, nome TEXT NOT NULL,
                cor TEXT NOT NULL DEFAULT '#338ced', ativo INTEGER NOT NULL DEFAULT 1);
            CREATE TABLE IF NOT EXISTS categorias (
                id INTEGER PRIMARY KEY, nome TEXT NOT NULL,
                cor TEXT NOT NULL DEFAULT '#338ced', ativo INTEGER NOT NULL DEFAULT 1);
            CREATE TABLE IF NOT EXISTS formas (
                id INTEGER PRIMARY KEY, nome TEXT NOT NULL,
                cor TEXT NOT NULL DEFAULT '#338ced', ativo INTEGER NOT NULL DEFAULT 1,
                dinheiro INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS vendas (
                id INTEGER PRIMARY KEY,
                data TEXT NOT NULL, hora TEXT NOT NULL,
                vendedor_id INTEGER NOT NULL REFERENCES vendedores(id),
                categoria_id INTEGER REFERENCES categorias(id),
                forma_id INTEGER NOT NULL REFERENCES formas(id),
                descricao TEXT NOT NULL DEFAULT '',
                valor INTEGER NOT NULL,
                excluida INTEGER NOT NULL DEFAULT 0,
                criado_em TEXT NOT NULL, alterado_em TEXT);
            CREATE INDEX IF NOT EXISTS idx_vendas_data ON vendas(data);
            CREATE TABLE IF NOT EXISTS caixa (
                data TEXT PRIMARY KEY, fundo INTEGER NOT NULL DEFAULT 0,
                conferido TEXT NOT NULL DEFAULT '{}', obs TEXT NOT NULL DEFAULT '');
            CREATE TABLE IF NOT EXISTS config (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
            """
        )
        if con.execute("SELECT COUNT(*) FROM vendedores").fetchone()[0] == 0:
            for i, n in enumerate(["Bruno", "Luiz", "Rafael"]):
                con.execute("INSERT INTO vendedores(nome, cor) VALUES (?,?)", (n, PALETA[i]))
        if con.execute("SELECT COUNT(*) FROM categorias").fetchone()[0] == 0:
            cats = ["Capinhas", "Películas", "Carregadores e cabos", "Fones de ouvido",
                    "Acessórios", "Celulares", "Assistência técnica", "Outros"]
            for i, n in enumerate(cats):
                con.execute("INSERT INTO categorias(nome, cor) VALUES (?,?)", (n, PALETA[i % len(PALETA)]))
        if con.execute("SELECT COUNT(*) FROM formas").fetchone()[0] == 0:
            for i, (n, d) in enumerate([("Pix", 0), ("Débito", 0), ("Crédito", 0), ("Dinheiro", 1)]):
                con.execute("INSERT INTO formas(nome, cor, dinheiro) VALUES (?,?,?)", (n, PALETA[i], d))
        for k, v in CONFIG_PADRAO.items():
            con.execute("INSERT OR IGNORE INTO config(chave, valor) VALUES (?,?)", (k, json.dumps(v)))


def ler_config(con):
    cfg = dict(CONFIG_PADRAO)
    for r in con.execute("SELECT chave, valor FROM config"):
        try:
            cfg[r["chave"]] = json.loads(r["valor"])
        except ValueError:
            pass
    return cfg


def linhas(cur):
    return [dict(r) for r in cur]


def fazer_backup(motivo="manual"):
    os.makedirs(BACKUP_DIR, exist_ok=True)
    nome = f"vendas_{dt.datetime.now():%Y-%m-%d_%H-%M-%S}_{motivo}.db"
    destino = os.path.join(BACKUP_DIR, nome)
    with LOCK:
        src = sqlite3.connect(DB_PATH)
        dst = sqlite3.connect(destino)
        with dst:
            src.backup(dst)
        dst.close()
        src.close()
    # mantém só os 90 backups mais recentes
    arqs = sorted(f for f in os.listdir(BACKUP_DIR) if f.endswith(".db"))
    for velho in arqs[:-90]:
        try:
            os.remove(os.path.join(BACKUP_DIR, velho))
        except OSError:
            pass
    return destino


def backup_diario():
    os.makedirs(BACKUP_DIR, exist_ok=True)
    hoje = dt.date.today().isoformat()
    if not any(f.startswith(f"vendas_{hoje}") for f in os.listdir(BACKUP_DIR)):
        fazer_backup("auto")


# ---------------------------------------------------------------- validação
def _data(v, campo="data"):
    try:
        return dt.date.fromisoformat(str(v)).isoformat()
    except ValueError:
        raise ApiError(f"Data inválida em '{campo}'.")


def _hora(v):
    v = str(v or "").strip()
    try:
        return dt.datetime.strptime(v, "%H:%M").strftime("%H:%M")
    except ValueError:
        raise ApiError("Horário inválido (use HH:MM).")


def _int(v, campo, obrigatorio=True):
    if v in (None, ""):
        if obrigatorio:
            raise ApiError(f"Informe {campo}.")
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        raise ApiError(f"Valor inválido em {campo}.")


def _cor(v):
    v = str(v or "").strip()
    if len(v) == 7 and v.startswith("#"):
        try:
            int(v[1:], 16)
            return v
        except ValueError:
            pass
    return PALETA[0]


# ---------------------------------------------------------------- API
CADASTROS = {"vendedores": "vendedor_id", "categorias": "categoria_id", "formas": "forma_id"}


def api(metodo, partes, q, corpo):
    recurso = partes[0] if partes else ""
    ident = partes[1] if len(partes) > 1 else None
    acao = partes[2] if len(partes) > 2 else None

    with LOCK, conectar() as con:
        if recurso == "bootstrap" and metodo == "GET":
            sug = [r[0] for r in con.execute(
                "SELECT descricao FROM vendas WHERE descricao<>'' AND excluida=0 "
                "GROUP BY descricao ORDER BY MAX(id) DESC LIMIT 400")]
            return {
                "versao": VERSAO,
                "config": ler_config(con),
                "vendedores": linhas(con.execute("SELECT * FROM vendedores ORDER BY nome COLLATE NOCASE")),
                "categorias": linhas(con.execute("SELECT * FROM categorias ORDER BY nome COLLATE NOCASE")),
                "formas": linhas(con.execute("SELECT * FROM formas ORDER BY id")),
                "sugestoes": sug,
                "pasta_dados": DATA_DIR,
            }

        # ----- cadastros genéricos
        if recurso in CADASTROS:
            tab, fk = recurso, CADASTROS[recurso]
            if metodo == "GET":
                return linhas(con.execute(f"SELECT * FROM {tab} ORDER BY id"))
            if metodo == "POST":
                nome = str((corpo or {}).get("nome", "")).strip()
                if not nome:
                    raise ApiError("Informe o nome.")
                total = con.execute(f"SELECT COUNT(*) FROM {tab}").fetchone()[0]
                cor = _cor(corpo.get("cor") or PALETA[total % len(PALETA)])
                cur = con.execute(f"INSERT INTO {tab}(nome, cor) VALUES (?,?)", (nome, cor))
                if tab == "formas":
                    con.execute("UPDATE formas SET dinheiro=? WHERE id=?",
                                (1 if corpo.get("dinheiro") else 0, cur.lastrowid))
                return dict(con.execute(f"SELECT * FROM {tab} WHERE id=?", (cur.lastrowid,)).fetchone())
            i = _int(ident, "id")
            if not con.execute(f"SELECT 1 FROM {tab} WHERE id=?", (i,)).fetchone():
                raise ApiError("Registro não encontrado.", 404)
            if metodo == "PUT":
                corpo = corpo or {}
                if "nome" in corpo:
                    nome = str(corpo["nome"]).strip()
                    if not nome:
                        raise ApiError("O nome não pode ficar vazio.")
                    con.execute(f"UPDATE {tab} SET nome=? WHERE id=?", (nome, i))
                if "cor" in corpo:
                    con.execute(f"UPDATE {tab} SET cor=? WHERE id=?", (_cor(corpo["cor"]), i))
                if "ativo" in corpo:
                    con.execute(f"UPDATE {tab} SET ativo=? WHERE id=?", (1 if corpo["ativo"] else 0, i))
                if tab == "formas" and "dinheiro" in corpo:
                    con.execute("UPDATE formas SET dinheiro=? WHERE id=?", (1 if corpo["dinheiro"] else 0, i))
                return dict(con.execute(f"SELECT * FROM {tab} WHERE id=?", (i,)).fetchone())
            if metodo == "DELETE":
                usados = con.execute(f"SELECT COUNT(*) FROM vendas WHERE {fk}=?", (i,)).fetchone()[0]
                if usados:
                    con.execute(f"UPDATE {tab} SET ativo=0 WHERE id=?", (i,))
                    return {"desativado": True, "vendas": usados}
                con.execute(f"DELETE FROM {tab} WHERE id=?", (i,))
                return {"removido": True}

        # ----- vendas
        if recurso == "vendas":
            if metodo == "GET":
                excl = 1 if q.get("excluidas") == "1" else 0
                if "data" in q:
                    de = ate = _data(q["data"])
                else:
                    de, ate = _data(q.get("de"), "de"), _data(q.get("ate"), "ate")
                return linhas(con.execute(
                    "SELECT * FROM vendas WHERE data BETWEEN ? AND ? AND excluida=? "
                    "ORDER BY data, hora, id", (de, ate, excl)))
            if metodo == "POST" and ident and acao == "restaurar":
                con.execute("UPDATE vendas SET excluida=0, alterado_em=? WHERE id=?", (agora(), int(ident)))
                return {"ok": True}
            if metodo in ("POST", "PUT") and not acao:
                c = corpo or {}
                dados = {
                    "data": _data(c.get("data")),
                    "hora": _hora(c.get("hora")),
                    "vendedor_id": _int(c.get("vendedor_id"), "o vendedor"),
                    "categoria_id": _int(c.get("categoria_id"), "a categoria"),
                    "forma_id": _int(c.get("forma_id"), "a forma de pagamento"),
                    "descricao": str(c.get("descricao") or "").strip()[:200],
                    "valor": _int(c.get("valor"), "o valor"),
                }
                if dados["valor"] <= 0:
                    raise ApiError("O valor precisa ser maior que zero.")
                for campo, tab in (("vendedor_id", "vendedores"), ("categoria_id", "categorias"), ("forma_id", "formas")):
                    if not con.execute(f"SELECT 1 FROM {tab} WHERE id=?", (dados[campo],)).fetchone():
                        raise ApiError(f"Cadastro inexistente em {tab}.")
                if metodo == "POST":
                    cols = ",".join(dados) + ",criado_em"
                    cur = con.execute(f"INSERT INTO vendas({cols}) VALUES ({','.join('?' * (len(dados) + 1))})",
                                      (*dados.values(), agora()))
                    vid = cur.lastrowid
                else:
                    vid = _int(ident, "id")
                    sets = ",".join(f"{k}=?" for k in dados)
                    con.execute(f"UPDATE vendas SET {sets}, alterado_em=? WHERE id=?", (*dados.values(), agora(), vid))
                return dict(con.execute("SELECT * FROM vendas WHERE id=?", (vid,)).fetchone())
            if metodo == "DELETE" and ident:
                con.execute("UPDATE vendas SET excluida=1, alterado_em=? WHERE id=?", (agora(), int(ident)))
                return {"ok": True}

        # ----- caixa (fundo + conferência)
        if recurso == "caixa":
            data = _data(q.get("data"))
            if metodo == "GET":
                r = con.execute("SELECT * FROM caixa WHERE data=?", (data,)).fetchone()
                if not r:
                    return {"data": data, "fundo": 0, "conferido": {}, "obs": ""}
                d = dict(r)
                d["conferido"] = json.loads(d["conferido"] or "{}")
                return d
            if metodo == "PUT":
                c = corpo or {}
                conf = {str(k): (None if v in (None, "") else int(v)) for k, v in (c.get("conferido") or {}).items()}
                con.execute(
                    "INSERT INTO caixa(data, fundo, conferido, obs) VALUES (?,?,?,?) "
                    "ON CONFLICT(data) DO UPDATE SET fundo=excluded.fundo, conferido=excluded.conferido, obs=excluded.obs",
                    (data, int(c.get("fundo") or 0), json.dumps(conf), str(c.get("obs") or "")[:500]))
                return {"ok": True}

        # ----- configuração
        if recurso == "config":
            if metodo == "GET":
                return ler_config(con)
            if metodo == "PUT":
                for k, v in (corpo or {}).items():
                    if k in CONFIG_PADRAO:
                        con.execute("INSERT INTO config(chave, valor) VALUES (?,?) "
                                    "ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor", (k, json.dumps(v)))
                return ler_config(con)

    # rotas que não precisam do banco aberto
    if recurso == "impressoras" and metodo == "GET":
        lista, padrao = listar_impressoras()
        return {"lista": lista, "padrao": padrao}

    if recurso == "imprimir" and metodo == "POST":
        c = corpo or {}
        nome = str(c.get("impressora") or "").strip()
        if not nome:
            raise ApiError("Escolha a impressora em Configurações.")
        dados = gerar_escpos(c.get("linhas") or [], c.get("logo"), bool(c.get("cortar", True)),
                             bool(c.get("acentos", True)))
        imprimir_raw(nome, dados)
        return {"ok": True, "bytes": len(dados)}

    if recurso == "backup" and metodo == "POST":
        return {"arquivo": fazer_backup("manual")}

    if recurso == "encerrar" and metodo == "POST":
        threading.Timer(0.5, lambda: os._exit(0)).start()
        return {"ok": True}

    if recurso == "abrir-pasta" and metodo == "POST":
        if os.name == "nt":
            os.startfile(DATA_DIR)  # noqa
        return {"ok": True}

    if recurso == "exportar" and metodo == "GET":
        return exportar_csv(_data(q.get("de"), "de"), _data(q.get("ate"), "ate"))

    raise ApiError("Rota não encontrada.", 404)


def exportar_csv(de, ate):
    with LOCK, conectar() as con:
        rows = con.execute(
            """SELECT v.id, v.data, v.hora, ve.nome vendedor, c.nome categoria, f.nome forma,
                      v.descricao, v.valor
               FROM vendas v
               LEFT JOIN vendedores ve ON ve.id=v.vendedor_id
               LEFT JOIN categorias c ON c.id=v.categoria_id
               LEFT JOIN formas f ON f.id=v.forma_id
               WHERE v.excluida=0 AND v.data BETWEEN ? AND ? ORDER BY v.data, v.hora, v.id""",
            (de, ate)).fetchall()
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow(["ID", "Data", "Hora", "Vendedor", "Categoria", "Forma de pagamento", "Descrição", "Valor (R$)"])
    for r in rows:
        d = dt.date.fromisoformat(r["data"]).strftime("%d/%m/%Y")
        valor = f"{r['valor'] / 100:.2f}".replace(".", ",")
        w.writerow([r["id"], d, r["hora"], r["vendedor"], r["categoria"], r["forma"], r["descricao"], valor])
    return Bruto(("﻿" + buf.getvalue()).encode("utf-8"), "text/csv; charset=utf-8",
                 f"vendas_{de}_a_{ate}.csv")


# ---------------------------------------------------------------- impressão
SUBST = {"█": "#", "▓": "#", "▒": "+", "░": ".", "═": "=", "─": "-", "•": "*", "·": ".",
         "–": "-", "—": "-", "“": '"', "”": '"', "‘": "'", "’": "'", "…": "..."}


def codificar(texto, acentos):
    out = bytearray()
    for ch in str(texto):
        if acentos:
            try:
                out += ch.encode("cp860")
                continue
            except UnicodeEncodeError:
                pass
        if ch in SUBST:
            out += SUBST[ch].encode("ascii")
            continue
        base = unicodedata.normalize("NFKD", ch).encode("ascii", "ignore")
        out += base if base else b"?"
    return bytes(out)


def gerar_escpos(linhas_nota, logo, cortar, acentos):
    ESC, GS = b"\x1b", b"\x1d"
    out = bytearray(ESC + b"@")                 # inicializa
    out += ESC + b"t" + bytes([3 if acentos else 0])  # tabela PC860 (português)
    if logo and logo.get("dados"):
        try:
            larg = int(logo["larguraBytes"])
            alt = int(logo["altura"])
            bits = base64.b64decode(logo["dados"])
            if len(bits) == larg * alt and 0 < larg <= 72 and 0 < alt <= 600:
                out += ESC + b"a\x01"
                out += GS + b"v0\x00" + bytes([larg & 255, larg >> 8, alt & 255, alt >> 8]) + bits
                out += b"\n"
        except (ValueError, KeyError, TypeError):
            pass
    for ln in linhas_nota:
        if ln.get("previa"):
            continue
        alin = {"l": 0, "c": 1, "r": 2}.get(ln.get("a", "l"), 0)
        tam = int(ln.get("s", 0) or 0)
        out += ESC + b"a" + bytes([alin])
        out += ESC + b"E" + bytes([1 if ln.get("b") else 0])
        out += GS + b"!" + bytes([0x11 if tam == 2 else (0x01 if tam == 1 else 0x00)])
        out += codificar(ln.get("x", ""), acentos) + b"\n"
    out += ESC + b"a\x00" + ESC + b"E\x00" + GS + b"!\x00"
    out += ESC + b"d\x03"
    if cortar:
        out += GS + b"V\x42\x00"                # avança até a guilhotina e corta (parcial)
    return bytes(out)


def listar_impressoras():
    if os.name != "nt":
        return [], None
    from ctypes import wintypes

    winspool = ctypes.WinDLL("winspool.drv")

    class PRINTER_INFO_4(ctypes.Structure):
        _fields_ = [("pPrinterName", wintypes.LPWSTR), ("pServerName", wintypes.LPWSTR),
                    ("Attributes", wintypes.DWORD)]

    enum = winspool.EnumPrintersW
    enum.argtypes = [wintypes.DWORD, wintypes.LPWSTR, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD,
                     ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD)]
    enum.restype = wintypes.BOOL
    flags = 0x2 | 0x4  # LOCAL | CONNECTIONS
    precisa, qtd = wintypes.DWORD(0), wintypes.DWORD(0)
    enum(flags, None, 4, None, 0, ctypes.byref(precisa), ctypes.byref(qtd))
    nomes = []
    if precisa.value:
        buf = ctypes.create_string_buffer(precisa.value)
        if enum(flags, None, 4, ctypes.cast(buf, ctypes.c_void_p), precisa, ctypes.byref(precisa), ctypes.byref(qtd)):
            arr = ctypes.cast(buf, ctypes.POINTER(PRINTER_INFO_4))
            nomes = [arr[i].pPrinterName for i in range(qtd.value)]
    padrao = None
    get_def = winspool.GetDefaultPrinterW
    get_def.argtypes = [wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    tam = wintypes.DWORD(0)
    get_def(None, ctypes.byref(tam))
    if tam.value:
        b = ctypes.create_unicode_buffer(tam.value)
        if get_def(b, ctypes.byref(tam)):
            padrao = b.value
    return nomes, padrao


def imprimir_raw(nome, dados):
    if os.name != "nt":
        raise ApiError("Impressão direta só funciona no Windows.")
    from ctypes import wintypes

    winspool = ctypes.WinDLL("winspool.drv", use_last_error=True)

    class DOC_INFO_1(ctypes.Structure):
        _fields_ = [("pDocName", wintypes.LPWSTR), ("pOutputFile", wintypes.LPWSTR),
                    ("pDatatype", wintypes.LPWSTR)]

    winspool.OpenPrinterW.argtypes = [wintypes.LPWSTR, ctypes.POINTER(wintypes.HANDLE), ctypes.c_void_p]
    winspool.StartDocPrinterW.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(DOC_INFO_1)]
    winspool.StartDocPrinterW.restype = wintypes.DWORD
    winspool.WritePrinter.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD,
                                      ctypes.POINTER(wintypes.DWORD)]
    for fn in ("StartPagePrinter", "EndPagePrinter", "EndDocPrinter", "ClosePrinter"):
        getattr(winspool, fn).argtypes = [wintypes.HANDLE]

    h = wintypes.HANDLE()
    if not winspool.OpenPrinterW(nome, ctypes.byref(h), None):
        raise ApiError(f'Não consegui abrir a impressora "{nome}". Verifique se ela está ligada e instalada.')
    try:
        doc = DOC_INFO_1("Vendas NOAX", None, "RAW")
        if not winspool.StartDocPrinterW(h, 1, ctypes.byref(doc)):
            raise ApiError("A impressora recusou o modo RAW. Use \"Imprimir pelo Windows\" "
                           "ou instale o driver Epson APD da TM-T20.")
        try:
            winspool.StartPagePrinter(h)
            escrito = wintypes.DWORD(0)
            buf = ctypes.create_string_buffer(dados, len(dados))
            ok = winspool.WritePrinter(h, buf, len(dados), ctypes.byref(escrito))
            winspool.EndPagePrinter(h)
            if not ok or escrito.value != len(dados):
                raise ApiError("Falha ao enviar os dados para a impressora.")
        finally:
            winspool.EndDocPrinter(h)
    finally:
        winspool.ClosePrinter(h)


# ---------------------------------------------------------------- HTTP
TIPOS = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "application/javascript; charset=utf-8", ".svg": "image/svg+xml",
         ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json"}


class Handler(BaseHTTPRequestHandler):
    server_version = "OrganizadorNoax/" + VERSAO

    def log_message(self, *args):
        pass

    def do_GET(self):
        self._rota("GET")

    def do_POST(self):
        self._rota("POST")

    def do_PUT(self):
        self._rota("PUT")

    def do_DELETE(self):
        self._rota("DELETE")

    def _enviar(self, status, corpo, tipo, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(corpo)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(corpo)

    def _json(self, status, obj):
        self._enviar(status, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _rota(self, metodo):
        u = urlparse(self.path)
        if u.path.startswith("/api/"):
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            try:
                corpo = None
                if metodo in ("POST", "PUT"):
                    n = int(self.headers.get("Content-Length") or 0)
                    if n:
                        corpo = json.loads(self.rfile.read(n).decode("utf-8"))
                partes = [p for p in u.path[5:].split("/") if p]
                res = api(metodo, partes, q, corpo)
                if isinstance(res, Bruto):
                    extra = {"Content-Disposition": f'attachment; filename="{res.nome}"'} if res.nome else None
                    self._enviar(200, res.dados, res.tipo, extra)
                else:
                    self._json(200, res)
            except ApiError as e:
                self._json(e.status, {"erro": str(e)})
            except Exception as e:  # noqa
                traceback.print_exc()
                self._json(500, {"erro": f"Erro interno: {e}"})
            return
        if metodo != "GET":
            return self._json(405, {"erro": "Método não permitido"})
        caminho = u.path if u.path != "/" else "/index.html"
        alvo = os.path.normpath(os.path.join(WEB_DIR, caminho.lstrip("/")))
        if not alvo.startswith(os.path.normpath(WEB_DIR)) or not os.path.isfile(alvo):
            return self._enviar(404, b"Nao encontrado", "text/plain")
        with open(alvo, "rb") as f:
            dados = f.read()
        self._enviar(200, dados, TIPOS.get(os.path.splitext(alvo)[1].lower(), "application/octet-stream"))


def abrir_janela(url):
    """Abre como 'aplicativo' (sem barra de endereço) no Edge ou Chrome; senão no navegador padrão."""
    candidatos = []
    for base in (os.environ.get("ProgramFiles(x86)", ""), os.environ.get("ProgramFiles", ""),
                 os.environ.get("LOCALAPPDATA", "")):
        if base:
            candidatos.append(os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"))
            candidatos.append(os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"))
    for exe in candidatos:
        if os.path.isfile(exe):
            try:
                subprocess.Popen([exe, f"--app={url}", "--window-size=1440,900"])
                return
            except OSError:
                pass
    webbrowser.open(url)


def porta_em_uso(porta):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", porta)) == 0


def main():
    args = sys.argv[1:]
    if sys.stdout is None or sys.stderr is None:  # executável sem console
        log = open(os.path.join(DATA_DIR, "registro.log"), "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stdout or log
        sys.stderr = sys.stderr or log
    url = f"http://127.0.0.1:{PORTA}/"
    if porta_em_uso(PORTA):  # já está aberto: só mostra a janela
        if "--sem-navegador" not in args:
            abrir_janela(url)
        return
    iniciar_banco()
    try:
        backup_diario()
    except Exception:  # noqa
        traceback.print_exc()
    host = "0.0.0.0" if "--rede" in args else "127.0.0.1"
    srv = ThreadingHTTPServer((host, PORTA), Handler)
    print(f"Organizador de Vendas NOAX {VERSAO}")
    print(f"Banco de dados: {DB_PATH}")
    print(f"Abra no navegador: {url}")
    print("Para encerrar, feche esta janela.")
    if "--sem-navegador" not in args:
        threading.Timer(0.6, abrir_janela, args=(url,)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
