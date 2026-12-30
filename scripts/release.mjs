// Run from the repository root. No signing secret is used by this verifier.
import { readFileSync as read, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const json = file => JSON.parse(read(file, 'utf8'));
const conf = json('src-tauri/tauri.conf.json');
const repo = '7amzalam/flashki';
const prefix = 'https://github.com/'+repo+'/releases/';
const version = conf.version;
const tag = 'v'+version;
const unpack = text => Buffer.from(text.trim(), 'base64').toString('utf8').trim().split(/\r?\n/);

export function checkConfig() {
  assert.match(version,/^\d+\.\d+\.\d+$/);
  for (const v of [json('package.json').version,json('package-lock.json').version,
    json('package-lock.json').packages[''].version,
    read('src-tauri/Cargo.toml','utf8').match(/^version = "([^"]+)"/m)?.[1],
    read('src-tauri/Cargo.lock','utf8').match(/name = "flashki"\s+version = "([^"]+)"/)?.[1]]) assert.equal(v,version);
  assert.equal(conf.identifier,'com.flashki.app');
  assert.equal(conf.bundle.createUpdaterArtifacts,true);
  assert.ok(conf.bundle.icon.includes('icons/icon.icns'));
  assert.ok(conf.bundle.macOS.hardenedRuntime);
  for(const name of ['icons/icon.icns',conf.bundle.macOS.entitlements,conf.bundle.macOS.infoPlist])
    assert.ok(statSync(join('src-tauri',name)).size>0);
  assert.deepEqual(conf.plugins.updater.endpoints,[prefix+'latest/download/latest.json']);
  const pk = Buffer.from(unpack(conf.plugins.updater.pubkey)[1], 'base64');
  assert.equal(pk.length,42);
  assert.equal(pk.subarray(2,10).toString('hex'),'eee724f3ff652cf3','Unexpected updater key ID');
  if(process.env.GITHUB_EVENT_NAME==='push'){
    assert.equal(process.env.GITHUB_REF,'refs/tags/'+tag);
    assert.equal(process.env.GITHUB_REPOSITORY,repo);
  }
  console.log('Verified identity, updater endpoint and versions for '+tag);
}

// Tauri wraps the standard minisign text in base64. Check the actual installer
// with Node's Ed25519 verifier before adding its unmodified signature to the feed.
export function checkSignature(bytes,signature,publicKey=conf.plugins.updater.pubkey){
  const pk=Buffer.from(unpack(publicKey)[1],'base64');
  const sig=Buffer.from(unpack(signature)[1],'base64');
  assert.equal(pk.length,42);assert.equal(sig.length,74);
  assert.ok(pk.subarray(2,10).equals(sig.subarray(2,10)),'Different updater signing key');
  const algo=sig.toString('ascii',0,2);
  assert.ok(algo==='Ed'||algo==='ED');
  const key=createPublicKey({format:'der',type:'spki',key:Buffer.concat([
    Buffer.from('302a300506032b6570032100','hex'),pk.subarray(10)
  ])});
  const message=algo==='ED'?createHash('blake2b512').update(bytes).digest():bytes;
  assert.ok(verify(null,message,key,sig.subarray(10)),'Invalid signature');
}

export function manifest(folder,publicKey,requireMac=false){
  const names=readdirSync(folder);
  function installer(ext){
    const files=names.filter(n=>n.endsWith(ext));
    assert.equal(files.length,1,'Expected one installer '+ext);
    const name=files[0];
    assert.match(name,/^[a-zA-Z0-9._-]+$/);
    const path=join(folder,name);
    const signature=read(path+'.sig','utf8').trim();
    checkSignature(read(path),signature,publicKey);
    return {signature,url:prefix+'download/'+tag+'/'+encodeURIComponent(name)};
  }
  const linux=installer('.AppImage'), nsis=installer('.exe'), msi=installer('.msi');
  const platforms={
    'linux-x86_64':linux,'linux-x86_64-appimage':linux,
    'windows-x86_64':nsis,'windows-x86_64-nsis':nsis,'windows-x86_64-msi':msi
  };
  if(requireMac||names.some(n=>/\.(?:dmg|app\.tar\.gz(?:\.sig)?)$/i.test(n))){
    const dmg='Flashki_'+version+'_universal.dmg';
    assert.deepEqual(names.filter(n=>n.endsWith('.dmg')),[dmg],'Expected one versioned universal DMG');
    assert.ok(statSync(join(folder,dmg)).size>0,'Empty DMG');
    const mac=installer('.app.tar.gz');
    for(const arch of ['aarch64','x86_64']){
      platforms['darwin-'+arch]=mac;
      platforms['darwin-'+arch+'-app']=mac;
    }
  }
  return {version,notes:version==='1.19.7'?'إيقاف تداخل أصوات البطاقات والجمل. ثبات البطاقة حتى التقييم، وأولوية للمستحق مع حصة يومية متوازنة وخلط الجديد. أضفنا مصدر الفعل ومفردات القصص اليدوية وإرشادات القراءة وحسّنّا التدريب ونقاط الضعف.':'Flashki '+version,pub_date:new Date().toISOString(),platforms};
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  checkConfig();
  const dir=process.argv[2];
  if(dir)writeFileSync(join(dir,'latest.json'),JSON.stringify(manifest(dir,undefined,process.env.REQUIRE_MACOS==='true'),null,2)+'\n');
}
