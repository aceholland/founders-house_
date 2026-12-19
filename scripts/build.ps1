$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$toolRoot = Join-Path $projectRoot '.toolchain'
$pathFile = Join-Path $projectRoot '.toolchain-path'
if (Test-Path $pathFile) { $toolRoot = (Get-Content -LiteralPath $pathFile -Raw).Trim() }
if (Test-Path "$toolRoot\jdk\bin\java.exe") { $env:JAVA_HOME = "$toolRoot\jdk" }
if (Test-Path "$toolRoot\android-sdk\platforms") { $env:ANDROID_HOME = "$toolRoot\android-sdk" }
if (Test-Path $toolRoot) {
    $env:GRADLE_USER_HOME = "$toolRoot\gradle-home"
    $env:TEMP = "$toolRoot\temp"
    $env:TMP = $env:TEMP
    New-Item -ItemType Directory -Force $env:TEMP | Out-Null
}
$gradle = "$toolRoot\gradle-8.11.1\bin\gradle.bat"
if (-not (Test-Path $gradle)) { $gradle = Join-Path $projectRoot 'gradlew.bat' }
$buildArgs = @()
$externalBuild = $null
if (Test-Path $pathFile) {
    $externalBuild = Join-Path $toolRoot 'app-build'
    $buildArgs += "-PguideAgentBuildDir=$externalBuild"
}
Push-Location $projectRoot
try {
    & $gradle :app:testDebugUnitTest :app:assembleDebug @buildArgs @args
    $buildExit = $LASTEXITCODE
    if ($buildExit -eq 0) {
        $apkDirectory = Join-Path $projectRoot 'app\build\outputs\apk\debug'
        $apk = Join-Path $apkDirectory 'app-debug.apk'
        if ($externalBuild) {
            $externalApk = Get-Item -LiteralPath (Join-Path $externalBuild 'outputs\apk\debug\app-debug.apk')
            $drive = [System.IO.DriveInfo]::new([System.IO.Path]::GetPathRoot($projectRoot))
            if ($drive.AvailableFreeSpace -ge ($externalApk.Length + 16MB)) {
                New-Item -ItemType Directory -Force $apkDirectory | Out-Null
                Copy-Item -LiteralPath $externalApk.FullName -Destination $apk -Force
            } else {
                $apk = $externalApk.FullName
                Write-Host "Project drive has insufficient free space for a second APK copy."
            }
        }
        Write-Host "Installable debug APK: $apk"
    }
    exit $buildExit
} finally { Pop-Location }
