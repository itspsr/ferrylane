'use strict';
const el = id => document.getElementById(id);
const limit = 128 * 1024 * 1024;
let pc, channel, outgoing, incoming, savedURL, timer;
const status = msg => { el('state').textContent = msg; };
const info = msg => { el('info').textContent = msg; };
const control = (type, fields = {}) => channel.send(JSON.stringify({type, ...fields}));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function fail(message) {
  if (channel) channel.onclose = null;
  clearTimeout(timer);
  if (pc && pc.connectionState !== 'closed') pc.close();
  outgoing = incoming = null;
  el('send').disabled = el('accept').disabled = true;
  el('out').hidden = el('reply').hidden = el('request').hidden = true;
  status(message + ' Start a new session to reconnect.');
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
  const chunk = Math.min(65536, pc.sctp?.maxMessageSize || 16384);
  for (let offset = 0; offset < file.size;) {
    while (channel.readyState === 'open' && channel.bufferedAmount > 1024*1024) await pause(4);
    const block = await file.slice(offset, offset+chunk).arrayBuffer();
    channel.send(block);
    offset += block.byteLength;
    progress(offset,file.size,start);
  }
  control('end');
  info('Waiting for receipt…');
}
function receive(data) {
  if (data instanceof ArrayBuffer) {
    if (!incoming?.accepted || !data.byteLength || incoming.bytes + data.byteLength > incoming.size) throw Error();
    incoming.parts.push(data);
    incoming.bytes += data.byteLength;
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
    outgoing.started = true;
    transmit(outgoing.file).catch(() => fail('Sending failed.'));
  } else if (m.type === 'decline' && outgoing && !outgoing.started) {
    outgoing = null; el('send').disabled = false; info('Other phone declined or is busy.');
  } else if (m.type === 'end' && incoming?.accepted && incoming.bytes === incoming.size) {
    const blob = new Blob(incoming.parts,{type:'application/octet-stream'});
    savedURL = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = savedURL; a.download = incoming.name; a.textContent = 'Save ' + incoming.name; a.className = 'save';
    el('result').replaceChildren(a);
    incoming = null; el('send').disabled = false; el('progress').value = 1; info('Received. Tap Save to keep the file.'); control('received');
  } else if (m.type === 'received' && outgoing?.started) {
    outgoing = null; el('send').disabled = false; info('Received on the other phone.');
  } else throw Error();
}
el('send').onclick = () => {
  const file = el('file').files[0];
  if (!file || file.size > limit) { info('Choose a file up to 128 MiB.'); return; }
  outgoing = {file}; el('send').disabled = true; el('progress').value = 0;
  control('offer',{name:file.name,size:file.size}); info('Waiting for the other phone to accept…');
};
el('accept').onclick = () => {
  if (savedURL) { URL.revokeObjectURL(savedURL); savedURL = null; el('result').replaceChildren(); }
  incoming.accepted = true; incoming.start = performance.now(); el('request').hidden = true;
  el('progress').value = 0; info('Receiving…'); control('accept');
};
el('decline').onclick = () => {
  incoming = null; el('request').hidden = true; el('send').disabled = false; control('decline'); info('Declined.');
};
if (location.hash) {
  try { decode(location.href,'offer'); begin(true); }
  catch { el('start').hidden = true; status('If this is a reply link, paste it into the first phone’s original tab.'); }
}
