// SPDX-License-Identifier: AGPL-3.0-only
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,copyFileSync,cpSync,readFileSync,writeFileSync,existsSync,rmSync,realpathSync} from 'node:fs';
import {resolve,join,dirname,basename} from 'node:path';
const root=resolve(import.meta.dirname,'..');
const version=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version;
const minimumMacOS=process.env.GOURGEN_MIN_MACOS||'27.0';
const distribution=process.env.GOURGEN_DIST?resolve(process.env.GOURGEN_DIST):join(root,'dist');
if(process.platform!=='darwin')throw new Error('This release script builds the macOS application.');
const python=process.env.GOURGEN_PYTHON?resolve(process.env.GOURGEN_PYTHON):join(root,'.venv','bin','python');
if(!existsSync(python))throw new Error('Set up .venv using the README before building.');
const cairoBinary=process.env.GOURGEN_CAIRO?resolve(process.env.GOURGEN_CAIRO):'/opt/homebrew/lib/libcairo.2.dylib';
const cairoPrefix=dirname(dirname(realpathSync(cairoBinary)));
const pythonLicense=execFileSync(python,['-c','import sysconfig; print(sysconfig.get_path("stdlib"))'],{encoding:'utf8'}).trim()+'/LICENSE.txt';
const buildRoot=process.env.GOURGEN_BUILD_ROOT?resolve(process.env.GOURGEN_BUILD_ROOT):join(root,'tmp');
// Freeze source before packaging so ongoing development cannot mismatch the
// application binary and the corresponding source shipped beside it.
mkdirSync(buildRoot,{recursive:true});
const snapshot=mkdtempSync(join(buildRoot,'source-build-'));
const directories=['src','public','scripts','tests','docs','.github'];
const files=['index.html','server.py','desktop.py','pdf_engine.py','requirements.txt','LICENSE','README.md','package.json','.gitignore','.gitattributes'];
const includeSource=path=>!['WORKLOG.md','__pycache__','.DS_Store'].includes(basename(path))&&!path.endsWith('.pyc');
for(const name of directories)cpSync(join(root,name),join(snapshot,name),{recursive:true,filter:includeSource});
for(const name of files)copyFileSync(join(root,name),join(snapshot,name));
const args=['-m','PyInstaller','--noconfirm','--clean','--windowed','--name','Gourgen',
  '--osx-bundle-identifier','org.gourgen.poster-studio','--distpath',distribution,
  '--workpath',join(buildRoot,'build'),'--specpath',buildRoot,
  // pywebview's platform hook supplies the bridge scripts for this Mac build.
  '--copy-metadata','pywebview','--copy-metadata','Pillow','--copy-metadata','PyInstaller',
  '--collect-all','pymupdf','--collect-all','fontTools',
  '--collect-all','cairosvg','--collect-all','cairocffi',
  '--add-binary',`${cairoBinary}:.`,
  '--hidden-import','PIL.TiffImagePlugin','--hidden-import','PIL.PngImagePlugin',
  '--exclude-module','matplotlib','--exclude-module','pandas','--exclude-module','numpy',
  '--exclude-module','scipy','--exclude-module','PyQt5','--exclude-module','PyQt6',
  '--exclude-module','PySide6','--exclude-module','tkinter'];
for(const name of ['index.html','src','public','LICENSE','README.md'])args.push('--add-data',`${join(snapshot,name)}:${name.includes('.')?'.':name}`);
args.push('--add-data',`${pythonLicense}:licenses/CPython`);
for(const name of ['COPYING','COPYING-LGPL-2.1','COPYING-MPL-1.1']){
  args.push('--add-data',`${join(cairoPrefix,name)}:licenses/Cairo`);
}
if(process.env.GOURGEN_NOTICES){
  args.push('--add-data',`${resolve(process.env.GOURGEN_NOTICES)}:THIRD-PARTY-LICENSES`);
}
if(process.env.GOURGEN_CODESIGN_IDENTITY){
  args.push('--codesign-identity',process.env.GOURGEN_CODESIGN_IDENTITY);
}
if(existsSync(join(snapshot,'public','Gourgen.icns')))args.push('--icon',join(snapshot,'public','Gourgen.icns'));
args.push(join(snapshot,'desktop.py'));
execFileSync(python,args,{cwd:root,stdio:'inherit',env:{...process.env,PYINSTALLER_CONFIG_DIR:join(buildRoot,'pyinstaller-cache'),DYLD_FALLBACK_LIBRARY_PATH:'/opt/homebrew/lib:/usr/local/lib'}});
const app=join(distribution,'Gourgen.app');
execFileSync(python,['-c',`
import pathlib
import plistlib
import sys

path = pathlib.Path(sys.argv[1])
metadata = plistlib.loads(path.read_bytes())
metadata.update(
    CFBundleName='Gourgen',
    CFBundleDisplayName='Gourgen',
    CFBundleShortVersionString=sys.argv[2],
    CFBundleVersion=sys.argv[2],
    LSMinimumSystemVersion=sys.argv[3],
)
path.write_bytes(plistlib.dumps(metadata))
`,join(app,'Contents','Info.plist'),version,minimumMacOS]);
const identity=process.env.GOURGEN_CODESIGN_IDENTITY;
const signingArgs=['--force','--sign',identity||'-','--preserve-metadata=entitlements'];
if(identity)signingArgs.push('--options','runtime','--timestamp');
else signingArgs.push('--timestamp=none');
// Metadata is sealed by the outer signature. Preserve the nested signatures
// created by PyInstaller and seal the updated application bundle.
execFileSync('/usr/bin/codesign',[...signingArgs,app],{stdio:'inherit'});
execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',app],{stdio:'inherit'});
const source=join(distribution,'source');mkdirSync(source,{recursive:true});
for(const name of directories)cpSync(join(snapshot,name),join(source,name),{recursive:true});
for(const name of files)copyFileSync(join(snapshot,name),join(source,name));
// Internal session notes can contain private document names and local paths.
// They remain in the workspace and are excluded from distributable source.
rmSync(join(source,'docs','WORKLOG.md'),{force:true});
writeFileSync(join(distribution,'INSTALL.txt'),`Gourgen ${version} for macOS ${minimumMacOS} or later\n\nDrag Gourgen.app to Applications, or run it from this folder.\nSigning: ${identity?'Developer ID signature. Apple notarization follows packaging.':'Ad hoc development signature for local testing.'}\nSee LICENSE and the matching source archive on the release page.\n\nGourgen.app includes its runtime libraries.\n`);
console.log('Built '+join(distribution,'Gourgen.app'));
