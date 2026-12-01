param([switch]$ComponentLicenseConfirmed,[switch]$IncludeTauriLegacySdk)
$ErrorActionPreference='Stop'
if(-not $ComponentLicenseConfirmed){throw 'Confirm the component installer license before installing Android components.'}
$androidToolsRoot=Join-Path $env:LOCALAPPDATA 'PaperWall\development-tools\android'
$configurationFile=Join-Path $androidToolsRoot 'tools.json'
$configuration=Get-Content -LiteralPath $configurationFile -Raw | ConvertFrom-Json
$sdkRoot=$configuration.sdkRoot
if(-not(Test-Path -LiteralPath (Join-Path $sdkRoot 'licenses\android-sdk-license'))){throw 'SDK Manager has not recorded the accepted standard license.'}
[xml]$repository=Get-Content -LiteralPath (Join-Path $androidToolsRoot 'repository2-3.xml') -Raw
$selected=@('platform-tools','platforms;android-37.0','build-tools;37.0.0','ndk;30.0.16248370')
if($IncludeTauriLegacySdk){$selected+=@('platforms;android-36','build-tools;36.0.0')}
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach($packagePath in $selected){
  $package=@($repository.SelectNodes('//*[local-name()="remotePackage"]') | Where-Object {$_.path -eq $packagePath})
  if($package.Count -ne 1 -or $package[0].'uses-license'.ref -ne 'android-sdk-license'){throw 'Unexpected package or additional license.'}
  $archive=@($package[0].archives.archive | Where-Object {$_.'host-os' -eq 'windows' -or -not $_.'host-os'})
  if($archive.Count -ne 1){throw 'Unexpected host archive selection.'}
  $archive=$archive[0].complete
  $fileName=[string]$archive.url
  if($fileName -notmatch '^[a-zA-Z0-9_.-]+\.zip$'){throw 'Unexpected archive URL.'}
  $zip=Join-Path $androidToolsRoot $fileName
  $valid=(Test-Path -LiteralPath $zip) -and (Get-Item -LiteralPath $zip).Length -eq [long]$archive.size -and (Get-FileHash -LiteralPath $zip -Algorithm SHA1).Hash.ToLowerInvariant() -eq $archive.checksum.InnerText
  if(-not $valid){
    Write-Output "Downloading official SDK component: $packagePath"
    & node (Join-Path $PSScriptRoot 'download-native-tool.mjs') "https://redirector.gvt1.com/edgedl/android/repository/$fileName" $zip $archive.size
    if($LASTEXITCODE -ne 0){throw "Download failed: $packagePath"}
    if((Get-Item -LiteralPath $zip).Length -ne [long]$archive.size -or (Get-FileHash -LiteralPath $zip -Algorithm SHA1).Hash.ToLowerInvariant() -ne $archive.checksum.InnerText){throw "Official package checksum mismatch: $packagePath"}
  }
  $destination=Join-Path $sdkRoot $packagePath.Replace(';','\')
  $properties=Join-Path $destination 'source.properties'
  if(-not(Test-Path -LiteralPath $properties)){
    if((Test-Path -LiteralPath $destination) -and @(Get-ChildItem -LiteralPath $destination -Force).Count -gt 0){
      $entries=@(Get-ChildItem -LiteralPath $destination -Force)
      if($entries.Count -ne 1 -or $entries[0].Name -ne '.installer'){throw "Inspect incomplete destination before replacing: $destination"}
      $absoluteSource=[IO.Path]::GetFullPath($destination);$absoluteRoot=[IO.Path]::GetFullPath($androidToolsRoot)
      $preserved=[IO.Path]::GetFullPath((Join-Path $androidToolsRoot ('interrupted-sdk-'+[guid]::NewGuid().ToString('N'))))
      if(-not $absoluteSource.StartsWith($absoluteRoot+'\') -or -not $preserved.StartsWith($absoluteRoot+'\')){throw 'SDK maintenance path outside tool directory'}
      Move-Item -LiteralPath $absoluteSource -Destination $preserved
    }
    $unpack=Join-Path $androidToolsRoot ('component-unpack-'+[guid]::NewGuid().ToString('N'))
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$unpack)
    $roots=@(Get-ChildItem -LiteralPath $unpack -Directory)
    if($roots.Count -ne 1){throw 'Unexpected component archive layout.'}
    New-Item -ItemType Directory -Path $destination -Force | Out-Null
    foreach($entry in Get-ChildItem -LiteralPath $roots[0].FullName){Copy-Item -LiteralPath $entry.FullName -Destination $destination -Recurse}
    if(-not(Test-Path -LiteralPath $properties)){throw 'Package missing source.properties.'}
  }
  Write-Output "Installed and verified: $packagePath"
}
$configuration | Add-Member -NotePropertyName ndkHome -NotePropertyValue (Join-Path $sdkRoot 'ndk\30.0.16248370') -Force
$configuration | Add-Member -NotePropertyName componentLicenseConfirmed -NotePropertyValue $true -Force
$configuration | ConvertTo-Json | Set-Content -LiteralPath $configurationFile -Encoding UTF8
& (Join-Path $PSScriptRoot 'register-android-components.ps1')
Write-Output 'Selected Android SDK components are ready. No additional license was accepted.'
