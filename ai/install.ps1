$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$env:UV_CACHE_DIR="$PWD\cache"
$env:UV_PYTHON_INSTALL_DIR="$PWD\python"
$env:HF_HOME="$PWD\models"
$env:HF_HUB_DISABLE_XET='1'
$env:HF_HUB_DISABLE_SYMLINKS_WARNING='1'
$env:HF_HUB_DOWNLOAD_TIMEOUT='120'
$env:PYTHONUTF8='1'
New-Item -ItemType Directory -Force cache | Out-Null
if (!(Test-Path cache/uv.exe)) {
  $pkg=(Invoke-RestMethod https://pypi.org/pypi/uv/0.14.0/json).urls | Where-Object {$_.filename -like '*win_amd64.whl'} | Select-Object -First 1
  Invoke-WebRequest -UseBasicParsing $pkg.url -OutFile cache/uv.zip
  if((Get-FileHash cache/uv.zip).Hash -ne 'BF2AA77B0798DDC74520593C4A89F37DECA603761EEC08A792587A934F42ECB3'){throw 'UV checksum failed'}
  tar.exe -xf cache/uv.zip -C cache --strip-components 2 '*/scripts/uv.exe'
}
if(!(Test-Path env/Scripts/python.exe)){
  .\cache\uv.exe venv --python 3.11 env
  if($LASTEXITCODE){throw 'Python installation failed'}
}
.\cache\uv.exe pip install --python env/Scripts/python.exe vieneu==3.9.1 faster-whisper==1.2.1 sentencepiece==0.2.1
if($LASTEXITCODE){throw 'AI dependencies failed'}
.\env\Scripts\python.exe -u setup.py
if($LASTEXITCODE){throw 'AI model download failed'}
Write-Host 'Da cai xong. Mo lai Edit Video.'

