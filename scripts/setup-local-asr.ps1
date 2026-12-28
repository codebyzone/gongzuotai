# 拍片哥工作台 · Windows 本机离线 Whisper 一键安装/检测脚本
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts/setup-local-asr.ps1
#   powershell -ExecutionPolicy Bypass -File scripts/setup-local-asr.ps1 -CheckOnly
param(
  [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'

function Find-Python {
  foreach ($candidate in @(
    @{ Exe = 'py'; Args = @('-3') },
    @{ Exe = 'python'; Args = @() }
  )) {
    try {
      $null = & $candidate.Exe @($candidate.Args + @('--version')) 2>$null
      if ($LASTEXITCODE -eq 0) { return $candidate }
    } catch { }
  }
  return $null
}

function Probe-FasterWhisper($py) {
  if (-not $py) { return @{ Available = $false; Detail = '未找到 Python 3' } }
  try {
    $ver = & $py.Exe @($py.Args + @('-c', 'import faster_whisper; print(getattr(faster_whisper, "__version__", "ok"))')) 2>$null
    if ($LASTEXITCODE -eq 0) {
      return @{ Available = $true; Detail = "faster-whisper $($ver | Select-Object -First 1)" }
    }
  } catch { }
  return @{ Available = $false; Detail = '未安装 faster-whisper 模块' }
}

function Probe-OpenAiWhisper {
  try {
    $out = & whisper --help 2>&1 | Out-String
    if ($LASTEXITCODE -eq 0 -or $out -match '--output_format') {
      return @{ Available = $true; Detail = 'openai-whisper CLI 可用' }
    }
  } catch { }
  return @{ Available = $false; Detail = '未找到 whisper 命令' }
}

function Probe-WhisperCpp {
  $cli = $env:PAIPIANGE_WHISPER_CLI
  $model = $env:PAIPIANGE_WHISPER_MODEL_PATH
  if (-not $cli -or -not $model) {
    return @{ Available = $false; Detail = '未配置 PAIPIANGE_WHISPER_CLI / PAIPIANGE_WHISPER_MODEL_PATH' }
  }
  if (-not (Test-Path -LiteralPath $model)) {
    return @{ Available = $false; Detail = 'PAIPIANGE_WHISPER_MODEL_PATH 指向的模型文件不存在' }
  }
  try {
    $out = & $cli --help 2>&1 | Out-String
    if ($LASTEXITCODE -eq 0 -or $out -match 'usage') {
      return @{ Available = $true; Detail = "$cli（模型文件已就绪）" }
    }
  } catch { }
  return @{ Available = $false; Detail = '未找到 whisper-cli 可执行文件' }
}

function Show-Status($py) {
  $fw = Probe-FasterWhisper $py
  $oa = Probe-OpenAiWhisper
  $cpp = Probe-WhisperCpp
  Write-Host ''
  Write-Host '本机离线 Whisper 引擎检测结果：'
  Write-Host ("  [faster-whisper] {0} - {1}" -f ($(if ($fw.Available) { '可用' } else { '不可用' })), $fw.Detail)
  Write-Host ("  [openai-whisper] {0} - {1}" -f ($(if ($oa.Available) { '可用' } else { '不可用' })), $oa.Detail)
  Write-Host ("  [whisper.cpp]    {0} - {1}" -f ($(if ($cpp.Available) { '可用' } else { '不可用' })), $cpp.Detail)
  if ($fw.Available -or $oa.Available -or $cpp.Available) {
    Write-Host ''
    Write-Host '已就绪：回到拍片哥工作台 → AI 视频工坊 → 切片/视频翻译，上传源视频后点击「本机 Whisper 提取字幕」。'
    return 0
  }
  Write-Host ''
  Write-Host '尚未就绪：请重新运行本脚本（不带 -CheckOnly）安装 faster-whisper。'
  return 1
}

$py = Find-Python
if ($CheckOnly) {
  exit (Show-Status $py)
}

if (-not $py) {
  Write-Host '未找到 Python 3。请先从 https://www.python.org/downloads/ 安装 Python 3（勾选 Add python.exe to PATH），再重新运行本脚本。'
  exit 1
}

Write-Host "正在安装 faster-whisper（使用 $($py.Exe) $($py.Args -join ' ')）..."
& $py.Exe @($py.Args + @('-m', 'pip', 'install', '--user', '--upgrade', 'faster-whisper'))
if ($LASTEXITCODE -ne 0) {
  Write-Host '安装失败：请检查网络或 pip 配置，也可尝试命令行手动执行 py -3 -m pip install --user faster-whisper。'
  exit 1
}
Write-Host '安装完成。首次转写会自动下载所选 Whisper 模型（默认 small）；离线使用前请先在联网状态完成一次转写以缓存模型。'
exit (Show-Status $py)
