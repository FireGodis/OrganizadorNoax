<p align="center"><img src="recursos/icone.png" width="96" alt=""></p>

# Organizador de Vendas — NOAX Store (Jd. Oriente)

Substitui a caderneta de vendas da loja. Cada venda é registrada com **vendedor, valor, forma de pagamento (Pix, Débito, Crédito, Dinheiro) e o que foi vendido**, e a notinha do dia vai sendo montada na tela em tempo real. No fim do dia é só imprimir na **Epson TM-T20** e conferir com a maquininha.

## Instalação

1. Baixe o `OrganizadorNoax-Instalador-x.y.z.exe` na página de [Releases](https://github.com/FireGodis/OrganizadorNoax/releases).
2. Execute e siga os passos (não precisa ser administrador).
3. Abra pelo atalho **Organizador de Vendas NOAX**.

Prefere sem instalar? Use o `OrganizadorNoax-Portatil.exe`: coloque numa pasta e execute. O banco fica na subpasta `dados` ao lado dele.

> O Windows SmartScreen pode avisar que o programa é de um "editor desconhecido". Clique em **Mais informações → Executar assim mesmo**.

## O que ele faz

- **Registrar venda**: escolha o vendedor (fica lembrado), digite o valor, a forma de pagamento, a categoria e (opcional) a descrição. **Enter** registra.
- **Notinha ao vivo** com zoom (botões ou Ctrl + rodinha). No topo dela já aparecem o **total do dia**, o total de **Pix, Débito, Crédito e Dinheiro** separados e o **total de cada vendedor**. A venda que está sendo digitada aparece destacada.
- **Editar / excluir** vendas. As excluídas vão para "Excluídas" e podem ser restauradas.
- **Conferência do caixa**: informe o fundo de troco e o que a maquininha/gaveta mostra. O sistema aponta as diferenças e dá dicas: venda não anotada, venda lançada na forma de pagamento errada, venda duplicada.
- **Imprimir** direto na TM-T20 (ESC/POS, com logo e corte do papel) ou por qualquer impressora do Windows.
- **Gráficos** de pizza, barras e linhas por categoria, vendedor ou forma de pagamento (dia, 7 dias, mês, ano ou período livre). Exemplo: *Capinhas: 35% das vendas: R$ 658,00*.
- **Tudo editável**: vendedores, categorias, formas de pagamento (nome e cor), textos da notinha e largura do papel.
- **Exportar** vendas para planilha (CSV, abre no Excel).

## Usar pelo celular (Android)

O celular precisa estar **no mesmo Wi-Fi** do computador. Só entra quem for autorizado no computador.

1. No computador: **Configurações → Acesso pelo celular**, ligue o acesso. Se o Windows perguntar sobre o firewall, permita em **redes privadas**.
2. Baixe o app no celular: abra no navegador do celular o endereço mostrado ali (`http://IP-DO-PC:8765/celular.apk`) e instale (é preciso permitir "instalar apps desconhecidos").
3. No computador, clique em **Gerar código**. No celular, toque em **Procurar** (ou digite o IP), coloque o código de 6 dígitos e toque em **Conectar**.

Tudo fica **sincronizado em tempo real**: uma venda ou alteração feita no celular aparece na hora no computador e nos outros celulares, e vice-versa.

O código vale 10 minutos e só uma vez. Para tirar o acesso de um celular, remova-o da lista em **Configurações → Acesso pelo celular**.

## Onde ficam os dados

Os dados ficam no arquivo `dados\vendas.db`, dentro da pasta do programa. A pasta abre pelo menu Iniciar → *Pasta dos dados* ou em **Configurações → Abrir pasta**.
Um **backup automático** é feito todo dia em `dados\backups` (são guardados os últimos 90). Desinstalar o programa **não** apaga os dados.

## Impressora Epson TM-T20

1. Instale o driver da Epson (*EPSON TM-T20 Receipt*) normalmente no Windows.
2. No programa, vá em **Configurações → Impressora** e escolha a TM-T20 (se ela estiver instalada, é escolhida automaticamente).
3. Clique em **Imprimir página de teste**. Se a linha de números não ocupar a largura toda, ajuste **Colunas** (48 para papel de 80 mm, 32 para papel de 58 mm).
4. Se os acentos saírem errados, desmarque **Imprimir acentos**.

## Rodando pelo código-fonte

Precisa só do Python 3.9+ (nenhuma biblioteca extra):

```
python app.py            # abre a janela (o celular só entra depois de pareado)
```

Para gerar o executável, o instalador e o APK: `build.bat` (precisa de `pip install pyinstaller`, do [Inno Setup 6](https://jrsoftware.org/isinfo.php), do JDK 17+ e do Android SDK com build-tools e platform 34+; o código-fonte do app fica em `android/`).
