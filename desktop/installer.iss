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

; Ferme toute version déjà installée ou portable de KI-MOBILE avant de copier la nouvelle,
; y compris quand l'ancien exe tourne depuis un autre dossier (Restart Manager ne le voit pas).
[Code]
type
  TProcessEntry32 = record
    dwSize: LongWord;
    cntUsage: LongWord;
    th32ProcessID: LongWord;
    th32DefaultHeapID: LongInt;
    th32ModuleID: LongWord;
    cntThreads: LongWord;
    th32ParentProcessID: LongWord;
    pcPriClassBase: LongInt;
    dwFlags: LongWord;
    szExeFile: array[0..259] of Char;
  end;

const
  TH32CS_SNAPPROCESS = $00000002;
  PROCESS_TERMINATE = $0001;
  SYNCHRONIZE = $00100000;
  WAIT_OBJECT_0 = 0;
  INVALID_HANDLE_VALUE = $FFFFFFFF;

function CreateToolhelp32Snapshot(flags, processId: LongWord): LongWord;
  external 'CreateToolhelp32Snapshot@kernel32.dll stdcall';
function Process32First(hSnapshot: LongWord; var lppe: TProcessEntry32): Boolean;
  external 'Process32FirstW@kernel32.dll stdcall';
function Process32Next(hSnapshot: LongWord; var lppe: TProcessEntry32): Boolean;
  external 'Process32NextW@kernel32.dll stdcall';
function OpenProcess(dwDesiredAccess: LongWord; bInheritHandle: Boolean; dwProcessId: LongWord): LongWord;
  external 'OpenProcess@kernel32.dll stdcall';
function TerminateProcess(hProcess: LongWord; uExitCode: LongWord): Boolean;
  external 'TerminateProcess@kernel32.dll stdcall';
function CloseHandle(hObject: LongWord): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';
function WaitForSingleObject(hHandle: LongWord; dwMilliseconds: LongWord): LongWord;
  external 'WaitForSingleObject@kernel32.dll stdcall';
function GetCurrentProcessId: LongWord;
  external 'GetCurrentProcessId@kernel32.dll stdcall';

function IsOldKiMobileExe(const fileName: String): Boolean;
var
  upper: String;
begin
  upper := Uppercase(fileName);
  Result := (Pos('KI-MOBILE', upper) = 1) and
            (Pos('KI-MOBILE-SETUP-', upper) <> 1) and
            (Pos('.EXE', upper) > 0);
end;

procedure StopOldKiMobile;
var
  snap, hProc, selfPid, pid: LongWord;
  entry: TProcessEntry32;
  exeName: String;
  tries, c: Integer;
begin
  selfPid := GetCurrentProcessId;
  snap := CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if snap = INVALID_HANDLE_VALUE then Exit;
  try
    entry.dwSize := SizeOf(entry);
    if Process32First(snap, entry) then
    begin
      repeat
        pid := entry.th32ProcessID;
        exeName := '';
        for c := 0 to 259 do
        begin
          if entry.szExeFile[c] = #0 then Break;
          exeName := exeName + entry.szExeFile[c];
        end;
        if (pid <> selfPid) and IsOldKiMobileExe(exeName) then
        begin
          hProc := OpenProcess(PROCESS_TERMINATE or SYNCHRONIZE, False, pid);
          if hProc <> 0 then
          begin
            try
              TerminateProcess(hProc, 0);
              for tries := 0 to 25 do
                if WaitForSingleObject(hProc, 200) = WAIT_OBJECT_0 then Break;
            finally
              CloseHandle(hProc);
            end;
          end;
        end;
      until not Process32Next(snap, entry);
    end;
  finally
    CloseHandle(snap);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssInstall then StopOldKiMobile;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then StopOldKiMobile;
end;
