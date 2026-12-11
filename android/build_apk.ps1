# Gera o app do celular (NOAX Vendas) sem Gradle: aapt2 -> javac -> d8 -> zipalign -> apksigner.
# Saída: dist\OrganizadorNoax-Celular.apk  (e uma cópia em web\celular.apk, que o computador
# oferece para download em http://IP:8765/celular.apk)
#
# A chave de assinatura fica em android\chave\ (fora do git). GUARDE UMA CÓPIA dela:
# sem a mesma chave, o celular não aceita instalar uma versão nova por cima da antiga.
param(
    [string]$Versao = "1.1.0",
    [int]$CodigoVersao = 2
)
$ErrorActionPreference = "Stop"

$raiz = Split-Path -Parent $PSScriptRoot
$and = $PSScriptRoot
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA "Android\Sdk" }
$bt = Get-ChildItem (Join-Path $sdk "build-tools") -Directory | Where-Object { $_.Name -notmatch "rc" } |
      Sort-Object { [version]($_.Name) } | Select-Object -Last 1
$plat = Get-ChildItem (Join-Path $sdk "platforms") -Directory | Sort-Object { [int]($_.Name -replace "\D", "") } |
        Select-Object -Last 1
$androidJar = Join-Path $plat.FullName "android.jar"
$jdk = Get-ChildItem "C:\Program Files\Java", "C:\Program Files\Eclipse Adoptium", "C:\Program Files\Microsoft" -Directory -ErrorAction SilentlyContinue |
       Where-Object { $_.Name -match "^jdk-?(1[7-9]|2\d)" } | Sort-Object Name | Select-Object -Last 1
if (-not $bt -or -not (Test-Path $androidJar)) { throw "Android SDK não encontrado em $sdk" }
if (-not $jdk) { throw "JDK 17 ou mais novo não encontrado" }
$env:JAVA_HOME = $jdk.FullName
$env:PATH = (Join-Path $jdk.FullName "bin") + ";" + $env:PATH
Write-Host "SDK: $($bt.Name) / $($plat.Name)   JDK: $($jdk.Name)"

$out = Join-Path $and "build"
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force "$out\res", "$out\classes", "$out\dex" | Out-Null

function Invoke-Passo($nome, [scriptblock]$cmd) {
    Write-Host "-> $nome"
    $ErrorActionPreference = "Continue"   # ferramentas que escrevem no stderr não são erro; vale o código de saída
    & $cmd 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -and $_ -notmatch "^Generating|^Note:" } | ForEach-Object { Write-Host "   $_" }
    if ($LASTEXITCODE -ne 0) { throw "Falhou: $nome" }
}

# ícones nos tamanhos do Android, a partir do ícone do programa
Invoke-Passo "ícones" { python -c @"
import sys, os
from PIL import Image
src = Image.open(sys.argv[1]).convert('RGBA')
for pasta, tam in [('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)]:
    d = os.path.join(sys.argv[2], 'mipmap-' + pasta)
    os.makedirs(d, exist_ok=True)
    src.resize((tam, tam), Image.LANCZOS).save(os.path.join(d, 'ic_launcher.png'))
"@ (Join-Path $raiz "recursos\icone.png") "$out\res" }

$aapt2 = Join-Path $bt.FullName "aapt2.exe"
Invoke-Passo "aapt2 compile" { & $aapt2 compile --dir "$out\res" -o "$out\res.zip" }
Invoke-Passo "aapt2 link" { & $aapt2 link -o "$out\base.apk" -I $androidJar --manifest (Join-Path $and "AndroidManifest.xml") `
    --min-sdk-version 21 --target-sdk-version 34 --version-code $CodigoVersao --version-name $Versao "$out\res.zip" }

$fontes = Get-ChildItem (Join-Path $and "src") -Recurse -Filter *.java | ForEach-Object { $_.FullName }
Invoke-Passo "javac" { & javac -nowarn -Xlint:-options -source 11 -target 11 -encoding UTF-8 -cp $androidJar -d "$out\classes" $fontes }
$classes = Get-ChildItem "$out\classes" -Recurse -Filter *.class | ForEach-Object { $_.FullName }
Invoke-Passo "d8" { & (Join-Path $bt.FullName "d8.bat") --release --min-api 21 --lib $androidJar --output "$out\dex" $classes }

Invoke-Passo "juntar classes.dex" { python -c @"
import sys, shutil, zipfile
shutil.copy(sys.argv[1], sys.argv[2])
with zipfile.ZipFile(sys.argv[2], 'a', zipfile.ZIP_DEFLATED) as z:
    z.write(sys.argv[3], 'classes.dex')
"@ "$out\base.apk" "$out\sem-assinatura.apk" "$out\dex\classes.dex" }
Invoke-Passo "zipalign" { & (Join-Path $bt.FullName "zipalign.exe") -p -f 4 "$out\sem-assinatura.apk" "$out\alinhado.apk" }

# chave de assinatura (criada uma vez só)
$chaveDir = Join-Path $and "chave"
$ks = Join-Path $chaveDir "noax-vendas.jks"
$senhaArq = Join-Path $chaveDir "senha.txt"
if (-not (Test-Path $ks)) {
    New-Item -ItemType Directory -Force $chaveDir | Out-Null
    $bytes = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $senha = [Convert]::ToBase64String($bytes) -replace "[+/=]", "x"
    [IO.File]::WriteAllText($senhaArq, $senha)
    Invoke-Passo "criar chave de assinatura" { & keytool -genkeypair -keystore $ks -storetype PKCS12 -alias noax `
        -keyalg RSA -keysize 3072 -validity 10000 -storepass $senha -keypass $senha `
        -dname "CN=NOAX Store, O=NOAX Store, L=Jd. Oriente, C=BR" }
    Write-Host "   Chave criada em $chaveDir  -> GUARDE UMA CÓPIA (necessária para atualizar o app)."
}

New-Item -ItemType Directory -Force (Join-Path $raiz "dist") | Out-Null
$apk = Join-Path $raiz "dist\OrganizadorNoax-Celular.apk"
$apksigner = Join-Path $bt.FullName "apksigner.bat"
Invoke-Passo "apksigner sign" { & $apksigner sign --ks $ks --ks-key-alias noax --ks-pass "file:$senhaArq" `
    --out $apk "$out\alinhado.apk" }
Invoke-Passo "apksigner verify" { & $apksigner verify $apk }
Remove-Item "$apk.idsig" -ErrorAction SilentlyContinue

Copy-Item $apk (Join-Path $raiz "web\celular.apk") -Force
$kb = [math]::Round((Get-Item $apk).Length / 1KB)
Write-Host "Pronto: $apk ($kb KB)"
