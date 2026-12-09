import os from "os";
import { Worker, isMainThread, parentPort, workerData } from "worker_threads";
import bcrypt from "bcryptjs";

const DEFAULT_BCRYPT_COST = 12;
const MAX_WORKERS = Math.max(1, Math.min(4, os.cpus()?.length || 2));

if (!isMainThread && parentPort) {
  (async () => {
    try {
      const { items = [], cost = DEFAULT_BCRYPT_COST } = workerData || {};
      const results = [];
      for (const item of items) {
        const hashedPassword = await bcrypt.hash(item.password, cost);
        results.push({ id: item.id, hashedPassword });
      }
      parentPort.postMessage({ ok: true, results });
    } catch (err) {
      parentPort.postMessage({ ok: false, error: err?.message || "Bcrypt worker error" });
    }
  })();
}

/**
 * Băm danh sách mật khẩu song song bằng worker_threads (giữ nguyên chuẩn bcrypt cost 12)
 * Không ghi log mật khẩu ở bất kỳ bước nào.
 * @param {Array<{ id: string, password: string }>} items
 * @param {number} [cost=12]
 * @returns {Promise<Map<string, string>>}
 */
export const hashPasswordsInParallel = async (items, cost = DEFAULT_BCRYPT_COST) => {
  const hashMap = new Map();
  if (!Array.isArray(items) || items.length === 0) {
    return hashMap;
  }

  // Với danh sách quá nhỏ (<= 2), băm trực tiếp để tránh chi phí khởi tạo worker
  if (items.length <= 2 || MAX_WORKERS <= 1) {
    for (const item of items) {
      const hashed = await bcrypt.hash(item.password, cost);
      hashMap.set(item.id, hashed);
    }
    return hashMap;
  }

  const workerCount = Math.min(MAX_WORKERS, Math.ceil(items.length / 2));
  const chunks = Array.from({ length: workerCount }, () => []);
  items.forEach((item, idx) => {
    chunks[idx % workerCount].push(item);
  });

  const workerUrl = new URL("./bcryptWorker.js", import.meta.url);

  const runWorker = (chunk) =>
    new Promise((resolve, reject) => {
      const worker = new Worker(workerUrl, {
        workerData: { items: chunk, cost },
      });

      let settled = false;
      worker.on("message", (msg) => {
        if (settled) return;
        settled = true;
        if (msg && msg.ok) {
          resolve(msg.results || []);
        } else {
          reject(new Error(msg?.error || "Lỗi băm mật khẩu trong worker"));
        }
      });

      worker.on("error", (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });

      worker.on("exit", (code) => {
        if (settled) return;
        settled = true;
        if (code !== 0) {
          reject(new Error(`Bcrypt worker thoát với mã lỗi ${code}`));
        } else {
          resolve([]);
        }
      });
    });

  const workerResults = await Promise.all(chunks.filter((c) => c.length > 0).map(runWorker));
  for (const list of workerResults) {
    for (const entry of list) {
      hashMap.set(entry.id, entry.hashedPassword);
    }
  }

  return hashMap;
};
