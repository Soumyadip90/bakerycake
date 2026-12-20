// firebase-db.js
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  runTransaction
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDhL9vG0uwELhkjuQKC8WQmyjyIEOSj5qY",
  authDomain: "bakerycake-22720.firebaseapp.com",
  projectId: "bakerycake-22720",
  storageBucket: "bakerycake-22720.firebasestorage.app",
  messagingSenderId: "395559543767",
  appId: "1:395559543767:web:71219b81cd40d40acee192"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);

export async function fetchCakesFromDB() {
  const snap = await getDocs(collection(db, "cakes"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function fetchCakeByIdFromDB(cakeId) {
  const snap = await getDoc(doc(db, "cakes", cakeId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export function listenToCakes(callback) {
  return onSnapshot(collection(db, "cakes"), (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  });
}

export async function saveCakeToDB(cakeObj) {
  await setDoc(doc(db, "cakes", cakeObj.id), cakeObj);
}

export async function deleteCakeFromDB(cakeId) {
  await deleteDoc(doc(db, "cakes", cakeId));
}

export function listenToOrders(callback) {
  return onSnapshot(collection(db, "orders"), (snap) => {
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    callback(list);
  });
}

export async function fetchOrderByIdFromDB(orderId) {
  const snap = await getDoc(doc(db, "orders", orderId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export function getOrderLineItems(order) {
  if (Array.isArray(order.items) && order.items.length > 0) return order.items;
  return [{
    cakeId: order.cakeId,
    cakeName: order.cakeName,
    sizeIndex: Number(order.sizeIndex || 0),
    sizeLabel: order.size,
    quantity: Number(order.quantity || 1),
    unitPrice: Number(order.total || 0) / Math.max(1, Number(order.quantity || 1))
  }];
}

export async function placeOrderAndDeductStock(finalizedOrder) {
  const lineItems = getOrderLineItems(finalizedOrder);
  const orderRef = doc(db, "orders", finalizedOrder.orderId);
  const uniqueCakeIds = [...new Set(lineItems.map(i => i.cakeId))];

  await runTransaction(db, async (tx) => {
    const cakeDocs = {};
    for (const cId of uniqueCakeIds) {
      const cRef = doc(db, "cakes", cId);
      const cSnap = await tx.get(cRef);
      if (!cSnap.exists()) throw new Error("Cake not found in database.");
      cakeDocs[cId] = { ref: cRef, data: cSnap.data() };
    }

    for (const item of lineItems) {
      const cakeEntry = cakeDocs[item.cakeId];
      const sizes = Array.isArray(cakeEntry.data.sizes) ? [...cakeEntry.data.sizes] : [];
      const idx = Number(item.sizeIndex);
      const target = sizes[idx];
      const reqQty = Number(item.quantity || 1);

      if (!target || Number(target.stock || 0) < reqQty) {
        throw new Error(`Insufficient stock for ${item.cakeName} (${item.sizeLabel}).`);
      }

      target.stock = Number(target.stock) - reqQty;
      sizes[idx] = target;
      cakeEntry.data.sizes = sizes;
    }

    for (const cId of uniqueCakeIds) {
      tx.update(cakeDocs[cId].ref, { sizes: cakeDocs[cId].data.sizes });
    }

    tx.set(orderRef, {
      ...finalizedOrder,
      items: lineItems,
      timestamp: Date.now()
    });
  });
}

export async function updateOrderStatusInDB(orderId, newStatus) {
  await updateDoc(doc(db, "orders", orderId), { status: newStatus });
}

export async function deleteOrderAndRestoreStock(order) {
  const orderRef = doc(db, "orders", order.orderId);
  const lineItems = getOrderLineItems(order);
  const isCancelled = String(order.status || "").toLowerCase().includes("cancelled");
  const uniqueCakeIds = isCancelled ? [] : [...new Set(lineItems.map(i => i.cakeId).filter(Boolean))];

  await runTransaction(db, async (tx) => {
    const cakeDocs = {};
    for (const cId of uniqueCakeIds) {
      const cRef = doc(db, "cakes", cId);
      const cSnap = await tx.get(cRef);
      if (cSnap.exists()) cakeDocs[cId] = { ref: cRef, data: cSnap.data() };
    }

    if (!isCancelled) {
      for (const item of lineItems) {
        const cakeEntry = cakeDocs[item.cakeId];
        if (!cakeEntry) continue;
        const sizes = Array.isArray(cakeEntry.data.sizes) ? [...cakeEntry.data.sizes] : [];
        const idx = Number(item.sizeIndex);
        if (sizes[idx]) {
          sizes[idx].stock = Number(sizes[idx].stock || 0) + Number(item.quantity || 1);
          cakeEntry.data.sizes = sizes;
        }
      }
      for (const cId of Object.keys(cakeDocs)) {
        tx.update(cakeDocs[cId].ref, { sizes: cakeDocs[cId].data.sizes });
      }
    }

    tx.delete(orderRef);
  });
}

export async function fetchSettingsFromDB(docName, fallback = []) {
  const snap = await getDoc(doc(db, "settings", docName));
  return snap.exists() ? (snap.data().items || fallback) : fallback;
}

export function listenToSettings(docName, callback, fallback = []) {
  return onSnapshot(doc(db, "settings", docName), (snap) => {
    callback(snap.exists() ? (snap.data().items || fallback) : fallback);
  });
}

export async function saveSettingsToDB(docName, itemsArray) {
  await setDoc(doc(db, "settings", docName), { items: itemsArray });
}

export function compressImageFile(file, maxWidth = 600, quality = 0.55) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (evt) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let w = img.width;
        let h = img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
      img.src = evt.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}