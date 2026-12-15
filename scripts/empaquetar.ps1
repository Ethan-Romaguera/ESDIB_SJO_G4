# ============================================================
#  Crea dist\rona.zip, listo para subir al App Service de Azure.
#  Uso (desde la carpeta ESDIB):  npm run empaquetar
#
#  Incluye la web, la API, server.js, package.json y el .env.
#  NO incluye node_modules (Azure ejecuta "npm install" al desplegar),
#  ni .vscode, ni privado, ni dist.
#  Las rutas dentro del zip usan "/" para que funcionen en Linux.
# ============================================================
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$raiz = Split-Path -Parent $PSScriptRoot
$destino = Join-Path $raiz 'dist\rona.zip'
New-Item -ItemType Directory -Force (Join-Path $raiz 'dist') | Out-Null
if (Test-Path $destino) { Remove-Item $destino -Force }

$incluir = @('index.html', 'server.js', 'package.json', 'package-lock.json', '.env', '.deployment',
             'api', 'css', 'html', 'img', 'js', 'vendor', 'scripts')

$zip = [System.IO.Compression.ZipFile]::Open($destino, 'Create')
$n = 0
try {
  foreach ($item in $incluir) {
    $ruta = Join-Path $raiz $item
    if (-not (Test-Path $ruta)) { Write-Warning "No existe: $item"; continue }
    $archivos = if ((Get-Item $ruta -Force).PSIsContainer) { Get-ChildItem $ruta -Recurse -File -Force } else { Get-Item $ruta -Force }
    foreach ($f in $archivos) {
      $nombre = $f.FullName.Substring($raiz.Length + 1).Replace('\', '/')
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $nombre, 'Optimal') | Out-Null
      $n++
    }
  }
} finally { $zip.Dispose() }

"Creado dist\rona.zip con $n archivos ({0:N0} KB)" -f ((Get-Item $destino).Length / 1KB)
