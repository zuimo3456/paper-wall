param([switch]$Personal,[switch]$Beta,[switch]$BetaCloud)
$ErrorActionPreference='Stop'
$projectRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if(@($Personal,$Beta,$BetaCloud|Where-Object {$_}).Count -gt 1){throw 'Choose one channel'}
$channel=if($BetaCloud){'beta-cloud'}elseif($Beta){'beta'}elseif($Personal){'personal'}else{'preview'}
$identifier=if($BetaCloud){'cn.zhishangwall.paper.beta.cloud'}else{"cn.zhishangwall.paper.$channel"}
$origin=if($BetaCloud){'https://beta.zhishangwall.cn'}elseif($Beta){'http://127.0.0.1:5190'}elseif($Personal){'https://zhishangwall.cn'}else{'http://127.0.0.1:5180'}
$output=Join-Path $projectRoot "outputs\clients\android-$channel"
$report=Get-Content -LiteralPath (Join-Path $output 'build-report.json') -Raw | ConvertFrom-Json
$apk=Join-Path $output "paper-wall-android-$channel.apk"
if($report.channel -ne $channel -or $report.apiOrigin -ne $origin){throw 'Build channel or API origin mismatch.'}
$apkHash=(Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
if($apkHash -ne $report.sha256){throw 'APK checksum differs from build report.'}
$androidToolsRoot=Join-Path $env:LOCALAPPDATA 'PaperWall\development-tools\android'
$env:JAVA_HOME=Join-Path $androidToolsRoot 'jdk21'
$buildTools=Join-Path $androidToolsRoot 'sdk\build-tools\37.0.0'
$signature=& (Join-Path $buildTools 'apksigner.bat') verify --verbose --print-certs $apk 2>&1
if($LASTEXITCODE -ne 0){throw 'Android APK signature check failed.'}
if(($signature -join "`n") -notmatch 'CN=Android Debug'){throw 'Expected the development-only Android debug signer.'}
$badging=& (Join-Path $buildTools 'aapt2.exe') dump badging $apk 2>&1
if($LASTEXITCODE -ne 0){throw 'APK manifest could not be read.'}
$manifest=$badging -join "`n"
foreach($expected in @("package: name='$identifier'","targetSdkVersion:'37'","native-code: 'arm64-v8a'")){
  if(-not $manifest.Contains($expected)){throw "Unexpected APK metadata; missing: $expected"}
}
if($manifest -notmatch "(?m)^(?:minSdkVersion|sdkVersion):'24'$" ){throw 'Unexpected minimum Android version.'}
$permissions=@($badging | Where-Object {$_ -like 'uses-permission:*'})
$allowed=@('android.permission.INTERNET',"$identifier.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
foreach($permission in $permissions){if($permission -notmatch "name='([^']+)'" -or $Matches[1] -notin $allowed){throw 'Review unexpected phone permissions before installation.'}}
$manifestTree=& (Join-Path $buildTools 'aapt2.exe') dump xmltree --file AndroidManifest.xml $apk 2>&1
if($LASTEXITCODE -ne 0){throw 'Could not inspect signature-only internal receiver permission.'}
$blocks=[regex]::Matches(($manifestTree -join "`n"),'(?ms)^\s*E: permission \(line=.*?(?=^\s*E:|\z)')
$internal=@($blocks | Where-Object {$_.Value.Contains("$identifier.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")})
if($internal.Count -ne 1 -or $internal[0].Value -notmatch 'protectionLevel[^\r\n]*=0x0*2(?:\s|$)'){throw 'Internal AndroidX receiver permission must remain signature-only.'}
if(($Personal -or $BetaCloud) -and ($manifestTree -join "`n") -notmatch 'usesCleartextTraffic[^\r\n]*=false'){throw 'Personal HTTPS-only APK must reject cleartext traffic.'}
& (Join-Path $buildTools 'zipalign.exe') -c -P 16 4 $apk
if($LASTEXITCODE -ne 0){throw 'APK native-library ZIP alignment check failed.'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::OpenRead($apk)
try{
  $native=@($archive.Entries | Where-Object {$_.FullName -match '^lib/.+\.so$'})
  if($native.Count -ne 1 -or $native[0].FullName -ne 'lib/arm64-v8a/libpaper_wall_client_lib.so'){throw 'Unexpected native libraries in preview APK.'}
  $stream=$native[0].Open();$hasher=[Security.Cryptography.SHA256]::Create()
  try{$nativeHash=([BitConverter]::ToString($hasher.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$hasher.Dispose()}
}finally{$archive.Dispose()}
$buildChannel=if($BetaCloud){'beta'}else{$channel}
$compiled=Join-Path $env:LOCALAPPDATA "PaperWall\development-tools\builds\$buildChannel\aarch64-linux-android\debug\libpaper_wall_client_lib.so"
if($nativeHash -ne (Get-FileHash -LiteralPath $compiled -Algorithm SHA256).Hash.ToLowerInvariant()){throw 'Packaged ARM64 library differs from the verified Rust build.'}
$verification=@{checkedAt=[DateTime]::UtcNow.ToString('o');apkSha256=$apkHash;nativeLibrarySha256=$nativeHash;signatureVerified=$true;debugSigningOnly=$true;packageId=$identifier;apiOrigin=$origin;abi='arm64-v8a';minimumAndroidApi=24;targetAndroidApi=37;permissions=$permissions;zip16KiBAlignmentVerified=$true;deviceAcceptancePassed=$false;productionChanged=$false}
$verification | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $output 'verification-report.json') -Encoding UTF8
$verification | ConvertTo-Json -Depth 4
