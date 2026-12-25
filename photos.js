// Pictures live in IndexedDB on this device. Each is { full, thumb }, both JPEG ArrayBuffers.
const photoDB = () => photoDB.open ??= new Promise((ok, bad) => {
  const q = indexedDB.open('home-car-photos', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('photos');
  q.onsuccess = () => { q.result.onclose = () => { photoDB.open = null; }; ok(q.result); };
  q.onerror = () => { photoDB.open = null; bad(q.error); };
});
async function photoTx(mode, run) {
  const db = await photoDB();
  return new Promise((ok, bad) => {
    const tx = db.transaction('photos', mode), q = run(tx.objectStore('photos'));
    tx.oncomplete = () => ok(q.result);
    tx.onerror = tx.onabort = () => bad(tx.error);
  });
}
const photoPut = (id, data) => photoTx('readwrite', s => s.put(data, id));
const photoGet = id => photoTx('readonly', s => s.get(id));
const thumbs = new Map();
function photoDelete(id) {
  thumbs.get(id)?.then(u => u && URL.revokeObjectURL(u)); thumbs.delete(id);
  return photoTx('readwrite', s => s.delete(id)).catch(() => {});
}
const jpegURL = buf => URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' }));
function thumbURL(id) {
  if (!thumbs.has(id)) thumbs.set(id, photoGet(id).then(p => p ? jpegURL(p.thumb) : null, () => null));
  return thumbs.get(id);
}

// Redrawing shrinks the picture and drops hidden details such as location.
async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url; await img.decode();
    const draw = async (max, quality) => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
      if (!blob) throw new Error('no image');
      return blob.arrayBuffer();
    };
    return { full: await draw(1200, 0.75), thumb: await draw(160, 0.7) };
  } finally { URL.revokeObjectURL(url); }
}

const toBase64 = buf => new Promise((ok, bad) => {
  const f = new FileReader();
  f.onload = () => ok(f.result.slice(f.result.indexOf(',') + 1)); f.onerror = () => bad(f.error);
  f.readAsDataURL(new Blob([buf]));
});
const fromBase64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
