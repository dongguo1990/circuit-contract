# 现场验收：依次跑 4 个用例（需要客户端已打开工程，且已导入 circuit-contract 扩展）
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests/cli/run.ps1 -Designator U4
param(
    [string]$Designator = "U4",
    [string]$SessionId = "",
    [string]$Exe = "C:\Program Files\lceda-pro\lceda-pro.exe"
)

$ErrorActionPreference = "Continue"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$failed = 0

if (-not (Test-Path $Exe)) { Write-Error "找不到客户端：$Exe"; exit 2 }

# 1) 找会话
$list = (& $Exe session list 2>&1 | Out-String | ConvertFrom-Json).value
$alive = $list | Where-Object { $_.status -eq 'alive' } | Where-Object { $SessionId -eq "" -or $_.sessionId -eq $SessionId } | Select-Object -First 1
if (-not $alive) { Write-Error "没有可用会话：请先在客户端打开工程"; exit 2 }
$sid = $alive.sessionId
Write-Host "session = $sid  ($($alive.title))"

# 2) 找扩展
$fns = (& $Exe functions --session $sid 2>&1 | Out-String | ConvertFrom-Json).value
$cc = $fns | Where-Object { $_.config.name -eq 'circuit-contract' } | Select-Object -First 1
if (-not $cc) { Write-Error "未找到 circuit-contract 扩展：请先导入 .eext"; exit 2 }
$ext = $cc.uuid
Write-Host "extension = circuit-contract v$($cc.config.version)  uuid=$ext"

# 3) 逐个跑（位号通过"改写默认值"注入，避免 --args 在 PowerShell 下被转义破坏）
$cases = @(
    @{ file = "01_selftest.js"; name = "case1 create/mirror/judge"; needsExt = $true;  designator = $true },
    @{ file = "02_restore.js";  name = "case2 restore from mirror";  needsExt = $true;  designator = $false },
    @{ file = "03_negative.js"; name = "case3 unresolved must FAIL"; needsExt = $true;  designator = $true },
    @{ file = "04_regress.js";  name = "case4 api regression";       needsExt = $false; designator = $false }
)

foreach ($c in $cases) {
    $path = Join-Path $here $c.file
    if (-not (Test-Path $path)) { Write-Host "[SKIP] $($c.name) missing $path"; continue }

    $runPath = $path
    if ($c.designator) {
        $src = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
        $src = $src.Replace('|| "U4";', ('|| "' + $Designator + '";'))
        $runPath = Join-Path $env:TEMP ("cc_case_" + $c.file)
        [System.IO.File]::WriteAllText($runPath, $src, (New-Object System.Text.UTF8Encoding($false)))
    }

    $params = @("invoke", "--session", $sid, "--code-file", $runPath, "--timeout", "60000")
    if ($c.needsExt) { $params += @("--ext-uuid", $ext) }

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $raw = (& $Exe @params 2>&1 | Out-String)
    $sw.Stop()
    $json = $null
    try { $json = $raw | ConvertFrom-Json } catch { }

    if ($json -and $json.ok) {
        Write-Host ("[PASS] {0}  ({1} ms)" -f $c.name, $sw.ElapsedMilliseconds)
        Write-Host ("       " + ($json.value | ConvertTo-Json -Compress -Depth 6))
    }
    else {
        $failed++
        Write-Host ("[FAIL] {0}  ({1} ms)" -f $c.name, $sw.ElapsedMilliseconds)
        Write-Host ("       " + $raw.Trim())
    }
}

if ($failed -gt 0) { Write-Host ""; Write-Host "result: $failed case(s) failed"; exit 1 }
Write-Host ""
Write-Host "result: all cases passed"
exit 0
