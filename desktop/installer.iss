; KI-MOBILE - installateur Windows (Inno Setup 6)
; Compilé automatiquement par Generer.txt :
;   ISCC.exe /DMyAppVersion=0.x.y "/DMyAppExe=KI-MOBILE 0.x.y.exe" installer.iss

#ifndef MyAppVersion
  #define MyAppVersion "0.0.0"
#endif
#ifndef MyAppExe
  #define MyAppExe "KI-MOBILE.exe"
#endif

#define MyAppName "KI-MOBILE"
#define MyAppPublisher "KI-GEST"
#define MyAppURL "https://github.com/KI-GEST/KI-MOBILE"

[Setup]
AppId={{C8D5E9A2-4F1B-4C8E-9B2A-1D3F5E7A9C01}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
; Droits utilisateur : pas d'élévation UAC inutile (le démarrage auto est par utilisateur)
PrivilegesRequired=lowest
OutputDir=release
OutputBaseFilename=KI-MOBILE-Setup-{#MyAppVersion}
SetupIconFile=assets\icon.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#MyAppExe}
CloseApplications=yes

[Languages]
Name: "french"; MessagesFile: "compiler:Languages\French.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "startupicon"; Description: "Démarrer KI-MOBILE automatiquement avec Windows"; GroupDescription: "Démarrage :"

[Files]
Source: "release\{#MyAppExe}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; Tasks: desktopicon
Name: "{userstartup}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; Tasks: startupicon

[Run]
Filename: "{app}\{#MyAppExe}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
