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

// REPLACE WITH YOUR REAL FIREBASE CONFIG FROM FIREBASE CONSOLE -> PROJECT SETTINGS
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

// ---------- CAKES ----------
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

// ---------- ORDERS & ATOMIC STOCK DEDUCTION ----------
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

export async function placeOrderAndDeductStock(finalizedOrder) {
  const cakeRef = doc(db, "cakes", finalizedOrder.cakeId);
  const orderRef = doc(db, "orders", finalizedOrder.orderId);

  await runTransaction(db, async (tx) => {
    const cakeSnap = await tx.get(cakeRef);
    if (!cakeSnap.exists()) throw new Error("Cake not found in database.");

    const cakeData = cakeSnap.data();
    const sizes = Array.isArray(cakeData.sizes) ? [...cakeData.sizes] : [];
    const target = sizes[finalizedOrder.sizeIndex];

    if (!target || Number(target.stock || 0) < Number(finalizedOrder.quantity)) {
      throw new Error(`Insufficient stock remaining for ${finalizedOrder.size}.`);
    }

    target.stock = Number(target.stock) - Number(finalizedOrder.quantity);
    sizes[finalizedOrder.sizeIndex] = target;

    tx.update(cakeRef, { sizes });
    tx.set(orderRef, {
      ...finalizedOrder,
      timestamp: Date.now()
    });
  });
}

export async function updateOrderStatusInDB(orderId, newStatus) {
  await updateDoc(doc(db, "orders", orderId), { status: newStatus });
}

export async function cancelOrderAndRestoreStockInDB(order, reason) {
  const orderRef = doc(db, "orders", order.orderId);
  const cakeRef = doc(db, "cakes", order.cakeId);
  const cancelledAt = new Date().toLocaleString("en-IN");

  await runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error("Order not found.");
    const currentOrder = orderSnap.data();
    if (currentOrder.status !== "Confirmed") {
      throw new Error("Order can no longer be cancelled.");
    }

    const cakeSnap = await tx.get(cakeRef);
    if (cakeSnap.exists()) {
      const cakeData = cakeSnap.data();
      const sizes = Array.isArray(cakeData.sizes) ? [...cakeData.sizes] : [];
      const idx = Number(currentOrder.sizeIndex);
      if (sizes[idx]) {
        sizes[idx].stock = Number(sizes[idx].stock || 0) + Number(currentOrder.quantity || 1);
        tx.update(cakeRef, { sizes });
      }
    }

    tx.update(orderRef, {
      status: "Cancelled by Customer",
      cancelReason: reason,
      cancelledAt
    });
  });

  return cancelledAt;
}

export async function deleteOrderAndRestoreStock(order) {
  const orderRef = doc(db, "orders", order.orderId);
  const cakeRef = doc(db, "cakes", order.cakeId);

  await runTransaction(db, async (tx) => {
    const cakeSnap = await tx.get(cakeRef);
    if (cakeSnap.exists() && !String(order.status || "").toLowerCase().includes("cancelled")) {
      const cakeData = cakeSnap.data();
      const sizes = Array.isArray(cakeData.sizes) ? [...cakeData.sizes] : [];
      const idx = Number(order.sizeIndex);
      if (sizes[idx]) {
        sizes[idx].stock = Number(sizes[idx].stock || 0) + Number(order.quantity || 1);
        tx.update(cakeRef, { sizes });
      }
    }
    tx.delete(orderRef);
  });
}

// ---------- SETTINGS (Categories, PIN codes, Add-ons) ----------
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

// ---------- CLIENT-SIDE IMAGE COMPRESSION (keeps Base64 < 1 MB for Firestore) ----------
export function compressImageFile(file, maxWidth = 800, quality = 0.7) {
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
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
      img.src = evt.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}