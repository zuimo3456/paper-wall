param([switch]$AndroidSdkLicenseConfirmed)
$ErrorActionPreference='Stop'
if(-not $AndroidSdkLicenseConfirmed){throw 'Read the official Android SDK license and confirm it before downloading or using SDK tools.'}
$androidToolsRoot=Join-Path $env:LOCALAPPDATA 'PaperWall\development-tools\android'
New-Item -ItemType Directory -Path $androidToolsRoot -Force | Out-Null
$downloadArguments=@{}
$configuredProxy=[System.Net.WebRequest]::GetSystemWebProxy().GetProxy([uri]'https://dl.google.com/')
if($configuredProxy.Host -in @('127.0.0.1','localhost')){$downloadArguments.Proxy=$configuredProxy.AbsoluteUri}
function Get-VerifiedDownload([string]$Uri,[string]$Target,[string]$ExpectedHash){
  if((Test-Path -LiteralPath $Target) -and (Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash.ToLowerInvariant() -eq $ExpectedHash.ToLowerInvariant()){return}
  Write-Output "Downloading verified tool archive: $([IO.Path]::GetFileName($Target))"
  $curlArguments=@('--fail','--location','--silent','--show-error','--connect-timeout','30','--max-time','900','--output',$Target)
  if($downloadArguments.Proxy){$curlArguments+=@('--proxy',$downloadArguments.Proxy)}
  if($Uri -like 'https://github.com/adoptium/temurin21-binaries/*'){
    # Use the Tsinghua mirror only with the hash obtained from Adoptium itself.
    & curl.exe --fail --location --silent --show-error --connect-timeout 20 --max-time 600 --output $Target "https://mirrors.tuna.tsinghua.edu.cn/Adoptium/21/jdk/x64/windows/$([IO.Path]::GetFileName(([uri]$Uri).AbsolutePath))"
  }elseif($Uri -like 'https://dl.google.com/android/repository/commandlinetools-win-*'){
    & node (Join-Path $PSScriptRoot 'download-native-tool.mjs') $Uri $Target 155655386 $downloadArguments.Proxy
  }else{& curl.exe @curlArguments $Uri}
  if($LASTEXITCODE -ne 0){throw 'Tool download failed'}
  if((Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash.ToLowerInvariant() -ne $ExpectedHash.ToLowerInvariant()){throw "Download checksum mismatch: $Target"}
}
function Expand-Tool([string]$Archive,[string]$Destination){
  if(Test-Path -LiteralPath $Destination){throw "Inspect existing tool directory before replacing it: $Destination"}
  $unpack=Join-Path $androidToolsRoot ('unpack-'+[guid]::NewGuid().ToString('N'))
  Expand-Archive -LiteralPath $Archive -DestinationPath $unpack
  $roots=@(Get-ChildItem -LiteralPath $unpack -Directory)
  if($roots.Count -ne 1){throw 'Unexpected archive layout'}
  New-Item -ItemType Directory -Path $Destination -Force | Out-Null
  foreach($entry in Get-ChildItem -LiteralPath $roots[0].FullName){Copy-Item -LiteralPath $entry.FullName -Destination $Destination -Recurse}
}
$sdkRoot=Join-Path $androidToolsRoot 'sdk'
$commandTools=Join-Path $sdkRoot 'cmdline-tools\latest'
$sdkZip=Join-Path $androidToolsRoot 'commandlinetools-win-15859902_latest.zip'
$sdkHash='90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a'
Get-VerifiedDownload 'https://dl.google.com/android/repository/commandlinetools-win-15859902_latest.zip' $sdkZip $sdkHash
if(-not(Test-Path -LiteralPath (Join-Path $commandTools 'bin\sdkmanager.bat'))){Expand-Tool $sdkZip $commandTools}
$jdkRoot=Join-Path $androidToolsRoot 'jdk21'
if(-not(Test-Path -LiteralPath (Join-Path $jdkRoot 'bin\java.exe'))){
  $releases=Invoke-RestMethod @downloadArguments -TimeoutSec 60 -Uri 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse'
  $package=$releases[0].binary.package
  $jdkUri=[uri]$package.link
  if($jdkUri.Scheme -ne 'https' -or $jdkUri.Host -ne 'github.com' -or $jdkUri.AbsolutePath -notlike '/adoptium/temurin21-binaries/*'){throw 'Unexpected JDK publisher download location'}
  $jdkZip=Join-Path $androidToolsRoot 'temurin21-windows-x64.zip'
  Get-VerifiedDownload $package.link $jdkZip $package.checksum
  Expand-Tool $jdkZip $jdkRoot
}
$configuration=@{sdkRoot=$sdkRoot;javaHome=$jdkRoot;sdkManager=(Join-Path $commandTools 'bin\sdkmanager.bat');sdkToolsSha256=$sdkHash;androidSdkLicenseConfirmed=$true;preparedAt=[DateTime]::UtcNow.ToString('o')}
$configuration | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $androidToolsRoot 'tools.json') -Encoding utf8
$env:JAVA_HOME=$jdkRoot
& (Join-Path $jdkRoot 'bin\java.exe') -version
Write-Output 'Android command-line tools and isolated JDK are ready. SDK component licenses have not been automatically accepted.'
