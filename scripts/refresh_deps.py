"""Check direct dependency metadata and update exact pins as one tested set."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import shutil
import subprocess
import urllib.request

PACKAGES = {
    '@modelcontextprotocol/sdk': ('git+https://github.com/modelcontextprotocol/typescript-sdk.git', 'MIT'),
    '@playwright/mcp': ('git+https://github.com/microsoft/playwright-mcp.git', 'Apache-2.0'),
    'playwright': ('git+https://github.com/microsoft/playwright.git', 'Apache-2.0'),
    'image-size': ('https://codeberg.org/image-size/image-size.git', 'MIT'),
    'zod': ('git+https://github.com/colinhacks/zod.git', 'MIT'),
}
MANIFESTS = ('plugin.json', '.codex-plugin/plugin.json', '.claude-plugin/plugin.json',
             '.cursor-plugin/plugin.json', 'gemini-extension.json', 'package.json')
PILLOW = Path('scripts/requirements-ci.txt')


def read(path):
    return json.loads(Path(path).read_text(encoding='utf8'))


def save(path, data):
    Path(path).write_bytes((json.dumps(data, indent=2, ensure_ascii=False)+'\n').encode())


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def release(text):
    require(re.fullmatch(r'\d+\.\d+\.\d+', text), text)
    return tuple(map(int, text.split('.')))


def fetch(url):
    with urllib.request.urlopen(url, timeout=45) as response:
        return json.load(response)


def npm(name, requested='latest'):
    url = 'https://registry.npmjs.org/'+name.replace('/', '%2F')+'/'+requested
    data = fetch(url)
    require(data['name']==name and not data.get('deprecated'), name)
    require((data['repository']['url'],data['license'])==PACKAGES[name], 'Review metadata: '+name)
    require(requested in ('latest',data['version']), name)
    require(re.fullmatch(r'sha512-[a-zA-Z0-9+/]{86}==',data['dist']['integrity']), name)
    return data


def compatible(name, old, new):
    current, target = release(old), release(new)
    if target < current:
        raise ValueError('Unexpected downgrade: '+name)
    if target[:1 if current[0] else 2] != current[:1 if current[0] else 2]:
        print(f'::warning::Review new release line of {name} {new}, keeping {old}.')
        return False
    return True


def replace(name, before, after):
    path = Path(name)
    content = path.read_text(encoding='utf8')
    require(content.count(before)==1, 'Review version reference in '+name)
    path.write_bytes(content.replace(before,after).encode())


def main():
    app = read('package.json')
    deps = app['dependencies']
    require(set(deps)==set(PACKAGES)-{'playwright'}, 'Review new dependencies')
    require(set(app['devDependencies'])=={'playwright'}, 'Review dev dependencies')
    with ThreadPoolExecutor(5) as pool:
        selected = dict(zip(deps,pool.map(npm,deps)))
    for name, previous in deps.items():
        if not compatible(name,previous,selected[name]['version']):
            selected[name] = npm(name,previous)
    # The MCP package pins a specific Playwright build, sometimes a dated alpha.
    # Test with that same exact build so the browser fixtures cover the runtime.
    paired = selected['@playwright/mcp']['dependencies']['playwright']
    require(re.fullmatch(r'\d+\.\d+\.\d+(-alpha-\d{4}-\d{2}-\d{2})?',paired), paired)
    selected['playwright'] = npm('playwright', paired)
    pillow = fetch('https://pypi.org/pypi/Pillow/json')['info']
    require(pillow['name'].lower()=='pillow' and not pillow.get('yanked'), 'Pillow metadata')
    old_pillow = PILLOW.read_text().strip().removeprefix('Pillow==')
    if compatible('Pillow',old_pillow,pillow['version']) and pillow['version']!=old_pillow:
        PILLOW.write_bytes(f"Pillow=={pillow['version']}\n".encode())
        print('Pillow test dependency',old_pillow,'->',pillow['version'])
    previous = deps | app['devDependencies']
    changes = {k:v['version'] for k,v in selected.items() if v['version']!=previous[k]}
    if changes:
        major, minor, patch = release(app['version'])
        new_version = f'{major}.{minor}.{patch+1}'
        for path in MANIFESTS:
            data = read(path)
            require(data['version']==app['version'], path)
            data['version'] = new_version
            if path=='package.json':
                for key,pin in changes.items():
                    print(key, previous[key], '->', pin)
                    data['dependencies' if key in deps else 'devDependencies'][key] = pin
            save(path,data)
        replace('src/server.mjs', "version: '"+app['version']+"'", "version: '"+new_version+"'")
        if '@playwright/mcp' in changes:
            replace('src/playwright-extension.mjs',
                    "PLAYWRIGHT_MCP_VERSION = '"+deps['@playwright/mcp']+"'",
                    "PLAYWRIGHT_MCP_VERSION = '"+changes['@playwright/mcp']+"'")
        subprocess.run([shutil.which('npm'),'install','--package-lock-only','--engine-strict',
                        '--ignore-scripts','--no-audit','--no-fund'], check=True)
    locked = read('package-lock.json')['packages']
    for name, data in selected.items():
        entry = locked['node_modules/'+name]
        require(entry['version']==data['version'] and entry['integrity']==data['dist']['integrity'],
                'Unverified registry pin: '+name)
    print('Verified registry pins for',read('plugin.json')['version'])


if __name__ == '__main__':
    main()
