#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Organizador de Vendas - NOAX Store
Servidor local (somente biblioteca padrão do Python) + banco SQLite
guardado na própria pasta do aplicativo (pasta "dados").

Uso:
    python app.py              -> inicia e abre o navegador
    (o acesso pelo celular é ligado em Configurações -> Acesso pelo celular e exige pareamento)
    python app.py --sem-navegador
"""
import base64
import csv
import ctypes
import datetime as dt
import hashlib
import io
import json
import secrets
import os
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import traceback
import unicodedata
import webbrowser
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

VERSAO = "1.1.1"
PORTA = 8765
PORTA_DESCOBERTA = 8766  # UDP: o app do celular procura o computador na rede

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
    "acesso_celular": False,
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
            CREATE TABLE IF NOT EXISTS aparelhos (
                id INTEGER PRIMARY KEY, nome TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
                criado TEXT NOT NULL, ultimo_acesso TEXT);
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


# ---------------------------------------------------------------- acesso pelo celular
# O celular só acessa depois de parear: o computador mostra um código de 6 dígitos
# (vale 10 minutos, serve para UM aparelho e cai após 5 erros). Ao parear, o celular
# recebe uma chave própria; o banco guarda só o hash dela e o PC pode revogá-la.
PAREAMENTO = {"codigo": None, "expira": 0.0, "tentativas": 0}
ULTIMO_REGISTRO = {}  # hash -> quando o último acesso foi gravado (evita gravar a cada requisição)
ROTAS_SO_PC = {"encerrar", "abrir-pasta"}


def _hash_token(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def ips_locais():
    ips = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))  # não envia nada; só descobre a interface da rede
            ips.append(s.getsockname()[0])
    except OSError:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip not in ips and not ip.startswith("127."):
                ips.append(ip)
    except OSError:
        pass
    return ips


def codigo_ativo():
    p = PAREAMENTO
    return p["codigo"] if p["codigo"] and time.time() < p["expira"] else None


def info_celular(con):
    cod = codigo_ativo()
    return {
        "ativo": bool(ler_config(con).get("acesso_celular")),
        "ips": ips_locais(),
        "porta": PORTA,
        "codigo": cod,
        "expira_em": max(0, int(PAREAMENTO["expira"] - time.time())) if cod else 0,
        "aparelhos": linhas(con.execute(
            "SELECT id, nome, criado, ultimo_acesso FROM aparelhos ORDER BY id DESC")),
        "apk": os.path.isfile(os.path.join(WEB_DIR, "celular.apk")),
    }


def parear(con, corpo):
    p = PAREAMENTO
    cod = str(corpo.get("codigo") or "").strip().replace(" ", "")
    if not codigo_ativo():
        raise ApiError("Nenhum código ativo. No computador, vá em Configurações → Acesso pelo celular "
                       "e clique em Gerar código.", 403)
    if not secrets.compare_digest(cod, p["codigo"]):
        p["tentativas"] += 1
        if p["tentativas"] >= 5:
            p["codigo"] = None
            raise ApiError("Código errado 5 vezes. Gere um novo código no computador.", 403)
        raise ApiError(f"Código incorreto. Restam {5 - p['tentativas']} tentativas.", 403)
    nome = str(corpo.get("nome") or "").strip()[:40] or "Celular"
    token = secrets.token_urlsafe(32)
    con.execute("INSERT INTO aparelhos(nome, token_hash, criado, ultimo_acesso) VALUES (?,?,?,?)",
                (nome, _hash_token(token), agora(), agora()))
    p["codigo"] = None  # o código serve para um aparelho só
    cfg = ler_config(con)
    return {"token": token, "loja": f"{cfg.get('logo_linha1', '')} {cfg.get('logo_linha2', '')}".strip()}


def aparelho_do_token(token):
    if not token:
        return None
    h = _hash_token(token)
    with LOCK, conectar() as con:
        r = con.execute("SELECT id FROM aparelhos WHERE token_hash=?", (h,)).fetchone()
        if not r:
            return None
        if time.time() - ULTIMO_REGISTRO.get(h, 0) > 60:
            ULTIMO_REGISTRO[h] = time.time()
            con.execute("UPDATE aparelhos SET ultimo_acesso=? WHERE id=?", (agora(), r["id"]))
        return r["id"]


def servico_descoberta():
    """Responde ao app do celular que procura o computador na rede (UDP)."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("", PORTA_DESCOBERTA))
    except OSError:
        traceback.print_exc()
        return
    while True:
        try:
            dados, origem = s.recvfrom(256)
            if dados.strip() != b"NOAX?":
                continue
            with LOCK, conectar() as con:
                if not ler_config(con).get("acesso_celular"):
                    continue
            resp = json.dumps({"app": "noax", "porta": PORTA, "pc": socket.gethostname()})
            s.sendto(b"NOAX!" + resp.encode("utf-8"), origem)
        except Exception:  # noqa
            time.sleep(1)


class Mudancas:
    """Contador de alterações para sincronizar as telas (PC e celulares) em tempo real.

    Cada tela fica esperando em /api/mudancas?rev=N; quando alguém grava algo, todas acordam e recarregam.
    """
    TIPOS = {"vendas": "vendas", "caixa": "vendas", "vendedores": "cadastros", "categorias": "cadastros",
             "formas": "cadastros", "config": "cadastros", "celular": "celular"}

    def __init__(self):
        self.rev = int(time.time() * 1000)  # começa num número novo a cada abertura do programa
        self.lista = []  # últimas alterações: (rev, tipo, origem)
        self.cond = threading.Condition()

    def marcar(self, recurso, origem):
        tipo = self.TIPOS.get(recurso)
        if not tipo:
            return
        with self.cond:
            self.rev += 1
            self.lista = (self.lista + [(self.rev, tipo, origem)])[-100:]
            self.cond.notify_all()

    def esperar(self, rev, limite=25.0):
        with self.cond:
            if rev is not None:
                self.cond.wait_for(lambda: self.rev != rev, timeout=limite)
            if rev is None or rev == self.rev:
                novas = []
            elif self.lista and rev >= self.lista[0][0] - 1 and rev < self.rev:
                novas = [{"tipo": t, "origem": o} for r, t, o in self.lista if r > rev]
            else:
                novas = None  # perdeu o histórico (ou o programa reiniciou): recarrega tudo
            return {"rev": self.rev, "mudancas": novas}


MUDANCAS = Mudancas()


def api(metodo, partes, q, corpo, remoto=False):
    recurso = partes[0] if partes else ""
    ident = partes[1] if len(partes) > 1 else None
    acao = partes[2] if len(partes) > 2 else None

    with LOCK, conectar() as con:
        if recurso == "bootstrap" and metodo == "GET":
            sug = [r[0] for r in con.execute(
                "SELECT descricao FROM vendas WHERE descricao<>'' AND excluida=0 "
                "GROUP BY descricao ORDER BY MAX(id) DESC LIMIT 400")]
            rev = MUDANCAS.rev
            return {
                "rev": rev,
                "versao": VERSAO,
                "config": ler_config(con),
                "vendedores": linhas(con.execute("SELECT * FROM vendedores ORDER BY nome COLLATE NOCASE")),
                "categorias": linhas(con.execute("SELECT * FROM categorias ORDER BY nome COLLATE NOCASE")),
                "formas": linhas(con.execute("SELECT * FROM formas ORDER BY id")),
                "sugestoes": sug,
                "pasta_dados": "" if remoto else DATA_DIR,
                "remoto": remoto,
            }

        # ----- acesso pelo celular
        if recurso == "celular":
            if ident == "parear" and metodo == "POST":
                return parear(con, corpo or {})
            if ident == "ping" and metodo == "GET":
                return {"ok": True, "versao": VERSAO}
            if remoto:
                raise ApiError("Isso só pode ser feito no computador da loja.", 403)
            if metodo == "GET" and not ident:
                return info_celular(con)
            if metodo == "PUT" and not ident:
                ativo = bool((corpo or {}).get("ativo"))
                con.execute("INSERT INTO config(chave, valor) VALUES ('acesso_celular', ?) "
                            "ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor", (json.dumps(ativo),))
                if not ativo:
                    PAREAMENTO["codigo"] = None
                return info_celular(con)
            if metodo == "POST" and ident == "codigo":
                if not ler_config(con).get("acesso_celular"):
                    raise ApiError("Ligue o acesso pelo celular primeiro.")
                PAREAMENTO.update(codigo=f"{secrets.randbelow(1000000):06d}", expira=time.time() + 600, tentativas=0)
                return info_celular(con)
            if metodo == "DELETE" and ident:
                con.execute("DELETE FROM aparelhos WHERE id=?", (int(ident),))
                return info_celular(con)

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
                    if k in CONFIG_PADRAO and k != "acesso_celular":
                        con.execute("INSERT INTO config(chave, valor) VALUES (?,?) "
                                    "ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor", (k, json.dumps(v)))
                return ler_config(con)

    # rotas que não precisam do banco aberto
    if remoto and recurso in ROTAS_SO_PC:
        raise ApiError("Isso só pode ser feito no computador da loja.", 403)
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
         ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json",
         ".apk": "application/vnd.android.package-archive"}

PAGINA_SEM_ACESSO = """<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>NOAX Store</title>
<body style="background:#0e1014;color:#eef0f4;font:16px system-ui,sans-serif;padding:32px;text-align:center">
<h2>Celular não autorizado</h2><p>Use o aplicativo <b>NOAX Vendas</b> e digite o código de autorização
que aparece no computador da loja (Configurações → Acesso pelo celular).</p>
<p><a style="color:#5bb8e8" href="/celular.apk">Baixar o aplicativo</a></p></body></html>""".encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "OrganizadorNoax/" + VERSAO
    # HTTP/1.1 com conexão mantida: quem fecha é o cliente. Com HTTP/1.0 o servidor fechava logo
    # depois de escrever e, em Wi-Fi mais lento, o celular perdia o fim dos arquivos maiores
    # (net::ERR_CONTENT_LENGTH_MISMATCH). Toda resposta sai com Content-Length (ver _enviar).
    protocol_version = "HTTP/1.1"
    timeout = 60  # conexão parada por mais que isso é encerrada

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

    def _token(self):
        t = self.headers.get("X-Noax-Token")
        if t:
            return t.strip()
        try:
            c = SimpleCookie(self.headers.get("Cookie") or "")
            return c["noax_token"].value if "noax_token" in c else None
        except Exception:  # noqa
            return None

    def _liberar_remoto(self, u):
        """Pedidos que não vêm do próprio computador: só com o acesso ligado e o celular pareado."""
        with LOCK, conectar() as con:
            ativo = ler_config(con).get("acesso_celular")
        if not ativo:
            if u.path.startswith("/api/"):
                self._json(403, {"erro": "O acesso pelo celular está desligado no computador."})
            else:
                self._enviar(403, PAGINA_SEM_ACESSO.replace("não autorizado".encode(), "desligado no computador".encode()),
                             "text/html; charset=utf-8")
            return False
        if u.path in ("/api/celular/parear", "/celular.apk", "/icone.svg"):
            return True
        if aparelho_do_token(self._token()):
            return True
        if u.path.startswith("/api/"):
            self._json(401, {"erro": "Celular não autorizado. Faça o pareamento de novo no aplicativo."})
        else:
            self._enviar(401, PAGINA_SEM_ACESSO, "text/html; charset=utf-8")
        return False

    def _rota(self, metodo):
        # lê o corpo inteiro antes de qualquer resposta, para a conexão seguir alinhada mesmo se o pedido for recusado
        n = int(self.headers.get("Content-Length") or 0)
        bruto = self.rfile.read(n) if n > 0 else b""
        u = urlparse(self.path)
        ip = self.client_address[0]
        remoto = not (ip.startswith("127.") or ip in ("::1", "::ffff:127.0.0.1"))
        if remoto and not self._liberar_remoto(u):
            return
        if u.path.startswith("/api/"):
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            try:
                corpo = None
                if metodo in ("POST", "PUT") and bruto:
                    corpo = json.loads(bruto.decode("utf-8"))
                partes = [p for p in u.path[5:].split("/") if p]
                if partes == ["mudancas"] and metodo == "GET":  # fora do LOCK: fica esperando até 25 s
                    rev = q.get("rev")
                    return self._json(200, MUDANCAS.esperar(int(rev) if rev and rev.isdigit() else None))
                res = api(metodo, partes, q, corpo, remoto)
                if metodo != "GET" and partes:
                    MUDANCAS.marcar(partes[0], self.headers.get("X-Noax-Cliente", ""))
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
        ext = os.path.splitext(alvo)[1].lower()
        extra = {"Content-Disposition": 'attachment; filename="NOAX-Vendas.apk"'} if ext == ".apk" else None
        self._enviar(200, dados, TIPOS.get(ext, "application/octet-stream"), extra)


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
    # escuta na rede para o app do celular; quem não for o próprio PC precisa estar pareado
    srv = ThreadingHTTPServer(("0.0.0.0", PORTA), Handler)
    threading.Thread(target=servico_descoberta, daemon=True).start()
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
