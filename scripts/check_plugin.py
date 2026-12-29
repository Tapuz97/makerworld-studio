"""Check the package and optionally smoke-test a clean, production-only copy."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

from refresh_deps import MANIFESTS, PACKAGES, read, release, require

SKILLS = {'makerworld-covers','makerworld-listing','makerworld-publish_wf','makerworld-release',
          'makerworld-scad','makerworld-setup','makerworld-studio','upload-makerworld-release'}


def check():
    plugin = read('plugin.json')
    version = plugin['version']
    release(version)
    for file in MANIFESTS:
        manifest = read(file)
        require(manifest['version']==version and manifest['description']==plugin['description'],file)
        require(manifest['name']==('makerworld-local' if file=='package.json' else 'makerworld'),file)
    settings = plugin['extensions']['com.openai']
    codex = read('.codex-plugin/plugin.json')
    require(all(codex[k]==v for k,v in settings.items()), 'Codex settings')
    require(Path(settings['onboardingSkill']).is_file() and settings['requires_local_executor'], 'Setup')
    require(codex['skills']=='./skills/' and codex['mcpServers']=='./.mcp.json', 'Codex paths')
    require({p.parent.name for p in Path('skills').glob('*/SKILL.md')}==SKILLS,'Skill inventory')
    for name in SKILLS:
        skill = Path('skills',name,'SKILL.md').read_text(encoding='utf8')
        start, header, body = skill.split('---',2)
        require(not start and f'name: {name}\n' in header and 'description: ' in header and body.strip(),name)
    for file,root in [('mcp.json','.'),('.mcp.json','.'),
                      ('.claude-plugin/plugin.json','${CLAUDE_PLUGIN_ROOT}'),
                      ('.cursor-plugin/plugin.json','${CURSOR_PLUGIN_ROOT}'),
                      ('gemini-extension.json','${extensionPath}')]:
        config = read(file)['mcpServers']
        require(set(config)=={'makerworld'},file)
        server = config['makerworld']
        require(server.get('type','stdio')=='stdio' and server['command']=='node',file)
        require(server['args']==[root+'/src/server.mjs'],file)
        if root=='.':
            require(server['cwd']=='./',file)
    app = read('package.json')
    lock = read('package-lock.json')
    entries = lock['packages']
    require(lock['version']==entries['']['version']==version,'Lockfile version')
    require(app['engines']==entries['']['engines']=={'node':'>=22'}, 'Node compatibility')
    for key in ('dependencies','devDependencies'):
        require(app[key]==entries[''][key], key)
    pins = app['dependencies'] | app['devDependencies']
    require(set(pins)==set(PACKAGES),'Package list')
    for name,pin in pins.items():
        entry = entries['node_modules/'+name]
        require(entry['version']==pin and entry['license']==PACKAGES[name][1], name)
    require(entries['node_modules/@playwright/mcp']['dependencies']['playwright']==pins['playwright'],
            'Playwright must match its MCP server')
    for name,entry in entries.items():
        if name:
            require(entry['resolved'].startswith('https://registry.npmjs.org/'),name)
            require(re.fullmatch(r'sha512-[a-zA-Z0-9+/]{86}==',entry['integrity']),name)
    require("version: '"+version+"'" in Path('src/server.mjs').read_text(encoding='utf8'),'MCP version')
    require("PLAYWRIGHT_MCP_VERSION = '"+pins['@playwright/mcp']+"'" in
            Path('src/playwright-extension.mjs').read_text(encoding='utf8'),'Browser adapter version')
    print('Validated MakerWorld Studio',version,flush=True)


def smoke():
    # Explicit paths keep runtime state and local fixtures out of the package.
    selected = [*MANIFESTS,'mcp.json','.mcp.json','package-lock.json','README.md']
    tracked = subprocess.check_output(['git','ls-files','-z','src','agents','skills','scripts','assets']).decode()
    selected += [f for f in tracked.split('\0') if f]
    with tempfile.TemporaryDirectory() as temp:
        archive = Path(temp)/'plugin.zip'
        unpacked = Path(temp)/'plugin'
        with ZipFile(archive,'w') as z:
            for name in selected:
                require(not Path(name).is_symlink() and Path(name).resolve().is_relative_to(Path.cwd()),name)
                z.write(name)
        with ZipFile(archive) as z:
            require(z.testzip() is None,'Damaged package')
            z.extractall(unpacked)
        for key in ('logo','composerIcon'):
            require((unpacked/read('.codex-plugin/plugin.json')['interface'][key]).is_file(), key)
        subprocess.run([shutil.which('npm'),'ci','--omit=dev','--ignore-scripts','--engine-strict',
                        '--no-fund','--no-audit'],cwd=unpacked,check=True)
        # Inject the smoke test separately. It calls connectionStatus with connect=false.
        (unpacked/'tests').mkdir()
        shutil.copy('tests/mcp.test.mjs',unpacked/'tests')
        subprocess.run(['node','--test','tests/mcp.test.mjs'],cwd=unpacked,check=True)


if __name__=='__main__':
    check()
    if '--smoke' in sys.argv:
        smoke()
