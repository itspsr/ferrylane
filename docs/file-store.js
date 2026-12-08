// Each worker owns one temporary receive file.
let root, directory, entry, handle, offset = 0;
async function discard() {
  if (database) { await removeRange(batchRange()); database.close(); }
  if (handle) { handle.close(); handle = null; }
  if (root && directory) await root.removeEntry(directory, {recursive:true});
}
let database;
function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function openBatchStore() {
  const indexed = indexedDB.open('ferrylane-received-batches', 1);
  indexed.onupgradeneeded = () => indexed.result.createObjectStore('batches');
  database = await requestResult(indexed);
  await removeRange(IDBKeyRange.upperBound([Date.now() - 86400000]));
}
function transaction(operation) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction('batches', 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error('Storage transaction aborted.'));
    operation(tx.objectStore('batches'));
  });
}
function removeRange(range) {
  return transaction(store => store.delete(range));
}
const created = Date.now();
const token = Math.random().toString(36).slice(2);
const batchRange = () => IDBKeyRange.bound([created, token, 0], [created, token, Number.MAX_SAFE_INTEGER]);
async function processMessage(data) {
  try {
    if (data.type === 'open') {
      if (!navigator.storage?.getDirectory) {
        await openBatchStore();
        self.postMessage({type:'ready'});
        return;
      }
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
      let written;
      if (database) {
        await transaction(store => store.put(new Blob([data.bytes]), [created, token, offset]));
        written = data.bytes.byteLength;
      } else written = handle.write(data.bytes, {at:offset});
      if (written !== data.bytes.byteLength) throw Error('Incomplete disk write.');
      offset += written;
      self.postMessage({type:'written', offset});
    } else if (data.type === 'finish') {
      if (offset !== data.size) throw Error('Incomplete file.');
      let file;
      if (database) {
        const store = database.transaction('batches').objectStore('batches');
        const blobs = await requestResult(store.getAll(batchRange()));
        file = new Blob(blobs, {type:'application/octet-stream'});
      } else {
        handle.flush(); handle.close(); handle = null;
        file = await entry.getFile();
      }
      self.postMessage({type:'file', file});
    } else if (data.type === 'discard') {
      await discard(); self.close();
    }
  } catch (error) {
    await discard().catch(() => {});
    self.postMessage({type:'error', message:error.message}); self.close();
  }
}

// IndexedDB writes are asynchronous. Keep batches and the final save in wire order.
let queue = Promise.resolve();
self.onmessage = ({data}) => { queue = queue.then(() => processMessage(data)); };
