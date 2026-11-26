# Loads the repository-root .env file into the current PowerShell process.
# Run from the repository root:  .\infrastructure\load-env.ps1
#
# - Variables already defined in this process are kept, not overwritten.
# - Only variable names are printed, never values.
# - Values are read literally: no ${VAR} expansion and no multi-line values.
#   Docker Compose does expand "$" outside single quotes, so avoid "$" in values.

$ErrorActionPreference = 'Stop'

$envFile = Join-Path (Split-Path -Parent $PSScriptRoot) '.env'

if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
    throw "No .env file at $envFile. Copy .env.example to .env and set your values."
}

$loaded = @()
$skipped = @()
$lineNumber = 0

foreach ($rawLine in Get-Content -LiteralPath $envFile -Encoding UTF8) {
    $lineNumber++
    $line = $rawLine.Trim()

    if ($line -eq '' -or $line.StartsWith('#')) { continue }

    # Split at the first "=" only, so values may contain "=".
    $parts = $line -split '=', 2
    $name = $parts[0].Trim() -replace '^export\s+', ''

    if ($parts.Count -ne 2 -or $name -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') {
        # The line content is not echoed because it may contain a secret.
        Write-Warning "Skipped malformed line $lineNumber in .env"
        continue
    }

    $value = $parts[1].Trim()

    if ($value -match '^"([^"]*)"(\s+#.*)?$' -or $value -match "^'([^']*)'(\s+#.*)?$") {
        # Quoted: use the content between the quotes.
        $value = $Matches[1]
    }
    else {
        # Unquoted: " #" starts an inline comment, as in Docker Compose.
        $value = ($value -replace '\s+#.*$', '')
    }

    if (Test-Path -LiteralPath "Env:$name") {
        $skipped += $name
        continue
    }

    [Environment]::SetEnvironmentVariable($name, $value, 'Process')
    $loaded += $name
}

if ($loaded.Count -gt 0) {
    Write-Host "Loaded from .env: $($loaded -join ', ')"
}
else {
    Write-Host 'No new variables loaded from .env.'
}

if ($skipped.Count -gt 0) {
    Write-Host "Already defined in this session (left unchanged): $($skipped -join ', ')"
}
