/* Fit visible content after fonts, media or the viewport change. */
(function(A){
  'use strict';
  const $=id=>document.getElementById(id);
  const measure=(el,lo,hi,ok)=>{
    // Find the largest readable size with a bounded number of layout passes.
    let best=lo;
    while(lo<=hi){
      const size=(lo+hi)>>1;
      el.style.fontSize=size+'px';
      if(ok()){best=size;lo=size+1;}
      else hi=size-1;
    }
    el.style.fontSize=best+'px';
  };
  function fitFront(area,heading,cap){
    const len=heading.textContent.trim().length;
    const max=Math.min(48,Math.round(cap*(area.clientWidth>500?1.22:1.04)));
    const single=len<36;
    const room=area.clientHeight;
    const fits=()=>heading.scrollWidth<=area.clientWidth+1 && heading.scrollHeight<=room+1;
    heading.style.whiteSpace=single?'nowrap':'normal';
    if(single)measure(heading,18,max,fits);
    if(!single || !fits()){
      heading.style.whiteSpace='normal';
      measure(heading,15,max,fits);
    }
    area.classList.toggle('fk-overflow',!fits());
  }
  function fitBack(els,cap){
    const scroller=document.querySelector('#flashCard .fx-back-scroll');
    if(!scroller || !scroller.clientWidth)return;
    const sample=$('exampleEl'), translation=$('exampleTranslation');
    const parts=[...els,sample,translation].filter(Boolean);
    const sizes=parts.map((el,i)=>{
      const size=cap(el.textContent.trim());
      return i<2?Math.min(size,i===0?29:32):Math.min(size,i===2?19:17);
    });
    const compact=scroller.clientWidth<430;
    function set(delta){
      parts.forEach((el,i)=>{
        const ideal=sizes[i]-(compact?(i<2?4:1):0);
        el.style.fontSize=Math.max(i===3?14:16,ideal-delta)+'px';
      });
    }
    set(0);
    for(let i=1;i<=5 && scroller.scrollHeight>scroller.clientHeight+1;i++)set(i);
  }
  let frame=0;
  function refresh(){
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      if(!$('flashCard')?.offsetWidth || !A.render)return;
      A.render.fitFrontWord();A.render.fitBackSides();
    });
  }
  function shortcuts(){
    const nav=$('settingsShortcuts');
    if(!nav)return;
    const titles=[...document.querySelectorAll('.view[data-view=settings] .settings-block > h3')];
    nav.replaceChildren();
    titles.forEach(h=>{
      if(getComputedStyle(h.parentNode).display==='none')return;
      const button=document.createElement('button');
      button.type='button';button.textContent=h.textContent.trim();
      button.onclick=()=>{
        nav.querySelectorAll('button').forEach(x=>x.removeAttribute('aria-current'));
        button.setAttribute('aria-current','location');
        h.parentNode.scrollIntoView({block:'start'});
      };
      nav.append(button);
    });
  }
  function init(){
    if(window.ResizeObserver){
      const ro=new ResizeObserver(refresh);
      ['wordArea','flashCard','flashImage','backImageEl','exampleTranslation'].forEach(id=>{if($(id))ro.observe($(id));});
    }
    window.addEventListener('resize',refresh,{passive:true});
    document.fonts?.ready.then(refresh);
    for(const id of ['flashImage','backImageEl'])$(id)?.addEventListener('load',refresh);
    const settings=document.querySelector('.view[data-view=settings]');
    if(settings){
      new MutationObserver(shortcuts).observe(settings,{attributes:true,attributeFilter:['class']});
      new MutationObserver(shortcuts).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    }
    shortcuts();
  }
  A.layout={fitFront,fitBack,refresh};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);
  else init();
})(window.App);
