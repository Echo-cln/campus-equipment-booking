/* Rounded, keyboard-accessible menus backed by the original form controls. */
(function(){
  "use strict";
  let open=null;
  const refreshers=new WeakMap();
  function close(focus=false){
    if(!open)return;
    const {button,popup}=open;popup.hidden=true;button.setAttribute("aria-expanded","false");
    open=null;if(focus)button.focus();
  }
  function enhance(select){
    if(select.dataset.enhanced||select.hidden)return;
    select.dataset.enhanced="true";
    const wrap=document.createElement("span");wrap.className="select-control";
    select.before(wrap);wrap.append(select);
    select.classList.add("select-native");select.tabIndex=-1;
    const button=document.createElement("button");button.type="button";button.className="select-trigger";
    button.setAttribute("aria-haspopup","listbox");button.setAttribute("aria-expanded","false");
    const popup=document.createElement("span");popup.className="select-popup";popup.hidden=true;popup.setAttribute("role","listbox");
    const label=select.getAttribute("aria-label")||select.labels?.[0]?.textContent?.trim()||"选项";
    button.setAttribute("aria-label",label);popup.setAttribute("aria-label",label);
    wrap.append(button,popup);
    function sync(){
      button.textContent=select.selectedOptions[0]?.textContent||"请选择";
      button.disabled=select.disabled;
      popup.replaceChildren();
      Array.from(select.options).forEach((option,index)=>{
        const item=document.createElement("button");item.type="button";item.className="select-option";
        item.setAttribute("role","option");item.setAttribute("aria-selected",String(option.selected));
        item.tabIndex=-1;item.disabled=option.disabled;item.textContent=option.textContent;
        item.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();select.selectedIndex=index;select.dispatchEvent(new Event("change",{bubbles:true}));sync();close(true);});
        popup.append(item);
      });
    }
    function show(){
      if(open?.button===button){close(true);return;}
      close();sync();popup.hidden=false;button.setAttribute("aria-expanded","true");open={button,popup};
      const selected=popup.querySelector('[aria-selected="true"]')||popup.querySelector("button:not(:disabled)");
      selected?.focus();
    }
    button.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();show();});
    wrap.addEventListener("keydown",e=>{
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close(true);return;}
      if(["ArrowDown","ArrowUp","Home","End"].includes(e.key)){
        e.preventDefault();if(!open||open.button!==button){show();return;}
        const items=Array.from(popup.querySelectorAll("button:not(:disabled)"));let i=items.indexOf(document.activeElement);
        i=e.key==="Home"?0:e.key==="End"?items.length-1:(i+(e.key==="ArrowDown"?1:-1)+items.length)%items.length;items[i]?.focus();
      }
      if(e.key==="Tab")close();
    });
    refreshers.set(select,sync);
    select.addEventListener("change",sync);
    new MutationObserver(sync).observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:["disabled","selected","hidden"]});
    // Programmatic value changes are reflected whenever the control receives focus.
    button.addEventListener("focus",()=>{button.textContent=select.selectedOptions[0]?.textContent||"请选择";});
    sync();
  }
  document.addEventListener("DOMContentLoaded",()=>{
    document.querySelectorAll("select").forEach(enhance);
    new MutationObserver(changes=>{
      for(const change of changes)for(const node of change.addedNodes){
        if(node.nodeType!==1)continue;
        if(node.matches("select"))enhance(node);
        node.querySelectorAll("select").forEach(enhance);
      }
      if(open&&!open.button.isConnected)close();
    }).observe(document.body,{childList:true,subtree:true});
    document.addEventListener("select:sync",()=>document.querySelectorAll("select[data-enhanced]").forEach(s=>refreshers.get(s)?.()));
    document.addEventListener("click",e=>{if(open&&!e.target.closest(".select-control"))close();});
    document.addEventListener("close",()=>close(),true);
  });
})();
