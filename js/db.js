export async function db() {
  return new Promise((resolve,reject) => {
    const r=indexedDB.open('welove-encrypted-v1',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('vault');
    r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error);
  });
}
export async function read(id) {
  const d=await db(); try { return await new Promise((resolve,reject)=> {const r=d.transaction('vault').objectStore('vault').get(id); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error);}); } finally {d.close();}
}
export async function write(id,value) {
  const d=await db(); try {await new Promise((resolve,reject)=> {const t=d.transaction('vault','readwrite');t.objectStore('vault').put(value,id);t.oncomplete=resolve;t.onabort=()=>reject(t.error);});} finally {d.close();}
}
export async function entries() {
  const d=await db(); try {return await new Promise((resolve,reject)=> {const t=d.transaction('vault'); const s=t.objectStore('vault');const keys=s.getAllKeys(),values=s.getAll(); t.oncomplete=()=>resolve(keys.result.map((k,i)=>[k,values.result[i]]));t.onabort=()=>reject(t.error);});} finally {d.close();}
}
