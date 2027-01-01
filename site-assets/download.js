'use strict';
{
  const section = document.querySelector('#downloads');
  const controls = section.querySelector('.platforms');
  const buttons = [...controls.querySelectorAll('button')];
  const list = section.querySelector('#downloadAssets');
  const status = section.querySelector('#releaseMeta');
  const retry = section.querySelector('#retryRelease');
  const preview = section.querySelector('#macPreview');
  const order = {
    windows: ['exe', 'msi'],
    linux: ['deb', 'appimage', 'rpm'],
    android: ['apk'],
    macos: ['dmg']
  };
  let latestRelease, androidVersion;
  let platform = 'windows';

  function isValidInstallerAsset(asset) {
    if(!asset||asset.state!=='uploaded'||!Number.isSafeInteger(asset.size)||asset.size<=0)return false;
    const tag=latestRelease.tag_name, n=asset.name, version=tag.replace(/^v/,'');
    if(typeof n!=='string'||!/^[a-z0-9._-]+$/i.test(n)||!/[.](exe|msi|deb|appimage|rpm|dmg|apk)$/i.test(n))return false;
    if(!asset.browser_download_url||typeof asset.browser_download_url!=='string')return false;
    if(/[.](dmg)$/i.test(n)&&!['Flashki_'+version+'_universal.dmg','Flashki_'+version+'_universal_preview.dmg'].includes(n))return false;
    if(!/\.apk$/i.test(n)&&/(arm|aarch|i[3-6]86|ia32|win32|x86(?![_-]64))/i.test(n))return false;
    const inName=n.match(/\d+\.\d+\.\d+/);
    if(inName&&inName[0]!==version)return false;
    try{
      const u=new URL(asset.browser_download_url);
      return u.origin==='https://github.com'&&!u.username&&!u.password&&!u.search&&!u.hash&&
        u.href==='https://github.com/7amzalam/flashki/releases/download/'+tag+'/'+n&&u.href===asset.browser_download_url;
    }catch(_){return false}
  }

  function detectPlatform() {
    const ua = (navigator.userAgent || '').toLowerCase();
    const platform = (navigator.platform || '').toLowerCase();

    if (/android/i.test(ua)) return 'android';
    if (/iphone|ipad|ipod/i.test(ua) || (platform==='macintel'&&navigator.maxTouchPoints>1)) return 'ios';
    if (/mac/i.test(platform) || /macintosh|mac os x/i.test(ua)) return 'macos';
    if (/win/i.test(platform) || /windows/i.test(ua)) return 'windows';
    if (/linux|x11/i.test(platform) || /linux/i.test(ua)) return 'linux';
    return 'unknown';
  }


  function render() {
    buttons.forEach(button => button.setAttribute('aria-pressed', button.dataset.platform === platform));
    list.replaceChildren();
    preview.hidden = true;
    if (platform === 'android' && androidVersion) {
      const current = latestRelease?.tag_name.replace(/^v/, '');
      const delta = current && androidVersion.split('.').map((part,i)=>Number(part)-Number(current.split('.')[i])).find(Boolean);
      if (!current || delta > 0) {
        const name = 'flashki-android-v' + androidVersion + '.apk';
        const link = document.createElement('a');
        link.href = 'https://github.com/7amzalam/flashki/releases/download/android-v' + androidVersion + '/' + name;
        link.textContent = name;
        link.dir = 'ltr';
        list.append(link);
        status.textContent = 'v' + androidVersion;
        return;
      }
    }
    if (!latestRelease) return;
    const valid = latestRelease.assets.filter(isValidInstallerAsset);
    for (const extension of order[platform]) {
      for (const asset of valid.filter(asset => asset.name.toLowerCase().endsWith('.' + extension))) {
        const link = document.createElement('a');
        link.href = asset.browser_download_url;
        link.textContent = asset.name;
        link.dir = 'ltr';
        list.append(link);
        if (asset.name.endsWith('_preview.dmg')) preview.hidden = false;
      }
    }
    status.textContent = list.children.length ? latestRelease.tag_name : section.dataset.missing;
  }

  async function loadRelease() {
    retry.hidden = true;
    status.textContent = section.dataset.loading;
    try {
      const response = await fetch('https://api.github.com/repos/7amzalam/flashki/releases/latest', {
        signal: AbortSignal.timeout(8000), credentials: 'omit'
      });
      if (!response.ok) throw new Error('Release unavailable');
      const release = await response.json();
      if (release.draft !== false || release.prerelease !== false ||
          typeof release.tag_name !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(release.tag_name) ||
          !Array.isArray(release.assets)) throw new Error('Invalid release');
      latestRelease = release;
      render();
    } catch {
      status.textContent = section.dataset.error;
      if (platform === 'android' && androidVersion) render();
      retry.hidden = false;
    }
  }

  async function loadAndroidRelease() {
    try {
      const manifest = new URL('../android-update.json', document.currentScript.src);
      const response = await fetch(manifest, {signal: AbortSignal.timeout(6000), credentials:'omit'});
      if (!response.ok) return;
      const {version} = await response.json();
      if (typeof version !== 'string' || !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version)) return;
      androidVersion = version;
      if (platform === 'android') render();
    } catch { /* The combined release remains available. */ }
  }

  for (const button of buttons) {
    button.addEventListener('click', () => {
      platform = button.dataset.platform;
      render();
    });
  }
  retry.addEventListener('click', loadRelease);
  const detected = detectPlatform();
  if (Object.hasOwn(order, detected)) platform = detected;
  controls.hidden = false;
  render();
  loadAndroidRelease();
  loadRelease();
}
