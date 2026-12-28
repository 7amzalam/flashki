/* Avoid GTK painting a dark native menu with the light reader's ink.
   Keep the real selects as the single source of form state. */
(function(){
  const $=id=>document.getElementById(id);
  const syncFields=[];
  let position;
  function close(){
    position=null;

    document.querySelectorAll('.fk-choice[aria-expanded=true]').forEach(x=>x.setAttribute('aria-expanded','false'));
    document.querySelectorAll('.fk-options').forEach(x=>x.remove());
  }
  function bind(id){
    const select=$(id),btn=document.createElement('button');
    if(!select)return;
    const label=document.querySelector('label[for="'+id+'"]')||select.parentElement.querySelector('label');
    btn.type='button';btn.className='fk-choice';btn.id=id+'Picker';
    btn.setAttribute('aria-haspopup','listbox');btn.setAttribute('aria-expanded','false');
    select.after(btn);select.classList.add('fk-native');
    if(label)label.htmlFor=btn.id;
    function sync(){
      btn.textContent=select.selectedOptions[0]?.textContent||'—';
      btn.disabled=select.disabled;btn.setAttribute('aria-label',(label?.textContent||'')+' '+btn.textContent);
    }
    syncFields.push(sync);
    const observer=new MutationObserver(sync);
    observer.observe(select,{subtree:true,childList:true,attributes:true,characterData:true});
    select.addEventListener('change',sync);sync();
    btn.onclick=()=>{
      const active=btn.getAttribute('aria-expanded')==='true';
      close();if(active)return;
      const list=document.createElement('div');list.className='fk-options';list.setAttribute('role','listbox');
      list.setAttribute('aria-label',label?.textContent||btn.textContent);
      btn.setAttribute('aria-expanded','true');
      const items=[];
      for(const opt of select.options){
        const el=document.createElement('button');el.type='button';el.textContent=opt.textContent;
        el.setAttribute('role','option');el.setAttribute('aria-selected',opt.selected);el.disabled=opt.disabled;
        el.onclick=()=>{select.value=opt.value;sync();close();btn.focus();select.dispatchEvent(new Event('change',{bubbles:true}));};
        list.append(el);items.push(el);
      }
      document.body.append(list);
      position=()=>{
      const rect=btn.getBoundingClientRect(),width=Math.min(innerWidth-16,Math.max(rect.width,174));
      if(!rect.width||rect.bottom<0||rect.top>=innerHeight)return close();
      list.style.top=list.style.bottom='';
      list.style.width=width+'px';
      list.style.left=Math.max(8,Math.min(innerWidth-width-8,rect.right-width))+'px';
      const below=innerHeight-rect.bottom;
      const up=below<220&&rect.top>below;
      list.style.maxHeight=Math.min(325,(up?rect.top:below)-14)+'px';
      list.style[up?'bottom':'top']=(up?innerHeight-rect.top+5:rect.bottom+5)+'px';
      };position();
      list.onkeydown=e=>{
        const i=items.indexOf(e.target),n=items.length;
        if(e.key==='Escape'||e.key==='Tab'){e.stopPropagation();close();btn.focus();return;}
        const target={ArrowDown:(i+1)%n,ArrowUp:(i+n-1)%n,Home:0,End:n-1}[e.key];
        if(target!=null){e.preventDefault();items[target].focus();}
      };
      items[select.selectedIndex]?.focus({preventScroll:true});
      list.scrollTop=Math.max(0,(items[select.selectedIndex]?.offsetTop||0)-list.clientHeight/2);
    };
    btn.onkeydown=e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();btn.click();}};
  }
  for(const name of ['aiTargetLangSelect','aiTypeSelect','apkgLang','apkgMode'])bind(name);
  $('apkgPick').onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();$('apkgFileInput').click();}};
  const tools=document.querySelector('.study-menu');
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('.fk-choice,.fk-options'))close();
    if(!tools.contains(e.target))tools.open=false;
  });
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape'){
      const expanded=document.querySelector('.fk-choice[aria-expanded=true]');
      if(expanded){e.stopImmediatePropagation();expanded.focus();}
      tools.open=false;close();
    }
  },true);
  tools.querySelector('#lrCards').addEventListener('click',()=>tools.open=false);
  window.addEventListener('resize',()=>position?.());
  document.addEventListener('scroll',e=>{if(!e.target.closest?.('.fk-options'))position?.();},true);
  document.addEventListener('click',e=>{if(!e.target.closest('.fk-options,.fk-choice'))close();});
  // Application code also sets select.value directly on navigation.
  document.addEventListener('click',()=>requestAnimationFrame(()=>syncFields.forEach(sync=>sync())));
})();
(function(){
  const hub=document.getElementById('transferHub');
  document.addEventListener('click',e=>{
    const trigger=e.target.closest('[data-transfer]');
    if(trigger){
      const mode=trigger.dataset.transfer;
      document.getElementById('hubTitle').textContent=mode==='in'?'استيراد إلى المكتبة':'تصدير من المكتبة';
      for(const row of hub.querySelectorAll('section'))row.hidden=row.dataset.choice!==mode;
      hub.showModal();
      hub.querySelector('section:not([hidden]) button').focus();
      return;
    }
    if(!hub.open||!hub.contains(e.target))return;
    const btn=e.target.closest('button');
    if(!btn&&e.target!==hub)return;
    hub.close();
    if(btn?.dataset.backup)document.getElementById(btn.dataset.backup).click();
    if(btn?.id==='manageVault')window.App.vault.manager();
  },true);
})();
