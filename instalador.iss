; Instalador do Organizador de Vendas - NOAX Store (Inno Setup 6)
; Compile com: "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" instalador.iss

#define AppNome "Organizador de Vendas NOAX"
#define AppVersao "1.1.0"
#define AppExe "OrganizadorNoax.exe"

[Setup]
AppId={{6E7C2B1A-4F0D-4C8E-9B57-3A1D0C9E5F21}
AppName={#AppNome}
AppVersion={#AppVersao}
AppPublisher=NOAX Store - Jd. Oriente
DefaultDirName={localappdata}\Programs\OrganizadorNoax
DefaultGroupName={#AppNome}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=dist
OutputBaseFilename=OrganizadorNoax-Instalador-{#AppVersao}
SetupIconFile=recursos\icone.ico
UninstallDisplayIcon={app}\{#AppExe}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes

[Languages]
Name: "ptbr"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "Criar atalho na Área de Trabalho"; GroupDescription: "Atalhos:"

[Files]
Source: "dist\OrganizadorNoax\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#AppNome}"; Filename: "{app}\{#AppExe}"
Name: "{group}\Pasta dos dados (banco e backups)"; Filename: "{app}\dados"
Name: "{group}\Desinstalar {#AppNome}"; Filename: "{uninstallexe}"
Name: "{userdesktop}\{#AppNome}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Dirs]
Name: "{app}\dados"

[Run]
Filename: "{app}\{#AppExe}"; Description: "Abrir o {#AppNome} agora"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{cmd}"; Parameters: "/c curl -s -X POST http://127.0.0.1:8765/api/encerrar"; Flags: runhidden; RunOnceId: "EncerrarServidor"

[UninstallDelete]
; os dados (vendas.db e backups) NÃO são apagados na desinstalação
Type: files; Name: "{app}\dados\registro.log"
