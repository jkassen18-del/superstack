#!/usr/bin/env bash
set -euo pipefail

action="${1:-}"

run_node_install() {
  if [[ -f pnpm-lock.yaml ]]; then
    corepack enable
    pnpm install --frozen-lockfile
  elif [[ -f yarn.lock ]]; then
    corepack enable
    if [[ "$(yarn --version | cut -d. -f1)" -ge 2 ]]; then
      yarn install --immutable
    else
      yarn install --frozen-lockfile
    fi
  elif [[ -f package-lock.json ]]; then
    npm ci
  else
    npm install
  fi
}

run_node_script() {
  local script="$1"
  if ! node -e "const p=require('./package.json'); process.exit(p.scripts?.['$script'] ? 0 : 1)"; then
    echo "package.json must define a $script script." >&2
    exit 1
  fi

  if [[ -f pnpm-lock.yaml ]]; then pnpm run "$script"
  elif [[ -f yarn.lock ]]; then yarn run "$script"
  else npm run "$script"
  fi
}

build_project() {
  if [[ -f package.json ]]; then
    run_node_install
    run_node_script build
  elif [[ -f pyproject.toml ]]; then
    python -m pip install --upgrade build
    python -m build
  elif [[ -f go.mod ]]; then
    go build ./...
  elif [[ -f Cargo.toml ]]; then
    cargo build --locked
  elif compgen -G '*.sln' >/dev/null || compgen -G '*.csproj' >/dev/null; then
    dotnet build --configuration Release
  else
    test -f AGENTS.md
    test -f PROJECT.md
    test -f .github/workflows/build.yml
    test -f .github/workflows/test.yml
  fi
}

test_project() {
  if [[ -f package.json ]]; then
    run_node_install
    run_node_script test
  elif [[ -f pyproject.toml || -f requirements.txt ]]; then
    [[ -f requirements.txt ]] && python -m pip install -r requirements.txt
    [[ -f pyproject.toml ]] && python -m pip install -e .
    python -m pip install pytest
    python -m pytest
  elif [[ -f go.mod ]]; then
    go test ./...
  elif [[ -f Cargo.toml ]]; then
    cargo test --locked
  elif compgen -G '*.sln' >/dev/null || compgen -G '*.csproj' >/dev/null; then
    dotnet test --configuration Release
  else
    bash -n .github/scripts/project-ci.sh
    test "$(find .github/workflows -maxdepth 1 -name '*.yml' | wc -l)" -eq 4
  fi
}

package_project() {
  mkdir -p dist
  tar --exclude='.git' --exclude='./dist' -czf dist/release.tar.gz .
  sha256sum dist/release.tar.gz > dist/release.tar.gz.sha256
}

deploy_project() {
  local environment="${DEPLOY_ENVIRONMENT:?DEPLOY_ENVIRONMENT is required}"
  local artifact="${RELEASE_ARTIFACT:?RELEASE_ARTIFACT is required}"
  local app_url="${APP_URL:?APP_URL must be configured on the GitHub Environment}"
  test -f "$artifact"
  mkdir -p .deployment
  tar -xzf "$artifact" -C .deployment

  if [[ -f scripts/deploy.sh ]]; then
    bash scripts/deploy.sh "$environment" "$artifact" "$app_url"
  elif [[ "${ALLOW_TEMPLATE_SMOKE_DEPLOY:-false}" == "true" ]]; then
    echo "Template smoke deployment completed for $environment at $app_url."
  else
    echo "scripts/deploy.sh is required. Set ALLOW_TEMPLATE_SMOKE_DEPLOY=true only while validating this template." >&2
    exit 1
  fi
}

case "$action" in
  build) build_project ;;
  test) test_project ;;
  package) package_project ;;
  deploy) deploy_project ;;
  *) echo "Usage: $0 {build|test|package|deploy}" >&2; exit 2 ;;
esac
