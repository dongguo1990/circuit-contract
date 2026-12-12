# GitHub 一键引导：建库 + 加 SSH 公钥 + 推送（走 api.github.com + SSH:443）
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gh-bootstrap.ps1 -Token <PAT>
# 说明：PAT 需要 repo 权限（fine-grained: Contents=Read/Write + Administration=Read/Write 到该仓库；classic: repo）
param(
    [Parameter(Mandatory = $true)][string]$Token,
    [string]$RepoName = "circuit-contract",
    [string]$Owner = "dongguo1990",
    [string]$PubKey = "$env:USERPROFILE\.ssh\id_ed25519_circuit_contract.pub"
)

$ErrorActionPreference = "Continue"
$headers = @{
    Authorization          = "Bearer $Token"
    "User-Agent"           = "circuit-contract-bootstrap"
    Accept                 = "application/vnd.github+json"
    "X-GitHub-Api-Version" = "2022-11-28"
}

Write-Host "== 1/3 创建仓库（已存在则跳过）=="
try {
    $body = @{ name = $RepoName; private = $false; auto_init = $false; description = "CircuitContract: design-intent contracts and change gatekeeper for EasyEDA Pro" } | ConvertTo-Json
    $repo = Invoke-RestMethod -Method Post -Uri "https://api.github.com/user/repos" -Headers $headers -Body $body -TimeoutSec 30
    Write-Host ("  已创建：" + $repo.full_name + "  " + $repo.html_url)
}
catch {
    $msg = $_.Exception.Message
    if ($msg -match "422|already exists") { Write-Host "  仓库已存在，继续" }
    else { Write-Host ("  创建失败：" + $msg); }
    try {
        $repo = Invoke-RestMethod -Uri "https://api.github.com/repos/$Owner/$RepoName" -Headers $headers -TimeoutSec 30
        Write-Host ("  读取到：" + $repo.full_name)
    }
    catch { Write-Host ("  读取仓库失败：" + $_.Exception.Message); exit 1 }
}

Write-Host "== 2/3 添加 SSH 公钥（已存在则跳过）=="
try {
    $key = (Get-Content $PubKey -Raw).Trim()
    $kbody = @{ title = "circuit-contract-dev"; key = $key } | ConvertTo-Json
    $k = Invoke-RestMethod -Method Post -Uri "https://api.github.com/user/keys" -Headers $headers -Body $kbody -TimeoutSec 30
    Write-Host ("  已添加 key id=" + $k.id)
}
catch {
    Write-Host ("  添加失败（可能已存在）：" + $_.Exception.Message)
}

Write-Host "== 3/3 配置 remote 并推送（SSH:443，失败自动重试）=="
Set-Location (Split-Path -Parent $PSScriptRoot)
git remote remove origin 2>$null | Out-Null
git remote add origin "git@github.com:$Owner/$RepoName.git"
$ok = $false
for ($i = 1; $i -le 6; $i++) {
    Write-Host ("  第 $i 次尝试 push …")
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    git push -u origin main 2>&1 | ForEach-Object { Write-Host ("    " + $_) }
    $sw.Stop()
    if ($LASTEXITCODE -eq 0) { Write-Host ("  push 成功，用时 " + $sw.ElapsedMilliseconds + " ms"); $ok = $true; break }
    Start-Sleep -Seconds (3 * $i)
}

if (-not $ok) { Write-Host "  push 未成功：请在网络恢复后重试 git push -u origin main"; exit 1 }
Write-Host ("完成：" + $repo.html_url)
