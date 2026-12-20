<#
  Reads the text of one document on THIS computer using Windows' built-in OCR (nothing is sent anywhere).
  - PDF  : every page rendered to an image (Windows.Data.Pdf) and OCR'd (safety cap: 60 pages)
  - image: jpg / jpeg / png / jfif / bmp / tif OCR'd
  - docx : text read from the Word XML
  Output (stdout): JSON { ok, pages, totalPages, text, error }
  Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\doc_text.ps1 -Path "<file>" [-MaxPages 0]   (0 = all pages)
#>
param([Parameter(Mandatory = $true)][string]$Path, [int]$MaxPages = 0)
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
  [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
  [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

  $full = (Resolve-Path -LiteralPath $Path).ProviderPath
  $ext = [IO.Path]::GetExtension($full).ToLower().TrimStart('.')

  if ($ext -eq 'docx') {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $z = [IO.Compression.ZipFile]::OpenRead($full)
    try { $e = $z.GetEntry('word/document.xml'); $r = New-Object IO.StreamReader($e.Open()); $xml = $r.ReadToEnd(); $r.Close() } finally { $z.Dispose() }
    $txt = [regex]::Replace(($xml -replace '</w:p>', "`n"), '<[^>]+>', '')
    Out-Json @{ ok = $true; pages = 1; text = [Net.WebUtility]::HtmlDecode($txt) }; exit 0
  }

  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $engine) { Out-Json @{ ok = $false; error = 'Windows OCR is not available on this computer' }; exit 0 }
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($full)) ([Windows.Storage.StorageFile])

  # OCR only reads upright text: photos of cheques / cards are often sideways, so also try 90 and 270 degrees
  function Ocr-Stream($stream) {
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $best = ''
    foreach ($rot in @('None', 'Clockwise90Degrees', 'Clockwise270Degrees', 'Clockwise180Degrees')) {
      $tf = New-Object Windows.Graphics.Imaging.BitmapTransform
      $tf.Rotation = [Windows.Graphics.Imaging.BitmapRotation]::$rot
      # small images (a cheque strip, a cropped stamp) are enlarged first: OCR misses text under ~30 px high
      $w0 = [double]$dec.PixelWidth; $h0 = [double]$dec.PixelHeight
      $k = [Math]::Min(8.0, [Math]::Ceiling(1400.0 / [Math]::Max(1.0, [Math]::Max($w0, $h0))))
      if ($k -gt 1) {
        $sw = [uint32]($w0 * $k); $sh = [uint32]($h0 * $k)
        if ($rot -eq 'Clockwise90Degrees' -or $rot -eq 'Clockwise270Degrees') { $t = $sw; $sw = $sh; $sh = $t }
        $tf.ScaledWidth = $sw; $tf.ScaledHeight = $sh
        $tf.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
      }
      $bmp = Await ($dec.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied, $tf,
          [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
      $txt = ($res.Lines | ForEach-Object { $_.Text }) -join "`n"
      # score = letters/digits in words of 3+ characters (rotated text yields fragments)
      $score = ([regex]::Matches($txt, '[A-Za-z0-9]{3,}') | Measure-Object -Property Length -Sum).Sum
      $bestScore = ([regex]::Matches($best, '[A-Za-z0-9]{3,}') | Measure-Object -Property Length -Sum).Sum
      if ($score -gt $bestScore) { $best = $txt }
      if ($rot -eq 'None' -and $score -gt 150) { break }   # upright and readable - no need to rotate
    }
    $best
  }

  $parts = @(); $pages = 0
  if ($ext -eq 'pdf') {
    $pdf = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
    $total = [int]$pdf.PageCount
    $n = if ($MaxPages -gt 0) { [Math]::Min($total, $MaxPages) } else { [Math]::Min($total, 60) }
    for ($i = 0; $i -lt $n; $i++) {
      $page = $pdf.GetPage($i)
      $opt = New-Object Windows.Data.Pdf.PdfPageRenderOptions
      $w = [Math]::Min(2400, [Math]::Max(1600, [int]($page.Size.Width * 2.5)))   # OCR works best at ~2000 px
      $opt.DestinationWidth = $w
      $ms = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      AwaitAction ($page.RenderToStreamAsync($ms, $opt))
      $parts += (Ocr-Stream $ms); $pages++
      $page.Dispose()
    }
  } elseif ($ext -in @('jpg', 'jpeg', 'png', 'jfif', 'bmp', 'tif', 'tiff', 'gif')) {
    $st = Await ($file.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    $parts += (Ocr-Stream $st); $pages = 1
  } else {
    Out-Json @{ ok = $false; error = ".$ext files cannot be read automatically" }; exit 0
  }
  if (-not $total) { $total = $pages }
  Out-Json @{ ok = $true; pages = $pages; totalPages = $total; text = ($parts -join "`n----`n") }
} catch {
  Out-Json @{ ok = $false; error = $_.Exception.Message }
}
