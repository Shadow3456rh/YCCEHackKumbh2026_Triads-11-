param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("setup", "dev-api", "dev-web", "lint", "test", "build", "validate-compose")]
    [string]$Task
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$VenvPython = Join-Path $RepoRoot "services\api\.venv\Scripts\python.exe"
$VenvRuff = Join-Path $RepoRoot "services\api\.venv\Scripts\ruff.exe"
$VenvPytest = Join-Path $RepoRoot "services\api\.venv\Scripts\pytest.exe"
$VenvUvicorn = Join-Path $RepoRoot "services\api\.venv\Scripts\uvicorn.exe"

switch ($Task) {
    "setup" {
        py -3.11 -m venv (Join-Path $RepoRoot "services\api\.venv")
        & $VenvPython -m pip install --upgrade pip
        & $VenvPython -m pip install -e (Join-Path $RepoRoot "services\api[dev]")
        npm install --prefix (Join-Path $RepoRoot "apps\web")
    }
    "dev-api" {
        Push-Location (Join-Path $RepoRoot "services\api")
        try {
            & $VenvUvicorn app.main:app --reload --host 127.0.0.1 --port 8000
        }
        finally {
            Pop-Location
        }
    }
    "dev-web" {
        npm --prefix (Join-Path $RepoRoot "apps\web") run dev
    }
    "lint" {
        & $VenvRuff check (Join-Path $RepoRoot "services\api")
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        npm --prefix (Join-Path $RepoRoot "apps\web") run typecheck
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        npm --prefix (Join-Path $RepoRoot "apps\web") run lint
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    "test" {
        & $VenvPytest (Join-Path $RepoRoot "services\api\tests\unit") -v
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        npm --prefix (Join-Path $RepoRoot "apps\web") run test
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    "build" {
        npm --prefix (Join-Path $RepoRoot "apps\web") run build
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    "validate-compose" {
        & $VenvPython -c "import yaml, pathlib; data = yaml.safe_load(pathlib.Path('docker-compose.yml').read_text(encoding='utf-8')); assert 'services' in data and {'api', 'web'} <= set(data['services']); print('docker-compose.yml YAML valid:', list(data['services'].keys()))"
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
}
