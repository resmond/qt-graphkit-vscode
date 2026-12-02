#!/usr/bin/env bash
# Install what building qt-graphkit-vscode needs: Node.js (20 or later) and npm.
# Everything else (TypeScript, esbuild, the VS Code types, vsce) comes from npm into
# node_modules/ with `npm install`, so nothing else is installed system-wide.
# Debian / Ubuntu. Needs sudo for apt.
set -euo pipefail

if command -v node >/dev/null && command -v npm >/dev/null; then
    echo "already installed: node $(node --version), npm $(npm --version)"
else
    sudo apt-get update
    sudo apt-get install -y nodejs npm
fi

major=$(node --version | sed -E 's/^v([0-9]+).*/\1/')
if [ "$major" -lt 20 ]; then
    echo "node $(node --version) is too old: the extension tooling needs 20 or later" >&2
    exit 1
fi
echo "node $(node --version), npm $(npm --version): ready"
echo "next: cd to this repository and run: npm install && npm run check && npm run build"
