<#
  Renders the pages of one PDF to JPEG images on THIS computer (Windows.Data.Pdf - nothing is sent anywhere).
  Used by tools\serve.py for page thumbnails and for splitting a combined PDF into one PDF per document.
  Output (stdout): JSON { ok, total, files: [ "<OutDir>\p1.jpg", ... ], error }
  Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\pdf_pages.ps1 -Path "<pdf>" -OutDir "<folder>" [-Width 1700] [-Pages "1,2,4"]
#>
param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$OutDir, [int]$Width = 1700, [string]$Pages = '')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Out-Json($o) { $o | ConvertTo-Json -Compress -Depth 3 | Write-Output }
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
  $asAction = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
  function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(60000) | Out-Null; $task.Result }
  function AwaitAction($op) { $task = $asAction.Invoke($null, @($op)); $task.Wait(60000) | Out-Null }
  [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null
  [Windows.Graphics.Imaging.BitmapEncoder, Windows.Graphics, ContentType = WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

  $full = (Resolve-Path -LiteralPath $Path).ProviderPath
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($full)) ([Windows.Storage.StorageFile])
  $pdf = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
  $total = [int]$pdf.PageCount
  $want = if ($Pages) { $Pages.Split(',') | ForEach-Object { [int]$_ } | Where-Object { $_ -ge 1 -and $_ -le $total } } else { 1..$total }
  New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
  $files = @()
  foreach ($n in $want) {
    $page = $pdf.GetPage($n - 1)
    $opt = New-Object Windows.Data.Pdf.PdfPageRenderOptions
    $opt.DestinationWidth = [uint32]$Width
    $opt.BitmapEncoderId = [Windows.Graphics.Imaging.BitmapEncoder]::JpegEncoderId
    $ms = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    AwaitAction ($page.RenderToStreamAsync($ms, $opt))
    $rd = New-Object Windows.Storage.Streams.DataReader($ms.GetInputStreamAt(0))
    Await ($rd.LoadAsync([uint32]$ms.Size)) ([uint32]) | Out-Null
    $bytes = New-Object byte[] ($ms.Size); $rd.ReadBytes($bytes)
    $out = Join-Path $OutDir ("p$n.jpg")
    [IO.File]::WriteAllBytes($out, $bytes)
    $files += $out
    $page.Dispose()
  }
  Out-Json @{ ok = $true; total = $total; files = $files }
} catch {
  Out-Json @{ ok = $false; error = $_.Exception.Message }
}
