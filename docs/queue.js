// Each committed block is a resume point. A content ID covers the ordered SHA-256
// hashes of every block, so selecting a changed file cannot reuse an old prefix.
const blockBytes = 1024 * 1024;
const blockHex = buffer => Array.from(new Uint8Array(buffer), n => n.toString(16).padStart(2,'0')).join('');
const blockHash = async bytes => blockHex(await crypto.subtle.digest('SHA-256', bytes));
const hashList = hashes => blockHash(new TextEncoder().encode(hashes.join('')));
const formatSize = bytes => bytes < 1048576 ? Math.ceil(bytes/1024)+' KiB' : (bytes/1048576).toFixed(1)+' MiB';
const retainedDownloads = new Map();
let batch, storageDB, packetQueue = Promise.resolve(), latestSpace;
const diagnosticEvents = [];
function diagnostic(stage) {
  diagnosticEvents.push(new Date().toISOString()+' '+stage);
  if (diagnosticEvents.length > 24) diagnosticEvents.shift();
  el('diagText').textContent = diagnosticEvents.join('\n');
}
async function database() {
  if (!storageDB) storageDB = new Promise((resolve,reject) => {
    const r = indexedDB.open('ferrylane-resume-v1',1);
    r.onupgradeneeded = () => r.result.createObjectStore('blocks');
    r.onsuccess = () => {
      const db=r.result;
      // Date-prefixed session keys allow stale receive files to expire together.
      const tx=db.transaction('blocks','readwrite');
      const cutoff=String(Date.now()-7*86400000);
      if (!sessionStorage.ferryCheckpoint || sessionStorage.ferryCheckpoint.slice(0,13)>=cutoff) {
        tx.objectStore('blocks').delete(IDBKeyRange.upperBound([cutoff]));
      }
      tx.oncomplete=()=>resolve(db);
      tx.onabort=()=>reject(tx.error);
    };
    r.onerror = () => reject(r.error);
  });
  return storageDB;
}
async function blocks(action, mode='readonly') {
  const db = await database();
  return new Promise((resolve,reject) => {
    const tx = db.transaction('blocks',mode);
    const request = action(tx.objectStore('blocks'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || Error('Storage unavailable'));
  });
}
function localKey(id) {
  // Retain checkpoints through reloads, isolated from parallel rooms in other tabs.
  if (!sessionStorage.ferryCheckpoint) sessionStorage.ferryCheckpoint = Date.now()+'-'+crypto.randomUUID();
  return [sessionStorage.ferryCheckpoint,id];
}
function range(id) { return IDBKeyRange.bound([...localKey(id),0],[...localKey(id),Number.MAX_SAFE_INTEGER]); }
const removePartial = id => blocks(s => s.delete(range(id)),'readwrite');
async function freeSpace() {
  try {
    const usage = await navigator.storage?.estimate?.();
    return usage?.quota ? Math.max(0,usage.quota - (usage.usage || 0)) : null;
  } catch { return null; }
}
function sendEvent(type, fields={}) {
  channel.send(JSON.stringify({queue:1,type,token:batch.token,...fields}));
}
function showProgress() {
  const f = batch.files[batch.index];
  const bytes = batch.offset;
  const seconds = Math.max(.001,(performance.now()-batch.start)/1000);
  const speed = (bytes-batch.resume)/seconds;
  const eta = speed>0 ? ' · ~'+Math.ceil((f.size-bytes)/speed)+'s left' : '';
  el('progress').value = f.size ? bytes/f.size : 1;
  info((batch.index+1)+'/'+batch.files.length+' · '+f.name+' · '+formatSize(bytes)+' / '+formatSize(f.size)+' · '+(speed/1048576).toFixed(1)+' MiB/s'+eta);
}
function resetBatch(message) {
  batch = null;
  el('send').disabled = stopped;
  el('accept').disabled = false;
  el('request').hidden = el('cancel').hidden = true;
  info(message);
}
async function cancelBatch(local, reason='Transfer cancelled.') {
  const active=batch;
  if (!active) return;
  if (local && channel?.readyState==='open') sendEvent('cancel');
  resetBatch(reason);
  if (active.side==='receive') {
    for (const f of active.files) if (!retainedDownloads.has(f.id)) await removePartial(f.id);
  }
}
function disconnectBatch() {
  if (!batch) return;
  const active=batch;
  if(active.side==='receive') {
    const discard=el('discard');
    discard.hidden=false;
    discard.onclick=async()=>{
      discard.disabled=true;
      try {
        for(const f of active.files) if(!retainedDownloads.has(f.id))await removePartial(f.id);
        discard.hidden=true;info('Incomplete downloads removed.');
      } finally { discard.disabled=false; }
    };
  }
  resetBatch('Transfer paused. Retry pairing in these tabs and select the same files to resume.');
  diagnostic('Transfer interrupted; committed blocks retained');
}
async function offerFiles() {
  const selected=Array.from(el('file').files);
  if (!selected.length || selected.length>100 || selected.some(f=>f.size>limit)) {
    info('Choose 1–100 files, up to 4 GiB each.'); return;
  }
  const active=batch={side:'send',token:crypto.randomUUID(),files:[],index:0};
  el('send').disabled=true; el('cancel').hidden=false;
  try {
    for (const file of selected) {
      info('Preparing '+file.name+' for verified transfer…');
      const hashes=[];
      for (let at=0;at<file.size;at+=blockBytes) {
        if (batch!==active) return;
        hashes.push(await blockHash(await file.slice(at,at+blockBytes).arrayBuffer()));
      }
      const id=await hashList(hashes);
      if (batch!==active) return;
      active.files.push({file,name:file.name,size:file.size,id,hashes});
    }
    sendEvent('offer',{files:active.files.map(({name,size,id})=>({name,size,id}))});
    info('Waiting for the other phone to accept…');
  } catch { if(batch===active) await cancelBatch(true,'Could not prepare files.'); }
}
async function showOffer(m) {
  if (!Array.isArray(m.files) || !m.files.length || m.files.length>100 ||
      m.files.some(f=>!f || typeof f.name!=='string' || f.name.length>512 || !Number.isSafeInteger(f.size) ||
        f.size<0 || f.size>limit || !/^[0-9a-f]{64}$/.test(f.id))) throw Error('Invalid file list');
  if (batch) {channel.send(JSON.stringify({queue:1,type:'cancel',token:m.token}));return;}
  const active=batch={side:'receive',files:m.files,token:m.token,index:0};
  el('send').disabled=true;
  const total=m.files.reduce((n,f)=>n+f.size,0);
  let needed=total;
  for (const file of m.files) {
    const keys=await blocks(s=>s.getAllKeys(range(file.id)));
    needed-=Math.min(file.size,keys.length*blockBytes);
  }
  latestSpace=await freeSpace();
  if (batch!==active) return;
  info('Receive '+m.files.length+' file(s), '+formatSize(total)+'? '+m.files.map(f=>f.name).join(', '));
  el('space').textContent='Remaining transfer: '+formatSize(needed)+'. '+(latestSpace===null?'Available storage estimate unavailable.':formatSize(latestSpace)+' estimated available.');
  el('accept').disabled=latestSpace!==null && needed>latestSpace;
  el('request').hidden=false; el('cancel').hidden=false;
}
async function startReceive() {
  const active=batch;
  const f=active.files[active.index];
  // Read hashes one at a time via keys; never load partial file bytes for pairing.
  const keys=await blocks(s=>s.getAllKeys(range(f.id)));
  if(batch!==active)return;
  active.hashes=keys.map(k=>k[3]);
  active.resume=active.offset=Math.min(f.size,keys.length*blockBytes);
  active.parts=[];active.pending=0;active.start=performance.now();active.accepted=true;
  const proof=await hashList(active.hashes);
  if(batch!==active)return;
  showProgress();sendEvent('ready',{index:active.index,offset:active.offset,proof});
}
async function sendBlock() {
  const active=batch, f=active.files[active.index];
  if (active.offset===f.size) {sendEvent('end');return;}
  const bytes=new Uint8Array(await f.file.slice(active.offset,active.offset+blockBytes).arrayBuffer());
  const chunk=Math.min(16384,pc.sctp?.maxMessageSize || 16384);
  for(let at=0;at<bytes.length;at+=chunk) {
    while(batch===active && channel.bufferedAmount>2*blockBytes) await pause(4);
    if(batch!==active)return;
    channel.send(bytes.subarray(at,at+chunk));
  }
  active.awaiting=active.offset+bytes.length;
}
async function acceptPacket(data) {
  const active=batch;
  if (!active || active.side!=='receive' || !active.accepted) return;
  const f=active.files[active.index];
  const expected=Math.min(blockBytes,f.size-active.offset);
  active.pending+=data.byteLength;
  if(!data.byteLength || active.pending>expected) throw Error('Invalid block');
  active.parts.push(data);
  if(active.pending!==expected)return;
  const blob=new Blob(active.parts);
  const hash=await blockHash(await blob.arrayBuffer());
  if(batch!==active)return;
  await blocks(s=>s.put(blob,[...localKey(f.id),active.hashes.length,hash]),'readwrite');
  if(batch!==active)return;
  active.hashes.push(hash);active.offset+=expected;active.parts=[];active.pending=0;
  showProgress();sendEvent('ack',{offset:active.offset,hash});
}
async function finishFile() {
  const active=batch, f=active.files[active.index];
  if(active.offset!==f.size || await hashList(active.hashes)!==f.id)throw Error('File verification failed');
  const parts=await blocks(s=>s.getAll(range(f.id)));
  if(batch!==active)return;
  const assembled=new Blob(parts,{type:'application/octet-stream'});
  const blob=f.size<=memoryLimit ? new Blob([await assembled.arrayBuffer()],{type:'application/octet-stream'}) : assembled;
  if(batch!==active)return;
  const link=document.createElement('a'); link.className='save';link.download=f.name;
  link.href=URL.createObjectURL(blob);link.textContent='Save '+f.name;
  const row=document.createElement('div');
  const dismiss=document.createElement('button');
  dismiss.textContent='Remove';
  dismiss.setAttribute('aria-label','Remove received '+f.name);
  retainedDownloads.set(f.id,(retainedDownloads.get(f.id)||0)+1);
  dismiss.onclick=async()=>{
    URL.revokeObjectURL(link.href);
    row.remove();
    const remaining=retainedDownloads.get(f.id)-1;
    if(remaining)retainedDownloads.set(f.id,remaining);
    else {
      retainedDownloads.delete(f.id);
      if(!batch?.files.some(file=>file.id===f.id))await removePartial(f.id);
    }
  };
  row.append(link,' ',dismiss);el('result').append(row);
  if(batch!==active)return;
  sendEvent('done');active.index++;
  if(active.index===active.files.length)resetBatch('Received. Tap Save to keep the file.');
  else await startReceive();
}
async function onQueueMessage(m) {
  if(m.type==='offer') {await showOffer(m);return;}
  const active=batch;
  if(!active || m.token!==active.token)return;
  if(m.type==='cancel'){await cancelBatch(false);return;}
  const f=active.files[active.index];
  if(active.side==='receive' && m.type==='end' && active.accepted){await finishFile();return;}
  if(active.side!=='send')throw Error('Unexpected transfer event');
  if(m.type==='ready'){
    const count=Math.ceil(m.offset/blockBytes);
    if(m.index!==active.index || !Number.isSafeInteger(m.offset) || m.offset<0 || m.offset>f.size ||
      (m.offset!==f.size && m.offset%blockBytes) || await hashList(f.hashes.slice(0,count))!==m.proof)throw Error('Resume verification failed');
    active.resume=active.offset=m.offset;active.start=performance.now();
    showProgress();await sendBlock();
  } else if(m.type==='ack'){
    if(m.offset!==active.awaiting || f.hashes[Math.floor(active.offset/blockBytes)]!==m.hash)throw Error('Block verification failed');
    active.offset=m.offset;showProgress();await sendBlock();
  } else if(m.type==='done'){
    active.index++;
    if(active.index===active.files.length)resetBatch('Received on the other phone.');
  } else throw Error('Unexpected transfer event');
}
function enqueuePacket(data) {
  packetQueue=packetQueue.then(async()=>{
    if(stopped)return;
    if(typeof data!=='string')return acceptPacket(data);
    if(data.length>100000)throw Error('Invalid message');
    const m=JSON.parse(data);
    if(m.queue!==1 || typeof m.token!=='string' || m.token.length>64)throw Error('Invalid queue');
    await onQueueMessage(m);
  }).catch(async()=>{diagnostic('File verification or storage error');await cancelBatch(true,'Transfer stopped. Check storage and retry.').catch(()=>{});});
}
