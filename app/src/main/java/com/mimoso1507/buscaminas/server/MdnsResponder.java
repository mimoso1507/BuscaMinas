package com.mimoso1507.buscaminas.server;

import java.io.ByteArrayOutputStream;
import java.net.DatagramPacket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Responde consultas mDNS para "buscaminas.local" con la IP del teléfono anfitrión,
 * para que los navegadores puedan entrar a http://buscaminas.local:PUERTO.
 * Funciona en iPhone/iPad, Mac, Windows 10+ y Linux; muchos navegadores Android no resuelven ".local".
 */
public final class MdnsResponder {
    public static final String HOSTNAME = "buscaminas.local";
    private static final String GROUP = "224.0.0.251";
    private static final int PORT = 5353;

    private MulticastSocket socket;
    private volatile boolean running;
    private InetAddress group;

    public synchronized boolean start() {
        if (running) return true;
        try {
            group = InetAddress.getByName(GROUP);
            MulticastSocket s = new MulticastSocket(PORT); // SO_REUSEADDR activado por defecto
            s.setTimeToLive(255);
            int joined = 0;
            List<NetworkInterface> done = new ArrayList<>();
            for (NetUtil.LocalAddr a : NetUtil.localAddresses()) {
                if (done.contains(a.iface)) continue;
                done.add(a.iface);
                try {
                    s.joinGroup(new InetSocketAddress(group, PORT), a.iface);
                    joined++;
                } catch (Exception ignored) {
                }
            }
            if (joined == 0) {
                try {
                    s.joinGroup(group);
                } catch (Exception e) {
                    s.close();
                    return false;
                }
            }
            socket = s;
            running = true;
            Thread t = new Thread(this::loop, "bm-mdns");
            t.setDaemon(true);
            t.start();
            announce();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public synchronized void stop() {
        running = false;
        if (socket != null) {
            socket.close();
            socket = null;
        }
    }

    private void announce() {
        for (NetUtil.LocalAddr a : NetUtil.localAddresses()) {
            try {
                byte[] resp = buildResponse(0, a.addr.getAddress(), null, true);
                send(resp, new InetSocketAddress(group, PORT), a.iface);
            } catch (Exception ignored) {
            }
        }
    }

    private void send(byte[] data, InetSocketAddress to, NetworkInterface iface) {
        MulticastSocket s = socket;
        if (s == null) return;
        try {
            synchronized (this) {
                if (iface != null && to.getAddress().isMulticastAddress()) {
                    try {
                        s.setNetworkInterface(iface);
                    } catch (Exception ignored) {
                    }
                }
                s.send(new DatagramPacket(data, data.length, to));
            }
        } catch (Exception ignored) {
        }
    }

    private void loop() {
        byte[] buf = new byte[9000];
        while (running) {
            try {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                MulticastSocket s = socket;
                if (s == null) return;
                s.receive(p);
                handle(p);
            } catch (Exception e) {
                if (!running) return;
            }
        }
    }

    /** Lee un nombre DNS (con soporte de compresión). Devuelve {nombre, nuevoOffset}. */
    private static Object[] readName(byte[] d, int off, int len) {
        StringBuilder sb = new StringBuilder();
        int pos = off, end = -1, jumps = 0;
        while (pos < len) {
            int l = d[pos] & 0xff;
            if (l == 0) {
                pos++;
                break;
            }
            if ((l & 0xc0) == 0xc0) {
                if (pos + 1 >= len || ++jumps > 20) return null;
                if (end < 0) end = pos + 2;
                pos = ((l & 0x3f) << 8) | (d[pos + 1] & 0xff);
                continue;
            }
            if (pos + 1 + l > len) return null;
            if (sb.length() > 0) sb.append('.');
            sb.append(new String(d, pos + 1, l, StandardCharsets.UTF_8));
            pos += 1 + l;
        }
        return new Object[]{sb.toString(), end >= 0 ? end : pos};
    }

    private void handle(DatagramPacket p) {
        byte[] d = p.getData();
        int len = p.getLength();
        if (len < 12) return;
        int id = ((d[0] & 0xff) << 8) | (d[1] & 0xff);
        int flags = ((d[2] & 0xff) << 8) | (d[3] & 0xff);
        if ((flags & 0x8000) != 0) return; // es una respuesta
        int qd = ((d[4] & 0xff) << 8) | (d[5] & 0xff);
        int off = 12;
        boolean match = false, unicast = false;
        byte[] question = null;
        for (int i = 0; i < qd && off < len; i++) {
            int qStart = off;
            Object[] rn = readName(d, off, len);
            if (rn == null) return;
            off = (Integer) rn[1];
            if (off + 4 > len) return;
            int qtype = ((d[off] & 0xff) << 8) | (d[off + 1] & 0xff);
            int qclass = ((d[off + 2] & 0xff) << 8) | (d[off + 3] & 0xff);
            off += 4;
            String name = ((String) rn[0]).toLowerCase(Locale.US);
            if (name.equals(HOSTNAME) && (qtype == 1 || qtype == 255)) {
                match = true;
                unicast = (qclass & 0x8000) != 0;
                question = encodeQuestion();
            }
        }
        if (!match) return;

        NetUtil.LocalAddr chosen = null;
        List<NetUtil.LocalAddr> addrs = NetUtil.localAddresses();
        for (NetUtil.LocalAddr a : addrs) {
            if (NetUtil.sameSubnet(a.addr, p.getAddress(), a.prefix)) {
                chosen = a;
                break;
            }
        }
        if (chosen == null && !addrs.isEmpty()) chosen = addrs.get(0);
        if (chosen == null) return;

        boolean legacy = p.getPort() != PORT;
        byte[] resp = buildResponse(legacy ? id : 0, chosen.addr.getAddress(), legacy ? question : null, !legacy);
        if (legacy || unicast) {
            send(resp, new InetSocketAddress(p.getAddress(), p.getPort()), null);
        } else {
            send(resp, new InetSocketAddress(group, PORT), chosen.iface);
        }
    }

    private static void writeName(ByteArrayOutputStream o) {
        for (String label : HOSTNAME.split("\\.")) {
            byte[] b = label.getBytes(StandardCharsets.UTF_8);
            o.write(b.length);
            o.write(b, 0, b.length);
        }
        o.write(0);
    }

    private static byte[] encodeQuestion() {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        writeName(o);
        o.write(0);
        o.write(1); // A
        o.write(0);
        o.write(1); // IN
        return o.toByteArray();
    }

    private static byte[] buildResponse(int id, byte[] ip, byte[] question, boolean cacheFlush) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        o.write((id >> 8) & 0xff);
        o.write(id & 0xff);
        o.write(0x84); // QR + AA
        o.write(0x00);
        o.write(0);
        o.write(question != null ? 1 : 0); // QDCOUNT
        o.write(0);
        o.write(1); // ANCOUNT
        o.write(0);
        o.write(0);
        o.write(0);
        o.write(0);
        if (question != null) o.write(question, 0, question.length);
        writeName(o);
        o.write(0);
        o.write(1); // TYPE A
        o.write(cacheFlush ? 0x80 : 0x00);
        o.write(1); // CLASS IN
        int ttl = 120;
        o.write((ttl >> 24) & 0xff);
        o.write((ttl >> 16) & 0xff);
        o.write((ttl >> 8) & 0xff);
        o.write(ttl & 0xff);
        o.write(0);
        o.write(4);
        o.write(ip, 0, 4);
        return o.toByteArray();
    }
}
