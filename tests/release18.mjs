import { checkConfig,manifest } from '../scripts/release.mjs';
import { generateKeyPairSync,sign,createHash } from 'node:crypto';
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
checkConfig();
const {publicKey, privateKey}=generateKeyPairSync('ed25519');
const dir=mkdtempSync(join(tmpdir(),'flashki-release-'));
const pack=payload=>Buffer.from('untrusted comment: synthetic test\n'+payload.toString('base64')+'\n').toString('base64');
const pk=pack(Buffer.concat([Buffer.from('Ed12345678'),publicKey.export({format:'der',type:'spki'}).subarray(-32)]));
try {
  function create(name){
    const b=Buffer.from('sample '+name),algo=name==='test.exe'?'Ed':'ED';
    const message=algo==='ED'?createHash('blake2b512').update(b).digest():b;
    writeFileSync(join(dir,name),b);
    writeFileSync(join(dir,name+'.sig'),pack(Buffer.concat([Buffer.from(algo+'12345678'),sign(null,message,privateKey)])));
  }
  for(const f of ['test.AppImage','test.exe','test.msi'])create(f);
  const m=manifest(dir,pk);
  assert.equal(m.platforms['darwin-aarch64'],undefined);
  assert.throws(()=>manifest(dir,pk,true),/universal DMG/);
  const dmg=join(dir,'Flashki_'+m.version+'_universal.dmg');
  writeFileSync(dmg,'test disk image');
  assert.throws(()=>manifest(dir,pk),/app.tar.gz/);
  create('Flashki.app.tar.gz');
  const mac=manifest(dir,pk,true);
  assert.ok(mac.platforms['darwin-aarch64'].url.endsWith('Flashki.app.tar.gz'));
  assert.deepEqual(mac.platforms['darwin-x86_64'],mac.platforms['darwin-aarch64']);
  writeFileSync(join(dir,'Flashki.app.tar.gz'),'unexpected contents');
  assert.throws(()=>manifest(dir,pk,true),/Invalid signature/);
  create('Flashki.app.tar.gz');
  console.log('PASS Mac optional, missing disk or updater blocked, universal feed, invalid signature rejected');
  assert.ok(m.platforms['windows-x86_64'].url.endsWith('test.exe'));
  assert.ok(m.platforms['linux-x86_64'].url.endsWith('test.AppImage'));
  assert.throws(()=>manifest(dir),/Different updater/);
  writeFileSync(join(dir,'test.msi'),'modified installer');
  assert.throws(()=>manifest(dir,pk),/Invalid signature/);
  rmSync(join(dir,'test.msi.sig'));
  assert.throws(()=>manifest(dir,pk),/ENOENT/);
  console.log('PASS synthetic signatures, combined update feed, wrong key, changed installer and missing signature');
}finally{rmSync(dir,{recursive:true,force:true})}
