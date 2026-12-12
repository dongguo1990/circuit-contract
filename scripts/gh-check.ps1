# GitHub 连通性诊断：分别测 api / https / ssh(22) / ssh(443)，给出可用通道
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gh-check.ps1 [-User dongguo1990]
param(
    [string]$User = "dongguo1990",
    [string]$Key = "$env:USERPROFILE\.ssh\id_ed25519_circuit_contract"
)

$ErrorActionPreference = "Continue"
function Try-Step($name, $block) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    try { $r = & $block; $sw.Stop(); Write-Host ("[OK]   {0,-24} {1} ms  {2}" -f $name, $sw.ElapsedMilliseconds, $r) }
    catch { $sw.Stop(); Write-Host ("[FAIL] {0,-24} {1} ms  {2}" -f $name, $sw.ElapsedMilliseconds, $_.Exception.Message) }
}

Write-Host "== GitHub 通道诊断 =="

Try-Step "api.github.com" {
    $u = Invoke-RestMethod "https://api.github.com/users/$User" -Headers @{ "User-Agent" = "cc-check" } -TimeoutSec 12
    "login=$($u.login) repos=$($u.public_repos)"
}

Try-Step "https github.com" {
    $r = Invoke-WebRequest "https://github.com" -Method Head -TimeoutSec 10 -UseBasicParsing
    "status=$($r.StatusCode)"
}

Try-Step "ssh github.com:22" {
    $o = ssh -i $Key -o StrictHostKeyChecking=no -o BatchMode=yes -o ConnectTimeout=10 -T git@github.com 2>&1
    ($o -join " ").Substring(0, [Math]::Min(80, ($o -join " ").Length))
}

Try-Step "ssh ssh.github.com:443" {
    $o = ssh -i $Key -p 443 -o StrictHostKeyChecking=no -o BatchMode=yes -o ConnectTimeout=10 -T git@ssh.github.com 2>&1
    ($o -join " ").Substring(0, [Math]::Min(80, ($o -join " ").Length))
}

Write-Host ""
Write-Host "说明："
Write-Host "  - 'Permission denied (publickey)' = 网络通、只差公钥，把公钥加到 GitHub 即可"
Write-Host "  - 'api.github.com' 通 = 可用 PAT 建库/加公钥/推送（不依赖网页）"
Write-Host "  - 'https github.com' 失败但 ssh 通 = 用 SSH:443 推送，别用 HTTPS"
