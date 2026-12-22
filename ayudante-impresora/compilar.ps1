# Crea app\AyudanteImpresora.exe con el compilador que ya trae Windows.
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$raiz = Split-Path -Parent $aqui
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:anycpu /optimize+ /codepage:65001 `
  /r:System.Windows.Forms.dll "/win32icon:$raiz\icons\sistema-con-yape.ico" "/out:$raiz\app\AyudanteImpresora.exe" "$aqui\Ayudante.cs"
exit $LASTEXITCODE
