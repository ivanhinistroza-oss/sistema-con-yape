# Crea el ícono «Sistema con Yape» en el escritorio.
# Abre la app (la versión publicada en internet) en su propia ventana de Microsoft Edge, sin barra de direcciones.
# Uso: clic derecho en este archivo → «Ejecutar con PowerShell».

$carpeta = Split-Path -Parent $MyInvocation.MyCommand.Path
$url = "https://ivanhinistroza-oss.github.io/sistema-con-yape/mostrador.html"

$edge = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { Write-Host "No se encontró Microsoft Edge."; exit 1 }

$escritorio = [Environment]::GetFolderPath("Desktop")
$shell = New-Object -ComObject WScript.Shell
$acceso = $shell.CreateShortcut((Join-Path $escritorio "Sistema con Yape.lnk"))
$acceso.TargetPath = $edge
$acceso.Arguments = "--profile-directory=Default --app=$url"
$acceso.WorkingDirectory = $carpeta
$acceso.IconLocation = (Join-Path $carpeta "icons\sistema-con-yape.ico")
$acceso.Description = "Ventas, inventario y Yapes de la tienda"
$acceso.Save()
Write-Host "Listo: el ícono «Sistema con Yape» está en el escritorio."
