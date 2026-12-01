$ErrorActionPreference='Stop'
$androidToolsRoot=Join-Path $env:LOCALAPPDATA 'PaperWall\development-tools\android'
[xml]$repository=Get-Content -LiteralPath (Join-Path $androidToolsRoot 'repository2-3.xml') -Raw
$selected=@('platform-tools','platforms;android-37.0','build-tools;37.0.0','ndk;30.0.16248370','platforms;android-36','build-tools;36.0.0')
foreach($packagePath in $selected){
  $directory=Join-Path (Join-Path $androidToolsRoot 'sdk') $packagePath.Replace(';','\')
  if(-not(Test-Path -LiteralPath (Join-Path $directory 'source.properties'))){continue}
  $package=$repository.SelectNodes('//*[local-name()="remotePackage"]') | Where-Object {$_.path -eq $packagePath}
  $document=New-Object System.Xml.XmlDocument
  $root=$document.CreateElement('common','repository','http://schemas.android.com/repository/android/common/02')
  foreach($attribute in $repository.DocumentElement.Attributes){[void]$root.Attributes.Append($document.ImportNode($attribute,$true))}
  [void]$document.AppendChild($root)
  $license=$repository.SelectNodes('//*[local-name()="license"]') | Where-Object {$_.id -eq 'android-sdk-license'}
  [void]$root.AppendChild($document.ImportNode($license,$true))
  $localPackage=$document.CreateElement('localPackage');$localPackage.SetAttribute('path',$packagePath);$localPackage.SetAttribute('obsolete','false')
  foreach($name in @('type-details','revision','display-name','uses-license')){
    $element=$document.ImportNode($package.SelectSingleNode("*[local-name()='$name']"),$true)
    if($name -eq 'type-details'){
      $api=$element.SelectSingleNode('*[local-name()="api-level"]')
      # Repository metadata spells the base API as 37.0; legacy SDK parsers
      # require its equivalent integer 37. No nonzero minor level is changed.
      if($api -and $api.InnerText -match '^([0-9]+)\.0$'){$api.InnerText=$Matches[1]}
    }
    [void]$localPackage.AppendChild($element)
  }
  [void]$root.AppendChild($localPackage)
  $document.Save((Join-Path $directory 'package.xml'))
  Write-Output "Registered verified local package: $packagePath"
}
