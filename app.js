const $ = id => document.getElementById(id);
const STORAGE = "tu-compra-v1";
let state = JSON.parse(localStorage.getItem(STORAGE) || '{"items":[],"favorites":[],"budget":100}');
let filter = "all";
const euro = n => Number(n||0).toLocaleString("es-ES",{style:"currency",currency:"EUR"});
const save = () => { localStorage.setItem(STORAGE, JSON.stringify(state)); render(); };
const escapeHtml = s => String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function render(){
  const bought=state.items.filter(x=>x.done).length, total=state.items.length;
  const spent=state.items.filter(x=>x.done).reduce((a,x)=>a+Number(x.price||0),0);
  $("progressText").textContent=`${bought} de ${total} productos`;
  $("progressPct").textContent=`${total?Math.round(bought/total*100):0}%`;
  $("progressBar").style.width=`${total?bought/total*100:0}%`;
  $("pendingCount").textContent=total-bought; $("boughtCount").textContent=bought; $("spent").textContent=euro(spent);
  $("budgetInput").value=state.budget;
  $("budgetSpent").textContent=euro(spent); $("remaining").textContent=euro(Number(state.budget)-spent);
  const list=state.items.filter(x=>filter==="all"||(filter==="pending"&&!x.done)||(filter==="bought"&&x.done));
  $("items").innerHTML=list.map(x=>`<div class="item ${x.done?'done':''}">
    <input type="checkbox" aria-label="Marcar ${escapeHtml(x.name)}" data-check="${x.id}" ${x.done?'checked':''}>
    <div class="item-main"><div class="item-name">${escapeHtml(x.name)}</div><div class="item-meta">${escapeHtml(x.qty)} · ${escapeHtml(x.category)}</div></div>
    <span class="item-price">${euro(x.price)}</span>
    <div class="item-actions"><button data-edit="${x.id}" aria-label="Editar">✎</button><button data-delete="${x.id}" aria-label="Eliminar">🗑</button></div>
  </div>`).join("");
  $("empty").hidden=list.length>0;
  $("favoriteList").innerHTML=state.favorites.map((f,i)=>`<div class="item"><div class="item-main"><b>${escapeHtml(f)}</b></div><button class="primary small" data-favadd="${i}">＋ Añadir</button><button data-favdel="${i}" aria-label="Eliminar habitual">✕</button></div>`).join("");
  document.querySelectorAll(".filter").forEach(b=>b.classList.toggle("active",b.dataset.filter===filter));
}
$("addOpen").onclick=()=>{ $("productForm").reset();$("editId").value="";$("productQty").value="1 unidad";$("dialogTitle").textContent="Añadir producto";$("productDialog").showModal(); };
$("productForm").onsubmit=e=>{
  e.preventDefault(); const id=$("editId").value;
  const item={id:id?Number(id):Date.now(),name:$("productName").value.trim(),qty:$("productQty").value.trim()||"1 unidad",category:$("productCategory").value,price:Number($("productPrice").value)||0,done:false};
  if(!item.name)return;
  if(id){const old=state.items.find(x=>x.id===Number(id));item.done=old?.done||false;state.items=state.items.map(x=>x.id===item.id?item:x);}
  else state.items.unshift(item);
  $("productDialog").close();save();
};
$("items").onclick=e=>{
  const check=e.target.closest("[data-check]"); if(check){const x=state.items.find(x=>x.id===Number(check.dataset.check));x.done=check.checked;save();return;}
  const del=e.target.closest("[data-delete]");if(del){state.items=state.items.filter(x=>x.id!==Number(del.dataset.delete));save();return;}
  const edit=e.target.closest("[data-edit]");if(edit){const x=state.items.find(x=>x.id===Number(edit.dataset.edit));$("editId").value=x.id;$("productName").value=x.name;$("productQty").value=x.qty;$("productCategory").value=x.category;$("productPrice").value=x.price;$("dialogTitle").textContent="Editar producto";$("productDialog").showModal();}
};
document.querySelectorAll(".filter").forEach(b=>b.onclick=()=>{filter=b.dataset.filter;render();});
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{
  document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("active",t===b));
  ["list","budget","favorites","share"].forEach(t=>$(`${t}Panel`).classList.toggle("hidden",t!==b.dataset.tab));
});
$("budgetInput").onchange=()=>{state.budget=Math.max(0,Number($("budgetInput").value)||0);save();};
$("favoriteSave").onclick=()=>{const v=$("favoriteInput").value.trim();if(v&&!state.favorites.includes(v)){state.favorites.push(v);$("favoriteInput").value="";save();}};
$("favoriteList").onclick=e=>{
  const add=e.target.closest("[data-favadd]");if(add){const name=state.favorites[Number(add.dataset.favadd)];state.items.unshift({id:Date.now(),name,qty:"1 unidad",category:"Otros",price:0,done:false});save();}
  const del=e.target.closest("[data-favdel]");if(del){state.favorites.splice(Number(del.dataset.favdel),1);save();}
};
$("exportBtn").onclick=()=>{const blob=new Blob([JSON.stringify(state,null,2)],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="tu-compra-copia.json";a.click();URL.revokeObjectURL(a.href);};
$("importFile").onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const data=JSON.parse(await f.text());if(Array.isArray(data.items)){state=data;save();alert("Copia importada.");}else alert("El archivo no parece una copia válida.");}catch{alert("No se pudo leer el archivo.");}e.target.value="";};
if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
window.addEventListener("online",()=>{$("network").textContent="● Con conexión";});
window.addEventListener("offline",()=>{$("network").textContent="● Sin conexión";});
$("network").textContent=navigator.onLine?"● Con conexión":"● Sin conexión";
render();
