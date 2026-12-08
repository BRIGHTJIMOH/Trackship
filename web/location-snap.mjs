import {viewerPosition,viewerErrorMessage} from './viewer-location.mjs';
export const locationSnapHost=()=>'<section class="location-snap" aria-label="Location Snap" hidden></section>';
export function createLocationSnap({request,openLink}){
 let current=null,host=null,epoch=0,timer=null,flight=null,controller=null,preview=null,value=null,busy=false,error='',kind='pickup',lastRead=0;
 const element=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 const options=()=>({headers:current?.token?{Authorization:'Bearer '+current.token}:{}});
 function stop(){controller?.abort();controller=null;preview=null;busy=false;}
 function paint(){
  host=document.querySelector('.location-snap');if(!host||!current)return;host.hidden=!value?.enabled;if(host.hidden){host.replaceChildren();return;}host.replaceChildren();host.append(element('h3','Location Snap'),element('p',current.role==='rider'?'Pins shared for this delivery. Open a pin for directions. These are not live locations.':'Share a one-time pin with your delivery participants. This does not change the delivery address or start live tracking.'));
  const pins=value.pins||[];
  for(const pin of pins){const row=element('div');row.className='snap-pin';row.append(element('strong',(pin.kind==='pickup'?'Pickup':'Delivery')+' · '+(pin.sender==='vendor'?'Vendor':'Shared from tracking link')));const go=element('button','Open pin in Maps');go.type='button';go.onclick=()=>openLink('https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(pin.lat+','+pin.lng));row.append(go,element('small','Accuracy ±'+Math.round(pin.accuracy)+' m · '+new Date(pin.created).toLocaleString()));if(pin.own){const remove=element('button','Remove pin');remove.type='button';remove.disabled=busy;remove.onclick=()=>send({kind:pin.kind,remove:true});row.append(remove);}host.append(row);}
  if(current.role==='recipient'&&value.sharedAt){host.append(element('p','Your delivery pin is shared. It expires after 24 hours.'));const remove=element('button','Remove my pin');remove.type='button';remove.disabled=busy;remove.onclick=()=>send({remove:true});host.append(remove);}
  if(value.canShare){
   if(current.role==='vendor'){const label=element('label','Pin for '),select=element('select');select.setAttribute('aria-label','Location Snap purpose');for(const [id,text]of [['pickup','Pickup'],['delivery','Delivery']]){const option=element('option',text);option.value=id;option.selected=kind===id;select.append(option);}select.disabled=busy;select.onchange=()=>{kind=select.value;preview=null;paint();};label.append(select);host.append(label);}
   const capture=element('button',busy?'Please wait…':'Capture my location');capture.type='button';capture.disabled=busy;capture.onclick=capturePin;host.append(capture);
   if(preview){const panel=element('div');panel.className='snap-preview';panel.append(element('p',preview.lat.toFixed(5)+', '+preview.lng.toFixed(5)+' · Accuracy ±'+Math.round(preview.accuracy)+' m'),element('p','Confirm that this is the '+(current.role==='recipient'?'delivery':kind)+' location. Sharing exposes this precise pin to your vendor and assigned delivery rider. Anyone with the tracking link can submit a recipient pin.'));
    const confirm=element('button','Confirm and share pin');confirm.type='button';confirm.disabled=busy;confirm.onclick=()=>send({...preview,kind,consent:true});const cancel=element('button','Discard preview');cancel.type='button';cancel.disabled=busy;cancel.onclick=()=>{preview=null;paint();};panel.append(confirm,cancel);host.append(panel);
   }
  }
  const status=element('p',error);status.setAttribute('role','status');status.className='snap-status';host.append(status);
 }
 async function refresh(force=false){
  if(!current||busy||document.hidden||flight||!force&&Date.now()-lastRead<(value?.enabled?10000:30000))return;lastRead=Date.now();const own=epoch,c=current;flight=own;
  try{const next=await request(c.base,c.path,{...options(),cache:'no-store'});if(own!==epoch)return;value=next;if(!next.enabled)stop();paint();}catch{if(own===epoch){value=null;stop();paint();}}finally{if(flight===own)flight=null;}
 }
 async function capturePin(){
  if(busy||!current||!value?.enabled)return;busy=true;error='';preview=null;const own=++epoch;controller=new AbortController();paint();
  try{const point=await viewerPosition({signal:controller.signal});if(own!==epoch)return;if(point.accuracy>1000)throw Error('Location accuracy is too low. Try again outdoors.');preview={...point,capturedAt:Date.now()};}
  catch(e){if(own===epoch)error=e.message?.includes('paused')?'Location is paused. Turn it on in your location settings, then try again.':e.message?.includes('accuracy')?e.message:viewerErrorMessage(e,{technical:true});}
  finally{if(own===epoch){busy=false;controller=null;paint();}}
 }
 async function send(body){
  if(busy||!current||!value?.enabled)return;busy=true;error='';const own=++epoch,c=current;paint();
  try{const next=await request(c.base,c.path,{method:'POST',headers:{'Content-Type':'application/json',...(c.token?{Authorization:'Bearer '+c.token}:{})},body:JSON.stringify(body)});if(own!==epoch)return;value=next;preview=null;error=body.remove?'Pin removed.':'Location shared with your delivery participants.';}
  catch(e){if(own===epoch){error=e.message||'Could not share the pin. Try again.';if(e.status===403){preview=null;value=null;}}}
  finally{if(own===epoch){busy=false;paint();}}
 }
 function mount(context){clearInterval(timer);const key=context?JSON.stringify(context):'';if(current?.key!==key){epoch++;stop();current=context?{...context,key}:null;value=null;flight=null;error='';kind='pickup';lastRead=0;}if(!current){host?.replaceChildren();if(host)host.hidden=true;return;}paint();void refresh();timer=setInterval(()=>void refresh(),10000);}
 window.addEventListener('online',()=>void refresh(true));document.addEventListener('visibilitychange',()=>{if(document.hidden){epoch++;stop();}else void refresh(true);});
 return {mount,closePreview(){if(!preview)return false;preview=null;paint();return true;}};
}
