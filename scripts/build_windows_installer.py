#!/usr/bin/env python3
"""Builds Docklet's Modern Branded Windows x64 Installer (Inno Setup 6).

Features:
- Light-minimalist Win11 aesthetic matching Docklet's macOS Pretty DMG
- 2x HiDPI top hero banner, sidebar poster, small icon, and multi-size .ico files
- 100% built-in Simplified Chinese UI (UTF-8 BOM, zero dependency on external .isl files)
- One-click primary "立即安装" experience with inline expandable "自定义安装位置与附加选项"
  (custom install directory, desktop shortcut, .sql & .sqlite/.db file associations)
- Preserves exact AppId & AppUserModelID from NSH's generated .iss for seamless upgrades
- Supports /SILENT /CLOSEAPPLICATIONS /NORESTART /AUTOLAUNCH for 1-click in-app auto-updates
"""

from __future__ import annotations

import argparse
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parent.parent
WIN_ASSETS = ROOT / "assets" / "installer" / "windows"
DEFAULT_APP_ID = "io.github.sliverkeigo.docklet"


def extract_nsh_metadata(nsh_iss: Path | None) -> tuple[str, str]:
    """Extracts verbatim AppId and AppUserModelID from NSH's generated .iss if present."""
    app_id = DEFAULT_APP_ID
    aumid = DEFAULT_APP_ID
    if nsh_iss and nsh_iss.is_file():
        text = nsh_iss.read_text(encoding="utf-8-sig", errors="replace")
        m_id = re.search(r"^\s*AppId\s*=\s*(.+?)\s*$", text, re.MULTILINE)
        if m_id:
            app_id = m_id.group(1).strip()
        m_aumid = re.search(r'AppUserModelID:\s*"([^"]+)"', text)
        if m_aumid:
            aumid = m_aumid.group(1).strip()
    return app_id, aumid


def generate_iss(
    *,
    app_dir: Path,
    win_assets: Path,
    version: str,
    out_exe: Path,
    app_id: str,
    aumid: str,
) -> str:
    out_dir = str(out_exe.parent.resolve())
    out_stem = out_exe.stem
    app_dir_str = str(app_dir.resolve())
    assets_str = str(win_assets.resolve())

    return f"""; Docklet Modern Branded Windows Installer (Inno Setup 6 Unicode, UTF-8 with BOM)
[Setup]
AppId={app_id}
AppName=Docklet
AppVersion={version}
AppVerName=Docklet {version}
AppPublisher=Docklet
AppPublisherURL=https://github.com/docklet-db/docklet-app
AppSupportURL=https://github.com/docklet-db/docklet-app/issues
AppUpdatesURL=https://github.com/docklet-db/docklet-app/releases
DefaultDirName={{autopf}}\\Docklet
DefaultGroupName=Docklet
DisableProgramGroupPage=yes
DisableDirPage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
WizardSizePercent=118,116
WizardResizable=no
WizardImageFile={assets_str}\\wizard-side.bmp
WizardSmallImageFile={assets_str}\\wizard-small.bmp
WizardImageStretch=yes
SetupIconFile={assets_str}\\setup-icon.ico
UninstallDisplayIcon={{app}}\\Docklet.exe
UninstallDisplayName=Docklet
CloseApplications=force
ChangesAssociations=yes
OutputDir={out_dir}
OutputBaseFilename={out_stem}

[Messages]
SetupAppTitle=安装 Docklet
SetupWindowTitle=安装 Docklet %1
UninstallAppTitle=卸载 Docklet
UninstallAppFullTitle=卸载 Docklet
ButtonNext=下一步(&N)
ButtonInstall=立即安装(&I)
ButtonBack=上一步(&B)
ButtonCancel=取消
ButtonFinish=完成(&F)
ButtonBrowse=浏览(&R)…
ButtonOK=确定
ButtonYes=是(&Y)
ButtonNo=否(&N)
ExitSetupTitle=退出 Docklet 安装
ExitSetupMessage=Docklet 尚未完成安装。如果现在退出，程序将不会被安装。%n%n您可以稍后再次运行此安装程序完成安装。%n%n确定要退出安装吗？
SelectDirBrowseLabel=请选择 Docklet 的安装文件夹，然后点击「确定」。
InvalidPath=请输入包含盘符的完整文件夹路径，例如：%n%nC:\\Users\\用户名\\AppData\\Local\\Programs\\Docklet
WizardInstalling=正在安装 Docklet
InstallingLabel=正在将 Docklet {version} 安装到您的电脑，请稍候…
StatusInstalling=正在写入应用文件…
StatusExtractFiles=正在解压核心组件…
StatusCreateIcons=正在创建快捷方式…
StatusCreateRegistryEntries=正在配置文件关联…
StatusCreateUninstaller=正在注册卸载信息…
StatusRollback=正在回滚更改…
FinishedHeadingLabel=Docklet {version} 安装完成
FinishedLabelNoIcons=Docklet 已成功安装到您的电脑，原有连接配置与已安装驱动均完整保留。
FinishedLabel=Docklet 已成功安装到您的电脑，您可以通过桌面或开始菜单快捷方式随时启动。
ClickFinish=点击「完成」关闭安装窗口。
LaunchProgram=立即启动 %1
ConfirmUninstall=确定要从电脑中卸载 %1 吗？%n%n（注：保存在本机用户数据目录中的数据库连接、加密凭据与驱动不会被删除。）
UninstalledAll=%1 已从您的电脑中成功卸载。

[InstallDelete]
Type: filesandordirs; Name: "{{app}}\\nsh"

[Files]
Source: "{assets_str}\\hero-banner.bmp"; Flags: dontcopy
Source: "{assets_str}\\sql-file.ico"; DestDir: "{{app}}"; Flags: ignoreversion
Source: "{app_dir_str}\\*"; DestDir: "{{app}}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{{autoprograms}}\\Docklet"; Filename: "{{app}}\\Docklet.exe"; AppUserModelID: "{aumid}"
Name: "{{autodesktop}}\\Docklet"; Filename: "{{app}}\\Docklet.exe"; AppUserModelID: "{aumid}"; Check: ShouldCreateDesktopIcon

[Registry]
; Optional .sql file association (HKCU per-user, zero UAC required)
Root: HKCU; Subkey: "Software\\Classes\\.sql\\OpenWithProgids"; ValueType: string; ValueName: "Docklet.sql"; ValueData: ""; Flags: uninsdeletevalue; Check: ShouldAssocSql
Root: HKCU; Subkey: "Software\\Classes\\.sql"; ValueType: string; ValueName: ""; ValueData: "Docklet.sql"; Flags: uninsdeletevalue; Check: ShouldAssocSql
Root: HKCU; Subkey: "Software\\Classes\\Docklet.sql"; ValueType: string; ValueName: ""; ValueData: "SQL 查询脚本 (Docklet)"; Flags: uninsdeletekey; Check: ShouldAssocSql
Root: HKCU; Subkey: "Software\\Classes\\Docklet.sql\\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{{app}}\\sql-file.ico,0"; Check: ShouldAssocSql
Root: HKCU; Subkey: "Software\\Classes\\Docklet.sql\\shell\\open\\command"; ValueType: string; ValueName: ""; ValueData: \"\"\"{{app}}\\Docklet.exe\"\" \"\"%1\"\"\"; Check: ShouldAssocSql

; Optional .sqlite / .sqlite3 / .db file association
Root: HKCU; Subkey: "Software\\Classes\\.sqlite\\OpenWithProgids"; ValueType: string; ValueName: "Docklet.sqlite"; ValueData: ""; Flags: uninsdeletevalue; Check: ShouldAssocSqlite
Root: HKCU; Subkey: "Software\\Classes\\.sqlite"; ValueType: string; ValueName: ""; ValueData: "Docklet.sqlite"; Flags: uninsdeletevalue; Check: ShouldAssocSqlite
Root: HKCU; Subkey: "Software\\Classes\\.sqlite3\\OpenWithProgids"; ValueType: string; ValueName: "Docklet.sqlite"; ValueData: ""; Flags: uninsdeletevalue; Check: ShouldAssocSqlite
Root: HKCU; Subkey: "Software\\Classes\\.sqlite3"; ValueType: string; ValueName: ""; ValueData: "Docklet.sqlite"; Flags: uninsdeletevalue; Check: ShouldAssocSqlite
Root: HKCU; Subkey: "Software\\Classes\\.db\\OpenWithProgids"; ValueType: string; ValueName: "Docklet.sqlite"; ValueData: ""; Flags: uninsdeletevalue; Check: ShouldAssocSqlite
Root: HKCU; Subkey: "Software\\Classes\\Docklet.sqlite"; ValueType: string; ValueName: ""; ValueData: "SQLite 本地数据库 (Docklet)"; Flags: uninsdeletekey; Check: ShouldAssocSqlite
Root: HKCU; Subkey: "Software\\Classes\\Docklet.sqlite\\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{{app}}\\Docklet.exe,0"; Check: ShouldAssocSqlite
Root: HKCU; Subkey: "Software\\Classes\\Docklet.sqlite\\shell\\open\\command"; ValueType: string; ValueName: ""; ValueData: \"\"\"{{app}}\\Docklet.exe\"\" \"\"%1\"\"\"; Check: ShouldAssocSqlite

[Run]
Filename: "{{app}}\\Docklet.exe"; Description: "{{cm:LaunchProgram,Docklet}}"; Flags: nowait postinstall skipifsilent
Filename: "{{app}}\\Docklet.exe"; Flags: nowait skipifnotsilent; Check: HasAutoLaunchFlag

[Code]
var
  HeroImage: TBitmapImage;
  FinishHeroImage: TBitmapImage;
  SummaryPathLabel: TNewStaticText;
  ToggleOptionsBtn: TNewButton;
  HighlightLbl1: TNewStaticText;
  HighlightLbl2: TNewStaticText;
  HighlightLbl3: TNewStaticText;
  DirCaption: TNewStaticText;
  CustomDirEdit: TNewEdit;
  CustomBrowseBtn: TNewButton;
  ChkDesktop: TNewCheckBox;
  ChkAssocSql: TNewCheckBox;
  ChkAssocSqlite: TNewCheckBox;
  OptionsExpanded: Boolean;

function RgbColor(R, G, B: Integer): TColor;
begin
  Result := (B shl 16) or (G shl 8) or R;
end;

function HasAutoLaunchFlag: Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
  begin
    if CompareText(ParamStr(I), '/AUTOLAUNCH') = 0 then
    begin
      Result := True;
      Exit;
    end;
  end;
end;

function ShouldCreateDesktopIcon: Boolean;
begin
  if WizardSilent then
    Result := FileExists(ExpandConstant('{{autodesktop}}\\Docklet.lnk'))
  else if ChkDesktop <> nil then
    Result := ChkDesktop.Checked
  else
    Result := True;
end;

function ShouldAssocSql: Boolean;
begin
  if WizardSilent then
    Result := RegKeyExists(HKEY_CURRENT_USER, 'Software\\Classes\\Docklet.sql')
  else if ChkAssocSql <> nil then
    Result := ChkAssocSql.Checked
  else
    Result := True;
end;

function ShouldAssocSqlite: Boolean;
begin
  if WizardSilent then
    Result := RegKeyExists(HKEY_CURRENT_USER, 'Software\\Classes\\Docklet.sqlite')
  else if ChkAssocSqlite <> nil then
    Result := ChkAssocSqlite.Checked
  else
    Result := False;
end;

procedure SyncSummaryLabel;
begin
  if (SummaryPathLabel <> nil) and (CustomDirEdit <> nil) then
    SummaryPathLabel.Caption := '安装位置：' + Trim(CustomDirEdit.Text);
end;

procedure OnCustomDirChange(Sender: TObject);
begin
  if Trim(CustomDirEdit.Text) <> '' then
  begin
    WizardForm.DirEdit.Text := Trim(CustomDirEdit.Text);
    SyncSummaryLabel;
  end;
end;

procedure OnCustomBrowseClick(Sender: TObject);
var
  PickedDir: String;
begin
  PickedDir := Trim(CustomDirEdit.Text);
  if BrowseForFolder('请选择 Docklet 的安装文件夹：', PickedDir, True) then
  begin
    PickedDir := RemoveBackslashUnlessRoot(PickedDir);
    if CompareText(ExtractFileName(PickedDir), 'Docklet') <> 0 then
      PickedDir := AddBackslash(PickedDir) + 'Docklet';
    CustomDirEdit.Text := PickedDir;
    WizardForm.DirEdit.Text := PickedDir;
    SyncSummaryLabel;
  end;
end;

procedure ApplyOptionsVisibility;
var
  ShowHighlights: Boolean;
begin
  ShowHighlights := not OptionsExpanded;
  HighlightLbl1.Visible := ShowHighlights;
  HighlightLbl2.Visible := ShowHighlights;
  HighlightLbl3.Visible := ShowHighlights;

  DirCaption.Visible := OptionsExpanded;
  CustomDirEdit.Visible := OptionsExpanded;
  CustomBrowseBtn.Visible := OptionsExpanded;
  ChkDesktop.Visible := OptionsExpanded;
  ChkAssocSql.Visible := OptionsExpanded;
  ChkAssocSqlite.Visible := OptionsExpanded;

  if OptionsExpanded then
    ToggleOptionsBtn.Caption := '收起自定义选项 ▴'
  else
    ToggleOptionsBtn.Caption := '自定义路径与关联 ▾';
end;

procedure OnToggleOptionsClick(Sender: TObject);
begin
  OptionsExpanded := not OptionsExpanded;
  ApplyOptionsVisibility;
end;

function CreateHighlightLine(LeftPos, TopPos, WidthVal: Integer; TextStr: String): TNewStaticText;
var
  Lbl: TNewStaticText;
begin
  Lbl := TNewStaticText.Create(WizardForm);
  Lbl.Parent := WizardForm.WelcomePage;
  Lbl.Left := LeftPos;
  Lbl.Top := TopPos;
  Lbl.AutoSize := False;
  Lbl.Width := WidthVal;
  Lbl.Height := ScaleY(22);
  Lbl.Caption := TextStr;
  Lbl.Font.Color := RgbColor($47, $55, $69);
  Lbl.Anchors := [akLeft, akTop, akRight];
  Result := Lbl;
end;

procedure InitializeWizard;
var
  HeroBmpPath: String;
  PageW, ContentW, HeroH, MarginX, TopY, BtnW: Integer;
begin
  OptionsExpanded := False;
  WizardForm.Color := RgbColor($FF, $FF, $FF);
  WizardForm.WelcomePage.Color := RgbColor($FF, $FF, $FF);
  WizardForm.FinishedPage.Color := RgbColor($FF, $FF, $FF);
  WizardForm.InnerPage.Color := RgbColor($FF, $FF, $FF);
  WizardForm.MainPanel.Color := RgbColor($F8, $FA, $FE);

  ExtractTemporaryFile('hero-banner.bmp');
  HeroBmpPath := ExpandConstant('{{tmp}}\\hero-banner.bmp');

  // Upgrade WelcomePage into a sleek single-screen One-Click Branded Installer
  WizardForm.WizardBitmapImage.Visible := False;
  WizardForm.WelcomeLabel1.Visible := False;
  WizardForm.WelcomeLabel2.Visible := False;

  PageW := WizardForm.WelcomePage.ClientWidth;
  HeroH := (PageW * 360) div 1240;
  MarginX := ScaleX(32);
  ContentW := PageW - (MarginX * 2);

  HeroImage := TBitmapImage.Create(WizardForm);
  HeroImage.Parent := WizardForm.WelcomePage;
  HeroImage.Left := 0;
  HeroImage.Top := 0;
  HeroImage.Width := PageW;
  HeroImage.Height := HeroH;
  HeroImage.Stretch := True;
  HeroImage.Anchors := [akLeft, akTop, akRight];
  HeroImage.Bitmap.LoadFromFile(HeroBmpPath);

  TopY := HeroH + ScaleY(16);
  BtnW := ScaleX(148);

  SummaryPathLabel := TNewStaticText.Create(WizardForm);
  SummaryPathLabel.Parent := WizardForm.WelcomePage;
  SummaryPathLabel.Left := MarginX;
  SummaryPathLabel.Top := TopY + ScaleY(5);
  SummaryPathLabel.AutoSize := False;
  SummaryPathLabel.Width := ContentW - BtnW - ScaleX(12);
  SummaryPathLabel.Height := ScaleY(20);
  SummaryPathLabel.Font.Color := RgbColor($33, $41, $55);
  SummaryPathLabel.Anchors := [akLeft, akTop, akRight];

  ToggleOptionsBtn := TNewButton.Create(WizardForm);
  ToggleOptionsBtn.Parent := WizardForm.WelcomePage;
  ToggleOptionsBtn.Width := BtnW;
  ToggleOptionsBtn.Height := ScaleY(26);
  ToggleOptionsBtn.Left := PageW - MarginX - BtnW;
  ToggleOptionsBtn.Top := TopY;
  ToggleOptionsBtn.Caption := '自定义路径与关联 ▾';
  ToggleOptionsBtn.Anchors := [akTop, akRight];
  ToggleOptionsBtn.OnClick := @OnToggleOptionsClick;

  TopY := TopY + ScaleY(36);

  // Default collapsed view: concise self-explanatory highlights directly on pure-white WelcomePage
  HighlightLbl1 := CreateHighlightLine(MarginX, TopY + ScaleY(4),  ContentW, '✓  无需管理员权限，极速安装至当前用户目录，干净易卸载');
  HighlightLbl2 := CreateHighlightLine(MarginX, TopY + ScaleY(32), ContentW, '✓  默认创建桌面与开始菜单快捷方式，并关联 .sql 查询脚本');
  HighlightLbl3 := CreateHighlightLine(MarginX, TopY + ScaleY(60), ContentW, '✓  覆盖升级时自动保留全部已有连接配置、密码库与数据库驱动');

  // Expanded view: custom path picker + desktop shortcut & file association checkboxes
  DirCaption := TNewStaticText.Create(WizardForm);
  DirCaption.Parent := WizardForm.WelcomePage;
  DirCaption.Left := MarginX;
  DirCaption.Top := TopY + ScaleY(3);
  DirCaption.Caption := '安装目录：';
  DirCaption.Font.Color := RgbColor($33, $41, $55);

  CustomBrowseBtn := TNewButton.Create(WizardForm);
  CustomBrowseBtn.Parent := WizardForm.WelcomePage;
  CustomBrowseBtn.Width := ScaleX(76);
  CustomBrowseBtn.Height := ScaleY(24);
  CustomBrowseBtn.Left := PageW - MarginX - CustomBrowseBtn.Width;
  CustomBrowseBtn.Top := TopY - ScaleY(1);
  CustomBrowseBtn.Caption := '浏览…';
  CustomBrowseBtn.Anchors := [akTop, akRight];
  CustomBrowseBtn.OnClick := @OnCustomBrowseClick;

  CustomDirEdit := TNewEdit.Create(WizardForm);
  CustomDirEdit.Parent := WizardForm.WelcomePage;
  CustomDirEdit.Left := MarginX + ScaleX(72);
  CustomDirEdit.Top := TopY;
  CustomDirEdit.Width := CustomBrowseBtn.Left - CustomDirEdit.Left - ScaleX(8);
  CustomDirEdit.Text := WizardForm.DirEdit.Text;
  CustomDirEdit.Anchors := [akLeft, akTop, akRight];
  CustomDirEdit.OnChange := @OnCustomDirChange;

  ChkDesktop := TNewCheckBox.Create(WizardForm);
  ChkDesktop.Parent := WizardForm.WelcomePage;
  ChkDesktop.Left := MarginX;
  ChkDesktop.Top := TopY + ScaleY(34);
  ChkDesktop.Width := ContentW;
  ChkDesktop.Height := ScaleY(22);
  ChkDesktop.Caption := '创建桌面快捷方式';
  ChkDesktop.Checked := True;
  ChkDesktop.Anchors := [akLeft, akTop, akRight];

  ChkAssocSql := TNewCheckBox.Create(WizardForm);
  ChkAssocSql.Parent := WizardForm.WelcomePage;
  ChkAssocSql.Left := MarginX;
  ChkAssocSql.Top := TopY + ScaleY(60);
  ChkAssocSql.Width := ContentW;
  ChkAssocSql.Height := ScaleY(22);
  ChkAssocSql.Caption := '关联 .sql 查询脚本文件（双击直接用 Docklet 打开编辑）';
  ChkAssocSql.Checked := True;
  ChkAssocSql.Anchors := [akLeft, akTop, akRight];

  ChkAssocSqlite := TNewCheckBox.Create(WizardForm);
  ChkAssocSqlite.Parent := WizardForm.WelcomePage;
  ChkAssocSqlite.Left := MarginX;
  ChkAssocSqlite.Top := TopY + ScaleY(86);
  ChkAssocSqlite.Width := ContentW;
  ChkAssocSqlite.Height := ScaleY(22);
  ChkAssocSqlite.Caption := '关联 .sqlite / .sqlite3 / .db 本地数据库文件';
  ChkAssocSqlite.Checked := False;
  ChkAssocSqlite.Anchors := [akLeft, akTop, akRight];

  SyncSummaryLabel;
  ApplyOptionsVisibility;

  // Upgrade FinishedPage with matching full-width light-minimalist hero banner
  WizardForm.WizardBitmapImage2.Visible := False;
  FinishHeroImage := TBitmapImage.Create(WizardForm);
  FinishHeroImage.Parent := WizardForm.FinishedPage;
  FinishHeroImage.Left := 0;
  FinishHeroImage.Top := 0;
  FinishHeroImage.Width := PageW;
  FinishHeroImage.Height := HeroH;
  FinishHeroImage.Stretch := True;
  FinishHeroImage.Anchors := [akLeft, akTop, akRight];
  FinishHeroImage.Bitmap.LoadFromFile(HeroBmpPath);

  WizardForm.FinishedHeadingLabel.Left := MarginX;
  WizardForm.FinishedHeadingLabel.Top := HeroH + ScaleY(18);
  WizardForm.FinishedHeadingLabel.Width := ContentW;
  WizardForm.FinishedHeadingLabel.Height := ScaleY(32);

  WizardForm.FinishedLabel.Left := MarginX;
  WizardForm.FinishedLabel.Top := WizardForm.FinishedHeadingLabel.Top + ScaleY(36);
  WizardForm.FinishedLabel.Width := ContentW;
  WizardForm.FinishedLabel.Height := ScaleY(40);

  WizardForm.RunList.Left := MarginX;
  WizardForm.RunList.Top := WizardForm.FinishedLabel.Top + ScaleY(44);
  WizardForm.RunList.Width := ContentW;
  WizardForm.RunList.Height := ScaleY(56);
  WizardForm.RunList.Color := RgbColor($FF, $FF, $FF);
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = wpSelectDir) or (PageID = wpSelectProgramGroup) or (PageID = wpSelectTasks) or (PageID = wpReady);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpWelcome then
  begin
    WizardForm.NextButton.Caption := '立即安装';
    WizardForm.BackButton.Visible := False;
  end
  else if CurPageID = wpFinished then
  begin
    WizardForm.NextButton.Caption := '完成';
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Dir: String;
begin
  Result := True;
  if CurPageID = wpWelcome then
  begin
    Dir := Trim(CustomDirEdit.Text);
    if (Length(Dir) < 3) or ((Copy(Dir, 2, 1) <> ':') and (Copy(Dir, 1, 2) <> '\\')) then
    begin
      MsgBox('请输入包含盘符的有效安装目录路径，例如：C:\\Users\\...\\Docklet', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    WizardForm.DirEdit.Text := Dir;
  end;
end;
"""


def find_iscc() -> str:
    candidates = [
        shutil.which("ISCC"),
        shutil.which("iscc"),
        r"C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
        r"C:\Program Files\Inno Setup 6\ISCC.exe",
    ]
    for c in candidates:
        if c and Path(c).is_file():
            return str(c)
    raise SystemExit("error: Inno Setup 6 compiler (ISCC.exe) not found on PATH")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Docklet Modern Windows Setup (.exe)")
    parser.add_argument("--app-dir", required=True, help="Unpackaged Windows app directory containing Docklet.exe")
    parser.add_argument("--version", required=True, help="Release version (e.g. 0.4.8)")
    parser.add_argument("--out", required=True, help="Target setup .exe file path")
    parser.add_argument("--nsh-iss", default="", help="Optional NSH-generated .iss to inherit AppId/AppUserModelID")
    parser.add_argument("--emit-iss-only", default="", help="Write UTF-8-BOM .iss file and skip ISCC compilation")
    args = parser.parse_args()

    app_dir = Path(args.app_dir)
    if not (app_dir / "Docklet.exe").is_file():
        raise SystemExit(f"error: Docklet.exe not found inside {app_dir}")

    required_assets = ["hero-banner.bmp", "wizard-side.bmp", "wizard-small.bmp", "setup-icon.ico", "sql-file.ico"]
    for name in required_assets:
        if not (WIN_ASSETS / name).is_file():
            raise SystemExit(f"error: missing Windows installer asset {WIN_ASSETS / name}")

    nsh_iss = Path(args.nsh_iss) if args.nsh_iss else None
    app_id, aumid = extract_nsh_metadata(nsh_iss)
    out_exe = Path(args.out)
    out_exe.parent.mkdir(parents=True, exist_ok=True)

    iss_content = generate_iss(
        app_dir=app_dir,
        win_assets=WIN_ASSETS,
        version=args.version.lstrip("v"),
        out_exe=out_exe,
        app_id=app_id,
        aumid=aumid,
    )

    if args.emit_iss_only:
        iss_path = Path(args.emit_iss_only)
        iss_path.parent.mkdir(parents=True, exist_ok=True)
        # CRITICAL: utf-8-sig writes the 3-byte UTF-8 BOM required by Inno Setup 6 for Unicode literals.
        iss_path.write_text(iss_content, encoding="utf-8-sig", newline="\r\n")
        print(f"Wrote UTF-8-BOM Inno Setup script: {iss_path} ({iss_path.stat().st_size:,} bytes)")
        return

    iscc = find_iscc()
    with tempfile.TemporaryDirectory(prefix="docklet-inno-") as tmp_dir:
        iss_path = Path(tmp_dir) / f"{out_exe.stem}.iss"
        # CRITICAL: utf-8-sig writes the 3-byte UTF-8 BOM required by Inno Setup 6 for Unicode literals.
        iss_path.write_text(iss_content, encoding="utf-8-sig", newline="\r\n")
        print(f"Compiling Windows installer with {iscc}...")
        subprocess.run([iscc, str(iss_path)], check=True)
    if not out_exe.is_file():
        raise SystemExit(f"error: expected compiled installer at {out_exe}")
    print(f"Built Modern Windows Installer: {out_exe} ({out_exe.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
