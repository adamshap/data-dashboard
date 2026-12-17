// The public site is built on GitHub-hosted Ubuntu. No private Git checkout,
// long-lived repository token, or download service is needed during a release.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const dir = path.join(root, '.github', 'build-inputs');
const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));
const itemName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
function requireSafe(ok, message) {
  if (!ok) throw new Error(message);
}
function input(name) {
  const parts = name.split('/');
  requireSafe(parts[0]==='automation' && parts.length<=3 && parts.length>=2 &&
    (parts.length===2 || parts[1]==='tests') && parts.every(p=>itemName.test(p)), 'Invalid input path');
  let file = root;
  for (const part of parts) {
    file = path.join(file,part);
    requireSafe(!fs.lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink(), 'Symlink in build input path');
  }
  return file;
}
function getKey() {
  let encoded = process.env.ECONHEATMAP_BUILD_KEY;
  if (!encoded && !process.env.CI && process.platform==='win32') {
    // Owner's local copy is protected by Windows DPAPI, outside the checkout.
    encoded=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; "+
      "$file=Join-Path $env:LOCALAPPDATA 'EconHeatmap\\dashboard-v1.dpapi'; "+
      "[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file),$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser))"
    ],{encoding:'utf8',windowsHide:true}).trim();
  }
  const key = Buffer.from((encoded||'').trim(),'base64');
  requireSafe(key.length===32,'A trusted EconHeatmap build key is required');
  return key;
}
const key = getKey();
function blob(name) {
  requireSafe(itemName.test(name),'Invalid encrypted build input');
  return path.join(dir,name+'.enc');
}
function aad(name) { return Buffer.from('econheatmap/v1/'+name); }
function open(name,file=blob(name)) {
  const b = fs.readFileSync(file);
  const cipher = crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
  cipher.setAAD(aad(name));
  cipher.setAuthTag(b.subarray(12,28));
  const data = Buffer.concat([cipher.update(b.subarray(28)),cipher.final()]);
  return zlib.gunzipSync(data,{maxOutputLength:64*1024*1024});
}
function seal(name, bytes, file=blob(name)) {
  if (fs.existsSync(file) && open(name,file).equals(bytes)) return;
  const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(aad(name));
  const data=Buffer.concat([cipher.update(zlib.gzipSync(bytes)),cipher.final()]);
  fs.writeFileSync(file+'.tmp',Buffer.concat([iv,cipher.getAuthTag(),data]),{flag:'wx'});
  fs.renameSync(file+'.tmp',file);
  requireSafe(open(name,file).equals(bytes),'Build input did not round-trip');
}
function readAll() {
  const files = new Map();
  const source=JSON.parse(open('source').toString());
  requireSafe(source.commit===index.commit && /^[a-f0-9]{40}$/.test(source.commit),'Private revision mismatch');
  for (const [name,value] of Object.entries(source.files)) files.set(input(name),Buffer.from(value,'base64'));
  for (const name of index.state) files.set(input('automation/'+name),open(name));
  return files;
}
function restore(checkOnly) {
  const files=readAll();
  // Verify every input before writing anything. Refuse to overwrite local edits.
  for (const [p,bytes] of files) {
    if (checkOnly || fs.existsSync(p)) requireSafe(fs.readFileSync(p).equals(bytes),'Different local input: '+path.relative(root,p));
  }
  for (const [p,bytes] of files) {
    if (!fs.existsSync(p)) {
      fs.mkdirSync(path.dirname(p),{recursive:true});
      fs.writeFileSync(p,bytes,{flag:'wx',mode:0o600});
    }
  }
  console.log((checkOnly?'Verified ':'Restored ')+files.size+' protected dashboard inputs');
}
function release(repo, previewOnly=false) {
  requireSafe(!process.env.CI && repo,'Source releases must be created by a maintainer');
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{maxBuffer:32*1024*1024});
  const commit=git('rev-parse','HEAD').toString().trim();
  const remote=git('remote','get-url','origin').toString().trim();
  requireSafe(/github\.com[/:]adamshap\/econheatmap-models(?:\.git)?$/.test(remote),'Check the private repository');
  requireSafe(git('ls-remote','origin','refs/heads/main').toString().split(/\s/)[0]===commit,'Push and verify the private source first');
  requireSafe(!git('status','--porcelain','--','automation').length,'Private inputs must be committed');
  const files={};
  for (const name of git('ls-tree','-r','--name-only',commit,'--','automation').toString().trim().split('\n')) {
    input(name);
    requireSafe(!index.state.includes(path.basename(name)), 'Mutable inputs cannot be in source');
    files[name]=git('show',commit+':'+name).toString('base64');
  }
  requireSafe(files['automation/package_site.py'],'Missing site builder');
  // Run the same forecast checks as Pages before changing either pinned file.
  // Keep mutable state out of the source bundle. Nothing private goes on argv.
  const inputs={...files};
  for (const name of index.state) inputs['automation/'+name]=open(name).toString('base64');
  const env={...process.env};
  delete env.ECONHEATMAP_BUILD_KEY;
  execFileSync('python',['-I','tools/check_model_release.py'],{
    cwd:root,env,windowsHide:true,stdio:['pipe','inherit','inherit'],input:JSON.stringify(inputs)
  });
  if (previewOnly) return;
  seal('source',Buffer.from(JSON.stringify({commit,files})));
  index.commit=commit;
  fs.writeFileSync(path.join(dir,'index.json'),JSON.stringify(index,null,2)+'\n');
}
function saveState(names) {
  requireSafe(names.length>0,'Supply state paths');
  for (const name of names) {
    requireSafe(index.state.includes(name),'Unexpected state path');
    const bytes=fs.readFileSync(input('automation/'+name));
    requireSafe(bytes.length>0,'Empty state');
    if(name.endsWith('.json')) JSON.parse(bytes.toString());
    seal(name,bytes);
  }
}
// Keep manual model diagnostics out of public Actions artifacts and logs.
function report(name, file) {
  const paths = {labor:'labor-barometers',inflation:'inflation-model-audit'};
  requireSafe(Object.hasOwn(paths,name),'Unknown report');
  const scratch=path.join(root,'scratch');
  if (file) {
    const byName=JSON.parse(open('report-'+name,file));
    const destination=path.join(scratch,'opened-'+name);
    fs.mkdirSync(destination,{recursive:true});
    for (const [p,value] of Object.entries(byName)) {
      requireSafe(/^[a-zA-Z0-9_.\/-]+\.json$/.test(p) && !p.includes('..') && !p.startsWith('/'),'Invalid report path');
      fs.mkdirSync(path.dirname(path.join(destination,p)),{recursive:true});
      fs.writeFileSync(path.join(destination,p),Buffer.from(value,'base64'),{flag:'wx',mode:0o600});
    }
    return;
  }
  const base=path.join(scratch,paths[name]);
  const files={};
  for (const p of fs.readdirSync(base,{recursive:true})) {
    if (p.endsWith('.json')) files[p.split(path.sep).join('/')]=fs.readFileSync(path.join(base,p)).toString('base64');
  }
  requireSafe(Object.keys(files).length,'No diagnostic report');
  seal('report-'+name,Buffer.from(JSON.stringify(files)),path.join(scratch,name+'.enc'));
}
function audit() {
  const files=readAll();
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim().split('\n');
  const tracked=new Set(git('ls-files','--','automation'));
  for(const p of files.keys()) {
    const relative=path.relative(root,p).split(path.sep).join('/');
    requireSafe(!tracked.has(relative),'Private build input tracked in public Git: '+relative);
  }
  const published=path.join(root,'_site');
  for(const p of ['automation','.git','.github','tools']) requireSafe(!fs.existsSync(path.join(published,p)),'Private directory in site');
  if (fs.existsSync(published)) {
    for (const name of fs.readdirSync(published,{recursive:true})) {
      requireSafe(!/\.(?:py|pyc|enc|pem|dpapi)$/i.test(name),'Private build file in site');
    }
  }
  console.log('Public checkout and site passed the private input check');
}
const [cmd,...args]=process.argv.slice(2);
switch(cmd) {
  case 'restore': restore(false);break;
  case 'verify': restore(true);break;
  case 'report': report(args[0],args[1]);break;
  case 'audit': audit();break;
  case 'check-release': release(args[0],true);break;
  case 'release': release(args[0]);break;
  case 'save': saveState(args);break;
  default: throw new Error('Use restore, verify, audit, check-release, release, report or save');
}
