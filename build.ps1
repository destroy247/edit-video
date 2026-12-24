$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$env:CARGO_TARGET_DIR="$PWD\tools\target"
if (Test-Path tools/cargo/bin/cargo.exe) {
  $env:RUSTUP_HOME="$PWD\tools\rustup"
  $env:CARGO_HOME="$PWD\tools\cargo"
  $env:Path="$env:CARGO_HOME\bin;$env:Path"
  if (Test-Path tools/mingw64/bin/dlltool.exe) {
    $env:Path="$PWD\tools\mingw64\bin;$env:Path"
    $env:RUSTFLAGS="-C dlltool=dlltool.exe"
  }
}
cargo build --locked --release -j 4
if($LASTEXITCODE -ne 0){throw 'Rust build failed'}
New-Item -ItemType Directory -Force bin | Out-Null
Copy-Item tools\target\release\render.exe bin\render.exe -Force
Copy-Item tools\target\release\edit-video.exe 'Edit Video.exe' -Force
$homeDir=if ($env:CARGO_HOME){$env:CARGO_HOME}else{"$env:USERPROFILE\.cargo"}
$loader=Get-ChildItem "$homeDir\registry\src\*\webview2-com-sys-*" -Recurse -Filter WebView2Loader.dll | Where-Object {$_.Directory.Name -eq 'x64'} | Select-Object -First 1
if($loader){Copy-Item -LiteralPath $loader.FullName -Destination . -Force}
Write-Output 'Edit Video.exe ready'
