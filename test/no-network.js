// Chan moi ket noi ra ngoai may trong kiem thu, ke ca o tien trinh con. Moi tep test phai nap tep nay (truc tiep hoac qua helpers.js, server-helpers.js).
// Ly do: script thu da hai lan lo goi MISA that vi nap src truoc khi dat MISA_BASE_URL.
import net from "node:net";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const LOCAL = new Set(["127.0.0.1", "localhost", "::1"]);
if (!globalThis.__chanMang) {
  globalThis.__chanMang = true;
  // fetch, http, https, tls deu di qua day.
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...a) {
    const x = Array.isArray(a[0]) ? a[0][0] : a[0];
    const host = x && typeof x === "object" ? (x.path ? "localhost" : x.host || "localhost") : typeof a[1] === "string" ? a[1] : "localhost";
    if (LOCAL.has(host)) return connect.apply(this, a);
    process.nextTick(() => this.destroy(Object.assign(new Error(`Kiem thu bi chan ket noi ra ngoai may: ${host}`), { code: "ECHANMANG" })));
    return this;
  };
  const flag = `--import=${import.meta.url}`;
  const guard = (o = {}) => { const env = { ...(o.env || process.env) }; if (!env.NODE_OPTIONS?.includes(flag)) env.NODE_OPTIONS = `${env.NODE_OPTIONS || ""} ${flag}`.trim(); return { ...o, env }; };
  for (const k of ["spawn", "spawnSync"]) { const run = cp[k]; cp[k] = (f, a, o) => (Array.isArray(a) ? run(f, a, guard(o)) : run(f, [], guard(a))); }
  syncBuiltinESMExports();
}
