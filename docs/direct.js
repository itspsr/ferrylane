'use strict';
const el = id => document.getElementById(id);
const memoryLimit = 128 * 1024 * 1024;
const batchSize = 1024 * 1024;
const limit = 4 * 1024 ** 3;
let savedWorker;
let pc, channel, outgoing, incoming, savedURL, timer;
const status = msg => { el('state').textContent = msg; };
const info = msg => { el('info').textContent = msg; };
const control = (type, fields = {}) => channel.send(JSON.stringify({type, ...fields}));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let broker, pending;
let stopped = false, enhanced = false;
function fail(message) {
  if (stopped) return;
  stopped = true; diagnostic('Connection closed'); disconnectBatch();
  el('quick').hidden = true;
  if (broker) broker.destroy();
  if (channel) channel.onclose = null;
  clearTimeout(timer);
  if (pc && pc.connectionState !== 'closed') pc.close();
  incoming?.worker?.postMessage({type:'discard'});
  outgoing = incoming = null;
  el('send').disabled = el('accept').disabled = true;
  el('out').hidden = el('reply').hidden = el('request').hidden = true;
  status(message + ' Tap Retry pairing to start again.');
}
function decode(link, type) {
  const url = new URL(link);
  if (url.origin !== location.origin || url.pathname !== location.pathname || url.hash.length > 65000) throw Error('Invalid link.');
  const desc = JSON.parse(atob(url.hash.slice(1)));
  if (desc.type !== type || typeof desc.sdp !== 'string') throw Error('Wrong link type.');
  return desc;
}
async function signal(description) {
  await pc.setLocalDescription(description);
  for (let i = 0; pc.iceGatheringState !== 'complete' && i < 200; i++) await pause(50);
  if (!pc.localDescription.sdp.includes('a=candidate:')) throw Error('No local network route found.');
  el('link').value = location.href.split('#')[0] + '#' + btoa(JSON.stringify(pc.localDescription.toJSON()));
  el('out').hidden = false;
}
function connectionTimer() {
  clearTimeout(timer);
  timer = setTimeout(() => fail('Connection timed out. Check that both phones use the same Wi-Fi and guest isolation is off.'), 45000);
}
function attach(dc) {
  if (channel) { dc.close(); return; }
  channel = dc;
  dc.binaryType = 'arraybuffer';
  dc.onopen = () => {
    clearTimeout(timer);
    status('Connected. Either phone can send a file.');
    el('out').hidden = el('reply').hidden = true;
    el('room').hidden = false;
  };
  dc.onclose = () => fail('Connection closed.');
  dc.onerror = () => fail('Connection interrupted.');
  dc.onmessage = event => {
    try { receive(event.data); } catch { fail('Transfer interrupted.'); }
  };
}
async function begin(invite) {
  el('start').hidden = true;
  status('Preparing the local Wi-Fi connection…');
  try {
    pc = new RTCPeerConnection({iceServers: []});
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') fail('Direct connection failed.'); };
    if (invite) {
      pc.ondatachannel = event => attach(event.channel);
      await pc.setRemoteDescription(decode(location.href, 'offer'));
      await signal(await pc.createAnswer());
      el('outLabel').textContent = 'Reply link';
      status('Send this reply link back. On the first phone, paste it into the original tab and tap Connect.');
    } else {
      attach(pc.createDataChannel('file', {ordered:true}));
      await signal(await pc.createOffer());
      el('reply').hidden = false;
      status('Share the invite with the second phone. Keep this tab open for its reply.');
    }
  } catch (error) { fail(error.message); }
}
el('start').onclick = () => begin(false);
el('share').onclick = async () => {
  const url = el('link').value;
  try {
    if (navigator.share) await navigator.share({text:url});
    else { await navigator.clipboard.writeText(url); status('Link copied. Send it to the other phone.'); }
  } catch (error) {
    if (error.name !== 'AbortError') { el('link').select(); status('Copy the selected link and send it to the other phone.'); }
  }
};
el('reply').onsubmit = async event => {
  event.preventDefault();
  try {
    await pc.setRemoteDescription(decode(el('answer').value.trim(), 'answer'));
    el('reply').hidden = true;
    if (channel.readyState !== 'open') { connectionTimer(); status('Connecting directly…'); }
  } catch { status('Paste the full reply link from this invite and try again.'); }
};
function progress(bytes, size, start) {
  el('progress').value = size ? bytes / size : 1;
  const speed = bytes / 1048576 / Math.max(.01,(performance.now()-start)/1000);
  info(Math.round(el('progress').value*100) + '% · ' + speed.toFixed(1) + ' MiB/s');
}
async function transmit(file) {
  const start = performance.now();
  const chunk = Math.min(16384, pc.sctp?.maxMessageSize || 16384);
  for (let offset = 0; offset < file.size;) {
    const batch = new Uint8Array(await file.slice(offset, offset + batchSize).arrayBuffer());
    for (let at = 0; at < batch.length; at += chunk) {
      while (channel.readyState === 'open' && (channel.bufferedAmount > 2 * batchSize ||
          (outgoing?.disk && offset - outgoing.ack >= 4 * batchSize))) await pause(4);
      const packet = batch.subarray(at, at + chunk);
      channel.send(packet);
      offset += packet.byteLength;
    }
    progress(offset,file.size,start);
  }
  control('end');
  info('Waiting for receipt…');
}
function receive(data) {
  if(data === '{"ferrylaneVersion":2}') { enhanced=true; return; }
  if(enhanced) { enqueuePacket(data); return; }
  if (data instanceof ArrayBuffer) {
    if (!incoming?.accepted || !data.byteLength || incoming.bytes + data.byteLength > incoming.size) throw Error();
    incoming.parts.push(data);
    incoming.bytes += data.byteLength;
    if (incoming.worker && (incoming.bytes - incoming.queued >= batchSize || incoming.bytes === incoming.size)) {
      const bytes = new Uint8Array(incoming.bytes - incoming.queued);
      let at = 0;
      for (const part of incoming.parts) { bytes.set(new Uint8Array(part), at); at += part.byteLength; }
      incoming.parts = [];
      incoming.queued = incoming.bytes;
      incoming.worker.postMessage({type:'write', bytes}, [bytes.buffer]);
    }
    progress(incoming.bytes,incoming.size,incoming.start);
    return;
  }
  if (typeof data !== 'string' || data.length > 4096) throw Error();
  const m = JSON.parse(data);
  if (m.type === 'offer') {
    if (incoming || outgoing || typeof m.name !== 'string' || !Number.isSafeInteger(m.size) || m.size < 0 || m.size > limit) { control('decline'); return; }
    incoming = {name:m.name.slice(0,255),size:m.size,bytes:0,parts:[]};
    el('send').disabled = true;
    info('Receive ' + incoming.name + ' (' + (m.size/1048576).toFixed(2) + ' MiB)?');
    el('request').hidden = false;
  } else if (m.type === 'accept' && outgoing && !outgoing.started) {
    outgoing.started = true; outgoing.disk = m.disk === true; outgoing.ack = 0;
    transmit(outgoing.file).catch(() => fail('Sending failed.'));
  } else if (m.type === 'written' && outgoing?.disk && Number.isSafeInteger(m.offset) &&
      m.offset >= outgoing.ack && m.offset <= outgoing.file.size) {
    outgoing.ack = m.offset;
  } else if (m.type === 'decline' && outgoing && !outgoing.started) {
    outgoing = null; el('send').disabled = false; info(m.reason === 'storage' ? 'Receiver needs available browser storage for this file.' : 'Other phone declined or is busy.');
  } else if (m.type === 'end' && incoming?.accepted && incoming.bytes === incoming.size) {
    if (incoming.worker) incoming.worker.postMessage({type:'finish', size:incoming.size});
    else finishReceive(new Blob(incoming.parts,{type:'application/octet-stream'}));
  } else if (m.type === 'received' && outgoing?.started) {
    outgoing = null; el('send').disabled = false; info('Received on the other phone.');
  } else throw Error();
}
function finishReceive(blob) {
    savedURL = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = savedURL; a.download = incoming.name; a.textContent = 'Save ' + incoming.name; a.className = 'save';
    el('result').replaceChildren(a);
    savedWorker = incoming.worker;
    incoming = null; el('send').disabled = false; el('progress').value = 1; info('Received. Tap Save to keep the file.'); control('received');
}
el('send').onclick = () => {
  if(enhanced) { offerFiles(); return; }
  if(el('file').files.length>1){info('For multi-file transfer, open the current direct page on both phones.');return;}
  const file = el('file').files[0];
  if (!file || file.size > limit) { info('Choose a file up to 4 GiB.'); return; }
  outgoing = {file}; el('send').disabled = true; el('progress').value = 0;
  control('offer',{name:file.name,size:file.size}); info('Waiting for the other phone to accept…');
};
function acceptFile(disk) {
  incoming.accepted = true; incoming.start = performance.now();
  el('progress').value = 0; info('Receiving…'); control('accept', {disk});
}
el('accept').onclick = () => {
  if(batch){ el('request').hidden=true;startReceive().catch(()=>cancelBatch(true,'Cannot open receive storage.'));return; }
  el('request').hidden = true;
  if (savedURL) { URL.revokeObjectURL(savedURL); savedURL = null; el('result').replaceChildren(); }
  savedWorker?.postMessage({type:'discard'}); savedWorker = null;
  if (incoming.size <= memoryLimit) { acceptFile(false); return; }
  info('Checking storage on this phone…');
  const transfer = incoming;
  function storageError(detail) {
    if (stopped || transfer !== incoming) return;
    if (transfer.accepted) { fail('Storage write failed. Check free space.'); return; }
    info('Could not open file storage. ' + (typeof detail === 'string' ? detail + ' ' : '') + 'Try a regular browser tab with more free space.');
    control('decline',{reason:'storage'}); incoming = null; el('send').disabled = false;
  }
  try {
    const worker = transfer.worker = new Worker('file-store.js');
    transfer.queued = 0;
    worker.onerror = storageError;
    worker.onmessage = ({data}) => {
      if (stopped || transfer !== incoming) return;
      if (data.type === 'ready') acceptFile(true);
      else if (data.type === 'written') control('written', {offset:data.offset});
      else if (data.type === 'file') finishReceive(data.file);
      else storageError(data.message);
    };
    worker.postMessage({type:'open', size:transfer.size});
  } catch { storageError(); }
};
el('decline').onclick = () => {
  if(batch){cancelBatch(true);return;}
  incoming = null; el('request').hidden = true; el('send').disabled = false; control('decline'); info('Declined.');
};
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), n => alphabet[n % alphabet.length]).join('');
}
function bindPeer(conn) {
  if (pending || stopped) { conn.close(); return; }
  pending = conn; diagnostic('Room found; negotiating WebRTC');
  status('Room found. Opening the file connection…');
  clearTimeout(timer);
  timer = setTimeout(() => fail('Phones could not establish a network route. Try a private Wi-Fi network or a phone hotspot.'), 45000);
  conn.on('open', () => {
    clearTimeout(timer);
    pc = conn.peerConnection;
    channel = conn.dataChannel;
    diagnostic('WebRTC data channel open');
    if (conn.metadata?.ferryVersion===2 && hostRole) {
      enhanced = true; channel.send('{"ferrylaneVersion":2}');
    }
    el('quick').hidden = true;
    el('room').hidden = false;
    status('Connected. Either phone can send a file.');
  });
  conn.on('data', data => { try { receive(data); } catch { fail('Transfer interrupted.'); } });
  conn.on('close', () => fail('The other phone disconnected.'));
  conn.on('error', () => fail('The connection was interrupted.'));
}
let hostRole = false;
function pair(target) {
  if (broker || stopped) return;
  hostRole=!target; diagnostic(target?'Joining room':'Registering room');
  const code = randomCode();
  el('create').hidden = el('join').hidden = true;
  status('Contacting the pairing service…');
  timer = setTimeout(() => fail('The pairing service did not respond. Check your internet connection or use Manual pairing.'), 25000);
  try {
    broker = new Peer('ferrylane-' + code);
    broker.on('error', error => {
      if (error.type === 'network' && (channel?.readyState === 'open' ||
          (!target && broker.id && !pending && !broker.destroyed))) return;
      const reasons = {
        'peer-unavailable': 'Room unavailable. Check the code and keep the first phone’s tab open.',
        'unavailable-id': 'That room code was already taken.',
        'network': 'Cannot reach the pairing service. Check internet access or use Manual pairing.',
        'server-error': 'Pairing service unavailable. Try Manual pairing.'
      };
      diagnostic('Signaling error: '+(Object.hasOwn(reasons,error.type)?error.type:'unknown'));
      fail(reasons[error.type] || 'Could not connect. Check internet access and try again.');
    });
    broker.on('open', () => {
      if (stopped) return;
      clearTimeout(timer);
      if (target) {
        status('Connecting to room…');
        bindPeer(broker.connect('ferrylane-' + target, {serialization:'raw', reliable:true, metadata:{ferryVersion:2}}));
      } else {
        el('display').textContent = code;
        const invite = new URL(location.pathname, location.origin);
        invite.searchParams.set('room', code);
        el('shortInvite').href = invite.href;
        const qr=qrcode(0,'M');qr.addData(invite.href);qr.make();
        el('qr').src=qr.createDataURL(5,20);el('qr').hidden=false;
        diagnostic('Room registered; waiting for second phone');
        el('roomCode').hidden = false;
        status('Enter this code on the second phone. Keep this tab open.');
      }
    });
    broker.on('connection', conn => {
      if (target || conn.serialization !== 'raw') { conn.close(); return; }
      bindPeer(conn);
    });
    broker.on('disconnected', () => {
      if (stopped || pending || target) return;
      status('Room paused. Restoring the pairing connection…');
      clearTimeout(timer);
      timer = setTimeout(() => fail('Room registration expired.'), 25000);
      if (!document.hidden && !broker.destroyed) broker.reconnect();
    });
  } catch { fail('Cannot start WebRTC pairing in this browser.'); }
}
el('create').onclick = () => pair(null);
const codeInput = el('code');
let autoJoin;
function readCode(submitted) {
  const code = codeInput.value.normalize('NFKC').replace(/[\s-]/g, '').toUpperCase();
  const badCharacter = Array.from(code).some(ch => !alphabet.includes(ch));
  let hint = '';
  if (badCharacter) hint = 'Check the characters. Room codes never contain I, O, 0 or 1.';
  else if (code.length > 8) hint = 'Enter just the eight characters shown on the first phone.';
  else if (code.length < 8 && (submitted || code.length)) hint = code.length + ' of 8 characters entered.';
  el('codeHint').textContent = hint;
  codeInput.setAttribute('aria-invalid', String(badCharacter || code.length > 8 || (submitted && code.length < 8)));
  return !badCharacter && code.length === 8 ? code : null;
}
function joinCurrentCode() {
  clearTimeout(autoJoin);
  const code = readCode(true);
  if (code) {
    codeInput.blur();
    pair(code);
  } else codeInput.focus();
}
codeInput.addEventListener('input', event => {
  clearTimeout(autoJoin);
  if (!event.isComposing && readCode(false)) autoJoin = setTimeout(joinCurrentCode, 400);
});
el('join').onsubmit = event => { event.preventDefault(); joinCurrentCode(); };
if (location.hash || new URLSearchParams(location.search).has('manual')) {
  el('quick').hidden = true;
  el('start').hidden = false;
  status('Manual mode: create an invite on the first phone.');
}
if (location.hash) {
  try { decode(location.href,'offer'); begin(true); }
  catch { el('start').hidden = true; status('If this is a reply link, paste it into the first phone’s original tab.'); }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !stopped && !pending && broker?.disconnected && !broker.destroyed) {
    broker.reconnect();
  }
});
el('copyInvite').onclick = async () => {
  try {
    await navigator.clipboard.writeText(el('shortInvite').href);
    status('Room link copied. Open it in the other phone’s browser.');
  } catch {
    status('Press and hold Room link to copy it, or enter the code on the other phone.');
  }
};
const linkedRoom = new URLSearchParams(location.search).get('room');
if (linkedRoom && !location.hash && !el('quick').hidden) {
  codeInput.value = linkedRoom;
  joinCurrentCode();
}

el('cancel').onclick = () => cancelBatch(true);
el('copyDiag').onclick = async () => {
  try { await navigator.clipboard.writeText(diagnosticEvents.join('\n')); el('copyDiag').textContent='Copied'; }
  catch { el('copyDiag').textContent='Select and copy the log above'; }
};
