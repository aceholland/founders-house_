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
Push-Location $projectRoot
try {
    & $gradle :app:testDebugUnitTest :app:assembleDebug @args
    exit $LASTEXITCODE
} finally { Pop-Location }
