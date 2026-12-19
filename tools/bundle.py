"""Build a portable Bash distribution from the committed project tree."""
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
out = root / 'dist' / 'Milo.sh'
out.parent.mkdir(exist_ok=True)
paths = subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', 'HEAD'], cwd=root)
version = subprocess.check_output(['git', 'rev-parse', '--short', 'HEAD'], cwd=root).decode().strip()
with out.open('w', encoding='utf-8') as script:
    script.write('''#!/usr/bin/env bash
set -euo pipefail
umask 077
dest="$HOME/.local/opt/milo-VERSION"
if [[ ! -e "$dest" && ! -L "$dest" ]]; then
  mkdir -p "$HOME/.local/opt"
  stage=$(mktemp -d "$HOME/.local/opt/milo.XXXXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  mkdir -p "$stage/app/test" "$stage/search"
  chmod 755 "$stage/search"
'''.replace('VERSION', version))
    for name in paths.decode().splitlines():
        if name.startswith(('tools/', '.github/', 'docs/')) or name == '.gitignore':
            continue
        data = subprocess.check_output(['git', 'show', 'HEAD:' + name], cwd=root).decode()
        assert 'MILO_SOURCE_END' not in data
        script.write(f"""  cat > "$stage/{name}" <<'MILO_SOURCE_END'
{data.rstrip(chr(10))}
MILO_SOURCE_END
""")
    script.write('''  chmod 644 "$stage/search/"*
  mv "$stage" "$dest"
  trap - EXIT
fi
[[ ! -L "$dest" && -f "$dest/milo.sh" ]] || exit 1
exec bash "$dest/milo.sh" "$@"
''')
out.chmod(0o755)
print(out)
