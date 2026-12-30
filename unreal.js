// Client for Unreal's Python remote execution, on this computer only.
const dgram = require("dgram"),
  net = require("net"),
  crypto = require("crypto");
const GROUP = "239.0.0.1",
  PORT = 6766,
  LOCAL = "127.0.0.1";
const message = (type, source, dest, data) =>
  Buffer.from(JSON.stringify({ version: 1, magic: "ue_py", type, source, ...(dest && { dest }), ...(data && { data }) }));

async function session(run, wait = 2500) {
  const id = crypto.randomUUID();
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  const nodes = new Map();
  let ping;
  try {
    await new Promise((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(PORT, process.platform === "win32" ? LOCAL : undefined, resolve);
    });
    socket.on("error", (e) => console.error(e.message));
    socket.addMembership(GROUP, LOCAL);
    socket.setMulticastInterface(LOCAL);
    socket.setMulticastLoopback(true);
    socket.setMulticastTTL(0);
    socket.on("message", (raw) => {
      try {
        const m = JSON.parse(raw);
        if (m.magic === "ue_py" && m.version === 1 && m.type === "pong" && m.dest === id) nodes.set(m.source, m.data || {});
      } catch {}
    });
    const cast = (type, dest, data) => socket.send(message(type, id, dest, data), PORT, GROUP);
    cast("ping");
    ping = setInterval(() => cast("ping"), 500);
    const end = Date.now() + wait;
    while (!nodes.size && Date.now() < end) await new Promise((r) => setTimeout(r, 60));
    return await run({ id, nodes, cast });
  } finally {
    clearInterval(ping);
    socket.close();
  }
}
const describe = (n) => ({ project: n.project_name || "Unreal project", version: n.engine_version || "" });
const find = (wait) => session(async ({ nodes }) => [...nodes.values()].map(describe), wait);

// With several projects open, `title` picks the one whose window it is.
function execute(code, title = "", timeout = 600000) {
  return session(async ({ id, nodes, cast }) => {
    if (!nodes.size) return null;
    if (title) await new Promise((r) => setTimeout(r, 250)); // Let the other projects answer too.
    const named = [...nodes].filter(([, n]) => n.project_name && title.includes(n.project_name));
    named.sort((a, b) => b[1].project_name.length - a[1].project_name.length);
    const node = named[0]?.[0] || nodes.keys().next().value;
    let peer;
    const server = net.createServer();
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, LOCAL, resolve);
      });
      const connected = new Promise((resolve, reject) => {
        server.once("connection", resolve);
        setTimeout(() => reject(Error("Unreal did not open a connection")), 6000).unref();
      });
      cast("open_connection", node, { command_ip: LOCAL, command_port: server.address().port });
      peer = await connected;
      const reply = await new Promise((resolve, reject) => {
        const chunks = [];
        const timer = setTimeout(() => reject(Error("Unreal took too long to import")), timeout);
        peer.on("data", (d) => {
          chunks.push(d);
          let m;
          try {
            m = JSON.parse(Buffer.concat(chunks));
          } catch {
            return; // The rest of the message is still on its way.
          }
          clearTimeout(timer);
          resolve(m.data);
        });
        peer.on("error", reject);
        peer.on("close", () => reject(Error("Unreal closed the connection")));
        peer.write(message("command", id, node, { command: code, unattended: true, exec_mode: "ExecuteFile" }));
      });
      cast("close_connection", node);
      const output = (reply.output || []).map((o) => o.output).join("\n");
      return { ...describe(nodes.get(node)), success: !!reply.success, output, result: reply.result };
    } finally {
      peer?.destroy();
      server.close();
    }
  });
}
// JSON strings are valid Python strings once non-ASCII is escaped.
const py = (s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
const script = (file, manifest, place = false) =>
  `import runpy\nrunpy.run_path(${py(file)})["run"](${py(manifest)}, ${place ? "True" : "False"})`;
module.exports = { find, execute, script };
