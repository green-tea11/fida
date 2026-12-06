# Сборка установочного файла Fida.apk для Android.
#
# Инструменты сборки Android (Gradle, CMake) на Windows не работают с кириллицей в пути
# (…\учеба\…) и с путями длиннее 260 символов: вложенные пакеты node_modules дают ~245 символов
# даже от C:\f. Поэтому проект копируется прямо в короткую папку C:\f и собирается там.
# Нужны JDK 17 (JAVA_HOME) и Android SDK с NDK (ставится вместе с Android Studio).
#
# Запуск из папки CourseApp:  powershell -ExecutionPolicy Bypass -File scripts\build-apk.ps1
param([string]$Out = "C:\f")
$ErrorActionPreference = "Stop"

$src = Split-Path -Parent $PSScriptRoot
$dst = $Out  # проект — прямо в корне короткой папки
if (-not $env:JAVA_HOME) { throw "Нужна JDK 17: задайте переменную JAVA_HOME" }
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA "Android\Sdk"
$env:NODE_ENV = "production"

robocopy $src $dst /MIR /MT:16 /XD "$src\.expo" "$src\dist" "$src\android" "$src\coverage" "$dst\android" /NFL /NDL /NJH /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Не удалось скопировать проект (robocopy $LASTEXITCODE)" }

# Пакет иконок вложен в библиотеку Markdown, и пути к его сгенерированным C++-файлам длиннее 260 символов.
# В копии для сборки он поднимается в корень node_modules — Node находит его там же.
$nested = Join-Path $dst "node_modules\@ronradtke\react-native-markdown-display\node_modules\@react-native-vector-icons"
$top = Join-Path $dst "node_modules\@react-native-vector-icons"
if ((Test-Path $nested) -and -not (Test-Path $top)) {
  New-Item -ItemType Directory $top | Out-Null
  Move-Item (Join-Path $nested "material-design-icons") (Join-Path $top "material-design-icons")
  $common = Join-Path $top "material-design-icons\node_modules\@react-native-vector-icons\common"
  if (Test-Path $common) { Move-Item $common (Join-Path $top "common") }
  Remove-Item $nested -Recurse -Force
}

Push-Location $dst
try {
  npx expo prebuild --platform android --no-install --clean
  if ($LASTEXITCODE -ne 0) { throw "expo prebuild завершился с ошибкой" }
  Push-Location android
  try {
    .\gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a
    if ($LASTEXITCODE -ne 0) { throw "Сборка Gradle завершилась с ошибкой" }
  } finally { Pop-Location }
} finally { Pop-Location }

$apk = Join-Path $dst "android\app\build\outputs\apk\release\app-release.apk"
Copy-Item $apk (Join-Path $Out "Fida.apk") -Force
"Готово: $(Join-Path $Out 'Fida.apk')"
"Установка на телефон по USB:  adb install -r $(Join-Path $Out 'Fida.apk')"
