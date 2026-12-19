// Do du lieu ca nhan theo MA BAM (sha256, 16 ky tu dau) de chinh file test khong chua lai ten that.
// Tach van ban thanh tu (chu, so), xet cac cum 1..3 tu lien tiep, so ma bam voi danh sach.
import crypto from "node:crypto";

const norm = (s) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
export const piiHash = (s) => crypto.createHash("sha256").update(norm(s)).digest("hex").slice(0, 16);

// Tra ve danh sach ma bam tim thay trong text.
export function findHashed(text, hashes) {
  const want = new Set(hashes);
  const words = text.normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const hit = new Set();
  for (let i = 0; i < words.length; i++) {
    let s = "";
    for (let n = 0; n < 3 && i + n < words.length; n++) {
      s = n ? `${s} ${words[i + n]}` : words[i];
      const h = piiHash(s);
      if (want.has(h)) hit.add(h);
    }
  }
  return [...hit];
}
