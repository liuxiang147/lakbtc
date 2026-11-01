param([int]$X = 243, [int]$Y = 158, [int]$W = 497, [int]$H = 360, [int]$OutW = 440)
throw "retired: the official LAK logo is assets/img/lak-logo.svg (same mark as assets/brand/ and listing-assets/). This script crops the old eye mark and must not be run."
Add-Type -AssemblyName System.Drawing
$png = (Get-ChildItem -LiteralPath "loog" -Filter *.png | Select-Object -First 1).FullName
$src = [System.Drawing.Image]::FromFile($png)
#权势之眼.png")
$outH = [int]($OutW * $H / $W)
$bmp = New-Object System.Drawing.Bitmap($OutW, $outH)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = 'HighQualityBicubic'
$sRect = New-Object System.Drawing.Rectangle($X, $Y, $W, $H)
$dRect = New-Object System.Drawing.Rectangle(0, 0, $OutW, $outH)
$g.DrawImage($src, $dRect, $sRect, 'Pixel')
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]85)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, $enc, $ep)
[System.IO.File]::WriteAllBytes("assets/img/eye-crop.jpg", $ms.ToArray())
$ms.Dispose()
$g.Dispose(); $bmp.Dispose(); $src.Dispose()
"cropped $OutW x $outH"
