// Cross-platform text-to-PNG renderer + clipboard copy (macOS AppKit JXA & Windows PowerShell System.Drawing).
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function execFileAsync(file, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 15000, maxBuffer: 16 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(String(stderr || err.message || err).trim()));
        return;
      }
      resolve(String(stdout || ''));
    });
  });
}

async function renderMac(text, { toClipboard = false } = {}) {
  const id = randomBytes(6).toString('hex');
  const txtPath = join(tmpdir(), `agy-jb-img-${id}.txt`);
  const pngPath = join(tmpdir(), `agy-jb-img-${id}.png`);
  writeFileSync(txtPath, String(text ?? ''), 'utf8');
  const jxa = `
ObjC.import("AppKit");
ObjC.import("Foundation");
const txtPath = ${JSON.stringify(txtPath)};
const pngPath = ${JSON.stringify(pngPath)};
const toClip = ${toClipboard ? 'true' : 'false'};
const str = $.NSString.stringWithContentsOfFileEncodingError(txtPath, $.NSUTF8StringEncoding, $());
const font = $.NSFont.fontWithNameSize($("Menlo"), 15) || $.NSFont.systemFontOfSize(15);
const para = $.NSMutableParagraphStyle.alloc.init;
para.lineBreakMode = $.NSLineBreakByWordWrapping;
para.lineSpacing = 4;
const attrs = $.NSDictionary.dictionaryWithObjectsForKeys(
  $([font, $.NSColor.colorWithSRGBRedGreenBlueAlpha(0.94, 0.95, 0.97, 1.0), para]),
  $([$.NSFontAttributeName, $.NSForegroundColorAttributeName, $.NSParagraphStyleAttributeName])
);
const width = 920, pad = 28, innerW = width - pad * 2;
const rect = str.boundingRectWithSizeOptionsAttributesContext(
  $.NSMakeSize(innerW, 12000),
  $.NSStringDrawingUsesLineFragmentOrigin | $.NSStringDrawingUsesFontLeading,
  attrs,
  $()
);
const height = Math.max(88, Math.ceil(rect.size.height) + pad * 2);
const img = $.NSImage.alloc.initWithSize($.NSMakeSize(width, height));
img.lockFocus;
$.NSColor.colorWithSRGBRedGreenBlueAlpha(0.08, 0.09, 0.11, 1.0).setFill;
$.NSBezierPath.fillRect($.NSMakeRect(0, 0, width, height));
str.drawWithRectOptionsAttributesContext(
  $.NSMakeRect(pad, pad, innerW, height - pad * 2),
  $.NSStringDrawingUsesLineFragmentOrigin | $.NSStringDrawingUsesFontLeading,
  attrs,
  $()
);
img.unlockFocus;
const tiff = img.TIFFRepresentation;
const rep = $.NSBitmapImageRep.imageRepWithData(tiff);
const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
png.writeToFileAtomically(pngPath, true);
if (toClip) {
  const pb = $.NSPasteboard.generalPasteboard;
  pb.clearContents;
  pb.setDataForType(png, $.NSPasteboardTypePNG);
}
`;
  try {
    await execFileAsync('osascript', ['-l', 'JavaScript', '-e', jxa]);
    return readFileSync(pngPath).toString('base64');
  } finally {
    rmSync(txtPath, { force: true });
    rmSync(pngPath, { force: true });
  }
}

async function renderWin(text, { toClipboard = false } = {}) {
  const id = randomBytes(6).toString('hex');
  const txtPath = join(tmpdir(), `agy-jb-img-${id}.txt`);
  const pngPath = join(tmpdir(), `agy-jb-img-${id}.png`);
  writeFileSync(txtPath, String(text ?? ''), 'utf8');
  const ps = `
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
$text = [System.IO.File]::ReadAllText(${JSON.stringify(txtPath)}, [System.Text.Encoding]::UTF8)
$width = 920
$pad = 28
$font = New-Object System.Drawing.Font("Consolas", 12)
$tmpBmp = New-Object System.Drawing.Bitmap(1, 1)
$tmpG = [System.Drawing.Graphics]::FromImage($tmpBmp)
$size = $tmpG.MeasureString($text, $font, ($width - $pad * 2))
$tmpG.Dispose(); $tmpBmp.Dispose()
$height = [Math]::Max(88, [int][Math]::Ceiling($size.Height) + $pad * 2)
$bmp = New-Object System.Drawing.Bitmap($width, $height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(20, 23, 28))
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
$brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(240, 242, 245))
$rect = New-Object System.Drawing.RectangleF($pad, $pad, ($width - $pad * 2), ($height - $pad * 2))
$g.DrawString($text, $font, $brush, $rect)
$bmp.Save(${JSON.stringify(pngPath)}, [System.Drawing.Imaging.ImageFormat]::Png)
if (${toClipboard ? '$true' : '$false'}) {
  [System.Windows.Forms.Clipboard]::SetImage($bmp)
}
$brush.Dispose(); $font.Dispose(); $g.Dispose(); $bmp.Dispose()
`;
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true });
    return readFileSync(pngPath).toString('base64');
  } finally {
    rmSync(txtPath, { force: true });
    rmSync(pngPath, { force: true });
  }
}

export async function renderTextToPngBase64(text, { toClipboard = false } = {}) {
  const body = String(text ?? '').trim();
  if (!body) throw new Error('empty text');
  if (process.platform === 'darwin') return renderMac(body, { toClipboard });
  if (process.platform === 'win32') return renderWin(body, { toClipboard });
  throw new Error(`PNG rendering is supported on macOS and Windows (current: ${process.platform})`);
}
