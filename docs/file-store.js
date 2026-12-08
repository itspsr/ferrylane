// Each worker owns one temporary receive file.
let root, directory, entry, handle, offset = 0;
async function discard() {
  if (handle) { handle.close(); handle = null; }
  if (root && directory) await root.removeEntry(directory, {recursive:true});
}
self.onmessage = async ({data}) => {
  try {
    if (data.type === 'open') {
      root = await navigator.storage.getDirectory();
      const quota = await navigator.storage.estimate?.() || {};
      if (quota.quota && quota.quota - (quota.usage || 0) < data.size) throw Error('Insufficient browser storage.');
      directory = 'ferrylane-' + Date.now() + '-' + crypto.randomUUID();
      // Clear abandoned transfers after a day.
      for await (const name of root.keys?.() || []) {
        const stamp = /^ferrylane-(\d{13})-/.exec(name);
        if (stamp && Date.now() - Number(stamp[1]) > 86400000)
          await root.removeEntry(name, {recursive:true}).catch(() => {});
      }
      const dir = await root.getDirectoryHandle(directory, {create:true});
      entry = await dir.getFileHandle('received', {create:true});
      handle = await entry.createSyncAccessHandle();
      self.postMessage({type:'ready'});
    } else if (data.type === 'write') {
      const written = handle.write(data.bytes, {at:offset});
      if (written !== data.bytes.byteLength) throw Error('Incomplete disk write.');
      offset += written;
      self.postMessage({type:'written', offset});
    } else if (data.type === 'finish') {
      if (offset !== data.size) throw Error('Incomplete file.');
      handle.flush(); handle.close(); handle = null;
      self.postMessage({type:'file', file:await entry.getFile()});
    } else if (data.type === 'discard') {
      await discard(); self.close();
    }
  } catch (error) {
    await discard().catch(() => {});
    self.postMessage({type:'error', message:error.message}); self.close();
  }
};
